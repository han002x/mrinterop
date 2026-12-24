use super::*;
use axum::body::Body;
use axum::http::{header, Request, StatusCode};
use serde_json::{json, Value};
use tower::ServiceExt;

#[tokio::test]
async fn production_does_not_expose_legacy_resources() {
    let data = std::env::temp_dir().join(format!("mrinterop-server-test-{}", uuid::Uuid::new_v4()));
    let state = Arc::new(
        state::AppState::new(data.clone(), 1024 * 1024, storage::local(&data).unwrap()).unwrap(),
    );
    portal::init(&state).unwrap();
    let production = app(state, 1);
    for path in [
        "/api/files",
        "/api/configurations",
        "/api/presets",
        "/api/outputs/unknown.glb",
    ] {
        let response = production
            .clone()
            .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
    }
    let response = production
        .oneshot(
            Request::builder()
                .uri("/api/projects")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    std::fs::remove_dir_all(data).unwrap();
}

#[tokio::test]
async fn deleting_portal_resources_removes_records_and_files() {
    use sha2::{Digest, Sha256};
    let d = std::env::temp_dir().join(format!("mrinterop-server-test-{}", uuid::Uuid::new_v4()));
    let state = Arc::new(
        state::AppState::new(d.clone(), 1024 * 1024, storage::local(&d).unwrap()).unwrap(),
    );
    portal::init(&state).unwrap();
    for dir in ["uploads", "prepared", "conversions", "outputs"] {
        std::fs::create_dir_all(d.join(dir)).unwrap();
    }
    let cookie_value = "test-session";
    let hash = format!("{:x}", Sha256::digest(cookie_value.as_bytes()));
    let c = rusqlite::Connection::open(d.join("application.sqlite3")).unwrap();
    c.execute(
        "INSERT INTO users(id,email,name,password,verified) VALUES('u1','a@b.c','A','x',1)",
        [],
    )
    .unwrap();
    c.execute(
        "INSERT INTO users(id,email,name,password,verified) VALUES('u2','d@e.f','D','x',1)",
        [],
    )
    .unwrap();
    c.execute(
        "INSERT INTO sessions VALUES(?,?,?)",
        rusqlite::params![hash, "u1", i64::MAX],
    )
    .unwrap();
    c.execute(
        "INSERT INTO projects VALUES('p1','u1','{\"id\":\"p1\"}')",
        [],
    )
    .unwrap();
    c.execute(
        "INSERT INTO projects VALUES('p2','u2','{\"id\":\"p2\"}')",
        [],
    )
    .unwrap();
    let res = |id: &str, kind: &str, data: Value| {
        c.execute(
            "INSERT INTO resources VALUES(?,?,?,?)",
            rusqlite::params![id, "p1", kind, data.to_string()],
        )
        .unwrap();
    };
    res("f1", "file", json!({"id":"f1","status":"ready"}));
    res("f2", "file", json!({"id":"f2","status":"running"}));
    res(
        "r1",
        "run",
        json!({"id":"r1","fileId":"f1","status":"succeeded","result":{"jobId":"j1"}}),
    );
    res(
        "r2",
        "run",
        json!({"id":"r2","fileId":"f1","status":"failed"}),
    );
    res("c1", "config", json!({"id":"c1"}));
    let touch = |p: &str| std::fs::write(d.join(p), b"x").unwrap();
    for p in [
        "uploads/f1.rvt",
        "uploads/f1.json",
        "prepared/f1.glb",
        "conversions/f1.log",
        "outputs/j1.glb",
        "outputs/j1.json",
        "conversions/r1.log",
        "conversions/r2.log",
        "uploads/f2.rvt",
    ] {
        touch(p);
    }
    let app = app(state, 1);
    let call = |method: &'static str, uri: &'static str, session: bool| {
        let app = app.clone();
        async move {
            let mut r = Request::builder()
                .method(method)
                .uri(uri)
                .header(header::ORIGIN, "http://localhost:4567");
            if session {
                r = r.header(
                    header::COOKIE,
                    format!("{}=test-session", "mrinterop_session"),
                );
            }
            app.oneshot(r.body(Body::empty()).unwrap())
                .await
                .unwrap()
                .status()
        }
    };
    let count = |kind: &str| -> i64 {
        c.query_row("SELECT count(*) FROM resources WHERE kind=?", [kind], |r| {
            r.get(0)
        })
        .unwrap()
    };
    assert_eq!(
        call("DELETE", "/api/projects/p1/conversions/r2", false).await,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        call("DELETE", "/api/projects/p2/conversions/r2", true).await,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        call("DELETE", "/api/projects/p1/conversions/r2", true).await,
        StatusCode::NO_CONTENT
    );
    assert!(!d.join("conversions/r2.log").exists());
    assert_eq!(
        call("DELETE", "/api/projects/p1/configurations/c1", true).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(count("config"), 0);
    assert_eq!(
        call("DELETE", "/api/projects/p1/files/f2", true).await,
        StatusCode::CONFLICT
    );
    assert!(d.join("uploads/f2.rvt").exists());
    assert_eq!(
        call("DELETE", "/api/projects/p1", true).await,
        StatusCode::CONFLICT
    );
    assert_eq!(
        call("DELETE", "/api/projects/p1/files/f1", true).await,
        StatusCode::NO_CONTENT
    );
    for p in [
        "uploads/f1.rvt",
        "uploads/f1.json",
        "prepared/f1.glb",
        "conversions/f1.log",
        "outputs/j1.glb",
        "outputs/j1.json",
        "conversions/r1.log",
    ] {
        assert!(!d.join(p).exists(), "{p}");
    }
    assert_eq!(count("run"), 0);
    c.execute(
        "UPDATE resources SET data='{\"id\":\"f2\",\"status\":\"failed\"}' WHERE id='f2'",
        [],
    )
    .unwrap();
    assert_eq!(
        call("DELETE", "/api/projects/p1", true).await,
        StatusCode::NO_CONTENT
    );
    assert!(!d.join("uploads/f2.rvt").exists());
    assert_eq!(count("file"), 0);
    assert_eq!(
        call("GET", "/api/projects/p1", true).await,
        StatusCode::NOT_FOUND
    );
    drop(c);
    std::fs::remove_dir_all(d).unwrap();
}

#[test]
fn startup_clears_abandoned_staging_after_the_previous_api_exits() {
    let data = tempfile::tempdir().unwrap();
    let state = || {
        state::AppState::new(
            data.path().to_owned(),
            1024 * 1024,
            storage::local(data.path()).unwrap(),
        )
        .unwrap()
    };

    let mut first = state();
    first.initialize_scratch().unwrap();
    let abandoned = first.scratch().unwrap().keep();
    let partial = abandoned.join("source");
    std::fs::write(&partial, b"partial upload").unwrap();
    let unrelated = data.path().join("saved-project");
    std::fs::write(&unrelated, b"persistent data").unwrap();

    let mut second = state();
    assert!(second.initialize_scratch().is_err());
    assert!(partial.exists());

    drop(first);
    second.initialize_scratch().unwrap();
    assert!(!abandoned.exists());
    assert!(unrelated.exists());
    assert!(second.scratch().unwrap().path().starts_with(data.path()));
}
