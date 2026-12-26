//! Replay-only LAN transport. Independent of the optional remote control / library server.
//! Broadcasts identify a running instance, never a user or a track. A matching beacon
//! only triggers a connection; each transfer is bound to fresh challenges from both ends.
use aes_gcm::{
    aead::{Aead, Payload},
    Aes256Gcm, KeyInit, Nonce,
};
use std::{
    collections::HashMap,
    io::{self, ErrorKind},
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State, WebviewWindow};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream, UdpSocket},
    sync::watch,
    task::JoinSet,
    time::{interval, sleep, timeout, MissedTickBehavior},
};

const DISCOVERY: u16 = 43829;
const TRANSFER: u16 = 43830;
const MAGIC: &[u8] = b"MRP1";
const MAX_BYTES: usize = 1024 * 1024;
const OVERHEAD: usize = 12 + 16; // AES-GCM nonce and authentication tag
const EVENT: &str = "replay-lan";
const PERIOD: Duration = Duration::from_secs(3);

#[derive(Default)]
pub struct ReplayLan(Mutex<Option<Session>>);
struct Session {
    id: String,
    key: String,
    tx: watch::Sender<Snapshot>,
}
#[derive(Clone)]
struct Snapshot {
    data: Arc<str>,
    revision: u64,
}

#[tauri::command]
pub fn echo_replay_lan_update(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, ReplayLan>,
    session: String,
    key: String,
    snapshot: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("main window only".into());
    }
    let mut current = state.0.lock().map_err(|_| "Replay unavailable")?;
    // Dropping the sender stops the listeners and aborts all transfers.
    if session.is_empty() {
        *current = None;
        return Ok(());
    }
    if snapshot.is_empty() || snapshot.len() > MAX_BYTES {
        *current = None;
        return Err("invalid Replay size".into());
    }
    let value = Snapshot {
        data: snapshot.into(),
        revision: rand::random(),
    };
    if let Some(active) = current.as_ref() {
        if active.id == session && active.key == key && active.tx.send(value.clone()).is_ok() {
            return Ok(());
        }
    }
    *current = None;
    let cipher = if key.is_empty() {
        None // Discovery only until both devices can read the account's login device list.
    } else {
        let bytes = hex::decode(&key).map_err(|_| "invalid Replay key")?;
        Some(Arc::new(
            Aes256Gcm::new_from_slice(&bytes).map_err(|_| "invalid Replay key")?,
        ))
    };
    let (tx, rx) = watch::channel(value);
    *current = Some(Session {
        id: session.clone(),
        key,
        tx,
    });
    tauri::async_runtime::spawn(run(app, session, cipher, rx));
    Ok(())
}

fn private(ip: IpAddr) -> bool {
    matches!(ip, IpAddr::V4(v4) if v4.is_private() || v4.is_link_local())
}

fn invalid() -> io::Error {
    ErrorKind::InvalidData.into()
}

fn seal(cipher: &Aes256Gcm, aad: &[u8], msg: &[u8]) -> io::Result<Vec<u8>> {
    let nonce: [u8; 12] = rand::random();
    let encrypted = cipher
        .encrypt(Nonce::from_slice(&nonce), Payload { msg, aad })
        .map_err(|_| invalid())?;
    Ok([&nonce[..], &encrypted].concat())
}

fn open(cipher: &Aes256Gcm, aad: &[u8], packet: &[u8]) -> io::Result<Vec<u8>> {
    if packet.len() < OVERHEAD {
        return Err(invalid());
    }
    let (nonce, msg) = packet.split_at(12);
    cipher
        .decrypt(Nonce::from_slice(nonce), Payload { msg, aad })
        .map_err(|_| invalid())
}

fn beacon(id: u64, revision: u64, cipher: Option<&Aes256Gcm>) -> io::Result<Vec<u8>> {
    let mut packet = [MAGIC, &id.to_be_bytes()].concat();
    if let Some(cipher) = cipher {
        let body = seal(cipher, &packet, &revision.to_be_bytes())?;
        packet.extend(body);
    }
    Ok(packet)
}

fn peer_revision(packet: &[u8], cipher: &Aes256Gcm) -> Option<u64> {
    let revision = open(cipher, packet.get(..12)?, packet.get(12..)?).ok()?;
    Some(u64::from_be_bytes(revision.try_into().ok()?))
}

