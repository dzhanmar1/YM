use anyhow::{anyhow, Result};

use crate::auth::{get_client, get_token};
use crate::http::get_http_client;
use crate::models::{
    AlbumDetailsDto, AlbumDto, ArtistDetailsDto, ArtistDto, ArtistRatingsDto, ChartTrackDto,
    LandingDataDto, LikedTrackRefDto, PersonalPlaylistDto, PlaylistDto, SearchResultsDto,
    TrackItemDto,
};
use crate::rotor::parse_track_dto;

pub async fn get_current_uid() -> Result<u64> {
    let client = get_client()?;
    let status = client.get_account_status().await.map_err(|e| anyhow!("{}", e))?;
    status
        .account
        .uid
        .ok_or_else(|| anyhow!("UID отсутствует"))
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
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let mut result_tracks = Vec::new();

    for chunk in ids.chunks(50) {
        let joined_ids = chunk.join(",");
        let post_resp = client
            .post("https://api.music.yandex.net/tracks")
            .header("Authorization", format!("OAuth {}", token))
            .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
            .form(&[("track-ids", &joined_ids)])
            .send()
            .await;

        let resp = match post_resp {
            Ok(r) if r.status().is_success() => r,
            _ => {
                let url = format!("https://api.music.yandex.net/tracks?track-ids={}", joined_ids);
                client
                    .get(&url)
                    .header("Authorization", format!("OAuth {}", token))
                    .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
                    .send()
                    .await?
            }
        };

        let json: serde_json::Value = resp.json().await?;
        if let Some(arr) = json.get("result").and_then(|r| r.as_array()) {
            for track_val in arr {
                if let Some(dto) = parse_track_dto(track_val) {
                    result_tracks.push(dto);
                }
            }
        }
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

    if popular_tracks.is_empty() {
        let tracks_url = format!("https://api.music.yandex.net/artists/{}/tracks?page=0&page-size=20", artist_id);
        if let Ok(tr_resp) = client
            .get(&tracks_url)
            .header("Authorization", format!("OAuth {}", token))
            .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
            .send()
            .await
        {
            if tr_resp.status().is_success() {
                if let Ok(tr_json) = tr_resp.json::<serde_json::Value>().await {
                    if let Some(arr) = tr_json.get("result").and_then(|r| r.get("tracks")).and_then(|v| v.as_array()) {
                        for item in arr {
                            if let Some(dto) = parse_track_dto(item) {
                                popular_tracks.push(dto);
                            }
                        }
                    }
                }
            }
        }
    }

    let albums = result
        .get("albums")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_album_dto).collect())
        .unwrap_or_default();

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
    let uid = get_current_uid().await.unwrap_or(0);
    let token = get_token().ok_or_else(|| anyhow!("Не авторизован"))?;
    let client = get_http_client();

    let mut personal_playlists = Vec::new();
    let mut chart_tracks = Vec::new();
    let mut new_releases = Vec::new();

    // 1. Fetch personal playlists from /feed
    let feed_url = "https://api.music.yandex.net/feed";
    if let Ok(resp) = client
        .get(feed_url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(gen_pls) = json.get("result").and_then(|r| r.get("generatedPlaylists")).and_then(|g| g.as_array()) {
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
                            .unwrap_or_else(|| uid.to_string());

                        let header = match pl_type {
                            "playlistOfTheDay" => Some("ПЛЕЙЛИСТ ДНЯ".to_string()),
                            "recentTracks" => Some("ПРЕМЬЕРА".to_string()),
                            "neverHeard" => Some("ДЕЖАВЮ".to_string()),
                            "missedLikes" => Some("ТАЙНИК".to_string()),
                            _ => item["header"].as_str().map(|s| s.to_string()),
                        };

                        personal_playlists.push(PersonalPlaylistDto {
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

    // 1b. Supplement with /landing3?blocks=personalplaylists (includes seasonal / Year Recap playlists)
    let landing_ppl_url = "https://api.music.yandex.net/landing3?blocks=personalplaylists";
    if let Ok(resp) = client
        .get(landing_ppl_url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(blocks) = json.get("result").and_then(|r| r.get("blocks")).and_then(|b| b.as_array()) {
                    for block in blocks {
                        if let Some(entities) = block.get("entities").and_then(|e| e.as_array()) {
                            for entity in entities {
                                let d = entity.get("data").unwrap_or(entity);
                                let p = d.get("data").unwrap_or(d);
                                let kind = p["kind"].as_u64().unwrap_or(0);
                                if kind == 0 || personal_playlists.iter().any(|existing| existing.kind == kind) {
                                    continue;
                                }
                                let title = p["title"].as_str().unwrap_or("Персональный микс").to_string();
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
                                    .unwrap_or_else(|| uid.to_string());
                                let header = d["header"].as_str().map(|s| s.to_string());

                                personal_playlists.push(PersonalPlaylistDto {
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

    // 2. Fetch Chart Top-100 from /landing3/chart
    let chart_url = "https://api.music.yandex.net/landing3/chart";
    if let Ok(resp) = client
        .get(chart_url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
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

    // 3. Fetch New Releases from /landing3/new-releases
    let releases_url = "https://api.music.yandex.net/landing3/new-releases";
    if let Ok(resp) = client
        .get(releases_url)
        .header("Authorization", format!("OAuth {}", token))
        .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(releases_arr) = json.get("result").and_then(|r| r.get("newReleases")).and_then(|nr| nr.as_array()) {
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
                        let albums_url = format!("https://api.music.yandex.net/albums?album-ids={}", batch_ids);
                        if let Ok(alb_resp) = client
                            .get(&albums_url)
                            .header("Authorization", format!("OAuth {}", token))
                            .header("X-Yandex-Music-Client", "YandexMusicAndroid/24022432")
                            .send()
                            .await
                        {
                            if alb_resp.status().is_success() {
                                if let Ok(alb_json) = alb_resp.json::<serde_json::Value>().await {
                                    if let Some(albs) = alb_json.get("result").and_then(|r| r.as_array()) {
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

    Ok(LandingDataDto {
        personal_playlists,
        chart_tracks,
        new_releases,
    })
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
