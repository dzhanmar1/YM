use crate::audio_device;
use crate::auth;
use crate::db;
use crate::http;
use crate::library;
use crate::lyrics::{self, SyncedLyrics};
use crate::models::{
    AlbumDetailsDto, AppUpdateInfoDto, ArtistDetailsDto, ArtistDto, AuthStatus, CacheStatsDto,
    CachedTrackIdsDto, LandingDataDto, LikedTrackRefDto, PlayAudioParamsDto, PlaylistDto,
    RotorStationDto, SearchResultsDto, StreamInfoDto, TrackItemDto, YandexHistoryItemDto,
};
use crate::proxy;
use crate::rotor;
use futures_util::StreamExt;
use std::io::Write;
#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(desktop)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct SavedBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    is_maximized: bool,
}

#[cfg(desktop)]
static SAVED_MAIN_BOUNDS: parking_lot::Mutex<Option<SavedBounds>> = parking_lot::Mutex::new(None);
#[cfg(desktop)]
static MINI_ACTIVE: AtomicBool = AtomicBool::new(false);

#[cfg(any(desktop, test))]
fn is_valid_saved_bounds(x: i32, y: i32, width: u32, height: u32) -> bool {
    width >= 600 && height >= 400 && x > -16000 && y > -16000
}

#[cfg(any(desktop, test))]
fn clamp_rect_to_work_area(
    desired_x: i32,
    desired_y: i32,
    rect_w: i32,
    rect_h: i32,
    work_x: i32,
    work_y: i32,
    work_w: i32,
    work_h: i32,
    pad: i32,
) -> (i32, i32) {
    let min_x = work_x + pad;
    let min_y = work_y + pad;
    let max_x = (work_x + work_w - rect_w - pad).max(min_x);
    let max_y = (work_y + work_h - rect_h - pad).max(min_y);
    (desired_x.clamp(min_x, max_x), desired_y.clamp(min_y, max_y))
}

fn format_bytes_ru(bytes: u64) -> String {
    if bytes >= 1024 * 1024 * 1024 {
        format!("{:.2} ГБ", bytes as f64 / (1024.0 * 1024.0 * 1024.0))
    } else if bytes >= 1024 * 1024 {
        format!("{:.1} МБ", bytes as f64 / (1024.0 * 1024.0))
    } else if bytes >= 1024 {
        format!("{} КБ", bytes / 1024)
    } else {
        format!("{} байт", bytes)
    }
}

// ==================== AUTH ====================

