use std::collections::HashMap;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::settings::validate_compaction_effort;

const JS_MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

static SAFE_NAME_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[^A-Za-z0-9_-]").expect("valid safe name regex"));
static FETCHABLE_URI_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(?:https?:|data:|file:)").expect("valid uri regex"));
static DECIMAL_UINT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:0|[1-9]\d*)$").expect("valid decimal regex"));

const INTEGER_CONSTRAINTS: &[&str] = &[
    "minLength",
    "maxLength",
    "minItems",
    "maxItems",
    "minProperties",
    "maxProperties",
    "minContains",
    "maxContains",
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CoreTool {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parameters: Option<Value>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MappedConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compaction_effort: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top_p: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top_k: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stop_sequences: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct MappedRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub system: Option<String>,
    pub messages: Vec<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tools: Option<Map<String, Value>>,
    #[serde(flatten)]
    pub config: MappedConfig,
}

fn call_id(name: &str, idx: usize) -> String {
    let base = if name.is_empty() { "tool" } else { name };
    let replaced = SAFE_NAME_RE.replace_all(base, "_");
    let safe: String = replaced.chars().take(48).collect();
    format!("call_{safe}_{idx}")
}

fn parse_json_args(args: Option<&Value>) -> Value {
    match args {
        Some(Value::Object(_)) => args.cloned().unwrap_or_else(|| json!({})),
        Some(Value::String(s)) => serde_json::from_str(s).unwrap_or_else(|_| json!({})),
        _ => json!({}),
    }
}

fn part_to_openai_image(part: &Value) -> Option<Value> {
    let obj = part.as_object()?;
    let p_type = obj.get("type").and_then(|v| v.as_str());
    if matches!(p_type, Some("image") | Some("image_url")) {
        let url = obj
            .get("image_url")
            .and_then(|v| v.get("url"))
            .or_else(|| obj.get("url"))
            .and_then(|v| v.as_str())?;
        return Some(json!({ "type": "image_url", "image_url": { "url": url } }));
    }
    if let Some(inline) = obj.get("inlineData").and_then(|v| v.as_object())
        && let (Some(data), Some(mime)) = (
            inline.get("data").and_then(|v| v.as_str()),
            inline.get("mimeType").and_then(|v| v.as_str()),
        )
        && !data.is_empty()
        && !mime.is_empty()
    {
        return Some(json!({
            "type": "image_url",
            "image_url": { "url": format!("data:{mime};base64,{data}") }
        }));
    }
    if let Some(img) = obj.get("image").and_then(|v| v.as_str()) {
        let url = if img.starts_with("data:") {
            img.to_string()
        } else {
            format!("data:image/png;base64,{img}")
        };
        return Some(json!({ "type": "image_url", "image_url": { "url": url } }));
    }
    if let Some(fd) = obj.get("fileData").and_then(|v| v.as_object())
        && let (Some(uri), Some(_mime)) = (
            fd.get("fileUri").and_then(|v| v.as_str()),
            fd.get("mimeType").and_then(|v| v.as_str()),
        )
        && FETCHABLE_URI_RE.is_match(uri)
    {
        return Some(json!({ "type": "image_url", "image_url": { "url": uri } }));
    }
    None
}

pub fn map_contents_to_messages(
    contents: &[Value],
    system_instruction: Option<&str>,
) -> MappedRequest {
    let mut messages: Vec<Value> = Vec::new();
    let mut call_index = 0usize;
    let mut recent_call_ids: HashMap<String, Vec<String>> = HashMap::new();
    let mut pending_feedback: Vec<Value> = Vec::new();

    for content in contents {
        let raw_role = content
            .get("role")
            .and_then(|v| v.as_str())
            .unwrap_or("user");
        let role = if raw_role == "model" {
            "assistant"
        } else {
            raw_role
        };
        let parts = content
            .get("parts")
            .and_then(|v| v.as_array())
            .or_else(|| content.get("content").and_then(|v| v.as_array()));

        if parts.map(|p| p.is_empty()).unwrap_or(true)
            && let Some(text) = content.get("content").and_then(|v| v.as_str())
            && !text.is_empty()
        {
            messages.append(&mut pending_feedback);
            messages.push(json!({ "role": role, "content": text }));
            continue;
        }

        let mut thought_parts = String::new();
        let mut text_parts = String::new();
        let mut image_parts: Vec<Value> = Vec::new();
        let mut google_calls: Vec<&Value> = Vec::new();
        let mut google_results: Vec<&Value> = Vec::new();
        let mut sdk_calls: Vec<&Value> = Vec::new();
        let mut sdk_results: Vec<&Value> = Vec::new();

        if let Some(parts) = parts {
            for p in parts {
                let is_thought = p.get("thought").and_then(|v| v.as_bool()).unwrap_or(false);
                if let Some(text) = p.get("text").and_then(|v| v.as_str())
                    && !text.is_empty()
                {
                    if is_thought {
                        thought_parts.push_str(text);
                    } else {
                        text_parts.push_str(text);
                    }
                }
                if let Some(img) = part_to_openai_image(p) {
                    image_parts.push(img);
                }
                if p.get("functionCall").is_some() {
                    google_calls.push(p);
                }
                if p.get("functionResponse").is_some() {
                    google_results.push(p);
                }
                match p.get("type").and_then(|v| v.as_str()) {
                    Some("tool-call") => sdk_calls.push(p),
                    Some("tool-result") => sdk_results.push(p),
                    _ => {}
                }
            }
        }

        if !google_results.is_empty() {
            sdk_calls.clear();
            sdk_results.clear();
        }
        if google_results.is_empty() && sdk_results.is_empty() {
            messages.append(&mut pending_feedback);
        }

        if !google_calls.is_empty() || !sdk_calls.is_empty() {
            let tool_parts = if !google_calls.is_empty() {
                google_calls
            } else {
                sdk_calls
            };
            let mut tool_calls = Vec::with_capacity(tool_parts.len());
            for p in tool_parts {
                let fc = p.get("functionCall").and_then(|v| v.as_object());
                let name = fc
                    .and_then(|o| o.get("name"))
                    .or_else(|| p.get("toolName"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown");
                let args =
                    parse_json_args(fc.and_then(|o| o.get("args")).or_else(|| p.get("args")));
                let id = call_id(name, call_index);
                call_index += 1;
                recent_call_ids
                    .entry(name.to_string())
                    .or_default()
                    .push(id.clone());
                tool_calls.push(json!({
                    "id": id,
                    "type": "function",
                    "function": {
                        "name": name,
                        "arguments": serde_json::to_string(&args).unwrap_or_else(|_| "{}".into()),
                    }
                }));
            }
            let mut msg = Map::new();
            msg.insert("role".into(), json!("assistant"));
            msg.insert(
                "content".into(),
                if text_parts.is_empty() {
                    Value::Null
                } else {
                    json!(text_parts)
                },
            );
            if !thought_parts.is_empty() {
                msg.insert("reasoning_content".into(), json!(thought_parts));
            }
            msg.insert("tool_calls".into(), Value::Array(tool_calls));
            messages.push(Value::Object(msg));
        } else if !google_results.is_empty() || !sdk_results.is_empty() {
            let results = if !google_results.is_empty() {
                google_results
            } else {
                sdk_results
            };
            for p in results {
                let fr = p.get("functionResponse").and_then(|v| v.as_object());
                let name = fr
                    .and_then(|o| o.get("name"))
                    .or_else(|| p.get("toolName"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown");
                let response_val = fr
                    .and_then(|o| o.get("response"))
                    .or_else(|| p.get("result"));
                let content_str = match response_val {
                    Some(Value::String(s)) => s.clone(),
                    _ => serde_json::to_string(&parse_json_args(response_val))
                        .unwrap_or_else(|_| "{}".into()),
                };
                let id = recent_call_ids
                    .get_mut(name)
                    .and_then(|v| {
                        if v.is_empty() {
                            None
                        } else {
                            Some(v.remove(0))
                        }
                    })
                    .unwrap_or_else(|| {
                        let generated = call_id(name, call_index);
                        call_index += 1;
                        generated
                    });
                messages.push(json!({
                    "role": "tool",
                    "tool_call_id": id,
                    "content": content_str,
                }));
            }
            if !text_parts.is_empty() {
                pending_feedback.push(json!({ "role": "user", "content": text_parts }));
            }
        } else if !image_parts.is_empty() {
            let mut content_arr = Vec::with_capacity(image_parts.len() + 1);
            if !text_parts.is_empty() {
                content_arr.push(json!({ "type": "text", "text": text_parts }));
            }
            content_arr.extend(image_parts);
            messages.push(json!({ "role": role, "content": content_arr }));
        } else {
            let mut msg = Map::new();
            msg.insert("role".into(), json!(role));
            msg.insert("content".into(), json!(text_parts));
            if !thought_parts.is_empty() {
                msg.insert("reasoning_content".into(), json!(thought_parts));
            }
            messages.push(Value::Object(msg));
        }
    }

    messages.append(&mut pending_feedback);
    MappedRequest {
        system: system_instruction.map(str::to_string),
        messages,
        ..Default::default()
    }
}

fn map_type_name(s: &str) -> &str {
    match s {
        "STRING" => "string",
        "INTEGER" => "integer",
        "BOOLEAN" => "boolean",
        "ARRAY" => "array",
        "OBJECT" => "object",
        "NUMBER" => "number",
        "NULL" => "null",
        other => other,
    }
}

fn normalize_schema_types(schema: &mut Value) {
    let Some(node) = schema.as_object_mut() else {
        return;
    };
    for key in INTEGER_CONSTRAINTS {
        if let Some(Value::String(s)) = node.get(*key)
            && DECIMAL_UINT_RE.is_match(s)
            && let Ok(n) = s.parse::<u64>()
            && n <= JS_MAX_SAFE_INTEGER
        {
            node.insert((*key).to_string(), json!(n));
        }
    }
    if let Some(t) = node.get_mut("type") {
        match t {
            Value::String(s) => {
                let mapped = map_type_name(s).to_string();
                *s = mapped;
            }
            Value::Array(arr) => {
                for item in arr {
                    if let Value::String(s) = item {
                        *s = map_type_name(s).to_string();
                    }
                }
            }
            _ => {}
        }
    }
    for key in [
        "$defs",
        "definitions",
        "properties",
        "patternProperties",
        "dependentSchemas",
        "dependencies",
    ] {
        if let Some(Value::Object(children)) = node.get_mut(key) {
            for child in children.values_mut() {
                normalize_schema_types(child);
            }
        }
    }
    for key in [
        "additionalProperties",
        "unevaluatedProperties",
        "propertyNames",
        "additionalItems",
        "unevaluatedItems",
        "contains",
        "not",
        "if",
        "then",
        "else",
        "contentSchema",
    ] {
        if let Some(child) = node.get_mut(key) {
            normalize_schema_types(child);
        }
    }
    for key in ["items", "prefixItems", "allOf", "anyOf", "oneOf"] {
        if let Some(child) = node.get_mut(key) {
            match child {
                Value::Array(arr) => {
                    for item in arr {
                        normalize_schema_types(item);
                    }
                }
                other => normalize_schema_types(other),
            }
        }
    }
}

pub fn map_tools(tools: Option<&[Value]>) -> Option<Map<String, Value>> {
    let tools = tools?;
    if tools.is_empty() {
        return None;
    }
    let mut result = Map::new();
    for tool in tools {
        let Some(decls) = tool.get("functionDeclarations").and_then(|v| v.as_array()) else {
            continue;
        };
        for fd in decls {
            let Some(name) = fd.get("name").and_then(|v| v.as_str()) else {
                continue;
            };
            let description = fd.get("description").and_then(|v| v.as_str()).unwrap_or("");
            let mut params = fd
                .get("parametersJsonSchema")
                .or_else(|| fd.get("parameters"))
                .filter(|v| !v.is_null())
                .cloned();
            if let Some(ref mut p) = params {
                normalize_schema_types(p);
            }
            let mut entry = Map::new();
            entry.insert("description".into(), json!(description));
            if let Some(p) = params {
                entry.insert("parameters".into(), p);
            }
            result.insert(name.to_string(), Value::Object(entry));
        }
    }
    if result.is_empty() {
        None
    } else {
        Some(result)
    }
}

pub fn map_generation_config(config: Option<&Value>) -> Result<MappedConfig, String> {
    let Some(cfg) = config.and_then(|v| v.as_object()) else {
        return Ok(MappedConfig::default());
    };
    let mut out = MappedConfig {
        max_tokens: cfg.get("maxOutputTokens").cloned(),
        temperature: cfg.get("temperature").cloned(),
        top_p: cfg.get("topP").cloned(),
        top_k: cfg.get("topK").cloned(),
        stop_sequences: cfg.get("stopSequences").and_then(|v| {
            v.as_array().map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .collect()
            })
        }),
        ..Default::default()
    };
    if cfg
        .get("thinkingConfig")
        .and_then(|v| v.get("includeThoughts"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        out.reasoning_effort = Some("medium".into());
    }
    if let Some(raw_effort) = cfg.get("compactionReasoningEffort") {
        let effort_str = raw_effort
            .as_str()
            .ok_or_else(|| "Invalid compaction reasoning effort".to_string())?;
        let effort = validate_compaction_effort(effort_str).map_err(|e| e.to_string())?;
        if effort != "inherit" {
            out.compaction_effort = Some(effort.to_string());
            out.reasoning_effort = Some(effort.to_string());
            out.temperature = None;
            out.top_p = None;
            out.top_k = None;
        }
    }
    Ok(out)
}

pub fn construct_tool_call_text(name: &str, args: &Value) -> String {
    format!(
        "<function_calls><invoke name=\"{name}\">{}</invoke></function_calls>",
        serde_json::to_string(args).unwrap_or_else(|_| "{}".into())
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_thoughts_parallel_tool_results_and_deferred_feedback() {
        let contents = vec![
            json!({ "role": "model", "parts": [{ "thought": true, "text": "hmm" }, { "functionCall": { "name": "lookup", "args": { "q": "a" } } }] }),
            json!({ "role": "user", "parts": [{ "functionResponse": { "name": "lookup", "response": { "ok": true } } }, { "text": "validation note" }] }),
            json!({ "role": "user", "parts": [{ "text": "next" }] }),
        ];
        let mapped = map_contents_to_messages(&contents, Some("sys"));
        assert_eq!(mapped.system.as_deref(), Some("sys"));
        assert_eq!(mapped.messages.len(), 4);
        assert_eq!(mapped.messages[0]["reasoning_content"], "hmm");
        assert_eq!(mapped.messages[1]["role"], "tool");
        assert_eq!(
            mapped.messages[1]["tool_call_id"],
            mapped.messages[0]["tool_calls"][0]["id"]
        );
        assert_eq!(mapped.messages[2]["content"], "validation note");
        assert_eq!(mapped.messages[3]["content"], "next");
    }

    #[test]
    fn normalizes_gemini_tool_schema_and_compaction_effort() {
        let tools = vec![json!({
            "functionDeclarations": [{
                "name": "search",
                "description": "Search",
                "parameters": {
                    "type": "OBJECT",
                    "properties": {
                        "query": { "type": "STRING", "minLength": "2", "default": { "type": "STRING" } }
                    }
                }
            }]
        })];
        let mapped = map_tools(Some(&tools)).unwrap();
        let schema = &mapped["search"]["parameters"];
        assert_eq!(schema["type"], "object");
        assert_eq!(schema["properties"]["query"]["type"], "string");
        assert_eq!(schema["properties"]["query"]["minLength"], 2);
        // default is user data and must not be mutated
        assert_eq!(schema["properties"]["query"]["default"]["type"], "STRING");

        let cfg = map_generation_config(Some(&json!({
            "temperature": 0.7,
            "compactionReasoningEffort": "high"
        })))
        .unwrap();
        assert_eq!(cfg.reasoning_effort.as_deref(), Some("high"));
        assert!(cfg.temperature.is_none());
        assert!(
            map_generation_config(Some(&json!({ "compactionReasoningEffort": "bogus" }))).is_err()
        );
    }
}
