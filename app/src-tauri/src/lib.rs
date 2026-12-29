mod commands;
mod field;
mod geocode;
mod guard;
mod offline_map;
#[cfg(any(target_os = "android", test))]
mod phone_update;
mod photo;
mod state;
mod support;
mod sync;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init());
    // Self-update and restart on the computer. The phone has its own way (phone_update.rs).
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    // "Use my position" on the phone's New borewell form.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_geolocation::init());
    // Scans the pairing code on the computer's screen.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(phone_update::commands::plugin());
    let app = builder
        .setup(|app| {
            let locations = state::Locations::for_platform(app)?;
            // A crash is written to the log (kept on this computer) before the usual handling.
            let log_dir = locations.data_dir.clone();
            let default_hook = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                support::log_line(&log_dir, "PANIC", "app", &info.to_string());
                default_hook(info);
            }));
            // Photos are shown from the attachments folder of whichever data folder was opened.
            let _ = app
                .asset_protocol_scope()
                .allow_directory(locations.data_dir.join("attachments"), true);
            app.manage(state::start(&locations));
            // A problem is in the log; pairing again shows it.
            #[cfg(desktop)]
            let _ = sync::server::start_if_paired(app.handle());
            open_main_window(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::startup_status,
            commands::data_version,
            commands::phone_copy_save,
            commands::phone_copy_load,
            sync::pairing_status,
            #[cfg(desktop)]
            sync::server::phone_pair_new,
            #[cfg(desktop)]
            sync::server::from_phone_list,
            #[cfg(desktop)]
            sync::server::from_phone_remove,
            #[cfg(mobile)]
            sync::client::commands::phone_pair_with,
            #[cfg(mobile)]
            sync::client::commands::phone_sync,
            #[cfg(target_os = "android")]
            phone_update::commands::phone_update_check,
            #[cfg(target_os = "android")]
            phone_update::commands::phone_update_install,
            field::field_list,
            field::field_get,
            field::field_save,
            field::field_delete,
            field::field_mark_sent,
            field::field_clear_imported,
            commands::borewells_search,
            commands::borewell_get,
            commands::borewell_create,
            commands::borewell_update,
            commands::borewell_delete,
            commands::borewell_restore,
            commands::borewell_delete_permanently,
            commands::strata_save,
            commands::pipes_save,
            commands::water_reading_add,
            commands::water_reading_delete,
            commands::materials_list,
            commands::material_create,
            commands::material_update,
            commands::material_delete,
            commands::projects_list,
            commands::project_rename,
            commands::photo_add,
            commands::file_add,
            commands::attachment_remove,
            commands::import_save,
            commands::borewells_existing,
            commands::history_recent,
            commands::sections_list,
            commands::section_save,
            commands::section_delete,
            commands::backups_list,
            commands::backup_create,
            commands::backup_restore,
            commands::legacy_import,
            commands::open_folder,
            support::log_error,
            support::support_details,
            support::open_log,
            commands::backup_second_copy_get,
            commands::backup_second_copy_set,
            commands::backup_second_copy_now,
            commands::open_guide,
            offline_map::offline_map_status,
            offline_map::offline_map_download,
            offline_map::offline_map_remove,
            offline_map::offline_map_read,
            commands::setting_get,
            commands::setting_set,
            commands::place_search,
            commands::photo_metadata,
            commands::read_spreadsheet,
            commands::soil_names_unlinked,
            commands::soil_name_link,
        ])
        .build(tauri::generate_context!())
        .expect("error while starting StrataField");

    app.run(|handle, event| {
        // Take the daily automatic backup on the way out too, so a long session is covered.
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = handle.try_state::<state::AppState>() {
                if let Ok(db) = state.db() {
                    let _ = state::automatic_backup_if_due(&db);
                }
            }
        }
    });
}

/// Opens the main window described in tauri.conf.json (which has `create: false` so that it is
/// opened here, after the data is ready).
fn open_main_window(app: &mut tauri::App) -> tauri::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .cloned()
        .expect("tauri.conf.json describes the main window");
    #[allow(unused_mut)]
    let mut window = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?;
    // Development builds only: the end-to-end test (e2e/) sets STRATA_E2E_DEBUG_PORT to control the
    // window through WebView2's debugging port. Installed (release) builds ignore it.
    #[cfg(debug_assertions)]
    if let Ok(port) = std::env::var("STRATA_E2E_DEBUG_PORT") {
        if let Ok(port) = port.parse::<u16>() {
            window = window.additional_browser_args(&format!(
                "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
            ));
        }
    }
    window.build()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_creates_the_shared_database_and_brings_over_old_data_once() {
        let roaming = std::env::temp_dir().join(format!("strata-startup-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&roaming);
        let old_dir = roaming.join("StrataField");
        std::fs::create_dir_all(&old_dir).unwrap();
        {
            let c = strata_db::Connection::open(old_dir.join("stratafield.db")).unwrap();
            c.execute_batch(
                "CREATE TABLE borewells (id TEXT PRIMARY KEY, borewell_id TEXT, project TEXT, owner_name TEXT, city TEXT, date TEXT, created_at TEXT, updated_at TEXT);
                 INSERT INTO borewells VALUES ('old1','BW-OLD','Default Project','Asha','Lucknow','2025-01-01','2025-01-01T00:00:00Z','2025-01-01T00:00:00Z');",
            )
            .unwrap();
        }

        let first = state::start(&state::Locations::standard(&roaming));
        assert!(first.startup.error.is_none(), "{:?}", first.startup.error);
        assert!(roaming.join("Strata").join("strata.db").exists());
        assert_eq!(
            first.startup.legacy_import.as_ref().map(|r| r.borewells),
            Some(1)
        );
        assert!(
            first.startup.automatic_backup.is_some(),
            "first start with data takes a backup"
        );
        drop(first);

        let second = state::start(&state::Locations::standard(&roaming));
        assert!(
            second.startup.legacy_import.is_none(),
            "old data is brought over only once"
        );
        assert!(
            second.startup.automatic_backup.is_none(),
            "one automatic backup a day"
        );
        drop(second);
        let _ = std::fs::remove_dir_all(&roaming);
    }
}
