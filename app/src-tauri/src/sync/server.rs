//! The computer's side: receives borewells from the phone and gives it the read-only copy.

use super::{crypto, received_folder, Pairing, SYNC_PORT};
use crate::state::AppState;
use crate::{field, support};
use serde_json::{json, Value};
use std::io::Read;
use std::path::Path;
use std::sync::{Arc, Mutex};
use strata_db::repo::borewells;
use strata_db::Database;
use tauri::{AppHandle, Emitter, Manager, State};
use tiny_http::{Method, Response, Server};

/// Larger messages are refused unread. One borewell with a dozen photos is about 10 MB.
const MAX_BODY: usize = 100 * 1024 * 1024;

/// Whatever is not sealed with the paired phone's key.
const REFUSED: u16 = 403;
/// Something went wrong here; the phone keeps its borewells and can try again.
const FAILED: u16 = 500;

/// Saves the borewells in a sealed message and answers with their ids. Each is on disk before
/// the answer is made. One sent again (the phone never heard back) replaces the first, as it may
/// have been corrected since; one that is already in StrataField is left alone.
fn handle_send(db: &Database, key: &[u8; 32], body: &[u8]) -> Result<Vec<u8>, u16> {
    let plain = crypto::open(key, b"send", body).map_err(|_| REFUSED)?;
    let file: Value = serde_json::from_slice(&plain).map_err(|_| FAILED)?;
    let records = file["records"].as_array().ok_or(FAILED)?;
    if file["format"] != "strata-field" || file["version"] != 1 {
        return Err(FAILED);
    }
    let ids: Vec<String> = records
        .iter()
        .map(|r| r["id"].as_str().unwrap_or_default().to_string())
        .collect();
    let folder = received_folder(db.data_dir());
    let paths = ids
        .iter()
        .map(|id| field::record_path(&folder, id))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| FAILED)?;
    let known = db
        .with(|c| borewells::existing(c, &ids))
        .map_err(|_| FAILED)?;
    for ((id, record), path) in ids.iter().zip(records).zip(&paths) {
        if !known.contains(id) {
            let one = json!({ "format": "strata-field", "version": 1, "records": [record] });
            field::write_file(path, &one).map_err(|_| FAILED)?;
        }
    }
    let answer = serde_json::to_vec(&ids).map_err(|_| FAILED)?;
    Ok(crypto::seal(
        key,
        &crypto::reply_context("send", body),
        &answer,
    ))
}

fn handle_copy(db: &Database, key: &[u8; 32], body: &[u8]) -> Result<Vec<u8>, u16> {
    crypto::open(key, b"copy", body).map_err(|_| REFUSED)?;
    let path = db.data_dir().join("phone-copy.sending.db");
    let copy = strata_db::phone_copy::make(db, &path)
        .map_err(|_| FAILED)
        .and_then(|p| std::fs::read(p).map_err(|_| FAILED));
    let _ = std::fs::remove_file(&path);
    Ok(crypto::seal(
        key,
        &crypto::reply_context("copy", body),
        &copy?,
    ))
}

fn answer(db: &Database, path: &str, body: &[u8]) -> Result<Vec<u8>, u16> {
    // Read each time: pairing again replaces the old phone at once.
    let pairing = Pairing::load(db.data_dir()).ok_or(REFUSED)?;
    // One at a time, so two messages never write the same file together.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    match path {
        "/send" => handle_send(db, &pairing.key, body),
        "/copy" => handle_copy(db, &pairing.key, body),
        _ => Err(REFUSED),
    }
}

type Answer = dyn Fn(&str, &[u8]) -> Result<Vec<u8>, u16> + Send + Sync;

