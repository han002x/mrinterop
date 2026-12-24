//! Durable background conversion queue, recovery, and resource-guarded worker.

use super::db::{db, pending_deletes, purge_objects, put, resource};
use super::{bad, internal, missing, now, text, Result};
use crate::routes::{self, Shared};
use crate::storage::{self, output_key, prepared_key};
use axum::response::IntoResponse;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tokio::fs;

pub fn launch(st: Shared) {
    let cleanup = st.clone();
    tokio::spawn(async move {
        loop {
            let pending = {
                let _queue = cleanup.queue_lock.lock().await;
                pending_deletes(&cleanup)
            };
            match pending {
                Ok(keys) => purge_objects(&cleanup, &keys).await,
                Err(error) => tracing::error!(?error, "could not read pending object deletes"),
            }
            tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        }
    });
    tokio::spawn(async move {
        let recovered = {
            let _queue = st.queue_lock.lock().await;
            recover(&st)
        };
        if let Err(e) = recovered {
            tracing::error!(error=?e.into_response().status(),"queue recovery failed");
            return;
        }
        loop {
            if let Err(e) = tick(&st).await {
                tracing::error!(status=?e.into_response().status(),"queue error");
            }
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
    });
}
fn tasks(st: &Shared) -> Result<Vec<(String, String, Value)>> {
    let c = db(st)?;
    let mut s = c
        .prepare(
            "SELECT project,kind,data FROM resources WHERE kind IN ('file','run') ORDER BY rowid",
        )
        .map_err(internal)?;
    let rows = s
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(internal)?;
    rows.map(|r| {
        let (p, k, v) = r.map_err(internal)?;
        Ok((p, k, serde_json::from_str(&v).map_err(internal)?))
    })
    .collect()
}
fn recover(st: &Shared) -> Result<()> {
    for (p, k, mut v) in tasks(st)? {
        if v["status"] == "running" {
            v["status"] = json!("failed");
            v["error"] = json!("The service restarted during processing. Please retry.");
            put(st, &p, &k, &v)?;
        }
    }
    Ok(())
}
struct GuardProcess(tokio::process::Child);
impl Drop for GuardProcess {
    fn drop(&mut self) {
        #[cfg(unix)]
        if let Some(pid) = self.0.id() {
            unsafe {
                libc::kill(pid as i32, libc::SIGTERM);
            }
        }
        #[cfg(not(unix))]
        {
            let _ = self.0.start_kill();
        }
    }
}
fn root() -> PathBuf {
    std::env::var_os("MRINTEROP_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."))
}

async fn tick(st: &Shared) -> Result<()> {
    let (project, kind, mut job) = {
        let _queue = st.queue_lock.lock().await;
        let next = tasks(st)?
            .into_iter()
            .find(|(_, _, job)| job["status"] == "queued");
        let Some((project, kind, mut job)) = next else {
            return Ok(());
        };
        job["status"] = json!("running");
        job["startedAt"] = json!(now());
        put(st, &project, &kind, &job)?;
        (project, kind, job)
    };

    let key = text(&job, "id")?;
    match process(st, key, &kind, &job).await {
        Ok(value) => {
            job[if kind == "file" {
                "inspection"
            } else {
                "result"
            }] = value;
            job["status"] = json!(if kind == "file" { "ready" } else { "succeeded" });
        }
        Err(error) => {
            tracing::warn!(key, ?error, "processing failed");
            job["status"] = json!("failed");
            job["error"] = json!("Processing failed or exceeded its resource/time limit. Check the source and mapping, then retry.");
        }
    }
    job["finishedAt"] = json!(now());
    put(st, &project, &kind, &job)
}

async fn process(st: &Shared, key: &str, kind: &str, job: &Value) -> Result<Value> {
    let scratch = tempfile::tempdir().map_err(internal)?;
    let path = scratch.path();
    let log_path = path.join("worker.log");
    let outcome = guarded_worker(st, key, path, &log_path).await;
    if log_path.is_file() {
        st.storage
            .put_file(&format!("conversions/{key}.log"), &log_path)
            .await
            .map_err(internal)?;
    }
    outcome?;

    let result = fs::read(path.join("result.json")).await.map_err(internal)?;
    let mut result: Value = serde_json::from_slice(&result).map_err(internal)?;
    if kind == "file" {
        if job["source"] == "dwg" {
            let object = prepared_key(key);
            st.storage
                .put_file(&object, &path.join(&object))
                .await
                .map_err(internal)?;
        }
    } else {
        // Older Revit exports have a separate worker-generated job ID.
        // New exports use the run ID as their durable object key.
        let worker_job = text(&result, "jobId")?;
        let extension = if job["kind"] == "rvt-ifc" {
            "ifc"
        } else {
            "glb"
        };
        let artifact = path.join(output_key(worker_job, extension));
        let metadata = path.join(output_key(worker_job, "json"));
        let mut info: Value = serde_json::from_slice(&fs::read(&metadata).await.map_err(internal)?)
            .map_err(internal)?;
        info["jobId"] = json!(key);
        fs::write(&metadata, info.to_string())
            .await
            .map_err(internal)?;
        st.storage
            .put_file(&output_key(key, "json"), &metadata)
            .await
            .map_err(internal)?;
        st.storage
            .put_file(&output_key(key, extension), &artifact)
            .await
            .map_err(internal)?;
        result["jobId"] = json!(key);
    }
    Ok(result)
}

