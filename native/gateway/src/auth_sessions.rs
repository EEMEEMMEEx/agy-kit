use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::HeaderMap;
use base64::Engine;
use subtle::ConstantTimeEq;
use uuid::Uuid;

pub const SESSION_TTL_SECS: u64 = 24 * 60 * 60;

#[derive(Debug, Clone)]
pub struct Session {
    pub token: String,
    pub username: String,
    pub created_at: u64,
    pub expires_at: u64,
}

#[derive(Debug, Default)]
pub struct SessionStore {
    sessions: HashMap<String, Session>,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn constant_time_eq(a: &str, b: &str) -> bool {
    let ba = a.as_bytes();
    let bb = b.as_bytes();
    ba.len() == bb.len() && bool::from(ba.ct_eq(bb))
}

pub fn verify_credentials(
    username: &str,
    password: &str,
    expected_user: &str,
    expected_pass: &str,
) -> bool {
    if expected_user.is_empty() || expected_pass.len() < 16 {
        return false;
    }
    if username.is_empty() || password.is_empty() {
        return false;
    }
    constant_time_eq(username, expected_user) && constant_time_eq(password, expected_pass)
}

pub fn verify_basic_auth(headers: &HeaderMap, expected_user: &str, expected_pass: &str) -> bool {
    let Some(raw) = headers.get("authorization").and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let Some(b64) = raw.strip_prefix("Basic ") else {
        return false;
    };
    let Ok(decoded) = base64::engine::general_purpose::STANDARD.decode(b64.trim()) else {
        return false;
    };
    let Ok(text) = String::from_utf8(decoded) else {
        return false;
    };
    let Some((u, p)) = text.split_once(':') else {
        return false;
    };
    verify_credentials(u, p, expected_user, expected_pass)
}

pub fn get_cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    let raw = headers.get("cookie")?.to_str().ok()?;
    for part in raw.split(';') {
        let Some((k, v)) = part.split_once('=') else {
            continue;
        };
        if k.trim() != name {
            continue;
        }
        let val = v.trim();
        let unquoted = val
            .strip_prefix('"')
            .and_then(|s| s.strip_suffix('"'))
            .unwrap_or(val);
        return Some(unquoted);
    }
    None
}

pub fn build_session_cookie(token: &str, secure: bool) -> String {
    let mut parts = vec![
        format!("ag_session={token}"),
        "Path=/".into(),
        "HttpOnly".into(),
        "SameSite=Lax".into(),
        format!("Max-Age={SESSION_TTL_SECS}"),
    ];
    if secure {
        parts.push("Secure".into());
    }
    parts.join("; ")
}

pub fn build_clear_session_cookie(secure: bool) -> String {
    let mut parts = vec![
        "ag_session=",
        "Path=/",
        "HttpOnly",
        "SameSite=Lax",
        "Max-Age=0",
    ];
    if secure {
        parts.push("Secure");
    }
    parts.join("; ")
}

impl SessionStore {
    pub fn create(&mut self, username: &str) -> Session {
        self.purge_expired();
        let now = now_secs();
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let sess = Session {
            token: token.clone(),
            username: username.to_string(),
            created_at: now,
            expires_at: now + SESSION_TTL_SECS,
        };
        self.sessions.insert(token, sess.clone());
        sess
    }

    pub fn get(&mut self, token: &str) -> Option<Session> {
        let sess = self.sessions.get(token)?.clone();
        if now_secs() > sess.expires_at {
            self.sessions.remove(token);
            return None;
        }
        Some(sess)
    }

    pub fn destroy(&mut self, token: &str) {
        self.sessions.remove(token);
    }

    pub fn purge_expired(&mut self) {
        let now = now_secs();
        self.sessions.retain(|_, v| now <= v.expires_at);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn verifies_basic_auth_and_session_cookies() {
        let mut store = SessionStore::default();
        let pass = "super-secret-password-123";
        assert!(verify_credentials("admin", pass, "admin", pass));
        assert!(!verify_credentials("admin", "short", "admin", "short"));

        let s = store.create("admin");
        assert_eq!(store.get(&s.token).unwrap().username, "admin");
        let cookie = build_session_cookie(&s.token, false);
        assert!(cookie.contains("HttpOnly"));

        let mut h = HeaderMap::new();
        h.insert(
            "cookie",
            HeaderValue::from_str(&format!("foo=bar; ag_session={}", s.token)).unwrap(),
        );
        assert_eq!(get_cookie(&h, "ag_session"), Some(s.token.as_str()));

        let encoded = base64::engine::general_purpose::STANDARD.encode(format!("admin:{pass}"));
        h.insert(
            "authorization",
            HeaderValue::from_str(&format!("Basic {encoded}")).unwrap(),
        );
        assert!(verify_basic_auth(&h, "admin", pass));

        store.destroy(&s.token);
        assert!(store.get(&s.token).is_none());
    }
}
