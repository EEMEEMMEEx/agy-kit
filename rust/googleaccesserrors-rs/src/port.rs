//! The Rust port of `packages/patcher/src/googleAccessErrors.ts`.
//!
//! Replace each `unimplemented!` with the port of the source function. Return `Err` where
//! the source throws or raises: the caller gets an error there too. After changing a
//! signature, run `rust-anything refresh` to regenerate the bindings. `rust-anything diff` checks
//! behavior against what the source recorded.

#![forbid(unsafe_code)]

/// Port of `describeGoogleAccessError` (`packages/patcher/src/googleAccessErrors.ts:11`).
pub fn describe_google_access_error(
    status: f64,
    operation: Option<String>,
) -> Result<serde_json::Value, String> {
    let oauth = operation.as_deref() == Some("oauth");
    let service = if oauth {
        "Google OAuth"
    } else {
        "Google Cloud Code"
    };
    let code = if status.is_finite() && status.fract() == 0.0 && (100.0..=599.0).contains(&status) {
        status
    } else {
        502.0
    };
    let (category, message) = if code == 401.0 {
        (
            "authentication",
            format!(
                "{service} rejected authorization (HTTP 401). Reconnect this account using your OAuth client."
            ),
        )
    } else if code == 403.0 {
        (
            "access-denied",
            if oauth {
                "Google OAuth denied access (HTTP 403). Check your OAuth client, consent/test users and account access settings. This is not a quota limit.".to_string()
            } else {
                "Google Cloud Code denied access (HTTP 403). Check account/project permissions and service eligibility. Signing in does not grant access; this status alone does not identify a required subscription.".to_string()
            },
        )
    } else if code == 429.0 {
        (
            "rate-limited",
            format!(
                "{service} reported a rate or quota limit (HTTP 429). Respect the provider retry/reset delay; signing in again does not increase quota."
            ),
        )
    } else if code == 408.0 || code >= 500.0 {
        (
            "transient",
            format!(
                "{service} is temporarily unavailable (HTTP {code}). Retry later; switching accounts may not resolve provider-wide demand. This is not an authentication failure."
            ),
        )
    } else {
        (
            "request-failed",
            if oauth {
                format!(
                    "Google OAuth request failed (HTTP {code}). Check your OAuth client configuration."
                )
            } else {
                format!(
                    "Google Cloud Code request failed (HTTP {code}). Check the endpoint, model and project configuration."
                )
            },
        )
    };
    Ok(serde_json::json!({ "category": category, "message": message }))
}
