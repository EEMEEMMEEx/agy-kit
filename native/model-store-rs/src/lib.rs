//! JS bindings for `packages/shared/src/model-store.mjs`: generated from the signatures in `port.rs` by rust-anything.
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

/// `isMaskedSecret`.
#[napi(js_name = "isMaskedSecret")]
pub fn is_masked_secret(value: String) -> napi::Result<String> {
    crate::run(move || {
        let value = crate::js::from_json(&value)?;
        let out = port::is_masked_secret(value)?;
        crate::js::to_json(&out)
    })
}

/// `maskApiKey`.
#[napi(js_name = "maskApiKey")]
pub fn mask_api_key(api_key: String) -> napi::Result<String> {
    crate::run(move || {
        let api_key = crate::js::from_json(&api_key)?;
        let out = port::mask_api_key(api_key)?;
        crate::js::to_json(&out)
    })
}

/// `createCustomModelRecord`.
#[napi(js_name = "createCustomModelRecord")]
pub fn create_custom_model_record(input: String) -> napi::Result<String> {
    crate::run(move || {
        let input = crate::js::from_json(&input)?;
        let out = port::create_custom_model_record(input)?;
        crate::js::to_json(&out)
    })
}

/// `redactModelRecord`.
#[napi(js_name = "redactModelRecord")]
pub fn redact_model_record(record: String, arg1: String) -> napi::Result<String> {
    crate::run(move || {
        let record = crate::js::from_json(&record)?;
        let arg1 = crate::js::from_json(&arg1)?;
        let out = port::redact_model_record(record, arg1)?;
        crate::js::to_json(&out)
    })
}

/// `toPatcherModelEntry`.
#[napi(js_name = "toPatcherModelEntry")]
pub fn to_patcher_model_entry(record: String) -> napi::Result<String> {
    crate::run(move || {
        let record = crate::js::from_json(&record)?;
        let out = port::to_patcher_model_entry(record)?;
        crate::js::to_json(&out)
    })
}

/// `fromPatcherModelEntry`.
#[napi(js_name = "fromPatcherModelEntry")]
pub fn from_patcher_model_entry(entry: String) -> napi::Result<String> {
    crate::run(move || {
        let entry = crate::js::from_json(&entry)?;
        let out = port::from_patcher_model_entry(entry)?;
        crate::js::to_json(&out)
    })
}

/// `toPluginModelRecord`.
#[napi(js_name = "toPluginModelRecord")]
pub fn to_plugin_model_record(record: String) -> napi::Result<String> {
    crate::run(move || {
        let record = crate::js::from_json(&record)?;
        let out = port::to_plugin_model_record(record)?;
        crate::js::to_json(&out)
    })
}

/// `toPluginPublicModel`.
#[napi(js_name = "toPluginPublicModel")]
pub fn to_plugin_public_model(record: String) -> napi::Result<String> {
    crate::run(move || {
        let record = crate::js::from_json(&record)?;
        let out = port::to_plugin_public_model(record)?;
        crate::js::to_json(&out)
    })
}

/// `toGatewayProviderRoute`.
#[napi(js_name = "toGatewayProviderRoute")]
pub fn to_gateway_provider_route(record: String, arg1: String) -> napi::Result<String> {
    crate::run(move || {
        let record = crate::js::from_json(&record)?;
        let arg1 = crate::js::from_json(&arg1)?;
        let out = port::to_gateway_provider_route(record, arg1)?;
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

static S_IS_MASKED_SECRET_0: wire::Schema = wire::Schema::Dyn;
static S_IS_MASKED_SECRET_OUT: wire::Schema = wire::Schema::Dyn;

/// `isMaskedSecret` over the binary wire.
#[napi(js_name = "isMaskedSecretWire")]
pub fn is_masked_secret_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let value: serde_json::Value = wire::read_value(r, &S_IS_MASKED_SECRET_0)?;
        let out = &port::is_masked_secret(value)?;
        wire::write_value(w, out, &S_IS_MASKED_SECRET_OUT)?;
        Ok(())
    })
}

static S_MASK_API_KEY_0: wire::Schema = wire::Schema::Dyn;
static S_MASK_API_KEY_OUT: wire::Schema = wire::Schema::Dyn;

/// `maskApiKey` over the binary wire.
#[napi(js_name = "maskApiKeyWire")]
pub fn mask_api_key_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let api_key: serde_json::Value = wire::read_value(r, &S_MASK_API_KEY_0)?;
        let out = &port::mask_api_key(api_key)?;
        wire::write_value(w, out, &S_MASK_API_KEY_OUT)?;
        Ok(())
    })
}

static S_CREATE_CUSTOM_MODEL_RECORD_0: wire::Schema = wire::Schema::Dyn;
static S_CREATE_CUSTOM_MODEL_RECORD_OUT: wire::Schema = wire::Schema::Dyn;

