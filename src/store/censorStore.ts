import { create } from 'zustand';
import type { TrackItem } from '../types';
import {
  ensureCensorDbLoaded,
  getCensorDbStats,
  getCensorEntryForTrack,
  normalizeTrackId,
  type CensorTrackEntry,
} from '../services/fckCensor';

const ENABLED_STORAGE_KEY = 'ym_fckcensor_enabled';
const BYPASS_STORAGE_KEY = 'ym_fckcensor_bypass_ids';

function readInitialEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = localStorage.getItem(ENABLED_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== 'false' && raw !== '0';
  } catch {
    return true;
  }
}

function readInitialBypassMap(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(BYPASS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const cleaned: Record<string, boolean> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (val === true) cleaned[key] = true;
    }
    return cleaned;
  } catch {
    return {};
  }
}

function persistBypassMap(map: Record<string, boolean>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(BYPASS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

export interface TrackCensorResolution {
  active: boolean;
  bypassed: boolean;
  entry: CensorTrackEntry | null;
}

export interface CensorState {
  enabled: boolean;
  bypassTrackIds: Record<string, boolean>;
  dbLoaded: boolean;
  dbLoading: boolean;
  trackCount: number;
  albumCount: number;
  error: string | null;
  lastUpdated: number | null;
  source: string;

  setEnabled: (enabled: boolean) => void;
  toggleTrackBypass: (trackId: string) => void;
  isTrackBypassed: (trackId: string) => boolean;
  initDb: () => Promise<void>;
  refreshDb: (force?: boolean) => Promise<void>;
  resolveTrackOverride: (track: TrackItem) => TrackCensorResolution;
}

const initialStats = getCensorDbStats();

export const useCensorStore = create<CensorState>((set, get) => ({
  enabled: readInitialEnabled(),
  bypassTrackIds: readInitialBypassMap(),
  dbLoaded: initialStats.loaded,
  dbLoading: false,
  trackCount: initialStats.trackCount,
  albumCount: initialStats.albumCount,
  error: initialStats.error ?? null,
  lastUpdated: initialStats.updatedAt,
  source: initialStats.source,

  setEnabled: (enabled: boolean) => {
    try {
      localStorage.setItem(ENABLED_STORAGE_KEY, String(enabled));
    } catch {
      // Ignore storage errors.
    }
    set({ enabled });
  },

  toggleTrackBypass: (trackId: string) => {
    const { id } = normalizeTrackId(trackId);
    if (!id) return;
    const current = get().bypassTrackIds;
    const next = { ...current };
    if (next[id]) {
      delete next[id];
    } else {
      next[id] = true;
    }
    persistBypassMap(next);
    set({ bypassTrackIds: next });
  },

  isTrackBypassed: (trackId: string) => {
    const { id } = normalizeTrackId(trackId);
    if (!id) return false;
    return Boolean(get().bypassTrackIds[id]);
  },

  initDb: async () => {
    await get().refreshDb(false);
  },

  refreshDb: async (force = false) => {
    if (get().dbLoading) return;
    set({ dbLoading: true, error: null });
    try {
      await ensureCensorDbLoaded(force);
      const stats = getCensorDbStats();
      set({
        dbLoaded: stats.loaded,
        dbLoading: false,
        trackCount: stats.trackCount,
        albumCount: stats.albumCount,
        lastUpdated: stats.updatedAt,
        source: stats.source,
        error: stats.error ?? null,
      });
    } catch (err) {
      const stats = getCensorDbStats();
      set({
        dbLoaded: stats.loaded,
        dbLoading: false,
        trackCount: stats.trackCount,
        albumCount: stats.albumCount,
        lastUpdated: stats.updatedAt,
        source: stats.source,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  resolveTrackOverride: (track: TrackItem): TrackCensorResolution => {
    if (!track || !track.id) {
      return { active: false, bypassed: false, entry: null };
    }

    const { id } = normalizeTrackId(track.id);
    const rawEntry = getCensorEntryForTrack(id, track.album_id);
    if (!rawEntry) {
      return { active: false, bypassed: false, entry: null };
    }

    const entry: CensorTrackEntry =
      !track.available && rawEntry.audioUrl
        ? { ...rawEntry, reason: 'restored' }
        : rawEntry;

    const { enabled, bypassTrackIds } = get();
    const bypassed = Boolean(bypassTrackIds[id]);
    const hasPlayableAudio = Boolean(entry.audioUrl);
    const active = enabled && hasPlayableAudio && !bypassed;

    return { active, bypassed, entry };
  },
}));
