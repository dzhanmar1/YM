use anyhow::{anyhow, Result};
use axum::{
    body::Body,
    extract::{Path, Query, Request},
    http::{header, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use futures_util::StreamExt;
use parking_lot::RwLock;
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::OnceLock;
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
static VALIDATED_HOSTS_CACHE: RwLock<Option<HashMap<String, Instant>>> = RwLock::new(None);
static EXTERNAL_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

const RESOLVED_CACHE_TTL_SECS: u64 = 40 * 60; // 40 minutes
const RESOLVED_CACHE_MAX_ENTRIES: usize = 500;
const VALIDATED_HOST_TTL_SECS: u64 = 5 * 60; // 5 minutes DNS validation cache for fast Range requests

fn get_external_client() -> &'static reqwest::Client {
    EXTERNAL_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .pool_idle_timeout(Duration::from_secs(90))
            .tcp_keepalive(Duration::from_secs(30))
            .build()
            .expect("Failed to build external stream client")
    })
}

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
    if map.len() > RESOLVED_CACHE_MAX_ENTRIES {
        let now = Instant::now();
        map.retain(|_, v| v.expires_at > now);
        if map.len() > RESOLVED_CACHE_MAX_ENTRIES {
            map.clear();
        }
    }
    map.insert(cache_key, entry);
}

fn invalidate_cached_resolved(cache_key: &str) {
    let mut guard = RESOLVED_CACHE.write();
    if let Some(map) = guard.as_mut() {
        map.remove(cache_key);
    }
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
                .route("/external", get(external_stream_handler))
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

pub fn get_stream_url(track_id: &str, liked: bool) -> String {
    let port = get_proxy_port();
    if liked {
        format!("http://127.0.0.1:{}/stream/{}?liked=1", port, track_id)
    } else {
        format!("http://127.0.0.1:{}/stream/{}", port, track_id)
    }
}

pub fn get_external_proxy_url(target_url: &str, track_id: Option<&str>, liked: bool) -> String {
    let port = get_proxy_port();
    let encoded: String = url::form_urlencoded::byte_serialize(target_url.as_bytes()).collect();
    let mut out = format!("http://127.0.0.1:{}/external?url={}", port, encoded);
    if let Some(tid) = track_id {
        if !tid.trim().is_empty() {
            let enc_tid: String = url::form_urlencoded::byte_serialize(tid.trim().as_bytes()).collect();
            out.push_str(&format!("&track_id={}", enc_tid));
        }
    }
    if liked {
        out.push_str("&liked=1");
    }
    out
}

fn should_auto_cache(liked: bool) -> bool {
    let (mode, _) = db::get_cache_settings();
    match mode.as_str() {
        "all" => true,
        "liked_only" => liked,
        _ => false, // "manual"
    }
}

fn find_cached_fck_file(cache_dir: &PathBuf, track_id: &str) -> Option<PathBuf> {
    for ext in ["mp3", "m4a", "flac", "ogg"] {
        let p = cache_dir.join(format!("fck_{}.{}", track_id, ext));
        if p.exists() {
            if let Ok(meta) = std::fs::metadata(&p) {
                if meta.len() > 10_000 {
                    return Some(p);
                }
            }
        }
    }
    None
}

#[derive(serde::Deserialize, Default)]
struct StreamQuery {
    liked: Option<String>,
}

fn parse_bool_query(v: Option<&str>) -> bool {
    matches!(v, Some("1") | Some("true") | Some("yes"))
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
            url: get_stream_url(track_id, false),
            codec: codec.to_string(),
            bitrate,
            quality,
        });
    }

    let resolved = resolve_track_stream(track_id, &quality).await?;
    Ok(StreamInfoDto {
        url: get_stream_url(track_id, false),
        codec: resolved.codec,
        bitrate: resolved.bitrate,
        quality: resolved.quality,
    })
}

