//! The phone's side: sends what was recorded here, then fetches the read-only copy.

use super::{crypto, greeting, Kind, Pairing, Received, FAILED, OK, TOO_LARGE};
use crate::field;
use serde_json::{json, Value};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

pub const UNREACHABLE: &str = "Couldn't reach the computer. Open StrataField on it and make sure both are on the same Wi-Fi. If that does not help, pair them again: on the computer, open Settings → Phone. You can also share the borewells as a file.";
pub const NOT_PAIRED: &str = "The computer did not accept this phone. Pair them again: on the computer, open Settings → Phone.";

/// The computer's address that answers, out of those it had when it was paired.
async fn reach(pairing: &Pairing) -> Result<String, String> {
    let mut tries = tokio::task::JoinSet::new();
    for host in pairing.hosts.clone() {
        let port = pairing.port;
        tries.spawn(async move {
            let connect = TcpStream::connect((host.as_str(), port));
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

/// Why a message got no answer.
struct Trouble {
    message: String,
    /// The next message would fail the same way.
    stop: bool,
}

impl From<Trouble> for String {
    fn from(t: Trouble) -> Self {
        t.message
    }
}

fn stop(message: &str) -> Trouble {
    Trouble {
        message: message.into(),
        stop: true,
    }
}

/// One step of a message. The limit is for a step, not the whole message: slow Wi-Fi may take
/// minutes for a borewell with many photos, and only a standstill means the connection is gone.
async fn step<T>(
    seconds: u64,
    doing: impl Future<Output = std::io::Result<T>>,
) -> Result<T, Trouble> {
    match tokio::time::timeout(Duration::from_secs(seconds), doing).await {
        Ok(Ok(done)) => Ok(done),
        _ => Err(stop(UNREACHABLE)),
    }
}

fn check(status: u8) -> Result<(), Trouble> {
    let message = match status {
        OK => return Ok(()),
        FAILED => "The computer could not finish. Nothing on this phone was lost. Try again.",
        TOO_LARGE => "It is too large to send. Remove some of its photos.",
        // Refused, or something else has the address the computer had when they were paired.
        _ => return Err(stop(NOT_PAIRED)),
    };
    Err(Trouble {
        message: message.into(),
        stop: false,
    })
}

/// Sends one sealed message and opens the answer.
async fn ask(pairing: &Pairing, host: &str, kind: Kind, plain: &[u8]) -> Result<Vec<u8>, Trouble> {
    const PIECE: usize = 64 * 1024;
    /// More than any copy of the borewells (it has no photos).
    const MAX_ANSWER: u64 = 512 * 1024 * 1024;
    let request = crypto::seal(&pairing.key, kind.name().as_bytes(), plain);
    let hello = greeting(&pairing.key, kind, request.len() as u64);
    let mut pc = step(8, TcpStream::connect((host, pairing.port))).await?;
    step(30, pc.write_all(&hello)).await?;
    check(step(30, pc.read_u8()).await?)?;
    for piece in request.chunks(PIECE) {
        step(30, pc.write_all(piece)).await?;
    }
    check(step(60, pc.read_u8()).await?)?;
    let length = step(30, pc.read_u64_le()).await?;
    if length > MAX_ANSWER {
        return Err(stop(NOT_PAIRED));
    }
    let mut sealed = vec![];
    let mut rest = pc.take(length);
    while (sealed.len() as u64) < length {
        if step(30, rest.read_buf(&mut sealed)).await? == 0 {
            return Err(stop(UNREACHABLE));
        }
    }
    let context = crypto::reply_context(kind.name(), &request);
    crypto::open(&pairing.key, &context, &sealed).map_err(|_| stop(NOT_PAIRED))
}

#[derive(Debug, Default, PartialEq)]
pub struct Sent {
    pub sent: usize,
    /// One sentence for each borewell that could not go; it stays on the phone.
    pub problems: Vec<String>,
}

/// Sends every borewell the computer is not known to have, one message each, so a lost
/// connection repeats at most one. Each is marked sent only once the computer says it has it.
pub async fn send_unsent(data_dir: &Path, pairing: &Pairing) -> Result<Sent, String> {
    let (records, _) = field::list(data_dir)?;
    let host = reach(pairing).await?;
    let mut result = Sent::default();
    for listed in records.iter().filter(|r| !field::is_delivered(r)) {
        let id = listed["id"].as_str().unwrap_or_default();
        let name = listed["borewell"]["borewellId"].as_str().unwrap_or(id);
        let record = field::get(data_dir, id)?;
        let file = json!({ "format": "strata-field", "version": 1, "records": [record] });
        let plain = serde_json::to_vec(&file).map_err(|e| e.to_string())?;
        let answer = match ask(pairing, &host, Kind::Send, &plain).await {
            Ok(answer) => answer,
            Err(trouble) if trouble.stop => return Err(trouble.message),
            Err(trouble) => {
                result.problems.push(format!("{name}: {}", trouble.message));
                continue;
            }
        };
        let said: Received = serde_json::from_slice(&answer).map_err(|e| e.to_string())?;
        let has = |ids: &[String]| ids.iter().any(|r| r == id);
        // One shared as a file cannot have been changed since, so the import was of this version.
        if has(&said.received) || (has(&said.already_imported) && field::is_sent(&record)) {
            // Changed here while it was on its way: it stays unsent, and goes again next time.
            if field::mark_delivered(data_dir, id, &record)? {
                result.sent += 1;
            }
        } else if has(&said.already_imported) {
            result.problems.push(format!("{name} is already in StrataField on the computer, so the change made on this phone was not sent. Make the same change on the computer, then delete {name} from this phone."));
        }
    }
    Ok(result)
}

/// Asks about the borewells sent earlier that are not in the computer's copy. Those it no longer
/// has become unsent again, with a sentence for each; those in its Recycle bin leave the phone.
pub async fn check_sent(data_dir: &Path, pairing: &Pairing) -> Result<Vec<String>, String> {
    let (records, _) = field::list(data_dir)?;
    let waiting: Vec<&Value> = records.iter().filter(|r| field::is_delivered(r)).collect();
    if waiting.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<&Value> = waiting.iter().map(|r| &r["id"]).collect();
    let file = json!({ "format": "strata-field", "version": 1, "records": [], "check": ids });
    let plain = serde_json::to_vec(&file).map_err(|e| e.to_string())?;
    let answer = ask(pairing, &reach(pairing).await?, Kind::Send, &plain).await?;
    let said: Received = serde_json::from_slice(&answer).map_err(|e| e.to_string())?;
    field::clear_imported(data_dir, &said.in_bin)?;
    let mut told = vec![];
    for id in &said.missing {
        if field::mark_unsent(data_dir, id)? {
            let name = waiting
                .iter()
                .find(|r| r["id"] == id.as_str())
                .and_then(|r| r["borewell"]["borewellId"].as_str())
                .unwrap_or(id);
            told.push(format!("{name} was removed on the computer, so on this phone it is “Not sent yet” again. Correct it, or delete it. If you leave it, the next sync sends it again."));
        }
    }
    Ok(told)
}

/// Fetches the computer's copy into a file beside the current one, which stays in use until
/// the new one is installed.
pub async fn fetch_copy(data_dir: &Path, pairing: &Pairing) -> Result<PathBuf, String> {
    let copy = ask(pairing, &reach(pairing).await?, Kind::Copy, b"").await?;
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
        problems: Vec<String>,
        borewells_in_copy: i64,
        cleared: usize,
    }

    #[tauri::command]
    pub fn phone_pair_with(state: State<AppState>, code: String) -> Result<(), String> {
        Pairing::from_code(&code)?.save(Path::new(&state.startup.data_folder))
    }

    #[tauri::command]
    pub async fn phone_sync(state: State<'_, AppState>) -> Result<SyncResult, String> {
        // Leaving the screen and coming back must not start a second one over the first.
        static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        let _one = ONE
            .try_lock()
            .map_err(|_| "Still syncing. Wait a moment, then look again.")?;
        let data_dir = PathBuf::from(&state.startup.data_folder);
        let pairing = Pairing::load(&data_dir).ok_or(NOT_PAIRED)?;
        let Sent { sent, mut problems } = send_unsent(&data_dir, &pairing).await?;
        let copy = fetch_copy(&data_dir, &pairing).await?;
        state.install_copy(&copy)?;
        let (records, _) = field::list(&data_dir)?;
        let ids: Vec<String> = records
            .iter()
            .filter_map(|r| r["id"].as_str().map(Into::into))
            .collect();
        // In one statement, so the database is let go before the next wait.
        let (in_copy, total) = state
            .db()?
            .with(|c| {
                let total = c.query_row("SELECT COUNT(*) FROM borewells", [], |r| r.get(0))?;
                Ok((borewells::existing(c, &ids)?, total))
            })
            .map_err(|e| e.to_string())?;
        let cleared = field::clear_imported(&data_dir, &in_copy)?.len();
        // The sync itself is done by now; a question that gets no answer is asked again next time.
        problems.extend(check_sent(&data_dir, &pairing).await.unwrap_or_default());
        Ok(SyncResult {
            sent,
            problems,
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
