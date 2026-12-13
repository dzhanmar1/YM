import { invoke, isTauri } from '@tauri-apps/api/core';
import type {
  AlbumDetails,
  AppUpdateInfo,
  Artist,
  ArtistDetails,
  AuthStatus,
  CacheMode,
  CacheStats,
  CachedTrackIds,
  CustomWaveOptions,
  ExternalAlbumMeta,
  ExternalArtistMeta,
  LandingData,
  LikedTrackRef,
  PlayAudioParams,
  Playlist,
  RotorStation,
  SearchResults,
  StreamInfo,
  SyncedLyrics,
  TrackItem,
  YandexHistoryItem,
} from '../types';
import * as web from './webAdapter';

export type { CustomWaveOptions, PlayAudioParams, YandexHistoryItem };

function normalizeRotorStation(station: RotorStation): RotorStation {
  const sid = station.radio_session_id || station.radioSessionId || undefined;
  return {
    ...station,
    radio_session_id: sid,
    radioSessionId: sid,
  };
}

// Auth
export async function login(token: string): Promise<AuthStatus> {
  if (!isTauri()) return web.login(token);
  return invoke('cmd_login', { token });
}

export async function checkAuth(): Promise<AuthStatus> {
  if (!isTauri()) return web.checkAuth();
  return invoke('cmd_check_auth');
}

export async function logout(): Promise<void> {
  if (!isTauri()) return web.logout();
  return invoke('cmd_logout');
}

export async function extractTokenFromCookies(cookies: string): Promise<string> {
  if (!isTauri()) return web.extractTokenFromCookies(cookies);
  return invoke('cmd_extract_token_from_cookies', { cookies });
}

// Audio Stream & Cache
export async function getStreamUrl(trackId: string, liked?: boolean): Promise<string> {
  if (!isTauri()) return web.getStreamUrl(trackId);
  return invoke('cmd_get_stream_url', { trackId, liked: liked ?? false });
}

export async function getExternalProxyUrl(
  url: string,
  trackId?: string,
  liked?: boolean
): Promise<string> {
  if (!isTauri()) return web.getExternalProxyUrl(url);
  return invoke('cmd_get_external_proxy_url', {
    url,
    trackId: trackId ?? null,
    liked: liked ?? false,
  });
}

export function getPreResolvedWebExternalProxyUrl(url: string): string | null {
  if (isTauri()) return null;
  return web.buildWebExternalProxyUrl(url);
}

export function getPreResolvedWebStreamUrl(trackId: string): string | null {
  if (isTauri()) return null;
  return web.buildWebStreamUrl(trackId);
}

export async function getStreamInfo(trackId: string): Promise<StreamInfo> {
  if (!isTauri()) return web.getStreamInfo(trackId);
  return invoke('cmd_get_stream_info', { trackId });
}

export async function getAudioOutputDevice(): Promise<string | null> {
  if (!isTauri()) return web.getAudioOutputDevice();
  return invoke('cmd_get_audio_output_device');
}

export async function getCacheStats(): Promise<CacheStats> {
  if (!isTauri()) return web.getCacheStats();
  return invoke('cmd_get_cache_stats');
}

export async function setCacheSettings(mode: CacheMode, limitMb: number): Promise<CacheStats> {
  if (!isTauri()) return web.setCacheSettings(mode, limitMb);
  return invoke('cmd_set_cache_settings', { mode, limitMb });
}

export async function getCachedTrackIds(): Promise<CachedTrackIds> {
  if (!isTauri()) return web.getCachedTrackIds();
  return invoke('cmd_get_cached_track_ids');
}

export async function cacheTrackManual(trackId: string, externalUrl?: string): Promise<void> {
  if (!isTauri()) return web.cacheTrackManual(trackId);
  return invoke('cmd_cache_track_manual', { trackId, externalUrl: externalUrl ?? null });
}

export async function removeCachedTrack(trackId: string): Promise<void> {
  if (!isTauri()) return web.removeCachedTrack(trackId);
  return invoke('cmd_remove_cached_track', { trackId });
}

export async function clearCache(keepPinned = false): Promise<void> {
  if (!isTauri()) return web.clearCache();
  return invoke('cmd_clear_cache', { keepPinned });
}

// Lyrics
export async function getLyrics(
  trackId: string,
  trackTitle?: string,
  artistName?: string,
  durationSeconds?: number
): Promise<SyncedLyrics> {
  if (!isTauri()) return web.getLyrics(trackId, trackTitle, artistName, durationSeconds);
  return invoke('cmd_get_lyrics', { trackId });
}

