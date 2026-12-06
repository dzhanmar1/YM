import type {
  AuthStatus,
  CacheStats,
  CustomWaveOptions,
  LandingData,
  Playlist,
  RotorStation,
  SearchResults,
  SyncedLyrics,
  TrackItem,
  PersonalPlaylist,
  ChartTrack,
  Album,
  Artist,
  LyricLine,
  ArtistDetails,
  AlbumDetails,
  LikedTrackRef,
  StreamInfo,
  AppUpdateInfo,
} from '../types';
import { md5 } from '../utils/md5';

const SECRET = 'XGRlBW9FXlekgbPrRHuSiA';
const BASE_PROXY_URL = '/api/ym';

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(^|;\\s*)' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[2]) : null;
}

function setCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  // Persistent for 10 years, accessible to root path
  document.cookie = `${name}=${encodeURIComponent(value)}; max-age=315360000; path=/; SameSite=Lax`;
}

function removeCookie(name: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=; max-age=0; path=/; SameSite=Lax`;
}

export function sanitizeToken(raw: string): string {
  let cleaned = raw.trim();
  if (cleaned.startsWith('OAuth ')) {
    cleaned = cleaned.slice(6).trim();
  }
  if (cleaned.includes('access_token=')) {
    const match = cleaned.match(/access_token=([^&#\s]+)/);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return cleaned;
}

function getToken(): string | null {
  let t = localStorage.getItem('ym_token');
  if (!t) {
    t = getCookie('ym_token');
    if (t) {
      localStorage.setItem('ym_token', t);
    }
  }
  return t ? sanitizeToken(t) : null;
}

function setToken(token: string): void {
  const clean = sanitizeToken(token);
  localStorage.setItem('ym_token', clean);
  setCookie('ym_token', clean);
}

function removeToken(): void {
  localStorage.removeItem('ym_token');
  localStorage.removeItem('ym_uid');
  localStorage.removeItem('ym_user_name');
  localStorage.removeItem('ym_login');
  removeCookie('ym_token');
  removeCookie('ym_uid');
  removeCookie('ym_user_name');
  removeCookie('ym_login');
}

function getStoredUid(): string | null {
  return localStorage.getItem('ym_uid') || getCookie('ym_uid');
}

async function ensureUid(): Promise<string | null> {
  const cached = getStoredUid();
  if (cached) return cached;
  if (!getToken()) return null;
  try {
    const data = await ymFetch('/account/status');
    const acc = data.result?.account;
    if (acc?.uid) {
      const uidStr = String(acc.uid);
      localStorage.setItem('ym_uid', uidStr);
      setCookie('ym_uid', uidStr);
      if (acc.login) {
        localStorage.setItem('ym_login', acc.login);
        setCookie('ym_login', acc.login);
      }
      const name = acc.fullName || acc.displayName || acc.login;
      if (name) {
        localStorage.setItem('ym_user_name', name);
        setCookie('ym_user_name', name);
      }
      return uidStr;
    }
  } catch (e) {
    console.warn('ensureUid failed:', e);
  }
  return null;
}

async function ymFetch<T = any>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `OAuth ${token}`);
  }
  headers.set('X-Yandex-Music-Client', 'YandexMusicAndroid/24023621');

  const url = `${BASE_PROXY_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (!response.ok) {
    throw new Error(`YM API error (${response.status}): ${response.statusText}`);
  }

  return response.json();
}

export function parseTrack(val: any): TrackItem | null {
  if (!val) return null;
  const id = val.id != null ? String(val.id) : null;
  if (!id) return null;
  const title = val.title || 'Без названия';
  const duration_ms = val.durationMs || 0;
  const cover_uri = val.coverUri || val.ogImage || undefined;
  const artists: string[] = [];
  const artist_ids: string[] = [];
  if (Array.isArray(val.artists)) {
    for (const a of val.artists) {
      if (a?.name) {
        artists.push(a.name);
        artist_ids.push(a.id != null ? String(a.id) : '');
      }
    }
  }
  let album_title: string | undefined;
  let album_id: string | undefined;
  if (Array.isArray(val.albums) && val.albums.length > 0) {
    const alb = val.albums[0];
    album_title = alb.title;
    album_id = alb.id != null ? String(alb.id) : undefined;
  }
  const available = val.available !== false;
  return {
    id,
    title,
    duration_ms,
    cover_uri,
    artists,
    artist_ids,
    album_title,
    album_id,
    available,
  };
}

function parseTimestamp(tag: string): number | null {
  const m = tag.trim().match(/^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/);
  if (!m) return null;
  const minutes = parseInt(m[1], 10);
  const seconds = parseInt(m[2], 10);
  if (seconds >= 60) return null;
  const frac = m[3] || '';
  let ms = 0;
  if (frac.length === 1) ms = parseInt(frac, 10) * 100;
  else if (frac.length === 2) ms = parseInt(frac, 10) * 10;
  else if (frac.length >= 3) ms = parseInt(frac.slice(0, 3), 10);
  return minutes * 60000 + seconds * 1000 + ms;
}

function cleanLyricText(raw: string): string {
  return raw
    .replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '')
    .replace(/[\uFEFF\u200B-\u200D\u2060]/g, '')
    .replace(/&apos;|&#0?39;/gi, "'")
    .replace(/&quot;|&#0?34;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseLrc(lrcContent: string): SyncedLyrics {
  const normalized = lrcContent.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let offsetMs = 0;

  // First pass: check [offset:+/-ms] header tag
  for (const rawLine of normalized.split('\n')) {
    const offMatch = rawLine.trim().match(/^\[offset:\s*([+-]?\d+)\s*\]$/i);
    if (offMatch) {
      const parsedOffset = parseInt(offMatch[1], 10);
      if (Number.isFinite(parsedOffset)) offsetMs = parsedOffset;
    }
  }

  const lines: LyricLine[] = [];
  const rawLines: string[] = [];

  for (const rawLine of normalized.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Skip metadata tags like [ar:...], [ti:...], [al:...], [by:...], [length:...], [offset:...], [re:...], [ve:...]
    if (/^\[(ar|ti|al|au|by|length|offset|re|ve|id):[^\]]*\]$/i.test(trimmed)) {
      continue;
    }

    // Collect one or more leading timestamps: [mm:ss.xx][mm:ss.xx]Line
    let cursor = trimmed;
    const timestamps: number[] = [];
    while (cursor.startsWith('[')) {
      const closeIdx = cursor.indexOf(']');
      if (closeIdx === -1) break;
      const tag = cursor.slice(1, closeIdx);
      const tMs = parseTimestamp(tag);
      if (tMs === null) break;
      timestamps.push(Math.max(0, tMs - offsetMs));
      cursor = cursor.slice(closeIdx + 1).trim();
    }

    const cleanedText = cleanLyricText(cursor);
    if (!cleanedText) continue;

    if (timestamps.length > 0) {
      rawLines.push(cleanedText);
      for (const time_ms of timestamps) {
        lines.push({ time_ms, text: cleanedText });
      }
    } else {
      rawLines.push(cleanedText);
    }
  }

  lines.sort((a, b) => a.time_ms - b.time_ms);
  const is_synced = lines.length > 0;
  const finalLines: LyricLine[] = is_synced
    ? lines
    : rawLines.map((text) => ({ time_ms: 0, text }));

  return {
    is_synced,
    lines: finalLines,
    raw_text: is_synced ? lines.map((l) => l.text).join('\n') : rawLines.join('\n'),
  };
}

export async function login(token: string): Promise<AuthStatus> {
  setToken(token);
  try {
    const data = await ymFetch('/account/status');
    const acc = data.result?.account;
    const uid = acc?.uid;
    const login = acc?.login;
    const name = acc?.fullName || acc?.displayName || login;

    if (uid) {
      localStorage.setItem('ym_uid', String(uid));
      setCookie('ym_uid', String(uid));
    }
    if (login) {
      localStorage.setItem('ym_login', login);
      setCookie('ym_login', login);
    }
    if (name) {
      localStorage.setItem('ym_user_name', name);
      setCookie('ym_user_name', name);
    }

    return {
      authenticated: true,
      uid,
      login,
      name,
      token,
    };
  } catch (err) {
    removeToken();
    throw new Error('Неверный токен или ошибка авторизации: ' + String(err));
  }
}

export async function checkAuth(): Promise<AuthStatus> {
  const token = getToken();
  if (!token) {
    return { authenticated: false };
  }

  const cachedUid = localStorage.getItem('ym_uid') || getCookie('ym_uid');
  const cachedLogin = localStorage.getItem('ym_login') || getCookie('ym_login');
  const cachedName = localStorage.getItem('ym_user_name') || getCookie('ym_user_name');

  try {
    const data = await ymFetch('/account/status');
    const acc = data.result?.account;
    const uid = acc?.uid;
    const login = acc?.login;
    const name = acc?.fullName || acc?.displayName || login;

    if (uid) {
      localStorage.setItem('ym_uid', String(uid));
      setCookie('ym_uid', String(uid));
    }
    if (login) {
      localStorage.setItem('ym_login', login);
      setCookie('ym_login', login);
    }
    if (name) {
      localStorage.setItem('ym_user_name', name);
      setCookie('ym_user_name', name);
    }

    return {
      authenticated: true,
      uid,
      login,
      name,
      token,
    };
  } catch (err: any) {
    const errMsg = String(err?.message || err || '');
    const isExplicit401 = errMsg.includes('401') || errMsg.includes('403') || errMsg.includes('Unauthorized');

    if (isExplicit401) {
      removeToken();
      return { authenticated: false };
    }

    // Temporary network hiccup, offline mode, or phone waking up:
    // Retain authenticated session using cached profile so user is NEVER logged out!
    console.warn('Network issue during checkAuth, retaining authenticated session:', err);
    return {
      authenticated: true,
      uid: cachedUid ? Number(cachedUid) : undefined,
      login: cachedLogin || undefined,
      name: cachedName || 'Пользователь',
      token,
    };
  }
}

export async function logout(): Promise<void> {
  removeToken();
}

export async function extractTokenFromCookies(cookies: string): Promise<string> {
  const match = cookies.match(/access_token=([^;]+)/) || cookies.match(/OAuth\s+([A-Za-z0-9_-]+)/);
  if (match) return match[1].trim();
  const tokenMatch = cookies.match(/(y0_[A-Za-z0-9_-]+)/);
  if (tokenMatch) return tokenMatch[1].trim();
  throw new Error('Токен не найден в строке');
}

let cachedSupportedCodecs: string | null = null;

export function detectSupportedWebCodecs(): string {
  if (cachedSupportedCodecs !== null) return cachedSupportedCodecs;
  if (typeof document === 'undefined') {
    cachedSupportedCodecs = 'aac-mp4,mp3';
    return cachedSupportedCodecs;
  }

  const audio = document.createElement('audio');
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isAppleWebKit =
    /iPad|iPhone|iPod/.test(ua) ||
    (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ||
    (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua));

  const codecs: string[] = [];
  if (audio.canPlayType('audio/mp4; codecs="fLaC"') !== '') {
    codecs.push('flac-mp4');
  }
  if (!isAppleWebKit && audio.canPlayType('audio/flac') !== '') {
    codecs.push('flac');
  }
  codecs.push('aac-mp4', 'mp3');

  cachedSupportedCodecs = codecs.join(',');
  return cachedSupportedCodecs;
}

export function buildWebStreamUrl(trackId: string, quality?: string): string {
  const token = getToken() || '';
  const resolvedQuality = quality || localStorage.getItem('audio_quality') || 'hq_320';
  const codecs = detectSupportedWebCodecs();
  return `/api/stream?trackId=${encodeURIComponent(trackId)}&token=${encodeURIComponent(token)}&quality=${encodeURIComponent(resolvedQuality)}&codecs=${encodeURIComponent(codecs)}`;
}

export async function getStreamUrl(trackId: string): Promise<string> {
  return buildWebStreamUrl(trackId);
}

export async function getStreamInfo(trackId: string): Promise<StreamInfo> {
  const token = getToken() || '';
  const quality = localStorage.getItem('audio_quality') || 'hq_320';
  const codecs = detectSupportedWebCodecs();
  const url = buildWebStreamUrl(trackId, quality);

  try {
    const resp = await fetch(
      `/api/stream-info?trackId=${encodeURIComponent(trackId)}&token=${encodeURIComponent(token)}&quality=${encodeURIComponent(quality)}&codecs=${encodeURIComponent(codecs)}`
    );
    if (resp.ok) {
      const data = await resp.json();
      return {
        url,
        codec: data.codec || 'mp3',
        bitrate: Number(data.bitrate) || 320,
        quality: data.quality || quality,
      };
    }
  } catch {}

  return {
    url,
    codec: 'mp3',
    bitrate: quality === 'low_128' ? 128 : quality === 'medium_192' ? 192 : 320,
    quality,
  };
}

export async function getAudioOutputDevice(): Promise<string | null> {
  return null;
}

export async function getCacheStats(): Promise<CacheStats> {
  return {
    count: 0,
    total_bytes: 0,
    formatted_size: '0 MB (Web)',
  };
}

export async function clearCache(): Promise<void> {
  if ('caches' in window) {
    try {
      const keys = await caches.keys();
      for (const k of keys) {
        if (k !== 'ym-pwa-v15') {
          await caches.delete(k);
        }
      }
    } catch {}
  }
}

export async function getLyrics(
  trackId: string,
  trackTitle?: string,
  artistName?: string,
  durationSeconds?: number
): Promise<SyncedLyrics> {
  let title = trackTitle;
  let artist = artistName;
  let durationSec = durationSeconds;

  if (!title || !artist) {
    try {
      const trackData = await ymFetch(`/tracks/${trackId}`);
      const trackObj = Array.isArray(trackData.result) ? trackData.result[0] : trackData.result;
      if (trackObj) {
        title = trackObj.title;
        artist = trackObj.artists?.[0]?.name;
        durationSec = Math.round((trackObj.durationMs || 0) / 1000);
      }
    } catch {}
  }

  // 1. Primary source: open LRCLIB database for millisecond-synced karaoke lyrics
  if (title && artist) {
    const cleanTitle = title.replace(/\s*\([^)]*\)\s*/g, ' ').trim() || title;
    const candidateTitles = cleanTitle !== title ? [title, cleanTitle] : [title];

    for (const candidateTitle of candidateTitles) {
      let lrcUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(candidateTitle)}&artist_name=${encodeURIComponent(artist)}`;
      if (durationSec && durationSec > 0) lrcUrl += `&duration=${durationSec}`;

      try {
        const res = await fetch(lrcUrl);
        if (res.ok) {
          const data = await res.json();
          if (data.syncedLyrics && data.syncedLyrics.trim()) {
            return parseLrc(data.syncedLyrics);
          }
          if (data.plainLyrics && data.plainLyrics.trim()) {
            return parseLrc(data.plainLyrics);
          }
        }
      } catch {}

      try {
        const searchUrl = `https://lrclib.net/api/search?track_name=${encodeURIComponent(candidateTitle)}&artist_name=${encodeURIComponent(artist)}`;
        const searchRes = await fetch(searchUrl);
        if (searchRes.ok) {
          const list = await searchRes.json();
          if (Array.isArray(list) && list.length > 0) {
            const withSync = list.find((item: any) => item.syncedLyrics && item.syncedLyrics.trim());
            if (withSync) {
              return parseLrc(withSync.syncedLyrics);
            }
            const withPlain = list.find((item: any) => item.plainLyrics && item.plainLyrics.trim());
            if (withPlain) {
              return parseLrc(withPlain.plainLyrics);
            }
          }
        }
      } catch {}
    }
  }

  // 2. Fallback: Yandex /supplement endpoint for official lyrics
  try {
    const supp = await ymFetch(`/tracks/${trackId}/supplement`);
    const lyricsVal = supp.result?.lyrics;
    if (lyricsVal) {
      if (lyricsVal.hasAvailableSyncLyrics && lyricsVal.downloadUrl) {
        const resp = await fetch(lyricsVal.downloadUrl);
        if (resp.ok) {
          const text = await resp.text();
          return parseLrc(text);
        }
      }
      const full = lyricsVal.fullLyrics || lyricsVal.lyrics || '';
      if (full.trim()) {
        return parseLrc(full);
      }
    }
  } catch {}

  return {
    is_synced: false,
    lines: [],
    raw_text: '',
  };
}

