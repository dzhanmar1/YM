use anyhow::{anyhow, Result};
use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use futures_util::future::join_all;
use parking_lot::RwLock;
use std::collections::{HashMap, HashSet};

use crate::auth::{get_client, get_token};
use crate::http::get_http_client;
use crate::models::{
    AlbumDetailsDto, AlbumDto, ArtistDetailsDto, ArtistDto, ArtistRatingsDto, ChartTrackDto,
    LandingDataDto, LikedTrackRefDto, PersonalPlaylistDto, PlayAudioParamsDto, PlaylistDto,
    SearchResultsDto, TrackItemDto, YandexHistoryItemDto,
};
use crate::rotor::parse_track_dto;

const YM_CLIENT_HEADER: &str = "YandexMusicAndroid/24023621";

static CACHED_UID: RwLock<Option<(String, u64)>> = RwLock::new(None);

pub async fn get_current_uid() -> Result<u64> {
    let token_key = get_token().unwrap_or_default();
    if !token_key.is_empty() {
        let guard = CACHED_UID.read();
        if let Some((ref cached_tok, uid)) = *guard {
            if cached_tok == &token_key {
                return Ok(uid);
            }
        }
    }

    let client = get_client()?;
    let status = client.get_account_status().await.map_err(|e| anyhow!("{}", e))?;
    let uid = status
        .account
        .uid
        .ok_or_else(|| anyhow!("UID отсутствует"))?;

    if !token_key.is_empty() {
        *CACHED_UID.write() = Some((token_key, uid));
    }
    Ok(uid)
}