// Rotor («Моя волна»)
export async function startMyWave(): Promise<RotorStation> {
  if (!isTauri()) return normalizeRotorStation(await web.startMyWave());
  return normalizeRotorStation(await invoke<RotorStation>('cmd_start_my_wave'));
}

export async function getStationTracks(
  stationId: string,
  lastTrackId?: string,
  radioSessionId?: string,
  queue?: string[]
): Promise<RotorStation> {
  if (!isTauri()) {
    return normalizeRotorStation(
      await web.getStationTracks(stationId, lastTrackId, radioSessionId, queue)
    );
  }
  return normalizeRotorStation(
    await invoke<RotorStation>('cmd_get_station_tracks', {
      stationId,
      lastTrackId: lastTrackId || null,
      radioSessionId: radioSessionId || null,
      queue: queue && queue.length > 0 ? queue : null,
    })
  );
}

export async function getRotorSessionTracks(
  radioSessionId: string,
  queue: string[],
  stationId?: string
): Promise<RotorStation> {
  if (!isTauri()) {
    return normalizeRotorStation(await web.getRotorSessionTracks(radioSessionId, queue, stationId));
  }
  return normalizeRotorStation(
    await invoke<RotorStation>('cmd_get_rotor_session_tracks', {
      radioSessionId,
      queue,
      stationId: stationId || null,
    })
  );
}

export async function sendRotorFeedback(
  stationId: string,
  batchId: string,
  trackId: string,
  albumId?: string,
  feedbackType = 'trackStarted',
  totalPlayedSeconds?: number,
  radioSessionId?: string
): Promise<void> {
  if (!isTauri()) {
    return web.sendRotorFeedback(
      stationId,
      batchId,
      trackId,
      albumId,
      feedbackType,
      totalPlayedSeconds,
      radioSessionId
    );
  }
  return invoke('cmd_send_rotor_feedback', {
    stationId,
    batchId,
    trackId,
    albumId: albumId || null,
    feedbackType,
    totalPlayedSeconds: totalPlayedSeconds || null,
    radioSessionId: radioSessionId || null,
  });
}

// Official Yandex Listening History Sync & History Fetch
export async function reportPlayAudio(params: PlayAudioParams): Promise<void> {
  if (!isTauri()) return web.reportPlayAudio(params);
  try {
    await invoke('cmd_report_play_audio', { params });
  } catch (err) {
    console.warn('[reportPlayAudio] Tauri command failed:', err);
  }
}

export async function getYandexHistory(): Promise<YandexHistoryItem[]> {
  if (!isTauri()) return web.getYandexHistory();
  try {
    return await invoke<YandexHistoryItem[]>('cmd_get_yandex_history');
  } catch {
    return [];
  }
}

// Library & Search
export async function getLikedTrackIds(): Promise<LikedTrackRef[]> {
  if (!isTauri()) return web.getLikedTrackIds();
  return invoke('cmd_get_liked_track_ids');
}

export async function getTracksByIds(ids: string[]): Promise<TrackItem[]> {
  if (!isTauri()) return web.getTracksByIds(ids);
  return invoke('cmd_get_tracks_by_ids', { ids });
}

export async function getLikedTracks(): Promise<TrackItem[]> {
  if (!isTauri()) return web.getLikedTracks();
  return invoke('cmd_get_liked_tracks');
}

export async function likeTrack(trackId: string): Promise<void> {
  if (!isTauri()) return web.likeTrack(trackId);
  return invoke('cmd_like_track', { trackId });
}

export async function unlikeTrack(trackId: string): Promise<void> {
  if (!isTauri()) return web.unlikeTrack(trackId);
  return invoke('cmd_unlike_track', { trackId });
}

export async function getLanding(): Promise<LandingData> {
  if (!isTauri()) return web.getLanding();
  return invoke('cmd_get_landing');
}

export async function getUserPlaylists(): Promise<Playlist[]> {
  if (!isTauri()) return web.getUserPlaylists();
  return invoke('cmd_get_user_playlists');
}

export async function getPlaylistTracks(kind: number, owner?: string): Promise<TrackItem[]> {
  if (!isTauri()) return web.getPlaylistTracks(kind, owner);
  return invoke('cmd_get_playlist_tracks', { kind, owner: owner || null });
}

export async function startEntityWave(entityType: string, entityId: string): Promise<RotorStation> {
  if (!isTauri()) return normalizeRotorStation(await web.startEntityWave(entityType, entityId));
  return normalizeRotorStation(
    await invoke<RotorStation>('cmd_start_entity_wave', { entityType, entityId })
  );
}