export async function startMyWave(): Promise<RotorStation> {
  return getStationTracks('user:onyourwave');
}

export async function getStationTracks(stationId: string, lastTrackId?: string): Promise<RotorStation> {
  let url = `/rotor/station/${encodeURIComponent(stationId)}/tracks?settings2=true`;
  if (lastTrackId) {
    url += `&queue=${encodeURIComponent(lastTrackId)}`;
  }
  const data = await ymFetch(url);
  const result = data.result || {};
  const batch_id = result.batchId || '';
  const tracks: TrackItem[] = [];

  if (Array.isArray(result.sequence)) {
    for (const item of result.sequence) {
      const trackVal = item.track || item;
      const parsed = parseTrack(trackVal);
      if (parsed) tracks.push(parsed);
    }
  }

  return {
    station_id: stationId,
    batch_id,
    tracks,
  };
}

export async function sendRotorFeedback(
  stationId: string,
  batchId: string,
  trackId: string,
  albumId?: string,
  feedbackType = 'trackStarted',
  totalPlayedSeconds?: number
): Promise<void> {
  let url = `/rotor/station/${encodeURIComponent(stationId)}/feedback`;
  if (batchId) {
    url += `?batch-id=${encodeURIComponent(batchId)}`;
  }
  const body: Record<string, any> = {
    type: feedbackType,
    timestamp: new Date().toISOString(),
  };
  if (feedbackType === 'radioStarted') {
    body.from = 'mobile-home-rup_main-radio-default';
  } else if (trackId && trackId !== '0') {
    // Yandex Rotor strictly requires composite "trackId:albumId" inside trackId
    body.trackId =
      albumId && !trackId.includes(':') ? `${trackId}:${albumId}` : trackId;
  }
  if (
    feedbackType !== 'radioStarted' &&
    typeof totalPlayedSeconds === 'number' &&
    totalPlayedSeconds > 0
  ) {
    body.totalPlayedSeconds = Math.round(totalPlayedSeconds * 10) / 10;
  }

  await ymFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {});
}

