//! Port of `packages/gateway/src/provider-endpoints.ts`.

#![forbid(unsafe_code)]

use url::Url;

fn has_ver(path: &str) -> bool {
    let b = path.as_bytes();
    for i in 0..b.len() {
        if i + 2 < b.len() && b[i] == b'/' && b[i + 1] == b'v' && b[i + 2].is_ascii_digit() {
            let mut j = i + 3;
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            if j + 4 <= b.len() && &b[j..j + 4] == b"beta" {
                j += 4;
            }
            if j == b.len() || b[j] == b'/' {
                return true;
            }
        }
    }
    false
}

/// Port of `openAIEndpoint` (`packages/gateway/src/provider-endpoints.ts:11`).
pub fn open_ai_endpoint(base_url: String, endpoint: String) -> Result<String, String> {
    let mut u = Url::parse(&base_url).map_err(|_| "TypeError: Invalid URL".to_string())?;
    if !matches!(u.scheme(), "http" | "https") || !u.username().is_empty() || u.password().is_some()
    {
        return Err("Error: Provider URL must use HTTP(S) without embedded credentials".into());
    }
    u.set_fragment(None);
    let trimmed = u.path().trim_end_matches('/');
    let base = trimmed
        .strip_suffix("/chat/completions")
        .or_else(|| trimmed.strip_suffix("/models"))
        .unwrap_or(trimmed);
    let path = if has_ver(base) {
        format!("{base}/{endpoint}")
    } else {
        format!("{base}/v1/{endpoint}")
    };
    u.set_path(&path);
    Ok(u.to_string())
}
