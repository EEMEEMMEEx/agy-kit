//! The Rust port of `packages/patcher/src/proxy/artifactMetadata.ts`.
#![forbid(unsafe_code)]

use crate::js;
use serde_json::{Map, Value, json};

const PRIMITIVE_MARKERS: [&str; 4] = ["$undefined", "$utf16", "$num", "$bigint"];
const METADATA_DESCRIPTIONS: [&str; 2] = [
    "Metadata that defines artifact properties. Required when creating an artifact file.",
    "Metadata updates if updating an artifact file, leave blank if not updating an artifact. Should be updated if the content is changing meaningfully.",
];
const WORKSPACE_PREFIX: &str = "The user has ";
const WORKSPACE_SUFFIX: &str = " active workspaces, each defined by a URI and a CorpusName. Multiple URIs potentially map to the same CorpusName. The mapping is shown as follows in the format [URI] -> [CorpusName]:";
const ROOT_PREFIX: &str = "Artifact Directory Path: ";
const METADATA_KEYS: [&str; 3] = ["Summary", "UserFacing", "RequestFeedback"];

fn marker(v: &Value, keys: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.len() == 1 && keys.iter().any(|k| o.contains_key(*k)))
}
fn obj(v: &Value) -> Option<&Map<String, Value>> {
    if marker(v, &PRIMITIVE_MARKERS) {
        None
    } else {
        v.as_object()
    }
}
fn prop<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    obj(v)?.get(key).filter(|x| !js::is_undefined(x))
}
fn owns(v: &Value, key: &str) -> bool {
    obj(v).is_some_and(|o| o.contains_key(key))
}
fn is_string(v: &Value) -> bool {
    js::string_units(v).is_some()
}
fn as_text(v: &Value) -> Option<String> {
    js::string_units(v).map(|u| String::from_utf16_lossy(&u))
}
fn typed(v: Option<&Value>, ty: &str) -> bool {
    v.and_then(obj)
        .and_then(|o| o.get("type"))
        .and_then(Value::as_str)
        .is_some_and(|s| s.eq_ignore_ascii_case(ty))
}
fn required_includes(schema: &Value, key: &str) -> bool {
    prop(schema, "required")
        .and_then(Value::as_array)
        .is_some_and(|a| a.iter().any(|v| v.as_str() == Some(key)))
}

fn is_js_ws(u: u16) -> bool {
    matches!(
        u,
        0x0009..=0x000D | 0x0020 | 0x00A0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF
    )
}
fn trim_units(mut u: &[u16]) -> &[u16] {
    while u.first().is_some_and(|&c| is_js_ws(c)) {
        u = &u[1..];
    }
    while u.last().is_some_and(|&c| is_js_ws(c)) {
        u = &u[..u.len() - 1];
    }
    u
}
fn split_lines(units: &[u16]) -> Vec<Vec<u16>> {
    let mut lines = Vec::new();
    let mut current = Vec::new();
    let mut i = 0;
    while i < units.len() {
        if units[i] == b'\n' as u16 {
            lines.push(std::mem::take(&mut current));
            i += 1;
        } else if units[i] == b'\r' as u16 && units.get(i + 1) == Some(&(b'\n' as u16)) {
            lines.push(std::mem::take(&mut current));
            i += 2;
        } else {
            current.push(units[i]);
            i += 1;
        }
    }
    lines.push(current);
    lines
}
fn nonblank(line: &str) -> bool {
    !line.trim_matches(|c: char| is_js_ws(c as u16)).is_empty()
}

fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = bytes.get(i + 1).copied().zip(bytes.get(i + 2).copied())?;
            let hi = (hex.0 as char).to_digit(16)?;
            let lo = (hex.1 as char).to_digit(16)?;
            out.push((hi * 16 + lo) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}