/// Answers messages for as long as the app is open. Each has its own thread, so a phone that
/// loses the Wi-Fi half-way does not hold up the next try.
fn serve(server: Server, answer: Arc<Answer>) {
    for mut request in server.incoming_requests() {
        let answer = answer.clone();
        std::thread::spawn(move || {
            let size = request.body_length().unwrap_or(usize::MAX);
            let result = if *request.method() != Method::Post || size > MAX_BODY {
                Err(REFUSED)
            } else {
                let mut body = Vec::new();
                match request
                    .as_reader()
                    .take(MAX_BODY as u64)
                    .read_to_end(&mut body)
                {
                    Ok(_) => answer(request.url(), &body),
                    Err(_) => Err(FAILED),
                }
            };
            let _ = match result {
                Ok(bytes) => request.respond(Response::from_data(bytes)),
                Err(status) => request.respond(Response::empty(status)),
            };
        });
    }
}

/// Starts listening, once, if a phone is paired. Windows asks about its firewall the first time.
pub fn start_if_paired(app: &AppHandle) -> Result<(), String> {
    static STARTED: Mutex<bool> = Mutex::new(false);
    let state = app.state::<AppState>();
    let data_dir = state.startup.data_folder.clone();
    let mut started = STARTED.lock().unwrap_or_else(|e| e.into_inner());
    if *started || Pairing::load(Path::new(&data_dir)).is_none() {
        return Ok(());
    }
    let server = Server::http(("0.0.0.0", SYNC_PORT)).map_err(|e| {
        support::log_line(Path::new(&data_dir), "ERROR", "sync", &e.to_string());
        "The phone cannot reach this computer right now. Close every StrataField window, open it again and try once more.".to_string()
    })?;
    *started = true;
    let app = app.clone();
    let answer: Arc<Answer> = Arc::new(move |path, body| {
        let state = app.state::<AppState>();
        let db = state.db().map_err(|_| FAILED)?;
        let result = answer(&db, path, body);
        match (&result, path) {
            (Ok(_), "/send") => {
                let _ = app.emit("from-phone", ()); // the screens show what arrived
            }
            (Err(FAILED), _) => {
                support::log_line(db.data_dir(), "ERROR", "sync", &format!("{path} failed"));
            }
            _ => {}
        }
        result
    });
    std::thread::spawn(move || serve(server, answer));
    Ok(())
}

/// This computer's addresses on home networks (Windows gives all of them for its own name).
fn lan_addresses() -> Result<Vec<String>, String> {
    use std::net::{IpAddr, ToSocketAddrs};
    let name = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "localhost".into());
    let found: Vec<String> = (name.as_str(), SYNC_PORT)
        .to_socket_addrs()
        .into_iter()
        .flatten()
        .filter_map(|a| match a.ip() {
            IpAddr::V4(ip) if ip.is_private() => Some(ip.to_string()),
            _ => None,
        })
        .collect();
    if found.is_empty() {
        return Err(
            "This computer is not on a network. Connect it to the Wi-Fi and try again.".into(),
        );
    }
    Ok(found)
}

/// Makes a new key and returns the QR code (SVG) for the phone. The phone paired before stops working.
#[tauri::command(async)]
pub fn phone_pair_new(app: AppHandle, state: State<AppState>) -> Result<String, String> {
    let pairing = Pairing {
        v: 1,
        hosts: lan_addresses()?,
        port: SYNC_PORT,
        key: crypto::new_key(),
    };
    let code = serde_json::to_string(&pairing).map_err(|e| e.to_string())?;
    let qr = qrcode::QrCode::with_error_correction_level(code, qrcode::EcLevel::L)
        .map_err(|e| e.to_string())?;
    pairing.save(Path::new(&state.startup.data_folder))?;
    start_if_paired(&app)?;
    Ok(qr
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(240, 240)
        .build())
}

