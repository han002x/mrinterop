use async_trait::async_trait;
use bytes::Bytes;
use futures_util::{stream::BoxStream, StreamExt, TryStreamExt};
use std::{
    error::Error,
    io,
    path::{Component, Path, PathBuf},
};
use tokio::{
    fs,
    io::{AsyncReadExt, AsyncWriteExt},
};

pub type StorageError = Box<dyn Error + Send + Sync>;
pub type StorageResult<T> = Result<T, StorageError>;

/// A stored object opened for reading.
pub struct Object {
    pub size: u64,
    stream: BoxStream<'static, StorageResult<Bytes>>,
}

impl Object {
    pub fn into_stream(self) -> BoxStream<'static, StorageResult<Bytes>> {
        self.stream
    }

    /// Read the whole object, for small sidecars.
    pub async fn bytes(self) -> StorageResult<Vec<u8>> {
        let mut bytes = Vec::with_capacity(self.size as usize);
        let mut stream = self.stream;
        while let Some(chunk) = stream.try_next().await? {
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }
}

#[async_trait]
pub trait ProjectStorage: Send + Sync {
    async fn get(&self, key: &str) -> StorageResult<Option<Object>>;
    async fn put_file(&self, key: &str, file: &Path) -> StorageResult<()>;
    async fn delete(&self, key: &str) -> StorageResult<()>;
    async fn exists(&self, key: &str) -> StorageResult<bool>;
}

/// Objects stored as plain files under the data directory, using each key as
/// its relative path. This is the same layout the API used before object
/// storage, so existing data directories need no migration.
struct Local {
    root: PathBuf,
}

impl Local {
    fn path(&self, key: &str) -> StorageResult<PathBuf> {
        let relative = Path::new(key);
        if key.is_empty()
            || !relative
                .components()
                .all(|part| matches!(part, Component::Normal(_)))
        {
            return Err(format!("invalid object key {key:?}").into());
        }
        Ok(self.root.join(relative))
    }
}

#[async_trait]
impl ProjectStorage for Local {
    async fn get(&self, key: &str) -> StorageResult<Option<Object>> {
        let file = match fs::File::open(self.path(key)?).await {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let size = file.metadata().await?.len();
        let stream = futures_util::stream::try_unfold(file, |mut file| async move {
            let mut chunk = vec![0; 64 << 10];
            let read = file.read(&mut chunk).await?;
            if read == 0 {
                return Ok(None);
            }
            chunk.truncate(read);
            Ok(Some((Bytes::from(chunk), file)))
        });
        Ok(Some(Object {
            size,
            stream: stream.boxed(),
        }))
    }

    async fn put_file(&self, key: &str, file: &Path) -> StorageResult<()> {
        let target = self.path(key)?;
        let parent = target.parent().expect("object keys have a parent");
        fs::create_dir_all(parent).await?;
        // Copy beside the target and rename so readers never see a partial file.
        let partial = parent.join(format!(".partial-{}", uuid::Uuid::new_v4()));
        let result = async {
            fs::copy(file, &partial).await?;
            fs::rename(&partial, &target).await
        }
        .await;
        if let Err(error) = result {
            let _ = fs::remove_file(&partial).await;
            return Err(error.into());
        }
        Ok(())
    }

    async fn delete(&self, key: &str) -> StorageResult<()> {
        match fs::remove_file(self.path(key)?).await {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error.into()),
            _ => Ok(()),
        }
    }

    async fn exists(&self, key: &str) -> StorageResult<bool> {
        match fs::metadata(self.path(key)?).await {
            Ok(metadata) => Ok(metadata.is_file()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(error.into()),
        }
    }
}

pub fn local(root: &Path) -> StorageResult<Box<dyn ProjectStorage>> {
    std::fs::create_dir_all(root)?;
    Ok(Box::new(Local {
        root: root.to_owned(),
    }))
}

#[cfg(feature = "seaweedfs")]
mod seaweedfs {
    use super::{async_trait, Object, ProjectStorage, StorageResult};
    use futures_util::{StreamExt, TryStreamExt};
    use object_store::{
        aws::AmazonS3Builder, buffered::BufWriter, path::Path as ObjectPath, ObjectStore,
    };
    use std::{path::Path, sync::Arc};
    use tokio::{fs, io::AsyncWriteExt};

    struct S3(Arc<dyn ObjectStore>);

    #[async_trait]
    impl ProjectStorage for S3 {
        async fn get(&self, key: &str) -> StorageResult<Option<Object>> {
            match self.0.get(&ObjectPath::parse(key)?).await {
                Ok(result) => Ok(Some(Object {
                    size: result.meta.size,
                    stream: result.into_stream().map_err(Into::into).boxed(),
                })),
                Err(object_store::Error::NotFound { .. }) => Ok(None),
                Err(error) => Err(error.into()),
            }
        }

        async fn put_file(&self, key: &str, file: &Path) -> StorageResult<()> {
            let mut source = fs::File::open(file).await?;
            let mut writer =
                BufWriter::with_capacity(self.0.clone(), ObjectPath::parse(key)?, 8 << 20)
                    .with_max_concurrency(2);
            if let Err(error) = tokio::io::copy(&mut source, &mut writer).await {
                if let Err(abort_error) = writer.abort().await {
                    tracing::warn!(key, error=%abort_error, "failed to abort object upload");
                }
                return Err(error.into());
            }
            writer.shutdown().await?;
            Ok(())
        }

