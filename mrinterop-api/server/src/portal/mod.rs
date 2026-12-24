//! Account-owned projects, immutable revisions and durable conversion tasks.

mod auth;
mod db;
mod migration;
mod projects;
mod runs;
#[cfg(test)]
mod tests;
mod worker;

pub use auth::{auth, auth_get, bootstrap_admin, origin};
pub use db::init;
pub use migration::migrate_storage;
pub use projects::{
    create_project, delete_config, delete_file, delete_project, delete_run, project, projects,
    rename_project, save_config, upload,
};
pub use runs::{download, inspect, node, prepared, preview, retry, retry_file, run, start_run};
pub use worker::{launch, worker};

use crate::routes::{ApiError, Shared};
use axum::http::StatusCode;
use rand::RngCore;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};

type Result<T> = std::result::Result<T, ApiError>;
fn err(code: StatusCode, text: &str) -> ApiError {
    ApiError::new(code, text)
}
fn bad(text: &str) -> ApiError {
    err(StatusCode::BAD_REQUEST, text)
}
fn missing() -> ApiError {
    err(StatusCode::NOT_FOUND, "This item could not be found.")
}
pub(crate) fn internal(e: impl std::fmt::Display) -> ApiError {
    tracing::error!(error=%e,"project storage error");
    err(
        StatusCode::INTERNAL_SERVER_ERROR,
        "We could not complete this request. Please try again.",
    )
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn digest(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}
fn text<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| bad(&format!("Missing {key}.")))
}

pub fn router() -> axum::Router<Shared> {
    use axum::routing::{delete, get, post};
    axum::Router::new()
        .route("/api/auth/session", get(auth_get))
        .route("/api/auth/{action}", post(auth))
        .route("/api/projects", get(projects).post(create_project))
        .route(
            "/api/projects/{project}",
            get(project).patch(rename_project).delete(delete_project),
        )
        .route("/api/projects/{project}/files", post(upload))
        .route(
            "/api/projects/{project}/files/{file}",
            get(inspect).delete(delete_file),
        )
        .route(
            "/api/projects/{project}/files/{file}/prepared",
            get(prepared),
        )
        .route(
            "/api/projects/{project}/files/{file}/preview",
            post(preview),
        )
        .route(
            "/api/projects/{project}/files/{file}/nodes/{element}",
            post(node),
        )
        .route(
            "/api/projects/{project}/files/{file}/retry",
            post(retry_file),
        )
        .route("/api/projects/{project}/configurations", post(save_config))
        .route(
            "/api/projects/{project}/configurations/{configuration}",
            delete(delete_config),
        )
        .route("/api/projects/{project}/conversions", post(start_run))
        .route(
            "/api/projects/{project}/conversions/{run}",
            get(run).delete(delete_run),
        )
        .route(
            "/api/projects/{project}/conversions/{run}/retry",
            post(retry),
        )
        .route(
            "/api/projects/{project}/conversions/{run}/output",
            get(download),
        )
        .layer(axum::middleware::from_fn(origin))
}
