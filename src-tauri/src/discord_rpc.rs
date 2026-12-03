#[cfg(desktop)]
mod imp {
    use serde_json::{json, Value};
    use std::io::{Read, Write};
    use std::sync::{mpsc, OnceLock};
    use std::time::{SystemTime, UNIX_EPOCH};

    pub enum RpcCommand {
        Update {
            client_id: String,
            title: String,
            artist: String,
            album: String,
            cover_url: String,
            is_playing: bool,
            position_sec: f64,
            duration_sec: f64,
        },
        Clear,
    }

    static RPC_SENDER: OnceLock<mpsc::Sender<RpcCommand>> = OnceLock::new();

    #[cfg(windows)]
    type IpcStream = std::fs::File;
    #[cfg(unix)]
    type IpcStream = std::os::unix::net::UnixStream;

    #[cfg(windows)]
    fn open_ipc_socket() -> Option<IpcStream> {
        for idx in 0..10 {
            let pipe_path = format!(r"\\.\pipe\discord-ipc-{}", idx);
            if let Ok(file) = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&pipe_path)
            {
                return Some(file);
            }
        }
        None
    }

    #[cfg(unix)]
    fn open_ipc_socket() -> Option<IpcStream> {
        let candidates = [
            std::env::var("XDG_RUNTIME_DIR").ok(),
            std::env::var("TMPDIR").ok(),
            std::env::var("TMP").ok(),
            Some("/tmp".to_string()),
        ];

        for dir_opt in candidates.into_iter().flatten() {
            let trimmed = dir_opt.trim_end_matches('/');
            for suffix in ["", "/app/com.discordapp.Discord"] {
                for idx in 0..10 {
                    let path = format!("{}{}/discord-ipc-{}", trimmed, suffix, idx);
                    if let Ok(stream) = std::os::unix::net::UnixStream::connect(&path) {
                        let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(2)));
                        let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(2)));
                        return Some(stream);
                    }
                }
            }
        }
        None
    }

    fn write_frame(stream: &mut IpcStream, op: u32, payload: &Value) -> std::io::Result<()> {
        let json_str = payload.to_string();
        let bytes = json_str.as_bytes();
        let mut buf = Vec::with_capacity(8 + bytes.len());
        buf.extend_from_slice(&op.to_le_bytes());
        buf.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
        buf.extend_from_slice(bytes);
        stream.write_all(&buf)?;
        stream.flush()?;
        Ok(())
    }

    fn read_frame(stream: &mut IpcStream) -> std::io::Result<(u32, String)> {
        let mut header = [0u8; 8];
        stream.read_exact(&mut header)?;
        let op = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
        let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
        if len > 1024 * 1024 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "IPC frame too large",
            ));
        }
        let mut body = vec![0u8; len];
        stream.read_exact(&mut body)?;
        Ok((op, String::from_utf8_lossy(&body).to_string()))
    }

    fn ensure_connected<'a>(
        conn: &'a mut Option<(String, IpcStream)>,
        client_id: &str,
    ) -> Option<&'a mut IpcStream> {
        if let Some((ref cur_id, _)) = conn {
            if cur_id != client_id {
                *conn = None;
            }
        }

        if conn.is_none() {
            let mut stream = open_ipc_socket()?;
            let handshake = json!({
                "v": 1,
                "client_id": client_id,
            });
            if write_frame(&mut stream, 0, &handshake).is_err() {
                return None;
            }
            if read_frame(&mut stream).is_err() {
                return None;
            }
            *conn = Some((client_id.to_string(), stream));
        }

        conn.as_mut().map(|(_, s)| s)
    }

    fn worker_loop(rx: mpsc::Receiver<RpcCommand>) {
        let mut conn: Option<(String, IpcStream)> = None;
        let mut nonce_counter: u64 = 1;

        while let Ok(mut cmd) = rx.recv() {
            // Coalesce queued updates so rapid track skips only send the latest state
            while let Ok(newer) = rx.try_recv() {
                cmd = newer;
            }

            let pid = std::process::id();
            nonce_counter = nonce_counter.wrapping_add(1);
            let nonce = format!("ym-{}", nonce_counter);

            match cmd {
                RpcCommand::Update {
                    client_id,
                    title,
                    artist,
                    album,
                    cover_url,
                    is_playing,
                    position_sec,
                    duration_sec,
                } => {
                    if client_id.trim().is_empty() {
                        continue;
                    }
                    let Some(stream) = ensure_connected(&mut conn, client_id.trim()) else {
                        continue;
                    };

                    let mut activity = json!({
                        "type": 2,
                        "details": title.chars().take(128).collect::<String>(),
                        "state": if artist.trim().is_empty() { "YM Desktop".to_string() } else { artist.chars().take(128).collect::<String>() },
                    });

                    let mut assets = json!({
                        "large_text": if album.trim().is_empty() { "YM Desktop".to_string() } else { album.chars().take(128).collect::<String>() },
                    });
                    if cover_url.starts_with("http") {
                        assets["large_image"] = Value::String(cover_url);
                    }
                    activity["assets"] = assets;

                    if is_playing && duration_sec > 1.0 {
                        let now_sec = SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .map(|d| d.as_secs() as i64)
                            .unwrap_or(0);
                        let pos = position_sec.max(0.0) as i64;
                        let dur = duration_sec.max(position_sec) as i64;
                        let start = (now_sec - pos).max(0);
                        let end = now_sec + (dur - pos).max(0);
                        activity["timestamps"] = json!({
                            "start": start,
                            "end": end,
                        });
                    }

                    let payload = json!({
                        "cmd": "SET_ACTIVITY",
                        "args": {
                            "pid": pid,
                            "activity": activity,
                        },
                        "nonce": nonce,
                    });

                    if write_frame(stream, 1, &payload).is_err() || read_frame(stream).is_err() {
                        conn = None;
                    }
                }
                RpcCommand::Clear => {
                    if let Some((_, ref mut stream)) = conn {
                        let payload = json!({
                            "cmd": "SET_ACTIVITY",
                            "args": {
                                "pid": pid,
                                "activity": Value::Null,
                            },
                            "nonce": nonce,
                        });
                        if write_frame(stream, 1, &payload).is_err() || read_frame(stream).is_err() {
                            conn = None;
                        }
                    }
                }
            }
        }
    }

    fn get_sender() -> &'static mpsc::Sender<RpcCommand> {
        RPC_SENDER.get_or_init(|| {
            let (tx, rx) = mpsc::channel();
            std::thread::Builder::new()
                .name("ym-discord-rpc".to_string())
                .spawn(move || worker_loop(rx))
                .ok();
            tx
        })
    }

    pub fn update_presence(
        client_id: String,
        title: String,
        artist: String,
        album: String,
        cover_url: String,
        is_playing: bool,
        position_sec: f64,
        duration_sec: f64,
    ) {
        let _ = get_sender().send(RpcCommand::Update {
            client_id,
            title,
            artist,
            album,
            cover_url,
            is_playing,
            position_sec,
            duration_sec,
        });
    }

    pub fn clear_presence() {
        if let Some(tx) = RPC_SENDER.get() {
            let _ = tx.send(RpcCommand::Clear);
        }
    }
}

#[cfg(desktop)]
pub use imp::{clear_presence, update_presence};

#[cfg(not(desktop))]
pub fn update_presence(
    _client_id: String,
    _title: String,
    _artist: String,
    _album: String,
    _cover_url: String,
    _is_playing: bool,
    _position_sec: f64,
    _duration_sec: f64,
) {
}

#[cfg(not(desktop))]
pub fn clear_presence() {}
