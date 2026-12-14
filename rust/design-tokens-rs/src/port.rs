//! The Rust port of `packages/shared/src/design-tokens.mjs`.
//!
//! Generates the CSS custom-property blocks used by the Antigravity UI. The original is the
//! source of truth; `rust-anything diff` replays its recorded cases against this port.

#![forbid(unsafe_code)]

use serde_json::{Map, Value};

const DARK: &[(&str, &str)] = &[
    ("bg", "#07090e"),
    ("bgElevated", "#0f1420"),
    ("surface", "rgba(255, 255, 255, 0.03)"),
    ("surfaceHover", "rgba(255, 255, 255, 0.055)"),
    ("surface2", "rgba(255, 255, 255, 0.07)"),
    ("surface3", "rgba(255, 255, 255, 0.11)"),
    ("border", "rgba(212, 175, 55, 0.13)"),
    ("borderStrong", "rgba(212, 175, 55, 0.24)"),
    ("borderControl", "rgba(148, 163, 184, 0.65)"),
    ("borderFocus", "rgba(34, 211, 238, 0.55)"),
    ("focusRing", "#22d3ee"),
    ("focusRingSoft", "rgba(34, 211, 238, 0.28)"),
    ("text", "#f1f5f9"),
    ("textSecondary", "#b8c4d4"),
    ("textMuted", "#94a3b8"),
    ("accent", "#22d3ee"),
    ("accentHover", "#67e8f9"),
    ("accentDim", "rgba(34, 211, 238, 0.14)"),
    ("accentGlow", "rgba(34, 211, 238, 0.18)"),
    ("accentText", "#22d3ee"),
    ("accentSolid", "#22d3ee"),
    ("accentSolidHover", "#67e8f9"),
    ("onAccent", "#06222a"),
    ("submitInk", "#042f36"),
    ("redSolidOn", "#3a1011"),
    ("inputBg", "#111115"),
    ("popover", "#1a1a20"),
    ("popoverHover", "#26262e"),
    ("selectBg", "#16161d"),
    ("selectHoverBg", "#1d1d27"),
    ("selectOptgroupBg", "#111119"),
    ("selectOptionHoverBg", "#1f2937"),
    ("selectActiveBg", "#164e63"),
    ("selectText", "#fafafa"),
    ("gold", "#d4af37"),
    ("goldHover", "#fde68a"),
    ("goldDim", "rgba(212, 175, 55, 0.14)"),
    ("success", "#10b981"),
    ("successDim", "rgba(16, 185, 129, 0.12)"),
    ("warning", "#f59e0b"),
    ("warningDim", "rgba(245, 158, 11, 0.12)"),
    ("danger", "#f87171"),
    ("dangerDim", "rgba(248, 113, 113, 0.12)"),
    ("info", "#38bdf8"),
    ("shadow", "0 1px 3px rgba(0, 0, 0, 0.5)"),
    ("shadowLg", "0 16px 48px rgba(0, 0, 0, 0.65)"),
];

const LIGHT: &[(&str, &str)] = &[
    ("bg", "#f6f8fb"),
    ("bgElevated", "#ffffff"),
    ("surface", "#ffffff"),
    ("surfaceHover", "rgba(15, 23, 42, 0.035)"),
    ("surface2", "rgba(15, 23, 42, 0.06)"),
    ("surface3", "rgba(15, 23, 42, 0.1)"),
    ("border", "rgba(15, 23, 42, 0.09)"),
    ("borderStrong", "rgba(15, 23, 42, 0.15)"),
    ("borderControl", "rgba(15, 23, 42, 0.5)"),
    ("borderFocus", "rgba(8, 145, 178, 0.5)"),
    ("focusRing", "#0891b2"),
    ("focusRingSoft", "rgba(8, 145, 178, 0.25)"),
    ("text", "#0f172a"),
    ("textSecondary", "#334155"),
    ("textMuted", "#4a586e"),
    ("accent", "#0891b2"),
    ("accentHover", "#0e7490"),
    ("accentDim", "rgba(8, 145, 178, 0.1)"),
    ("accentGlow", "rgba(8, 145, 178, 0.15)"),
    ("accentText", "#0b6478"),
    ("accentSolid", "#0e7490"),
    ("accentSolidHover", "#0b6a84"),
    ("onAccent", "#ffffff"),
    ("submitInk", "#ffffff"),
    ("redSolidOn", "#ffffff"),
    ("inputBg", "#ffffff"),
    ("popover", "#ffffff"),
    ("popoverHover", "#eef2f7"),
    ("selectBg", "#ffffff"),
    ("selectHoverBg", "#f1f5f9"),
    ("selectOptgroupBg", "#f8fafc"),
    ("selectOptionHoverBg", "#e2e8f0"),
    ("selectActiveBg", "#e0f2fe"),
    ("selectText", "#0f172a"),
    ("gold", "#b8902e"),
    ("goldHover", "#927020"),
    ("goldDim", "rgba(184, 144, 46, 0.12)"),
    ("success", "#047857"),
    ("successDim", "rgba(5, 150, 105, 0.1)"),
    ("warning", "#a34b08"),
    ("warningDim", "rgba(217, 119, 6, 0.1)"),
    ("danger", "#b91c1c"),
    ("dangerDim", "rgba(220, 38, 38, 0.1)"),
    ("info", "#075985"),
    ("shadow", "0 1px 3px rgba(15, 23, 42, 0.08)"),
    ("shadowLg", "0 16px 40px rgba(15, 23, 42, 0.14)"),
];