export async function getLikedTrackIds(): Promise<LikedTrackRef[]> {
  const uid = await ensureUid();
  if (!uid) {
    throw new Error('Не удалось определить UID аккаунта');
  }

  const data = await ymFetch(`/users/${uid}/likes/tracks`);
  const tracksArr = data.result?.library?.tracks || data.result?.tracks || [];
  const refs: LikedTrackRef[] = [];
  for (const t of tracksArr) {
    const id = String(t?.id ?? '');
    if (!id) continue;
    refs.push({
      id,
      album_id: t?.albumId != null ? String(t.albumId) : undefined,
      timestamp: typeof t?.timestamp === 'string' ? t.timestamp : undefined,
    });
  }
  return refs;
}

export async function getTracksByIds(ids: string[]): Promise<TrackItem[]> {
  if (!ids || ids.length === 0) return [];
  const resultTracks: TrackItem[] = [];
  let lastChunkErr: unknown = null;

  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const joined = chunk.join(',');
    let detailData: any = null;

    try {
      const params = new URLSearchParams();
      params.append('track-ids', joined);
      detailData = await ymFetch('/tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });
    } catch (postErr) {
      try {
        detailData = await ymFetch(`/tracks?track-ids=${encodeURIComponent(joined)}`);
      } catch (getErr) {
        lastChunkErr = getErr || postErr;
      }
    }

    if (Array.isArray(detailData?.result)) {
      for (const t of detailData.result) {
        const parsed = parseTrack(t);
        if (parsed) resultTracks.push(parsed);
      }
    }
  }

  if (resultTracks.length === 0 && lastChunkErr) {
    throw lastChunkErr;
  }

  return resultTracks;
}

