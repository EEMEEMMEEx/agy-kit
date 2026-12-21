use serde::{Deserialize, Serialize};
use serde_json::Value;

const CHARS_PER_TOKEN: usize = 4;
const ROLE_OVERHEAD_TOKENS: usize = 4;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct OpenAiMessage {
    pub role: String,
    #[serde(default)]
    pub content: Option<Value>,
    #[serde(default)]
    pub reasoning_content: Option<String>,
    #[serde(default)]
    pub tool_calls: Option<Vec<Value>>,
}

/// Estimates token count using JS UTF-16 code unit length semantics (`Math.ceil(text.length / 4)`).
pub fn estimate_tokens(text: &str) -> usize {
    if text.is_empty() {
        return 0;
    }
    text.encode_utf16().count().div_ceil(CHARS_PER_TOKEN)
}

pub fn estimate_system_tokens(system: Option<&str>) -> usize {
    match system {
        Some(s) if !s.is_empty() => estimate_tokens(s),
        _ => 0,
    }
}

pub fn estimate_message_tokens(messages: &[OpenAiMessage]) -> usize {
    let mut total = 0usize;
    for msg in messages {
        total += ROLE_OVERHEAD_TOKENS;
        match msg.content.as_ref() {
            Some(Value::String(s)) => total += estimate_tokens(s),
            Some(Value::Array(parts)) => {
                for part in parts {
                    match part {
                        Value::String(s) => total += estimate_tokens(s),
                        Value::Object(_) => {
                            if let Ok(serialized) = serde_json::to_string(part) {
                                total += estimate_tokens(&serialized);
                            }
                        }
                        _ => {}
                    }
                }
            }
            _ => {}
        }
        if let Some(reasoning) = msg.reasoning_content.as_deref()
            && !reasoning.is_empty()
        {
            total += estimate_tokens(reasoning);
        }
        if let Some(tool_calls) = msg.tool_calls.as_ref() {
            for tc in tool_calls {
                if let Ok(serialized) = serde_json::to_string(tc) {
                    total += estimate_tokens(&serialized);
                }
            }
        }
    }
    total
}

pub fn estimate_tool_tokens(tools: Option<&Value>) -> usize {
    match tools {
        Some(val) if !val.is_null() => serde_json::to_string(val)
            .map(|s| estimate_tokens(&s))
            .unwrap_or(0),
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn estimates_length_over_4_ceil() {
        assert_eq!(estimate_tokens("hello"), 2);
        assert_eq!(estimate_tokens("1234"), 1);
        assert_eq!(estimate_tokens("12345"), 2);
        assert_eq!(estimate_tokens(""), 0);
    }

    #[test]
    fn estimates_utf16_emoji_like_js() {
        // One emoji = 2 UTF-16 code units -> ceil(2/4) = 1
        assert_eq!(estimate_tokens("😀"), 1);
        // Three emoji = 6 UTF-16 code units -> ceil(6/4) = 2
        assert_eq!(estimate_tokens("😀😀😀"), 2);
    }

    #[test]
    fn estimates_system_tokens() {
        let system = "You are a helpful assistant. ".repeat(100);
        assert_eq!(
            estimate_system_tokens(Some(&system)),
            system.encode_utf16().count().div_ceil(4)
        );
        assert_eq!(estimate_system_tokens(Some("")), 0);
        assert_eq!(estimate_system_tokens(None), 0);
    }

    #[test]
    fn estimates_messages_reasoning_tools_and_null() {
        let msgs = vec![
            OpenAiMessage {
                role: "user".into(),
                content: Some(json!("hello")),
                ..Default::default()
            },
            OpenAiMessage {
                role: "assistant".into(),
                content: Some(json!("world")),
                ..Default::default()
            },
        ];
        assert_eq!(estimate_message_tokens(&msgs), 8 + 2 + 2);

        let with_reasoning = vec![OpenAiMessage {
            role: "assistant".into(),
            content: Some(json!("response")),
            reasoning_content: Some("thinking process".into()),
            ..Default::default()
        }];
        assert_eq!(estimate_message_tokens(&with_reasoning), 4 + 2 + 4);

        let with_null = vec![OpenAiMessage {
            role: "assistant".into(),
            content: None,
            ..Default::default()
        }];
        assert_eq!(estimate_message_tokens(&with_null), 4);

        let with_tools = vec![OpenAiMessage {
            role: "assistant".into(),
            content: None,
            tool_calls: Some(vec![json!({
                "id": "call_1",
                "type": "function",
                "function": { "name": "test", "arguments": "{}" }
            })]),
            ..Default::default()
        }];
        assert!(estimate_message_tokens(&with_tools) > 4);

        let with_parts = vec![OpenAiMessage {
            role: "user".into(),
            content: Some(json!([
                { "type": "text", "text": "hello" },
                { "type": "image_url", "image_url": { "url": "http://example.com/img.png" } }
            ])),
            ..Default::default()
        }];
        assert!(estimate_message_tokens(&with_parts) > 4);

        let tools = json!({
            "view_file": {
                "description": "View file contents",
                "parameters": { "type": "object", "properties": { "path": { "type": "string" } } }
            }
        });
        assert_eq!(
            estimate_tool_tokens(Some(&tools)),
            estimate_tokens(&serde_json::to_string(&tools).unwrap())
        );
        assert_eq!(estimate_tool_tokens(None), 0);
    }
}
