import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { isTauri, invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Heart,
  Disc,
  Minimize2,
  Maximize2,
  ExternalLink,
  ListMusic,
  Mic2,
  Radio,
  Volume2,
  VolumeX,
  Loader2,
  X,
} from 'lucide-react';
import { formatCoverUrl, formatDuration } from '../types';
import type { EqualizerPreset } from '../types';
import { usePlayerStore } from '../store/playerStore';
import { useLyricsStore } from '../store/lyricsStore';
import { useEqualizerStore } from '../store/equalizerStore';
import { useWindowStore } from '../store/windowStore';
import { useCensorStore } from '../store/censorStore';
import { audioVisualizer } from '../utils/audioVisualizer';
import { getCurrentPalette, subscribeAccentColor } from '../utils/colorExtractor';
import { MiniLyricsPanel } from './mini/MiniLyricsPanel';
import { MiniQueuePanel } from './mini/MiniQueuePanel';
import { MiniWavePanel } from './mini/MiniWavePanel';
import '../styles/mini.css';

type MiniBaseMode = 'pill' | 'card';
type MiniDrawerTab = 'lyrics' | 'queue' | 'wave' | null;

const MODE_STORAGE_KEY = 'ym_mini_mode';

function readSavedMode(): MiniBaseMode {
  if (typeof window === 'undefined') return 'card';
  try {
    return localStorage.getItem(MODE_STORAGE_KEY) === 'pill' ? 'pill' : 'card';
  } catch {
    return 'card';
  }
}

function getTargetDims(mode: MiniBaseMode, drawer: MiniDrawerTab): { width: number; height: number } {
  if (mode === 'pill') return { width: 352, height: 58 };
  if (drawer !== null) return { width: 408, height: 436 };
  return { width: 408, height: 164 };
}

function getWaveBadgeLabel(waveMode: boolean, waveModeId: string): string | null {
  if (!waveMode) return null;
  const cur = waveModeId || '';
  if (cur.startsWith('activity:')) {
    const id = cur.replace('activity:', '');
    const map: Record<string, string> = {
      work: 'Фокус',
      'work-background': 'Фокус',
      sport: 'Спорт',
      workout: 'Спорт',
      road: 'Драйв',
      driving: 'Драйв',
      wakeup: 'Утро',
      'wake-up': 'Утро',
      sleep: 'Сон',
      'fall-asleep': 'Сон',
    };
    return `Волна · ${map[id] || id}`;
  }
  if (cur.includes('mood:') || cur.includes('character:')) {
    const labels: string[] = [];
    for (const part of cur.split('+')) {
      if (part.startsWith('mood:')) {
        const map: Record<string, string> = {
          active: 'Бодрое',
          fun: 'Радостное',
          calm: 'Спокойное',
          sad: 'Грустное',
        };
        const k = part.replace('mood:', '');
        labels.push(map[k] || k);
      } else if (part.startsWith('character:')) {
        const map: Record<string, string> = {
          favorite: 'Любимое',
          discover: 'Незнакомое',
          popular: 'Популярное',
        };
        const k = part.replace('character:', '');
        labels.push(map[k] || k);
      }
    }
    if (labels.length > 0) return `Волна · ${labels.join(' + ')}`;
  }
  return 'Моя волна';
}

