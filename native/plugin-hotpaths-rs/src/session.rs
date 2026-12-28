use std::borrow::Cow;
use std::collections::HashMap;

use napi_derive::napi;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

#[derive(Clone, Copy, Default)]
struct DbTiming {
    created_ms: Option<f64>,
    started_ms: Option<f64>,
    completed_ms: Option<f64>,
    finished_ms: Option<f64>,
    viewable_ms: Option<f64>,
}

#[derive(Deserialize)]
struct RawDbTiming {
    #[serde(rename = "createdMs")]
    created_ms: Option<f64>,
    #[serde(rename = "startedMs")]
    started_ms: Option<f64>,
    #[serde(rename = "completedMs")]
    completed_ms: Option<f64>,
    #[serde(rename = "finishedMs")]
    finished_ms: Option<f64>,
    #[serde(rename = "viewableMs")]
    viewable_ms: Option<f64>,
}

#[derive(Deserialize)]
struct RawToolCall<'a> {
    #[serde(borrow, default)]
    name: Option<Cow<'a, str>>,
    #[serde(borrow, default)]
    args: Option<&'a RawValue>,
}

#[derive(Deserialize)]
struct RawStep<'a> {
    #[serde(default)]
    step_index: Option<i64>,
    #[serde(borrow, rename = "type", default)]
    step_type: Option<Cow<'a, str>>,
    #[serde(borrow, default)]
    created_at: Option<Cow<'a, str>>,
    #[serde(borrow, default)]
    content: Option<Cow<'a, str>>,
    #[serde(borrow, default)]
    model: Option<Cow<'a, str>>,
    #[serde(default)]
    input_tokens: Option<f64>,
    #[serde(default)]
    cache_read_tokens: Option<f64>,
    #[serde(default)]
    output_tokens: Option<f64>,
    #[serde(borrow, default)]
    tool_calls: Option<Vec<RawToolCall<'a>>>,
}

struct ParsedStep<'a> {
    raw_line: &'a str,
    step: RawStep<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolCallOut {
    id: String,
    step_index: Option<i64>,
    group_key: &'static str,
    group_label: &'static str,
    item_label: String,
    detail_title: String,
    tool_name: String,
    started_at_iso: Option<String>,
    completed_at_iso: Option<String>,
    duration_ms: Option<f64>,
    output_preview: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TurnOut<'a> {
    turn_number: usize,
    step_index_start: Option<i64>,
    step_index_end: Option<i64>,
    prompt: Cow<'a, str>,
    prompt_title: String,
    started_at_ms: Option<f64>,
    started_at_iso: Option<String>,
    completed_at_ms: Option<f64>,
    completed_at_iso: Option<String>,
    duration_ms: Option<f64>,
    worked_duration_ms: Option<f64>,
    input_tokens: f64,
    cache_read_tokens: f64,
    output_tokens: f64,
    context_tokens: f64,
    step_count: u64,
    tool_calls: Vec<ToolCallOut>,
    tool_groups: [(); 0],
    assistant_preview: String,
    status: &'static str,
    #[serde(rename = "_selectedModel")]
    selected_model: String,
    #[serde(rename = "_stepModel", skip_serializing_if = "Option::is_none")]
    step_model: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ErrorOut<'a> {
    id: String,
    timestamp_ms: Option<f64>,
    message: Cow<'a, str>,
    step_index: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionAggOut<'a> {
    turns: Vec<TurnOut<'a>>,
    errors: Vec<ErrorOut<'a>>,
    step_count: usize,
    model_name: String,
    latest_input: f64,
    latest_cache: f64,
    latest_output: f64,
    total_input: f64,
    total_cache: f64,
    total_output: f64,
    orphan_tool_count: u64,
    model_time_ms: f64,
    timed_output_tokens: f64,
    generation_time_ms: f64,
    ttfts: Vec<f64>,
    tool_time_ms: f64,
    has_tool_intervals: bool,
    progress_steps: Vec<&'a RawValue>,
}

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = y - i64::from(m <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = i64::from(m) + if m > 2 { -3 } else { 9 };
    let doy = (153 * mp + 2) / 5 + i64::from(d) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let y = y + i64::from(m <= 2);
    (y, m as u32, d as u32)
}

