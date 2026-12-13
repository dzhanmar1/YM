import type { TrackItem } from '../types';

export type CensorReason = 'uncensored' | 'restored';

export interface CensorTrackEntry {
  trackId: string;
  audioUrl?: string;
  reason: CensorReason;
  title?: string;
  artists?: string[];
  artistIds?: string[];
  coverUrl?: string;
  albumId?: string;
  albumTitle?: string;
  durationMs?: number;
}

export interface CensorDbStats {
  loaded: boolean;
  trackCount: number;
  albumCount: number;
  updatedAt: number | null;
  source: string;
  error?: string;
}

export interface CensorAlbumEntry {
  albumId: string;
  title?: string;
  artists?: string[];
  artistIds?: string[];
  coverUrl?: string;
  trackIds: string[];
}

/**
 * External audio hostnames used by FckCensorData.
 * NOTE: raw.githubusercontent.com serves audio files without extension as
 * `application/octet-stream` with `X-Content-Type-Options: nosniff`, so audio
 * playback MUST go through the local/server Range-capable proxy which detects
 * MP3/FLAC/OGG magic bytes and sets an audio/* Content-Type.
 */
export const FCKCENSOR_AUDIO_HOSTS = [
  'raw.githubusercontent.com',
  'cdn.jsdelivr.net',
] as const;

const CACHE_STORAGE_KEY = 'ym_fckcensor_db_cache_v2';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const FETCH_TIMEOUT_MS = 5000;

interface RemoteSourceEndpoint {
  name: string;
  url: string;
  format: 'v2' | 'v1';
}

const REMOTE_ENDPOINTS: RemoteSourceEndpoint[] = [
  {
    name: 'jsdelivr-v2',
    url: 'https://cdn.jsdelivr.net/gh/Hazzz895/FckCensorData@main/list_v2.json',
    format: 'v2',
  },
  {
    name: 'github-raw-v2',
    url: 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/list_v2.json',
    format: 'v2',
  },
  {
    name: 'github-raw-v1',
    url: 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/list.json',
    format: 'v1',
  },
];

// Raw list_v2.json schema types (from Hazzz895/FckCensorData/list_v2.schema.json)
interface RawArtistRef {
  id?: string | number;
  name?: string;
}

interface RawTrackSpoof {
  title?: string;
  artists?: RawArtistRef[];
  coverUri?: string;
  durationMs?: number;
}

interface RawAlbumVolumeTrack {
  id?: string | number;
}

interface RawAlbumSpoof {
  title?: string;
  artists?: RawArtistRef[];
  coverUri?: string;
  volumes?: RawAlbumVolumeTrack[][];
}

interface RawStorageTrackRef {
  id: string | number;
  durationMs?: number;
}

interface RawStorageTrackReplacement {
  url: string | number;
  durationMs?: number;
}

interface RawTracksStorage {
  urlTemplate?: string;
  trackIds?: Array<number | string | RawStorageTrackRef>;
  tracks?: Record<string, string | number | RawStorageTrackReplacement>;
}

interface RawRemoteSource {
  supportedVersions?: string | string[];
  tracks?: Record<string, RawTrackSpoof>;
  albums?: Record<string, RawAlbumSpoof>;
  tracksStorages?: RawTracksStorage[];
}

interface RawListV2 {
  sources?: RawRemoteSource[];
}

interface RawListV1 {
  tracks?: Record<string, string>;
}

interface PersistedCensorCache {
  version: 2;
  updatedAt: number;
  source: string;
  tracks: Array<[string, CensorTrackEntry]>;
  albums: Array<[string, CensorAlbumEntry]>;
}

let trackMap = new Map<string, CensorTrackEntry>();
let albumMap = new Map<string, CensorAlbumEntry>();
let dbLoaded = false;
let dbUpdatedAt: number | null = null;
let dbSource = 'none';
let dbError: string | undefined = undefined;
let inflightLoad: Promise<void> | null = null;
let cacheHydrated = false;

export function normalizeTrackId(trackId: string): { id: string; albumId?: string } {
  const raw = String(trackId ?? '').trim();
  const colonIdx = raw.indexOf(':');
  if (colonIdx > 0) {
    return {
      id: raw.slice(0, colonIdx),
      albumId: raw.slice(colonIdx + 1) || undefined,
    };
  }
  return { id: raw };
}

function httpsify(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return `https://${trimmed.replace(/^\/+/, '')}`;
}

