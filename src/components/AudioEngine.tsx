import { useEffect, useRef, useCallback, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, emitTo } from '@tauri-apps/api/event';
import * as api from '../api';
import { usePlayerStore } from '../store/playerStore';
import { useLyricsStore } from '../store/lyricsStore';
import { useEqualizerStore, EQ_FREQUENCIES } from '../store/equalizerStore';
import { useWindowStore } from '../store/windowStore';
import { useStatsStore } from '../store/statsStore';
import { formatCoverUrl, type TrackItem } from '../types';

import { audioVisualizer } from '../utils/audioVisualizer';
import { registerAudioBridge } from '../utils/audioBridge';
import {
  isNativeAndroidApp,
  syncAndroidNativeMedia,
  stopAndroidNativeMedia,
  subscribeAndroidMediaActions,
  type AndroidMediaAction,
} from '../utils/androidBridge';

function isAndroid(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent);
}

function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isMobileOrIOS(): boolean {
  return isAndroid() || isIOS();
}

function isDesktopTauri(): boolean {
  return isTauri() && !isMobileOrIOS();
}

function isEqNonFlat(enabled: boolean, preAmp: number, bands: number[]): boolean {
  if (!enabled) return false;
  if (Math.abs(preAmp) > 0.05) return true;
  return bands.some((b) => Math.abs(b) > 0.05);
}

function resolveHref(url: string): string {
  try {
    return new URL(url, window.location.href).href;
  } catch {
    return url;
  }
}

function assertPlaybackAudioSession(): void {
  if (typeof navigator !== 'undefined' && 'audioSession' in navigator) {
    try {
      (navigator as any).audioSession.type = 'playback';
    } catch {}
  }
}

