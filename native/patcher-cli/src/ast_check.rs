//! Read-only anchor verifier for ADR-006 parity checks against `runtime-patch.mjs`.
//! Never mutates archives or application files (safeguard S3).
//!
//! Default builds use zero extra dependencies (`engine = "rust-anchor-preflight"`).
//! Enabling `--features ast-oxc` switches to a full `oxc_parser` ECMAScript AST
//! verifier (`engine = "oxc-parser-ast"`), while `runtime-patch.mjs` remains the
//! sole write path per safeguard S3.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde_json::{Value, json};

const MARKER: &str = "/* agy-kit: vendor-runtime-v2 */";
const LOCAL_URL: &str = "__antigravityModelPatchUrl";
const API_SERVER_URL_FLAG: &str = "--api_server_url";
const CLOUD_CODE_ENDPOINT_FLAG: &str = "--cloud_code_endpoint";
const INFERENCE_URL_FLAG: &str = "--inference_api_server_url";
const API_SERVER_URL_CONST: &str = "LS_API_SERVER_URL";
const CLOUD_CODE_ENDPOINT_CONST: &str = "LS_CLOUD_CODE_ENDPOINT";

const REQUIRED_VENDOR_FILES: [&str; 3] = [
    "dist/main.js",
    "dist/languageServer.js",
    "dist/preload.js",
];

const ADDON_PRELOAD_FILES: [&str; 2] = ["customPreload.js", "contextUsagePreload.js"];

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AnchorReport {
    pub ok: bool,
    pub code: Option<String>,
    pub mode: Option<String>,
    pub message: Option<String>,
    pub start_language_server_count: usize,
    pub literal_args_array: bool,
    pub base_ls_args: bool,
    pub http_server_port: bool,
    pub https_server_port: bool,
    pub csrf_token: bool,
    pub api_server_url: bool,
    pub cloud_code_endpoint: bool,
    pub has_ls_defaults_file: bool,
}

impl AnchorReport {
    pub fn engine() -> &'static str {
        #[cfg(feature = "ast-oxc")]
        {
            "oxc-parser-ast"
        }
        #[cfg(not(feature = "ast-oxc"))]
        {
            "rust-anchor-preflight"
        }
    }

    pub fn to_json(&self) -> Value {
        json!({
            "ok": self.ok,
            "code": self.code,
            "mode": self.mode,
            "message": self.message,
            "engine": Self::engine(),
            "anchors": {
                "startLanguageServerCount": self.start_language_server_count,
                "literalArgsArray": self.literal_args_array,
                "baseLsArgs": self.base_ls_args,
                "httpServerPort": self.http_server_port,
                "httpsServerPort": self.https_server_port,
                "csrfToken": self.csrf_token,
                "apiServerUrl": self.api_server_url,
                "cloudCodeEndpoint": self.cloud_code_endpoint,
                "hasLsDefaultsFile": self.has_ls_defaults_file,
            }
        })
    }
}

fn unsupported(file: &str, reason: &str) -> String {
    format!(
        "UNSUPPORTED_RUNTIME: {file}: {reason}. Automatic rollback: no application files were changed. If an older patch replaced the runtime without a verified original backup, reinstall a clean vendor build."
    )
}

fn fail_report(mut report: AnchorReport, file: &str, reason: &str) -> AnchorReport {
    report.ok = false;
    report.code = Some("UNSUPPORTED_RUNTIME".to_string());
    report.mode = None;
    report.message = Some(unsupported(file, reason));
    report
}

fn is_conflicting_require(spec: &str) -> bool {
    if spec == "./proxy" || spec == "./proxy.js" {
        return true;
    }
    spec.starts_with("./modelPatch/")
}

#[cfg(not(feature = "ast-oxc"))]
fn is_js_zero_num(raw: &str) -> bool {
    if raw.ends_with('n') || raw.is_empty() {
        return false;
    }
    let clean = raw.replace('_', "");
    if let Some(hex) = clean.strip_prefix("0x").or_else(|| clean.strip_prefix("0X")) {
        return !hex.is_empty() && hex.bytes().all(|b| b == b'0');
    }
    if let Some(bin) = clean.strip_prefix("0b").or_else(|| clean.strip_prefix("0B")) {
        return !bin.is_empty() && bin.bytes().all(|b| b == b'0');
    }
    if let Some(oct) = clean.strip_prefix("0o").or_else(|| clean.strip_prefix("0O")) {
        return !oct.is_empty() && oct.bytes().all(|b| b == b'0');
    }
    clean.parse::<f64>().is_ok_and(|v| v == 0.0)
}

fn validate_mode(has_base_ls_args: bool, has_http_spread: bool, has_csrf_spread: bool) -> &'static str {
    if !has_base_ls_args {
        "inline-endpoints"
    } else if has_http_spread {
        "shared-ls-defaults-http-port"
    } else if has_csrf_spread {
        "shared-ls-defaults-csrf"
    } else {
        "shared-ls-defaults-legacy"
    }
}

fn populate_text_hints(report: &mut AnchorReport, files: &BTreeMap<String, String>) {
    let ls_src = files.get("dist/languageServer.js").map(String::as_str).unwrap_or("");
    let defaults_src = files.get("dist/lsDefaults.js").map(String::as_str).unwrap_or("");
    report.has_ls_defaults_file = files.contains_key("dist/lsDefaults.js");
    report.http_server_port = ls_src.contains("httpServerPort")
        || defaults_src.contains("httpServerPort")
        || defaults_src.contains("--http_server_port")
        || ls_src.contains("--http_server_port");
    report.https_server_port = ls_src.contains("httpsServerPort")
        || defaults_src.contains("httpsServerPort")
        || defaults_src.contains("--https_server_port")
        || ls_src.contains("--https_server_port");
    report.csrf_token = ls_src.contains("csrfToken")
        || defaults_src.contains("csrfToken")
        || defaults_src.contains("--csrf_token")
        || ls_src.contains("--csrf_token");
}

pub fn check_sources(files: &BTreeMap<String, String>) -> AnchorReport {
    #[cfg(feature = "ast-oxc")]
    {
        oxc_engine::check_sources(files)
    }
    #[cfg(not(feature = "ast-oxc"))]
    {
        default_engine::check_sources(files)
    }
}