/**
 * Prefer fast global edge CDN (jsDelivr) over raw.githubusercontent.com for FckCensorData tracks.
 * Both Desktop Rust proxy and Node server automatically fall back to raw.githubusercontent.com
 * if jsDelivr returns an error (e.g. files >20 MB).
 */
function preferFastCdnUrl(url: string): string {
  const match = url.match(
    /^https?:\/\/raw\.githubusercontent\.com\/Hazzz895\/FckCensorData\/(?:refs\/heads\/)?main\/(.+)$/i
  );
  if (match && match[1]) {
    return `https://cdn.jsdelivr.net/gh/Hazzz895/FckCensorData@main/${match[1]}`;
  }
  return url;
}

function resolveTemplateUrl(
  rawUrl: string | number,
  urlTemplate?: string
): string | undefined {
  if (typeof rawUrl === 'number') {
    return urlTemplate ? preferFastCdnUrl(httpsify(urlTemplate.replace('%%', String(rawUrl)))) : undefined;
  }
  const str = String(rawUrl).trim();
  if (!str) return undefined;
  if (str.includes('://')) {
    return preferFastCdnUrl(httpsify(str));
  }
  if (urlTemplate) {
    return preferFastCdnUrl(httpsify(urlTemplate.replace('%%', str)));
  }
  return preferFastCdnUrl(httpsify(str));
}

/**
 * Mirror fallback between jsDelivr <-> raw.githubusercontent.com for FckCensorData track URLs.
 */
export function getFallbackAudioUrl(audioUrl: string): string | null {
  const jsdMatch = audioUrl.match(
    /^https?:\/\/cdn\.jsdelivr\.net\/gh\/Hazzz895\/FckCensorData@main\/(.+)$/i
  );
  if (jsdMatch && jsdMatch[1]) {
    return `https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/${jsdMatch[1]}`;
  }
  const rawMatch = audioUrl.match(
    /^https?:\/\/raw\.githubusercontent\.com\/Hazzz895\/FckCensorData\/(?:refs\/heads\/)?main\/(.+)$/i
  );
  if (rawMatch && rawMatch[1]) {
    return `https://cdn.jsdelivr.net/gh/Hazzz895/FckCensorData@main/${rawMatch[1]}`;
  }
  return null;
}

function extractArtistNames(artists?: RawArtistRef[]): string[] | undefined {
  if (!Array.isArray(artists) || artists.length === 0) return undefined;
  const names = artists
    .map((a) => (typeof a?.name === 'string' ? a.name.trim() : ''))
    .filter(Boolean);
  return names.length > 0 ? names : undefined;
}

function extractArtistIds(artists?: RawArtistRef[]): string[] | undefined {
  if (!Array.isArray(artists) || artists.length === 0) return undefined;
  const ids = artists
    .map((a) => (a?.id !== undefined && a?.id !== null ? String(a.id).trim() : ''))
    .filter(Boolean);
  return ids.length > 0 ? ids : undefined;
}

