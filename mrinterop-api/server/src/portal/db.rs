//! SQLite schema initialization, resource CRUD, and disk cleanup helpers.

use super::{err, internal, missing, text, Result};
use crate::routes::Shared;
use axum::http::StatusCode;
use rusqlite::{params, Connection};
use serde_json::Value;
use std::path::PathBuf;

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

pub(super) fn remove_files(paths: &[PathBuf]) {
    for path in paths {
        if let Err(e) = std::fs::remove_file(path) {
            if e.kind() != std::io::ErrorKind::NotFound {
                tracing::warn!(path=%path.display(),error=%e,"could not remove file");
            }
        }
    }
}
pub(super) fn file_paths(st: &Shared, key: &str) -> Vec<PathBuf> {
    let prepared = st.data.join("prepared");
    let logs = st.data.join("conversions");
    vec![
        st.upload_path(key),
        st.upload_meta_path(key),
        prepared.join(format!("{key}.glb")),
        prepared.join(format!("{key}.part.glb")),
        prepared.join(format!("{key}.mapping.json")),
        logs.join(format!("{key}.log")),
        logs.join(format!("{key}-cleanup.json")),
    ]
}
pub(super) fn run_paths(st: &Shared, run: &Value) -> Vec<PathBuf> {
    let key = run["id"].as_str().unwrap_or_default();
    let logs = st.data.join("conversions");
    let outputs = st.data.join("outputs");
    let mut paths = vec![
        logs.join(format!("{key}.log")),
        logs.join(format!("{key}-cleanup.json")),
        outputs.join(format!("{key}.glb.part")),
    ];
    for job in [run["result"]["jobId"].as_str(), Some(key)]
        .into_iter()
        .flatten()
    {
        paths.push(outputs.join(format!("{job}.glb")));
        paths.push(outputs.join(format!("{job}.ifc")));
        paths.push(outputs.join(format!("{job}.json")));
    }
    paths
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
pub(super) fn delete_rows(st: &Shared, p: &str, ids: &[String], project: bool) -> Result<()> {
    let mut c = db(st)?;
    let tx = c.transaction().map_err(internal)?;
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