pub fn parse_artist_dto(val: &serde_json::Value) -> Option<ArtistDto> {
    let id = val["id"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| val["id"].as_u64().map(|n| n.to_string()))?;
    if id.is_empty() {
        return None;
    }
    let name = val["name"].as_str().unwrap_or("Артист").to_string();
    let cover_uri = val["cover"]["uri"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| val["ogImage"].as_str().map(|s| s.to_string()));
    let genres = val["genres"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|g| g.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    Some(ArtistDto {
        id,
        name,
        cover_uri,
        genres,
    })
}

pub fn parse_album_dto(val: &serde_json::Value) -> Option<AlbumDto> {
    let id = val["id"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| val["id"].as_u64().map(|n| n.to_string()))?;
    if id.is_empty() {
        return None;
    }
    let title = val["title"].as_str().unwrap_or("Альбом").to_string();
    let year = val["year"].as_u64().map(|y| y as u32);
    let cover_uri = val["coverUri"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| val["ogImage"].as_str().map(|s| s.to_string()));
    let first_artist = val["artists"].as_array().and_then(|arr| arr.first());
    let artist_name = first_artist
        .and_then(|art| art["name"].as_str())
        .map(|s| s.to_string());
    let artist_id = first_artist.and_then(|art| {
        art["id"]
            .as_str()
            .map(|s| s.to_string())
            .or_else(|| art["id"].as_u64().map(|n| n.to_string()))
    });
    let track_count = val["trackCount"].as_u64().map(|n| n as u32);

    Some(AlbumDto {
        id,
        title,
        year,
        cover_uri,
        artist_name,
        artist_id,
        track_count,
    })
}

pub async fn get_liked_track_ids() -> Result<Vec<LikedTrackRefDto>> {
    let uid = get_current_uid().await?;
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/users/{}/likes/tracks", uid);
    let resp = client
        .get(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    let json: serde_json::Value = resp.json().await?;
    let tracks_arr = json
        .get("result")
        .and_then(|r| r.get("library"))
        .and_then(|l| l.get("tracks"))
        .or_else(|| json.get("result").and_then(|r| r.get("tracks")))
        .and_then(|t| t.as_array())
        .cloned()
        .unwrap_or_default();

    let refs: Vec<LikedTrackRefDto> = tracks_arr
        .iter()
        .filter_map(|item| {
            let id = item["id"]
                .as_str()
                .map(|s| s.to_string())
                .or_else(|| item["id"].as_u64().map(|n| n.to_string()))?;
            if id.is_empty() {
                return None;
            }
            let album_id = item["albumId"]
                .as_str()
                .map(|s| s.to_string())
                .or_else(|| item["albumId"].as_u64().map(|n| n.to_string()));
            let timestamp = item["timestamp"].as_str().map(|s| s.to_string());
            Some(LikedTrackRefDto {
                id,
                album_id,
                timestamp,
            })
        })
        .collect();

    Ok(refs)
}

pub async fn get_liked_tracks() -> Result<Vec<TrackItemDto>> {
    let refs = get_liked_track_ids().await?;
    let track_ids: Vec<String> = refs.into_iter().take(100).map(|r| r.id).collect();
    if track_ids.is_empty() {
        return Ok(Vec::new());
    }

    get_tracks_by_ids(&track_ids).await
}

pub async fn get_tracks_by_ids(ids: &[String]) -> Result<Vec<TrackItemDto>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let chunk_futs = ids.chunks(50).map(|chunk| {
        let joined_ids = chunk.join(",");
        let tok = token.clone();
        async move {
            let mut chunk_tracks = Vec::new();
            let post_resp = client
                .post("https://api.music.yandex.net/tracks")
                .header("Authorization", format!("OAuth {}", tok))
                .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
                .form(&[("track-ids", &joined_ids)])
                .send()
                .await;

            let resp = match post_resp {
                Ok(r) if r.status().is_success() => Ok(r),
                _ => {
                    let url = format!("https://api.music.yandex.net/tracks?track-ids={}", joined_ids);
                    client
                        .get(&url)
                        .header("Authorization", format!("OAuth {}", tok))
                        .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
                        .send()
                        .await
                }
            };

            if let Ok(r) = resp {
                if let Ok(json) = r.json::<serde_json::Value>().await {
                    if let Some(arr) = json.get("result").and_then(|r| r.as_array()) {
                        for track_val in arr {
                            if let Some(dto) = parse_track_dto(track_val) {
                                chunk_tracks.push(dto);
                            }
                        }
                    }
                }
            }
            chunk_tracks
        }
    });

    let batches = join_all(chunk_futs).await;
    let mut result_tracks = Vec::with_capacity(ids.len());
    for batch in batches {
        result_tracks.extend(batch);
    }

    Ok(result_tracks)
}

pub async fn like_track(track_id: &str) -> Result<()> {
    let uid = get_current_uid().await?;
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/users/{}/likes/tracks/add-multiple", uid);
    let resp = client
        .post(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .form(&[("track-ids", track_id)])
        .send()
        .await?;

    if resp.status().is_success() {
        Ok(())
    } else {
        Err(anyhow!("Ошибка добавления лайка: {}", resp.status()))
    }
}

pub async fn unlike_track(track_id: &str) -> Result<()> {
    let uid = get_current_uid().await?;
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/users/{}/likes/tracks/remove", uid);
    let resp = client
        .post(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .form(&[("track-ids", track_id)])
        .send()
        .await?;

    if resp.status().is_success() {
        Ok(())
    } else {
        Err(anyhow!("Ошибка удаления лайка: {}", resp.status()))
    }
}

pub async fn get_liked_artists() -> Result<Vec<ArtistDto>> {
    let uid = get_current_uid().await?;
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/users/{}/likes/artists", uid);
    let resp = client
        .get(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    if !resp.status().is_success() {
        return Ok(Vec::new());
    }

    let json: serde_json::Value = resp.json().await?;
    let arr = json
        .get("result")
        .and_then(|r| r.as_array())
        .cloned()
        .unwrap_or_default();

    Ok(arr
        .iter()
        .filter_map(|item| parse_artist_dto(item.get("artist").unwrap_or(item)))
        .collect())
}

pub async fn get_similar_tracks(track_id: &str) -> Result<Vec<TrackItemDto>> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/tracks/{}/similar", track_id);
    let resp = client
        .get(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    if !resp.status().is_success() {
        return Ok(Vec::new());
    }

    let json: serde_json::Value = resp.json().await?;
    let arr = json
        .get("result")
        .and_then(|r| r.get("similarTracks"))
        .and_then(|t| t.as_array())
        .cloned()
        .unwrap_or_default();

    Ok(arr.iter().filter_map(parse_track_dto).collect())
}

pub async fn get_liked_album_ids() -> Result<Vec<String>> {
    let uid = get_current_uid().await?;
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/users/{}/likes/albums", uid);
    let resp = client
        .get(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    if !resp.status().is_success() {
        return Ok(Vec::new());
    }

    let json: serde_json::Value = resp.json().await?;
    let arr = json
        .get("result")
        .and_then(|r| r.as_array())
        .cloned()
        .unwrap_or_default();

    Ok(arr
        .into_iter()
        .filter_map(|item| {
            item["id"]
                .as_str()
                .map(|s| s.to_string())
                .or_else(|| item["id"].as_u64().map(|n| n.to_string()))
        })
        .collect())
}

pub async fn like_album(album_id: &str) -> Result<()> {
    let uid = get_current_uid().await?;
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/users/{}/likes/albums/add?album-id={}", uid, album_id);
    let resp = client
        .post(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    if resp.status().is_success() {
        Ok(())
    } else {
        Err(anyhow!("Ошибка лайка альбома: {}", resp.status()))
    }
}

pub async fn unlike_album(album_id: &str) -> Result<()> {
    let uid = get_current_uid().await?;
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/users/{}/likes/albums/{}/remove", uid, album_id);
    let resp = client
        .post(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    if resp.status().is_success() {
        Ok(())
    } else {
        Err(anyhow!("Ошибка снятия лайка альбома: {}", resp.status()))
    }
}

pub async fn get_user_playlists() -> Result<Vec<PlaylistDto>> {
    let uid = get_current_uid().await?;
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/users/{}/playlists/list", uid);
    let resp = client
        .get(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    let json: serde_json::Value = resp.json().await?;
    let mut playlists = Vec::new();

    if let Some(arr) = json.get("result").and_then(|r| r.as_array()) {
        for p in arr {
            let kind = p["kind"].as_u64().unwrap_or(0);
            let title = p["title"].as_str().unwrap_or("Плейлист").to_string();
            let track_count = p["trackCount"].as_u64().unwrap_or(0) as u32;
            let cover_uri = p["cover"]["uri"]
                .as_str()
                .map(|s| s.to_string())
                .or_else(|| p["ogImage"].as_str().map(|s| s.to_string()));
            let owner_name = p["owner"]["name"].as_str().map(|s| s.to_string());

            playlists.push(PlaylistDto {
                kind,
                title,
                track_count,
                cover_uri,
                owner_name,
            });
        }
    }

    Ok(playlists)
}

pub async fn get_playlist_tracks(kind: u64) -> Result<Vec<TrackItemDto>> {
    let uid = get_current_uid().await?;
    get_playlist_tracks_by_owner(&uid.to_string(), kind).await
}

pub async fn get_playlist_tracks_by_owner(owner: &str, kind: u64) -> Result<Vec<TrackItemDto>> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/users/{}/playlists/{}", owner, kind);
    let resp = client
        .get(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    let json: serde_json::Value = resp.json().await?;
    let mut tracks = Vec::new();

    if let Some(tracks_arr) = json.get("result").and_then(|r| r.get("tracks")).and_then(|t| t.as_array()) {
        for item in tracks_arr {
            let track_val = if item.get("track").is_some() {
                &item["track"]
            } else {
                item
            };
            if let Some(dto) = parse_track_dto(track_val) {
                tracks.push(dto);
            }
        }
    }

    Ok(tracks)
}

pub async fn get_artist_details(artist_id: &str) -> Result<ArtistDetailsDto> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let brief_url = format!("https://api.music.yandex.net/artists/{}/brief-info", artist_id);
    let mut resp = client
        .get(&brief_url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    if !resp.status().is_success() {
        let fallback_url = format!("https://api.music.yandex.net/artists/{}", artist_id);
        resp = client
            .get(&fallback_url)
            .header("Authorization", format!("OAuth {}", token))
            .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
            .send()
            .await?;
    }

    if !resp.status().is_success() {
        return Err(anyhow!("Ошибка загрузки артиста: статус {}", resp.status()));
    }

    let json: serde_json::Value = resp.json().await?;
    let result = json.get("result").ok_or_else(|| anyhow!("Данные артиста не найдены"))?;

    let artist_val = result.get("artist").unwrap_or(result);
    let artist = parse_artist_dto(artist_val).unwrap_or_else(|| ArtistDto {
        id: artist_id.to_string(),
        name: "Исполнитель".to_string(),
        cover_uri: None,
        genres: Vec::new(),
    });

    let mut popular_tracks = Vec::new();
    if let Some(arr) = result.get("popularTracks").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(dto) = parse_track_dto(item) {
                popular_tracks.push(dto);
            }
        }
    }

    let mut albums: Vec<AlbumDto> = result
        .get("albums")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_album_dto).collect())
        .unwrap_or_default();

    // Parallel fallback fetch if /brief-info omitted popularTracks or albums
    if popular_tracks.is_empty() || albums.is_empty() {
        let need_tracks = popular_tracks.is_empty();
        let need_albums = albums.is_empty();
        let tracks_fut = async {
            if !need_tracks {
                return Vec::new();
            }
            let tracks_url = format!(
                "https://api.music.yandex.net/artists/{}/tracks?page=0&page-size=20",
                artist_id
            );
            let mut out = Vec::new();
            if let Ok(tr_resp) = client
                .get(&tracks_url)
                .header("Authorization", format!("OAuth {}", token))
                .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
                .send()
                .await
            {
                if tr_resp.status().is_success() {
                    if let Ok(tr_json) = tr_resp.json::<serde_json::Value>().await {
                        if let Some(arr) = tr_json
                            .get("result")
                            .and_then(|r| r.get("tracks"))
                            .and_then(|v| v.as_array())
                        {
                            for item in arr {
                                if let Some(dto) = parse_track_dto(item) {
                                    out.push(dto);
                                }
                            }
                        }
                    }
                }
            }
            out
        };

        let albums_fut = async {
            if !need_albums {
                return Vec::new();
            }
            let albums_url = format!(
                "https://api.music.yandex.net/artists/{}/direct-albums?page=0&page-size=20",
                artist_id
            );
            let mut out = Vec::new();
            if let Ok(alb_resp) = client
                .get(&albums_url)
                .header("Authorization", format!("OAuth {}", token))
                .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
                .send()
                .await
            {
                if alb_resp.status().is_success() {
                    if let Ok(alb_json) = alb_resp.json::<serde_json::Value>().await {
                        if let Some(arr) = alb_json
                            .get("result")
                            .and_then(|r| r.get("albums"))
                            .and_then(|v| v.as_array())
                        {
                            for item in arr {
                                if let Some(dto) = parse_album_dto(item) {
                                    out.push(dto);
                                }
                            }
                        }
                    }
                }
            }
            out
        };

        let (fb_tracks, fb_albums) = tokio::join!(tracks_fut, albums_fut);
        if popular_tracks.is_empty() {
            popular_tracks = fb_tracks;
        }
        if albums.is_empty() {
            albums = fb_albums;
        }
    }

    let also_albums = result
        .get("alsoAlbums")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_album_dto).collect())
        .unwrap_or_default();

    let similar_artists = result
        .get("similarArtists")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_artist_dto).collect())
        .unwrap_or_default();

    let stats_val = result.get("stats");
    let monthly_listeners = stats_val.and_then(|s| s["lastMonthListeners"].as_u64());
    let monthly_listeners_delta = stats_val.and_then(|s| s["lastMonthListenersDelta"].as_i64());
    let likes_count = artist_val["likesCount"].as_u64().map(|n| n as u32);
    let tracks_count = artist_val
        .get("counts")
        .and_then(|c| c["tracks"].as_u64())
        .map(|n| n as u32);
    let albums_count = artist_val
        .get("counts")
        .and_then(|c| c["directAlbums"].as_u64())
        .map(|n| n as u32);
    let derived_color = artist_val
        .get("derivedColors")
        .and_then(|c| c["accent"].as_str().or_else(|| c["average"].as_str()))
        .map(|s| s.to_string());
    let ratings = artist_val.get("ratings").and_then(|r| {
        r["month"].as_u64().map(|m| ArtistRatingsDto {
            month: m as u32,
            week: r["week"].as_u64().map(|w| w as u32),
            day: r["day"].as_u64().map(|d| d as u32),
        })
    });
    let description = artist_val
        .get("description")
        .and_then(|d| d["text"].as_str())
        .map(|s| s.to_string());

    Ok(ArtistDetailsDto {
        artist,
        popular_tracks,
        albums,
        also_albums,
        similar_artists,
        likes_count,
        monthly_listeners,
        monthly_listeners_delta,
        tracks_count,
        albums_count,
        derived_color,
        ratings,
        description,
    })
}