export function AudioEngine() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const secondaryAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeDeckRef = useRef<0 | 1>(0);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const deckGainsRef = useRef<[GainNode | null, GainNode | null]>([null, null]);
  const fadeGainRef = useRef<GainNode | null>(null);
  const preAmpRef = useRef<GainNode | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const makeupGainRef = useRef<GainNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);

  const isGraphInitialized = useRef(false);
  const isEqChainConnected = useRef(false);
  const isCompressorConnected = useRef(false);
  const [miniVisible, setMiniVisible] = useState(false);
  const miniVisibleRef = useRef(false);

  // Read-only captureStream AudioContext/Analyser for Android live visualizer without intercepting native audio output
  const captureCtxRef = useRef<AudioContext | null>(null);
  const captureSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const captureAnalyserRef = useRef<AnalyserNode | null>(null);
  const captureElementRef = useRef<HTMLAudioElement | null>(null);

  // Strict stale-event & anti-cascade guards
  const expectedSrcRef = useRef<string | null>(null);
  const expectedTrackIdRef = useRef<string | null>(null);
  const switchGenerationRef = useRef(0);
  const endedHandledKeyRef = useRef<string | null>(null);
  const isAdvancingRef = useRef(false);
  const errorRetrySrcRef = useRef<{ src: string; count: number }>({ src: '', count: 0 });
  const consecutiveErrorRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });

  const crossfadingRef = useRef(false);
  const crossfadeCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const crossfadePromotedUrlRef = useRef<string | null>(null);
  const promotedPrebufferUrlRef = useRef<string | null>(null);
  const prebufferedDeckRef = useRef<{
    deck: 0 | 1;
    trackId: string;
    url: string;
    resolvedUrl: string;
    fullPreloadTriggered: boolean;
  } | null>(null);

  const isRebindingRef = useRef(false);
  const lastRebindAtRef = useRef(0);
  const routeChangeDetectedAtRef = useRef(0);
  const lastPausedAtRef = useRef(0);
  const rebindGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRouteRecoveryRef = useRef<((reason?: string) => void) | null>(null);
  const registerMediaSessionHandlersRef = useRef<() => void>(() => {});

  const listenSessionRef = useRef<{
    trackId: string | null;
    lastTime: number;
    accumulated: number;
    recorded: boolean;
  }>({ trackId: null, lastTime: 0, accumulated: 0, recorded: false });

  const getActiveAudio = useCallback(() => {
    return activeDeckRef.current === 0 ? audioRef.current : secondaryAudioRef.current;
  }, []);

  const getStandbyAudio = useCallback(() => {
    return activeDeckRef.current === 0 ? secondaryAudioRef.current : audioRef.current;
  }, []);

  const fadeIn = useCallback((duration = 0.25) => {
    const ctx = audioCtxRef.current;
    const node = fadeGainRef.current;
    if (!ctx || !node) return;
    try {
      const t = ctx.currentTime;
      node.gain.cancelScheduledValues(t);
      node.gain.setValueAtTime(0.001, t);
      node.gain.linearRampToValueAtTime(1.0, t + duration);
    } catch {}
  }, []);

  const fadeOut = useCallback((duration = 0.2) => {
    const ctx = audioCtxRef.current;
    const node = fadeGainRef.current;
    if (!ctx || !node) return;
    try {
      const t = ctx.currentTime;
      node.gain.cancelScheduledValues(t);
      node.gain.setValueAtTime(Math.max(node.gain.value, 0.001), t);
      node.gain.linearRampToValueAtTime(0.001, t + duration);
    } catch {}
  }, []);

  const streamUrl = usePlayerStore((s) => s.streamUrl);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const volume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const duration = usePlayerStore((s) => s.duration);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const preResolvedUrls = usePlayerStore((s) => s.preResolvedUrls);
  const repeat = usePlayerStore((s) => s.repeat);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const likedIds = usePlayerStore((s) => s.likedIds);
  const waveMode = usePlayerStore((s) => s.waveMode);
  const waveStationId = usePlayerStore((s) => s.waveStationId);
  const waveModeId = usePlayerStore((s) => s.waveModeId);

  const setCurrentTime = usePlayerStore((s) => s.setCurrentTime);
  const setDuration = usePlayerStore((s) => s.setDuration);
  const setBufferedTime = usePlayerStore((s) => s.setBufferedTime);
  const setPlaying = usePlayerStore((s) => s.setPlaying);
  const setIsLoading = usePlayerStore((s) => s.setIsLoading);
  const playNext = usePlayerStore((s) => s.playNext);
  const handleTrackEnded = usePlayerStore((s) => s.handleTrackEnded);
  const playPrev = usePlayerStore((s) => s.playPrev);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const seek = usePlayerStore((s) => s.seek);

  const eqEnabled = useEqualizerStore((s) => s.enabled);
  const preAmp = useEqualizerStore((s) => s.preAmp);
  const bands = useEqualizerStore((s) => s.bands);
  const loadSettings = useEqualizerStore((s) => s.loadSettings);

  const sceneMode = useWindowStore((s) => s.sceneMode);
  const crossfadeSeconds = useWindowStore((s) => s.crossfadeSeconds);
  const normalizeVolume = useWindowStore((s) => s.normalizeVolume);
  const discordRpcEnabled = useWindowStore((s) => s.discordRpcEnabled);
  const discordClientId = useWindowStore((s) => s.discordClientId);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const currentTrackRef = useRef(currentTrack);
  useEffect(() => {
    currentTrackRef.current = currentTrack;
    expectedTrackIdRef.current = currentTrack?.id ?? null;
  }, [currentTrack]);

  const cancelOngoingCrossfade = useCallback(() => {
    if (crossfadeCleanupTimerRef.current) {
      clearTimeout(crossfadeCleanupTimerRef.current);
      crossfadeCleanupTimerRef.current = null;
    }
    crossfadingRef.current = false;

    const standby = getStandbyAudio();
    if (standby && !standby.paused) {
      standby.pause();
    }

    const ctx = audioCtxRef.current;
    const activeGain = deckGainsRef.current[activeDeckRef.current];
    const standbyGain = deckGainsRef.current[activeDeckRef.current === 0 ? 1 : 0];
    if (ctx && activeGain && standbyGain) {
      try {
        const t = ctx.currentTime;
        activeGain.gain.cancelScheduledValues(t);
        activeGain.gain.setValueAtTime(1.0, t);
        standbyGain.gain.cancelScheduledValues(t);
        standbyGain.gain.setValueAtTime(0.0, t);
      } catch {}
    }
  }, [getStandbyAudio]);

  const applyMediaSessionMetadata = useCallback((track: TrackItem | null) => {
    if (!('mediaSession' in navigator)) return;
    if (!track) {
      navigator.mediaSession.metadata = null;
      return;
    }

    const coverUri = track.cover_uri;
    const validSizes = ['100x100', '200x200', '300x300', '400x400', '600x600', '800x800', '1000x1000'];
    const artwork = coverUri
      ? validSizes.map((size) => ({
          src: formatCoverUrl(coverUri, size),
          sizes: size,
          type: 'image/jpeg',
        }))
      : [];

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title || 'YM',
        artist: track.artists?.join(', ') || 'Yandex Music',
        album: track.album_title || '',
        artwork,
      });
    } catch {}

    if (isDesktopTauri()) {
      const tooltipText = `${track.title} — ${track.artists.join(', ')}`;
      invoke('cmd_update_tray_tooltip', { tooltip: tooltipText }).catch(() => {});
    }
  }, []);

  const teardownCaptureVisualizer = useCallback(() => {
    audioVisualizer.setCaptureAnalyser(null);
    if (captureSourceRef.current) {
      try {
        captureSourceRef.current.disconnect();
      } catch {}
      captureSourceRef.current = null;
    }
    if (captureAnalyserRef.current) {
      try {
        captureAnalyserRef.current.disconnect();
      } catch {}
      captureAnalyserRef.current = null;
    }
    captureElementRef.current = null;
    if (captureCtxRef.current) {
      const ctxToClose = captureCtxRef.current;
      captureCtxRef.current = null;
      ctxToClose.close().catch(() => {});
    }
  }, []);

  const setupCaptureVisualizer = useCallback(
    (targetEl?: HTMLAudioElement | null) => {
      if (!isAndroid() || isGraphInitialized.current) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (!usePlayerStore.getState().isPlaying) return;

      const el = targetEl || getActiveAudio();
      if (!el || el.paused || el.readyState < 2) return;

      if (
        captureCtxRef.current &&
        captureAnalyserRef.current &&
        captureElementRef.current === el &&
        (captureCtxRef.current.state as string) !== 'closed'
      ) {
        if ((captureCtxRef.current.state as string) === 'suspended') {
          captureCtxRef.current.resume().catch(() => {});
        }
        return;
      }

      const captureFn = (el as any).captureStream || (el as any).mozCaptureStream;
      if (typeof captureFn !== 'function') return;

      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;

      teardownCaptureVisualizer();

      try {
        const stream: MediaStream | null = captureFn.call(el);
        if (!stream || stream.getAudioTracks().length === 0) return;

        const ctx = new AudioContextClass({ latencyHint: 'playback' });
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.42;
        analyser.minDecibels = -85;
        analyser.maxDecibels = -16;

        // Read-only tap: intentionally NOT connected to ctx.destination so native <audio> owns OS background playback
        source.connect(analyser);

        captureCtxRef.current = ctx;
        captureSourceRef.current = source;
        captureAnalyserRef.current = analyser;
        captureElementRef.current = el;

        audioVisualizer.setCaptureAnalyser(analyser);
        if ((ctx.state as string) === 'suspended') {
          ctx.resume().catch(() => {});
        }
      } catch {
        teardownCaptureVisualizer();
      }
    },
    [getActiveAudio, teardownCaptureVisualizer]
  );

  const initAudioGraph = useCallback(() => {
    const audio0 = audioRef.current;
    const audio1 = secondaryAudioRef.current;
    if (!audio0 || !audio1 || isGraphInitialized.current) return;

    const eqState = useEqualizerStore.getState();
    const winState = useWindowStore.getState();
    const needsEq = isEqNonFlat(eqState.enabled, eqState.preAmp, eqState.bands);
    const needsNorm = winState.normalizeVolume;
    const needsCrossfade = winState.crossfadeSeconds > 0;

    // On Android: NEVER attach Web Audio createMediaElementSource unless user explicitly enables non-flat EQ or Normalization.
    // Android Chrome suspends/kills Web Audio AudioContext when screen locks, stopping background music!
    if (isAndroid() && !needsEq && !needsNorm) {
      return;
    }

    // On iOS: keep native <audio> unless user enables EQ, Normalization, or foreground Crossfade.
    if (isIOS() && !needsEq && !needsNorm && !needsCrossfade) {
      return;
    }

    try {
      const AudioContextClass =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;

      // Full Web Audio graph replaces any read-only captureStream tap
      teardownCaptureVisualizer();

      const ctx = new AudioContextClass({ latencyHint: 'playback' });
      audioCtxRef.current = ctx;

      // Recover Web Audio automatically from iOS/Android Bluetooth route interruptions ('interrupted' / 'suspended')
      ctx.addEventListener('statechange', () => {
        const st = ctx.state as string;
        if ((st === 'interrupted' || st === 'suspended') && usePlayerStore.getState().isPlaying) {
          routeChangeDetectedAtRef.current = Date.now();
          assertPlaybackAudioSession();
          ctx.resume().catch(() => {});
          window.setTimeout(() => {
            const cur = audioCtxRef.current;
            if (
              cur &&
              ((cur.state as string) === 'interrupted' || cur.state === 'suspended') &&
              usePlayerStore.getState().isPlaying
            ) {
              cur.resume().catch(() => {});
              // Never tear down / reload <audio> while screen is off
              if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                scheduleRouteRecoveryRef.current?.('audioctx-interrupted');
              }
            }
          }, 420);
        } else if (st === 'running' && usePlayerStore.getState().isPlaying) {
          const ps = usePlayerStore.getState();
          if (fadeGainRef.current) {
            try {
              fadeGainRef.current.gain.setTargetAtTime(1.0, ctx.currentTime, 0.04);
            } catch {}
          }
          if (masterGainRef.current) {
            try {
              masterGainRef.current.gain.setTargetAtTime(ps.isMuted ? 0 : ps.volume, ctx.currentTime, 0.02);
            } catch {}
          }
        }
      });

      const src0 = ctx.createMediaElementSource(audio0);
      const src1 = ctx.createMediaElementSource(audio1);

      const gain0 = ctx.createGain();
      const gain1 = ctx.createGain();
      gain0.gain.setValueAtTime(activeDeckRef.current === 0 ? 1.0 : 0.0, ctx.currentTime);
      gain1.gain.setValueAtTime(activeDeckRef.current === 1 ? 1.0 : 0.0, ctx.currentTime);
      deckGainsRef.current = [gain0, gain1];

      const fadeGainNode = ctx.createGain();
      fadeGainNode.gain.setValueAtTime(1.0, ctx.currentTime);
      fadeGainRef.current = fadeGainNode;

      src0.connect(gain0);
      src1.connect(gain1);
      gain0.connect(fadeGainNode);
      gain1.connect(fadeGainNode);

      const preAmpNode = ctx.createGain();
      preAmpRef.current = preAmpNode;

      const filters: BiquadFilterNode[] = EQ_FREQUENCIES.map((freq, idx) => {
        const filter = ctx.createBiquadFilter();
        filter.frequency.value = freq;
        if (idx === 0) {
          filter.type = 'lowshelf';
        } else if (idx === EQ_FREQUENCIES.length - 1) {
          filter.type = 'highshelf';
        } else {
          filter.type = 'peaking';
          filter.Q.value = 1.4;
        }
        filter.gain.value = 0;
        return filter;
      });
      filtersRef.current = filters;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.42;
      analyser.minDecibels = -85;
      analyser.maxDecibels = -16;
      analyserRef.current = analyser;
      audioVisualizer.init(analyser);

      // Post-analyser master volume gain so the visualizer receives full-scale signal
      // regardless of the app volume slider (fixes sluggish orb at low Windows/app volume).
      const playerState = usePlayerStore.getState();
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(playerState.isMuted ? 0 : playerState.volume, ctx.currentTime);
      masterGain.connect(ctx.destination);
      masterGainRef.current = masterGain;

      // Loudness Compressor + Makeup Gain (optional LUFS normalization)
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-16, ctx.currentTime);
      compressor.knee.setValueAtTime(18, ctx.currentTime);
      compressor.ratio.setValueAtTime(3.5, ctx.currentTime);
      compressor.attack.setValueAtTime(0.008, ctx.currentTime);
      compressor.release.setValueAtTime(0.22, ctx.currentTime);
      compressorRef.current = compressor;

      const makeup = ctx.createGain();
      makeup.gain.setValueAtTime(1.18, ctx.currentTime);
      makeupGainRef.current = makeup;
      compressor.connect(makeup);

      // Build EQ sub-chain: preAmp -> filters -> analyser
      let lastNode: AudioNode = preAmpNode;
      for (const f of filters) {
        lastNode.connect(f);
        lastNode = f;
      }
      lastNode.connect(analyser);

      if (needsEq) {
        fadeGainNode.connect(preAmpNode);
        isEqChainConnected.current = true;
      } else {
        fadeGainNode.connect(analyser);
        isEqChainConnected.current = false;
      }

      if (needsNorm) {
        analyser.connect(compressor);
        makeup.connect(masterGain);
        isCompressorConnected.current = true;
      } else {
        analyser.connect(masterGain);
        isCompressorConnected.current = false;
      }

      // Keep HTMLMediaElement decks at unity gain once routed through Web Audio masterGain
      audio0.volume = 1.0;
      audio1.volume = 1.0;

      isGraphInitialized.current = true;
    } catch (err) {
      console.warn('Web Audio API audio graph initialization failed:', err);
    }
  }, [teardownCaptureVisualizer]);

  const playPromiseRef = useRef<Promise<void> | null>(null);
  const isSwitchingTrackRef = useRef(false);
  const switchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const routeRecoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emitStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const beginTrackSwitchGuard = useCallback((targetUrl?: string) => {
    switchGenerationRef.current += 1;
    isSwitchingTrackRef.current = true;
    endedHandledKeyRef.current = null;
    if (targetUrl) {
      expectedSrcRef.current = resolveHref(targetUrl);
    }
    expectedTrackIdRef.current = usePlayerStore.getState().currentTrack?.id ?? null;
    if (stallCheckTimerRef.current) {
      clearTimeout(stallCheckTimerRef.current);
      stallCheckTimerRef.current = null;
    }
    if (switchTimerRef.current) clearTimeout(switchTimerRef.current);
    // Extended 1200ms fallback guard; cleared early when loadedmetadata/canplay/playing arrives for matching src
    switchTimerRef.current = setTimeout(() => {
      isSwitchingTrackRef.current = false;
      switchTimerRef.current = null;
    }, 1200);
  }, []);

  const clearTrackSwitchGuardIfReady = useCallback((audio: HTMLAudioElement) => {
    if (!isSwitchingTrackRef.current) return;
    const currentHref = resolveHref(audio.currentSrc || audio.src || '');
    if (expectedSrcRef.current && currentHref && currentHref !== expectedSrcRef.current) {
      return;
    }
    isSwitchingTrackRef.current = false;
    if (switchTimerRef.current) {
      clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
    }
  }, []);

  const syncMediaSessionPositionState = useCallback(() => {
    if (!('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) return;
    const audio = getActiveAudio();
    const st = usePlayerStore.getState();
    const dur =
      audio && Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : st.duration > 0 && Number.isFinite(st.duration)
        ? st.duration
        : st.currentTrack?.duration_ms
        ? st.currentTrack.duration_ms / 1000
        : 0;
    const rawCur =
      audio && Number.isFinite(audio.currentTime) ? audio.currentTime : st.currentTime;

    if (dur > 0 && Number.isFinite(dur) && Number.isFinite(rawCur) && rawCur >= 0) {
      const clampedPos = Math.min(rawCur, dur);
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: 1.0,
          position: clampedPos,
        });
      } catch {}
    }
  }, [getActiveAudio]);

  const syncAndroidNativeNow = useCallback(() => {
    if (!isNativeAndroidApp()) return;
    const st = usePlayerStore.getState();
    const track = st.currentTrack;
    if (!track) {
      stopAndroidNativeMedia();
      return;
    }
    const audio = getActiveAudio();
    const posSec =
      audio && Number.isFinite(audio.currentTime) ? audio.currentTime : st.currentTime || 0;
    const durSec =
      (audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : st.duration) ||
      (track.duration_ms ? track.duration_ms / 1000 : 0);

    syncAndroidNativeMedia({
      title: track.title || 'YM',
      artist: track.artists?.join(', ') || 'Yandex Music',
      album: track.album_title || '',
      coverUrl: track.cover_uri ? formatCoverUrl(track.cover_uri, '400x400') : '',
      isPlaying: st.isPlaying,
      isLiked: st.likedIds.has(track.id),
      positionMs: Math.max(0, Math.round(posSec * 1000)),
      durationMs: Math.max(0, Math.round(durSec * 1000)),
    });
  }, [getActiveAudio]);

  const resumeAudioContextIfNeeded = useCallback((ctx: AudioContext | null) => {
    if (!ctx) return;
    const st = ctx.state as string;
    if (st === 'suspended' || st === 'interrupted') {
      ctx.resume().catch(() => {});
    }
  }, []);

  // Instant zero-latency swap to standby deck if next track is already prebuffered there (Desktop only;
  // on iOS/Android we reuse the active <audio> element so OS AudioFocus & Lock Screen Now Playing never drop!)
  const trySwapToPrebufferedDeck = useCallback(
    (targetUrl: string): boolean => {
      if (isMobileOrIOS() || crossfadingRef.current || isRebindingRef.current) return false;
      const pb = prebufferedDeckRef.current;
      if (!pb) return false;

      const resolvedTarget = resolveHref(targetUrl);
      const oldDeck = activeDeckRef.current;
      const standbyDeck: 0 | 1 = oldDeck === 0 ? 1 : 0;
      if (pb.deck !== standbyDeck || pb.resolvedUrl !== resolvedTarget) return false;

      const oldEl = oldDeck === 0 ? audioRef.current : secondaryAudioRef.current;
      const standbyEl = standbyDeck === 0 ? audioRef.current : secondaryAudioRef.current;
      if (!standbyEl || standbyEl.src !== resolvedTarget || standbyEl.readyState < 1) return false;

      try {
        beginTrackSwitchGuard(targetUrl);

        activeDeckRef.current = standbyDeck;
        prebufferedDeckRef.current = null;
        promotedPrebufferUrlRef.current = targetUrl;

        assertPlaybackAudioSession();
        if ('mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'playing';
          } catch {}
        }

        const st = usePlayerStore.getState();
        const ctx = audioCtxRef.current;
        if (isGraphInitialized.current && ctx) {
          resumeAudioContextIfNeeded(ctx);
          const now = ctx.currentTime;
          const newGain = deckGainsRef.current[standbyDeck];
          const oldGain = deckGainsRef.current[oldDeck];
          if (newGain) {
            newGain.gain.cancelScheduledValues(now);
            newGain.gain.setValueAtTime(1.0, now);
          }
          if (oldGain) {
            oldGain.gain.cancelScheduledValues(now);
            oldGain.gain.setValueAtTime(0.0, now);
          }
          if (fadeGainRef.current) {
            fadeGainRef.current.gain.cancelScheduledValues(now);
            fadeGainRef.current.gain.setValueAtTime(1.0, now);
          }
          standbyEl.volume = 1.0;
        } else {
          standbyEl.muted = false;
          standbyEl.volume = st.isMuted ? 0 : st.volume;
        }

        if (standbyEl.currentTime > 0.05) {
          try {
            standbyEl.currentTime = 0;
          } catch {}
        }

        if (Number.isFinite(standbyEl.duration) && standbyEl.duration > 0) {
          setDuration(standbyEl.duration);
        }
        setIsLoading(standbyEl.readyState < 3);

        // Start new deck BEFORE pausing old deck so both decks are never paused simultaneously
        const p = standbyEl.play();
        playPromiseRef.current = p;
        p.then(() => {
          if (oldEl && !oldEl.paused) {
            oldEl.pause();
          }
          if (oldEl) {
            try {
              oldEl.currentTime = 0;
            } catch {}
          }
        })
          .catch((err) => {
            if (oldEl && !oldEl.paused) {
              oldEl.pause();
            }
            if (err?.name !== 'AbortError') {
              console.warn('Instant prebuffer swap play failed:', err);
            }
          })
          .finally(() => {
            if (playPromiseRef.current === p) playPromiseRef.current = null;
          });

        return true;
      } catch {
        return false;
      }
    },
    [beginTrackSwitchGuard, resumeAudioContextIfNeeded, setDuration, setIsLoading]
  );

  // Mobile audio route recovery — gentle single-element reload on Android (never clears src='' or pauses when screen off),
  // and CoreAudio Bluetooth sink rebind on iOS without leaving both decks paused or clearing MediaSession.
  const rebindAudioOutput = useCallback(
    (options?: { force?: boolean; syncGesture?: boolean; reason?: string }) => {
      const st = usePlayerStore.getState();
      assertPlaybackAudioSession();

      const ctx = audioCtxRef.current;
      if (ctx) {
        resumeAudioContextIfNeeded(ctx);
        if (st.isPlaying || options?.force) {
          if (fadeGainRef.current) {
            try {
              fadeGainRef.current.gain.setTargetAtTime(1.0, ctx.currentTime, 0.03);
            } catch {}
          }
          if (masterGainRef.current) {
            try {
              masterGainRef.current.gain.setTargetAtTime(st.isMuted ? 0 : st.volume, ctx.currentTime, 0.02);
            } catch {}
          }
        }
      }

      if (!st.isPlaying && !options?.force) return;

      // Never tear down or reload <audio> while screen is off unless explicitly triggered by a user gesture
      if (
        isMobileOrIOS() &&
        typeof document !== 'undefined' &&
        document.visibilityState !== 'visible' &&
        !options?.syncGesture
      ) {
        return;
      }

      const oldDeck = activeDeckRef.current;
      const oldEl = oldDeck === 0 ? audioRef.current : secondaryAudioRef.current;
      const srcUrl = oldEl?.currentSrc || oldEl?.src || st.streamUrl;
      if (!oldEl || !srcUrl) return;

      oldEl.muted = false;
      oldEl.volume = isGraphInitialized.current ? 1.0 : (st.isMuted ? 0 : st.volume);

      // On Desktop, resume context and ensure playing without disruptive deck reload
      if (!isMobileOrIOS()) {
        if (oldEl.paused && (st.isPlaying || options?.force)) {
          const p = oldEl.play();
          playPromiseRef.current = p;
          p.catch(() => {}).finally(() => {
            if (playPromiseRef.current === p) playPromiseRef.current = null;
          });
        }
        return;
      }

      // Mobile / iOS PWA: debounce & guard against rapid rebind loops
      const now = Date.now();
      const minCooldown = options?.force ? 500 : 2200;
      if (isRebindingRef.current || now - lastRebindAtRef.current < minCooldown) {
        return;
      }

      lastRebindAtRef.current = now;
      isRebindingRef.current = true;
      beginTrackSwitchGuard(srcUrl);
      cancelOngoingCrossfade();

      const resumeAt =
        Number.isFinite(oldEl.currentTime) && oldEl.currentTime > 0
          ? oldEl.currentTime
          : st.currentTime || 0;

      // Reuse the SAME active <audio> element on Android (and on iOS when no BT route change occurred)
      // so Android AudioFocus & iOS AVAudioSession Lock Screen Now Playing never detach!
      const shouldSwapDeckOnIOS =
        isIOS() &&
        (options?.reason === 'wireless-change' ||
          options?.reason === 'devicechange' ||
          options?.reason === 'audioctx-interrupted');

      const newDeck: 0 | 1 = shouldSwapDeckOnIOS ? (oldDeck === 0 ? 1 : 0) : oldDeck;
      const newEl = newDeck === 0 ? audioRef.current : secondaryAudioRef.current;
      const targetEl = newEl || oldEl;
      const didSwap = Boolean(shouldSwapDeckOnIOS && newEl && newEl !== oldEl);

      if (didSwap) {
        prebufferedDeckRef.current = null;
        activeDeckRef.current = newDeck;
      }

      try {
        if ('mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'playing';
          } catch {}
        }

        if (isGraphInitialized.current && ctx) {
          const t = ctx.currentTime;
          const activeGain = deckGainsRef.current[didSwap ? newDeck : oldDeck];
          const inactiveGain = deckGainsRef.current[didSwap ? oldDeck : newDeck];
          if (activeGain) {
            activeGain.gain.cancelScheduledValues(t);
            activeGain.gain.setValueAtTime(1.0, t);
          }
          if (inactiveGain) {
            inactiveGain.gain.cancelScheduledValues(t);
            inactiveGain.gain.setValueAtTime(0.0, t);
          }
          if (fadeGainRef.current) {
            fadeGainRef.current.gain.cancelScheduledValues(t);
            fadeGainRef.current.gain.setValueAtTime(1.0, t);
          }
          targetEl.volume = 1.0;
        } else {
          targetEl.muted = false;
          targetEl.volume = st.isMuted ? 0 : st.volume;
        }

        targetEl.preload = 'auto';
        if (didSwap || resolveHref(targetEl.src || '') !== resolveHref(srcUrl)) {
          targetEl.src = srcUrl;
        }
        targetEl.load();

        const applyResumeSeek = () => {
          if (resumeAt > 0.2) {
            try {
              const maxTarget =
                Number.isFinite(targetEl.duration) && targetEl.duration > 1
                  ? Math.min(resumeAt, targetEl.duration - 0.3)
                  : resumeAt;
              if (Math.abs(targetEl.currentTime - maxTarget) > 0.35) {
                targetEl.currentTime = maxTarget;
              }
            } catch {}
          }
        };

        if (resumeAt > 0.2) {
          const onReady = () => applyResumeSeek();
          targetEl.addEventListener('loadedmetadata', onReady, { once: true });
          targetEl.addEventListener('canplay', onReady, { once: true });
          if (targetEl.readyState >= 1) applyResumeSeek();
        }

        const p = targetEl.play();
        playPromiseRef.current = p;
        p.then(() => {
          applyResumeSeek();
          fadeIn(0.12);
          routeChangeDetectedAtRef.current = 0;
          // Only pause the old deck AFTER the new deck has actively started playing
          if (didSwap && !oldEl.paused) {
            oldEl.pause();
          }
        })
          .catch((err) => {
            if (didSwap && !oldEl.paused) {
              oldEl.pause();
            }
            if (err?.name !== 'AbortError') {
              console.warn('Mobile audio route rebind play failed:', err);
            }
          })
          .finally(() => {
            if (playPromiseRef.current === p) playPromiseRef.current = null;
          });
      } catch (err) {
        console.warn('rebindAudioOutput error:', err);
      }

      if (rebindGuardTimerRef.current) clearTimeout(rebindGuardTimerRef.current);
      rebindGuardTimerRef.current = setTimeout(() => {
        isRebindingRef.current = false;
        rebindGuardTimerRef.current = null;
      }, 650);
    },
    [beginTrackSwitchGuard, cancelOngoingCrossfade, fadeIn, resumeAudioContextIfNeeded]
  );

  // Synchronous resume inside user gesture (critical on iOS Safari & Android PWA after pause/route change)
  const resumeAudioSync = useCallback(() => {
    assertPlaybackAudioSession();
    const ctx = audioCtxRef.current;
    if (ctx) resumeAudioContextIfNeeded(ctx);

    const el = getActiveAudio();
    if (!el || !el.src) return;

    const st = usePlayerStore.getState();
    const now = Date.now();
    if (isIOS()) {
      const recentRouteChange =
        routeChangeDetectedAtRef.current > 0 && now - routeChangeDetectedAtRef.current < 30_000;
      const longPauseResume =
        lastPausedAtRef.current > 0 && now - lastPausedAtRef.current > 45_000;
      const ctxNotRunning = Boolean(ctx && (ctx.state as string) !== 'running');

      if (el.readyState < 2 || recentRouteChange || longPauseResume || ctxNotRunning) {
        rebindAudioOutput({ force: true, syncGesture: true, reason: recentRouteChange ? 'wireless-change' : 'manual-resume' });
        return;
      }
    } else if (isAndroid()) {
      const ctxNotRunning = Boolean(ctx && (ctx.state as string) !== 'running');
      if (el.readyState < 2 || Boolean(el.error) || ctxNotRunning) {
        rebindAudioOutput({ force: true, syncGesture: true, reason: 'manual-resume' });
        return;
      }
    }

    el.muted = false;
    el.volume = isGraphInitialized.current ? 1.0 : (st.isMuted ? 0 : st.volume);
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'playing';
      } catch {}
    }
    if (el.paused) {
      const p = el.play();
      playPromiseRef.current = p;
      p.catch(() => {}).finally(() => {
        if (playPromiseRef.current === p) playPromiseRef.current = null;
      });
    }
  }, [getActiveAudio, rebindAudioOutput, resumeAudioContextIfNeeded]);

  // 1. Initialize dual audio decks, AudioBridge and lazy Web Audio listeners
  useEffect(() => {
    let audio0 = audioRef.current;
    if (!audio0) {
      audio0 = new Audio();
      audioRef.current = audio0;
    }
    let audio1 = secondaryAudioRef.current;
    if (!audio1) {
      audio1 = new Audio();
      secondaryAudioRef.current = audio1;
    }

    for (const el of [audio0, audio1]) {
      el.preload = isMobileOrIOS() ? 'metadata' : 'auto';
      el.crossOrigin = 'anonymous';
      el.setAttribute('playsinline', 'true');
      el.setAttribute('webkit-playsinline', 'true');
    }

    assertPlaybackAudioSession();

    const scheduleRouteRecovery = (reason?: string) => {
      if (routeRecoveryTimerRef.current) clearTimeout(routeRecoveryTimerRef.current);
      // Wait ~420ms for Bluetooth HFP -> A2DP audio profile negotiation to finish
      routeRecoveryTimerRef.current = setTimeout(() => {
        routeRecoveryTimerRef.current = null;
        rebindAudioOutput({ reason });
      }, 420);
    };
    scheduleRouteRecoveryRef.current = scheduleRouteRecovery;

    registerAudioBridge({
      playUrlSync: (url: string, startAtSec?: number) => {
        cancelOngoingCrossfade();
        const hasStartSeek = typeof startAtSec === 'number' && Number.isFinite(startAtSec) && startAtSec > 0.2;
        if (!hasStartSeek && trySwapToPrebufferedDeck(url)) {
          return;
        }
        const el = getActiveAudio();
        if (!el) return;
        try {
          beginTrackSwitchGuard(url);
          assertPlaybackAudioSession();
          if ('mediaSession' in navigator) {
            try {
              navigator.mediaSession.playbackState = 'playing';
            } catch {}
          }
          const resolved = resolveHref(url);
          if (el.src !== resolved) {
            el.preload = 'auto';
            el.src = url;
          } else if (!hasStartSeek && (el.ended || el.currentTime > 0.2)) {
            try {
              el.currentTime = 0;
            } catch {}
          }
          const applyStartSeek = () => {
            if (!hasStartSeek) return;
            try {
              const target =
                Number.isFinite(el.duration) && el.duration > 1
                  ? Math.min(startAtSec!, el.duration - 0.3)
                  : startAtSec!;
              if (Math.abs(el.currentTime - target) > 0.3) {
                el.currentTime = target;
              }
            } catch {}
          };
          if (hasStartSeek) {
            el.addEventListener('loadedmetadata', applyStartSeek, { once: true });
            el.addEventListener('canplay', applyStartSeek, { once: true });
            if (el.readyState >= 1) applyStartSeek();
          }
          const st = usePlayerStore.getState();
          el.muted = false;
          el.volume = isGraphInitialized.current ? 1.0 : (st.isMuted ? 0 : st.volume);
          resumeAudioContextIfNeeded(audioCtxRef.current);
          if (st.isPlaying || !hasStartSeek) {
            const p = el.play();
            playPromiseRef.current = p;
            p.then(() => {
              applyStartSeek();
            })
              .catch(() => {})
              .finally(() => {
                if (playPromiseRef.current === p) playPromiseRef.current = null;
              });
          }
        } catch {}
      },
      resumeAudioSync: () => {
        resumeAudioSync();
      },
      recoverAudioRoute: (force = false) => {
        routeChangeDetectedAtRef.current = Date.now();
        rebindAudioOutput({ force, reason: 'bridge' });
      },
      supportsAirPlay: () => {
        const el = getActiveAudio() as any;
        return Boolean(el && typeof el.webkitShowPlaybackTargetPicker === 'function');
      },
      triggerAirPlayPicker: () => {
        const el = getActiveAudio() as any;
        if (el && typeof el.webkitShowPlaybackTargetPicker === 'function') {
          try {
            el.webkitShowPlaybackTargetPicker();
          } catch {}
        }
      },
      getCurrentAudioTime: () => {
        const el = getActiveAudio();
        return el && Number.isFinite(el.currentTime) ? el.currentTime : null;
      },
    });

    const handleUserInteraction = () => {
      initAudioGraph();
      resumeAudioContextIfNeeded(audioCtxRef.current);
      window.removeEventListener('click', handleUserInteraction);
      window.removeEventListener('keydown', handleUserInteraction);
      window.removeEventListener('touchstart', handleUserInteraction);
      window.removeEventListener('touchend', handleUserInteraction);
    };

    window.addEventListener('click', handleUserInteraction);
    window.addEventListener('keydown', handleUserInteraction);
    window.addEventListener('touchstart', handleUserInteraction, { passive: true });
    window.addEventListener('touchend', handleUserInteraction, { passive: true });

    const handleWirelessRouteChange = () => {
      routeChangeDetectedAtRef.current = Date.now();
      scheduleRouteRecovery('wireless-change');
    };

    const handleDeviceChange = () => {
      routeChangeDetectedAtRef.current = Date.now();
      scheduleRouteRecovery('devicechange');
    };

    const handleForegroundReturn = (reason: string) => {
      assertPlaybackAudioSession();
      const ctx = audioCtxRef.current;
      const st = usePlayerStore.getState();
      if (!st.isPlaying) return;
      resumeAudioContextIfNeeded(ctx);

      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.playbackState = 'playing';
          if (currentTrackRef.current && !navigator.mediaSession.metadata) {
            applyMediaSessionMetadata(currentTrackRef.current);
          }
          syncMediaSessionPositionState();
          registerMediaSessionHandlersRef.current();
        } catch {}
      }
      syncAndroidNativeNow();

      const el = getActiveAudio();
      if (!el || !el.src) return;
      el.muted = false;

      if (isAndroid() && !isGraphInitialized.current && document.visibilityState === 'visible') {
        setupCaptureVisualizer(el);
      }

      if (isMobileOrIOS()) {
        const recentRouteChange =
          routeChangeDetectedAtRef.current > 0 && Date.now() - routeChangeDetectedAtRef.current < 15_000;
        const ctxNotRunning = Boolean(ctx && (ctx.state as string) !== 'running');
        if (el.paused && el.readyState >= 2 && !ctxNotRunning && !recentRouteChange) {
          // Gentle resume without reloading stream
          el.play().catch(() => {});
        } else if (el.readyState < 2 || ctxNotRunning || recentRouteChange) {
          scheduleRouteRecovery(reason);
        }
      }
    };

    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    try {
      mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);
    } catch {}
    // Apple WebKit dedicated AirPlay / Bluetooth wireless target change event
    audio0.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', handleWirelessRouteChange);
    audio1.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', handleWirelessRouteChange);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleForegroundReturn('visibilitychange');
      } else {
        // Screen off / backgrounded: tear down read-only Android captureStream analyser to save battery
        // and cancel any foreground stall watchdog so background native playback is NEVER interrupted!
        teardownCaptureVisualizer();
        if (stallCheckTimerRef.current) {
          clearTimeout(stallCheckTimerRef.current);
          stallCheckTimerRef.current = null;
        }
        const st = usePlayerStore.getState();
        if (st.isPlaying) {
          assertPlaybackAudioSession();
          if ('mediaSession' in navigator) {
            try {
              navigator.mediaSession.playbackState = 'playing';
              if (currentTrackRef.current) {
                applyMediaSessionMetadata(currentTrackRef.current);
              }
              syncMediaSessionPositionState();
              registerMediaSessionHandlersRef.current();
            } catch {}
          }
          syncAndroidNativeNow();
        }
      }
    };
    const handlePageShow = () => handleForegroundReturn('pageshow');
    const handleWindowFocus = () => handleForegroundReturn('focus');
    const handlePageUnload = () => {
      usePlayerStore.getState().flushCurrentPlayReport?.('unload');
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('pagehide', handlePageUnload);
    window.addEventListener('beforeunload', handlePageUnload);

    return () => {
      scheduleRouteRecoveryRef.current = null;
      teardownCaptureVisualizer();
      if (isNativeAndroidApp()) {
        stopAndroidNativeMedia();
      }
      registerAudioBridge({
        playUrlSync: null,
        resumeAudioSync: null,
        recoverAudioRoute: null,
        supportsAirPlay: null,
        triggerAirPlayPicker: null,
        getCurrentAudioTime: null,
      });
      window.removeEventListener('click', handleUserInteraction);
      window.removeEventListener('keydown', handleUserInteraction);
      window.removeEventListener('touchstart', handleUserInteraction);
      window.removeEventListener('touchend', handleUserInteraction);
      try {
        mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
      } catch {}
      audio0.removeEventListener('webkitcurrentplaybacktargetiswirelesschanged', handleWirelessRouteChange);
      audio1.removeEventListener('webkitcurrentplaybacktargetiswirelesschanged', handleWirelessRouteChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('pagehide', handlePageUnload);
      window.removeEventListener('beforeunload', handlePageUnload);
      if (switchTimerRef.current) clearTimeout(switchTimerRef.current);
      if (routeRecoveryTimerRef.current) clearTimeout(routeRecoveryTimerRef.current);
      if (rebindGuardTimerRef.current) clearTimeout(rebindGuardTimerRef.current);
      if (stallCheckTimerRef.current) clearTimeout(stallCheckTimerRef.current);
      if (emitStateTimerRef.current) clearTimeout(emitStateTimerRef.current);
      if (crossfadeCleanupTimerRef.current) clearTimeout(crossfadeCleanupTimerRef.current);
      audio0?.pause();
      if (audio0) audio0.src = '';
      audio1?.pause();
      if (audio1) audio1.src = '';
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [
    applyMediaSessionMetadata,
    beginTrackSwitchGuard,
    cancelOngoingCrossfade,
    getActiveAudio,
    initAudioGraph,
    rebindAudioOutput,
    resumeAudioContextIfNeeded,
    resumeAudioSync,
    setupCaptureVisualizer,
    syncAndroidNativeNow,
    syncMediaSessionPositionState,
    teardownCaptureVisualizer,
    trySwapToPrebufferedDeck,
  ]);

  // 1b. Sync visualizer playback state + Android read-only captureStream tap
  useEffect(() => {
    audioVisualizer.setPlaybackState(isPlaying, currentTrack?.id ?? null);
    if (isAndroid() && !isGraphInitialized.current) {
      if (isPlaying && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
        setupCaptureVisualizer();
      } else {
        teardownCaptureVisualizer();
      }
    }
  }, [isPlaying, currentTrack?.id, setupCaptureVisualizer, teardownCaptureVisualizer]);

  // 2. Synchronize Equalizer Filter Gains, Pre-Amp, Normalization Compressor, Crossfade Graph & Dynamic Bypass
  useEffect(() => {
    const needsEq = isEqNonFlat(eqEnabled, preAmp, bands);
    const needsCrossfade = crossfadeSeconds > 0;
    // Never force AudioContext on Android for crossfade alone (screen-off suspends Web Audio on Android Chrome)
    const shouldInitGraph = needsEq || normalizeVolume || (!isAndroid() && needsCrossfade);
    if (shouldInitGraph && !isGraphInitialized.current) {
      initAudioGraph();
    }

    const ctx = audioCtxRef.current;
    const fadeGainNode = fadeGainRef.current;
    const preAmpNode = preAmpRef.current;
    const analyser = analyserRef.current;
    const compressor = compressorRef.current;
    const makeup = makeupGainRef.current;
    if (!ctx || !isGraphInitialized.current || !fadeGainNode || !preAmpNode || !analyser) return;

    if (((ctx.state as string) === 'suspended' || (ctx.state as string) === 'interrupted') && usePlayerStore.getState().isPlaying) {
      ctx.resume().catch(() => {});
    }

    if (needsEq && !isEqChainConnected.current) {
      try { fadeGainNode.disconnect(analyser); } catch {}
      try {
        fadeGainNode.connect(preAmpNode);
        isEqChainConnected.current = true;
      } catch {}
    } else if (!needsEq && isEqChainConnected.current) {
      try { fadeGainNode.disconnect(preAmpNode); } catch {}
      try {
        fadeGainNode.connect(analyser);
        isEqChainConnected.current = false;
      } catch {}
    }

    const outputNode = masterGainRef.current || ctx.destination;
    if (compressor && makeup) {
      if (normalizeVolume && !isCompressorConnected.current) {
        try { analyser.disconnect(outputNode); } catch {}
        try { analyser.disconnect(ctx.destination); } catch {}
        try {
          analyser.connect(compressor);
          makeup.connect(outputNode);
          isCompressorConnected.current = true;
        } catch {}
      } else if (!normalizeVolume && isCompressorConnected.current) {
        try { analyser.disconnect(compressor); } catch {}
        try { makeup.disconnect(outputNode); } catch {}
        try { makeup.disconnect(ctx.destination); } catch {}
        try {
          analyser.connect(outputNode);
          isCompressorConnected.current = false;
        } catch {}
      }
    }

    const gainVal = eqEnabled ? Math.pow(10, preAmp / 20) : 1.0;
    preAmpNode.gain.setTargetAtTime(gainVal, ctx.currentTime, 0.05);

    const filters = filtersRef.current;
    filters.forEach((filter, idx) => {
      const gain = eqEnabled && bands[idx] !== undefined ? bands[idx] : 0;
      filter.gain.setTargetAtTime(gain, ctx.currentTime, 0.05);
    });
  }, [eqEnabled, preAmp, bands, normalizeVolume, crossfadeSeconds, initAudioGraph]);

  // 3. Scene Modes Handling
  useEffect(() => {
    if (sceneMode === 'concentration') setVolume(0.25);
    else if (sceneMode === 'workout') setVolume(0.85);
    else if (sceneMode === 'relax') setVolume(0.45);
  }, [sceneMode, setVolume]);

  // 4. Stream URL changed (on active deck; skips restart when already promoted by Crossfade or Prebuffer!)
  useEffect(() => {
    const audio = getActiveAudio();
    if (!audio) return;

    if (streamUrl) {
      if (crossfadePromotedUrlRef.current && crossfadePromotedUrlRef.current === streamUrl) {
        crossfadePromotedUrlRef.current = null;
        return;
      }

      if (promotedPrebufferUrlRef.current && promotedPrebufferUrlRef.current === streamUrl) {
        promotedPrebufferUrlRef.current = null;
        return;
      }

      if (trySwapToPrebufferedDeck(streamUrl)) {
        promotedPrebufferUrlRef.current = null;
        return;
      }

      cancelOngoingCrossfade();
      beginTrackSwitchGuard(streamUrl);
      assertPlaybackAudioSession();

      const resolvedTarget = resolveHref(streamUrl);
      const alreadySet = audio.src === resolvedTarget;

      if (!alreadySet) {
        if (usePlayerStore.getState().isPlaying && audio.currentTime > 0) {
          fadeOut(0.1);
        }
        audio.preload = 'auto';
        audio.src = streamUrl;
      }

      if (usePlayerStore.getState().isPlaying && (!alreadySet || audio.paused)) {
        if ('mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'playing';
          } catch {}
        }
        resumeAudioContextIfNeeded(audioCtxRef.current);
        const st = usePlayerStore.getState();
        audio.muted = false;
        audio.volume = isGraphInitialized.current ? 1.0 : (st.isMuted ? 0 : st.volume);
        const p = audio.play();
        playPromiseRef.current = p;
        p.then(() => {
          fadeIn(0.2);
        })
          .catch((err) => {
            if (err.name !== 'AbortError') {
              console.warn('Autoplay prevented or interrupted:', err);
            }
          })
          .finally(() => {
            if (playPromiseRef.current === p) {
              playPromiseRef.current = null;
            }
          });
      }
    } else if (audio.src) {
      audio.pause();
    }
  }, [
    streamUrl,
    beginTrackSwitchGuard,
    fadeOut,
    fadeIn,
    cancelOngoingCrossfade,
    getActiveAudio,
    resumeAudioContextIfNeeded,
    trySwapToPrebufferedDeck,
  ]);

  // 4b. Proactively prebuffer the next track onto the standby <audio> deck for instant switching
  // (Desktop always; on mobile only when iOS foreground crossfade is enabled so single-deck AudioFocus stays intact!)
  const nextPrebufferTrack =
    repeat === 'one' || shuffle
      ? null
      : queue[queueIndex + 1] ?? (repeat === 'all' && queue.length > 1 ? queue[0] : null);
  const nextPrebufferTrackId =
    nextPrebufferTrack?.id && nextPrebufferTrack.id !== currentTrack?.id ? nextPrebufferTrack.id : null;
  const nextPrebufferUrl = nextPrebufferTrackId ? preResolvedUrls[nextPrebufferTrackId] || null : null;

  useEffect(() => {
    if (!nextPrebufferTrackId || !nextPrebufferUrl) return;
    if (crossfadingRef.current || isRebindingRef.current) return;
    // Keep Android & non-crossfade iOS strictly single-deck so OS AudioFocus & Lock Screen never detach
    if (isMobileOrIOS() && !(isIOS() && crossfadeSeconds > 0 && isGraphInitialized.current)) {
      return;
    }

    const standbyDeck: 0 | 1 = activeDeckRef.current === 0 ? 1 : 0;
    const standby = standbyDeck === 0 ? audioRef.current : secondaryAudioRef.current;
    if (!standby) return;

    const resolvedNext = resolveHref(nextPrebufferUrl);
    if (
      prebufferedDeckRef.current &&
      prebufferedDeckRef.current.deck === standbyDeck &&
      prebufferedDeckRef.current.resolvedUrl === resolvedNext &&
      standby.src === resolvedNext
    ) {
      return;
    }

    try {
      if (!standby.paused) standby.pause();

      if (isMobileOrIOS()) {
        const active = getActiveAudio();
        const remaining =
          active && Number.isFinite(active.duration) && active.duration > 0
            ? active.duration - active.currentTime
            : Infinity;
        const shouldFullPreload = remaining <= 25;
        standby.preload = shouldFullPreload ? 'auto' : 'metadata';
        standby.src = nextPrebufferUrl;
        if (shouldFullPreload) {
          standby.load();
        }
        prebufferedDeckRef.current = {
          deck: standbyDeck,
          trackId: nextPrebufferTrackId,
          url: nextPrebufferUrl,
          resolvedUrl: resolvedNext,
          fullPreloadTriggered: shouldFullPreload,
        };
      } else {
        // Desktop: immediately prebuffer next track audio onto standby deck (paused at 0)
        standby.preload = 'auto';
        standby.src = nextPrebufferUrl;
        standby.load();
        prebufferedDeckRef.current = {
          deck: standbyDeck,
          trackId: nextPrebufferTrackId,
          url: nextPrebufferUrl,
          resolvedUrl: resolvedNext,
          fullPreloadTriggered: true,
        };
      }

      if (standby.currentTime > 0.05) {
        try {
          standby.currentTime = 0;
        } catch {}
      }
    } catch {}
  }, [nextPrebufferTrackId, nextPrebufferUrl, streamUrl, crossfadeSeconds, getActiveAudio]);

  // 5. Play / Pause state synchronization on active deck
  useEffect(() => {
    const audio = getActiveAudio();
    if (!audio || !audio.src || isSwitchingTrackRef.current || isRebindingRef.current) return;

    if (isPlaying) {
      const startPlayback = async () => {
        assertPlaybackAudioSession();
        const ctx = audioCtxRef.current;
        try {
          if (ctx && ((ctx.state as string) === 'suspended' || (ctx.state as string) === 'interrupted')) {
            await ctx.resume();
          }
        } catch (e) {
          console.warn('Could not resume audioContext:', e);
        }

        if (isIOS()) {
          const recentRoute =
            routeChangeDetectedAtRef.current > 0 && Date.now() - routeChangeDetectedAtRef.current < 30_000;
          const ctxNotRunning = Boolean(ctx && (ctx.state as string) !== 'running');
          if (audio.paused && (audio.readyState < 2 || recentRoute || ctxNotRunning)) {
            rebindAudioOutput({ force: true, reason: recentRoute ? 'wireless-change' : 'state-resume' });
            return;
          }
        } else if (isAndroid()) {
          const ctxNotRunning = Boolean(ctx && (ctx.state as string) !== 'running');
          if (audio.paused && (audio.readyState < 2 || Boolean(audio.error) || ctxNotRunning)) {
            rebindAudioOutput({ force: true, reason: 'state-resume' });
            return;
          }
        }

        if (audio.paused) {
          try {
            const st = usePlayerStore.getState();
            audio.muted = false;
            audio.volume = isGraphInitialized.current ? 1.0 : (st.isMuted ? 0 : st.volume);
            const p = audio.play();
            playPromiseRef.current = p;
            await p;
            fadeIn(0.15);
          } catch (err: any) {
            if (err.name !== 'AbortError') {
              console.warn('Playback play failed:', err);
              setPlaying(false);
            }
          } finally {
            playPromiseRef.current = null;
          }
        }
      };

      startPlayback();
    } else {
      lastPausedAtRef.current = Date.now();
      if (!audio.paused) {
        fadeOut(0.05);
        if (playPromiseRef.current) {
          playPromiseRef.current.then(() => {
            audio.pause();
          }).catch(() => {});
        } else {
          audio.pause();
        }
      }
      const standby = getStandbyAudio();
      if (standby && !standby.paused) {
        standby.pause();
      }
    }
  }, [isPlaying, setPlaying, fadeIn, fadeOut, getActiveAudio, getStandbyAudio, rebindAudioOutput]);

  // 6. Volume & Mute synchronization on both decks (or post-analyser masterGain when Web Audio active)
  useEffect(() => {
    const effective = isMuted ? 0 : volume;
    if (isGraphInitialized.current && masterGainRef.current && audioCtxRef.current) {
      masterGainRef.current.gain.setTargetAtTime(effective, audioCtxRef.current.currentTime, 0.015);
      if (audioRef.current) audioRef.current.volume = 1.0;
      if (secondaryAudioRef.current) secondaryAudioRef.current.volume = 1.0;
    } else {
      if (audioRef.current) audioRef.current.volume = effective;
      if (secondaryAudioRef.current) secondaryAudioRef.current.volume = effective;
    }
  }, [volume, isMuted]);

  const lastTimeEmitRef = useRef(0);
  const lastSkipActionRef = useRef<number>(0);

  // Start Dual-Deck Crossfade into next track
  // Desktop: always enabled when crossfadeSeconds > 0.
  // iOS: foreground-only when crossfadeSeconds > 0 & Web Audio graph active.
  // Android: never when screen is locked or running native <audio>.
  const startCrossfadeToNext = useCallback(async () => {
    if (crossfadingRef.current) return;
    if (isMobileOrIOS()) {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (isAndroid() && !isGraphInitialized.current) return;
    }
    const ctx = audioCtxRef.current;
    if (!ctx || !isGraphInitialized.current) return;

    const st = usePlayerStore.getState();
    const fadeSec = useWindowStore.getState().crossfadeSeconds;
    if (fadeSec <= 0 || st.repeat === 'one' || st.shuffle) return;

    const nextIdx = st.queueIndex + 1;
    const nextTrack = st.queue[nextIdx];
    if (!nextTrack?.id) return;

    const fromDeck = activeDeckRef.current;
    const toDeck: 0 | 1 = fromDeck === 0 ? 1 : 0;
    const fromAudio = fromDeck === 0 ? audioRef.current : secondaryAudioRef.current;
    const toAudio = toDeck === 0 ? audioRef.current : secondaryAudioRef.current;
    const fromGain = deckGainsRef.current[fromDeck];
    const toGain = deckGainsRef.current[toDeck];
    if (!fromAudio || !toAudio || !fromGain || !toGain) return;

    crossfadingRef.current = true;
    try {
      const nextUrl =
        st.preResolvedUrls[nextTrack.id] ||
        api.getPreResolvedWebStreamUrl(nextTrack.id) ||
        (await api.getStreamUrl(nextTrack.id));

      if (!usePlayerStore.getState().isPlaying || !crossfadingRef.current) {
        crossfadingRef.current = false;
        return;
      }

      const resolvedNext = resolveHref(nextUrl);
      if (toAudio.src !== resolvedNext || toAudio.readyState < 2) {
        toAudio.preload = 'auto';
        toAudio.src = nextUrl;
      }
      if (toAudio.currentTime > 0.05) {
        try {
          toAudio.currentTime = 0;
        } catch {}
      }

      if ((ctx.state as string) === 'suspended' || (ctx.state as string) === 'interrupted') {
        await ctx.resume().catch(() => {});
      }
      if ((ctx.state as string) !== 'running') {
        crossfadingRef.current = false;
        return;
      }

      const t0 = ctx.currentTime;
      toGain.gain.cancelScheduledValues(t0);
      toGain.gain.setValueAtTime(0.001, t0);

      await toAudio.play();

      const tStart = ctx.currentTime;
      const rampSec = Math.max(1.5, Math.min(fadeSec, Math.max(1.5, (fromAudio.duration || fadeSec) - fromAudio.currentTime)));

      fromGain.gain.cancelScheduledValues(tStart);
      fromGain.gain.setValueAtTime(fromGain.gain.value, tStart);
      fromGain.gain.linearRampToValueAtTime(0.001, tStart + rampSec);

      toGain.gain.cancelScheduledValues(tStart);
      toGain.gain.setValueAtTime(0.001, tStart);
      toGain.gain.linearRampToValueAtTime(1.0, tStart + rampSec);

      // Promote standby deck immediately for clean progress/lyrics/cover state
      activeDeckRef.current = toDeck;
      prebufferedDeckRef.current = null;
      crossfadePromotedUrlRef.current = nextUrl;
      expectedSrcRef.current = resolvedNext;
      expectedTrackIdRef.current = nextTrack.id;
      endedHandledKeyRef.current = null;
      st.advanceTrackForCrossfade(nextTrack, nextIdx, nextUrl);

      if (crossfadeCleanupTimerRef.current) clearTimeout(crossfadeCleanupTimerRef.current);
      crossfadeCleanupTimerRef.current = setTimeout(() => {
        crossfadeCleanupTimerRef.current = null;
        fromAudio.pause();
        try {
          fromGain.gain.setValueAtTime(0.0, ctx.currentTime);
        } catch {}
        crossfadingRef.current = false;
      }, Math.ceil(rampSec * 1000) + 120);
    } catch {
      crossfadingRef.current = false;
    }
  }, []);

  // 7. Audio event listeners for both decks (only activeDeck updates UI)
  useEffect(() => {
    const audio0 = audioRef.current;
    const audio1 = secondaryAudioRef.current;
    if (!audio0 || !audio1) return;

    const attachDeckListeners = (deckIdx: 0 | 1, audio: HTMLAudioElement) => {
      const isActive = () => activeDeckRef.current === deckIdx;

      const handleTimeUpdate = () => {
        if (!isActive()) return;
        const cur = audio.currentTime;
        const dur = audio.duration || 0;

        setCurrentTime(cur);
        // Report 30s milestone to Yandex /plays + /play-audio so listening history updates live
        usePlayerStore.getState().reportPlayMilestoneIfReady(cur, dur);
        if (audio.buffered.length > 0) {
          const nextBuf = audio.buffered.end(audio.buffered.length - 1);
          if (Math.abs(nextBuf - usePlayerStore.getState().bufferedTime) > 0.5) {
            setBufferedTime(nextBuf);
          }
        }

        // Track listening progress for Weekly Stats
        const activeTrack = currentTrackRef.current;
        if (activeTrack?.id) {
          const ls = listenSessionRef.current;
          if (ls.trackId !== activeTrack.id) {
            ls.trackId = activeTrack.id;
            ls.lastTime = cur;
            ls.accumulated = 0;
            ls.recorded = false;
          } else {
            const dt = cur - ls.lastTime;
            if (dt > 0 && dt < 2.5) {
              ls.accumulated += dt;
            }
            ls.lastTime = cur;
            const threshold = dur > 0 ? Math.min(20, Math.max(8, dur * 0.5)) : 20;
            if (!ls.recorded && ls.accumulated >= threshold) {
              ls.recorded = true;
              useStatsStore.getState().recordPlay(activeTrack, dur || activeTrack.duration_ms / 1000);
            }
          }
        }

        // On iOS foreground crossfade, upgrade standby deck from 'metadata' to 'auto' within 25s of track end
        if (
          isIOS() &&
          crossfadeSeconds > 0 &&
          isGraphInitialized.current &&
          !crossfadingRef.current &&
          !isRebindingRef.current &&
          dur > 0 &&
          dur - cur <= 25
        ) {
          const pb = prebufferedDeckRef.current;
          const standbyDeck: 0 | 1 = activeDeckRef.current === 0 ? 1 : 0;
          if (pb && !pb.fullPreloadTriggered && pb.deck === standbyDeck) {
            const standby = standbyDeck === 0 ? audioRef.current : secondaryAudioRef.current;
            if (standby && standby.src === pb.resolvedUrl) {
              pb.fullPreloadTriggered = true;
              try {
                standby.preload = 'auto';
                if (standby.readyState < 3) {
                  standby.load();
                }
              } catch {}
            }
          }
        }

        // Trigger Dual-Deck Crossfade near end of track
        // Desktop: always active. iOS: foreground only. Android: never when screen off or native <audio>.
        const mobileVisibleOk =
          !isMobileOrIOS() ||
          (typeof document !== 'undefined' &&
            document.visibilityState === 'visible' &&
            (!isAndroid() || isGraphInitialized.current));
        if (
          !crossfadingRef.current &&
          crossfadeSeconds > 0 &&
          mobileVisibleOk &&
          isGraphInitialized.current &&
          dur > crossfadeSeconds + 6 &&
          dur - cur <= crossfadeSeconds &&
          dur - cur > 0.25
        ) {
          startCrossfadeToNext();
        }

        if (isNativeAndroidApp()) {
          syncAndroidNativeNow();
        }

        if (isDesktopTauri() && miniVisibleRef.current) {
          const now = performance.now();
          if (now - lastTimeEmitRef.current >= 250) {
            lastTimeEmitRef.current = now;
            invoke('cmd_emit_player_time', {
              currentTime: cur,
              activeLineIndex: useLyricsStore.getState().activeLineIndex,
            }).catch(() => {});
          }
        }
      };

      const handleLoadedMetadata = () => {
        if (!isActive()) return;
        clearTrackSwitchGuardIfReady(audio);
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setDuration(audio.duration);
        }
        if (currentTrackRef.current) {
          applyMediaSessionMetadata(currentTrackRef.current);
        }
        if (usePlayerStore.getState().isPlaying && 'mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'playing';
          } catch {}
        }
        syncMediaSessionPositionState();
        registerMediaSessionHandlersRef.current();
        syncAndroidNativeNow();
      };

      const handleDurationChange = () => {
        if (isActive()) setDuration(audio.duration || 0);
      };

      const handleEnded = () => {
        if (
          !isActive() ||
          isSwitchingTrackRef.current ||
          isRebindingRef.current ||
          crossfadingRef.current ||
          isAdvancingRef.current
        ) {
          return;
        }
        // Ignore stale ended events from an older track/src
        const curHref = resolveHref(audio.currentSrc || audio.src || '');
        if (expectedSrcRef.current && curHref && curHref !== expectedSrcRef.current) {
          return;
        }
        if (audio.currentTime < 2 && (!Number.isFinite(audio.duration) || audio.duration > 5)) {
          return;
        }
        const endedKey = `${switchGenerationRef.current}:${currentTrackRef.current?.id || ''}:${curHref}`;
        if (endedHandledKeyRef.current === endedKey) {
          return;
        }
        endedHandledKeyRef.current = endedKey;

        // Keep OS MediaSession playing across natural track boundary so Android/iOS never drops focus
        if ('mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'playing';
          } catch {}
        }

        isAdvancingRef.current = true;
        Promise.resolve(handleTrackEnded()).finally(() => {
          isAdvancingRef.current = false;
        });
      };

      const handleError = (e: Event) => {
        if (!isActive() || isRebindingRef.current || isSwitchingTrackRef.current) return;
        const mediaErr = audio.error;
        if (!mediaErr) return;

        // NEVER auto-skip on MEDIA_ERR_ABORTED (code 1) triggered by switching src or network cancellation!
        if (mediaErr.code === 1) {
          return;
        }

        // Ignore stale errors from an empty or older src / track
        const curHref = resolveHref(audio.currentSrc || audio.src || '');
        if (!curHref) return;
        if (expectedSrcRef.current && curHref !== expectedSrcRef.current) return;
        if (expectedTrackIdRef.current && currentTrackRef.current?.id !== expectedTrackIdRef.current) {
          return;
        }

        console.warn('Audio playback error on track:', mediaErr.code, mediaErr.message || e);

        // On transient network error (MEDIA_ERR_NETWORK = 2), attempt 1 gentle same-track recovery before skipping
        if (mediaErr.code === 2 && usePlayerStore.getState().isPlaying) {
          const prevRetry = errorRetrySrcRef.current;
          const retryCount = prevRetry.src === curHref ? prevRetry.count : 0;
          if (retryCount < 1) {
            errorRetrySrcRef.current = { src: curHref, count: retryCount + 1 };
            const resumePos = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
            beginTrackSwitchGuard(audio.src);
            try {
              audio.load();
              if (resumePos > 0.3) {
                const seekBack = () => {
                  try {
                    const maxTarget =
                      Number.isFinite(audio.duration) && audio.duration > 1
                        ? Math.min(resumePos, audio.duration - 0.3)
                        : resumePos;
                    audio.currentTime = maxTarget;
                  } catch {}
                };
                audio.addEventListener('loadedmetadata', seekBack, { once: true });
              }
              audio.play().catch(() => {});
            } catch {}
            return;
          }
        }

        // Circuit breaker: stop instead of burning through the whole queue if >= 3 consecutive tracks fail within 12s
        const now = Date.now();
        if (now - consecutiveErrorRef.current.lastAt > 12_000) {
          consecutiveErrorRef.current = { count: 1, lastAt: now };
        } else {
          consecutiveErrorRef.current = {
            count: consecutiveErrorRef.current.count + 1,
            lastAt: now,
          };
        }
        if (consecutiveErrorRef.current.count >= 3) {
          setPlaying(false);
          return;
        }

        if (!isAdvancingRef.current && now - lastSkipActionRef.current > 1500) {
          lastSkipActionRef.current = now;
          isAdvancingRef.current = true;
          Promise.resolve(playNext()).finally(() => {
            isAdvancingRef.current = false;
          });
        } else {
          setPlaying(false);
        }
      };

      const handleStalledOrSuspend = (kind: 'stalled' | 'suspend') => {
        if (!isActive() || isSwitchingTrackRef.current || isRebindingRef.current) return;
        if (!usePlayerStore.getState().isPlaying) return;
        if (!isMobileOrIOS()) return;

        // NEVER tear down or reload <audio> while screen is off / app is backgrounded!
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;

        // Ignore normal chunk-buffered pauses ('suspend') and any element that already has playable data
        if (audio.readyState >= 2) return;
        if (kind === 'suspend' && audio.buffered.length > 0) {
          try {
            const bufferedAhead = audio.buffered.end(audio.buffered.length - 1) - audio.currentTime;
            if (bufferedAhead >= 0.5) return;
          } catch {}
        }

        const snapshotTime = audio.currentTime;
        if (stallCheckTimerRef.current) clearTimeout(stallCheckTimerRef.current);
        // Only attempt gentle recovery if genuinely stuck for >= 4.5s with readyState < 2 while visible
        stallCheckTimerRef.current = setTimeout(() => {
          stallCheckTimerRef.current = null;
          if (!isActive() || isSwitchingTrackRef.current || isRebindingRef.current) return;
          if (!usePlayerStore.getState().isPlaying) return;
          if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
          if (audio.readyState >= 2) return;
          if (Math.abs(audio.currentTime - snapshotTime) >= 0.08) return;

          if (isAndroid()) {
            // Gentle Android recovery on the same element without dropping AudioFocus or clearing src
            beginTrackSwitchGuard(audio.src);
            try {
              audio.load();
              if (snapshotTime > 0.3) {
                const seekBack = () => {
                  try {
                    const maxTarget =
                      Number.isFinite(audio.duration) && audio.duration > 1
                        ? Math.min(snapshotTime, audio.duration - 0.3)
                        : snapshotTime;
                    audio.currentTime = maxTarget;
                  } catch {}
                };
                audio.addEventListener('loadedmetadata', seekBack, { once: true });
              }
              audio.play().catch(() => {});
            } catch {}
          } else {
            routeChangeDetectedAtRef.current = Date.now();
            rebindAudioOutput({ reason: kind });
          }
        }, 4500);
      };
      const handleStalled = () => handleStalledOrSuspend('stalled');
      const handleSuspend = () => handleStalledOrSuspend('suspend');
      const handleWaiting = () => { if (isActive()) setIsLoading(true); };
      const handleCanPlay = () => {
        if (!isActive()) return;
        clearTrackSwitchGuardIfReady(audio);
        setIsLoading(false);
        if (stallCheckTimerRef.current) {
          clearTimeout(stallCheckTimerRef.current);
          stallCheckTimerRef.current = null;
        }
      };
      const handlePlay = () => {
        if (isActive() && !isSwitchingTrackRef.current && !isRebindingRef.current) setPlaying(true);
      };
      const handlePlaying = () => {
        if (!isActive()) return;
        clearTrackSwitchGuardIfReady(audio);
        setIsLoading(false);
        if (stallCheckTimerRef.current) {
          clearTimeout(stallCheckTimerRef.current);
          stallCheckTimerRef.current = null;
        }
        errorRetrySrcRef.current = { src: '', count: 0 };
        consecutiveErrorRef.current.count = 0;

        if (!isSwitchingTrackRef.current && !isRebindingRef.current) setPlaying(true);
        fadeIn(0.25);
        assertPlaybackAudioSession();
        if (currentTrackRef.current) {
          applyMediaSessionMetadata(currentTrackRef.current);
        }
        if ('mediaSession' in navigator) {
          try {
            navigator.mediaSession.playbackState = 'playing';
          } catch {}
        }
        syncMediaSessionPositionState();
        // Re-assert MediaSession Prev/Next handlers right after WebKit/Chrome attaches OS media controls
        registerMediaSessionHandlersRef.current();
        if (isMobileOrIOS()) {
          window.setTimeout(() => {
            if (usePlayerStore.getState().isPlaying && 'mediaSession' in navigator) {
              try {
                navigator.mediaSession.playbackState = 'playing';
              } catch {}
            }
            syncMediaSessionPositionState();
            registerMediaSessionHandlersRef.current();
          }, 180);
        }

        // Attach non-invasive Android captureStream visualizer once native <audio> is actively playing in foreground
        if (isAndroid() && !isGraphInitialized.current && document.visibilityState === 'visible') {
          setupCaptureVisualizer(audio);
        }
        syncAndroidNativeNow();
      };
      const handlePause = () => {
        const nearEnd =
          audio.ended ||
          (Number.isFinite(audio.duration) &&
            audio.duration > 0 &&
            audio.duration - audio.currentTime < 0.75);
        if (
          isActive() &&
          !isSwitchingTrackRef.current &&
          !isRebindingRef.current &&
          !audio.seeking &&
          !nearEnd
        ) {
          lastPausedAtRef.current = Date.now();
          if (stallCheckTimerRef.current) {
            clearTimeout(stallCheckTimerRef.current);
            stallCheckTimerRef.current = null;
          }
          setPlaying(false);
        }
      };
      const handleSeeking = () => { if (isActive()) setIsLoading(true); };
      const handleSeeked = () => {
        if (!isActive()) return;
        setIsLoading(false);
        syncMediaSessionPositionState();
        registerMediaSessionHandlersRef.current();
        syncAndroidNativeNow();
      };
      const handleLoadStart = () => { if (isActive()) setIsLoading(true); };

      audio.addEventListener('timeupdate', handleTimeUpdate);
      audio.addEventListener('loadedmetadata', handleLoadedMetadata);
      audio.addEventListener('durationchange', handleDurationChange);
      audio.addEventListener('ended', handleEnded);
      audio.addEventListener('error', handleError);
      audio.addEventListener('stalled', handleStalled);
      audio.addEventListener('suspend', handleSuspend);
      audio.addEventListener('play', handlePlay);
      audio.addEventListener('pause', handlePause);
      audio.addEventListener('waiting', handleWaiting);
      audio.addEventListener('canplay', handleCanPlay);
      audio.addEventListener('playing', handlePlaying);
      audio.addEventListener('seeking', handleSeeking);
      audio.addEventListener('seeked', handleSeeked);
      audio.addEventListener('loadstart', handleLoadStart);

      return () => {
        audio.removeEventListener('timeupdate', handleTimeUpdate);
        audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
        audio.removeEventListener('durationchange', handleDurationChange);
        audio.removeEventListener('ended', handleEnded);
        audio.removeEventListener('error', handleError);
        audio.removeEventListener('stalled', handleStalled);
        audio.removeEventListener('suspend', handleSuspend);
        audio.removeEventListener('play', handlePlay);
        audio.removeEventListener('pause', handlePause);
        audio.removeEventListener('waiting', handleWaiting);
        audio.removeEventListener('canplay', handleCanPlay);
        audio.removeEventListener('playing', handlePlaying);
        audio.removeEventListener('seeking', handleSeeking);
        audio.removeEventListener('seeked', handleSeeked);
        audio.removeEventListener('loadstart', handleLoadStart);
      };
    };

    const cleanup0 = attachDeckListeners(0, audio0);
    const cleanup1 = attachDeckListeners(1, audio1);
    return () => {
      cleanup0();
      cleanup1();
    };
  }, [
    crossfadeSeconds,
    applyMediaSessionMetadata,
    beginTrackSwitchGuard,
    clearTrackSwitchGuardIfReady,
    fadeIn,
    handleTrackEnded,
    playNext,
    rebindAudioOutput,
    setBufferedTime,
    setCurrentTime,
    setDuration,
    setIsLoading,
    setPlaying,
    setupCaptureVisualizer,
    startCrossfadeToNext,
    syncAndroidNativeNow,
    syncMediaSessionPositionState,
  ]);

  // 8. External Seek synchronization + Discord RPC timestamp sync
  useEffect(() => {
    const handleSeek = (e: Event) => {
      const customEvent = e as CustomEvent<number>;
      const targetTime = customEvent.detail;
      const audio = getActiveAudio();
      if (!audio || typeof targetTime !== 'number' || !isFinite(targetTime) || targetTime < 0) return;

      const syncDiscordAfterSeek = () => {
        syncMediaSessionPositionState();
        syncAndroidNativeNow();
        if (!isDesktopTauri()) return;
        const win = useWindowStore.getState();
        const trk = currentTrackRef.current;
        if (win.discordRpcEnabled && win.discordClientId.trim() && trk) {
          api.discordRpcUpdate({
            clientId: win.discordClientId.trim(),
            title: trk.title,
            artist: trk.artists.join(', '),
            album: trk.album_title || '',
            coverUrl: trk.cover_uri ? formatCoverUrl(trk.cover_uri, '400x400') : '',
            isPlaying: usePlayerStore.getState().isPlaying,
            positionSec: targetTime,
            durationSec: audio.duration || (trk.duration_ms ? trk.duration_ms / 1000 : 0),
          });
        }
      };

      if (audio.readyState === 0) {
        const onLoaded = () => {
          try {
            audio.currentTime = targetTime;
            syncDiscordAfterSeek();
          } catch {}
        };
        audio.addEventListener('loadedmetadata', onLoaded, { once: true });
        return;
      }

      try {
        audio.currentTime = targetTime;
        if (usePlayerStore.getState().isPlaying) {
          fadeIn(0.1);
        }
        syncDiscordAfterSeek();
      } catch (err) {
        console.warn('Failed to set audio.currentTime:', err);
      }
    };

    window.addEventListener('player-seek', handleSeek as EventListener);
    return () => {
      window.removeEventListener('player-seek', handleSeek as EventListener);
    };
  }, [fadeIn, getActiveAudio, syncAndroidNativeNow, syncMediaSessionPositionState]);

  const registerMediaSessionHandlers = useCallback(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    // Clear ±10s seek handlers FIRST so iOS Lock Screen / Control Center shows Prev/Next track buttons instead of ±10s
    try { ms.setActionHandler('seekforward', null); } catch {}
    try { ms.setActionHandler('seekbackward', null); } catch {}

    try {
      ms.setActionHandler('play', () => {
        assertPlaybackAudioSession();
        resumeAudioSync();
        setPlaying(true);
      });
    } catch {}
    try {
      ms.setActionHandler('pause', () => setPlaying(false));
    } catch {}
    try {
      ms.setActionHandler('previoustrack', () => {
        const now = Date.now();
        if (isAdvancingRef.current || now - lastSkipActionRef.current < 280) return;
        lastSkipActionRef.current = now;
        try { ms.playbackState = 'playing'; } catch {}
        playPrev();
      });
    } catch {}
    try {
      ms.setActionHandler('nexttrack', () => {
        const now = Date.now();
        if (isAdvancingRef.current || now - lastSkipActionRef.current < 280) return;
        lastSkipActionRef.current = now;
        isAdvancingRef.current = true;
        try { ms.playbackState = 'playing'; } catch {}
        Promise.resolve(playNext()).finally(() => {
          isAdvancingRef.current = false;
        });
      });
    } catch {}
    try {
      ms.setActionHandler('seekto', (details) => {
        if (details.seekTime !== undefined && details.seekTime !== null) {
          seek(details.seekTime);
        }
      });
    } catch {}
  }, [playNext, playPrev, resumeAudioSync, setPlaying, seek]);

  useEffect(() => {
    registerMediaSessionHandlersRef.current = registerMediaSessionHandlers;
  }, [registerMediaSessionHandlers]);

  // 9a. Media Session Metadata
  useEffect(() => {
    applyMediaSessionMetadata(currentTrack);
    if (currentTrack) {
      registerMediaSessionHandlers();
    }
  }, [currentTrack?.id, applyMediaSessionMetadata, registerMediaSessionHandlers]);

  // 9b. Media Session Action Handlers
  useEffect(() => {
    registerMediaSessionHandlers();
  }, [registerMediaSessionHandlers]);

  // 9c. MediaSession playbackState
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {}
  }, [isPlaying]);

  // 9d. MediaSession positionState (playbackRate MUST stay > 0 per W3C/WebKit spec; pause is signaled via playbackState)
  useEffect(() => {
    syncMediaSessionPositionState();
  }, [currentTrack?.id, duration, isPlaying, syncMediaSessionPositionState]);

  // 9d2. Lightweight 8-second MediaSession heartbeat on iOS/Android while playing
  // Prevents OS Lock Screen / Bluetooth AudioFocus from dropping metadata ("Nothing Playing") or yielding to Yandex Music
  useEffect(() => {
    if (!isMobileOrIOS() || !isPlaying) return;
    const heartbeat = window.setInterval(() => {
      const st = usePlayerStore.getState();
      if (!st.isPlaying || !st.currentTrack) return;
      assertPlaybackAudioSession();
      if ('mediaSession' in navigator) {
        try {
          if (navigator.mediaSession.playbackState !== 'playing') {
            navigator.mediaSession.playbackState = 'playing';
          }
          if (!navigator.mediaSession.metadata) {
            applyMediaSessionMetadata(st.currentTrack);
          }
          syncMediaSessionPositionState();
          registerMediaSessionHandlersRef.current();
        } catch {}
      }
      syncAndroidNativeNow();
    }, 8000);

    return () => window.clearInterval(heartbeat);
  }, [isPlaying, applyMediaSessionMetadata, syncAndroidNativeNow, syncMediaSessionPositionState]);

  // 9e. Native Android APK Foreground Service + Home Screen Widget Bridge (no-op on Desktop/iOS/PWA)
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    syncAndroidNativeNow();
  }, [currentTrack?.id, isPlaying, duration, likedIds, syncAndroidNativeNow]);

  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    return subscribeAndroidMediaActions((action: AndroidMediaAction) => {
      const st = usePlayerStore.getState();
      switch (action) {
        case 'play':
          assertPlaybackAudioSession();
          resumeAudioSync();
          st.setPlaying(true);
          break;
        case 'pause':
          st.setPlaying(false);
          break;
        case 'toggle':
          void st.togglePlay();
          break;
        case 'next': {
          const now = Date.now();
          if (!isAdvancingRef.current && now - lastSkipActionRef.current >= 280) {
            lastSkipActionRef.current = now;
            isAdvancingRef.current = true;
            Promise.resolve(st.playNext()).finally(() => {
              isAdvancingRef.current = false;
            });
          }
          break;
        }
        case 'prev': {
          const now = Date.now();
          if (!isAdvancingRef.current && now - lastSkipActionRef.current >= 280) {
            lastSkipActionRef.current = now;
            st.playPrev();
          }
          break;
        }
        case 'like':
          if (st.currentTrack) {
            void st.toggleLike(st.currentTrack);
          }
          break;
      }
    });
  }, [resumeAudioSync]);

  // 9f. Discord Rich Presence Sync (Desktop only)
  useEffect(() => {
    if (!isDesktopTauri()) return;
    if (!discordRpcEnabled || !discordClientId.trim() || !currentTrack) {
      api.discordRpcClear();
      return;
    }

    const audio = getActiveAudio();
    const pos = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    const dur =
      (audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration) ||
      (currentTrack.duration_ms ? currentTrack.duration_ms / 1000 : 0);

    api.discordRpcUpdate({
      clientId: discordClientId.trim(),
      title: currentTrack.title,
      artist: currentTrack.artists.join(', '),
      album: currentTrack.album_title || '',
      coverUrl: currentTrack.cover_uri ? formatCoverUrl(currentTrack.cover_uri, '400x400') : '',
      isPlaying,
      positionSec: pos,
      durationSec: dur,
    });
  }, [
    discordRpcEnabled,
    discordClientId,
    currentTrack?.id,
    isPlaying,
    duration,
    getActiveAudio,
  ]);

  // 10. Sync player state to mini window whenever metadata, controls, or wave mode change (Tauri desktop only)
  const lyricsForMini = useLyricsStore((s) => s.lyrics);
  const emitFullStateNow = useCallback(() => {
    if (!isDesktopTauri() || !miniVisibleRef.current) return;
    const isLiked = currentTrack ? likedIds.has(currentTrack.id) : false;
    const activeEl = getActiveAudio();
    const curTime = activeEl ? activeEl.currentTime : 0;
    const qStart = Math.max(0, queueIndex - 20);
    const miniQueue = queue.slice(qStart, qStart + 80);
    const stateJson = JSON.stringify({
      currentTrack,
      isPlaying,
      currentTime: curTime,
      duration,
      volume,
      isMuted,
      isLiked,
      queue: miniQueue,
      queueIndex: Math.max(0, queueIndex - qStart),
      queueOffset: qStart,
      queueTotal: queue.length,
      lyrics: lyricsForMini,
      activeLineIndex: useLyricsStore.getState().activeLineIndex,
      eqPreset: useEqualizerStore.getState().preset,
      waveMode,
      waveStationId,
      waveModeId,
    });
    invoke('cmd_emit_player_state', { stateJson }).catch(() => {});
  }, [
    currentTrack,
    isPlaying,
    duration,
    volume,
    isMuted,
    likedIds,
    queue,
    queueIndex,
    lyricsForMini,
    waveMode,
    waveStationId,
    waveModeId,
    getActiveAudio,
  ]);

  useEffect(() => {
    if (!isDesktopTauri() || !miniVisible) return;
    if (emitStateTimerRef.current) clearTimeout(emitStateTimerRef.current);
    emitStateTimerRef.current = setTimeout(() => {
      emitStateTimerRef.current = null;
      emitFullStateNow();
    }, 60);
    return () => {
      if (emitStateTimerRef.current) {
        clearTimeout(emitStateTimerRef.current);
        emitStateTimerRef.current = null;
      }
    };
  }, [emitFullStateNow, miniVisible]);

  const emitFullStateRef = useRef(emitFullStateNow);
  useEffect(() => {
    emitFullStateRef.current = emitFullStateNow;
  }, [emitFullStateNow]);

  // Listen to mini-player window visibility so IPC telemetry pauses completely when mini is hidden
  useEffect(() => {
    if (!isDesktopTauri()) return;
    let unlisten: (() => void) | null = null;
    listen<boolean>('mini-visibility', (event) => {
      const vis = Boolean(event.payload);
      miniVisibleRef.current = vis;
      setMiniVisible(vis);
      if (vis) {
        emitFullStateRef.current();
      }
    }).then((u) => {
      unlisten = u;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // 10b. Stream lightweight audio energy directly to mini window ONLY while visible
  useEffect(() => {
    if (!isDesktopTauri() || !miniVisible) return;
    if (!isPlaying) {
      emitTo('mini', 'audio-energy', {
        bass: 0,
        mid: 0,
        peak: 0,
        bars: [0, 0, 0, 0, 0, 0, 0, 0],
      }).catch(() => {});
      return;
    }

    let energyInFlight = false;
    const interval = setInterval(() => {
      if (!miniVisibleRef.current || energyInFlight) return;
      const energy = audioVisualizer.getEnergy(true);
      const freq = audioVisualizer.getFrequencyData();
      const bars: number[] = [];
      const step = Math.max(1, Math.floor(freq.length / 16));
      for (let i = 0; i < 8; i++) {
        bars.push(Math.round(((freq[i * step] || 0) / 255) * 100) / 100);
      }
      energyInFlight = true;
      emitTo('mini', 'audio-energy', {
        bass: Math.round(energy.bass * 100) / 100,
        mid: Math.round(energy.mid * 100) / 100,
        peak: Math.round(energy.peak * 100) / 100,
        bars,
      })
        .catch(() => {})
        .finally(() => {
          energyInFlight = false;
        });
    }, 125);

    return () => clearInterval(interval);
  }, [isPlaying, miniVisible]);

  // 11. Listen for actions from mini window
  useEffect(() => {
    if (!isDesktopTauri()) return;
    let unlisten: (() => void) | null = null;

    listen<{ action: string; payload: string | null }>('mini-action', (event) => {
      const { action, payload } = event.payload;
      const parsed = payload ? (() => { try { return JSON.parse(payload); } catch { return null; } })() : null;
      const player = usePlayerStore.getState();
      const lyricsStore = useLyricsStore.getState();
      const now = Date.now();
      const activeAudio = getActiveAudio();

      switch (action) {
        case 'request_state':
          if (miniVisibleRef.current) {
            emitFullStateRef.current();
            if (activeAudio) {
              invoke('cmd_emit_player_time', {
                currentTime: activeAudio.currentTime,
                activeLineIndex: lyricsStore.activeLineIndex,
              }).catch(() => {});
            }
          }
          break;
        case 'toggle_play':
          player.togglePlay();
          break;
        case 'next':
          if (now - lastSkipActionRef.current > 300) {
            lastSkipActionRef.current = now;
            player.playNext();
          }
          break;
        case 'prev':
          if (now - lastSkipActionRef.current > 300) {
            lastSkipActionRef.current = now;
            player.playPrev();
          }
          break;
        case 'like':
          if (parsed) player.toggleLike(parsed);
          break;
        case 'seek':
          if (typeof parsed === 'number') {
            player.seek(parsed);
            if (activeAudio) {
              activeAudio.currentTime = parsed;
              invoke('cmd_emit_player_time', {
                currentTime: parsed,
                activeLineIndex: lyricsStore.activeLineIndex,
              }).catch(() => {});
            }
          }
          break;
        case 'set_volume':
          if (typeof parsed === 'number') player.setVolume(parsed);
          break;
        case 'toggle_mute':
          player.toggleMute();
          break;
        case 'open_eq':
        case 'open_eq_full':
          window.dispatchEvent(new CustomEvent('open-equalizer'));
          if (action === 'open_eq_full') {
            invoke('cmd_restore_main').catch(() => {});
          }
          break;
        case 'set_eq_preset':
          if (typeof parsed === 'string') {
            useEqualizerStore.getState().setPreset(parsed as any);
          }
          break;
        case 'start_wave':
          player.startWave();
          break;
        case 'start_custom_wave':
          if (parsed && (parsed.activity || parsed.mood || parsed.character || parsed.language)) {
            player.startCustomWave(parsed);
          } else {
            player.startWave();
          }
          break;
        case 'shuffle_liked': {
          const likedQueue = Array.from(player.likedIds);
          if (likedQueue.length > 0) {
            player.startWave();
          }
          break;
        }
        case 'play_queue_index':
          if (typeof parsed === 'number') {
            const q = player.queue;
            if (q[parsed]) {
              player.playTrack(q[parsed], q, parsed);
            }
          }
          break;
        case 'move_queue_item':
          if (parsed && typeof parsed.from === 'number' && typeof parsed.to === 'number') {
            player.moveQueueItem(parsed.from, parsed.to);
          }
          break;
        case 'remove_from_queue':
          if (typeof parsed === 'number') {
            player.removeFromQueue(parsed);
          }
          break;
      }
    }).then((u) => {
      unlisten = u;
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, [getActiveAudio]);

  return (
    <>
      <audio
        ref={audioRef}
        preload="auto"
        crossOrigin="anonymous"
        playsInline
        style={{ display: 'none' }}
      />
      <audio
        ref={secondaryAudioRef}
        preload="auto"
        crossOrigin="anonymous"
        playsInline
        style={{ display: 'none' }}
      />
    </>
  );
}
