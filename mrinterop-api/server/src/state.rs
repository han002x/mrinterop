use crate::storage::{self, ProjectStorage, StorageResult};
use serde::Serialize;
use std::path::PathBuf;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutputFormat {
    #[default]
    Glb,
    Ifc,
}

impl OutputFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Glb => "glb",
            Self::Ifc => "ifc",
        }
    }
    pub fn mime(self) -> &'static str {
        match self {
            Self::Glb => "model/gltf-binary",
            Self::Ifc => "application/x-step",
        }
    }
}

pub struct AppState {
    pub data: PathBuf,
    pub max_upload: usize,
    pub storage: Box<dyn ProjectStorage>,
    pub queue_lock: tokio::sync::Mutex<()>,
    pub parser_slots: tokio::sync::Semaphore,
}

impl AppState {
    pub fn from_env(data: PathBuf, max_upload: usize) -> StorageResult<Self> {
        let storage = match std::env::var("MRINTEROP_STORAGE").as_deref() {
            Ok("seaweedfs") => storage::seaweed()?,
            Ok("local") | Err(std::env::VarError::NotPresent) => storage::local(&data)?,
            Ok(other) => return Err(format!("unknown MRINTEROP_STORAGE value {other}").into()),
            Err(error) => return Err(error.to_string().into()),
        };
        Self::new(data, max_upload, storage)
    }

    pub fn new(
        data: PathBuf,
        max_upload: usize,
        storage: Box<dyn ProjectStorage>,
    ) -> StorageResult<Self> {
        std::fs::create_dir_all(&data)?;
        Ok(Self {
            data,
            max_upload,
            storage,
            queue_lock: tokio::sync::Mutex::new(()),
            parser_slots: tokio::sync::Semaphore::new(1),
        })
    }
}
