//! JS bindings for `packages/patcher/src/proxy/modelCatalog.ts`: generated from the signatures in `port.rs` by rust-anything.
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

/// `legacyModelSlug`.
#[napi(js_name = "legacyModelSlug")]
pub fn legacy_model_slug(model: String) -> napi::Result<String> {
    crate::run(move || {
        let model = crate::js::from_json(&model)?;
        let out = port::legacy_model_slug(model)?;
        Ok(out)
    })
}

/// `localModelSlug`.
#[napi(js_name = "localModelSlug")]
pub fn local_model_slug(model: String) -> napi::Result<String> {
    crate::run(move || {
        let model = crate::js::from_json(&model)?;
        let out = port::local_model_slug(model)?;
        Ok(out)
    })
}

/// `catalogModelSlug`.
#[napi(js_name = "catalogModelSlug")]
pub fn catalog_model_slug(model: String, models: String) -> napi::Result<String> {
    crate::run(move || {
        let model = crate::js::from_json(&model)?;
        let models = crate::js::from_json(&models)?;
        let out = port::catalog_model_slug(model, models)?;
        Ok(out)
    })
}

/// `matchesModelSlug`.
#[napi(js_name = "matchesModelSlug")]
pub fn matches_model_slug(model: String, value: String, models: String) -> napi::Result<bool> {
    crate::run(move || {
        let model = crate::js::from_json(&model)?;
        let models = crate::js::from_json(&models)?;
        let out = port::matches_model_slug(model, value, models)?;
        Ok(out)
    })
}

/// `fallbackModelDisplayName`.
#[napi(js_name = "fallbackModelDisplayName")]
pub fn fallback_model_display_name(model: String) -> napi::Result<String> {
    crate::run(move || {
        let model = crate::js::from_json(&model)?;
        let out = port::fallback_model_display_name(model)?;
        Ok(out)
    })
}

/// `catalogDisplayNames`.
#[napi(js_name = "catalogDisplayNames")]
pub fn catalog_display_names(models: String, upstream: String) -> napi::Result<String> {
    crate::run(move || {
        let models = crate::js::from_json(&models)?;
        let upstream = crate::js::from_json(&upstream)?;
        let out = port::catalog_display_names(models, upstream)?;
        crate::js::to_json(&out)
    })
}

/// `mergeCloudCodeCatalog`.
#[napi(js_name = "mergeCloudCodeCatalog")]
pub fn merge_cloud_code_catalog(upstream: String, entries: String) -> napi::Result<String> {
    crate::run(move || {
        let upstream = crate::js::from_json(&upstream)?;
        let entries = crate::js::from_json(&entries)?;
        let out = port::merge_cloud_code_catalog(upstream, entries)?;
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

static S_LEGACY_MODEL_SLUG_0: wire::Schema = wire::Schema::Dyn;

/// `legacyModelSlug` over the binary wire.
#[napi(js_name = "legacyModelSlugWire")]
pub fn legacy_model_slug_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let model: serde_json::Value = wire::read_value(r, &S_LEGACY_MODEL_SLUG_0)?;
        let out = &port::legacy_model_slug(model)?;
        w.string16(out);
        Ok(())
    })
}

static S_LOCAL_MODEL_SLUG_0: wire::Schema = wire::Schema::Dyn;

/// `localModelSlug` over the binary wire.
#[napi(js_name = "localModelSlugWire")]
pub fn local_model_slug_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let model: serde_json::Value = wire::read_value(r, &S_LOCAL_MODEL_SLUG_0)?;
        let out = &port::local_model_slug(model)?;
        w.string16(out);
        Ok(())
    })
}

static S_CATALOG_MODEL_SLUG_0: wire::Schema = wire::Schema::Dyn;
static S_CATALOG_MODEL_SLUG_1: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    ("name", wire::Schema::Str16),
    (
        "externalModelName",
        wire::Schema::OptJs(&wire::Schema::Str16),
    ),
    ("displayName", wire::Schema::OptJs(&wire::Schema::Str16)),
]));

