use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderErrorClass {
    Retry,
    Failover,
}

static RETRYABLE_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r"429",
        r"(?i)rate_limit",
        r"413",
        r"(?i)Request too large",
        r"API error 5\d\d",
        r"(?i)timeout",
        r"(?i)timed out",
        r"(?i)fetch failed",
        r"(?i)ECONN",
        r"(?i)socket hang up",
        r"(?i)Too Many Requests",
    ]
    .into_iter()
    .map(|pat| Regex::new(pat).expect("valid static retryable regex"))
    .collect()
});

static DETERMINISTIC_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r"API error 400",
        r"API error 401",
        r"API error 403",
        r"API error 404",
        r"API error 410",
        r"which this proxy does not support",
        r"FreeUsageLimitError",
    ]
    .into_iter()
    .map(|pat| Regex::new(pat).expect("valid static deterministic regex"))
    .collect()
});

static ACCOUNT_FAILURE_PATTERN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)CreditsError|Insufficient balance|billing|RegionError|DataPolicyError|opt in")
        .expect("valid static account failure regex")
});

/// Classify a provider failure as retryable (429/5xx/network) or deterministic
/// (400/401/403/404/410 ...). Unknown errors default to `Retry`.
pub fn classify_provider_error(message: &str) -> ProviderErrorClass {
    if RETRYABLE_PATTERNS.iter().any(|re| re.is_match(message)) {
        return ProviderErrorClass::Retry;
    }
    if DETERMINISTIC_PATTERNS.iter().any(|re| re.is_match(message)) {
        return ProviderErrorClass::Failover;
    }
    ProviderErrorClass::Retry
}

/// Account/billing failures require human action in the provider console.
pub fn is_account_failure(message: &str) -> bool {
    ACCOUNT_FAILURE_PATTERN.is_match(message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn c1_deterministic_failures_fail_over() {
        let cases = [
            r#"[opencode-go] API error 400: {"error":{"type":"server_error","message":"Upstream request failed: [1210] cannot be disabled"}}"#,
            r#"[zen] API error 401: {"type":"error","error":{"type":"ModelError","message":"Model X is not supported"}}"#,
            r#"[opencode-go] API error 401: {"type":"error","error":{"type":"CreditsError","message":"Insufficient balance"}}"#,
            r#"[opencode-go] API error 400: {"type":"error","error":{"type":"MissingSessionID","message":"..."}}"#,
            "[nvidia] API error 404: 404 page not found",
            r#"[nvidia] API error 410: {"title":"Gone","detail":"model reached end of life"}"#,
            "[groq] API error 403: forbidden",
            r#"[opencode-go] API error 403: {"type":"error","error":{"type":"RegionError","message":"only available hosted in China, requires opt in"}}"#,
            "[opencode-go] Model muse-spark-1.3-contributor requires the Go /responses endpoint, which this proxy does not support (chat/completions only).",
            "[opencode-go] Model minimax-m3 requires the Go /messages endpoint, which this proxy does not support.",
        ];
        for msg in cases {
            assert_eq!(
                classify_provider_error(msg),
                ProviderErrorClass::Failover,
                "expected failover for: {msg}"
            );
        }
    }

    #[test]
    fn c1b_free_usage_limit_and_429() {
        assert_eq!(
            classify_provider_error("FreeUsageLimitError: quota exhausted"),
            ProviderErrorClass::Failover
        );
        assert_eq!(
            classify_provider_error(
                r#"[zen] API error 429: {"type":"error","error":{"type":"FreeUsageLimitError","message":"Rate limit exceeded"}}"#
            ),
            ProviderErrorClass::Retry
        );
    }

    #[test]
    fn c2_transient_failures_retry() {
        let cases = [
            r#"[zen] API error 500: {"type":"error","message":"Internal server error"}"#,
            r#"[nvidia] API error 429: {"status":429,"title":"Too Many Requests"}"#,
            r#"[zen] API error 429: {"type":"error","message":"Rate limit exceeded"}"#,
            "upstream timed out for POST /v1/chat/completions",
            "[proxy] upstream error: fetch failed",
            "[nvidia] API error 502: Bad Gateway",
            "[nvidia] API error 503: Service Unavailable",
        ];
        for msg in cases {
            assert_eq!(classify_provider_error(msg), ProviderErrorClass::Retry);
        }
    }

    #[test]
    fn c3_unknown_defaults_to_retry() {
        assert_eq!(
            classify_provider_error("something weird happened"),
            ProviderErrorClass::Retry
        );
        assert_eq!(classify_provider_error(""), ProviderErrorClass::Retry);
    }

    #[test]
    fn c4_account_failure_flags_billing_only() {
        assert!(is_account_failure(
            r#"[opencode-go] API error 401: {"type":"error","error":{"type":"CreditsError","message":"Insufficient balance"}}"#
        ));
        assert!(is_account_failure(
            r#"[opencode-go] API error 403: {"type":"error","error":{"type":"RegionError","message":"requires explicit opt in"}}"#
        ));
        assert!(is_account_failure(
            r#"[opencode-go] API error 403: {"type":"error","error":{"type":"DataPolicyError","message":"requires explicit opt in"}}"#
        ));
        assert!(!is_account_failure(
            "[zen] API error 500: Internal server error"
        ));
        assert!(!is_account_failure(
            "[nvidia] API error 429: Too Many Requests"
        ));
    }
}