pub async fn get_album_details(album_id: &str) -> Result<AlbumDetailsDto> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let url = format!("https://api.music.yandex.net/albums/{}/with-tracks", album_id);
    let resp = client
        .get(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    if !resp.status().is_success() {
        return Err(anyhow!("Ошибка загрузки альбома: статус {}", resp.status()));
    }

    let json: serde_json::Value = resp.json().await?;
    let result = json.get("result").ok_or_else(|| anyhow!("Альбом не найден"))?;

    let album = parse_album_dto(result).unwrap_or_else(|| AlbumDto {
        id: album_id.to_string(),
        title: "Альбом".to_string(),
        year: None,
        cover_uri: None,
        artist_name: None,
        artist_id: None,
        track_count: None,
    });

    let artists = result
        .get("artists")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_artist_dto).collect())
        .unwrap_or_default();

    let mut tracks = Vec::new();
    if let Some(volumes) = result.get("volumes").and_then(|v| v.as_array()) {
        for vol in volumes {
            if let Some(arr) = vol.as_array() {
                for item in arr {
                    if let Some(mut dto) = parse_track_dto(item) {
                        if dto.album_id.is_none() {
                            dto.album_id = Some(album.id.clone());
                        }
                        if dto.album_title.is_none() {
                            dto.album_title = Some(album.title.clone());
                        }
                        if dto.cover_uri.is_none() {
                            dto.cover_uri = album.cover_uri.clone();
                        }
                        tracks.push(dto);
                    }
                }
            }
        }
    }

    let genre = result["genre"].as_str().map(|s| s.to_string());
    let description = result["description"]
        .as_str()
        .or_else(|| result["shortDescription"].as_str())
        .map(|s| s.to_string());
    let likes_count = result["likesCount"].as_u64().map(|n| n as u32);
    let track_count = result["trackCount"].as_u64().map(|n| n as u32).or(Some(tracks.len() as u32));

    Ok(AlbumDetailsDto {
        album,
        artists,
        tracks,
        genre,
        description,
        likes_count,
        track_count,
    })
}

