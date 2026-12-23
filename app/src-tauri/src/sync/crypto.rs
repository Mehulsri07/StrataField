//! Sealing what goes over the home Wi-Fi with the key from the pairing QR code
//! (XChaCha20-Poly1305: nobody else can read it, and any change to it is noticed).

use chacha20poly1305::aead::{Aead, Generate, KeyInit, Payload};
use chacha20poly1305::{Key, XChaCha20Poly1305, XNonce};

const NONCE: usize = 24;

pub fn new_key() -> [u8; 32] {
    Key::generate().into()
}

/// `context` says what the message is for; it must be the same to open it, so one kind of
/// message can never be passed off as another.
pub fn seal(key: &[u8; 32], context: &[u8], plain: &[u8]) -> Vec<u8> {
    let nonce = XNonce::generate();
    let payload = Payload {
        msg: plain,
        aad: context,
    };
    let sealed = XChaCha20Poly1305::new(&(*key).into())
        .encrypt(&nonce, payload)
        .expect("sealing in memory does not fail");
    [nonce.as_slice(), &sealed].concat()
}

pub fn open(key: &[u8; 32], context: &[u8], sealed: &[u8]) -> Result<Vec<u8>, String> {
    let refused = || "The message is not from the paired device.".to_string();
    let (nonce, msg) = sealed.split_at_checked(NONCE).ok_or_else(refused)?;
    let nonce: [u8; NONCE] = nonce.try_into().expect("split at the nonce's length");
    XChaCha20Poly1305::new(&(*key).into())
        .decrypt(&nonce.into(), Payload { msg, aad: context })
        .map_err(|_| refused())
}

/// The context of the answer to `request`. An answer opens only for the request it was made
/// for, so an old one recorded on the network cannot be played back later.
pub fn reply_context(purpose: &str, request: &[u8]) -> Vec<u8> {
    [
        purpose.as_bytes(),
        b" reply ",
        request.get(..NONCE).unwrap_or_default(),
    ]
    .concat()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seal_then_open_round_trips() {
        let key = new_key();
        let sealed = seal(&key, b"send", b"a borewell");
        assert!(!sealed.windows(10).any(|w| w == b"a borewell"));
        assert_eq!(open(&key, b"send", &sealed).unwrap(), b"a borewell");
        assert_ne!(
            sealed,
            seal(&key, b"send", b"a borewell"),
            "never the same twice"
        );
    }

    #[test]
    fn wrong_key_is_refused() {
        let sealed = seal(&new_key(), b"send", b"x");
        assert!(open(&new_key(), b"send", &sealed).is_err());
    }

    #[test]
    fn tampered_bytes_are_refused() {
        let key = new_key();
        let sealed = seal(&key, b"send", b"x");
        for i in 0..sealed.len() {
            let mut bad = sealed.clone();
            bad[i] ^= 1;
            assert!(open(&key, b"send", &bad).is_err(), "byte {i}");
        }
        assert!(open(&key, b"send", b"short").is_err());
    }

    #[test]
    fn a_message_for_another_purpose_or_request_is_refused() {
        let key = new_key();
        let (first, second) = (seal(&key, b"copy", b""), seal(&key, b"copy", b""));
        assert!(open(&key, b"send", &first).is_err());
        let reply = seal(&key, &reply_context("copy", &first), b"old copy");
        assert!(open(&key, &reply_context("copy", &second), &reply).is_err());
        assert!(open(&key, &reply_context("copy", &first), &reply).is_ok());
    }
}