function parseListV2(payload: RawListV2): {
  tracks: Map<string, CensorTrackEntry>;
  albums: Map<string, CensorAlbumEntry>;
} {
  const tracks = new Map<string, CensorTrackEntry>();
  const albums = new Map<string, CensorAlbumEntry>();

  const sources = Array.isArray(payload?.sources) ? payload.sources : [];

  // 1) Collect audio URLs & durations from all tracksStorages (earlier source has priority).
  for (const source of sources) {
    const storages = Array.isArray(source?.tracksStorages) ? source.tracksStorages : [];
    for (const storage of storages) {
      const template = typeof storage?.urlTemplate === 'string' ? storage.urlTemplate : undefined;

      if (storage?.tracks && typeof storage.tracks === 'object') {
        for (const [rawId, replacement] of Object.entries(storage.tracks)) {
          const trackId = String(rawId).trim();
          if (!trackId) continue;

          let audioUrl: string | undefined;
          let durationMs: number | undefined;

          if (typeof replacement === 'object' && replacement !== null) {
            audioUrl = resolveTemplateUrl(replacement.url, template);
            if (typeof replacement.durationMs === 'number' && Number.isFinite(replacement.durationMs)) {
              durationMs = replacement.durationMs;
            }
          } else if (typeof replacement === 'string' || typeof replacement === 'number') {
            audioUrl = resolveTemplateUrl(replacement, template);
          }

          if (!audioUrl) continue;

          const existing = tracks.get(trackId);
          if (!existing) {
            tracks.set(trackId, {
              trackId,
              audioUrl,
              reason: 'uncensored',
              durationMs,
            });
          } else {
            if (!existing.audioUrl) existing.audioUrl = audioUrl;
            if (existing.durationMs === undefined && durationMs !== undefined) {
              existing.durationMs = durationMs;
            }
          }
        }
      }

      if (Array.isArray(storage?.trackIds)) {
        for (const item of storage.trackIds) {
          const isObj = typeof item === 'object' && item !== null;
          const trackId = String(isObj ? item.id : item).trim();
          if (!trackId) continue;

          const durationMs =
            isObj && typeof item.durationMs === 'number' && Number.isFinite(item.durationMs)
              ? item.durationMs
              : undefined;
          const audioUrl = resolveTemplateUrl(trackId, template);
          if (!audioUrl) continue;

          const existing = tracks.get(trackId);
          if (!existing) {
            tracks.set(trackId, {
              trackId,
              audioUrl,
              reason: 'uncensored',
              durationMs,
            });
          } else {
            if (!existing.audioUrl) existing.audioUrl = audioUrl;
            if (existing.durationMs === undefined && durationMs !== undefined) {
              existing.durationMs = durationMs;
            }
          }
        }
      }
    }
  }

  // 2) Merge track metadata spoofs (title, artists, coverUri, durationMs).
  for (const source of sources) {
    if (!source?.tracks || typeof source.tracks !== 'object') continue;
    for (const [rawId, spoof] of Object.entries(source.tracks)) {
      const trackId = String(rawId).trim();
      if (!trackId || !spoof || typeof spoof !== 'object') continue;

      const existing = tracks.get(trackId);
      const artists = extractArtistNames(spoof.artists);
      const artistIds = extractArtistIds(spoof.artists);
      const title = typeof spoof.title === 'string' && spoof.title.trim() ? spoof.title.trim() : undefined;
      const coverUrl =
        typeof spoof.coverUri === 'string' && spoof.coverUri.trim() ? spoof.coverUri.trim() : undefined;
      const durationMs =
        typeof spoof.durationMs === 'number' && Number.isFinite(spoof.durationMs)
          ? spoof.durationMs
          : undefined;

      if (!existing) {
        tracks.set(trackId, {
          trackId,
          reason: 'uncensored',
          title,
          artists,
          artistIds,
          coverUrl,
          durationMs,
        });
      } else {
        if (!existing.title && title) existing.title = title;
        if (!existing.artists && artists) existing.artists = artists;
        if (!existing.artistIds && artistIds) existing.artistIds = artistIds;
        if (!existing.coverUrl && coverUrl) existing.coverUrl = coverUrl;
        if (existing.durationMs === undefined && durationMs !== undefined) {
          existing.durationMs = durationMs;
        }
      }
    }
  }

  // 3) Parse album spoofs & volumes (used to restore deleted tracks on AlbumPage and enrich track metadata).
  for (const source of sources) {
    if (!source?.albums || typeof source.albums !== 'object') continue;
    for (const [rawAlbumId, rawAlbum] of Object.entries(source.albums)) {
      const albumId = String(rawAlbumId).trim();
      if (!albumId || !rawAlbum || typeof rawAlbum !== 'object') continue;
      if (albums.has(albumId)) continue;

      const albumTitle =
        typeof rawAlbum.title === 'string' && rawAlbum.title.trim() ? rawAlbum.title.trim() : undefined;
      const albumArtists = extractArtistNames(rawAlbum.artists);
      const albumArtistIds = extractArtistIds(rawAlbum.artists);
      const albumCoverUrl =
        typeof rawAlbum.coverUri === 'string' && rawAlbum.coverUri.trim()
          ? rawAlbum.coverUri.trim()
          : undefined;

      const trackIds: string[] = [];
      const seenIds = new Set<string>();
      if (Array.isArray(rawAlbum.volumes)) {
        for (const volume of rawAlbum.volumes) {
          if (!Array.isArray(volume)) continue;
          for (const item of volume) {
            const tid =
              item && item.id !== undefined && item.id !== null ? String(item.id).trim() : '';
            if (!tid || seenIds.has(tid)) continue;
            seenIds.add(tid);
            trackIds.push(tid);

            const entry = tracks.get(tid);
            if (entry) {
              if (!entry.albumId) entry.albumId = albumId;
              if (!entry.albumTitle && albumTitle) entry.albumTitle = albumTitle;
              if (!entry.coverUrl && albumCoverUrl) entry.coverUrl = albumCoverUrl;
              if (!entry.artists && albumArtists) entry.artists = albumArtists;
              if (!entry.artistIds && albumArtistIds) entry.artistIds = albumArtistIds;
            }
          }
        }
      }

      albums.set(albumId, {
        albumId,
        title: albumTitle,
        artists: albumArtists,
        artistIds: albumArtistIds,
        coverUrl: albumCoverUrl,
        trackIds,
      });
    }
  }

  return { tracks, albums };
}

