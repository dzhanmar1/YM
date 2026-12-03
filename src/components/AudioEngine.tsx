import { useEffect, useRef, useCallback } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, emit } from '@tauri-apps/api/event';
import { usePlayerStore } from '../store/playerStore';
import { useLyricsStore } from '../store/lyricsStore';
import { useEqualizerStore, EQ_FREQUENCIES } from '../store/equalizerStore';
import { useWindowStore } from '../store/windowStore';
import { formatCoverUrl, type TrackItem } from '../types';

import { audioVisualizer } from '../utils/audioVisualizer';
import { registerAudioBridge } from '../utils/audioBridge';

function isMobileOrIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod|Android/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isEqNonFlat(enabled: boolean, preAmp: number, bands: number[]): boolean {
  if (!enabled) return false;
  if (Math.abs(preAmp) > 0.05) return true;
  return bands.some((b) => Math.abs(b) > 0.05);
}

export function AudioEngine() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const fadeGainRef = useRef<GainNode | null>(null);
  const preAmpRef = useRef<GainNode | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const isGraphInitialized = useRef(false);
  const isEqChainConnected = useRef(false);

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
  const playPrev = usePlayerStore((s) => s.playPrev);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const seek = usePlayerStore((s) => s.seek);

  const eqEnabled = useEqualizerStore((s) => s.enabled);
  const preAmp = useEqualizerStore((s) => s.preAmp);
  const bands = useEqualizerStore((s) => s.bands);
  const loadSettings = useEqualizerStore((s) => s.loadSettings);
  const sceneMode = useWindowStore((s) => s.sceneMode);

  // Load saved equalizer settings on mount
  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const currentTrackRef = useRef(currentTrack);
  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);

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

    if (isTauri()) {
      const tooltipText = `${track.title} — ${track.artists.join(', ')}`;
      invoke('cmd_update_tray_tooltip', { tooltip: tooltipText }).catch(() => {});
    }
  }, []);

  const initAudioGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || isGraphInitialized.current) return;

    const eqState = useEqualizerStore.getState();
    const needsEq = isEqNonFlat(eqState.enabled, eqState.preAmp, eqState.bands);

    // On mobile/iOS, keep native <audio> playback (hardware/mediaserverd) unless user explicitly enables non-flat EQ.
    // This completely eliminates Web Audio DSP throttling/stutters in iOS Low Power Mode.
    if (isMobileOrIOS() && !needsEq) {
      return;
    }

    try {
      const AudioContextClass =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;

      const ctx = new AudioContextClass({ latencyHint: 'playback' });
      audioCtxRef.current = ctx;

      const source = ctx.createMediaElementSource(audio);
      sourceRef.current = source;

      const fadeGainNode = ctx.createGain();
      fadeGainNode.gain.setValueAtTime(1.0, ctx.currentTime);
      fadeGainRef.current = fadeGainNode;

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
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.8;
      analyserRef.current = analyser;
      audioVisualizer.init(analyser);

      // Prepare internal EQ chain: preAmp -> filter[0..9] -> analyser
      let lastNode: AudioNode = preAmpNode;
      for (const f of filters) {
        lastNode.connect(f);
        lastNode = f;
      }
      lastNode.connect(analyser);
      analyser.connect(ctx.destination);

      source.connect(fadeGainNode);
      if (needsEq) {
        fadeGainNode.connect(preAmpNode);
        isEqChainConnected.current = true;
      } else {
        fadeGainNode.connect(analyser);
        isEqChainConnected.current = false;
      }

      isGraphInitialized.current = true;
    } catch (err) {
      console.warn('Web Audio API audio graph initialization failed:', err);
    }
  }, []);

  // 1. Initialize audio element, AudioBridge and lazy Web Audio listeners
  useEffect(() => {
    let audio = audioRef.current;
    if (!audio) {
      audio = new Audio();
      audioRef.current = audio;
    }
    audio.preload = 'auto';
    audio.crossOrigin = 'anonymous';
    audio.setAttribute('playsinline', 'true');
    audio.setAttribute('webkit-playsinline', 'true');

    // On modern iOS 16.4+ and WebKit, signal system that audio is a media player
    // to preserve background playback and lockscreen controls
    if ('audioSession' in navigator) {
      try {
        (navigator as any).audioSession.type = 'playback';
      } catch {}
    }

    registerAudioBridge({
      playUrlSync: (url: string) => {
        const el = audioRef.current;
        if (!el) return;
        try {
          isSwitchingTrackRef.current = true;
          if (switchTimerRef.current) clearTimeout(switchTimerRef.current);
          switchTimerRef.current = setTimeout(() => {
            isSwitchingTrackRef.current = false;
            switchTimerRef.current = null;
          }, 350);
          const resolved = new URL(url, window.location.href).href;
          if (el.src !== resolved) {
            el.src = url;
          }
          if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
            audioCtxRef.current.resume().catch(() => {});
          }
          const p = el.play();
          playPromiseRef.current = p;
          p.catch(() => {});
        } catch {}
      },
      supportsAirPlay: () => {
        const el = audioRef.current as any;
        return Boolean(el && typeof el.webkitShowPlaybackTargetPicker === 'function');
      },
      triggerAirPlayPicker: () => {
        const el = audioRef.current as any;
        if (el && typeof el.webkitShowPlaybackTargetPicker === 'function') {
          try {
            el.webkitShowPlaybackTargetPicker();
          } catch {}
        }
      },
    });

    // Initialize Web Audio graph on first user interaction (on Desktop) or when EQ needs it
    const handleUserInteraction = () => {
      initAudioGraph();
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      window.removeEventListener('click', handleUserInteraction);
      window.removeEventListener('keydown', handleUserInteraction);
      window.removeEventListener('touchstart', handleUserInteraction);
      window.removeEventListener('touchend', handleUserInteraction);
    };

    window.addEventListener('click', handleUserInteraction);
    window.addEventListener('keydown', handleUserInteraction);
    window.addEventListener('touchstart', handleUserInteraction, { passive: true });
    window.addEventListener('touchend', handleUserInteraction, { passive: true });

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended' && usePlayerStore.getState().isPlaying) {
          audioCtxRef.current.resume().catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      registerAudioBridge({ playUrlSync: null, supportsAirPlay: null, triggerAirPlayPicker: null });
      window.removeEventListener('click', handleUserInteraction);
      window.removeEventListener('keydown', handleUserInteraction);
      window.removeEventListener('touchstart', handleUserInteraction);
      window.removeEventListener('touchend', handleUserInteraction);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (switchTimerRef.current) clearTimeout(switchTimerRef.current);
      if (emitStateTimerRef.current) clearTimeout(emitStateTimerRef.current);
      audio.pause();
      audio.src = '';
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [initAudioGraph]);

  // 2. Synchronize Equalizer Filter Gains, Pre-Amp & Dynamic Bypass
  useEffect(() => {
    const needsEq = isEqNonFlat(eqEnabled, preAmp, bands);
    if (needsEq && !isGraphInitialized.current) {
      initAudioGraph();
    }

    const ctx = audioCtxRef.current;
    const fadeGainNode = fadeGainRef.current;
    const preAmpNode = preAmpRef.current;
    const analyser = analyserRef.current;
    if (!ctx || !isGraphInitialized.current || !fadeGainNode || !preAmpNode || !analyser) return;

    if (ctx.state === 'suspended' && usePlayerStore.getState().isPlaying) {
      ctx.resume().catch(() => {});
    }

    // Dynamically bypass 10-band BiquadFilterNode chain when EQ is off or flat
    if (needsEq && !isEqChainConnected.current) {
      try {
        fadeGainNode.disconnect(analyser);
      } catch {}
      try {
        fadeGainNode.connect(preAmpNode);
        isEqChainConnected.current = true;
      } catch {}
    } else if (!needsEq && isEqChainConnected.current) {
      try {
        fadeGainNode.disconnect(preAmpNode);
      } catch {}
      try {
        fadeGainNode.connect(analyser);
        isEqChainConnected.current = false;
      } catch {}
    }

    const gainVal = eqEnabled ? Math.pow(10, preAmp / 20) : 1.0;
    preAmpNode.gain.setTargetAtTime(gainVal, ctx.currentTime, 0.05);

    const filters = filtersRef.current;
    filters.forEach((filter, idx) => {
      const gain = eqEnabled && bands[idx] !== undefined ? bands[idx] : 0;
      filter.gain.setTargetAtTime(gain, ctx.currentTime, 0.05);
    });
  }, [eqEnabled, preAmp, bands, initAudioGraph]);

  // 3. Scene Modes Handling (Concentration / Workout / Relax)
  useEffect(() => {
    if (sceneMode === 'concentration') {
      // Smooth fade to low volume (0.25)
      setVolume(0.25);
    } else if (sceneMode === 'workout') {
      setVolume(0.85);
    } else if (sceneMode === 'relax') {
      setVolume(0.45);
    }
  }, [sceneMode, setVolume]);

  const playPromiseRef = useRef<Promise<void> | null>(null);
  const isSwitchingTrackRef = useRef(false);
  const switchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emitStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 4. Stream URL changed
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (streamUrl) {
      isSwitchingTrackRef.current = true;

      let resolvedTarget = streamUrl;
      try {
        resolvedTarget = new URL(streamUrl, window.location.href).href;
      } catch {}

      const alreadySet = audio.src === resolvedTarget;

      if (!alreadySet) {
        // Smooth fade out old audio before swapping stream source (Desktop Web Audio)
        if (usePlayerStore.getState().isPlaying && audio.currentTime > 0) {
          fadeOut(0.1);
        }
        // Assign source immediately without audio.load() or audio.src = ''
        audio.src = streamUrl;
      }

      if (usePlayerStore.getState().isPlaying && (!alreadySet || audio.paused)) {
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
          audioCtxRef.current.resume().catch(() => {});
        }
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

      const finishTimer = setTimeout(() => {
        isSwitchingTrackRef.current = false;
      }, 300);

      return () => {
        clearTimeout(finishTimer);
      };
    } else if (audio.src) {
      // Never assign audio.src = '' on pause/clear so iOS retains audio session
      audio.pause();
    }
  }, [streamUrl, fadeOut, fadeIn]);

  // 5. Play / Pause state synchronization
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audio.src || isSwitchingTrackRef.current) return;

    if (isPlaying) {
      const startPlayback = async () => {
        try {
          if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
            await audioCtxRef.current.resume();
          }
        } catch (e) {
          console.warn('Could not resume audioContext:', e);
        }

        if (audio.paused) {
          try {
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
    }
  }, [isPlaying, setPlaying, fadeIn, fadeOut]);

  // 6. Volume & Mute synchronization
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = isMuted ? 0 : volume;
  }, [volume, isMuted]);

  const lastTimeEmitRef = useRef(0);

  // 7. Audio event listeners
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
      if (audio.buffered.length > 0) {
        setBufferedTime(audio.buffered.end(audio.buffered.length - 1));
      }

      // Throttled lightweight time update to mini window (Desktop Tauri only!)
      if (isTauri()) {
        const now = performance.now();
        if (now - lastTimeEmitRef.current >= 250) {
          lastTimeEmitRef.current = now;
          invoke('cmd_emit_player_time', {
            currentTime: audio.currentTime,
            activeLineIndex: useLyricsStore.getState().activeLineIndex,
          }).catch(() => {});
        }
      }
    };

    const handleDurationChange = () => setDuration(audio.duration || 0);
    const handleEnded = () => {
      if (isSwitchingTrackRef.current) return;
      if (!audio || audio.currentTime < 2) return;
      playNext();
    };
    const handleError = (e: Event) => {
      console.warn('Audio playback error on track:', e);
      if (!isSwitchingTrackRef.current) {
        const now = performance.now();
        if (now - lastSkipActionRef.current > 800) {
          lastSkipActionRef.current = now;
          console.info('Auto-skipping unavailable track to next in queue...');
          playNext();
        } else {
          setPlaying(false);
        }
      }
    };
    const handleWaiting = () => setIsLoading(true);
    const handleCanPlay = () => setIsLoading(false);
    const handlePlay = () => {
      if (!isSwitchingTrackRef.current) {
        setPlaying(true);
      }
    };
    const handlePlaying = () => {
      setIsLoading(false);
      if (!isSwitchingTrackRef.current) {
        setPlaying(true);
      }
      fadeIn(0.25);
      // Re-assert on iOS Safari when audio starts so NowPlaying lock screen receives artwork
      if (currentTrackRef.current) {
        applyMediaSessionMetadata(currentTrackRef.current);
      }
    };
    const handlePause = () => {
      if (!isSwitchingTrackRef.current && !audio.seeking && audio.currentTime < (audio.duration || 1)) {
        setPlaying(false);
      }
    };
    const handleSeeking = () => setIsLoading(true);
    const handleSeeked = () => setIsLoading(false);
    const handleLoadStart = () => setIsLoading(true);

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('durationchange', handleDurationChange);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('error', handleError);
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
      audio.removeEventListener('durationchange', handleDurationChange);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('error', handleError);
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('waiting', handleWaiting);
      audio.removeEventListener('canplay', handleCanPlay);
      audio.removeEventListener('playing', handlePlaying);
      audio.removeEventListener('seeking', handleSeeking);
      audio.removeEventListener('seeked', handleSeeked);
      audio.removeEventListener('loadstart', handleLoadStart);
    };
  }, [playNext, setCurrentTime, setDuration, setBufferedTime, setPlaying, setIsLoading]);

  // 8. External Seek synchronization
  useEffect(() => {
    const handleSeek = (e: Event) => {
      const customEvent = e as CustomEvent<number>;
      const targetTime = customEvent.detail;
      const audio = audioRef.current;
      if (!audio || typeof targetTime !== 'number' || !isFinite(targetTime) || targetTime < 0) return;

      if (audio.readyState === 0) {
        const onLoaded = () => {
          try {
            audio.currentTime = targetTime;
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
      } catch (err) {
        console.warn('Failed to set audio.currentTime:', err);
      }
    };

    window.addEventListener('player-seek', handleSeek as EventListener);
    return () => {
      window.removeEventListener('player-seek', handleSeek as EventListener);
    };
  }, [fadeIn]);

  // 9a. Media Session Metadata — ONLY updates when track changes (eliminates cover flickering/blinking!)
  useEffect(() => {
    applyMediaSessionMetadata(currentTrack);
  }, [currentTrack?.id, applyMediaSessionMetadata]);

  // 9b. Media Session Action Handlers
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    navigator.mediaSession.setActionHandler('play', () => setPlaying(true));
    navigator.mediaSession.setActionHandler('pause', () => setPlaying(false));
    navigator.mediaSession.setActionHandler('nexttrack', () => playNext());
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());

    try {
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (details.seekTime !== undefined && details.seekTime !== null) {
          seek(details.seekTime);
        }
      });
      // Explicitly disable seekforward and seekbackward so iOS WebKit displays Previous / Next track buttons!
      navigator.mediaSession.setActionHandler('seekforward', null);
      navigator.mediaSession.setActionHandler('seekbackward', null);
    } catch {}
  }, [playNext, playPrev, setPlaying, seek]);

  // 9c. Sync MediaSession playbackState with player state (vital for Android OS background audio service)
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
  }, [isPlaying]);

  // 9d. Sync MediaSession position state for lockscreen scrubber (only on track change, duration change, or play/pause)
  useEffect(() => {
    if (!('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) return;
    const audio = audioRef.current;
    const cur = audio ? audio.currentTime : usePlayerStore.getState().currentTime;
    const dur = audio ? audio.duration : duration;

    if (dur > 0 && Number.isFinite(dur) && Number.isFinite(cur) && cur >= 0 && cur <= dur) {
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: isPlaying ? 1.0 : 0.0,
          position: cur,
        });
      } catch {}
    }
  }, [currentTrack?.id, duration, isPlaying]);

  // Ref for throttling rapid next/prev triggers
  const lastSkipActionRef = useRef<number>(0);

  // 10. Sync player state to mini window whenever metadata, controls, or wave mode change (Tauri desktop only)
  const lyricsForMini = useLyricsStore((s) => s.lyrics);
  const emitFullStateNow = useCallback(() => {
    if (!isTauri()) return;
    const isLiked = currentTrack ? likedIds.has(currentTrack.id) : false;
    const curTime = audioRef.current ? audioRef.current.currentTime : 0;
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
  }, [currentTrack, isPlaying, duration, volume, isMuted, likedIds, queue, queueIndex, lyricsForMini, waveMode, waveStationId, waveModeId]);

  useEffect(() => {
    if (!isTauri()) return;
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
  }, [emitFullStateNow]);

  const emitFullStateRef = useRef(emitFullStateNow);
  useEffect(() => {
    emitFullStateRef.current = emitFullStateNow;
  }, [emitFullStateNow]);

  // 10b. Stream lightweight audio energy to mini player window for reactive background visualizer
  useEffect(() => {
    if (!isTauri()) return;
    if (!isPlaying) {
      // Send zero-energy state so mini visualizer gracefully settles
      emit('audio-energy', {
        bass: 0,
        mid: 0,
        peak: 0,
        bars: [0, 0, 0, 0, 0, 0, 0, 0],
      }).catch(() => {});
      return;
    }

    const interval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      const energy = audioVisualizer.getEnergy(true);
      const freq = audioVisualizer.getFrequencyData();
      const bars: number[] = [];
      const step = Math.max(1, Math.floor(freq.length / 16));
      for (let i = 0; i < 8; i++) {
        bars.push(Math.round(((freq[i * step] || 0) / 255) * 100) / 100);
      }
      emit('audio-energy', {
        bass: Math.round(energy.bass * 100) / 100,
        mid: Math.round(energy.mid * 100) / 100,
        peak: Math.round(energy.peak * 100) / 100,
        bars,
      }).catch(() => {});
    }, 45); // ~22 FPS

    return () => clearInterval(interval);
  }, [isPlaying]);

  // 11. Listen for actions from mini window (mounted once, desktop only)
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;

    listen<{ action: string; payload: string | null }>('mini-action', (event) => {
      const { action, payload } = event.payload;
      const parsed = payload ? (() => { try { return JSON.parse(payload); } catch { return null; } })() : null;
      const player = usePlayerStore.getState();
      const lyricsStore = useLyricsStore.getState();
      const now = Date.now();

      switch (action) {
        case 'request_state':
          emitFullStateRef.current();
          if (audioRef.current) {
            invoke('cmd_emit_player_time', {
              currentTime: audioRef.current.currentTime,
              activeLineIndex: lyricsStore.activeLineIndex,
            }).catch(() => {});
          }
          break;
        case 'toggle_play': {
          player.togglePlay();
          break;
        }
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
            if (audioRef.current) {
              audioRef.current.currentTime = parsed;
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
          // parsed IS already the options object (activity/mood/character/language)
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
    }).then((u) => { unlisten = u; });

    return () => { if (unlisten) unlisten(); };
  }, []);

  return (
    <audio
      ref={audioRef}
      preload="auto"
      crossOrigin="anonymous"
      playsInline
      style={{ display: 'none' }}
    />
  );
}
