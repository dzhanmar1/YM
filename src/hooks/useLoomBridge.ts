import { useEffect, useRef } from 'react';
import * as api from '../api';
import { useLyricsStore } from '../store/lyricsStore';
import { usePlayerStore } from '../store/playerStore';
import { formatCoverUrl, type CustomWaveOptions, type SyncedLyrics, type TrackItem } from '../types';

export interface LoomLyricsLine {
  timeMs: number;
  text: string;
}

export interface LoomLyricsPayload {
  trackKey: string;
  synced: boolean;
  lines: LoomLyricsLine[];
  plain: string;
}

export interface LoomTrackSummary {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverUrl: string;
  liked: boolean;
}

export interface LoomPlaylistSummary {
  kind: number;
  ownerUid: string;
  title: string;
  description: string;
  trackCount: number;
  coverUrl: string;
}

export interface LoomWaveMood {
  id: string;
  label: string;
}

export interface LoomHomePayload {
  playlists: LoomPlaylistSummary[];
  moods: LoomWaveMood[];
}

export interface LoomPlaylistTracksPayload {
  kind: number;
  ownerUid: string;
  title: string;
  coverUrl: string;
  tracks: LoomTrackSummary[];
}

export interface LoomMediaState {
  playing: boolean;
  trackId: string | null;
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  progress: number;
  duration: number;
  volume: number;
  muted: boolean;
  liked: boolean;
  hasLyrics: boolean;
  source: 'yandex' | 'loom-cloud';
}

export interface LoomPlayExternalOptions {
  url: string;
  title?: string;
  artist?: string;
  album?: string;
  coverUrl?: string;
  durationMs?: number;
}