export async function searchMusic(query: string): Promise<SearchResults> {
  if (!isTauri()) return web.searchMusic(query);
  return invoke('cmd_search', { query });
}

export async function getSuggestions(query: string): Promise<string[]> {
  if (!isTauri()) return web.getSuggestions(query);
  return invoke('cmd_get_suggestions', { query });
}

// Custom Wave
export async function startCustomWave(
  options: CustomWaveOptions
): Promise<RotorStation> {
  if (!isTauri()) return normalizeRotorStation(await web.startCustomWave(options));
  return normalizeRotorStation(await invoke<RotorStation>('cmd_start_custom_wave', { options }));
}

// Audio Quality & Equalizer
export async function setAudioQuality(quality: string): Promise<void> {
  if (!isTauri()) return web.setAudioQuality(quality);
  return invoke('cmd_set_audio_quality', { quality });
}

export async function getAudioQuality(): Promise<string> {
  if (!isTauri()) return web.getAudioQuality();
  return invoke('cmd_get_audio_quality');
}

export async function saveEqualizer(settingsJson: string): Promise<void> {
  if (!isTauri()) return web.saveEqualizer(settingsJson);
  return invoke('cmd_save_equalizer', { settingsJson });
}

export async function loadEqualizer(): Promise<string | null> {
  if (!isTauri()) return web.loadEqualizer();
  return invoke('cmd_load_equalizer');
}

// Artist, Album & Album Likes
export async function getArtistDetails(artistId: string): Promise<ArtistDetails> {
  if (!isTauri()) return web.getArtistDetails(artistId);
  return invoke('cmd_get_artist', { artistId });
}

export async function getAlbumDetails(albumId: string): Promise<AlbumDetails> {
  if (!isTauri()) return web.getAlbumDetails(albumId);
  return invoke('cmd_get_album', { albumId });
}

export async function getLikedArtists(): Promise<Artist[]> {
  if (!isTauri()) return web.getLikedArtists();
  return invoke('cmd_get_liked_artists');
}

export async function getSimilarTracks(trackId: string): Promise<TrackItem[]> {
  if (!isTauri()) return web.getSimilarTracks(trackId);
  return invoke('cmd_get_similar_tracks', { trackId });
}

export async function getLikedAlbumIds(): Promise<string[]> {
  if (!isTauri()) return web.getLikedAlbumIds();
  return invoke('cmd_get_liked_album_ids');
}

export async function likeAlbum(albumId: string): Promise<void> {
  if (!isTauri()) return web.likeAlbum(albumId);
  return invoke('cmd_like_album', { albumId });
}

export async function unlikeAlbum(albumId: string): Promise<void> {
  if (!isTauri()) return web.unlikeAlbum(albumId);
  return invoke('cmd_unlike_album', { albumId });
}

// Updates
export async function checkGithubRelease(): Promise<AppUpdateInfo> {
  if (!isTauri()) return web.checkGithubRelease();
  return invoke('cmd_check_github_release');
}

export async function downloadReleaseAsset(url: string, assetName: string): Promise<string> {
  if (!isTauri()) throw new Error('Desktop only');
  return invoke('cmd_download_release_asset', { url, assetName });
}

// External Metadata (MusicBrainz + Wikipedia)
export async function getArtistExternalMeta(name: string): Promise<ExternalArtistMeta> {
  if (!isTauri()) return web.getArtistExternalMeta(name);
  try {
    return await invoke('cmd_get_artist_meta', { name });
  } catch {
    return { found: false, ended: false, tags: [] };
  }
}

export async function getAlbumExternalMeta(
  title: string,
  artist: string
): Promise<ExternalAlbumMeta> {
  if (!isTauri()) return web.getAlbumExternalMeta(title, artist);
  try {
    return await invoke('cmd_get_album_meta', { title, artist });
  } catch {
    return { found: false, tags: [] };
  }
}

// Discord Rich Presence (Desktop only)
export async function discordRpcUpdate(params: {
  clientId: string;
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
}): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke('cmd_discord_rpc_update', {
      clientId: params.clientId,
      title: params.title,
      artist: params.artist,
      album: params.album,
      coverUrl: params.coverUrl,
      isPlaying: params.isPlaying,
      positionSec: params.positionSec,
      durationSec: params.durationSec,
    });
  } catch {}
}

export async function discordRpcClear(): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke('cmd_discord_rpc_clear');
  } catch {}
}
