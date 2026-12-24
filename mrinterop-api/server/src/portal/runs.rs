//! Conversion run, output download, inspection, and preview route handlers.

use super::auth::owner;
use super::db::{put, resource};
use super::projects::valid_mapping;
use super::{bad, id, internal, missing, now, text, Result};
use crate::routes::{self, Shared};
use crate::storage::prepared_key;
use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::{json, Value};

pub async fn start_run(
    State(st): State<Shared>,
    Path(p): Path<String>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Response> {
    owner(&st, &h, &p)?;
    let f = resource(&st, &p, text(&v, "fileId")?, "file")?;
    if f["status"] != "ready" {
        return Err(bad("Wait for this file to finish preparing."));
    }
    let (kind, mapping, label) = if let Some(cid) = v["configurationId"].as_str() {
        let c = resource(&st, &p, cid, "config")?;
        let rev = v["revision"]
            .as_u64()
            .unwrap_or(c["revision"].as_u64().unwrap_or(1));
        let r = c["revisions"]
            .as_array()
            .and_then(|rs| rs.iter().find(|r| r["revision"] == rev))
            .ok_or_else(missing)?;
        (
            text(&c, "kind")?.to_owned(),
            r["mapping"].clone(),
            json!({"id":cid,"name":c["name"],"revision":rev}),
        )
    } else {
        let kind = text(&v, "kind")?.to_owned();
        let mapping = if kind == "dwg-glb" {
            json!({"meshes":true,"lines":true,"points":true,"records":true,"documentMetadata":true,"includeLayers":[],"excludeLayers":[],"includeClasses":[],"excludeClasses":[],"groupBy":["layer"],"name":"{name}","parameters":"all","parameterNames":[],"rename":{},"identity":true,"appearance":true})
        } else {
            routes::run_worker(&st, json!({"name":"default"})).await?
        };
        (kind, mapping, json!({"name":"Default configuration"}))
    };
    valid_mapping(&st, &kind, &mapping).await?;
    if !kind.starts_with(text(&f, "source")?) {
        return Err(bad(
            "Choose a configuration compatible with this source file.",
        ));
    }
    let run = json!({"id":id(),"fileId":f["id"],"sourceName":f["name"],"kind":kind,"mapping":mapping,"configuration":label,"status":"queued","createdAt":now()});
    let _queue = st.queue_lock.lock().await;
    owner(&st, &h, &p)?;
    if resource(&st, &p, text(&f, "id")?, "file")?["status"] != "ready" {
        return Err(bad("Wait for this file to finish preparing."));
    }
    put(&st, &p, "run", &run)?;
    Ok((StatusCode::ACCEPTED, Json(run)).into_response())
}
pub async fn run(
    State(st): State<Shared>,
    Path((p, key)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<Json<Value>> {
    owner(&st, &h, &p)?;
    Ok(Json(resource(&st, &p, &key, "run")?))
}
pub async fn retry(
    State(st): State<Shared>,
    Path((p, key)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<Response> {
    owner(&st, &h, &p)?;
    let _queue = st.queue_lock.lock().await;
    let mut v = resource(&st, &p, &key, "run")?;
    if v["status"] != "failed" {
        return Err(bad("Only failed runs can be retried."));
    }
    v["id"] = json!(id());
    v["status"] = json!("queued");
    v["createdAt"] = json!(now());
    let fields = v.as_object_mut().unwrap();
    for field in ["error", "startedAt", "finishedAt"] {
        fields.remove(field);
    }
    fields.remove("result");
    put(&st, &p, "run", &v)?;
    Ok((StatusCode::ACCEPTED, Json(v)).into_response())
}
pub async fn download(
    State(st): State<Shared>,
    Path((p, key)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<Response> {
    owner(&st, &h, &p)?;
    let run = resource(&st, &p, &key, "run")?;
    if run["status"] != "succeeded" {
        return Err(missing());
    }
    let result = &run["result"];
    let format = if run["kind"] == "rvt-ifc" {
        "ifc"
    } else {
        "glb"
    };
    crate::download::output(
        State(st),
        Path(format!("{}.{}", text(result, "jobId")?, format)),
    )
    .await
}
pub async fn inspect(
    State(st): State<Shared>,
    Path((p, key)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<Json<Value>> {
    owner(&st, &h, &p)?;
    let file = resource(&st, &p, &key, "file")?;
    Ok(Json(file["inspection"].clone()))
}
pub async fn prepared(
    State(st): State<Shared>,
    Path((p, key)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<Response> {
    owner(&st, &h, &p)?;
    resource(&st, &p, &key, "file")?;
    let object = st
        .storage
        .get(&prepared_key(&key))
        .await
        .map_err(internal)?
        .ok_or_else(missing)?;
    Ok((
        [
            (header::CONTENT_TYPE, "model/gltf-binary".to_string()),
            (header::CONTENT_LENGTH, object.meta.size.to_string()),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        Body::from_stream(object.into_stream()),
    )
        .into_response())
}
pub async fn preview(
    State(st): State<Shared>,
    Path((p, key)): Path<(String, String)>,
    h: HeaderMap,
    query: axum::extract::Query<routes::PreviewQuery>,
    body: Option<Json<Value>>,
) -> Result<Json<Value>> {
    owner(&st, &h, &p)?;
    resource(&st, &p, &key, "file")?;
    routes::preview(State(st), Path(key), query, body).await
}
pub async fn node(
    State(st): State<Shared>,
    Path((p, key, eid)): Path<(String, String, i64)>,
    h: HeaderMap,
    query: axum::extract::Query<routes::FormatQuery>,
    body: Option<Json<Value>>,
) -> Result<Json<Value>> {
    owner(&st, &h, &p)?;
    resource(&st, &p, &key, "file")?;
    routes::node(State(st), Path((key, eid)), query, body).await
}
pub async fn retry_file(
    State(st): State<Shared>,
    Path((p, key)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<Json<Value>> {
    owner(&st, &h, &p)?;
    let _queue = st.queue_lock.lock().await;
    let mut v = resource(&st, &p, &key, "file")?;
    if v["status"] != "failed" {
        return Err(bad("Only failed files can be retried."));
    }
    v["status"] = json!("queued");
    let fields = v.as_object_mut().unwrap();
    for field in ["error", "startedAt", "finishedAt"] {
        fields.remove(field);
    }
    put(&st, &p, "file", &v)?;
    Ok(Json(v))
}
