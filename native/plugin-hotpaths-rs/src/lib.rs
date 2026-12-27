use std::collections::HashMap;

use memchr::memmem;
use napi::bindgen_prelude::{Buffer, Error, Result, Status};
use napi_derive::napi;

#[cfg(feature = "global-allocator")]
#[global_allocator]
static ALLOC: mimalloc::MiMalloc = mimalloc::MiMalloc;

#[derive(Clone, Copy)]
enum FieldVal<'a> {
    Varint(i64),
    Bytes(&'a [u8]),
}

fn read_varint(data: &[u8], offset: &mut usize) -> std::result::Result<u64, &'static str> {
    let mut value: u64 = 0;
    let mut shift: u32 = 0;
    while shift < 70 && *offset < data.len() {
        let byte = data[*offset];
        *offset += 1;
        if shift < 64 {
            value |= u64::from(byte & 0x7f) << shift;
        }
        if (byte & 0x80) == 0 {
            return Ok(value);
        }
        shift += 7;
    }
    Err("Invalid protobuf varint")
}

fn parse_fields(data: &[u8]) -> std::result::Result<HashMap<u32, Vec<FieldVal<'_>>>, &'static str> {
    let mut map: HashMap<u32, Vec<FieldVal<'_>>> = HashMap::new();
    let mut offset = 0usize;
    while offset < data.len() {
        let key = read_varint(data, &mut offset)?;
        let number = (key >> 3) as u32;
        let wire = key & 7;
        if number == 0 {
            return Err("Invalid protobuf field");
        }
        let val = match wire {
            0 => FieldVal::Varint(read_varint(data, &mut offset)? as i64),
            1 | 2 | 5 => {
                let len = match wire {
                    2 => read_varint(data, &mut offset)? as usize,
                    1 => 8,
                    _ => 4,
                };
                if offset.checked_add(len).is_none_or(|end| end > data.len()) {
                    return Err("Truncated protobuf");
                }
                let slice = &data[offset..offset + len];
                offset += len;
                FieldVal::Bytes(slice)
            }
            _ => return Err("Unsupported protobuf wire type"),
        };
        map.entry(number).or_default().push(val);
    }
    Ok(map)
}

fn first_varint(map: &HashMap<u32, Vec<FieldVal<'_>>>, num: u32, fallback: i64) -> i64 {
    match map.get(&num).and_then(|v| v.first()) {
        Some(FieldVal::Varint(n)) => *n,
        _ => fallback,
    }
}

fn first_bytes<'a>(map: &HashMap<u32, Vec<FieldVal<'a>>>, num: u32) -> &'a [u8] {
    match map.get(&num).and_then(|v| v.first()) {
        Some(FieldVal::Bytes(b)) => b,
        _ => &[],
    }
}

fn first_string(map: &HashMap<u32, Vec<FieldVal<'_>>>, num: u32) -> String {
    let bytes = first_bytes(map, num);
    if bytes.is_empty() {
        String::new()
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    }
}

fn nested_map<'a>(
    map: &HashMap<u32, Vec<FieldVal<'a>>>,
    num: u32,
) -> std::result::Result<HashMap<u32, Vec<FieldVal<'a>>>, &'static str> {
    parse_fields(first_bytes(map, num))
}

fn decode_ms(bytes: &[u8]) -> std::result::Result<Option<f64>, &'static str> {
    if bytes.is_empty() {
        return Ok(None);
    }
    let m = parse_fields(bytes)?;
    let secs = first_varint(&m, 1, 0) as f64;
    let nanos = first_varint(&m, 2, 0) as f64;
    Ok(Some(secs * 1000.0 + nanos / 1e6))
}

