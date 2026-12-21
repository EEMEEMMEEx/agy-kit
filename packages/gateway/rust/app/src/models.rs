use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AliasCapabilities {
    #[serde(default)]
    pub supports_vision: bool,
    #[serde(default)]
    pub supports_thinking: bool,
}

#[derive(Debug, Clone)]
pub struct ModelResolver {
    raw: Value,
    flat_map: BTreeMap<String, String>,
    provider_map: BTreeMap<String, BTreeMap<String, Vec<String>>>,
    alias_capabilities: BTreeMap<String, AliasCapabilities>,
    context_windows: BTreeMap<String, u64>,
    pub routing_mode: String,
    pub global_provider_priority: Vec<String>,
    pub default_provider: String,
    pub default_model: String,
    pub fallback_model: String,
    pub title_model: String,
    pub compaction_enabled: bool,
    pub compaction_threshold: f64,
    pub compaction_model: String,
    pub compaction_tail_turns: usize,
    pub compaction_reasoning_effort: String,
}

impl Default for ModelResolver {
    fn default() -> Self {
        Self {
            raw: json!({}),
            flat_map: BTreeMap::new(),
            provider_map: BTreeMap::new(),
            alias_capabilities: BTreeMap::new(),
            context_windows: BTreeMap::new(),
            routing_mode: "priority-chain".into(),
            global_provider_priority: vec![
                "openrouter",
                "nvidia",
                "anthropic",
                "google",
                "zen",
                "opencode-go",
                "openai",
                "groq",
            ]
            .into_iter()
            .map(str::to_string)
            .collect(),
            default_provider: String::new(),
            default_model: String::new(),
            fallback_model: String::new(),
            title_model: String::new(),
            compaction_enabled: true,
            compaction_threshold: 0.8,
            compaction_model: String::new(),
            compaction_tail_turns: 2,
            compaction_reasoning_effort: "inherit".into(),
        }
    }
}

impl ModelResolver {
    pub fn from_json_value(value: Value) -> Self {
        let mut r = Self::default();
        r.apply_value(value);
        r
    }

    pub fn load_from_path(path: &Path) -> Self {
        let value = fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or_else(|| json!({}));
        Self::from_json_value(value)
    }

    pub fn reload_from_path(&mut self, path: &Path) {
        *self = Self::load_from_path(path);
    }