export interface YmLoomBridgeApi {
  play: () => Promise<void>;
  pause: () => void;
  toggle: () => Promise<void>;
  next: () => Promise<void>;
  prev: () => void;
  seek: (sec: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleLike: () => Promise<void>;
  startWave: () => Promise<void>;
  setWaveMood: (mood: string) => Promise<boolean>;
  getHome: () => Promise<LoomHomePayload>;
  getPlaylists: () => Promise<LoomPlaylistSummary[]>;
  getPlaylistTracks: (kind: number, ownerUid?: string) => Promise<LoomPlaylistTracksPayload>;
  playPlaylist: (kind: number, ownerUid?: string, startIndex?: number) => Promise<boolean>;
  searchTracks: (query: string) => Promise<LoomTrackSummary[]>;
  getLikes: () => Promise<LoomTrackSummary[]>;
  playTrackById: (id: string) => Promise<boolean>;
  getLyrics: (force?: boolean) => Promise<LoomLyricsPayload | null>;
  playExternal: (options: LoomPlayExternalOptions) => Promise<void>;
  getState: () => LoomMediaState;
}

interface LoomHostMediaBridge {
  onState?: (state: LoomMediaState) => void;
  onLyrics?: (lyrics: LoomLyricsPayload | null) => void;
}

declare global {
  interface Window {
    __LOOM_MEDIA_BRIDGE__?: LoomHostMediaBridge;
    __LOOM_BRIDGE__?: Record<string, unknown>;
    __YM_LOOM_BRIDGE__?: YmLoomBridgeApi;
  }
}

const LOOM_EMBED_STORAGE_KEY = 'ym_loom_embed';
const PROGRESS_THROTTLE_MS = 250;
const MAX_KNOWN_TRACKS = 300;
const MAX_SEARCH_RESULTS = 20;
const MAX_LIKES_RESULTS = 50;
const MAX_HOME_PLAYLISTS = 30;
const MAX_USER_PLAYLISTS = 60;
const MAX_PLAYLIST_TRACKS = 100;
const MAX_LYRICS_LINES = 300;
const MAX_LYRICS_PLAIN_LEN = 12000;

const WAVE_MOODS: LoomWaveMood[] = [
  { id: 'favorite', label: 'Любимое' },
  { id: 'discover', label: 'Незнакомое' },
  { id: 'popular', label: 'Популярное' },
  { id: 'energy', label: 'Бодрое' },
  { id: 'happy', label: 'Радостное' },
  { id: 'calm', label: 'Спокойное' },
  { id: 'sad', label: 'Грустное' },
];

const knownTracksCache = new Map<string, { track: TrackItem; queue?: TrackItem[] }>();
const playlistMetaCache = new Map<string, { title: string; coverUrl: string }>();

function playlistCacheKey(kind: number, ownerUid?: string): string {
  return `${(ownerUid || '').trim()}:${kind}`;
}

function rememberPlaylistMeta(kind: number, ownerUid: string, title: string, coverUrl: string): void {
  if (!Number.isFinite(kind) || kind <= 0) return;
  playlistMetaCache.set(playlistCacheKey(kind, ownerUid), { title, coverUrl });
}

function mapWaveMoodOptions(rawMood: string): CustomWaveOptions | null {
  switch (rawMood.trim().toLowerCase()) {
    case 'favorite':
      return { character: 'favorite' };
    case 'discover':
      return { character: 'discover' };
    case 'popular':
      return { character: 'popular' };
    case 'energy':
    case 'active':
      return { mood: 'active' };
    case 'happy':
    case 'fun':
      return { mood: 'fun' };
    case 'calm':
      return { mood: 'calm' };
    case 'sad':
      return { mood: 'sad' };
    default:
      return null;
  }
}
let lastLyricsTrackId: string | null = null;
let cachedLyricsPayload: LoomLyricsPayload | null = null;
let lastEmittedLyricsSig = '';
let pendingLyricsTrackId: string | null = null;

function rememberTracks(tracks: TrackItem[], includeQueue = true): void {
  const queueRef = includeQueue ? tracks : undefined;
  for (const track of tracks) {
    if (!track?.id) continue;
    const key = String(track.id);
    if (knownTracksCache.has(key)) {
      knownTracksCache.delete(key);
    }
    knownTracksCache.set(key, { track, queue: queueRef });
    while (knownTracksCache.size > MAX_KNOWN_TRACKS) {
      const oldestKey = knownTracksCache.keys().next().value;
      if (oldestKey === undefined) break;
      knownTracksCache.delete(oldestKey);
    }
  }
}

function isCloudTrack(track: TrackItem | null | undefined): boolean {
  return Boolean(track && (track.source === 'loom-cloud' || track.external_url));
}

function toArtistString(track: TrackItem | null | undefined): string {
  if (!track?.artists) return '';
  return Array.isArray(track.artists) ? track.artists.join(', ') : String(track.artists);
}

function resolveCoverUrl(uri?: string): string {
  if (!uri) return '';
  if (uri.startsWith('http://') || uri.startsWith('https://') || uri.startsWith('/')) {
    return uri.includes('%%') ? formatCoverUrl(uri, '200x200') : uri;
  }
  return formatCoverUrl(uri, '200x200');
}

function toTrackSummary(track: TrackItem, likedIds?: Set<string>): LoomTrackSummary {
  const id = String(track.id);
  return {
    id,
    title: track.title || '',
    artist: toArtistString(track),
    album: track.album_title || '',
    duration: track.duration_ms && track.duration_ms > 0 ? Math.round(track.duration_ms / 1000) : 0,
    coverUrl: resolveCoverUrl(track.cover_uri),
    liked: Boolean(likedIds?.has(id)),
  };
}

function toLyricsPayload(trackId: string, raw: SyncedLyrics | null | undefined): LoomLyricsPayload | null {
  if (!raw) return null;
  const lines: LoomLyricsLine[] = Array.isArray(raw.lines)
    ? raw.lines
        .slice(0, MAX_LYRICS_LINES)
        .filter((l) => l && typeof l.text === 'string')
        .map((l) => ({
          timeMs: Number.isFinite(l.time_ms) ? Math.max(0, Math.round(l.time_ms)) : 0,
          text: l.text.slice(0, 320),
        }))
    : [];
  const plain = typeof raw.raw_text === 'string' ? raw.raw_text.slice(0, MAX_LYRICS_PLAIN_LEN) : '';
  if (lines.length === 0 && !plain.trim()) return null;
  return {
    trackKey: trackId,
    synced: Boolean(raw.is_synced && lines.length > 0),
    lines,
    plain,
  };
}

function hasUsableLyrics(payload: LoomLyricsPayload | null, trackId: string | null): boolean {
  return Boolean(
    trackId &&
      payload &&
      payload.trackKey === trackId &&
      (payload.lines.length > 0 || payload.plain.trim().length > 0)
  );
}

export function isLoomEmbedded(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const paramVal = params.get('loom');
    if (paramVal === '1') {
      sessionStorage.setItem(LOOM_EMBED_STORAGE_KEY, '1');
      return true;
    }
    if (paramVal === '0') {
      sessionStorage.removeItem(LOOM_EMBED_STORAGE_KEY);
      return false;
    }
    if (sessionStorage.getItem(LOOM_EMBED_STORAGE_KEY) === '1') {
      return true;
    }
  } catch {
    // Ignore URL/storage access errors
  }
  return Boolean(window.__LOOM_MEDIA_BRIDGE__ || window.__LOOM_BRIDGE__);
}

