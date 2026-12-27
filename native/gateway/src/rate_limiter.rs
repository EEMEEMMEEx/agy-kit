use std::collections::HashMap;

use serde::{Deserialize, Serialize};

const GLOBAL_KEY: &str = "__global__";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitConfig {
    pub global_max: usize,
    pub provider_max: usize,
    pub window_ms: u64,
}

impl Default for RateLimitConfig {
    fn default() -> Self {
        Self {
            global_max: 60,
            provider_max: 30,
            window_ms: 60_000,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitDecision {
    pub allowed: bool,
    pub retry_after: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RateLimitStats {
    pub global: usize,
    pub providers: HashMap<String, usize>,
}

#[derive(Debug, Clone, Default)]
pub struct RateLimiter {
    config: RateLimitConfig,
    windows: HashMap<String, Vec<u64>>,
}

impl RateLimiter {
    pub fn new(config: RateLimitConfig) -> Self {
        Self {
            config,
            windows: HashMap::new(),
        }
    }

    pub fn config(&self) -> RateLimitConfig {
        self.config
    }

    pub fn set_config(
        &mut self,
        global_max: Option<usize>,
        provider_max: Option<usize>,
        window_ms: Option<u64>,
    ) -> Result<(), String> {
        if let Some(w) = window_ms
            && w < 1
        {
            return Err("Invalid rate limit: windowMs".into());
        }
        if let Some(g) = global_max {
            self.config.global_max = g;
        }
        if let Some(p) = provider_max {
            self.config.provider_max = p;
        }
        if let Some(w) = window_ms {
            self.config.window_ms = w;
        }
        Ok(())
    }

    fn prune(&mut self, key: &str, now_ms: u64) {
        let cutoff = now_ms.saturating_sub(self.config.window_ms);
        let remove = if let Some(ts) = self.windows.get_mut(key) {
            let first_keep = ts.partition_point(|&t| t < cutoff);
            if first_keep > 0 {
                ts.drain(0..first_keep);
            }
            ts.is_empty()
        } else {
            false
        };
        if remove {
            self.windows.remove(key);
        }
    }

    pub fn check_rate_limit(&mut self, provider: Option<&str>, now_ms: u64) -> RateLimitDecision {
        if self.config.global_max > 0 {
            self.prune(GLOBAL_KEY, now_ms);
            if let Some(ts) = self.windows.get(GLOBAL_KEY)
                && ts.len() >= self.config.global_max
            {
                let oldest = ts.first().copied().unwrap_or(now_ms);
                let remaining_ms = oldest
                    .saturating_add(self.config.window_ms)
                    .saturating_sub(now_ms);
                return RateLimitDecision {
                    allowed: false,
                    retry_after: remaining_ms.div_ceil(1000).max(1),
                };
            }
        }
        if let Some(prov) = provider
            && !prov.is_empty()
            && self.config.provider_max > 0
        {
            self.prune(prov, now_ms);
            if let Some(ts) = self.windows.get(prov)
                && ts.len() >= self.config.provider_max
            {
                let oldest = ts.first().copied().unwrap_or(now_ms);
                let remaining_ms = oldest
                    .saturating_add(self.config.window_ms)
                    .saturating_sub(now_ms);
                return RateLimitDecision {
                    allowed: false,
                    retry_after: remaining_ms.div_ceil(1000).max(1),
                };
            }
        }
        RateLimitDecision {
            allowed: true,
            retry_after: 0,
        }
    }

    pub fn record_request(&mut self, provider: Option<&str>, now_ms: u64) {
        self.prune(GLOBAL_KEY, now_ms);
        self.windows
            .entry(GLOBAL_KEY.to_string())
            .or_default()
            .push(now_ms);
        if let Some(prov) = provider
            && !prov.is_empty()
        {
            self.prune(prov, now_ms);
            self.windows
                .entry(prov.to_string())
                .or_default()
                .push(now_ms);
        }
    }

    pub fn stats(&self, now_ms: u64) -> RateLimitStats {
        let cutoff = now_ms.saturating_sub(self.config.window_ms);
        let mut out = RateLimitStats::default();
        for (key, ts) in &self.windows {
            let count = ts.iter().filter(|&&t| t >= cutoff).count();
            if key == GLOBAL_KEY {
                out.global = count;
            } else {
                out.providers.insert(key.clone(), count);
            }
        }
        out
    }

    pub fn reset(&mut self) {
        self.windows.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_global_and_provider_windows() {
        let mut rl = RateLimiter::new(RateLimitConfig {
            global_max: 3,
            provider_max: 2,
            window_ms: 10_000,
        });
        assert!(rl.check_rate_limit(Some("openai"), 1_000).allowed);
        rl.record_request(Some("openai"), 1_000);
        rl.record_request(Some("openai"), 2_000);
        let blocked = rl.check_rate_limit(Some("openai"), 3_000);
        assert!(!blocked.allowed);
        assert_eq!(blocked.retry_after, 8);
        assert!(rl.check_rate_limit(Some("nvidia"), 3_000).allowed);
        rl.record_request(Some("nvidia"), 3_000);
        assert!(!rl.check_rate_limit(Some("nvidia"), 4_000).allowed);
        // After window expires, allowed again
        assert!(rl.check_rate_limit(Some("openai"), 12_500).allowed);
        assert!(rl.set_config(None, None, Some(0)).is_err());
        rl.reset();
        assert_eq!(rl.stats(12_500).global, 0);
    }
}
