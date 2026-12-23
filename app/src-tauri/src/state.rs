//! Opening the shared database when the app starts.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{RwLock, RwLockReadGuard};
use std::time::{Duration, SystemTime};
use strata_db::backup::{self, BackupReason};
use strata_db::legacy::{self, LegacyImportReport};
use strata_db::{Database, DbError, OpenReport};

/// Name of the folder, inside the roaming app-data folder, that every Strata app shares.
#[cfg_attr(mobile, allow(dead_code))]
pub const SHARED_FOLDER: &str = "Strata";

/// How old the newest automatic backup may be before start-up takes a new one.
const AUTO_BACKUP_EVERY: Duration = Duration::from_secs(24 * 60 * 60);

pub struct AppState {
    /// Behind a lock so the phone can close it, swap in a new read-only copy and open it again.
    pub db: RwLock<Option<Database>>,
    pub startup: StartupStatus,
}

/// What happened at start-up, shown by the screens (for example a one-time
/// "your data was brought over" message, or why the database could not open).
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StartupStatus {
    pub data_folder: String,
    pub open: Option<OpenReport>,
    pub legacy_import: Option<LegacyImportReport>,
    pub legacy_import_error: Option<String>,
    pub automatic_backup: Option<String>,
    pub error: Option<String>,
}

impl AppState {
    pub fn db(&self) -> Result<DbRef<'_>, String> {
        let guard = self.db.read().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            return Err(self
                .startup
                .error
                .clone()
                .unwrap_or_else(|| "The database is not available.".into()));
        }
        Ok(DbRef(guard))
    }

    /// Replaces the phone's read-only copy with the file `incoming`, which is used up.
    /// If it is not a good copy, the old one stays and opens again.
    pub fn install_copy(&self, incoming: &Path) -> Result<(), String> {
        let data_dir = Path::new(&self.startup.data_folder);
        let mut db = self.db.write().unwrap_or_else(|e| e.into_inner());
        *db = None; // closes the old copy
        let installed = strata_db::phone_copy::install(data_dir, incoming);
        let _ = std::fs::remove_file(incoming);
        let (reopened, _) = Database::open(data_dir).map_err(|e| e.to_string())?;
        *db = Some(reopened);
        installed.map_err(|e| e.to_string())
    }
}

/// The open database, held for reading; used like `&Database`.
pub struct DbRef<'a>(RwLockReadGuard<'a, Option<Database>>);

impl std::ops::Deref for DbRef<'_> {
    type Target = Database;
    fn deref(&self) -> &Database {
        self.0.as_ref().expect("checked in AppState::db")
    }
}

/// Where the shared data lives, and where to look for the older Electron app's data.
pub struct Locations {
    pub data_dir: PathBuf,
    /// Folder that contains `StrataField\stratafield.db` from the older app; `None` skips the import.
    pub legacy_root: Option<PathBuf>,
}

// The computer's locations are unused in the phone build.
#[cfg_attr(mobile, allow(dead_code))]
impl Locations {
    /// `%APPDATA%\Strata`, with old data looked for in `%APPDATA%\StrataField`.
    pub fn standard(roaming_app_data: &Path) -> Self {
        Self {
            data_dir: roaming_app_data.join(SHARED_FOLDER),
            legacy_root: Some(roaming_app_data.to_path_buf()),
        }
    }

    /// Where this copy of the app keeps its data. On the computer: %APPDATA% (roaming), where the
    /// shared database lives in %APPDATA%\Strata and the older Electron app's data (if any) in
    /// %APPDATA%\StrataField. On the phone: the app's own data folder, with no older data to bring over.
    pub fn for_platform<R: tauri::Runtime>(app: &tauri::App<R>) -> tauri::Result<Self> {
        use tauri::Manager;
        #[cfg(desktop)]
        {
            Ok(Self::from_env_or(&app.path().data_dir()?))
        }
        #[cfg(mobile)]
        {
            Ok(Self {
                data_dir: app.path().app_data_dir()?,
                legacy_root: None,
            })
        }
    }

    /// For development and automated testing only: `STRATA_DATA_DIR` puts the database somewhere
    /// else (so tests never touch real data), and `STRATA_LEGACY_ROOT` says where to look for old data.
    pub fn from_env_or(roaming_app_data: &Path) -> Self {
        match std::env::var_os("STRATA_DATA_DIR") {
            Some(dir) => Self {
                data_dir: PathBuf::from(dir),
                legacy_root: std::env::var_os("STRATA_LEGACY_ROOT").map(PathBuf::from),
            },
            None => Self::standard(roaming_app_data),
        }
    }
}

/// Opens `<data folder>/strata.db`. On the very first run it brings over the older Electron app's
/// data, if any. Failures are captured in `StartupStatus` so the app can still open and explain
/// what went wrong.
pub fn start(locations: &Locations) -> AppState {
    let data_dir = locations.data_dir.clone();
    let mut status = StartupStatus {
        data_folder: data_dir.to_string_lossy().into_owned(),
        ..Default::default()
    };

    let db = match Database::open(&data_dir) {
        Ok((db, report)) => {
            status.open = Some(report);
            Some(db)
        }
        Err(e) => {
            status.error = Some(e.to_string());
            None
        }
    };

    if let (Some(db), Some(legacy_root)) = (&db, &locations.legacy_root) {
        bring_over_legacy_data(db, legacy_root, &mut status);
    }
    if let Some(db) = &db {
        status.automatic_backup = automatic_backup_if_due(db).ok().flatten();
    }
    AppState {
        db: RwLock::new(db),
        startup: status,
    }
}

fn bring_over_legacy_data(db: &Database, roaming_app_data: &Path, status: &mut StartupStatus) {
    let Some(old) = legacy::find_legacy_database(roaming_app_data) else {
        return;
    };
    match db.with(legacy::already_imported) {
        Ok(false) => {}
        _ => return,
    }
    match legacy::import(db, &old) {
        Ok(report) => status.legacy_import = Some(report),
        Err(e) => status.legacy_import_error = Some(e.to_string()),
    }
}

/// Takes an automatic backup if there is data and none was taken in the last day.
pub fn automatic_backup_if_due(db: &Database) -> Result<Option<String>, DbError> {
    if db.with(strata_db::repo::borewells::count_active)? == 0 {
        return Ok(None);
    }
    let newest_auto: Option<PathBuf> = backup::list(&db.backups_dir())?
        .into_iter()
        .find(|b| b.kind == "auto")
        .map(|b| PathBuf::from(b.path));
    let due = match newest_auto.and_then(|p| std::fs::metadata(p).ok()?.modified().ok()) {
        Some(modified) => {
            SystemTime::now()
                .duration_since(modified)
                .unwrap_or_default()
                >= AUTO_BACKUP_EVERY
        }
        None => true,
    };
    if !due {
        return Ok(None);
    }
    Ok(Some(
        db.with(|c| backup::create(c, &db.backups_dir(), BackupReason::Automatic))?
            .file_name,
    ))
}

#[cfg(test)]
mod location_tests {
    use super::*;

    #[test]
    fn standard_locations_are_unchanged_on_desktop() {
        let roaming = Path::new("C:/Users/x/AppData/Roaming");
        let l = Locations::standard(roaming);
        assert_eq!(l.data_dir, roaming.join("Strata"));
        assert_eq!(l.legacy_root.as_deref(), Some(roaming));
    }
}