function parseListV1(payload: RawListV1): {
  tracks: Map<string, CensorTrackEntry>;
  albums: Map<string, CensorAlbumEntry>;
} {
  const tracks = new Map<string, CensorTrackEntry>();
  const albums = new Map<string, CensorAlbumEntry>();

  if (payload?.tracks && typeof payload.tracks === 'object') {
    for (const [rawId, rawUrl] of Object.entries(payload.tracks)) {
      const trackId = String(rawId).trim();
      if (!trackId || typeof rawUrl !== 'string' || !rawUrl.trim()) continue;
      tracks.set(trackId, {
        trackId,
        audioUrl: preferFastCdnUrl(httpsify(rawUrl)),
        reason: 'uncensored',
      });
    }
  }

  return { tracks, albums };
}

function hydrateFromLocalStorage(): { fresh: boolean; hydrated: boolean } {
  if (typeof window === 'undefined') return { fresh: false, hydrated: false };
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return { fresh: false, hydrated: false };
    const parsed = JSON.parse(raw) as Partial<PersistedCensorCache>;
    if (
      parsed?.version !== 2 ||
      typeof parsed.updatedAt !== 'number' ||
      !Array.isArray(parsed.tracks)
    ) {
      return { fresh: false, hydrated: false };
    }

    const nextTracks = new Map<string, CensorTrackEntry>();
    for (const pair of parsed.tracks) {
      if (Array.isArray(pair) && typeof pair[0] === 'string' && pair[1]) {
        nextTracks.set(pair[0], pair[1]);
      }
    }

    const nextAlbums = new Map<string, CensorAlbumEntry>();
    if (Array.isArray(parsed.albums)) {
      for (const pair of parsed.albums) {
        if (Array.isArray(pair) && typeof pair[0] === 'string' && pair[1]) {
          nextAlbums.set(pair[0], pair[1]);
        }
      }
    }

    if (nextTracks.size === 0) {
      return { fresh: false, hydrated: false };
    }

    trackMap = nextTracks;
    albumMap = nextAlbums;
    dbLoaded = true;
    dbUpdatedAt = parsed.updatedAt;
    dbSource = parsed.source || 'cache';
    cacheHydrated = true;

    const fresh = Date.now() - parsed.updatedAt < CACHE_TTL_MS;
    return { fresh, hydrated: true };
  } catch {
    return { fresh: false, hydrated: false };
  }
}

function persistToLocalStorage(): void {
  if (typeof window === 'undefined' || !dbLoaded || !dbUpdatedAt) return;
  try {
    const payload: PersistedCensorCache = {
      version: 2,
      updatedAt: dbUpdatedAt,
      source: dbSource,
      tracks: Array.from(trackMap.entries()),
      albums: Array.from(albumMap.entries()),
    };
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode errors gracefully.
  }
}

function ensureHydratedSync(): void {
  if (!cacheHydrated && !dbLoaded) {
    cacheHydrated = true;
    hydrateFromLocalStorage();
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<T> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-cache',
      signal: controller?.signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} (${response.statusText || 'error'})`);
    }
    return (await response.json()) as T;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function fetchRemoteDatabase(): Promise<void> {
  const errors: string[] = [];

  for (const endpoint of REMOTE_ENDPOINTS) {
    try {
      if (endpoint.format === 'v2') {
        const data = await fetchJsonWithTimeout<RawListV2>(endpoint.url, FETCH_TIMEOUT_MS);
        const parsed = parseListV2(data);
        if (parsed.tracks.size === 0) {
          throw new Error('Empty tracks database in list_v2.json');
        }
        trackMap = parsed.tracks;
        albumMap = parsed.albums;
      } else {
        const data = await fetchJsonWithTimeout<RawListV1>(endpoint.url, FETCH_TIMEOUT_MS);
        const parsed = parseListV1(data);
        if (parsed.tracks.size === 0) {
          throw new Error('Empty tracks database in list.json');
        }
        trackMap = parsed.tracks;
        albumMap = parsed.albums;
      }

      dbLoaded = true;
      dbUpdatedAt = Date.now();
      dbSource = endpoint.name;
      dbError = undefined;
      persistToLocalStorage();
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${endpoint.name}: ${msg}`);
    }
  }

  dbError = errors.join('; ') || 'Failed to fetch FckCensor database';
}

