//! Raw TCP client commands for the configurator.
//!
//! The Tauri webview has no raw-socket API, and the Betaflight bridge
//! (github.com/betaflight/bridge) speaks plain TCP on port 5761 — not
//! WebSocket — so the JS `TauriTcp` protocol drives these commands instead.
//!
//! Connections are held in managed state, keyed by a caller-chosen link name
//! (e.g. "main" for MSP, another for MAVLink), so several sockets can be open
//! at once. Each link's reader runs on its own thread and forwards bytes to the
//! frontend via the `tcp-data` event; `tcp-closed` fires when the peer hangs up
//! or the socket errors. Both events carry the link name. A per-link epoch
//! counter fences each connection so a stale reader (left over from a
//! reconnect or disconnect) can never emit against the live socket.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

/// Total budget for the TCP handshake, across every address a hostname resolves to.
/// `TcpStream::connect` has no timeout of its own, and an invalid/unreachable manual IP
/// would otherwise block on the OS's SYN-retry timeout, which runs to tens of seconds
/// (Windows) or minutes (Linux default). Kept generous so a slow Wi-Fi module (ELRS) has time
/// to answer.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);

/// One named connection. Each link has its own lock and epoch, so a blocking write or a
/// reconnect on one link never stalls or fences another.
#[derive(Default)]
struct Link {
    stream: Mutex<Option<TcpStream>>,
    epoch: Arc<AtomicU64>,
}

#[derive(Default)]
pub struct TcpState {
    // Links are never removed: an in-flight connect holds its Link's Arc, and removing the
    // entry would let a later connect create a second Link whose epoch can't fence the first.
    links: Mutex<HashMap<String, Arc<Link>>>,
}

impl TcpState {
    fn link(&self, name: &str) -> Arc<Link> {
        self.links.lock().unwrap().entry(name.to_owned()).or_default().clone()
    }

    fn existing(&self, name: &str) -> Option<Arc<Link>> {
        self.links.lock().unwrap().get(name).cloned()
    }
}

#[derive(Clone, Serialize)]
struct TcpDataPayload<'a> {
    link: &'a str,
    data: &'a [u8],
}

#[derive(Clone, Serialize)]
struct TcpClosedPayload<'a> {
    link: &'a str,
}

#[tauri::command]
pub async fn tcp_connect(
    app: AppHandle,
    state: State<'_, TcpState>,
    link: String,
    ip: String,
    port: u16,
) -> Result<(), String> {
    // Reserve this attempt's epoch up front, before the network attempt starts. This command
    // runs off the main thread (see below), so a slow/stale attempt can overlap a later
    // tcp_disconnect or tcp_connect; bumping here — rather than only after connecting — lets
    // the check below detect that and refuse to install a superseded connection.
    let conn = state.link(&link);
    let epoch = conn.epoch.clone();
    let my_epoch = epoch.fetch_add(1, Ordering::SeqCst) + 1;

    // The blocking connect itself moves to a dedicated thread (`spawn_blocking`) so it can't
    // stall an async runtime worker either. Without both this and `async fn` above, a bad
    // manual IP froze the whole window for as long as the OS took to give up.
    let connected = tauri::async_runtime::spawn_blocking(move || -> Result<TcpStream, String> {
        let addrs = (ip.as_str(), port).to_socket_addrs().map_err(|e| e.to_string())?;
        let deadline = Instant::now() + CONNECT_TIMEOUT;
        // Stays at this default only if `addrs` was empty (resolved to zero addresses);
        // the deadline can't already be exhausted at the first iteration since it was
        // just set above, so every other exit path overwrites it with a real error.
        let mut last_err = "could not resolve address".to_string();

        for addr in addrs {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                break;
            }
            match TcpStream::connect_timeout(&addr, remaining) {
                Ok(stream) => return Ok(stream),
                Err(e) => last_err = e.to_string(),
            }
        }

        Err(last_err)
    })
    .await
    .map_err(|e| e.to_string())?;

    let stream = match connected {
        Ok(stream) => stream,
        Err(e) => {
            // We bumped the epoch above, so if a connection was already installed, its
            // reader thread has already exited on the epoch mismatch even though this
            // failed attempt never replaced it. Restart a reader for it — but only if
            // nothing else raced ahead of us (a newer connect/disconnect) in the meantime,
            // since that case is already handled correctly on its own.
            let guard = conn.stream.lock().unwrap();
            if epoch.load(Ordering::SeqCst) == my_epoch
                && let Some(old) = guard.as_ref()
                && let Ok(reader) = old.try_clone()
            {
                spawn_reader(app, link, epoch.clone(), my_epoch, reader);
            }
            return Err(e);
        }
    };

    // Disable Nagle to keep MSP round-trips snappy, matching the bridge.
    let _ = stream.set_nodelay(true);

    let reader = stream.try_clone().map_err(|e| e.to_string())?;

    // Install the new stream only if nothing superseded us while we were connecting (a
    // disconnect or a newer connect attempt would have bumped the epoch already). Checking
    // and installing under the same lock keeps this atomic against a concurrent disconnect.
    {
        let mut guard = conn.stream.lock().unwrap();
        if epoch.load(Ordering::SeqCst) != my_epoch {
            drop(guard);
            let _ = stream.shutdown(Shutdown::Both);
            return Err("connection attempt superseded".into());
        }
        if let Some(old) = guard.replace(stream) {
            let _ = old.shutdown(Shutdown::Both);
        }
    }

    spawn_reader(app, link, epoch, my_epoch, reader);

    Ok(())
}