fn parse_digits(bytes: &[u8], start: usize, len: usize) -> Option<u32> {
    let slice = bytes.get(start..start + len)?;
    let mut val = 0u32;
    for &b in slice {
        if !b.is_ascii_digit() {
            return None;
        }
        val = val * 10 + u32::from(b - b'0');
    }
    Some(val)
}

pub(crate) fn parse_iso_ms(raw: &str) -> Option<i64> {
    let s = raw.trim();
    let b = s.as_bytes();
    if b.len() < 19
        || b[4] != b'-'
        || b[7] != b'-'
        || (b[10] != b'T' && b[10] != b't' && b[10] != b' ')
        || b[13] != b':'
        || b[16] != b':'
    {
        return None;
    }
    let year = parse_digits(b, 0, 4)? as i64;
    let month = parse_digits(b, 5, 2)?;
    let day = parse_digits(b, 8, 2)?;
    let hour = parse_digits(b, 11, 2)?;
    let min = parse_digits(b, 14, 2)?;
    let sec = parse_digits(b, 17, 2)?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || min > 59 || sec > 59 {
        return None;
    }
    let mut idx = 19usize;
    let mut ms = 0i64;
    if idx < b.len() && b[idx] == b'.' {
        idx += 1;
        let frac_start = idx;
        while idx < b.len() && b[idx].is_ascii_digit() {
            idx += 1;
        }
        if idx == frac_start {
            return None;
        }
        let mut scale = 100i64;
        for &d in &b[frac_start..idx] {
            if scale == 0 {
                break;
            }
            ms += i64::from(d - b'0') * scale;
            scale /= 10;
        }
    }
    let offset_ms = if idx == b.len() {
        return None;
    } else if matches!(b[idx], b'Z' | b'z') && idx + 1 == b.len() {
        0i64
    } else if matches!(b[idx], b'+' | b'-') {
        let sign = if b[idx] == b'+' { 1i64 } else { -1i64 };
        let oh = parse_digits(b, idx + 1, 2)? as i64;
        let (om, end_idx) = if b.get(idx + 3) == Some(&b':') {
            (parse_digits(b, idx + 4, 2)? as i64, idx + 6)
        } else {
            (parse_digits(b, idx + 3, 2)? as i64, idx + 5)
        };
        if end_idx != b.len() || oh > 23 || om > 59 {
            return None;
        }
        sign * (oh * 3600 + om * 60) * 1000
    } else {
        return None;
    };
    let days = days_from_civil(year, month, day);
    let total_secs = days * 86_400 + i64::from(hour) * 3600 + i64::from(min) * 60 + i64::from(sec);
    Some(total_secs * 1000 + ms - offset_ms)
}

pub(crate) fn format_iso_ms(ms: f64) -> Option<String> {
    if !ms.is_finite() {
        return None;
    }
    let total = ms.trunc() as i64;
    let days = total.div_euclid(86_400_000);
    let rem = total.rem_euclid(86_400_000);
    let hour = rem / 3_600_000;
    let rem = rem % 3_600_000;
    let min = rem / 60_000;
    let rem = rem % 60_000;
    let sec = rem / 1000;
    let millis = rem % 1000;
    let (year, month, day) = civil_from_days(days);
    let mut out = String::with_capacity(24);
    use std::fmt::Write;
    let _ = write!(
        out,
        "{year:04}-{month:02}-{day:02}T{hour:02}:{min:02}:{sec:02}.{millis:03}Z"
    );
    Some(out)
}

fn utf16_prefix(s: &str, max_u16: usize) -> String {
    if s.is_ascii() {
        return s[..s.len().min(max_u16)].to_string();
    }
    let mut used = 0usize;
    let mut end_byte = 0usize;
    for (idx, ch) in s.char_indices() {
        let len = ch.len_utf16();
        if used + len > max_u16 {
            return s[..idx].to_string();
        }
        used += len;
        end_byte = idx + ch.len_utf8();
    }
    s[..end_byte].to_string()
}

