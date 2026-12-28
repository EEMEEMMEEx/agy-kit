use std::collections::BTreeMap;
use std::fs;
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use axum::Router;
use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use chrono::Utc;
use serde_json::{Map, Value, json};
use tokio::sync::Notify;
use uuid::Uuid;

use crate::adapters::StreamChunk;
use crate::assets::dashboard_asset;
use crate::auth_sessions::{
    SessionStore, build_clear_session_cookie, build_session_cookie, get_cookie, verify_basic_auth,
    verify_credentials,
};
use crate::blocklist::{BlocklistData, check_blocked};
use crate::data_paths::DataPaths;
use crate::db::{GatewayDb, RequestRecord};
use crate::engine::{
    EngineEvent, ProviderConfig, ReasoningStore, build_providers_from_settings,
    execute_with_failover, extract_conv_id, strip_context_tags,
};
use crate::mapper::{map_contents_to_messages, map_generation_config, map_tools};
use crate::models::ModelResolver;
use crate::pricing::PricingTable;
use crate::rate_limiter::RateLimiter;
use crate::security::{authorized, secure_origin};
use crate::settings::{provider_url, read_settings, write_settings};
use crate::token_estimator::estimate_tokens;

const SERVICE_NAME: &str = "agy-kit-gateway";
const MAX_REQUEST_BYTES: usize = 16 * 1024 * 1024;
const MAX_DASHBOARD_BYTES: usize = 1024 * 1024;

#[derive(Clone)]
pub struct AppState {
    pub paths: DataPaths,
    pub bind_host: String,
    pub token: Arc<Mutex<String>>,
    pub dashboard_user: Arc<Mutex<String>>,
    pub dashboard_password: Arc<Mutex<String>>,
    pub settings: Arc<Mutex<BTreeMap<String, String>>>,
    pub providers: Arc<Mutex<Vec<ProviderConfig>>>,
    pub resolver: Arc<Mutex<ModelResolver>>,
    pub pricing: Arc<Mutex<PricingTable>>,
    pub blocklist: Arc<Mutex<BlocklistData>>,
    pub rate_limiter: Arc<Mutex<RateLimiter>>,
    pub reasoning: Arc<Mutex<ReasoningStore>>,
    pub sessions: Arc<Mutex<SessionStore>>,
    pub db: Arc<Mutex<GatewayDb>>,
    pub client: reqwest::Client,
    pub started_at: Instant,
    pub shutdown: Arc<Notify>,
    pub upstream_gen_base: Option<String>,
    pub upstream_dash_base: Option<String>,
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn json_response(status: StatusCode, body: Value) -> Response {
    (
        status,
        [
            (
                HeaderName::from_static("content-type"),
                HeaderValue::from_static("application/json"),
            ),
            (
                HeaderName::from_static("cache-control"),
                HeaderValue::from_static("no-store"),
            ),
            (
                HeaderName::from_static("x-content-type-options"),
                HeaderValue::from_static("nosniff"),
            ),
        ],
        body.to_string(),
    )
        .into_response()
}

fn check_dashboard_auth(state: &AppState, headers: &HeaderMap) -> bool {
    let user = state.dashboard_user.lock().unwrap().clone();
    let pass = state.dashboard_password.lock().unwrap().clone();
    if verify_basic_auth(headers, &user, &pass) {
        return true;
    }
    if let Some(tok) = get_cookie(headers, "ag_session")
        && state.sessions.lock().unwrap().get(tok).is_some()
    {
        return true;
    }
    false
}

fn guard_dashboard(state: &AppState, headers: &HeaderMap) -> Option<Response> {
    if !secure_origin(headers, &state.bind_host) {
        return Some(json_response(
            StatusCode::FORBIDDEN,
            json!({ "error": "Origin or host rejected" }),
        ));
    }
    if !check_dashboard_auth(state, headers) {
        return Some(json_response(
            StatusCode::UNAUTHORIZED,
            json!({ "error": "Authentication required" }),
        ));
    }
    None
}

async fn read_json_body(body: Body, limit: usize) -> Result<Value, (StatusCode, String)> {
    let bytes = axum::body::to_bytes(body, limit).await.map_err(|_| {
        (
            StatusCode::PAYLOAD_TOO_LARGE,
            "Request body too large".into(),
        )
    })?;
    serde_json::from_slice(&bytes)
        .map_err(|_| (StatusCode::BAD_REQUEST, "Request must be valid JSON".into()))
}

fn mask_settings(settings: &BTreeMap<String, String>) -> Value {
    let mut out = Map::new();
    for (k, v) in settings {
        let masked = if (k.contains("KEY") || k.contains("TOKEN") || k.contains("PASSWORD"))
            && !v.is_empty()
        {
            "********".to_string()
        } else {
            v.clone()
        };
        out.insert(k.clone(), json!(masked));
    }
    Value::Object(out)
}

fn reload_all_state(state: &AppState) -> Result<(), String> {
    let fresh = read_settings(&state.paths).map_err(|e| e.to_string())?;
    let providers = build_providers_from_settings(&fresh);
    if let Some(tok) = fresh.get("AG_GATEWAY_TOKEN") {
        *state.token.lock().unwrap() = tok.clone();
    }
    if let Some(u) = fresh.get("DASHBOARD_USER") {
        *state.dashboard_user.lock().unwrap() = u.clone();
    }
    if let Some(p) = fresh.get("DASHBOARD_PASSWORD") {
        *state.dashboard_password.lock().unwrap() = p.clone();
    }
    *state.settings.lock().unwrap() = fresh;
    *state.providers.lock().unwrap() = providers;
    if let Ok(models_path) = state.paths.data_file("models.json") {
        state
            .resolver
            .lock()
            .unwrap()
            .reload_from_path(&models_path);
    }
    if let Ok(pricing_path) = state.paths.data_file("pricing.json")
        && let Ok(raw) = fs::read_to_string(pricing_path)
        && let Ok(table) = PricingTable::from_json_str(&raw)
    {
        *state.pricing.lock().unwrap() = table;
    }
    if let Ok(block_path) = state.paths.data_file("blocklist.json")
        && let Ok(raw) = fs::read_to_string(block_path)
        && let Ok(bl) = serde_json::from_str::<BlocklistData>(&raw)
    {
        *state.blocklist.lock().unwrap() = bl;
    }
    Ok(())
}

// ─── Generation Listener Routes ──────────────────────────────────────────────

async fn gen_health(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if !secure_origin(&headers, &state.bind_host) {
        return json_response(
            StatusCode::FORBIDDEN,
            json!({ "error": "Origin or host rejected" }),
        );
    }
    json_response(
        StatusCode::OK,
        json!({
            "status": "ok",
            "service": SERVICE_NAME,
            "uptime": state.started_at.elapsed().as_secs_f64(),
            "engine": "rust"
        }),
    )
}

async fn gen_shutdown(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if !secure_origin(&headers, &state.bind_host) {
        return json_response(
            StatusCode::FORBIDDEN,
            json!({ "error": "Origin or host rejected" }),
        );
    }
    let token = state.token.lock().unwrap().clone();
    if !authorized(&headers, &token) {
        return json_response(
            StatusCode::UNAUTHORIZED,
            json!({ "error": "Gateway bearer token required" }),
        );
    }
    let notify = state.shutdown.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        notify.notify_waiters();
    });
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn gen_models(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if !secure_origin(&headers, &state.bind_host) {
        return json_response(
            StatusCode::FORBIDDEN,
            json!({ "error": "Origin or host rejected" }),
        );
    }
    let token = state.token.lock().unwrap().clone();
    if !authorized(&headers, &token) {
        return json_response(
            StatusCode::UNAUTHORIZED,
            json!({ "error": "Gateway bearer token required" }),
        );
    }
    let host_hdr = headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("127.0.0.1:51000");
    let api_url = format!("http://{host_hdr}");
    let payload = state.resolver.lock().unwrap().list_gateway_models(&api_url);
    json_response(StatusCode::OK, payload)
}