async fn send(
    stream: &mut TcpStream,
    cipher: &Aes256Gcm,
    aad: &[u8],
    data: &str,
) -> io::Result<()> {
    let packet = seal(cipher, aad, data.as_bytes())?;
    stream.write_u32(packet.len() as u32).await?;
    stream.write_all(&packet).await
}

async fn receive(stream: &mut TcpStream, cipher: &Aes256Gcm, aad: &[u8]) -> io::Result<String> {
    let len = stream.read_u32().await? as usize;
    if !(OVERHEAD + 1..=MAX_BYTES + OVERHEAD).contains(&len) {
        return Err(invalid());
    }
    let mut packet = vec![0u8; len];
    stream.read_exact(&mut packet).await?;
    String::from_utf8(open(cipher, aad, &packet)?).map_err(|_| invalid())
}

async fn exchange(
    mut stream: TcpStream,
    client: bool,
    cipher: &Aes256Gcm,
    data: &str,
) -> io::Result<String> {
    let local: [u8; 16] = rand::random();
    let mut remote = [0u8; 16];
    stream.write_all(&local).await?;
    stream.read_exact(&mut remote).await?;
    let (a, b) = if client {
        (local, remote)
    } else {
        (remote, local)
    };
    let request = [b"request".as_slice(), &a, &b].concat();
    let response = [b"response".as_slice(), &a, &b].concat();
    if client {
        send(&mut stream, cipher, &request, data).await?;
        receive(&mut stream, cipher, &response).await
    } else {
        let peer = receive(&mut stream, cipher, &request).await?;
        send(&mut stream, cipher, &response, data).await?;
        Ok(peer)
    }
}

async fn bind() -> io::Result<(UdpSocket, TcpListener)> {
    let udp = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, DISCOVERY)).await?;
    udp.set_broadcast(true)?;
    let tcp = TcpListener::bind((Ipv4Addr::UNSPECIFIED, TRANSFER)).await?;
    Ok((udp, tcp))
}

