import React, { useEffect, useState, useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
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
  X,
} from 'lucide-react';
import { formatCoverUrl, formatDuration, EqualizerPreset } from '../types';
import type { TrackItem } from '../types';
import { extractPaletteFromCover, applyCssPalette } from '../utils/colorExtractor';
import { MiniLyricsPanel } from './mini/MiniLyricsPanel';
import { MiniQueuePanel } from './mini/MiniQueuePanel';
import { MiniWavePanel } from './mini/MiniWavePanel';

interface LyricLine {
  time_ms: number;
  text: string;
}

interface MiniMetaState {
  currentTrack: TrackItem | null;
  isPlaying: boolean;
  duration: number;
  volume: number;
  isMuted: boolean;
  isLiked: boolean;
  queue: TrackItem[];
  queueIndex: number;
  queueOffset?: number;
  queueTotal?: number;
  lyrics: { lines: LyricLine[]; is_synced: boolean } | null;
  eqPreset?: EqualizerPreset;
  waveMode?: boolean;
  waveStationId?: string;
  waveModeId?: string;
}

interface MiniTimeState {
  currentTime: number;
  activeLineIndex: number;
}

type MiniBaseMode = 'pill' | 'card';
type MiniDrawerTab = 'lyrics' | 'queue' | 'wave' | null;

const MODE_STORAGE_KEY = 'ym_mini_mode';

function readSavedMode(): MiniBaseMode {
  try {
    const raw = localStorage.getItem(MODE_STORAGE_KEY);
    return raw === 'pill' ? 'pill' : 'card';
  } catch {
    return 'card';
  }
}

function getTargetDims(mode: MiniBaseMode, drawer: MiniDrawerTab): { width: number; height: number } {
  if (mode === 'pill') return { width: 352, height: 58 };
  if (drawer !== null) return { width: 408, height: 436 };
  return { width: 408, height: 164 };
}

