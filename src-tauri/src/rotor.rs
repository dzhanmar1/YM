use anyhow::{anyhow, Result};
use chrono::Utc;
use serde_json::json;

use crate::auth::get_token;
use crate::http::{get_http_client, send_with_retry};
use crate::models::{RotorStationDto, TrackItemDto};

const YM_ROTOR_CLIENT: &str = "YandexMusicAndroid/24023621";

fn map_language_value(language: &str) -> Option<&'static str> {
    match language.trim() {
        "english" | "not-russian" => Some("not-russian"),
        "instrumental" | "without-words" => Some("without-words"),
        "russian" => Some("russian"),
        _ => None,
    }
}

fn build_wave_seeds(
    station_id: &str,
    diversity: Option<&str>,
    mood_energy: Option<&str>,
    language: Option<&str>,
) -> Vec<String> {
    let base = if station_id.trim().is_empty() {
        "user:onyourwave"
    } else {
        station_id.trim()
    };
    let mut seeds = vec![base.to_string()];

    if let Some(mood) = mood_energy {
        let m = mood.trim();
        if !m.is_empty() && m != "all" {
            seeds.push(format!("moodEnergy:{}", m));
        }
    }

    if let Some(div) = diversity {
        let d = div.trim();
        if !d.is_empty() && d != "default" {
            seeds.push(format!("diversity:{}", d));
        }
    }

    if let Some(lang) = language {
        if let Some(mapped) = map_language_value(lang) {
            seeds.push(format!("language:{}", mapped));
        }
    }

    seeds
}

fn parse_rotor_sequence(result: &serde_json::Value) -> Vec<TrackItemDto> {
    let sequence = result["sequence"].as_array().cloned().unwrap_or_default();
    let mut tracks = Vec::with_capacity(sequence.len());
    for item in sequence {
        let track_val = item.get("track").unwrap_or(&item);
        if let Some(dto) = parse_track_dto(track_val) {
            tracks.push(dto);
        }
    }
    tracks
}

pub async fn start_rotor_session(station_id: &str, seeds: Vec<String>) -> Result<RotorStationDto> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let payload = json!({
        "seeds": seeds,
        "includeTracksInResponse": true,
        "includeWaveModel": true,
        "interactive": true
    });

    let token_clone = token.clone();
    let station_owned = station_id.to_string();

    send_with_retry(
        || {
            let t = token_clone.clone();
            let body = payload.clone();
            let sid_label = station_owned.clone();
            async move {
                let resp = client
                    .post("https://api.music.yandex.net/rotor/session/new")
                    .header("Authorization", format!("OAuth {}", t))
                    .header("X-Yandex-Music-Client", YM_ROTOR_CLIENT)
                    .json(&body)
                    .send()
                    .await
                    .map_err(|e| anyhow!("Сетевая ошибка создания сессии волны: {}", e))?;

                if !resp.status().is_success() {
                    return Err(anyhow!(
                        "Ошибка создания сессии волны: статус {}",
                        resp.status()
                    ));
                }

                let val: serde_json::Value = resp
                    .json()
                    .await
                    .map_err(|e| anyhow!("Ошибка декодирования ответа сессии волны: {}", e))?;
                let result = val
                    .get("result")
                    .ok_or_else(|| anyhow!("Пустой ответ сессии волны"))?;

                let radio_session_id = result["radioSessionId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string());
                let batch_id = result["batchId"].as_str().unwrap_or("").to_string();
                let tracks = parse_rotor_sequence(result);

                if tracks.is_empty() {
                    return Err(anyhow!("Сессия волны не вернула треков"));
                }

                Ok(RotorStationDto {
                    station_id: sid_label,
                    batch_id,
                    radio_session_id,
                    tracks,
                })
            }
        },
        2,
    )
    .await
}