/// `catalogModelSlug` over the binary wire.
#[napi(js_name = "catalogModelSlugWire")]
pub fn catalog_model_slug_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let model: serde_json::Value = wire::read_value(r, &S_CATALOG_MODEL_SLUG_0)?;
        let models: Vec<serde_json::Value> =
            r.list(|r| wire::read_value(r, S_CATALOG_MODEL_SLUG_1.inner()))?;
        let out = &port::catalog_model_slug(model, models)?;
        w.string16(out);
        Ok(())
    })
}

static S_MATCHES_MODEL_SLUG_0: wire::Schema = wire::Schema::Dyn;
static S_MATCHES_MODEL_SLUG_2: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    ("name", wire::Schema::Str16),
    (
        "externalModelName",
        wire::Schema::OptJs(&wire::Schema::Str16),
    ),
    ("displayName", wire::Schema::OptJs(&wire::Schema::Str16)),
]));

/// `matchesModelSlug` over the binary wire.
#[napi(js_name = "matchesModelSlugWire")]
pub fn matches_model_slug_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let model: serde_json::Value = wire::read_value(r, &S_MATCHES_MODEL_SLUG_0)?;
        let value: String = r.string16()?;
        let models: Vec<serde_json::Value> =
            r.list(|r| wire::read_value(r, S_MATCHES_MODEL_SLUG_2.inner()))?;
        let out = &port::matches_model_slug(model, value, models)?;
        w.bool(*out);
        Ok(())
    })
}

static S_FALLBACK_MODEL_DISPLAY_NAME_0: wire::Schema = wire::Schema::Dyn;

/// `fallbackModelDisplayName` over the binary wire.
#[napi(js_name = "fallbackModelDisplayNameWire")]
pub fn fallback_model_display_name_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let model: serde_json::Value = wire::read_value(r, &S_FALLBACK_MODEL_DISPLAY_NAME_0)?;
        let out = &port::fallback_model_display_name(model)?;
        w.string16(out);
        Ok(())
    })
}

static S_CATALOG_DISPLAY_NAMES_0: wire::Schema = wire::Schema::Dyn;
static S_CATALOG_DISPLAY_NAMES_OUT: wire::Schema = wire::Schema::Dyn;

/// `catalogDisplayNames` over the binary wire.
#[napi(js_name = "catalogDisplayNamesWire")]
pub fn catalog_display_names_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let models: serde_json::Value = wire::read_value(r, &S_CATALOG_DISPLAY_NAMES_0)?;
        let upstream: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let out = &port::catalog_display_names(models, upstream)?;
        wire::write_value(w, out, &S_CATALOG_DISPLAY_NAMES_OUT)?;
        Ok(())
    })
}

static S_MERGE_CLOUD_CODE_CATALOG_0: wire::Schema = wire::Schema::Dyn;
static S_MERGE_CLOUD_CODE_CATALOG_1: wire::Schema = wire::Schema::List(&wire::Schema::Obj(&[
    ("slug", wire::Schema::Str16),
    ("mapEntry", wire::Schema::Map16(&wire::Schema::Dyn)),
    ("listEntry", wire::Schema::Map16(&wire::Schema::Dyn)),
]));
static S_MERGE_CLOUD_CODE_CATALOG_OUT: wire::Schema = wire::Schema::Map16(&wire::Schema::Dyn);

/// `mergeCloudCodeCatalog` over the binary wire.
#[napi(js_name = "mergeCloudCodeCatalogWire")]
pub fn merge_cloud_code_catalog_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let upstream: serde_json::Value = wire::read_value(r, &S_MERGE_CLOUD_CODE_CATALOG_0)?;
        let entries: Vec<serde_json::Value> =
            r.list(|r| wire::read_value(r, S_MERGE_CLOUD_CODE_CATALOG_1.inner()))?;
        let out = &port::merge_cloud_code_catalog(upstream, entries)?;
        wire::write_value(w, out, &S_MERGE_CLOUD_CODE_CATALOG_OUT)?;
        Ok(())
    })
}
