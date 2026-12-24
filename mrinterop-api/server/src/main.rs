//! `mrinterop-server` — shared RVT/DWG conversion API and RVT mapping endpoints.
//!
//! Upload a Revit file, preview a mapping (which element goes to which glTF
//! node, with which extras), convert, download. See `server/README.md`.
//!
//! Environment:
//! * `MRINTEROP_API_ADDR` — listen address (default `127.0.0.1:8787`)
//! * `MRINTEROP_DATA_DIR` — SQLite and local project files (default `./data`)
//! * `MRINTEROP_MAX_UPLOAD_MB` — largest accepted upload (default 200)

mod download;
mod portal;
mod routes;
mod state;
mod storage;
#[cfg(test)]
mod tests;

use axum::extract::DefaultBodyLimit;
use axum::routing::{get, post};
use axum::Router;
use std::sync::Arc;

use tower_http::trace::TraceLayer;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,tower_http=info".into()),
        )
        .init();

    let addr = std::env::var("MRINTEROP_API_ADDR").unwrap_or_else(|_| "127.0.0.1:8787".into());
    let data = std::env::var("MRINTEROP_DATA_DIR").unwrap_or_else(|_| "data".into());
    let max_mb: usize = std::env::var("MRINTEROP_MAX_UPLOAD_MB")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(200);

    let mut args = std::env::args_os().skip(1);
    let command = args.next();
    if command.as_deref() == Some(std::ffi::OsStr::new("migrate-storage")) {
        portal::migrate_storage(std::path::Path::new(&data))
            .await
            .expect("migrate project files");
        return;
    }

    let mut st = state::AppState::from_env(data.clone().into(), max_mb * 1024 * 1024)
        .expect("configure application storage");
    if command.as_deref() == Some(std::ffi::OsStr::new("--portal-worker")) {
        let key = args.next().expect("worker resource ID");
        let scratch = args.next().expect("worker scratch directory");
        if let Err(error) = portal::worker(
            Arc::new(st),
            key.to_str().expect("worker resource ID"),
            std::path::Path::new(&scratch),
        )
        .await
        {
            use axum::response::IntoResponse;
            tracing::error!(status=?error.into_response().status(), "worker failed");
            std::process::exit(1);
        }
        return;
    }
    assert!(command.is_none(), "unknown command");
    st.initialize_scratch()
        .expect("initialize API scratch directory");
    let st = Arc::new(st);
    portal::init(&st).expect("initialize application database");
    portal::bootstrap_admin(&st)
        .await
        .expect("provision admin account from environment");
    portal::launch(st.clone());
    let app = app(st, max_mb);

    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .unwrap_or_else(|e| panic!("bind {addr}: {e}"));
    tracing::info!(
        "mrinterop-server listening on http://{addr} (data: {data}, max upload {max_mb} MB)"
    );
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .unwrap();
}

fn app(st: routes::Shared, max_mb: usize) -> Router {
    use routes::*;
    Router::new()
        .route("/api/health", get(health))
        .merge(portal::router())
        .route("/api/converters", get(available))
        .route("/api/mapping/default", get(default_mapping))
        .route("/api/mapping/schema", get(mapping_schema))
        .route("/api/mapping/validate", post(validate))
        .layer(DefaultBodyLimit::max(max_mb * 1024 * 1024 + 1024 * 1024))
        .layer(TraceLayer::new_for_http())
        .with_state(st)
}
