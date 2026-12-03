import type { RepeatMode, TrackItem } from '../types';

export interface PersistedPlayerState {
  currentTrack: TrackItem | null;
  queue: TrackItem[];
  queueIndex: number;
  volume: number;
  isMuted: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  history: TrackItem[];
  playbackSource?: string;
}

const STORAGE_KEY = 'ym_player_session_state';
const FLUSH_DELAY_MS = 250;

let cachedState: PersistedPlayerState | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let unloadListenersAttached = false;

function flushPlayerStateToStorage(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!cachedState) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cachedState));
  } catch (e) {
    console.warn('Failed to persist player state:', e);
  }
}

function ensureUnloadListeners(): void {
  if (unloadListenersAttached || typeof window === 'undefined') return;
  unloadListenersAttached = true;
  window.addEventListener('pagehide', flushPlayerStateToStorage);
  window.addEventListener('beforeunload', flushPlayerStateToStorage);
}

export function savePlayerState(state: Partial<PersistedPlayerState>) {
  try {
    ensureUnloadListeners();
    const existing = cachedState || loadPlayerState() || {
      currentTrack: null,
      queue: [],
      queueIndex: 0,
      volume: 0.85,
      isMuted: false,
      repeat: 'off' as RepeatMode,
      shuffle: false,
      history: [],
      playbackSource: 'Моя волна',
    };

    const merged: PersistedPlayerState = { ...existing, ...state };
    // Limit queue size in storage to max 100 tracks to avoid large localStorage payload
    if (merged.queue && merged.queue.length > 100) {
      merged.queue = merged.queue.slice(0, 100);
    }
    // Limit history size to max 100 tracks
    if (merged.history && merged.history.length > 100) {
      merged.history = merged.history.slice(0, 100);
    }

    cachedState = merged;

    if (flushTimer !== null) {
      clearTimeout(flushTimer);
    }
    flushTimer = setTimeout(flushPlayerStateToStorage, FLUSH_DELAY_MS);
  } catch (e) {
    console.warn('Failed to persist player state:', e);
  }
}

export function loadPlayerState(): PersistedPlayerState | null {
  if (cachedState) return cachedState;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const loaded: PersistedPlayerState = {
      currentTrack: parsed.currentTrack || null,
      queue: Array.isArray(parsed.queue) ? parsed.queue : [],
      queueIndex: typeof parsed.queueIndex === 'number' ? parsed.queueIndex : 0,
      volume: typeof parsed.volume === 'number' ? Math.max(0, Math.min(1, parsed.volume)) : 0.85,
      isMuted: Boolean(parsed.isMuted),
      repeat: parsed.repeat || 'off',
      shuffle: Boolean(parsed.shuffle),
      history: Array.isArray(parsed.history) ? parsed.history : [],
      playbackSource: typeof parsed.playbackSource === 'string' ? parsed.playbackSource : 'Моя волна',
    };
    cachedState = loaded;
    return loaded;
  } catch (e) {
    console.warn('Failed to load persisted player state:', e);
    return null;
  }
}
