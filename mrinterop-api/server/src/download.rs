use crate::routes::{ApiError, Shared};
use crate::state::OutputFormat;
use crate::storage::output_key;
use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
};
use serde_json::Value;

fn check_id(id: &str) -> Result<(), ApiError> {
    uuid::Uuid::parse_str(id)
        .map(|_| ())
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "malformed id"))
}

fn download_name(name: &str, format: OutputFormat) -> String {
    let name = base_name(name);
    let stem = name
        .rsplit_once('.')
        .map_or(name.as_str(), |(stem, _)| stem);
    let stem: String = stem
        .chars()
        .filter(|c| c.is_ascii() && !c.is_ascii_control() && !matches!(c, '"' | '\\'))
        .collect();
    format!(
        "{}.{}",
        if stem.is_empty() { "model" } else { &stem },
        format.extension()
    )
}

fn base_name(name: &str) -> String {
    name.rsplit(['/', '\\']).next().unwrap_or(name).to_string()
}

pub async fn output(
    State(st): State<Shared>,
    Path(file): Path<String>,
) -> Result<Response, ApiError> {
    let (job, format) = if let Some(job) = file.strip_suffix(".ifc") {
        (job, OutputFormat::Ifc)
    } else {
        (
            file.strip_suffix(".glb").unwrap_or(&file),
            OutputFormat::Glb,
        )
    };
    check_id(job)?;
    let object = st
        .storage
        .get(&output_key(job, format.extension()))
        .await
        .map_err(crate::portal::internal)?
        .ok_or_else(|| ApiError::not_found("output"))?;
    let source = match st
        .storage
        .get(&output_key(job, "json"))
        .await
        .map_err(crate::portal::internal)?
    {
        Some(metadata) => {
            let bytes = metadata.bytes().await.map_err(crate::portal::internal)?;
            serde_json::from_slice::<Value>(&bytes)
                .ok()
                .and_then(|m| m["sourceName"].as_str().map(str::to_string))
                .filter(|s| !s.is_empty())
        }
        None => None,
    };
    let download = download_name(source.as_deref().unwrap_or(job), format);
    Ok((
        [
            (header::CONTENT_TYPE, format.mime().to_string()),
            (header::CONTENT_LENGTH, object.meta.size.to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("{}; filename=\"{download}\"", "inline"),
            ),
        ],
        Body::from_stream(object.into_stream()),
    )
        .into_response())
}