/// The files of borewells the phone sent that are not in StrataField yet, oldest first.
/// Those imported since are deleted here: the import kept its own copy.
fn received(db: &Database) -> Result<Vec<String>, String> {
    let folder = received_folder(db.data_dir());
    let entries = match std::fs::read_dir(&folder) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(format!("Could not read the borewells from the phone: {e}")),
    };
    let mut waiting = vec![];
    for entry in entries.flatten() {
        let path = entry.path();
        if !super::is_received(db.data_dir(), &path) {
            continue;
        }
        let id = path
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let known = db
            .with(|c| borewells::existing(c, &[id]))
            .map_err(|e| e.to_string())?;
        if known.is_empty() {
            let when = entry.metadata().and_then(|m| m.modified()).ok();
            waiting.push((when, path.to_string_lossy().into_owned()));
        } else {
            let _ = std::fs::remove_file(&path);
        }
    }
    waiting.sort();
    Ok(waiting.into_iter().map(|(_, path)| path).collect())
}

#[tauri::command(async)]
pub fn from_phone_list(state: State<AppState>) -> Result<Vec<String>, String> {
    received(&*state.db()?)
}

/// Drops a received borewell the user does not want. It stays on the phone.
#[tauri::command(async)]
pub fn from_phone_remove(state: State<AppState>, id: String) -> Result<(), String> {
    let folder = received_folder(Path::new(&state.startup.data_folder));
    std::fs::remove_file(field::record_path(&folder, &id)?)
        .map_err(|e| format!("Could not remove the borewell: {e}"))
}

#[cfg(test)]
mod tests {
    use super::super::client;
    use super::*;
    use strata_db::models::BorewellInput;

    const A: &str = "3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b";
    const B: &str = "0b9d6c52-1c1f-4a55-9d0e-6a1f5b7c8d9e";
    const KEY: [u8; 32] = [7; 32];

    fn pc() -> (tempfile::TempDir, Database) {
        let dir = tempfile::tempdir().unwrap();
        let (db, _) = Database::open(dir.path()).unwrap();
        (dir, db)
    }

    fn message(owner: &str, ids: &[&str]) -> Vec<u8> {
        let records: Vec<Value> = ids
            .iter()
            .map(|id| json!({ "id": id, "borewell": { "ownerName": owner } }))
            .collect();
        let file = json!({ "format": "strata-field", "version": 1, "records": records });
        crypto::seal(&KEY, b"send", &serde_json::to_vec(&file).unwrap())
    }

    fn ids_in(answer: &[u8], request: &[u8]) -> Vec<String> {
        let plain = crypto::open(&KEY, &crypto::reply_context("send", request), answer).unwrap();
        serde_json::from_slice(&plain).unwrap()
    }

    fn files(db: &Database) -> usize {
        std::fs::read_dir(received_folder(db.data_dir())).map_or(0, |d| d.count())
    }

    fn import(db: &Database, id: &str) {
        let input = BorewellInput {
            id: Some(id.into()),
            borewell_id: "BW-1".into(),
            owner_name: "Asha".into(),
            ..Default::default()
        };
        db.with_tx(|tx| borewells::create(tx, &input)).unwrap();
    }

    #[test]
    fn send_writes_to_disk_before_answering() {
        let (_dir, db) = pc();
        let m = message("Asha", &[A, B]);
        assert_eq!(ids_in(&handle_send(&db, &KEY, &m).unwrap(), &m), [A, B]);
        assert_eq!(files(&db), 2);
        assert_eq!(received(&db).unwrap().len(), 2);
    }

    #[test]
    fn resend_after_lost_answer_is_not_a_second_borewell() {
        let (_dir, db) = pc();
        handle_send(&db, &KEY, &message("Asha", &[A])).unwrap();
        // Corrected on the phone before trying again: the correction is what counts.
        let m = message("Usha", &[A]);
        assert_eq!(ids_in(&handle_send(&db, &KEY, &m).unwrap(), &m), [A]);
        assert_eq!(files(&db), 1);
        let kept = std::fs::read_to_string(&received(&db).unwrap()[0]).unwrap();
        assert!(kept.contains("Usha") && !kept.contains("Asha"));
    }

    #[test]
    fn a_borewell_already_in_stratafield_is_received_but_not_listed() {
        let (_dir, db) = pc();
        handle_send(&db, &KEY, &message("Asha", &[A])).unwrap();
        import(&db, A);
        assert!(received(&db).unwrap().is_empty());
        assert_eq!(files(&db), 0, "its file is cleared once imported");
        let m = message("Asha", &[A]);
        assert_eq!(ids_in(&handle_send(&db, &KEY, &m).unwrap(), &m), [A]);
        assert_eq!(files(&db), 0);
    }

