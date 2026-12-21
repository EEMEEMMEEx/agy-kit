use std::collections::{BTreeMap, HashMap};
use std::env;
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::adapters::{
    SseLineParser, StreamChunk, ThinkTagParser, ToolCallAccumulator, parse_openai_non_streaming,
    parse_openai_sse_payload,
};
use crate::blocklist::{BlocklistData, check_blocked};
use crate::mapper::MappedRequest;
use crate::models::ModelResolver;
use crate::rate_limiter::RateLimiter;
use crate::router::{ProviderErrorClass, classify_provider_error};
use crate::settings::{openai_endpoint, workers_ai_base_url};

static CONTEXT_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?is)<(?:skills|plugins|user_rules)>.*?</(?:skills|plugins|user_rules)>")
        .expect("valid strip regex")
});

const REASONING_TTL: Duration = Duration::from_secs(30 * 60);
const REASONING_MAX_SIZE: usize = 1000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderConfig {
    pub id: String,
    pub base_url: String,
    pub api_key: String,
    pub enabled: bool,
}

pub fn default_base_url_for_provider(id: &str) -> &'static str {
    match id {
        "openai" => "https://api.openai.com/v1",
        "anthropic" => "https://api.anthropic.com/v1",
        "google" => "https://generativelanguage.googleapis.com",
        "openrouter" => "https://openrouter.ai/api/v1",
        "together" => "https://api.together.ai/v1",
        "huggingface" => "https://router.huggingface.co/v1",
        "sambanova" => "https://api.sambanova.ai/v1",
        "siliconflow" => "https://api.siliconflow.com/v1",
        "novita" => "https://api.novita.ai/openai/v1",
        "dashscope" => "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
        "deepseek" => "https://api.deepseek.com/v1",
        "kimi" => "https://api.moonshot.ai/v1",
        "fireworks" => "https://api.fireworks.ai/inference/v1",
        "groq" => "https://api.groq.com/openai/v1",
        "mistral" => "https://api.mistral.ai/v1",
        "codestral" => "https://codestral.mistral.ai/v1",
        "cerebras" => "https://api.cerebras.ai/v1",
        "nvidia" => "https://integrate.api.nvidia.com/v1",
        "ollama" => "http://127.0.0.1:11434/v1",
        "vllm" => "http://127.0.0.1:8000/v1",
        "lmstudio" => "http://127.0.0.1:1234/v1",
        "opencode-go" => "https://opencode.ai/zen/go/v1",
        "zen" => "https://opencode.ai/zen/v1",
        _ => "",
    }
}

pub fn build_providers_from_settings(settings: &BTreeMap<String, String>) -> Vec<ProviderConfig> {
    let lookup = |k: &str| -> Option<String> {
        env::var(k)
            .ok()
            .filter(|v| !v.is_empty())
            .or_else(|| settings.get(k).cloned().filter(|v| !v.is_empty()))
    };
    let priority_raw = lookup("PROVIDER_PRIORITY").unwrap_or_else(|| "openrouter,nvidia".into());
    priority_raw
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .map(|id| {
            let env_prefix = id.to_ascii_uppercase().replace('-', "_");
            let api_key = lookup(&format!("{env_prefix}_API_KEY")).unwrap_or_default();
            let base_url = lookup(&format!("{env_prefix}_BASE_URL"))
                .unwrap_or_else(|| default_base_url_for_provider(&id).to_string());
            let is_local = matches!(id.as_str(), "ollama" | "vllm" | "lmstudio");
            let enabled = !base_url.is_empty() && (!api_key.is_empty() || is_local);
            ProviderConfig {
                id,
                base_url,
                api_key,
                enabled,
            }
        })
        .collect()
}

pub fn strip_context_tags(text: &str) -> String {
    CONTEXT_TAG_RE.replace_all(text, "").into_owned()
}

pub fn extract_conv_id(request_id: &str) -> String {
    let mut parts = request_id.split('/');
    match (parts.next(), parts.next()) {
        (Some(a), Some(b)) => format!("{a}/{b}"),
        _ => request_id.to_string(),
    }
}

