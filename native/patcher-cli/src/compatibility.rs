use serde_json::{Value, json};

use crate::ledger::{Ledger, lookup_verdict};

pub struct CompatRow {
    pub id: &'static str,
    pub label: &'static str,
    pub min: [u32; 3],
    pub max: [u32; 3],
    pub verified: &'static [&'static str],
}

pub const COMPATIBILITY_TABLE: &[CompatRow] = &[
    CompatRow {
        id: "inline-endpoints",
        label: "<= 2.31.x",
        min: [0, 0, 0],
        max: [2, 31, 999],
        verified: &["2.0.6", "2.17.0"],
    },
    CompatRow {
        id: "shared-ls-defaults-legacy",
        label: "2.32.x - 2.33.x",
        min: [2, 32, 0],
        max: [2, 33, 999],
        verified: &["2.32.1", "2.33.0"],
    },
    CompatRow {
        id: "shared-ls-defaults-csrf",
        label: "2.34.x - 2.39.x",
        min: [2, 34, 0],
        max: [2, 39, 999],
        verified: &["2.35.2"],
    },
    CompatRow {
        id: "shared-ls-defaults-http-port",
        label: "2.40.1 - 2.43.x",
        min: [2, 40, 1],
        max: [2, 43, 999],
        verified: &["2.40.1", "2.41.1", "2.42.0", "2.43.0", "2.43.1"],
    },
];

pub fn parse_version(version: &str) -> Option<[u32; 3]> {
    let trimmed = version.trim();
    let mut parts = trimmed.split(|c: char| !c.is_ascii_digit());
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.parse().ok()?;
    Some([major, minor, patch])
}

pub fn compatibility_for(
    version: &str,
    ledger: Option<&Ledger>,
    archive_hash: Option<&str>,
) -> Value {
    let normalized = version.trim();
    let Some(parsed) = parse_version(normalized) else {
        return json!({
            "version": if normalized.is_empty() { "unknown" } else { normalized },
            "status": "unknown",
            "verified": false,
            "stale": false
        });
    };
    let row = COMPATIBILITY_TABLE
        .iter()
        .find(|r| parsed >= r.min && parsed <= r.max);
    let local_match = ledger.and_then(|l| lookup_verdict(l, normalized, archive_hash));
    let (local_verdict, stale) = match local_match {
        Some((entry, is_stale)) => (entry.get("verdict").and_then(|v| v.as_str()), is_stale),
        None => (None, false),
    };
    let active_local = if stale { None } else { local_verdict };

    if let Some(r) = row {
        let shipped_verified = r.verified.contains(&normalized);
        let status = if shipped_verified {
            "verified"
        } else if active_local == Some("verified-local") {
            "verified-local"
        } else if active_local == Some("failed-local") {
            "failed-local"
        } else {
            "recognized"
        };
        return json!({
            "version": normalized,
            "status": status,
            "layoutId": r.id,
            "label": r.label,
            "verified": shipped_verified,
            "stale": stale
        });
    }

    let status = match active_local {
        Some("verified-local") => "verified-local",
        Some("failed-local") => "failed-local",
        _ => "untested",
    };
    json!({
        "version": normalized,
        "status": status,
        "verified": false,
        "stale": stale
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_shipped_verified_recognized_and_untested() {
        assert_eq!(
            compatibility_for("2.42.0", None, None)["status"],
            "verified"
        );
        assert_eq!(
            compatibility_for("2.42.5", None, None)["status"],
            "recognized"
        );
        assert_eq!(
            compatibility_for("2.43.1", None, None)["status"],
            "verified"
        );
        assert_eq!(
            compatibility_for("2.43.5", None, None)["status"],
            "recognized"
        );
        assert_eq!(
            compatibility_for("2.44.0", None, None)["status"],
            "untested"
        );
        assert_eq!(
            compatibility_for("invalid", None, None)["status"],
            "unknown"
        );
    }
}
