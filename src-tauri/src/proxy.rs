use anyhow::{anyhow, Result};
use axum::{
    body::Body,
    extract::{Path, Request},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use parking_lot::RwLock;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU16, Ordering};
use std::time::{Duration, Instant};
use tower_http::cors::CorsLayer;
use tower_http::services::ServeFile;
use yandex_music::api::track::get_file_info::{Codec, GetFileInfoOptions};
use yandex_music::model::info::file_info::Quality;

use crate::auth::{get_client, get_token};
use crate::db;
use crate::http;
use crate::models::StreamInfoDto;

static PROXY_PORT: AtomicU16 = AtomicU16::new(0);
static CACHE_DIR: RwLock<Option<PathBuf>> = RwLock::new(None);
static RESOLVED_CACHE: RwLock<Option<HashMap<String, CachedStreamEntry>>> = RwLock::new(None);

#[derive(Clone)]
struct CachedStreamEntry {
    direct_url: String,
    codec: String,
    bitrate: u32,
    quality: String,
    expires_at: Instant,
}

fn get_cached_resolved(cache_key: &str) -> Option<CachedStreamEntry> {
    let guard = RESOLVED_CACHE.read();
    let map = guard.as_ref()?;
    let entry = map.get(cache_key)?;
    if Instant::now() < entry.expires_at {
        Some(entry.clone())
    } else {
        None
    }
}

fn set_cached_resolved(cache_key: String, entry: CachedStreamEntry) {
    let mut guard = RESOLVED_CACHE.write();
    let map = guard.get_or_insert_with(HashMap::new);
    if map.len() > 200 {
        let now = Instant::now();
        map.retain(|_, v| v.expires_at > now);
        if map.len() > 200 {
            map.clear();
        }
    }
    map.insert(cache_key, entry);
}

pub fn init_proxy(data_dir: &str) -> Result<u16> {
    let cache_dir = PathBuf::from(data_dir).join("audio_cache");
    std::fs::create_dir_all(&cache_dir)?;
    *CACHE_DIR.write() = Some(cache_dir);

    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    PROXY_PORT.store(port, Ordering::SeqCst);
    drop(listener);

    std::thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
        {
            Ok(rt) => rt,
            Err(e) => {
                eprintln!("Failed to create Tokio runtime for streaming proxy: {}", e);
                return;
            }
        };

        rt.block_on(async move {
            let app = Router::new()
                .route("/stream/:track_id", get(stream_handler))
                .route("/info/:track_id", get(info_handler))
                .route("/health", get(|| async { "OK" }))
                .layer(CorsLayer::permissive());

            let addr = SocketAddr::from(([127, 0, 0, 1], port));
            let listener = match tokio::net::TcpListener::bind(addr).await {
                Ok(l) => l,
                Err(e) => {
                    eprintln!("Failed to bind proxy listener: {}", e);
                    return;
                }
            };

            println!("Streaming proxy server listening on http://{}", addr);
            if let Err(e) = axum::serve(listener, app).await {
                eprintln!("Proxy server error: {}", e);
            }
        });
    });

    Ok(port)
}

pub fn get_proxy_port() -> u16 {
    PROXY_PORT.load(Ordering::SeqCst)
}

pub fn get_stream_url(track_id: &str) -> String {
    let port = get_proxy_port();
    format!("http://127.0.0.1:{}/stream/{}", port, track_id)
}

fn current_preferred_quality() -> String {
    db::get_setting("audio_quality")
        .unwrap_or(None)
        .unwrap_or_else(|| "hq_320".to_string())
}

fn extension_for_codec(codec: &str, url: &str) -> &'static str {
    let c = codec.to_lowercase();
    let u = url.to_lowercase();
    if c == "flac" || (u.contains(".flac") && !u.includes_str(".mp4")) {
        "flac"
    } else if c.contains("mp4") || u.contains(".mp4") || u.contains(".m4a") {
        "m4a"
    } else if c.contains("aac") {
        "aac"
    } else {
        "mp3"
    }
}

trait StrContainsExt {
    fn includes_str(&self, pat: &str) -> bool;
}
impl StrContainsExt for str {
    fn includes_str(&self, pat: &str) -> bool {
        self.contains(pat)
    }
}

fn mime_for_codec(codec: &str, url: &str) -> &'static str {
    let c = codec.to_lowercase();
    let u = url.to_lowercase();
    if c == "flac" || (u.contains(".flac") && !u.contains(".mp4")) {
        "audio/flac"
    } else if c.contains("mp4") || u.contains(".mp4") || u.contains(".m4a") {
        "audio/mp4"
    } else if c.contains("aac") {
        "audio/aac"
    } else {
        "audio/mpeg"
    }
}

