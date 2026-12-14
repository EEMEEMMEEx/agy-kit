//! The Rust port of `packages/shared/src/icons.mjs`.
#![forbid(unsafe_code)]
use serde_json::Value;

#[rustfmt::skip]
const ICON_PATHS: &[(&str, &str)] = &[
    ("dashboard", "<rect x=\"3\" y=\"3\" width=\"7\" height=\"9\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"5\" rx=\"1\"/><rect x=\"14\" y=\"12\" width=\"7\" height=\"9\" rx=\"1\"/><rect x=\"3\" y=\"16\" width=\"7\" height=\"5\" rx=\"1\"/>"),
    ("models", "<path d=\"M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z\"/><polyline points=\"3.27 6.96 12 12.01 20.73 6.96\"/><line x1=\"12\" y1=\"22.08\" x2=\"12\" y2=\"12\"/>"),
    ("accounts", "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"/><path d=\"M16 3.13a4 4 0 0 1 0 7.75\"/>"),
    ("gateway", "<rect x=\"2\" y=\"2\" width=\"20\" height=\"8\" rx=\"2\"/><rect x=\"2\" y=\"14\" width=\"20\" height=\"8\" rx=\"2\"/><line x1=\"6\" y1=\"6\" x2=\"6.01\" y2=\"6\"/><line x1=\"6\" y1=\"18\" x2=\"6.01\" y2=\"18\"/>"),
    ("shield", "<path d=\"M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z\"/>"),
    ("settings", "<circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z\"/>"),
    ("refresh", "<polyline points=\"23 4 23 10 17 10\"/><path d=\"M20.49 15a9 9 0 1 1-2.12-9.36L23 10\"/>"),
    ("check", "<polyline points=\"20 6 9 17 4 12\"/>"),
    ("alert", "<circle cx=\"12\" cy=\"12\" r=\"10\"/><line x1=\"12\" y1=\"8\" x2=\"12\" y2=\"12\"/><line x1=\"12\" y1=\"16\" x2=\"12.01\" y2=\"16\"/>"),
    ("sun", "<circle cx=\"12\" cy=\"12\" r=\"4\"/><path d=\"M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41\"/>"),
    ("moon", "<path d=\"M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z\"/>"),
    ("terminal", "<polyline points=\"4 17 10 11 4 5\"/><line x1=\"12\" y1=\"19\" x2=\"20\" y2=\"19\"/>"),
];

/// JS `ToString` for values that can cross the bridge.
fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => crate::js::number_to_string(n.as_f64().unwrap_or(f64::NAN)),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".into(),
        Value::Array(a) => a
            .iter()
            .map(|x| {
                if x.is_null() {
                    String::new()
                } else {
                    js_string(x)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) if crate::js::is_undefined(v) => "undefined".into(),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// JS truthiness, including the `undefined` marker the bridge uses.
fn js_truthy(v: &Value) -> bool {
    if crate::js::is_undefined(v) {
        return false;
    }
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn option<'a>(opts: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    let v = opts?.as_object()?.get(key)?;
    (!crate::js::is_undefined(v)).then_some(v)
}

/// Port of `renderIcon` (`packages/shared/src/icons.mjs:18`).
pub fn render_icon(name: Value, arg1: Value) -> Result<Value, String> {
    // Parameter destructuring runs before the function body in JS.
    if arg1.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'size')".into());
    }
    let key = js_string(&name);
    let body = ICON_PATHS
        .iter()
        .find(|(n, _)| *n == key.as_str())
        .map(|(_, b)| *b)
        .ok_or_else(|| format!("Unknown agy-kit icon: {key}"))?;
    let opts = (!crate::js::is_undefined(&arg1)).then_some(&arg1);
    let get = |k: &str, d: &str| option(opts, k).map(js_string).unwrap_or_else(|| d.into());
    let (size, stroke, class) = (
        get("size", "16"),
        get("strokeWidth", "1.75"),
        get("className", "agy-kit-icon"),
    );
    let aria = match option(opts, "title") {
        Some(t) if js_truthy(t) => format!("role=\"img\" aria-label=\"{}\"", js_string(t)),
        _ => "aria-hidden=\"true\"".into(),
    };
    Ok(Value::String(format!(
        "<svg class=\"{class}\" width=\"{size}\" height=\"{size}\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"{stroke}\" stroke-linecap=\"round\" stroke-linejoin=\"round\" {aria}>{body}</svg>"
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn renders_and_errors_like_the_original() -> Result<(), String> {
        let svg = |n: &str, o: Value| {
            render_icon(Value::String(n.into()), o).map(|v| v.as_str().unwrap_or("").to_string())
        };
        let base = svg("dashboard", crate::js::undefined())?;
        assert!(base.contains("width=\"16\"") && base.contains("aria-hidden=\"true\""));
        let custom = svg("gateway", json!({"size": 24, "title": "Gateway"}))?;
        assert!(custom.contains("width=\"24\"") && custom.contains("aria-label=\"Gateway\""));
        assert!(render_icon(Value::String("nope".into()), crate::js::undefined()).is_err());
        assert!(render_icon(Value::String("shield".into()), Value::Null).is_err());
        Ok(())
    }
}