export async function getLikedTracks(): Promise<TrackItem[]> {
  const uid = await ensureUid();
  if (!uid) {
    throw new Error('Не удалось определить UID аккаунта');
  }

  const refs = await getLikedTrackIds();
  if (refs.length === 0) {
    try {
      const plTracks = await getPlaylistTracks(3, uid);
      if (plTracks.length > 0) return plTracks;
    } catch {}
    return [];
  }

  const trackIds = refs.slice(0, 100).map((r) => r.id);
  try {
    const resultTracks = await getTracksByIds(trackIds);
    if (resultTracks.length > 0) return resultTracks;
  } catch (err) {
    try {
      const plTracks = await getPlaylistTracks(3, uid);
      if (plTracks.length > 0) return plTracks;
    } catch {}
    throw err;
  }

  try {
    const plTracks = await getPlaylistTracks(3, uid);
    if (plTracks.length > 0) return plTracks;
  } catch {}
  return [];
}

export async function likeTrack(trackId: string): Promise<void> {
  const uid = await ensureUid();
  if (!uid) return;
  const params = new URLSearchParams();
  params.append('track-ids', trackId);

  await ymFetch(`/users/${uid}/likes/tracks/add-multiple`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
}

export async function unlikeTrack(trackId: string): Promise<void> {
  const uid = await ensureUid();
  if (!uid) return;
  const params = new URLSearchParams();
  params.append('track-ids', trackId);

  await ymFetch(`/users/${uid}/likes/tracks/remove`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
}

export async function getLanding(): Promise<LandingData> {
  const uid = (await ensureUid()) || '0';
  const personal_playlists: PersonalPlaylist[] = [];
  const chart_tracks: ChartTrack[] = [];
  const new_releases: Album[] = [];

  // 1. Personal playlists from /feed
  try {
    const feedData = await ymFetch('/feed');
    const genPls = feedData.result?.generatedPlaylists || [];
    for (const item of genPls) {
      const plType = item.type || '';
      const p = item.data || item;
      const kind = p.kind;
      if (!kind) continue;

      const titleMap: Record<string, string> = {
        playlistOfTheDay: 'Плейлист дня',
        recentTracks: 'Премьера',
        neverHeard: 'Дежавю',
        missedLikes: 'Тайник',
      };
      const title = p.title || titleMap[plType] || 'Персональный микс';
      const description = p.description || undefined;
      const track_count = p.trackCount || 0;
      const cover_uri = p.cover?.uri || p.ogImage || undefined;
      const owner_login = p.owner?.login || p.owner?.name || uid;

      const headerMap: Record<string, string> = {
        playlistOfTheDay: 'ПЛЕЙЛИСТ ДНЯ',
        recentTracks: 'ПРЕМЬЕРА',
        neverHeard: 'ДЕЖАВЮ',
        missedLikes: 'ТАЙНИК',
      };
      const header = headerMap[plType] || item.header || undefined;

      personal_playlists.push({
        kind,
        owner_login,
        title,
        description,
        cover_uri,
        track_count,
        header,
      });
    }
  } catch {}

  // 1b. Supplement with /landing3?blocks=personalplaylists (Year Recap / seasonal mixes)
  try {
    const landingPpl = await ymFetch('/landing3?blocks=personalplaylists');
    const blocks = landingPpl.result?.blocks || [];
    for (const block of blocks) {
      for (const entity of block?.entities || []) {
        const d = entity?.data || entity;
        const p = d?.data || d;
        const kind = p?.kind;
        if (!kind || personal_playlists.some((existing) => existing.kind === kind)) {
          continue;
        }
        personal_playlists.push({
          kind,
          owner_login: p.owner?.login || p.owner?.name || (p.owner?.uid != null ? String(p.owner.uid) : uid),
          title: p.title || 'Персональный микс',
          description: p.description || undefined,
          cover_uri: p.cover?.uri || p.ogImage || undefined,
          track_count: p.trackCount || 0,
          header: d.header || undefined,
        });
      }
    }
  } catch {}

  // 2. Chart top-100 from /landing3/chart
  try {
    const chartData = await ymFetch('/landing3/chart');
    const tracksArr = chartData.result?.chart?.tracks || chartData.result?.tracks || [];
    for (let idx = 0; idx < tracksArr.length; idx++) {
      const item = tracksArr[idx];
      const trackVal = item.track || item;
      const trackDto = parseTrack(trackVal);
      if (trackDto) {
        const chartMeta = item.chart || item.chartProgress;
        const position = chartMeta?.position || idx + 1;
        const progress = chartMeta?.progress;
        const shift = chartMeta?.shift;
        chart_tracks.push({
          track: trackDto,
          position,
          progress,
          shift,
        });
      }
    }
  } catch {}

  // 3. New releases from /landing3/new-releases
  try {
    const releasesData = await ymFetch('/landing3/new-releases');
    const newReleasesArr = releasesData.result?.newReleases || [];
    const missingIds: string[] = [];

    for (const item of newReleasesArr) {
      if (typeof item === 'number' || typeof item === 'string') {
        missingIds.push(String(item));
      } else if (item && typeof item === 'object' && item.id) {
        new_releases.push({
          id: String(item.id),
          title: item.title || 'Новый релиз',
          year: item.year,
          cover_uri: item.coverUri || item.ogImage,
          artist_name: item.artists?.[0]?.name,
          artist_id: item.artists?.[0]?.id != null ? String(item.artists[0].id) : undefined,
          track_count: item.trackCount,
        });
      }
    }

    if (missingIds.length > 0 && new_releases.length === 0) {
      const idsQuery = missingIds.slice(0, 20).join(',');
      const albumsData = await ymFetch(`/albums?album-ids=${encodeURIComponent(idsQuery)}`);
      const albumsList = Array.isArray(albumsData.result) ? albumsData.result : [];
      for (const alb of albumsList) {
        if (alb?.id) {
          new_releases.push({
            id: String(alb.id),
            title: alb.title || 'Новый релиз',
            year: alb.year,
            cover_uri: alb.coverUri || alb.ogImage,
            artist_name: alb.artists?.[0]?.name,
            artist_id: alb.artists?.[0]?.id != null ? String(alb.artists[0].id) : undefined,
            track_count: alb.trackCount,
          });
        }
      }
    }
  } catch {}

  return {
    personal_playlists,
    chart_tracks,
    new_releases,
  };
}

export async function getUserPlaylists(): Promise<Playlist[]> {
  const uid = await ensureUid();
  if (!uid) return [];
  const data = await ymFetch(`/users/${uid}/playlists/list`);
  const list = data.result || [];
  return list.map((p: any) => ({
    kind: p.kind,
    title: p.title || 'Плейлист',
    track_count: p.trackCount || 0,
    cover_uri: p.cover?.uri || p.ogImage,
    owner_name: p.owner?.name || p.owner?.login,
  }));
}

export async function getPlaylistTracks(kind: number, owner?: string): Promise<TrackItem[]> {
  const targetOwner = owner || (await ensureUid()) || '0';
  const data = await ymFetch(`/users/${targetOwner}/playlists/${kind}`);
  const tracksArr = data.result?.tracks || [];
  const tracks: TrackItem[] = [];
  for (const item of tracksArr) {
    const trackVal = item.track || item;
    const parsed = parseTrack(trackVal);
    if (parsed) tracks.push(parsed);
  }
  return tracks;
}

export async function startEntityWave(entityType: string, entityId: string): Promise<RotorStation> {
  const stationId = `${entityType}:${entityId}`;
  return getStationTracks(stationId);
}

export async function searchMusic(query: string): Promise<SearchResults> {
  const data = await ymFetch(`/search?text=${encodeURIComponent(query)}&type=all&page=0`);
  const result = data.result || {};
  const tracks: TrackItem[] = [];
  const artists: Artist[] = [];
  const albums: Album[] = [];

  const rawTracks = result.tracks?.results || [];
  for (const t of rawTracks) {
    const parsed = parseTrack(t);
    if (parsed) tracks.push(parsed);
  }

  const rawArtists = result.artists?.results || [];
  for (const a of rawArtists) {
    if (a.id) {
      artists.push({
        id: String(a.id),
        name: a.name || 'Артист',
        cover_uri: a.cover?.uri || a.ogImage,
        genres: a.genres || [],
      });
    }
  }

  const rawAlbums = result.albums?.results || [];
  for (const alb of rawAlbums) {
    if (alb.id) {
      albums.push({
        id: String(alb.id),
        title: alb.title || 'Альбом',
        year: alb.year,
        cover_uri: alb.coverUri || alb.ogImage,
        artist_name: alb.artists?.[0]?.name,
        artist_id: alb.artists?.[0]?.id != null ? String(alb.artists[0].id) : undefined,
        track_count: alb.trackCount,
      });
    }
  }

  return { tracks, artists, albums };
}

export async function getSuggestions(query: string): Promise<string[]> {
  try {
    const data = await ymFetch(`/search/suggest?part=${encodeURIComponent(query)}`);
    return data.result?.suggestions || [];
  } catch {
    return [];
  }
}

export async function startCustomWave(options: CustomWaveOptions): Promise<RotorStation> {
  let stationId = 'user:onyourwave';
  if (options.activity) {
    stationId = `activity:${options.activity}`;
  }

  // Map language to Yandex Rotor schema values ('russian', 'not-russian', 'without-words', 'any')
  let mappedLanguage = 'any';
  if (options.language) {
    if (options.language === 'english' || options.language === 'not-russian') {
      mappedLanguage = 'not-russian';
    } else if (options.language === 'instrumental' || options.language === 'without-words') {
      mappedLanguage = 'without-words';
    } else if (options.language === 'russian') {
      mappedLanguage = 'russian';
    }
  }

  // Both user:onyourwave and activity:* stations support restrictions2 settings
  if (options.mood || options.character || options.language) {
    try {
      await ymFetch(`/rotor/station/${encodeURIComponent(stationId)}/settings3`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          moodEnergy: options.mood || 'all',
          diversity: options.character || 'default',
          language: mappedLanguage,
          type: 'rotor',
        }),
      });
    } catch (err) {
      console.warn(`[startCustomWave] Failed to apply settings3 for ${stationId}:`, err);
    }
  }

  return getStationTracks(stationId);
}