async fn run(
    app: AppHandle,
    session: String,
    cipher: Option<Arc<Aes256Gcm>>,
    mut rx: watch::Receiver<Snapshot>,
) {
    let emit = |kind: &str, data: &str| {
        let _ = app.emit_to(
            "main",
            EVENT,
            serde_json::json!({
                "session": session, "kind": kind, "data": data,
            }),
        );
    };
    let id = rand::random::<u64>();
    // An account change may briefly overlap the old listener.
    let mut retry = false;
    let (udp, tcp) = loop {
        if rx.has_changed().is_err() {
            return;
        }
        if let Ok(sockets) = bind().await {
            break sockets;
        }
        if retry {
            emit("blocked", "");
        }
        let delay = if retry {
            PERIOD
        } else {
            Duration::from_millis(100)
        };
        retry = true;
        tokio::select! {
            _ = sleep(delay) => (),
            changed = rx.changed() => if changed.is_err() { return; },
        }
    };
    emit("listening", "");
    let mut ticks = interval(PERIOD);
    ticks.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let mut buf = [0u8; 128];
    let mut jobs: JoinSet<Option<(IpAddr, Option<u64>, String)>> = JoinSet::new();
    let mut seen = HashMap::<IpAddr, (u64, Instant)>::new();
    let mut last_unmatched: Option<Instant> = None;
    loop {
        let outgoing = tokio::select! {
            changed = rx.changed() => {
                if changed.is_err() { return; }
                // We may be the only peer allowed to initiate TCP by the firewall.
                seen.clear();
                ticks.reset_immediately();
                continue;
            }
            _ = ticks.tick() => {
                seen.retain(|_, (_, at)| at.elapsed().as_secs() < 60);
                let packet = beacon(id, rx.borrow().revision, cipher.as_deref());
                if let Ok(packet) = packet {
                    if udp.send_to(&packet, (Ipv4Addr::BROADCAST, DISCOVERY)).await.is_err() {
                        emit("blocked", "");
                    }
                }
                continue;
            }
            result = jobs.join_next(), if !jobs.is_empty() => {
                if let Some(Ok(Some((ip, revision, data)))) = result {
                    if let Some(rev) = revision { seen.insert(ip, (rev, Instant::now())); }
                    emit("snapshot", &data);
                }
                continue;
            }
            result = udp.recv_from(&mut buf) => {
                let Ok((n, source)) = result else { sleep(PERIOD).await; continue; };
                let ip = source.ip();
                let packet = &buf[..n];
                if !private(ip) || !packet.starts_with(MAGIC) || n < 12 || packet[4..12] == id.to_be_bytes() { continue; }
                let Some(rev) = cipher.as_deref().and_then(|c| peer_revision(packet, c)) else {
                    if last_unmatched.is_none_or(|t| t.elapsed().as_secs() >= 60) {
                        emit("nearby", "");
                        last_unmatched = Some(Instant::now());
                    }
                    continue;
                };
                if seen.get(&ip).is_some_and(|(known, _)| *known == rev) { continue; }
                (ip, None, Some(rev))
            }
            result = tcp.accept() => {
                let Ok((stream, source)) = result else { sleep(PERIOD).await; continue; };
                if !private(source.ip()) { continue; }
                (source.ip(), Some(stream), None)
            }
        };
        let Some(cipher) = cipher.clone() else {
            continue;
        };
        if jobs.len() >= 4 {
            continue;
        }
        let local = rx.borrow().data.clone();
        let (ip, incoming, revision) = outgoing;
        jobs.spawn(async move {
            timeout(Duration::from_secs(4), async move {
                let stream = match incoming {
                    Some(s) => s,
                    None => TcpStream::connect(SocketAddr::new(ip, TRANSFER)).await?,
                };
                let peer = exchange(stream, revision.is_some(), &cipher, &local).await?;
                Ok::<_, io::Error>((ip, revision, peer))
            })
            .await
            .ok()?
            .ok()
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cipher(id: u8) -> Aes256Gcm {
        Aes256Gcm::new_from_slice(&[id; 32]).unwrap()
    }

    #[test]
    fn discovery_is_scoped_and_authenticates_the_header() {
        let mut packet = beacon(23, 148, Some(&cipher(1))).unwrap();
        assert_eq!(peer_revision(&packet, &cipher(1)), Some(148));
        assert_eq!(peer_revision(&packet, &cipher(2)), None);
        packet[8] ^= 1;
        assert_eq!(peer_revision(&packet, &cipher(1)), None);
        assert_eq!(
            peer_revision(&beacon(23, 148, None).unwrap(), &cipher(1)),
            None
        );
        assert!(private("192.168.1.2".parse().unwrap()));
        assert!(private("10.0.0.1".parse().unwrap()));
        assert!(!private("203.0.113.2".parse().unwrap()));
        assert!(!private("127.0.0.1".parse().unwrap()));
    }

    #[test]
    fn stale_or_modified_frames_are_rejected() {
        let key = cipher(1);
        let mut packet = seal(&key, b"first", b"snapshot").unwrap();
        assert!(open(&key, b"second", &packet).is_err());
        packet[15] ^= 1;
        assert!(open(&key, b"first", &packet).is_err());
        assert!(open(&key, b"first", &packet[..12]).is_err());
    }

    async fn roundtrip(client_key: u8) -> (io::Result<String>, io::Result<String>) {
        let server = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let addr = server.local_addr().unwrap();
        let mac = async {
            let (s, _) = server.accept().await.unwrap();
            exchange(s, false, &cipher(1), "来自 Mac 的档案").await
        };
        let windows = async {
            let s = TcpStream::connect(addr).await.unwrap();
            exchange(s, true, &cipher(client_key), &"win".repeat(50_000)).await
        };
        timeout(Duration::from_secs(4), async { tokio::join!(mac, windows) })
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn one_connection_delivers_both_archives() {
        let (mac, windows) = roundtrip(1).await;
        assert_eq!(mac.unwrap(), "win".repeat(50_000));
        assert_eq!(windows.unwrap(), "来自 Mac 的档案");
    }

    #[tokio::test]
    async fn wrong_account_receives_no_reply() {
        let (mac, windows) = roundtrip(2).await;
        assert!(mac.is_err() && windows.is_err());
    }
}
