export interface TrackItem {
  id: string;
  title: string;
  duration_ms: number;
  cover_uri?: string;
  artists: string[];
  artist_ids?: string[];
  album_title?: string;
  album_id?: string;
  available: boolean;
  /** Optional direct external audio stream URL (e.g. Loom Cloud) */
  external_url?: string;
  /** Track origin: Yandex Music (default) or Loom Cloud */
  source?: 'yandex' | 'loom-cloud';
}

export interface Playlist {
  kind: number;
  title: string;
  track_count: number;
  cover_uri?: string;
  owner_name?: string;
}

export interface Artist {
  id: string;
  name: string;
  cover_uri?: string;
  genres: string[];
}

export interface Album {
  id: string;
  title: string;
  year?: number;
  cover_uri?: string;
  artist_name?: string;
  artist_id?: string;
  track_count?: number;
}

export interface ArtistDetails {
  artist: Artist;
  popular_tracks: TrackItem[];
  albums: Album[];
  also_albums: Album[];
  similar_artists: Artist[];
  likes_count?: number;
  monthly_listeners?: number;
  monthly_listeners_delta?: number;
  tracks_count?: number;
  albums_count?: number;
  derived_color?: string;
  ratings?: {
    month: number;
    week?: number;
    day?: number;
  };
  description?: string;
}

export interface LikedTrackRef {
  id: string;
  album_id?: string;
  timestamp?: string;
}

export interface AlbumDetails {
  album: Album;
  artists: Artist[];
  tracks: TrackItem[];
  genre?: string;
  description?: string;
  likes_count?: number;
  track_count?: number;
}

export interface StreamInfo {
  url: string;
  codec: string;
  bitrate: number;
  quality: string;
}

export interface AppUpdateInfo {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  release_notes: string;
  published_at?: string;
  download_url?: string;
  html_url?: string;
  asset_name?: string;
  source: 'tauri' | 'github' | 'pwa';
}

export interface SearchResults {
  tracks: TrackItem[];
  artists: Artist[];
  albums: Album[];
}

export interface LyricLine {
  time_ms: number;
  text: string;
}

export interface SyncedLyrics {
  is_synced: boolean;
  lines: LyricLine[];
  raw_text: string;
}

export interface RotorStation {
  station_id: string;
  batch_id: string;
  radio_session_id?: string;
  radioSessionId?: string;
  tracks: TrackItem[];
}

export interface PlayAudioParams {
  trackId: string;
  albumId?: string;
  from?: string;
  fromCache?: boolean;
  playId: string;
  trackLengthSeconds: number;
  totalPlayedSeconds: number;
  endPositionSeconds: number;
  timestamp?: string;
  clientNow?: string;
  playlistId?: string;
  radioSessionId?: string;
  context?: string;
  contextItem?: string;
  sendReason?: string;
}

export interface YandexHistoryItem {
  track: TrackItem;
  played_at?: string;
  timestamp_ms?: number;
}

export interface PersonalPlaylist {
  kind: number;
  owner_login: string;
  title: string;
  description?: string;
  cover_uri?: string;
  track_count: number;
  header?: string;
}

export interface ChartTrack {
  track: TrackItem;
  position: number;
  progress?: 'same' | 'up' | 'down' | 'new' | string;
  shift?: number;
}

export interface LandingData {
  personal_playlists: PersonalPlaylist[];
  chart_tracks: ChartTrack[];
  new_releases: Album[];
}

export interface AuthStatus {
  authenticated: boolean;
  uid?: number;
  login?: string;
  name?: string;
  token?: string;
}

export type CacheMode = 'liked_only' | 'all' | 'manual';

export interface CacheStats {
  count: number;
  total_bytes: number;
  formatted_size: string;
  pinned_count?: number;
  pinned_bytes?: number;
  formatted_pinned_size?: string;
  cache_mode?: CacheMode | string;
  cache_limit_mb?: number;
}

export interface CachedTrackIds {
  cached_ids: string[];
  pinned_ids: string[];
}

export interface CustomWaveOptions {
  activity?: string;
  mood?: string;
  character?: string;
  language?: string;
}

export type RepeatMode = 'off' | 'all' | 'one';

export function formatCoverUrl(uri?: string, size = '200x200'): string {
  if (!uri) return '';
  const url = uri.startsWith('http') ? uri : `https://${uri}`;
  return url.replace('%%', size);
}

export type AudioQuality = 'hq_320' | 'medium_192' | 'low_128' | 'lossless';

export type EqualizerPreset =
  | 'flat'
  | 'bass_boost'
  | 'vocal_boost'
  | 'rock'
  | 'electronic'
  | 'acoustic'
  | 'chill'
  | 'custom';

export interface EqualizerSettings {
  enabled: boolean;
  preAmp: number;
  bands: number[];
  preset: EqualizerPreset;
}

export interface WaveSettings {
  activity?: string;
  character?: string;
  mood?: string;
  language?: string;
}

export type ViewMode = 'full' | 'mini' | 'docked';
export type SceneMode = 'default' | 'concentration' | 'workout' | 'relax';

export interface ExternalArtistMeta {
  found: boolean;
  artist_type?: string;
  country?: string;
  area?: string;
  begin_year?: string;
  end_year?: string;
  ended: boolean;
  tags: string[];
  summary?: string;
  wikipedia_url?: string;
}

export interface ExternalAlbumMeta {
  found: boolean;
  release_type?: string;
  first_release_date?: string;
  tags: string[];
  disambiguation?: string;
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
}

