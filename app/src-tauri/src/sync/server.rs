//! The computer's side: receives borewells from the phone and gives it the read-only copy.

use super::{
    crypto, read_greeting, received_folder, Kind, Pairing, Received, FAILED, GREETING, MAX_MESSAGE,
    OK, REFUSED, SYNC_PORT, TOO_LARGE,
};
use crate::state::AppState;
use crate::{field, support};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use strata_db::repo::borewells;
use strata_db::Database;
use tauri::{AppHandle, Emitter, Manager, State};

/// More connections than this at once are turned away; one phone needs one.
const MAX_CONNECTIONS: usize = 16;

/// Tells two versions of a phone borewell apart.
fn fingerprint(record: &Value) -> Result<String, u8> {
    let mut record = record.clone();
    if let Some(fields) = record.as_object_mut() {
        // How it was sent, which is not part of the borewell.
        fields.remove("status");
        fields.remove("by");
    }
    let bytes = serde_json::to_vec(&record).map_err(|_| FAILED)?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

/// Saves the borewells in a sealed message and answers with their ids. Each is on disk before
/// the answer is made. One sent again (the phone never heard back) replaces the first, as it may
/// have been corrected since. One already in StrataField is left alone, and the answer says so
/// when this is not the version that was received: the phone must not take it for delivered.
fn handle_send(db: &Database, key: &[u8; 32], body: &[u8]) -> Result<Vec<u8>, u8> {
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
    let mut result = Received::default();
    for ((id, record), path) in ids.iter().zip(records).zip(&paths) {
        // Stays after the import, to recognise the same version sent again.
        let last = path.with_extension("last");
        let version = fingerprint(record)?;
        if !known.contains(id) {
            let one = json!({ "format": "strata-field", "version": 1, "records": [record] });
            field::write_file(path, &one).map_err(|_| FAILED)?;
            std::fs::write(&last, &version).map_err(|_| FAILED)?;
        } else if std::fs::read_to_string(&last).ok() != Some(version) {
            result.already_imported.push(id.clone());
            continue;
        }
        result.received.push(id.clone());
    }
    // What the phone had sent before and is still waiting for.
    for id in file["check"].as_array().into_iter().flatten() {
        let id = id.as_str().unwrap_or_default().to_string();
        if field::record_path(&folder, &id)
            .map_err(|_| FAILED)?
            .exists()
        {
            continue;
        }
        let in_bin = db
            .with(
                |c| match borewells::existing(c, std::slice::from_ref(&id))?.is_empty() {
                    true => Ok(None),
                    false => Ok(Some(borewells::get(c, &id)?.deleted_at.is_some())),
                },
            )
            .map_err(|_| FAILED)?;
        match in_bin {
            None => result.missing.push(id),
            Some(true) => result.in_bin.push(id),
            Some(false) => {} // the phone's copy has it
        }
    }
    let answer = serde_json::to_vec(&result).map_err(|_| FAILED)?;
    Ok(crypto::seal(
        key,
        &crypto::reply_context("send", body),
        &answer,
    ))
}

fn handle_copy(db: &Database, key: &[u8; 32], body: &[u8]) -> Result<Vec<u8>, u8> {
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

fn answer(db: &Database, kind: Kind, body: &[u8]) -> Result<Vec<u8>, u8> {
    // Read each time: pairing again replaces the old phone at once.
    let pairing = Pairing::load(db.data_dir()).ok_or(REFUSED)?;
    // One at a time, so two messages never write the same file together.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    match kind {
        Kind::Send => handle_send(db, &pairing.key, body),
        Kind::Copy => handle_copy(db, &pairing.key, body),
    }
}

type Answer = dyn Fn(Kind, &[u8]) -> Result<Vec<u8>, u8> + Send + Sync;

/// One connection. Nothing beyond the greeting is read, or memory set aside for it, before the
/// greeting has shown that the other side has the key.
fn talk(mut phone: TcpStream, data_dir: &Path, answer: &Answer) -> std::io::Result<()> {
    phone.set_read_timeout(Some(Duration::from_secs(10)))?;
    phone.set_write_timeout(Some(Duration::from_secs(30)))?;
    let mut greeting = [0; GREETING];
    phone.read_exact(&mut greeting)?;
    let Some((kind, length)) =
        Pairing::load(data_dir).and_then(|p| read_greeting(&p.key, &greeting))
    else {
        return phone.write_all(&[REFUSED]);
    };
    if length > MAX_MESSAGE {
        return phone.write_all(&[TOO_LARGE]);
    }
    phone.write_all(&[OK])?;
    phone.set_read_timeout(Some(Duration::from_secs(30)))?;
    let mut body = Vec::new();
    Read::by_ref(&mut phone)
        .take(length)
        .read_to_end(&mut body)?;
    if body.len() as u64 != length {
        return Ok(()); // the connection was lost
    }
    match answer(kind, &body) {
        Ok(sealed) => {
            phone.write_all(&[OK])?;
            phone.write_all(&(sealed.len() as u64).to_le_bytes())?;
            phone.write_all(&sealed)?;
            // The phone knows the length and hangs up first. If this side ends the connection
            // right behind a long answer, some networks lose its last bytes (seen on the
            // Android emulator).
            std::io::copy(&mut phone.take(64), &mut std::io::sink()).map(|_| ())
        }
        Err(status) => phone.write_all(&[status]),
    }
}

/// Answers messages for as long as the app is open. Each has its own thread, so a phone that
/// loses the Wi-Fi half-way does not hold up the next try.
fn serve(listener: TcpListener, data_dir: PathBuf, answer: Arc<Answer>) {
    let open = Arc::new(AtomicUsize::new(0));
    for phone in listener.incoming() {
        let Ok(phone) = phone else {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        };
        if open.load(Ordering::SeqCst) >= MAX_CONNECTIONS {
            continue; // dropped, which closes it
        }
        open.fetch_add(1, Ordering::SeqCst);
        let (open, data_dir, answer) = (open.clone(), data_dir.clone(), answer.clone());
        std::thread::spawn(move || {
            let _ = talk(phone, &data_dir, &*answer); // the phone notices, and tries again
            open.fetch_sub(1, Ordering::SeqCst);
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
    let listener = TcpListener::bind(("0.0.0.0", SYNC_PORT)).map_err(|e| {
        support::log_line(Path::new(&data_dir), "ERROR", "sync", &e.to_string());
        "The phone cannot reach this computer right now. Close every StrataField window, open it again and try once more.".to_string()
    })?;
    *started = true;
    let app = app.clone();
    let answer: Arc<Answer> = Arc::new(move |kind, body| {
        let state = app.state::<AppState>();
        let db = state.db().map_err(|_| FAILED)?;
        let result = answer(&db, kind, body);
        match (&result, kind) {
            (Ok(_), Kind::Send) => {
                let _ = app.emit("from-phone", ()); // the screens show what arrived
            }
            (Err(FAILED), _) => {
                let what = format!("{} failed", kind.name());
                support::log_line(db.data_dir(), "ERROR", "sync", &what);
            }
            _ => {}
        }
        result
    });
    std::thread::spawn(move || serve(listener, data_dir.into(), answer));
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

/// Drops a received borewell the user does not want. It stays on the phone, as not sent once it syncs.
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

    fn said(answer: &[u8], request: &[u8]) -> Received {
        let plain = crypto::open(&KEY, &crypto::reply_context("send", request), answer).unwrap();
        serde_json::from_slice(&plain).unwrap()
    }

    fn ids_in(answer: &[u8], request: &[u8]) -> Vec<String> {
        let said = said(answer, request);
        assert!(said.already_imported.is_empty());
        said.received
    }

    fn files(db: &Database) -> usize {
        std::fs::read_dir(received_folder(db.data_dir())).map_or(0, |d| {
            d.flatten()
                .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
                .count()
        })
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
    fn a_correction_to_an_imported_borewell_is_not_called_received() {
        let (_dir, db) = pc();
        handle_send(&db, &KEY, &message("Asha", &[A])).unwrap();
        import(&db, A);
        // The first answer was lost, and the borewell was corrected on the phone.
        let m = message("Usha", &[A]);
        let said = said(&handle_send(&db, &KEY, &m).unwrap(), &m);
        assert_eq!(said.already_imported, [A]);
        assert!(said.received.is_empty());
    }

    /// Whoever can reach the port must not be able to close the app or fill its memory.
    #[test]
    fn strangers_are_refused_and_the_next_message_still_works() {
        let (dir, _db) = pc();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        Pairing {
            v: 1,
            hosts: vec![],
            port: address.port(),
            key: KEY,
        }
        .save(dir.path())
        .unwrap();
        let folder = dir.path().to_path_buf();
        std::thread::spawn(move || {
            serve(listener, folder, Arc::new(|_, body| Ok(body.to_vec())));
        });
        let status = |first: &[u8]| {
            let mut c = TcpStream::connect(address).unwrap();
            c.write_all(first).unwrap();
            let mut status = [0];
            c.read_exact(&mut status).unwrap();
            (status[0], c)
        };
        let http = b"POST /send HTTP/1.1\r\nContent-Length: 99999999999999\r\n\r\n";
        assert_eq!(status(&http[..GREETING]).0, REFUSED);
        assert_eq!(
            status(&super::super::greeting(&[8; 32], Kind::Send, 5)).0,
            REFUSED
        );
        assert_eq!(
            status(&super::super::greeting(&KEY, Kind::Send, u64::MAX)).0,
            TOO_LARGE
        );
        let (ok, mut c) = status(&super::super::greeting(&KEY, Kind::Send, 5));
        assert_eq!(ok, OK);
        c.write_all(b"hello").unwrap();
        let mut back = vec![];
        c.read_to_end(&mut back).unwrap();
        assert_eq!(back, [&[OK, 5, 0, 0, 0, 0, 0, 0, 0][..], b"hello"].concat());
    }

    #[test]
    fn send_with_the_wrong_key_writes_nothing() {
        let (_dir, db) = pc();
        assert_eq!(
            handle_send(&db, &[8; 32], &message("Asha", &[A])),
            Err(REFUSED)
        );
        assert_eq!(
            answer(&db, Kind::Send, &message("Asha", &[A])),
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
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let pairing = Pairing {
            v: 1,
            // The first address answers nothing, as a VPN's would.
            hosts: vec!["127.0.0.2".into(), "127.0.0.1".into()],
            port: listener.local_addr().unwrap().port(),
            key: KEY,
        };
        pairing.save(dir.path()).unwrap();
        let db = Arc::new(db);
        let on_pc = db.clone();
        std::thread::spawn(move || {
            serve(
                listener,
                on_pc.data_dir().to_path_buf(),
                Arc::new(move |kind, body| answer(&on_pc, kind, body)),
            )
        });

        let sent = |n| {
            Ok(client::Sent {
                sent: n,
                problems: vec![],
            })
        };
        let phone = tempfile::tempdir().unwrap();
        for id in [A, B] {
            let record = json!({ "id": id, "status": "unsent", "borewell": {}, "photos": [] });
            field::save(phone.path(), &record).unwrap();
        }
        assert_eq!(client::send_unsent(phone.path(), &pairing).await, sent(2));
        assert_eq!(received(&db).unwrap().len(), 2);
        assert_eq!(
            client::send_unsent(phone.path(), &pairing).await,
            sent(0),
            "sent once"
        );

        // Only shared as a file, which may never have arrived: Wi-Fi sends it too.
        let d = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
        let shared = json!({ "id": d, "status": "unsent", "photos": [] });
        field::save(phone.path(), &shared).unwrap();
        field::mark_shared(phone.path(), &[d.into()]).unwrap();
        assert_eq!(client::send_unsent(phone.path(), &pairing).await, sent(1));
        assert_eq!(client::send_unsent(phone.path(), &pairing).await, sent(0));
        assert_eq!(received(&db).unwrap().len(), 3);

        // Still waiting on the computer: nothing changes on the phone.
        let none: Vec<String> = vec![];
        assert_eq!(client::check_sent(phone.path(), &pairing).await, Ok(none));
        assert_eq!(field::get(phone.path(), B).unwrap()["status"], "sent");

        // Taken off the computer's list: the phone has it back, to correct, send or delete.
        std::fs::remove_file(received_folder(db.data_dir()).join(format!("{d}.json"))).unwrap();
        let told = client::check_sent(phone.path(), &pairing).await.unwrap();
        assert_eq!(told.len(), 1);
        assert_eq!(field::get(phone.path(), d).unwrap()["status"], "unsent");
        assert_eq!(client::send_unsent(phone.path(), &pairing).await, sent(1));
        assert_eq!(received(&db).unwrap().len(), 3);

        // Imported and then put in the Recycle bin: the computer has it, so the phone lets it go.
        import(&db, d);
        db.with_tx(|tx| borewells::soft_delete(tx, d)).unwrap();
        assert_eq!(received(&db).unwrap().len(), 2);
        let none: Vec<String> = vec![];
        assert_eq!(client::check_sent(phone.path(), &pairing).await, Ok(none));
        assert!(field::get(phone.path(), d).is_err());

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

        // Imported already in another version: said by name, kept here, and the rest still goes.
        pairing.save(dir.path()).unwrap();
        db.with_tx(|tx| {
            let input = BorewellInput {
                id: Some(c.into()),
                borewell_id: "BW-3".into(),
                owner_name: "Asha".into(),
                ..Default::default()
            };
            borewells::create(tx, &input)
        })
        .unwrap();
        let e = "2a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
        field::save(
            phone.path(),
            &json!({ "id": e, "status": "unsent", "photos": [] }),
        )
        .unwrap();
        let result = client::send_unsent(phone.path(), &pairing).await.unwrap();
        assert_eq!((result.sent, result.problems.len()), (1, 1));
        assert_eq!(field::get(phone.path(), c).unwrap()["status"], "unsent");
        assert_eq!(field::get(phone.path(), e).unwrap()["status"], "sent");
    }
}
