use std::path::Path;

use chrono::Utc;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::data_paths::create_private_dir;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RequestRecord {
    pub id: String,
    pub session_id: Option<String>,
    pub timestamp: String,
    pub model: String,
    pub resolved_model: String,
    pub provider: String,
    pub direction: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub content: String,
    pub prompt_tokens: i64,
    pub output_tokens: i64,
    pub tool_calls: Option<String>,
    pub error: Option<String>,
    pub duration_ms: Option<i64>,
    pub attempts: i64,
    pub cost: f64,
    pub failover_events: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReplayRequest {
    pub model: String,
    pub input: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DateCount {
    pub date: String,
    pub count: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CostRow {
    pub key: String,
    pub requests: i64,
    pub prompt_tokens: i64,
    pub output_tokens: i64,
    pub total_cost: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatsSummary {
    pub total_requests: i64,
    pub requests: i64,
    pub total_tokens: i64,
    pub prompt_tokens: i64,
    pub output_tokens: i64,
    pub total_tool_calls: i64,
    pub errors: i64,
    pub total_cost: f64,
}

pub struct GatewayDb {
    conn: Connection,
}

impl GatewayDb {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        if let Some(parent) = path.parent() {
            let _ = create_private_dir(parent);
        }
        let conn = Connection::open(path)?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")?;
        let db = Self { conn };
        db.init()?;
        Ok(db)
    }

    pub fn open_in_memory() -> rusqlite::Result<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self { conn };
        db.init()?;
        Ok(db)
    }

    pub fn init(&self) -> rusqlite::Result<()> {
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS sessions (
              id TEXT PRIMARY KEY,
              started_at TEXT NOT NULL,
              ended_at TEXT,
              request_count INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS requests (
              id TEXT PRIMARY KEY,
              session_id TEXT,
              timestamp TEXT NOT NULL,
              model TEXT,
              resolved_model TEXT,
              provider TEXT,
              direction TEXT,
              type TEXT,
              content TEXT,
              prompt_tokens INTEGER DEFAULT 0,
              output_tokens INTEGER DEFAULT 0,
              tool_calls TEXT,
              error TEXT,
              duration_ms INTEGER,
              attempts INTEGER DEFAULT 1,
              cost REAL DEFAULT 0
            );

            CREATE INDEX IF NOT EXISTS idx_requests_timestamp ON requests(timestamp);
            CREATE INDEX IF NOT EXISTS idx_requests_session ON requests(session_id);
            CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started_at);

            CREATE TABLE IF NOT EXISTS request_snapshots (
              request_id TEXT PRIMARY KEY,
              input_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS logs (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              timestamp TEXT NOT NULL,
              level TEXT NOT NULL,
              msg TEXT NOT NULL,
              meta TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON logs(timestamp);
            ",
        )?;
        let _ = self
            .conn
            .execute("ALTER TABLE requests ADD COLUMN failover_events TEXT", []);
        Ok(())
    }

    pub fn insert_request(&self, r: &RequestRecord) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO requests (
               id, session_id, timestamp, model, resolved_model, provider,
               direction, type, content, prompt_tokens, output_tokens,
               tool_calls, error, duration_ms, attempts, cost, failover_events
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            params![
                r.id,
                r.session_id,
                r.timestamp,
                r.model,
                r.resolved_model,
                r.provider,
                r.direction,
                r.kind,
                r.content,
                r.prompt_tokens,
                r.output_tokens,
                r.tool_calls,
                r.error,
                r.duration_ms,
                if r.attempts == 0 { 1 } else { r.attempts },
                r.cost,
                r.failover_events,
            ],
        )?;
        Ok(())
    }

    pub fn save_request_snapshot(&self, request_id: &str, input: &Value) -> rusqlite::Result<()> {
        let json = serde_json::to_string(input).unwrap_or_else(|_| "{}".into());
        self.conn.execute(
            "INSERT OR REPLACE INTO request_snapshots (request_id, input_json) VALUES (?1, ?2)",
            params![request_id, json],
        )?;
        Ok(())
    }

    pub fn get_replay_request(&self, request_id: &str) -> rusqlite::Result<Option<ReplayRequest>> {
        let selected: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM requests WHERE id = ?1",
                params![request_id],
                |row| row.get(0),
            )
            .optional()?;
        if selected.is_none() {
            return Ok(None);
        }
        let base = request_id
            .strip_suffix(":in")
            .or_else(|| request_id.strip_suffix(":out"))
            .unwrap_or(request_id);
        let incoming_id = format!("{base}:in");
        let row: Option<(String, String)> = self
            .conn
            .query_row(
                "SELECT r.model, s.input_json FROM request_snapshots s JOIN requests r ON r.id = s.request_id WHERE r.id = ?1",
                params![incoming_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        Ok(row.and_then(|(model, raw)| {
            serde_json::from_str::<Value>(&raw)
                .ok()
                .map(|input| ReplayRequest { model, input })
        }))
    }

    pub fn get_all_requests(
        &self,
        limit: i64,
        offset: i64,
    ) -> rusqlite::Result<Vec<RequestRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, timestamp, COALESCE(model,''), COALESCE(resolved_model,''), COALESCE(provider,''),
                    COALESCE(direction,''), COALESCE(type,''), COALESCE(content,''), COALESCE(prompt_tokens,0), COALESCE(output_tokens,0),
                    tool_calls, error, duration_ms, COALESCE(attempts,1), COALESCE(cost,0), failover_events
             FROM requests ORDER BY timestamp DESC LIMIT ?1 OFFSET ?2",
        )?;
        let rows = stmt.query_map(params![limit, offset], map_request_row)?;
        rows.collect()
    }

    pub fn get_requests_by_date(&self, date: &str) -> rusqlite::Result<Vec<RequestRecord>> {
        let start = format!("{date}T00:00:00");
        let end = format!("{date}T23:59:59");
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, timestamp, COALESCE(model,''), COALESCE(resolved_model,''), COALESCE(provider,''),
                    COALESCE(direction,''), COALESCE(type,''), COALESCE(content,''), COALESCE(prompt_tokens,0), COALESCE(output_tokens,0),
                    tool_calls, error, duration_ms, COALESCE(attempts,1), COALESCE(cost,0), failover_events
             FROM requests WHERE timestamp >= ?1 AND timestamp < ?2 ORDER BY timestamp DESC",
        )?;
        let rows = stmt.query_map(params![start, end], map_request_row)?;
        rows.collect()
    }

    pub fn search_requests(
        &self,
        query: &str,
        limit: i64,
        offset: i64,
    ) -> rusqlite::Result<(Vec<RequestRecord>, i64)> {
        let pattern = format!("%{query}%");
        let total: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM requests WHERE model LIKE ?1 OR resolved_model LIKE ?1 OR provider LIKE ?1 OR type LIKE ?1 OR content LIKE ?1",
            params![pattern],
            |row| row.get(0),
        )?;
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, timestamp, COALESCE(model,''), COALESCE(resolved_model,''), COALESCE(provider,''),
                    COALESCE(direction,''), COALESCE(type,''), COALESCE(content,''), COALESCE(prompt_tokens,0), COALESCE(output_tokens,0),
                    tool_calls, error, duration_ms, COALESCE(attempts,1), COALESCE(cost,0), failover_events
             FROM requests
             WHERE model LIKE ?1 OR resolved_model LIKE ?1 OR provider LIKE ?1 OR type LIKE ?1 OR content LIKE ?1
             ORDER BY timestamp DESC LIMIT ?2 OFFSET ?3",
        )?;
        let rows = stmt.query_map(params![pattern, limit, offset], map_request_row)?;
        Ok((rows.collect::<rusqlite::Result<_>>()?, total))
    }

    pub fn clear_requests(&self) -> rusqlite::Result<()> {
        self.conn
            .execute_batch("DELETE FROM request_snapshots; DELETE FROM requests;")
    }

    pub fn get_request_dates(&self) -> rusqlite::Result<Vec<DateCount>> {
        let mut stmt = self.conn.prepare(
            "SELECT substr(timestamp,1,10) as date, COUNT(*) as count FROM requests GROUP BY date ORDER BY date DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(DateCount {
                date: row.get(0)?,
                count: row.get(1)?,
            })
        })?;
        rows.collect()
    }

    pub fn insert_log(
        &self,
        timestamp: &str,
        level: &str,
        msg: &str,
        meta: Option<&str>,
    ) -> rusqlite::Result<i64> {
        self.conn.execute(
            "INSERT INTO logs (timestamp, level, msg, meta) VALUES (?1, ?2, ?3, ?4)",
            params![timestamp, level, msg, meta],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn clear_logs(&self) -> rusqlite::Result<()> {
        self.conn.execute("DELETE FROM logs", [])?;
        Ok(())
    }

    pub fn get_recent_logs(&self, count: i64) -> rusqlite::Result<Vec<serde_json::Value>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, timestamp, level, msg, meta FROM logs ORDER BY id DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![count], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, i64>(0)?,
                "timestamp": row.get::<_, String>(1)?,
                "level": row.get::<_, String>(2)?,
                "msg": row.get::<_, String>(3)?,
                "meta": row.get::<_, Option<String>>(4)?,
            }))
        })?;
        rows.collect()
    }

    pub fn get_session_dates(&self) -> rusqlite::Result<Vec<DateCount>> {
        let mut stmt = self.conn.prepare(
            "SELECT substr(started_at,1,10) as date, COUNT(*) as count FROM sessions GROUP BY date ORDER BY date DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(DateCount {
                date: row.get(0)?,
                count: row.get(1)?,
            })
        })?;
        rows.collect()
    }

    pub fn get_sessions_for_date(&self, date: &str) -> rusqlite::Result<Vec<serde_json::Value>> {
        let start = format!("{date}T00:00:00");
        let end = format!("{date}T23:59:59");
        let mut stmt = self.conn.prepare(
            "SELECT id, started_at, ended_at, request_count FROM sessions WHERE started_at >= ?1 AND started_at < ?2 ORDER BY started_at DESC",
        )?;
        let rows = stmt.query_map(params![start, end], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "started_at": row.get::<_, String>(1)?,
                "ended_at": row.get::<_, Option<String>>(2)?,
                "request_count": row.get::<_, i64>(3)?,
            }))
        })?;
        rows.collect()
    }

    pub fn get_session_content(&self, session_id: &str) -> rusqlite::Result<Vec<RequestRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session_id, timestamp, COALESCE(model,''), COALESCE(resolved_model,''), COALESCE(provider,''),
                    COALESCE(direction,''), COALESCE(type,''), COALESCE(content,''), COALESCE(prompt_tokens,0), COALESCE(output_tokens,0),
                    tool_calls, error, duration_ms, COALESCE(attempts,1), COALESCE(cost,0), failover_events
             FROM requests WHERE session_id = ?1 ORDER BY timestamp ASC",
        )?;
        let rows = stmt.query_map(params![session_id], map_request_row)?;
        rows.collect()
    }

    pub fn search_sessions(
        &self,
        query: &str,
        limit: i64,
        offset: i64,
    ) -> rusqlite::Result<(Vec<serde_json::Value>, i64)> {
        let pattern = format!("%{query}%");
        let total: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM sessions WHERE id LIKE ?1",
            params![pattern],
            |r| r.get(0),
        )?;
        let mut stmt = self.conn.prepare(
            "SELECT id, started_at, ended_at, request_count FROM sessions WHERE id LIKE ?1 ORDER BY started_at DESC LIMIT ?2 OFFSET ?3",
        )?;
        let rows = stmt.query_map(params![pattern, limit, offset], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "started_at": row.get::<_, String>(1)?,
                "ended_at": row.get::<_, Option<String>>(2)?,
                "request_count": row.get::<_, i64>(3)?,
            }))
        })?;
        Ok((rows.collect::<rusqlite::Result<_>>()?, total))
    }

    pub fn search_logs(
        &self,
        query: &str,
        limit: i64,
        offset: i64,
    ) -> rusqlite::Result<(Vec<serde_json::Value>, i64)> {
        let pattern = format!("%{query}%");
        let total: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM logs WHERE msg LIKE ?1 OR meta LIKE ?1",
            params![pattern],
            |r| r.get(0),
        )?;
        let mut stmt = self.conn.prepare(
            "SELECT id, timestamp, level, msg, meta FROM logs WHERE msg LIKE ?1 OR meta LIKE ?1 ORDER BY timestamp DESC LIMIT ?2 OFFSET ?3",
        )?;
        let rows = stmt.query_map(params![pattern, limit, offset], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, i64>(0)?,
                "timestamp": row.get::<_, String>(1)?,
                "level": row.get::<_, String>(2)?,
                "msg": row.get::<_, String>(3)?,
                "meta": row.get::<_, Option<String>>(4)?,
            }))
        })?;
        Ok((rows.collect::<rusqlite::Result<_>>()?, total))
    }

    pub fn get_cost_aggregation(
        &self,
        period: &str,
        today_only: bool,
    ) -> rusqlite::Result<Vec<CostRow>> {
        let group_by = match period {
            "model" => "model",
            "provider" => "provider",
            _ => "substr(timestamp,1,10)",
        };
        let filter = if today_only {
            " AND date(timestamp) = date('now')"
        } else {
            ""
        };
        let sql = format!(
            "SELECT COALESCE({group_by},'') as key, COUNT(*) as requests,
                    COALESCE(SUM(prompt_tokens),0) as prompt_tokens,
                    COALESCE(SUM(output_tokens),0) as output_tokens,
                    COALESCE(SUM(cost),0) as total_cost
             FROM requests WHERE direction = 'outgoing' AND cost IS NOT NULL{filter}
             GROUP BY {group_by} ORDER BY total_cost DESC"
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map([], |row| {
            Ok(CostRow {
                key: row.get(0)?,
                requests: row.get(1)?,
                prompt_tokens: row.get(2)?,
                output_tokens: row.get(3)?,
                total_cost: row.get(4)?,
            })
        })?;
        rows.collect()
    }

    pub fn upsert_session(
        &self,
        id: &str,
        started_at: Option<&str>,
        ended_at: Option<&str>,
        request_count: Option<i64>,
    ) -> rusqlite::Result<()> {
        let exists: Option<String> = self
            .conn
            .query_row("SELECT id FROM sessions WHERE id = ?1", params![id], |r| {
                r.get(0)
            })
            .optional()?;
        if exists.is_some() {
            if let Some(ended) = ended_at {
                self.conn.execute(
                    "UPDATE sessions SET ended_at = ?1 WHERE id = ?2",
                    params![ended, id],
                )?;
            }
            if let Some(count) = request_count {
                self.conn.execute(
                    "UPDATE sessions SET request_count = ?1 WHERE id = ?2",
                    params![count, id],
                )?;
            }
        } else {
            let started = started_at
                .map(str::to_string)
                .unwrap_or_else(|| Utc::now().to_rfc3339());
            self.conn.execute(
                "INSERT OR IGNORE INTO sessions (id, started_at, ended_at, request_count) VALUES (?1, ?2, ?3, ?4)",
                params![id, started, ended_at, request_count.unwrap_or(0)],
            )?;
        }
        Ok(())
    }

    pub fn delete_session(&self, session_id: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "DELETE FROM request_snapshots WHERE request_id IN (SELECT id FROM requests WHERE session_id = ?1)",
            params![session_id],
        )?;
        self.conn.execute(
            "DELETE FROM requests WHERE session_id = ?1",
            params![session_id],
        )?;
        self.conn
            .execute("DELETE FROM sessions WHERE id = ?1", params![session_id])?;
        Ok(())
    }

    pub fn get_cost_by_day(&self, limit: i64) -> rusqlite::Result<Vec<CostRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT substr(timestamp,1,10) as key, COUNT(*) as requests,
                    COALESCE(SUM(prompt_tokens),0) as prompt_tokens,
                    COALESCE(SUM(output_tokens),0) as output_tokens,
                    COALESCE(SUM(cost),0) as total_cost
             FROM requests WHERE direction = 'outgoing'
             GROUP BY key ORDER BY key DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit], |row| {
            Ok(CostRow {
                key: row.get(0)?,
                requests: row.get(1)?,
                prompt_tokens: row.get(2)?,
                output_tokens: row.get(3)?,
                total_cost: row.get(4)?,
            })
        })?;
        rows.collect()
    }

    pub fn get_stats(&self, today_only: bool) -> rusqlite::Result<StatsSummary> {
        let sql = if today_only {
            "SELECT COUNT(*), COALESCE(SUM(prompt_tokens + output_tokens),0), COALESCE(SUM(prompt_tokens),0),
                    COALESCE(SUM(output_tokens),0), COALESCE(SUM(CASE WHEN tool_calls IS NOT NULL AND tool_calls != '' THEN 1 ELSE 0 END),0),
                    COALESCE(SUM(CASE WHEN type = 'error' THEN 1 ELSE 0 END),0), COALESCE(SUM(cost),0)
             FROM requests WHERE direction = 'outgoing' AND date(timestamp) = date('now')"
        } else {
            "SELECT COUNT(*), COALESCE(SUM(prompt_tokens + output_tokens),0), COALESCE(SUM(prompt_tokens),0),
                    COALESCE(SUM(output_tokens),0), COALESCE(SUM(CASE WHEN tool_calls IS NOT NULL AND tool_calls != '' THEN 1 ELSE 0 END),0),
                    COALESCE(SUM(CASE WHEN type = 'error' THEN 1 ELSE 0 END),0), COALESCE(SUM(cost),0)
             FROM requests WHERE direction = 'outgoing'"
        };
        self.conn.query_row(sql, [], |row| {
            let total_requests: i64 = row.get(0)?;
            Ok(StatsSummary {
                total_requests,
                requests: total_requests,
                total_tokens: row.get(1)?,
                prompt_tokens: row.get(2)?,
                output_tokens: row.get(3)?,
                total_tool_calls: row.get(4)?,
                errors: row.get(5)?,
                total_cost: row.get(6)?,
            })
        })
    }
}