pub async fn get_session_tracks(
    radio_session_id: &str,
    queue: &[String],
    station_id: &str,
) -> Result<RotorStationDto> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let encoded_sid: String =
        url::form_urlencoded::byte_serialize(radio_session_id.as_bytes()).collect();
    let url = format!(
        "https://api.music.yandex.net/rotor/session/{}/tracks",
        encoded_sid
    );
    let payload = json!({ "queue": queue });

    let token_clone = token.clone();
    let sid_owned = radio_session_id.to_string();
    let station_owned = if station_id.is_empty() {
        "user:onyourwave".to_string()
    } else {
        station_id.to_string()
    };

    let session_res = send_with_retry(
        || {
            let u = url.clone();
            let t = token_clone.clone();
            let body = payload.clone();
            let sid = sid_owned.clone();
            let st = station_owned.clone();
            async move {
                let resp = client
                    .post(&u)
                    .header("Authorization", format!("OAuth {}", t))
                    .header("X-Yandex-Music-Client", YM_ROTOR_CLIENT)
                    .json(&body)
                    .send()
                    .await
                    .map_err(|e| anyhow!("Сетевая ошибка догрузки сессии волны: {}", e))?;

                if !resp.status().is_success() {
                    return Err(anyhow!(
                        "Ошибка догрузки сессии волны: статус {}",
                        resp.status()
                    ));
                }

                let val: serde_json::Value = resp
                    .json()
                    .await
                    .map_err(|e| anyhow!("Ошибка декодирования треков сессии волны: {}", e))?;
                let result = val
                    .get("result")
                    .ok_or_else(|| anyhow!("Пустой ответ треков сессии волны"))?;

                let next_sid = result["radioSessionId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or(sid);
                let batch_id = result["batchId"].as_str().unwrap_or("").to_string();
                let tracks = parse_rotor_sequence(result);

                if tracks.is_empty() {
                    return Err(anyhow!("Сессия волны вернула пустой список треков"));
                }

                Ok(RotorStationDto {
                    station_id: st,
                    batch_id,
                    radio_session_id: Some(next_sid),
                    tracks,
                })
            }
        },
        2,
    )
    .await;

    match session_res {
        Ok(dto) => Ok(dto),
        Err(session_err) => {
            let fallback_cursor = queue.last().cloned();
            get_station_tracks_legacy(&station_owned, fallback_cursor)
                .await
                .map_err(|_| session_err)
        }
    }
}

pub async fn start_my_wave() -> Result<RotorStationDto> {
    match start_rotor_session("user:onyourwave", vec!["user:onyourwave".to_string()]).await {
        Ok(dto) => Ok(dto),
        Err(_) => get_station_tracks_legacy("user:onyourwave", None).await,
    }
}

pub async fn start_entity_wave(entity_type: &str, entity_id: &str) -> Result<RotorStationDto> {
    let station_id = format!("{}:{}", entity_type, entity_id);
    match start_rotor_session(&station_id, vec![station_id.clone()]).await {
        Ok(dto) => Ok(dto),
        Err(_) => get_station_tracks_legacy(&station_id, None).await,
    }
}

pub async fn set_station_settings(
    station_id: &str,
    diversity: &str,
    mood_energy: &str,
    language: &str,
) -> Result<()> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!(
        "https://api.music.yandex.net/rotor/station/{}/settings3",
        station_id
    );
    let payload = json!({
        "moodEnergy": mood_energy,
        "diversity": diversity,
        "language": language,
        "type": "rotor"
    });

    let resp = client
        .post(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", YM_ROTOR_CLIENT)
        .json(&payload)
        .send()
        .await?;

    if resp.status().is_success() {
        Ok(())
    } else {
        Err(anyhow!(
            "Ошибка сохранения настроек волны: статус {}",
            resp.status()
        ))
    }
}

pub async fn start_custom_wave(
    station_id: &str,
    diversity: Option<String>,
    mood_energy: Option<String>,
    language: Option<String>,
) -> Result<RotorStationDto> {
    let seeds = build_wave_seeds(
        station_id,
        diversity.as_deref(),
        mood_energy.as_deref(),
        language.as_deref(),
    );

    if let Ok(dto) = start_rotor_session(station_id, seeds.clone()).await {
        return Ok(dto);
    }

    // If multi-seed with activity:* was rejected, retry session with base activity seed alone
    if station_id.starts_with("activity:") && seeds.len() > 1 {
        if let Ok(dto) = start_rotor_session(station_id, vec![station_id.to_string()]).await {
            return Ok(dto);
        }
    }

    // Safe fallback to legacy settings3 + /rotor/station/{id}/tracks
    if diversity.is_some() || mood_energy.is_some() || language.is_some() {
        let div = diversity.as_deref().unwrap_or("default");
        let mood = mood_energy.as_deref().unwrap_or("all");
        let lang = language
            .as_deref()
            .and_then(map_language_value)
            .unwrap_or("any");
        let _ = set_station_settings(station_id, div, mood, lang).await;
    }

    get_station_tracks_legacy(station_id, None).await
}

