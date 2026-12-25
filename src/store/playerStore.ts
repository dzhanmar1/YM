import { create } from 'zustand';
import * as api from '../api';
import { formatCoverUrl, type RepeatMode, type RotorStation, type StreamInfo, type TrackItem } from '../types';
import { useLyricsStore } from './lyricsStore';
import { useCensorStore } from './censorStore';
import { getFallbackAudioUrl } from '../services/fckCensor';
import { savePlayerState, loadPlayerState } from './playerPersistence';
import { getCurrentAudioTime, playUrlSync, resumeAudioSync } from '../utils/audioBridge';
import { preloadTrackCovers } from '../utils/coverPreload';
import { extractPaletteFromCover } from '../utils/colorExtractor';

let latestPlayRequestId = 0;

// Strict anti-double-skip / cascade guard for playNext, playPrev & handleTrackEnded
const SKIP_COOLDOWN_MS = 280;
let lastSkipAtMs = 0;
let isAdvancing = false;
let lastHandledEndedKey = '';

// Persistent 72-hour Wave freshness memory so "Моя волна" doesn't repeat yesterday's tracks across sessions
const WAVE_RECENT_KEY = 'ym_wave_recent_tracks';
const WAVE_CURSOR_KEY = 'ym_wave_station_cursors';
const WAVE_SESSION_KEY = 'ym_wave_sessions_v1';
const WAVE_RECENT_CURSORS_KEY = 'ym_wave_recent_cursors_v1';
const WAVE_RECENT_TTL_MS = 72 * 60 * 60 * 1000;
const WAVE_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const WAVE_RECENT_MAX = 300;
const WAVE_CURSORS_MAX = 60;

interface RecentWaveEntry {
  id: string;
  ts: number;
}

interface RecentWaveCursorEntry {
  cursor: string;
  ts: number;
}

interface StoredWaveSession {
  sessionId: string;
  ts: number;
}

export interface CurrentTrackCensorState {
  active: boolean;
  bypassed: boolean;
  reason: 'uncensored' | 'restored';
  hasReplacement: boolean;
}

interface ActivePlaySession {
  playId: string;
  track: TrackItem;
  startedAtMs: number;
  startedIso: string;
  radioSessionId?: string;
  from: string;
  context: string;
  milestoneReported: boolean;
  endReported: boolean;
  maxPositionSec: number;
}

let activePlaySession: ActivePlaySession | null = null;

function generatePlayId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {}
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

function buildPlayFrom(isWave: boolean): string {
  // Always align `from` with X-Yandex-Music-Client: YandexMusicAndroid/24023621 so /plays & /play-audio accept the play
  if (isWave) {
    return 'mobile-home-rup_main-radio-default';
  }
  return 'mobile-home-playlist-default';
}

function readRecentWaveEntries(): RecentWaveEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(WAVE_RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - WAVE_RECENT_TTL_MS;
    return parsed.filter(
      (e: any): e is RecentWaveEntry =>
        e && typeof e.id === 'string' && typeof e.ts === 'number' && e.ts >= cutoff
    );
  } catch {
    return [];
  }
}

function getRecentWaveIds(): Set<string> {
  return new Set(readRecentWaveEntries().map((e) => e.id));
}

function formatRotorQueueCursor(track?: TrackItem | null): string | undefined {
  if (!track?.id) return undefined;
  return track.album_id ? `${track.id}:${track.album_id}` : track.id;
}

function readRecentWaveCursors(): RecentWaveCursorEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(WAVE_RECENT_CURSORS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - WAVE_RECENT_TTL_MS;
    return parsed.filter(
      (e: any): e is RecentWaveCursorEntry =>
        e && typeof e.cursor === 'string' && typeof e.ts === 'number' && e.ts >= cutoff
    );
  } catch {
    return [];
  }
}

function recordWaveTrackHeard(track?: TrackItem | string | null): void {
  if (!track || typeof window === 'undefined') return;
  const trackId = typeof track === 'string' ? track : track.id;
  if (!trackId) return;
  const now = Date.now();
  try {
    const entries = readRecentWaveEntries().filter((e) => e.id !== trackId);
    entries.unshift({ id: trackId, ts: now });
    localStorage.setItem(WAVE_RECENT_KEY, JSON.stringify(entries.slice(0, WAVE_RECENT_MAX)));
  } catch {}

  const cursor = typeof track === 'string' ? track : formatRotorQueueCursor(track);
  if (cursor) {
    try {
      const cursors = readRecentWaveCursors().filter((c) => c.cursor !== cursor);
      cursors.unshift({ cursor, ts: now });
      localStorage.setItem(WAVE_RECENT_CURSORS_KEY, JSON.stringify(cursors.slice(0, WAVE_CURSORS_MAX)));
    } catch {}
  }
}

function buildWaveQueueCursors(activeQueue: TrackItem[], currentTrack?: TrackItem | null, limit = 20): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushCursor = (cursor?: string) => {
    if (!cursor || seen.has(cursor) || result.length >= limit) return;
    seen.add(cursor);
    result.push(cursor);
  };

  // Prefer the tail/most recent tracks from the active queue first
  for (let i = activeQueue.length - 1; i >= 0 && result.length < limit; i--) {
    pushCursor(formatRotorQueueCursor(activeQueue[i]));
  }
  if (currentTrack) {
    pushCursor(formatRotorQueueCursor(currentTrack));
  }
  for (const entry of readRecentWaveCursors()) {
    if (result.length >= limit) break;
    pushCursor(entry.cursor);
  }
  return result;
}

function saveStationCursor(stationId: string, cursor?: string): void {
  if (!stationId || !cursor || typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(WAVE_CURSOR_KEY);
    const map: Record<string, string> = raw ? JSON.parse(raw) : {};
    map[stationId] = cursor;
    localStorage.setItem(WAVE_CURSOR_KEY, JSON.stringify(map));
  } catch {}
}

function loadStationCursor(stationId: string): string | undefined {
  if (!stationId || typeof window === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(WAVE_CURSOR_KEY);
    if (!raw) return undefined;
    const map: Record<string, string> = JSON.parse(raw);
    return typeof map[stationId] === 'string' ? map[stationId] : undefined;
  } catch {
    return undefined;
  }
}

function saveWaveSessionId(key: string, sessionId?: string): void {
  if (!key || !sessionId || typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(WAVE_SESSION_KEY);
    const map: Record<string, StoredWaveSession> = raw ? JSON.parse(raw) : {};
    map[key] = { sessionId, ts: Date.now() };
    // Prune expired sessions
    const cutoff = Date.now() - WAVE_SESSION_TTL_MS;
    const cleaned: Record<string, StoredWaveSession> = {};
    for (const [k, v] of Object.entries(map)) {
      if (v && typeof v.sessionId === 'string' && typeof v.ts === 'number' && v.ts >= cutoff) {
        cleaned[k] = v;
      }
    }
    localStorage.setItem(WAVE_SESSION_KEY, JSON.stringify(cleaned));
  } catch {}
}

