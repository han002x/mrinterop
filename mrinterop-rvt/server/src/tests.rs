use super::*;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use tower::ServiceExt;

#[tokio::test]
async fn production_does_not_expose_legacy_resources() {
    let data = std::env::temp_dir().join(format!("mrinterop-server-test-{}", uuid::Uuid::new_v4()));
    let state = Arc::new(state::AppState::new(data.clone(), 1024 * 1024).unwrap());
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
