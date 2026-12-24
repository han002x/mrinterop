//! Project, file upload, configuration, and deletion route handlers.

use super::auth::{owner, user};
use super::db::{
    db, delete_rows, ensure_idle, file_keys, finish_upload, list, purge_after_request,
    queue_deletes, resource, run_keys,
};
use super::{bad, err, id, internal, now, text, Result};
use crate::routes::Shared;
use crate::storage::{upload_key, upload_meta_key};
use axum::{
    extract::{Multipart, Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use rusqlite::params;
use serde_json::{json, Value};
use tokio::io::AsyncWriteExt;

pub async fn projects(State(st): State<Shared>, h: HeaderMap) -> Result<Json<Value>> {
    let u = user(&st, &h)?;
    if u["verified"] != true {
        return Err(err(
            StatusCode::FORBIDDEN,
            "Verify your email before opening projects.",
        ));
    }
    let c = db(&st)?;
    let mut s = c
        .prepare("SELECT data FROM projects WHERE owner=? ORDER BY rowid DESC")
        .map_err(internal)?;
    let rows = s
        .query_map([u["id"].as_str()], |r| r.get::<_, String>(0))
        .map_err(internal)?;
    let items: Vec<Value> = rows
        .map(|r| serde_json::from_str(&r.map_err(internal)?).map_err(internal))
        .collect::<Result<_>>()?;
    Ok(Json(json!({"projects":items})))
}
pub async fn create_project(
    State(st): State<Shared>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Json<Value>> {
    let u = user(&st, &h)?;
    if u["verified"] != true {
        return Err(err(StatusCode::FORBIDDEN, "Verify your email first."));
    }
    let name = text(&v, "name")?.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(bad("Enter a project name, up to 120 characters."));
    }
    let p = json!({"id":id(),"name":name,"createdAt":now()});
    db(&st)?
        .execute(
            "INSERT INTO projects VALUES(?,?,?)",
            params![p["id"].as_str(), u["id"].as_str(), p.to_string()],
        )
        .map_err(internal)?;
    Ok(Json(p))
}
pub async fn project(
    State(st): State<Shared>,
    Path(p): Path<String>,
    h: HeaderMap,
) -> Result<Json<Value>> {
    let mut project = owner(&st, &h, &p)?;
    project["files"] = json!(list(&st, &p, "file")?);
    project["configurations"] = json!(list(&st, &p, "config")?);
    project["conversions"] = json!(list(&st, &p, "run")?);
    Ok(Json(project))
}
pub async fn rename_project(
    State(st): State<Shared>,
    Path(p): Path<String>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Json<Value>> {
    let mut project = owner(&st, &h, &p)?;
    let name = text(&v, "name")?.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(bad("Enter a project name, up to 120 characters."));
    }
    project["name"] = json!(name);
    db(&st)?
        .execute(
            "UPDATE projects SET data=? WHERE id=?",
            params![project.to_string(), p],
        )
        .map_err(internal)?;
    Ok(Json(project))
}
pub async fn upload(
    State(st): State<Shared>,
    Path(p): Path<String>,
    h: HeaderMap,
    mut mp: Multipart,
) -> Result<Json<Value>> {
    owner(&st, &h, &p)?;
    while let Some(mut f) = mp.next_field().await.map_err(internal)? {
        if f.name() != Some("file") {
            continue;
        }
        let name = f
            .file_name()
            .unwrap_or("model")
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or("model")
            .to_owned();
        let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
        if !["rvt", "rfa", "rte", "rft", "dwg"].contains(&ext.as_str()) {
            return Err(bad("Choose an RVT-family or DWG source file."));
        }
        let key = id();
        let scratch = st.scratch().map_err(internal)?;
        let source = scratch.path().join("source");
        let metadata = scratch.path().join("metadata");
        let mut out = tokio::fs::File::create(&source).await.map_err(internal)?;
        let mut size = 0;
        while let Some(bytes) = f.chunk().await.map_err(internal)? {
            size += bytes.len();
            if size > st.max_upload {
                return Err(err(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "This file exceeds the upload limit.",
                ));
            }
            out.write_all(&bytes).await.map_err(internal)?;
        }
        out.shutdown().await.map_err(internal)?;
        drop(out);
        tokio::fs::write(&metadata, json!({"name":name}).to_string())
            .await
            .map_err(internal)?;
        let v = json!({"id":key,"name":name,"size":size,"source":if ext=="dwg"{"dwg"}else{"rvt"},"status":"queued","createdAt":now()});
        let keys = [upload_key(&key), upload_meta_key(&key)];
        let _upload = {
            let _queue = st.queue_lock.lock().await;
            owner(&st, &h, &p)?;
            // Journal the keys before writing so a restart can clean up abandoned uploads.
            let upload = st.protect_upload(&keys);
            queue_deletes(&db(&st)?, &keys)?;
            upload
        };
        st.storage
            .put_file(&keys[0], &source)
            .await
            .map_err(internal)?;
        st.storage
            .put_file(&keys[1], &metadata)
            .await
            .map_err(internal)?;
        let _queue = st.queue_lock.lock().await;
        owner(&st, &h, &p)?;
        finish_upload(&st, &p, &v, &keys)?;
        return Ok(Json(v));
    }
    Err(bad("Choose a file to upload."))
}
pub(super) async fn valid_mapping(st: &Shared, kind: &str, mapping: &Value) -> Result<()> {
    match kind {
        "rvt-glb" | "rvt-ifc" => {
            let format = if kind == "rvt-ifc" { "ifc" } else { "glb" };
            let result = crate::routes::run_worker(
                st,
                json!({
                    "name":"validate","query":{"format":format},"mapping":mapping
                }),
            )
            .await?;
            if result["valid"] != true {
                let issues = result["issues"]
                    .as_array()
                    .ok_or_else(|| internal("invalid mapping response"))?;
                if issues.iter().any(|issue| issue["path"] == "") {
                    return Err(bad("Invalid Revit mapping."));
                }
                return Err(bad(&issues
                    .iter()
                    .map(|issue| {
                        format!(
                            "{}: {}",
                            issue["path"].as_str().unwrap_or_default(),
                            issue["message"].as_str().unwrap_or_default()
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("; ")));
            }
            Ok(())
        }
        "dwg-glb" => {
            let object = mapping
                .as_object()
                .ok_or_else(|| bad("Invalid DWG mapping."))?;
            for key in [
                "meshes",
                "lines",
                "points",
                "records",
                "documentMetadata",
                "identity",
                "appearance",
            ] {
                if !object.get(key).is_some_and(Value::is_boolean) {
                    return Err(bad("Invalid DWG geometry settings."));
                }
            }
            for key in [
                "includeLayers",
                "excludeLayers",
                "includeClasses",
                "excludeClasses",
                "parameterNames",
                "groupBy",
            ] {
                if !object
                    .get(key)
                    .and_then(Value::as_array)
                    .is_some_and(|items| items.iter().all(Value::is_string))
                {
                    return Err(bad("Invalid DWG filter settings."));
                }
            }
            let groups = mapping["groupBy"].as_array().unwrap();
            let mut seen = std::collections::HashSet::new();
            if groups.iter().any(|group| {
                !matches!(group.as_str(), Some("layer" | "class")) || !seen.insert(group.as_str())
            }) {
                return Err(bad("Group by layer or class, at most once each."));
            }
            let name = text(mapping, "name")?;
            let remainder = ["{name}", "{handle}", "{layer}", "{class}"]
                .iter()
                .fold(name.to_owned(), |value, token| value.replace(token, ""));
            if name.trim().is_empty() || remainder.contains(['{', '}']) {
                return Err(bad(
                    "Use name, handle, layer or class tokens in object names.",
                ));
            }
            if !matches!(
                mapping["parameters"].as_str(),
                Some("all" | "none" | "filtered")
            ) || !mapping["rename"]
                .as_object()
                .is_some_and(|names| names.values().all(Value::is_string))
            {
                return Err(bad("Invalid DWG parameter settings."));
            }
            Ok(())
        }
        _ => Err(bad("Unsupported conversion format.")),
    }
}
pub async fn save_config(
    State(st): State<Shared>,
    Path(p): Path<String>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Json<Value>> {
    owner(&st, &h, &p)?;
    let name = text(&v, "name")?.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(bad("Enter a configuration name, up to 120 characters."));
    }
    let kind = text(&v, "kind")?;
    valid_mapping(&st, kind, &v["mapping"]).await?;
    let key = v["id"].as_str().map(str::to_owned).unwrap_or_else(id);
    let c = db(&st)?;
    c.execute_batch("BEGIN IMMEDIATE").map_err(internal)?;
    let previous = resource(&st, &p, &key, "config");
    let mut revisions = if v["id"].is_string() {
        { let previous = previous?; if previous["kind"] != kind { return Err(bad("A configuration's conversion format cannot change. Save a new configuration instead.")); } previous["revisions"].clone() }
            .as_array()
            .cloned()
            .unwrap_or_default()
    } else {
        vec![]
    };
    if v["id"].is_string() && v["baseRevision"].as_u64() != Some(revisions.len() as u64) {
        return Err(err(
            StatusCode::CONFLICT,
            "This configuration has a newer revision. Reload before saving.",
        ));
    }
    let revision = json!({"revision":revisions.len()+1,"mapping":v["mapping"],"createdAt":now()});
    revisions.push(revision);
    let doc = json!({"id":key,"name":name,"kind":kind,"revisions":revisions,"revision":revisions.len(),"mapping":v["mapping"]});
    c.execute(
        "INSERT INTO resources VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        params![key, p, "config", doc.to_string()],
    )
    .map_err(internal)?;
    c.execute_batch("COMMIT").map_err(internal)?;
    Ok(Json(doc))
}

pub async fn delete_project(
    State(st): State<Shared>,
    Path(p): Path<String>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let queue = st.queue_lock.lock().await;
    owner(&st, &h, &p)?;
    let files = list(&st, &p, "file")?;
    let runs = list(&st, &p, "run")?;
    ensure_idle(&files)?;
    ensure_idle(&runs)?;
    let mut keys = Vec::new();
    for file in &files {
        keys.extend(file_keys(text(file, "id")?));
    }
    keys.extend(runs.iter().flat_map(run_keys));
    delete_rows(&st, &p, &[], true, &keys)?;
    drop(queue);
    purge_after_request(&st, &keys).await;
    Ok(StatusCode::NO_CONTENT)
}
pub async fn delete_file(
    State(st): State<Shared>,
    Path((p, key)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let queue = st.queue_lock.lock().await;
    owner(&st, &h, &p)?;
    let file = resource(&st, &p, &key, "file")?;
    let runs: Vec<Value> = list(&st, &p, "run")?
        .into_iter()
        .filter(|r| r["fileId"] == file["id"])
        .collect();
    ensure_idle(&[file])?;
    ensure_idle(&runs)?;
    let mut ids: Vec<String> = runs
        .iter()
        .filter_map(|r| r["id"].as_str().map(str::to_owned))
        .collect();
    ids.push(key.clone());
    let mut keys = file_keys(&key);
    keys.extend(runs.iter().flat_map(run_keys));
    delete_rows(&st, &p, &ids, false, &keys)?;
    drop(queue);
    purge_after_request(&st, &keys).await;
    Ok(StatusCode::NO_CONTENT)
}
pub async fn delete_config(
    State(st): State<Shared>,
    Path((p, key)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<StatusCode> {
    owner(&st, &h, &p)?;
    resource(&st, &p, &key, "config")?;
    delete_rows(&st, &p, &[key], false, &[])?;
    Ok(StatusCode::NO_CONTENT)
}
pub async fn delete_run(
    State(st): State<Shared>,
    Path((p, key)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let queue = st.queue_lock.lock().await;
    owner(&st, &h, &p)?;
    let run = resource(&st, &p, &key, "run")?;
    ensure_idle(std::slice::from_ref(&run))?;
    let keys = run_keys(&run);
    delete_rows(&st, &p, &[key], false, &keys)?;
    drop(queue);
    purge_after_request(&st, &keys).await;
    Ok(StatusCode::NO_CONTENT)
}