async fn gen_content(
    State(state): State<AppState>,
    AxumPath(spec): AxumPath<String>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if !secure_origin(&headers, &state.bind_host) {
        return json_response(
            StatusCode::FORBIDDEN,
            json!({ "error": "Origin or host rejected" }),
        );
    }
    let token = state.token.lock().unwrap().clone();
    if !authorized(&headers, &token) {
        return json_response(
            StatusCode::UNAUTHORIZED,
            json!({ "error": "Gateway bearer token required" }),
        );
    }
    let (model, streaming) = if let Some(m) = spec.strip_suffix(":streamGenerateContent") {
        (m.to_string(), true)
    } else if let Some(m) = spec.strip_suffix(":generateContent") {
        (m.to_string(), false)
    } else {
        return json_response(
            StatusCode::NOT_FOUND,
            json!({ "error": "Unknown gateway endpoint" }),
        );
    };
    let parsed = match read_json_body(body, MAX_REQUEST_BYTES).await {
        Ok(v) => v,
        Err((status, msg)) => {
            return json_response(
                status,
                json!({ "error": { "message": msg, "code": status.as_u16() } }),
            );
        }
    };
    let conv_hdr = headers
        .get("x-antigravity-conversation-id")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    execute_generation(&state, &model, streaming, parsed, conv_hdr).await
}