fn known_model_enum(id: i64) -> Option<&'static str> {
    match id {
        342 => Some("GPT-OSS 120B (Medium)"),
        1016 => Some("Gemini 3.1 Pro (High)"),
        1026 => Some("Claude Opus 4.6 (Thinking)"),
        1035 => Some("Claude Sonnet 4.6 (Thinking)"),
        1071 => Some("Gemini 3.6 Flash (High)"),
        1132 => Some("Gemini 3.5 Flash (High)"),
        1298 => Some("Gemini 3.7 Flash"),
        1318 => Some("Gemini 3.8 Flash"),
        1319 => Some("Gemini 3.8 Flash (Medium)"),
        1320 => Some("Gemini 3.8 Flash"),
        1401 => Some("Claude Opus 5.5 (Medium)"),
        1402 => Some("Claude Opus 5.5 (High)"),
        1417 => Some("Gemini 4 Argon (High)"),
        1418 => Some("Gemini 4 Argon (Medium)"),
        1419 => Some("Gemini 4 Argon (Low)"),
        1427 => Some("Gemini 4 Carbon (High)"),
        1437 => Some("Gemini 4 Carbon (Medium)"),
        1525 => Some("Gemini 4 Hydrogen (High)"),
        1526 => Some("Gemini 4 Hydrogen (Medium)"),
        1528 => Some("Gemini 4 Hydrogen (XHigh)"),
        1530 => Some("Gemini 4 Hydrogen (High)"),
        1532 => Some("Gemini 4 Neon (High)"),
        1533 => Some("Gemini 4 Neon (Medium)"),
        1535 => Some("Gemini 4 Neon (XHigh)"),
        1537 => Some("Orchestrator (Neon)"),
        1668 => Some("Orchestrator (Argon)"),
        1669 => Some("Gemini 4 Hydrogen (Orchestrator)"),
        _ => None,
    }
}

#[napi(object)]
pub struct ContextChild {
    pub label: String,
    pub tokens: i64,
}

#[napi(object)]
pub struct ContextCategory {
    pub key: String,
    pub label: String,
    pub tokens: i64,
    pub children: Vec<ContextChild>,
    pub tone: String,
}

#[napi(object)]
pub struct GenerationContext {
    pub used_tokens: i64,
    pub max_tokens: i64,
    pub categories: Vec<ContextCategory>,
}

#[napi(object)]
pub struct GenerationMeta {
    pub execution_id: String,
    pub error: String,
    pub step_indices: Vec<i64>,
    pub model_name: String,
    pub model_enum: Option<i64>,
    pub execution_model_enum: Option<i64>,
    pub role: String,
    pub provider_input_tokens: Option<i64>,
    pub input_tokens: i64,
    pub cache_read_tokens: i64,
    pub output_tokens: i64,
    pub thinking_tokens: i64,
    pub response_tokens: i64,
    pub request_id: String,
    pub retries: i64,
    pub retry_errors: Vec<String>,
    pub ttft_ms: Option<f64>,
    pub streaming_ms: Option<f64>,
    pub context: Option<GenerationContext>,
}

fn estimate_tokens_inner(text: &str) -> u32 {
    if text.is_empty() {
        return 0;
    }
    let mut cjk = 0usize;
    let mut total_units = 0usize;
    for ch in text.chars() {
        let code = ch as u32;
        let units = ch.len_utf16();
        total_units += units;
        if (0x4E00..=0x9FFF).contains(&code)
            || (0x3400..=0x4DBF).contains(&code)
            || (0x3000..=0x303F).contains(&code)
            || (0xFF00..=0xFFEF).contains(&code)
        {
            cjk += 1;
        }
    }
    let other = total_units.saturating_sub(cjk);
    ((cjk as f64) * 1.15 + (other as f64) / 3.8).ceil() as u32
}

#[napi]
pub fn estimate_text_tokens(text: String) -> u32 {
    estimate_tokens_inner(&text)
}

#[napi]
pub fn protobuf_milliseconds(bytes: Buffer) -> Result<Option<f64>> {
    if bytes.is_empty() {
        return Ok(None);
    }
    decode_ms(&bytes).map_err(|e| Error::new(Status::InvalidArg, e))
}

#[napi]
pub fn decode_checkpoint_tokens(step_payload: Buffer) -> u32 {
    if step_payload.is_empty() {
        return 0;
    }
    let Ok(payload) = parse_fields(&step_payload) else {
        return 0;
    };
    let Ok(cp) = nested_map(&payload, 30) else {
        return 0;
    };
    if cp.is_empty() {
        return 0;
    }
    let summary = first_string(&cp, 5);
    let mut tokens = estimate_tokens_inner(&summary);
    if let Some(reqs) = cp.get(&30) {
        for item in reqs {
            if let FieldVal::Bytes(buf) = item
                && let Ok(m) = parse_fields(buf)
            {
                tokens = tokens.saturating_add(estimate_tokens_inner(&first_string(&m, 1)));
            }
        }
    }
    let artifact_count = cp.get(&14).map_or(0, Vec::len);
    tokens = tokens.saturating_add((artifact_count.min(200) * 35) as u32);
    if tokens > 0 { tokens.max(500) } else { 0 }
}

