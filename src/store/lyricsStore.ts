import { create } from 'zustand';
import * as api from '../api';
import type { SyncedLyrics } from '../types';

const OFFSET_STORAGE_KEY = 'ym_lyrics_offset_ms';
const DEFAULT_SYNC_OFFSET_MS = 220;

function readSavedSyncOffset(): number {
  if (typeof window === 'undefined') return DEFAULT_SYNC_OFFSET_MS;
  try {
    const raw = localStorage.getItem(OFFSET_STORAGE_KEY);
    if (raw === null) return DEFAULT_SYNC_OFFSET_MS;
    const num = Number(raw);
    return Number.isFinite(num) ? Math.max(-2000, Math.min(2000, num)) : DEFAULT_SYNC_OFFSET_MS;
  } catch {
    return DEFAULT_SYNC_OFFSET_MS;
  }
}

interface LyricsState {
  lyrics: SyncedLyrics | null;
  isLoading: boolean;
  error: string | null;
  isKaraokeOpen: boolean;
  activeLineIndex: number;
  syncOffsetMs: number;

  toggleKaraoke: () => void;
  setKaraokeOpen: (open: boolean) => void;
  setSyncOffsetMs: (ms: number) => void;
  loadLyrics: (trackId: string, trackTitle?: string, artistName?: string, durationSeconds?: number) => Promise<void>;
  updateActiveLine: (currentTimeMs: number) => void;
  clearLyrics: () => void;
}

export const useLyricsStore = create<LyricsState>((set, get) => ({
  lyrics: null,
  isLoading: false,
  error: null,
  isKaraokeOpen: false,
  activeLineIndex: -1,
  syncOffsetMs: readSavedSyncOffset(),

  toggleKaraoke: () => set((s) => ({ isKaraokeOpen: !s.isKaraokeOpen })),
  setKaraokeOpen: (open: boolean) => set({ isKaraokeOpen: open }),

  setSyncOffsetMs: (ms: number) => {
    const clamped = Math.max(-2000, Math.min(2000, Math.round(ms)));
    try {
      localStorage.setItem(OFFSET_STORAGE_KEY, String(clamped));
    } catch {}
    set({ syncOffsetMs: clamped });
  },

  loadLyrics: async (trackId: string, trackTitle?: string, artistName?: string, durationSeconds?: number) => {
    set({ isLoading: true, error: null, lyrics: null, activeLineIndex: -1 });
    try {
      const data = await api.getLyrics(trackId, trackTitle, artistName, durationSeconds);
      set({ lyrics: data, isLoading: false });
    } catch {
      set({ error: 'Текст песни не найден', isLoading: false });
    }
  },

  updateActiveLine: (currentTimeMs: number) => {
    const { lyrics, activeLineIndex, syncOffsetMs } = get();
    if (!lyrics || !lyrics.is_synced || lyrics.lines.length === 0) {
      if (activeLineIndex !== -1) set({ activeLineIndex: -1 });
      return;
    }

    const effectiveMs = Math.max(0, currentTimeMs + syncOffsetMs);
    const lines = lyrics.lines;
    let newIndex = -1;

    for (let i = 0; i < lines.length; i++) {
      if (effectiveMs >= lines[i].time_ms) {
        newIndex = i;
      } else {
        break;
      }
    }

    if (newIndex !== activeLineIndex) {
      set({ activeLineIndex: newIndex });
    }
  },

  clearLyrics: () => set({ lyrics: null, activeLineIndex: -1, error: null }),
}));
