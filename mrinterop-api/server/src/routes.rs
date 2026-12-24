//! Public HTTP handlers for the installed MrInterop worker.
use crate::state::{AppState, OutputFormat};
use crate::storage::{self, upload_key, upload_meta_key};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{ffi::OsString, path::Path as FsPath, process::Stdio, sync::Arc, time::Duration};
use tokio::io::AsyncWriteExt;

pub type Shared = Arc<AppState>;
type ApiResult<T> = Result<T, ApiError>;

#[derive(Debug)]
pub struct ApiError(StatusCode, Value);

impl ApiError {
    pub fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self(status, json!({"error":message.into()}))
    }

    pub fn not_found(what: &str) -> Self {
        Self::new(StatusCode::NOT_FOUND, format!("{what} not found"))
    }

    fn unavailable(error: impl std::fmt::Display) -> Self {
        tracing::error!(%error, "MrInterop worker unavailable");
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "The conversion worker is unavailable.",
        )
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(self.1)).into_response()
    }
}

#[derive(Deserialize)]
struct WorkerResponse {
    status: u16,
    body: Value,
}

pub async fn run_worker(st: &AppState, operation: Value) -> ApiResult<Value> {
    let scratch = tempfile::tempdir().map_err(ApiError::unavailable)?;
    run_worker_at(st, scratch.path(), operation).await
}

pub async fn stage_upload(st: &AppState, scratch: &FsPath, id: &str) -> ApiResult<()> {
    storage::stage(&*st.storage, scratch, &upload_key(id))
        .await
        .map_err(ApiError::unavailable)?;
    storage::stage_if_present(&*st.storage, scratch, &upload_meta_key(id))
        .await
        .map_err(ApiError::unavailable)?;
    Ok(())
}

pub async fn run_worker_at(st: &AppState, data: &FsPath, operation: Value) -> ApiResult<Value> {
    let binary =
        std::env::var_os("MRINTEROP_CLI_PATH").unwrap_or_else(|| OsString::from("mrinterop"));
    let payload = serde_json::to_vec(&json!({"data":data,"operation":operation}))
        .map_err(ApiError::unavailable)?;
    let result = tokio::time::timeout(Duration::from_secs(600), async {
        let _permit = st
            .parser_slots
            .acquire()
            .await
            .map_err(ApiError::unavailable)?;
        let mut command = tokio::process::Command::new(binary);
        command
            .arg("api-worker-v1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(target_os = "linux")]
        {
            let parent = std::process::id();
            // The durable queue can kill its child after a timeout. The parser
            // must exit with that child, including if it exits during spawn.
            unsafe {
                command.pre_exec(move || {
                    if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) == -1 {
                        return Err(std::io::Error::last_os_error());
                    }
                    if libc::getppid() as u32 != parent {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::BrokenPipe,
                            "worker parent exited",
                        ));
                    }
                    Ok(())
                });
            }
        }
        let mut child = command.spawn().map_err(ApiError::unavailable)?;
        let mut input = child.stdin.take().expect("piped worker stdin");
        input
            .write_all(&payload)
            .await
            .map_err(ApiError::unavailable)?;
        drop(input);
        child
            .wait_with_output()
            .await
            .map_err(ApiError::unavailable)
    })
    .await
    .map_err(ApiError::unavailable)??;
    if !result.status.success() {
        return Err(ApiError::unavailable(result.status));
    }
    let response: WorkerResponse =
        serde_json::from_slice(&result.stdout).map_err(ApiError::unavailable)?;
    let status = StatusCode::from_u16(response.status).map_err(ApiError::unavailable)?;
    if status.is_success() {
        Ok(response.body)
    } else {
        if status.is_server_error() {
            return Err(ApiError::unavailable(response.body));
        }
        Err(ApiError(status, response.body))
    }
}

pub async fn health() -> Json<Value> {
    Json(json!({"ok":true,"server":env!("CARGO_PKG_VERSION")}))
}

pub async fn available() -> Json<Value> {
    Json(json!({"converters":[
        {"source":"dwg","output":"glb","contentType":"application/octet-stream"},
        {"source":"rvt","output":"glb","outputs":["glb","ifc"],"contentType":"multipart/form-data"}
    ]}))
}

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct FormatQuery {
    #[serde(default)]
    pub format: OutputFormat,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct PreviewQuery {
    #[serde(default)]
    format: OutputFormat,
    offset: Option<usize>,
    limit: Option<usize>,
    show: Option<String>,
    q: Option<String>,
}

pub async fn default_mapping(
    State(st): State<Shared>,
    Query(_): Query<FormatQuery>,
) -> ApiResult<Json<Value>> {
    run_worker(&st, json!({"name":"default"})).await.map(Json)
}

pub async fn mapping_schema(
    State(st): State<Shared>,
    Query(_): Query<FormatQuery>,
) -> ApiResult<Json<Value>> {
    run_worker(&st, json!({"name":"schema"})).await.map(Json)
}

pub async fn validate(
    State(st): State<Shared>,
    Query(query): Query<FormatQuery>,
    Json(mapping): Json<Value>,
) -> ApiResult<Json<Value>> {
    run_worker(
        &st,
        json!({"name":"validate","query":query,"mapping":mapping}),
    )
    .await
    .map(Json)
}

pub async fn preview(
    State(st): State<Shared>,
    Path(id): Path<String>,
    Query(query): Query<PreviewQuery>,
    body: Option<Json<Value>>,
) -> ApiResult<Json<Value>> {
    let scratch = tempfile::tempdir().map_err(ApiError::unavailable)?;
    stage_upload(&st, scratch.path(), &id).await?;
    run_worker_at(
        &st,
        scratch.path(),
        json!({"name":"preview","id":id,"query":query,"mapping":body.map(|v| v.0)}),
    )
    .await
    .map(Json)
}

pub async fn node(
    State(st): State<Shared>,
    Path((id, element)): Path<(String, i64)>,
    Query(query): Query<FormatQuery>,
    body: Option<Json<Value>>,
) -> ApiResult<Json<Value>> {
    let scratch = tempfile::tempdir().map_err(ApiError::unavailable)?;
    stage_upload(&st, scratch.path(), &id).await?;
    run_worker_at(
        &st,
        scratch.path(),
        json!({"name":"node","id":id,"element":element,"query":query,"mapping":body.map(|v| v.0)}),
    )
    .await
    .map(Json)
}
