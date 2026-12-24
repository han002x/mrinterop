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
    pub parser_slots: tokio::sync::Semaphore,
}

impl AppState {
    pub fn new(data: PathBuf, max_upload: usize) -> std::io::Result<Self> {
        for directory in ["uploads", "outputs"] {
            std::fs::create_dir_all(data.join(directory))?;
        }
        Ok(Self {
            data,
            max_upload,
            parser_slots: tokio::sync::Semaphore::new(1),
        })
    }

    pub fn upload_path(&self, id: &str) -> PathBuf {
        self.data.join("uploads").join(format!("{id}.rvt"))
    }
    pub fn upload_meta_path(&self, id: &str) -> PathBuf {
        self.data.join("uploads").join(format!("{id}.json"))
    }
    pub fn output_path(&self, job: &str, format: OutputFormat) -> PathBuf {
        self.data
            .join("outputs")
            .join(format!("{job}.{}", format.extension()))
    }
    pub fn output_meta_path(&self, job: &str) -> PathBuf {
        self.data.join("outputs").join(format!("{job}.json"))
    }
}
