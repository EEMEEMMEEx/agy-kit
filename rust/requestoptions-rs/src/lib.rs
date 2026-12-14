//! JS bindings for `packages/patcher/src/proxy/requestOptions.ts`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use napi_derive::napi;

pub mod js;
pub mod port;
pub mod wire;

#[allow(unused_imports)]
use serde_json::Value;

/// mimalloc: faster than the system allocator per call, and batches on all cores do not
/// serialize on it.
#[cfg(feature = "global-allocator")]
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

pub mod utf16;

fn panic_message(payload: &(dyn std::any::Any + Send)) -> String {
    payload
        .downcast_ref::<&str>()
        .map(|s| (*s).to_string())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "unknown panic".into())
}

#[allow(dead_code)]
fn run<T>(f: impl FnOnce() -> Result<T, String>) -> napi::Result<T> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(result) => result.map_err(napi::Error::from_reason),
        Err(payload) => Err(napi::Error::from_reason(format!(
            "Rust panic: {}",
            panic_message(&*payload)
        ))),
    }
}

/// `isAntigravityCompactionRequest`.
#[napi(js_name = "isAntigravityCompactionRequest")]
pub fn is_antigravity_compaction_request(body: String) -> napi::Result<bool> {
    crate::run(move || {
        let body = crate::js::from_json(&body)?;
        let out = port::is_antigravity_compaction_request(body)?;
        Ok(out)
    })
}

/// `trimContext`.
#[napi(js_name = "trimContext")]
pub fn trim_context(
    body: String,
    context_window: String,
    max_output_tokens: String,
) -> napi::Result<String> {
    crate::run(move || {
        let body = crate::js::from_json(&body)?;
        let context_window = crate::js::from_json(&context_window)?;
        let max_output_tokens = crate::js::from_json(&max_output_tokens)?;
        let out = port::trim_context(body, context_window, max_output_tokens)?;
        crate::js::to_json(&out)
    })
}

/// `applyRequestOptions`.
#[napi(js_name = "applyRequestOptions")]
pub fn apply_request_options(
    payload: String,
    model: String,
    format: String,
    stream: bool,
    compaction_effort: String,
) -> napi::Result<String> {
    crate::run(move || {
        let payload = crate::js::from_json(&payload)?;
        let model = crate::js::from_json(&model)?;
        let compaction_effort = crate::js::from_json(&compaction_effort)?;
        let out = port::apply_request_options(payload, model, format, stream, compaction_effort)?;
        crate::js::to_json(&out)
    })
}

/// `parseRetryAfter`.
#[napi(js_name = "parseRetryAfter")]
pub fn parse_retry_after(value: String, now: String) -> napi::Result<f64> {
    crate::run(move || {
        let value = crate::js::from_json(&value)?;
        let now = crate::js::from_json(&now)?;
        let out = port::parse_retry_after(value, now)?;
        Ok(out)
    })
}

// ---- the binary wire ------------------------------------------------------------------------

type WireBuffers = (
    napi::bindgen_prelude::Uint8Array,
    napi::bindgen_prelude::Uint8Array,
    napi::bindgen_prelude::Uint32Array,
);