fn file_uri_path(raw: &str) -> Option<String> {
    let rest = &raw[5..];
    let (authority, path) = if let Some(after) = rest.strip_prefix("//") {
        let end = after.find(['/', '?', '#']).unwrap_or(after.len());
        (Some(&after[..end]), &after[end..])
    } else {
        (None, rest)
    };
    if authority.is_some_and(|a| a.contains('@') || a.contains(':')) {
        return None;
    }
    if path.contains('?') || path.contains('#') {
        return None;
    }
    if raw.split('/').any(|s| s == "." || s == "..") || raw.contains('\\') {
        return None;
    }
    let lower = raw.to_ascii_lowercase();
    if lower.contains("%2f") || lower.contains("%5c") || lower.contains("%2e") {
        return None;
    }
    let decoded = percent_decode(path)?;
    let host = authority.unwrap_or("");
    if !host.is_empty() && !host.eq_ignore_ascii_case("localhost") {
        Some(format!(
            "\\\\{}{}",
            host.to_lowercase(),
            decoded.replace('/', "\\")
        ))
    } else if decoded.len() >= 3 {
        let b = decoded.as_bytes();
        if b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':' && b.get(3) == Some(&b'/') {
            Some(decoded[1..].to_string())
        } else {
            Some(decoded)
        }
    } else {
        Some(decoded)
    }
}

#[derive(Clone, PartialEq, Eq)]
struct Abs {
    style: &'static str,
    value: String,
}
impl Abs {
    fn to_value(&self) -> Value {
        json!({ "style": self.style, "value": self.value })
    }
}
fn absolute_path(value: &Value, uri: bool) -> Option<Abs> {
    let units = js::string_units(value)?;
    if units.len() > 32_768 || trim_units(&units) != units.as_slice() {
        return None;
    }
    let mut text = String::from_utf16_lossy(&units);
    if uri && text.starts_with("file:") {
        text = file_uri_path(&text)?;
    }
    if text
        .chars()
        .any(|c| (c as u32) <= 0x1f || c == '\u{7f}' || c == '<' || c == '>')
    {
        return None;
    }
    let bytes = text.as_bytes();
    let drive = bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/');
    let unc = text.starts_with("\\\\") && {
        let mut parts = text[2..].split(['\\', '/']).filter(|p| !p.is_empty());
        parts.next().is_some() && parts.next().is_some()
    };
    if drive || unc {
        if text.starts_with("\\\\?\\")
            || text.starts_with("\\\\?/")
            || text.starts_with("\\\\.\\")
            || text.starts_with("\\\\./")
        {
            return None;
        }
        let rest = if drive { &text[2..] } else { &text };
        if rest
            .chars()
            .any(|c| matches!(c, '|' | '"' | '?' | ':' | '*'))
        {
            return None;
        }
        let segments: Vec<&str> = rest.split(['\\', '/']).filter(|s| !s.is_empty()).collect();
        if segments
            .iter()
            .any(|s| *s == "." || *s == ".." || s.ends_with(' ') || s.ends_with('.'))
        {
            return None;
        }
        let normalized = normalize_windows(&text);
        Some(Abs {
            style: "windows",
            value: normalized.trim_end_matches(['\\', '/']).to_lowercase(),
        })
    } else {
        if !text.starts_with('/') || text.starts_with("//") || text.contains('\\') {
            return None;
        }
        if text.split('/').any(|s| s == "." || s == "..") {
            return None;
        }
        let normalized = normalize_posix(&text);
        Some(Abs {
            style: "posix",
            value: normalized.trim_end_matches('/').to_string(),
        })
    }
}
fn normalize_windows(text: &str) -> String {
    let slashed = text.replace('/', "\\");
    let (prefix, tail): (String, &str) = if let Some(rest) = slashed.strip_prefix("\\\\") {
        let mut indices = rest.match_indices('\\').filter(|(i, _)| *i > 0);
        let Some((first, _)) = indices.next() else {
            return slashed;
        };
        let after = &rest[first + 1..];
        let second = after.find('\\').unwrap_or(after.len());
        (
            format!("\\\\{}\\{}", &rest[..first], &after[..second]),
            &after[second..],
        )
    } else if slashed.len() >= 2
        && slashed.as_bytes()[0].is_ascii_alphabetic()
        && slashed.as_bytes()[1] == b':'
    {
        let (prefix, rest) = slashed.split_at(2);
        (prefix.to_string(), rest)
    } else {
        (String::new(), &slashed[..])
    };
    let mut stack: Vec<&str> = Vec::new();
    for seg in tail.split('\\') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            stack.pop();
        } else {
            stack.push(seg);
        }
    }
    let joined = stack.join("\\");
    if joined.is_empty() {
        prefix
    } else {
        format!("{}\\{}", prefix, joined)
    }
}
fn normalize_posix(text: &str) -> String {
    let mut stack: Vec<&str> = Vec::new();
    for seg in text.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            stack.pop();
        } else {
            stack.push(seg);
        }
    }
    if stack.is_empty() {
        "/".into()
    } else {
        format!("/{}", stack.join("/"))
    }
}
fn contains(directory: &Abs, target: &Abs) -> bool {
    if directory.style != target.style {
        return false;
    }
    let sep = if directory.style == "windows" {
        "\\"
    } else {
        "/"
    };
    let base = directory.value.trim_end_matches(['\\', '/']);
    target.value == directory.value || target.value.starts_with(&format!("{}{}", base, sep))
}