export function syncLoomDataset(): boolean {
  const embedded = isLoomEmbedded();
  if (typeof document !== 'undefined') {
    if (embedded) {
      document.documentElement.dataset.loom = '1';
    } else {
      delete document.documentElement.dataset.loom;
    }
  }
  return embedded;
}

function isAllowedExternalUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractTitleFromUrl(url: string): string {
  try {
    const parsed = new URL(url, window.location.origin);
    const nameParam = parsed.searchParams.get('name');
    if (nameParam && nameParam.trim()) return nameParam.trim();
    const lastSeg = parsed.pathname.split('/').filter(Boolean).pop();
    if (lastSeg && lastSeg !== 'content') {
      return decodeURIComponent(lastSeg);
    }
  } catch {
    // Ignore parse errors
  }
  return 'Аудио из Облака Loom';
}

function buildMediaState(): LoomMediaState {
  const s = usePlayerStore.getState();
  const track = s.currentTrack;
  const trackId = track?.id ? String(track.id) : null;
  const artist = toArtistString(track);
  const coverUrl = resolveCoverUrl(track?.cover_uri);
  const liked = Boolean(trackId && s.likedIds?.has(trackId));
  const source: 'yandex' | 'loom-cloud' = isCloudTrack(track) ? 'loom-cloud' : 'yandex';

  return {
    playing: Boolean(s.isPlaying),
    trackId,
    title: track?.title || '',
    artist,
    album: track?.album_title || '',
    coverUrl,
    progress: Number.isFinite(s.currentTime) ? s.currentTime : 0,
    duration:
      Number.isFinite(s.duration) && s.duration > 0
        ? s.duration
        : track?.duration_ms
        ? track.duration_ms / 1000
        : 0,
    volume: Number.isFinite(s.volume) ? s.volume : 0.8,
    muted: Boolean(s.isMuted),
    liked,
    hasLyrics: hasUsableLyrics(cachedLyricsPayload, trackId),
    source,
  };
}

function postBridgeMessage(message: Record<string, unknown>): void {
  try {
    window.postMessage(message, '*');
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(message, '*');
    }
  } catch {
    // Ignore cross-frame postMessage errors
  }
}

function emitMediaState(state: LoomMediaState): void {
  try {
    window.__LOOM_MEDIA_BRIDGE__?.onState?.(state);
  } catch {
    // Ignore host callback errors
  }
  postBridgeMessage({ type: 'ym:media:state', state, ...state });
}

function emitLyrics(payload: LoomLyricsPayload | null, force = false): void {
  const sig = payload
    ? JSON.stringify([payload.trackKey, payload.synced, payload.lines.length, payload.plain.length])
    : 'null';
  if (!force && sig === lastEmittedLyricsSig) return;
  lastEmittedLyricsSig = sig;
  try {
    window.__LOOM_MEDIA_BRIDGE__?.onLyrics?.(payload);
  } catch {
    // Ignore host callback errors
  }
  postBridgeMessage({ type: 'ym:media:lyrics', lyrics: payload });
}

function syncLyricsFromStore(forceEmit = false): void {
  const player = usePlayerStore.getState();
  const track = player.currentTrack;
  const trackId = track?.id && !isCloudTrack(track) ? String(track.id) : null;

  if (trackId !== lastLyricsTrackId) {
    lastLyricsTrackId = trackId;
    cachedLyricsPayload = null;
    pendingLyricsTrackId = null;
    emitLyrics(null, forceEmit);
  }

  if (!trackId) return;

  const lyricsState = useLyricsStore.getState();
  if (lyricsState.isLoading) {
    pendingLyricsTrackId = trackId;
    return;
  }

  if (lyricsState.lyrics && (pendingLyricsTrackId === trackId || cachedLyricsPayload?.trackKey !== trackId)) {
    const payload = toLyricsPayload(trackId, lyricsState.lyrics);
    pendingLyricsTrackId = null;
    if (payload) {
      cachedLyricsPayload = payload;
      emitLyrics(payload, forceEmit);
    }
  }
}