export function MiniPlayerView() {
  // Direct Zustand store subscriptions — 0ms updates, zero IPC serialization overhead
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const duration = usePlayerStore((s) => s.duration);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const volume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const likedIds = usePlayerStore((s) => s.likedIds);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const waveMode = usePlayerStore((s) => s.waveMode);
  const waveStationId = usePlayerStore((s) => s.waveStationId);
  const waveModeId = usePlayerStore((s) => s.waveModeId);
  const currentTrackCensor = usePlayerStore((s) => s.currentTrackCensor);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrev = usePlayerStore((s) => s.playPrev);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const seek = usePlayerStore((s) => s.seek);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const moveQueueItem = usePlayerStore((s) => s.moveQueueItem);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const startWave = usePlayerStore((s) => s.startWave);
  const startCustomWave = usePlayerStore((s) => s.startCustomWave);
  const toggleCurrentTrackCensor = usePlayerStore((s) => s.toggleCurrentTrackCensor);

  const lyrics = useLyricsStore((s) => s.lyrics);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);
  const eqPreset = useEqualizerStore((s) => s.preset);
  const setDesktopMiniMode = useWindowStore((s) => s.setDesktopMiniMode);

  // Subscribe to FckCensor store changes so * badge stays accurate even if DB loads after track pause
  const censorEnabled = useCensorStore((s) => s.enabled);
  const censorDbLoaded = useCensorStore((s) => s.dbLoaded);
  const censorBypassMap = useCensorStore((s) => s.bypassTrackIds);

  const [baseMode, setBaseMode] = useState<MiniBaseMode>(readSavedMode);
  const [activeDrawer, setActiveDrawer] = useState<MiniDrawerTab>(null);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);

  const baseModeRef = useRef<MiniBaseMode>(baseMode);
  baseModeRef.current = baseMode;
  const activeDrawerRef = useRef<MiniDrawerTab>(activeDrawer);
  activeDrawerRef.current = activeDrawer;
  const layoutSeqRef = useRef(0);
  const lastSkipRef = useRef(0);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);
  const scrubRatioRef = useRef<number | null>(null);

  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dynamicRgbRef = useRef(getCurrentPalette().rgb);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  // Keep canvas aura color synchronized with cover palette in 0ms
  useEffect(() => {
    dynamicRgbRef.current = getCurrentPalette().rgb;
    return subscribeAccentColor((palette) => {
      dynamicRgbRef.current = palette.rgb;
    });
  }, []);

  // Reset active scrub drag cleanly if track switches mid-scrub
  useEffect(() => {
    isScrubbingRef.current = false;
    scrubRatioRef.current = null;
    setScrubRatio(null);
  }, [currentTrack?.id]);

  // Resize helper (bottom-right anchored inside current monitor work area)
  const resizeWindow = useCallback(async (mode: MiniBaseMode, drawer: MiniDrawerTab) => {
    if (!isTauri()) return;
    const { width, height } = getTargetDims(mode, drawer);
    try {
      await invoke('cmd_resize_mini_anchored', { width, height });
    } catch {
      await invoke('cmd_resize_mini', { width, height }).catch(() => {});
    }
  }, []);

  // If opened from tray menu at default card size while saved preference is pill, snap cleanly once
  useEffect(() => {
    if (!isTauri()) return;
    if (baseModeRef.current === 'pill' && (window.innerHeight > 80 || window.innerWidth > 380)) {
      resizeWindow('pill', null);
    }
  }, [resizeWindow]);

  const applyLayout = useCallback(
    async (nextMode: MiniBaseMode, nextDrawer: MiniDrawerTab) => {
      const seq = ++layoutSeqRef.current;
      const prevDims = getTargetDims(baseModeRef.current, activeDrawerRef.current);
      const nextDims = getTargetDims(nextMode, nextDrawer);

      try {
        localStorage.setItem(MODE_STORAGE_KEY, nextMode);
      } catch {}

      if (prevDims.width === nextDims.width && prevDims.height === nextDims.height) {
        setBaseMode(nextMode);
        setActiveDrawer(nextDrawer);
        return;
      }

      const isGrowing = nextDims.height > prevDims.height || nextDims.width > prevDims.width;
      if (isGrowing) {
        await resizeWindow(nextMode, nextDrawer);
        requestAnimationFrame(() => {
          if (layoutSeqRef.current !== seq) return;
          setBaseMode(nextMode);
          setActiveDrawer(nextDrawer);
        });
      } else {
        setBaseMode(nextMode);
        setActiveDrawer(nextDrawer);
        requestAnimationFrame(() => {
          if (layoutSeqRef.current !== seq) return;
          resizeWindow(nextMode, nextDrawer);
        });
      }
    },
    [resizeWindow],
  );

  const handleExpandToMain = useCallback(async () => {
    if (!isTauri()) {
      setDesktopMiniMode(false);
      return;
    }
    try {
      // Rust restores full window size FIRST, then emits 'mini-mode-changed': false -> zero mobile-layout flash!
      await invoke('cmd_hide_mini_player');
    } catch (e) {
      console.warn('cmd_hide_mini_player error:', e);
      setDesktopMiniMode(false);
    }
  }, [setDesktopMiniMode]);

  // Escape closes open drawer first, or restores full window if already compact
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (activeDrawerRef.current !== null) {
        applyLayout('card', null);
      } else {
        handleExpandToMain();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [applyLayout, handleExpandToMain]);

  // Drag window by background (skip double-click detail >= 2 so double-click header works reliably on Windows!)
  const handleDragMouseDown = useCallback((e: React.MouseEvent) => {
    if (!isTauri() || e.button !== 0 || e.detail >= 2) return;
    const target = e.target as HTMLElement;
    if (target.closest('.mp-nodrag, button, input, a, [role="button"]')) return;
    getCurrentWindow().startDragging().catch(() => {});
  }, []);

  const handleHeaderDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.mp-nodrag, button, input, a, [role="button"]')) return;
      handleExpandToMain();
    },
    [handleExpandToMain],
  );

  const handleToggleDrawer = useCallback(
    (tab: Exclude<MiniDrawerTab, null>) => {
      const next = activeDrawerRef.current === tab ? null : tab;
      applyLayout('card', next);
    },
    [applyLayout],
  );

  const handleSafePrev = useCallback(() => {
    const now = performance.now();
    if (now - lastSkipRef.current < 260) return;
    lastSkipRef.current = now;
    playPrev();
  }, [playPrev]);

  const handleSafeNext = useCallback(() => {
    const now = performance.now();
    if (now - lastSkipRef.current < 260) return;
    lastSkipRef.current = now;
    playNext();
  }, [playNext]);

  // Direct in-memory panel action handler (zero IPC) for MiniLyricsPanel, MiniQueuePanel, MiniWavePanel
  const handlePanelAction = useCallback(
    (action: string, payload?: unknown) => {
      switch (action) {
        case 'seek':
          if (typeof payload === 'number' && Number.isFinite(payload)) {
            seek(payload);
          }
          break;
        case 'play_queue_index':
          if (typeof payload === 'number') {
            const q = usePlayerStore.getState().queue;
            if (q[payload]) {
              playTrack(q[payload], q, payload);
            }
          }
          break;
        case 'move_queue_item': {
          const p = payload as { from?: number; to?: number } | null;
          if (p && typeof p.from === 'number' && typeof p.to === 'number') {
            moveQueueItem(p.from, p.to);
          }
          break;
        }
        case 'remove_from_queue':
          if (typeof payload === 'number') {
            removeFromQueue(payload);
          }
          break;
        case 'start_wave':
          startWave();
          break;
        case 'start_custom_wave': {
          const opts = payload as { activity?: string; mood?: string; character?: string; language?: string } | null;
          if (opts && (opts.activity || opts.mood || opts.character || opts.language)) {
            startCustomWave(opts);
          } else {
            startWave();
          }
          break;
        }
        case 'set_eq_preset':
          if (typeof payload === 'string') {
            useEqualizerStore.getState().setPreset(payload as EqualizerPreset);
          }
          break;
        case 'open_eq_full':
          useEqualizerStore.getState().setModalOpen(true);
          handleExpandToMain();
          break;
      }
    },
    [seek, playTrack, moveQueueItem, removeFromQueue, startWave, startCustomWave, handleExpandToMain],
  );

  // Smooth pointer-captured scrubber (zero flicker, supports click & drag)
  const calcScrubRatio = useCallback((clientX: number): number => {
    const el = scrubberRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  const handleScrubberPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || !duration || duration <= 0) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
      isScrubbingRef.current = true;
      const ratio = calcScrubRatio(e.clientX);
      scrubRatioRef.current = ratio;
      setScrubRatio(ratio);
    },
    [duration, calcScrubRatio],
  );

  const handleScrubberPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isScrubbingRef.current) return;
      const ratio = calcScrubRatio(e.clientX);
      scrubRatioRef.current = ratio;
      setScrubRatio(ratio);
    },
    [calcScrubRatio],
  );

  const finishScrub = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
      if (!isScrubbingRef.current) return;
      isScrubbingRef.current = false;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {}
      const finalRatio = scrubRatioRef.current;
      scrubRatioRef.current = null;
      setScrubRatio(null);
      if (commit && finalRatio !== null && duration > 0) {
        seek(finalRatio * duration);
      }
    },
    [duration, seek],
  );

  // Direct Web Audio reactive aura + waveform canvas (zero IPC; sleeps completely when paused & decayed)
  useEffect(() => {
    const canvas = bgCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let disposed = false;
    let smoothBass = 0;
    const smoothBars = new Float32Array(8);
    let cachedW = canvas.clientWidth || 408;
    let cachedH = canvas.clientHeight || 164;

    const syncCanvasSize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        cachedW = rect.width;
        cachedH = rect.height;
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.floor(cachedW * dpr);
      const targetH = Math.floor(cachedH * dpr);
      if (targetW > 0 && targetH > 0 && (canvas.width !== targetW || canvas.height !== targetH)) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    syncCanvasSize();
    const ro = new ResizeObserver(syncCanvasSize);
    ro.observe(canvas);

    const renderBg = () => {
      if (disposed) return;
      const w = cachedW;
      const h = cachedH;
      ctx.clearRect(0, 0, w, h);

      const playing = isPlayingRef.current;
      let targetBass = 0;
      const targetBars = [0, 0, 0, 0, 0, 0, 0, 0];

      if (playing) {
        const energy = audioVisualizer.getEnergy(true);
        targetBass = energy.bass;
        const freq = audioVisualizer.getFrequencyData();
        if (freq.length >= 16) {
          const step = Math.max(1, Math.floor(freq.length / 16));
          for (let i = 0; i < 8; i++) {
            targetBars[i] = (freq[i * step] || 0) / 255;
          }
        } else {
          // Graceful fallback when analyser has not started yet
          const t = performance.now() * 0.0028;
          for (let i = 0; i < 8; i++) {
            const base = i < 3 ? energy.bass : i < 6 ? energy.mid : energy.treble;
            targetBars[i] = Math.min(1, Math.max(0, base * (0.75 + 0.25 * Math.sin(t + i * 0.9))));
          }
        }
      }

      smoothBass += (targetBass - smoothBass) * 0.18;
      let maxBar = 0;
      for (let i = 0; i < 8; i++) {
        smoothBars[i] += (targetBars[i] - smoothBars[i]) * 0.22;
        if (smoothBars[i] > maxBar) maxBar = smoothBars[i];
      }

      const hasEnergy = smoothBass > 0.004 || maxBar > 0.004;
      if (hasEnergy) {
        const rgb = dynamicRgbRef.current;
        const auraGrad = ctx.createRadialGradient(w * 0.2, h * 0.32, 8, w * 0.28, h * 0.38, w * 0.85);
        auraGrad.addColorStop(0, `rgba(${rgb}, ${Math.min(0.18, smoothBass * 0.2)})`);
        auraGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = auraGrad;
        ctx.fillRect(0, 0, w, h);

        ctx.beginPath();
        const pts = 32;
        const tWave = performance.now() * 0.0032;
        ctx.moveTo(0, h);
        for (let i = 0; i <= pts; i++) {
          const x = (i / pts) * w;
          const barIdx = Math.min(7, Math.floor((i / pts) * 8));
          const val = smoothBars[barIdx] || 0;
          const wave = Math.sin(i * 0.42 + tWave) * (2.2 + smoothBass * 3.2);
          const y = h - (val * (h * 0.34) + wave + 2);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineTo(w, h);
        ctx.closePath();

        const waveGrad = ctx.createLinearGradient(0, h * 0.5, 0, h);
        waveGrad.addColorStop(0, `rgba(${rgb}, ${Math.min(0.18, 0.04 + smoothBass * 0.16)})`);
        waveGrad.addColorStop(1, 'rgba(255, 255, 255, 0.01)');
        ctx.fillStyle = waveGrad;
        ctx.fill();
      }

      if (playing || hasEnergy) {
        animId = requestAnimationFrame(renderBg);
      }
    };

    animId = requestAnimationFrame(renderBg);
    return () => {
      disposed = true;
      ro.disconnect();
      if (animId) cancelAnimationFrame(animId);
    };
  }, [isPlaying, baseMode, activeDrawer]);

  // Derived FckCensor status for current track
  const censorInfo = useMemo(() => {
    if (currentTrackCensor) return currentTrackCensor;
    if (!currentTrack) return null;
    const res = useCensorStore.getState().resolveTrackOverride(currentTrack);
    if (!res.entry?.audioUrl) return null;
    return {
      active: res.active,
      bypassed: res.bypassed,
      reason: res.entry.reason,
      hasReplacement: true,
    };
  }, [currentTrack, currentTrackCensor, censorEnabled, censorDbLoaded, censorBypassMap]);

  const censorActive = Boolean(censorInfo?.active);
  const censorHasReplacement = Boolean(censorInfo?.hasReplacement);
  const censorTooltip =
    censorInfo?.reason === 'restored'
      ? 'Восстановлен удалённый трек (FckCensor)'
      : 'Убраны запикивания (FckCensor)';

  // Windowed queue slice so large playlists stay instant inside drawer
  const { miniQueue, miniQueueIndex, miniQueueOffset } = useMemo(() => {
    const start = Math.max(0, queueIndex - 20);
    return {
      miniQueue: queue.slice(start, start + 80),
      miniQueueIndex: Math.max(0, queueIndex - start),
      miniQueueOffset: start,
    };
  }, [queue, queueIndex]);

  const isLiked = currentTrack ? likedIds.has(currentTrack.id) : false;
  const coverUrl = currentTrack?.cover_uri ? formatCoverUrl(currentTrack.cover_uri, '200x200') : null;
  const microCoverUrl = currentTrack?.cover_uri ? formatCoverUrl(currentTrack.cover_uri, '100x100') : null;
  const titleDisplay = currentTrack?.title || 'YM';
  const artistDisplay = currentTrack?.artists?.join(', ') || 'Ничего не играет';
  const waveBadge = getWaveBadgeLabel(waveMode, waveModeId);

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const liveRatio = safeDuration > 0 ? Math.max(0, Math.min(1, currentTime / safeDuration)) : 0;
  const displayedRatio = scrubRatio !== null ? scrubRatio : liveRatio;
  const displayedTimeSec = scrubRatio !== null ? scrubRatio * safeDuration : currentTime;

  return (
    <div className="mp-root w-screen h-screen bg-[#0d1018] overflow-hidden">
      <div
        className={`mp-shell ${baseMode === 'pill' ? 'mp-pill-shell' : ''} ${
          isPlaying ? 'mp-pulse-active' : ''
        } mp-drag`}
        onMouseDown={handleDragMouseDown}
      >
        <canvas
          ref={bgCanvasRef}
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
            zIndex: 0,
          }}
        />

        {/* ─── MODE 1: PILL (352 x 58) ─────────────────────────────────────── */}
        {baseMode === 'pill' ? (
          <div className="mp-pill-inner" onDoubleClick={handleHeaderDoubleClick}>
            <button
              type="button"
              className="mp-pill-cover mp-nodrag"
              onClick={() => applyLayout('card', null)}
              title="Развернуть вид карточки"
              aria-label="Развернуть вид карточки"
            >
              {microCoverUrl ? (
                <img src={microCoverUrl} alt={titleDisplay} decoding="async" />
              ) : (
                <Disc size={16} style={{ color: 'var(--text-muted)' }} />
              )}
            </button>

            <div
              className="mp-pill-meta"
              title={`${titleDisplay}${censorActive ? ' *' : ''} — ${artistDisplay} (двойной клик: полное окно)`}
            >
              <div className="mp-pill-title-row">
                <div className="mp-pill-title">{titleDisplay}</div>
                {censorActive && (
                  <span className="mp-censor-star" title={censorTooltip} aria-label={censorTooltip}>
                    *
                  </span>
                )}
              </div>
              <div className="mp-pill-artist">
                {isPlaying && (
                  <span className="mp-live-eq playing" style={{ height: 9 }}>
                    <span className="mp-live-eq-bar bar-1" style={{ height: 9 }} />
                    <span className="mp-live-eq-bar bar-2" style={{ height: 9 }} />
                    <span className="mp-live-eq-bar bar-3" style={{ height: 9 }} />
                  </span>
                )}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {artistDisplay}
                </span>
              </div>
            </div>

            <div className="mp-pill-controls mp-nodrag">
              <button
                type="button"
                className="mp-ctrl-btn"
                onClick={handleSafePrev}
                title="Предыдущий"
                aria-label="Предыдущий трек"
              >
                <SkipBack size={13} fill="currentColor" />
              </button>
              <button
                type="button"
                className="mp-play-btn pill-sm"
                onClick={() => togglePlay()}
                title={isLoading ? 'Буферизация...' : isPlaying ? 'Пауза' : 'Воспроизвести'}
                aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
              >
                {isLoading ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : isPlaying ? (
                  <Pause size={13} fill="currentColor" />
                ) : (
                  <Play size={13} fill="currentColor" style={{ marginLeft: 1 }} />
                )}
              </button>
              <button
                type="button"
                className="mp-ctrl-btn"
                onClick={handleSafeNext}
                title="Следующий"
                aria-label="Следующий трек"
              >
                <SkipForward size={13} fill="currentColor" />
              </button>
              <button
                type="button"
                className="mp-icon-btn"
                onClick={() => applyLayout('card', null)}
                title="Вид карточки"
                aria-label="Вид карточки"
                style={{ marginLeft: 2 }}
              >
                <Maximize2 size={12} />
              </button>
              <button
                type="button"
                className="mp-icon-btn"
                onClick={handleExpandToMain}
                title="Вернуться в основное окно"
                aria-label="Вернуться в основное окно"
              >
                <ExternalLink size={12} />
              </button>
            </div>

            <div className="mp-pill-progress">
              <div
                className="mp-pill-progress-fill"
                style={{ transform: `scaleX(${displayedRatio})` }}
              />
            </div>
          </div>
        ) : (
          <>
            {/* ─── MODE 2 & 3: CARD TOP SECTION (408 x 164) ───────────────────── */}
            <div className="mp-card-section">
              {/* Top Navigation Bar (double-click returns to full window) */}
              <div
                className="mp-topbar mp-drag"
                onDoubleClick={handleHeaderDoubleClick}
                title="Перетащите окно или кликните дважды для возврата в полный режим"
              >
                <div className={`mp-brand-pill ${waveBadge ? 'is-wave' : ''}`}>
                  <span className="mp-brand-dot" />
                  <span>{waveBadge || 'YM'}</span>
                </div>

                <div className="mp-top-actions mp-nodrag">
                  <button
                    type="button"
                    className={`mp-tab-chip ${activeDrawer === 'lyrics' ? 'active' : ''}`}
                    onClick={() => handleToggleDrawer('lyrics')}
                    title="Текст песни"
                  >
                    <Mic2 size={11} />
                    <span>Текст</span>
                  </button>
                  <button
                    type="button"
                    className={`mp-tab-chip ${activeDrawer === 'queue' ? 'active' : ''}`}
                    onClick={() => handleToggleDrawer('queue')}
                    title="Очередь"
                  >
                    <ListMusic size={11} />
                    <span>Очередь</span>
                  </button>
                  <button
                    type="button"
                    className={`mp-tab-chip ${activeDrawer === 'wave' ? 'active' : ''}`}
                    onClick={() => handleToggleDrawer('wave')}
                    title="Волна и Эквалайзер"
                  >
                    <Radio size={11} />
                    <span>Волна</span>
                  </button>

                  <button
                    type="button"
                    className="mp-icon-btn"
                    onClick={() => applyLayout('pill', null)}
                    title="Компактная капсула"
                    aria-label="Компактная капсула"
                  >
                    <Minimize2 size={12} />
                  </button>
                  <button
                    type="button"
                    className="mp-icon-btn"
                    onClick={handleExpandToMain}
                    title="Вернуться в основное окно"
                    aria-label="Вернуться в основное окно"
                  >
                    <ExternalLink size={12} />
                  </button>
                  <button
                    type="button"
                    className="mp-icon-btn"
                    onClick={handleExpandToMain}
                    title="Закрыть мини-плеер"
                    aria-label="Закрыть мини-плеер"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              {/* Cover + Track Meta + FckCensor * + Like */}
              <div className="mp-track-row">
                <div className={`mp-cover-wrap ${isPlaying ? 'playing' : ''}`}>
                  {coverUrl ? (
                    <img src={coverUrl} alt={titleDisplay} decoding="async" />
                  ) : (
                    <Disc size={24} style={{ color: 'var(--text-dim)' }} />
                  )}
                </div>

                <div className="mp-track-meta">
                  <div className="mp-track-title-row">
                    <div
                      className="mp-track-title"
                      title={censorActive ? `${titleDisplay} * — ${censorTooltip}` : titleDisplay}
                    >
                      {titleDisplay}
                    </div>
                    {censorHasReplacement && (
                      <button
                        type="button"
                        className={`mp-censor-badge mp-nodrag ${censorActive ? 'active' : ''}`}
                        onClick={() => toggleCurrentTrackCensor()}
                        aria-pressed={censorActive}
                        title={
                          censorActive
                            ? `${censorTooltip}. Нажмите, чтобы переключить на оригинал Яндекса`
                            : 'Играет оригинал Яндекса. Нажмите, чтобы включить версию без цензуры (FckCensor)'
                        }
                      >
                        *
                      </button>
                    )}
                  </div>
                  <div className="mp-track-artist" title={artistDisplay}>
                    {artistDisplay}
                  </div>
                </div>

                <button
                  type="button"
                  className={`mp-like-btn mp-nodrag ${isLiked ? 'liked' : ''}`}
                  onClick={() => currentTrack && toggleLike(currentTrack)}
                  disabled={!currentTrack}
                  title={isLiked ? 'Убрать из любимого' : 'Мне нравится'}
                  aria-label={isLiked ? 'Убрать из любимого' : 'Мне нравится'}
                >
                  <Heart size={14} fill={isLiked ? 'currentColor' : 'none'} />
                </button>
              </div>

              {/* GPU Pointer-Captured Scrubber */}
              <div className="mp-progress-wrap mp-nodrag">
                <span className="mp-time">{formatDuration(displayedTimeSec * 1000)}</span>
                <div
                  ref={scrubberRef}
                  className={`mp-scrubber ${scrubRatio !== null ? 'scrubbing' : ''}`}
                  onPointerDown={handleScrubberPointerDown}
                  onPointerMove={handleScrubberPointerMove}
                  onPointerUp={(e) => finishScrub(e, true)}
                  onPointerCancel={(e) => finishScrub(e, false)}
                  role="slider"
                  aria-label="Прогресс трека"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(safeDuration)}
                  aria-valuenow={Math.round(displayedTimeSec)}
                >
                  <div className="mp-scrubber-track">
                    <div
                      className="mp-scrubber-fill"
                      style={{ transform: `scaleX(${displayedRatio})` }}
                    />
                  </div>
                  <div
                    className="mp-scrubber-thumb"
                    style={{ left: `${displayedRatio * 100}%` }}
                  />
                </div>
                <span className="mp-time right">{formatDuration(safeDuration * 1000)}</span>
              </div>

              {/* Transport + Volume */}
              <div className="mp-transport-row mp-nodrag">
                <div className={`mp-live-eq ${isPlaying ? 'playing' : 'paused'}`} style={{ width: 28 }}>
                  <div className="mp-live-eq-bar bar-1" />
                  <div className="mp-live-eq-bar bar-2" />
                  <div className="mp-live-eq-bar bar-3" />
                  <div className="mp-live-eq-bar bar-4" />
                </div>

                <div className="mp-transport-center">
                  <button
                    type="button"
                    className="mp-ctrl-btn"
                    onClick={handleSafePrev}
                    title="Предыдущий"
                    aria-label="Предыдущий трек"
                  >
                    <SkipBack size={14} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    className="mp-play-btn"
                    onClick={() => togglePlay()}
                    title={isLoading ? 'Буферизация...' : isPlaying ? 'Пауза' : 'Воспроизвести'}
                    aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
                  >
                    {isLoading ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : isPlaying ? (
                      <Pause size={15} fill="currentColor" />
                    ) : (
                      <Play size={15} fill="currentColor" style={{ marginLeft: 1.5 }} />
                    )}
                  </button>
                  <button
                    type="button"
                    className="mp-ctrl-btn"
                    onClick={handleSafeNext}
                    title="Следующий"
                    aria-label="Следующий трек"
                  >
                    <SkipForward size={14} fill="currentColor" />
                  </button>
                </div>

                <div className="mp-volume-wrap">
                  <button
                    type="button"
                    className="mp-icon-btn"
                    onClick={() => toggleMute()}
                    title={isMuted ? 'Включить звук' : 'Без звука'}
                    aria-label={isMuted ? 'Включить звук' : 'Без звука'}
                  >
                    {isMuted || volume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    className="mp-volume-range"
                    aria-label="Громкость"
                  />
                </div>
              </div>
            </div>

            {/* ─── EXPANDED GLASS DRAWER (Below Card) ───────────────────────── */}
            {activeDrawer === 'lyrics' && (
              <MiniLyricsPanel
                lyrics={lyrics}
                activeLineIndex={activeLineIndex}
                sendAction={handlePanelAction}
              />
            )}
            {activeDrawer === 'queue' && (
              <MiniQueuePanel
                queue={miniQueue}
                queueIndex={miniQueueIndex}
                queueOffset={miniQueueOffset}
                isPlaying={isPlaying}
                sendAction={handlePanelAction}
              />
            )}
            {activeDrawer === 'wave' && (
              <MiniWavePanel
                meta={{
                  waveMode,
                  waveStationId,
                  waveModeId,
                  eqPreset,
                }}
                sendAction={handlePanelAction}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default MiniPlayerView;