fn pos(v: Option<f64>) -> f64 {
    match v {
        Some(n) if n.is_finite() && n > 0.0 => n,
        _ => 0.0,
    }
}

fn elapsed_ms(start: Option<f64>, end: Option<f64>) -> Option<f64> {
    match (start, end) {
        (Some(s), Some(e)) if s.is_finite() && e.is_finite() && e >= s => Some(e - s),
        _ => None,
    }
}

fn clean_prompt_str(content: &str) -> &str {
    const OPEN: &str = "<USER_REQUEST>";
    const CLOSE: &str = "</USER_REQUEST>";
    if let Some(start) = content.find(OPEN) {
        let body = start + OPEN.len();
        if let Some(end) = content[body..].find(CLOSE) {
            let inner = content[body..body + end].trim();
            if !inner.is_empty() {
                return inner;
            }
        }
    }
    let trimmed = content.trim();
    if trimmed.is_empty() { "会话" } else { trimmed }
}

fn is_interrupted(content: &str) -> bool {
    const PREFIX: &str = "error: the stream was interrupted";
    content.len() >= PREFIX.len()
        && content.is_char_boundary(PREFIX.len())
        && content[..PREFIX.len()].eq_ignore_ascii_case(PREFIX)
}

fn extract_selected_model(content: &str) -> Option<&str> {
    const MARKER: &str = "changed setting `Model Selection` from ";
    let idx = content.find(MARKER)?;
    let rest = &content[idx + MARKER.len()..];
    let to_idx = rest.find(" to ")?;
    let after = &rest[to_idx + 4..];
    let line_end = after.find('\n').unwrap_or(after.len());
    let dot_idx = after[..line_end].find('.')?;
    let model = after[..dot_idx].trim();
    if model.is_empty() { None } else { Some(model) }
}

fn extract_marker_time(content: &str, marker: &str) -> Option<Result<f64, ()>> {
    let idx = content.find(marker)?;
    let rest = &content[idx + marker.len()..];
    let end = rest.find(['\r', '\n']).unwrap_or(rest.len());
    let ts = rest[..end].trim();
    if ts.is_empty() {
        return None;
    }
    Some(parse_iso_ms(ts).map(|v| v as f64).ok_or(()))
}

fn strip_output_timestamps(content: &str) -> String {
    if !content.contains("At:") {
        return utf16_prefix(content, 1600);
    }
    let mut out = String::with_capacity(content.len().min(1800));
    let mut pos = 0usize;
    let bytes = content.as_bytes();
    while pos < bytes.len() {
        let nl = memchr::memchr(b'\n', &bytes[pos..]).map(|i| pos + i);
        let line_end = nl.unwrap_or(bytes.len());
        let line = &content[pos..line_end];
        if !line.starts_with("Created At:") && !line.starts_with("Completed At:") {
            out.push_str(line);
            if nl.is_some() {
                out.push('\n');
            }
            if out.len() >= 6400 {
                break;
            }
        }
        pos = line_end + 1;
    }
    utf16_prefix(&out, 1600)
}

fn posix_basename(p: &str) -> &str {
    let norm = p.trim_end_matches(['/', '\\']);
    if norm.is_empty() {
        return "";
    }
    norm.rsplit(['/', '\\']).next().unwrap_or(norm)
}

