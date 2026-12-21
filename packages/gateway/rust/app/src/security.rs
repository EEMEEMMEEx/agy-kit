use axum::http::HeaderMap;
use subtle::ConstantTimeEq;

pub fn is_loopback(host: &str) -> bool {
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

fn extract_host_only(authority: &str) -> Option<&str> {
    if authority.is_empty() {
        return None;
    }
    if let Some(rest) = authority.strip_prefix('[') {
        let end = rest.find(']')?;
        return Some(&rest[..end]);
    }
    // Single colon indicates host:port; multiple colons without brackets is invalid authority.
    match authority.split_once(':') {
        Some((h, port)) if !port.contains(':') => Some(h),
        None => Some(authority),
        _ => None,
    }
}

fn extract_origin_authority(origin: &str) -> Option<&str> {
    let (_, rest) = origin.split_once("://")?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    Some(&rest[..end])
}

/// Validates Host and Origin headers matching `server.ts#secureOrigin`.
pub fn secure_origin(headers: &HeaderMap, bind_host: &str) -> bool {
    let Some(authority) = headers.get("host").and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let Some(hostname) = extract_host_only(authority) else {
        return false;
    };
    if is_loopback(bind_host) && !is_loopback(hostname) {
        return false;
    }
    if let Some(origin_raw) = headers.get("origin") {
        let Ok(origin) = origin_raw.to_str() else {
            return false;
        };
        let Some(origin_authority) = extract_origin_authority(origin) else {
            return false;
        };
        if !origin_authority.eq_ignore_ascii_case(authority) {
            return false;
        }
    }
    true
}

/// Constant-time bearer or `x-goog-api-key` verification matching `server.ts#authorized`.
pub fn authorized(headers: &HeaderMap, expected_token: &str) -> bool {
    if expected_token.is_empty() {
        return false;
    }
    let key = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .or_else(|| headers.get("x-goog-api-key").and_then(|v| v.to_str().ok()));
    let Some(key) = key else {
        return false;
    };
    let a = key.as_bytes();
    let b = expected_token.as_bytes();
    a.len() == b.len() && bool::from(a.ct_eq(b))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn enforces_loopback_origin_and_constant_time_auth() {
        let mut h = HeaderMap::new();
        h.insert("host", HeaderValue::from_static("127.0.0.1:51000"));
        assert!(secure_origin(&h, "127.0.0.1"));

        h.insert("origin", HeaderValue::from_static("https://evil.invalid"));
        assert!(!secure_origin(&h, "127.0.0.1"));

        h.insert("origin", HeaderValue::from_static("http://127.0.0.1:51000"));
        assert!(secure_origin(&h, "127.0.0.1"));

        h.insert("host", HeaderValue::from_static("evil.example:51000"));
        h.remove("origin");
        assert!(!secure_origin(&h, "127.0.0.1"));

        let mut ah = HeaderMap::new();
        assert!(!authorized(&ah, "secret-token-1234"));
        ah.insert(
            "authorization",
            HeaderValue::from_static("Bearer secret-token-1234"),
        );
        assert!(authorized(&ah, "secret-token-1234"));
        assert!(!authorized(&ah, "wrong-token-12345"));
    }
}