fn workspace_count(line: &str) -> Option<usize> {
    let rest = line.strip_prefix(WORKSPACE_PREFIX)?;
    let end = rest.find(|c: char| !c.is_ascii_digit())?;
    let digits = &rest[..end];
    if digits.is_empty() || digits.len() > 3 || !matches!(digits.as_bytes()[0], b'1'..=b'9') {
        return None;
    }
    if !rest[end..].starts_with(WORKSPACE_SUFFIX) {
        return None;
    }
    digits.parse().ok()
}
fn native_optional_metadata(name: &str, schema: &Value) -> bool {
    if ![
        "write_to_file",
        "replace_file_content",
        "multi_replace_file_content",
    ]
    .contains(&name)
    {
        return false;
    }
    if obj(schema).is_none() {
        return false;
    }
    let Some(properties) = prop(schema, "properties").and_then(obj) else {
        return false;
    };
    if !typed(Some(schema), "object") || !prop(schema, "required").is_some_and(Value::is_array) {
        return false;
    }
    if [
        "$ref",
        "allOf",
        "anyOf",
        "oneOf",
        "not",
        "if",
        "then",
        "else",
        "dependencies",
        "dependentRequired",
        "dependentSchemas",
    ]
    .iter()
    .any(|k| owns(schema, k))
    {
        return false;
    }
    if !required_includes(schema, "TargetFile")
        || required_includes(schema, "ArtifactMetadata")
        || !typed(properties.get("TargetFile"), "string")
    {
        return false;
    }
    let Some(metadata) = properties.get("ArtifactMetadata") else {
        return false;
    };
    let Some(fields) = prop(metadata, "properties").and_then(obj) else {
        return false;
    };
    if !typed(Some(metadata), "object")
        || !prop(metadata, "description")
            .and_then(Value::as_str)
            .is_some_and(|d| METADATA_DESCRIPTIONS.contains(&d))
    {
        return false;
    }
    if !typed(fields.get("Summary"), "string")
        || !typed(fields.get("UserFacing"), "boolean")
        || !typed(fields.get("RequestFeedback"), "boolean")
    {
        return false;
    }
    let Some(required) = prop(metadata, "required").and_then(Value::as_array) else {
        return false;
    };
    if !METADATA_KEYS
        .iter()
        .all(|k| required.iter().any(|v| v.as_str() == Some(k)))
    {
        return false;
    }
    let payload: &[&str] = match name {
        "write_to_file" => &["CodeContent"],
        "replace_file_content" => &["TargetContent", "ReplacementContent"],
        _ => &["ReplacementChunks"],
    };
    payload.iter().all(|key| {
        required_includes(schema, key)
            && typed(
                properties.get(*key),
                if *key == "ReplacementChunks" {
                    "array"
                } else {
                    "string"
                },
            )
    })
}