pub async fn get_station_tracks(
    station_id: &str,
    last_track_id: Option<String>,
    radio_session_id: Option<String>,
    queue: Option<Vec<String>>,
) -> Result<RotorStationDto> {
    if let Some(sid) = radio_session_id.as_deref().filter(|s| !s.trim().is_empty()) {
        let q = match queue {
            Some(items) if !items.is_empty() => items,
            _ => last_track_id
                .as_ref()
                .filter(|s| !s.trim().is_empty())
                .map(|s| vec![s.clone()])
                .unwrap_or_default(),
        };
        if let Ok(dto) = get_session_tracks(sid, &q, station_id).await {
            return Ok(dto);
        }
    }

    get_station_tracks_legacy(station_id, last_track_id).await
}

async fn get_station_tracks_legacy(
    station_id: &str,
    last_track_id: Option<String>,
) -> Result<RotorStationDto> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let mut url = format!(
        "https://api.music.yandex.net/rotor/station/{}/tracks?settings2=true",
        station_id
    );
    if let Some(last_id) = last_track_id {
        if !last_id.is_empty() {
            let encoded: String =
                url::form_urlencoded::byte_serialize(last_id.as_bytes()).collect();
            url.push_str(&format!("&queue={}", encoded));
        }
    }

    let url_clone = url.clone();
    let token_clone = token.clone();
    let station_owned = station_id.to_string();

    send_with_retry(
        || {
            let u = url_clone.clone();
            let t = token_clone.clone();
            let st = station_owned.clone();
            async move {
                let resp = client
                    .get(&u)
                    .header("Authorization", format!("OAuth {}", t))
                    .header("X-Yandex-Music-Client", YM_ROTOR_CLIENT)
                    .send()
                    .await
                    .map_err(|e| anyhow!("Сетевая ошибка при запросе станции: {}", e))?;

                if !resp.status().is_success() {
                    return Err(anyhow!("Ошибка запроса станции: статус {}", resp.status()));
                }

                let val: serde_json::Value = resp
                    .json()
                    .await
                    .map_err(|e| anyhow!("Ошибка декодирования ответа станции: {}", e))?;
                let result = val
                    .get("result")
                    .ok_or_else(|| anyhow!("Пустой ответ станции"))?;

                let batch_id = result["batchId"].as_str().unwrap_or("").to_string();
                let tracks = parse_rotor_sequence(result);

                Ok(RotorStationDto {
                    station_id: st,
                    batch_id,
                    radio_session_id: None,
                    tracks,
                })
            }
        },
        3,
    )
    .await
}

fn build_feedback_event(
    track_id: &str,
    album_id: Option<&str>,
    feedback_type: &str,
    total_played_seconds: Option<f64>,
) -> serde_json::Value {
    let mut event = json!({
        "type": feedback_type,
        "timestamp": Utc::now().to_rfc3339(),
    });

    if feedback_type == "radioStarted" {
        event["from"] = json!("mobile-home-rup_main-radio-default");
    } else if !track_id.is_empty() && track_id != "0" {
        // Yandex Rotor strictly expects composite "trackId:albumId" inside trackId
        let composite_id = match album_id {
            Some(aid) if !aid.is_empty() && !track_id.contains(':') => {
                format!("{}:{}", track_id, aid)
            }
            _ => track_id.to_string(),
        };
        event["trackId"] = json!(composite_id);
    }

    if let Some(played) = total_played_seconds {
        if played > 0.0 && feedback_type != "radioStarted" {
            let rounded = (played * 10.0).round() / 10.0;
            event["totalPlayedSeconds"] = json!(rounded);
        }
    }

    event
}