#[derive(Debug, Default)]
pub struct ReasoningStore {
    entries: HashMap<String, (Vec<String>, Instant)>,
}

impl ReasoningStore {
    pub fn cleanup(&mut self) {
        let now = Instant::now();
        self.entries
            .retain(|_, (_, ts)| now.duration_since(*ts) <= REASONING_TTL);
        if self.entries.len() > REASONING_MAX_SIZE {
            let mut order: Vec<(String, Instant)> = self
                .entries
                .iter()
                .map(|(k, (_, ts))| (k.clone(), *ts))
                .collect();
            order.sort_by_key(|(_, ts)| *ts);
            let remove = self.entries.len() - REASONING_MAX_SIZE;
            for (k, _) in order.into_iter().take(remove) {
                self.entries.remove(&k);
            }
        }
    }

    pub fn save(&mut self, conv_id: &str, thought: &str) {
        self.cleanup();
        let now = Instant::now();
        let entry = self
            .entries
            .entry(conv_id.to_string())
            .or_insert_with(|| (Vec::new(), now));
        entry.0.push(thought.to_string());
        entry.1 = now;
    }

    pub fn inject(&self, messages: &mut [Value], conv_id: &str) {
        let Some((thoughts, _)) = self.entries.get(conv_id) else {
            for msg in messages.iter_mut() {
                if msg.get("role").and_then(|v| v.as_str()) == Some("assistant")
                    && msg.get("reasoning_content").is_none()
                {
                    let fallback = msg
                        .get("content")
                        .and_then(|v| v.as_str())
                        .unwrap_or(" ")
                        .to_string();
                    if let Some(obj) = msg.as_object_mut() {
                        obj.insert("reasoning_content".into(), json!(fallback));
                    }
                }
            }
            return;
        };
        let asst_idxs: Vec<usize> = messages
            .iter()
            .enumerate()
            .filter_map(|(i, m)| {
                (m.get("role").and_then(|v| v.as_str()) == Some("assistant")).then_some(i)
            })
            .collect();
        let start = asst_idxs.len().saturating_sub(thoughts.len());
        for (offset, idx) in asst_idxs[start..].iter().enumerate() {
            if let Some(obj) = messages[*idx].as_object_mut() {
                obj.insert("reasoning_content".into(), json!(thoughts[offset]));
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct AttemptEvent {
    pub provider: String,
    pub resolved_model: String,
    pub attempt: usize,
    pub status: String,
}

#[derive(Debug)]
pub enum EngineEvent {
    Chunk {
        provider: String,
        resolved_model: String,
        chunk: StreamChunk,
    },
    Attempt(AttemptEvent),
}

pub struct ExecutionOutcome {
    pub provider: String,
    pub resolved_model: String,
    pub text: String,
    pub thought: String,
    pub tool_calls: Vec<Value>,
    pub attempts: Vec<AttemptEvent>,
}

fn build_openai_body(model: &str, mapped: &MappedRequest) -> Value {
    let mut messages = mapped.messages.clone();
    if let Some(sys) = mapped.system.as_deref()
        && !sys.is_empty()
        && !messages
            .iter()
            .any(|m| m.get("role").and_then(|v| v.as_str()) == Some("system"))
    {
        messages.insert(0, json!({ "role": "system", "content": sys }));
    }
    let mut body = Map::new();
    body.insert("model".into(), json!(model));
    body.insert("messages".into(), Value::Array(messages));
    body.insert("stream".into(), json!(true));
    if let Some(t) = &mapped.config.temperature {
        body.insert("temperature".into(), t.clone());
    }
    if let Some(p) = &mapped.config.top_p {
        body.insert("top_p".into(), p.clone());
    }
    if let Some(max) = &mapped.config.max_tokens {
        body.insert("max_tokens".into(), max.clone());
    }
    if let Some(stops) = &mapped.config.stop_sequences {
        body.insert("stop".into(), json!(stops));
    }
    if let Some(effort) = &mapped.config.reasoning_effort {
        body.insert("reasoning_effort".into(), json!(effort));
    }
    if let Some(tools) = &mapped.tools
        && !tools.is_empty()
    {
        let arr: Vec<Value> = tools
            .iter()
            .map(|(name, def)| {
                let mut fn_obj = Map::new();
                fn_obj.insert("name".into(), json!(name));
                if let Some(desc) = def.get("description") {
                    fn_obj.insert("description".into(), desc.clone());
                }
                if let Some(params) = def.get("parameters") {
                    fn_obj.insert("parameters".into(), params.clone());
                }
                json!({ "type": "function", "function": Value::Object(fn_obj) })
            })
            .collect();
        body.insert("tools".into(), Value::Array(arr));
    }
    Value::Object(body)
}

#[allow(clippy::too_many_arguments)]
pub async fn execute_with_failover<F>(
    client: &reqwest::Client,
    providers: &[ProviderConfig],
    resolver: &ModelResolver,
    blocklist: &BlocklistData,
    rate_limiter: &mut RateLimiter,
    model: &str,
    mapped: &MappedRequest,
    retries: usize,
    backoff_ms: u64,
    now_ms: u64,
    mut on_event: F,
) -> Result<ExecutionOutcome, (u16, String)>
where
    F: FnMut(EngineEvent),
{
    let candidates: Vec<&ProviderConfig> = if resolver.routing_mode == "per-model-per-provider" {
        let model_provs = resolver.get_providers_for_model(model);
        if let Some(first) = model_provs.first() {
            providers
                .iter()
                .filter(|p| p.enabled && &p.id == first)
                .collect()
        } else if !resolver.default_provider.is_empty() {
            providers
                .iter()
                .filter(|p| p.enabled && p.id == resolver.default_provider)
                .collect()
        } else {
            providers.iter().filter(|p| p.enabled).collect()
        }
    } else {
        providers.iter().filter(|p| p.enabled).collect()
    };

    if candidates.is_empty() {
        return Err((502, format!("No providers available for model: {model}")));
    }

    let per_provider_retries = if candidates.len() > 1 {
        retries.min(2)
    } else {
        retries
    };
    let content_str = serde_json::to_string(&mapped.messages).unwrap_or_default();
    let mut attempts = Vec::new();
    let mut last_error = String::from("All providers failed");

    for provider in candidates {
        let fallbacks = resolver.get_fallback_models(model, &provider.id);
        for candidate_model in fallbacks {
            let mut has_streamed = false;
            for attempt in 0..=per_provider_retries {
                let evt = AttemptEvent {
                    provider: provider.id.clone(),
                    resolved_model: candidate_model.clone(),
                    attempt: attempt + 1,
                    status: if attempt == 0 { "trying" } else { "retrying" }.into(),
                };
                attempts.push(evt.clone());
                on_event(EngineEvent::Attempt(evt));

                let blocked = check_blocked(
                    blocklist,
                    &[provider.id.as_str()],
                    &candidate_model,
                    Some(&content_str),
                );
                if blocked.blocked {
                    return Err((
                        403,
                        blocked.reason.unwrap_or_else(|| "Request blocked".into()),
                    ));
                }
                if !rate_limiter
                    .check_rate_limit(Some(&provider.id), now_ms)
                    .allowed
                {
                    return Err((429, "Gateway rate limit exceeded".into()));
                }
                rate_limiter.record_request(Some(&provider.id), now_ms);

                let endpoint = if provider.id == "workers-ai" {
                    let base = workers_ai_base_url(&provider.base_url)
                        .map_err(|e| (400, e.to_string()))?;
                    openai_endpoint(base.as_str(), "chat/completions")
                } else {
                    openai_endpoint(&provider.base_url, "chat/completions")
                };
                let url = match endpoint {
                    Ok(u) => u,
                    Err(e) => {
                        last_error = format!("[{}] {e}", provider.id);
                        break;
                    }
                };
                let body = build_openai_body(&candidate_model, mapped);
                let mut req = client.post(&url).json_value_or_body(&body);
                if !provider.api_key.is_empty() {
                    req = req.bearer_auth(&provider.api_key);
                }

                let mut text = String::new();
                let mut thought = String::new();
                let mut tool_calls = Vec::new();
                let result: Result<(), String> = async {
                    let resp = req
                        .send()
                        .await
                        .map_err(|e| format!("[{}] upstream error: {e}", provider.id))?;
                    if !resp.status().is_success() {
                        let status = resp.status().as_u16();
                        let err_body = resp.text().await.unwrap_or_default();
                        return Err(format!("[{}] API error {status}: {err_body}", provider.id));
                    }
                    let is_sse = resp
                        .headers()
                        .get("content-type")
                        .and_then(|v| v.to_str().ok())
                        .map(|ct| ct.contains("text/event-stream"))
                        .unwrap_or(false);
                    if !is_sse {
                        let raw = resp
                            .text()
                            .await
                            .map_err(|e| format!("[{}] invalid response: {e}", provider.id))?;
                        let data: Value = serde_json::from_str(&raw)
                            .map_err(|e| format!("[{}] invalid JSON: {e}", provider.id))?;
                        for chunk in parse_openai_non_streaming(&data) {
                            match &chunk {
                                StreamChunk::Text { content } if !content.is_empty() => {
                                    has_streamed = true;
                                    text.push_str(content);
                                }
                                StreamChunk::Thought { content } if !content.is_empty() => {
                                    has_streamed = true;
                                    thought.push_str(content);
                                }
                                StreamChunk::ToolCall { name, args } => {
                                    has_streamed = true;
                                    tool_calls.push(json!({ "name": name, "args": args }));
                                }
                                _ => {}
                            }
                            on_event(EngineEvent::Chunk {
                                provider: provider.id.clone(),
                                resolved_model: candidate_model.clone(),
                                chunk,
                            });
                        }
                        return Ok(());
                    }

                    let mut sse = SseLineParser::default();
                    let mut think = ThinkTagParser::default();
                    let mut tools = ToolCallAccumulator::default();
                    let mut stream = resp.bytes_stream();
                    while let Some(item) = stream.next().await {
                        let bytes =
                            item.map_err(|e| format!("[{}] stream error: {e}", provider.id))?;
                        let part = String::from_utf8_lossy(&bytes);
                        for payload in sse.push(&part) {
                            for chunk in parse_openai_sse_payload(&payload, &mut think, &mut tools)
                            {
                                match &chunk {
                                    StreamChunk::Error { .. } => {
                                        return Err(format!(
                                            "[{}] Upstream reported a stream error",
                                            provider.id
                                        ));
                                    }
                                    StreamChunk::Text { content } if !content.is_empty() => {
                                        has_streamed = true;
                                        text.push_str(content);
                                    }
                                    StreamChunk::Thought { content } if !content.is_empty() => {
                                        has_streamed = true;
                                        thought.push_str(content);
                                    }
                                    StreamChunk::ToolCall { name, args } => {
                                        has_streamed = true;
                                        tool_calls.push(json!({ "name": name, "args": args }));
                                    }
                                    _ => {}
                                }
                                on_event(EngineEvent::Chunk {
                                    provider: provider.id.clone(),
                                    resolved_model: candidate_model.clone(),
                                    chunk,
                                });
                            }
                        }
                    }
                    for chunk in think.flush() {
                        if let StreamChunk::Text { content } = &chunk
                            && !content.is_empty()
                        {
                            has_streamed = true;
                            text.push_str(content);
                        } else if let StreamChunk::Thought { content } = &chunk
                            && !content.is_empty()
                        {
                            has_streamed = true;
                            thought.push_str(content);
                        }
                        on_event(EngineEvent::Chunk {
                            provider: provider.id.clone(),
                            resolved_model: candidate_model.clone(),
                            chunk,
                        });
                    }
                    for chunk in tools.drain() {
                        if let StreamChunk::ToolCall { name, args } = &chunk {
                            has_streamed = true;
                            tool_calls.push(json!({ "name": name, "args": args }));
                        }
                        on_event(EngineEvent::Chunk {
                            provider: provider.id.clone(),
                            resolved_model: candidate_model.clone(),
                            chunk,
                        });
                    }
                    Ok(())
                }
                .await;

                match result {
                    Ok(()) if has_streamed => {
                        return Ok(ExecutionOutcome {
                            provider: provider.id.clone(),
                            resolved_model: candidate_model,
                            text,
                            thought,
                            tool_calls,
                            attempts,
                        });
                    }
                    Ok(()) => {
                        last_error = "Provider returned an empty completion".into();
                        break;
                    }
                    Err(err) if has_streamed => return Err((502, err)),
                    Err(err) => {
                        let class = classify_provider_error(&err);
                        last_error = err;
                        if class == ProviderErrorClass::Failover || attempt == per_provider_retries
                        {
                            break;
                        }
                        let wait_ms = backoff_ms.saturating_mul(1u64 << attempt.min(5));
                        if wait_ms > 0 {
                            tokio::time::sleep(Duration::from_millis(wait_ms)).await;
                        }
                    }
                }
            }
        }
    }
    Err((502, format!("All providers failed: {last_error}")))
}

trait JsonValueBodyExt {
    fn json_value_or_body(self, value: &Value) -> Self;
}

impl JsonValueBodyExt for reqwest::RequestBuilder {
    fn json_value_or_body(self, value: &Value) -> Self {
        self.header("content-type", "application/json")
            .body(value.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Router;
    use axum::routing::post;
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn fails_over_from_503_primary_to_streaming_secondary() {
        let app = Router::new()
            .route(
                "/primary/v1/chat/completions",
                post(|| async {
                    (axum::http::StatusCode::SERVICE_UNAVAILABLE, "down")
                }),
            )
            .route(
                "/secondary/v1/chat/completions",
                post(|| async {
                    (
                        [(
                            axum::http::header::CONTENT_TYPE,
                            "text/event-stream",
                        )],
                        "data: {\"choices\":[{\"delta\":{\"content\":\"Hello \"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"world\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n",
                    )
                }),
            );
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let srv = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let providers = vec![
            ProviderConfig {
                id: "openai".into(),
                base_url: format!("http://127.0.0.1:{port}/primary/v1"),
                api_key: "k1".into(),
                enabled: true,
            },
            ProviderConfig {
                id: "nvidia".into(),
                base_url: format!("http://127.0.0.1:{port}/secondary/v1"),
                api_key: "k2".into(),
                enabled: true,
            },
        ];
        let resolver = ModelResolver::from_json_value(json!({
            "_routing_mode": "priority-chain",
            "_provider_models": { "demo": { "openai": "m1", "nvidia": "m2" } }
        }));
        let mapped = MappedRequest {
            messages: vec![json!({ "role": "user", "content": "hi" })],
            ..Default::default()
        };
        let mut rl = RateLimiter::default();
        let client = reqwest::Client::new();
        let outcome = execute_with_failover(
            &client,
            &providers,
            &resolver,
            &BlocklistData::default(),
            &mut rl,
            "demo",
            &mapped,
            0,
            0,
            1_000,
            |_| {},
        )
        .await
        .unwrap();
        srv.abort();

        assert_eq!(outcome.provider, "nvidia");
        assert_eq!(outcome.resolved_model, "m2");
        assert_eq!(outcome.text, "Hello world");
        assert_eq!(outcome.attempts.len(), 2);
    }

    #[test]
    fn strips_context_tags_and_extracts_conv_id() {
        assert_eq!(strip_context_tags("a <skills>secret</skills> b"), "a  b");
        assert_eq!(extract_conv_id("abc/def/ghi"), "abc/def");
    }
}