    #[test]
    fn send_with_the_wrong_key_writes_nothing() {
        let (_dir, db) = pc();
        assert_eq!(
            handle_send(&db, &[8; 32], &message("Asha", &[A])),
            Err(REFUSED)
        );
        assert_eq!(
            answer(&db, "/send", &message("Asha", &[A])),
            Err(REFUSED),
            "not paired"
        );
        assert_eq!(files(&db), 0);
    }

    #[test]
    fn a_bad_id_writes_nothing() {
        let (_dir, db) = pc();
        assert_eq!(
            handle_send(&db, &KEY, &message("Asha", &[A, "../../x"])),
            Err(FAILED)
        );
        assert_eq!(files(&db), 0);
    }

    #[test]
    fn copy_opens_on_the_phone_side() {
        let (dir, db) = pc();
        import(&db, A);
        let request = crypto::seal(&KEY, b"copy", b"");
        let sealed = handle_copy(&db, &KEY, &request).unwrap();
        let copy = crypto::open(&KEY, &crypto::reply_context("copy", &request), &sealed).unwrap();
        let path = dir.path().join("got.db");
        std::fs::write(&path, copy).unwrap();
        strata_db::backup::verify(&path).unwrap();
        let count: i64 = strata_db::Connection::open(&path)
            .unwrap()
            .query_row("SELECT COUNT(*) FROM borewells", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        assert!(!dir.path().join("phone-copy.sending.db").exists());
    }

    /// Both sides over a real connection: send, import on the computer, sync again.
    #[tokio::test]
    async fn phone_and_computer_sync_over_the_network() {
        let (dir, db) = pc();
        let server = Server::http("127.0.0.1:0").unwrap();
        let pairing = Pairing {
            v: 1,
            // The first address answers nothing, as a VPN's would.
            hosts: vec!["127.0.0.2".into(), "127.0.0.1".into()],
            port: server.server_addr().to_ip().unwrap().port(),
            key: KEY,
        };
        pairing.save(dir.path()).unwrap();
        let db = Arc::new(db);
        let on_pc = db.clone();
        std::thread::spawn(move || {
            serve(
                server,
                Arc::new(move |path, body| answer(&on_pc, path, body)),
            )
        });

        let phone = tempfile::tempdir().unwrap();
        for id in [A, B] {
            let record = json!({ "id": id, "status": "unsent", "borewell": {}, "photos": [] });
            field::save(phone.path(), &record).unwrap();
        }
        assert_eq!(client::send_unsent(phone.path(), &pairing).await, Ok(2));
        assert_eq!(received(&db).unwrap().len(), 2);
        assert_eq!(
            client::send_unsent(phone.path(), &pairing).await,
            Ok(0),
            "sent once"
        );

        import(&db, A);
        let copy = client::fetch_copy(phone.path(), &pairing).await.unwrap();
        strata_db::phone_copy::install(phone.path(), &copy).unwrap();
        assert_eq!(
            field::clear_imported(phone.path(), &[A.into()]).unwrap(),
            [A]
        );
        assert!(
            field::get(phone.path(), B).is_ok(),
            "not imported yet, so it stays"
        );

        // Paired with another phone since: this one is turned away and loses nothing.
        Pairing {
            key: [9; 32],
            ..pairing.clone()
        }
        .save(dir.path())
        .unwrap();
        let c = "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d";
        field::save(
            phone.path(),
            &json!({ "id": c, "status": "unsent", "photos": [] }),
        )
        .unwrap();
        let refused = client::send_unsent(phone.path(), &pairing).await;
        assert_eq!(refused, Err(client::NOT_PAIRED.to_string()));
        assert_eq!(field::get(phone.path(), c).unwrap()["status"], "unsent");
    }
}