/// Port of `collectArtifactContext` (`packages/patcher/src/proxy/artifactMetadata.ts:144`).
pub fn collect_artifact_context(body: Value, schemas: Value) -> Result<Option<Value>, String> {
    let Some(instruction) = prop(&body, "systemInstruction") else {
        return Ok(None);
    };
    let Some(parts) = prop(instruction, "parts").and_then(Value::as_array) else {
        return Ok(None);
    };
    let mut units = Vec::new();
    for part in parts {
        if let Some(text) = prop(part, "text").and_then(js::string_units) {
            units.extend_from_slice(&text);
        }
    }
    if units.len() > 2 * 1024 * 1024 {
        return Ok(None);
    }
    let lines = split_lines(&units);
    let text: Vec<String> = lines.iter().map(|l| String::from_utf16_lossy(l)).collect();
    let starts: Vec<usize> = text
        .iter()
        .enumerate()
        .filter(|(_, l)| l.as_str() == "<artifacts>")
        .map(|(i, _)| i)
        .collect();
    let ends: Vec<usize> = text
        .iter()
        .enumerate()
        .filter(|(_, l)| l.as_str() == "</artifacts>")
        .map(|(i, _)| i)
        .collect();
    if starts.len() != 1 || ends.len() != 1 || ends[0] <= starts[0] {
        return Ok(None);
    }
    let roots: Vec<&str> = text[starts[0] + 1..ends[0]]
        .iter()
        .map(String::as_str)
        .filter(|l| l.starts_with(ROOT_PREFIX))
        .collect();
    if roots.len() != 1 {
        return Ok(None);
    }
    let Some(directory) = absolute_path(
        &Value::String(roots[0][ROOT_PREFIX.len()..].to_string()),
        false,
    ) else {
        return Ok(None);
    };
    let headers: Vec<(usize, usize)> = text
        .iter()
        .enumerate()
        .filter_map(|(i, l)| workspace_count(l).map(|n| (i, n)))
        .collect();
    if headers.len() != 1 {
        return Ok(None);
    }
    let (header, count) = headers[0];
    let mappings: Vec<&str> = text[header + 1..]
        .iter()
        .map(String::as_str)
        .filter(|l| nonblank(l))
        .take(count)
        .collect();
    if mappings.len() != count {
        return Ok(None);
    }
    let mut workspaces = Vec::with_capacity(count);
    for mapping in mappings {
        let pieces: Vec<&str> = mapping.split(" -> ").collect();
        if pieces.len() != 2 || !nonblank(pieces[1]) {
            return Ok(None);
        }
        let Some(workspace) = absolute_path(&Value::String(pieces[0].to_string()), true) else {
            return Ok(None);
        };
        if workspace.style != directory.style {
            return Ok(None);
        }
        workspaces.push(workspace);
    }
    let entries: Vec<(Value, Value)> = match &schemas {
        Value::Object(o) if o.len() == 1 && o.get("$map").is_some_and(Value::is_array) => o["$map"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|p| {
                        let pair = p.as_array()?;
                        Some((pair.first()?.clone(), pair.get(1)?.clone()))
                    })
                    .collect()
            })
            .unwrap_or_default(),
        _ => return Err("TypeError: schemas is not iterable".into()),
    };
    let mut tools = Vec::new();
    for (name, schema) in entries {
        if let Some(name) = name.as_str()
            && native_optional_metadata(name, &schema)
            && !tools.iter().any(|t: &String| t == name)
        {
            tools.push(name.to_string());
        }
    }
    if tools.is_empty() {
        return Ok(None);
    }
    Ok(Some(json!({
        "artifactDirectory": directory.to_value(),
        "workspaces": workspaces.iter().map(Abs::to_value).collect::<Vec<_>>(),
        "tools": { "$set": tools },
    })))
}