pub fn check_path(path: &Path) -> Result<AnchorReport, String> {
    if !path.exists() {
        return Err(format!("Path does not exist: {}", path.display()));
    }
    let mut files = BTreeMap::new();
    let targets = [
        "dist/main.js",
        "dist/preload.js",
        "dist/languageServer.js",
        "dist/lsDefaults.js",
    ];

    if path.is_dir() {
        for rel in targets {
            let candidate = path.join(rel);
            if candidate.is_file() {
                let text = fs::read_to_string(&candidate)
                    .map_err(|e| format!("Failed reading {}: {e}", candidate.display()))?;
                files.insert(rel.to_string(), text);
            }
        }
        for addon in ADDON_PRELOAD_FILES {
            for rel in [format!("dist/{addon}"), addon.to_string()] {
                let candidate = path.join(&rel);
                if candidate.is_file() {
                    let text = fs::read_to_string(&candidate)
                        .map_err(|e| format!("Failed reading {}: {e}", candidate.display()))?;
                    files.insert(addon.to_string(), text);
                    break;
                }
            }
        }
        return Ok(check_sources(&files));
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext == "json" {
        let raw = fs::read_to_string(path)
            .map_err(|e| format!("Failed reading fixture {}: {e}", path.display()))?;
        let parsed: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid fixture JSON {}: {e}", path.display()))?;
        let inputs = parsed
            .get("inputs")
            .and_then(|v| v.as_object())
            .ok_or_else(|| format!("Fixture missing 'inputs' object: {}", path.display()))?;
        for (k, v) in inputs {
            if let Some(s) = v.as_str() {
                files.insert(k.clone(), s.to_string());
            }
        }
        return Ok(check_sources(&files));
    }

    for rel in targets {
        if let Ok(bytes) = asar_rs::read_file_bytes(path, rel) {
            files.insert(rel.to_string(), String::from_utf8_lossy(&bytes).into_owned());
        }
    }
    for addon in ADDON_PRELOAD_FILES {
        for rel in [format!("dist/{addon}"), addon.to_string()] {
            if let Ok(bytes) = asar_rs::read_file_bytes(path, &rel) {
                files.insert(addon.to_string(), String::from_utf8_lossy(&bytes).into_owned());
                break;
            }
        }
    }
    Ok(check_sources(&files))
}

#[cfg(not(feature = "ast-oxc"))]
mod default_engine {
    use std::collections::{BTreeMap, BTreeSet};

    use super::{
        ADDON_PRELOAD_FILES, API_SERVER_URL_CONST, API_SERVER_URL_FLAG, AnchorReport,
        CLOUD_CODE_ENDPOINT_CONST, CLOUD_CODE_ENDPOINT_FLAG, INFERENCE_URL_FLAG, LOCAL_URL,
        MARKER, REQUIRED_VENDOR_FILES, fail_report, is_conflicting_require, populate_text_hints,
        validate_mode,
    };

    #[derive(Debug, Clone, PartialEq, Eq)]
    enum TokKind {
        Ident(String),
        Str(String),
        Num(String),
        Punct(String),
        Regex,
        Template,
    }

    #[derive(Debug, Clone)]
    struct Tok {
        kind: TokKind,
        offset: usize,
        newline_before: bool,
    }

    impl Tok {
        fn is_ident(&self, s: &str) -> bool {
            matches!(&self.kind, TokKind::Ident(v) if v == s)
        }
        fn as_ident(&self) -> Option<&str> {
            match &self.kind {
                TokKind::Ident(v) => Some(v.as_str()),
                _ => None,
            }
        }
        fn as_str_lit(&self) -> Option<&str> {
            match &self.kind {
                TokKind::Str(v) => Some(v.as_str()),
                _ => None,
            }
        }
        fn is_punct(&self, s: &str) -> bool {
            matches!(&self.kind, TokKind::Punct(v) if v == s)
        }
        fn is_zero_num(&self) -> bool {
            matches!(&self.kind, TokKind::Num(v) if super::is_js_zero_num(v))
        }
    }

    fn is_ident_start(b: u8) -> bool {
        b.is_ascii_alphabetic() || b == b'_' || b == b'$'
    }

    fn is_ident_cont(b: u8) -> bool {
        b.is_ascii_alphanumeric() || b == b'_' || b == b'$'
    }

    fn can_start_regex(prev: Option<&TokKind>, prev_is_prop: bool, after_control_paren: bool) -> bool {
        if after_control_paren {
            return true;
        }
        match prev {
            None => true,
            Some(TokKind::Punct(p)) => matches!(
                p.as_str(),
                "(" | "[" | "{" | "${" | "," | ";" | ":" | "?" | "=" | "==" | "===" | "!=" | "!=="
                    | "<" | ">" | "<=" | ">=" | "+" | "-" | "*" | "/" | "%" | "**" | "!" | "~"
                    | "&" | "&&" | "|" | "||" | "??" | "^" | "=>" | "..."
                    | "+=" | "-=" | "*=" | "/=" | "%=" | "**=" | "&=" | "|=" | "^="
                    | "<<=" | ">>=" | ">>>=" | "&&=" | "||=" | "??=" | "<<" | ">>" | ">>>"
            ),
            Some(TokKind::Ident(id)) => {
                !prev_is_prop
                    && matches!(
                        id.as_str(),
                        "return" | "throw" | "case" | "default" | "typeof" | "void" | "delete"
                            | "in" | "instanceof" | "new" | "of" | "yield" | "await" | "else" | "do"
                    )
            }
            _ => false,
        }
    }

    fn parse_hex_digits(bytes: &[u8], start: usize, count: usize) -> Option<u32> {
        let slice = bytes.get(start..start + count)?;
        let s = std::str::from_utf8(slice).ok()?;
        u32::from_str_radix(s, 16).ok()
    }

    fn scan_template_chunk(
        file: &str,
        src: &str,
        bytes: &[u8],
        mut i: usize,
    ) -> Result<(usize, bool), (String, String)> {
        while i < bytes.len() {
            let c = bytes[i];
            if c == b'\\' {
                i = (i + 2).min(bytes.len());
                continue;
            }
            if c == b'$' && i + 1 < bytes.len() && bytes[i + 1] == b'{' {
                return Ok((i + 2, true));
            }
            if c == b'`' {
                return Ok((i + 1, false));
            }
            let ch = src[i..].chars().next().unwrap();
            i += ch.len_utf8();
        }
        Err((file.to_string(), "invalid JavaScript (unterminated template literal)".to_string()))
    }

    fn is_assign_op(s: &str) -> bool {
        matches!(
            s,
            "=" | "+=" | "-=" | "*=" | "/=" | "%=" | "**=" | "&=" | "|=" | "^="
                | "<<=" | ">>=" | ">>>=" | "&&=" | "||=" | "??="
        )
    }

    fn is_line_cont_prev(tok: &Tok) -> bool {
        match &tok.kind {
            TokKind::Punct(p) => {
                is_assign_op(p)
                    || matches!(
                        p.as_str(),
                        "," | "." | "?." | "+" | "-" | "*" | "/" | "%" | "**" | "?" | ":"
                            | "&&" | "||" | "??" | "&" | "|" | "^" | "<<" | ">>" | ">>>"
                            | "==" | "!=" | "===" | "!==" | "<" | ">" | "<=" | ">="
                            | "=>" | "(" | "[" | "{" | "${" | "!" | "~" | "..."
                    )
            }
            TokKind::Ident(id) => matches!(
                id.as_str(),
                "new" | "typeof" | "void" | "delete" | "await" | "in" | "instanceof"
                    | "else" | "do" | "case" | "const" | "let" | "var" | "function"
                    | "class" | "async" | "throw"
            ),
            _ => false,
        }
    }

    fn is_line_cont_curr(tok: &Tok) -> bool {
        match &tok.kind {
            TokKind::Punct(p) => matches!(
                p.as_str(),
                "." | "?." | "?" | ":" | "&&" | "||" | "??" | "=" | "," | ")" | "]" | "}"
                    | "}`" | "+" | "-" | "*" | "/" | "%" | "**" | "==" | "!=" | "===" | "!=="
                    | "<" | ">" | "<=" | ">=" | "(" | "["
            ),
            TokKind::Ident(id) => matches!(id.as_str(), "in" | "instanceof"),
            _ => false,
        }
    }

    fn is_prop_name_after_dot(prev: Option<&Tok>) -> bool {
        prev.is_some_and(|t| t.is_punct(".") || t.is_punct("?."))
    }

    fn tokenize(file: &str, src: &str) -> Result<Vec<Tok>, (String, String)> {
        let bytes = src.as_bytes();
        let mut i = 0usize;
        let mut tokens: Vec<Tok> = Vec::new();
        let mut stack: Vec<(u8, usize)> = Vec::new();
        let mut paren_is_control: Vec<bool> = Vec::new();
        let mut saw_newline = false;
        let mut prev_is_prop = false;
        let mut after_control_paren = false;

        let push_tok = |tokens: &mut Vec<Tok>,
                        kind: TokKind,
                        offset: usize,
                        saw_nl: &mut bool,
                        prev_prop: &mut bool,
                        after_ctrl: &mut bool| {
            let is_prop = matches!(kind, TokKind::Ident(_)) && is_prop_name_after_dot(tokens.last());
            tokens.push(Tok {
                kind,
                offset,
                newline_before: *saw_nl,
            });
            *saw_nl = false;
            *prev_prop = is_prop;
            *after_ctrl = false;
        };

        while i < bytes.len() {
            let b = bytes[i];
            if b.is_ascii_whitespace() {
                if b == b'\n' || b == b'\r' {
                    saw_newline = true;
                }
                i += 1;
                continue;
            }
            if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
                i += 2;
                while i < bytes.len() && bytes[i] != b'\n' && bytes[i] != b'\r' {
                    i += 1;
                }
                continue;
            }
            if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
                i += 2;
                let mut closed = false;
                while i + 1 < bytes.len() {
                    if bytes[i] == b'\n' || bytes[i] == b'\r' {
                        saw_newline = true;
                    }
                    if bytes[i] == b'*' && bytes[i + 1] == b'/' {
                        i += 2;
                        closed = true;
                        break;
                    }
                    i += 1;
                }
                if !closed {
                    return Err((file.to_string(), "invalid JavaScript (unterminated block comment)".to_string()));
                }
                continue;
            }
            if b == b'\'' || b == b'"' {
                let start = i;
                let quote = b;
                i += 1;
                let mut val = String::new();
                let mut closed = false;
                while i < bytes.len() {
                    let c = bytes[i];
                    if c == b'\\' {
                        if i + 1 >= bytes.len() {
                            break;
                        }
                        let esc = bytes[i + 1];
                        match esc {
                            b'\n' => i += 2,
                            b'\r' => {
                                i += 2;
                                if i < bytes.len() && bytes[i] == b'\n' {
                                    i += 1;
                                }
                            }
                            b'n' => {
                                val.push('\n');
                                i += 2;
                            }
                            b'r' => {
                                val.push('\r');
                                i += 2;
                            }
                            b't' => {
                                val.push('\t');
                                i += 2;
                            }
                            b'b' => {
                                val.push('\x08');
                                i += 2;
                            }
                            b'f' => {
                                val.push('\x0c');
                                i += 2;
                            }
                            b'v' => {
                                val.push('\x0b');
                                i += 2;
                            }
                            b'0' => {
                                val.push('\0');
                                i += 2;
                            }
                            b'\\' => {
                                val.push('\\');
                                i += 2;
                            }
                            b'\'' => {
                                val.push('\'');
                                i += 2;
                            }
                            b'"' => {
                                val.push('"');
                                i += 2;
                            }
                            b'x' => {
                                let code = parse_hex_digits(bytes, i + 2, 2).ok_or_else(|| {
                                    (file.to_string(), "invalid JavaScript (invalid hex escape)".to_string())
                                })?;
                                val.push(char::from_u32(code).unwrap_or('\u{FFFD}'));
                                i += 4;
                            }
                            b'u' => {
                                if i + 2 < bytes.len() && bytes[i + 2] == b'{' {
                                    let mut end = i + 3;
                                    while end < bytes.len() && bytes[end] != b'}' {
                                        end += 1;
                                    }
                                    if end >= bytes.len() || end == i + 3 {
                                        return Err((
                                            file.to_string(),
                                            "invalid JavaScript (invalid unicode escape)".to_string(),
                                        ));
                                    }
                                    let hex = std::str::from_utf8(&bytes[i + 3..end]).map_err(|_| {
                                        (file.to_string(), "invalid JavaScript (invalid unicode escape)".to_string())
                                    })?;
                                    let code = u32::from_str_radix(hex, 16).ok().filter(|&v| v <= 0x10_FFFF).ok_or_else(
                                        || (file.to_string(), "invalid JavaScript (invalid unicode escape)".to_string()),
                                    )?;
                                    val.push(char::from_u32(code).unwrap_or('\u{FFFD}'));
                                    i = end + 1;
                                } else {
                                    let code = parse_hex_digits(bytes, i + 2, 4).ok_or_else(|| {
                                        (file.to_string(), "invalid JavaScript (invalid unicode escape)".to_string())
                                    })?;
                                    val.push(char::from_u32(code).unwrap_or('\u{FFFD}'));
                                    i += 6;
                                }
                            }
                            other => {
                                val.push(other as char);
                                i += 2;
                            }
                        }
                        continue;
                    }
                    if c == quote {
                        i += 1;
                        closed = true;
                        break;
                    }
                    if c == b'\n' || c == b'\r' {
                        break;
                    }
                    let ch = src[i..].chars().next().unwrap();
                    val.push(ch);
                    i += ch.len_utf8();
                }
                if !closed {
                    return Err((file.to_string(), "invalid JavaScript (unterminated string literal)".to_string()));
                }
                push_tok(&mut tokens, TokKind::Str(val), start, &mut saw_newline, &mut prev_is_prop, &mut after_control_paren);
                continue;
            }
            if b == b'`' {
                let start = i;
                let (next_i, has_interp) = scan_template_chunk(file, src, bytes, i + 1)?;
                i = next_i;
                push_tok(&mut tokens, TokKind::Template, start, &mut saw_newline, &mut prev_is_prop, &mut after_control_paren);
                if has_interp {
                    stack.push((b'$', tokens.len()));
                    push_tok(
                        &mut tokens,
                        TokKind::Punct("${".to_string()),
                        next_i - 2,
                        &mut saw_newline,
                        &mut prev_is_prop,
                        &mut after_control_paren,
                    );
                }
                continue;
            }
            if b == b'}' && matches!(stack.last(), Some((b'$', _))) {
                let start = i;
                stack.pop();
                push_tok(
                    &mut tokens,
                    TokKind::Punct("}`".to_string()),
                    start,
                    &mut saw_newline,
                    &mut prev_is_prop,
                    &mut after_control_paren,
                );
                let (next_i, has_interp) = scan_template_chunk(file, src, bytes, i + 1)?;
                i = next_i;
                push_tok(&mut tokens, TokKind::Template, start + 1, &mut saw_newline, &mut prev_is_prop, &mut after_control_paren);
                if has_interp {
                    stack.push((b'$', tokens.len()));
                    push_tok(
                        &mut tokens,
                        TokKind::Punct("${".to_string()),
                        next_i - 2,
                        &mut saw_newline,
                        &mut prev_is_prop,
                        &mut after_control_paren,
                    );
                }
                continue;
            }
            if b == b'/' && can_start_regex(tokens.last().map(|t| &t.kind), prev_is_prop, after_control_paren) {
                let start = i;
                i += 1;
                let mut in_class = false;
                let mut closed = false;
                while i < bytes.len() {
                    let c = bytes[i];
                    if c == b'\\' {
                        i = (i + 2).min(bytes.len());
                        continue;
                    }
                    if c == b'[' {
                        in_class = true;
                    } else if c == b']' {
                        in_class = false;
                    } else if c == b'/' && !in_class {
                        i += 1;
                        while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
                            i += 1;
                        }
                        closed = true;
                        break;
                    } else if c == b'\n' || c == b'\r' {
                        break;
                    }
                    i += 1;
                }
                if !closed {
                    return Err((file.to_string(), "invalid JavaScript (unterminated regex literal)".to_string()));
                }
                push_tok(&mut tokens, TokKind::Regex, start, &mut saw_newline, &mut prev_is_prop, &mut after_control_paren);
                continue;
            }
            if is_ident_start(b) {
                let start = i;
                i += 1;
                while i < bytes.len() && is_ident_cont(bytes[i]) {
                    i += 1;
                }
                push_tok(
                    &mut tokens,
                    TokKind::Ident(src[start..i].to_string()),
                    start,
                    &mut saw_newline,
                    &mut prev_is_prop,
                    &mut after_control_paren,
                );
                continue;
            }
            if b.is_ascii_digit() {
                let start = i;
                i += 1;
                while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'.' || bytes[i] == b'_') {
                    i += 1;
                }
                push_tok(
                    &mut tokens,
                    TokKind::Num(src[start..i].to_string()),
                    start,
                    &mut saw_newline,
                    &mut prev_is_prop,
                    &mut after_control_paren,
                );
                continue;
            }
            if !b.is_ascii() {
                let ch = src[i..].chars().next().unwrap();
                if ch == '\u{FEFF}' || ch.is_whitespace() {
                    if ch == '\u{2028}' || ch == '\u{2029}' {
                        saw_newline = true;
                    }
                    i += ch.len_utf8();
                    continue;
                }
                if ch.is_alphabetic() {
                    let start = i;
                    i += ch.len_utf8();
                    while i < bytes.len() {
                        let c2 = src[i..].chars().next().unwrap();
                        if c2.is_alphanumeric() || c2 == '_' || c2 == '$' {
                            i += c2.len_utf8();
                        } else {
                            break;
                        }
                    }
                    push_tok(
                        &mut tokens,
                        TokKind::Ident(src[start..i].to_string()),
                        start,
                        &mut saw_newline,
                        &mut prev_is_prop,
                        &mut after_control_paren,
                    );
                    continue;
                }
                return Err((file.to_string(), format!("invalid JavaScript (unexpected '{ch}')")));
            }

            let start = i;
            let rest = &src[i..];
            let punct = if rest.starts_with(">>>=") {
                i += 4;
                &src[start..i]
            } else if rest.starts_with("===")
                || rest.starts_with("!==")
                || rest.starts_with("...")
                || rest.starts_with(">>>")
                || rest.starts_with("<<=")
                || rest.starts_with(">>=")
                || rest.starts_with("&&=")
                || rest.starts_with("||=")
                || rest.starts_with("??=")
                || rest.starts_with("**=")
            {
                i += 3;
                &src[start..i]
            } else if rest.starts_with("==")
                || rest.starts_with("!=")
                || rest.starts_with("<=")
                || rest.starts_with(">=")
                || rest.starts_with("&&")
                || rest.starts_with("||")
                || rest.starts_with("=>")
                || rest.starts_with("?.")
                || rest.starts_with("??")
                || rest.starts_with("++")
                || rest.starts_with("--")
                || rest.starts_with("**")
                || rest.starts_with("+=")
                || rest.starts_with("-=")
                || rest.starts_with("*=")
                || rest.starts_with("/=")
                || rest.starts_with("%=")
                || rest.starts_with("&=")
                || rest.starts_with("|=")
                || rest.starts_with("^=")
                || rest.starts_with("<<")
                || rest.starts_with(">>")
            {
                i += 2;
                &src[start..i]
            } else {
                i += 1;
                &src[start..i]
            };

            let mut set_after_ctrl = false;
            match punct {
                "(" => {
                    let is_ctrl = !prev_is_prop
                        && matches!(
                            tokens.last().and_then(|t| t.as_ident()),
                            Some("if" | "while" | "for" | "with")
                        );
                    paren_is_control.push(is_ctrl);
                    stack.push((b'(', tokens.len()));
                }
                "[" | "{" => stack.push((punct.as_bytes()[0], tokens.len())),
                ")" | "]" | "}" => {
                    let expected = match punct.as_bytes()[0] {
                        b')' => b'(',
                        b']' => b'[',
                        _ => b'{',
                    };
                    match stack.pop() {
                        Some((open, _)) if open == expected => {
                            if punct == ")" {
                                set_after_ctrl = paren_is_control.pop().unwrap_or(false);
                            }
                        }
                        _ => {
                            return Err((
                                file.to_string(),
                                format!("invalid JavaScript (unexpected '{punct}')"),
                            ));
                        }
                    }
                }
                _ => {}
            }
            push_tok(
                &mut tokens,
                TokKind::Punct(punct.to_string()),
                start,
                &mut saw_newline,
                &mut prev_is_prop,
                &mut after_control_paren,
            );
            after_control_paren = set_after_ctrl;
        }

        if let Some((open, _)) = stack.pop() {
            let label = if open == b'$' { "${" } else { "" };
            return Err((
                file.to_string(),
                if label.is_empty() {
                    format!("invalid JavaScript (unclosed '{}')", open as char)
                } else {
                    "invalid JavaScript (unterminated template literal)".to_string()
                },
            ));
        }

        // Targeted basic syntax checks (full ECMAScript validation lives in --features ast-oxc / runtime-patch.mjs).
        let mut depth = 0usize;
        for idx in 0..tokens.len() {
            let prev_is_dot = idx > 0 && is_prop_name_after_dot(Some(&tokens[idx - 1]));
            let t = &tokens[idx];
            if t.is_punct("{") || t.is_punct("(") || t.is_punct("[") {
                depth += 1;
            } else if t.is_punct("}") || t.is_punct(")") || t.is_punct("]") {
                depth = depth.saturating_sub(1);
            }
            if !prev_is_dot && matches!(t.as_ident(), Some("const" | "let" | "var")) {
                if tokens.get(idx + 1).is_some_and(|n| n.is_punct("=")) {
                    return Err((
                        file.to_string(),
                        "invalid JavaScript (missing binding identifier in declaration)".to_string(),
                    ));
                }
                // Check `const x;` missing initializer (ignoring `for (const x of/in ...)` and destructuring).
                if t.is_ident("const")
                    && let Some(id_tok) = tokens.get(idx + 1)
                    && id_tok.as_ident().is_some()
                {
                    let next = tokens.get(idx + 2);
                    let missing_init = match next {
                        None => true,
                        Some(n) if n.is_punct(";") || n.is_punct("}") => true,
                        Some(n) if n.newline_before && !is_line_cont_curr(n) => true,
                        _ => false,
                    };
                    if missing_init {
                        return Err((
                            file.to_string(),
                            "invalid JavaScript (missing initializer in const declaration)".to_string(),
                        ));
                    }
                }
            }
            if !prev_is_dot
                && matches!(t.as_ident(), Some("if" | "while"))
                && tokens.get(idx + 1).is_some_and(|n| n.is_punct("("))
                && tokens.get(idx + 2).is_some_and(|n| n.is_punct(")"))
            {
                return Err((file.to_string(), "invalid JavaScript (unexpected token ')')".to_string()));
            }
            if t.is_punct("=")
                && idx > 0
                && !prev_is_dot
                && tokens.get(idx + 1).is_some_and(|n| n.is_punct(";"))
            {
                return Err((file.to_string(), "invalid JavaScript (unexpected token ';')".to_string()));
            }
            if depth == 0 && !prev_is_dot {
                if t.is_ident("export") && !tokens.get(idx + 1).is_some_and(|n| n.is_punct(":")) {
                    return Err((
                        file.to_string(),
                        "invalid JavaScript (unexpected token 'export')".to_string(),
                    ));
                }
                if t.is_ident("import")
                    && !tokens
                        .get(idx + 1)
                        .is_some_and(|n| n.is_punct("(") || n.is_punct(".") || n.is_punct(":"))
                {
                    return Err((
                        file.to_string(),
                        "invalid JavaScript (cannot use import statement outside a module)".to_string(),
                    ));
                }
            }
        }
        Ok(tokens)
    }

    fn find_matching(tokens: &[Tok], open_idx: usize, open: &str, close: &str) -> Option<usize> {
        let mut depth = 0usize;
        for (idx, tok) in tokens.iter().enumerate().skip(open_idx) {
            if tok.is_punct(open) {
                depth += 1;
            } else if tok.is_punct(close) {
                depth -= 1;
                if depth == 0 {
                    return Some(idx);
                }
            }
        }
        None
    }

    fn is_call_open(tok: &Tok) -> bool {
        tok.is_punct("(")
    }

    fn is_optional_call_open(tokens: &[Tok], idx: usize) -> bool {
        if tokens.get(idx).is_some_and(is_call_open) {
            return true;
        }
        tokens.get(idx).is_some_and(|t| t.is_punct("?."))
            && tokens.get(idx + 1).is_some_and(is_call_open)
    }

    fn check_vendor_conflicts(file: &str, tokens: &[Tok]) -> Result<(), (String, String)> {
        if !file.starts_with("dist/") {
            return Ok(());
        }
        for i in 0..tokens.len() {
            let is_prop = i > 0 && is_prop_name_after_dot(Some(&tokens[i - 1]));
            if !is_prop
                && tokens[i].is_ident("require")
                && i + 2 < tokens.len()
                && tokens[i + 1].is_punct("(")
                && let Some(spec) = tokens[i + 2].as_str_lit()
                && is_conflicting_require(spec)
            {
                return Err((
                    file.to_string(),
                    "found an existing model proxy patch instead of a clean vendor runtime".to_string(),
                ));
            }
            if (tokens[i].is_punct(".") || tokens[i].is_punct("?."))
                && i + 2 < tokens.len()
                && tokens[i + 1].is_ident("onBeforeRequest")
                && is_optional_call_open(tokens, i + 2)
            {
                return Err((
                    file.to_string(),
                    "an existing onBeforeRequest listener would conflict with the model proxy interceptor".to_string(),
                ));
            }
            if tokens[i].is_punct("[")
                && i + 3 < tokens.len()
                && tokens[i + 1].as_str_lit() == Some("onBeforeRequest")
                && tokens[i + 2].is_punct("]")
                && is_optional_call_open(tokens, i + 3)
            {
                return Err((
                    file.to_string(),
                    "an existing onBeforeRequest listener would conflict with the model proxy interceptor".to_string(),
                ));
            }
        }
        Ok(())
    }

    fn check_addon_preload(file: &str, tokens: &[Tok]) -> Result<(), (String, String)> {
        for i in 0..tokens.len() {
            let is_prop = i > 0 && is_prop_name_after_dot(Some(&tokens[i - 1]));
            if !is_prop && tokens[i].is_ident("require") && i + 1 < tokens.len() && tokens[i + 1].is_punct("(") {
                let close = find_matching(tokens, i + 1, "(", ")").unwrap_or(i + 1);
                let inner = &tokens[i + 2..close];
                let ok = inner.len() == 1 && inner[0].as_str_lit() == Some("electron");
                if !ok {
                    return Err((
                        file.to_string(),
                        "sandboxed custom preload may only require electron".to_string(),
                    ));
                }
            }
            if (tokens[i].is_punct(".") || tokens[i].is_punct("?."))
                && i + 2 < tokens.len()
                && tokens[i + 1].is_ident("exposeInMainWorld")
                && is_optional_call_open(tokens, i + 2)
            {
                return Err((
                    file.to_string(),
                    "custom preload must not redeclare vendor bridges or import other modules".to_string(),
                ));
            }
            if !is_prop && tokens[i].is_ident("import") && i + 1 < tokens.len() && tokens[i + 1].is_punct("(") {
                return Err((
                    file.to_string(),
                    "custom preload must not redeclare vendor bridges or import other modules".to_string(),
                ));
            }
        }
        Ok(())
    }

    fn collect_fn_ranges(tokens: &[Tok]) -> Vec<(usize, usize)> {
        let mut ranges = Vec::new();
        let mut i = 0usize;
        while i < tokens.len() {
            let is_prop = i > 0 && is_prop_name_after_dot(Some(&tokens[i - 1]));
            if !is_prop && tokens[i].is_ident("function") {
                let mut k = i + 1;
                while k < tokens.len() && !tokens[k].is_punct("{") && !tokens[k].is_punct(";") {
                    if tokens[k].is_punct("(")
                        && let Some(rp) = find_matching(tokens, k, "(", ")")
                    {
                        k = rp + 1;
                        continue;
                    }
                    k += 1;
                }
                if k < tokens.len()
                    && tokens[k].is_punct("{")
                    && let Some(end) = find_matching(tokens, k, "{", "}")
                {
                    ranges.push((k, end));
                }
            } else if tokens[i].is_punct("=>") {
                if i + 1 < tokens.len() && tokens[i + 1].is_punct("{") {
                    if let Some(end) = find_matching(tokens, i + 1, "{", "}") {
                        ranges.push((i + 1, end));
                    }
                } else {
                    let mut d = 0usize;
                    let mut end = i + 1;
                    while end < tokens.len() {
                        let tok = &tokens[end];
                        if end > i + 1
                            && d == 0
                            && (tok.is_punct(",")
                                || tok.is_punct(";")
                                || tok.is_punct(")")
                                || tok.is_punct("]")
                                || tok.is_punct("}")
                                || (tok.newline_before
                                    && !is_line_cont_prev(&tokens[end - 1])
                                    && !is_line_cont_curr(tok)))
                        {
                            break;
                        }
                        if tok.is_punct("(") || tok.is_punct("[") || tok.is_punct("{") {
                            d += 1;
                        } else if tok.is_punct(")") || tok.is_punct("]") || tok.is_punct("}") {
                            d = d.saturating_sub(1);
                        }
                        end += 1;
                    }
                    ranges.push((i, end));
                }
            }
            i += 1;
        }
        ranges
    }

    fn is_plain_expr_statement(stmt: &[Tok]) -> bool {
        let Some(first) = stmt.first() else {
            return false;
        };
        if let Some(id) = first.as_ident() {
            if matches!(
                id,
                "const" | "let" | "var" | "function" | "class" | "if" | "for" | "while" | "do"
                    | "switch" | "try" | "with" | "return" | "throw" | "break" | "continue"
                    | "debugger" | "export" | "import"
            ) {
                return false;
            }
            if id == "async" && stmt.get(1).is_some_and(|n| n.is_ident("function")) {
                return false;
            }
            if stmt.get(1).is_some_and(|n| n.is_punct(":")) {
                return false;
            }
        }
        !first.is_punct("{") && !first.is_punct(";")
    }

    fn check_main(tokens: &[Tok]) -> Result<(), (String, String)> {
        let file = "dist/main.js";
        let stmts = split_top_level_statements_with_offsets(tokens);
        let mut found = 0usize;
        let mut receiver_error = false;
        let mut top_expr_error = false;
        let mut nested_fn_error = false;

        for (_, stmt) in stmts {
            let fn_ranges = collect_fn_ranges(stmt);
            let is_expr_stmt = is_plain_expr_statement(stmt);
            for i in 0..stmt.len() {
                if (stmt[i].is_punct(".") || stmt[i].is_punct("?."))
                    && i + 2 < stmt.len()
                    && stmt[i + 1].is_ident("whenReady")
                    && stmt[i + 2].is_punct("(")
                {
                    found += 1;
                    let close = find_matching(stmt, i + 2, "(", ")").unwrap_or(i + 2);
                    let is_app = i >= 2
                        && (stmt[i - 2].is_punct(".") || stmt[i - 2].is_punct("?."))
                        && stmt[i - 1].is_ident("app");
                    if close != i + 3 || !is_app {
                        receiver_error = true;
                    } else if !is_expr_stmt {
                        top_expr_error = true;
                    } else if fn_ranges.iter().any(|(s, e)| i > *s && i < *e) {
                        nested_fn_error = true;
                    }
                }
            }
        }

        if found != 1 {
            return Err((
                file.to_string(),
                format!("expected exactly one app.whenReady() startup hook, found {found}"),
            ));
        }
        if receiver_error {
            return Err((file.to_string(), "unrecognized app.whenReady() receiver".to_string()));
        }
        if top_expr_error {
            return Err((file.to_string(), "startup hook must be a top-level expression".to_string()));
        }
        if nested_fn_error {
            return Err((file.to_string(), "startup hook is nested inside a function".to_string()));
        }
        Ok(())
    }

    fn split_top_level_elements(tokens: &[Tok]) -> Vec<&[Tok]> {
        let mut out = Vec::new();
        let mut start = 0usize;
        let mut depth = 0usize;
        let mut saw_comma = false;
        for (idx, tok) in tokens.iter().enumerate() {
            if tok.is_punct("(") || tok.is_punct("[") || tok.is_punct("{") {
                depth += 1;
            } else if tok.is_punct(")") || tok.is_punct("]") || tok.is_punct("}") {
                depth = depth.saturating_sub(1);
            } else if tok.is_punct(",") && depth == 0 {
                out.push(&tokens[start..idx]);
                start = idx + 1;
                saw_comma = true;
            }
        }
        if start < tokens.len() || (!saw_comma && !tokens.is_empty()) {
            out.push(&tokens[start..]);
        }
        out
    }

    fn split_top_level_statements_with_offsets(tokens: &[Tok]) -> Vec<(usize, &[Tok])> {
        let mut out = Vec::new();
        let mut start = 0usize;
        let mut depth = 0usize;
        for (idx, tok) in tokens.iter().enumerate() {
            if depth == 0
                && idx > start
                && tok.newline_before
                && (tokens[idx - 1].is_ident("return")
                    || (!is_line_cont_prev(&tokens[idx - 1]) && !is_line_cont_curr(tok)))
            {
                out.push((start, &tokens[start..idx]));
                start = idx;
            }
            if tok.is_punct("(") || tok.is_punct("[") || tok.is_punct("{") {
                depth += 1;
            } else if tok.is_punct(")") || tok.is_punct("]") || tok.is_punct("}") {
                depth = depth.saturating_sub(1);
            } else if tok.is_punct(";") && depth == 0 {
                if start < idx {
                    out.push((start, &tokens[start..idx]));
                }
                start = idx + 1;
            }
        }
        if start < tokens.len() {
            out.push((start, &tokens[start..]));
        }
        out
    }

    fn split_top_level_statements(tokens: &[Tok]) -> Vec<&[Tok]> {
        split_top_level_statements_with_offsets(tokens)
            .into_iter()
            .map(|(_, s)| s)
            .collect()
    }

    fn collect_var_declarators<'a>(tokens: &'a [Tok], name: &str) -> Vec<(usize, usize, Option<&'a [Tok]>)> {
        let mut out = Vec::new();
        let mut depth = 0usize;
        let mut i = 0usize;
        while i < tokens.len() {
            let t = &tokens[i];
            if t.is_punct("{") {
                depth += 1;
                i += 1;
                continue;
            }
            if t.is_punct("}") {
                depth = depth.saturating_sub(1);
                i += 1;
                continue;
            }
            let is_prop = i > 0 && is_prop_name_after_dot(Some(&tokens[i - 1]));
            if !is_prop && matches!(t.as_ident(), Some("const" | "let" | "var")) {
                let decl_depth = depth;
                let mut j = i + 1;
                let mut d = 0usize;
                while j < tokens.len() {
                    let tj = &tokens[j];
                    if d == 0
                        && (tj.is_punct(";")
                            || tj.is_punct("}")
                            || (j > i + 1
                                && tj.newline_before
                                && !is_line_cont_prev(&tokens[j - 1])
                                && !is_line_cont_curr(tj)))
                    {
                        break;
                    }
                    if tj.is_punct("(") || tj.is_punct("[") || tj.is_punct("{") {
                        d += 1;
                    } else if tj.is_punct(")") || tj.is_punct("]") || tj.is_punct("}") {
                        d = d.saturating_sub(1);
                    }
                    j += 1;
                }
                let list_slice = &tokens[i + 1..j];
                let mut elem_start = 0usize;
                let mut ld = 0usize;
                let mut parts: Vec<(usize, &[Tok])> = Vec::new();
                for (k, tk) in list_slice.iter().enumerate() {
                    if tk.is_punct("(") || tk.is_punct("[") || tk.is_punct("{") {
                        ld += 1;
                    } else if tk.is_punct(")") || tk.is_punct("]") || tk.is_punct("}") {
                        ld = ld.saturating_sub(1);
                    } else if tk.is_punct(",") && ld == 0 {
                        if elem_start < k {
                            parts.push((i + 1 + elem_start, &list_slice[elem_start..k]));
                        }
                        elem_start = k + 1;
                    }
                }
                if elem_start < list_slice.len() {
                    parts.push((i + 1 + elem_start, &list_slice[elem_start..]));
                }
                for (abs_idx, part) in parts {
                    if part.first().is_some_and(|p| p.is_ident(name)) {
                        let init = if part.get(1).is_some_and(|p| p.is_punct("=")) {
                            Some(&part[2..])
                        } else {
                            None
                        };
                        out.push((abs_idx, decl_depth, init));
                    }
                }
            }
            i += 1;
        }
        out
    }

    fn populate_token_anchors(
        report: &mut AnchorReport,
        server_tokens: &[Tok],
        defaults_tokens: Option<&[Tok]>,
    ) {
        let mut http = false;
        let mut https = false;
        let mut csrf = false;
        for slice in [Some(server_tokens), defaults_tokens].into_iter().flatten() {
            for t in slice {
                match &t.kind {
                    TokKind::Ident(s) => match s.as_str() {
                        "httpServerPort" => http = true,
                        "httpsServerPort" => https = true,
                        "csrfToken" => csrf = true,
                        _ => {}
                    },
                    TokKind::Str(s) => match s.as_str() {
                        "--http_server_port" => http = true,
                        "--https_server_port" => https = true,
                        "--csrf_token" => csrf = true,
                        _ => {}
                    },
                    _ => {}
                }
            }
        }
        report.http_server_port = http;
        report.https_server_port = https;
        report.csrf_token = csrf;
    }

    fn validate_shared_ls_defaults(
        defaults_tokens: &[Tok],
        import_ident: &str,
        server_tokens: &[Tok],
    ) -> Result<(bool, bool), (String, String)> {
        let server_file = "dist/languageServer.js";
        let file = "dist/lsDefaults.js";

        // Verify top-level `const|let|var <import_ident> = require('./lsDefaults')` (including multi-declarator lists)
        let bindings = collect_var_declarators(server_tokens, import_ident);
        if bindings.len() != 1 {
            return Err((
                server_file.to_string(),
                format!("expected exactly one lsDefaults import, found {}", bindings.len()),
            ));
        }
        let (_, bdepth, binit) = bindings[0];
        let import_ok = bdepth == 0
            && binit.is_some_and(|init| {
                init.len() == 4
                    && init[0].is_ident("require")
                    && init[1].is_punct("(")
                    && init[2].as_str_lit() == Some("./lsDefaults")
                    && init[3].is_punct(")")
            });
        if !import_ok {
            return Err((
                server_file.to_string(),
                "baseLsArgs must come from a top-level require of ./lsDefaults".to_string(),
            ));
        }

        // Find top-level `function baseLsArgs(opts)`
        let mut helpers = Vec::new();
        let mut depth = 0usize;
        for i in 0..defaults_tokens.len() {
            if defaults_tokens[i].is_punct("{") {
                depth += 1;
            } else if defaults_tokens[i].is_punct("}") {
                depth = depth.saturating_sub(1);
            }
            if defaults_tokens[i].is_ident("function")
                && ((i + 1 < defaults_tokens.len() && defaults_tokens[i + 1].is_ident("baseLsArgs"))
                    || (i + 2 < defaults_tokens.len()
                        && defaults_tokens[i + 1].is_punct("*")
                        && defaults_tokens[i + 2].is_ident("baseLsArgs")))
            {
                helpers.push((i, depth));
            }
        }
        if helpers.len() != 1 {
            return Err((
                file.to_string(),
                format!("expected exactly one baseLsArgs function, found {}", helpers.len()),
            ));
        }
        let (hi, hdepth) = helpers[0];
        let is_async = hi >= 1 && defaults_tokens[hi - 1].is_ident("async");
        let is_gen = hi + 1 < defaults_tokens.len() && defaults_tokens[hi + 1].is_punct("*");
        if hdepth != 0 || is_async || is_gen {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        }
        let lparen = hi + 2;
        if lparen >= defaults_tokens.len() || !defaults_tokens[lparen].is_punct("(") {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        }
        let rparen = find_matching(defaults_tokens, lparen, "(", ")")
            .ok_or_else(|| (file.to_string(), "baseLsArgs must return a literal args array".to_string()))?;
        let params = &defaults_tokens[lparen + 1..rparen];
        if params.len() != 1 {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        }
        let opts_name = params[0]
            .as_ident()
            .ok_or_else(|| (file.to_string(), "baseLsArgs must return a literal args array".to_string()))?;
        let lbrace = rparen + 1;
        if lbrace >= defaults_tokens.len() || !defaults_tokens[lbrace].is_punct("{") {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        }
        let rbrace = find_matching(defaults_tokens, lbrace, "{", "}")
            .ok_or_else(|| (file.to_string(), "baseLsArgs must return a literal args array".to_string()))?;
        let helper_body = &defaults_tokens[lbrace + 1..rbrace];
        let stmts = split_top_level_statements(helper_body);
        if stmts.len() != 1 || stmts[0].len() < 3 || !stmts[0][0].is_ident("return") || !stmts[0][1].is_punct("[") {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        }
        let arr_close = find_matching(stmts[0], 1, "[", "]")
            .ok_or_else(|| (file.to_string(), "baseLsArgs must return a literal args array".to_string()))?;
        if arr_close + 1 != stmts[0].len() {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        }
        let arr_tokens = &stmts[0][2..arr_close];
        let elements = split_top_level_elements(arr_tokens);

        // Verify `exports.baseLsArgs = baseLsArgs;`
        let helper_exports = collect_exports_assignments(defaults_tokens, "baseLsArgs");
        if helper_exports.len() != 1 {
            return Err((
                file.to_string(),
                format!("expected exactly one baseLsArgs export, found {}", helper_exports.len()),
            ));
        }
        let he = &helper_exports[0];
        if !he.is_top_level_expr_stmt || he.rhs.len() != 1 || !he.rhs[0].is_ident("baseLsArgs") {
            return Err((file.to_string(), "baseLsArgs must export the inspected helper".to_string()));
        }

        // Validate optional spreads
        let mut seen_spreads = BTreeSet::new();
        for elem in &elements {
            if elem.is_empty() {
                continue;
            }
            if elem[0].is_punct("...") {
                if elem.len() < 12 || !elem[1].is_punct("(") {
                    return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
                }
                let close = find_matching(elem, 1, "(", ")")
                    .ok_or_else(|| (file.to_string(), "unrecognized spread in baseLsArgs".to_string()))?;
                if close + 1 != elem.len() {
                    return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
                }
                let inner = &elem[2..close];
                // Expected: <opts>.<opt> !== undefined ? ['--flag', <val>] : []
                if inner.len() < 11
                    || !inner[0].is_ident(opts_name)
                    || !inner[1].is_punct(".")
                    || !inner[3].is_punct("!==")
                    || !inner[4].is_ident("undefined")
                    || !inner[5].is_punct("?")
                    || !inner[6].is_punct("[")
                {
                    return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
                }
                let opt_name = inner[2]
                    .as_ident()
                    .ok_or_else(|| (file.to_string(), "unrecognized spread in baseLsArgs".to_string()))?;
                let true_close = find_matching(inner, 6, "[", "]")
                    .ok_or_else(|| (file.to_string(), "unrecognized spread in baseLsArgs".to_string()))?;
                let colon_idx = true_close + 1;
                if colon_idx + 2 >= inner.len()
                    || !inner[colon_idx].is_punct(":")
                    || !inner[colon_idx + 1].is_punct("[")
                    || !inner[colon_idx + 2].is_punct("]")
                    || colon_idx + 3 != inner.len()
                {
                    return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
                }
                let true_elems = split_top_level_elements(&inner[7..true_close]);
                if true_elems.len() != 2 || seen_spreads.contains(opt_name) {
                    return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
                }
                let valid = match opt_name {
                    "csrfToken" => {
                        true_elems[0].len() == 1
                            && true_elems[0][0].as_str_lit() == Some("--csrf_token")
                            && true_elems[1].len() == 3
                            && true_elems[1][0].is_ident(opts_name)
                            && true_elems[1][1].is_punct(".")
                            && true_elems[1][2].is_ident("csrfToken")
                    }
                    "httpServerPort" => {
                        true_elems[0].len() == 1
                            && true_elems[0][0].as_str_lit() == Some("--http_server_port")
                            && true_elems[1].len() == 6
                            && true_elems[1][0].is_ident("String")
                            && true_elems[1][1].is_punct("(")
                            && true_elems[1][2].is_ident(opts_name)
                            && true_elems[1][3].is_punct(".")
                            && true_elems[1][4].is_ident("httpServerPort")
                            && true_elems[1][5].is_punct(")")
                    }
                    _ => false,
                };
                if !valid {
                    return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
                }
                seen_spreads.insert(opt_name.to_string());
            }
        }

        // Reject inference endpoint inside baseLsArgs
        if helper_body.iter().any(|t| t.as_str_lit() == Some(INFERENCE_URL_FLAG)) {
            return Err((
                file.to_string(),
                "inference endpoint in baseLsArgs is not a recognized layout".to_string(),
            ));
        }

        // Verify endpoint flags and exports assignments
        for (flag, constant) in [
            (API_SERVER_URL_FLAG, API_SERVER_URL_CONST),
            (CLOUD_CODE_ENDPOINT_FLAG, CLOUD_CODE_ENDPOINT_CONST),
        ] {
            let matches_in_helper = helper_body.iter().filter(|t| t.as_str_lit() == Some(flag)).count();
            if matches_in_helper != 1 {
                return Err((
                    file.to_string(),
                    format!("expected exactly one {flag}, found {matches_in_helper}"),
                ));
            }
            let pos = elements
                .iter()
                .position(|el| el.len() == 1 && el[0].as_str_lit() == Some(flag))
                .ok_or_else(|| (file.to_string(), format!("{flag} must use its exported vendor endpoint")))?;
            let val = elements
                .get(pos + 1)
                .ok_or_else(|| (file.to_string(), format!("{flag} must use its exported vendor endpoint")))?;
            if val.len() != 3
                || !val[0].is_ident("exports")
                || !val[1].is_punct(".")
                || !val[2].is_ident(constant)
            {
                return Err((file.to_string(), format!("{flag} must use its exported vendor endpoint")));
            }
            let assigns = collect_exports_assignments(defaults_tokens, constant);
            let lit_assigns: Vec<_> = assigns
                .iter()
                .filter(|a| a.rhs.len() == 1 && a.rhs[0].as_str_lit().is_some())
                .collect();
            if lit_assigns.len() != 1 {
                return Err((
                    file.to_string(),
                    format!("expected exactly one {constant} literal assignment, found {}", lit_assigns.len()),
                ));
            }
            let lit = lit_assigns[0];
            let url = lit.rhs[0].as_str_lit().unwrap_or("");
            if !lit.is_top_level_expr_stmt || !url.starts_with("https://") {
                return Err((
                    file.to_string(),
                    format!("{constant} must have a top-level literal HTTPS vendor endpoint"),
                ));
            }
            for other in assigns.iter().filter(|a| a.offset != lit.offset) {
                if !is_chained_void_zero(other.rhs) || other.offset > lit.offset {
                    return Err((file.to_string(), format!("{constant} has an unrecognized reassignment")));
                }
            }
        }

        Ok((seen_spreads.contains("httpServerPort"), seen_spreads.contains("csrfToken")))
    }

    struct ExportAssign<'a> {
        offset: usize,
        is_top_level_expr_stmt: bool,
        rhs: &'a [Tok],
    }

    fn collect_exports_assignments<'a>(tokens: &'a [Tok], prop: &str) -> Vec<ExportAssign<'a>> {
        let mut top_stmt_starts = BTreeSet::new();
        for (_, stmt) in split_top_level_statements_with_offsets(tokens) {
            if stmt.len() >= 5
                && stmt[0].is_ident("exports")
                && stmt[1].is_punct(".")
                && stmt[2].is_ident(prop)
                && stmt[3].is_punct("=")
            {
                let mut d = 0usize;
                let mut has_top_comma = false;
                for tok in &stmt[4..] {
                    if tok.is_punct("(") || tok.is_punct("[") || tok.is_punct("{") {
                        d += 1;
                    } else if tok.is_punct(")") || tok.is_punct("]") || tok.is_punct("}") {
                        d = d.saturating_sub(1);
                    } else if tok.is_punct(",") && d == 0 {
                        has_top_comma = true;
                        break;
                    }
                }
                if !has_top_comma {
                    top_stmt_starts.insert(stmt[0].offset);
                }
            }
        }

        let mut out = Vec::new();
        let mut depth = 0usize;
        for i in 0..tokens.len() {
            if tokens[i].is_punct("{") {
                depth += 1;
            } else if tokens[i].is_punct("}") {
                depth = depth.saturating_sub(1);
            }
            if i + 3 < tokens.len()
                && tokens[i].is_ident("exports")
                && tokens[i + 1].is_punct(".")
                && tokens[i + 2].is_ident(prop)
                && tokens[i + 3].is_punct("=")
            {
                let mut end = i + 4;
                let mut d = 0usize;
                while end < tokens.len() {
                    if tokens[end].is_punct("(") || tokens[end].is_punct("[") || tokens[end].is_punct("{") {
                        d += 1;
                    } else if tokens[end].is_punct(")") || tokens[end].is_punct("]") || tokens[end].is_punct("}") {
                        if d == 0 {
                            break;
                        }
                        d -= 1;
                    } else if d == 0
                        && (tokens[end].is_punct(";")
                            || (end > i + 4
                                && tokens[end].newline_before
                                && !is_line_cont_prev(&tokens[end - 1])
                                && !is_line_cont_curr(&tokens[end])))
                    {
                        break;
                    }
                    end += 1;
                }
                let off = tokens[i].offset;
                out.push(ExportAssign {
                    offset: off,
                    is_top_level_expr_stmt: depth == 0 && top_stmt_starts.contains(&off),
                    rhs: &tokens[i + 4..end],
                });
            }
        }
        out
    }

    fn is_chained_void_zero(rhs: &[Tok]) -> bool {
        let mut i = 0usize;
        loop {
            if i + 1 < rhs.len() && rhs[i].is_ident("void") && rhs[i + 1].is_zero_num() && i + 2 == rhs.len() {
                return true;
            }
            if i + 3 < rhs.len()
                && rhs[i].is_ident("exports")
                && rhs[i + 1].is_punct(".")
                && rhs[i + 2].as_ident().is_some()
                && rhs[i + 3].is_punct("=")
            {
                i += 4;
                continue;
            }
            return false;
        }
    }

    pub fn check_sources(files: &BTreeMap<String, String>) -> AnchorReport {
        let mut report = AnchorReport::default();
        populate_text_hints(&mut report, files);

        for req in REQUIRED_VENDOR_FILES {
            if !files.contains_key(req) {
                return fail_report(report, req, "cannot read required runtime file");
            }
        }

        let mut tokenized: BTreeMap<String, Vec<Tok>> = BTreeMap::new();
        let mut to_check: Vec<&str> = REQUIRED_VENDOR_FILES.to_vec();
        for addon in ADDON_PRELOAD_FILES {
            if files.contains_key(addon) {
                to_check.push(addon);
            }
        }

        for file in to_check {
            let src = files.get(file).map(String::as_str).unwrap_or("");
            if src.contains(MARKER) {
                return fail_report(
                    report,
                    file,
                    "already patched; use the verified original archive for this version",
                );
            }
            let toks = match tokenize(file, src) {
                Ok(t) => t,
                Err((f, msg)) => return fail_report(report, &f, &msg),
            };
            if let Err((f, msg)) = check_vendor_conflicts(file, &toks) {
                return fail_report(report, &f, &msg);
            }
            if ADDON_PRELOAD_FILES.contains(&file)
                && let Err((f, msg)) = check_addon_preload(file, &toks)
            {
                return fail_report(report, &f, &msg);
            }
            tokenized.insert(file.to_string(), toks);
        }

        if let Err((f, msg)) = check_main(&tokenized["dist/main.js"]) {
            return fail_report(report, &f, &msg);
        }

        let server_file = "dist/languageServer.js";
        let server_tokens = &tokenized[server_file];
        if server_tokens.iter().any(|t| t.is_ident(LOCAL_URL)) {
            return fail_report(report, server_file, "reserved identifier __antigravityModelPatchUrl already exists");
        }

        let mut fns = Vec::new();
        let mut depth = 0usize;
        for i in 0..server_tokens.len() {
            if server_tokens[i].is_punct("{") {
                depth += 1;
            } else if server_tokens[i].is_punct("}") {
                depth = depth.saturating_sub(1);
            }
            if server_tokens[i].is_ident("function")
                && ((i + 1 < server_tokens.len() && server_tokens[i + 1].is_ident("startLanguageServer"))
                    || (i + 2 < server_tokens.len()
                        && server_tokens[i + 1].is_punct("*")
                        && server_tokens[i + 2].is_ident("startLanguageServer")))
            {
                fns.push((i, depth));
            }
        }
        report.start_language_server_count = fns.len();
        if fns.len() != 1 {
            return fail_report(
                report,
                server_file,
                &format!("expected exactly one startLanguageServer function, found {}", fns.len()),
            );
        }
        let (fi, fdepth) = fns[0];
        let is_gen = fi + 1 < server_tokens.len() && server_tokens[fi + 1].is_punct("*");
        if fdepth != 0 || is_gen {
            return fail_report(report, server_file, "unrecognized startLanguageServer signature");
        }
        let lparen = fi + 2;
        if lparen >= server_tokens.len() || !server_tokens[lparen].is_punct("(") {
            return fail_report(report, server_file, "unrecognized startLanguageServer signature");
        }
        let Some(rparen) = find_matching(server_tokens, lparen, "(", ")") else {
            return fail_report(report, server_file, "unrecognized startLanguageServer signature");
        };
        let params = split_top_level_elements(&server_tokens[lparen + 1..rparen]);
        if params.len() != 3 || params.iter().any(|p| p.is_empty() || p[0].as_ident().is_none()) {
            return fail_report(report, server_file, "unrecognized startLanguageServer signature");
        }
        let p2 = params[2];
        let has_options = p2.len() == 4
            && p2[0].is_ident("options")
            && p2[1].is_punct("=")
            && p2[2].is_punct("{")
            && p2[3].is_punct("}");
        let legacy_headless = p2.len() == 1 && p2[0].is_ident("headless");
        if !has_options && !legacy_headless {
            return fail_report(
                report,
                server_file,
                "expected options = {} or legacy headless parameter",
            );
        }

        let lbrace = rparen + 1;
        if lbrace >= server_tokens.len() || !server_tokens[lbrace].is_punct("{") {
            return fail_report(report, server_file, "unrecognized startLanguageServer signature");
        }
        let Some(rbrace) = find_matching(server_tokens, lbrace, "{", "}") else {
            return fail_report(report, server_file, "unrecognized startLanguageServer signature");
        };
        let fn_body = &server_tokens[lbrace + 1..rbrace];

        // Locate all `const|let|var ..., args = ...` in fn_body (including multi-declarator lists)
        let args_decls = collect_var_declarators(fn_body, "args");
        if args_decls.len() != 1 {
            return fail_report(
                report,
                server_file,
                &format!("expected exactly one language-server args declaration, found {}", args_decls.len()),
            );
        }
        let (args_idx, _, args_init) = args_decls[0];
        let Some(init_tokens) = args_init else {
            return fail_report(
                report,
                server_file,
                "language-server args must be a literal array in a variable statement",
            );
        };
        if !init_tokens.first().is_some_and(|t| t.is_punct("[")) {
            return fail_report(
                report,
                server_file,
                "language-server args must be a literal array in a variable statement",
            );
        }
        let args_open_abs = args_idx + 2;
        let Some(args_close) = find_matching(fn_body, args_open_abs, "[", "]") else {
            return fail_report(
                report,
                server_file,
                "language-server args must be a literal array in a variable statement",
            );
        };
        if args_close != args_open_abs + init_tokens.len() - 1 {
            return fail_report(
                report,
                server_file,
                "language-server args must be a literal array in a variable statement",
            );
        }
        report.literal_args_array = true;

        // Find single top-level `return new Promise((...) => { ... })` statement
        let mut returns = Vec::new();
        for (offset, stmt) in split_top_level_statements_with_offsets(fn_body) {
            if !stmt.is_empty() && stmt[0].is_ident("return") {
                returns.push((offset, stmt));
            }
        }
        if returns.len() != 1 {
            return fail_report(
                report,
                server_file,
                &format!("expected exactly one returned startup Promise, found {}", returns.len()),
            );
        }
        let (ret_offset, ret_stmt) = returns[0];
        if ret_stmt.len() < 6
            || !ret_stmt[1].is_ident("new")
            || !ret_stmt[2].is_ident("Promise")
            || !ret_stmt[3].is_punct("(")
        {
            return fail_report(
                report,
                server_file,
                "args must be declared directly in the returned startup Promise",
            );
        }
        let Some(p_close) = find_matching(ret_stmt, 3, "(", ")") else {
            return fail_report(
                report,
                server_file,
                "args must be declared directly in the returned startup Promise",
            );
        };
        let exec = &ret_stmt[4..p_close];
        let exec_fn_start = if exec.first().is_some_and(|t| t.is_ident("async"))
            && exec.get(1).is_some_and(|t| t.is_ident("function"))
        {
            Some(1)
        } else if exec.first().is_some_and(|t| t.is_ident("function")) {
            Some(0)
        } else {
            None
        };
        let exec_brace_rel = if let Some(fs) = exec_fn_start {
            exec[fs..]
                .iter()
                .position(|t| t.is_punct("("))
                .map(|p| fs + p)
                .and_then(|lp| find_matching(exec, lp, "(", ")"))
                .map(|rp| rp + 1)
                .filter(|&b| b < exec.len() && exec[b].is_punct("{"))
        } else {
            let mut d = 0usize;
            let mut arrow_pos = None;
            for (idx, t) in exec.iter().enumerate() {
                if t.is_punct("(") || t.is_punct("[") || t.is_punct("{") {
                    d += 1;
                } else if t.is_punct(")") || t.is_punct("]") || t.is_punct("}") {
                    d = d.saturating_sub(1);
                } else if t.is_punct("=>") && d == 0 {
                    arrow_pos = Some(idx);
                    break;
                }
            }
            arrow_pos
                .map(|a| a + 1)
                .filter(|&b| b < exec.len() && exec[b].is_punct("{"))
        };
        let Some(exec_brace_rel) = exec_brace_rel else {
            return fail_report(
                report,
                server_file,
                "args must be declared directly in the returned startup Promise",
            );
        };
        let Some(exec_close_rel) = find_matching(exec, exec_brace_rel, "{", "}") else {
            return fail_report(
                report,
                server_file,
                "args must be declared directly in the returned startup Promise",
            );
        };
        let exec_body_start = ret_offset + 4 + exec_brace_rel + 1;
        let exec_body_end = ret_offset + 4 + exec_close_rel;
        if args_idx < exec_body_start || args_idx >= exec_body_end {
            return fail_report(
                report,
                server_file,
                "args must be declared directly in the returned startup Promise",
            );
        }
        // Ensure args declaration is a direct statement of executor body (not nested inside block)
        let exec_body_tokens = &fn_body[exec_body_start..exec_body_end];
        let direct_in_exec = {
            let mut d = 0usize;
            let rel_args = args_idx - exec_body_start;
            for tok in &exec_body_tokens[..rel_args] {
                if tok.is_punct("{") || tok.is_punct("(") || tok.is_punct("[") {
                    d += 1;
                } else if tok.is_punct("}") || tok.is_punct(")") || tok.is_punct("]") {
                    d = d.saturating_sub(1);
                }
            }
            d == 0
        };
        if !direct_in_exec {
            return fail_report(
                report,
                server_file,
                "args must be declared directly in the returned startup Promise",
            );
        }

        let elements = split_top_level_elements(&fn_body[args_open_abs + 1..args_close]);
        let spread_indices: Vec<usize> = elements
            .iter()
            .enumerate()
            .filter_map(|(idx, el)| if !el.is_empty() && el[0].is_punct("...") { Some(idx) } else { None })
            .collect();

        if !spread_indices.is_empty() {
            report.base_ls_args = true;
            if spread_indices.len() != 1 || spread_indices[0] != 0 || !has_options {
                return fail_report(
                    report,
                    server_file,
                    "spread arguments are not a recognized startup layout",
                );
            }
            // Must be `...(0, <ident>.baseLsArgs)({ ... })` (single pair of parens matching TS AST)
            let sp = elements[0];
            let valid_spread = sp.len() >= 11
                && sp[0].is_punct("...")
                && sp[1].is_punct("(")
                && sp[2].is_zero_num()
                && sp[3].is_punct(",")
                && sp[4].as_ident().is_some()
                && sp[5].is_punct(".")
                && sp[6].is_ident("baseLsArgs")
                && sp[7].is_punct(")")
                && sp[8].is_punct("(")
                && sp[9].is_punct("{");
            if !valid_spread {
                return fail_report(
                    report,
                    server_file,
                    "spread must call the imported baseLsArgs helper",
                );
            }
            let obj_close = find_matching(sp, 9, "{", "}");
            let call_close = find_matching(sp, 8, "(", ")");
            if obj_close.is_none() || call_close != obj_close.map(|c| c + 1) || call_close != Some(sp.len() - 1) {
                return fail_report(
                    report,
                    server_file,
                    "spread must call the imported baseLsArgs helper",
                );
            }
            let import_ident = sp[4].as_ident().unwrap();
            let defaults_file = "dist/lsDefaults.js";
            let Some(defaults_src) = files.get(defaults_file).map(String::as_str) else {
                return fail_report(report, defaults_file, "cannot read required runtime file");
            };
            if defaults_src.contains(MARKER) {
                return fail_report(
                    report,
                    defaults_file,
                    "already patched; use the verified original archive for this version",
                );
            }
            let defaults_tokens = match tokenize(defaults_file, defaults_src) {
                Ok(t) => t,
                Err((f, msg)) => return fail_report(report, &f, &msg),
            };
            if let Err((f, msg)) = check_vendor_conflicts(defaults_file, &defaults_tokens) {
                return fail_report(report, &f, &msg);
            }
            let (has_http_spread, has_csrf_spread) =
                match validate_shared_ls_defaults(&defaults_tokens, import_ident, server_tokens) {
                    Ok(v) => v,
                    Err((f, msg)) => return fail_report(report, &f, &msg),
                };
            for flag in [API_SERVER_URL_FLAG, CLOUD_CODE_ENDPOINT_FLAG, INFERENCE_URL_FLAG] {
                if fn_body.iter().any(|t| t.as_str_lit() == Some(flag)) {
                    return fail_report(
                        report,
                        server_file,
                        &format!("{flag} must not override the shared base args"),
                    );
                }
            }
            populate_token_anchors(&mut report, server_tokens, Some(&defaults_tokens));
            report.api_server_url = true;
            report.cloud_code_endpoint = true;
            report.ok = true;
            report.mode = Some(validate_mode(true, has_http_spread, has_csrf_spread).to_string());
            return report;
        }

        // Inline endpoints mode
        for flag in [API_SERVER_URL_FLAG, CLOUD_CODE_ENDPOINT_FLAG] {
            let count = fn_body.iter().filter(|t| t.as_str_lit() == Some(flag)).count();
            if count != 1 {
                return fail_report(
                    report,
                    server_file,
                    &format!("expected exactly one {flag}, found {count}"),
                );
            }
            let Some(pos) = elements
                .iter()
                .position(|el| el.len() == 1 && el[0].as_str_lit() == Some(flag))
            else {
                return fail_report(
                    report,
                    server_file,
                    &format!("{flag} must occur in the startup args array"),
                );
            };
            let Some(val) = elements.get(pos + 1) else {
                return fail_report(
                    report,
                    server_file,
                    &format!("{flag} must have a literal HTTPS vendor endpoint"),
                );
            };
            if val.len() != 1 || !val[0].as_str_lit().is_some_and(|s| s.starts_with("https://")) {
                return fail_report(
                    report,
                    server_file,
                    &format!("{flag} must have a literal HTTPS vendor endpoint"),
                );
            }
            if flag == API_SERVER_URL_FLAG {
                report.api_server_url = true;
            } else {
                report.cloud_code_endpoint = true;
            }
        }
        let inf_count = fn_body.iter().filter(|t| t.as_str_lit() == Some(INFERENCE_URL_FLAG)).count();
        if inf_count > 1 {
            return fail_report(
                report,
                server_file,
                &format!("expected exactly one {INFERENCE_URL_FLAG}, found {inf_count}"),
            );
        }
        if inf_count == 1 {
            let Some(pos) = elements
                .iter()
                .position(|el| el.len() == 1 && el[0].as_str_lit() == Some(INFERENCE_URL_FLAG))
            else {
                return fail_report(
                    report,
                    server_file,
                    &format!("{INFERENCE_URL_FLAG} must occur in the startup args array"),
                );
            };
            let Some(val) = elements.get(pos + 1) else {
                return fail_report(
                    report,
                    server_file,
                    &format!("{INFERENCE_URL_FLAG} must have a literal HTTPS vendor endpoint"),
                );
            };
            if val.len() != 1 || !val[0].as_str_lit().is_some_and(|s| s.starts_with("https://")) {
                return fail_report(
                    report,
                    server_file,
                    &format!("{INFERENCE_URL_FLAG} must have a literal HTTPS vendor endpoint"),
                );
            }
        }

        populate_token_anchors(&mut report, server_tokens, None);
        report.ok = true;
        report.mode = Some(validate_mode(false, false, false).to_string());
        report
    }
}

