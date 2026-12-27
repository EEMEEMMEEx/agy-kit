//! The Rust port of `packages/shared/src/fs-resilience.mjs`.

mod pinned;

use crate::js::{self, is_undefined};
use serde_json::Value;

const DEFAULT_STALE_MS: f64 = 15.0 * 60.0 * 1000.0;

#[cfg(windows)]
fn os_process_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{
        CloseHandle, ERROR_ACCESS_DENIED, GetLastError, STILL_ACTIVE,
    };
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    // SAFETY: OpenProcess is a standard Win32 API returning either a process handle or null.
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        // SAFETY: GetLastError reads the calling thread's last-error value with no preconditions.
        return unsafe { GetLastError() } == ERROR_ACCESS_DENIED;
    }
    let mut exit_code: u32 = 0;
    // SAFETY: `handle` is non-null from OpenProcess and `exit_code` points to valid initialized stack memory.
    let ok = unsafe { GetExitCodeProcess(handle, &mut exit_code) };
    // SAFETY: `handle` was returned by OpenProcess above and is closed exactly once here.
    unsafe { CloseHandle(handle) };
    ok != 0 && exit_code == STILL_ACTIVE as u32
}

#[cfg(unix)]
fn os_process_alive(pid: u32) -> bool {
    let Ok(pid) = i32::try_from(pid) else {
        return false;
    };
    // SAFETY: POSIX `kill(pid, 0)` checks process existence/permission without delivering a signal.
    if unsafe { libc::kill(pid, 0) } == 0 {
        return true;
    }
    std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(not(any(windows, unix)))]
fn os_process_alive(_pid: u32) -> bool {
    false
}

fn is_pid_alive_f64(n: f64) -> bool {
    if !n.is_finite() || n.fract() != 0.0 || n <= 0.0 || n > f64::from(i32::MAX) {
        return false;
    }
    os_process_alive(n as u32)
}

fn js_truthy(v: &Value) -> bool {
    if is_undefined(v) {
        return false;
    }
    if let Some(n) = js::as_number(v) {
        return n != 0.0 && !n.is_nan();
    }
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::String(s) => !s.is_empty(),
        Value::Number(_) => false,
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn js_to_number(v: &Value) -> f64 {
    if is_undefined(v) {
        return f64::NAN;
    }
    if let Some(n) = js::as_number(v) {
        return n;
    }
    match v {
        Value::Null => 0.0,
        Value::Bool(true) => 1.0,
        Value::Bool(false) => 0.0,
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Value::Array(a) if a.is_empty() => 0.0,
        Value::Array(a) if a.len() == 1 => js_to_number(&a[0]),
        _ => f64::NAN,
    }
}

/// Port of `isProcessAlive` (`packages/shared/src/fs-resilience.mjs:44`).
pub fn is_process_alive(pid: Value) -> Result<Value, String> {
    Ok(Value::Bool(
        js::as_number(&pid).is_some_and(is_pid_alive_f64),
    ))
}

/// Port of `isLockActive` (`packages/shared/src/fs-resilience.mjs:54`).
pub fn is_lock_active(lock_path: Value, arg1: Value) -> Result<Value, String> {
    if arg1.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'staleMs')".into());
    }
    let stale_ms = arg1
        .as_object()
        .and_then(|o| o.get("staleMs"))
        .filter(|v| !is_undefined(v))
        .map_or(DEFAULT_STALE_MS, js_to_number);

    let Some(path) = lock_path.as_str().filter(|s| !s.contains('\0')) else {
        return Ok(Value::Bool(false));
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return Ok(Value::Bool(false));
    };
    let Ok(data) = serde_json::from_str::<Value>(&raw) else {
        return Ok(Value::Bool(false));
    };
    if data.is_null() {
        return Ok(Value::Bool(false));
    }
    let created_at = data
        .as_object()
        .and_then(|o| o.get("createdAt"))
        .filter(|v| js_truthy(v))
        .map_or(0.0, js_to_number);
    let age = pinned::now_ms() - created_at;
    if age > stale_ms {
        return Ok(Value::Bool(false));
    }
    let pid_num = data
        .as_object()
        .and_then(|o| o.get("pid"))
        .map_or(f64::NAN, js_to_number);
    Ok(Value::Bool(is_pid_alive_f64(pid_num)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::js::undefined;
    use serde_json::json;

    #[test]
    fn checks_process_alive_for_self_and_invalid_pids() {
        assert_eq!(
            is_process_alive(json!(std::process::id())).unwrap(),
            json!(true)
        );
        assert_eq!(is_process_alive(json!(0)).unwrap(), json!(false));
        assert_eq!(is_process_alive(json!(-5)).unwrap(), json!(false));
        assert_eq!(is_process_alive(json!(1.5)).unwrap(), json!(false));
        assert_eq!(is_process_alive(json!("123")).unwrap(), json!(false));
        assert_eq!(is_process_alive(json!(9_999_999)).unwrap(), json!(false));
    }

    #[test]
    fn checks_lock_file_staleness_and_errors() {
        assert!(is_lock_active(json!("missing.lock"), Value::Null).is_err());
        assert_eq!(
            is_lock_active(json!("missing.lock"), undefined()).unwrap(),
            json!(false)
        );
    }
}
