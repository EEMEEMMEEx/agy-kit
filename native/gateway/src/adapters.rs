use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const REASONING_FIELD_NAMES: &[&str] = &[
    "reasoning_content",
    "reasoning",
    "reasoning_text",
    "thinking",
    "thinking_content",
    "reasoning_content_blocks",
    "reasoning_details",
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum StreamChunk {
    Text {
        content: String,
    },
    Thought {
        content: String,
    },
    ToolCall {
        name: String,
        args: Value,
    },
    Error {
        content: String,
    },
    Done {
        #[serde(skip_serializing_if = "Option::is_none")]
        finish_reason: Option<String>,
    },
    SessionId {
        session_id: String,
    },
}

pub fn extract_reasoning(obj: &Value) -> Option<&str> {
    let map = obj.as_object()?;
    for field in REASONING_FIELD_NAMES {
        if let Some(val) = map.get(*field).and_then(|v| v.as_str())
            && !val.is_empty()
        {
            return Some(val);
        }
    }
    None
}

pub fn parse_tool_args_json(raw: Option<&Value>) -> Value {
    match raw {
        Some(Value::Object(_)) => raw.cloned().unwrap_or_else(|| json!({})),
        Some(Value::String(s)) => serde_json::from_str(s).unwrap_or_else(|_| json!({})),
        _ => json!({}),
    }
}

/// Streaming `<think>...</think>` parser that safely buffers split tags across SSE chunks.
#[derive(Debug, Default)]
pub struct ThinkTagParser {
    in_think: bool,
    think_buf: String,
    pending: String,
}

impl ThinkTagParser {
    pub fn push(&mut self, text: &str) -> Vec<StreamChunk> {
        let mut out = Vec::new();
        self.pending.push_str(text);
        loop {
            if self.in_think {
                if let Some(end_idx) = self.pending.find("</think>") {
                    self.think_buf.push_str(&self.pending[..end_idx]);
                    if !self.think_buf.is_empty() {
                        out.push(StreamChunk::Thought {
                            content: std::mem::take(&mut self.think_buf),
                        });
                    }
                    self.pending.drain(..end_idx + "</think>".len());
                    self.in_think = false;
                } else {
                    self.think_buf.push_str(&std::mem::take(&mut self.pending));
                    break;
                }
            } else if let Some(start_idx) = self.pending.find("<think>") {
                if start_idx > 0 {
                    out.push(StreamChunk::Text {
                        content: self.pending[..start_idx].to_string(),
                    });
                }
                self.pending.drain(..start_idx + "<think>".len());
                self.in_think = true;
            } else {
                // Keep any trailing prefix that could start `<think>` in the next chunk.
                let hold = partial_tag_prefix_len(&self.pending, "<think>");
                let emit_len = self.pending.len() - hold;
                if emit_len > 0 {
                    out.push(StreamChunk::Text {
                        content: self.pending[..emit_len].to_string(),
                    });
                    self.pending.drain(..emit_len);
                }
                break;
            }
        }
        out
    }

    pub fn flush(&mut self) -> Vec<StreamChunk> {
        let mut out = Vec::new();
        if self.in_think {
            self.think_buf.push_str(&std::mem::take(&mut self.pending));
            if !self.think_buf.is_empty() {
                out.push(StreamChunk::Thought {
                    content: std::mem::take(&mut self.think_buf),
                });
            }
            self.in_think = false;
        } else if !self.pending.is_empty() {
            out.push(StreamChunk::Text {
                content: std::mem::take(&mut self.pending),
            });
        }
        out
    }
}

fn partial_tag_prefix_len(text: &str, tag: &str) -> usize {
    let max_check = text.len().min(tag.len() - 1);
    for len in (1..=max_check).rev() {
        if text.is_char_boundary(text.len() - len) && text.ends_with(&tag[..len]) {
            return len;
        }
    }
    0
}

#[derive(Debug, Default)]
pub struct ToolCallAccumulator {
    buffers: BTreeMap<usize, (Option<String>, String)>,
}

impl ToolCallAccumulator {
    pub fn push_delta(&mut self, index: usize, name: Option<&str>, args_fragment: Option<&str>) {
        let entry = self.buffers.entry(index).or_insert((None, String::new()));
        if let Some(n) = name
            && !n.is_empty()
        {
            entry.0 = Some(n.to_string());
        }
        if let Some(frag) = args_fragment {
            entry.1.push_str(frag);
        }
    }

    pub fn drain(&mut self) -> Vec<StreamChunk> {
        let map = std::mem::take(&mut self.buffers);
        map.into_values()
            .filter_map(|(name, raw_args)| {
                let name = name?;
                let args = serde_json::from_str::<Value>(&raw_args).unwrap_or_else(|_| json!({}));
                Some(StreamChunk::ToolCall { name, args })
            })
            .collect()
    }
}

/// Parses a single SSE line buffer into complete `data:` JSON payloads (skipping `[DONE]`).
#[derive(Debug, Default)]
pub struct SseLineParser {
    buffer: String,
}

impl SseLineParser {
    pub fn push(&mut self, chunk: &str) -> Vec<String> {
        self.buffer.push_str(chunk);
        let mut payloads = Vec::new();
        while let Some(nl) = self.buffer.find('\n') {
            let line = self.buffer[..nl].trim_end_matches('\r').trim().to_string();
            self.buffer.drain(..=nl);
            if let Some(data) = line.strip_prefix("data:") {
                let trimmed = data.trim();
                if !trimmed.is_empty() && trimmed != "[DONE]" {
                    payloads.push(trimmed.to_string());
                }
            }
        }
        payloads
    }
}

pub fn parse_openai_non_streaming(data: &Value) -> Vec<StreamChunk> {
    let mut out = Vec::new();
    let Some(msg) = data
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
    else {
        return out;
    };
    if let Some(reason) = extract_reasoning(msg) {
        out.push(StreamChunk::Thought {
            content: reason.to_string(),
        });
    }
    if let Some(text) = msg.get("content").and_then(|v| v.as_str()) {
        let mut parser = ThinkTagParser::default();
        out.extend(parser.push(text));
        out.extend(parser.flush());
    }
    if let Some(calls) = msg.get("tool_calls").and_then(|v| v.as_array()) {
        for tc in calls {
            if let Some(name) = tc
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(|v| v.as_str())
            {
                let args =
                    parse_tool_args_json(tc.get("function").and_then(|f| f.get("arguments")));
                out.push(StreamChunk::ToolCall {
                    name: name.to_string(),
                    args,
                });
            }
        }
    }
    out
}

pub fn parse_openai_sse_payload(
    payload: &str,
    think: &mut ThinkTagParser,
    tools: &mut ToolCallAccumulator,
) -> Vec<StreamChunk> {
    let Ok(data) = serde_json::from_str::<Value>(payload) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    if let Some(err_msg) = data
        .get("error")
        .and_then(|e| e.get("message").or(Some(e)))
        .and_then(|v| v.as_str())
    {
        out.push(StreamChunk::Error {
            content: err_msg.to_string(),
        });
        return out;
    }
    if let Some(choice) = data.get("choices").and_then(|c| c.get(0)) {
        if let Some(delta) = choice.get("delta") {
            if let Some(reason) = extract_reasoning(delta) {
                out.push(StreamChunk::Thought {
                    content: reason.to_string(),
                });
            }
            if let Some(text) = delta.get("content").and_then(|v| v.as_str()) {
                out.extend(think.push(text));
            }
            if let Some(calls) = delta.get("tool_calls").and_then(|v| v.as_array()) {
                for tc in calls {
                    let idx = tc.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                    let name = tc
                        .get("function")
                        .and_then(|f| f.get("name"))
                        .and_then(|v| v.as_str());
                    let args = tc
                        .get("function")
                        .and_then(|f| f.get("arguments"))
                        .and_then(|v| v.as_str());
                    tools.push_delta(idx, name, args);
                }
            }
        }
        if let Some(finish) = choice.get("finish_reason").and_then(|v| v.as_str()) {
            out.extend(think.flush());
            out.extend(tools.drain());
            out.push(StreamChunk::Done {
                finish_reason: Some(finish.to_string()),
            });
        }
    }
    out
}

pub fn parse_google_sse_payload(payload: &str) -> Vec<StreamChunk> {
    let Ok(data) = serde_json::from_str::<Value>(payload) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let Some(parts) = data
        .get("candidates")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(|p| p.as_array())
    else {
        return out;
    };
    for part in parts {
        let is_thought = part
            .get("thought")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if let Some(text) = part.get("text").and_then(|v| v.as_str()) {
            if is_thought {
                out.push(StreamChunk::Thought {
                    content: text.to_string(),
                });
            } else {
                out.push(StreamChunk::Text {
                    content: text.to_string(),
                });
            }
        }
        if let Some(fc) = part.get("functionCall")
            && let Some(name) = fc.get("name").and_then(|v| v.as_str())
        {
            out.push(StreamChunk::ToolCall {
                name: name.to_string(),
                args: parse_tool_args_json(fc.get("args")),
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_split_think_tags_and_sse_tool_deltas() {
        let mut sse = SseLineParser::default();
        let mut think = ThinkTagParser::default();
        let mut tools = ToolCallAccumulator::default();
        let mut chunks = Vec::new();

        for line in [
            "data: {\"choices\":[{\"delta\":{\"content\":\"<thi\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"nk>plan</think>Hi\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"name\":\"lookup\",\"arguments\":\"{\\\"q\\\":\"}}]}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\\\"ok\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\n",
            "data: [DONE]\n\n",
        ] {
            for payload in sse.push(line) {
                chunks.extend(parse_openai_sse_payload(&payload, &mut think, &mut tools));
            }
        }
        assert!(chunks.contains(&StreamChunk::Thought {
            content: "plan".into()
        }));
        assert!(chunks.contains(&StreamChunk::Text {
            content: "Hi".into()
        }));
        assert!(chunks.contains(&StreamChunk::ToolCall {
            name: "lookup".into(),
            args: json!({ "q": "ok" }),
        }));
    }

    #[test]
    fn parses_non_streaming_openai_and_google_sse() {
        let data = json!({
            "choices": [{
                "message": {
                    "reasoning_content": "why",
                    "content": "<think>inner</think>answer",
                    "tool_calls": [{ "function": { "name": "ping", "arguments": "{\"x\":1}" } }]
                }
            }]
        });
        let chunks = parse_openai_non_streaming(&data);
        assert_eq!(chunks.len(), 4);

        let g = parse_google_sse_payload(
            r#"{"candidates":[{"content":{"parts":[{"thought":true,"text":"t"},{"text":"ok"}]}}]}"#,
        );
        assert_eq!(
            g,
            vec![
                StreamChunk::Thought {
                    content: "t".into()
                },
                StreamChunk::Text {
                    content: "ok".into()
                }
            ]
        );
    }
}