const SHARED: &[(&str, &str)] = &[
    ("radius", "10px"),
    ("radiusSm", "6px"),
    ("radiusLg", "14px"),
    (
        "fontSans",
        "'Inter', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif",
    ),
    (
        "fontMono",
        "'SF Mono', 'Cascadia Code', 'Fira Code', ui-monospace, Consolas, monospace",
    ),
    ("transitionFast", "150ms cubic-bezier(0.4, 0, 0.2, 1)"),
    ("transitionBase", "200ms cubic-bezier(0.16, 1, 0.3, 1)"),
    ("transitionDashboard", "180ms cubic-bezier(0.4, 0, 0.2, 1)"),
    ("transitionSlow", "280ms cubic-bezier(0.16, 1, 0.3, 1)"),
];

const SELECT_KEYS: &[&str] = &[
    "selectBg",
    "selectHoverBg",
    "selectOptgroupBg",
    "selectOptionHoverBg",
    "selectActiveBg",
    "selectText",
];

fn is_undefined(value: &Value) -> bool {
    value
        .as_object()
        .is_some_and(|o| o.len() == 1 && o.get("$undefined") == Some(&Value::Bool(true)))
}

fn get_prop(options: &Map<String, Value>, key: &str) -> Option<Value> {
    options.get(key).filter(|v| !is_undefined(v)).cloned()
}