function loadWaveSessionId(key: string): string | undefined {
  if (!key || typeof window === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(WAVE_SESSION_KEY);
    if (!raw) return undefined;
    const map: Record<string, StoredWaveSession> = JSON.parse(raw);
    const entry = map[key];
    if (entry && typeof entry.sessionId === 'string' && typeof entry.ts === 'number') {
      if (Date.now() - entry.ts <= WAVE_SESSION_TTL_MS) {
        return entry.sessionId;
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function clearWaveSessionId(key: string): void {
  if (!key || typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(WAVE_SESSION_KEY);
    if (!raw) return;
    const map: Record<string, StoredWaveSession> = JSON.parse(raw);
    delete map[key];
    localStorage.setItem(WAVE_SESSION_KEY, JSON.stringify(map));
  } catch {}
}

function extractRadioSessionId(station?: RotorStation | null): string {
  if (!station) return '';
  return station.radioSessionId || station.radio_session_id || '';
}

function buildTrackCensorInfo(track: TrackItem): {
  censorState: CurrentTrackCensorState | null;
  activeAudioUrl: string | null;
} {
  const res = useCensorStore.getState().resolveTrackOverride(track);
  if (!res.entry || !res.entry.audioUrl) {
    return { censorState: null, activeAudioUrl: null };
  }
  const censorState: CurrentTrackCensorState = {
    active: res.active,
    bypassed: res.bypassed,
    reason: res.entry.reason,
    hasReplacement: true,
  };
  return {
    censorState,
    activeAudioUrl: res.active ? res.entry.audioUrl : null,
  };
}

async function resolveExternalAudioWithFallback(
  audioUrl: string,
  track: TrackItem,
  liked = false
): Promise<string> {
  try {
    return await api.getExternalProxyUrl(audioUrl, track.id, liked);
  } catch {
    const mirror = getFallbackAudioUrl(audioUrl);
    if (mirror) {
      try {
        return await api.getExternalProxyUrl(mirror, track.id, liked);
      } catch {}
    }
    // Last resort: fall back to original Yandex stream if track is available
    if (track.available) {
      return api.getStreamUrl(track.id, liked);
    }
    throw new Error('External uncensored stream proxy failed');
  }
}

/**
 * Filters out recently heard Wave tracks (72h window + current queue) and chains up to 2 extra
 * Rotor batches (using Rotor Session v2/v3 when radioSessionId is present, or legacy queue cursor)
 * if Yandex returns mostly stale tracks.
 */
async function ensureFreshWaveTracks(
  initialStation: RotorStation,
  extraExcludeIds?: Set<string>,
  seedCursors?: string[]
): Promise<RotorStation> {
  const recentIds = getRecentWaveIds();
  const excluded = new Set<string>(recentIds);
  if (extraExcludeIds) {
    extraExcludeIds.forEach((id) => excluded.add(id));
  }

  let batchId = initialStation.batch_id;
  let radioSessionId = extractRadioSessionId(initialStation);
  const freshCollected: TrackItem[] = [];
  const fallbackCollected: TrackItem[] = [];
  const seenInResult = new Set<string>();
  const rollingCursors = [...(seedCursors || [])];

  const absorb = (list: TrackItem[]) => {
    for (const t of list) {
      if (!t?.id || seenInResult.has(t.id)) continue;
      seenInResult.add(t.id);
      const cur = formatRotorQueueCursor(t);
      if (cur && !rollingCursors.includes(cur)) {
        rollingCursors.push(cur);
      }
      if (excluded.has(t.id)) {
        fallbackCollected.push(t);
      } else {
        freshCollected.push(t);
      }
    }
  };

  absorb(initialStation.tracks || []);

  let cursorTrack = initialStation.tracks[initialStation.tracks.length - 1] || null;
  let attempts = 0;

  while (freshCollected.length < 3 && attempts < 2 && cursorTrack) {
    attempts++;
    try {
      const queuePayload = rollingCursors.slice(-20);
      const nextBatch = radioSessionId
        ? await api.getRotorSessionTracks(radioSessionId, queuePayload, initialStation.station_id)
        : await api.getStationTracks(
            initialStation.station_id,
            formatRotorQueueCursor(cursorTrack),
            undefined,
            queuePayload
          );
      if (nextBatch.batch_id) batchId = nextBatch.batch_id;
      const nextSid = extractRadioSessionId(nextBatch);
      if (nextSid) radioSessionId = nextSid;
      if (!nextBatch.tracks || nextBatch.tracks.length === 0) break;
      absorb(nextBatch.tracks);
      cursorTrack = nextBatch.tracks[nextBatch.tracks.length - 1] || null;
    } catch {
      break;
    }
  }

  // Prefer strictly unheard tracks; only append fallback if we have fewer than 2 unheard tracks
  const tracks =
    freshCollected.length >= 2
      ? freshCollected
      : [...freshCollected, ...fallbackCollected];

  return {
    station_id: initialStation.station_id,
    batch_id: batchId,
    radio_session_id: radioSessionId || undefined,
    radioSessionId: radioSessionId || undefined,
    tracks,
  };
}

interface PlayerState {
  currentTrack: TrackItem | null;
  streamUrl: string | null;
  queue: TrackItem[];
  queueIndex: number;
  isPlaying: boolean;
  isLoading: boolean;
  duration: number;
  currentTime: number;
  bufferedTime: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;

  // Rotor («Моя волна»)
  waveMode: boolean;
  waveStationId: string;
  waveModeId: string;
  waveBatchId: string;
  waveSessionId: string;

  // FckCensor active track state
  currentTrackCensor: CurrentTrackCensorState | null;

  // Playback source & real stream metadata
  playbackSource: string;
  streamMeta: StreamInfo | null;
  preResolvedUrls: Record<string, string>;

  // Liked tracks & albums set for instant O(1) state lookup
  likedIds: Set<string>;
  likedAlbumIds: Set<string>;

  // Offline / disk audio cache state (Desktop)
  cachedTrackIds: Set<string>;
  pinnedTrackIds: Set<string>;
  downloadingTrackIds: Set<string>;
  loadCachedTracks: () => Promise<void>;
  togglePinTrack: (track: TrackItem) => Promise<void>;
  isTrackPinned: (trackId: string) => boolean;
  isTrackCached: (trackId: string) => boolean;
  isTrackDownloading: (trackId: string) => boolean;

  // Playback history
  history: TrackItem[];
  clearHistory: () => void;

  // Actions
  playTrack: (
    track: TrackItem,
    queue?: TrackItem[],
    index?: number,
    isWavePlay?: boolean,
    sourceName?: string
  ) => Promise<void>;
  advanceTrackForCrossfade: (track: TrackItem, index: number, resolvedStreamUrl: string) => void;
  setQueue: (queue: TrackItem[], index?: number, sourceName?: string) => void;
  warmNeighborTracks: () => void;
  moveQueueItem: (fromIndex: number, toIndex: number) => void;
  removeFromQueue: (index: number) => void;
  addToQueue: (track: TrackItem) => void;
  playNextInQueue: (track: TrackItem) => void;
  playNext: () => Promise<void>;
  handleTrackEnded: () => Promise<void>;
  playPrev: () => void;
  togglePlay: () => Promise<void>;
  setPlaying: (playing: boolean) => void;
  setCurrentTime: (time: number) => void;
  setDuration: (duration: number) => void;
  setBufferedTime: (time: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  toggleRepeat: () => void;
  seek: (time: number) => void;

  // FckCensor action
  toggleCurrentTrackCensor: () => Promise<void>;

  // Official Yandex play-audio / /plays session reporter
  flushCurrentPlayReport: (reason?: 'finish' | 'skip' | 'switch' | 'unload') => void;
  reportPlayMilestoneIfReady: (currentTimeSec: number, durationSec: number) => void;

  // Rotor Actions
  startWave: () => Promise<void>;
  waveSettings: { activity?: string; mood?: string; character?: string; language?: string } | null;
  startCustomWave: (options: { activity?: string; mood?: string; character?: string; language?: string }) => Promise<void>;
  startEntityWave: (entityType: 'track' | 'artist' | 'genre', entityId: string) => Promise<void>;
  skipWave: () => Promise<void>;
  setWaveStation: (stationId: string, batchId: string, modeId?: string, sessionId?: string) => void;

  setIsLoading: (loading: boolean) => void;
  dislikeWaveTrack: () => Promise<void>;

  // Likes
  setLikedIds: (ids: string[]) => void;
  toggleLike: (track: TrackItem) => Promise<void>;
  isLiked: (trackId: string) => boolean;
  loadLikedAlbums: () => Promise<void>;
  toggleAlbumLike: (albumId: string) => Promise<void>;
  isAlbumLiked: (albumId: string) => boolean;
}

const initialSession = loadPlayerState();

export const usePlayerStore = create<PlayerState>((set, get) => {
  const flushCurrentPlayReport = (reason: 'finish' | 'skip' | 'switch' | 'unload' = 'switch') => {
    const sess = activePlaySession;
    if (!sess || sess.endReported) return;

    const audioTime = getCurrentAudioTime();
    const storeTime = get().currentTime;
    const trackLen =
      sess.track.duration_ms && sess.track.duration_ms > 0
        ? sess.track.duration_ms / 1000
        : get().duration || 0;

    let endPos = Math.max(audioTime ?? 0, storeTime || 0, sess.maxPositionSec || 0);
    if (reason === 'finish' && trackLen > 0) {
      endPos = Math.max(endPos, trackLen);
    }
    if (trackLen > 0) {
      endPos = Math.min(endPos, trackLen);
    }

    const wallElapsed = Math.max(0, (Date.now() - sess.startedAtMs) / 1000);
    let totalPlayed =
      reason === 'finish' && trackLen > 0
        ? Math.max(endPos, Math.min(wallElapsed, trackLen))
        : Math.max(endPos, Math.min(wallElapsed, trackLen || wallElapsed));
    if (trackLen > 0) {
      totalPlayed = Math.min(totalPlayed, trackLen);
    }

    sess.endReported = true;

    // Report whenever played >= 2 seconds or on explicit skip
    if (totalPlayed < 2 && reason !== 'skip') {
      return;
    }

    const nowIso = new Date().toISOString();
    api
      .reportPlayAudio({
        trackId: sess.track.id,
        albumId: sess.track.album_id,
        from: sess.from,
        fromCache: get().cachedTrackIds.has(sess.track.id),
        playId: sess.playId,
        trackLengthSeconds: Math.round(Math.max(0, trackLen)),
        totalPlayedSeconds: Math.round(Math.max(0.5, totalPlayed) * 100) / 100,
        endPositionSeconds: Math.round(Math.max(0, endPos) * 100) / 100,
        timestamp: sess.startedIso,
        clientNow: nowIso,
        radioSessionId: sess.radioSessionId,
        context: sess.context,
        sendReason: reason,
      })
      .catch(() => {});
  };

  const reportPlayMilestoneIfReady = (currentTimeSec: number, durationSec: number) => {
    const sess = activePlaySession;
    if (!sess || sess.milestoneReported || sess.endReported) return;
    if (currentTimeSec > sess.maxPositionSec) {
      sess.maxPositionSec = currentTimeSec;
    }
    const trackLen =
      durationSec > 0
        ? durationSec
        : sess.track.duration_ms && sess.track.duration_ms > 0
        ? sess.track.duration_ms / 1000
        : 0;
    const threshold = trackLen > 0 ? Math.min(30, Math.max(12, trackLen * 0.45)) : 30;
    const wallElapsed = Math.max(0, (Date.now() - sess.startedAtMs) / 1000);
    const playedSec = Math.max(currentTimeSec, Math.min(wallElapsed, trackLen || wallElapsed));
    if (playedSec < threshold) return;

    sess.milestoneReported = true;
    const nowIso = new Date().toISOString();
    api
      .reportPlayAudio({
        trackId: sess.track.id,
        albumId: sess.track.album_id,
        from: sess.from,
        fromCache: get().cachedTrackIds.has(sess.track.id),
        playId: sess.playId,
        trackLengthSeconds: Math.round(Math.max(0, trackLen)),
        totalPlayedSeconds: Math.round(playedSec * 100) / 100,
        endPositionSeconds: Math.round(Math.max(0, currentTimeSec) * 100) / 100,
        timestamp: sess.startedIso,
        clientNow: nowIso,
        radioSessionId: sess.radioSessionId,
        context: sess.context,
        sendReason: 'progress',
      })
      .catch(() => {});
  };

  const startPlayAudioSession = (
    track: TrackItem,
    isWave: boolean,
    radioSessionId?: string
  ) => {
    flushCurrentPlayReport('switch');

    const playId = generatePlayId();
    const from = buildPlayFrom(isWave);
    const trackLen =
      track.duration_ms && track.duration_ms > 0 ? Math.round(track.duration_ms / 1000) : 0;
    const startedIso = new Date().toISOString();
    const context = isWave ? 'radio' : 'playlist';

    activePlaySession = {
      playId,
      track,
      startedAtMs: Date.now(),
      startedIso,
      radioSessionId: isWave && radioSessionId ? radioSessionId : undefined,
      from,
      context,
      milestoneReported: false,
      endReported: false,
      maxPositionSec: 0,
    };

    api
      .reportPlayAudio({
        trackId: track.id,
        albumId: track.album_id,
        from,
        fromCache: get().cachedTrackIds.has(track.id),
        playId,
        trackLengthSeconds: trackLen,
        totalPlayedSeconds: 0,
        endPositionSeconds: 0,
        timestamp: startedIso,
        clientNow: startedIso,
        radioSessionId: activePlaySession.radioSessionId,
        context,
        sendReason: 'start',
      })
      .catch(() => {});
  };

  const topUpWaveQueueIfNeeded = (activeQueue: TrackItem[], activeIdx: number, anchorTrack: TrackItem) => {
    const { waveMode, waveStationId, waveModeId, waveSessionId } = get();
    if (!waveMode || !waveStationId || activeQueue.length - activeIdx > 3) return;

    const tailTrack = activeQueue[activeQueue.length - 1] || anchorTrack;
    const existingIds = new Set(activeQueue.map((t) => t.id));
    const queueCursors = buildWaveQueueCursors(activeQueue, anchorTrack, 20);

    const fetchNext = waveSessionId
      ? api
          .getRotorSessionTracks(waveSessionId, queueCursors, waveStationId)
          .catch(() =>
            api.getStationTracks(waveStationId, formatRotorQueueCursor(tailTrack), undefined, queueCursors)
          )
      : api.getStationTracks(waveStationId, formatRotorQueueCursor(tailTrack), undefined, queueCursors);

    fetchNext
      .then((nextStation) => ensureFreshWaveTracks(nextStation, existingIds, queueCursors))
      .then((freshStation) => {
        if (freshStation.tracks.length > 0) {
          const currentQueue = get().queue;
          const curIds = new Set(currentQueue.map((t) => t.id));
          const fresh = freshStation.tracks.filter((t) => !curIds.has(t.id));
          const nextSid = extractRadioSessionId(freshStation) || get().waveSessionId;
          if (nextSid) {
            saveWaveSessionId(waveModeId || waveStationId, nextSid);
          }
          if (fresh.length > 0) {
            const updatedQueue = [...currentQueue, ...fresh];
            set({
              queue: updatedQueue,
              waveBatchId: freshStation.batch_id || get().waveBatchId,
              waveSessionId: nextSid,
            });
            savePlayerState({
              queue: updatedQueue,
              queueIndex: get().queueIndex,
              currentTrack: get().currentTrack,
            });
            get().warmNeighborTracks();
          }
        }
      })
      .catch(() => {});
  };

  const advanceQueueAfterFeedback = async (
    queue: TrackItem[],
    queueIndex: number,
    repeat: RepeatMode,
    shuffle: boolean,
    waveMode: boolean,
    waveStationId: string,
    waveModeId: string,
    waveBatchId: string,
    waveSessionId: string,
    currentTrack: TrackItem | null
  ) => {
    if (waveMode) {
      const nextIdx = queueIndex + 1;
      if (nextIdx < queue.length) {
        set({ queueIndex: nextIdx });
        // isWavePlay=true preserves waveMode state
        await get().playTrack(queue[nextIdx], undefined, undefined, true);
      } else {
        // Fetch next batch of tracks from Wave session (or legacy station chained via composite trackId:albumId)
        set({ isLoading: true });
        try {
          const tailTrack = queue[queue.length - 1] || currentTrack;
          const existingIds = new Set(queue.map((t) => t.id));
          const queueCursors = buildWaveQueueCursors(queue, currentTrack, 20);
          const rawNext = waveSessionId
            ? await api
                .getRotorSessionTracks(waveSessionId, queueCursors, waveStationId)
                .catch(() =>
                  api.getStationTracks(
                    waveStationId,
                    formatRotorQueueCursor(tailTrack),
                    undefined,
                    queueCursors
                  )
                )
            : await api.getStationTracks(
                waveStationId,
                formatRotorQueueCursor(tailTrack),
                undefined,
                queueCursors
              );
          const nextStation = await ensureFreshWaveTracks(rawNext, existingIds, queueCursors);
          const nextSid = extractRadioSessionId(nextStation) || waveSessionId;
          if (nextSid) {
            saveWaveSessionId(waveModeId || waveStationId, nextSid);
          }
          if (nextStation.tracks.length > 0) {
            const freshTracks = nextStation.tracks.filter((t) => !existingIds.has(t.id));
            const tracksToAdd = freshTracks.length > 0 ? freshTracks : nextStation.tracks;
            const combinedQueue = [...queue, ...tracksToAdd];
            set({
              queue: combinedQueue,
              queueIndex: nextIdx,
              waveBatchId: nextStation.batch_id || waveBatchId,
              waveSessionId: nextSid,
            });
            // isWavePlay=true preserves waveMode state
            await get().playTrack(combinedQueue[nextIdx], undefined, undefined, true);
          } else {
            set({ isLoading: false });
          }
        } catch (e) {
          console.error('Failed to load next wave tracks:', e);
          set({ isLoading: false });
        }
      }
      return;
    }

    // Standard queue playback
    if (queue.length === 0) return;

    if (repeat === 'one') {
      await get().playTrack(queue[queueIndex]);
      return;
    }

    let nextIndex: number;
    if (shuffle) {
      nextIndex = Math.floor(Math.random() * queue.length);
    } else {
      nextIndex = queueIndex + 1;
    }

    if (nextIndex >= queue.length) {
      if (repeat === 'all') {
        nextIndex = 0;
      } else {
        set({ isPlaying: false });
        return;
      }
    }

    set({ queueIndex: nextIndex });
    await get().playTrack(queue[nextIndex]);
  };

  return {
    currentTrack: initialSession?.currentTrack ?? null,
    streamUrl: null,
    queue: initialSession?.queue ?? [],
    queueIndex: initialSession?.queueIndex ?? 0,
    isPlaying: false,
    isLoading: false,
    duration: initialSession?.currentTrack?.duration_ms ? initialSession.currentTrack.duration_ms / 1000 : 0,
    currentTime: 0,
    bufferedTime: 0,
    volume: initialSession?.volume ?? 0.85,
    isMuted: initialSession?.isMuted ?? false,
    shuffle: initialSession?.shuffle ?? false,
    repeat: initialSession?.repeat ?? 'off',

    waveMode: false,
    waveStationId: '',
    waveModeId: '',
    waveSettings: null,
    waveBatchId: '',
    waveSessionId: '',
    currentTrackCensor: null,
    playbackSource: initialSession?.playbackSource || 'Моя волна',
    streamMeta: null,
    preResolvedUrls: {},
    likedIds: new Set(),
    likedAlbumIds: new Set(),
    cachedTrackIds: new Set(),
    pinnedTrackIds: new Set(),
    downloadingTrackIds: new Set(),
    history: initialSession?.history ?? [],

    clearHistory: () => {
      set({ history: [] });
      savePlayerState({ history: [] });
    },

    flushCurrentPlayReport,
    reportPlayMilestoneIfReady,

    setWaveStation: (stationId: string, batchId: string, modeId?: string, sessionId?: string) => {
      const nextSessionId = sessionId || '';
      if (nextSessionId) {
        saveWaveSessionId(modeId || stationId, nextSessionId);
      }
      set({
        waveStationId: stationId,
        waveBatchId: batchId,
        waveModeId: modeId || 'default',
        waveSessionId: nextSessionId,
        waveMode: true,
      });
    },

    warmNeighborTracks: () => {
      const { queue, queueIndex, preResolvedUrls, repeat } = get();
      const candidates: TrackItem[] = [];
      const coverCandidates: TrackItem[] = [];

      if (queue[queueIndex + 1]) {
        candidates.push(queue[queueIndex + 1]);
        coverCandidates.push(queue[queueIndex + 1]);
      } else if (repeat === 'all' && queue.length > 1 && queue[0]) {
        candidates.push(queue[0]);
        coverCandidates.push(queue[0]);
      }

      if (queue[queueIndex + 2]) {
        coverCandidates.push(queue[queueIndex + 2]);
      } else if (repeat === 'all' && queue.length > 2) {
        const wrapIdx = (queueIndex + 2) % queue.length;
        if (queue[wrapIdx]) coverCandidates.push(queue[wrapIdx]);
      }

      if (queue[queueIndex - 1]) {
        candidates.push(queue[queueIndex - 1]);
        coverCandidates.push(queue[queueIndex - 1]);
      }

      // Preload 200x200 & 600x600 covers + warm dynamic color palette LRU cache for instant 0ms switches
      if (coverCandidates.length > 0) {
        preloadTrackCovers(coverCandidates);
        for (const neighbor of coverCandidates) {
          if (neighbor?.cover_uri) {
            void extractPaletteFromCover(formatCoverUrl(neighbor.cover_uri, '100x100'));
          }
        }
      }

      for (const track of candidates) {
        if (!track?.id || preResolvedUrls[track.id]) continue;
        if (track.external_url) {
          set((s) => {
            const entries = Object.entries(s.preResolvedUrls).slice(-18);
            return { preResolvedUrls: { ...Object.fromEntries(entries), [track.id]: track.external_url! } };
          });
          continue;
        }
        const isTrackLiked = get().likedIds.has(track.id);

        const { activeAudioUrl } = buildTrackCensorInfo(track);
        if (activeAudioUrl) {
          const syncExternalUrl = api.getPreResolvedWebExternalProxyUrl(activeAudioUrl);
          if (syncExternalUrl) {
            set((s) => {
              const entries = Object.entries(s.preResolvedUrls).slice(-18);
              return { preResolvedUrls: { ...Object.fromEntries(entries), [track.id]: syncExternalUrl } };
            });
          } else {
            resolveExternalAudioWithFallback(activeAudioUrl, track, isTrackLiked)
              .then((resolvedUrl) => {
                set((s) => {
                  const entries = Object.entries(s.preResolvedUrls).slice(-18);
                  return { preResolvedUrls: { ...Object.fromEntries(entries), [track.id]: resolvedUrl } };
                });
              })
              .catch(() => {});
          }
          continue;
        }

        if (track.available === false) continue;

        const syncWebUrl = api.getPreResolvedWebStreamUrl(track.id);
        if (syncWebUrl) {
          set((s) => {
            const entries = Object.entries(s.preResolvedUrls).slice(-18);
            return { preResolvedUrls: { ...Object.fromEntries(entries), [track.id]: syncWebUrl } };
          });
          // Warm /api/stream-info cache silently on server so next track starts without network wait
          api.getStreamInfo(track.id).catch(() => {});
        } else {
          api
            .getStreamUrl(track.id, isTrackLiked)
            .then((resolvedUrl) => {
              set((s) => {
                const entries = Object.entries(s.preResolvedUrls).slice(-18);
                return { preResolvedUrls: { ...Object.fromEntries(entries), [track.id]: resolvedUrl } };
              });
            })
            .catch(() => {});
        }
      }
    },

    playTrack: async (
      track: TrackItem,
      newQueue?: TrackItem[],
      index = 0,
      isWavePlay = false,
      sourceName?: string
    ) => {
      const reqId = ++latestPlayRequestId;
      const directExternalUrl = track.external_url?.trim() || '';
      const isLoomCloudTrack = track.source === 'loom-cloud' || Boolean(directExternalUrl);
      const { censorState, activeAudioUrl } = isLoomCloudTrack
        ? { censorState: null, activeAudioUrl: null }
        : buildTrackCensorInfo(track);

      const preUrl = directExternalUrl
        ? directExternalUrl
        : activeAudioUrl
        ? get().preResolvedUrls[track.id] || api.getPreResolvedWebExternalProxyUrl(activeAudioUrl)
        : get().preResolvedUrls[track.id] || api.getPreResolvedWebStreamUrl(track.id);

      // Trigger <audio> play synchronously inside gesture/MediaSession handler before any await (vital for iOS Lock Screen & instant prebuffer swap)
      if (preUrl) {
        playUrlSync(preUrl);
      }

      const nextPlaybackSource =
        sourceName ||
        (isWavePlay ? get().playbackSource || 'Моя волна' : newQueue ? get().playbackSource : get().playbackSource);

      // Update UI metadata immediately so mini player & MediaSession don't lag behind async URL resolution
      const currentHistory = get().history;
      const updatedHistory = [track, ...currentHistory.filter((t) => t.id !== track.id)].slice(0, 100);

      if (newQueue) {
        set({
          currentTrack: track,
          currentTrackCensor: censorState,
          queue: newQueue,
          queueIndex: index,
          history: updatedHistory,
          playbackSource: nextPlaybackSource,
          streamMeta: null,
          isPlaying: true,
          isLoading: true,
          currentTime: 0,
          ...(isWavePlay ? {} : { waveMode: false, waveSettings: null, waveSessionId: '' }),
        });
      } else {
        set({
          currentTrack: track,
          currentTrackCensor: censorState,
          history: updatedHistory,
          playbackSource: nextPlaybackSource,
          streamMeta: null,
          isPlaying: true,
          isLoading: true,
          currentTime: 0,
        });
      }

      let resolvedStreamUrl: string;
      const isTrackLiked = get().likedIds.has(track.id);
      try {
        if (preUrl) {
          resolvedStreamUrl = preUrl;
        } else if (activeAudioUrl) {
          resolvedStreamUrl = await resolveExternalAudioWithFallback(activeAudioUrl, track, isTrackLiked);
        } else {
          resolvedStreamUrl = await api.getStreamUrl(track.id, isTrackLiked);
        }
      } catch (err) {
        console.warn('Failed to resolve track stream URL:', track.id, err);
        if (reqId === latestPlayRequestId) {
          set({ isLoading: false, isPlaying: false });
        }
        return;
      }

      if (reqId !== latestPlayRequestId) return;

      set({ streamUrl: resolvedStreamUrl });

      if (newQueue) {
        savePlayerState({
          currentTrack: track,
          queue: newQueue,
          queueIndex: index,
          history: updatedHistory,
          playbackSource: nextPlaybackSource,
        });
      } else {
        savePlayerState({
          currentTrack: track,
          history: updatedHistory,
          playbackSource: nextPlaybackSource,
        });
      }

      // Report play start to official Yandex POST /play-audio (skip for Loom Cloud external tracks)
      const { waveMode: isWave, waveStationId: wStationId, waveBatchId: wBatchId, waveSessionId: wSessionId } = get();
      if (isLoomCloudTrack) {
        flushCurrentPlayReport('switch');
        activePlaySession = null;
      } else {
        startPlayAudioSession(track, isWave || isWavePlay, wSessionId);
      }

      // Fetch real stream metadata (codec/bitrate) asynchronously
      if (isLoomCloudTrack) {
        set({
          streamMeta: {
            url: resolvedStreamUrl,
            codec: 'audio',
            bitrate: 0,
            quality: 'loom-cloud',
          },
        });
      } else if (activeAudioUrl) {
        set({
          streamMeta: {
            url: resolvedStreamUrl,
            codec: 'mp3',
            bitrate: 320,
            quality: 'fckcensor',
          },
        });
      } else {
        api
          .getStreamInfo(track.id)
          .then((info) => {
            if (reqId === latestPlayRequestId) {
              set({ streamMeta: info });
            }
          })
          .catch(() => {});
      }

      // Automatically load synchronized lyrics for Yandex tracks (skip for Loom Cloud audio)
      if (!isLoomCloudTrack) {
        useLyricsStore
          .getState()
          .loadLyrics(track.id, track.title, track.artists?.[0], Math.round((track.duration_ms || 0) / 1000));
      }

      // Pre-resolve next/prev tracks for instant Lock Screen switching & standby prebuffering
      get().warmNeighborTracks();

      // If in Wave mode, report trackStarted and persist recent freshness memory + station cursor
      if (!isLoomCloudTrack && isWave && wStationId) {
        recordWaveTrackHeard(track);
        saveStationCursor(wStationId, formatRotorQueueCursor(track));
        if (wBatchId || wSessionId) {
          api
            .sendRotorFeedback(
              wStationId,
              wBatchId,
              track.id,
              track.album_id,
              'trackStarted',
              undefined,
              wSessionId || undefined
            )
            .catch(() => {});
        }
      }

      // Proactive background queue top-up for Wave mode
      const activeQueue = newQueue || get().queue;
      const activeIdx = newQueue ? index : get().queueIndex;
      if (isWave || isWavePlay) {
        topUpWaveQueueIfNeeded(activeQueue, activeIdx, track);
      }
    },

    advanceTrackForCrossfade: (track: TrackItem, index: number, resolvedStreamUrl: string) => {
      const reqId = ++latestPlayRequestId;
      const currentHistory = get().history;
      const updatedHistory = [track, ...currentHistory.filter((t) => t.id !== track.id)].slice(0, 100);
      const {
        waveMode,
        waveStationId,
        waveBatchId,
        waveSessionId,
        playbackSource,
        currentTrack: prevTrack,
        currentTime: prevPlayedSec,
      } = get();

      flushCurrentPlayReport('finish');

      if (waveMode && waveStationId) {
        if (prevTrack && (waveBatchId || waveSessionId)) {
          api
            .sendRotorFeedback(
              waveStationId,
              waveBatchId,
              prevTrack.id,
              prevTrack.album_id,
              'trackFinished',
              prevPlayedSec || (prevTrack.duration_ms ? prevTrack.duration_ms / 1000 : 30),
              waveSessionId || undefined
            )
            .catch(() => {});
        }
        recordWaveTrackHeard(track);
        saveStationCursor(waveStationId, formatRotorQueueCursor(track));
        if (waveBatchId || waveSessionId) {
          api
            .sendRotorFeedback(
              waveStationId,
              waveBatchId,
              track.id,
              track.album_id,
              'trackStarted',
              undefined,
              waveSessionId || undefined
            )
            .catch(() => {});
        }
      }

      const { censorState, activeAudioUrl } = buildTrackCensorInfo(track);

      set({
        currentTrack: track,
        currentTrackCensor: censorState,
        queueIndex: index,
        streamUrl: resolvedStreamUrl,
        history: updatedHistory,
        streamMeta: activeAudioUrl
          ? { url: resolvedStreamUrl, codec: 'mp3', bitrate: 320, quality: 'fckcensor' }
          : null,
        isPlaying: true,
        isLoading: false,
        currentTime: 0,
      });

      startPlayAudioSession(track, waveMode, waveSessionId);

      savePlayerState({
        currentTrack: track,
        queueIndex: index,
        history: updatedHistory,
        playbackSource,
      });

      if (!activeAudioUrl) {
        api
          .getStreamInfo(track.id)
          .then((info) => {
            if (reqId === latestPlayRequestId) {
              set({ streamMeta: info });
            }
          })
          .catch(() => {});
      }

      useLyricsStore
        .getState()
        .loadLyrics(track.id, track.title, track.artists?.[0], Math.round((track.duration_ms || 0) / 1000));

      get().warmNeighborTracks();

      const activeQueue = get().queue;
      if (waveMode) {
        topUpWaveQueueIfNeeded(activeQueue, index, track);
      }
    },

    toggleCurrentTrackCensor: async () => {
      const { currentTrack, isPlaying, currentTime } = get();
      if (!currentTrack?.id) return;

      const resumePos = Math.max(0, getCurrentAudioTime() ?? currentTime ?? 0);
      useCensorStore.getState().toggleTrackBypass(currentTrack.id);

      const { censorState, activeAudioUrl } = buildTrackCensorInfo(currentTrack);

      // Clear cached URL for this track so we don't reuse the old version
      set((s) => {
        const nextPre = { ...s.preResolvedUrls };
        delete nextPre[currentTrack.id];
        return {
          preResolvedUrls: nextPre,
          currentTrackCensor: censorState,
          isLoading: true,
        };
      });

      let nextUrl: string;
      const isTrackLiked = get().likedIds.has(currentTrack.id);
      try {
        if (activeAudioUrl) {
          nextUrl = await resolveExternalAudioWithFallback(activeAudioUrl, currentTrack, isTrackLiked);
        } else {
          nextUrl = await api.getStreamUrl(currentTrack.id, isTrackLiked);
        }
      } catch (err) {
        console.warn('Failed to switch track censor version:', err);
        set({ isLoading: false });
        return;
      }

      // Ensure track didn't change while resolving
      if (get().currentTrack?.id !== currentTrack.id) return;

      playUrlSync(nextUrl, resumePos);
      set({
        streamUrl: nextUrl,
        currentTrackCensor: censorState,
        currentTime: resumePos,
        isPlaying,
        streamMeta: activeAudioUrl
          ? { url: nextUrl, codec: 'mp3', bitrate: 320, quality: 'fckcensor' }
          : null,
      });

      if (!activeAudioUrl) {
        api
          .getStreamInfo(currentTrack.id)
          .then((info) => {
            if (get().currentTrack?.id === currentTrack.id) {
              set({ streamMeta: info });
            }
          })
          .catch(() => {});
      }
    },

    setQueue: (queue: TrackItem[], index = 0, sourceName?: string) => {
      set({ queue, queueIndex: index, waveMode: false, waveSettings: null, waveSessionId: '' });
      if (queue.length > 0 && queue[index]) {
        get().playTrack(queue[index], queue, index, false, sourceName);
      }
    },

    moveQueueItem: (fromIndex: number, toIndex: number) => {
      const { queue, queueIndex } = get();
      if (fromIndex < 0 || fromIndex >= queue.length || toIndex < 0 || toIndex >= queue.length) return;
      const newQueue = [...queue];
      const [moved] = newQueue.splice(fromIndex, 1);
      newQueue.splice(toIndex, 0, moved);

      let newQueueIndex = queueIndex;
      if (queueIndex === fromIndex) {
        newQueueIndex = toIndex;
      } else if (fromIndex < queueIndex && toIndex >= queueIndex) {
        newQueueIndex--;
      } else if (fromIndex > queueIndex && toIndex <= queueIndex) {
        newQueueIndex++;
      }

      set({ queue: newQueue, queueIndex: newQueueIndex });
      savePlayerState({ queue: newQueue, queueIndex: newQueueIndex });
      get().warmNeighborTracks();
    },

    removeFromQueue: (index: number) => {
      const { queue, queueIndex } = get();
      if (index < 0 || index >= queue.length) return;
      const newQueue = queue.filter((_, i) => i !== index);
      let newQueueIndex = queueIndex;
      if (index < queueIndex) {
        newQueueIndex--;
      } else if (index === queueIndex && newQueueIndex >= newQueue.length) {
        newQueueIndex = Math.max(0, newQueue.length - 1);
      }
      set({ queue: newQueue, queueIndex: newQueueIndex });
      savePlayerState({ queue: newQueue, queueIndex: newQueueIndex });
      get().warmNeighborTracks();
    },

    addToQueue: (track: TrackItem) => {
      const { queue } = get();
      const newQueue = [...queue, track];
      set({ queue: newQueue });
      savePlayerState({ queue: newQueue });
      get().warmNeighborTracks();
    },

    playNextInQueue: (track: TrackItem) => {
      const { queue, queueIndex } = get();
      const nextQueue = [...queue];
      nextQueue.splice(queueIndex + 1, 0, track);
      set({ queue: nextQueue });
      savePlayerState({ queue: nextQueue });
      get().warmNeighborTracks();
    },

    playNext: async () => {
      const now = Date.now();
      if (isAdvancing || now - lastSkipAtMs < SKIP_COOLDOWN_MS) {
        return;
      }
      lastSkipAtMs = now;
      isAdvancing = true;

      try {
        const {
          queue,
          queueIndex,
          repeat,
          shuffle,
          waveMode,
          waveStationId,
          waveModeId,
          waveBatchId,
          waveSessionId,
          currentTrack,
          currentTime,
        } = get();

        const durSec = currentTrack?.duration_ms ? currentTrack.duration_ms / 1000 : 180;
        const isFinished = currentTime > 25 && currentTime >= durSec * 0.7;

        flushCurrentPlayReport(isFinished ? 'finish' : 'skip');

        // In Wave mode, report trackFinished or skip feedback
        if (waveMode && currentTrack) {
          recordWaveTrackHeard(currentTrack);
          api
            .sendRotorFeedback(
              waveStationId,
              waveBatchId,
              currentTrack.id,
              currentTrack.album_id,
              isFinished ? 'trackFinished' : 'skip',
              Math.max(1, currentTime),
              waveSessionId || undefined
            )
            .catch(() => {});
        }

        await advanceQueueAfterFeedback(
          queue,
          queueIndex,
          repeat,
          shuffle,
          waveMode,
          waveStationId,
          waveModeId,
          waveBatchId,
          waveSessionId,
          currentTrack
        );
      } finally {
        isAdvancing = false;
      }
    },

    handleTrackEnded: async () => {
      const state = get();
      const endedKey = `${latestPlayRequestId}:${state.currentTrack?.id || ''}`;
      const now = Date.now();
      if (isAdvancing || endedKey === lastHandledEndedKey || now - lastSkipAtMs < SKIP_COOLDOWN_MS) {
        return;
      }
      lastHandledEndedKey = endedKey;
      lastSkipAtMs = now;
      isAdvancing = true;

      try {
        const {
          queue,
          queueIndex,
          repeat,
          shuffle,
          waveMode,
          waveStationId,
          waveModeId,
          waveBatchId,
          waveSessionId,
          currentTrack,
          currentTime,
        } = get();

        flushCurrentPlayReport('finish');

        if (waveMode && currentTrack) {
          recordWaveTrackHeard(currentTrack);
          api
            .sendRotorFeedback(
              waveStationId,
              waveBatchId,
              currentTrack.id,
              currentTrack.album_id,
              'trackFinished',
              Math.max(1, currentTime || (currentTrack.duration_ms ? currentTrack.duration_ms / 1000 : 30)),
              waveSessionId || undefined
            )
            .catch(() => {});
        }

        await advanceQueueAfterFeedback(
          queue,
          queueIndex,
          repeat,
          shuffle,
          waveMode,
          waveStationId,
          waveModeId,
          waveBatchId,
          waveSessionId,
          currentTrack
        );
      } finally {
        isAdvancing = false;
      }
    },

    playPrev: () => {
      const now = Date.now();
      if (isAdvancing || now - lastSkipAtMs < SKIP_COOLDOWN_MS) {
        return;
      }
      lastSkipAtMs = now;

      const { queue, queueIndex, currentTime, waveMode } = get();
      const liveTime = getCurrentAudioTime() ?? currentTime;

      // If played more than 3 seconds, restart current track
      if (liveTime > 3) {
        get().seek(0);
        return;
      }

      if (queue.length === 0) return;

      const prevIndex = Math.max(0, queueIndex - 1);
      isAdvancing = true;
      set({ queueIndex: prevIndex });
      Promise.resolve(get().playTrack(queue[prevIndex], undefined, undefined, waveMode))
        .catch(() => {})
        .finally(() => {
          isAdvancing = false;
        });
    },

    togglePlay: async () => {
      const { isPlaying, currentTrack, streamUrl } = get();
      if (!isPlaying && currentTrack && !streamUrl) {
        await get().playTrack(currentTrack);
      } else if (!isPlaying) {
        // Synchronously re-assert audioSession & rebind CoreAudio inside user gesture on iOS Safari
        resumeAudioSync();
        set({ isPlaying: true });
      } else {
        set({ isPlaying: false });
      }
    },

    setIsLoading: (isLoading: boolean) => set({ isLoading }),
    setPlaying: (playing: boolean) => set({ isPlaying: playing }),

    dislikeWaveTrack: async () => {
      const { currentTrack, waveMode, waveStationId, waveBatchId, waveSessionId, currentTime, playNext } = get();
      if (!currentTrack) return;
      flushCurrentPlayReport('skip');
      if (waveMode && waveStationId && (waveBatchId || waveSessionId)) {
        api
          .sendRotorFeedback(
            waveStationId,
            waveBatchId,
            currentTrack.id,
            currentTrack.album_id,
            'dislike',
            currentTime,
            waveSessionId || undefined
          )
          .catch(() => {});
      }
      await playNext();
    },

    setCurrentTime: (currentTime: number) => {
      if (activePlaySession && Number.isFinite(currentTime) && currentTime > activePlaySession.maxPositionSec) {
        activePlaySession.maxPositionSec = currentTime;
      }
      set({ currentTime });
      useLyricsStore.getState().updateActiveLine(currentTime * 1000);
    },

    setDuration: (duration: number) => set({ duration }),
    setBufferedTime: (bufferedTime: number) => set({ bufferedTime }),

    setVolume: (volume: number) => {
      const v = Math.max(0, Math.min(1, volume));
      savePlayerState({ volume: v, isMuted: false });
      set({ volume: v, isMuted: false });
    },

    toggleMute: () =>
      set((s) => {
        const nextMuted = !s.isMuted;
        savePlayerState({ isMuted: nextMuted });
        return { isMuted: nextMuted };
      }),

    toggleShuffle: () =>
      set((s) => {
        const nextShuffle = !s.shuffle;
        savePlayerState({ shuffle: nextShuffle });
        return { shuffle: nextShuffle };
      }),

    toggleRepeat: () =>
      set((s) => {
        const modes: RepeatMode[] = ['off', 'all', 'one'];
        const nextIdx = (modes.indexOf(s.repeat) + 1) % modes.length;
        const nextRepeat = modes[nextIdx];
        savePlayerState({ repeat: nextRepeat });
        return { repeat: nextRepeat };
      }),

    seek: (time: number) => {
      const validTime = Math.max(0, isFinite(time) ? time : 0);
      set({ currentTime: validTime });
      useLyricsStore.getState().updateActiveLine(validTime * 1000);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('player-seek', { detail: validTime }));
      }
    },

    startWave: async () => {
      const sessionKey = 'user:onyourwave';
      set({ waveMode: true, isLoading: true });
      try {
        const savedSessionId = loadWaveSessionId(sessionKey);
        const recentCursors = buildWaveQueueCursors([], null, 20);
        let rawStation: RotorStation | null = null;

        if (savedSessionId && recentCursors.length > 0) {
          try {
            const resumed = await api.getRotorSessionTracks(savedSessionId, recentCursors, sessionKey);
            if (resumed && resumed.tracks && resumed.tracks.length > 0) {
              rawStation = resumed;
            }
          } catch {
            clearWaveSessionId(sessionKey);
          }
        }

        if (!rawStation) {
          rawStation = await api.startMyWave();
          // If startMyWave returned legacy station without radioSessionId and we had a saved cursor, enrich via ensureFreshWaveTracks
          if (!extractRadioSessionId(rawStation) && rawStation.tracks.length === 0) {
            const savedCursor = loadStationCursor(sessionKey);
            if (savedCursor) {
              rawStation = await api.getStationTracks(sessionKey, savedCursor, undefined, recentCursors);
            }
          }
        }

        const station = await ensureFreshWaveTracks(rawStation, undefined, recentCursors);
        const sessionId = extractRadioSessionId(station);
        if (sessionId) {
          saveWaveSessionId(sessionKey, sessionId);
        }

        if (station.tracks.length > 0) {
          set({
            waveMode: true,
            waveStationId: station.station_id,
            waveModeId: sessionKey,
            waveSettings: null,
            waveBatchId: station.batch_id,
            waveSessionId: sessionId,
            queue: station.tracks,
            queueIndex: 0,
          });
          // Send radioStarted FIRST (before trackStarted) so Yandex Rotor properly opens the session
          api
            .sendRotorFeedback(
              station.station_id,
              station.batch_id,
              '',
              undefined,
              'radioStarted',
              undefined,
              sessionId || undefined
            )
            .catch(() => {});
          // Pass isWavePlay=true so waveMode is NOT reset
          await get().playTrack(station.tracks[0], station.tracks, 0, true, 'Моя волна');
        } else {
          set({ isLoading: false });
        }
      } catch (e) {
        console.error('Failed to start wave:', e);
        set({ waveMode: false, isLoading: false });
      }
    },

    startCustomWave: async (options) => {
      let waveId = 'custom';
      if (options.activity) waveId = `activity:${options.activity}`;
      else if (options.language) waveId = `language:${options.language}`;
      else {
        const parts: string[] = [];
        if (options.mood) parts.push(`mood:${options.mood}`);
        if (options.character) parts.push(`character:${options.character}`);
        if (parts.length > 0) waveId = parts.join('+');
      }

      set({ waveMode: true, waveModeId: waveId, waveSettings: options, isLoading: true });
      try {
        const recentCursors = buildWaveQueueCursors([], null, 20);
        const rawStation = await api.startCustomWave(options);
        const station = await ensureFreshWaveTracks(rawStation, undefined, recentCursors);
        const sessionId = extractRadioSessionId(station);
        if (sessionId) {
          saveWaveSessionId(waveId, sessionId);
        }

        if (station.tracks.length > 0) {
          set({
            waveMode: true,
            waveStationId: station.station_id,
            waveModeId: waveId,
            waveSettings: options,
            waveBatchId: station.batch_id,
            waveSessionId: sessionId,
            queue: station.tracks,
            queueIndex: 0,
          });
          api
            .sendRotorFeedback(
              station.station_id,
              station.batch_id,
              '',
              undefined,
              'radioStarted',
              undefined,
              sessionId || undefined
            )
            .catch(() => {});
          // Pass isWavePlay=true so waveMode is NOT reset
          await get().playTrack(station.tracks[0], station.tracks, 0, true, 'Моя волна');
        } else {
          set({ isLoading: false });
        }
      } catch (e) {
        console.error('Failed to start custom wave:', e);
        set({ waveMode: false, isLoading: false });
      }
    },

    startEntityWave: async (entityType: 'track' | 'artist' | 'genre', entityId: string) => {
      const stationId = `${entityType}:${entityId}`;
      set({ waveMode: true, waveModeId: stationId, waveSettings: null, isLoading: true });
      try {
        const recentCursors = buildWaveQueueCursors([], null, 20);
        const rawStation = await api.startEntityWave(entityType, entityId);
        const station = await ensureFreshWaveTracks(rawStation, undefined, recentCursors);
        const sessionId = extractRadioSessionId(station);
        if (sessionId) {
          saveWaveSessionId(stationId, sessionId);
        }

        if (station.tracks.length > 0) {
          set({
            waveMode: true,
            waveStationId: station.station_id,
            waveModeId: stationId,
            waveSettings: null,
            waveBatchId: station.batch_id,
            waveSessionId: sessionId,
            queue: station.tracks,
            queueIndex: 0,
          });
          api
            .sendRotorFeedback(
              station.station_id,
              station.batch_id,
              '',
              undefined,
              'radioStarted',
              undefined,
              sessionId || undefined
            )
            .catch(() => {});
          await get().playTrack(station.tracks[0], station.tracks, 0, true, 'Моя волна');
        } else {
          set({ isLoading: false });
        }
      } catch (e) {
        console.error('Failed to start entity wave:', e);
        set({ waveMode: false, isLoading: false });
      }
    },

    skipWave: async () => {
      await get().playNext();
    },

    setLikedIds: (ids: string[]) => set({ likedIds: new Set(ids) }),

    toggleLike: async (track: TrackItem) => {
      const { likedIds, waveMode, waveStationId, waveBatchId, waveSessionId, currentTime } = get();
      const isCurrentlyLiked = likedIds.has(track.id);

      // Optimistic UI update
      const updated = new Set(likedIds);
      if (isCurrentlyLiked) {
        updated.delete(track.id);
      } else {
        updated.add(track.id);
      }
      set({ likedIds: updated });

      try {
        if (isCurrentlyLiked) {
          await api.unlikeTrack(track.id);
        } else {
          await api.likeTrack(track.id);
          if (waveMode) {
            api
              .sendRotorFeedback(
                waveStationId,
                waveBatchId,
                track.id,
                track.album_id,
                'like',
                currentTime,
                waveSessionId || undefined
              )
              .catch(() => {});
          }
        }
      } catch (e) {
        // Revert on error
        set({ likedIds });
        console.error('Failed to toggle like:', e);
      }
    },

    isLiked: (trackId: string) => get().likedIds.has(trackId),

    loadLikedAlbums: async () => {
      try {
        const ids = await api.getLikedAlbumIds();
        set({ likedAlbumIds: new Set(ids) });
      } catch {}
    },

    toggleAlbumLike: async (albumId: string) => {
      const { likedAlbumIds } = get();
      const isCurrentlyLiked = likedAlbumIds.has(albumId);
      const updated = new Set(likedAlbumIds);
      if (isCurrentlyLiked) {
        updated.delete(albumId);
      } else {
        updated.add(albumId);
      }
      set({ likedAlbumIds: updated });

      try {
        if (isCurrentlyLiked) {
          await api.unlikeAlbum(albumId);
        } else {
          await api.likeAlbum(albumId);
        }
      } catch (e) {
        set({ likedAlbumIds });
        console.error('Failed to toggle album like:', e);
      }
    },

    isAlbumLiked: (albumId: string) => get().likedAlbumIds.has(albumId),

    loadCachedTracks: async () => {
      try {
        const res = await api.getCachedTrackIds();
        set({
          cachedTrackIds: new Set(res.cached_ids || []),
          pinnedTrackIds: new Set(res.pinned_ids || []),
        });
      } catch {}
    },

    togglePinTrack: async (track: TrackItem) => {
      if (!track?.id) return;
      const { pinnedTrackIds, downloadingTrackIds } = get();
      if (downloadingTrackIds.has(track.id)) return;

      const isPinned = pinnedTrackIds.has(track.id);
      if (isPinned) {
        // Optimistic unpin & remove from disk
        const nextPinned = new Set(pinnedTrackIds);
        nextPinned.delete(track.id);
        const nextCached = new Set(get().cachedTrackIds);
        nextCached.delete(track.id);
        set({ pinnedTrackIds: nextPinned, cachedTrackIds: nextCached });
        try {
          await api.removeCachedTrack(track.id);
        } catch (err) {
          console.warn('Failed to remove cached track:', err);
          await get().loadCachedTracks();
        }
        return;
      }

      const nextDownloading = new Set(downloadingTrackIds);
      nextDownloading.add(track.id);
      set({ downloadingTrackIds: nextDownloading });

      try {
        const { activeAudioUrl } = buildTrackCensorInfo(track);
        await api.cacheTrackManual(track.id, activeAudioUrl || undefined);
        set((s) => {
          const p = new Set(s.pinnedTrackIds);
          p.add(track.id);
          const c = new Set(s.cachedTrackIds);
          c.add(track.id);
          const d = new Set(s.downloadingTrackIds);
          d.delete(track.id);
          return { pinnedTrackIds: p, cachedTrackIds: c, downloadingTrackIds: d };
        });
      } catch (err) {
        console.warn('Failed to save track offline:', err);
        set((s) => {
          const d = new Set(s.downloadingTrackIds);
          d.delete(track.id);
          return { downloadingTrackIds: d };
        });
      }
    },

    isTrackPinned: (trackId: string) => get().pinnedTrackIds.has(trackId),
    isTrackCached: (trackId: string) => get().cachedTrackIds.has(trackId),
    isTrackDownloading: (trackId: string) => get().downloadingTrackIds.has(trackId),
  };
});

// Keep preResolvedUrls & currentTrackCensor fresh when FckCensor global setting or DB finishes loading
let lastCensorEnabled = useCensorStore.getState().enabled;
let lastCensorDbLoaded = useCensorStore.getState().dbLoaded;
useCensorStore.subscribe((censorState) => {
  if (censorState.enabled !== lastCensorEnabled || censorState.dbLoaded !== lastCensorDbLoaded) {
    lastCensorEnabled = censorState.enabled;
    lastCensorDbLoaded = censorState.dbLoaded;
    const player = usePlayerStore.getState();
    const updatedCensor = player.currentTrack ? buildTrackCensorInfo(player.currentTrack).censorState : null;
    usePlayerStore.setState({
      preResolvedUrls: {},
      currentTrackCensor: updatedCensor,
    });
    player.warmNeighborTracks();
  }
});