export async function setAudioQuality(quality: string): Promise<void> {
  localStorage.setItem('audio_quality', quality);
}

export async function getAudioQuality(): Promise<string> {
  return localStorage.getItem('audio_quality') || 'hq_320';
}

export async function saveEqualizer(settingsJson: string): Promise<void> {
  localStorage.setItem('equalizer_settings', settingsJson);
}

export async function loadEqualizer(): Promise<string | null> {
  return localStorage.getItem('equalizer_settings');
}

function parseArtistDto(a: any): Artist {
  return {
    id: String(a.id),
    name: a.name || 'Артист',
    cover_uri: a.cover?.uri || a.ogImage,
    genres: Array.isArray(a.genres) ? a.genres : [],
  };
}

function parseAlbumDto(alb: any): Album {
  return {
    id: String(alb.id),
    title: alb.title || 'Альбом',
    year: alb.year,
    cover_uri: alb.coverUri || alb.ogImage,
    artist_name: alb.artists?.[0]?.name,
    artist_id: alb.artists?.[0]?.id != null ? String(alb.artists[0].id) : undefined,
    track_count: alb.trackCount,
  };
}

export async function getArtistDetails(artistId: string): Promise<ArtistDetails> {
  const data = await ymFetch(`/artists/${encodeURIComponent(artistId)}/brief-info`);
  const r = data.result || {};
  const artist = parseArtistDto(r.artist || { id: artistId, name: 'Артист' });

  const popular_tracks: TrackItem[] = [];
  for (const t of r.popularTracks || []) {
    const parsed = parseTrack(t);
    if (parsed) popular_tracks.push(parsed);
  }

  const albums: Album[] = (r.albums || []).filter((a: any) => a?.id).map(parseAlbumDto);
  const also_albums: Album[] = (r.alsoAlbums || []).filter((a: any) => a?.id).map(parseAlbumDto);
  const similar_artists: Artist[] = (r.similarArtists || []).filter((a: any) => a?.id).map(parseArtistDto);

  const monthly_listeners =
    r.stats?.lastMonthListeners != null ? Number(r.stats.lastMonthListeners) : undefined;
  const monthly_listeners_delta =
    r.stats?.lastMonthListenersDelta != null ? Number(r.stats.lastMonthListenersDelta) : undefined;
  const likes_count =
    r.artist?.likesCount != null ? Number(r.artist.likesCount) : undefined;
  const tracks_count =
    r.artist?.counts?.tracks != null ? Number(r.artist.counts.tracks) : undefined;
  const albums_count =
    r.artist?.counts?.directAlbums != null ? Number(r.artist.counts.directAlbums) : undefined;
  const derived_color =
    r.artist?.derivedColors?.accent || r.artist?.derivedColors?.average || undefined;

  const rawRatings = r.artist?.ratings || r.ratings;
  const ratings = rawRatings?.month != null
    ? {
        month: Number(rawRatings.month) || 0,
        week: rawRatings.week != null ? Number(rawRatings.week) : undefined,
        day: rawRatings.day != null ? Number(rawRatings.day) : undefined,
      }
    : undefined;

  return {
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
    description: r.artist?.description?.text || r.description,
  };
}