export function MiniPlayerWindow() {
  const [meta, setMeta] = useState<MiniMetaState>({
    currentTrack: null,
    isPlaying: false,
    duration: 0,
    volume: 0.85,
    isMuted: false,
    isLiked: false,
    queue: [],
    queueIndex: 0,
    lyrics: null,
    eqPreset: 'flat',
    waveMode: false,
    waveStationId: '',
    waveModeId: '',
  });

  const [time, setTime] = useState<MiniTimeState>({
    currentTime: 0,
    activeLineIndex: -1,
  });

  const [baseMode, setBaseMode] = useState<MiniBaseMode>(readSavedMode);
  const [activeDrawer, setActiveDrawer] = useState<MiniDrawerTab>(null);
  const [isMiniVisible, setIsMiniVisible] = useState(false);

  const baseModeRef = useRef<MiniBaseMode>(baseMode);
  baseModeRef.current = baseMode;

  const activeDrawerRef = useRef<MiniDrawerTab>(activeDrawer);
  activeDrawerRef.current = activeDrawer;

  const lastActionTimeRef = useRef(0);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dynamicRgbRef = useRef('255, 59, 92');
  const audioEnergyRef = useRef<{ bass: number; mid: number; peak: number; bars: number[] }>({
    bass: 0,
    mid: 0,
    peak: 0,
    bars: [0, 0, 0, 0, 0, 0, 0, 0],
  });

  const handleDragMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button === 0 && !(e.target as HTMLElement).closest('.mp-nodrag, button, input, [role="button"]')) {
      getCurrentWindow().startDragging().catch(() => {});
    }
  }, []);

  // Anchored resize (grows/shrinks keeping bottom-right anchor clamped cleanly)
  const resizeWindow = useCallback(async (mode: MiniBaseMode, drawer: MiniDrawerTab) => {
    const { width, height } = getTargetDims(mode, drawer);
    try {
      await invoke('cmd_resize_mini_anchored', { width, height });
    } catch {
      await invoke('cmd_resize_mini', { width, height }).catch(() => {});
    }
  }, []);

  const applyLayout = useCallback(
    async (nextMode: MiniBaseMode, nextDrawer: MiniDrawerTab) => {
      const prevDims = getTargetDims(baseModeRef.current, activeDrawerRef.current);
      const nextDims = getTargetDims(nextMode, nextDrawer);

      try {
        localStorage.setItem(MODE_STORAGE_KEY, nextMode);
      } catch {}

      if (nextDims.height >= prevDims.height) {
        await resizeWindow(nextMode, nextDrawer);
        setBaseMode(nextMode);
        setActiveDrawer(nextDrawer);
      } else {
        setBaseMode(nextMode);
        setActiveDrawer(nextDrawer);
        await resizeWindow(nextMode, nextDrawer);
      }
    },
    [resizeWindow],
  );

  // Sync dynamic cover accent palette
  const coverUrl = meta.currentTrack?.cover_uri ? formatCoverUrl(meta.currentTrack.cover_uri, '200x200') : null;
  const microCoverUrl = meta.currentTrack?.cover_uri ? formatCoverUrl(meta.currentTrack.cover_uri, '100x100') : null;

  useEffect(() => {
    let cancelled = false;
    extractPaletteFromCover(coverUrl).then((palette) => {
      if (cancelled) return;
      applyCssPalette(palette);
      dynamicRgbRef.current = palette.rgb;
    });
    return () => {
      cancelled = true;
    };
  }, [coverUrl]);

  // Intercept window close -> restore main instead
  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    win
      .onCloseRequested(async (event) => {
        event.preventDefault();
        try {
          await invoke('cmd_hide_mini_player');
        } catch {}
      })
      .then((u) => {
        unlisten = u;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Track mini-window visibility so 60fps canvas loop stops completely when hidden
  useEffect(() => {
    getCurrentWindow()
      .isVisible()
      .then((vis) => setIsMiniVisible(vis))
      .catch(() => {});
  }, []);

  // Listen to player state, time sync, energy & show/hide signals
  useEffect(() => {
    let uState: (() => void) | undefined;
    let uTime: (() => void) | undefined;
    let uShow: (() => void) | undefined;
    let uHide: (() => void) | undefined;
    let uEnergy: (() => void) | undefined;

    listen('mini-show', () => {
      setIsMiniVisible(true);
      setActiveDrawer(null);
      // Do NOT call resizeWindow here — cmd_show_mini_player already sized & positioned the window.
      // Request fresh player state once shown so UI updates immediately.
      invoke('cmd_mini_action', { action: 'request_state', payload: null }).catch(() => {});
    }).then((fn) => {
      uShow = fn;
    });

    listen('mini-hide', () => {
      setIsMiniVisible(false);
    }).then((fn) => {
      uHide = fn;
    });

    listen<MiniMetaState & Partial<MiniTimeState>>('player-state', (event) => {
      const p = event.payload;
      setMeta({
        currentTrack: p.currentTrack,
        isPlaying: p.isPlaying,
        duration: p.duration,
        volume: p.volume,
        isMuted: p.isMuted,
        isLiked: p.isLiked,
        queue: p.queue || [],
        queueIndex: p.queueIndex || 0,
        queueOffset: p.queueOffset || 0,
        queueTotal: p.queueTotal ?? (p.queue?.length || 0),
        lyrics: p.lyrics || null,
        eqPreset: p.eqPreset || 'flat',
        waveMode: p.waveMode ?? false,
        waveStationId: p.waveStationId ?? '',
        waveModeId: p.waveModeId ?? '',
      });
      if (typeof p.currentTime === 'number') {
        setTime({
          currentTime: p.currentTime,
          activeLineIndex: typeof p.activeLineIndex === 'number' ? p.activeLineIndex : -1,
        });
      }
    }).then((fn) => {
      uState = fn;
    });

    listen<MiniTimeState>('player-time', (event) => {
      setTime(event.payload);
    }).then((fn) => {
      uTime = fn;
    });

    listen<{ bass: number; mid: number; peak: number; bars: number[] }>('audio-energy', (event) => {
      audioEnergyRef.current = event.payload;
    }).then((fn) => {
      uEnergy = fn;
    });

    invoke('cmd_mini_action', { action: 'request_state', payload: null }).catch(() => {});

    return () => {
      if (uShow) uShow();
      if (uHide) uHide();
      if (uState) uState();
      if (uTime) uTime();
      if (uEnergy) uEnergy();
    };
  }, [resizeWindow]);

  // Background audio spectrum & smooth waveform canvas (runs ONLY when mini window is visible)
  useEffect(() => {
    const canvas = bgCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!isMiniVisible) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let animId = 0;
    let smoothBass = 0;
    const smoothBars = new Float32Array(8);
    let cachedW = canvas.clientWidth || 352;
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
      if (!isMiniVisible) return;
      const w = cachedW;
      const h = cachedH;
      ctx.clearRect(0, 0, w, h);

      const target = audioEnergyRef.current;
      smoothBass += (target.bass - smoothBass) * 0.18;

      for (let i = 0; i < 8; i++) {
        const tb = target.bars[i] || 0;
        smoothBars[i] += (tb - smoothBars[i]) * 0.22;
      }

      const hasEnergy = smoothBass > 0.005 || smoothBars.some((b) => b > 0.005);
      if (hasEnergy) {
        const rgb = dynamicRgbRef.current;
        const auraGrad = ctx.createRadialGradient(w * 0.22, h * 0.35, 8, w * 0.3, h * 0.4, w * 0.85);
        auraGrad.addColorStop(0, `rgba(${rgb}, ${Math.min(0.16, smoothBass * 0.18)})`);
        auraGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = auraGrad;
        ctx.fillRect(0, 0, w, h);

        ctx.beginPath();
        const pts = 32;
        ctx.moveTo(0, h);
        for (let i = 0; i <= pts; i++) {
          const x = (i / pts) * w;
          const barIdx = Math.min(7, Math.floor((i / pts) * 8));
          const val = smoothBars[barIdx] || 0;
          const wave = Math.sin(i * 0.42 + Date.now() * 0.0032) * (2.5 + smoothBass * 3.5);
          const y = h - (val * (h * 0.38) + wave + 2);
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

      if (meta.isPlaying || hasEnergy) {
        animId = requestAnimationFrame(renderBg);
      }
    };

    animId = requestAnimationFrame(renderBg);
    return () => {
      ro.disconnect();
      if (animId) cancelAnimationFrame(animId);
    };
  }, [isMiniVisible, meta.isPlaying, baseMode, activeDrawer]);

  const sendAction = useCallback(async (action: string, payload?: unknown) => {
    const now = Date.now();
    if ((action === 'next' || action === 'prev') && now - lastActionTimeRef.current < 450) return;
    lastActionTimeRef.current = now;

    try {
      await invoke('cmd_mini_action', {
        action,
        payload: payload !== undefined ? JSON.stringify(payload) : null,
      });
    } catch (e) {
      console.error('mini action error:', e);
    }
  }, []);

  const handleTogglePlay = useCallback(() => {
    setMeta((prev) => ({ ...prev, isPlaying: !prev.isPlaying }));
    sendAction('toggle_play');
    setTimeout(() => {
      invoke('cmd_mini_action', { action: 'request_state', payload: null }).catch(() => {});
    }, 150);
  }, [sendAction]);

  const handleLike = useCallback(() => {
    if (!meta.currentTrack) return;
    setMeta((prev) => ({ ...prev, isLiked: !prev.isLiked }));
    sendAction('like', meta.currentTrack);
  }, [meta.currentTrack, sendAction]);

  const handleExpandToMain = useCallback(async () => {
    try {
      await invoke('cmd_hide_mini_player');
    } catch {}
  }, []);

  const handleToggleDrawer = useCallback(
    (tab: Exclude<MiniDrawerTab, null>) => {
      const next = activeDrawer === tab ? null : tab;
      applyLayout('card', next);
    },
    [activeDrawer, applyLayout],
  );

  const handleSeekClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!meta.duration) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const nextTime = pct * meta.duration;
      setTime((prev) => ({ ...prev, currentTime: nextTime }));
      sendAction('seek', nextTime);
    },
    [meta.duration, sendAction],
  );

  const getWaveBadgeLabel = () => {
    if (!meta.waveMode) return null;
    const cur = meta.waveModeId || '';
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
          const map: Record<string, string> = { active: 'Бодрое', fun: 'Радостное', calm: 'Спокойное', sad: 'Грустное' };
          const k = part.replace('mood:', '');
          labels.push(map[k] || k);
        } else if (part.startsWith('character:')) {
          const map: Record<string, string> = { favorite: 'Любимое', discover: 'Незнакомое', popular: 'Популярное' };
          const k = part.replace('character:', '');
          labels.push(map[k] || k);
        }
      }
      if (labels.length > 0) return `Волна · ${labels.join(' + ')}`;
    }
    return 'Моя волна';
  };

  const { currentTrack, isPlaying, isLiked, duration, volume, isMuted, queue, queueIndex, lyrics } = meta;
  const { currentTime, activeLineIndex } = time;
  const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const titleDisplay = currentTrack?.title || 'YM';
  const artistDisplay = currentTrack?.artists?.join(', ') || 'Ничего не играет';
  const waveBadge = getWaveBadgeLabel();

  return (
    <div
      className={`mp-shell ${baseMode === 'pill' ? 'mp-pill-shell' : ''} ${isPlaying ? 'mp-pulse-active' : ''} mp-drag`}
      data-tauri-drag-region
      onMouseDown={handleDragMouseDown}
    >
      <canvas
        ref={bgCanvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          zIndex: 0,
        }}
      />

      {/* ─── MODE 1: PILL (352 x 58) ─────────────────────────────────────────── */}
      {baseMode === 'pill' ? (
        <div className="mp-pill-inner">
          <div
            className="mp-pill-cover mp-nodrag"
            onClick={() => applyLayout('card', null)}
            title="Развернуть мини-плеер"
          >
            {microCoverUrl ? (
              <img src={microCoverUrl} alt={titleDisplay} />
            ) : (
              <Disc size={16} style={{ color: 'var(--text-muted)' }} />
            )}
          </div>

          <div
            className="mp-pill-meta mp-nodrag"
            onDoubleClick={() => applyLayout('card', null)}
            title={`${titleDisplay} — ${artistDisplay}`}
          >
            <div className="mp-pill-title">{titleDisplay}</div>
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
            <button type="button" className="mp-ctrl-btn" onClick={() => sendAction('prev')} title="Предыдущий">
              <SkipBack size={13} fill="currentColor" />
            </button>
            <button
              type="button"
              className="mp-play-btn pill-sm"
              onClick={handleTogglePlay}
              title={isPlaying ? 'Пауза' : 'Воспроизвести'}
            >
              {isPlaying ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" style={{ marginLeft: 1 }} />}
            </button>
            <button type="button" className="mp-ctrl-btn" onClick={() => sendAction('next')} title="Следующий">
              <SkipForward size={13} fill="currentColor" />
            </button>
            <button
              type="button"
              className="mp-icon-btn"
              onClick={() => applyLayout('card', null)}
              title="Вид карточки"
              style={{ marginLeft: 2 }}
            >
              <Maximize2 size={12} />
            </button>
            <button type="button" className="mp-icon-btn" onClick={handleExpandToMain} title="Открыть основное окно">
              <ExternalLink size={12} />
            </button>
          </div>

          <div className="mp-pill-progress">
            <div className="mp-pill-progress-fill" style={{ width: `${progressPercent}%` }} />
          </div>
        </div>
      ) : (
        <>
          {/* ─── MODE 2 & 3: CARD TOP SECTION (408 x 164) ───────────────────────── */}
          <div className="mp-card-section">
            {/* Top Navigation Bar */}
            <div className="mp-topbar mp-drag" data-tauri-drag-region>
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
                >
                  <Minimize2 size={12} />
                </button>
                <button
                  type="button"
                  className="mp-icon-btn"
                  onClick={handleExpandToMain}
                  title="Вернуться в основное окно"
                >
                  <ExternalLink size={12} />
                </button>
                <button type="button" className="mp-icon-btn" onClick={handleExpandToMain} title="Скрыть мини-плеер">
                  <X size={13} />
                </button>
              </div>
            </div>

            {/* Cover + Track Meta + Like */}
            <div className="mp-track-row">
              <div className={`mp-cover-wrap ${isPlaying ? 'playing' : ''}`}>
                {coverUrl ? (
                  <img src={coverUrl} alt={titleDisplay} />
                ) : (
                  <Disc size={24} style={{ color: 'var(--text-dim)' }} />
                )}
              </div>

              <div className="mp-track-meta">
                <div className="mp-track-title" title={titleDisplay}>
                  {titleDisplay}
                </div>
                <div className="mp-track-artist" title={artistDisplay}>
                  {artistDisplay}
                </div>
              </div>

              <button
                type="button"
                className={`mp-like-btn mp-nodrag ${isLiked ? 'liked' : ''}`}
                onClick={handleLike}
                title={isLiked ? 'Убрать из любимого' : 'Мне нравится'}
              >
                <Heart size={14} fill={isLiked ? 'currentColor' : 'none'} />
              </button>
            </div>

            {/* Scrubber */}
            <div className="mp-progress-wrap mp-nodrag">
              <span className="mp-time">{formatDuration(currentTime * 1000)}</span>
              <div className="mp-scrubber" onClick={handleSeekClick}>
                <div className="mp-scrubber-track">
                  <div className="mp-scrubber-fill" style={{ width: `${progressPercent}%` }} />
                </div>
                <div className="mp-scrubber-thumb" style={{ left: `${progressPercent}%` }} />
              </div>
              <span className="mp-time right">{formatDuration(duration * 1000)}</span>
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
                <button type="button" className="mp-ctrl-btn" onClick={() => sendAction('prev')} title="Предыдущий">
                  <SkipBack size={14} fill="currentColor" />
                </button>
                <button
                  type="button"
                  className="mp-play-btn"
                  onClick={handleTogglePlay}
                  title={isPlaying ? 'Пауза' : 'Воспроизвести'}
                >
                  {isPlaying ? (
                    <Pause size={15} fill="currentColor" />
                  ) : (
                    <Play size={15} fill="currentColor" style={{ marginLeft: 1.5 }} />
                  )}
                </button>
                <button type="button" className="mp-ctrl-btn" onClick={() => sendAction('next')} title="Следующий">
                  <SkipForward size={14} fill="currentColor" />
                </button>
              </div>

              <div className="mp-volume-wrap">
                <button
                  type="button"
                  className="mp-icon-btn"
                  onClick={() => sendAction('toggle_mute')}
                  title={isMuted ? 'Включить звук' : 'Без звука'}
                >
                  {isMuted || volume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => sendAction('set_volume', Number(e.target.value))}
                  className="mp-volume-range"
                  aria-label="Громкость"
                />
              </div>
            </div>
          </div>

          {/* ─── EXPANDED GLASS DRAWER (Below Card) ─────────────────────────────── */}
          {activeDrawer === 'lyrics' && (
            <MiniLyricsPanel lyrics={lyrics} activeLineIndex={activeLineIndex} sendAction={sendAction} />
          )}
          {activeDrawer === 'queue' && (
            <MiniQueuePanel
              queue={queue}
              queueIndex={queueIndex}
              queueOffset={meta.queueOffset || 0}
              isPlaying={isPlaying}
              sendAction={sendAction}
            />
          )}
          {activeDrawer === 'wave' && (
            <MiniWavePanel
              meta={{
                waveMode: !!meta.waveMode,
                waveStationId: meta.waveStationId || '',
                waveModeId: meta.waveModeId,
                eqPreset: meta.eqPreset,
              }}
              sendAction={sendAction}
            />
          )}
        </>
      )}
    </div>
  );
}
