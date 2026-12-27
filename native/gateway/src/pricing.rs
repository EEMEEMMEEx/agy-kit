use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

const DEFAULT_FREE_PROVIDERS: &[&str] = &["nvidia", "ollama", "vllm", "lmstudio"];

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct PriceEntry {
    pub input: f64,
    pub output: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PricingMeta {
    #[serde(default)]
    pub auto_free: bool,
    #[serde(default)]
    pub free_providers: Option<Vec<String>>,
    #[serde(default)]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct PricingTable {
    raw: Map<String, Value>,
    meta: PricingMeta,
}

impl PricingTable {
    pub fn from_json_str(json: &str) -> Result<Self, serde_json::Error> {
        let raw: Map<String, Value> = serde_json::from_str(json)?;
        let meta = raw
            .get("$meta")
            .and_then(|v| serde_json::from_value::<PricingMeta>(v.clone()).ok())
            .unwrap_or_default();
        Ok(Self { raw, meta })
    }

    pub fn meta(&self) -> &PricingMeta {
        &self.meta
    }

    fn is_provider_free(&self, provider: &str) -> bool {
        if !self.meta.auto_free {
            return false;
        }
        match self.meta.free_providers.as_ref() {
            Some(list) => list.iter().any(|p| p == provider),
            None => DEFAULT_FREE_PROVIDERS.contains(&provider),
        }
    }

    pub fn get_price(&self, provider: &str, model: &str) -> PriceEntry {
        let Some(prov) = self.raw.get(provider).and_then(|v| v.as_object()) else {
            return PriceEntry::default();
        };
        if let Some(exact) = prov
            .get(model)
            .and_then(|v| serde_json::from_value::<PriceEntry>(v.clone()).ok())
        {
            return exact;
        }
        for (key, val) in prov {
            if key != "default"
                && (model.starts_with(key) || model.contains(key))
                && let Ok(entry) = serde_json::from_value::<PriceEntry>(val.clone())
            {
                return entry;
            }
        }
        let def = prov
            .get("default")
            .and_then(|v| serde_json::from_value::<PriceEntry>(v.clone()).ok());
        if self.is_provider_free(provider)
            && def
                .map(|d| d.input == 0.0 && d.output == 0.0)
                .unwrap_or(true)
        {
            return PriceEntry::default();
        }
        def.unwrap_or_default()
    }

    pub fn calculate_cost(
        &self,
        provider: &str,
        model: &str,
        prompt_tokens: u64,
        output_tokens: u64,
    ) -> f64 {
        if provider.is_empty() {
            return 0.0;
        }
        let price = self.get_price(provider, model);
        let cost = (prompt_tokens as f64 * price.input + output_tokens as f64 * price.output)
            / 1_000_000.0;
        if cost < 0.000_000_01 { 0.0 } else { cost }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_exact_prefix_default_and_auto_free() {
        let table = PricingTable::from_json_str(
            r#"{
              "$meta": { "autoFree": true },
              "openai": {
                "gpt-4o": { "input": 5.0, "output": 15.0 },
                "gpt-4": { "input": 30.0, "output": 60.0 },
                "default": { "input": 1.0, "output": 2.0 }
              },
              "nvidia": { "default": { "input": 0.0, "output": 0.0 } }
            }"#,
        )
        .unwrap();

        assert_eq!(
            table.get_price("openai", "gpt-4o"),
            PriceEntry {
                input: 5.0,
                output: 15.0
            }
        );
        assert_eq!(
            table.get_price("openai", "gpt-4-turbo"),
            PriceEntry {
                input: 30.0,
                output: 60.0
            }
        );
        assert_eq!(
            table.get_price("openai", "other"),
            PriceEntry {
                input: 1.0,
                output: 2.0
            }
        );
        assert_eq!(table.calculate_cost("openai", "gpt-4o", 1_000_000, 0), 5.0);
        assert_eq!(table.calculate_cost("", "gpt-4o", 1_000_000, 0), 0.0);
        assert_eq!(table.calculate_cost("nvidia", "llama", 10_000, 10_000), 0.0);
        assert_eq!(table.calculate_cost("openai", "other", 1, 0), 0.000_001);
    }
}