fn map_request_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<RequestRecord> {
    Ok(RequestRecord {
        id: row.get(0)?,
        session_id: row.get(1)?,
        timestamp: row.get(2)?,
        model: row.get(3)?,
        resolved_model: row.get(4)?,
        provider: row.get(5)?,
        direction: row.get(6)?,
        kind: row.get(7)?,
        content: row.get(8)?,
        prompt_tokens: row.get(9)?,
        output_tokens: row.get(10)?,
        tool_calls: row.get(11)?,
        error: row.get(12)?,
        duration_ms: row.get(13)?,
        attempts: row.get(14)?,
        cost: row.get(15)?,
        failover_events: row.get(16)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn initializes_schema_stores_snapshots_searches_and_aggregates() {
        let db = GatewayDb::open_in_memory().unwrap();
        db.upsert_session("s1", Some("2026-12-21T01:00:00Z"), None, Some(1))
            .unwrap();
        db.insert_request(&RequestRecord {
            id: "r1:in".into(),
            session_id: Some("s1".into()),
            timestamp: "2026-12-21T01:00:00Z".into(),
            model: "demo".into(),
            resolved_model: String::new(),
            provider: String::new(),
            direction: "incoming".into(),
            kind: "text".into(),
            content: "hi".into(),
            attempts: 1,
            ..Default::default()
        })
        .unwrap();
        db.save_request_snapshot(
            "r1:in",
            &json!({ "contents": [{ "parts": [{ "text": "hi" }] }] }),
        )
        .unwrap();
        db.insert_request(&RequestRecord {
            id: "r1:out".into(),
            session_id: Some("s1".into()),
            timestamp: "2026-12-21T01:00:01Z".into(),
            model: "demo".into(),
            resolved_model: "gpt-4o".into(),
            provider: "openai".into(),
            direction: "outgoing".into(),
            kind: "text".into(),
            content: "hello".into(),
            prompt_tokens: 10,
            output_tokens: 5,
            cost: 0.02,
            attempts: 1,
            failover_events: Some("[]".into()),
            ..Default::default()
        })
        .unwrap();

        let replay = db.get_replay_request("r1:out").unwrap().unwrap();
        assert_eq!(replay.model, "demo");
        assert_eq!(replay.input["contents"][0]["parts"][0]["text"], "hi");

        let (found, total) = db.search_requests("hello", 10, 0).unwrap();
        assert_eq!(total, 1);
        assert_eq!(found[0].id, "r1:out");

        let stats = db.get_stats(false).unwrap();
        assert_eq!(stats.total_requests, 1);
        assert_eq!(stats.total_tokens, 15);
        assert_eq!(db.get_cost_by_day(10).unwrap().len(), 1);

        let log_id = db
            .insert_log("2026-12-21T01:00:00Z", "info", "started", None)
            .unwrap();
        assert!(log_id > 0);
        db.clear_logs().unwrap();

        db.delete_session("s1").unwrap();
        assert!(db.get_all_requests(10, 0).unwrap().is_empty());
    }
}
