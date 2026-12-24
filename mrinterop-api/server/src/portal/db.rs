//! SQLite schema initialization, resource CRUD, and durable object cleanup.

use super::{err, internal, missing, text, Result};
use crate::routes::Shared;
use crate::storage::{output_key, prepared_key, upload_key, upload_meta_key};
use axum::http::StatusCode;
use rusqlite::{params, Connection};
use serde_json::Value;

pub(super) fn db(st: &Shared) -> Result<Connection> {
    let c = Connection::open(st.data.join("application.sqlite3")).map_err(internal)?;
    c.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(internal)?;
    c.execute_batch("PRAGMA foreign_keys=ON;")
        .map_err(internal)?;
    Ok(c)
}
pub fn init(st: &Shared) -> Result<()> {
    let mut c = db(st)?;
    c.execute_batch("PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,verified INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS tokens(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS resources(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects(id),kind TEXT NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS resource_project ON resources(project,kind);
 CREATE TABLE IF NOT EXISTS pending_object_deletes(key TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS throttle(key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires INTEGER NOT NULL);").map_err(internal)?;
    let tx = c.transaction().map_err(internal)?;
    let version: u32 = tx
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(internal)?;
    if version < 2 {
        tx.execute_batch(
            "ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
 PRAGMA user_version=2;",
        )
        .map_err(internal)?;
    }
    tx.commit().map_err(internal)?;
    Ok(())
}

pub(super) fn resource(st: &Shared, project: &str, key: &str, kind: &str) -> Result<Value> {
    let data: String = db(st)?
        .query_row(
            "SELECT data FROM resources WHERE id=? AND project=? AND kind=?",
            params![key, project, kind],
            |r| r.get(0),
        )
        .map_err(|_| missing())?;
    serde_json::from_str(&data).map_err(internal)
}
pub(super) fn put(st: &Shared, project: &str, kind: &str, v: &Value) -> Result<()> {
    db(st)?.execute("INSERT INTO resources(id,project,kind,data) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",params![text(v,"id")?,project,kind,v.to_string()]).map_err(internal)?;
    Ok(())
}
pub(super) fn list(st: &Shared, p: &str, kind: &str) -> Result<Vec<Value>> {
    let c = db(st)?;
    let mut s = c
        .prepare("SELECT data FROM resources WHERE project=? AND kind=? ORDER BY rowid DESC")
        .map_err(internal)?;
    let rows = s
        .query_map(params![p, kind], |r| r.get::<_, String>(0))
        .map_err(internal)?;
    rows.map(|r| serde_json::from_str(&r.map_err(internal)?).map_err(internal))
        .collect()
}

pub(super) fn file_keys(key: &str) -> Vec<String> {
    vec![
        upload_key(key),
        upload_meta_key(key),
        prepared_key(key),
        format!("prepared/{key}.part.glb"),
        format!("prepared/{key}.mapping.json"),
        format!("conversions/{key}.log"),
        format!("conversions/{key}-cleanup.json"),
    ]
}

pub(super) fn run_keys(run: &Value) -> Vec<String> {
    let key = run["id"].as_str().unwrap_or_default();
    let mut keys = vec![
        format!("conversions/{key}.log"),
        format!("conversions/{key}-cleanup.json"),
        output_key(key, "glb.part"),
    ];
    for job in [
        Some(key),
        run["result"]["jobId"].as_str().filter(|job| *job != key),
    ]
    .into_iter()
    .flatten()
    {
        for extension in ["glb", "ifc", "json"] {
            keys.push(output_key(job, extension));
        }
    }
    keys
}

pub(super) fn queue_deletes(c: &Connection, keys: &[String]) -> Result<()> {
    for key in keys {
        c.execute(
            "INSERT OR IGNORE INTO pending_object_deletes VALUES(?)",
            [key],
        )
        .map_err(internal)?;
    }
    Ok(())
}

pub(super) fn finish_upload(
    st: &Shared,
    project: &str,
    file: &Value,
    keys: &[String],
) -> Result<()> {
    let mut c = db(st)?;
    let tx = c.transaction().map_err(internal)?;
    tx.execute(
        "INSERT INTO resources VALUES(?,?,?,?)",
        params![text(file, "id")?, project, "file", file.to_string()],
    )
    .map_err(internal)?;
    for key in keys {
        tx.execute("DELETE FROM pending_object_deletes WHERE key=?", [key])
            .map_err(internal)?;
    }
    tx.commit().map_err(internal)
}

pub(super) async fn purge_after_request(st: &Shared, keys: &[String]) {
    // Deletion is committed. Bound the HTTP wait if the object store is down.
    // Any objects still in the journal are handled by the cleanup worker.
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), purge_objects(st, keys)).await;
}

pub(super) async fn purge_objects(st: &Shared, keys: &[String]) {
    for key in keys {
        if let Err(error) = purge_object(st, key).await {
            tracing::warn!(key, error=?error, "object deletion will be retried");
        }
    }
}

async fn purge_object(st: &Shared, key: &str) -> Result<()> {
    st.storage.delete(key).await.map_err(internal)?;
    db(st)?
        .execute("DELETE FROM pending_object_deletes WHERE key=?", [key])
        .map_err(internal)?;
    Ok(())
}

pub(super) async fn pending_deletes(st: &Shared) -> Result<Vec<String>> {
    let _queue = st.queue_lock.lock().await;
    let c = db(st)?;
    let mut query = c
        .prepare("SELECT key FROM pending_object_deletes ORDER BY rowid")
        .map_err(internal)?;
    let rows = query.query_map([], |row| row.get(0)).map_err(internal)?;
    let mut keys = rows
        .collect::<rusqlite::Result<Vec<String>>>()
        .map_err(internal)?;
    st.exclude_active_uploads(&mut keys);
    Ok(keys)
}

pub(super) fn ensure_idle(items: &[Value]) -> Result<()> {
    if items.iter().any(|v| v["status"] == "running") {
        return Err(err(
            StatusCode::CONFLICT,
            "Wait for running processing to finish before deleting.",
        ));
    }
    Ok(())
}
pub(super) fn delete_rows(
    st: &Shared,
    p: &str,
    ids: &[String],
    project: bool,
    keys: &[String],
) -> Result<()> {
    let mut c = db(st)?;
    let tx = c.transaction().map_err(internal)?;
    queue_deletes(&tx, keys)?;
    for id in ids {
        tx.execute(
            "DELETE FROM resources WHERE id=? AND project=?",
            params![id, p],
        )
        .map_err(internal)?;
    }
    if project {
        tx.execute("DELETE FROM resources WHERE project=?", params![p])
            .map_err(internal)?;
        tx.execute("DELETE FROM projects WHERE id=?", params![p])
            .map_err(internal)?;
    }
    tx.commit().map_err(internal)
}
