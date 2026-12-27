//! JS bindings for `packages/shared/src/node/`: generated from the signatures in `port.rs` by rust-anything.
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

/// `kitConfigPath`.
#[napi(js_name = "kitConfigPath")]
pub fn kit_config_path(options: String) -> napi::Result<String> {
    crate::run(move || {
        let options = crate::js::from_json(&options)?;
        let out = port::kit_config_path(options)?;
        crate::js::to_json(&out)
    })
}

/// `readKitConfig`.
#[napi(js_name = "readKitConfig")]
pub fn read_kit_config(options: String) -> napi::Result<String> {
    crate::run(move || {
        let options = crate::js::from_json(&options)?;
        let out = port::read_kit_config(options)?;
        crate::js::to_json(&out)
    })
}

/// `writeKitConfig`.
#[napi(js_name = "writeKitConfig")]
pub fn write_kit_config(config: String, options: String) -> napi::Result<String> {
    crate::run(move || {
        let config = crate::js::from_json(&config)?;
        let options = crate::js::from_json(&options)?;
        let out = port::write_kit_config(config, options)?;
        crate::js::to_json(&out)
    })
}

/// `resolveAbsoluteEnvPath`.
#[napi(js_name = "resolveAbsoluteEnvPath")]
pub fn resolve_absolute_env_path(
    raw_value: String,
    fallback: String,
    platform: String,
) -> napi::Result<String> {
    crate::run(move || {
        let raw_value = crate::js::from_json(&raw_value)?;
        let fallback = crate::js::from_json(&fallback)?;
        let platform = crate::js::from_json(&platform)?;
        let out = port::resolve_absolute_env_path(raw_value, fallback, platform)?;
        crate::js::to_json(&out)
    })
}

/// `devToolsPortFile`.
#[napi(js_name = "devToolsPortFile")]
pub fn dev_tools_port_file(options: String) -> napi::Result<String> {
    crate::run(move || {
        let options = crate::js::from_json(&options)?;
        let out = port::dev_tools_port_file(options)?;
        crate::js::to_json(&out)
    })
}

/// `kitPaths`.
#[napi(js_name = "kitPaths")]
pub fn kit_paths(options: String) -> napi::Result<String> {
    crate::run(move || {
        let options = crate::js::from_json(&options)?;
        let out = port::kit_paths(options)?;
        crate::js::to_json(&out)
    })
}

/// `legacyPowertoolsPaths`.
#[napi(js_name = "legacyPowertoolsPaths")]
pub fn legacy_powertools_paths(options: String) -> napi::Result<String> {
    crate::run(move || {
        let options = crate::js::from_json(&options)?;
        let out = port::legacy_powertools_paths(options)?;
        crate::js::to_json(&out)
    })
}

/// `normalizeNativePath`.
#[napi(js_name = "normalizeNativePath")]
pub fn normalize_native_path(p: String) -> napi::Result<String> {
    crate::run(move || {
        let p = crate::js::from_json(&p)?;
        let out = port::normalize_native_path(p)?;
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

static S_KIT_CONFIG_PATH_0: wire::Schema = wire::Schema::Dyn;
static S_KIT_CONFIG_PATH_OUT: wire::Schema = wire::Schema::Dyn;

/// `kitConfigPath` over the binary wire.
#[napi(js_name = "kitConfigPathWire")]
pub fn kit_config_path_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let options: serde_json::Value = wire::read_value(r, &S_KIT_CONFIG_PATH_0)?;
        let out = &port::kit_config_path(options)?;
        wire::write_value(w, out, &S_KIT_CONFIG_PATH_OUT)?;
        Ok(())
    })
}

static S_READ_KIT_CONFIG_0: wire::Schema = wire::Schema::Dyn;
static S_READ_KIT_CONFIG_OUT: wire::Schema = wire::Schema::Dyn;

/// `readKitConfig` over the binary wire.
#[napi(js_name = "readKitConfigWire")]
pub fn read_kit_config_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let options: serde_json::Value = wire::read_value(r, &S_READ_KIT_CONFIG_0)?;
        let out = &port::read_kit_config(options)?;
        wire::write_value(w, out, &S_READ_KIT_CONFIG_OUT)?;
        Ok(())
    })
}

static S_WRITE_KIT_CONFIG_0: wire::Schema = wire::Schema::Dyn;
static S_WRITE_KIT_CONFIG_1: wire::Schema = wire::Schema::Dyn;
static S_WRITE_KIT_CONFIG_OUT: wire::Schema = wire::Schema::Dyn;

