//! The Rust port of `packages/gateway/src/workspace-context.ts` (net-faster helpers).

#![forbid(unsafe_code)]

fn get_mode() -> &'static str {
    let raw = std::env::var("WORKSPACE_CONTEXT_ENVELOPE").unwrap_or_default();
    if raw.is_empty() {
        return "strict";
    }
    match raw.to_lowercase().as_str() {
        "off" => "off",
        "loose" => "loose",
        _ => "strict",
    }
}

fn is_win_sep(b: u8) -> bool {
    b == b'/' || b == b'\\'
}

fn normalize_segments_sep(rest: &str, sep: char, is_abs: bool) -> String {
    let mut stack: Vec<&str> = Vec::new();
    for seg in rest.split(sep) {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            if stack.last().is_some_and(|&s| s != "..") {
                stack.pop();
            } else if !is_abs {
                stack.push("..");
            }
        } else {
            stack.push(seg);
        }
    }
    stack.join(if sep == '\\' { "\\" } else { "/" })
}

fn parse_win_prefix(path: &str) -> (String, usize, bool) {
    let bytes = path.as_bytes();
    let len = bytes.len();
    if len == 0 {
        return (String::new(), 0, false);
    }
    if len == 1 {
        return (
            String::new(),
            usize::from(is_win_sep(bytes[0])),
            is_win_sep(bytes[0]),
        );
    }
    if is_win_sep(bytes[0]) {
        if is_win_sep(bytes[1]) {
            let mut j = 2;
            while j < len && !is_win_sep(bytes[j]) {
                j += 1;
            }
            let host = &path[2..j];
            if j < len && !host.is_empty() {
                while j < len && is_win_sep(bytes[j]) {
                    j += 1;
                }
                let share_start = j;
                while j < len && !is_win_sep(bytes[j]) {
                    j += 1;
                }
                if share_start < len && j != share_start {
                    return (format!("\\\\{host}\\{}", &path[share_start..j]), j, true);
                }
            }
            return (String::new(), 0, true);
        }
        return (String::new(), 1, true);
    }
    if bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        let is_abs = len > 2 && is_win_sep(bytes[2]);
        return (path[0..2].to_string(), if is_abs { 3 } else { 2 }, is_abs);
    }
    (String::new(), 0, false)
}

fn resolve_drive_cwd(device: &str, cwd: &str) -> String {
    let drive = device.as_bytes()[0];
    if let Ok(v) = std::env::var(format!("={device}"))
        && v.len() >= 2
        && v.as_bytes()[0].eq_ignore_ascii_case(&drive)
        && v.as_bytes()[1] == b':'
    {
        return v;
    }
    if cwd.len() >= 2 && cwd.as_bytes()[0].eq_ignore_ascii_case(&drive) && cwd.as_bytes()[1] == b':'
    {
        cwd.to_string()
    } else {
        format!("{device}\\")
    }
}

fn win32_resolve_single(input: &str) -> Result<String, ()> {
    let mut resolved_device = String::new();
    let mut resolved_tail = String::new();
    let mut resolved_absolute = false;

    for pass in 0..2 {
        let candidate = if pass == 0 {
            input.to_string()
        } else {
            let cwd = std::env::current_dir()
                .map_err(|_| ())?
                .to_string_lossy()
                .into_owned();
            if resolved_device.is_empty() {
                cwd
            } else {
                resolve_drive_cwd(&resolved_device, &cwd)
            }
        };

        if !candidate.is_empty() {
            let (device, root_end, is_absolute) = parse_win_prefix(&candidate);
            let skip = if !device.is_empty() {
                if !resolved_device.is_empty() {
                    !device.eq_ignore_ascii_case(&resolved_device)
                } else {
                    resolved_device = device;
                    false
                }
            } else {
                false
            };

            if !skip && !resolved_absolute {
                let tail = &candidate[root_end..];
                if resolved_tail.is_empty() {
                    resolved_tail = tail.to_string();
                } else if !tail.is_empty() {
                    resolved_tail = format!("{tail}\\{resolved_tail}");
                }
                resolved_absolute = is_absolute;
            }
        }

        if !resolved_device.is_empty() && resolved_absolute {
            break;
        }
        if pass == 1 && !resolved_device.is_empty() {
            resolved_absolute = true;
        }
    }

    let replaced = resolved_tail.replace('/', "\\");
    let norm_tail = normalize_segments_sep(&replaced, '\\', resolved_absolute);
    if resolved_absolute {
        Ok(format!("{resolved_device}\\{norm_tail}"))
    } else if !resolved_device.is_empty() || !norm_tail.is_empty() {
        Ok(format!("{resolved_device}{norm_tail}"))
    } else {
        Ok(".".to_string())
    }
}

fn node_resolve(p: &str) -> Result<String, ()> {
    if cfg!(windows) {
        win32_resolve_single(p)
    } else if p.starts_with('/') {
        Ok(format!("/{}", normalize_segments_sep(p, '/', true)))
    } else {
        let cwd = std::env::current_dir()
            .map_err(|_| ())?
            .to_string_lossy()
            .into_owned();
        let combined = if p.is_empty() {
            cwd
        } else {
            format!("{cwd}/{p}")
        };
        Ok(format!("/{}", normalize_segments_sep(&combined, '/', true)))
    }
}

fn norm_path_for_compare(p: &str) -> String {
    p.replace('\\', "/").trim_end_matches('/').to_lowercase()
}

/// Port of `isWorkspaceContextFile` (`packages/gateway/src/workspace-context.ts:162`).
pub fn is_workspace_context_file(
    requested_path: String,
    context_path: String,
) -> Result<bool, String> {
    if requested_path.is_empty() {
        return Ok(false);
    }
    let (Ok(resolved_req), Ok(resolved_ctx)) =
        (node_resolve(&requested_path), node_resolve(&context_path))
    else {
        return Ok(false);
    };
    Ok(norm_path_for_compare(&resolved_req) == norm_path_for_compare(&resolved_ctx))
}

/// Port of `getEnvelopeMode` (`packages/gateway/src/workspace-context.ts:172`).
pub fn get_envelope_mode() -> Result<String, String> {
    Ok(get_mode().to_string())
}
