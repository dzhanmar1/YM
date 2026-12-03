import { create } from 'zustand';
import type { TrackItem } from '../types';

export interface ListeningLogEntry {
  trackId: string;
  title: string;
  artists: string[];
  cover_uri?: string;
  durationSec: number;
  listenedAt: number;
}

const STATS_STORAGE_KEY = 'ym_listening_log_v1';
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function loadLog(): ListeningLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STATS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const cutoff = Date.now() - RETENTION_MS;
    return arr.filter((e) => e && typeof e.trackId === 'string' && typeof e.listenedAt === 'number' && e.listenedAt >= cutoff);
  } catch {
    return [];
  }
}

function saveLog(entries: ListeningLogEntry[]): void {
  try {
    localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(entries.slice(-1500)));
  } catch {}
}

interface StatsState {
  entries: ListeningLogEntry[];
  recordPlay: (track: TrackItem, listenedSec?: number) => void;
  clearStats: () => void;
}

export const useStatsStore = create<StatsState>((set, get) => ({
  entries: loadLog(),

  recordPlay: (track, listenedSec) => {
    if (!track?.id) return;
    const now = Date.now();
    const cutoff = now - RETENTION_MS;
    const durSec =
      listenedSec && listenedSec > 10
        ? Math.min(Math.round(listenedSec), 900)
        : Math.max(30, Math.round((track.duration_ms || 180000) / 1000));

    const entry: ListeningLogEntry = {
      trackId: String(track.id),
      title: track.title,
      artists: track.artists || [],
      cover_uri: track.cover_uri,
      durationSec: durSec,
      listenedAt: now,
    };

    const next = [...get().entries.filter((e) => e.listenedAt >= cutoff), entry].slice(-1500);
    saveLog(next);
    set({ entries: next });
  },

  clearStats: () => {
    try {
      localStorage.removeItem(STATS_STORAGE_KEY);
    } catch {}
    set({ entries: [] });
  },
}));
