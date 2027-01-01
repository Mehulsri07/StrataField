//! Borewells recorded on the phone, kept until the computer has them. One JSON file each in
//! `<data folder>/field`, outside the database, so replacing the read-only copy never touches them.

use crate::state::AppState;
use crate::support;
use serde_json::Value;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use tauri::State;

type Res<T> = Result<T, String>;

fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join("field")
}

fn path_of(data_dir: &Path, id: &str) -> Res<PathBuf> {
    record_path(&folder(data_dir), id)
}

/// Ids name files, so only a plain lowercase UUID is accepted.
pub fn record_path(folder: &Path, id: &str) -> Res<PathBuf> {
    let ok = id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_digit() || (b'a'..=b'f').contains(&b),
        });
    if !ok {
        return Err("This borewell's id is not valid.".into());
    }
    Ok(folder.join(format!("{id}.json")))
}

fn read_file(path: &Path) -> Res<Value> {
    let bytes = std::fs::read(path).map_err(|e| format!("Could not read the borewell: {e}"))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("Could not read the borewell: {e}"))
}

/// Writes beside the old file, then swaps it in, so a crash leaves one whole record.
pub fn write_file(path: &Path, record: &Value) -> Res<()> {
    let temp = path.with_extension("tmp");
    (|| -> std::io::Result<()> {
        std::fs::create_dir_all(path.parent().expect("records have a folder"))?;
        let mut file = std::fs::File::create(&temp)?;
        file.write_all(&serde_json::to_vec(record)?)?;
        file.sync_all()?;
        std::fs::rename(&temp, path)
    })()
    .map_err(|e| format!("Could not save the borewell: {e}"))
}

/// Sent either way: over Wi-Fi, or saved as a file for the computer. It can no longer be changed.
pub fn is_sent(record: &Value) -> bool {
    record["status"] == "sent"
}

/// The computer itself said it has this one. A file may never have got there.
#[cfg_attr(not(any(mobile, test)), allow(dead_code))]
pub fn is_delivered(record: &Value) -> bool {
    is_sent(record) && record["by"] != "file"
}

/// Held while a record is read and then written, so a save and a sync never undo each other.
static WRITING: Mutex<()> = Mutex::new(());
fn writing() -> MutexGuard<'static, ()> {
    WRITING.lock().unwrap_or_else(|e| e.into_inner())
}

fn photos_mut(record: &mut Value) -> impl Iterator<Item = &mut Value> {
    record
        .get_mut("photos")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
}

/// Every record, newest first, without the photo contents (they are large; `get` has them).
/// Also returns what was wrong with any file that could not be read; those files are kept.
pub fn list(data_dir: &Path) -> Res<(Vec<Value>, Vec<String>)> {
    let entries = match std::fs::read_dir(folder(data_dir)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((vec![], vec![])),
        Err(e) => return Err(format!("Could not read the borewells on this phone: {e}")),
    };
    let (mut records, mut damaged) = (vec![], vec![]);
    for path in entries.flatten().map(|e| e.path()) {
        if path.extension().is_none_or(|x| x != "json") {
            continue;
        }
        match read_file(&path) {
            Ok(mut record) => {
                photos_mut(&mut record).for_each(|p| p["dataBase64"] = "".into());
                records.push(record);
            }
            Err(e) => damaged.push(format!("{}: {e}", path.display())),
        }
    }
    records.sort_by(|a, b| b["createdAt"].as_str().cmp(&a["createdAt"].as_str()));
    Ok((records, damaged))
}

pub fn get(data_dir: &Path, id: &str) -> Res<Value> {
    read_file(&path_of(data_dir, id)?)
}

pub fn save(data_dir: &Path, record: &Value) -> Res<()> {
    let _writing = writing();
    let path = path_of(data_dir, record["id"].as_str().unwrap_or_default())?;
    if path.exists() && read_file(&path).is_ok_and(|old| is_sent(&old)) {
        return Err("This borewell was already sent to the computer. Correct it there.".into());
    }
    let has_empty_photo = record["photos"]
        .as_array()
        .is_some_and(|all| all.iter().any(|p| p["dataBase64"] == ""));
    if has_empty_photo {
        return Err("A photo has no contents, so the borewell was not saved.".into());
    }
    write_file(&path, record)
}