        async fn delete(&self, key: &str) -> StorageResult<()> {
            match self.0.delete(&ObjectPath::parse(key)?).await {
                Ok(()) | Err(object_store::Error::NotFound { .. }) => Ok(()),
                Err(error) => Err(error.into()),
            }
        }

        async fn exists(&self, key: &str) -> StorageResult<bool> {
            match self.0.head(&ObjectPath::parse(key)?).await {
                Ok(_) => Ok(true),
                Err(object_store::Error::NotFound { .. }) => Ok(false),
                Err(error) => Err(error.into()),
            }
        }
    }

    pub fn open() -> StorageResult<Box<dyn ProjectStorage>> {
        fn setting(name: &str) -> StorageResult<String> {
            match std::env::var(name) {
                Ok(value) if !value.trim().is_empty() => Ok(value),
                _ => Err(format!("{name} must be set for SeaweedFS storage").into()),
            }
        }
        let endpoint = setting("MRINTEROP_S3_ENDPOINT")?;
        let store = AmazonS3Builder::new()
            .with_allow_http(endpoint.starts_with("http://"))
            .with_endpoint(endpoint)
            .with_bucket_name(setting("MRINTEROP_S3_BUCKET")?)
            .with_access_key_id(setting("MRINTEROP_S3_ACCESS_KEY")?)
            .with_secret_access_key(setting("MRINTEROP_S3_SECRET_KEY")?)
            .with_region(
                std::env::var("MRINTEROP_S3_REGION").unwrap_or_else(|_| "us-east-1".into()),
            )
            .build()?;
        Ok(Box::new(S3(Arc::new(store))))
    }
}

/// Open the SeaweedFS bucket configured by the `MRINTEROP_S3_*` variables.
pub fn seaweed() -> StorageResult<Box<dyn ProjectStorage>> {
    #[cfg(feature = "seaweedfs")]
    return seaweedfs::open();
    #[cfg(not(feature = "seaweedfs"))]
    Err("this mrinterop-server build has no SeaweedFS support; \
         rebuild it with `--features seaweedfs`"
        .into())
}

pub async fn stage(storage: &dyn ProjectStorage, root: &Path, key: &str) -> StorageResult<()> {
    if !stage_if_present(storage, root, key).await? {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("missing project object {key}"),
        )
        .into());
    }
    Ok(())
}

pub async fn stage_if_present(
    storage: &dyn ProjectStorage,
    root: &Path,
    key: &str,
) -> StorageResult<bool> {
    let Some(object) = storage.get(key).await? else {
        return Ok(false);
    };
    let path = root.join(key);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).await?;
    }
    let mut file = fs::File::create(&path).await?;
    let mut stream = object.into_stream();
    while let Some(chunk) = stream.try_next().await? {
        file.write_all(&chunk).await?;
    }
    file.shutdown().await?;
    Ok(true)
}

pub fn upload_key(id: &str) -> String {
    format!("uploads/{id}.rvt")
}

pub fn upload_meta_key(id: &str) -> String {
    format!("uploads/{id}.json")
}

pub fn prepared_key(id: &str) -> String {
    format!("prepared/{id}.glb")
}

pub fn output_key(id: &str, extension: &str) -> String {
    format!("outputs/{id}.{extension}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn local_storage_keeps_the_legacy_file_layout() {
        let data = tempfile::tempdir().unwrap();
        let storage = local(data.path()).unwrap();
        let source = data.path().join("source.bin");
        std::fs::write(&source, vec![7; 200 << 10]).unwrap();

        storage
            .put_file(&output_key("run", "glb"), &source)
            .await
            .unwrap();
        let stored = data.path().join("outputs/run.glb");
        assert_eq!(std::fs::read(&stored).unwrap().len(), 200 << 10);
        assert_eq!(
            std::fs::read_dir(data.path().join("outputs"))
                .unwrap()
                .count(),
            1
        );
        assert!(storage.exists("outputs/run.glb").await.unwrap());

        let object = storage.get("outputs/run.glb").await.unwrap().unwrap();
        assert_eq!(object.size, 200 << 10);
        assert_eq!(object.bytes().await.unwrap(), vec![7; 200 << 10]);

        storage.delete("outputs/run.glb").await.unwrap();
        storage.delete("outputs/run.glb").await.unwrap();
        assert!(!storage.exists("outputs/run.glb").await.unwrap());
        assert!(storage.get("outputs/run.glb").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn local_storage_rejects_keys_outside_its_root() {
        let data = tempfile::tempdir().unwrap();
        let storage = local(data.path()).unwrap();
        for key in ["", "../escape", "/etc/passwd", "uploads/../../escape"] {
            assert!(storage.exists(key).await.is_err(), "{key:?}");
        }
    }

    #[cfg(not(feature = "seaweedfs"))]
    #[test]
    fn default_build_explains_missing_seaweedfs_support() {
        let error = seaweed().err().unwrap().to_string();
        assert!(error.contains("--features seaweedfs"), "{error}");
    }
}