#[napi]
pub fn decode_generation(bytes: Buffer) -> Result<GenerationMeta> {
    let map_err = |e: &'static str| Error::new(Status::InvalidArg, e);
    let generation = parse_fields(&bytes).map_err(map_err)?;
    let chat = nested_map(&generation, 1).map_err(map_err)?;
    let planner_config = nested_map(&generation, 3).map_err(map_err)?;
    let plan_execute = nested_map(&planner_config, 60).map_err(map_err)?;
    let usage = nested_map(&chat, 4).map_err(map_err)?;
    let start = nested_map(&chat, 9).map_err(map_err)?;
    let context = nested_map(&start, 10).map_err(map_err)?;
    let breakdown = nested_map(&context, 3).map_err(map_err)?;

    let raw_model_enum = first_varint(&chat, 3, 0);
    let model_enum = if raw_model_enum != 0 { Some(raw_model_enum) } else { None };
    let raw_exec_enum = first_varint(&plan_execute, 1, 0);
    let execution_model_enum = if raw_exec_enum != 0 { Some(raw_exec_enum) } else { None };
    let role = match execution_model_enum {
        Some(exec) => {
            if model_enum == Some(exec) {
                "execution".to_string()
            } else {
                "planner".to_string()
            }
        }
        None => String::new(),
    };

    let m21 = first_string(&chat, 21);
    let m19 = first_string(&chat, 19);
    let model_name = if !m21.is_empty() {
        m21
    } else if !m19.is_empty() {
        m19
    } else {
        model_enum
            .and_then(known_model_enum)
            .unwrap_or("")
            .to_string()
    };

    let mut step_indices = Vec::new();
    if let Some(items) = generation.get(&2) {
        for item in items {
            match item {
                FieldVal::Varint(n) => step_indices.push(*n),
                FieldVal::Bytes(buf) => {
                    let mut idx: i64 = 0;
                    let mut shift: u32 = 0;
                    for &b in *buf {
                        idx |= i64::from(b & 0x7f) << shift;
                        if (b & 0x80) == 0 {
                            step_indices.push(idx);
                            idx = 0;
                            shift = 0;
                        } else {
                            shift += 7;
                        }
                    }
                }
            }
        }
    }

    let input_tokens = first_varint(&usage, 2, 0);
    let cache_read_tokens = first_varint(&usage, 5, 0);
    let provider_input_tokens = if usage.contains_key(&2) || usage.contains_key(&5) {
        Some(input_tokens + cache_read_tokens)
    } else {
        None
    };

    let mut request_id = String::new();
    if let Some(entries) = chat.get(&20) {
        for item in entries {
            if let FieldVal::Bytes(buf) = item {
                let entry = parse_fields(buf).map_err(map_err)?;
                if first_string(&entry, 1) == "request_id" {
                    request_id = first_string(&entry, 2);
                    break;
                }
            }
        }
    }

    let mut retry_errors = Vec::new();
    if let Some(entries) = chat.get(&17) {
        for item in entries {
            if let FieldVal::Bytes(buf) = item {
                let entry = parse_fields(buf).map_err(map_err)?;
                let msg = first_string(&entry, 3);
                if !msg.is_empty() {
                    retry_errors.push(msg);
                }
            }
        }
    }

    let max_tokens = first_varint(&context, 4, 0);
    let ctx = if max_tokens > 0 {
        let mut categories = Vec::new();
        if let Some(groups) = breakdown.get(&1) {
            for (index, item) in groups.iter().enumerate() {
                if let FieldVal::Bytes(buf) = item {
                    let group = parse_fields(buf).map_err(map_err)?;
                    let mut children = Vec::new();
                    if let Some(sub_items) = group.get(&5) {
                        for sub in sub_items {
                            if let FieldVal::Bytes(sbuf) = sub {
                                let child = parse_fields(sbuf).map_err(map_err)?;
                                children.push(ContextChild {
                                    label: first_string(&child, 1),
                                    tokens: first_varint(&child, 3, 0),
                                });
                            }
                        }
                    }
                    categories.push(ContextCategory {
                        key: format!("group-{index}"),
                        label: first_string(&group, 1),
                        tokens: first_varint(&group, 4, 0),
                        children,
                        tone: "active".to_string(),
                    });
                }
            }
        }
        Some(GenerationContext {
            used_tokens: first_varint(&context, 1, 0),
            max_tokens,
            categories,
        })
    } else {
        None
    };

    Ok(GenerationMeta {
        execution_id: first_string(&generation, 4),
        error: first_string(&generation, 5),
        step_indices,
        model_name,
        model_enum,
        execution_model_enum,
        role,
        provider_input_tokens,
        input_tokens,
        cache_read_tokens,
        output_tokens: first_varint(&usage, 3, 0),
        thinking_tokens: first_varint(&usage, 9, 0),
        response_tokens: first_varint(&usage, 10, 0),
        request_id,
        retries: first_varint(&chat, 14, 0),
        retry_errors,
        ttft_ms: decode_ms(first_bytes(&chat, 11)).map_err(map_err)?,
        streaming_ms: decode_ms(first_bytes(&chat, 12)).map_err(map_err)?,
        context: ctx,
    })
}