export async function getAlbumDetails(albumId: string): Promise<AlbumDetails> {
  const data = await ymFetch(`/albums/${encodeURIComponent(albumId)}/with-tracks`);
  const r = data.result || {};
  const album = parseAlbumDto(r);
  const artists: Artist[] = (r.artists || []).filter((a: any) => a?.id).map(parseArtistDto);

  const tracks: TrackItem[] = [];
  for (const vol of r.volumes || []) {
    if (Array.isArray(vol)) {
      for (const t of vol) {
        const parsed = parseTrack(t);
        if (parsed) tracks.push(parsed);
      }
    }
  }

  return {
    album,
    artists,
    tracks,
    genre: r.genre,
    description: r.description,
    likes_count: r.likesCount,
    track_count: r.trackCount ?? tracks.length,
  };
}

export async function getLikedArtists(): Promise<Artist[]> {
  const uid = await ensureUid();
  if (!uid) return [];
  try {
    const data = await ymFetch(`/users/${uid}/likes/artists`);
    const list = Array.isArray(data.result) ? data.result : [];
    return list
      .map((item: any) => item?.artist || item)
      .filter((a: any) => a?.id != null)
      .map(parseArtistDto);
  } catch {
    return [];
  }
}

export async function getSimilarTracks(trackId: string): Promise<TrackItem[]> {
  try {
    const data = await ymFetch(`/tracks/${encodeURIComponent(trackId)}/similar`);
    const raw = data.result?.similarTracks || [];
    const tracks: TrackItem[] = [];
    for (const t of raw) {
      const parsed = parseTrack(t);
      if (parsed) tracks.push(parsed);
    }
    return tracks;
  } catch {
    return [];
  }
}

