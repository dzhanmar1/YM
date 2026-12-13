import { create } from 'zustand';
import type { TrackItem } from '../types';

export interface ListeningLogEntry {
  trackId: string;
  title: string;
  artists: string[];
  artistIds?: string[];
  cover_uri?: string;
  durationSec: number;
  listenedAt: number;
  source?: 'local' | 'yandex';
}

export interface ArtistPlayRecord {
  artistId?: string;
  artistName: string;
  coverUri?: string;
  plays: number;
  totalSeconds: number;
  timestamp: number;
  trackId?: string;
  source?: 'local' | 'yandex';
}

export interface MonthlyTopArtist {
  artistId?: string;
  artistName: string;
  coverUri?: string;
  plays: number;
  totalSeconds: number;
  lastPlayedAt: number;
}

export type YandexHistoryTrackInput =
  | {
      track: TrackItem;
      played_at?: string | number;
      timestamp_ms?: number;
      playedAt?: string | number;
      timestamp?: string | number;
    }
  | (TrackItem & {
      played_at?: string | number;
      playedAt?: string | number;
      timestamp?: string | number;
      timestamp_ms?: number;
      listened_at?: string | number;
      listenedAt?: string | number;
    });

const STATS_STORAGE_KEY = 'ym_listening_log_v1';
const ARTIST_STATS_STORAGE_KEY = 'ym_artist_listening_log_v1';
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 1500;
const MAX_ARTIST_RECORDS = 3000;
const DEDUP_WINDOW_MS = 10 * 60 * 1000;

function normalizeArtistKey(name: string): string {
  return name.trim().toLowerCase();
}

function parseOptionalTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Support seconds or milliseconds
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 1e12 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

function buildArtistRecordsFromEntry(entry: ListeningLogEntry): ArtistPlayRecord[] {
  const names = Array.isArray(entry.artists) ? entry.artists : [];
  const ids = Array.isArray(entry.artistIds) ? entry.artistIds : [];
  const out: ArtistPlayRecord[] = [];
  for (let i = 0; i < names.length; i++) {
    const artistName = (names[i] || '').trim();
    if (!artistName) continue;
    out.push({
      artistId: ids[i] ? String(ids[i]) : undefined,
      artistName,
      coverUri: entry.cover_uri,
      plays: 1,
      totalSeconds: entry.durationSec,
      timestamp: entry.listenedAt,
      trackId: entry.trackId,
      source: entry.source || 'local',
    });
  }
  return out;
}

function loadLog(): ListeningLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STATS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const cutoff = Date.now() - RETENTION_MS;
    return arr.filter(
      (e) => e && typeof e.trackId === 'string' && typeof e.listenedAt === 'number' && e.listenedAt >= cutoff
    );
  } catch {
    return [];
  }
}

function loadArtistLog(fallbackEntries: ListeningLogEntry[]): ArtistPlayRecord[] {
  if (typeof window === 'undefined') return [];
  const cutoff = Date.now() - RETENTION_MS;
  try {
    const raw = localStorage.getItem(ARTIST_STATS_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        const filtered = arr.filter(
          (e) =>
            e &&
            typeof e.artistName === 'string' &&
            typeof e.timestamp === 'number' &&
            e.timestamp >= cutoff
        );
        if (filtered.length > 0 || fallbackEntries.length === 0) {
          return filtered;
        }
      }
    }
  } catch {}

  // Backfill from existing 30-day ListeningLogEntry records for seamless upgrade
  if (fallbackEntries.length > 0) {
    const migrated: ArtistPlayRecord[] = [];
    for (const entry of fallbackEntries) {
      if (entry.listenedAt >= cutoff) {
        migrated.push(...buildArtistRecordsFromEntry(entry));
      }
    }
    saveArtistLog(migrated);
    return migrated.slice(-MAX_ARTIST_RECORDS);
  }
  return [];
}

