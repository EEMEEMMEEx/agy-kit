pub struct EmbeddedAsset {
    pub content_type: &'static str,
    pub bytes: &'static [u8],
}

pub fn dashboard_asset(path: &str) -> Option<EmbeddedAsset> {
    let normalized = match path {
        "" | "/" => "/index.html",
        other => other,
    };
    match normalized {
        "/index.html" => Some(EmbeddedAsset {
            content_type: "text/html; charset=utf-8",
            bytes: include_bytes!("../../../src/features/gateway/dashboard/index.html"),
        }),
        "/login.html" => Some(EmbeddedAsset {
            content_type: "text/html; charset=utf-8",
            bytes: include_bytes!("../../../src/features/gateway/dashboard/login.html"),
        }),
        "/dashboard.css" => Some(EmbeddedAsset {
            content_type: "text/css; charset=utf-8",
            bytes: include_bytes!("../../../src/features/gateway/dashboard/dashboard.css"),
        }),
        "/i18n-packs.js" => Some(EmbeddedAsset {
            content_type: "text/javascript; charset=utf-8",
            bytes: include_bytes!("../../../src/features/gateway/dashboard/i18n-packs.js"),
        }),
        "/agy-kit-logo.svg" => Some(EmbeddedAsset {
            content_type: "image/svg+xml",
            bytes: include_bytes!("../../../src/features/gateway/dashboard/agy-kit-logo.svg"),
        }),
        "/antigravity-logo.png" => Some(EmbeddedAsset {
            content_type: "image/png",
            bytes: include_bytes!("../../../src/features/gateway/dashboard/antigravity-logo.png"),
        }),
        "/vendor/chart.umd.js" => Some(EmbeddedAsset {
            content_type: "application/javascript; charset=utf-8",
            bytes: include_bytes!("../../../src/features/gateway/dashboard/vendor/chart.umd.js"),
        }),
        "/tokens.css" => Some(EmbeddedAsset {
            content_type: "text/css; charset=utf-8",
            bytes: include_bytes!("../../../src/shared/dist/tokens.css"),
        }),
        _ => None,
    }
}

pub fn default_config_asset(name: &str) -> Option<&'static str> {
    match name {
        "blocklist.json" => Some(include_str!("../../../src/features/gateway/defaults/blocklist.json")),
        "models.json" => Some(include_str!("../../../src/features/gateway/defaults/models.json")),
        "pricing.json" => Some(include_str!("../../../src/features/gateway/defaults/pricing.json")),
        "reasoning-effort.json" => Some(include_str!("../../../src/features/gateway/defaults/reasoning-effort.json")),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embeds_dashboard_and_default_configs() {
        let index = dashboard_asset("/").expect("index asset");
        assert!(index.content_type.starts_with("text/html"));
        assert!(!index.bytes.is_empty());
        assert!(dashboard_asset("/login.html").is_some());
        assert!(dashboard_asset("/dashboard.css").is_some());
        assert!(dashboard_asset("/agy-kit-logo.svg").is_some());
        assert!(dashboard_asset("/antigravity-logo.png").is_some());
        assert!(dashboard_asset("/vendor/chart.umd.js").is_some());
        assert!(dashboard_asset("/tokens.css").is_some());
        assert!(dashboard_asset("/api/status").is_none());

        for name in [
            "blocklist.json",
            "models.json",
            "pricing.json",
            "reasoning-effort.json",
        ] {
            let text = default_config_asset(name).expect("default config");
            let _: serde_json::Value = serde_json::from_str(text).expect("valid default json");
        }
    }
}