fn delete(data_dir: &Path, id: &str) -> Res<()> {
    let _writing = writing();
    let path = path_of(data_dir, id)?;
    if is_sent(&read_file(&path)?) {
        return Err("This borewell was sent and is waiting to be imported on the computer.".into());
    }
    std::fs::remove_file(path).map_err(|e| format!("Could not delete the borewell: {e}"))
}

/// Marks borewells saved in a file for the computer. The next sync over Wi-Fi sends them as well.
pub fn mark_shared(data_dir: &Path, ids: &[String]) -> Res<()> {
    let _writing = writing();
    for id in ids {
        let path = path_of(data_dir, id)?;
        let mut record = read_file(&path)?;
        if !is_sent(&record) {
            record["status"] = "sent".into();
            record["by"] = "file".into();
            write_file(&path, &record)?;
        }
    }
    Ok(())
}

/// Marks a borewell the computer said it has, unless it was changed here since `sent` was read.
#[cfg_attr(not(any(mobile, test)), allow(dead_code))]
pub fn mark_delivered(data_dir: &Path, id: &str, sent: &Value) -> Res<bool> {
    let _writing = writing();
    let path = path_of(data_dir, id)?;
    let mut record = read_file(&path)?;
    if record != *sent {
        return Ok(false);
    }
    record["status"] = "sent".into();
    if let Some(fields) = record.as_object_mut() {
        fields.remove("by");
    }
    write_file(&path, &record)?;
    Ok(true)
}

/// The computer said it no longer has this one: it can be changed, sent or deleted here again.
#[cfg_attr(not(any(mobile, test)), allow(dead_code))]
pub fn mark_unsent(data_dir: &Path, id: &str) -> Res<bool> {
    let _writing = writing();
    let path = path_of(data_dir, id)?;
    let mut record = read_file(&path)?;
    if !is_delivered(&record) {
        return Ok(false);
    }
    record["status"] = "unsent".into();
    write_file(&path, &record)?;
    Ok(true)
}

/// Deletes sent records that are now in the read-only copy, and returns their ids.
pub fn clear_imported(data_dir: &Path, ids_in_copy: &[String]) -> Res<Vec<String>> {
    let mut gone = vec![];
    for id in ids_in_copy {
        let Ok(path) = path_of(data_dir, id) else {
            continue; // borewells from older versions have other ids
        };
        if path.exists() && is_sent(&read_file(&path)?) {
            std::fs::remove_file(&path).map_err(|e| e.to_string())?;
            gone.push(id.clone());
        }
    }
    Ok(gone)
}

fn data_dir(state: &AppState) -> &Path {
    Path::new(&state.startup.data_folder)
}

#[tauri::command(async)]
pub fn field_list(state: State<AppState>) -> Res<Vec<Value>> {
    let (records, damaged) = list(data_dir(&state))?;
    for problem in damaged {
        support::log_line(data_dir(&state), "ERROR", "field_list", &problem);
    }
    Ok(records)
}

#[tauri::command(async)]
pub fn field_get(state: State<AppState>, id: String) -> Res<Value> {
    get(data_dir(&state), &id)
}

#[tauri::command(async)]
pub fn field_save(state: State<AppState>, record: Value) -> Res<()> {
    save(data_dir(&state), &record)
}

#[tauri::command(async)]
pub fn field_delete(state: State<AppState>, id: String) -> Res<()> {
    delete(data_dir(&state), &id)
}

#[tauri::command(async)]
pub fn field_mark_sent(state: State<AppState>, ids: Vec<String>) -> Res<()> {
    mark_shared(data_dir(&state), &ids)
}

