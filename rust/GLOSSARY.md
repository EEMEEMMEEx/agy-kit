# Domain Glossary (JS/TS → Rust)

| Original Term (JS/TS) | Meaning | Rust Name |
| :--- | :--- | :--- |
| `GatewayInstance` | Running dual-port gateway (`generationPort`, `dashboardPort`, `host`) | `gateway_app::GatewayInstance` |
| `ModelResolver` | Resolves model aliases, flat map, provider map, and capabilities | `models::ModelResolver` |
| `StreamChunk` | Unified streaming chunk (`text`, `thought`, `tool-call`, `attempt`) | `adapters::StreamChunk` |
| `ProviderErrorClass` | `'retry' \| 'failover'` classification for upstream errors | `router::ProviderErrorClass` |
| `RequestStore` | Buffered persistence into SQLite `requests` and `request_snapshots` | `request_store::RequestStore` |
| `USER_DB_PATH` | Isolated SQLite DB path for gateway telemetry/logs | `data_paths::user_db_path()` |
| `AG_GATEWAY_TOKEN` | Bearer / `x-goog-api-key` secret (min 16 chars) | env `AG_GATEWAY_TOKEN` |
| `patchLockFile` | Shared `agy-kit-patch.lock` across patcher, plugin, CLI | `fs_resilience::is_lock_active` |