async fn execute_generation(
    state: &AppState,
    model: &str,
    streaming: bool,
    body: Value,
    conv_header: Option<String>,
) -> Response {
    let input = body.get("request").unwrap_or(&body).clone();
    let Some(contents_raw) = input.get("contents").and_then(|v| v.as_array()) else {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({ "error": { "message": "contents must be an array", "code": 400 } }),
        );
    };
    let blocklist = state.blocklist.lock().unwrap().clone();
    let raw_contents_str = serde_json::to_string(contents_raw).unwrap_or_default();
    let blocked = check_blocked(&blocklist, &[], model, Some(&raw_contents_str));
    if blocked.blocked {
        return json_response(
            StatusCode::FORBIDDEN,
            json!({ "error": { "message": blocked.reason.unwrap_or_default(), "code": 403 } }),
        );
    }

    let strip_mode = state
        .settings
        .lock()
        .unwrap()
        .get("CONTEXT_STRIP_MODE")
        .cloned()
        .unwrap_or_else(|| "passthrough".into());
    let mut system = input
        .get("systemInstruction")
        .or_else(|| input.get("system_instruction"))
        .and_then(|s| s.get("parts"))
        .and_then(|p| p.as_array())
        .map(|parts| {
            parts
                .iter()
                .filter_map(|p| p.get("text").and_then(|v| v.as_str()))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default();
    let mut contents = contents_raw.clone();
    if strip_mode != "passthrough" {
        system = strip_context_tags(&system);
        for c in &mut contents {
            if let Some(parts) = c.get_mut("parts").and_then(|v| v.as_array_mut()) {
                for p in parts {
                    if let Some(t) = p.get_mut("text")
                        && let Some(s) = t.as_str()
                    {
                        *t = json!(strip_context_tags(s));
                    }
                }
            }
        }
    }

    let mut mapped = map_contents_to_messages(&contents, (!system.is_empty()).then_some(&system));
    match map_generation_config(input.get("generationConfig")) {
        Ok(cfg) => mapped.config = cfg,
        Err(msg) => {
            return json_response(
                StatusCode::BAD_REQUEST,
                json!({ "error": { "message": msg, "code": 400 } }),
            );
        }
    }
    let tools_slice = input
        .get("tools")
        .and_then(|v| v.as_array())
        .map(|v| v.as_slice());
    mapped.tools = map_tools(tools_slice);

    let conv_id = conv_header
        .or_else(|| {
            body.get("conversationId")
                .or_else(|| input.get("conversationId"))
                .or_else(|| body.get("requestId"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
        })
        .filter(|s| !s.is_empty())
        .map(|s| extract_conv_id(&s))
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    state
        .reasoning
        .lock()
        .unwrap()
        .inject(&mut mapped.messages, &conv_id);

    let req_id = Uuid::new_v4().to_string();
    let start = Instant::now();
    let ts_in = Utc::now().to_rfc3339();
    let prompt_tokens = estimate_tokens(&serde_json::to_string(&mapped).unwrap_or_default()) as i64;
    if let Ok(db) = state.db.lock() {
        let _ = db.upsert_session(&conv_id, Some(&ts_in), None, None);
        let _ = db.insert_request(&RequestRecord {
            id: format!("{req_id}:in"),
            session_id: Some(conv_id.clone()),
            timestamp: ts_in,
            model: model.to_string(),
            direction: "incoming".into(),
            kind: "text".into(),
            content: raw_contents_str,
            attempts: 1,
            ..Default::default()
        });
        let _ = db.save_request_snapshot(&format!("{req_id}:in"), &input);
    }

    let providers = state.providers.lock().unwrap().clone();
    let resolver = state.resolver.lock().unwrap().clone();
    let (retries, backoff_ms) = {
        let s = state.settings.lock().unwrap();
        let r = s
            .get("PROXY_RETRIES")
            .and_then(|v| v.parse().ok())
            .unwrap_or(2usize);
        let b = s
            .get("PROXY_BACKOFF_MS")
            .and_then(|v| v.parse().ok())
            .unwrap_or(500u64);
        (r, b)
    };
    let mut rl = state.rate_limiter.lock().unwrap().clone();
    let mut streamed_events = Vec::new();
    let outcome = execute_with_failover(
        &state.client,
        &providers,
        &resolver,
        &blocklist,
        &mut rl,
        model,
        &mapped,
        retries,
        backoff_ms,
        now_ms(),
        |evt| {
            if let EngineEvent::Chunk { chunk, .. } = evt {
                streamed_events.push(chunk);
            }
        },
    )
    .await;
    *state.rate_limiter.lock().unwrap() = rl;

    match outcome {
        Ok(res) => {
            if !res.thought.is_empty() {
                state.reasoning.lock().unwrap().save(&conv_id, &res.thought);
            }
            let output_tokens = estimate_tokens(&(res.text.clone() + &res.thought)) as i64;
            let cost = state.pricing.lock().unwrap().calculate_cost(
                &res.provider,
                &res.resolved_model,
                prompt_tokens as u64,
                output_tokens as u64,
            );
            let ts_out = Utc::now().to_rfc3339();
            let tc_json = if res.tool_calls.is_empty() {
                None
            } else {
                serde_json::to_string(&res.tool_calls).ok()
            };
            if let Ok(db) = state.db.lock() {
                let _ = db.insert_request(&RequestRecord {
                    id: format!("{req_id}:out"),
                    session_id: Some(conv_id.clone()),
                    timestamp: ts_out.clone(),
                    model: model.to_string(),
                    resolved_model: res.resolved_model.clone(),
                    provider: res.provider.clone(),
                    direction: "outgoing".into(),
                    kind: if res.tool_calls.is_empty() {
                        "text"
                    } else {
                        "tool-call"
                    }
                    .into(),
                    content: res.text.clone(),
                    prompt_tokens,
                    output_tokens,
                    tool_calls: tc_json,
                    duration_ms: Some(start.elapsed().as_millis() as i64),
                    attempts: res.attempts.len().max(1) as i64,
                    cost,
                    failover_events: serde_json::to_string(&res.attempts).ok(),
                    ..Default::default()
                });
                let count = db
                    .get_session_content(&conv_id)
                    .map(|rows| rows.iter().filter(|r| r.direction == "outgoing").count() as i64)
                    .unwrap_or(1);
                let _ = db.upsert_session(&conv_id, None, Some(&ts_out), Some(count));
            }

            if streaming {
                let mut sse = String::new();
                for chunk in streamed_events {
                    let parts = match chunk {
                        StreamChunk::Text { content } if !content.is_empty() => {
                            vec![json!({ "text": content })]
                        }
                        StreamChunk::Thought { content } if !content.is_empty() => {
                            vec![json!({ "thought": true, "text": content })]
                        }
                        _ => continue,
                    };
                    let frame = json!({
                        "candidates": [{ "index": 0, "content": { "role": "model", "parts": parts } }],
                        "modelVersion": res.resolved_model,
                        "responseId": req_id,
                    });
                    sse.push_str(&format!("data: {frame}\n\n"));
                }
                let final_parts: Vec<Value> = res
                    .tool_calls
                    .iter()
                    .map(|tc| json!({ "functionCall": tc }))
                    .collect();
                let finish = json!({
                    "candidates": [{
                        "index": 0,
                        "content": { "role": "model", "parts": final_parts },
                        "finishReason": "STOP"
                    }],
                    "modelVersion": res.resolved_model,
                    "responseId": req_id,
                    "usageMetadata": {
                        "promptTokenCount": prompt_tokens,
                        "candidatesTokenCount": output_tokens,
                        "totalTokenCount": prompt_tokens + output_tokens
                    }
                });
                sse.push_str(&format!("data: {finish}\n\n"));
                return (
                    StatusCode::OK,
                    [
                        (
                            HeaderName::from_static("content-type"),
                            HeaderValue::from_static("text/event-stream"),
                        ),
                        (
                            HeaderName::from_static("cache-control"),
                            HeaderValue::from_static("no-cache"),
                        ),
                        (
                            HeaderName::from_static("x-accel-buffering"),
                            HeaderValue::from_static("no"),
                        ),
                    ],
                    sse,
                )
                    .into_response();
            }

            let mut parts = Vec::new();
            if !res.text.is_empty() {
                parts.push(json!({ "text": res.text }));
            }
            if !res.thought.is_empty() {
                parts.push(json!({ "thought": true, "text": res.thought }));
            }
            for tc in res.tool_calls {
                parts.push(json!({ "functionCall": tc }));
            }
            json_response(
                StatusCode::OK,
                json!({
                    "candidates": [{
                        "index": 0,
                        "content": { "role": "model", "parts": parts },
                        "finishReason": "STOP"
                    }],
                    "modelVersion": res.resolved_model,
                    "responseId": req_id,
                    "usageMetadata": {
                        "promptTokenCount": prompt_tokens,
                        "candidatesTokenCount": output_tokens,
                        "totalTokenCount": prompt_tokens + output_tokens
                    }
                }),
            )
        }
        Err((status, message)) => {
            if let Ok(db) = state.db.lock() {
                let _ = db.insert_request(&RequestRecord {
                    id: format!("{req_id}:out"),
                    session_id: Some(conv_id),
                    timestamp: Utc::now().to_rfc3339(),
                    model: model.to_string(),
                    direction: "outgoing".into(),
                    kind: "error".into(),
                    error: Some(message.clone()),
                    duration_ms: Some(start.elapsed().as_millis() as i64),
                    attempts: 1,
                    ..Default::default()
                });
            }
            json_response(
                StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY),
                json!({ "error": { "message": message, "code": status } }),
            )
        }
    }
}

// ─── Dashboard API Routes ────────────────────────────────────────────────────

async fn dash_health(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if !secure_origin(&headers, &state.bind_host) {
        return json_response(
            StatusCode::FORBIDDEN,
            json!({ "error": "Origin or host rejected" }),
        );
    }
    json_response(
        StatusCode::OK,
        json!({ "status": "ok", "service": SERVICE_NAME, "engine": "rust" }),
    )
}

async fn dash_login(State(state): State<AppState>, headers: HeaderMap, body: Body) -> Response {
    if !secure_origin(&headers, &state.bind_host) {
        return json_response(
            StatusCode::FORBIDDEN,
            json!({ "error": "Origin or host rejected" }),
        );
    }
    let Ok(payload) = read_json_body(body, MAX_DASHBOARD_BYTES).await else {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": "Invalid JSON" }));
    };
    let u = payload
        .get("username")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let p = payload
        .get("password")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let expected_u = state.dashboard_user.lock().unwrap().clone();
    let expected_p = state.dashboard_password.lock().unwrap().clone();
    if !verify_credentials(u, p, &expected_u, &expected_p) {
        return json_response(
            StatusCode::UNAUTHORIZED,
            json!({ "error": "Invalid credentials" }),
        );
    }
    let sess = state.sessions.lock().unwrap().create(u);
    let cookie = build_session_cookie(&sess.token, false);
    let mut resp = json_response(StatusCode::OK, json!({ "ok": true, "username": u }));
    if let Ok(val) = HeaderValue::from_str(&cookie) {
        resp.headers_mut().insert("set-cookie", val);
    }
    resp
}

async fn dash_logout(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(tok) = get_cookie(&headers, "ag_session") {
        state.sessions.lock().unwrap().destroy(tok);
    }
    let mut resp = json_response(StatusCode::OK, json!({ "ok": true }));
    if let Ok(val) = HeaderValue::from_str(&build_clear_session_cookie(false)) {
        resp.headers_mut().insert("set-cookie", val);
    }
    resp
}

async fn dash_me(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if check_dashboard_auth(&state, &headers) {
        let user = state.dashboard_user.lock().unwrap().clone();
        json_response(
            StatusCode::OK,
            json!({ "authenticated": true, "username": user }),
        )
    } else {
        json_response(StatusCode::OK, json!({ "authenticated": false }))
    }
}

async fn dash_auth_disable(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    json_response(
        StatusCode::BAD_REQUEST,
        json!({ "error": "Dashboard authentication cannot be disabled" }),
    )
}

async fn dash_auth_configure(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let payload = match read_json_body(body, MAX_DASHBOARD_BYTES).await {
        Ok(v) => v,
        Err((status, msg)) => return json_response(status, json!({ "ok": false, "error": msg })),
    };
    let username = payload
        .get("username")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let password = payload
        .get("password")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if username.is_empty() || password.is_empty() {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({ "ok": false, "error": "Username and password are required" }),
        );
    }
    let mut updates = BTreeMap::new();
    updates.insert("DASHBOARD_USER".to_string(), username.to_string());
    updates.insert("DASHBOARD_PASSWORD".to_string(), password.to_string());
    if let Err(err) = write_settings(&state.paths, &updates) {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({ "ok": false, "error": err.to_string() }),
        );
    }
    let _ = reload_all_state(&state);
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_webhook_configure(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let payload = match read_json_body(body, MAX_DASHBOARD_BYTES).await {
        Ok(v) => v,
        Err((status, msg)) => return json_response(status, json!({ "ok": false, "error": msg })),
    };
    let webhook_url = payload
        .get("url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if !webhook_url.is_empty()
        && let Err(err) = provider_url(webhook_url)
    {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({ "ok": false, "error": err.to_string() }),
        );
    }
    let mut updates = BTreeMap::new();
    updates.insert("FAILOVER_WEBHOOK_URL".to_string(), webhook_url.to_string());
    if let Err(err) = write_settings(&state.paths, &updates) {
        return json_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            json!({ "ok": false, "error": err.to_string() }),
        );
    }
    let _ = reload_all_state(&state);
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_webhook_test(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let webhook_url = state
        .settings
        .lock()
        .unwrap()
        .get("FAILOVER_WEBHOOK_URL")
        .cloned()
        .unwrap_or_default();
    if webhook_url.trim().is_empty() {
        return json_response(
            StatusCode::OK,
            json!({ "ok": false, "error": "No FAILOVER_WEBHOOK_URL configured" }),
        );
    }
    let parsed = match provider_url(webhook_url.trim()) {
        Ok(u) => u,
        Err(err) => {
            return json_response(
                StatusCode::BAD_REQUEST,
                json!({ "ok": false, "error": err.to_string() }),
            );
        }
    };
    let body = json!({
        "event": "test",
        "timestamp": Utc::now().to_rfc3339(),
        "message": "Antigravity webhook test",
    });
    match state
        .client
        .post(parsed)
        .header("content-type", "application/json")
        .body(body.to_string())
        .timeout(std::time::Duration::from_secs(5))
        .send()
        .await
    {
        Ok(resp) => {
            let ok = resp.status().is_success();
            let status = resp.status().as_u16();
            let text = resp.text().await.unwrap_or_default();
            json_response(
                StatusCode::OK,
                json!({ "ok": ok, "status": status, "body": text }),
            )
        }
        Err(err) => json_response(
            StatusCode::OK,
            json!({ "ok": false, "error": err.to_string() }),
        ),
    }
}

async fn dash_failover_clear(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_status(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let stats = state.db.lock().ok().and_then(|db| db.get_stats(false).ok());
    let providers: Vec<Value> = state
        .providers
        .lock()
        .unwrap()
        .iter()
        .map(|p| json!({ "id": p.id, "enabled": p.enabled }))
        .collect();
    let aliases = state.resolver.lock().unwrap().alias_count();
    json_response(
        StatusCode::OK,
        json!({
            "status": "ok",
            "engine": "rust",
            "uptime": state.started_at.elapsed().as_secs_f64(),
            "modelAliases": aliases,
            "providers": providers,
            "stats": stats,
        }),
    )
}

async fn dash_config_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let settings = state.settings.lock().unwrap().clone();
    json_response(StatusCode::OK, mask_settings(&settings))
}

async fn dash_config_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let Ok(Value::Object(map)) = read_json_body(body, MAX_DASHBOARD_BYTES).await else {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({ "error": "Invalid config JSON" }),
        );
    };
    let mut updates = BTreeMap::new();
    for (k, v) in map {
        if let Some(s) = v.as_str() {
            updates.insert(k, s.to_string());
        }
    }
    if let Err(err) = write_settings(&state.paths, &updates) {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": err.to_string() }));
    }
    let _ = reload_all_state(&state);
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_models_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    json_response(
        StatusCode::OK,
        state.resolver.lock().unwrap().raw_value().clone(),
    )
}