fn find_cached_file(cache_dir: &PathBuf, track_id: &str, quality: &str) -> Option<(PathBuf, &'static str, u32)> {
    let candidates: Vec<(PathBuf, &'static str, u32)> = match quality {
        "lossless" => vec![
            (cache_dir.join(format!("{}_lossless.flac", track_id)), "flac", 1411),
            (cache_dir.join(format!("{}_lossless.m4a", track_id)), "flac-mp4", 1411),
            (cache_dir.join(format!("{}.flac", track_id)), "flac", 1411),
        ],
        "low_128" => vec![
            (cache_dir.join(format!("{}_low_128.mp3", track_id)), "mp3", 128),
            (cache_dir.join(format!("{}_low_128.m4a", track_id)), "aac-mp4", 128),
        ],
        "medium_192" => vec![
            (cache_dir.join(format!("{}_medium_192.mp3", track_id)), "mp3", 192),
            (cache_dir.join(format!("{}_medium_192.m4a", track_id)), "aac-mp4", 192),
        ],
        _ => vec![
            (cache_dir.join(format!("{}_hq_320.mp3", track_id)), "mp3", 320),
            (cache_dir.join(format!("{}_hq_320.m4a", track_id)), "aac-mp4", 320),
            (cache_dir.join(format!("{}.mp3", track_id)), "mp3", 320),
        ],
    };

    for (path, codec, bitrate) in candidates {
        if path.exists() {
            if let Ok(meta) = std::fs::metadata(&path) {
                if meta.len() > 10_000 {
                    return Some((path, codec, bitrate));
                }
            }
        }
    }
    None
}

async fn info_handler(Path(track_id): Path<String>) -> Response {
    match get_stream_info(&track_id).await {
        Ok(info) => (StatusCode::OK, Json(info)).into_response(),
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

pub async fn get_stream_info(track_id: &str) -> Result<StreamInfoDto> {
    let quality = current_preferred_quality();
    let cache_dir = {
        let guard = CACHE_DIR.read();
        guard.clone().unwrap_or_else(|| PathBuf::from("./audio_cache"))
    };

    if let Some((_, codec, bitrate)) = find_cached_file(&cache_dir, track_id, &quality) {
        return Ok(StreamInfoDto {
            url: get_stream_url(track_id),
            codec: codec.to_string(),
            bitrate,
            quality,
        });
    }

    let resolved = resolve_track_stream(track_id, &quality).await?;
    Ok(StreamInfoDto {
        url: get_stream_url(track_id),
        codec: resolved.codec,
        bitrate: resolved.bitrate,
        quality: resolved.quality,
    })
}

async fn stream_handler(Path(track_id): Path<String>, req: Request) -> Response {
    let cache_dir = {
        let guard = CACHE_DIR.read();
        guard.clone().unwrap_or_else(|| PathBuf::from("./audio_cache"))
    };
    let preferred_quality = current_preferred_quality();

    // 1. If file matching selected quality is in disk cache, serve it via ServeFile (handles Range, Seeking, 206)
    if let Some((cached_file, _, _)) = find_cached_file(&cache_dir, &track_id, &preferred_quality) {
        return match ServeFile::new(&cached_file).try_call(req).await {
            Ok(resp) => resp.into_response(),
            Err(e) => {
                eprintln!("Error serving cached file: {}", e);
                (StatusCode::INTERNAL_SERVER_ERROR, "Failed to read cached file").into_response()
            }
        };
    }

    // 2. Not cached: resolve direct audio URL from Yandex (supports FLAC via /get-file-info + MP3 fallback)
    let resolved = match resolve_track_stream(&track_id, &preferred_quality).await {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Failed to resolve track direct URL for {}: {}", track_id, e);
            return (StatusCode::BAD_GATEWAY, format!("Failed to resolve track URL: {}", e)).into_response();
        }
    };

    // 3. Proxy request to Yandex MDS with Range header if present
    let client = http::get_stream_client();
    let mut upstream_req = client.get(&resolved.direct_url);

    let range_header = req.headers().get(header::RANGE).cloned();
    if let Some(ref range) = range_header {
        upstream_req = upstream_req.header(header::RANGE, range);
    }

    let upstream_res = match upstream_req.send().await {
        Ok(res) => res,
        Err(e) => {
            return (StatusCode::BAD_GATEWAY, format!("Error connecting to audio source: {}", e)).into_response();
        }
    };

    let status = upstream_res.status();
    let upstream_headers = upstream_res.headers().clone();

    // Check if this is a full request or start of file to trigger background caching
    let is_start = range_header
        .as_ref()
        .map(|h| {
            let s = h.to_str().unwrap_or("");
            s.is_empty() || s.starts_with("bytes=0-")
        })
        .unwrap_or(true);

    if is_start && (status == StatusCode::OK || status == StatusCode::PARTIAL_CONTENT) {
        let ext = extension_for_codec(&resolved.codec, &resolved.direct_url);
        let cache_dest = cache_dir.join(format!("{}_{}.{}", track_id, preferred_quality, ext));
        let bg_url = resolved.direct_url.clone();
        let bg_track_id = format!("{}_{}", track_id, preferred_quality);
        tokio::spawn(async move {
            let _ = download_and_cache_track(&bg_url, &cache_dest, &bg_track_id).await;
        });
    }

    let audio_mime = mime_for_codec(&resolved.codec, &resolved.direct_url);

    let mut response_builder = Response::builder().status(status);
    for (name, val) in upstream_headers.iter() {
        if name == header::CONTENT_LENGTH
            || name == header::CONTENT_RANGE
            || name == header::ACCEPT_RANGES
        {
            response_builder = response_builder.header(name, val);
        }
    }

    response_builder = response_builder
        .header(header::CONTENT_TYPE, audio_mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header("X-Audio-Codec", &resolved.codec)
        .header("X-Audio-Bitrate", resolved.bitrate.to_string());

    let body = Body::from_stream(upstream_res.bytes_stream());
    response_builder.body(body).unwrap_or_else(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, "Failed to stream audio").into_response()
    })
}

