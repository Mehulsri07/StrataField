//! The phone's side: sends what was recorded here, then fetches the read-only copy.

use super::{crypto, Pairing};
use crate::field;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const UNREACHABLE: &str = "Couldn't reach the computer. Open StrataField on it and make sure both are on the same Wi-Fi. You can also share the borewells as a file.";
pub const NOT_PAIRED: &str = "The computer did not accept this phone. Pair them again: on the computer, open Settings → Phone.";

/// The computer's address that answers, out of those it had when it was paired.
async fn reach(pairing: &Pairing) -> Result<String, String> {
    let mut tries = tokio::task::JoinSet::new();
    for host in pairing.hosts.clone() {
        let port = pairing.port;
        tries.spawn(async move {
            let connect = tokio::net::TcpStream::connect((host.as_str(), port));
            let answered = tokio::time::timeout(Duration::from_secs(8), connect).await;
            matches!(answered, Ok(Ok(_))).then_some(host)
        });
    }
    while let Some(tried) = tries.join_next().await {
        if let Ok(Some(host)) = tried {
            return Ok(host);
        }
    }
    Err(UNREACHABLE.into())
}

/// Sends one sealed message and opens the answer.
async fn ask(
    pairing: &Pairing,
    host: &str,
    purpose: &str,
    plain: &[u8],
) -> Result<Vec<u8>, String> {
    let request = crypto::seal(&pairing.key, purpose.as_bytes(), plain);
    let context = crypto::reply_context(purpose, &request);
    let unreachable = |_| UNREACHABLE.to_string();
    let response = reqwest::Client::builder()
        .no_proxy() // the computer is on the home network
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?
        .post(format!("http://{host}:{}/{purpose}", pairing.port))
        .body(request)
        .send()
        .await
        .map_err(unreachable)?;
    match response.status().as_u16() {
        200 => {}
        500 => {
            return Err(
                "The computer could not finish. Nothing on this phone was lost. Try again.".into(),
            )
        }
        // Refused, or something else has the address the computer had when they were paired.
        _ => return Err(NOT_PAIRED.into()),
    }
    let sealed = response.bytes().await.map_err(unreachable)?;
    crypto::open(&pairing.key, &context, &sealed).map_err(|_| NOT_PAIRED.to_string())
}

/// Sends every unsent borewell, one message each, so a lost connection repeats at most one.
/// Each is marked sent only once the computer says it has it. Returns how many were sent.
pub async fn send_unsent(data_dir: &Path, pairing: &Pairing) -> Result<usize, String> {
    let (records, _) = field::list(data_dir)?;
    let host = reach(pairing).await?;
    let mut sent = 0;
    for listed in records.iter().filter(|r| !field::is_sent(r)) {
        let id = listed["id"].as_str().unwrap_or_default();
        let record = field::get(data_dir, id)?;
        let file = json!({ "format": "strata-field", "version": 1, "records": [record] });
        let plain = serde_json::to_vec(&file).map_err(|e| e.to_string())?;
        let answer = ask(pairing, &host, "send", &plain).await?;
        let received: Vec<String> = serde_json::from_slice(&answer).map_err(|e| e.to_string())?;
        // Changed here while it was on its way: it stays unsent, and goes again next time.
        if received.iter().any(|r| r == id) && field::get(data_dir, id)? == record {
            field::mark_sent(data_dir, &[id.to_string()])?;
            sent += 1;
        }
    }
    Ok(sent)
}

/// Fetches the computer's copy into a file beside the current one, which stays in use until
/// the new one is installed.
pub async fn fetch_copy(data_dir: &Path, pairing: &Pairing) -> Result<PathBuf, String> {
    let copy = ask(pairing, &reach(pairing).await?, "copy", b"").await?;
    let path = data_dir.join("phone-copy.download");
    std::fs::write(&path, copy).map_err(|e| format!("Could not save the copy: {e}"))?;
    Ok(path)
}

#[cfg(mobile)]
pub mod commands {
    use super::*;
    use crate::state::AppState;
    use strata_db::repo::borewells;
    use tauri::State;

    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct SyncResult {
        sent: usize,
        borewells_in_copy: i64,
        cleared: usize,
    }

    #[tauri::command]
    pub fn phone_pair_with(state: State<AppState>, code: String) -> Result<(), String> {
        Pairing::from_code(&code)?.save(Path::new(&state.startup.data_folder))
    }

    #[tauri::command]
    pub async fn phone_sync(state: State<'_, AppState>) -> Result<SyncResult, String> {
        let data_dir = PathBuf::from(&state.startup.data_folder);
        let pairing = Pairing::load(&data_dir).ok_or(NOT_PAIRED)?;
        let sent = send_unsent(&data_dir, &pairing).await?;
        let copy = fetch_copy(&data_dir, &pairing).await?;
        state.install_copy(&copy)?;
        let (records, _) = field::list(&data_dir)?;
        let ids: Vec<String> = records
            .iter()
            .filter_map(|r| r["id"].as_str().map(Into::into))
            .collect();
        let db = state.db()?;
        let (in_copy, total) = db
            .with(|c| {
                let total = c.query_row("SELECT COUNT(*) FROM borewells", [], |r| r.get(0))?;
                Ok((borewells::existing(c, &ids)?, total))
            })
            .map_err(|e| e.to_string())?;
        let cleared = field::clear_imported(&data_dir, &in_copy)?.len();
        Ok(SyncResult {
            sent,
            borewells_in_copy: total,
            cleared,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn unreachable_pc_gives_the_plain_message() {
        let phone = tempfile::tempdir().unwrap();
        let id = "3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b";
        field::save(
            phone.path(),
            &json!({ "id": id, "status": "unsent", "photos": [] }),
        )
        .unwrap();
        // A port that was free a moment ago: nothing listens there.
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let pairing = Pairing {
            v: 1,
            hosts: vec!["127.0.0.1".into(), "127.0.0.2".into()],
            port,
            key: [1; 32],
        };
        let start = std::time::Instant::now();
        let result = send_unsent(phone.path(), &pairing).await;
        assert_eq!(result, Err(UNREACHABLE.to_string()));
        assert!(start.elapsed() < Duration::from_secs(10));
        assert_eq!(field::get(phone.path(), id).unwrap()["status"], "unsent");
    }
}