async fn dash_models_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let Ok(value) = read_json_body(body, MAX_DASHBOARD_BYTES).await else {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({ "error": "Invalid models JSON" }),
        );
    };
    let Ok(path) = state.paths.data_file("models.json") else {
        return json_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            json!({ "error": "Cannot resolve models.json" }),
        );
    };
    if let Err(err) = state.resolver.lock().unwrap().save_to_path(&path, value) {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": err }));
    }
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_reload(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    match reload_all_state(&state) {
        Ok(()) => json_response(StatusCode::OK, json!({ "ok": true })),
        Err(err) => json_response(StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": err })),
    }
}

async fn dash_requests_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BTreeMap<String, String>>,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let limit = q.get("limit").and_then(|v| v.parse().ok()).unwrap_or(100);
    let offset = q.get("offset").and_then(|v| v.parse().ok()).unwrap_or(0);
    let rows = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.get_all_requests(limit, offset).ok())
        .unwrap_or_default();
    json_response(StatusCode::OK, json!({ "requests": rows }))
}

async fn dash_requests_delete(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let _ = state.db.lock().unwrap().clear_requests();
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_requests_dates(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let dates = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.get_request_dates().ok())
        .unwrap_or_default();
    json_response(StatusCode::OK, json!({ "dates": dates }))
}