async fn download_and_cache_track(url: &str, dest_path: &PathBuf, cache_key: &str) -> Result<()> {
    if dest_path.exists() {
        return Ok(());
    }
    let tmp_path = dest_path.with_extension("tmp");
    let client = http::get_stream_client();
    let resp = client.get(url).send().await?;

    if !resp.status().is_success() {
        return Err(anyhow!("Failed to download track for cache: status {}", resp.status()));
    }

    let bytes = resp.bytes().await?;
    let size = bytes.len() as u64;
    if size < 10_000 {
        return Err(anyhow!("Downloaded track too small: {}", size));
    }

    std::fs::write(&tmp_path, &bytes)?;
    std::fs::rename(&tmp_path, dest_path)?;

    let _ = db::record_cached_track(cache_key, dest_path.to_str().unwrap_or(""), size);
    Ok(())
}

async fn resolve_track_stream(track_id: &str, preferred_quality: &str) -> Result<CachedStreamEntry> {
    let cache_key = format!("{}:{}", track_id, preferred_quality);
    if let Some(cached) = get_cached_resolved(&cache_key) {
        return Ok(cached);
    }

    // 1. For lossless or hq_320, try official signed /get-file-info first (enables real FLAC / 320 kbps)
    if preferred_quality == "lossless" || preferred_quality == "hq_320" {
        if let Ok(ym_client) = get_client() {
            let (ym_quality, codecs) = if preferred_quality == "lossless" {
                (
                    Quality::Lossless,
                    vec![Codec::Flac, Codec::FlacMp4, Codec::AacMp4, Codec::Mp3],
                )
            } else {
                (Quality::Normal, vec![Codec::Mp3, Codec::Aac])
            };

            let opts = GetFileInfoOptions::new(track_id)
                .quality(ym_quality)
                .codecs(codecs);

            if let Ok(file_info) = ym_client.get_file_info(&opts).await {
                let direct_url = if !file_info.url.is_empty() {
                    file_info.url
                } else {
                    file_info.urls.into_iter().next().unwrap_or_default()
                };

                if !direct_url.is_empty() {
                    let bitrate = if file_info.bitrate > 0 {
                        file_info.bitrate
                    } else if file_info.codec.contains("flac") {
                        1411
                    } else {
                        320
                    };
                    let entry = CachedStreamEntry {
                        direct_url,
                        codec: file_info.codec,
                        bitrate,
                        quality: preferred_quality.to_string(),
                        expires_at: Instant::now() + Duration::from_secs(180),
                    };
                    set_cached_resolved(cache_key, entry.clone());
                    return Ok(entry);
                }
            }
        }
    }

    // 2. Fallback / medium_192 / low_128 via /tracks/{id}/download-info
    let entry = resolve_via_download_info(track_id, preferred_quality).await?;
    set_cached_resolved(cache_key, entry.clone());
    Ok(entry)
}

