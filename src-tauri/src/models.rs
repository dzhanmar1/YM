use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthStatus {
    pub authenticated: bool,
    pub uid: Option<u64>,
    pub login: Option<String>,
    pub name: Option<String>,
    pub token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackItemDto {
    pub id: String,
    pub title: String,
    pub duration_ms: u32,
    pub cover_uri: Option<String>,
    pub artists: Vec<String>,
    #[serde(default)]
    pub artist_ids: Vec<String>,
    pub album_title: Option<String>,
    pub album_id: Option<String>,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtistDto {
    pub id: String,
    pub name: String,
    pub cover_uri: Option<String>,
    pub genres: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlbumDto {
    pub id: String,
    pub title: String,
    pub year: Option<u32>,
    pub cover_uri: Option<String>,
    pub artist_name: Option<String>,
    #[serde(default)]
    pub artist_id: Option<String>,
    #[serde(default)]
    pub track_count: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtistRatingsDto {
    pub month: u32,
    pub week: Option<u32>,
    pub day: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LikedTrackRefDto {
    pub id: String,
    pub album_id: Option<String>,
    pub timestamp: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtistDetailsDto {
    pub artist: ArtistDto,
    pub popular_tracks: Vec<TrackItemDto>,
    pub albums: Vec<AlbumDto>,
    pub also_albums: Vec<AlbumDto>,
    pub similar_artists: Vec<ArtistDto>,
    pub likes_count: Option<u32>,
    #[serde(default)]
    pub monthly_listeners: Option<u64>,
    #[serde(default)]
    pub monthly_listeners_delta: Option<i64>,
    #[serde(default)]
    pub tracks_count: Option<u32>,
    #[serde(default)]
    pub albums_count: Option<u32>,
    #[serde(default)]
    pub derived_color: Option<String>,
    pub ratings: Option<ArtistRatingsDto>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlbumDetailsDto {
    pub album: AlbumDto,
    pub artists: Vec<ArtistDto>,
    pub tracks: Vec<TrackItemDto>,
    pub genre: Option<String>,
    pub description: Option<String>,
    pub likes_count: Option<u32>,
    pub track_count: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamInfoDto {
    pub url: String,
    pub codec: String,
    pub bitrate: u32,
    pub quality: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppUpdateInfoDto {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_notes: String,
    pub published_at: Option<String>,
    pub download_url: Option<String>,
    pub html_url: Option<String>,
    pub asset_name: Option<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistDto {
    pub kind: u64,
    pub title: String,
    pub track_count: u32,
    pub cover_uri: Option<String>,
    pub owner_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RotorStationDto {
    pub station_id: String,
    pub batch_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radio_session_id: Option<String>,
    pub tracks: Vec<TrackItemDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayAudioParamsDto {
    pub track_id: String,
    pub album_id: Option<String>,
    pub from: Option<String>,
    pub from_cache: Option<bool>,
    pub play_id: String,
    pub track_length_seconds: f64,
    pub total_played_seconds: f64,
    pub end_position_seconds: f64,
    pub timestamp: Option<String>,
    pub client_now: Option<String>,
    pub playlist_id: Option<String>,
    pub radio_session_id: Option<String>,
    #[serde(default)]
    pub context: Option<String>,
    #[serde(default)]
    pub context_item: Option<String>,
    #[serde(default)]
    pub send_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YandexHistoryItemDto {
    pub track: TrackItemDto,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub played_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timestamp_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResultsDto {
    pub tracks: Vec<TrackItemDto>,
    pub artists: Vec<ArtistDto>,
    pub albums: Vec<AlbumDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CacheStatsDto {
    pub count: u64,
    pub total_bytes: u64,
    pub formatted_size: String,
    pub pinned_count: u64,
    pub pinned_bytes: u64,
    pub formatted_pinned_size: String,
    pub cache_mode: String,
    pub cache_limit_mb: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedTrackIdsDto {
    pub cached_ids: Vec<String>,
    pub pinned_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonalPlaylistDto {
    pub kind: u64,
    pub owner_login: String,
    pub title: String,
    pub description: Option<String>,
    pub cover_uri: Option<String>,
    pub track_count: u32,
    pub header: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChartTrackDto {
    pub track: TrackItemDto,
    pub position: u32,
    pub progress: Option<String>,
    pub shift: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LandingDataDto {
    pub personal_playlists: Vec<PersonalPlaylistDto>,
    pub chart_tracks: Vec<ChartTrackDto>,
    pub new_releases: Vec<AlbumDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExternalArtistMetaDto {
    pub found: bool,
    pub artist_type: Option<String>,
    pub country: Option<String>,
    pub area: Option<String>,
    pub begin_year: Option<String>,
    pub end_year: Option<String>,
    pub ended: bool,
    pub tags: Vec<String>,
    pub summary: Option<String>,
    pub wikipedia_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExternalAlbumMetaDto {
    pub found: bool,
    pub release_type: Option<String>,
    pub first_release_date: Option<String>,
    pub tags: Vec<String>,
    pub disambiguation: Option<String>,
}
