use async_trait::async_trait;
use futures_util::TryStreamExt;
use object_store::{
    aws::AmazonS3Builder, buffered::BufWriter, local::LocalFileSystem, path::Path as ObjectPath,
    GetResult, ObjectStore,
};
use std::{error::Error, io, path::Path, sync::Arc};
use tokio::{fs, io::AsyncWriteExt};

pub type StorageError = Box<dyn Error + Send + Sync>;
pub type StorageResult<T> = Result<T, StorageError>;

#[async_trait]
pub trait ProjectStorage: Send + Sync {
    async fn get(&self, key: &str) -> StorageResult<Option<GetResult>>;
    async fn put_file(&self, key: &str, file: &Path) -> StorageResult<()>;
    async fn delete(&self, key: &str) -> StorageResult<()>;
    async fn exists(&self, key: &str) -> StorageResult<bool>;
}

struct Backend(Arc<dyn ObjectStore>);

#[async_trait]
impl ProjectStorage for Backend {
    async fn get(&self, key: &str) -> StorageResult<Option<GetResult>> {
        match self.0.get(&ObjectPath::parse(key)?).await {
            Ok(result) => Ok(Some(result)),
            Err(object_store::Error::NotFound { .. }) => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    async fn put_file(&self, key: &str, file: &Path) -> StorageResult<()> {
        let mut source = fs::File::open(file).await?;
        let mut writer = BufWriter::with_capacity(self.0.clone(), ObjectPath::parse(key)?, 8 << 20)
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

pub fn local(root: &Path) -> StorageResult<Box<dyn ProjectStorage>> {
    std::fs::create_dir_all(root)?;
    Ok(Box::new(Backend(Arc::new(
        LocalFileSystem::new_with_prefix(root)?,
    ))))
}

pub fn seaweed() -> StorageResult<Box<dyn ProjectStorage>> {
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
        .with_region(std::env::var("MRINTEROP_S3_REGION").unwrap_or_else(|_| "us-east-1".into()))
        .build()?;
    Ok(Box::new(Backend(Arc::new(store))))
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