async function fetchLyricsForCurrentTrack(force = false): Promise<LoomLyricsPayload | null> {
  const player = usePlayerStore.getState();
  const track = player.currentTrack;
  if (!track?.id || isCloudTrack(track)) {
    return null;
  }
  const trackId = String(track.id);

  if (!force && cachedLyricsPayload && cachedLyricsPayload.trackKey === trackId) {
    emitLyrics(cachedLyricsPayload, true);
    return cachedLyricsPayload;
  }

  if (!force) {
    const lyricsState = useLyricsStore.getState();
    if (!lyricsState.isLoading && lyricsState.lyrics && pendingLyricsTrackId === null && lastLyricsTrackId === trackId) {
      const fromStore = toLyricsPayload(trackId, lyricsState.lyrics);
      if (fromStore) {
        cachedLyricsPayload = fromStore;
        emitLyrics(fromStore, true);
        return fromStore;
      }
    }
  }

  const durationSec =
    Number.isFinite(player.duration) && player.duration > 0
      ? Math.round(player.duration)
      : track.duration_ms && track.duration_ms > 0
      ? Math.round(track.duration_ms / 1000)
      : undefined;

  try {
    const raw = await api.getLyrics(trackId, track.title, track.artists?.[0], durationSec);
    const currentId = usePlayerStore.getState().currentTrack?.id;
    if (!currentId || String(currentId) !== trackId) {
      return null;
    }
    const payload = toLyricsPayload(trackId, raw);
    lastLyricsTrackId = trackId;
    cachedLyricsPayload = payload;
    emitLyrics(payload, true);
    return payload;
  } catch (err) {
    console.warn('[Loom Bridge] Failed to fetch lyrics:', err);
    return null;
  }
}