async fn stream_handler(
    Path(track_id): Path<String>,
    Query(query): Query<StreamQuery>,
    req: Request,
) -> Response {
    let is_liked = parse_bool_query(query.liked.as_deref());
    let cache_dir = {
        let guard = CACHE_DIR.read();
        guard.clone().unwrap_or_else(|| PathBuf::from("./audio_cache"))
    };
    let preferred_quality = current_preferred_quality();

    // 1. If file matching selected quality is in disk cache, serve it via ServeFile (handles Range, Seeking, 206)
    if let Some((cached_file, _, _)) = find_cached_file(&cache_dir, &track_id, &preferred_quality) {
        if let Some(path_str) = cached_file.to_str() {
            db::touch_cached_track_by_path(path_str);
        }
        return match ServeFile::new(&cached_file).try_call(req).await {
            Ok(resp) => resp.into_response(),
            Err(e) => {
                eprintln!("Error serving cached file: {}", e);
                (StatusCode::INTERNAL_SERVER_ERROR, "Failed to read cached file").into_response()
            }
        };
    }

    // 2. Not cached: resolve direct audio URL from Yandex (supports FLAC via /get-file-info + MP3 fallback)
    let cache_key = format!("{}:{}", track_id, preferred_quality);
    let was_cached = get_cached_resolved(&cache_key).is_some();
    let mut resolved = match resolve_track_stream(&track_id, &preferred_quality).await {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Failed to resolve track direct URL for {}: {}", track_id, e);
            return (StatusCode::BAD_GATEWAY, format!("Failed to resolve track URL: {}", e)).into_response();
        }
    };

    // 3. Proxy request to Yandex MDS with Range header if present
    let client = http::get_stream_client();
    let range_header = req.headers().get(header::RANGE).cloned();

    let mut upstream_req = client.get(&resolved.direct_url);
    if let Some(ref range) = range_header {
        upstream_req = upstream_req.header(header::RANGE, range);
    }

    let mut upstream_res = match upstream_req.send().await {
        Ok(res) => res,
        Err(e) => {
            return (StatusCode::BAD_GATEWAY, format!("Error connecting to audio source: {}", e)).into_response();
        }
    };

    // If a cached signed URL expired early (401/403/404/410), invalidate and re-resolve once transparently
    if was_cached
        && matches!(
            upstream_res.status(),
            StatusCode::UNAUTHORIZED
                | StatusCode::FORBIDDEN
                | StatusCode::NOT_FOUND
                | StatusCode::GONE
        )
    {
        invalidate_cached_resolved(&cache_key);
        if let Ok(fresh) = resolve_track_stream(&track_id, &preferred_quality).await {
            resolved = fresh;
            let mut retry_req = client.get(&resolved.direct_url);
            if let Some(ref range) = range_header {
                retry_req = retry_req.header(header::RANGE, range);
            }
            if let Ok(retry_res) = retry_req.send().await {
                upstream_res = retry_res;
            }
        }
    }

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

    if is_start
        && (status == StatusCode::OK || status == StatusCode::PARTIAL_CONTENT)
        && should_auto_cache(is_liked)
    {
        let ext = extension_for_codec(&resolved.codec, &resolved.direct_url);
        let cache_dest = cache_dir.join(format!("{}_{}.{}", track_id, preferred_quality, ext));
        let bg_url = resolved.direct_url.clone();
        let bg_track_id = format!("{}_{}", track_id, preferred_quality);
        tokio::spawn(async move {
            let _ = download_and_cache_track(&bg_url, &cache_dest, &bg_track_id, false).await;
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

async fn download_and_cache_track(
    url: &str,
    dest_path: &PathBuf,
    cache_key: &str,
    pinned: bool,
) -> Result<()> {
    if dest_path.exists() {
        if let Ok(meta) = std::fs::metadata(dest_path) {
            if meta.len() >= 10_000 {
                let _ = db::record_cached_track(
                    cache_key,
                    dest_path.to_str().unwrap_or(""),
                    meta.len(),
                    pinned,
                );
                return Ok(());
            }
        }
    }
    let tmp_path = dest_path.with_extension("tmp");
    let client = http::get_stream_client();
    let resp = client
        .get(url)
        .header(
            header::USER_AGENT,
            format!("Mozilla/5.0 (Windows NT 10.0; Win64; x64) YMDesktop/{}", env!("CARGO_PKG_VERSION")),
        )
        .send()
        .await?;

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

    let _ = db::record_cached_track(cache_key, dest_path.to_str().unwrap_or(""), size, pinned);
    Ok(())
}

pub async fn cache_track_manual(track_id: &str, external_url: Option<&str>) -> Result<()> {
    let cache_dir = {
        let guard = CACHE_DIR.read();
        guard.clone().unwrap_or_else(|| PathBuf::from("./audio_cache"))
    };
    std::fs::create_dir_all(&cache_dir)?;

    if let Some(ext_url) = external_url.filter(|u| !u.trim().is_empty()) {
        // Validate external URL before downloading
        let parsed = validate_external_url(ext_url)
            .await
            .map_err(|(_, msg)| anyhow!(msg))?;
        let cache_dest = cache_dir.join(format!("fck_{}.mp3", track_id));
        let cache_key = format!("fck_{}", track_id);
        match download_and_cache_track(parsed.as_str(), &cache_dest, &cache_key, true).await {
            Ok(()) => return Ok(()),
            Err(first_err) => {
                if let Some(fb) = get_fckcensor_fallback_url(parsed.as_str()) {
                    if let Ok(fb_parsed) = validate_external_url(&fb).await {
                        return download_and_cache_track(fb_parsed.as_str(), &cache_dest, &cache_key, true).await;
                    }
                }
                return Err(first_err);
            }
        }
    }

    let preferred_quality = current_preferred_quality();
    if let Some((cached_file, _, _)) = find_cached_file(&cache_dir, track_id, &preferred_quality) {
        let size = std::fs::metadata(&cached_file).map(|m| m.len()).unwrap_or(0);
        let cache_key = format!("{}_{}", track_id, preferred_quality);
        db::record_cached_track(&cache_key, cached_file.to_str().unwrap_or(""), size, true)?;
        return Ok(());
    }

    let resolved = resolve_track_stream(track_id, &preferred_quality).await?;
    let ext = extension_for_codec(&resolved.codec, &resolved.direct_url);
    let cache_dest = cache_dir.join(format!("{}_{}.{}", track_id, preferred_quality, ext));
    let cache_key = format!("{}_{}", track_id, preferred_quality);
    download_and_cache_track(&resolved.direct_url, &cache_dest, &cache_key, true).await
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
                        expires_at: Instant::now() + Duration::from_secs(RESOLVED_CACHE_TTL_SECS),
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
                        expires_at: Instant::now() + Duration::from_secs(RESOLVED_CACHE_TTL_SECS),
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
        expires_at: Instant::now() + Duration::from_secs(RESOLVED_CACHE_TTL_SECS),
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

// ==================== EXTERNAL AUDIO PROXY (WITH SSRF PROTECTION) ====================

#[derive(serde::Deserialize)]
struct ExternalQuery {
    url: String,
    track_id: Option<String>,
    liked: Option<String>,
}

fn get_fckcensor_fallback_url(url_str: &str) -> Option<String> {
    if let Some(rest) = url_str.strip_prefix("https://cdn.jsdelivr.net/gh/Hazzz895/FckCensorData@main/") {
        return Some(format!(
            "https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/{}",
            rest
        ));
    }
    if let Some(rest) = url_str.strip_prefix("https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/") {
        return Some(format!(
            "https://cdn.jsdelivr.net/gh/Hazzz895/FckCensorData@main/{}",
            rest
        ));
    }
    if let Some(rest) = url_str.strip_prefix("https://raw.githubusercontent.com/Hazzz895/FckCensorData/main/") {
        return Some(format!(
            "https://cdn.jsdelivr.net/gh/Hazzz895/FckCensorData@main/{}",
            rest
        ));
    }
    None
}

fn is_host_recently_validated(key: &str) -> bool {
    let guard = VALIDATED_HOSTS_CACHE.read();
    if let Some(map) = guard.as_ref() {
        if let Some(exp) = map.get(key) {
            return Instant::now() < *exp;
        }
    }
    false
}

fn mark_host_validated(key: String) {
    let mut guard = VALIDATED_HOSTS_CACHE.write();
    let map = guard.get_or_insert_with(HashMap::new);
    if map.len() > 64 {
        let now = Instant::now();
        map.retain(|_, v| *v > now);
    }
    map.insert(key, Instant::now() + Duration::from_secs(VALIDATED_HOST_TTL_SECS));
}

fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || octets[0] == 0
        || (octets[0] == 100 && (octets[1] & 0b1100_0000) == 64) // 100.64.0.0/10 CGNAT
        || octets[0] >= 240 // 240.0.0.0/4 reserved
}

fn is_blocked_ipv6(ip: Ipv6Addr) -> bool {
    if ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() {
        return true;
    }
    let seg0 = ip.segments()[0];
    // fc00::/7 Unique Local, fe80::/10 Link-Local, fec0::/10 Site-Local
    if (seg0 & 0xfe00) == 0xfc00 || (seg0 & 0xffc0) == 0xfe80 || (seg0 & 0xffc0) == 0xfec0 {
        return true;
    }
    if let Some(v4) = ip.to_ipv4() {
        return is_blocked_ipv4(v4);
    }
    false
}

fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_blocked_ipv4(v4),
        IpAddr::V6(v6) => is_blocked_ipv6(v6),
    }
}

fn is_allowed_external_host(host: &str) -> bool {
    const EXACT: &[&str] = &[
        "raw.githubusercontent.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "github.com",
        "cdn.jsdelivr.net",
        "fastly.jsdelivr.net",
        "gcore.jsdelivr.net",
    ];
    let h = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if h.is_empty() {
        return false;
    }
    EXACT.iter().any(|d| h == *d || h.ends_with(&format!(".{}", d)))
        || h.ends_with(".githubusercontent.com")
        || h.ends_with(".jsdelivr.net")
}

async fn validate_external_url(raw: &str) -> Result<url::Url, (StatusCode, String)> {
    let parsed = url::Url::parse(raw.trim())
        .map_err(|_| (StatusCode::BAD_REQUEST, "Invalid external URL".to_string()))?;

    match parsed.scheme() {
        "http" | "https" => {}
        _ => {
            return Err((
                StatusCode::BAD_REQUEST,
                "Only http and https schemes are allowed".to_string(),
            ));
        }
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err((
            StatusCode::FORBIDDEN,
            "Credentials in URL are not allowed".to_string(),
        ));
    }

    let host = parsed
        .host()
        .ok_or_else(|| (StatusCode::BAD_REQUEST, "Missing host in URL".to_string()))?;

    match host {
        url::Host::Ipv4(_) | url::Host::Ipv6(_) => {
            // IP literals are never on the FckCensor CDN allowlist
            return Err((StatusCode::FORBIDDEN, "Host is not in the external audio allowlist".to_string()));
        }
        url::Host::Domain(domain) => {
            let d = domain.to_ascii_lowercase();
            let d_trimmed = d.trim_end_matches('.');
            if !is_allowed_external_host(d_trimmed) {
                return Err((StatusCode::FORBIDDEN, "Host is not in the external audio allowlist".to_string()));
            }
            if d_trimmed == "localhost"
                || d_trimmed.ends_with(".localhost")
                || d_trimmed.ends_with(".local")
                || d_trimmed.ends_with(".internal")
                || d_trimmed.ends_with(".lan")
                || d_trimmed.ends_with(".home.arpa")
                || d_trimmed == "metadata"
                || d_trimmed == "metadata.google.internal"
            {
                return Err((StatusCode::FORBIDDEN, "Local hostname blocked".to_string()));
            }

            let port = parsed.port_or_known_default().unwrap_or(443);
            let cache_host_key = format!("{}:{}", d_trimmed, port);
            if !is_host_recently_validated(&cache_host_key) {
                let addrs = tokio::net::lookup_host((domain, port))
                    .await
                    .map_err(|_| (StatusCode::BAD_GATEWAY, "Failed to resolve host".to_string()))?;

                let mut resolved_any = false;
                for sock_addr in addrs {
                    resolved_any = true;
                    if is_blocked_ip(sock_addr.ip()) {
                        return Err((
                            StatusCode::FORBIDDEN,
                            "Host resolves to private/local IP".to_string(),
                        ));
                    }
                }
                if !resolved_any {
                    return Err((StatusCode::BAD_GATEWAY, "Host resolved to no addresses".to_string()));
                }
                mark_host_validated(cache_host_key);
            }
        }
    }

    Ok(parsed)
}

fn sniff_audio_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 3 && &bytes[0..3] == b"ID3" {
        return Some("audio/mpeg");
    }
    if bytes.len() >= 2 && bytes[0] == 0xFF && (bytes[1] & 0xE0) == 0xE0 {
        return Some("audio/mpeg");
    }
    if bytes.len() >= 4 && &bytes[0..4] == b"fLaC" {
        return Some("audio/flac");
    }
    if bytes.len() >= 4 && &bytes[0..4] == b"OggS" {
        return Some("audio/ogg");
    }
    if bytes.len() >= 8 && &bytes[4..8] == b"ftyp" {
        return Some("audio/mp4");
    }
    if bytes.len() >= 4 && &bytes[0..4] == b"RIFF" {
        return Some("audio/wav");
    }
    None
}

