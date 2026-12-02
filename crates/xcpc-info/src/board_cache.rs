use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;

use crate::board_model::BoardContestData;
use crate::error::Result;
use crate::security::sha256_hex;

pub const BOARD_CACHE_DIRNAME: &str = "board_cache";

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Disk-backed gzip-compressed JSON cache for full contest `teams + runs` payloads.
///
/// Files are stored at `<dir>/<sha256(contest_id)>.json.gz` using atomic write-then-rename.
#[derive(Debug, Clone)]
pub struct BoardCache {
    dir: PathBuf,
}

impl BoardCache {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Compute the deterministic cache file path for a contest ID.
    pub fn path_for(&self, contest_id: &str) -> PathBuf {
        let hash = sha256_hex(contest_id.as_bytes());
        self.dir.join(format!("{hash}.json.gz"))
    }

    /// Atomically write compressed contest data to `<dir>/<sha256>.json.gz`.
    pub fn write(&self, contest_id: &str, data: &BoardContestData) -> Result<PathBuf> {
        fs::create_dir_all(&self.dir)?;
        let final_path = self.path_for(contest_id);
        let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let tmp_name = format!(
            ".{}.{}.{}.tmp",
            sha256_hex(contest_id.as_bytes()),
            std::process::id(),
            seq
        );
        let tmp_path = self.dir.join(tmp_name);

        let write_result = (|| -> Result<()> {
            let file = File::create(&tmp_path)?;
            let mut encoder = GzEncoder::new(BufWriter::new(file), Compression::fast());
            serde_json::to_writer(&mut encoder, data)?;
            let mut inner = encoder.finish()?;
            inner.flush()?;
            Ok(())
        })();

        if let Err(err) = write_result {
            let _ = fs::remove_file(&tmp_path);
            return Err(err);
        }

        fs::rename(&tmp_path, &final_path)?;
        Ok(final_path)
    }

    /// Read and decompress cached contest data from a cache blob path.
    pub fn read(&self, path: &Path) -> Result<BoardContestData> {
        let file = File::open(path)?;
        let decoder = GzDecoder::new(BufReader::new(file));
        let data: BoardContestData = serde_json::from_reader(decoder)?;
        Ok(data)
    }

    /// Remove a single cache file if it exists.
    pub fn remove_file(&self, path: &Path) -> Result<bool> {
        match fs::remove_file(path) {
            Ok(()) => Ok(true),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(e.into()),
        }
    }

    /// Remove all `.json.gz` files under the cache directory.
    pub fn clear_all(&self) -> Result<usize> {
        if !self.dir.exists() {
            return Ok(0);
        }
        let mut removed = 0usize;
        for entry in fs::read_dir(&self.dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_file()
                && path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|name| name.ends_with(".json.gz") || name.ends_with(".tmp"))
                && fs::remove_file(&path).is_ok()
            {
                removed += 1;
            }
        }
        Ok(removed)
    }
}
