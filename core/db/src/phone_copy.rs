//! The read-only copy for the phone: every live borewell with its layers, pipes and water
//! readings, but no photos, attached files or Recycle-bin borewells. The PC makes it; the phone
//! swaps it in whole as its own database.

use std::path::{Path, PathBuf};

use rusqlite::Connection;

use crate::{backup, schema, Database, DbError, Result};

/// Writes the phone's copy of `db` to `dest` and returns its path.
pub fn make(db: &Database, dest: &Path) -> Result<PathBuf> {
    if dest.exists() {
        std::fs::remove_file(dest)?;
    }
    db.with(|c| {
        Ok(c.backup(
            rusqlite::MAIN_DB,
            dest,
            None::<fn(rusqlite::backup::Progress)>,
        )?)
    })?;
    let trimmed = (|| -> Result<()> {
        let c = Connection::open(dest)?;
        c.execute_batch(
            "PRAGMA foreign_keys = ON;
             DELETE FROM photos;
             DELETE FROM files;
             DELETE FROM borewells WHERE deleted_at IS NOT NULL;
             PRAGMA journal_mode = DELETE;
             VACUUM;",
        )?;
        Ok(())
    })();
    if let Err(e) = trimmed.and_then(|_| backup::verify(dest).map(|_| ())) {
        let _ = std::fs::remove_file(dest);
        return Err(e);
    }
    Ok(dest.to_path_buf())
}

/// Replaces `<data_dir>/strata.db` with `new_copy`. The database must be closed. The file is
/// checked first and put in place with a rename, so on any error the old copy stays as it was.
pub fn install(data_dir: &Path, new_copy: &Path) -> Result<()> {
    let version = backup::verify(new_copy)?;
    if version > schema::LATEST_VERSION {
        return Err(DbError::Invalid(
            "The computer has a newer StrataField than this phone. Update the app on the phone, then sync again.".into(),
        ));
    }
    if version == 0 {
        return Err(DbError::Invalid(
            "This file is not a copy from this version of StrataField. Make a new copy on the computer.".into(),
        ));
    }
    std::fs::create_dir_all(data_dir)?;
    let target = data_dir.join("strata.db");
    let tmp = data_dir.join("strata.db.incoming");
    std::fs::copy(new_copy, &tmp)?;
    std::fs::OpenOptions::new()
        .write(true)
        .open(&tmp)?
        .sync_all()?;
    // The old copy's leftover journal files must not be applied to the new one.
    for side in ["strata.db-wal", "strata.db-shm"] {
        let p = data_dir.join(side);
        if p.exists() {
            std::fs::remove_file(p)?;
        }
    }
    std::fs::rename(&tmp, &target)?;
    Ok(())
}