async function playExternalCloudAudio(options: LoomPlayExternalOptions): Promise<void> {
  if (!options || !isAllowedExternalUrl(options.url)) {
    console.warn('[Loom Bridge] Rejected invalid external audio URL');
    return;
  }
  const url = options.url.trim();
  const title = (options.title || '').trim() || extractTitleFromUrl(url);
  const artist = (options.artist || '').trim() || 'Loom Облако';
  const album = (options.album || '').trim() || 'Облако Loom';
  const track: TrackItem = {
    id: `loom-cloud:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    title,
    artists: [artist],
    album_title: album,
    cover_uri: options.coverUrl,
    duration_ms: typeof options.durationMs === 'number' && options.durationMs > 0 ? options.durationMs : 0,
    available: true,
    external_url: url,
    source: 'loom-cloud',
  };
  await usePlayerStore.getState().playTrack(track, [track], 0, false, 'Loom Облако');
}

function createBridgeApi(): YmLoomBridgeApi {
  return {
    play: async () => {
      const s = usePlayerStore.getState();
      if (!s.isPlaying) {
        await s.togglePlay();
      }
    },
    pause: () => {
      const s = usePlayerStore.getState();
      if (s.isPlaying) {
        s.setPlaying(false);
      }
    },
    toggle: async () => {
      await usePlayerStore.getState().togglePlay();
    },
    next: async () => {
      await usePlayerStore.getState().playNext();
    },
    prev: () => {
      usePlayerStore.getState().playPrev();
    },
    seek: (sec: number) => {
      if (typeof sec === 'number' && Number.isFinite(sec)) {
        usePlayerStore.getState().seek(Math.max(0, sec));
      }
    },
    setVolume: (volume: number) => {
      if (typeof volume === 'number' && Number.isFinite(volume)) {
        usePlayerStore.getState().setVolume(Math.max(0, Math.min(1, volume)));
      }
    },
    toggleMute: () => {
      usePlayerStore.getState().toggleMute();
    },
    toggleLike: async () => {
      const s = usePlayerStore.getState();
      if (s.currentTrack && !isCloudTrack(s.currentTrack)) {
        await s.toggleLike(s.currentTrack);
      }
    },
    startWave: async () => {
      const s = usePlayerStore.getState();
      if (typeof s.startWave === 'function') {
        await s.startWave();
      }
    },
    setWaveMood: async (mood: string) => {
      const normalized = typeof mood === 'string' ? mood.trim().toLowerCase() : '';
      const s = usePlayerStore.getState();
      if (!normalized || normalized === 'default' || normalized === 'all' || normalized === 'wave') {
        if (typeof s.startWave === 'function') {
          await s.startWave();
          return true;
        }
        return false;
      }
      const opts = mapWaveMoodOptions(normalized);
      if (!opts || typeof s.startCustomWave !== 'function') return false;
      await s.startCustomWave(opts);
      return true;
    },
    getHome: async () => {
      try {
        const landing = await api.getLanding();
        const raw = Array.isArray(landing?.personal_playlists)
          ? landing.personal_playlists.slice(0, MAX_HOME_PLAYLISTS)
          : [];
        const playlists: LoomPlaylistSummary[] = raw
          .filter((p) => p && Number.isFinite(p.kind) && p.kind > 0)
          .map((p) => {
            const ownerUid = typeof p.owner_login === 'string' ? p.owner_login.trim() : '';
            const title = p.title || p.header || 'Плейлист';
            const coverUrl = resolveCoverUrl(p.cover_uri);
            rememberPlaylistMeta(p.kind, ownerUid, title, coverUrl);
            return {
              kind: p.kind,
              ownerUid,
              title,
              description: p.description || '',
              trackCount: typeof p.track_count === 'number' && p.track_count > 0 ? p.track_count : 0,
              coverUrl,
            };
          });
        return { playlists, moods: WAVE_MOODS.map((m) => ({ ...m })) };
      } catch (err) {
        console.warn('[Loom Bridge] getHome failed:', err);
        return { playlists: [], moods: WAVE_MOODS.map((m) => ({ ...m })) };
      }
    },
    getPlaylists: async () => {
      try {
        const list = await api.getUserPlaylists();
        const raw = Array.isArray(list) ? list.slice(0, MAX_USER_PLAYLISTS) : [];
        return raw
          .filter((p) => p && Number.isFinite(p.kind) && p.kind > 0)
          .map((p) => {
            const title = p.title || 'Плейлист';
            const coverUrl = resolveCoverUrl(p.cover_uri);
            rememberPlaylistMeta(p.kind, '', title, coverUrl);
            return {
              kind: p.kind,
              ownerUid: '',
              title,
              description: '',
              trackCount: typeof p.track_count === 'number' && p.track_count > 0 ? p.track_count : 0,
              coverUrl,
            };
          });
      } catch (err) {
        console.warn('[Loom Bridge] getPlaylists failed:', err);
        return [];
      }
    },
    getPlaylistTracks: async (kind: number, ownerUid?: string) => {
      const targetKind = Math.round(Number(kind));
      const cleanOwner = typeof ownerUid === 'string' ? ownerUid.trim() : '';
      if (!Number.isFinite(targetKind) || targetKind <= 0) {
        return { kind: 0, ownerUid: cleanOwner, title: '', coverUrl: '', tracks: [] };
      }
      const meta = playlistMetaCache.get(playlistCacheKey(targetKind, cleanOwner));
      try {
        const raw = await api.getPlaylistTracks(targetKind, cleanOwner || undefined);
        const sliced = Array.isArray(raw) ? raw.slice(0, MAX_PLAYLIST_TRACKS) : [];
        rememberTracks(sliced, true);
        const likedIds = usePlayerStore.getState().likedIds;
        const tracks = sliced.map((t) => toTrackSummary(t, likedIds));
        return {
          kind: targetKind,
          ownerUid: cleanOwner,
          title: meta?.title || 'Плейлист',
          coverUrl: meta?.coverUrl || tracks[0]?.coverUrl || '',
          tracks,
        };
      } catch (err) {
        console.warn('[Loom Bridge] getPlaylistTracks failed:', err);
        return {
          kind: targetKind,
          ownerUid: cleanOwner,
          title: meta?.title || 'Плейлист',
          coverUrl: meta?.coverUrl || '',
          tracks: [],
        };
      }
    },
    playPlaylist: async (kind: number, ownerUid?: string, startIndex = 0) => {
      const targetKind = Math.round(Number(kind));
      const cleanOwner = typeof ownerUid === 'string' ? ownerUid.trim() : '';
      if (!Number.isFinite(targetKind) || targetKind <= 0) return false;
      try {
        const tracks = await api.getPlaylistTracks(targetKind, cleanOwner || undefined);
        if (!Array.isArray(tracks) || tracks.length === 0) return false;
        rememberTracks(tracks, true);
        const idx =
          typeof startIndex === 'number' && Number.isFinite(startIndex)
            ? Math.max(0, Math.min(tracks.length - 1, Math.floor(startIndex)))
            : 0;
        const meta = playlistMetaCache.get(playlistCacheKey(targetKind, cleanOwner));
        await usePlayerStore
          .getState()
          .playTrack(tracks[idx], tracks, idx, false, meta?.title || 'Плейлист');
        return true;
      } catch (err) {
        console.warn('[Loom Bridge] playPlaylist failed:', err);
        return false;
      }
    },
    searchTracks: async (query: string) => {
      const trimmed = typeof query === 'string' ? query.trim() : '';
      if (!trimmed) return [];
      try {
        const res = await api.searchMusic(trimmed);
        const tracks = Array.isArray(res?.tracks) ? res.tracks.slice(0, MAX_SEARCH_RESULTS) : [];
        rememberTracks(tracks, true);
        const likedIds = usePlayerStore.getState().likedIds;
        return tracks.map((t) => toTrackSummary(t, likedIds));
      } catch (err) {
        console.warn('[Loom Bridge] searchTracks failed:', err);
        return [];
      }
    },
    getLikes: async () => {
      try {
        const tracks = await api.getLikedTracks();
        const sliced = Array.isArray(tracks) ? tracks.slice(0, MAX_LIKES_RESULTS) : [];
        rememberTracks(sliced, true);
        const likedIds = new Set(usePlayerStore.getState().likedIds);
        for (const t of sliced) {
          if (t?.id) likedIds.add(String(t.id));
        }
        return sliced.map((t) => toTrackSummary(t, likedIds));
      } catch (err) {
        console.warn('[Loom Bridge] getLikes failed:', err);
        return [];
      }
    },
    playTrackById: async (id: string) => {
      const targetId = typeof id === 'string' ? id.trim() : '';
      if (!targetId) return false;
      const s = usePlayerStore.getState();

      const cached = knownTracksCache.get(targetId);
      if (cached) {
        const queue = cached.queue && cached.queue.length > 0 ? cached.queue : [cached.track];
        const idx = Math.max(
          0,
          queue.findIndex((t) => String(t.id) === targetId)
        );
        await s.playTrack(cached.track, queue, idx, false, 'Поиск Loom');
        return true;
      }

      const inQueueIdx = s.queue.findIndex((t) => String(t.id) === targetId);
      if (inQueueIdx >= 0) {
        await s.playTrack(s.queue[inQueueIdx], s.queue, inQueueIdx, false);
        return true;
      }

      const inHistory = s.history.find((t) => String(t.id) === targetId);
      if (inHistory) {
        await s.playTrack(inHistory, [inHistory], 0, false);
        return true;
      }

      try {
        const fetched = await api.getTracksByIds([targetId]);
        const track = Array.isArray(fetched) ? fetched.find((t) => String(t?.id) === targetId) || fetched[0] : undefined;
        if (!track) return false;
        rememberTracks([track], false);
        await s.playTrack(track, [track], 0, false, 'Поиск Loom');
        return true;
      } catch (err) {
        console.warn('[Loom Bridge] playTrackById failed:', err);
        return false;
      }
    },
    getLyrics: fetchLyricsForCurrentTrack,
    playExternal: playExternalCloudAudio,
    getState: buildMediaState,
  };
}

export function useLoomBridge(authenticated = true) {
  const handledPlayUrlRef = useRef(false);

  // Synchronize ?loom=1 dataset immediately on mount
  useEffect(() => {
    const embedded = syncLoomDataset();
    if (!embedded) return;

    const api = createBridgeApi();
    window.__YM_LOOM_BRIDGE__ = api;

    let lastEmittedAt = 0;
    let lastNonProgressSig = '';
    let throttleTimer: number | null = null;

    const makeSig = (st: LoomMediaState) =>
      JSON.stringify([
        st.playing,
        st.trackId,
        st.title,
        st.artist,
        st.album,
        st.coverUrl,
        Math.round(st.duration),
        Math.round(st.volume * 100),
        st.muted,
        st.liked,
        st.hasLyrics,
        st.source,
      ]);

    const emitNow = () => {
      if (throttleTimer !== null) {
        window.clearTimeout(throttleTimer);
        throttleTimer = null;
      }
      const nextState = buildMediaState();
      lastNonProgressSig = makeSig(nextState);
      lastEmittedAt = Date.now();
      emitMediaState(nextState);
    };

    syncLyricsFromStore(true);
    emitNow();

    const unsubscribe = usePlayerStore.subscribe(() => {
      syncLyricsFromStore(false);
      const nextState = buildMediaState();
      const sig = makeSig(nextState);

      if (sig !== lastNonProgressSig) {
        emitNow();
        return;
      }

      const elapsed = Date.now() - lastEmittedAt;
      if (elapsed >= PROGRESS_THROTTLE_MS) {
        emitNow();
      } else if (throttleTimer === null) {
        throttleTimer = window.setTimeout(emitNow, PROGRESS_THROTTLE_MS - elapsed);
      }
    });

    const unsubscribeLyrics = useLyricsStore.subscribe(() => {
      const prevHasLyrics = hasUsableLyrics(
        cachedLyricsPayload,
        usePlayerStore.getState().currentTrack?.id
          ? String(usePlayerStore.getState().currentTrack?.id)
          : null
      );
      syncLyricsFromStore(false);
      const nextState = buildMediaState();
      if (nextState.hasLyrics !== prevHasLyrics) {
        emitNow();
      }
    });

    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object' || data.type !== 'loom:media:cmd') return;
      const cmd = typeof data.cmd === 'string' ? data.cmd : typeof data.action === 'string' ? data.action : '';
      if (!cmd) return;
      const reqId =
        typeof data.reqId === 'string'
          ? data.reqId
          : typeof data.req_id === 'string'
          ? data.req_id
          : null;

      void (async () => {
        try {
          switch (cmd) {
            case 'play':
              await api.play();
              break;
            case 'pause':
              api.pause();
              break;
            case 'toggle':
            case 'playpause':
              await api.toggle();
              break;
            case 'next':
              await api.next();
              break;
            case 'prev':
              api.prev();
              break;
            case 'seek': {
              const sec =
                typeof data.sec === 'number'
                  ? data.sec
                  : typeof data.time === 'number'
                  ? data.time
                  : typeof data.value === 'number'
                  ? data.value
                  : NaN;
              if (Number.isFinite(sec)) api.seek(sec);
              break;
            }
            case 'setVolume':
            case 'volume': {
              const raw =
                typeof data.volume === 'number'
                  ? data.volume
                  : typeof data.value === 'number'
                  ? data.value
                  : NaN;
              if (Number.isFinite(raw)) {
                api.setVolume(raw > 1 ? raw / 100 : raw);
              }
              break;
            }
            case 'toggleMute':
            case 'mute':
              api.toggleMute();
              break;
            case 'toggleLike':
            case 'toggle_like':
            case 'like':
              await api.toggleLike();
              break;
            case 'startWave':
            case 'start_wave':
              await api.startWave();
              break;
            case 'setWaveMood':
            case 'wave_mood':
            case 'waveMood': {
              const mood = typeof data.mood === 'string' ? data.mood : '';
              if (mood) {
                await api.setWaveMood(mood);
              }
              break;
            }
            case 'getHome':
            case 'get_home': {
              const home = await api.getHome();
              postBridgeMessage({
                type: 'ym:media:home_result',
                reqId,
                playlists: home.playlists,
                moods: home.moods,
              });
              break;
            }
            case 'getPlaylists':
            case 'get_playlists': {
              const playlists = await api.getPlaylists();
              postBridgeMessage({
                type: 'ym:media:playlists_result',
                reqId,
                playlists,
              });
              break;
            }
            case 'getPlaylistTracks':
            case 'get_playlist_tracks': {
              const kind = Number(data.kind);
              const ownerUid =
                typeof data.ownerUid === 'string'
                  ? data.ownerUid
                  : typeof data.owner_uid === 'string'
                  ? data.owner_uid
                  : typeof data.owner === 'string'
                  ? data.owner
                  : '';
              if (Number.isFinite(kind) && kind > 0) {
                const res = await api.getPlaylistTracks(kind, ownerUid || undefined);
                postBridgeMessage({
                  type: 'ym:media:playlist_tracks_result',
                  reqId,
                  kind: res.kind,
                  owner: res.ownerUid,
                  ownerUid: res.ownerUid,
                  title: res.title,
                  coverUrl: res.coverUrl,
                  tracks: res.tracks,
                });
              }
              break;
            }
            case 'playPlaylist':
            case 'play_playlist': {
              const kind = Number(data.kind);
              const ownerUid =
                typeof data.ownerUid === 'string'
                  ? data.ownerUid
                  : typeof data.owner_uid === 'string'
                  ? data.owner_uid
                  : typeof data.owner === 'string'
                  ? data.owner
                  : '';
              const startIndex = Number(data.startIndex ?? data.start_index ?? data.index ?? 0);
              if (Number.isFinite(kind) && kind > 0) {
                await api.playPlaylist(
                  kind,
                  ownerUid || undefined,
                  Number.isFinite(startIndex) ? startIndex : 0
                );
              }
              break;
            }
            case 'searchTracks':
            case 'search_tracks': {
              const query = typeof data.query === 'string' ? data.query : '';
              const tracks = await api.searchTracks(query);
              postBridgeMessage({
                type: 'ym:media:search_result',
                reqId,
                query,
                tracks,
              });
              break;
            }
            case 'getLikes':
            case 'get_likes': {
              const tracks = await api.getLikes();
              postBridgeMessage({
                type: 'ym:media:likes_result',
                reqId,
                tracks,
              });
              break;
            }
            case 'playTrackById':
            case 'play_track_by_id': {
              const id =
                typeof data.id === 'string'
                  ? data.id
                  : typeof data.trackId === 'string'
                  ? data.trackId
                  : typeof data.track_id === 'string'
                  ? data.track_id
                  : '';
              if (id) {
                await api.playTrackById(id);
              }
              break;
            }
            case 'getLyrics':
            case 'get_lyrics':
            case 'request_lyrics': {
              const force = Boolean(data.force);
              await api.getLyrics(force);
              break;
            }
            case 'playExternal': {
              const payload =
                data.payload && typeof data.payload === 'object' ? data.payload : data;
              if (typeof payload.url === 'string') {
                await api.playExternal({
                  url: payload.url,
                  title: typeof payload.title === 'string' ? payload.title : undefined,
                  artist: typeof payload.artist === 'string' ? payload.artist : undefined,
                  album: typeof payload.album === 'string' ? payload.album : undefined,
                  coverUrl: typeof payload.coverUrl === 'string' ? payload.coverUrl : undefined,
                  durationMs:
                    typeof payload.durationMs === 'number' ? payload.durationMs : undefined,
                });
              }
              break;
            }
            case 'getState':
              syncLyricsFromStore(true);
              emitNow();
              break;
            default:
              break;
          }
        } catch (err) {
          console.warn('[Loom Bridge] Command error:', cmd, err);
        }
      })();
    };

    window.addEventListener('message', handleMessage);

    return () => {
      unsubscribe();
      unsubscribeLyrics();
      window.removeEventListener('message', handleMessage);
      if (throttleTimer !== null) {
        window.clearTimeout(throttleTimer);
      }
      if (window.__YM_LOOM_BRIDGE__ === api) {
        delete window.__YM_LOOM_BRIDGE__;
      }
    };
  }, []);

  // Support launching external loom-cloud audio via ?playUrl=...&playTitle=...
  useEffect(() => {
    if (!authenticated || handledPlayUrlRef.current || typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const playUrl = params.get('playUrl');
      if (!playUrl) return;

      handledPlayUrlRef.current = true;
      const playTitle = params.get('playTitle') || undefined;
      const playArtist = params.get('playArtist') || undefined;

      // Strip playUrl from address bar so page reload doesn't replay unexpectedly
      params.delete('playUrl');
      params.delete('playTitle');
      params.delete('playArtist');
      const nextQs = params.toString();
      const nextUrl = `${window.location.pathname}${nextQs ? `?${nextQs}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', nextUrl);

      void playExternalCloudAudio({
        url: playUrl,
        title: playTitle,
        artist: playArtist,
      });
    } catch {
      // Ignore query param errors
    }
  }, [authenticated]);
}