fn infer_external_audio_mime_from_meta(url_str: &str, upstream_ct: Option<&str>) -> Option<String> {
    if let Some(ct) = upstream_ct {
        let lower = ct.to_ascii_lowercase();
        let base_ct = lower.split(';').next().unwrap_or("").trim();
        if base_ct.starts_with("audio/") || base_ct == "video/mp4" {
            return Some(ct.to_string());
        }
    }
    let path_lower = url_str
        .split('?')
        .next()
        .unwrap_or(url_str)
        .to_ascii_lowercase();
    if path_lower.ends_with(".flac") {
        Some("audio/flac".to_string())
    } else if path_lower.ends_with(".m4a") || path_lower.ends_with(".mp4") {
        Some("audio/mp4".to_string())
    } else if path_lower.ends_with(".ogg") || path_lower.ends_with(".oga") {
        Some("audio/ogg".to_string())
    } else if path_lower.ends_with(".opus") {
        Some("audio/opus".to_string())
    } else if path_lower.ends_with(".wav") {
        Some("audio/wav".to_string())
    } else if path_lower.ends_with(".aac") {
        Some("audio/aac".to_string())
    } else if path_lower.ends_with(".webm") {
        Some("audio/webm".to_string())
    } else if path_lower.ends_with(".mp3") {
        Some("audio/mpeg".to_string())
    } else {
        None
    }
}