#[tauri::command]
pub async fn cmd_login(token: String) -> Result<AuthStatus, String> {
    auth::login_with_token(&token)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_check_auth() -> Result<AuthStatus, String> {
    auth::check_auth().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn cmd_logout() -> Result<(), String> {
    auth::logout().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_extract_token_from_cookies(cookies: String) -> Result<String, String> {
    auth::extract_token_from_cookies(&cookies)
        .await
        .map_err(|e| e.to_string())
}

// ==================== STREAM & CACHE ====================

#[tauri::command]
pub fn cmd_get_stream_url(track_id: String, liked: Option<bool>) -> String {
    proxy::get_stream_url(&track_id, liked.unwrap_or(false))
}

#[tauri::command]
pub fn cmd_get_external_proxy_url(
    url: String,
    track_id: Option<String>,
    liked: Option<bool>,
) -> String {
    proxy::get_external_proxy_url(&url, track_id.as_deref(), liked.unwrap_or(false))
}

#[tauri::command]
pub async fn cmd_get_stream_info(track_id: String) -> Result<StreamInfoDto, String> {
    proxy::get_stream_info(&track_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn cmd_get_audio_output_device() -> Option<String> {
    audio_device::get_default_output_device()
}

#[tauri::command]
pub async fn cmd_get_cache_stats() -> Result<CacheStatsDto, String> {
    let (count, total_bytes, pinned_count, pinned_bytes) =
        db::get_cache_stats().map_err(|e| e.to_string())?;
    let (cache_mode, cache_limit_mb) = db::get_cache_settings();

    Ok(CacheStatsDto {
        count,
        total_bytes,
        formatted_size: format_bytes_ru(total_bytes),
        pinned_count,
        pinned_bytes,
        formatted_pinned_size: format_bytes_ru(pinned_bytes),
        cache_mode,
        cache_limit_mb,
    })
}

#[tauri::command]
pub async fn cmd_set_cache_settings(mode: String, limit_mb: u64) -> Result<CacheStatsDto, String> {
    db::set_cache_settings(&mode, limit_mb).map_err(|e| e.to_string())?;
    cmd_get_cache_stats().await
}

#[tauri::command]
pub async fn cmd_get_cached_track_ids() -> Result<CachedTrackIdsDto, String> {
    let (cached_ids, pinned_ids) = db::get_cached_track_ids().map_err(|e| e.to_string())?;
    Ok(CachedTrackIdsDto {
        cached_ids,
        pinned_ids,
    })
}

#[tauri::command]
pub async fn cmd_cache_track_manual(
    track_id: String,
    external_url: Option<String>,
) -> Result<(), String> {
    proxy::cache_track_manual(&track_id, external_url.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_remove_cached_track(track_id: String) -> Result<(), String> {
    db::remove_cached_track(&track_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_clear_cache(keep_pinned: Option<bool>) -> Result<(), String> {
    db::clear_track_cache(keep_pinned.unwrap_or(false)).map_err(|e| e.to_string())
}

// ==================== LYRICS ====================

#[tauri::command]
pub async fn cmd_get_lyrics(track_id: String) -> Result<SyncedLyrics, String> {
    let token = auth::get_token().ok_or_else(|| "Не авторизован".to_string())?;
    let client = http::get_http_client();

    // 1. Primary source: LRCLIB open database for millisecond-synced karaoke lyrics
    let track_info_url = format!("https://api.music.yandex.net/tracks/{}", track_id);
    if let Ok(track_resp) = client
        .get(&track_info_url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await
    {
        if track_resp.status().is_success() {
            if let Ok(json) = track_resp.json::<serde_json::Value>().await {
                if let Some(track) = json.get("result").and_then(|r| r.as_array()).and_then(|a| a.first()) {
                    let title = track["title"].as_str().unwrap_or("");
                    let artist = track["artists"]
                        .as_array()
                        .and_then(|a| a.first())
                        .and_then(|art| art["name"].as_str())
                        .unwrap_or("");
                    let duration_sec = track["durationMs"].as_u64().map(|ms| ms / 1000).unwrap_or(0);

                    if !title.is_empty() && !artist.is_empty() {
                        let clean_title = title.split('(').next().unwrap_or(title).trim();
                        let enc_title: String = url::form_urlencoded::byte_serialize(clean_title.as_bytes()).collect();
                        let enc_artist: String = url::form_urlencoded::byte_serialize(artist.as_bytes()).collect();

                        let mut lrclib_url = format!(
                            "https://lrclib.net/api/get?track_name={}&artist_name={}",
                            enc_title, enc_artist
                        );
                        if duration_sec > 0 {
                            lrclib_url.push_str(&format!("&duration={}", duration_sec));
                        }

                        if let Ok(lrc_resp) = client
                            .get(&lrclib_url)
                            .header("User-Agent", "YMDesktop/0.2.0 (https://github.com/dzhanmar1/YM)")
                            .send()
                            .await
                        {
                            if lrc_resp.status().is_success() {
                                if let Ok(lrc_json) = lrc_resp.json::<serde_json::Value>().await {
                                    if let Some(synced) = lrc_json["syncedLyrics"].as_str() {
                                        if !synced.trim().is_empty() {
                                            return Ok(lyrics::parse_lrc(synced));
                                        }
                                    }
                                    if let Some(plain) = lrc_json["plainLyrics"].as_str() {
                                        if !plain.trim().is_empty() {
                                            return Ok(lyrics::parse_lrc(plain));
                                        }
                                    }
                                }
                            }
                        }

                        let search_url = format!(
                            "https://lrclib.net/api/search?track_name={}&artist_name={}",
                            enc_title, enc_artist
                        );
                        if let Ok(search_resp) = client
                            .get(&search_url)
                            .header("User-Agent", "YMDesktop/0.2.0 (https://github.com/dzhanmar1/YM)")
                            .send()
                            .await
                        {
                            if search_resp.status().is_success() {
                                if let Ok(search_arr) = search_resp.json::<Vec<serde_json::Value>>().await {
                                    if let Some(synced) = search_arr.iter().find_map(|item| {
                                        item["syncedLyrics"].as_str().filter(|s| !s.trim().is_empty())
                                    }) {
                                        return Ok(lyrics::parse_lrc(synced));
                                    }
                                    if let Some(plain) = search_arr.iter().find_map(|item| {
                                        item["plainLyrics"].as_str().filter(|s| !s.trim().is_empty())
                                    }) {
                                        return Ok(lyrics::parse_lrc(plain));
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 3. Fallback: try /supplement for plain lyrics from Yandex
    let supp_url = format!("https://api.music.yandex.net/tracks/{}/supplement", track_id);
    if let Ok(supp_resp) = client
        .get(&supp_url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await
    {
        if supp_resp.status().is_success() {
            if let Ok(supp_json) = supp_resp.json::<serde_json::Value>().await {
                if let Some(lyrics_val) = supp_json.get("result").and_then(|r| r.get("lyrics")) {
                    if let Some(dl) = lyrics_val["downloadUrl"].as_str() {
                        if let Ok(parsed) = lyrics::fetch_and_parse_lyrics(client, dl).await {
                            if !parsed.lines.is_empty() {
                                return Ok(parsed);
                            }
                        }
                    }
                    let full_text = lyrics_val["fullLyrics"]
                        .as_str()
                        .or_else(|| lyrics_val["lyrics"].as_str())
                        .unwrap_or_default();
                    if !full_text.trim().is_empty() {
                        return Ok(lyrics::parse_lrc(full_text));
                    }
                }
            }
        }
    }

    Ok(SyncedLyrics {
        is_synced: false,
        lines: Vec::new(),
        raw_text: String::new(),
    })
}

// ==================== ROTOR («МОЯ ВОЛНА») ====================

#[tauri::command]
pub async fn cmd_start_my_wave() -> Result<RotorStationDto, String> {
    rotor::start_my_wave().await.map_err(|e| e.to_string())
}

#[derive(serde::Deserialize)]
pub struct CustomWaveOptions {
    pub activity: Option<String>,
    pub mood: Option<String>,
    pub character: Option<String>,
    pub language: Option<String>,
}

#[tauri::command]
pub async fn cmd_start_custom_wave(
    options: CustomWaveOptions,
) -> Result<RotorStationDto, String> {
    let mut station_id = "user:onyourwave".to_string();
    if let Some(ref act) = options.activity {
        station_id = format!("activity:{}", act);
    }

    rotor::start_custom_wave(&station_id, options.character, options.mood, options.language)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_station_tracks(
    station_id: String,
    last_track_id: Option<String>,
    radio_session_id: Option<String>,
    queue: Option<Vec<String>>,
) -> Result<RotorStationDto, String> {
    rotor::get_station_tracks(&station_id, last_track_id, radio_session_id, queue)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_rotor_session_tracks(
    radio_session_id: String,
    queue: Vec<String>,
    station_id: Option<String>,
) -> Result<RotorStationDto, String> {
    rotor::get_session_tracks(
        &radio_session_id,
        &queue,
        station_id.as_deref().unwrap_or("user:onyourwave"),
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_send_rotor_feedback(
    station_id: String,
    batch_id: String,
    track_id: String,
    album_id: Option<String>,
    feedback_type: String,
    total_played_seconds: Option<f64>,
    radio_session_id: Option<String>,
) -> Result<(), String> {
    rotor::send_rotor_feedback(
        &station_id,
        &batch_id,
        &track_id,
        album_id.as_deref(),
        &feedback_type,
        total_played_seconds,
        radio_session_id.as_deref(),
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_report_play_audio(params: PlayAudioParamsDto) -> Result<(), String> {
    library::report_play_audio(&params)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_yandex_history() -> Result<Vec<YandexHistoryItemDto>, String> {
    library::get_yandex_history()
        .await
        .map_err(|e| e.to_string())
}

// ==================== LIBRARY, ARTISTS, ALBUMS & SEARCH ====================

#[tauri::command]
pub async fn cmd_get_liked_track_ids() -> Result<Vec<LikedTrackRefDto>, String> {
    library::get_liked_track_ids()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_tracks_by_ids(ids: Vec<String>) -> Result<Vec<TrackItemDto>, String> {
    library::get_tracks_by_ids(&ids)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_liked_tracks() -> Result<Vec<TrackItemDto>, String> {
    library::get_liked_tracks().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_like_track(track_id: String) -> Result<(), String> {
    library::like_track(&track_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_unlike_track(track_id: String) -> Result<(), String> {
    library::unlike_track(&track_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_liked_artists() -> Result<Vec<ArtistDto>, String> {
    library::get_liked_artists()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_similar_tracks(track_id: String) -> Result<Vec<TrackItemDto>, String> {
    library::get_similar_tracks(&track_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_liked_album_ids() -> Result<Vec<String>, String> {
    library::get_liked_album_ids().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_like_album(album_id: String) -> Result<(), String> {
    library::like_album(&album_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_unlike_album(album_id: String) -> Result<(), String> {
    library::unlike_album(&album_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_landing() -> Result<LandingDataDto, String> {
    library::get_landing().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_user_playlists() -> Result<Vec<PlaylistDto>, String> {
    library::get_user_playlists().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_playlist_tracks(
    kind: u64,
    owner: Option<String>,
) -> Result<Vec<TrackItemDto>, String> {
    if let Some(owner_name) = owner {
        library::get_playlist_tracks_by_owner(&owner_name, kind)
            .await
            .map_err(|e| e.to_string())
    } else {
        library::get_playlist_tracks(kind).await.map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub async fn cmd_get_artist(artist_id: String) -> Result<ArtistDetailsDto, String> {
    library::get_artist_details(&artist_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_album(album_id: String) -> Result<AlbumDetailsDto, String> {
    library::get_album_details(&album_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_start_entity_wave(
    entity_type: String,
    entity_id: String,
) -> Result<RotorStationDto, String> {
    rotor::start_entity_wave(&entity_type, &entity_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_search(query: String) -> Result<SearchResultsDto, String> {
    library::search_music(&query).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_suggestions(query: String) -> Result<Vec<String>, String> {
    library::get_suggestions(&query).await.map_err(|e| e.to_string())
}

// ==================== AUDIO QUALITY & EQUALIZER ====================

#[tauri::command]
pub async fn cmd_set_audio_quality(quality: String) -> Result<(), String> {
    db::set_setting("audio_quality", &quality).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_audio_quality() -> Result<String, String> {
    let q = db::get_setting("audio_quality")
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| "hq_320".to_string());
    Ok(q)
}

#[tauri::command]
pub async fn cmd_save_equalizer(settings_json: String) -> Result<(), String> {
    db::set_setting("equalizer_settings", &settings_json).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_load_equalizer() -> Result<Option<String>, String> {
    db::get_setting("equalizer_settings").map_err(|e| e.to_string())
}

// ==================== APP UPDATES (GITHUB RELEASES FALLBACK) ====================

pub fn is_newer_semver(current: &str, latest: &str) -> bool {
    let parse_parts = |v: &str| -> Vec<u64> {
        v.trim()
            .trim_start_matches(['v', 'V'])
            .split(['-', '+'])
            .next()
            .unwrap_or("")
            .split('.')
            .filter_map(|p| p.parse::<u64>().ok())
            .collect()
    };

    let cur = parse_parts(current);
    let lat = parse_parts(latest);
    let max_len = cur.len().max(lat.len());

    for i in 0..max_len {
        let c = *cur.get(i).unwrap_or(&0);
        let l = *lat.get(i).unwrap_or(&0);
        if l > c {
            return true;
        }
        if l < c {
            return false;
        }
    }
    false
}

#[tauri::command]
pub async fn cmd_check_github_release() -> Result<AppUpdateInfoDto, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let client = http::get_http_client();

    let resp = client
        .get("https://api.github.com/repos/dzhanmar1/YM/releases/latest")
        .header("User-Agent", format!("YM-Desktop/{}", current_version))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Ошибка сети при проверке обновлений: {}", e))?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(AppUpdateInfoDto {
            current_version: current_version.clone(),
            latest_version: current_version,
            has_update: false,
            release_notes: "Опубликованных релизов пока нет.".to_string(),
            published_at: None,
            download_url: None,
            html_url: Some("https://github.com/dzhanmar1/YM/releases".to_string()),
            asset_name: None,
            source: "github".to_string(),
        });
    }

    if !resp.status().is_success() {
        return Err(format!("GitHub API вернул статус {}", resp.status()));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Ошибка чтения ответа GitHub: {}", e))?;

    let tag_name = json["tag_name"]
        .as_str()
        .unwrap_or(&current_version)
        .trim_start_matches(['v', 'V'])
        .to_string();

    let has_update = is_newer_semver(&current_version, &tag_name);
    let release_notes = json["body"].as_str().unwrap_or("").to_string();
    let published_at = json["published_at"].as_str().map(|s| s.to_string());
    let html_url = json["html_url"].as_str().map(|s| s.to_string());

    let preferred_exts: &[&str] = if cfg!(target_os = "windows") {
        &[".msi", "-setup.exe", ".exe"]
    } else if cfg!(target_os = "macos") {
        &[".dmg", ".app.tar.gz"]
    } else if cfg!(target_os = "android") {
        &[".apk"]
    } else {
        &[".AppImage", ".deb"]
    };

    let mut chosen_url: Option<String> = None;
    let mut chosen_name: Option<String> = None;

    if let Some(assets) = json["assets"].as_array() {
        'outer: for ext in preferred_exts {
            for asset in assets {
                if let (Some(name), Some(dl)) = (
                    asset["name"].as_str(),
                    asset["browser_download_url"].as_str(),
                ) {
                    if name.to_lowercase().ends_with(&ext.to_lowercase()) {
                        chosen_name = Some(name.to_string());
                        chosen_url = Some(dl.to_string());
                        break 'outer;
                    }
                }
            }
        }
    }

    Ok(AppUpdateInfoDto {
        current_version,
        latest_version: tag_name,
        has_update,
        release_notes,
        published_at,
        download_url: chosen_url,
        html_url,
        asset_name: chosen_name,
        source: "github".to_string(),
    })
}

#[tauri::command]
pub async fn cmd_download_release_asset(
    app: AppHandle,
    url: String,
    asset_name: String,
) -> Result<String, String> {
    let safe_name = std::path::Path::new(&asset_name)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Некорректное имя файла обновления".to_string())?;

    let dest_path = std::env::temp_dir().join(safe_name);
    let tmp_path = dest_path.with_extension("download");

    let client = http::get_stream_client();
    let resp = client
        .get(&url)
        .header("User-Agent", "YM-Desktop-Updater")
        .send()
        .await
        .map_err(|e| format!("Ошибка загрузки обновления: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Сервер вернул статус {}", resp.status()));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file = std::fs::File::create(&tmp_path)
        .map_err(|e| format!("Не удалось создать временный файл: {}", e))?;

    let mut downloaded: u64 = 0;
    let mut stream = resp.bytes_stream();
    let mut last_percent: u64 = 0;

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("Ошибка потока загрузки: {}", e))?;
        file.write_all(&chunk)
            .map_err(|e| format!("Ошибка записи на диск: {}", e))?;
        downloaded += chunk.len() as u64;

        let percent = if total_bytes > 0 {
            (downloaded * 100 / total_bytes).min(100)
        } else {
            0
        };

        if percent != last_percent || downloaded == total_bytes {
            last_percent = percent;
            let _ = app.emit(
                "update-download-progress",
                serde_json::json!({
                    "downloaded": downloaded,
                    "total": total_bytes,
                    "percent": percent,
                }),
            );
        }
    }

    drop(file);
    std::fs::rename(&tmp_path, &dest_path)
        .map_err(|e| format!("Ошибка сохранения установщика: {}", e))?;

    Ok(dest_path.to_string_lossy().to_string())
}

// ==================== WINDOW MANAGEMENT (SINGLE-WINDOW MINI MODE) ====================

pub fn show_mini_window_nonblocking(app: &AppHandle, width: Option<f64>, height: Option<f64>) {
    #[cfg(desktop)]
    {
        let app_handle = app.clone();
        let emit_handle = app.clone();
        let w = width.unwrap_or(408.0).clamp(300.0, 520.0);
        let h = height.unwrap_or(164.0).clamp(54.0, 560.0);

        let _ = app.run_on_main_thread(move || {
            if let Some(main_win) = app_handle.get_webview_window("main") {
                let was_mini = MINI_ACTIVE.swap(true, Ordering::SeqCst);

                if !was_mini {
                    let was_minimized = main_win.is_minimized().unwrap_or(false);
                    if was_minimized {
                        let _ = main_win.unminimize();
                    }
                    let is_maximized = main_win.is_maximized().unwrap_or(false);
                    let bounds = match (main_win.outer_position(), main_win.outer_size()) {
                        (Ok(pos), Ok(size))
                            if !was_minimized
                                && is_valid_saved_bounds(pos.x, pos.y, size.width, size.height) =>
                        {
                            SavedBounds {
                                x: pos.x,
                                y: pos.y,
                                width: size.width,
                                height: size.height,
                                is_maximized,
                            }
                        }
                        _ => SavedBounds {
                            x: 0,
                            y: 0,
                            width: 0,
                            height: 0,
                            is_maximized,
                        },
                    };
                    *SAVED_MAIN_BOUNDS.lock() = Some(bounds);

                    if is_maximized {
                        let _ = main_win.unmaximize();
                    }
                }

                let _ = main_win.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize {
                    width: 300.0,
                    height: 54.0,
                })));
                let _ = main_win.set_resizable(false);
                let _ = main_win.set_always_on_top(true);
                let _ = main_win.set_size(tauri::Size::Logical(tauri::LogicalSize {
                    width: w,
                    height: h,
                }));

                // Place neatly near bottom-right of current monitor (clamped inside work area)
                let mon_opt = main_win
                    .current_monitor()
                    .ok()
                    .flatten()
                    .or_else(|| main_win.primary_monitor().ok().flatten());
                if let Some(monitor) = mon_opt {
                    let work = monitor.work_area();
                    let scale = monitor.scale_factor().max(0.5);
                    let phys_w = (w * scale).round() as i32;
                    let phys_h = (h * scale).round() as i32;
                    let margin = (18.0 * scale).round() as i32;
                    let pad = (8.0 * scale).round() as i32;

                    let desired_x = work.position.x + work.size.width as i32 - phys_w - margin;
                    let desired_y = work.position.y + work.size.height as i32 - phys_h - margin;
                    let (target_x, target_y) = clamp_rect_to_work_area(
                        desired_x,
                        desired_y,
                        phys_w,
                        phys_h,
                        work.position.x,
                        work.position.y,
                        work.size.width as i32,
                        work.size.height as i32,
                        pad,
                    );

                    let _ = main_win.set_position(tauri::Position::Physical(
                        tauri::PhysicalPosition {
                            x: target_x,
                            y: target_y,
                        },
                    ));
                }

                let _ = main_win.unminimize();
                let _ = main_win.show();
                let _ = main_win.set_focus();
            }

            // Emit outside Win32 sizing/focus calls via async runtime to guarantee zero re-entrancy
            tauri::async_runtime::spawn(async move {
                if let Some(main_win) = emit_handle.get_webview_window("main") {
                    let _ = main_win.emit("mini-mode-changed", true);
                }
            });
        });
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, width, height);
    }
}

pub fn restore_main_window_nonblocking(app: &AppHandle) {
    #[cfg(desktop)]
    {
        let app_handle = app.clone();
        let emit_handle = app.clone();

        let _ = app.run_on_main_thread(move || {
            let was_mini = MINI_ACTIVE.swap(false, Ordering::SeqCst);

            if let Some(main_win) = app_handle.get_webview_window("main") {
                let mut should_maximize = false;

                if was_mini {
                    let _ = main_win.set_always_on_top(false);
                    let _ = main_win.set_resizable(true);
                    let _ = main_win.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize {
                        width: 900.0,
                        height: 600.0,
                    })));

                    let saved = SAVED_MAIN_BOUNDS.lock().take();
                    match saved {
                        Some(bounds) if bounds.is_maximized => {
                            let _ = main_win.set_size(tauri::Size::Logical(tauri::LogicalSize {
                                width: 1200.0,
                                height: 780.0,
                            }));
                            if is_valid_saved_bounds(bounds.x, bounds.y, bounds.width, bounds.height)
                            {
                                let _ = main_win.set_position(tauri::Position::Physical(
                                    tauri::PhysicalPosition {
                                        x: bounds.x + 80,
                                        y: bounds.y + 80,
                                    },
                                ));
                            } else {
                                let _ = main_win.center();
                            }
                            should_maximize = true;
                        }
                        Some(bounds)
                            if is_valid_saved_bounds(
                                bounds.x,
                                bounds.y,
                                bounds.width,
                                bounds.height,
                            ) =>
                        {
                            let _ = main_win.set_size(tauri::Size::Physical(tauri::PhysicalSize {
                                width: bounds.width,
                                height: bounds.height,
                            }));
                            let _ = main_win.set_position(tauri::Position::Physical(
                                tauri::PhysicalPosition {
                                    x: bounds.x,
                                    y: bounds.y,
                                },
                            ));
                        }
                        _ => {
                            let _ = main_win.set_size(tauri::Size::Logical(tauri::LogicalSize {
                                width: 1200.0,
                                height: 780.0,
                            }));
                            let _ = main_win.center();
                        }
                    }
                }

                let _ = main_win.unminimize();
                let _ = main_win.show();
                if should_maximize {
                    let _ = main_win.maximize();
                }
                let _ = main_win.set_focus();
            }

            // Emit outside Win32 calls via async runtime so UI swaps cleanly after bounds are restored
            tauri::async_runtime::spawn(async move {
                if let Some(main_win) = emit_handle.get_webview_window("main") {
                    let _ = main_win.emit("mini-mode-changed", false);
                }
            });
        });
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
    }
}

pub fn toggle_mini_window_nonblocking(app: &AppHandle) {
    #[cfg(desktop)]
    {
        if MINI_ACTIVE.load(Ordering::SeqCst) {
            restore_main_window_nonblocking(app);
        } else {
            show_mini_window_nonblocking(app, None, None);
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
    }
}

#[tauri::command]
pub async fn cmd_show_mini_player(
    app: AppHandle,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<(), String> {
    show_mini_window_nonblocking(&app, width, height);
    Ok(())
}

#[tauri::command]
pub async fn cmd_hide_mini_player(app: AppHandle) -> Result<(), String> {
    restore_main_window_nonblocking(&app);
    Ok(())
}

#[tauri::command]
pub async fn cmd_mini_action(
    app: AppHandle,
    action: String,
    payload: Option<String>,
) -> Result<(), String> {
    let event_payload = serde_json::json!({ "action": action, "payload": payload });
    #[cfg(desktop)]
    {
        if let Some(main_win) = app.get_webview_window("main") {
            let _ = main_win.emit("mini-action", &event_payload);
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = app.emit("mini-action", &event_payload);
    }
    Ok(())
}

#[tauri::command]
pub async fn cmd_emit_player_state(app: AppHandle, state_json: String) -> Result<(), String> {
    // No-op in single-window mini mode (MiniPlayerView reads Zustand stores directly with 0ms latency)
    let _ = (app, state_json);
    Ok(())
}

#[tauri::command]
pub async fn cmd_emit_player_time(
    app: AppHandle,
    current_time: f64,
    active_line_index: i32,
) -> Result<(), String> {
    // No-op in single-window mini mode
    let _ = (app, current_time, active_line_index);
    Ok(())
}

#[tauri::command]
pub async fn cmd_resize_mini(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let app_handle = app.clone();
        let w = width.clamp(300.0, 520.0);
        let h = height.clamp(54.0, 560.0);
        let _ = app.run_on_main_thread(move || {
            if !MINI_ACTIVE.load(Ordering::SeqCst) {
                return;
            }
            if let Some(win) = app_handle.get_webview_window("main") {
                let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize {
                    width: w,
                    height: h,
                }));
            }
        });
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, width, height);
    }
    Ok(())
}

#[tauri::command]
pub async fn cmd_resize_mini_anchored(
    app: AppHandle,
    width: f64,
    height: f64,
) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let app_handle = app.clone();
        let w = width.clamp(300.0, 520.0);
        let h = height.clamp(54.0, 560.0);
        let _ = app.run_on_main_thread(move || {
            if !MINI_ACTIVE.load(Ordering::SeqCst) {
                return;
            }
            if let Some(win) = app_handle.get_webview_window("main") {
                let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
                let new_phys_w = (w * scale).round() as i32;
                let new_phys_h = (h * scale).round() as i32;

                if let (Ok(curr_pos), Ok(curr_size)) = (win.outer_position(), win.outer_size()) {
                    let anchor_right = curr_pos.x + curr_size.width as i32;
                    let anchor_bottom = curr_pos.y + curr_size.height as i32;
                    let mut new_x = anchor_right - new_phys_w;
                    let mut new_y = anchor_bottom - new_phys_h;

                    if let Some(monitor) = win
                        .current_monitor()
                        .ok()
                        .flatten()
                        .or_else(|| win.primary_monitor().ok().flatten())
                    {
                        let work = monitor.work_area();
                        let pad = (8.0 * scale).round() as i32;
                        (new_x, new_y) = clamp_rect_to_work_area(
                            new_x,
                            new_y,
                            new_phys_w,
                            new_phys_h,
                            work.position.x,
                            work.position.y,
                            work.size.width as i32,
                            work.size.height as i32,
                            pad,
                        );
                    }

                    let is_growing = new_phys_h > curr_size.height as i32
                        || new_phys_w > curr_size.width as i32;
                    if is_growing {
                        let _ = win.set_position(tauri::Position::Physical(
                            tauri::PhysicalPosition { x: new_x, y: new_y },
                        ));
                        let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize {
                            width: w,
                            height: h,
                        }));
                    } else {
                        let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize {
                            width: w,
                            height: h,
                        }));
                        let _ = win.set_position(tauri::Position::Physical(
                            tauri::PhysicalPosition { x: new_x, y: new_y },
                        ));
                    }
                } else {
                    let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize {
                        width: w,
                        height: h,
                    }));
                }
            }
        });
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, width, height);
    }
    Ok(())
}

#[tauri::command]
pub async fn cmd_restore_main(app: AppHandle) -> Result<(), String> {
    restore_main_window_nonblocking(&app);
    Ok(())
}

#[tauri::command]
pub async fn cmd_update_tray_tooltip(app: AppHandle, tooltip: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let app_handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(tray) = app_handle.tray_by_id("main_tray") {
                let _ = tray.set_tooltip(Some(tooltip));
            }
        });
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, tooltip);
    }
    Ok(())
}

// ==================== DISCORD RICH PRESENCE ====================

#[tauri::command]
pub fn cmd_discord_rpc_update(
    client_id: String,
    title: String,
    artist: String,
    album: String,
    cover_url: String,
    is_playing: bool,
    position_sec: f64,
    duration_sec: f64,
) -> Result<(), String> {
    crate::discord_rpc::update_presence(
        client_id,
        title,
        artist,
        album,
        cover_url,
        is_playing,
        position_sec,
        duration_sec,
    );
    Ok(())
}

#[tauri::command]
pub fn cmd_discord_rpc_clear() -> Result<(), String> {
    crate::discord_rpc::clear_presence();
    Ok(())
}

// ==================== MUSICBRAINZ & WIKIPEDIA ENRICHMENT ====================

static MB_ARTIST_CACHE: std::sync::LazyLock<
    parking_lot::Mutex<std::collections::HashMap<String, crate::models::ExternalArtistMetaDto>>,
> = std::sync::LazyLock::new(|| parking_lot::Mutex::new(std::collections::HashMap::new()));

static MB_ALBUM_CACHE: std::sync::LazyLock<
    parking_lot::Mutex<std::collections::HashMap<String, crate::models::ExternalAlbumMetaDto>>,
> = std::sync::LazyLock::new(|| parking_lot::Mutex::new(std::collections::HashMap::new()));

static MB_RATE_LIMIT: std::sync::LazyLock<tokio::sync::Mutex<std::time::Instant>> =
    std::sync::LazyLock::new(|| {
        tokio::sync::Mutex::new(
            std::time::Instant::now() - std::time::Duration::from_secs(2),
        )
    });

async fn throttle_musicbrainz() {
    let mut last = MB_RATE_LIMIT.lock().await;
    let elapsed = last.elapsed();
    let min_gap = std::time::Duration::from_millis(1100);
    if elapsed < min_gap {
        tokio::time::sleep(min_gap - elapsed).await;
    }
    *last = std::time::Instant::now();
}

#[tauri::command]
pub async fn cmd_get_artist_meta(name: String) -> Result<crate::models::ExternalArtistMetaDto, String> {
    let clean = name.trim().to_string();
    if clean.is_empty() {
        return Ok(crate::models::ExternalArtistMetaDto {
            found: false,
            artist_type: None,
            country: None,
            area: None,
            begin_year: None,
            end_year: None,
            ended: false,
            tags: Vec::new(),
            summary: None,
            wikipedia_url: None,
        });
    }

    let cache_key = clean.to_lowercase();
    if let Some(cached) = MB_ARTIST_CACHE.lock().get(&cache_key).cloned() {
        return Ok(cached);
    }

    let empty = crate::models::ExternalArtistMetaDto {
        found: false,
        artist_type: None,
        country: None,
        area: None,
        begin_year: None,
        end_year: None,
        ended: false,
        tags: Vec::new(),
        summary: None,
        wikipedia_url: None,
    };

    let client = http::get_http_client();
    let ua = format!("YMDesktop/{} (https://github.com/dzhanmar1/YM)", env!("CARGO_PKG_VERSION"));

    throttle_musicbrainz().await;
    let query = format!("artist:\"{}\"", clean.replace('"', ""));
    let search_url = format!(
        "https://musicbrainz.org/ws/2/artist?query={}&limit=3&fmt=json",
        url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>()
    );

    let resp = match client.get(&search_url).header("User-Agent", &ua).send().await {
        Ok(r) if r.status().is_success() => r,
        _ => return Ok(empty),
    };
    let json: serde_json::Value = match resp.json().await {
        Ok(j) => j,
        Err(_) => return Ok(empty),
    };

    let artists = match json["artists"].as_array() {
        Some(a) if !a.is_empty() => a,
        _ => return Ok(empty),
    };

    let best = artists.iter().find(|a| {
        let score = a["score"].as_u64().unwrap_or(0);
        let a_name = a["name"].as_str().unwrap_or("").to_lowercase();
        score >= 88 || a_name == cache_key
    });

    let Some(best_artist) = best else {
        MB_ARTIST_CACHE.lock().insert(cache_key, empty.clone());
        return Ok(empty);
    };

    let mbid = best_artist["id"].as_str().unwrap_or("");
    let artist_type = best_artist["type"].as_str().map(|s| s.to_string());
    let country = best_artist["country"].as_str().map(|s| s.to_string());
    let area = best_artist["area"]["name"].as_str().map(|s| s.to_string());
    let begin_year = best_artist["life-span"]["begin"]
        .as_str()
        .and_then(|s| s.split('-').next())
        .map(|s| s.to_string());
    let end_year = best_artist["life-span"]["end"]
        .as_str()
        .and_then(|s| s.split('-').next())
        .map(|s| s.to_string());
    let ended = best_artist["life-span"]["ended"].as_bool().unwrap_or(false);

    let mut tags: Vec<String> = best_artist["tags"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|t| t["name"].as_str().map(|s| s.to_string()))
                .take(5)
                .collect()
        })
        .unwrap_or_default();

    let mut wikipedia_url: Option<String> = None;
    let mut wiki_lang: Option<String> = None;
    let mut wiki_title: Option<String> = None;

    if !mbid.is_empty() {
        throttle_musicbrainz().await;
        let detail_url = format!(
            "https://musicbrainz.org/ws/2/artist/{}?inc=url-rels+tags&fmt=json",
            mbid
        );
        if let Ok(detail_resp) = client.get(&detail_url).header("User-Agent", &ua).send().await {
            if detail_resp.status().is_success() {
                if let Ok(detail_json) = detail_resp.json::<serde_json::Value>().await {
                    if tags.is_empty() {
                        if let Some(arr) = detail_json["tags"].as_array() {
                            let mut sorted: Vec<(&str, i64)> = arr
                                .iter()
                                .filter_map(|t| Some((t["name"].as_str()?, t["count"].as_i64().unwrap_or(0))))
                                .collect();
                            sorted.sort_by(|a, b| b.1.cmp(&a.1));
                            tags = sorted.into_iter().take(5).map(|(n, _)| n.to_string()).collect();
                        }
                    }

                    if let Some(rels) = detail_json["relations"].as_array() {
                        let mut fallback_wiki: Option<(String, String, String)> = None;
                        for rel in rels {
                            if let Some(res_url) = rel["url"]["resource"].as_str() {
                                if res_url.contains("wikipedia.org/wiki/") {
                                    if let Ok(parsed_u) = url::Url::parse(res_url) {
                                        let host = parsed_u.host_str().unwrap_or("");
                                        let lang = host.split('.').next().unwrap_or("en").to_string();
                                        let title = parsed_u
                                            .path()
                                            .trim_start_matches("/wiki/")
                                            .to_string();
                                        if lang == "ru" {
                                            wikipedia_url = Some(res_url.to_string());
                                            wiki_lang = Some(lang);
                                            wiki_title = Some(title);
                                            break;
                                        } else if fallback_wiki.is_none() {
                                            fallback_wiki = Some((res_url.to_string(), lang, title));
                                        }
                                    }
                                }
                            }
                        }
                        if wikipedia_url.is_none() {
                            if let Some((u, l, t)) = fallback_wiki {
                                wikipedia_url = Some(u);
                                wiki_lang = Some(l);
                                wiki_title = Some(t);
                            }
                        }
                    }
                }
            }
        }
    }

    let mut summary: Option<String> = None;
    if let (Some(lang), Some(title)) = (wiki_lang, wiki_title) {
        let wiki_api = format!(
            "https://{}.wikipedia.org/api/rest_v1/page/summary/{}",
            lang, title
        );
        if let Ok(w_resp) = client.get(&wiki_api).header("User-Agent", &ua).send().await {
            if w_resp.status().is_success() {
                if let Ok(w_json) = w_resp.json::<serde_json::Value>().await {
                    if let Some(ext) = w_json["extract"].as_str() {
                        if !ext.trim().is_empty() {
                            summary = Some(ext.trim().to_string());
                        }
                    }
                }
            }
        }
    }

    let dto = crate::models::ExternalArtistMetaDto {
        found: true,
        artist_type,
        country,
        area,
        begin_year,
        end_year,
        ended,
        tags,
        summary,
        wikipedia_url,
    };
    MB_ARTIST_CACHE.lock().insert(cache_key, dto.clone());
    Ok(dto)
}

#[tauri::command]
pub async fn cmd_get_album_meta(
    title: String,
    artist: String,
) -> Result<crate::models::ExternalAlbumMetaDto, String> {
    let clean_title = title.trim().to_string();
    let clean_artist = artist.trim().to_string();
    let empty = crate::models::ExternalAlbumMetaDto {
        found: false,
        release_type: None,
        first_release_date: None,
        tags: Vec::new(),
        disambiguation: None,
    };

    if clean_title.is_empty() {
        return Ok(empty);
    }

    let cache_key = format!("{}::{}", clean_artist.to_lowercase(), clean_title.to_lowercase());
    if let Some(cached) = MB_ALBUM_CACHE.lock().get(&cache_key).cloned() {
        return Ok(cached);
    }

    let client = http::get_http_client();
    let ua = format!("YMDesktop/{} (https://github.com/dzhanmar1/YM)", env!("CARGO_PKG_VERSION"));

    throttle_musicbrainz().await;
    let query = if clean_artist.is_empty() {
        format!("releasegroup:\"{}\"", clean_title.replace('"', ""))
    } else {
        format!(
            "releasegroup:\"{}\" AND artist:\"{}\"",
            clean_title.replace('"', ""),
            clean_artist.replace('"', "")
        )
    };
    let search_url = format!(
        "https://musicbrainz.org/ws/2/release-group?query={}&limit=3&fmt=json",
        url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>()
    );

    let resp = match client.get(&search_url).header("User-Agent", &ua).send().await {
        Ok(r) if r.status().is_success() => r,
        _ => return Ok(empty),
    };
    let json: serde_json::Value = match resp.json().await {
        Ok(j) => j,
        Err(_) => return Ok(empty),
    };

    let groups = match json["release-groups"].as_array() {
        Some(g) if !g.is_empty() => g,
        _ => return Ok(empty),
    };

    let best = groups.iter().find(|g| g["score"].as_u64().unwrap_or(0) >= 82);
    let Some(rg) = best else {
        MB_ALBUM_CACHE.lock().insert(cache_key, empty.clone());
        return Ok(empty);
    };

    let release_type = rg["primary-type"].as_str().map(|s| s.to_string());
    let first_release_date = rg["first-release-date"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let disambiguation = rg["disambiguation"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let tags = rg["tags"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|t| t["name"].as_str().map(|s| s.to_string()))
                .take(5)
                .collect()
        })
        .unwrap_or_default();

    let dto = crate::models::ExternalAlbumMetaDto {
        found: true,
        release_type,
        first_release_date,
        tags,
        disambiguation,
    };
    MB_ALBUM_CACHE.lock().insert(cache_key, dto.clone());
    Ok(dto)
}

#[cfg(test)]
mod tests {
    use super::{clamp_rect_to_work_area, is_newer_semver, is_valid_saved_bounds};

    #[test]
    fn test_semver_comparison() {
        assert!(is_newer_semver("0.2.0", "0.2.1"));
        assert!(is_newer_semver("0.2.0", "v0.3.0"));
        assert!(is_newer_semver("0.2.0", "1.0.0"));
        assert!(!is_newer_semver("0.2.0", "0.2.0"));
        assert!(!is_newer_semver("0.2.1", "0.2.0"));
        assert!(!is_newer_semver("0.2.0", "0.2.0-beta.1"));
    }

    #[test]
    fn test_saved_bounds_validation() {
        assert!(is_valid_saved_bounds(100, 100, 1200, 780));
        // Secondary monitor to the left uses negative coordinates
        assert!(is_valid_saved_bounds(-1920, 40, 1280, 800));
        // Reject Windows minimized sentinel (-32000, -32000) and undersized rects
        assert!(!is_valid_saved_bounds(-32000, -32000, 160, 28));
        assert!(!is_valid_saved_bounds(100, 100, 408, 164));
    }

    #[test]
    fn test_clamp_rect_to_work_area_multi_monitor() {
        // Primary 1920x1040 work area (taskbar excluded)
        assert_eq!(
            clamp_rect_to_work_area(1600, 900, 408, 436, 0, 0, 1920, 1040, 8),
            (1504, 596)
        );
        // Left secondary monitor (-1920..0)
        assert_eq!(
            clamp_rect_to_work_area(-2000, -50, 408, 164, -1920, 0, 1920, 1040, 8),
            (-1912, 8)
        );
    }
}