thread_local! {
    static WIRE: std::cell::RefCell<Option<WireBuffers>> = const { std::cell::RefCell::new(None) };
    static PENDING: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
    static SCRATCH: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Registers the argument, result and argument-length buffers `index.cjs` uses.
#[napi(js_name = "rustAnythingWireInit")]
pub fn rust_anything_wire_init(
    input: napi::bindgen_prelude::Uint8Array,
    output: napi::bindgen_prelude::Uint8Array,
    mut len: napi::bindgen_prelude::Uint32Array,
) {
    WIRE.with(|w| {
        let mut w = w.borrow_mut();
        if let Some((_, _, old)) = w.as_mut() {
            // SAFETY: the call is synchronous; JS does not touch `wLen` until it returns.
            let old = unsafe { old.as_mut() };
            if let Some(owner) = old.get_mut(1) {
                *owner = 0;
            }
        }
        // SAFETY: the call is synchronous; JS does not touch `wLen` until it returns.
        if let Some(owner) = unsafe { len.as_mut() }.get_mut(1) {
            *owner = 1;
        }
        *w = Some((input, output, len));
    });
}

/// Copies a result that did not fit into the (now larger) result buffer.
#[napi(js_name = "rustAnythingWireFlush")]
pub fn rust_anything_wire_flush() -> f64 {
    let bytes = PENDING.with(|p| std::mem::take(&mut *p.borrow_mut()));
    WIRE.with(|w| {
        let mut w = w.borrow_mut();
        let Some((_, output, _)) = w.as_mut() else {
            return -1.0;
        };
        // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
        let out = unsafe { output.as_mut() };
        let n = bytes.len().min(out.len());
        out[..n].copy_from_slice(&bytes[..n]);
        n as f64
    })
}

/// Reads the argument bytes (`wLen[0]` of them), runs `f`, and writes its result; a negative
/// return is the size of a result that did not fit, kept for `rustAnythingWireFlush`.
fn wire_io(
    f: impl FnOnce(&mut wire::Reader, &mut wire::Writer) -> Result<(), String>,
) -> napi::Result<f64> {
    WIRE.with(|cell| {
        let mut guard = cell.borrow_mut();
        let Some((input, output, len)) = guard.as_mut() else {
            return Err(napi::Error::from_reason(
                "rust-anything: the wire buffers are not registered",
            ));
        };
        let len = (len.first().copied().unwrap_or(0) as usize).min(input.len());
        let mut w = wire::Writer(SCRATCH.with(|s| std::mem::take(&mut *s.borrow_mut())));
        w.0.clear();
        let result = run(|| f(&mut wire::Reader::new(&input[..len]), &mut w));
        let keep = |w: wire::Writer| SCRATCH.with(|s| *s.borrow_mut() = w.0);
        match result {
            // A result of another shape than the TS type: JS runs the call through JSON.
            Err(e) if e.reason.starts_with(wire::MISMATCH) => {
                keep(w);
                return Ok(f64::NAN);
            }
            Err(e) => {
                keep(w);
                let mut m = wire::Writer::default();
                m.string16(&e.reason);
                // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
                let out = unsafe { output.as_mut() };
                if m.0.len() > out.len() {
                    return Err(e);
                }
                out[..m.0.len()].copy_from_slice(&m.0);
                return Ok(f64::INFINITY);
            }
            Ok(()) => {}
        }
        // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
        let out = unsafe { output.as_mut() };
        let n = w.0.len();
        if n > out.len() {
            PENDING.with(|p| *p.borrow_mut() = w.0);
            return Ok(-(n as f64));
        }
        out[..n].copy_from_slice(&w.0);
        keep(w);
        Ok(n as f64)
    })
}

static S_IS_ANTIGRAVITY_COMPACTION_REQUEST_0: wire::Schema = wire::Schema::Dyn;

/// `isAntigravityCompactionRequest` over the binary wire.
#[napi(js_name = "isAntigravityCompactionRequestWire")]
pub fn is_antigravity_compaction_request_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let body: serde_json::Value = wire::read_value(r, &S_IS_ANTIGRAVITY_COMPACTION_REQUEST_0)?;
        let out = &port::is_antigravity_compaction_request(body)?;
        w.bool(*out);
        Ok(())
    })
}

static S_TRIM_CONTEXT_0: wire::Schema = wire::Schema::Dyn;
static S_TRIM_CONTEXT_1: wire::Schema = wire::Schema::Dyn;
static S_TRIM_CONTEXT_2: wire::Schema = wire::Schema::Dyn;
static S_TRIM_CONTEXT_OUT: wire::Schema = wire::Schema::Dyn;

/// `trimContext` over the binary wire.
#[napi(js_name = "trimContextWire")]
pub fn trim_context_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let body: serde_json::Value = wire::read_value(r, &S_TRIM_CONTEXT_0)?;
        let context_window: serde_json::Value = wire::read_value(r, &S_TRIM_CONTEXT_1)?;
        let max_output_tokens: serde_json::Value = wire::read_value(r, &S_TRIM_CONTEXT_2)?;
        let out = &port::trim_context(body, context_window, max_output_tokens)?;
        wire::write_value(w, out, &S_TRIM_CONTEXT_OUT)?;
        Ok(())
    })
}

static S_APPLY_REQUEST_OPTIONS_0: wire::Schema = wire::Schema::Dyn;
static S_APPLY_REQUEST_OPTIONS_1: wire::Schema = wire::Schema::Dyn;
static S_APPLY_REQUEST_OPTIONS_4: wire::Schema = wire::Schema::Dyn;
static S_APPLY_REQUEST_OPTIONS_OUT: wire::Schema = wire::Schema::Map16(&wire::Schema::Dyn);

/// `applyRequestOptions` over the binary wire.
#[napi(js_name = "applyRequestOptionsWire")]
pub fn apply_request_options_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let payload: serde_json::Value = wire::read_value(r, &S_APPLY_REQUEST_OPTIONS_0)?;
        let model: serde_json::Value = wire::read_value(r, &S_APPLY_REQUEST_OPTIONS_1)?;
        let format: String = r.string16()?;
        let stream: bool = r.bool()?;
        let compaction_effort: serde_json::Value = wire::read_value(r, &S_APPLY_REQUEST_OPTIONS_4)?;
        let out = &port::apply_request_options(payload, model, format, stream, compaction_effort)?;
        wire::write_value(w, out, &S_APPLY_REQUEST_OPTIONS_OUT)?;
        Ok(())
    })
}

static S_PARSE_RETRY_AFTER_0: wire::Schema = wire::Schema::Dyn;
static S_PARSE_RETRY_AFTER_1: wire::Schema = wire::Schema::Dyn;

/// `parseRetryAfter` over the binary wire.
#[napi(js_name = "parseRetryAfterWire")]
pub fn parse_retry_after_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let value: serde_json::Value = wire::read_value(r, &S_PARSE_RETRY_AFTER_0)?;
        let now: serde_json::Value = wire::read_value(r, &S_PARSE_RETRY_AFTER_1)?;
        let out = &port::parse_retry_after(value, now)?;
        w.f64(*out);
        Ok(())
    })
}