async fn resolve_via_download_info(track_id: &str, preferred_quality: &str) -> Result<CachedStreamEntry> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = http::get_http_client();

    let info_url = format!("https://api.music.yandex.net/tracks/{}/download-info", track_id);
    let resp = client
        .get(&info_url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .header("User-Agent", "Yandex-Music-API")
        .send()
        .await?;

    if !resp.status().is_success() {
        return Err(anyhow!("Failed to fetch download-info: status {}", resp.status()));
    }

    let json: serde_json::Value = resp.json().await?;
    let result = json
        .get("result")
        .and_then(|r| r.as_array())
        .ok_or_else(|| anyhow!("Download info not found in response: {:?}", json))?;

    let best_info = match preferred_quality {
        "lossless" => result
            .iter()
            .find(|item| item["codec"].as_str() == Some("flac"))
            .or_else(|| {
                result
                    .iter()
                    .filter(|item| item["codec"].as_str() == Some("mp3"))
                    .max_by_key(|item| {
                        item["bitrateInKbps"]
                            .as_u64()
                            .or_else(|| item["bitrate_in_kbps"].as_u64())
                            .unwrap_or(0)
                    })
            }),
        "low_128" => result
            .iter()
            .filter(|item| item["codec"].as_str() == Some("mp3"))
            .min_by_key(|item| {
                item["bitrateInKbps"]
                    .as_u64()
                    .or_else(|| item["bitrate_in_kbps"].as_u64())
                    .unwrap_or(320)
            }),
        "medium_192" => result
            .iter()
            .filter(|item| item["codec"].as_str() == Some("mp3"))
            .min_by_key(|item| {
                let br = item["bitrateInKbps"]
                    .as_u64()
                    .or_else(|| item["bitrate_in_kbps"].as_u64())
                    .unwrap_or(320);
                (br as i64 - 192).abs()
            }),
        _ => result
            .iter()
            .filter(|item| item["codec"].as_str() == Some("mp3"))
            .max_by_key(|item| {
                item["bitrateInKbps"]
                    .as_u64()
                    .or_else(|| item["bitrate_in_kbps"].as_u64())
                    .unwrap_or(0)
            }),
    }
    .or_else(|| result.first())
    .ok_or_else(|| anyhow!("No download info items available"))?;

    let codec = best_info["codec"].as_str().unwrap_or("mp3").to_string();
    let bitrate = best_info["bitrateInKbps"]
        .as_u64()
        .or_else(|| best_info["bitrate_in_kbps"].as_u64())
        .unwrap_or(320) as u32;

    let download_info_url = best_info["downloadInfoUrl"]
        .as_str()
        .or_else(|| best_info["download_info_url"].as_str())
        .ok_or_else(|| anyhow!("downloadInfoUrl missing in: {:?}", best_info))?;

    const SECRET: &str = "XGRlBW9FXlekgbPrRHuSiA";

    let json_url = if download_info_url.contains('?') {
        format!("{}&format=json", download_info_url)
    } else {
        format!("{}?format=json", download_info_url)
    };

    if let Ok(json_res) = client.get(&json_url).send().await {
        if json_res.status().is_success() {
            if let Ok(json_val) = json_res.json::<serde_json::Value>().await {
                if let (Some(host), Some(path), Some(ts)) = (
                    json_val["host"].as_str(),
                    json_val["path"].as_str(),
                    json_val["ts"].as_str(),
                ) {
                    let path_clean = path.trim_start_matches('/');
                    let sign_str = format!("{}{}{}", SECRET, path_clean, ts);
                    let digest = md5::compute(sign_str.as_bytes());
                    let sign = format!("{:x}", digest);
                    return Ok(CachedStreamEntry {
                        direct_url: format!("https://{}/get-mp3/{}/{}{}", host, sign, ts, path),
                        codec,
                        bitrate,
                        quality: preferred_quality.to_string(),
                        expires_at: Instant::now() + Duration::from_secs(180),
                    });
                }
            }
        }
    }

    let xml_resp = client.get(download_info_url).send().await?.text().await?;
    let host = extract_tag(&xml_resp, "host").ok_or_else(|| anyhow!("host tag not found in: {}", xml_resp))?;
    let path = extract_tag(&xml_resp, "path").ok_or_else(|| anyhow!("path tag not found in: {}", xml_resp))?;
    let ts = extract_tag(&xml_resp, "ts").ok_or_else(|| anyhow!("ts tag not found in: {}", xml_resp))?;

    let path_clean = path.trim_start_matches('/');
    let sign_str = format!("{}{}{}", SECRET, path_clean, ts);
    let digest = md5::compute(sign_str.as_bytes());
    let sign = format!("{:x}", digest);

    Ok(CachedStreamEntry {
        direct_url: format!("https://{}/get-mp3/{}/{}{}", host, sign, ts, path),
        codec,
        bitrate,
        quality: preferred_quality.to_string(),
        expires_at: Instant::now() + Duration::from_secs(180),
    })
}

fn extract_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{}>", tag);
    let close = format!("</{}>", tag);
    let start = xml.find(&open)? + open.len();
    let end = xml.find(&close)?;
    if start <= end {
        Some(xml[start..end].to_string())
    } else {
        None
    }
}
