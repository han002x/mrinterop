use super::db::{file_keys, run_keys};
use crate::storage::{output_key, prepared_key, seaweed, upload_key, StorageResult};
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::{collections::BTreeMap, io, path::Path};

/// Copy artifacts referenced by the existing database while the API is stopped.
pub async fn migrate_storage(data: &Path) -> StorageResult<()> {
    if std::env::var("MRINTEROP_STORAGE").as_deref() != Ok("seaweedfs") {
        return Err("set MRINTEROP_STORAGE=seaweedfs to migrate project files".into());
    }
    let storage = seaweed()?;
    let mut copied = 0;
    let mut existing = 0;
    for (key, required) in migration_keys(data)? {
        if storage.exists(&key).await? {
            existing += 1;
            continue;
        }
        let source = data.join(&key);
        match source.symlink_metadata() {
            Ok(metadata) if metadata.is_file() => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound && !required => continue,
            Err(error) => return Err(format!("{}: {error}", source.display()).into()),
            Ok(_) => return Err(format!("{} is not a regular file", source.display()).into()),
        }
        storage.put_file(&key, &source).await?;
        copied += 1;
    }
    println!("Storage migration complete. Copied {copied}. Already present {existing}.");
    Ok(())
}

fn migration_keys(data: &Path) -> StorageResult<BTreeMap<String, bool>> {
    let db = Connection::open_with_flags(
        data.join("application.sqlite3"),
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    let mut query = db.prepare("SELECT kind, data FROM resources WHERE kind IN ('file','run')")?;
    let rows = query.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;

    let mut keys = BTreeMap::new();
    for row in rows {
        let (kind, data) = row?;
        let item: Value = serde_json::from_str(&data)?;
        let id = item["id"].as_str().ok_or("resource has no ID")?;
        uuid::Uuid::parse_str(id)?;
        if let Some(job) = item["result"]["jobId"].as_str() {
            uuid::Uuid::parse_str(job)?;
        }
        let candidates = if kind == "file" {
            file_keys(id)
        } else {
            run_keys(&item)
        };
        for key in candidates {
            if !key.ends_with(".part")
                && !key.ends_with(".part.glb")
                && !key.ends_with(".mapping.json")
            {
                keys.entry(key).or_insert(false);
            }
        }
        if kind == "file" {
            keys.insert(upload_key(id), true);
            if item["source"] == "dwg" && item["status"] == "ready" {
                keys.insert(prepared_key(id), true);
            }
        } else if item["status"] == "succeeded" {
            let job = item["result"]["jobId"]
                .as_str()
                .ok_or("export has no job ID")?;
            let extension = if item["kind"] == "rvt-ifc" {
                "ifc"
            } else {
                "glb"
            };
            keys.insert(output_key(job, extension), true);
        }
    }
    Ok(keys)
}