async fn fetch_external_following_redirects(
    client: &reqwest::Client,
    initial_url: url::Url,
    is_head: bool,
    range_header: Option<&header::HeaderValue>,
    ua: &str,
) -> Result<(url::Url, reqwest::Response), (StatusCode, String)> {
    let mut current_url = initial_url;
    let mut redirects = 0u8;
    loop {
        let mut req_builder = if is_head {
            client.head(current_url.as_str())
        } else {
            client.get(current_url.as_str())
        };
        req_builder = req_builder
            .header(header::USER_AGENT, ua)
            .header(header::ACCEPT, "*/*");
        if let Some(range) = range_header {
            req_builder = req_builder.header(header::RANGE, range);
        }

        let resp = req_builder
            .send()
            .await
            .map_err(|e| (StatusCode::BAD_GATEWAY, format!("External audio fetch error: {}", e)))?;

        let status = resp.status();
        if matches!(
            status,
            StatusCode::MOVED_PERMANENTLY
                | StatusCode::FOUND
                | StatusCode::SEE_OTHER
                | StatusCode::TEMPORARY_REDIRECT
                | StatusCode::PERMANENT_REDIRECT
        ) {
            if redirects >= 5 {
                return Err((StatusCode::BAD_GATEWAY, "Too many redirects".to_string()));
            }
            let Some(loc) = resp.headers().get(header::LOCATION).and_then(|v| v.to_str().ok()) else {
                return Ok((current_url, resp));
            };
            let next_joined = current_url
                .join(loc)
                .map_err(|_| (StatusCode::BAD_GATEWAY, "Invalid redirect URL".to_string()))?;
            current_url = validate_external_url(next_joined.as_str()).await?;
            redirects += 1;
            continue;
        }

        return Ok((current_url, resp));
    }
}