async fn send_session_feedback(
    radio_session_id: &str,
    batch_id: &str,
    track_id: &str,
    album_id: Option<&str>,
    feedback_type: &str,
    total_played_seconds: Option<f64>,
) -> Result<()> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let encoded_sid: String =
        url::form_urlencoded::byte_serialize(radio_session_id.as_bytes()).collect();
    let url = format!(
        "https://api.music.yandex.net/rotor/session/{}/feedback",
        encoded_sid
    );

    let event = build_feedback_event(track_id, album_id, feedback_type, total_played_seconds);
    let mut payload = json!({ "event": event });
    if !batch_id.is_empty() {
        payload["batchId"] = json!(batch_id);
    }

    let resp = client
        .post(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", YM_ROTOR_CLIENT)
        .json(&payload)
        .send()
        .await?;

    if resp.status().is_success() {
        Ok(())
    } else {
        Err(anyhow!(
            "Ошибка отправки фидбека сессии: статус {}",
            resp.status()
        ))
    }
}

pub async fn send_rotor_feedback(
    station_id: &str,
    batch_id: &str,
    track_id: &str,
    album_id: Option<&str>,
    feedback_type: &str, // "radioStarted", "trackStarted", "trackFinished", "skip", "like", "dislike"
    total_played_seconds: Option<f64>,
    radio_session_id: Option<&str>,
) -> Result<()> {
    if let Some(sid) = radio_session_id.filter(|s| !s.trim().is_empty()) {
        if send_session_feedback(
            sid,
            batch_id,
            track_id,
            album_id,
            feedback_type,
            total_played_seconds,
        )
        .await
        .is_ok()
        {
            return Ok(());
        }
    }

    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let mut url = format!(
        "https://api.music.yandex.net/rotor/station/{}/feedback",
        station_id
    );
    if !batch_id.is_empty() {
        let encoded_batch: String =
            url::form_urlencoded::byte_serialize(batch_id.as_bytes()).collect();
        url.push_str(&format!("?batch-id={}", encoded_batch));
    }

    let payload = build_feedback_event(track_id, album_id, feedback_type, total_played_seconds);

    let resp = client
        .post(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", YM_ROTOR_CLIENT)
        .json(&payload)
        .send()
        .await?;

    if resp.status().is_success() {
        Ok(())
    } else {
        Err(anyhow!(
            "Ошибка отправки фидбека: статус {}",
            resp.status()
        ))
    }
}

pub fn parse_track_dto(val: &serde_json::Value) -> Option<TrackItemDto> {
    let id = val["id"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| val["id"].as_u64().map(|n| n.to_string()))?;
    let title = val["title"].as_str().unwrap_or("Без названия").to_string();
    let duration_ms = val["durationMs"].as_u64().unwrap_or(0) as u32;

    let cover_uri = val["coverUri"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| val["ogImage"].as_str().map(|s| s.to_string()));

    let mut artists = Vec::new();
    let mut artist_ids = Vec::new();
    if let Some(artists_arr) = val["artists"].as_array() {
        for a in artists_arr {
            if let Some(name) = a["name"].as_str() {
                artists.push(name.to_string());
                let aid = a["id"]
                    .as_str()
                    .map(|s| s.to_string())
                    .or_else(|| a["id"].as_u64().map(|n| n.to_string()))
                    .unwrap_or_default();
                artist_ids.push(aid);
            }
        }
    }

    let mut album_title = None;
    let mut album_id = None;
    if let Some(albums) = val["albums"].as_array().and_then(|a| a.first()) {
        album_title = albums["title"].as_str().map(|s| s.to_string());
        album_id = albums["id"]
            .as_str()
            .map(|s| s.to_string())
            .or_else(|| albums["id"].as_u64().map(|n| n.to_string()));
    }

    let available = val["available"].as_bool().unwrap_or(true);

    Some(TrackItemDto {
        id,
        title,
        duration_ms,
        cover_uri,
        artists,
        artist_ids,
        album_title,
        album_id,
        available,
    })
}