fn classify_call(call: &RawToolCall<'_>) -> (&'static str, &'static str, String, String, String) {
    let name = call
        .name
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or("tool")
        .to_string();
    let mut args_map = call
        .args
        .and_then(|rv| serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(rv.get()).ok())
        .unwrap_or_default();

    let needs_unwrap = args_map
        .values()
        .any(|v| v.as_str().is_some_and(|s| s.starts_with('"')));
    if needs_unwrap {
        for v in args_map.values_mut() {
            if let Some(s) = v.as_str()
                && s.starts_with('"')
                && let Ok(decoded) = serde_json::from_str::<serde_json::Value>(s)
            {
                *v = decoded;
            }
        }
    }

    let get_s = |k: &str| args_map.get(k).and_then(|v| v.as_str()).unwrap_or("");
    let path = ["Path", "AbsolutePath", "DirectoryPath", "TargetFile"]
        .into_iter()
        .map(get_s)
        .find(|s| !s.is_empty())
        .unwrap_or("");
    let file = posix_basename(path);

    let (group_key, group_label, item_label) =
        if name.contains("run_command") || name.contains("command_status") {
            let lbl = [get_s("toolSummary"), get_s("CommandLine")]
                .into_iter()
                .find(|s| !s.is_empty())
                .unwrap_or(&name);
            ("commands", "命令", lbl.to_string())
        } else if name.contains("read_file")
            || name.contains("view_file")
            || name.contains("list_dir")
        {
            ("reads", "文件读取", if file.is_empty() { name.clone() } else { file.to_string() })
        } else if name.contains("write_file")
            || name.contains("edit_file")
            || name.contains("replace_file")
        {
            ("edits", "文件修改", if file.is_empty() { name.clone() } else { file.to_string() })
        } else if name.contains("search") || name.contains("find_by_name") {
            let lbl = [get_s("query"), get_s("Query"), get_s("Pattern")]
                .into_iter()
                .find(|s| !s.is_empty())
                .unwrap_or(&name);
            ("searches", "搜索", lbl.to_string())
        } else {
            ("other", "工具调用", name.clone())
        };

    let detail_title = {
        let cmd = get_s("CommandLine");
        if !cmd.is_empty() {
            cmd.to_string()
        } else if !path.is_empty() {
            path.to_string()
        } else {
            serde_json::to_string(&args_map).unwrap_or_else(|_| "{}".to_string())
        }
    };

    (group_key, group_label, item_label, detail_title, name)
}

fn has_update_steps(step: &RawStep<'_>) -> bool {
    let Some(calls) = step.tool_calls.as_deref() else {
        return false;
    };
    calls.iter().any(|c| {
        let name = c.name.as_deref().unwrap_or("");
        name == "update_steps" || name.ends_with(":update_steps") || name.ends_with(".update_steps")
    })
}

fn parse_db_times(db_times_json: Option<&str>) -> HashMap<i64, DbTiming> {
    let mut map = HashMap::new();
    let Some(raw) = db_times_json else {
        return map;
    };
    let Ok(parsed) = serde_json::from_str::<HashMap<String, RawDbTiming>>(raw) else {
        return map;
    };
    for (k, v) in parsed {
        if let Ok(idx) = k.parse::<i64>() {
            map.insert(
                idx,
                DbTiming {
                    created_ms: v.created_ms.filter(|x| x.is_finite()),
                    started_ms: v.started_ms.filter(|x| x.is_finite()),
                    completed_ms: v.completed_ms.filter(|x| x.is_finite()),
                    finished_ms: v.finished_ms.filter(|x| x.is_finite()),
                    viewable_ms: v.viewable_ms.filter(|x| x.is_finite()),
                },
            );
        }
    }
    map
}

