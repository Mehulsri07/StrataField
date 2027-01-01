//! Sync between the phone and the computer over the home Wi-Fi.
//!
//! The computer shows a QR code with its address and a key; the phone scans it once. While
//! StrataField is open on the computer it listens on `SYNC_PORT`, and answers only messages
//! sealed with that key.
//!
//! One message is one connection. The phone greets with `greeting`; the computer answers with one
//! status byte. Only after `OK` does the phone send its sealed message, and the computer answers
//! with a status byte, the length (8 bytes) and the sealed answer. So a device without the key
//! never gets more than `GREETING` bytes read.

// Each device uses one side; the tests use both.
#[cfg(any(mobile, test))]
pub mod client;
pub mod crypto;
#[cfg(desktop)]
pub mod server;

use crate::field;
use crate::state::AppState;
use base64::{prelude::BASE64_STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::State;

#[cfg_attr(mobile, allow(dead_code))]
pub const SYNC_PORT: u16 = 47210;

/// Larger messages are refused unread. One borewell with a dozen photos is about 10 MB.
pub const MAX_MESSAGE: u64 = 100 * 1024 * 1024;

pub const OK: u8 = 0;
/// Not sealed with the paired phone's key.
pub const REFUSED: u8 = 1;
/// Something went wrong on the computer; the phone keeps its borewells and can try again.
pub const FAILED: u8 = 2;
pub const TOO_LARGE: u8 = 3;

/// A sealed greeting: nonce (24), kind of message (1), its length (8), seal (16).
pub const GREETING: usize = 49;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Send,
    Copy,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Send => "send",
            Kind::Copy => "copy",
        }
    }
}

#[cfg_attr(desktop, allow(dead_code))]
pub fn greeting(key: &[u8; 32], kind: Kind, length: u64) -> Vec<u8> {
    let plain = [&[kind as u8][..], &length.to_le_bytes()].concat();
    crypto::seal(key, b"greeting", &plain)
}

#[cfg_attr(mobile, allow(dead_code))]
pub fn read_greeting(key: &[u8; 32], sealed: &[u8]) -> Option<(Kind, u64)> {
    let plain = crypto::open(key, b"greeting", sealed).ok()?;
    let (kind, length) = plain.split_first()?;
    let kind = [Kind::Send, Kind::Copy]
        .into_iter()
        .find(|k| *k as u8 == *kind)?;
    Some((kind, u64::from_le_bytes(length.try_into().ok()?)))
}

/// What the computer says about the borewells in a message.
#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Received {
    /// On the computer as sent, waiting or imported.
    pub received: Vec<String>,
    /// Imported before in another version, so what was sent now is NOT on the computer.
    pub already_imported: Vec<String>,
    /// Of those the phone asked about: not on the computer at all. They were taken off its list,
    /// or deleted for good. Always empty from a computer that does not know the question yet.
    pub missing: Vec<String>,
    /// Of those the phone asked about: imported, and in the Recycle bin since.
    pub in_bin: Vec<String>,
}

/// What the QR code holds. Kept in `<data folder>/pairing.json` on both devices, not in the
/// database: that is copied to the phone and to backups, and the key must not go with it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pairing {
    pub v: u8,
    /// Every address the computer has on a home network: with a VPN or a virtual machine it has
    /// several, and only the phone can tell which one it reaches.
    pub hosts: Vec<String>,
    pub port: u16,
    #[serde(with = "key_text")]
    pub key: [u8; 32],
}

mod key_text {
    use super::*;
    use serde::{de::Error, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(key: &[u8; 32], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&BASE64_STANDARD.encode(key))
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<[u8; 32], D::Error> {
        let bytes = BASE64_STANDARD
            .decode(String::deserialize(d)?)
            .map_err(D::Error::custom)?;
        bytes
            .try_into()
            .map_err(|_| D::Error::custom("the key is not 32 bytes"))
    }
}

impl Pairing {
    fn file(data_dir: &Path) -> PathBuf {
        data_dir.join("pairing.json")
    }

    pub fn load(data_dir: &Path) -> Option<Self> {
        serde_json::from_slice(&std::fs::read(Self::file(data_dir)).ok()?).ok()
    }

    pub fn save(&self, data_dir: &Path) -> Result<(), String> {
        let json = serde_json::to_value(self).map_err(|e| e.to_string())?;
        field::write_file(&Self::file(data_dir), &json)
    }

    /// Reads a scanned QR code.
    #[cfg_attr(desktop, allow(dead_code))]
    pub fn from_code(code: &str) -> Result<Self, String> {
        let known = serde_json::from_str::<serde_json::Value>(code)
            .ok()
            .and_then(|j| j["v"].as_u64());
        match (known, serde_json::from_str::<Self>(code)) {
            (Some(1), Ok(pairing)) => Ok(pairing),
            (Some(v), _) if v > 1 => {
                Err("The computer has a newer StrataField. Update the app on this phone.".into())
            }
            _ => Err(
                "This is not the code from StrataField on the computer (Settings → Phone).".into(),
            ),
        }
    }
}

/// Where the computer keeps what the phone sent until it is imported: one phone file per borewell.
pub fn received_folder(data_dir: &Path) -> PathBuf {
    data_dir.join("from-phone")
}

/// Whether `path` is one of those files (they were not chosen in a file dialog).
pub fn is_received(data_dir: &Path, path: &Path) -> bool {
    path.file_stem()
        .and_then(|id| field::record_path(&received_folder(data_dir), &id.to_string_lossy()).ok())
        .is_some_and(|expected| expected == path)
}

/// Whether this device is paired with the other one.
#[tauri::command]
pub fn pairing_status(state: State<AppState>) -> bool {
    Pairing::load(Path::new(&state.startup.data_folder)).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairing_json_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        assert!(Pairing::load(dir.path()).is_none());
        let p = Pairing {
            v: 1,
            hosts: vec!["192.168.1.5".into(), "10.0.0.2".into()],
            port: SYNC_PORT,
            key: crypto::new_key(),
        };
        p.save(dir.path()).unwrap();
        assert_eq!(Pairing::load(dir.path()), Some(p.clone()));
        let code = serde_json::to_string(&p).unwrap();
        assert_eq!(Pairing::from_code(&code), Ok(p));
        for bad in ["", "https://example.com", "{\"v\":1}", "{\"v\":2,\"x\":1}"] {
            assert!(Pairing::from_code(bad).is_err());
        }
    }

    #[test]
    fn only_files_in_the_received_folder_count_as_received() {
        let dir = Path::new("data");
        let id = "3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b";
        assert!(is_received(
            dir,
            &received_folder(dir).join(format!("{id}.json"))
        ));
        assert!(!is_received(dir, &dir.join(format!("{id}.json"))));
        assert!(!is_received(
            dir,
            &received_folder(dir).join("../pairing.json")
        ));
        assert!(!is_received(
            dir,
            &received_folder(dir).join(format!("{id}.db"))
        ));
    }
}
