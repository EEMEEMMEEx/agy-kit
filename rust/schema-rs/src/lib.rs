//! JS bindings for `packages/shared/src/schema.mjs`: generated from the signatures in `port.rs` by rust-anything.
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

/// `isSafeKey`.
#[napi(js_name = "isSafeKey")]
pub fn is_safe_key(key: String) -> napi::Result<String> {
    crate::run(move || {
        let key = crate::js::from_json(&key)?;
        let out = port::is_safe_key(key)?;
        crate::js::to_json(&out)
    })
}

/// `hasUnsafeKey`.
#[napi(js_name = "hasUnsafeKey")]
pub fn has_unsafe_key(value: String, arg1: String) -> napi::Result<String> {
    crate::run(move || {
        let value = crate::js::from_json(&value)?;
        let arg1 = crate::js::from_json(&arg1)?;
        let out = port::has_unsafe_key(value, arg1)?;
        crate::js::to_json(&out)
    })
}

/// `validateHttpUrl`.
#[napi(js_name = "validateHttpUrl")]
pub fn validate_http_url(value: String, arg1: String) -> napi::Result<String> {
    crate::run(move || {
        let value = crate::js::from_json(&value)?;
        let arg1 = crate::js::from_json(&arg1)?;
        let out = port::validate_http_url(value, arg1)?;
        crate::js::to_json(&out)
    })
}

/// `validateProviderConfig`.
#[napi(js_name = "validateProviderConfig")]
pub fn validate_provider_config(input: String) -> napi::Result<String> {
    crate::run(move || {
        let input = crate::js::from_json(&input)?;
        let out = port::validate_provider_config(input)?;
        crate::js::to_json(&out)
    })
}

/// `validateCustomModelRecord`.
#[napi(js_name = "validateCustomModelRecord")]
pub fn validate_custom_model_record(input: String) -> napi::Result<String> {
    crate::run(move || {
        let input = crate::js::from_json(&input)?;
        let out = port::validate_custom_model_record(input)?;
        crate::js::to_json(&out)
    })
}

/// `validateKitConfig`.
#[napi(js_name = "validateKitConfig")]
pub fn validate_kit_config(input: String) -> napi::Result<String> {
    crate::run(move || {
        let input = crate::js::from_json(&input)?;
        let out = port::validate_kit_config(input)?;
        crate::js::to_json(&out)
    })
}

/// `validateGatewayModelsMap`.
#[napi(js_name = "validateGatewayModelsMap")]
pub fn validate_gateway_models_map(input: String) -> napi::Result<String> {
    crate::run(move || {
        let input = crate::js::from_json(&input)?;
        let out = port::validate_gateway_models_map(input)?;
        crate::js::to_json(&out)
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

static S_IS_SAFE_KEY_0: wire::Schema = wire::Schema::Dyn;
static S_IS_SAFE_KEY_OUT: wire::Schema = wire::Schema::Dyn;

/// `isSafeKey` over the binary wire.
#[napi(js_name = "isSafeKeyWire")]
pub fn is_safe_key_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let key: serde_json::Value = wire::read_value(r, &S_IS_SAFE_KEY_0)?;
        let out = &port::is_safe_key(key)?;
        wire::write_value(w, out, &S_IS_SAFE_KEY_OUT)?;
        Ok(())
    })
}

static S_HAS_UNSAFE_KEY_0: wire::Schema = wire::Schema::Dyn;
static S_HAS_UNSAFE_KEY_1: wire::Schema = wire::Schema::Dyn;
static S_HAS_UNSAFE_KEY_OUT: wire::Schema = wire::Schema::Dyn;

/// `hasUnsafeKey` over the binary wire.
#[napi(js_name = "hasUnsafeKeyWire")]
pub fn has_unsafe_key_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let value: serde_json::Value = wire::read_value(r, &S_HAS_UNSAFE_KEY_0)?;
        let arg1: serde_json::Value = wire::read_value(r, &S_HAS_UNSAFE_KEY_1)?;
        let out = &port::has_unsafe_key(value, arg1)?;
        wire::write_value(w, out, &S_HAS_UNSAFE_KEY_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_HTTP_URL_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_HTTP_URL_1: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_HTTP_URL_OUT: wire::Schema = wire::Schema::Dyn;

/// `validateHttpUrl` over the binary wire.
#[napi(js_name = "validateHttpUrlWire")]
pub fn validate_http_url_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let value: serde_json::Value = wire::read_value(r, &S_VALIDATE_HTTP_URL_0)?;
        let arg1: serde_json::Value = wire::read_value(r, &S_VALIDATE_HTTP_URL_1)?;
        let out = &port::validate_http_url(value, arg1)?;
        wire::write_value(w, out, &S_VALIDATE_HTTP_URL_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_PROVIDER_CONFIG_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_PROVIDER_CONFIG_OUT: wire::Schema = wire::Schema::Dyn;

/// `validateProviderConfig` over the binary wire.
#[napi(js_name = "validateProviderConfigWire")]
pub fn validate_provider_config_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let input: serde_json::Value = wire::read_value(r, &S_VALIDATE_PROVIDER_CONFIG_0)?;
        let out = &port::validate_provider_config(input)?;
        wire::write_value(w, out, &S_VALIDATE_PROVIDER_CONFIG_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_CUSTOM_MODEL_RECORD_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_CUSTOM_MODEL_RECORD_OUT: wire::Schema = wire::Schema::Dyn;

/// `validateCustomModelRecord` over the binary wire.
#[napi(js_name = "validateCustomModelRecordWire")]
pub fn validate_custom_model_record_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let input: serde_json::Value = wire::read_value(r, &S_VALIDATE_CUSTOM_MODEL_RECORD_0)?;
        let out = &port::validate_custom_model_record(input)?;
        wire::write_value(w, out, &S_VALIDATE_CUSTOM_MODEL_RECORD_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_KIT_CONFIG_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_KIT_CONFIG_OUT: wire::Schema = wire::Schema::Dyn;

/// `validateKitConfig` over the binary wire.
#[napi(js_name = "validateKitConfigWire")]
pub fn validate_kit_config_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let input: serde_json::Value = wire::read_value(r, &S_VALIDATE_KIT_CONFIG_0)?;
        let out = &port::validate_kit_config(input)?;
        wire::write_value(w, out, &S_VALIDATE_KIT_CONFIG_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_GATEWAY_MODELS_MAP_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_GATEWAY_MODELS_MAP_OUT: wire::Schema = wire::Schema::Dyn;

/// `validateGatewayModelsMap` over the binary wire.
#[napi(js_name = "validateGatewayModelsMapWire")]
pub fn validate_gateway_models_map_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let input: serde_json::Value = wire::read_value(r, &S_VALIDATE_GATEWAY_MODELS_MAP_0)?;
        let out = &port::validate_gateway_models_map(input)?;
        wire::write_value(w, out, &S_VALIDATE_GATEWAY_MODELS_MAP_OUT)?;
        Ok(())
    })
}