async fn dash_requests_search(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BTreeMap<String, String>>,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let query = q.get("q").map(String::as_str).unwrap_or("");
    let limit = q.get("limit").and_then(|v| v.parse().ok()).unwrap_or(50);
    let offset = q.get("offset").and_then(|v| v.parse().ok()).unwrap_or(0);
    let (rows, total) = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.search_requests(query, limit, offset).ok())
        .unwrap_or_default();
    json_response(StatusCode::OK, json!({ "rows": rows, "total": total }))
}

async fn dash_sessions_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BTreeMap<String, String>>,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    if let Some(date) = q.get("date") {
        let sessions = state
            .db
            .lock()
            .ok()
            .and_then(|db| db.get_sessions_for_date(date).ok())
            .unwrap_or_default();
        return json_response(StatusCode::OK, json!({ "sessions": sessions }));
    }
    let dates = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.get_session_dates().ok())
        .unwrap_or_default();
    json_response(StatusCode::OK, json!({ "dates": dates }))
}

async fn dash_sessions_content(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BTreeMap<String, String>>,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let id = q
        .get("id")
        .or_else(|| q.get("sessionId"))
        .map(String::as_str)
        .unwrap_or("");
    let rows = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.get_session_content(id).ok())
        .unwrap_or_default();
    json_response(StatusCode::OK, json!({ "requests": rows }))
}

async fn dash_sessions_delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BTreeMap<String, String>>,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    if let Some(id) = q.get("id").or_else(|| q.get("sessionId")) {
        let _ = state.db.lock().unwrap().delete_session(id);
    }
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_logs_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BTreeMap<String, String>>,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let limit = q.get("limit").and_then(|v| v.parse().ok()).unwrap_or(200);
    let logs = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.get_recent_logs(limit).ok())
        .unwrap_or_default();
    json_response(StatusCode::OK, json!({ "logs": logs }))
}

async fn dash_logs_delete(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let _ = state.db.lock().unwrap().clear_logs();
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_cost_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BTreeMap<String, String>>,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let period = q.get("period").map(String::as_str).unwrap_or("day");
    let today_only = q
        .get("today")
        .map(|v| v == "true" || v == "1")
        .unwrap_or(false);
    let rows = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.get_cost_aggregation(period, today_only).ok())
        .unwrap_or_default();
    let stats = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.get_stats(today_only).ok());
    json_response(
        StatusCode::OK,
        json!({ "period": period, "rows": rows, "stats": stats }),
    )
}

async fn dash_rate_limit_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let rl = state.rate_limiter.lock().unwrap();
    let cfg = rl.config();
    let stats = rl.stats(now_ms());
    json_response(
        StatusCode::OK,
        json!({
            "globalMax": cfg.global_max,
            "providerMax": cfg.provider_max,
            "windowMs": cfg.window_ms,
            "active": cfg.global_max > 0 || cfg.provider_max > 0,
            "stats": stats,
        }),
    )
}

async fn dash_rate_limit_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let Ok(val) = read_json_body(body, MAX_DASHBOARD_BYTES).await else {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": "Invalid JSON" }));
    };
    let g = val
        .get("globalMax")
        .and_then(|v| v.as_u64())
        .map(|v| v as usize);
    let p = val
        .get("providerMax")
        .and_then(|v| v.as_u64())
        .map(|v| v as usize);
    let w = val.get("windowMs").and_then(|v| v.as_u64());
    if let Err(err) = state.rate_limiter.lock().unwrap().set_config(g, p, w) {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": err }));
    }
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_rate_limit_reset(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    state.rate_limiter.lock().unwrap().reset();
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_blocklist_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let data = state.blocklist.lock().unwrap().clone();
    json_response(
        StatusCode::OK,
        serde_json::to_value(data).unwrap_or_else(|_| json!({})),
    )
}

async fn dash_blocklist_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let Ok(val) = read_json_body(body, MAX_DASHBOARD_BYTES).await else {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": "Invalid JSON" }));
    };
    let Ok(data) = serde_json::from_value::<BlocklistData>(val) else {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({ "error": "Invalid blocklist shape" }),
        );
    };
    if let Ok(path) = state.paths.data_file("blocklist.json")
        && let Ok(text) = serde_json::to_string_pretty(&data)
    {
        let _ = fs::write(path, text);
    }
    *state.blocklist.lock().unwrap() = data;
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_pricing_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let raw = state
        .paths
        .data_file("pricing.json")
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or_else(|| json!({}));
    json_response(StatusCode::OK, raw)
}