fn parse_session_transcript_inner(path: &str, db_times_json: Option<&str>) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let text = std::str::from_utf8(&bytes).ok()?;
    let db_times = parse_db_times(db_times_json);
    let mut steps: Vec<ParsedStep<'_>> = Vec::with_capacity(text.len() / 256);
    let mut start = 0usize;
    for end in memchr::memchr_iter(b'\n', &bytes).chain(std::iter::once(bytes.len())) {
        let mut s = start;
        let mut e = end;
        while s < e && bytes[s].is_ascii_whitespace() {
            s += 1;
        }
        while e > s && bytes[e - 1].is_ascii_whitespace() {
            e -= 1;
        }
        if e > s {
            let line = &text[s..e];
            if let Ok(step) = serde_json::from_str::<RawStep<'_>>(line) {
                steps.push(ParsedStep { raw_line: line, step });
            }
        }
        start = end + 1;
    }

    let mut turns: Vec<TurnOut<'_>> = Vec::new();
    let mut errors: Vec<ErrorOut<'_>> = Vec::new();
    let mut model_name = String::new();
    let mut latest_input = 0.0f64;
    let mut latest_cache = 0.0f64;
    let mut latest_output = 0.0f64;
    let mut total_input = 0.0f64;
    let mut total_cache = 0.0f64;
    let mut total_output = 0.0f64;
    let mut orphan_tool_count = 0u64;
    let mut model_time_ms = 0.0f64;
    let mut timed_output_tokens = 0.0f64;
    let mut generation_time_ms = 0.0f64;
    let mut ttfts: Vec<f64> = Vec::new();
    let mut tool_intervals: Vec<(f64, f64)> = Vec::new();

    for i in 0..steps.len() {
        let step = &steps[i].step;
        let step_index = step.step_index;
        let timing = step_index.and_then(|idx| db_times.get(&idx)).copied();
        let step_type = step.step_type.as_deref().unwrap_or("");
        let content = step.content.as_deref().unwrap_or("");

        let created_ms = if let Some(cm) = timing.and_then(|t| t.created_ms) {
            Some(cm)
        } else if let Some(ca) = step.created_at.as_deref().filter(|s| !s.is_empty()) {
            Some(parse_iso_ms(ca)? as f64)
        } else {
            None
        };
        let completed_ms = timing.and_then(|t| t.completed_ms.or(t.finished_ms));

        if step_type == "USER_INPUT" {
            if is_interrupted(content) {
                continue;
            }
            if let Some(sel) = extract_selected_model(content) {
                model_name = sel.to_string();
            }
            let cleaned = clean_prompt_str(content);
            let prompt_cow = match &step.content {
                Some(Cow::Borrowed(orig)) if cleaned.len() == orig.len() => Cow::Borrowed(*orig),
                _ => Cow::Owned(cleaned.to_string()),
            };
            let first_line = cleaned.split('\n').next().unwrap_or(cleaned);
            turns.push(TurnOut {
                turn_number: turns.len() + 1,
                step_index_start: step_index,
                step_index_end: step_index,
                prompt: prompt_cow,
                prompt_title: utf16_prefix(first_line, 90),
                started_at_ms: created_ms,
                started_at_iso: created_ms.and_then(format_iso_ms),
                completed_at_ms: None,
                completed_at_iso: None,
                duration_ms: None,
                worked_duration_ms: None,
                input_tokens: 0.0,
                cache_read_tokens: 0.0,
                output_tokens: 0.0,
                context_tokens: 0.0,
                step_count: 0,
                tool_calls: Vec::new(),
                tool_groups: [],
                assistant_preview: String::new(),
                status: "running",
                selected_model: model_name.clone(),
                step_model: None,
            });
            continue;
        }

        if let Some(turn) = turns.last_mut() {
            turn.step_count += 1;
            turn.step_index_end = step_index;
            if matches!(step_type, "PLANNER_RESPONSE" | "GENERIC" | "ERROR_MESSAGE")
                && let Some(cm) = completed_ms
                && cm > turn.completed_at_ms.unwrap_or(0.0)
            {
                turn.completed_at_ms = Some(cm);
            }
        }

        if step_type == "PLANNER_RESPONSE" {
            let input = pos(step.input_tokens);
            let cached = pos(step.cache_read_tokens);
            let output = pos(step.output_tokens);
            total_input += input;
            total_cache += cached;
            total_output += output;
            if input + cached + output > 0.0 {
                latest_input = input;
                latest_cache = cached;
                latest_output = output;
            }
            let duration =
                elapsed_ms(created_ms, timing.and_then(|t| t.finished_ms.or(t.completed_ms)));
            let ttft = elapsed_ms(created_ms, timing.and_then(|t| t.viewable_ms));
            if output > 0.0 {
                model_time_ms += duration.unwrap_or(0.0);
                if let Some(stream_ms) = elapsed_ms(
                    timing.and_then(|t| t.viewable_ms),
                    timing.and_then(|t| t.finished_ms),
                ) && stream_ms > 0.0
                {
                    timed_output_tokens += output;
                    generation_time_ms += stream_ms;
                    if let Some(tv) = ttft {
                        ttfts.push(tv);
                    }
                }
            }

            let has_calls = step.tool_calls.as_ref().is_some_and(|c| !c.is_empty());
            if let Some(turn) = turns.last_mut() {
                turn.status = "running";
                if let Some(m) = step.model.as_deref().filter(|s| !s.is_empty()) {
                    turn.step_model = Some(m.to_string());
                }
                turn.input_tokens += input;
                turn.cache_read_tokens += cached;
                turn.output_tokens += output;
                if input + cached + output > 0.0 {
                    turn.context_tokens = input + cached;
                }
                if !content.is_empty() {
                    turn.assistant_preview = utf16_prefix(content, 240);
                }
            }

            if let Some(calls) = step.tool_calls.as_deref() {
                let idx_str = step_index.map(|x| x.to_string()).unwrap_or_default();
                for (c, call) in calls.iter().enumerate() {
                    let r = steps.get(i + 1 + c).map(|ps| &ps.step);
                    let r_content = match r.and_then(|x| x.step_type.as_deref()) {
                        Some("GENERIC") => r.and_then(|x| x.content.as_deref()).unwrap_or(""),
                        _ => "",
                    };
                    let r_timing = r
                        .and_then(|x| x.step_index)
                        .and_then(|idx| db_times.get(&idx))
                        .copied();
                    let start_ms = if let Some(sm) = r_timing.and_then(|t| t.started_ms) {
                        Some(sm)
                    } else {
                        match extract_marker_time(r_content, "Created At:") {
                            Some(Ok(v)) => Some(v),
                            Some(Err(())) => return None,
                            None => None,
                        }
                    };
                    let end_ms = if let Some(em) = r_timing.and_then(|t| t.completed_ms) {
                        Some(em)
                    } else {
                        match extract_marker_time(r_content, "Completed At:") {
                            Some(Ok(v)) => Some(v),
                            Some(Err(())) => return None,
                            None => None,
                        }
                    };
                    let dur = elapsed_ms(start_ms, end_ms);
                    if dur.is_some()
                        && let (Some(sm), Some(em)) = (start_ms, end_ms)
                    {
                        tool_intervals.push((sm, em));
                    }
                    if let Some(turn) = turns.last_mut() {
                        if let Some(em) = end_ms
                            && em > turn.completed_at_ms.unwrap_or(0.0)
                        {
                            turn.completed_at_ms = Some(em);
                        }
                        let (group_key, group_label, item_label, detail_title, tool_name) =
                            classify_call(call);
                        turn.tool_calls.push(ToolCallOut {
                            id: format!("step-{idx_str}-tool-{c}"),
                            step_index,
                            group_key,
                            group_label,
                            item_label,
                            detail_title,
                            tool_name,
                            started_at_iso: start_ms.and_then(format_iso_ms),
                            completed_at_iso: end_ms.and_then(format_iso_ms),
                            duration_ms: dur,
                            output_preview: strip_output_timestamps(r_content),
                        });
                    } else {
                        orphan_tool_count += 1;
                    }
                }
            }

            if let Some(turn) = turns.last_mut()
                && !has_calls
                && !content.is_empty()
            {
                turn.status = "complete";
            }
        }

        if step_type == "ERROR_MESSAGE" {
            if let Some(turn) = turns.last_mut() {
                turn.status = "error";
            }
            let id_idx = step_index.map(|x| x.to_string()).unwrap_or_default();
            errors.push(ErrorOut {
                id: format!("step-{id_idx}"),
                timestamp_ms: created_ms,
                message: Cow::Owned(content.to_string()),
                step_index,
            });
        }
    }

    tool_intervals.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut tool_time_ms = 0.0f64;
    let mut current: Option<(f64, f64)> = None;
    for next in &tool_intervals {
        match current {
            None => current = Some(*next),
            Some((cs, ce)) if next.0 > ce => {
                tool_time_ms += ce - cs;
                current = Some(*next);
            }
            Some((cs, ce)) => current = Some((cs, ce.max(next.1))),
        }
    }
    if let Some((cs, ce)) = current {
        tool_time_ms += ce - cs;
    }

    let last_turn_start = turns.last().and_then(|t| t.step_index_start);
    let mut progress_steps: Vec<&RawValue> = Vec::new();
    for ps in &steps {
        let in_last_turn = match (last_turn_start, ps.step.step_index) {
            (Some(ls), Some(si)) => si >= ls,
            _ => false,
        };
        if (in_last_turn || has_update_steps(&ps.step))
            && let Ok(rv) = serde_json::from_str::<&RawValue>(ps.raw_line)
        {
            progress_steps.push(rv);
        }
    }

    let out = SessionAggOut {
        turns,
        errors,
        step_count: steps.len(),
        model_name,
        latest_input,
        latest_cache,
        latest_output,
        total_input,
        total_cache,
        total_output,
        orphan_tool_count,
        model_time_ms,
        timed_output_tokens,
        generation_time_ms,
        ttfts,
        tool_time_ms,
        has_tool_intervals: !tool_intervals.is_empty(),
        progress_steps,
    };
    serde_json::to_string(&out).ok()
}