/// `createCustomModelRecord` over the binary wire.
#[napi(js_name = "createCustomModelRecordWire")]
pub fn create_custom_model_record_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let input: serde_json::Value = wire::read_value(r, &S_CREATE_CUSTOM_MODEL_RECORD_0)?;
        let out = &port::create_custom_model_record(input)?;
        wire::write_value(w, out, &S_CREATE_CUSTOM_MODEL_RECORD_OUT)?;
        Ok(())
    })
}

static S_REDACT_MODEL_RECORD_0: wire::Schema = wire::Schema::Dyn;
static S_REDACT_MODEL_RECORD_1: wire::Schema = wire::Schema::Dyn;
static S_REDACT_MODEL_RECORD_OUT: wire::Schema = wire::Schema::Dyn;

/// `redactModelRecord` over the binary wire.
#[napi(js_name = "redactModelRecordWire")]
pub fn redact_model_record_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let record: serde_json::Value = wire::read_value(r, &S_REDACT_MODEL_RECORD_0)?;
        let arg1: serde_json::Value = wire::read_value(r, &S_REDACT_MODEL_RECORD_1)?;
        let out = &port::redact_model_record(record, arg1)?;
        wire::write_value(w, out, &S_REDACT_MODEL_RECORD_OUT)?;
        Ok(())
    })
}

static S_TO_PATCHER_MODEL_ENTRY_0: wire::Schema = wire::Schema::Dyn;
static S_TO_PATCHER_MODEL_ENTRY_OUT: wire::Schema = wire::Schema::Dyn;

/// `toPatcherModelEntry` over the binary wire.
#[napi(js_name = "toPatcherModelEntryWire")]
pub fn to_patcher_model_entry_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let record: serde_json::Value = wire::read_value(r, &S_TO_PATCHER_MODEL_ENTRY_0)?;
        let out = &port::to_patcher_model_entry(record)?;
        wire::write_value(w, out, &S_TO_PATCHER_MODEL_ENTRY_OUT)?;
        Ok(())
    })
}

static S_FROM_PATCHER_MODEL_ENTRY_0: wire::Schema = wire::Schema::Dyn;
static S_FROM_PATCHER_MODEL_ENTRY_OUT: wire::Schema = wire::Schema::Dyn;

/// `fromPatcherModelEntry` over the binary wire.
#[napi(js_name = "fromPatcherModelEntryWire")]
pub fn from_patcher_model_entry_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let entry: serde_json::Value = wire::read_value(r, &S_FROM_PATCHER_MODEL_ENTRY_0)?;
        let out = &port::from_patcher_model_entry(entry)?;
        wire::write_value(w, out, &S_FROM_PATCHER_MODEL_ENTRY_OUT)?;
        Ok(())
    })
}

static S_TO_PLUGIN_MODEL_RECORD_0: wire::Schema = wire::Schema::Dyn;
static S_TO_PLUGIN_MODEL_RECORD_OUT: wire::Schema = wire::Schema::Dyn;

/// `toPluginModelRecord` over the binary wire.
#[napi(js_name = "toPluginModelRecordWire")]
pub fn to_plugin_model_record_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let record: serde_json::Value = wire::read_value(r, &S_TO_PLUGIN_MODEL_RECORD_0)?;
        let out = &port::to_plugin_model_record(record)?;
        wire::write_value(w, out, &S_TO_PLUGIN_MODEL_RECORD_OUT)?;
        Ok(())
    })
}

static S_TO_PLUGIN_PUBLIC_MODEL_0: wire::Schema = wire::Schema::Dyn;
static S_TO_PLUGIN_PUBLIC_MODEL_OUT: wire::Schema = wire::Schema::Dyn;

/// `toPluginPublicModel` over the binary wire.
#[napi(js_name = "toPluginPublicModelWire")]
pub fn to_plugin_public_model_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let record: serde_json::Value = wire::read_value(r, &S_TO_PLUGIN_PUBLIC_MODEL_0)?;
        let out = &port::to_plugin_public_model(record)?;
        wire::write_value(w, out, &S_TO_PLUGIN_PUBLIC_MODEL_OUT)?;
        Ok(())
    })
}

static S_TO_GATEWAY_PROVIDER_ROUTE_0: wire::Schema = wire::Schema::Dyn;
static S_TO_GATEWAY_PROVIDER_ROUTE_1: wire::Schema = wire::Schema::Dyn;
static S_TO_GATEWAY_PROVIDER_ROUTE_OUT: wire::Schema = wire::Schema::Dyn;

/// `toGatewayProviderRoute` over the binary wire.
#[napi(js_name = "toGatewayProviderRouteWire")]
pub fn to_gateway_provider_route_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let record: serde_json::Value = wire::read_value(r, &S_TO_GATEWAY_PROVIDER_ROUTE_0)?;
        let arg1: serde_json::Value = wire::read_value(r, &S_TO_GATEWAY_PROVIDER_ROUTE_1)?;
        let out = &port::to_gateway_provider_route(record, arg1)?;
        wire::write_value(w, out, &S_TO_GATEWAY_PROVIDER_ROUTE_OUT)?;
        Ok(())
    })
}