async fn dash_pricing_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let Ok(val) = read_json_body(body, MAX_DASHBOARD_BYTES).await else {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": "Invalid JSON" }));
    };
    let text = serde_json::to_string_pretty(&val).unwrap_or_else(|_| "{}".into());
    let Ok(table) = PricingTable::from_json_str(&text) else {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({ "error": "Invalid pricing data" }),
        );
    };
    if let Ok(path) = state.paths.data_file("pricing.json") {
        let _ = fs::write(path, &text);
    }
    *state.pricing.lock().unwrap() = table;
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_search(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BTreeMap<String, String>>,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let term = q.get("q").map(String::as_str).unwrap_or("");
    let limit = q.get("limit").and_then(|v| v.parse().ok()).unwrap_or(20);
    let db = state.db.lock().unwrap();
    let (requests, req_total) = db.search_requests(term, limit, 0).unwrap_or_default();
    let (sessions, sess_total) = db.search_sessions(term, limit, 0).unwrap_or_default();
    let (logs, log_total) = db.search_logs(term, limit, 0).unwrap_or_default();
    json_response(
        StatusCode::OK,
        json!({
            "requests": { "rows": requests, "total": req_total },
            "sessions": { "rows": sessions, "total": sess_total },
            "logs": { "rows": logs, "total": log_total },
        }),
    )
}

async fn dash_requests_by_date(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<BTreeMap<String, String>>,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let date = q.get("date").map(String::as_str).unwrap_or("");
    let rows = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.get_requests_by_date(date).ok())
        .unwrap_or_default();
    json_response(StatusCode::OK, json!({ "requests": rows }))
}

async fn dash_models_flags_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let raw = state.resolver.lock().unwrap().raw_value().clone();
    let flags = raw
        .get("_model_capabilities")
        .cloned()
        .unwrap_or_else(|| json!({}));
    json_response(StatusCode::OK, flags)
}

async fn dash_models_flags_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let Ok(flags) = read_json_body(body, MAX_DASHBOARD_BYTES).await else {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": "Invalid JSON" }));
    };
    let Ok(path) = state.paths.data_file("models.json") else {
        return json_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            json!({ "error": "models.json unavailable" }),
        );
    };
    let mut resolver = state.resolver.lock().unwrap();
    let mut updated = resolver.raw_value().clone();
    if let Some(obj) = updated.as_object_mut() {
        obj.insert("_model_capabilities".into(), flags);
    }
    if let Err(err) = resolver.save_to_path(&path, updated) {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": err }));
    }
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_reasoning_effort_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let data = state
        .paths
        .data_file("reasoning-effort.json")
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or_else(|| json!({}));
    json_response(StatusCode::OK, data)
}

async fn dash_reasoning_effort_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let Ok(val) = read_json_body(body, MAX_DASHBOARD_BYTES).await else {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": "Invalid JSON" }));
    };
    if let Ok(path) = state.paths.data_file("reasoning-effort.json")
        && let Ok(text) = serde_json::to_string_pretty(&val)
    {
        let _ = fs::write(path, text);
    }
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn dash_events(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    (
        StatusCode::OK,
        [
            (
                HeaderName::from_static("content-type"),
                HeaderValue::from_static("text/event-stream"),
            ),
            (
                HeaderName::from_static("cache-control"),
                HeaderValue::from_static("no-cache"),
            ),
        ],
        "event: ready\ndata: {\"engine\":\"rust\"}\n\n",
    )
        .into_response()
}

async fn probe_local_providers(client: &reqwest::Client) -> Vec<Value> {
    const DEFS: &[(&str, &str, &str, &str)] = &[
        ("ollama", "Ollama", "http://127.0.0.1:11434", "/api/tags"),
        ("vllm", "vLLM", "http://127.0.0.1:8000", "/v1/models"),
        (
            "lmstudio",
            "LM Studio",
            "http://127.0.0.1:1234",
            "/v1/models",
        ),
        (
            "llamacpp",
            "llama.cpp",
            "http://127.0.0.1:8080",
            "/v1/models",
        ),
        (
            "textgen",
            "TextGen WebUI",
            "http://127.0.0.1:5000",
            "/v1/models",
        ),
    ];
    let mut out = Vec::with_capacity(DEFS.len());
    for &(id, label, base, ep) in DEFS {
        let url = format!("{base}{ep}");
        let res = client
            .get(&url)
            .timeout(std::time::Duration::from_millis(600))
            .send()
            .await;
        match res {
            Ok(r) if r.status().is_success() => {
                let text = r.text().await.unwrap_or_default();
                let models: Vec<String> = serde_json::from_str::<Value>(&text)
                    .ok()
                    .and_then(|v| {
                        let key = if id == "ollama" { "models" } else { "data" };
                        v.get(key).and_then(|a| a.as_array()).map(|arr| {
                            arr.iter()
                                .filter_map(|m| {
                                    m.get("name")
                                        .or_else(|| m.get("id"))
                                        .or_else(|| m.get("model"))
                                        .and_then(|s| s.as_str())
                                        .map(str::to_string)
                                })
                                .collect()
                        })
                    })
                    .unwrap_or_default();
                out.push(json!({
                    "id": id,
                    "label": label,
                    "baseUrl": base,
                    "online": true,
                    "models": models,
                }));
            }
            _ => {
                out.push(json!({
                    "id": id,
                    "label": label,
                    "baseUrl": base,
                    "online": false,
                    "models": [],
                }));
            }
        }
    }
    out
}

async fn dash_local_discover(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let providers = probe_local_providers(&state.client).await;
    json_response(StatusCode::OK, json!({ "providers": providers }))
}

async fn dash_replay(State(state): State<AppState>, headers: HeaderMap, body: Body) -> Response {
    if let Some(err) = guard_dashboard(&state, &headers) {
        return err;
    }
    let Ok(val) = read_json_body(body, MAX_DASHBOARD_BYTES).await else {
        return json_response(StatusCode::BAD_REQUEST, json!({ "error": "Invalid JSON" }));
    };
    let Some(req_id) = val.get("requestId").and_then(|v| v.as_str()) else {
        return json_response(
            StatusCode::BAD_REQUEST,
            json!({ "error": "requestId required" }),
        );
    };
    let Some(saved) = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.get_replay_request(req_id).ok().flatten())
    else {
        return json_response(
            StatusCode::NOT_FOUND,
            json!({ "error": "Snapshot not found" }),
        );
    };
    let model = val
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or(&saved.model)
        .to_string();
    execute_generation(
        &state,
        &model,
        false,
        saved.input,
        Some(format!("replay-{}", Uuid::new_v4())),
    )
    .await
}

