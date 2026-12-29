//! Updates for the phone app. Like the computer's, they come from the newest published release and
//! its `latest.json`, but Tauri's updater does not work on Android: here the new app file (an APK)
//! is downloaded and handed to Android's own installer, which asks the user to confirm. Android
//! refuses a file that is not signed with the same key as the installed app, so nobody else can
//! push an update.

use serde::Deserialize;
use std::collections::HashMap;

#[derive(Deserialize)]
struct Manifest {
    version: String,
    platforms: HashMap<String, Platform>,
}

#[derive(Deserialize)]
struct Platform {
    url: String,
}

impl Manifest {
    /// Where the phone app is, if this release has one and is newer than `current`.
    fn newer_than(&self, current: &str) -> Option<&str> {
        let app = self.platforms.get("android")?;
        (numbers(&self.version)? > numbers(current)?).then_some(app.url.as_str())
    }
}

/// "1.0.16" as numbers, so that 1.0.16 is newer than 1.0.9.
fn numbers(version: &str) -> Option<Vec<u32>> {
    version.split('.').map(|n| n.parse().ok()).collect()
}

#[cfg(target_os = "android")]
pub mod commands {
    use super::Manifest;
    use crate::offline_map;
    use std::path::PathBuf;
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{AppHandle, Manager, State, Wry};

    /// A test build can read another address (see README, "Phone updates").
    const LATEST: &str = match option_env!("STRATA_PHONE_UPDATE_URL") {
        Some(url) => url,
        None => "https://github.com/Mehulsri07/StrataField/releases/latest/download/latest.json",
    };

    pub struct Installer(PluginHandle<Wry>);

    /// Connects to ApkInstaller.kt, which opens Android's installer.
    pub fn plugin() -> TauriPlugin<Wry> {
        Builder::new("apk-installer")
            .setup(|app, api| {
                let installer =
                    api.register_android_plugin("com.strata.stratafield", "ApkInstaller")?;
                app.manage(Installer(installer));
                // Left from the last update.
                let _ = std::fs::remove_file(apk(app)?);
                Ok(())
            })
            .build()
    }

    fn current(app: &AppHandle) -> String {
        app.package_info().version.to_string()
    }

    fn apk(app: &AppHandle) -> tauri::Result<PathBuf> {
        Ok(app.path().app_cache_dir()?.join("update.apk"))
    }

    async fn latest() -> Result<Manifest, String> {
        async {
            offline_map::client()?
                .get(LATEST)
                .send()
                .await?
                .error_for_status()?
                .json()
                .await
        }
        .await
        .map_err(|e: reqwest::Error| e.to_string())
    }

    /// The version of a newer phone app, or nothing when this one is the newest.
    #[tauri::command]
    pub async fn phone_update_check(app: AppHandle) -> Result<Option<String>, String> {
        let latest = latest().await?;
        Ok(latest
            .newer_than(&current(&app))
            .map(|_| latest.version.clone()))
    }

    /// Downloads the newer app, reporting progress as `phone-update-progress` events, and opens
    /// Android's installer.
    #[tauri::command]
    pub async fn phone_update_install(
        app: AppHandle,
        installer: State<'_, Installer>,
    ) -> Result<(), String> {
        let latest = latest().await?;
        let url = latest
            .newer_than(&current(&app))
            .ok_or("This is already the newest version.")?;
        let file = apk(&app).map_err(|e| e.to_string())?;
        offline_map::download(&app, url, &file, "update", "phone-update-progress").await?;
        installer
            .0
            .run_mobile_plugin_async::<()>("install", serde_json::json!({ "path": file }))
            .await
            .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offers_only_a_newer_release_that_has_a_phone_app() {
        let manifest = |version: &str, platform: &str| -> Manifest {
            serde_json::from_value(serde_json::json!({
                "version": version, "notes": "", "pub_date": "2026-12-30T00:00:00Z",
                "platforms": { platform: { "signature": "", "url": "https://example.com/app" } },
            }))
            .unwrap()
        };
        let app = Some("https://example.com/app");
        assert_eq!(manifest("1.0.16", "android").newer_than("1.0.9"), app);
        assert_eq!(manifest("1.1.0", "android").newer_than("1.0.16"), app);
        assert_eq!(manifest("1.0.16", "android").newer_than("1.0.16"), None);
        assert_eq!(manifest("1.0.9", "android").newer_than("1.0.16"), None);
        assert_eq!(
            manifest("2.0.0", "windows-x86_64").newer_than("1.0.16"),
            None
        );
    }
}
