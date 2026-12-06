import { create } from 'zustand';
import * as api from '../api';
import type { RepeatMode, StreamInfo, TrackItem } from '../types';
import { useLyricsStore } from './lyricsStore';
import { savePlayerState, loadPlayerState } from './playerPersistence';
import { playUrlSync } from '../utils/audioBridge';

let latestPlayRequestId = 0;

// Persistent 72-hour Wave freshness memory so "Моя волна" doesn't repeat yesterday's tracks across sessions
const WAVE_RECENT_KEY = 'ym_wave_recent_tracks';
const WAVE_CURSOR_KEY = 'ym_wave_station_cursors';
const WAVE_RECENT_TTL_MS = 72 * 60 * 60 * 1000;
const WAVE_RECENT_MAX = 300;

interface RecentWaveEntry {
  id: string;
  ts: number;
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

function recordWaveTrackHeard(trackId?: string | null): void {
  if (!trackId || typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const entries = readRecentWaveEntries().filter((e) => e.id !== trackId);
    entries.unshift({ id: trackId, ts: now });
    localStorage.setItem(WAVE_RECENT_KEY, JSON.stringify(entries.slice(0, WAVE_RECENT_MAX)));
  } catch {}
}

function formatRotorQueueCursor(track?: TrackItem | null): string | undefined {
  if (!track?.id) return undefined;
  return track.album_id ? `${track.id}:${track.album_id}` : track.id;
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

/**
 * Filters out recently heard Wave tracks (72h window + current queue) and chains up to 2 extra
 * Rotor batches via `&queue=trackId:albumId` if Yandex returns mostly stale tracks.
 */
async function ensureFreshWaveTracks(
  initialStation: { station_id: string; batch_id: string; tracks: TrackItem[] },
  extraExcludeIds?: Set<string>
): Promise<{ station_id: string; batch_id: string; tracks: TrackItem[] }> {
  const recentIds = getRecentWaveIds();
  const excluded = new Set<string>(recentIds);
  if (extraExcludeIds) {
    extraExcludeIds.forEach((id) => excluded.add(id));
  }

  let batchId = initialStation.batch_id;
  const freshCollected: TrackItem[] = [];
  const fallbackCollected: TrackItem[] = [];
  const seenInResult = new Set<string>();

  const absorb = (list: TrackItem[]) => {
    for (const t of list) {
      if (!t?.id || seenInResult.has(t.id)) continue;
      seenInResult.add(t.id);
      if (excluded.has(t.id)) {
        fallbackCollected.push(t);
      } else {
        freshCollected.push(t);
      }
    }
  };

  absorb(initialStation.tracks);

  let cursorTrack = initialStation.tracks[initialStation.tracks.length - 1] || null;
  let attempts = 0;

  while (freshCollected.length < 3 && attempts < 2 && cursorTrack) {
    attempts++;
    try {
      const nextBatch = await api.getStationTracks(
        initialStation.station_id,
        formatRotorQueueCursor(cursorTrack)
      );
      if (nextBatch.batch_id) batchId = nextBatch.batch_id;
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

  // Playback source & real stream metadata
  playbackSource: string;
  streamMeta: StreamInfo | null;
  preResolvedUrls: Record<string, string>;

  // Liked tracks & albums set for instant O(1) state lookup
  likedIds: Set<string>;
  likedAlbumIds: Set<string>;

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
  playPrev: () => void;
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  setCurrentTime: (time: number) => void;
  setDuration: (duration: number) => void;
  setBufferedTime: (time: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  toggleRepeat: () => void;
  seek: (time: number) => void;

  // Rotor Actions
  startWave: () => Promise<void>;
  waveSettings: { activity?: string; mood?: string; character?: string; language?: string } | null;
  startCustomWave: (options: { activity?: string; mood?: string; character?: string; language?: string }) => Promise<void>;
  startEntityWave: (entityType: 'track' | 'artist' | 'genre', entityId: string) => Promise<void>;
  skipWave: () => Promise<void>;
  setWaveStation: (stationId: string, batchId: string, modeId?: string) => void;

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

export const usePlayerStore = create<PlayerState>((set, get) => ({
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
  playbackSource: initialSession?.playbackSource || 'Моя волна',
  streamMeta: null,
  preResolvedUrls: {},
  likedIds: new Set(),
  likedAlbumIds: new Set(),
  history: initialSession?.history ?? [],
  clearHistory: () => {
    set({ history: [] });
    savePlayerState({ history: [] });
  },

  setWaveStation: (stationId: string, batchId: string, modeId?: string) => {
    set({ waveStationId: stationId, waveBatchId: batchId, waveModeId: modeId || 'default', waveMode: true });
  },

  warmNeighborTracks: () => {
    const { queue, queueIndex, preResolvedUrls } = get();
    const candidates: TrackItem[] = [];
    if (queue[queueIndex + 1]) candidates.push(queue[queueIndex + 1]);
    if (queue[queueIndex - 1]) candidates.push(queue[queueIndex - 1]);

    for (const track of candidates) {
      if (!track?.id || preResolvedUrls[track.id]) continue;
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
          .getStreamUrl(track.id)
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
    const preUrl = get().preResolvedUrls[track.id] || api.getPreResolvedWebStreamUrl(track.id);

    // Trigger <audio> play synchronously inside gesture/MediaSession handler before any await (vital for iOS Lock Screen)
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
        queue: newQueue,
        queueIndex: index,
        history: updatedHistory,
        playbackSource: nextPlaybackSource,
        streamMeta: null,
        isPlaying: true,
        isLoading: true,
        currentTime: 0,
        ...(isWavePlay ? {} : { waveMode: false, waveSettings: null }),
      });
    } else {
      set({
        currentTrack: track,
        history: updatedHistory,
        playbackSource: nextPlaybackSource,
        streamMeta: null,
        isPlaying: true,
        isLoading: true,
        currentTime: 0,
      });
    }

    const streamUrl = preUrl || (await api.getStreamUrl(track.id));
    if (reqId !== latestPlayRequestId) return;

    set({ streamUrl });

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

    // Fetch real stream metadata (codec/bitrate) asynchronously
    api
      .getStreamInfo(track.id)
      .then((info) => {
        if (reqId === latestPlayRequestId) {
          set({ streamMeta: info });
        }
      })
      .catch(() => {});

    // Automatically load synchronized lyrics for the track
    useLyricsStore
      .getState()
      .loadLyrics(track.id, track.title, track.artists?.[0], Math.round(track.duration_ms / 1000));

    // Pre-resolve next/prev tracks for instant Lock Screen switching
    get().warmNeighborTracks();

    // If in Wave mode, report trackStarted and persist recent freshness memory + station cursor
    const { waveMode: isWave, waveStationId: wStationId, waveBatchId: wBatchId } = get();
    if (isWave && wStationId) {
      recordWaveTrackHeard(track.id);
      saveStationCursor(wStationId, formatRotorQueueCursor(track));
      if (wBatchId) {
        api.sendRotorFeedback(wStationId, wBatchId, track.id, track.album_id, 'trackStarted').catch(() => {});
      }
    }

    // Proactive background queue top-up for Wave mode:
    // When 3 or fewer tracks remain ahead, pre-fetch next batch chained from the LAST queued track.
    const effectiveWave = isWave || isWavePlay;
    const activeQueue = newQueue || get().queue;
    const activeIdx = index !== undefined ? index : get().queueIndex;
    if (effectiveWave && activeQueue.length - activeIdx <= 3 && wStationId) {
      const tailTrack = activeQueue[activeQueue.length - 1] || track;
      const existingIds = new Set(activeQueue.map((t) => t.id));
      api
        .getStationTracks(wStationId, formatRotorQueueCursor(tailTrack))
        .then((nextStation) => ensureFreshWaveTracks(nextStation, existingIds))
        .then((freshStation) => {
          if (freshStation.tracks.length > 0) {
            const currentQueue = get().queue;
            const curIds = new Set(currentQueue.map((t) => t.id));
            const fresh = freshStation.tracks.filter((t) => !curIds.has(t.id));
            if (fresh.length > 0) {
              const updatedQueue = [...currentQueue, ...fresh];
              set({
                queue: updatedQueue,
                waveBatchId: freshStation.batch_id || get().waveBatchId,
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
      playbackSource,
      currentTrack: prevTrack,
      currentTime: prevPlayedSec,
    } = get();

    if (waveMode && waveStationId) {
      if (prevTrack && waveBatchId) {
        api
          .sendRotorFeedback(
            waveStationId,
            waveBatchId,
            prevTrack.id,
            prevTrack.album_id,
            'trackFinished',
            prevPlayedSec || (prevTrack.duration_ms ? prevTrack.duration_ms / 1000 : 30)
          )
          .catch(() => {});
      }
      recordWaveTrackHeard(track.id);
      saveStationCursor(waveStationId, formatRotorQueueCursor(track));
      if (waveBatchId) {
        api
          .sendRotorFeedback(waveStationId, waveBatchId, track.id, track.album_id, 'trackStarted')
          .catch(() => {});
      }
    }

    set({
      currentTrack: track,
      queueIndex: index,
      streamUrl: resolvedStreamUrl,
      history: updatedHistory,
      streamMeta: null,
      isPlaying: true,
      isLoading: false,
      currentTime: 0,
    });

    savePlayerState({
      currentTrack: track,
      queueIndex: index,
      history: updatedHistory,
      playbackSource,
    });

    api
      .getStreamInfo(track.id)
      .then((info) => {
        if (reqId === latestPlayRequestId) {
          set({ streamMeta: info });
        }
      })
      .catch(() => {});

    useLyricsStore
      .getState()
      .loadLyrics(track.id, track.title, track.artists?.[0], Math.round(track.duration_ms / 1000));

    get().warmNeighborTracks();

    const activeQueue = get().queue;
    if (waveMode && activeQueue.length - index <= 3 && waveStationId) {
      api
        .getStationTracks(waveStationId, track.id)
        .then((nextStation) => {
          if (nextStation.tracks && nextStation.tracks.length > 0) {
            const curQueue = get().queue;
            const existingIds = new Set(curQueue.map((t) => t.id));
            const fresh = nextStation.tracks.filter((t) => !existingIds.has(t.id));
            if (fresh.length > 0) {
              const updatedQueue = [...curQueue, ...fresh];
              set({
                queue: updatedQueue,
                waveBatchId: nextStation.batch_id,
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
    }
  },

  setQueue: (queue: TrackItem[], index = 0, sourceName?: string) => {
    set({ queue, queueIndex: index, waveMode: false, waveSettings: null });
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
  },

  addToQueue: (track: TrackItem) => {
    const { queue } = get();
    const newQueue = [...queue, track];
    set({ queue: newQueue });
    savePlayerState({ queue: newQueue });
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
    const {
      queue,
      queueIndex,
      repeat,
      shuffle,
      waveMode,
      waveStationId,
      waveBatchId,
      currentTrack,
      currentTime,
    } = get();

    // In Wave mode, report trackFinished or skip feedback
    if (waveMode && currentTrack) {
      recordWaveTrackHeard(currentTrack.id);
      const durSec = currentTrack.duration_ms ? currentTrack.duration_ms / 1000 : 180;
      const isFinished = currentTime > 25 && currentTime >= durSec * 0.7;
      api.sendRotorFeedback(
        waveStationId,
        waveBatchId,
        currentTrack.id,
        currentTrack.album_id,
        isFinished ? 'trackFinished' : 'skip',
        Math.max(1, currentTime)
      ).catch(() => {});
    }

    if (waveMode) {
      const nextIdx = queueIndex + 1;
      if (nextIdx < queue.length) {
        set({ queueIndex: nextIdx });
        // isWavePlay=true preserves waveMode state
        await get().playTrack(queue[nextIdx], undefined, undefined, true);
      } else {
        // Fetch next batch of tracks from Wave station chained via composite trackId:albumId
        set({ isLoading: true });
        try {
          const tailTrack = queue[queue.length - 1] || currentTrack;
          const existingIds = new Set(queue.map((t) => t.id));
          const rawNext = await api.getStationTracks(
            waveStationId,
            formatRotorQueueCursor(tailTrack)
          );
          const nextStation = await ensureFreshWaveTracks(rawNext, existingIds);
          if (nextStation.tracks.length > 0) {
            const freshTracks = nextStation.tracks.filter((t) => !existingIds.has(t.id));
            const tracksToAdd = freshTracks.length > 0 ? freshTracks : nextStation.tracks;
            const combinedQueue = [...queue, ...tracksToAdd];
            set({
              queue: combinedQueue,
              queueIndex: nextIdx,
              waveBatchId: nextStation.batch_id || waveBatchId,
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
  },

  playPrev: () => {
    const { queue, queueIndex, currentTime } = get();

    // If played more than 3 seconds, restart current track
    if (currentTime > 3) {
      get().seek(0);
      return;
    }

    if (queue.length === 0) return;

    const prevIndex = Math.max(0, queueIndex - 1);
    set({ queueIndex: prevIndex });
    get().playTrack(queue[prevIndex]);
  },

  togglePlay: async () => {
    const { isPlaying, currentTrack, streamUrl } = get();
    if (!isPlaying && currentTrack && !streamUrl) {
      await get().playTrack(currentTrack);
    } else {
      set({ isPlaying: !isPlaying });
    }
  },
  setIsLoading: (isLoading: boolean) => set({ isLoading }),
  setPlaying: (playing: boolean) => set({ isPlaying: playing }),
  dislikeWaveTrack: async () => {
    const { currentTrack, waveMode, waveStationId, waveBatchId, currentTime, playNext } = get();
    if (!currentTrack) return;
    if (waveMode && waveStationId && waveBatchId) {
      api.sendRotorFeedback(
        waveStationId,
        waveBatchId,
        currentTrack.id,
        currentTrack.album_id,
        'dislike',
        currentTime
      ).catch(() => {});
    }
    await playNext();
  },
  setCurrentTime: (currentTime: number) => {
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
    set({ waveMode: true, isLoading: true });
    try {
      const savedCursor = loadStationCursor('user:onyourwave');
      const rawStation = savedCursor
        ? await api.getStationTracks('user:onyourwave', savedCursor)
        : await api.startMyWave();
      const station = await ensureFreshWaveTracks(rawStation);
      if (station.tracks.length > 0) {
        set({
          waveMode: true,
          waveStationId: station.station_id,
          waveModeId: 'user:onyourwave',
          waveSettings: null,
          waveBatchId: station.batch_id,
          queue: station.tracks,
          queueIndex: 0,
        });
        // Send radioStarted FIRST (before trackStarted) so Yandex Rotor properly opens the session
        api.sendRotorFeedback(
          station.station_id,
          station.batch_id,
          '',
          undefined,
          'radioStarted'
        ).catch(() => {});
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
      const rawStation = await api.startCustomWave(options);
      const station = await ensureFreshWaveTracks(rawStation);
      if (station.tracks.length > 0) {
        set({
          waveMode: true,
          waveStationId: station.station_id,
          waveModeId: waveId,
          waveSettings: options,
          waveBatchId: station.batch_id,
          queue: station.tracks,
          queueIndex: 0,
        });
        api.sendRotorFeedback(
          station.station_id,
          station.batch_id,
          '',
          undefined,
          'radioStarted'
        ).catch(() => {});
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
      const rawStation = await api.startEntityWave(entityType, entityId);
      const station = await ensureFreshWaveTracks(rawStation);
      if (station.tracks.length > 0) {
        set({
          waveMode: true,
          waveStationId: station.station_id,
          waveModeId: stationId,
          waveSettings: null,
          waveBatchId: station.batch_id,
          queue: station.tracks,
          queueIndex: 0,
        });
        api.sendRotorFeedback(
          station.station_id,
          station.batch_id,
          '',
          undefined,
          'radioStarted'
        ).catch(() => {});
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
    const { waveStationId, waveBatchId, currentTrack, currentTime } = get();
    if (currentTrack) {
      api.sendRotorFeedback(
        waveStationId,
        waveBatchId,
        currentTrack.id,
        currentTrack.album_id,
        'skip',
        currentTime
      ).catch(() => {});
    }
    await get().playNext();
  },

  setLikedIds: (ids: string[]) => set({ likedIds: new Set(ids) }),

  toggleLike: async (track: TrackItem) => {
    const { likedIds, waveMode, waveStationId, waveBatchId, currentTime } = get();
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
          api.sendRotorFeedback(
            waveStationId,
            waveBatchId,
            track.id,
            track.album_id,
            'like',
            currentTime
          ).catch(() => {});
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
}));