function saveLog(entries: ListeningLogEntry[]): void {
  try {
    localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {}
}

function saveArtistLog(records: ArtistPlayRecord[]): void {
  try {
    localStorage.setItem(ARTIST_STATS_STORAGE_KEY, JSON.stringify(records.slice(-MAX_ARTIST_RECORDS)));
  } catch {}
}

export function computeMonthlyTopArtists(
  artistLogs: ArtistPlayRecord[],
  limit = 10
): MonthlyTopArtist[] {
  const cutoff = Date.now() - RETENTION_MS;
  const byKey = new Map<string, MonthlyTopArtist>();
  const nameToKey = new Map<string, string>();

  for (const rec of artistLogs) {
    if (!rec || !rec.artistName || rec.timestamp < cutoff) continue;
    const normName = normalizeArtistKey(rec.artistName);
    if (!normName) continue;

    let key = rec.artistId ? `id:${rec.artistId}` : nameToKey.get(normName) || `name:${normName}`;

    // If a name-only bucket already exists and we now have an artistId, merge it into the id bucket
    if (rec.artistId && nameToKey.has(normName)) {
      const existingKey = nameToKey.get(normName)!;
      if (existingKey !== key && existingKey.startsWith('name:')) {
        const oldBucket = byKey.get(existingKey);
        if (oldBucket) {
          byKey.delete(existingKey);
          const target = byKey.get(key);
          if (target) {
            target.plays += oldBucket.plays;
            target.totalSeconds += oldBucket.totalSeconds;
            target.lastPlayedAt = Math.max(target.lastPlayedAt, oldBucket.lastPlayedAt);
            if (!target.coverUri && oldBucket.coverUri) target.coverUri = oldBucket.coverUri;
          } else {
            byKey.set(key, { ...oldBucket, artistId: rec.artistId });
          }
        }
        nameToKey.set(normName, key);
      }
    }

    if (!nameToKey.has(normName)) {
      nameToKey.set(normName, key);
    }

    const bucket = byKey.get(key);
    if (bucket) {
      bucket.plays += Math.max(1, rec.plays || 1);
      bucket.totalSeconds += Math.max(0, rec.totalSeconds || 0);
      if (rec.timestamp >= bucket.lastPlayedAt) {
        bucket.lastPlayedAt = rec.timestamp;
        if (rec.coverUri) bucket.coverUri = rec.coverUri;
        if (rec.artistId && !bucket.artistId) bucket.artistId = rec.artistId;
      } else if (!bucket.coverUri && rec.coverUri) {
        bucket.coverUri = rec.coverUri;
      }
    } else {
      byKey.set(key, {
        artistId: rec.artistId,
        artistName: rec.artistName.trim(),
        coverUri: rec.coverUri,
        plays: Math.max(1, rec.plays || 1),
        totalSeconds: Math.max(0, rec.totalSeconds || 0),
        lastPlayedAt: rec.timestamp,
      });
    }
  }

  return Array.from(byKey.values())
    .sort((a, b) => {
      if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds;
      if (b.plays !== a.plays) return b.plays - a.plays;
      return b.lastPlayedAt - a.lastPlayedAt;
    })
    .slice(0, Math.max(1, limit));
}

interface StatsState {
  entries: ListeningLogEntry[];
  artistLogs: ArtistPlayRecord[];
  lastYandexSyncAt: number | null;
  recordPlay: (track: TrackItem, listenedSec?: number) => void;
  getMonthlyTopArtists: (limit?: number) => MonthlyTopArtist[];
  mergeYandexHistory: (tracks: YandexHistoryTrackInput[]) => number;
  clearStats: () => void;
}

const initialEntries = loadLog();
const initialArtistLogs = loadArtistLog(initialEntries);

export const useStatsStore = create<StatsState>((set, get) => ({
  entries: initialEntries,
  artistLogs: initialArtistLogs,
  lastYandexSyncAt: null,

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
      artistIds: track.artist_ids,
      cover_uri: track.cover_uri,
      durationSec: durSec,
      listenedAt: now,
      source: 'local',
    };

    const nextEntries = [...get().entries.filter((e) => e.listenedAt >= cutoff), entry].slice(-MAX_ENTRIES);
    const newArtistRecords = buildArtistRecordsFromEntry(entry);
    const nextArtistLogs = [
      ...get().artistLogs.filter((r) => r.timestamp >= cutoff),
      ...newArtistRecords,
    ].slice(-MAX_ARTIST_RECORDS);

    saveLog(nextEntries);
    saveArtistLog(nextArtistLogs);
    set({ entries: nextEntries, artistLogs: nextArtistLogs });
  },

  getMonthlyTopArtists: (limit = 10) => {
    return computeMonthlyTopArtists(get().artistLogs, limit);
  },

  mergeYandexHistory: (tracks) => {
    if (!Array.isArray(tracks) || tracks.length === 0) {
      set({ lastYandexSyncAt: Date.now() });
      return 0;
    }

    const now = Date.now();
    const cutoff = now - RETENTION_MS;
    const existingEntries = get().entries.filter((e) => e.listenedAt >= cutoff);
    const existingArtistLogs = get().artistLogs.filter((r) => r.timestamp >= cutoff);

    // Count existing occurrences per trackId for timestamp-less deduplication
    const existingCountByTrack = new Map<string, number>();
    const existingTimestampsByTrack = new Map<string, number[]>();
    const artistIdByName = new Map<string, string>();

    for (const e of existingEntries) {
      existingCountByTrack.set(e.trackId, (existingCountByTrack.get(e.trackId) || 0) + 1);
      const list = existingTimestampsByTrack.get(e.trackId);
      if (list) list.push(e.listenedAt);
      else existingTimestampsByTrack.set(e.trackId, [e.listenedAt]);
    }

    const seenWithoutTsInBatch = new Map<string, number>();
    const addedEntries: ListeningLogEntry[] = [];
    const addedArtistRecords: ArtistPlayRecord[] = [];

    for (let i = 0; i < tracks.length; i++) {
      const rawItem = tracks[i] as any;
      if (!rawItem) continue;
      const trk: TrackItem = rawItem.track && typeof rawItem.track === 'object' ? rawItem.track : rawItem;
      if (!trk?.id) continue;
      const trackId = String(trk.id);

      // Collect artist ID mappings for opportunistic enrichment
      if (Array.isArray(trk.artists) && Array.isArray(trk.artist_ids)) {
        for (let a = 0; a < trk.artists.length; a++) {
          const name = trk.artists[a]?.trim();
          const aid = trk.artist_ids[a];
          if (name && aid) {
            artistIdByName.set(normalizeArtistKey(name), String(aid));
          }
        }
      }

      const rawTs =
        parseOptionalTimestamp(rawItem.timestamp_ms) ??
        parseOptionalTimestamp(rawItem.played_at) ??
        parseOptionalTimestamp(rawItem.playedAt) ??
        parseOptionalTimestamp(rawItem.timestamp) ??
        parseOptionalTimestamp(rawItem.listened_at) ??
        parseOptionalTimestamp(rawItem.listenedAt);

      if (rawTs !== null) {
        if (rawTs < cutoff) continue;
        const timestamps = existingTimestampsByTrack.get(trackId) || [];
        const isDuplicate = timestamps.some((ts) => Math.abs(ts - rawTs) <= DEDUP_WINDOW_MS);
        if (isDuplicate) continue;
        timestamps.push(rawTs);
        existingTimestampsByTrack.set(trackId, timestamps);
        existingCountByTrack.set(trackId, (existingCountByTrack.get(trackId) || 0) + 1);

        const durSec = Math.max(30, Math.min(900, Math.round((trk.duration_ms || 180000) / 1000)));
        const entry: ListeningLogEntry = {
          trackId,
          title: trk.title || '',
          artists: Array.isArray(trk.artists) ? trk.artists : [],
          artistIds: trk.artist_ids,
          cover_uri: trk.cover_uri,
          durationSec: durSec,
          listenedAt: rawTs,
          source: 'yandex',
        };
        addedEntries.push(entry);
        addedArtistRecords.push(...buildArtistRecordsFromEntry(entry));
      } else {
        // No timestamp from server: only add occurrences exceeding what we already logged in 30d
        const seenInBatch = (seenWithoutTsInBatch.get(trackId) || 0) + 1;
        seenWithoutTsInBatch.set(trackId, seenInBatch);
        const alreadyHave = existingCountByTrack.get(trackId) || 0;
        if (seenInBatch <= alreadyHave) continue;

        existingCountByTrack.set(trackId, alreadyHave + 1);
        const syntheticTs = now - (i + 1) * 60_000;
        const durSec = Math.max(30, Math.min(900, Math.round((trk.duration_ms || 180000) / 1000)));
        const entry: ListeningLogEntry = {
          trackId,
          title: trk.title || '',
          artists: Array.isArray(trk.artists) ? trk.artists : [],
          artistIds: trk.artist_ids,
          cover_uri: trk.cover_uri,
          durationSec: durSec,
          listenedAt: syntheticTs,
          source: 'yandex',
        };
        addedEntries.push(entry);
        addedArtistRecords.push(...buildArtistRecordsFromEntry(entry));
      }
    }

    // Opportunistically enrich existing artist logs with missing artistId
    let enrichedAny = false;
    const enrichedExistingArtistLogs = existingArtistLogs.map((rec) => {
      if (!rec.artistId && rec.artistName) {
        const foundId = artistIdByName.get(normalizeArtistKey(rec.artistName));
        if (foundId) {
          enrichedAny = true;
          return { ...rec, artistId: foundId };
        }
      }
      return rec;
    });

    if (addedEntries.length === 0 && !enrichedAny) {
      set({ lastYandexSyncAt: now });
      return 0;
    }

    const nextEntries = [...existingEntries, ...addedEntries]
      .sort((a, b) => a.listenedAt - b.listenedAt)
      .slice(-MAX_ENTRIES);
    const nextArtistLogs = [...enrichedExistingArtistLogs, ...addedArtistRecords]
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-MAX_ARTIST_RECORDS);

    saveLog(nextEntries);
    saveArtistLog(nextArtistLogs);
    set({
      entries: nextEntries,
      artistLogs: nextArtistLogs,
      lastYandexSyncAt: now,
    });
    return addedEntries.length;
  },

  clearStats: () => {
    try {
      localStorage.removeItem(STATS_STORAGE_KEY);
      localStorage.removeItem(ARTIST_STATS_STORAGE_KEY);
    } catch {}
    set({ entries: [], artistLogs: [], lastYandexSyncAt: null });
  },
}));