async fn guarded_worker(st: &Shared, key: &str, scratch: &Path, log_path: &Path) -> Result<()> {
    let log = std::fs::File::create(log_path).map_err(internal)?;
    let mut command = tokio::process::Command::new("python3");
    #[cfg(target_os = "linux")]
    unsafe {
        command.pre_exec(|| {
            if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) != 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let child = command
        .arg(root().join("scripts/with_resource_reserve.py"))
        .arg("--storage")
        .arg(scratch)
        .arg("--storage")
        .arg(&st.data)
        .arg("--")
        .arg(std::env::current_exe().map_err(internal)?)
        .args(["--portal-worker", key])
        .arg(scratch)
        .env("MRINTEROP_DATA_DIR", &st.data)
        .stdout(log.try_clone().map_err(internal)?)
        .stderr(log)
        .spawn()
        .map_err(internal)?;
    let mut guard = GuardProcess(child);
    let child = &mut guard.0;
    match tokio::time::timeout(std::time::Duration::from_secs(600), child.wait()).await {
        Ok(Ok(status)) if status.success() => Ok(()),
        Ok(Ok(status)) => Err(internal(status)),
        Ok(Err(error)) => Err(internal(error)),
        Err(error) => {
            #[cfg(unix)]
            if let Some(pid) = child.id() {
                unsafe {
                    libc::kill(pid as i32, libc::SIGTERM);
                }
            }
            let _ = tokio::time::timeout(std::time::Duration::from_secs(5), child.wait()).await;
            let _ = child.kill().await;
            Err(internal(error))
        }
    }
}

pub async fn worker(st: Shared, key: &str, scratch: &Path) -> Result<()> {
    let (project, kind, job) = tasks(&st)?
        .into_iter()
        .find(|(_, _, job)| job["id"] == key)
        .ok_or_else(missing)?;
    let result = work(&st, &project, &kind, &job, scratch).await;
    match result {
        Ok(value) => fs::write(scratch.join("result.json"), value.to_string())
            .await
            .map_err(internal),
        Err(error) => {
            let response = error.into_response();
            let status = response.status();
            let bytes = axum::body::to_bytes(response.into_body(), 65536)
                .await
                .unwrap_or_default();
            tracing::error!(detail=%String::from_utf8_lossy(&bytes), "conversion failed");
            Err(super::err(status, "Conversion failed."))
        }
    }
}

async fn work(
    st: &Shared,
    project: &str,
    kind: &str,
    job: &Value,
    scratch: &Path,
) -> Result<Value> {
    let key = text(job, "id")?;
    if kind == "file" {
        routes::stage_upload(st, scratch, key).await?;
        if job["source"] == "rvt" {
            return routes::run_worker_at(st, scratch, json!({"name":"inspect","id":key})).await;
        }
        fs::create_dir_all(scratch.join("prepared"))
            .await
            .map_err(internal)?;
        routes::run_worker_at(st, scratch, json!({"name":"prepare_dwg","id":key})).await?;
        return Ok(json!({"name":job["name"],"source":"dwg"}));
    }

    let file = resource(st, project, text(job, "fileId")?, "file")?;
    let file_id = text(&file, "id")?;
    let url = format!("/api/projects/{project}/conversions/{key}/output");
    if file["source"] == "rvt" {
        routes::stage_upload(st, scratch, file_id).await?;
        let format = if job["kind"] == "rvt-ifc" {
            "ifc"
        } else {
            "glb"
        };
        let mut result = routes::run_worker_at(
            st, scratch,
            json!({"name":"convert","id":file_id,"body":{"mapping":job["mapping"],"format":format}}),
        ).await?;
        result["url"] = json!(url);
        return Ok(result);
    }

    let prepared = prepared_key(file_id);
    storage::stage(&*st.storage, scratch, &prepared)
        .await
        .map_err(internal)?;
    fs::create_dir_all(scratch.join("outputs"))
        .await
        .map_err(internal)?;
    let output = scratch.join(output_key(key, "glb"));
    let mapping = scratch.join("mapping.json");
    fs::write(&mapping, job["mapping"].to_string())
        .await
        .map_err(internal)?;
    let status = tokio::process::Command::new("node")
        .arg("--experimental-strip-types")
        .arg(root().join("viewer/workers/map-dwg.mjs"))
        .arg(scratch.join(prepared))
        .arg(&mapping)
        .arg(&output)
        .kill_on_drop(true)
        .status()
        .await
        .map_err(internal)?;
    if !status.success() {
        return Err(bad("The drawing mapping could not be applied."));
    }
    let bytes = fs::metadata(&output).await.map_err(internal)?.len();
    let result = json!({"jobId":key,"sourceName":file["name"],"bytes":bytes,"url":url,"stats":{}});
    fs::write(scratch.join(output_key(key, "json")), result.to_string())
        .await
        .map_err(internal)?;
    Ok(result)
}