#[cfg(feature = "ast-oxc")]
mod oxc_engine {
    use std::collections::{BTreeMap, BTreeSet};

    use oxc_allocator::Allocator;
    use oxc_ast::ast::{
        Argument, ArrayExpressionElement, AssignmentOperator, AssignmentTarget, BinaryOperator,
        BindingPattern, CallExpression, Expression, Function, FunctionBody, MethodDefinitionKind,
        Program, Statement, UnaryOperator, VariableDeclarationKind, VariableDeclarator,
    };
    use oxc_ast_visit::{Visit, walk};
    use oxc_parser::{ParseOptions, Parser};
    use oxc_span::{GetSpan, SourceType};

    use super::{
        ADDON_PRELOAD_FILES, API_SERVER_URL_CONST, API_SERVER_URL_FLAG, AnchorReport,
        CLOUD_CODE_ENDPOINT_CONST, CLOUD_CODE_ENDPOINT_FLAG, INFERENCE_URL_FLAG, LOCAL_URL,
        MARKER, REQUIRED_VENDOR_FILES, fail_report, is_conflicting_require, populate_text_hints,
        validate_mode,
    };

    fn parse_program<'a>(
        allocator: &'a Allocator,
        file: &str,
        source: &'a str,
    ) -> Result<Program<'a>, (String, String)> {
        if source.contains(MARKER) {
            return Err((
                file.to_string(),
                "already patched; use the verified original archive for this version".to_string(),
            ));
        }
        let ret = Parser::new(allocator, source, SourceType::script())
            .with_options(ParseOptions {
                parse_regular_expression: true,
                ..ParseOptions::default()
            })
            .parse();
        if !ret.diagnostics.is_empty() {
            let msg = ret
                .diagnostics
                .first()
                .map(|d| d.to_string())
                .unwrap_or_else(|| "syntax error".to_string());
            return Err((file.to_string(), format!("invalid JavaScript ({msg})")));
        }
        let mut early = EarlyErrorVisitor::new(has_use_strict(&ret.program.directives));
        early.visit_program(&ret.program);
        if let Some(msg) = early.error {
            return Err((file.to_string(), format!("invalid JavaScript ({msg})")));
        }
        Ok(ret.program)
    }

    fn has_use_strict(directives: &[oxc_ast::ast::Directive<'_>]) -> bool {
        directives.iter().any(|d| d.directive.as_str() == "use strict")
    }

    fn collect_binding_names(pattern: &BindingPattern<'_>, out: &mut Vec<String>) {
        match pattern {
            BindingPattern::BindingIdentifier(id) => out.push(id.name.as_str().to_string()),
            BindingPattern::ObjectPattern(obj) => {
                for prop in &obj.properties {
                    collect_binding_names(&prop.value, out);
                }
                if let Some(rest) = &obj.rest {
                    collect_binding_names(&rest.argument, out);
                }
            }
            BindingPattern::ArrayPattern(arr) => {
                for elem in arr.elements.iter().flatten() {
                    collect_binding_names(elem, out);
                }
                if let Some(rest) = &arr.rest {
                    collect_binding_names(&rest.argument, out);
                }
            }
            BindingPattern::AssignmentPattern(ap) => collect_binding_names(&ap.left, out),
        }
    }

    struct BlockCtx {
        lex_names: BTreeSet<String>,
        fn_names: BTreeSet<String>,
        var_names: BTreeSet<String>,
    }

    impl BlockCtx {
        fn new() -> Self {
            Self {
                lex_names: BTreeSet::new(),
                fn_names: BTreeSet::new(),
                var_names: BTreeSet::new(),
            }
        }
    }

    struct FnCtx {
        strict: bool,
        loop_depth: usize,
        switch_depth: usize,
        labels: Vec<(String, bool)>,
        blocks: Vec<BlockCtx>,
        allow_super_call: bool,
        allow_super_prop: bool,
    }

    struct EarlyErrorVisitor {
        error: Option<String>,
        fns: Vec<FnCtx>,
        class_extends_stack: Vec<bool>,
    }

    impl EarlyErrorVisitor {
        fn new(strict: bool) -> Self {
            Self {
                error: None,
                fns: vec![FnCtx {
                    strict,
                    loop_depth: 0,
                    switch_depth: 0,
                    labels: Vec::new(),
                    blocks: vec![BlockCtx::new()],
                    allow_super_call: false,
                    allow_super_prop: false,
                }],
                class_extends_stack: Vec::new(),
            }
        }

        fn set_err(&mut self, msg: String) {
            if self.error.is_none() {
                self.error = Some(msg);
            }
        }

        fn current_fn(&mut self) -> &mut FnCtx {
            self.fns.last_mut().expect("function context stack non-empty")
        }

        fn is_strict(&self) -> bool {
            self.fns.last().is_some_and(|f| f.strict)
        }

        fn declare_lex(&mut self, name: &str, is_fn_decl: bool) {
            let strict = self.is_strict();
            let block = self.current_fn().blocks.last_mut().expect("block stack non-empty");
            if is_fn_decl {
                if block.lex_names.contains(name) || (strict && block.fn_names.contains(name)) {
                    let msg = format!("Identifier '{name}' has already been declared");
                    self.set_err(msg);
                    return;
                }
                if strict && block.var_names.contains(name) {
                    let msg = format!("Identifier '{name}' has already been declared");
                    self.set_err(msg);
                    return;
                }
                block.fn_names.insert(name.to_string());
                return;
            }
            if block.lex_names.contains(name)
                || block.fn_names.contains(name)
                || block.var_names.contains(name)
            {
                let msg = format!("Identifier '{name}' has already been declared");
                self.set_err(msg);
                return;
            }
            block.lex_names.insert(name.to_string());
        }

        fn declare_var(&mut self, name: &str) {
            let strict = self.is_strict();
            let block = self.current_fn().blocks.last_mut().expect("block stack non-empty");
            if block.lex_names.contains(name) || (strict && block.fn_names.contains(name)) {
                let msg = format!("Identifier '{name}' has already been declared");
                self.set_err(msg);
                return;
            }
            block.var_names.insert(name.to_string());
        }

        fn push_block(&mut self) {
            self.current_fn().blocks.push(BlockCtx::new());
        }

        fn pop_block(&mut self) {
            let popped = self.current_fn().blocks.pop().expect("balanced blocks");
            let is_fn_root = self.current_fn().blocks.len() == 1;
            let strict = self.is_strict();
            let parent = self.current_fn().blocks.last_mut().expect("parent block");
            for v in popped.var_names {
                if parent.lex_names.contains(&v) || (strict && is_fn_root && parent.fn_names.contains(&v)) {
                    let msg = format!("Identifier '{v}' has already been declared");
                    self.set_err(msg);
                    return;
                }
                parent.var_names.insert(v);
            }
        }
    }

    impl<'a> Visit<'a> for EarlyErrorVisitor {
        fn visit_with_statement(&mut self, stmt: &oxc_ast::ast::WithStatement<'a>) {
            if self.is_strict() {
                self.set_err("Strict mode code may not include a with statement".to_string());
                return;
            }
            walk::walk_with_statement(self, stmt);
        }

        fn visit_numeric_literal(&mut self, lit: &oxc_ast::ast::NumericLiteral<'a>) {
            if self.is_strict()
                && let Some(raw) = lit.raw.as_deref()
                && raw.len() > 1
                && raw.starts_with('0')
                && raw.as_bytes()[1].is_ascii_digit()
            {
                self.set_err("Octal literals are not allowed in strict mode".to_string());
            }
        }

        fn visit_super(&mut self, _s: &oxc_ast::ast::Super) {
            let ok = self
                .fns
                .last()
                .is_some_and(|f| f.allow_super_call || f.allow_super_prop);
            if !ok {
                self.set_err("'super' keyword unexpected here".to_string());
            }
        }

        fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
            if self.error.is_some() {
                return;
            }
            if matches!(&call.callee, Expression::Super(_)) {
                let ok = self.fns.last().is_some_and(|f| f.allow_super_call);
                if !ok {
                    self.set_err("'super' keyword unexpected here".to_string());
                    return;
                }
            }
            walk::walk_call_expression(self, call);
        }

        fn visit_variable_declaration(&mut self, decl: &oxc_ast::ast::VariableDeclaration<'a>) {
            if self.error.is_some() {
                return;
            }
            let mut names = Vec::new();
            for d in &decl.declarations {
                collect_binding_names(&d.id, &mut names);
            }
            for name in names {
                match decl.kind {
                    VariableDeclarationKind::Var => self.declare_var(&name),
                    VariableDeclarationKind::Let | VariableDeclarationKind::Const => {
                        self.declare_lex(&name, false);
                    }
                    _ => {}
                }
            }
            walk::walk_variable_declaration(self, decl);
        }

        fn visit_class(&mut self, class: &oxc_ast::ast::Class<'a>) {
            if self.error.is_some() {
                return;
            }
            if class.r#type == oxc_ast::ast::ClassType::ClassDeclaration
                && let Some(id) = &class.id
            {
                self.declare_lex(id.name.as_str(), false);
            }
            self.class_extends_stack.push(class.heritage.is_some());
            let prev_strict = self.is_strict();
            if let Some(f) = self.fns.last_mut() {
                f.strict = true;
            }
            walk::walk_class(self, class);
            if let Some(f) = self.fns.last_mut() {
                f.strict = prev_strict;
            }
            self.class_extends_stack.pop();
        }

        fn visit_method_definition(&mut self, def: &oxc_ast::ast::MethodDefinition<'a>) {
            if self.error.is_some() {
                return;
            }
            let is_derived_ctor = def.kind == MethodDefinitionKind::Constructor
                && !def.r#static
                && self.class_extends_stack.last().copied().unwrap_or(false);
            let strict = true;
            let mut param_names = BTreeSet::new();
            let mut names = Vec::new();
            for p in &def.value.params.items {
                names.clear();
                collect_binding_names(&p.pattern, &mut names);
                for n in &names {
                    if !param_names.insert(n.clone()) {
                        self.set_err("Duplicate parameter name not allowed in this context".to_string());
                        return;
                    }
                }
            }
            self.fns.push(FnCtx {
                strict,
                loop_depth: 0,
                switch_depth: 0,
                labels: Vec::new(),
                blocks: vec![BlockCtx::new()],
                allow_super_call: is_derived_ctor,
                allow_super_prop: true,
            });
            if let Some(body) = &def.value.body {
                walk::walk_function_body(self, body);
            }
            self.fns.pop();
        }

        fn visit_object_property(&mut self, prop: &oxc_ast::ast::ObjectProperty<'a>) {
            if self.error.is_some() {
                return;
            }
            if prop.method
                && let Expression::FunctionExpression(func) = &prop.value
            {
                let strict = self.is_strict()
                    || func.body.as_ref().is_some_and(|b| has_use_strict(&b.directives));
                if strict {
                    let mut seen = BTreeSet::new();
                    let mut names = Vec::new();
                    for p in &func.params.items {
                        names.clear();
                        collect_binding_names(&p.pattern, &mut names);
                        for n in &names {
                            if !seen.insert(n.clone()) {
                                self.set_err("Duplicate parameter name not allowed in this context".to_string());
                                return;
                            }
                        }
                    }
                }
                self.fns.push(FnCtx {
                    strict,
                    loop_depth: 0,
                    switch_depth: 0,
                    labels: Vec::new(),
                    blocks: vec![BlockCtx::new()],
                    allow_super_call: false,
                    allow_super_prop: true,
                });
                if let Some(body) = &func.body {
                    walk::walk_function_body(self, body);
                }
                self.fns.pop();
                return;
            }
            walk::walk_object_property(self, prop);
        }

        fn visit_function(&mut self, func: &Function<'a>, flags: oxc_syntax::scope::ScopeFlags) {
            if self.error.is_some() {
                return;
            }
            if func.r#type == oxc_ast::ast::FunctionType::FunctionDeclaration
                && let Some(id) = &func.id
            {
                self.declare_lex(id.name.as_str(), true);
            }
            let strict = self.is_strict()
                || func.body.as_ref().is_some_and(|b| has_use_strict(&b.directives));
            if strict {
                let mut seen = BTreeSet::new();
                let mut names = Vec::new();
                for p in &func.params.items {
                    names.clear();
                    collect_binding_names(&p.pattern, &mut names);
                    for n in &names {
                        if !seen.insert(n.clone()) {
                            self.set_err("Duplicate parameter name not allowed in this context".to_string());
                            return;
                        }
                    }
                }
            }
            self.fns.push(FnCtx {
                strict,
                loop_depth: 0,
                switch_depth: 0,
                labels: Vec::new(),
                blocks: vec![BlockCtx::new()],
                allow_super_call: false,
                allow_super_prop: false,
            });
            walk::walk_function(self, func, flags);
            self.fns.pop();
        }

        fn visit_arrow_function_expression(
            &mut self,
            expr: &oxc_ast::ast::ArrowFunctionExpression<'a>,
        ) {
            if self.error.is_some() {
                return;
            }
            let prev_super_call = self.fns.last().is_some_and(|f| f.allow_super_call);
            let prev_super_prop = self.fns.last().is_some_and(|f| f.allow_super_prop);
            let body_strict = match &expr.body {
                oxc_ast::ast::ArrowFunctionBody::FunctionBody(b) => has_use_strict(&b.directives),
                _ => false,
            };
            let strict = self.is_strict() || body_strict;
            let mut seen = BTreeSet::new();
            let mut names = Vec::new();
            for p in &expr.params.items {
                names.clear();
                collect_binding_names(&p.pattern, &mut names);
                for n in &names {
                    if !seen.insert(n.clone()) {
                        self.set_err("Duplicate parameter name not allowed in this context".to_string());
                        return;
                    }
                }
            }
            self.fns.push(FnCtx {
                strict,
                loop_depth: 0,
                switch_depth: 0,
                labels: Vec::new(),
                blocks: vec![BlockCtx::new()],
                allow_super_call: prev_super_call,
                allow_super_prop: prev_super_prop,
            });
            walk::walk_arrow_function_expression(self, expr);
            self.fns.pop();
        }

        fn visit_block_statement(&mut self, block: &oxc_ast::ast::BlockStatement<'a>) {
            if self.error.is_some() {
                return;
            }
            self.push_block();
            walk::walk_block_statement(self, block);
            self.pop_block();
        }

        fn visit_labeled_statement(&mut self, stmt: &oxc_ast::ast::LabeledStatement<'a>) {
            if self.error.is_some() {
                return;
            }
            let label = stmt.label.name.as_str().to_string();
            let is_loop = matches!(
                stmt.body,
                Statement::ForStatement(_)
                    | Statement::ForInStatement(_)
                    | Statement::ForOfStatement(_)
                    | Statement::WhileStatement(_)
                    | Statement::DoWhileStatement(_)
            );
            self.current_fn().labels.push((label, is_loop));
            walk::walk_labeled_statement(self, stmt);
            self.current_fn().labels.pop();
        }

        fn visit_for_statement(&mut self, stmt: &oxc_ast::ast::ForStatement<'a>) {
            if self.error.is_some() {
                return;
            }
            self.push_block();
            self.current_fn().loop_depth += 1;
            walk::walk_for_statement(self, stmt);
            self.current_fn().loop_depth -= 1;
            self.pop_block();
        }

        fn visit_for_in_statement(&mut self, stmt: &oxc_ast::ast::ForInStatement<'a>) {
            if self.error.is_some() {
                return;
            }
            self.push_block();
            self.current_fn().loop_depth += 1;
            walk::walk_for_in_statement(self, stmt);
            self.current_fn().loop_depth -= 1;
            self.pop_block();
        }

        fn visit_for_of_statement(&mut self, stmt: &oxc_ast::ast::ForOfStatement<'a>) {
            if self.error.is_some() {
                return;
            }
            self.push_block();
            self.current_fn().loop_depth += 1;
            walk::walk_for_of_statement(self, stmt);
            self.current_fn().loop_depth -= 1;
            self.pop_block();
        }

        fn visit_while_statement(&mut self, stmt: &oxc_ast::ast::WhileStatement<'a>) {
            if self.error.is_some() {
                return;
            }
            self.current_fn().loop_depth += 1;
            walk::walk_while_statement(self, stmt);
            self.current_fn().loop_depth -= 1;
        }

        fn visit_do_while_statement(&mut self, stmt: &oxc_ast::ast::DoWhileStatement<'a>) {
            if self.error.is_some() {
                return;
            }
            self.current_fn().loop_depth += 1;
            walk::walk_do_while_statement(self, stmt);
            self.current_fn().loop_depth -= 1;
        }

        fn visit_switch_statement(&mut self, stmt: &oxc_ast::ast::SwitchStatement<'a>) {
            if self.error.is_some() {
                return;
            }
            self.push_block();
            self.current_fn().switch_depth += 1;
            walk::walk_switch_statement(self, stmt);
            self.current_fn().switch_depth -= 1;
            self.pop_block();
        }

        fn visit_break_statement(&mut self, stmt: &oxc_ast::ast::BreakStatement<'a>) {
            if self.error.is_some() {
                return;
            }
            let f = self.fns.last().expect("fn ctx");
            if let Some(lbl) = &stmt.label {
                let name = lbl.name.as_str();
                if !f.labels.iter().any(|(l, _)| l == name) {
                    self.set_err(format!("Undefined label '{name}'"));
                }
            } else if f.loop_depth == 0 && f.switch_depth == 0 {
                self.set_err("Illegal break statement".to_string());
            }
        }

        fn visit_continue_statement(&mut self, stmt: &oxc_ast::ast::ContinueStatement<'a>) {
            if self.error.is_some() {
                return;
            }
            let f = self.fns.last().expect("fn ctx");
            if let Some(lbl) = &stmt.label {
                let name = lbl.name.as_str();
                if !f.labels.iter().any(|(l, is_loop)| l == name && *is_loop) {
                    self.set_err(format!("Undefined label '{name}'"));
                }
            } else if f.loop_depth == 0 {
                self.set_err("Illegal continue statement: no surrounding iteration statement".to_string());
            }
        }
    }

    struct AnchorHintVisitor {
        http_server_port: bool,
        https_server_port: bool,
        csrf_token: bool,
    }

    impl AnchorHintVisitor {
        fn check_name(&mut self, name: &str) {
            match name {
                "httpServerPort" | "--http_server_port" => self.http_server_port = true,
                "httpsServerPort" | "--https_server_port" => self.https_server_port = true,
                "csrfToken" | "--csrf_token" => self.csrf_token = true,
                _ => {}
            }
        }
    }

    impl<'a> Visit<'a> for AnchorHintVisitor {
        fn visit_identifier_name(&mut self, id: &oxc_ast::ast::IdentifierName<'a>) {
            self.check_name(id.name.as_str());
        }
        fn visit_identifier_reference(&mut self, id: &oxc_ast::ast::IdentifierReference<'a>) {
            self.check_name(id.name.as_str());
        }
        fn visit_string_literal(&mut self, lit: &oxc_ast::ast::StringLiteral<'a>) {
            if let Some(s) = lit.value.as_str() {
                self.check_name(s);
            }
        }
    }

    fn populate_ast_anchors(
        report: &mut AnchorReport,
        server_program: &Program<'_>,
        defaults_program: Option<&Program<'_>>,
    ) {
        let mut v = AnchorHintVisitor {
            http_server_port: false,
            https_server_port: false,
            csrf_token: false,
        };
        v.visit_program(server_program);
        if let Some(dp) = defaults_program {
            v.visit_program(dp);
        }
        report.http_server_port = v.http_server_port;
        report.https_server_port = v.https_server_port;
        report.csrf_token = v.csrf_token;
    }

    struct VendorConflictVisitor {
        error: Option<String>,
    }

    impl<'a> Visit<'a> for VendorConflictVisitor {
        fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
            if self.error.is_some() {
                return;
            }
            if let Expression::Identifier(id) = &call.callee
                && id.name.as_str() == "require"
                && let Some(Argument::StringLiteral(lit)) = call.arguments.first()
                && lit.value.as_str().is_some_and(is_conflicting_require)
            {
                self.error =
                    Some("found an existing model proxy patch instead of a clean vendor runtime".to_string());
                return;
            }
            let method = match &call.callee {
                Expression::StaticMemberExpression(m) => Some(m.property.name.as_str()),
                Expression::ComputedMemberExpression(m) => match &m.expression {
                    Expression::StringLiteral(s) => s.value.as_str(),
                    _ => None,
                },
                _ => None,
            };
            if method == Some("onBeforeRequest") {
                self.error = Some(
                    "an existing onBeforeRequest listener would conflict with the model proxy interceptor"
                        .to_string(),
                );
                return;
            }
            walk::walk_call_expression(self, call);
        }
    }

    struct AddonPreloadVisitor {
        error: Option<String>,
    }

    impl<'a> Visit<'a> for AddonPreloadVisitor {
        fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
            if self.error.is_some() {
                return;
            }
            if let Expression::Identifier(id) = &call.callee
                && id.name.as_str() == "require"
            {
                let valid = call.arguments.len() == 1
                    && matches!(
                        call.arguments.first(),
                        Some(Argument::StringLiteral(s)) if s.value.as_str() == Some("electron")
                    );
                if !valid {
                    self.error = Some("sandboxed custom preload may only require electron".to_string());
                    return;
                }
            }
            if let Expression::StaticMemberExpression(m) = &call.callee
                && m.property.name.as_str() == "exposeInMainWorld"
            {
                self.error = Some(
                    "custom preload must not redeclare vendor bridges or import other modules".to_string(),
                );
                return;
            }
            walk::walk_call_expression(self, call);
        }

        fn visit_import_expression(&mut self, _expr: &oxc_ast::ast::ImportExpression<'a>) {
            if self.error.is_none() {
                self.error = Some(
                    "custom preload must not redeclare vendor bridges or import other modules".to_string(),
                );
            }
        }
    }

    struct WhenReadyVisitor {
        count: usize,
        fn_depth: usize,
        nested_error: bool,
        receiver_error: bool,
        spans: Vec<oxc_span::Span>,
    }

    impl<'a> Visit<'a> for WhenReadyVisitor {
        fn visit_function(&mut self, func: &Function<'a>, flags: oxc_syntax::scope::ScopeFlags) {
            self.fn_depth += 1;
            walk::walk_function(self, func, flags);
            self.fn_depth -= 1;
        }

        fn visit_arrow_function_expression(
            &mut self,
            expr: &oxc_ast::ast::ArrowFunctionExpression<'a>,
        ) {
            self.fn_depth += 1;
            walk::walk_arrow_function_expression(self, expr);
            self.fn_depth -= 1;
        }

        fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
            if let Expression::StaticMemberExpression(m) = &call.callee
                && m.property.name.as_str() == "whenReady"
            {
                self.count += 1;
                self.spans.push(call.span);
                let is_app = matches!(
                    &m.object,
                    Expression::StaticMemberExpression(inner) if inner.property.name.as_str() == "app"
                );
                if !call.arguments.is_empty() || !is_app {
                    self.receiver_error = true;
                }
                if self.fn_depth > 0 {
                    self.nested_error = true;
                }
            }
            walk::walk_call_expression(self, call);
        }
    }

    fn check_main(program: &Program<'_>) -> Result<(), (String, String)> {
        let file = "dist/main.js";
        let mut visitor = WhenReadyVisitor {
            count: 0,
            fn_depth: 0,
            nested_error: false,
            receiver_error: false,
            spans: Vec::new(),
        };
        visitor.visit_program(program);
        if visitor.count != 1 {
            return Err((
                file.to_string(),
                format!("expected exactly one app.whenReady() startup hook, found {}", visitor.count),
            ));
        }
        if visitor.receiver_error {
            return Err((file.to_string(), "unrecognized app.whenReady() receiver".to_string()));
        }
        if visitor.nested_error {
            return Err((file.to_string(), "startup hook is nested inside a function".to_string()));
        }
        let target_span = visitor.spans[0];
        let in_top_expr_stmt = program.body.iter().any(|stmt| {
            matches!(stmt, Statement::ExpressionStatement(es)
                if es.span.start <= target_span.start && target_span.end <= es.span.end)
        });
        if !in_top_expr_stmt {
            return Err((file.to_string(), "startup hook must be a top-level expression".to_string()));
        }
        Ok(())
    }

    struct IdentCollector {
        target: &'static str,
        found: bool,
    }

    impl<'a> Visit<'a> for IdentCollector {
        fn visit_identifier_reference(&mut self, id: &oxc_ast::ast::IdentifierReference<'a>) {
            if id.name.as_str() == self.target {
                self.found = true;
            }
        }
        fn visit_binding_identifier(&mut self, id: &oxc_ast::ast::BindingIdentifier<'a>) {
            if id.name.as_str() == self.target {
                self.found = true;
            }
        }
    }

    struct StringLitCounter {
        target: &'static str,
        count: usize,
    }

    impl<'a> Visit<'a> for StringLitCounter {
        fn visit_string_literal(&mut self, lit: &oxc_ast::ast::StringLiteral<'a>) {
            if lit.value.as_str() == Some(self.target) {
                self.count += 1;
            }
        }
    }

    struct VarDeclCollector<'b> {
        name: &'b str,
        matches: Vec<oxc_span::Span>,
    }

    impl<'a, 'b> Visit<'a> for VarDeclCollector<'b> {
        fn visit_variable_declarator(&mut self, decl: &VariableDeclarator<'a>) {
            if let BindingPattern::BindingIdentifier(id) = &decl.id
                && id.name.as_str() == self.name
            {
                self.matches.push(decl.span);
            }
            walk::walk_variable_declarator(self, decl);
        }
    }

    struct FnDeclCollector<'b> {
        name: &'b str,
        count: usize,
    }

    impl<'a, 'b> Visit<'a> for FnDeclCollector<'b> {
        fn visit_function(&mut self, func: &Function<'a>, flags: oxc_syntax::scope::ScopeFlags) {
            if func.r#type == oxc_ast::ast::FunctionType::FunctionDeclaration
                && func.id.as_ref().is_some_and(|id| id.name.as_str() == self.name)
            {
                self.count += 1;
            }
            walk::walk_function(self, func, flags);
        }
    }

    struct ExportAssignInfo {
        start: u32,
        is_top_level: bool,
        is_string_literal: bool,
        string_value: Option<String>,
        ident_rhs: Option<String>,
        is_chained_void_zero: bool,
    }

    fn is_exports_prop(left: &AssignmentTarget<'_>, name: &str) -> bool {
        match left {
            AssignmentTarget::StaticMemberExpression(m) => {
                matches!(&m.object, Expression::Identifier(id) if id.name.as_str() == "exports")
                    && m.property.name.as_str() == name
            }
            _ => false,
        }
    }

    fn check_chained_void_zero(mut expr: &Expression<'_>) -> bool {
        loop {
            match expr {
                Expression::UnaryExpression(u) => {
                    return u.operator == UnaryOperator::Void
                        && matches!(&u.argument, Expression::NumericLiteral(n) if n.raw.as_deref() == Some("0") || n.value == 0.0);
                }
                Expression::AssignmentExpression(a) if a.operator == AssignmentOperator::Assign => {
                    expr = &a.right;
                }
                _ => return false,
            }
        }
    }

    struct ExportAssignCollector<'b> {
        prop: &'b str,
        top_expr_spans: Vec<oxc_span::Span>,
        assigns: Vec<ExportAssignInfo>,
    }

    impl<'a, 'b> Visit<'a> for ExportAssignCollector<'b> {
        fn visit_assignment_expression(&mut self, assign: &oxc_ast::ast::AssignmentExpression<'a>) {
            if assign.operator == AssignmentOperator::Assign && is_exports_prop(&assign.left, self.prop) {
                let is_top_level = self.top_expr_spans.contains(&assign.span);
                let (is_string_literal, string_value) = match &assign.right {
                    Expression::StringLiteral(s) => (true, s.value.as_str().map(str::to_string)),
                    _ => (false, None),
                };
                let ident_rhs = match &assign.right {
                    Expression::Identifier(id) => Some(id.name.as_str().to_string()),
                    _ => None,
                };
                self.assigns.push(ExportAssignInfo {
                    start: assign.span.start,
                    is_top_level,
                    is_string_literal,
                    string_value,
                    ident_rhs,
                    is_chained_void_zero: check_chained_void_zero(&assign.right),
                });
            }
            walk::walk_assignment_expression(self, assign);
        }
    }

    fn collect_export_assigns(program: &Program<'_>, prop: &str) -> Vec<ExportAssignInfo> {
        let top_expr_spans = program
            .body
            .iter()
            .filter_map(|s| match s {
                Statement::ExpressionStatement(es) => Some(es.expression.span()),
                _ => None,
            })
            .collect();
        let mut c = ExportAssignCollector {
            prop,
            top_expr_spans,
            assigns: Vec::new(),
        };
        c.visit_program(program);
        c.assigns
    }

    fn validate_shared_ls_defaults(
        server_program: &Program<'_>,
        defaults_program: &Program<'_>,
        import_ident: &str,
    ) -> Result<(bool, bool), (String, String)> {
        let server_file = "dist/languageServer.js";
        let file = "dist/lsDefaults.js";

        // Confirm single top-level binding `const|let|var <import_ident> = require('./lsDefaults')`
        let mut var_c = VarDeclCollector {
            name: import_ident,
            matches: Vec::new(),
        };
        var_c.visit_program(server_program);
        if var_c.matches.len() != 1 {
            return Err((
                server_file.to_string(),
                format!("expected exactly one lsDefaults import, found {}", var_c.matches.len()),
            ));
        }
        let import_span = var_c.matches[0];
        let valid_import = server_program.body.iter().any(|stmt| {
            let Statement::VariableDeclaration(decl) = stmt else {
                return false;
            };
            decl.declarations.iter().any(|d| {
                d.span == import_span
                    && d.init.as_ref().is_some_and(|init| {
                        let Expression::CallExpression(call) = init else {
                            return false;
                        };
                        matches!(&call.callee, Expression::Identifier(id) if id.name.as_str() == "require")
                            && call.arguments.len() == 1
                            && matches!(
                                call.arguments.first(),
                                Some(Argument::StringLiteral(s)) if s.value.as_str() == Some("./lsDefaults")
                            )
                    })
            })
        });
        if !valid_import {
            return Err((
                server_file.to_string(),
                "baseLsArgs must come from a top-level require of ./lsDefaults".to_string(),
            ));
        }

        // Single top-level non-async non-generator `function baseLsArgs(opts)`
        let mut fn_c = FnDeclCollector {
            name: "baseLsArgs",
            count: 0,
        };
        fn_c.visit_program(defaults_program);
        if fn_c.count != 1 {
            return Err((
                file.to_string(),
                format!("expected exactly one baseLsArgs function, found {}", fn_c.count),
            ));
        }
        let helper = defaults_program.body.iter().find_map(|stmt| match stmt {
            Statement::FunctionDeclaration(f)
                if f.id.as_ref().is_some_and(|id| id.name.as_str() == "baseLsArgs") =>
            {
                Some(f.as_ref())
            }
            _ => None,
        });
        let Some(helper) = helper else {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        };
        let helper_exports = collect_export_assigns(defaults_program, "baseLsArgs");
        if helper_exports.len() != 1 {
            return Err((
                file.to_string(),
                format!("expected exactly one baseLsArgs export, found {}", helper_exports.len()),
            ));
        }
        if !helper_exports[0].is_top_level || helper_exports[0].ident_rhs.as_deref() != Some("baseLsArgs") {
            return Err((file.to_string(), "baseLsArgs must export the inspected helper".to_string()));
        }
        if helper.generator
            || helper.r#async
            || helper.params.items.len() != 1
            || helper.params.rest.is_some()
            || helper.params.items[0].initializer.is_some()
        {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        }
        let BindingPattern::BindingIdentifier(opts_id) = &helper.params.items[0].pattern else {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        };
        let opts_name = opts_id.name.as_str();
        let Some(body) = helper.body.as_deref() else {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        };
        if body.statements.len() != 1 {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        }
        let Statement::ReturnStatement(ret) = &body.statements[0] else {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        };
        let Some(Expression::ArrayExpression(arr)) = ret.argument.as_ref() else {
            return Err((file.to_string(), "baseLsArgs must return a literal args array".to_string()));
        };

        let is_opts_prop = |expr: &Expression<'_>, prop: &str| {
            matches!(
                expr,
                Expression::StaticMemberExpression(m)
                    if matches!(&m.object, Expression::Identifier(id) if id.name.as_str() == opts_name)
                        && m.property.name.as_str() == prop
            )
        };

        let mut seen_spreads = BTreeSet::new();
        for elem in &arr.elements {
            let ArrayExpressionElement::SpreadElement(sp) = elem else {
                continue;
            };
            let Expression::ParenthesizedExpression(paren) = &sp.argument else {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            };
            let Expression::ConditionalExpression(cond) = &paren.expression else {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            };
            let Expression::BinaryExpression(bin) = &cond.test else {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            };
            let Expression::StaticMemberExpression(left_m) = &bin.left else {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            };
            if bin.operator != BinaryOperator::StrictInequality
                || !matches!(&bin.right, Expression::Identifier(id) if id.name.as_str() == "undefined")
                || !matches!(&left_m.object, Expression::Identifier(id) if id.name.as_str() == opts_name)
            {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            }
            let Expression::ArrayExpression(when_true) = &cond.consequent else {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            };
            let Expression::ArrayExpression(when_false) = &cond.alternate else {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            };
            if when_true.elements.len() != 2 || !when_false.elements.is_empty() {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            }
            let opt_name = left_m.property.name.as_str();
            if seen_spreads.contains(opt_name) {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            }
            let (Some(flag_expr), Some(val_expr)) = (
                when_true.elements[0].as_expression(),
                when_true.elements[1].as_expression(),
            ) else {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            };
            let flag_str = match flag_expr {
                Expression::StringLiteral(s) => s.value.as_str(),
                _ => return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string())),
            };
            let valid = match opt_name {
                "csrfToken" => flag_str == Some("--csrf_token") && is_opts_prop(val_expr, "csrfToken"),
                "httpServerPort" => {
                    flag_str == Some("--http_server_port")
                        && matches!(
                            val_expr,
                            Expression::CallExpression(c)
                                if matches!(&c.callee, Expression::Identifier(id) if id.name.as_str() == "String")
                                    && c.arguments.len() == 1
                                    && c.arguments[0].as_expression().is_some_and(|e| is_opts_prop(e, "httpServerPort"))
                        )
                }
                _ => false,
            };
            if !valid {
                return Err((file.to_string(), "unrecognized spread in baseLsArgs".to_string()));
            }
            seen_spreads.insert(opt_name.to_string());
        }

        // Check no inference endpoint inside baseLsArgs
        let mut inf_c = StringLitCounter {
            target: INFERENCE_URL_FLAG,
            count: 0,
        };
        inf_c.visit_function_body(body);
        if inf_c.count > 0 {
            return Err((
                file.to_string(),
                "inference endpoint in baseLsArgs is not a recognized layout".to_string(),
            ));
        }

        for (flag, constant) in [
            (API_SERVER_URL_FLAG, API_SERVER_URL_CONST),
            (CLOUD_CODE_ENDPOINT_FLAG, CLOUD_CODE_ENDPOINT_CONST),
        ] {
            let mut fc = StringLitCounter {
                target: flag,
                count: 0,
            };
            fc.visit_function_body(body);
            if fc.count != 1 {
                return Err((
                    file.to_string(),
                    format!("expected exactly one {flag}, found {}", fc.count),
                ));
            }
            let pos = arr.elements.iter().position(|el| {
                matches!(
                    el.as_expression(),
                    Some(Expression::StringLiteral(s)) if s.value.as_str() == Some(flag)
                )
            });
            let Some(pos) = pos else {
                return Err((file.to_string(), format!("{flag} must use its exported vendor endpoint")));
            };
            let val_ok = arr.elements.get(pos + 1).and_then(|e| e.as_expression()).is_some_and(|e| {
                matches!(
                    e,
                    Expression::StaticMemberExpression(m)
                        if matches!(&m.object, Expression::Identifier(id) if id.name.as_str() == "exports")
                            && m.property.name.as_str() == constant
                )
            });
            if !val_ok {
                return Err((file.to_string(), format!("{flag} must use its exported vendor endpoint")));
            }
            let assigns = collect_export_assigns(defaults_program, constant);
            let lits: Vec<_> = assigns.iter().filter(|a| a.is_string_literal).collect();
            if lits.len() != 1 {
                return Err((
                    file.to_string(),
                    format!("expected exactly one {constant} literal assignment, found {}", lits.len()),
                ));
            }
            let lit = lits[0];
            if !lit.is_top_level || !lit.string_value.as_deref().is_some_and(|s| s.starts_with("https://")) {
                return Err((
                    file.to_string(),
                    format!("{constant} must have a top-level literal HTTPS vendor endpoint"),
                ));
            }
            for other in assigns.iter().filter(|a| a.start != lit.start) {
                if !other.is_chained_void_zero || other.start > lit.start {
                    return Err((file.to_string(), format!("{constant} has an unrecognized reassignment")));
                }
            }
        }

        Ok((seen_spreads.contains("httpServerPort"), seen_spreads.contains("csrfToken")))
    }

    pub fn check_sources(files: &BTreeMap<String, String>) -> AnchorReport {
        let mut report = AnchorReport::default();
        populate_text_hints(&mut report, files);

        for req in REQUIRED_VENDOR_FILES {
            if !files.contains_key(req) {
                return fail_report(report, req, "cannot read required runtime file");
            }
        }

        let allocator = Allocator::default();
        let mut programs: BTreeMap<String, Program<'_>> = BTreeMap::new();
        let mut to_check: Vec<&str> = REQUIRED_VENDOR_FILES.to_vec();
        for addon in ADDON_PRELOAD_FILES {
            if files.contains_key(addon) {
                to_check.push(addon);
            }
        }

        for file in to_check {
            let src = files.get(file).map(String::as_str).unwrap_or("");
            let program = match parse_program(&allocator, file, src) {
                Ok(p) => p,
                Err((f, msg)) => return fail_report(report, &f, &msg),
            };
            if file.starts_with("dist/") {
                let mut cv = VendorConflictVisitor { error: None };
                cv.visit_program(&program);
                if let Some(err) = cv.error {
                    return fail_report(report, file, &err);
                }
            }
            if ADDON_PRELOAD_FILES.contains(&file) {
                let mut av = AddonPreloadVisitor { error: None };
                av.visit_program(&program);
                if let Some(err) = av.error {
                    return fail_report(report, file, &err);
                }
            }
            programs.insert(file.to_string(), program);
        }

        if let Err((f, msg)) = check_main(&programs["dist/main.js"]) {
            return fail_report(report, &f, &msg);
        }

        let server_file = "dist/languageServer.js";
        let server_program = &programs[server_file];
        let mut fn_c = FnDeclCollector {
            name: "startLanguageServer",
            count: 0,
        };
        fn_c.visit_program(server_program);
        report.start_language_server_count = fn_c.count;
        if fn_c.count != 1 {
            return fail_report(
                report,
                server_file,
                &format!("expected exactly one startLanguageServer function, found {}", fn_c.count),
            );
        }

        let Some(fn_decl) = server_program.body.iter().find_map(|stmt| match stmt {
            Statement::FunctionDeclaration(f)
                if f.id.as_ref().is_some_and(|id| id.name.as_str() == "startLanguageServer") =>
            {
                Some(f.as_ref())
            }
            _ => None,
        }) else {
            return fail_report(report, server_file, "unrecognized startLanguageServer signature");
        };
        if fn_decl.generator
            || fn_decl.params.items.len() != 3
            || fn_decl.params.rest.is_some()
            || fn_decl
                .params
                .items
                .iter()
                .any(|p| !matches!(&p.pattern, BindingPattern::BindingIdentifier(_)))
        {
            return fail_report(report, server_file, "unrecognized startLanguageServer signature");
        }
        let p2 = &fn_decl.params.items[2];
        let p2_name = match &p2.pattern {
            BindingPattern::BindingIdentifier(id) => id.name.as_str(),
            _ => "",
        };
        let has_options = p2_name == "options"
            && matches!(p2.initializer.as_deref(), Some(Expression::ObjectExpression(o)) if o.properties.is_empty());
        let legacy_headless = p2_name == "headless" && p2.initializer.is_none();
        if !has_options && !legacy_headless {
            return fail_report(
                report,
                server_file,
                "expected options = {} or legacy headless parameter",
            );
        }

        let mut local_url_c = IdentCollector {
            target: LOCAL_URL,
            found: false,
        };
        local_url_c.visit_program(server_program);
        if local_url_c.found {
            return fail_report(
                report,
                server_file,
                "reserved identifier __antigravityModelPatchUrl already exists",
            );
        }

        let Some(fn_body) = fn_decl.body.as_deref() else {
            return fail_report(report, server_file, "unrecognized startLanguageServer signature");
        };

        let mut args_c = VarDeclCollector {
            name: "args",
            matches: Vec::new(),
        };
        args_c.visit_function_body(fn_body);
        if args_c.matches.len() != 1 {
            return fail_report(
                report,
                server_file,
                &format!("expected exactly one language-server args declaration, found {}", args_c.matches.len()),
            );
        }
        let args_span = args_c.matches[0];

        // Single top-level return new Promise((...) => { ... })
        let returns: Vec<_> = fn_body
            .statements
            .iter()
            .filter_map(|s| match s {
                Statement::ReturnStatement(r) => Some(r),
                _ => None,
            })
            .collect();
        if returns.len() != 1 {
            return fail_report(
                report,
                server_file,
                &format!("expected exactly one returned startup Promise, found {}", returns.len()),
            );
        }
        let Some(Expression::NewExpression(new_expr)) = returns[0].argument.as_ref() else {
            return fail_report(
                report,
                server_file,
                "args must be declared directly in the returned startup Promise",
            );
        };
        let is_promise = matches!(&new_expr.callee, Expression::Identifier(id) if id.name.as_str() == "Promise")
            && new_expr.arguments.len() == 1;
        let exec_body: Option<&FunctionBody<'_>> = if is_promise {
            match new_expr.arguments[0].as_expression() {
                Some(Expression::ArrowFunctionExpression(a)) => match &a.body {
                    oxc_ast::ast::ArrowFunctionBody::FunctionBody(body) => Some(body.as_ref()),
                    _ => None,
                },
                Some(Expression::FunctionExpression(f)) => f.body.as_deref(),
                _ => None,
            }
        } else {
            None
        };
        let Some(exec_body) = exec_body else {
            return fail_report(
                report,
                server_file,
                "args must be declared directly in the returned startup Promise",
            );
        };

        let direct_args_decl = exec_body.statements.iter().find_map(|stmt| match stmt {
            Statement::VariableDeclaration(decl) => {
                decl.declarations.iter().find(|d| d.span == args_span)
            }
            _ => None,
        });
        let Some(args_decl) = direct_args_decl else {
            return fail_report(
                report,
                server_file,
                "args must be declared directly in the returned startup Promise",
            );
        };
        let Some(Expression::ArrayExpression(args_arr)) = args_decl.init.as_ref() else {
            return fail_report(
                report,
                server_file,
                "language-server args must be a literal array in a variable statement",
            );
        };
        report.literal_args_array = true;

        let spreads: Vec<(usize, &oxc_ast::ast::SpreadElement<'_>)> = args_arr
            .elements
            .iter()
            .enumerate()
            .filter_map(|(i, el)| match el {
                ArrayExpressionElement::SpreadElement(s) => Some((i, s.as_ref())),
                _ => None,
            })
            .collect();

        if !spreads.is_empty() {
            report.base_ls_args = true;
            if spreads.len() != 1 || spreads[0].0 != 0 || !has_options {
                return fail_report(
                    report,
                    server_file,
                    "spread arguments are not a recognized startup layout",
                );
            }
            let Expression::CallExpression(call) = &spreads[0].1.argument else {
                return fail_report(
                    report,
                    server_file,
                    "spread must call the imported baseLsArgs helper",
                );
            };
            let import_ident = (|| {
                let Expression::ParenthesizedExpression(paren) = &call.callee else {
                    return None;
                };
                let Expression::SequenceExpression(seq) = &paren.expression else {
                    return None;
                };
                if seq.expressions.len() != 2 {
                    return None;
                }
                let Expression::NumericLiteral(n) = &seq.expressions[0] else {
                    return None;
                };
                if n.raw.as_deref() != Some("0") && n.value != 0.0 {
                    return None;
                }
                let Expression::StaticMemberExpression(m) = &seq.expressions[1] else {
                    return None;
                };
                if m.property.name.as_str() != "baseLsArgs" {
                    return None;
                }
                let Expression::Identifier(id) = &m.object else {
                    return None;
                };
                if call.arguments.len() != 1
                    || !matches!(call.arguments[0].as_expression(), Some(Expression::ObjectExpression(_)))
                {
                    return None;
                }
                Some(id.name.as_str())
            })();
            let Some(import_ident) = import_ident else {
                return fail_report(
                    report,
                    server_file,
                    "spread must call the imported baseLsArgs helper",
                );
            };
            let defaults_file = "dist/lsDefaults.js";
            let Some(defaults_src) = files.get(defaults_file).map(String::as_str) else {
                return fail_report(report, defaults_file, "cannot read required runtime file");
            };
            let defaults_program = match parse_program(&allocator, defaults_file, defaults_src) {
                Ok(p) => p,
                Err((f, msg)) => return fail_report(report, &f, &msg),
            };
            let mut cv = VendorConflictVisitor { error: None };
            cv.visit_program(&defaults_program);
            if let Some(err) = cv.error {
                return fail_report(report, defaults_file, &err);
            }
            let (has_http_spread, has_csrf_spread) =
                match validate_shared_ls_defaults(server_program, &defaults_program, import_ident) {
                    Ok(v) => v,
                    Err((f, msg)) => return fail_report(report, &f, &msg),
                };
            for flag in [API_SERVER_URL_FLAG, CLOUD_CODE_ENDPOINT_FLAG, INFERENCE_URL_FLAG] {
                let mut fc = StringLitCounter {
                    target: flag,
                    count: 0,
                };
                fc.visit_function_body(fn_body);
                if fc.count > 0 {
                    return fail_report(
                        report,
                        server_file,
                        &format!("{flag} must not override the shared base args"),
                    );
                }
            }
            populate_ast_anchors(&mut report, server_program, Some(&defaults_program));
            report.api_server_url = true;
            report.cloud_code_endpoint = true;
            report.ok = true;
            report.mode = Some(validate_mode(true, has_http_spread, has_csrf_spread).to_string());
            return report;
        }

        // Inline endpoints mode
        for flag in [API_SERVER_URL_FLAG, CLOUD_CODE_ENDPOINT_FLAG] {
            let mut fc = StringLitCounter {
                target: flag,
                count: 0,
            };
            fc.visit_function_body(fn_body);
            if fc.count != 1 {
                return fail_report(
                    report,
                    server_file,
                    &format!("expected exactly one {flag}, found {}", fc.count),
                );
            }
            let Some(pos) = args_arr.elements.iter().position(|el| {
                matches!(
                    el.as_expression(),
                    Some(Expression::StringLiteral(s)) if s.value.as_str() == Some(flag)
                )
            }) else {
                return fail_report(
                    report,
                    server_file,
                    &format!("{flag} must occur in the startup args array"),
                );
            };
            let val_ok = args_arr
                .elements
                .get(pos + 1)
                .and_then(|e| e.as_expression())
                .is_some_and(|e| {
                    matches!(e, Expression::StringLiteral(s) if s.value.as_str().is_some_and(|v| v.starts_with("https://")))
                });
            if !val_ok {
                return fail_report(
                    report,
                    server_file,
                    &format!("{flag} must have a literal HTTPS vendor endpoint"),
                );
            }
            if flag == API_SERVER_URL_FLAG {
                report.api_server_url = true;
            } else {
                report.cloud_code_endpoint = true;
            }
        }
        let mut inf_c = StringLitCounter {
            target: INFERENCE_URL_FLAG,
            count: 0,
        };
        inf_c.visit_function_body(fn_body);
        if inf_c.count > 1 {
            return fail_report(
                report,
                server_file,
                &format!("expected exactly one {INFERENCE_URL_FLAG}, found {}", inf_c.count),
            );
        }
        if inf_c.count == 1 {
            let Some(pos) = args_arr.elements.iter().position(|el| {
                matches!(
                    el.as_expression(),
                    Some(Expression::StringLiteral(s)) if s.value.as_str() == Some(INFERENCE_URL_FLAG)
                )
            }) else {
                return fail_report(
                    report,
                    server_file,
                    &format!("{INFERENCE_URL_FLAG} must occur in the startup args array"),
                );
            };
            let val_ok = args_arr
                .elements
                .get(pos + 1)
                .and_then(|e| e.as_expression())
                .is_some_and(|e| {
                    matches!(e, Expression::StringLiteral(s) if s.value.as_str().is_some_and(|v| v.starts_with("https://")))
                });
            if !val_ok {
                return fail_report(
                    report,
                    server_file,
                    &format!("{INFERENCE_URL_FLAG} must have a literal HTTPS vendor endpoint"),
                );
            }
        }

        populate_ast_anchors(&mut report, server_program, None);
        report.ok = true;
        report.mode = Some(validate_mode(false, false, false).to_string());
        report
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn fixtures_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("research")
            .join("ast-fixtures")
    }

    #[test]
    fn matches_all_golden_ast_parity_fixtures() {
        let dir = fixtures_dir();
        let manifest_raw = fs::read_to_string(dir.join("manifest.json")).unwrap();
        let manifest: Value = serde_json::from_str(&manifest_raw).unwrap();
        let fixtures = manifest["fixtures"].as_array().unwrap();
        assert!(
            fixtures.len() >= 40,
            "expected expanded ADR-006 fixture suite, got {}",
            fixtures.len()
        );

        for item in fixtures {
            let file = item["file"].as_str().unwrap();
            let fixture_path = dir.join(file);
            let fixture_raw = fs::read_to_string(&fixture_path).unwrap();
            let fixture: Value = serde_json::from_str(&fixture_raw).unwrap();
            let expected = &fixture["expected"];
            let report = check_path(&fixture_path).unwrap();
            let actual_json = report.to_json();

            assert_eq!(
                report.ok,
                expected["ok"].as_bool().unwrap(),
                "ok mismatch for {file}: actual={actual_json} expected={expected}"
            );
            assert_eq!(
                report.code.as_deref(),
                expected.get("code").and_then(|v| v.as_str()),
                "code mismatch for {file}: actual={actual_json} expected={expected}"
            );
            assert_eq!(
                report.mode.as_deref(),
                expected.get("mode").and_then(|v| v.as_str()),
                "mode mismatch for {file}: actual={actual_json} expected={expected}"
            );
            if let Some(exp_anchors) = expected.get("anchors") {
                assert_eq!(
                    &actual_json["anchors"], exp_anchors,
                    "anchors mismatch for {file}"
                );
            }
        }
    }

    #[test]
    fn refuses_empty_and_missing_required_files() {
        let empty = BTreeMap::new();
        let rep = check_sources(&empty);
        assert!(!rep.ok);
        assert_eq!(rep.code.as_deref(), Some("UNSUPPORTED_RUNTIME"));
    }

    #[test]
    fn refuses_marker_in_preload_only() {
        let mut files = BTreeMap::new();
        files.insert(
            "dist/main.js".to_string(),
            "const electron_1 = require('electron');\nelectron_1.app.whenReady();\n".to_string(),
        );
        files.insert(
            "dist/preload.js".to_string(),
            format!("// clean\n{MARKER}\n"),
        );
        files.insert(
            "dist/languageServer.js".to_string(),
            "function startLanguageServer(port, csrf, options = {}) { return new Promise((r) => { const args = ['--api_server_url', 'https://a.example', '--cloud_code_endpoint', 'https://b.example']; r(args); }); }\n".to_string(),
        );
        let rep = check_sources(&files);
        assert!(!rep.ok);
        assert_eq!(rep.code.as_deref(), Some("UNSUPPORTED_RUNTIME"));
        assert!(rep.message.unwrap().contains("dist/preload.js"));
    }

    #[test]
    fn check_path_dir_scans_addon_preloads() {
        let dir = std::env::temp_dir().join(format!("agy-ast-addon-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("dist")).unwrap();
        fs::write(
            dir.join("dist/main.js"),
            "const electron_1 = require('electron');\nelectron_1.app.whenReady();\n",
        )
        .unwrap();
        fs::write(dir.join("dist/preload.js"), "// clean preload\n").unwrap();
        fs::write(
            dir.join("dist/languageServer.js"),
            "function startLanguageServer(port, csrf, options = {}) { return new Promise((r) => { const args = ['--api_server_url', 'https://a.example', '--cloud_code_endpoint', 'https://b.example']; r(args); }); }\n",
        )
        .unwrap();
        fs::write(
            dir.join("dist/customPreload.js"),
            "const fs = require('fs');\n",
        )
        .unwrap();
        let rep = check_path(&dir).unwrap();
        let _ = fs::remove_dir_all(&dir);
        assert!(!rep.ok);
        assert_eq!(rep.code.as_deref(), Some("UNSUPPORTED_RUNTIME"));
        assert!(
            rep.message
                .as_deref()
                .unwrap_or("")
                .contains("customPreload.js")
        );
    }
}