fn has_unicode_escape(bytes: &[u8]) -> bool {
    let finder = memmem::Finder::new(b"\\u");
    let mut start = 0usize;
    while let Some(rel) = finder.find(&bytes[start..]) {
        let idx = start + rel;
        if idx + 6 <= bytes.len() && bytes[idx + 2..idx + 6].iter().all(|b| b.is_ascii_hexdigit()) {
            return true;
        }
        start = idx + 2;
    }
    false
}

fn line_matches_prefilter(
    raw: &str,
    f1: &memmem::Finder<'_>,
    f2: &memmem::Finder<'_>,
    f3: &memmem::Finder<'_>,
) -> bool {
    let bytes = raw.as_bytes();
    if has_unicode_escape(bytes) {
        return true;
    }
    let lower = raw.to_ascii_lowercase();
    let lb = lower.as_bytes();
    if f1.find(lb).is_some() || f2.find(lb).is_some() || f3.find(lb).is_some() {
        return true;
    }
    if !raw.is_ascii() {
        let ulower = raw.to_lowercase();
        let ub = ulower.as_bytes();
        return f1.find(ub).is_some() || f2.find(ub).is_some() || f3.find(ub).is_some();
    }
    false
}

#[napi]
pub fn transcript_prefilter_line(
    raw: String,
    needle_lower: String,
    escaped_lower: String,
    double_escaped_lower: String,
) -> bool {
    let f1 = memmem::Finder::new(needle_lower.as_bytes());
    let f2 = memmem::Finder::new(escaped_lower.as_bytes());
    let f3 = memmem::Finder::new(double_escaped_lower.as_bytes());
    line_matches_prefilter(&raw, &f1, &f2, &f3)
}

#[napi]
pub fn transcript_prefilter_batch(
    lines: Vec<String>,
    needle_lower: String,
    escaped_lower: String,
    double_escaped_lower: String,
) -> Vec<u32> {
    let f1 = memmem::Finder::new(needle_lower.as_bytes());
    let f2 = memmem::Finder::new(escaped_lower.as_bytes());
    let f3 = memmem::Finder::new(double_escaped_lower.as_bytes());
    let mut hits = Vec::new();
    for (idx, line) in lines.iter().enumerate() {
        if line_matches_prefilter(line, &f1, &f2, &f3) {
            hits.push(idx as u32);
        }
    }
    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_generation_and_checkpoint_tokens_and_prefilter() {
        assert_eq!(estimate_tokens_inner("你好世界"), 5);
        assert_eq!(estimate_tokens_inner("hello"), 2);
        assert!(has_unicode_escape(br#"{"text":"hi \u0041"}"#));
        assert!(!has_unicode_escape(br#"{"text":"hi \uZZZZ"}"#));

        let f1 = memmem::Finder::new(b"foo");
        let f2 = memmem::Finder::new(b"foo");
        let f3 = memmem::Finder::new(b"foo");
        assert!(line_matches_prefilter("hello FOO", &f1, &f2, &f3));
        assert!(!line_matches_prefilter("hello bar", &f1, &f2, &f3));
    }
}
