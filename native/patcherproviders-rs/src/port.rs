//! The Rust port of `packages/patcher/src/providers.ts`.
//!
//! The provider catalog is reconstructed from the `defineProvider` definitions in
//! `packages/shared/src/providers.mjs`; `packages/patcher/src/providers.ts` narrows each entry
//! to the five fields it exposes.

#![forbid(unsafe_code)]

use crate::catalog;
use url::Url;

const OPENCODE_PROVIDERS: [&str; 3] = ["opencode", "zen", "opencode-go"];
const ANTHROPIC_LEGACY_PROVIDERS: [&str; 5] =
    ["deepseek", "kimi", "fireworks", "lmstudio", "llamacpp"];
const WORKERS_ERROR: &str = "Set the Cloudflare API URL to https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1/chat/completions using your 32-character Account ID.";

fn spec_for(id: &str) -> Option<&'static catalog::Spec> {
    catalog::SPECS.iter().find(|spec| spec.id == id)
}

fn is_opencode(provider: Option<&str>) -> bool {
    OPENCODE_PROVIDERS.contains(&provider.unwrap_or(""))
}

fn preset(spec: &catalog::Spec) -> serde_json::Value {
    serde_json::json!({
        "id": spec.id,
        "label": spec.label,
        "defaultUrl": spec.default_url,
        "apiFormat": spec.api_format.unwrap_or("openai"),
        "keyRequired": spec.key_required,
    })
}

fn opencode_path(path: &str) -> bool {
    ["/inference", "/zen"].iter().any(|prefix| {
        path.strip_prefix(prefix)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    })
}

fn workers_path(path: &str) -> Option<String> {
    let rest = path.strip_prefix("/client/v4/accounts/")?;
    let (account, tail) = rest.split_once('/')?;
    if account.len() != 32 || !account.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let tail = tail.strip_prefix("ai")?.strip_prefix("/v1")?;
    let tail = tail.strip_suffix('/').unwrap_or(tail);
    if tail.is_empty() || tail == "/chat/completions" {
        Some(format!("/client/v4/accounts/{account}/ai"))
    } else {
        None
    }
}

/// Port of `getProvider` (`packages/patcher/src/providers.ts:44`).
pub fn get_provider(id: String) -> Result<Option<serde_json::Value>, String> {
    Ok(spec_for(&id).map(preset))
}

/// Port of `isOpencodeProvider` (`packages/patcher/src/providers.ts:55`).
pub fn is_opencode_provider(provider: Option<String>) -> Result<bool, String> {
    Ok(is_opencode(provider.as_deref()))
}

/// Port of `isOpencodeEndpoint` (`packages/patcher/src/providers.ts:60`).
pub fn is_opencode_endpoint(api_url: String, provider: Option<String>) -> Result<bool, String> {
    if is_opencode(provider.as_deref()) {
        return Ok(true);
    }
    let Ok(url) = Url::parse(&api_url) else {
        return Ok(false);
    };
    Ok(url.origin().ascii_serialization() == "https://opencode.ai" && opencode_path(url.path()))
}

/// Port of `describeOpencodeAccessError` (`packages/patcher/src/providers.ts:71`).
pub fn describe_opencode_access_error(status: f64, body: Option<String>) -> Result<String, String> {
    let body = body.unwrap_or_default();
    if status == 403.0
        && body
            .to_lowercase()
            .contains("free tier can only be used from within opencode")
    {
        return Ok("OpenCode restricts this free model to its own client (HTTP 403). Use the official OpenCode client or choose a model available to external clients through the OpenCode API.".into());
    }
    if status == 401.0 {
        return Ok("OpenCode authentication rejected (HTTP 401). Add a valid OpenCode Console API key for paid models; keyless access is limited to the free chat models allowed by the service.".into());
    }
    let code = crate::js::number_to_string(status);
    Ok(format!(
        "OpenCode denied access (HTTP {code}). Check the model, workspace permissions, and API key or Go subscription. Free pricing does not guarantee access from every client."
    ))
}

/// Port of `workersAiAccountPath` (`packages/patcher/src/providers.ts:82`).
pub fn workers_ai_account_path(
    api_url: String,
    provider: Option<String>,
) -> Result<Option<String>, String> {
    let url = Url::parse(&api_url).map_err(|_| "TypeError: Invalid URL".to_string())?;
    let path = url.path();
    let official = provider.as_deref() == Some("workers-ai")
        || (url.origin().ascii_serialization() == "https://api.cloudflare.com"
            && path.starts_with("/client/v4/accounts/"));
    if !official {
        return Ok(None);
    }
    match workers_path(path) {
        Some(base) => Ok(Some(base)),
        None => Err(format!("Error: {WORKERS_ERROR}")),
    }
}

/// Port of `resolveApiFormat` (`packages/patcher/src/providers.ts:99`).
pub fn resolve_api_format(provider: String, r#override: Option<String>) -> Result<String, String> {
    if let Some(value) = r#override.filter(|value| !value.is_empty()) {
        return Ok(value);
    }
    if ANTHROPIC_LEGACY_PROVIDERS.contains(&provider.as_str()) {
        return Ok("anthropic".into());
    }
    Ok(spec_for(&provider)
        .map(|spec| spec.api_format.unwrap_or("openai").to_string())
        .unwrap_or_else(|| "openai".into()))
}