struct Ctx {
    directory: Abs,
    workspaces: Vec<Abs>,
    tools: Vec<String>,
}
fn abs_from_value(v: &Value) -> Option<Abs> {
    let style = prop(v, "style")?.as_str()?;
    let value = prop(v, "value")?.as_str()?;
    Some(Abs {
        style: if style == "windows" {
            "windows"
        } else {
            "posix"
        },
        value: value.to_string(),
    })
}
fn context_from(v: &Value) -> Option<Ctx> {
    let directory = abs_from_value(prop(v, "artifactDirectory")?)?;
    let workspaces = prop(v, "workspaces")?
        .as_array()?
        .iter()
        .map(abs_from_value)
        .collect::<Option<Vec<_>>>()?;
    let tools = match prop(v, "tools")? {
        Value::Object(o) if o.len() == 1 && o.get("$set").is_some_and(Value::is_array) => o["$set"]
            .as_array()?
            .iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect(),
        _ => return None,
    };
    Some(Ctx {
        directory,
        workspaces,
        tools,
    })
}
fn normalize_candidate(candidate: &Value, ctx: &Ctx) -> (Value, bool) {
    let Some(record) = obj(candidate) else {
        return (candidate.clone(), false);
    };
    let Some(content) = record.get("content").and_then(obj) else {
        return (candidate.clone(), false);
    };
    let Some(parts) = content.get("parts").and_then(Value::as_array) else {
        return (candidate.clone(), false);
    };
    let mut changed = false;
    let mut out_parts = Vec::with_capacity(parts.len());
    for part in parts {
        let Some(item) = obj(part) else {
            out_parts.push(part.clone());
            continue;
        };
        let Some(call) = item.get("functionCall").and_then(obj) else {
            out_parts.push(part.clone());
            continue;
        };
        let Some(name) = call.get("name").and_then(as_text) else {
            out_parts.push(part.clone());
            continue;
        };
        if !ctx.tools.contains(&name) {
            out_parts.push(part.clone());
            continue;
        }
        let Some(args) = call.get("args").and_then(obj) else {
            out_parts.push(part.clone());
            continue;
        };
        if !owns(&Value::Object(args.clone()), "ArtifactMetadata") {
            out_parts.push(part.clone());
            continue;
        }
        let Some(raw_target) = args.get("TargetFile") else {
            out_parts.push(part.clone());
            continue;
        };
        let Some(target) = absolute_path(raw_target, false) else {
            out_parts.push(part.clone());
            continue;
        };
        let Some(metadata) = args.get("ArtifactMetadata").and_then(obj) else {
            out_parts.push(part.clone());
            continue;
        };
        if !is_string(raw_target)
            || as_text(raw_target).is_some_and(|t| t.ends_with('\\') || t.ends_with('/'))
        {
            out_parts.push(part.clone());
            continue;
        }
        if metadata
            .keys()
            .any(|k| !METADATA_KEYS.contains(&k.as_str()))
            || !is_string(metadata.get("Summary").unwrap_or(&Value::Null))
            || !metadata.get("UserFacing").is_some_and(Value::is_boolean)
            || !metadata
                .get("RequestFeedback")
                .is_some_and(Value::is_boolean)
        {
            out_parts.push(part.clone());
            continue;
        }
        if contains(&ctx.directory, &target)
            || !ctx
                .workspaces
                .iter()
                .any(|w| target.value != w.value && contains(w, &target))
        {
            out_parts.push(part.clone());
            continue;
        }
        let mut normalized = args.clone();
        normalized.remove("ArtifactMetadata");
        let mut new_call = call.clone();
        new_call.insert("args".into(), Value::Object(normalized));
        let mut new_item = item.clone();
        new_item.insert("functionCall".into(), Value::Object(new_call));
        out_parts.push(Value::Object(new_item));
        changed = true;
    }
    if !changed {
        return (candidate.clone(), false);
    }
    let mut new_content = content.clone();
    new_content.insert("parts".into(), Value::Array(out_parts));
    let mut new_record = record.clone();
    new_record.insert("content".into(), Value::Object(new_content));
    (Value::Object(new_record), true)
}

/// Port of `normalizeArtifactCandidate` (`packages/patcher/src/proxy/artifactMetadata.ts:180`).
pub fn normalize_artifact_candidate(
    candidate: Value,
    context: Option<Value>,
) -> Result<Value, String> {
    let Some(ctx) = context.as_ref().and_then(context_from) else {
        return Ok(candidate);
    };
    Ok(normalize_candidate(&candidate, &ctx).0)
}

/// Port of `normalizeArtifactResponse` (`packages/patcher/src/proxy/artifactMetadata.ts:221`).
pub fn normalize_artifact_response(
    response: Value,
    context: Option<Value>,
) -> Result<Value, String> {
    let Some(ctx) = context.as_ref().and_then(context_from) else {
        return Ok(response);
    };
    let Some(record) = obj(&response) else {
        return Ok(response);
    };
    let Some(candidates) = record.get("candidates").and_then(Value::as_array) else {
        return Ok(response);
    };
    let mut changed = false;
    let mut out = Vec::with_capacity(candidates.len());
    for candidate in candidates {
        let (value, hit) = normalize_candidate(candidate, &ctx);
        changed |= hit;
        out.push(value);
    }
    if !changed {
        return Ok(response);
    }
    let mut new_record = record.clone();
    new_record.insert("candidates".into(), Value::Array(out));
    Ok(Value::Object(new_record))
}