    pub fn save_to_path(&mut self, path: &Path, value: Value) -> Result<(), String> {
        if !value.is_object() {
            return Err("models.json must be a JSON object".into());
        }
        let body = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, body).map_err(|e| e.to_string())?;
        fs::rename(&tmp, path).map_err(|e| e.to_string())?;
        *self = Self::from_json_value(value);
        Ok(())
    }

    pub fn raw_value(&self) -> &Value {
        &self.raw
    }

    fn apply_value(&mut self, value: Value) {
        let Some(obj) = value.as_object() else {
            return;
        };
        if let Some(mode) = obj.get("_routing_mode").and_then(|v| v.as_str())
            && matches!(mode, "priority-chain" | "per-model-per-provider")
        {
            self.routing_mode = mode.to_string();
        }
        if let Some(arr) = obj
            .get("_global_provider_priority")
            .and_then(|v| v.as_array())
        {
            self.global_provider_priority = arr
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect();
        }
        if let Some(s) = obj.get("_default_provider").and_then(|v| v.as_str()) {
            self.default_provider = s.to_string();
        }
        if let Some(s) = obj.get("_default_model").and_then(|v| v.as_str()) {
            self.default_model = s.to_string();
        }
        if let Some(s) = obj.get("_fallback_model").and_then(|v| v.as_str()) {
            self.fallback_model = s.to_string();
        }
        if let Some(s) = obj.get("_title_model").and_then(|v| v.as_str()) {
            self.title_model = s.to_string();
        }
        if let Some(b) = obj.get("_compaction_enabled").and_then(|v| v.as_bool()) {
            self.compaction_enabled = b;
        }
        if let Some(n) = obj.get("_compaction_threshold").and_then(|v| v.as_f64()) {
            self.compaction_threshold = n;
        }
        if let Some(s) = obj.get("_compaction_model").and_then(|v| v.as_str()) {
            self.compaction_model = s.to_string();
        }
        if let Some(n) = obj.get("_compaction_tail_turns").and_then(|v| v.as_u64()) {
            self.compaction_tail_turns = n as usize;
        }
        if let Some(s) = obj
            .get("_compaction_reasoning_effort")
            .and_then(|v| v.as_str())
        {
            self.compaction_reasoning_effort = s.to_string();
        }
        if let Some(pm) = obj.get("_provider_models").and_then(|v| v.as_object()) {
            for (alias, provs) in pm {
                let Some(provs_obj) = provs.as_object() else {
                    continue;
                };
                let mut inner = BTreeMap::new();
                for (prov, target) in provs_obj {
                    let list = match target {
                        Value::String(s) => vec![s.clone()],
                        Value::Array(arr) => arr
                            .iter()
                            .filter_map(|v| v.as_str().map(str::to_string))
                            .collect(),
                        _ => Vec::new(),
                    };
                    if !list.is_empty() {
                        inner.insert(prov.clone(), list);
                    }
                }
                self.provider_map.insert(alias.clone(), inner);
            }
        }
        if let Some(caps) = obj.get("_model_capabilities").and_then(|v| v.as_object()) {
            for (alias, c) in caps {
                if let Ok(parsed) = serde_json::from_value::<AliasCapabilities>(c.clone()) {
                    self.alias_capabilities.insert(alias.clone(), parsed);
                }
            }
        }
        if let Some(wins) = obj.get("_context_windows").and_then(|v| v.as_object()) {
            for (k, v) in wins {
                if let Some(n) = v.as_u64() {
                    self.context_windows.insert(k.clone(), n);
                }
            }
        }
        for (k, v) in obj {
            if !k.starts_with('_') {
                let s = match v {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                self.flat_map.insert(k.clone(), s);
            }
        }
        self.raw = value;
    }

    pub fn get_default_model(&self, provider_id: &str) -> Option<&str> {
        self.provider_map
            .get("default")
            .and_then(|m| m.get(provider_id))
            .and_then(|v| v.first())
            .map(String::as_str)
            .or_else(|| self.flat_map.get("default").map(String::as_str))
    }

    pub fn get_providers_for_model(&self, model: &str) -> Vec<String> {
        let short = model.strip_prefix("models/").unwrap_or(model);
        if let Some(m) = self
            .provider_map
            .get(model)
            .or_else(|| self.provider_map.get(short))
        {
            return m.keys().cloned().collect();
        }
        Vec::new()
    }

    pub fn get_fallback_models(&self, model: &str, provider_id: &str) -> Vec<String> {
        let short = model.strip_prefix("models/").unwrap_or(model);
        if let Some(list) = self
            .provider_map
            .get(model)
            .and_then(|m| m.get(provider_id))
            .or_else(|| {
                self.provider_map
                    .get(short)
                    .and_then(|m| m.get(provider_id))
            })
        {
            return list.clone();
        }
        if let Some(flat) = self
            .flat_map
            .get(model)
            .or_else(|| self.flat_map.get(short))
        {
            return vec![flat.clone()];
        }
        if let Some(def) = self.get_default_model(provider_id) {
            return vec![def.to_string()];
        }
        if !self.default_model.is_empty() {
            return vec![self.default_model.clone()];
        }
        vec![short.to_string()]
    }

    pub fn get_alias_capabilities(&self, alias: &str) -> AliasCapabilities {
        self.alias_capabilities
            .get(alias)
            .cloned()
            .unwrap_or_default()
    }

    pub fn get_context_window(&self, alias: &str) -> u64 {
        self.context_windows.get(alias).copied().unwrap_or(128_000)
    }

    pub fn list_gateway_models(&self, api_url: &str) -> Value {
        let mut aliases = BTreeSet::new();
        for k in self.flat_map.keys() {
            if k != "default" {
                aliases.insert(k.clone());
            }
        }
        for k in self.provider_map.keys() {
            if k != "default" {
                aliases.insert(k.clone());
            }
        }
        let models: Vec<Value> = aliases
            .into_iter()
            .map(|alias| {
                let caps = self.get_alias_capabilities(&alias);
                json!({
                    "name": format!("models/{alias}"),
                    "displayName": alias,
                    "description": "Routed by the Antigravity model gateway",
                    "provider": "google",
                    "apiUrl": api_url,
                    "externalModelName": alias,
                    "contextWindow": self.get_context_window(&alias),
                    "supportsVision": caps.supports_vision,
                    "supportsThinking": caps.supports_thinking,
                    "supportedGenerationMethods": ["generateContent", "streamGenerateContent"],
                })
            })
            .collect();
        json!({ "models": models })
    }

    pub fn alias_count(&self) -> usize {
        let mut set: BTreeSet<&str> = BTreeSet::new();
        for k in self.flat_map.keys() {
            if k != "default" {
                set.insert(k.as_str());
            }
        }
        for k in self.provider_map.keys() {
            if k != "default" {
                set.insert(k.as_str());
            }
        }
        set.len()
    }

    pub fn flat_map_json(&self) -> Value {
        let mut map = Map::new();
        for (k, v) in &self.flat_map {
            map.insert(k.clone(), json!(v));
        }
        Value::Object(map)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_aliases_fallbacks_and_model_listing() {
        let resolver = ModelResolver::from_json_value(json!({
            "_routing_mode": "priority-chain",
            "_provider_models": {
                "demo": { "openai": ["model-primary", "model-alt"], "nvidia": "model-secondary" }
            },
            "_context_windows": { "demo": 200000 },
            "_model_capabilities": { "demo": { "supportsVision": true, "supportsThinking": false } }
        }));

        assert_eq!(
            resolver.get_fallback_models("models/demo", "openai"),
            vec!["model-primary", "model-alt"]
        );
        assert_eq!(
            resolver.get_fallback_models("demo", "nvidia"),
            vec!["model-secondary"]
        );
        let listed = resolver.list_gateway_models("http://127.0.0.1:51000");
        let m = &listed["models"][0];
        assert_eq!(m["externalModelName"], "demo");
        assert_eq!(m["contextWindow"], 200000);
        assert_eq!(m["supportsVision"], true);
        assert_eq!(m["supportsThinking"], false);
    }
}