async fn external_stream_handler(Query(query): Query<ExternalQuery>, req: Request) -> Response {
    let track_id_opt = query
        .track_id
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let is_liked = parse_bool_query(query.liked.as_deref());

    let cache_dir = {
        let guard = CACHE_DIR.read();
        guard.clone().unwrap_or_else(|| PathBuf::from("./audio_cache"))
    };

    // 0. If this FckCensor track is already cached on disk, serve instantly via ServeFile (0ms!)
    if let Some(ref tid) = track_id_opt {
        if let Some(cached_file) = find_cached_fck_file(&cache_dir, tid) {
            if let Some(path_str) = cached_file.to_str() {
                db::touch_cached_track_by_path(path_str);
            }
            return match ServeFile::new(&cached_file).try_call(req).await {
                Ok(resp) => resp.into_response(),
                Err(e) => {
                    eprintln!("Error serving cached external file: {}", e);
                    (StatusCode::INTERNAL_SERVER_ERROR, "Failed to read cached file").into_response()
                }
            };
        }
    }

    let initial_url = match validate_external_url(&query.url).await {
        Ok(u) => u,
        Err((code, msg)) => return (code, msg).into_response(),
    };

    let client = get_external_client();
    let is_head = req.method() == Method::HEAD;
    let range_header = req.headers().get(header::RANGE).cloned();
    let ua = format!(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) YMDesktop/{}",
        env!("CARGO_PKG_VERSION")
    );

    // Fetch primary URL; transparently fallback between jsDelivr <-> raw.githubusercontent.com on error/403/404/5xx
    let (current_url, upstream_res) = match fetch_external_following_redirects(
        client,
        initial_url.clone(),
        is_head,
        range_header.as_ref(),
        &ua,
    )
    .await
    {
        Ok((u, r)) if r.status().is_success() || r.status() == StatusCode::PARTIAL_CONTENT => (u, r),
        primary_res => {
            if let Some(fb_str) = get_fckcensor_fallback_url(initial_url.as_str()) {
                if let Ok(fb_url) = validate_external_url(&fb_str).await {
                    if let Ok((u2, r2)) = fetch_external_following_redirects(
                        client,
                        fb_url,
                        is_head,
                        range_header.as_ref(),
                        &ua,
                    )
                    .await
                    {
                        (u2, r2)
                    } else {
                        match primary_res {
                            Ok(pair) => pair,
                            Err((code, msg)) => return (code, msg).into_response(),
                        }
                    }
                } else {
                    match primary_res {
                        Ok(pair) => pair,
                        Err((code, msg)) => return (code, msg).into_response(),
                    }
                }
            } else {
                match primary_res {
                    Ok(pair) => pair,
                    Err((code, msg)) => return (code, msg).into_response(),
                }
            }
        }
    };

    let status = upstream_res.status();
    let is_start = range_header
        .as_ref()
        .map(|h| {
            let s = h.to_str().unwrap_or("");
            s.is_empty() || s.starts_with("bytes=0-")
        })
        .unwrap_or(true);

    // Optionally cache FckCensor audio locally according to user's cache_mode & limit
    if !is_head
        && is_start
        && (status == StatusCode::OK || status == StatusCode::PARTIAL_CONTENT)
        && should_auto_cache(is_liked)
    {
        if let Some(tid) = track_id_opt {
            let cache_dest = cache_dir.join(format!("fck_{}.mp3", tid));
            let bg_url = current_url.to_string();
            let bg_key = format!("fck_{}", tid);
            tokio::spawn(async move {
                let _ = download_and_cache_track(&bg_url, &cache_dest, &bg_key, false).await;
            });
        }
    }
    let upstream_headers = upstream_res.headers().clone();
    let upstream_ct = upstream_headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok());
    let inferred_mime = infer_external_audio_mime_from_meta(current_url.as_str(), upstream_ct);

    let (content_type, body) = if is_head {
        (
            inferred_mime.unwrap_or_else(|| "audio/mpeg".to_string()),
            Body::empty(),
        )
    } else if let Some(mime) = inferred_mime {
        (mime, Body::from_stream(upstream_res.bytes_stream()))
    } else {
        // Upstream returned application/octet-stream or missing Content-Type (e.g. raw.githubusercontent.com)
        // Sniff magic bytes on first chunk and never forward nosniff / octet-stream so Safari/WKWebView plays cleanly.
        let mut stream = upstream_res.bytes_stream();
        let mut first_chunk = None;
        while let Some(item) = stream.next().await {
            match item {
                Ok(chunk) if chunk.is_empty() => continue,
                Ok(chunk) => {
                    first_chunk = Some(chunk);
                    break;
                }
                Err(e) => {
                    return (
                        StatusCode::BAD_GATEWAY,
                        format!("External audio read error: {}", e),
                    )
                        .into_response();
                }
            }
        }

        if let Some(chunk) = first_chunk {
            let mime = sniff_audio_mime(&chunk).unwrap_or("audio/mpeg").to_string();
            let chained = futures_util::stream::once(async move { Ok::<_, reqwest::Error>(chunk) })
                .chain(stream);
            (mime, Body::from_stream(chained))
        } else {
            ("audio/mpeg".to_string(), Body::empty())
        }
    };

    let mut response_builder = Response::builder().status(status);
    for (name, val) in upstream_headers.iter() {
        if name == header::CONTENT_LENGTH
            || name == header::CONTENT_RANGE
            || name == header::ETAG
            || name == header::LAST_MODIFIED
        {
            response_builder = response_builder.header(name, val);
        }
    }

    // Explicitly omit X-Content-Type-Options: nosniff and force audio/* MIME for Safari/iOS/WKWebView
    response_builder = response_builder
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");

    response_builder.body(body).unwrap_or_else(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, "Failed to stream external audio").into_response()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ssrf_ip_checks() {
        assert!(is_blocked_ipv4(Ipv4Addr::new(127, 0, 0, 1)));
        assert!(is_blocked_ipv4(Ipv4Addr::new(10, 0, 0, 5)));
        assert!(is_blocked_ipv4(Ipv4Addr::new(172, 16, 0, 1)));
        assert!(is_blocked_ipv4(Ipv4Addr::new(192, 168, 1, 1)));
        assert!(is_blocked_ipv4(Ipv4Addr::new(169, 254, 169, 254)));
        assert!(is_blocked_ipv4(Ipv4Addr::new(100, 64, 0, 1)));
        assert!(is_blocked_ipv4(Ipv4Addr::new(0, 0, 0, 0)));
        assert!(!is_blocked_ipv4(Ipv4Addr::new(1, 1, 1, 1)));
        assert!(!is_blocked_ipv4(Ipv4Addr::new(140, 82, 121, 4)));

        assert!(is_blocked_ipv6(Ipv6Addr::LOCALHOST));
        assert!(is_blocked_ipv6(Ipv6Addr::UNSPECIFIED));
        assert!(is_blocked_ipv6("fe80::1".parse().unwrap()));
        assert!(is_blocked_ipv6("fc00::1".parse().unwrap()));
        assert!(is_blocked_ipv6("::ffff:127.0.0.1".parse().unwrap()));
        assert!(!is_blocked_ipv6("2606:4700:4700::1111".parse().unwrap()));
    }

    #[test]
    fn test_external_host_allowlist() {
        assert!(is_allowed_external_host("raw.githubusercontent.com"));
        assert!(is_allowed_external_host("cdn.jsdelivr.net"));
        assert!(is_allowed_external_host("github.com"));
        assert!(is_allowed_external_host("objects.githubusercontent.com"));
        assert!(is_allowed_external_host("foo.githubusercontent.com"));
        assert!(is_allowed_external_host("RAW.GitHubUserContent.com".to_ascii_lowercase().as_str()));
        assert!(!is_allowed_external_host("example.com"));
        assert!(!is_allowed_external_host("evil-githubusercontent.com"));
        assert!(!is_allowed_external_host("githubusercontent.com.evil.com"));
        assert!(!is_allowed_external_host("notgithub.com"));
        assert!(!is_allowed_external_host("1.1.1.1"));
    }

    #[test]
    fn test_sniff_audio_mime() {
        assert_eq!(sniff_audio_mime(b"ID3\x03\x00"), Some("audio/mpeg"));
        assert_eq!(sniff_audio_mime(&[0xFF, 0xFB, 0x90, 0x00]), Some("audio/mpeg"));
        assert_eq!(sniff_audio_mime(b"fLaC\x00\x00"), Some("audio/flac"));
        assert_eq!(sniff_audio_mime(b"OggS\x00\x02"), Some("audio/ogg"));
        assert_eq!(sniff_audio_mime(b"\x00\x00\x00\x18ftypM4A "), Some("audio/mp4"));
        assert_eq!(sniff_audio_mime(b"RIFF\x24\x00\x00\x00WAVE"), Some("audio/wav"));
        assert_eq!(sniff_audio_mime(b"unknown"), None);
    }
}
