//! Durable background conversion queue, recovery, and resource-guarded worker.

use super::db::{db, put, resource};
use super::{bad, internal, missing, now, text, Result};
use crate::routes::{self, Shared};
use axum::response::IntoResponse;
use serde_json::{json, Value};
use std::path::PathBuf;

pub fn launch(st: Shared) {
    tokio::spawn(async move {
        if let Err(e) = recover(&st) {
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
            cleanup_scratch(st, text(&v, "id")?)?;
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
fn cleanup_scratch(st: &Shared, key: &str) -> Result<()> {
    let mut deleted = Vec::new();
    for path in [
        st.data.join("prepared").join(format!("{key}.mapping.json")),
        st.data.join("prepared").join(format!("{key}.part.glb")),
        st.data.join("outputs").join(format!("{key}.glb.part")),
    ] {
        if let Ok(meta) = std::fs::metadata(&path) {
            std::fs::remove_file(&path).map_err(internal)?;
            deleted.push(json!({"path":path,"bytes":meta.len()}));
        }
    }
    if !deleted.is_empty() {
        std::fs::create_dir_all(st.data.join("conversions")).map_err(internal)?;
        std::fs::write(
            st.data
                .join("conversions")
                .join(format!("{key}-cleanup.json")),
            json!({"deleted":deleted,"at":now()}).to_string(),
        )
        .map_err(internal)?;
    }
    Ok(())
}
async fn tick(st: &Shared) -> Result<()> {
    let next = tasks(st)?
        .into_iter()
        .find(|(_, _, v)| v["status"] == "queued");
    let Some((p, k, mut v)) = next else {
        return Ok(());
    };
    v["status"] = json!("running");
    v["startedAt"] = json!(now());
    put(st, &p, &k, &v)?;
    let root = std::env::var_os("MRINTEROP_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."));
    let logs = st.data.join("conversions");
    tokio::fs::create_dir_all(&logs).await.map_err(internal)?;
    let log =
        std::fs::File::create(logs.join(format!("{}.log", text(&v, "id")?))).map_err(internal)?;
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
    let child_result = command
        .arg(root.join("scripts/with_resource_reserve.py"))
        .arg("--storage")
        .arg(&st.data)
        .arg("--")
        .arg(std::env::current_exe().map_err(internal)?)
        .args(["--portal-worker", text(&v, "id")?])
        .env("MRINTEROP_DATA_DIR", &st.data)
        .stdout(log.try_clone().map_err(internal)?)
        .stderr(log)
        .spawn();
    let child = match child_result {
        Ok(child) => child,
        Err(error) => {
            v["status"] = json!("failed");
            v["error"] = json!("The processing worker could not start. Please retry.");
            put(st, &p, &k, &v)?;
            return Err(internal(error));
        }
    };
    let mut guard = GuardProcess(child);
    let child = &mut guard.0;
    let outcome = tokio::time::timeout(std::time::Duration::from_secs(600), child.wait()).await;
    let ok = matches!(outcome,Ok(Ok(status)) if status.success());
    if !ok {
        #[cfg(unix)]
        if let Some(pid) = child.id() {
            unsafe {
                libc::kill(pid as i32, libc::SIGTERM);
            }
        }
        let _ = tokio::time::timeout(std::time::Duration::from_secs(5), child.wait()).await;
        let _ = child.kill().await;
        let mut failed = resource(st, &p, text(&v, "id")?, &k)?;
        failed["status"] = json!("failed");
        if failed["error"].is_null() {
            failed["error"] =
                json!("Processing stopped or exceeded its resource/time limit. Please retry.");
        }
        cleanup_scratch(st, text(&v, "id")?)?;
        put(st, &p, &k, &failed)?;
    }
    Ok(())
}
pub async fn worker(st: Shared, key: &str) -> Result<()> {
    let (p, k, mut v) = tasks(&st)?
        .into_iter()
        .find(|(_, _, v)| v["id"] == key)
        .ok_or_else(missing)?;
    let result = work(&st, &p, &k, &v).await;
    match result {
        Ok(output) => {
            v[if k == "file" { "inspection" } else { "result" }] = output;
            v["status"] = json!(if k == "file" { "ready" } else { "succeeded" });
        }
        Err(e) => {
            v["status"] = json!("failed");
            let response = e.into_response();
            let bytes = axum::body::to_bytes(response.into_body(), 65536)
                .await
                .unwrap_or_default();
            tracing::error!(detail=%String::from_utf8_lossy(&bytes),"conversion failed");
            v["error"]=json!("The source or mapping could not be processed. Check the file and configuration, then retry.");
        }
    }
    cleanup_scratch(&st, key)?;
    v["finishedAt"] = json!(now());
    put(&st, &p, &k, &v)
}
async fn work(st: &Shared, p: &str, kind: &str, v: &Value) -> Result<Value> {
    let key = text(v, "id")?;
    let root = std::env::var_os("MRINTEROP_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."));
    let prepared = st.data.join("prepared");
    tokio::fs::create_dir_all(&prepared)
        .await
        .map_err(internal)?;
    if kind == "file" {
        if v["source"] == "rvt" {
            return routes::run_worker(st, json!({"name":"inspect","id":key})).await;
        }
        routes::run_worker(st, json!({"name":"prepare_dwg","id":key})).await?;
        return Ok(json!({"name":v["name"],"source":"dwg"}));
    }
    let file = resource(st, p, text(v, "fileId")?, "file")?;
    let format = if v["kind"] == "rvt-ifc" { "ifc" } else { "glb" };
    if file["source"] == "rvt" {
        let mut result = routes::run_worker(
            st,
            json!({
                "name":"convert","id":text(&file, "id")?,
                "body":{"mapping":v["mapping"],"format":format}
            }),
        )
        .await?;
        result["url"] = json!(format!("/api/projects/{p}/conversions/{key}/output"));
        return Ok(result);
    }
    let output = st.output_path(key, crate::state::OutputFormat::Glb);
    let mapping = prepared.join(format!("{key}.mapping.json"));
    tokio::fs::write(&mapping, v["mapping"].to_string())
        .await
        .map_err(internal)?;
    let status = tokio::process::Command::new("node")
        .arg("--experimental-strip-types")
        .arg(root.join("viewer/workers/map-dwg.mjs"))
        .arg(prepared.join(format!("{}.glb", text(&file, "id")?)))
        .arg(&mapping)
        .arg(&output)
        .status()
        .await
        .map_err(internal)?;
    let _ = tokio::fs::remove_file(mapping).await;
    if !status.success() {
        return Err(bad("The drawing mapping could not be applied."));
    }
    let bytes = tokio::fs::metadata(&output).await.map_err(internal)?.len();
    let result = json!({"jobId":key,"sourceName":file["name"],"bytes":bytes,"url":format!("/api/projects/{p}/conversions/{key}/output"),"stats":{}});
    tokio::fs::write(st.output_meta_path(key), result.to_string())
        .await
        .map_err(internal)?;
    Ok(result)
}
