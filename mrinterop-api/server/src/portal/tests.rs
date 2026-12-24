use super::{db, digest, init};
use crate::{
    app, state,
    storage::{self, ProjectStorage, StorageResult},
};
use async_trait::async_trait;
use axum::{
    body::{to_bytes, Body},
    http::{header, Request, StatusCode},
};
use object_store::GetResult;
use std::{path::Path, sync::Arc, time::Duration};
use tokio::sync::Notify;
use tower::ServiceExt;

struct StalledStorage {
    local: Box<dyn ProjectStorage>,
    started: Arc<Notify>,
    resume: Arc<Notify>,
}

#[async_trait]
impl ProjectStorage for StalledStorage {
    async fn get(&self, key: &str) -> StorageResult<Option<GetResult>> {
        self.local.get(key).await
    }

    async fn put_file(&self, key: &str, path: &Path) -> StorageResult<()> {
        if key.ends_with(".rvt") {
            self.started.notify_one();
            self.resume.notified().await;
        }
        self.local.put_file(key, path).await
    }

    async fn delete(&self, key: &str) -> StorageResult<()> {
        self.local.delete(key).await
    }

    async fn exists(&self, key: &str) -> StorageResult<bool> {
        self.local.exists(key).await
    }
}

fn request(method: &str, uri: &str) -> axum::http::request::Builder {
    Request::builder()
        .method(method)
        .uri(uri)
        .header(header::COOKIE, "mrinterop_session=concurrency-test")
        .header(header::ORIGIN, "http://localhost:4567")
}

#[tokio::test]
async fn stalled_upload_allows_deletion_and_protects_its_journal_entries() {
    let data = tempfile::tempdir().unwrap();
    let started = Arc::new(Notify::new());
    let resume = Arc::new(Notify::new());
    let storage = Box::new(StalledStorage {
        local: storage::local(data.path()).unwrap(),
        started: started.clone(),
        resume: resume.clone(),
    });
    let mut state = state::AppState::new(data.path().to_owned(), 1024 * 1024, storage).unwrap();
    state.initialize_scratch().unwrap();
    let state = Arc::new(state);
    init(&state).unwrap();
    let conn = db::db(&state).unwrap();
    conn.execute_batch(
        "INSERT INTO users(id,email,name,password,verified) VALUES('u','test@example.org','Test','x',1);
         INSERT INTO projects VALUES('upload','u','{}'), ('other','u','{}');",
    )
    .unwrap();
    conn.execute(
        "INSERT INTO sessions VALUES(?,'u',?)",
        rusqlite::params![digest("concurrency-test"), i64::MAX],
    )
    .unwrap();

    let app = app(state.clone(), 1);
    let upload = request("POST", "/api/projects/upload/files")
        .header(header::CONTENT_TYPE, "multipart/form-data; boundary=boundary")
        .body(Body::from(
            "--boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"drawing.dwg\"\r\n\r\nbytes\r\n--boundary--\r\n",
        ))
        .unwrap();
    let upload = tokio::spawn(app.clone().oneshot(upload));
    let timeout = Duration::from_secs(2);
    tokio::time::timeout(timeout, started.notified())
        .await
        .unwrap();

    let deleted = tokio::time::timeout(
        timeout,
        app.oneshot(
            request("DELETE", "/api/projects/other")
                .body(Body::empty())
                .unwrap(),
        ),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(deleted.status(), StatusCode::NO_CONTENT);
    assert!(!upload.is_finished());
    let count: i32 = conn
        .query_row("SELECT count(*) FROM pending_object_deletes", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(count, 2);
    assert!(tokio::time::timeout(timeout, db::pending_deletes(&state))
        .await
        .unwrap()
        .unwrap()
        .is_empty());

    resume.notify_one();
    let uploaded = tokio::time::timeout(timeout, upload)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(uploaded.status(), StatusCode::OK);
    let bytes = to_bytes(uploaded.into_body(), 1024).await.unwrap();
    let file: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let id = file["id"].as_str().unwrap();
    let keys = [storage::upload_key(id), storage::upload_meta_key(id)];
    for key in keys {
        assert!(state.storage.exists(&key).await.unwrap());
    }
    let count: i32 = conn
        .query_row("SELECT count(*) FROM pending_object_deletes", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(count, 0);
}