async fn proxy_or_asset(
    state: AppState,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Body,
    upstream_base: Option<String>,
    serve_assets: bool,
) -> Response {
    if !secure_origin(&headers, &state.bind_host) {
        return json_response(
            StatusCode::FORBIDDEN,
            json!({ "error": "Origin or host rejected" }),
        );
    }
    if serve_assets && method == Method::GET {
        let lookup_path = if uri.path() == "/login" {
            "/login.html"
        } else {
            uri.path()
        };
        if let Some(asset) = dashboard_asset(lookup_path) {
            return (
                StatusCode::OK,
                [
                    (
                        HeaderName::from_static("content-type"),
                        HeaderValue::from_static(asset.content_type),
                    ),
                    (
                        HeaderName::from_static("x-content-type-options"),
                        HeaderValue::from_static("nosniff"),
                    ),
                ],
                asset.bytes,
            )
                .into_response();
        }
    }
    let Some(base) = upstream_base else {
        return json_response(
            StatusCode::NOT_FOUND,
            json!({ "error": "Route not available in pure Rust mode" }),
        );
    };
    let pq = uri.path_and_query().map(|x| x.as_str()).unwrap_or("/");
    let mut req = state.client.request(method, format!("{base}{pq}"));
    for (name, value) in &headers {
        if name == "connection" || name == "keep-alive" || name == "transfer-encoding" {
            continue;
        }
        req = req.header(name, value);
    }
    let req_body = reqwest::Body::wrap_stream(body.into_data_stream());
    match req.body(req_body).send().await {
        Ok(resp) => {
            let mut out = Response::builder().status(resp.status());
            for (name, value) in resp.headers() {
                if name == "transfer-encoding" || name == "connection" {
                    continue;
                }
                out = out.header(name, value);
            }
            out.body(Body::from_stream(resp.bytes_stream()))
                .unwrap_or_else(|_| {
                    json_response(
                        StatusCode::BAD_GATEWAY,
                        json!({ "error": "Upstream response failed" }),
                    )
                })
        }
        Err(err) => json_response(
            StatusCode::BAD_GATEWAY,
            json!({ "error": format!("Upstream proxy error: {err}") }),
        ),
    }
}

pub fn build_generation_router(state: AppState) -> Router {
    let fallback_state = state.clone();
    Router::new()
        .route("/health", get(gen_health))
        .route("/admin/shutdown", post(gen_shutdown))
        .route("/models", get(gen_models))
        .route("/v1beta/models", get(gen_models))
        .route("/v1/models/{spec}", post(gen_content))
        .route("/v1beta/models/{spec}", post(gen_content))
        .fallback(move |method, uri, headers, body| {
            let st = fallback_state.clone();
            let base = st.upstream_gen_base.clone();
            async move { proxy_or_asset(st, method, uri, headers, body, base, false).await }
        })
        .with_state(state)
}