export async function getLikedAlbumIds(): Promise<string[]> {
  const uid = await ensureUid();
  if (!uid) return [];
  try {
    const data = await ymFetch(`/users/${uid}/likes/albums`);
    const list = Array.isArray(data.result) ? data.result : [];
    return list
      .map((item: any) => item?.id ?? item?.album?.id)
      .filter((id: any) => id != null)
      .map(String);
  } catch {
    return [];
  }
}

export async function likeAlbum(albumId: string): Promise<void> {
  const uid = await ensureUid();
  if (!uid) throw new Error('Не авторизован');
  await ymFetch(`/users/${uid}/likes/albums/add-multiple?album-ids=${encodeURIComponent(albumId)}`, {
    method: 'POST',
  });
}

export async function unlikeAlbum(albumId: string): Promise<void> {
  const uid = await ensureUid();
  if (!uid) throw new Error('Не авторизован');
  await ymFetch(`/users/${uid}/likes/albums/remove?album-ids=${encodeURIComponent(albumId)}`, {
    method: 'POST',
  });
}

function isNewerSemver(current: string, latest: string): boolean {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^[vV]/, '')
      .split(/[-+]/)[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const c = parse(current);
  const l = parse(latest);
  const len = Math.max(c.length, l.length);
  for (let i = 0; i < len; i++) {
    if ((l[i] || 0) > (c[i] || 0)) return true;
    if ((l[i] || 0) < (c[i] || 0)) return false;
  }
  return false;
}

