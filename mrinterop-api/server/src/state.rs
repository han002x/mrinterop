use crate::storage::{self, ProjectStorage, StorageResult};
use serde::Serialize;
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io,
    path::PathBuf,
    sync::Mutex,
};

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

const SCRATCH_PREFIX: &str = "stage-";

pub struct AppState {
    pub data: PathBuf,
    pub max_upload: usize,
    pub storage: Box<dyn ProjectStorage>,
    pub queue_lock: tokio::sync::Mutex<()>,
    scratch_lock: Option<File>,
    active_uploads: Mutex<HashSet<String>>,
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
            scratch_lock: None,
            active_uploads: Mutex::new(HashSet::new()),
            parser_slots: tokio::sync::Semaphore::new(1),
        })
    }

    pub fn initialize_scratch(&mut self) -> io::Result<()> {
        let root = self.data.join(".scratch");
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        match builder.create(&root) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
        if !fs::symlink_metadata(&root)?.is_dir() {
            return Err(io::Error::other("the API scratch root must be a directory"));
        }

        // Keep a second API using this data directory from clearing live scratch.
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join("lock"))?;
        lock.try_lock()?;
        for entry in fs::read_dir(root)? {
            let entry = entry?;
            if entry
                .file_name()
                .to_string_lossy()
                .starts_with(SCRATCH_PREFIX)
                && entry.file_type()?.is_dir()
            {
                fs::remove_dir_all(entry.path())?;
            }
        }
        self.scratch_lock = Some(lock);
        Ok(())
    }

    pub fn scratch(&self) -> io::Result<tempfile::TempDir> {
        tempfile::Builder::new()
            .prefix(SCRATCH_PREFIX)
            .tempdir_in(self.data.join(".scratch"))
    }

    // Register the keys while holding queue_lock, before journaling the upload.
    pub fn protect_upload<'a>(&'a self, keys: &'a [String]) -> ActiveUpload<'a> {
        self.active_uploads
            .lock()
            .unwrap()
            .extend(keys.iter().cloned());
        ActiveUpload {
            active: &self.active_uploads,
            keys,
        }
    }

    pub fn exclude_active_uploads(&self, pending: &mut Vec<String>) {
        let active = self.active_uploads.lock().unwrap();
        pending.retain(|key| !active.contains(key));
    }
}

pub struct ActiveUpload<'a> {
    active: &'a Mutex<HashSet<String>>,
    keys: &'a [String],
}

impl Drop for ActiveUpload<'_> {
    fn drop(&mut self) {
        let mut active = self.active.lock().unwrap();
        for key in self.keys {
            active.remove(key);
        }
    }
}
