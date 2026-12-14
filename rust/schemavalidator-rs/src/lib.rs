//! JS bindings for `packages/patcher/src/schemaValidator.ts`: generated from the signatures in `port.rs` by rust-anything.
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

/// `validateCandidate`.
#[napi(js_name = "validateCandidate")]
pub fn validate_candidate(candidate: String) -> napi::Result<String> {
    crate::run(move || {
        let candidate = crate::js::from_json(&candidate)?;
        let out = port::validate_candidate(candidate)?;
        crate::js::to_json(&out)
    })
}

/// `validateGenerateContentResponse`.
#[napi(js_name = "validateGenerateContentResponse")]
pub fn validate_generate_content_response(response: String) -> napi::Result<String> {
    crate::run(move || {
        let response = crate::js::from_json(&response)?;
        let out = port::validate_generate_content_response(response)?;
        crate::js::to_json(&out)
    })
}

/// `validateCloudCodeEnvelope`.
#[napi(js_name = "validateCloudCodeEnvelope")]
pub fn validate_cloud_code_envelope(envelope: String) -> napi::Result<String> {
    crate::run(move || {
        let envelope = crate::js::from_json(&envelope)?;
        let out = port::validate_cloud_code_envelope(envelope)?;
        crate::js::to_json(&out)
    })
}

/// `validateCustomModel`.
#[napi(js_name = "validateCustomModel")]
pub fn validate_custom_model(model: String) -> napi::Result<String> {
    crate::run(move || {
        let model = crate::js::from_json(&model)?;
        let out = port::validate_custom_model(model)?;
        crate::js::to_json(&out)
    })
}

/// `validateCustomModels`.
#[napi(js_name = "validateCustomModels")]
pub fn validate_custom_models(models: String) -> napi::Result<String> {
    crate::run(move || {
        let models = crate::js::from_json(&models)?;
        let out = port::validate_custom_models(models)?;
        crate::js::to_json(&out)
    })
}

/// `validateGenerateContentRequest`.
#[napi(js_name = "validateGenerateContentRequest")]
pub fn validate_generate_content_request(body: String) -> napi::Result<String> {
    crate::run(move || {
        let body = crate::js::from_json(&body)?;
        let out = port::validate_generate_content_request(body)?;
        crate::js::to_json(&out)
    })
}

/// `validateOpenAiChunk`.
#[napi(js_name = "validateOpenAiChunk")]
pub fn validate_open_ai_chunk(chunk: String) -> napi::Result<String> {
    crate::run(move || {
        let chunk = crate::js::from_json(&chunk)?;
        let out = port::validate_open_ai_chunk(chunk)?;
        crate::js::to_json(&out)
    })
}

