import { useEffect, useRef } from 'react';
import { usePlayerStore } from '../store/playerStore';
import { formatCoverUrl, type TrackItem } from '../types';

export interface LoomMediaState {
  playing: boolean;
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  progress: number;
  duration: number;
  volume: number;
  muted: boolean;
  liked: boolean;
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
  playExternal: (options: LoomPlayExternalOptions) => Promise<void>;
  getState: () => LoomMediaState;
}

interface LoomHostMediaBridge {
  onState?: (state: LoomMediaState) => void;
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
  const artist = track?.artists
    ? Array.isArray(track.artists)
      ? track.artists.join(', ')
      : String(track.artists)
    : '';
  const coverUrl = track?.cover_uri
    ? track.cover_uri.startsWith('http://') ||
      track.cover_uri.startsWith('https://') ||
      track.cover_uri.startsWith('/')
      ? track.cover_uri.includes('%%')
        ? formatCoverUrl(track.cover_uri, '200x200')
        : track.cover_uri
      : formatCoverUrl(track.cover_uri, '200x200')
    : '';
  const liked = Boolean(track?.id && s.likedIds?.has(String(track.id)));
  const source: 'yandex' | 'loom-cloud' =
    track?.source === 'loom-cloud' || Boolean(track?.external_url) ? 'loom-cloud' : 'yandex';

  return {
    playing: Boolean(s.isPlaying),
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
    source,
  };
}

function emitMediaState(state: LoomMediaState): void {
  try {
    window.__LOOM_MEDIA_BRIDGE__?.onState?.(state);
  } catch {
    // Ignore host callback errors
  }
  try {
    const message = { type: 'ym:media:state', state, ...state };
    window.postMessage(message, '*');
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(message, '*');
    }
  } catch {
    // Ignore cross-frame postMessage errors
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
      if (s.currentTrack && s.currentTrack.source !== 'loom-cloud' && !s.currentTrack.external_url) {
        await s.toggleLike(s.currentTrack);
      }
    },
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

    const emitNow = () => {
      if (throttleTimer !== null) {
        window.clearTimeout(throttleTimer);
        throttleTimer = null;
      }
      const nextState = buildMediaState();
      lastNonProgressSig = JSON.stringify([
        nextState.playing,
        nextState.title,
        nextState.artist,
        nextState.album,
        nextState.coverUrl,
        Math.round(nextState.duration),
        Math.round(nextState.volume * 100),
        nextState.muted,
        nextState.liked,
        nextState.source,
      ]);
      lastEmittedAt = Date.now();
      emitMediaState(nextState);
    };

    emitNow();

    const unsubscribe = usePlayerStore.subscribe(() => {
      const nextState = buildMediaState();
      const sig = JSON.stringify([
        nextState.playing,
        nextState.title,
        nextState.artist,
        nextState.album,
        nextState.coverUrl,
        Math.round(nextState.duration),
        Math.round(nextState.volume * 100),
        nextState.muted,
        nextState.liked,
        nextState.source,
      ]);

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

    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object' || data.type !== 'loom:media:cmd') return;
      const cmd = typeof data.cmd === 'string' ? data.cmd : typeof data.action === 'string' ? data.action : '';
      if (!cmd) return;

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
            case 'like':
              await api.toggleLike();
              break;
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