/// Forwards bytes from `reader` to the frontend until the peer hangs up, the socket errors,
/// or `epoch` no longer matches `my_epoch` (a later reconnect or disconnect superseded it).
fn spawn_reader(
    app: AppHandle,
    link: String,
    epoch: Arc<AtomicU64>,
    my_epoch: u64,
    mut reader: TcpStream,
) {
    thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            // A newer connect/disconnect superseded us — exit without emitting.
            if epoch.load(Ordering::SeqCst) != my_epoch {
                break;
            }
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => {
                    if epoch.load(Ordering::SeqCst) == my_epoch {
                        let _ = app.emit("tcp-closed", TcpClosedPayload { link: &link });
                    }
                    break;
                }
                Ok(n) => {
                    if epoch.load(Ordering::SeqCst) != my_epoch {
                        break;
                    }
                    let _ = app.emit(
                        "tcp-data",
                        TcpDataPayload {
                            link: &link,
                            data: &buf[..n],
                        },
                    );
                }
            }
        }
    });
}

#[tauri::command]
pub fn tcp_send(state: State<'_, TcpState>, link: String, data: Vec<u8>) -> Result<(), String> {
    let Some(conn) = state.existing(&link) else {
        return Err("TCP socket is not connected".into());
    };
    let mut guard = conn.stream.lock().unwrap();
    match guard.as_mut() {
        Some(stream) => stream.write_all(&data).map_err(|e| e.to_string()),
        None => Err("TCP socket is not connected".into()),
    }
}

#[tauri::command]
pub fn tcp_disconnect(state: State<'_, TcpState>, link: String) -> Result<(), String> {
    let Some(conn) = state.existing(&link) else {
        return Ok(());
    };
    // Fence the reader first so its closure doesn't emit a spurious tcp-closed.
    conn.epoch.fetch_add(1, Ordering::SeqCst);
    if let Some(stream) = conn.stream.lock().unwrap().take() {
        let _ = stream.shutdown(Shutdown::Both);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn same_name_returns_the_same_link() {
        let state = TcpState::default();
        assert!(Arc::ptr_eq(&state.link("main"), &state.link("main")));
        assert!(state.existing("mavlink").is_none());
    }

    #[test]
    fn links_have_independent_streams_and_epochs() {
        let state = TcpState::default();
        let main = state.link("main");
        let mavlink = state.link("mavlink");
        assert!(!Arc::ptr_eq(&main, &mavlink));

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let stream = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        *main.stream.lock().unwrap() = Some(stream);
        main.epoch.fetch_add(1, Ordering::SeqCst);

        // Holding main's stream lock must not block access to the other link.
        let _held = main.stream.lock().unwrap();
        assert!(mavlink.stream.try_lock().unwrap().is_none());
        assert_eq!(mavlink.epoch.load(Ordering::SeqCst), 0);
        assert_eq!(main.epoch.load(Ordering::SeqCst), 1);
    }
}