/// `validateAnthropicEvent`.
#[napi(js_name = "validateAnthropicEvent")]
pub fn validate_anthropic_event(event: String) -> napi::Result<String> {
    crate::run(move || {
        let event = crate::js::from_json(&event)?;
        let out = port::validate_anthropic_event(event)?;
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

static S_VALIDATE_CANDIDATE_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_CANDIDATE_OUT: wire::Schema = wire::Schema::Obj(&[
    ("valid", wire::Schema::Bool),
    ("error", wire::Schema::OptJs(&wire::Schema::Str16)),
]);

/// `validateCandidate` over the binary wire.
#[napi(js_name = "validateCandidateWire")]
pub fn validate_candidate_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let candidate: serde_json::Value = wire::read_value(r, &S_VALIDATE_CANDIDATE_0)?;
        let out = &port::validate_candidate(candidate)?;
        wire::write_value(w, out, &S_VALIDATE_CANDIDATE_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_GENERATE_CONTENT_RESPONSE_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_GENERATE_CONTENT_RESPONSE_OUT: wire::Schema = wire::Schema::Obj(&[
    ("valid", wire::Schema::Bool),
    ("error", wire::Schema::OptJs(&wire::Schema::Str16)),
]);

/// `validateGenerateContentResponse` over the binary wire.
#[napi(js_name = "validateGenerateContentResponseWire")]
pub fn validate_generate_content_response_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let response: serde_json::Value =
            wire::read_value(r, &S_VALIDATE_GENERATE_CONTENT_RESPONSE_0)?;
        let out = &port::validate_generate_content_response(response)?;
        wire::write_value(w, out, &S_VALIDATE_GENERATE_CONTENT_RESPONSE_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_CLOUD_CODE_ENVELOPE_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_CLOUD_CODE_ENVELOPE_OUT: wire::Schema = wire::Schema::Obj(&[
    ("valid", wire::Schema::Bool),
    ("error", wire::Schema::OptJs(&wire::Schema::Str16)),
]);

/// `validateCloudCodeEnvelope` over the binary wire.
#[napi(js_name = "validateCloudCodeEnvelopeWire")]
pub fn validate_cloud_code_envelope_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let envelope: serde_json::Value = wire::read_value(r, &S_VALIDATE_CLOUD_CODE_ENVELOPE_0)?;
        let out = &port::validate_cloud_code_envelope(envelope)?;
        wire::write_value(w, out, &S_VALIDATE_CLOUD_CODE_ENVELOPE_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_CUSTOM_MODEL_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_CUSTOM_MODEL_OUT: wire::Schema = wire::Schema::Obj(&[
    ("valid", wire::Schema::Bool),
    ("error", wire::Schema::OptJs(&wire::Schema::Str16)),
]);

/// `validateCustomModel` over the binary wire.
#[napi(js_name = "validateCustomModelWire")]
pub fn validate_custom_model_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let model: serde_json::Value = wire::read_value(r, &S_VALIDATE_CUSTOM_MODEL_0)?;
        let out = &port::validate_custom_model(model)?;
        wire::write_value(w, out, &S_VALIDATE_CUSTOM_MODEL_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_CUSTOM_MODELS_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_CUSTOM_MODELS_OUT: wire::Schema = wire::Schema::Obj(&[
    ("valid", wire::Schema::Bool),
    ("error", wire::Schema::OptJs(&wire::Schema::Str16)),
]);

/// `validateCustomModels` over the binary wire.
#[napi(js_name = "validateCustomModelsWire")]
pub fn validate_custom_models_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let models: serde_json::Value = wire::read_value(r, &S_VALIDATE_CUSTOM_MODELS_0)?;
        let out = &port::validate_custom_models(models)?;
        wire::write_value(w, out, &S_VALIDATE_CUSTOM_MODELS_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_GENERATE_CONTENT_REQUEST_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_GENERATE_CONTENT_REQUEST_OUT: wire::Schema = wire::Schema::Obj(&[
    ("valid", wire::Schema::Bool),
    ("error", wire::Schema::OptJs(&wire::Schema::Str16)),
]);

/// `validateGenerateContentRequest` over the binary wire.
#[napi(js_name = "validateGenerateContentRequestWire")]
pub fn validate_generate_content_request_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let body: serde_json::Value = wire::read_value(r, &S_VALIDATE_GENERATE_CONTENT_REQUEST_0)?;
        let out = &port::validate_generate_content_request(body)?;
        wire::write_value(w, out, &S_VALIDATE_GENERATE_CONTENT_REQUEST_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_OPEN_AI_CHUNK_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_OPEN_AI_CHUNK_OUT: wire::Schema = wire::Schema::Obj(&[
    ("valid", wire::Schema::Bool),
    ("error", wire::Schema::OptJs(&wire::Schema::Str16)),
]);

/// `validateOpenAiChunk` over the binary wire.
#[napi(js_name = "validateOpenAiChunkWire")]
pub fn validate_open_ai_chunk_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let chunk: serde_json::Value = wire::read_value(r, &S_VALIDATE_OPEN_AI_CHUNK_0)?;
        let out = &port::validate_open_ai_chunk(chunk)?;
        wire::write_value(w, out, &S_VALIDATE_OPEN_AI_CHUNK_OUT)?;
        Ok(())
    })
}

static S_VALIDATE_ANTHROPIC_EVENT_0: wire::Schema = wire::Schema::Dyn;
static S_VALIDATE_ANTHROPIC_EVENT_OUT: wire::Schema = wire::Schema::Obj(&[
    ("valid", wire::Schema::Bool),
    ("error", wire::Schema::OptJs(&wire::Schema::Str16)),
]);

/// `validateAnthropicEvent` over the binary wire.
#[napi(js_name = "validateAnthropicEventWire")]
pub fn validate_anthropic_event_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let event: serde_json::Value = wire::read_value(r, &S_VALIDATE_ANTHROPIC_EVENT_0)?;
        let out = &port::validate_anthropic_event(event)?;
        wire::write_value(w, out, &S_VALIDATE_ANTHROPIC_EVENT_OUT)?;
        Ok(())
    })
}