/**
 * Loads the FckCensor database into memory with localStorage TTL caching (6 hours)
 * and a strict 5s per-source timeout. Never throws unhandled errors.
 */
export async function ensureCensorDbLoaded(force = false): Promise<void> {
  try {
    if (!force) {
      if (!cacheHydrated) {
        const { fresh } = hydrateFromLocalStorage();
        if (fresh) return;
      } else if (dbLoaded && dbUpdatedAt !== null && Date.now() - dbUpdatedAt < CACHE_TTL_MS) {
        return;
      }
    }

    if (inflightLoad) {
      await inflightLoad;
      return;
    }

    inflightLoad = fetchRemoteDatabase().finally(() => {
      inflightLoad = null;
    });
    await inflightLoad;
  } catch (err) {
    dbError = err instanceof Error ? err.message : String(err);
  }
}

/**
 * Looks up a FckCensor entry by Yandex track ID (supports both `"12345"` and `"12345:67890"`).
 */
export function getCensorEntryForTrack(
  trackId: string,
  albumId?: string
): CensorTrackEntry | null {
  ensureHydratedSync();
  const normalized = normalizeTrackId(trackId);
  if (!normalized.id) return null;

  const entry = trackMap.get(normalized.id);
  if (!entry) return null;

  const resolvedAlbumId = albumId ? String(albumId) : normalized.albumId ?? entry.albumId;
  const albumSpoof = resolvedAlbumId ? albumMap.get(resolvedAlbumId) : undefined;

  if (!albumSpoof) {
    return entry;
  }

  return {
    ...entry,
    albumId: entry.albumId ?? albumSpoof.albumId,
    albumTitle: entry.albumTitle ?? albumSpoof.title,
    coverUrl: entry.coverUrl ?? albumSpoof.coverUrl,
    artists: entry.artists ?? albumSpoof.artists,
    artistIds: entry.artistIds ?? albumSpoof.artistIds,
  };
}

/**
 * Returns synthesized TrackItem entries for restored tracks associated with an album
 * in the FckCensor database (only entries with known titles so callers can safely
 * merge/deduplicate by track `id` on AlbumPage).
 */
export function getRestoredTracksForAlbum(albumId: string): TrackItem[] {
  ensureHydratedSync();
  const normalizedAlbumId = String(albumId ?? '').trim();
  if (!normalizedAlbumId) return [];

  const album = albumMap.get(normalizedAlbumId);
  if (!album || album.trackIds.length === 0) return [];

  const restored: TrackItem[] = [];
  for (const tid of album.trackIds) {
    const entry = trackMap.get(tid);
    if (!entry) continue;
    // Only synthesize tracks that carry a restored title (avoids creating blank stubs
    // for tracks that are already present in Yandex's normal album response).
    if (!entry.title) continue;

    restored.push({
      id: entry.trackId,
      title: entry.title,
      duration_ms: entry.durationMs ?? 0,
      cover_uri: entry.coverUrl ?? album.coverUrl,
      artists: entry.artists ?? album.artists ?? [],
      artist_ids: entry.artistIds ?? album.artistIds,
      album_title: entry.albumTitle ?? album.title,
      album_id: normalizedAlbumId,
      available: true,
    });
  }

  return restored;
}

/**
 * Returns current FckCensor database statistics.
 * `trackCount` reports the number of tracks with playable uncensored/restored audio replacements.
 */
export function getCensorDbStats(): CensorDbStats {
  ensureHydratedSync();
  let playableTrackCount = 0;
  for (const entry of trackMap.values()) {
    if (entry.audioUrl) playableTrackCount += 1;
  }

  return {
    loaded: dbLoaded,
    trackCount: playableTrackCount,
    albumCount: albumMap.size,
    updatedAt: dbUpdatedAt,
    source: dbSource,
    ...(dbError ? { error: dbError } : {}),
  };
}

// Hydrate synchronously on import if cached in localStorage so initial lookups are instant.
ensureHydratedSync();
