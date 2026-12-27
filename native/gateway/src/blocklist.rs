use regex::Regex;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlocklistData {
    #[serde(default)]
    pub blocked_providers: Vec<String>,
    #[serde(default)]
    pub blocked_models: Vec<String>,
    #[serde(default)]
    pub content_patterns: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BlockResult {
    pub blocked: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

fn escape_wildcard_to_regex(pattern: &str) -> String {
    let mut out = String::from("^");
    for ch in pattern.chars() {
        match ch {
            '*' => out.push_str(".*"),
            '.' | '+' | '?' | '^' | '$' | '{' | '}' | '(' | ')' | '|' | '[' | ']' | '\\' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out.push('$');
    out
}

pub fn check_blocked(
    data: &BlocklistData,
    providers: &[&str],
    model: &str,
    content: Option<&str>,
) -> BlockResult {
    for p in providers {
        if data.blocked_providers.iter().any(|b| b == p) {
            return BlockResult {
                blocked: true,
                reason: Some(format!("Provider \"{p}\" is blocked")),
            };
        }
    }

    let model_blocked = data.blocked_models.iter().any(|p| {
        let literal_prefix = p.replace('*', "");
        if model == p
            || model.contains(p.as_str())
            || (!literal_prefix.is_empty() && model.starts_with(&literal_prefix))
        {
            return true;
        }
        if !p.contains('*') {
            return false;
        }
        Regex::new(&escape_wildcard_to_regex(p))
            .map(|re| re.is_match(model))
            .unwrap_or(false)
    });
    if model_blocked {
        return BlockResult {
            blocked: true,
            reason: Some(format!("Model \"{model}\" matches a blocked pattern")),
        };
    }

    if let Some(text) = content
        && !data.content_patterns.is_empty()
    {
        for pattern in &data.content_patterns {
            if pattern.is_empty() || pattern.encode_utf16().count() > 256 {
                continue;
            }
            if let Ok(re) = Regex::new(&format!("(?i){pattern}"))
                && re.is_match(text)
            {
                return BlockResult {
                    blocked: true,
                    reason: Some(format!("Content matches blocked pattern: {pattern}")),
                };
            }
        }
    }

    BlockResult {
        blocked: false,
        reason: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_provider_model_and_content_and_skips_invalid_regex() {
        let data = BlocklistData {
            blocked_providers: vec!["bad-prov".into()],
            blocked_models: vec!["secret-*".into(), "gpt-banned".into()],
            content_patterns: vec!["[invalid(".into(), "drop\\s+table".into()],
        };
        assert!(check_blocked(&data, &["bad-prov"], "ok", None).blocked);
        assert!(check_blocked(&data, &["openai"], "secret-v1", None).blocked);
        assert!(check_blocked(&data, &["openai"], "gpt-banned", None).blocked);
        assert!(check_blocked(&data, &["openai"], "ok", Some("please DROP TABLE users")).blocked);
        assert!(!check_blocked(&data, &["openai"], "ok", Some("hello world")).blocked);
    }
}