#[napi]
pub fn parse_session_transcript(path: String, db_times_json: Option<String>) -> Option<String> {
    parse_session_transcript_inner(&path, db_times_json.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn parses_iso_and_aggregates_turns_and_tools() {
        let ms = parse_iso_ms("2026-12-01T00:00:01.250Z").unwrap();
        assert_eq!(format_iso_ms(ms as f64).as_deref(), Some("2026-12-01T00:00:01.250Z"));
        let off = parse_iso_ms("2026-12-01T07:00:01+07:00").unwrap();
        assert_eq!(format_iso_ms(off as f64).as_deref(), Some("2026-12-01T00:00:01.000Z"));
        assert!(parse_iso_ms("not-a-date").is_none());

        let file = std::env::temp_dir().join(format!("agy-sp-test-{}.jsonl", std::process::id()));
        let lines = [
            r#"{"step_index":0,"type":"USER_INPUT","created_at":"2026-12-01T00:00:00Z","content":"<USER_REQUEST>\nHello 🚀 world\n</USER_REQUEST>"}"#,
            r#"{"step_index":1,"type":"PLANNER_RESPONSE","created_at":"2026-12-01T00:00:01Z","content":"Done","model":"gemini-2.5-pro","input_tokens":100,"cache_read_tokens":20,"output_tokens":50,"tool_calls":[{"name":"read_file","args":{"Path":"\"src/a.ts\""}}]}"#,
            r#"{"step_index":2,"type":"GENERIC","content":"Created At: 2026-12-01T00:00:01Z\nCompleted At: 2026-12-01T00:00:03Z\nfile body"}"#,
            r#"{"step_index":3,"type":"ERROR_MESSAGE","created_at":"2026-12-01T00:00:04Z","content":"boom"}"#,
            r#"{malformed line"#,
        ];
        std::fs::write(&file, lines.join("\n")).unwrap();
        let raw = parse_session_transcript_inner(file.to_str().unwrap(), None).unwrap();
        let _ = std::fs::remove_file(&file);
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["stepCount"], 4);
        assert_eq!(parsed["turns"].as_array().unwrap().len(), 1);
        assert_eq!(parsed["turns"][0]["prompt"], "Hello 🚀 world");
        assert_eq!(parsed["turns"][0]["toolCalls"][0]["itemLabel"], "a.ts");
        assert_eq!(parsed["turns"][0]["toolCalls"][0]["durationMs"], 2000.0);
        assert_eq!(parsed["turns"][0]["toolCalls"][0]["outputPreview"], "file body");
        assert_eq!(parsed["toolTimeMs"], 2000.0);
        assert_eq!(parsed["errors"].as_array().unwrap().len(), 1);
        assert_eq!(parsed["turns"][0]["status"], "error");
    }
}