export async function checkGithubRelease(): Promise<AppUpdateInfo> {
  const current_version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.2.0';
  const resp = await fetch('https://api.github.com/repos/dzhanmar1/YM/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
  });

  if (resp.status === 404) {
    return {
      current_version,
      latest_version: current_version,
      has_update: false,
      release_notes: 'Опубликованных релизов пока нет.',
      html_url: 'https://github.com/dzhanmar1/YM/releases',
      source: 'github',
    };
  }

  if (!resp.ok) {
    throw new Error(`GitHub API вернул статус ${resp.status}`);
  }

  const data = await resp.json();
  const latest_version = String(data.tag_name || current_version).replace(/^[vV]/, '');
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const chosenAsset = assets[0];

  return {
    current_version,
    latest_version,
    has_update: isNewerSemver(current_version, latest_version),
    release_notes: data.body || '',
    published_at: data.published_at,
    download_url: chosenAsset?.browser_download_url,
    html_url: data.html_url || 'https://github.com/dzhanmar1/YM/releases',
    asset_name: chosenAsset?.name,
    source: 'github',
  };
}

export async function getArtistExternalMeta(name: string): Promise<import('../types').ExternalArtistMeta> {
  try {
    const res = await fetch(`/api/meta/artist?name=${encodeURIComponent(name)}`);
    if (!res.ok) return { found: false, ended: false, tags: [] };
    return await res.json();
  } catch {
    return { found: false, ended: false, tags: [] };
  }
}

export async function getAlbumExternalMeta(
  title: string,
  artist: string
): Promise<import('../types').ExternalAlbumMeta> {
  try {
    const res = await fetch(
      `/api/meta/album?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}`
    );
    if (!res.ok) return { found: false, tags: [] };
    return await res.json();
  } catch {
    return { found: false, tags: [] };
  }
}