#[tauri::command(async)]
pub fn field_clear_imported(state: State<AppState>, ids_in_copy: Vec<String>) -> Res<Vec<String>> {
    clear_imported(data_dir(&state), &ids_in_copy)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const A: &str = "3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b";
    const B: &str = "0b9d6c52-1c1f-4a55-9d0e-6a1f5b7c8d9e";

    fn record(id: &str, status: &str, created: &str) -> Value {
        json!({ "id": id, "createdAt": created, "status": status,
                "borewell": { "borewellId": "BW-1" }, "accuracyM": 12, "strata": [], "pipes": [],
                "photos": [{ "name": "a.jpg", "dataBase64": "/9j/" }] })
    }

    fn ids(dir: &Path) -> Vec<String> {
        let (records, _) = list(dir).unwrap();
        records
            .iter()
            .map(|r| r["id"].as_str().unwrap().into())
            .collect()
    }

    #[test]
    fn save_then_list_returns_it() {
        let dir = tempfile::tempdir().unwrap();
        assert!(ids(dir.path()).is_empty(), "no folder yet is an empty list");
        let a = record(A, "unsent", "2026-12-20T10:00:00Z");
        save(dir.path(), &a).unwrap();
        save(dir.path(), &record(B, "unsent", "2026-12-21T10:00:00Z")).unwrap();
        assert_eq!(ids(dir.path()), [B, A], "newest first");
        assert_eq!(get(dir.path(), A).unwrap(), a, "read back in full");
        let (listed, _) = list(dir.path()).unwrap();
        assert_eq!(
            listed[1]["photos"][0]["dataBase64"], "",
            "the list leaves photo contents out"
        );
    }

    #[test]
    fn a_listed_record_cannot_be_saved_over_its_photos() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), &record(A, "unsent", "x")).unwrap();
        let (listed, _) = list(dir.path()).unwrap();
        assert!(save(dir.path(), &listed[0]).is_err());
        assert_eq!(
            get(dir.path(), A).unwrap()["photos"][0]["dataBase64"],
            "/9j/"
        );
    }

    #[test]
    fn a_damaged_file_does_not_hide_the_others() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), &record(A, "unsent", "x")).unwrap();
        std::fs::write(dir.path().join("field").join(format!("{B}.json")), "{").unwrap();
        let (records, damaged) = list(dir.path()).unwrap();
        assert_eq!((records.len(), damaged.len()), (1, 1));
    }

    #[test]
    fn delete_refuses_a_sent_record() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), &record(A, "unsent", "x")).unwrap();
        save(dir.path(), &record(B, "unsent", "x")).unwrap();
        mark_shared(dir.path(), &[A.into()]).unwrap();
        assert!(delete(dir.path(), A).is_err());
        assert!(
            save(dir.path(), &record(A, "unsent", "x")).is_err(),
            "sent records are read-only"
        );
        delete(dir.path(), B).unwrap();
        assert_eq!(ids(dir.path()), [A]);
    }

    #[test]
    fn bad_id_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        for bad in ["../x", "", "3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4/"] {
            assert!(save(dir.path(), &record(bad, "unsent", "x")).is_err());
            assert!(delete(dir.path(), bad).is_err());
        }
    }

    #[test]
    fn clear_imported_only_removes_sent_records_in_the_copy() {
        let dir = tempfile::tempdir().unwrap();
        let c = "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d";
        for id in [A, B, c] {
            save(dir.path(), &record(id, "unsent", "x")).unwrap();
        }
        mark_shared(dir.path(), &[A.into(), B.into()]).unwrap();
        // A is sent and in the copy; B is sent but not in it; c is in it but was never sent.
        let gone = clear_imported(dir.path(), &[A.into(), c.into()]).unwrap();
        assert_eq!(gone, [A]);
        let mut left = ids(dir.path());
        left.sort();
        assert_eq!(left, [B, c]);
    }

    #[test]
    fn copy_replacement_leaves_field_records_alone() {
        let pc = tempfile::tempdir().unwrap();
        let (db, _) = strata_db::Database::open(pc.path()).unwrap();
        let copy = strata_db::phone_copy::make(&db, &pc.path().join("phone.db")).unwrap();
        let phone = tempfile::tempdir().unwrap();
        save(phone.path(), &record(A, "unsent", "x")).unwrap();
        strata_db::phone_copy::install(phone.path(), &copy).unwrap();
        assert_eq!(ids(phone.path()), [A]);
    }
}