pub async fn get_landing() -> Result<LandingDataDto> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let uid_fut = async { get_current_uid().await.unwrap_or(0) };

    // 1. Personal playlists from /feed
    let feed_fut = async {
        let mut items = Vec::new();
        if let Ok(resp) = client
            .get("https://api.music.yandex.net/feed")
            .header("Authorization", format!("OAuth {}", token))
            .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(gen_pls) = json
                        .get("result")
                        .and_then(|r| r.get("generatedPlaylists"))
                        .and_then(|g| g.as_array())
                    {
                        for item in gen_pls {
                            let pl_type = item["type"].as_str().unwrap_or("");
                            let p = item.get("data").unwrap_or(item);
                            let kind = p["kind"].as_u64().unwrap_or(0);
                            if kind == 0 {
                                continue;
                            }

                            let default_title = match pl_type {
                                "playlistOfTheDay" => "Плейлист дня",
                                "recentTracks" => "Премьера",
                                "neverHeard" => "Дежавю",
                                "missedLikes" => "Тайник",
                                _ => "Персональный микс",
                            };
                            let title = p["title"].as_str().unwrap_or(default_title).to_string();
                            let description = p["description"].as_str().map(|s| s.to_string());
                            let track_count = p["trackCount"].as_u64().unwrap_or(0) as u32;
                            let cover_uri = p["cover"]["uri"]
                                .as_str()
                                .or_else(|| p["ogImage"].as_str())
                                .map(|s| s.to_string());

                            let owner_login = p["owner"]["login"]
                                .as_str()
                                .or_else(|| p["owner"]["name"].as_str())
                                .map(|s| s.to_string())
                                .or_else(|| p["owner"]["uid"].as_u64().map(|n| n.to_string()))
                                .unwrap_or_default();

                            let header = match pl_type {
                                "playlistOfTheDay" => Some("ПЛЕЙЛИСТ ДНЯ".to_string()),
                                "recentTracks" => Some("ПРЕМЬЕРА".to_string()),
                                "neverHeard" => Some("ДЕЖАВЮ".to_string()),
                                "missedLikes" => Some("ТАЙНИК".to_string()),
                                _ => item["header"].as_str().map(|s| s.to_string()),
                            };

                            items.push(PersonalPlaylistDto {
                                kind,
                                owner_login,
                                title,
                                description,
                                cover_uri,
                                track_count,
                                header,
                            });
                        }
                    }
                }
            }
        }
        items
    };

    // 1b. Supplement with /landing3?blocks=personalplaylists
    let landing_ppl_fut = async {
        let mut items = Vec::new();
        if let Ok(resp) = client
            .get("https://api.music.yandex.net/landing3?blocks=personalplaylists")
            .header("Authorization", format!("OAuth {}", token))
            .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(blocks) = json
                        .get("result")
                        .and_then(|r| r.get("blocks"))
                        .and_then(|b| b.as_array())
                    {
                        for block in blocks {
                            if let Some(entities) = block.get("entities").and_then(|e| e.as_array()) {
                                for entity in entities {
                                    let d = entity.get("data").unwrap_or(entity);
                                    let p = d.get("data").unwrap_or(d);
                                    let kind = p["kind"].as_u64().unwrap_or(0);
                                    if kind == 0 {
                                        continue;
                                    }
                                    let title = p["title"]
                                        .as_str()
                                        .unwrap_or("Персональный микс")
                                        .to_string();
                                    let description = p["description"].as_str().map(|s| s.to_string());
                                    let track_count = p["trackCount"].as_u64().unwrap_or(0) as u32;
                                    let cover_uri = p["cover"]["uri"]
                                        .as_str()
                                        .or_else(|| p["ogImage"].as_str())
                                        .map(|s| s.to_string());
                                    let owner_login = p["owner"]["login"]
                                        .as_str()
                                        .or_else(|| p["owner"]["name"].as_str())
                                        .map(|s| s.to_string())
                                        .or_else(|| p["owner"]["uid"].as_u64().map(|n| n.to_string()))
                                        .unwrap_or_default();
                                    let header = d["header"].as_str().map(|s| s.to_string());

                                    items.push(PersonalPlaylistDto {
                                        kind,
                                        owner_login,
                                        title,
                                        description,
                                        cover_uri,
                                        track_count,
                                        header,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
        items
    };

    // 2. Chart Top-100 from /landing3/chart
    let chart_fut = async {
        let mut chart_tracks = Vec::new();
        if let Ok(resp) = client
            .get("https://api.music.yandex.net/landing3/chart")
            .header("Authorization", format!("OAuth {}", token))
            .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    let chart_block = json.get("result").and_then(|r| r.get("chart"));
                    let tracks_arr = chart_block
                        .and_then(|c| c.get("tracks"))
                        .or_else(|| json.get("result").and_then(|r| r.get("tracks")))
                        .and_then(|t| t.as_array());

                    if let Some(tracks_arr) = tracks_arr {
                        for (idx, item) in tracks_arr.iter().enumerate() {
                            let track_val = if item.get("track").is_some() {
                                &item["track"]
                            } else {
                                item
                            };

                            if let Some(track_dto) = parse_track_dto(track_val) {
                                let chart_meta = item.get("chart").or_else(|| item.get("chartProgress"));
                                let position = chart_meta
                                    .and_then(|c| c["position"].as_u64())
                                    .map(|n| n as u32)
                                    .unwrap_or(idx as u32 + 1);
                                let progress = chart_meta
                                    .and_then(|c| c["progress"].as_str())
                                    .map(|s| s.to_string());
                                let shift = chart_meta
                                    .and_then(|c| c["shift"].as_i64())
                                    .map(|n| n as i32);

                                chart_tracks.push(ChartTrackDto {
                                    track: track_dto,
                                    position,
                                    progress,
                                    shift,
                                });
                            }
                        }
                    }
                }
            }
        }
        chart_tracks
    };

    // 3. New Releases from /landing3/new-releases
    let releases_fut = async {
        let mut new_releases = Vec::new();
        if let Ok(resp) = client
            .get("https://api.music.yandex.net/landing3/new-releases")
            .header("Authorization", format!("OAuth {}", token))
            .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(releases_arr) = json
                        .get("result")
                        .and_then(|r| r.get("newReleases"))
                        .and_then(|nr| nr.as_array())
                    {
                        let mut album_ids: Vec<String> = Vec::new();
                        for item in releases_arr.iter().take(24) {
                            if let Some(id_num) = item.as_u64() {
                                album_ids.push(id_num.to_string());
                            } else if let Some(id_str) = item.as_str() {
                                album_ids.push(id_str.to_string());
                            } else if let Some(dto) = parse_album_dto(item) {
                                new_releases.push(dto);
                            }
                        }

                        if !album_ids.is_empty() && new_releases.is_empty() {
                            let batch_ids = album_ids.join(",");
                            let albums_url =
                                format!("https://api.music.yandex.net/albums?album-ids={}", batch_ids);
                            if let Ok(alb_resp) = client
                                .get(&albums_url)
                                .header("Authorization", format!("OAuth {}", token))
                                .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
                                .send()
                                .await
                            {
                                if alb_resp.status().is_success() {
                                    if let Ok(alb_json) = alb_resp.json::<serde_json::Value>().await {
                                        if let Some(albs) =
                                            alb_json.get("result").and_then(|r| r.as_array())
                                        {
                                            for alb in albs {
                                                if let Some(dto) = parse_album_dto(alb) {
                                                    new_releases.push(dto);
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        new_releases
    };

    let (uid, mut personal_playlists, extra_ppl, chart_tracks, new_releases) =
        tokio::join!(uid_fut, feed_fut, landing_ppl_fut, chart_fut, releases_fut);

    let uid_str = uid.to_string();
    for pl in &mut personal_playlists {
        if pl.owner_login.is_empty() {
            pl.owner_login = uid_str.clone();
        }
    }
    for mut pl in extra_ppl {
        if !personal_playlists.iter().any(|existing| existing.kind == pl.kind) {
            if pl.owner_login.is_empty() {
                pl.owner_login = uid_str.clone();
            }
            personal_playlists.push(pl);
        }
    }

    Ok(LandingDataDto {
        personal_playlists,
        chart_tracks,
        new_releases,
    })
}

pub async fn report_play_audio(params: &PlayAudioParamsDto) -> Result<()> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let uid = get_current_uid().await?;
    let client = get_http_client();

    let now_iso = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
    let timestamp = params
        .timestamp
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or(&now_iso);
    let client_now = params
        .client_now
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or(&now_iso);

    let is_radio = params
        .radio_session_id
        .as_deref()
        .is_some_and(|s| !s.is_empty())
        || params.context.as_deref() == Some("radio");

    let default_from = if is_radio {
        "mobile-home-rup_main-radio-default"
    } else {
        "mobile-home-playlist-default"
    };
    let from_val = params
        .from
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or(default_from);

    let from_cache_bool = params.from_cache.unwrap_or(false);
    let from_cache = if from_cache_bool { "true" } else { "false" };

    let play_id = if params.play_id.trim().is_empty() {
        format!("ym-{}", Utc::now().timestamp_nanos_opt().unwrap_or(0))
    } else {
        params.play_id.clone()
    };

    let track_len_int = params.track_length_seconds.max(0.0).round() as u64;
    let total_played_rounded = (params.total_played_seconds.max(0.0) * 100.0).round() / 100.0;
    let end_pos_rounded = (params.end_position_seconds.max(0.0) * 100.0).round() / 100.0;

    // 1. Modern Yandex Music batch plays endpoint (POST /plays?clientNow=...) — feeds /music-history & My Wave
    let mut play_obj = serde_json::json!({
        "playId": play_id,
        "trackId": params.track_id,
        "from": from_val,
        "fromCache": from_cache_bool,
        "timestamp": timestamp,
        "trackLengthSeconds": track_len_int,
        "totalPlayedSeconds": total_played_rounded,
        "endPositionSeconds": end_pos_rounded,
        "uid": uid,
    });
    if let Some(ref album_id) = params.album_id {
        if !album_id.trim().is_empty() {
            play_obj["albumId"] = serde_json::json!(album_id.trim());
        }
    }
    if let Some(ref playlist_id) = params.playlist_id {
        if !playlist_id.trim().is_empty() {
            play_obj["playlistId"] = serde_json::json!(playlist_id.trim());
        }
    }
    if let Some(ref radio_sid) = params.radio_session_id {
        if !radio_sid.trim().is_empty() {
            play_obj["radioSessionId"] = serde_json::json!(radio_sid.trim());
        }
    }
    if let Some(ref ctx) = params.context {
        if !ctx.trim().is_empty() {
            play_obj["context"] = serde_json::json!(ctx.trim());
        }
    } else {
        play_obj["context"] = serde_json::json!(if is_radio { "radio" } else { "various" });
    }
    if let Some(ref ctx_item) = params.context_item {
        if !ctx_item.trim().is_empty() {
            play_obj["contextItem"] = serde_json::json!(ctx_item.trim());
        }
    }
    if let Some(ref reason) = params.send_reason {
        if !reason.trim().is_empty() {
            play_obj["sendReason"] = serde_json::json!(reason.trim());
        }
    }

    let enc_now: String = url::form_urlencoded::byte_serialize(client_now.as_bytes()).collect();
    let plays_url = format!("https://api.music.yandex.net/plays?clientNow={}", enc_now);
    let plays_body = serde_json::json!({ "plays": [play_obj] });

    let plays_fut = client
        .post(&plays_url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
        .json(&plays_body)
        .send();

    // 2. Classic /play-audio endpoint (strictly integer track-length-seconds, millisecond ISO timestamp, valid fields only)
    let mut form_fields: Vec<(&str, String)> = vec![
        ("track-id", params.track_id.clone()),
        ("from", from_val.to_string()),
        ("from-cache", from_cache.to_string()),
        ("play-id", play_id),
        ("uid", uid.to_string()),
        ("timestamp", timestamp.to_string()),
        ("client-now", client_now.to_string()),
        ("track-length-seconds", track_len_int.to_string()),
        ("total-played-seconds", format!("{:.2}", total_played_rounded)),
        ("end-position-seconds", format!("{:.2}", end_pos_rounded)),
    ];
    if let Some(ref album_id) = params.album_id {
        if !album_id.trim().is_empty() {
            form_fields.push(("album-id", album_id.trim().to_string()));
        }
    }
    if let Some(ref playlist_id) = params.playlist_id {
        if !playlist_id.trim().is_empty() {
            form_fields.push(("playlist-id", playlist_id.trim().to_string()));
        }
    }

    let legacy_fut = client
        .post("https://api.music.yandex.net/play-audio")
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
        .form(&form_fields)
        .send();

    let (plays_res, legacy_res) = tokio::join!(plays_fut, legacy_fut);

    let plays_ok = matches!(&plays_res, Ok(r) if r.status().is_success());
    let legacy_ok = matches!(&legacy_res, Ok(r) if r.status().is_success());

    if !plays_ok {
        if let Ok(r) = plays_res {
            eprintln!("[report_play_audio] POST /plays status {}", r.status());
        }
    }
    if !legacy_ok {
        if let Ok(r) = legacy_res {
            eprintln!("[report_play_audio] POST /play-audio status {}", r.status());
        }
    }

    if plays_ok || legacy_ok {
        Ok(())
    } else {
        Err(anyhow!("Не удалось отправить прослушивание в Яндекс"))
    }
}

fn parse_history_timestamp_ms(raw: Option<&str>) -> Option<i64> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.timestamp_millis());
    }
    if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        if let Some(dt) = d.and_hms_opt(12, 0, 0) {
            return Some(dt.and_utc().timestamp_millis());
        }
    }
    None
}

fn collect_history_entries_from_value(
    val: &serde_json::Value,
    inherited_date: Option<&str>,
    resolved: &mut Vec<YandexHistoryItemDto>,
    pending_ids: &mut Vec<(String, Option<String>)>,
) {
    let local_date = val
        .get("timestamp")
        .and_then(|v| v.as_str())
        .or_else(|| val.get("playedAt").and_then(|v| v.as_str()))
        .or_else(|| val.get("date").and_then(|v| v.as_str()))
        .or(inherited_date);

    // 1. Direct fullModel or track object
    if let Some(fm) = val.get("fullModel") {
        if fm.get("artists").is_some() || fm.get("durationMs").is_some() {
            if let Some(dto) = parse_track_dto(fm) {
                resolved.push(YandexHistoryItemDto {
                    track: dto,
                    played_at: local_date.map(|s| s.to_string()),
                    timestamp_ms: parse_history_timestamp_ms(local_date),
                });
                return;
            }
        }
    }

    if let Some(tr) = val.get("track") {
        if tr.is_object() {
            if let Some(dto) = parse_track_dto(tr) {
                resolved.push(YandexHistoryItemDto {
                    track: dto,
                    played_at: local_date.map(|s| s.to_string()),
                    timestamp_ms: parse_history_timestamp_ms(local_date),
                });
                return;
            }
        }
    }

    // 2. Track itemId without fullModel (e.g. { itemId: { trackId: "123", albumId: "456" } })
    if let Some(item_id) = val.get("itemId") {
        let tid = item_id
            .get("trackId")
            .and_then(|v| v.as_str().map(|s| s.to_string()).or_else(|| v.as_u64().map(|n| n.to_string())));
        if let Some(id) = tid {
            if !id.is_empty() {
                pending_ids.push((id, local_date.map(|s| s.to_string())));
                return;
            }
        }
    }

    // 3. Direct track-like object itself
    if val.get("id").is_some() && val.get("title").is_some() && val.get("artists").is_some() {
        if let Some(dto) = parse_track_dto(val) {
            resolved.push(YandexHistoryItemDto {
                track: dto,
                played_at: local_date.map(|s| s.to_string()),
                timestamp_ms: parse_history_timestamp_ms(local_date),
            });
            return;
        }
    }

    // 4. Traverse known nested containers
    for key in ["historyTabs", "tabs", "items", "tracks", "events", "days"] {
        if let Some(arr) = val.get(key).and_then(|v| v.as_array()) {
            for child in arr {
                collect_history_entries_from_value(child, local_date, resolved, pending_ids);
            }
        }
    }
    if let Some(data_obj) = val.get("data") {
        if data_obj.is_object() || data_obj.is_array() {
            if let Some(arr) = data_obj.as_array() {
                for child in arr {
                    collect_history_entries_from_value(child, local_date, resolved, pending_ids);
                }
            } else {
                collect_history_entries_from_value(data_obj, local_date, resolved, pending_ids);
            }
        }
    }
    if let Some(item_obj) = val.get("item") {
        if item_obj.is_object() {
            collect_history_entries_from_value(item_obj, local_date, resolved, pending_ids);
        }
    }
}

pub async fn get_yandex_history() -> Result<Vec<YandexHistoryItemDto>> {
    let token = match get_token() {
        Some(t) => t,
        None => return Ok(Vec::new()),
    };
    let client = get_http_client();

    let mut resolved: Vec<YandexHistoryItemDto> = Vec::new();
    let mut pending_ids: Vec<(String, Option<String>)> = Vec::new();

    let endpoints = [
        "https://api.music.yandex.net/music-history?fullModelsCount=100",
        "https://api.music.yandex.net/music-history/tabs",
    ];

    for url in endpoints {
        if let Ok(resp) = client
            .get(url)
            .header("Authorization", format!("OAuth {}", token))
            .header("X-Yandex-Music-Client", YM_CLIENT_HEADER)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    let root = json.get("result").unwrap_or(&json);
                    collect_history_entries_from_value(root, None, &mut resolved, &mut pending_ids);
                    if !resolved.is_empty() || !pending_ids.is_empty() {
                        break;
                    }
                }
            }
        }
    }

    // Hydrate any track IDs that lacked fullModel (up to 100 unique tracks)
    if !pending_ids.is_empty() {
        let mut seen_pending: HashSet<String> = HashSet::new();
        let unique_ids: Vec<String> = pending_ids
            .iter()
            .filter_map(|(id, _)| {
                if seen_pending.insert(id.clone()) {
                    Some(id.clone())
                } else {
                    None
                }
            })
            .take(100)
            .collect();

        if let Ok(fetched) = get_tracks_by_ids(&unique_ids).await {
            let track_map: HashMap<String, TrackItemDto> =
                fetched.into_iter().map(|t| (t.id.clone(), t)).collect();
            for (tid, played_at) in pending_ids.into_iter().take(200) {
                if let Some(dto) = track_map.get(&tid) {
                    let ts = parse_history_timestamp_ms(played_at.as_deref());
                    resolved.push(YandexHistoryItemDto {
                        track: dto.clone(),
                        played_at,
                        timestamp_ms: ts,
                    });
                }
            }
        }
    }

    Ok(resolved)
}

pub async fn search_music(query: &str) -> Result<SearchResultsDto> {
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let encoded: String = url::form_urlencoded::byte_serialize(query.as_bytes()).collect();
    let url = format!(
        "https://api.music.yandex.net/search?text={}&type=all&page=0",
        encoded
    );
    let resp = client
        .get(&url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    let json: serde_json::Value = resp.json().await?;
    let result = json.get("result").ok_or_else(|| anyhow!("Пустой результат поиска"))?;

    let mut tracks = Vec::new();
    if let Some(tracks_arr) = result.get("tracks").and_then(|t| t.get("results")).and_then(|r| r.as_array()) {
        for t in tracks_arr {
            if let Some(dto) = parse_track_dto(t) {
                tracks.push(dto);
            }
        }
    }

    let mut artists = Vec::new();
    if let Some(artists_arr) = result.get("artists").and_then(|a| a.get("results")).and_then(|r| r.as_array()) {
        for a in artists_arr {
            if let Some(dto) = parse_artist_dto(a) {
                artists.push(dto);
            }
        }
    }

    let mut albums = Vec::new();
    if let Some(albums_arr) = result.get("albums").and_then(|a| a.get("results")).and_then(|r| r.as_array()) {
        for alb in albums_arr {
            if let Some(dto) = parse_album_dto(alb) {
                albums.push(dto);
            }
        }
    }

    Ok(SearchResultsDto { tracks, artists, albums })
}

pub async fn get_suggestions(query: &str) -> Result<Vec<String>> {
    let client = get_http_client();
    let encoded: String = url::form_urlencoded::byte_serialize(query.as_bytes()).collect();
    let url = format!(
        "https://api.music.yandex.net/search/suggest?part={}",
        encoded
    );

    let resp = client
        .get(&url)
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await?;

    let json: serde_json::Value = resp.json().await?;
    let mut suggestions = Vec::new();

    if let Some(arr) = json.get("result").and_then(|r| r.get("suggestions")).and_then(|s| s.as_array()) {
        for item in arr {
            if let Some(text) = item.as_str() {
                suggestions.push(text.to_string());
            }
        }
    }

    Ok(suggestions)
}