pub fn build_dashboard_router(state: AppState) -> Router {
    let fallback_state = state.clone();
    Router::new()
        .route("/api/health", get(dash_health))
        .route("/api/auth/login", post(dash_login))
        .route("/api/auth/logout", post(dash_logout))
        .route("/api/auth/me", get(dash_me))
        .route("/api/auth/configure", post(dash_auth_configure))
        .route("/api/auth/disable", post(dash_auth_disable))
        .route("/api/webhook/configure", post(dash_webhook_configure))
        .route("/api/webhook-test", post(dash_webhook_test))
        .route("/api/failover/clear", post(dash_failover_clear))
        .route("/api/status", get(dash_status))
        .route("/api/config", get(dash_config_get).post(dash_config_post))
        .route("/api/models", get(dash_models_get).post(dash_models_post))
        .route("/api/reload", post(dash_reload))
        .route(
            "/api/requests",
            get(dash_requests_get).delete(dash_requests_delete),
        )
        .route("/api/requests/dates", get(dash_requests_dates))
        .route("/api/requests/by-date", get(dash_requests_by_date))
        .route("/api/requests/search", get(dash_requests_search))
        .route(
            "/api/sessions",
            get(dash_sessions_get).delete(dash_sessions_delete),
        )
        .route("/api/sessions/content", get(dash_sessions_content))
        .route("/api/sessions/requests", get(dash_sessions_content))
        .route(
            "/api/sessions/refresh",
            post(
                |State(st): State<AppState>, headers: HeaderMap| async move {
                    if let Some(err) = guard_dashboard(&st, &headers) {
                        return err;
                    }
                    json_response(StatusCode::OK, json!({ "ok": true }))
                },
            ),
        )
        .route(
            "/api/models/flags",
            get(dash_models_flags_get).post(dash_models_flags_post),
        )
        .route(
            "/api/reasoning-effort",
            get(dash_reasoning_effort_get).post(dash_reasoning_effort_post),
        )
        .route(
            "/api/reasoning-effort/reload",
            post(
                |State(st): State<AppState>, headers: HeaderMap| async move {
                    if let Some(err) = guard_dashboard(&st, &headers) {
                        return err;
                    }
                    json_response(StatusCode::OK, json!({ "ok": true }))
                },
            ),
        )
        .route("/api/events", get(dash_events))
        .route(
            "/api/local/discover",
            get(dash_local_discover).post(dash_local_discover),
        )
        .route(
            "/api/provider-models",
            get(
                |State(st): State<AppState>, headers: HeaderMap| async move {
                    if let Some(err) = guard_dashboard(&st, &headers) {
                        return err;
                    }
                    json_response(StatusCode::OK, json!({ "models": [] }))
                },
            ),
        )
        .route(
            "/api/provider-models/cache",
            delete(
                |State(st): State<AppState>, headers: HeaderMap| async move {
                    if let Some(err) = guard_dashboard(&st, &headers) {
                        return err;
                    }
                    json_response(StatusCode::OK, json!({ "ok": true }))
                },
            ),
        )
        .route(
            "/api/provider-models/warm",
            post(
                |State(st): State<AppState>, headers: HeaderMap| async move {
                    if let Some(err) = guard_dashboard(&st, &headers) {
                        return err;
                    }
                    json_response(StatusCode::OK, json!({ "ok": true }))
                },
            ),
        )
        .route(
            "/api/cert",
            get(
                |State(st): State<AppState>, headers: HeaderMap| async move {
                    if !secure_origin(&headers, &st.bind_host) {
                        return json_response(
                            StatusCode::FORBIDDEN,
                            json!({ "error": "Origin or host rejected" }),
                        );
                    }
                    json_response(
                        StatusCode::NOT_FOUND,
                        json!({ "error": "TLS certificate not configured" }),
                    )
                },
            ),
        )
        .route("/api/logs", get(dash_logs_get).delete(dash_logs_delete))
        .route("/api/cost", get(dash_cost_get))
        .route(
            "/api/rate-limit",
            get(dash_rate_limit_get).post(dash_rate_limit_post),
        )
        .route("/api/rate-limit/reset", post(dash_rate_limit_reset))
        .route(
            "/api/blocklist",
            get(dash_blocklist_get).post(dash_blocklist_post),
        )
        .route(
            "/api/pricing",
            get(dash_pricing_get).post(dash_pricing_post),
        )
        .route("/api/search", get(dash_search))
        .route("/api/replay", post(dash_replay))
        .route(
            "/api/providers",
            get(
                |State(st): State<AppState>, headers: HeaderMap| async move {
                    if let Some(err) = guard_dashboard(&st, &headers) {
                        return err;
                    }
                    let list: Vec<Value> = st
                        .providers
                        .lock()
                        .unwrap()
                        .iter()
                        .map(|p| json!({ "id": p.id, "enabled": p.enabled }))
                        .collect();
                    json_response(StatusCode::OK, json!({ "providers": list }))
                },
            ),
        )
        .route(
            "/api/logs/stats",
            get(
                |State(st): State<AppState>, headers: HeaderMap| async move {
                    if let Some(err) = guard_dashboard(&st, &headers) {
                        return err;
                    }
                    let count = st
                        .db
                        .lock()
                        .ok()
                        .and_then(|db| db.get_recent_logs(1000).ok())
                        .map(|l| l.len())
                        .unwrap_or(0);
                    json_response(StatusCode::OK, json!({ "count": count }))
                },
            ),
        )
        .route("/favicon.ico", delete(|| async { StatusCode::NO_CONTENT }))
        .fallback(move |method, uri, headers, body| {
            let st = fallback_state.clone();
            let base = st.upstream_dash_base.clone();
            async move { proxy_or_asset(st, method, uri, headers, body, base, true).await }
        })
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;
    use tokio::net::TcpListener;

    async fn spawn_test_dashboard() -> (String, std::path::PathBuf, Arc<Notify>) {
        let dir = std::env::temp_dir().join(format!("agy-gw-dash-{}", Uuid::new_v4()));
        let paths = DataPaths::from_root(&dir);
        let mut seed = BTreeMap::new();
        seed.insert("DASHBOARD_USER".into(), "admin".into());
        seed.insert("DASHBOARD_PASSWORD".into(), "initial-password-1234".into());
        write_settings(&paths, &seed).unwrap();
        let settings = read_settings(&paths).unwrap();
        let db = GatewayDb::open(&paths.db_path).unwrap();
        let models_path = paths.data_file("models.json").unwrap();
        let shutdown = Arc::new(Notify::new());
        let state = AppState {
            paths,
            bind_host: "127.0.0.1".into(),
            token: Arc::new(Mutex::new("tok-12345678901234".into())),
            dashboard_user: Arc::new(Mutex::new("admin".into())),
            dashboard_password: Arc::new(Mutex::new("initial-password-1234".into())),
            settings: Arc::new(Mutex::new(settings)),
            providers: Arc::new(Mutex::new(vec![])),
            resolver: Arc::new(Mutex::new(ModelResolver::load_from_path(&models_path))),
            pricing: Arc::new(Mutex::new(PricingTable::default())),
            blocklist: Arc::new(Mutex::new(BlocklistData::default())),
            rate_limiter: Arc::new(Mutex::new(RateLimiter::new(
                crate::rate_limiter::RateLimitConfig {
                    global_max: 0,
                    provider_max: 0,
                    window_ms: 60_000,
                },
            ))),
            reasoning: Arc::new(Mutex::new(ReasoningStore::default())),
            sessions: Arc::new(Mutex::new(SessionStore::default())),
            db: Arc::new(Mutex::new(db)),
            client: reqwest::Client::new(),
            started_at: Instant::now(),
            shutdown: shutdown.clone(),
            upstream_gen_base: None,
            upstream_dash_base: None,
        };
        let app = build_dashboard_router(state);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let stop = shutdown.clone();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async move { stop.notified().await })
                .await;
        });
        (format!("http://{addr}"), dir, shutdown)
    }

    #[tokio::test]
    async fn wave_a_routes_enforce_auth_and_update_settings() {
        let (base, dir, stop) = spawn_test_dashboard().await;
        let client = reqwest::Client::new();
        let auth_header = |u: &str, p: &str| {
            format!(
                "Basic {}",
                base64::engine::general_purpose::STANDARD.encode(format!("{u}:{p}"))
            )
        };

        for path in [
            "/api/auth/configure",
            "/api/webhook/configure",
            "/api/webhook-test",
            "/api/failover/clear",
        ] {
            let resp = client.post(format!("{base}{path}")).send().await.unwrap();
            assert_eq!(resp.status(), reqwest::StatusCode::UNAUTHORIZED, "{path}");
        }

        let auth = auth_header("admin", "initial-password-1234");
        let resp = client
            .post(format!("{base}/api/failover/clear"))
            .header("authorization", &auth)
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        let body: Value = serde_json::from_str(&resp.text().await.unwrap()).unwrap();
        assert_eq!(body["ok"], true);

        let resp = client
            .post(format!("{base}/api/webhook-test"))
            .header("authorization", &auth)
            .send()
            .await
            .unwrap();
        let body: Value = serde_json::from_str(&resp.text().await.unwrap()).unwrap();
        assert_eq!(body["ok"], false);

        let resp = client
            .post(format!("{base}/api/webhook/configure"))
            .header("authorization", &auth)
            .header("content-type", "application/json")
            .body(json!({ "url": "file:///etc/passwd" }).to_string())
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::BAD_REQUEST);

        let resp = client
            .post(format!("{base}/api/webhook/configure"))
            .header("authorization", &auth)
            .header("content-type", "application/json")
            .body(json!({ "url": "https://example.invalid/hook" }).to_string())
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::OK);

        let resp = client
            .post(format!("{base}/api/auth/configure"))
            .header("authorization", &auth)
            .header("content-type", "application/json")
            .body(json!({ "username": "operator", "password": "updated-password-5678" }).to_string())
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        let new_auth = auth_header("operator", "updated-password-5678");
        let resp = client
            .post(format!("{base}/api/failover/clear"))
            .header("authorization", &new_auth)
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::OK);

        stop.notify_one();
        let _ = fs::remove_dir_all(&dir);
    }
}