fn js_truthy(value: &Value) -> bool {
    if is_undefined(value) {
        return false;
    }
    if let Some(o) = value.as_object().filter(|o| o.len() == 1) {
        if let Some(s) = o.get("$num").and_then(Value::as_str) {
            return match s {
                "NaN" | "0" | "-0" => false,
                "Infinity" | "-Infinity" => true,
                other => other.parse::<f64>().is_ok_and(|n| n != 0.0),
            };
        }
        if let Some(s) = o.get("$bigint").and_then(Value::as_str) {
            return s != "0";
        }
    }
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn number_string(n: &serde_json::Number) -> String {
    if let Some(f) = n.as_f64() {
        if f == 0.0 {
            return "0".to_string();
        }
        if f.is_nan() {
            return "NaN".to_string();
        }
        if f.is_infinite() {
            return if f > 0.0 { "Infinity" } else { "-Infinity" }.to_string();
        }
        if f.fract() == 0.0 && f.abs() < 9_007_199_254_740_992.0 {
            return format!("{}", f as i64);
        }
    }
    n.to_string()
}

fn js_string(value: &Value) -> String {
    if is_undefined(value) {
        return "undefined".to_string();
    }
    match value {
        Value::Null => "null".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => number_string(n),
        Value::String(s) => s.clone(),
        Value::Array(items) => items.iter().map(js_string).collect::<Vec<_>>().join(","),
        Value::Object(o) => {
            if o.len() == 1 {
                if let Some(s) = o.get("$num").and_then(Value::as_str) {
                    return if s == "-0" {
                        "0".to_string()
                    } else {
                        s.to_string()
                    };
                }
                if let Some(s) = o.get("$bigint").and_then(Value::as_str) {
                    return s.to_string();
                }
                if let Some(units) = o.get("$utf16").and_then(Value::as_array) {
                    let units = units
                        .iter()
                        .filter_map(Value::as_u64)
                        .filter_map(|u| u16::try_from(u).ok())
                        .collect::<Vec<_>>();
                    return String::from_utf16_lossy(&units);
                }
            }
            "[object Object]".to_string()
        }
    }
}

fn kebab(key: &str) -> String {
    let mut out = String::with_capacity(key.len() + 4);
    for ch in key.chars() {
        if ch.is_ascii_uppercase() {
            out.push('-');
            out.push(ch.to_ascii_lowercase());
        } else {
            out.push(ch);
        }
    }
    out
}

fn format_token_vars(prefix: &str, entries: &[(&str, &str)]) -> String {
    entries
        .iter()
        .map(|(k, v)| format!("  --{prefix}-{}: {v};", kebab(k)))
        .collect::<Vec<_>>()
        .join("\n")
}

fn palette(
    source: &'static [(&'static str, &'static str)],
    include_popup: bool,
) -> Vec<(&'static str, &'static str)> {
    if include_popup {
        source.to_vec()
    } else {
        source
            .iter()
            .copied()
            .filter(|(k, _)| !SELECT_KEYS.contains(k))
            .collect()
    }
}

fn render(options: &Map<String, Value>) -> String {
    let prefix = get_prop(options, "prefix")
        .map(|v| js_string(&v))
        .unwrap_or_else(|| "kit".to_string());
    let scheme = get_prop(options, "defaultScheme")
        .map(|v| js_string(&v))
        .unwrap_or_else(|| "dark".to_string());
    let dark_value = get_prop(options, "selectorDark");
    let light_value = get_prop(options, "selectorLight");
    let dark_selector = dark_value
        .as_ref()
        .map(js_string)
        .unwrap_or_else(|| ":root".to_string());
    let light_selector = light_value
        .as_ref()
        .map(js_string)
        .unwrap_or_else(|| "[data-theme=\"light\"]".to_string());
    let include_popup = get_prop(options, "includeSelectPopup")
        .map(|v| js_truthy(&v))
        .unwrap_or(true);
    let dark_truthy = dark_value.as_ref().map(js_truthy).unwrap_or(true);
    let light_truthy = light_value.as_ref().map(js_truthy).unwrap_or(true);

    let dark = palette(DARK, include_popup);
    let light = palette(LIGHT, include_popup);

    if scheme == "light" {
        let effective_light = if light_truthy {
            light_selector
        } else {
            ":root".to_string()
        };
        let mut blocks = vec![
            format!("{effective_light} {{"),
            format_token_vars(&prefix, &light),
            format_token_vars(&prefix, SHARED),
            "}".to_string(),
        ];
        if dark_truthy {
            if dark_selector.starts_with("@media") {
                let indented = format_token_vars(&prefix, &dark)
                    .lines()
                    .map(|line| format!("  {line}"))
                    .collect::<Vec<_>>()
                    .join("\n");
                blocks.push(format!(
                    "{dark_selector} {{\n  :root {{\n{indented}\n  }}\n}}"
                ));
            } else {
                blocks.push(format!("{dark_selector} {{"));
                blocks.push(format_token_vars(&prefix, &dark));
                blocks.push("}".to_string());
            }
        }
        blocks.join("\n")
    } else {
        let mut blocks = vec![
            format!("{dark_selector} {{"),
            format_token_vars(&prefix, &dark),
            format_token_vars(&prefix, SHARED),
            "}".to_string(),
        ];
        if light_truthy {
            blocks.push(format!("{light_selector} {{"));
            blocks.push(format_token_vars(&prefix, &light));
            blocks.push("}".to_string());
        }
        blocks.join("\n")
    }
}

/// Port of `renderDesignTokensCss` (`packages/shared/src/design-tokens.mjs:130`).
pub fn render_design_tokens_css(arg0: Value) -> Result<Value, String> {
    match arg0 {
        Value::Null => {
            Err("TypeError: Cannot read properties of null (reading 'prefix')".to_string())
        }
        Value::Object(o) => Ok(Value::String(render(&o))),
        _ => Ok(Value::String(render(&Map::new()))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn css(arg: Value) -> Result<String, String> {
        let out = render_design_tokens_css(arg)?;
        match out {
            Value::String(s) => Ok(s),
            _ => Err("TypeError: expected a CSS string".to_string()),
        }
    }

    #[test]
    fn defaults_include_dark_light_and_shared_tokens() -> Result<(), String> {
        let out = css(serde_json::json!({ "$undefined": true }))?;
        assert!(out.starts_with(":root {\n  --kit-bg: #07090e;"));
        assert!(out.contains("[data-theme=\"light\"] {\n  --kit-bg: #f6f8fb;"));
        assert!(out.contains("  --kit-font-mono: 'SF Mono'"));
        Ok(())
    }

    #[test]
    fn null_argument_throws_type_error() {
        let err = css(Value::Null).unwrap_err();
        assert!(err.starts_with("TypeError:"));
    }

    #[test]
    fn light_scheme_supports_media_and_plain_selectors() -> Result<(), String> {
        let media = css(serde_json::json!({
            "defaultScheme": "light",
            "selectorLight": ":root",
            "selectorDark": "@media (prefers-color-scheme: dark)"
        }))?;
        assert!(media.starts_with(":root {\n  --kit-bg: #f6f8fb;"));
        assert!(
            media.contains(
                "@media (prefers-color-scheme: dark) {\n  :root {\n    --kit-bg: #07090e;"
            )
        );

        let plain = css(serde_json::json!({
            "defaultScheme": "light",
            "selectorDark": ".dark"
        }))?;
        assert!(plain.contains(".dark {\n  --kit-bg: #07090e;"));
        Ok(())
    }

    #[test]
    fn falsy_options_drop_blocks_and_popup_tokens() -> Result<(), String> {
        let out = css(serde_json::json!({
            "selectorLight": "",
            "includeSelectPopup": false,
            "prefix": "My-Prefix"
        }))?;
        assert!(!out.contains("[data-theme=\"light\"]"));
        assert!(!out.contains("--my--prefix-select-bg"));
        assert!(out.contains("--My-Prefix-bg: #07090e;"));
        Ok(())
    }
}