/// `writeKitConfig` over the binary wire.
#[napi(js_name = "writeKitConfigWire")]
pub fn write_kit_config_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let config: serde_json::Value = wire::read_value(r, &S_WRITE_KIT_CONFIG_0)?;
        let options: serde_json::Value = wire::read_value(r, &S_WRITE_KIT_CONFIG_1)?;
        let out = &port::write_kit_config(config, options)?;
        wire::write_value(w, out, &S_WRITE_KIT_CONFIG_OUT)?;
        Ok(())
    })
}

static S_RESOLVE_ABSOLUTE_ENV_PATH_0: wire::Schema = wire::Schema::Dyn;
static S_RESOLVE_ABSOLUTE_ENV_PATH_1: wire::Schema = wire::Schema::Dyn;
static S_RESOLVE_ABSOLUTE_ENV_PATH_2: wire::Schema = wire::Schema::Dyn;
static S_RESOLVE_ABSOLUTE_ENV_PATH_OUT: wire::Schema = wire::Schema::Dyn;

/// `resolveAbsoluteEnvPath` over the binary wire.
#[napi(js_name = "resolveAbsoluteEnvPathWire")]
pub fn resolve_absolute_env_path_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw_value: serde_json::Value = wire::read_value(r, &S_RESOLVE_ABSOLUTE_ENV_PATH_0)?;
        let fallback: serde_json::Value = wire::read_value(r, &S_RESOLVE_ABSOLUTE_ENV_PATH_1)?;
        let platform: serde_json::Value = wire::read_value(r, &S_RESOLVE_ABSOLUTE_ENV_PATH_2)?;
        let out = &port::resolve_absolute_env_path(raw_value, fallback, platform)?;
        wire::write_value(w, out, &S_RESOLVE_ABSOLUTE_ENV_PATH_OUT)?;
        Ok(())
    })
}

static S_DEV_TOOLS_PORT_FILE_0: wire::Schema = wire::Schema::Dyn;
static S_DEV_TOOLS_PORT_FILE_OUT: wire::Schema = wire::Schema::Dyn;

/// `devToolsPortFile` over the binary wire.
#[napi(js_name = "devToolsPortFileWire")]
pub fn dev_tools_port_file_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let options: serde_json::Value = wire::read_value(r, &S_DEV_TOOLS_PORT_FILE_0)?;
        let out = &port::dev_tools_port_file(options)?;
        wire::write_value(w, out, &S_DEV_TOOLS_PORT_FILE_OUT)?;
        Ok(())
    })
}

static S_KIT_PATHS_0: wire::Schema = wire::Schema::Dyn;
static S_KIT_PATHS_OUT: wire::Schema = wire::Schema::Dyn;

/// `kitPaths` over the binary wire.
#[napi(js_name = "kitPathsWire")]
pub fn kit_paths_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let options: serde_json::Value = wire::read_value(r, &S_KIT_PATHS_0)?;
        let out = &port::kit_paths(options)?;
        wire::write_value(w, out, &S_KIT_PATHS_OUT)?;
        Ok(())
    })
}

static S_LEGACY_POWERTOOLS_PATHS_0: wire::Schema = wire::Schema::Dyn;
static S_LEGACY_POWERTOOLS_PATHS_OUT: wire::Schema = wire::Schema::Dyn;

/// `legacyPowertoolsPaths` over the binary wire.
#[napi(js_name = "legacyPowertoolsPathsWire")]
pub fn legacy_powertools_paths_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let options: serde_json::Value = wire::read_value(r, &S_LEGACY_POWERTOOLS_PATHS_0)?;
        let out = &port::legacy_powertools_paths(options)?;
        wire::write_value(w, out, &S_LEGACY_POWERTOOLS_PATHS_OUT)?;
        Ok(())
    })
}

static S_NORMALIZE_NATIVE_PATH_0: wire::Schema = wire::Schema::Dyn;
static S_NORMALIZE_NATIVE_PATH_OUT: wire::Schema = wire::Schema::Dyn;

/// `normalizeNativePath` over the binary wire.
#[napi(js_name = "normalizeNativePathWire")]
pub fn normalize_native_path_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let p: serde_json::Value = wire::read_value(r, &S_NORMALIZE_NATIVE_PATH_0)?;
        let out = &port::normalize_native_path(p)?;
        wire::write_value(w, out, &S_NORMALIZE_NATIVE_PATH_OUT)?;
        Ok(())
    })
}
