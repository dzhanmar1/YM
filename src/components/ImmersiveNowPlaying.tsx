import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  ChevronDown,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Heart,
  Sliders,
  Minimize2,
  Disc,
  Radio,
  Mic2,
  Volume2,
  VolumeX,
  Headphones,
  Maximize2,
  ListMusic,
  Airplay,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Quote,
  Check,
} from 'lucide-react';
import { useWindowStore } from '../store/windowStore';
import { usePlayerStore } from '../store/playerStore';
import { useLyricsStore } from '../store/lyricsStore';
import { useEqualizerStore } from '../store/equalizerStore';
import { useNavigationStore } from '../store/navigationStore';
import { useCensorStore } from '../store/censorStore';
import { useIsMobile } from '../hooks/useIsMobile';
import * as api from '../api';
import { AmbientBackgroundVisualizer } from './AmbientBackgroundVisualizer';
import { LyricsModal } from './LyricsModal';
import { MobileQueueModal } from './mobile/MobileQueueModal';
import { DynamicTrackWaveform } from './DynamicTrackWaveform';
import { ArtistLinks } from './ArtistLinks';
import { formatCoverUrl, formatDuration } from '../types';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { triggerHaptic } from '../utils/haptics';
import { getCurrentAudioTime, supportsAirPlay, triggerAirPlayPicker } from '../utils/audioBridge';

export function ImmersiveNowPlaying() {
  const nowPlayingOpen = useWindowStore((s) => s.nowPlayingOpen);
  const studioPlayerOpen = useWindowStore((s) => s.studioPlayerOpen);
  if (!nowPlayingOpen && !studioPlayerOpen) return null;
  return <ImmersiveNowPlayingContent />;
}

function ImmersiveNowPlayingContent() {
  const isMobile = useIsMobile();
  const nowPlayingOpen = useWindowStore((s) => s.nowPlayingOpen);
  const studioPlayerOpen = useWindowStore((s) => s.studioPlayerOpen);
  const setNowPlayingOpen = useWindowStore((s) => s.setNowPlayingOpen);
  const setZenStageOpen = useWindowStore((s) => s.setZenStageOpen);
  const isOpen = nowPlayingOpen || studioPlayerOpen;

  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const volume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const waveMode = usePlayerStore((s) => s.waveMode);
  const playbackSource = usePlayerStore((s) => s.playbackSource);
  const streamMeta = usePlayerStore((s) => s.streamMeta);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const likedIds = usePlayerStore((s) => s.likedIds);
  const currentTrackCensor = usePlayerStore((s) => s.currentTrackCensor);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrev = usePlayerStore((s) => s.playPrev);
  const seek = usePlayerStore((s) => s.seek);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const toggleRepeat = usePlayerStore((s) => s.toggleRepeat);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const toggleCurrentTrackCensor = usePlayerStore((s) => s.toggleCurrentTrackCensor);

  const censorEnabled = useCensorStore((s) => s.enabled);
  const censorDbLoaded = useCensorStore((s) => s.dbLoaded);
  const censorBypassTrackIds = useCensorStore((s) => s.bypassTrackIds);
  const resolveTrackOverride = useCensorStore((s) => s.resolveTrackOverride);

  const censorActive = Boolean(currentTrackCensor?.active);
  const censorHasReplacement = Boolean(currentTrackCensor?.hasReplacement);
  const censorTooltip =
    currentTrackCensor?.reason === 'restored'
      ? 'Восстановлен удалённый трек (FckCensor)'
      : 'Убраны запикивания (FckCensor)';

  const lyrics = useLyricsStore((s) => s.lyrics);
  const lyricsLoading = useLyricsStore((s) => s.isLoading);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);
  const syncOffsetMs = useLyricsStore((s) => s.syncOffsetMs);
  const setSyncOffsetMs = useLyricsStore((s) => s.setSyncOffsetMs);
  const setEqOpen = useEqualizerStore((s) => s.setModalOpen);
  const openAlbum = useNavigationStore((s) => s.openAlbum);

  const [mobileTab, setMobileTab] = useState<'player' | 'lyrics' | 'queue'>('player');
  const [desktopRightTab, setDesktopRightTab] = useState<'lyrics' | 'queue'>('lyrics');
  const [audioDevice, setAudioDevice] = useState<string | null>(null);
  const [heartPop, setHeartPop] = useState(false);
  const [hoverPercent, setHoverPercent] = useState<number | null>(null);
  const [copiedQuote, setCopiedQuote] = useState(false);
  const canUseAirPlay = supportsAirPlay();

  useEffect(() => {
    if (!isOpen) {
      setMobileTab('player');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !isTauri()) return;
    api
      .getAudioOutputDevice()
      .then((dev) => setAudioDevice(dev))
      .catch(() => setAudioDevice(null));
  }, [isOpen, currentTrack?.id]);

  // High-frequency 60ms audio clock polling for Desktop lyrics sync precision
  useEffect(() => {
    if (isMobile || !isPlaying || !lyrics?.is_synced) return;
    const syncOnce = () => {
      const t = getCurrentAudioTime();
      if (t !== null && Number.isFinite(t)) {
        useLyricsStore.getState().updateActiveLine(t * 1000);
      }
    };
    syncOnce();
    const timer = window.setInterval(syncOnce, 60);
    return () => window.clearInterval(timer);
  }, [isMobile, isPlaying, lyrics?.is_synced]);

  const activeLineRef = useRef<HTMLDivElement | null>(null);
  const lyricsContainerRef = useRef<HTMLDivElement | null>(null);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubPercent, setScrubPercent] = useState<number | null>(null);

  // Smooth container-only centering without triggering outer scroll glitches
  useEffect(() => {
    if (desktopRightTab !== 'lyrics') return;
    const container = lyricsContainerRef.current;
    const el = activeLineRef.current;
    if (!container || !el) return;

    const targetTop = Math.max(
      0,
      el.offsetTop - container.clientHeight * 0.42 + el.clientHeight * 0.5
    );
    container.scrollTo({ top: targetTop, behavior: 'smooth' });
  }, [activeLineIndex, desktopRightTab]);

  const coverUrl = currentTrack?.cover_uri
    ? formatCoverUrl(currentTrack.cover_uri, '600x600')
    : null;

  const trackLiked = currentTrack ? likedIds.has(currentTrack.id) : false;

  const isLossless = Boolean(streamMeta && streamMeta.codec.toLowerCase().includes('flac'));
  const qualityBadgeLabel = streamMeta
    ? isLossless
      ? 'FLAC · LOSSLESS'
      : `${streamMeta.codec.toUpperCase()} · ${streamMeta.bitrate}`
    : 'MP3 · 320';
  const sourceLabel = audioDevice || playbackSource || (waveMode ? 'Моя волна' : 'YM');

  const calculateScrubRatio = useCallback((clientX: number) => {
    if (!scrubberRef.current) return 0;
    const rect = scrubberRef.current.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  // Mouse Scrubber Handlers
  const handleScrubberMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setIsScrubbing(true);
    const initialRatio = calculateScrubRatio(e.clientX);
    setScrubPercent(initialRatio * 100);

    const onMouseMove = (moveEvent: MouseEvent) => {
      const ratio = calculateScrubRatio(moveEvent.clientX);
      setScrubPercent(ratio * 100);
    };

    const onMouseUp = (upEvent: MouseEvent) => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      setIsScrubbing(false);
      setScrubPercent(null);
      const finalRatio = calculateScrubRatio(upEvent.clientX);
      seek(finalRatio * (duration || 1));
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  // Touch Scrubber Handlers for Mobile
  const handleScrubberTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    setIsScrubbing(true);
    const touch = e.touches[0];
    const initialRatio = calculateScrubRatio(touch.clientX);
    setScrubPercent(initialRatio * 100);
  };

  const handleScrubberTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    const touch = e.touches[0];
    const ratio = calculateScrubRatio(touch.clientX);
    setScrubPercent(ratio * 100);
  };

  const handleScrubberTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    setIsScrubbing(false);
    const touch = e.changedTouches[0];
    const finalRatio = calculateScrubRatio(touch.clientX);
    setScrubPercent(null);
    seek(finalRatio * (duration || 1));
  };

  // Mobile Player Drag-to-Dismiss Gesture
  const mobilePlayerRef = useRef<HTMLDivElement | null>(null);
  const mobileBackdropRef = useRef<HTMLDivElement | null>(null);
  const isDismissingMobileRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      isDismissingMobileRef.current = false;
    }
  }, [isOpen]);

  const closeMobilePlayerAnimated = useCallback(() => {
    if (isDismissingMobileRef.current) return;
    isDismissingMobileRef.current = true;
    const sheetEl = mobilePlayerRef.current;
    const backdropEl = mobileBackdropRef.current;

    if (sheetEl) {
      sheetEl.style.animation = 'none';
      sheetEl.style.willChange = 'transform, border-radius';
      sheetEl.style.transition =
        'transform 0.25s cubic-bezier(0.32, 0, 0.67, 0), border-radius 0.2s ease';
      sheetEl.style.transform = 'translate3d(0, 100%, 0) scale(0.92)';
      sheetEl.style.borderRadius = '28px';
    }
    if (backdropEl) {
      backdropEl.style.animation = 'none';
      backdropEl.style.transition = 'opacity 0.22s ease-out';
      backdropEl.style.opacity = '0';
    }
    setTimeout(() => {
      setNowPlayingOpen(false);
    }, 255);
  }, [setNowPlayingOpen]);

  const dismissGesture = useRef({
    startY: 0,
    startX: 0,
    currentY: 0,
    isDragging: false,
    direction: null as 'horizontal' | 'vertical' | null,
    thresholdCrossed: false,
    recentTouches: [] as Array<{ y: number; t: number }>,
    rafId: 0,
  });

  const handleMobileTouchStart = (e: React.TouchEvent) => {
    if (isDismissingMobileRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const now = performance.now();
    const state = dismissGesture.current;
    state.startY = touch.clientY;
    state.startX = touch.clientX;
    state.currentY = touch.clientY;
    state.isDragging = false;
    state.direction = null;
    state.thresholdCrossed = false;
    state.recentTouches = [{ y: touch.clientY, t: now }];

    if (mobilePlayerRef.current) {
      mobilePlayerRef.current.style.animation = 'none';
      mobilePlayerRef.current.style.transition = 'none';
      mobilePlayerRef.current.style.willChange = 'transform, border-radius';
    }
    if (mobileBackdropRef.current) {
      mobileBackdropRef.current.style.animation = 'none';
      mobileBackdropRef.current.style.transition = 'none';
    }
  };

  const handleMobileTouchMove = (e: React.TouchEvent) => {
    if (isDismissingMobileRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const state = dismissGesture.current;
    const now = performance.now();
    state.currentY = touch.clientY;
    state.recentTouches.push({ y: touch.clientY, t: now });
    if (state.recentTouches.length > 5) state.recentTouches.shift();

    const dy = touch.clientY - state.startY;
    const dx = touch.clientX - state.startX;

    if (state.direction === null) {
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (absX > 8 || absY > 8) {
        state.direction = absY > absX ? 'vertical' : 'horizontal';
        state.isDragging = state.direction === 'vertical';
      } else {
        return;
      }
    }

    if (!state.isDragging || state.direction !== 'vertical') return;

    if (e.cancelable) e.preventDefault();

    let visualY = dy;
    if (dy < 0) {
      visualY = -Math.pow(Math.abs(dy), 0.65) * 2;
    }

    const threshold = 110;
    const isPast = visualY >= threshold;
    if (isPast && !state.thresholdCrossed) {
      state.thresholdCrossed = true;
      triggerHaptic('selection', { fromTouchMove: true });
    } else if (!isPast && state.thresholdCrossed) {
      state.thresholdCrossed = false;
    }

    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = requestAnimationFrame(() => {
      const progress = Math.max(0, 1 - Math.max(0, visualY) / (window.innerHeight * 0.72 || 560));
      if (mobilePlayerRef.current) {
        const scale = Math.max(0.92, 1 - (Math.max(0, visualY) / 900) * 0.08);
        const radius = Math.min(28, (Math.max(0, visualY) / 90) * 28);
        mobilePlayerRef.current.style.transform = `translate3d(0, ${Math.max(-22, visualY)}px, 0) scale(${scale})`;
        mobilePlayerRef.current.style.borderRadius = `${radius}px`;
      }
      if (mobileBackdropRef.current) {
        mobileBackdropRef.current.style.opacity = `${progress}`;
      }
    });
  };

  const handleMobileTouchEnd = () => {
    const state = dismissGesture.current;
    if (!state.isDragging || isDismissingMobileRef.current) return;
    state.isDragging = false;
    if (state.rafId) cancelAnimationFrame(state.rafId);

    let vy = 0;
    if (state.recentTouches.length >= 2) {
      const first = state.recentTouches[0];
      const last = state.recentTouches[state.recentTouches.length - 1];
      const dt = Math.max(1, last.t - first.t);
      vy = (last.y - first.y) / dt;
    }

    const dy = state.currentY - state.startY;
    const isQuickFlickDown = vy > 0.5 && dy > 30;
    const reachedThreshold = dy >= 110;

    if (reachedThreshold || isQuickFlickDown) {
      triggerHaptic('medium');
      closeMobilePlayerAnimated();
    } else {
      if (mobilePlayerRef.current) {
        mobilePlayerRef.current.style.transition =
          'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), border-radius 0.24s';
        mobilePlayerRef.current.style.transform = 'translate3d(0, 0, 0) scale(1)';
        mobilePlayerRef.current.style.borderRadius = '0px';
      }
      if (mobileBackdropRef.current) {
        mobileBackdropRef.current.style.transition = 'opacity 0.24s ease-out';
        mobileBackdropRef.current.style.opacity = '1';
      }
    }
  };

  // Cover Art Horizontal Track Swipe Gesture
  const coverStageRef = useRef<HTMLDivElement | null>(null);
  const coverGesture = useRef({
    startX: 0,
    startY: 0,
    currentX: 0,
    isDragging: false,
    directionLocked: false,
    thresholdCrossed: false,
    recentTouches: [] as Array<{ x: number; t: number }>,
    rafId: 0,
  });

  const handleCoverTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const now = performance.now();
    const state = coverGesture.current;
    state.startX = touch.clientX;
    state.startY = touch.clientY;
    state.currentX = touch.clientX;
    state.isDragging = false;
    state.directionLocked = false;
    state.thresholdCrossed = false;
    state.recentTouches = [{ x: touch.clientX, t: now }];

    if (coverStageRef.current) {
      coverStageRef.current.style.transition = 'none';
      coverStageRef.current.style.willChange = 'transform, opacity';
    }
  };

  const handleCoverTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const state = coverGesture.current;
    const now = performance.now();
    state.currentX = touch.clientX;
    state.recentTouches.push({ x: touch.clientX, t: now });
    if (state.recentTouches.length > 5) state.recentTouches.shift();

    const dx = touch.clientX - state.startX;
    const dy = touch.clientY - state.startY;

    if (!state.directionLocked) {
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (absX > 8 || absY > 8) {
        state.directionLocked = true;
        state.isDragging = absX > absY;
      } else {
        return;
      }
    }

    if (!state.isDragging) return;

    // Prevent vertical parent dismiss when dragging cover horizontally
    e.stopPropagation();

    const visualDx = Math.sign(dx) * Math.pow(Math.abs(dx), 0.85) * 1.5;
    const absDist = Math.abs(dx);
    const threshold = 75;

    if (absDist >= threshold && !state.thresholdCrossed) {
      state.thresholdCrossed = true;
      triggerHaptic('selection');
    } else if (absDist < threshold && state.thresholdCrossed) {
      state.thresholdCrossed = false;
    }

    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = requestAnimationFrame(() => {
      if (coverStageRef.current) {
        const rot = visualDx * 0.04;
        const opacity = Math.max(0.65, 1 - (absDist / 350) * 0.35);
        coverStageRef.current.style.transform = `translate3d(${visualDx}px, 0, 0) rotateZ(${rot}deg)`;
        coverStageRef.current.style.opacity = `${opacity}`;
      }
    });
  };

  const handleCoverTouchEnd = (e: React.TouchEvent) => {
    const state = coverGesture.current;
    if (!state.isDragging) return;
    state.isDragging = false;
    e.stopPropagation();

    if (state.rafId) cancelAnimationFrame(state.rafId);

    let vx = 0;
    if (state.recentTouches.length >= 2) {
      const first = state.recentTouches[0];
      const last = state.recentTouches[state.recentTouches.length - 1];
      const dt = Math.max(1, last.t - first.t);
      vx = (last.x - first.x) / dt;
    }

    const dx = state.currentX - state.startX;
    const absDx = Math.abs(dx);
    const isFlick = Math.abs(vx) > 0.45 && absDx > 25;
    const reachedThreshold = absDx >= 75;

    if (reachedThreshold || isFlick) {
      const goingNext = dx < 0 || (isFlick && vx < 0);
      triggerHaptic('light');

      if (coverStageRef.current) {
        coverStageRef.current.style.transition = 'transform 0.18s cubic-bezier(0.3, 0, 0.8, 0.15), opacity 0.18s';
        coverStageRef.current.style.transform = `translate3d(${goingNext ? '-120%' : '120%'}, 0, 0) rotateZ(${goingNext ? '-10' : '10'}deg)`;
        coverStageRef.current.style.opacity = '0';
      }

      setTimeout(() => {
        if (goingNext) {
          playNext();
        } else {
          playPrev();
        }

        if (coverStageRef.current) {
          coverStageRef.current.style.transition = 'none';
          coverStageRef.current.style.transform = `translate3d(${goingNext ? '60%' : '-60%'}, 0, 0) rotateZ(${goingNext ? '6' : '-6'}deg)`;
          coverStageRef.current.style.opacity = '0.3';

          requestAnimationFrame(() => {
            if (coverStageRef.current) {
              coverStageRef.current.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.24s';
              coverStageRef.current.style.transform = 'translate3d(0, 0, 0) rotateZ(0deg)';
              coverStageRef.current.style.opacity = '1';
            }
          });
        }
      }, 160);
    } else {
      // Snap back to center
      if (coverStageRef.current) {
        coverStageRef.current.style.transition = 'transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s';
        coverStageRef.current.style.transform = 'translate3d(0, 0, 0) rotateZ(0deg)';
        coverStageRef.current.style.opacity = '1';
      }
    }
  };

  const currentPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const displayedPercent = isScrubbing && scrubPercent !== null ? scrubPercent : currentPercent;

  if (!isOpen) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        height: '100%',
        width: '100%',
      }}
    >
      {isMobile ? (
        <div className="relative h-full w-full overflow-hidden">
          {/* Transparent real-time backdrop — reveals underlying Home/Collection seamlessly on swipe down */}
          <div
            ref={mobileBackdropRef}
            className="absolute inset-0 bg-black/75 pointer-events-none animate-fade-in"
          />

          {/* Mobile Player Sheet (Ambient background lives INSIDE the moving surface!) */}
          <div
            ref={mobilePlayerRef}
            className="relative h-full w-full max-w-lg mx-auto flex flex-col justify-between overflow-hidden bg-[#0D1018] px-page-margin pt-[calc(10px+var(--sat,0px))] pb-[calc(18px+var(--sab,0px))] select-none touch-pan-y animate-sheet-up shadow-2xl"
            style={{ willChange: 'transform, border-radius' }}
            onTouchStart={handleMobileTouchStart}
            onTouchMove={handleMobileTouchMove}
            onTouchEnd={handleMobileTouchEnd}
            onTouchCancel={handleMobileTouchEnd}
          >
            {/* Dynamic Ambient Background Visualizer strictly inside Player */}
            <AmbientBackgroundVisualizer coverUrl={coverUrl} accentColor="#FF3B5C" opacity={0.62} />

            {/* Minimal Top: Swipe-down Handle + Real Playback Source & Stream Codec Pill */}
            <header className="relative z-10 flex flex-col items-center gap-gutter-md shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  closeMobilePlayerAnimated();
                }}
                aria-label="Свернуть плеер"
                className="py-gutter-xs px-gutter-xl focus:outline-none spring-press"
              >
                <span className="block w-10 h-1 rounded-full bg-white/25 hover:bg-white/45 transition-colors" />
              </button>

              <div className="w-full flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] min-w-0 max-w-[55%]">
                  <Radio size={13} className="shrink-0" style={{ color: 'var(--dynamic-accent)' }} />
                  <span className="font-label text-label-sm text-dark-on-surface truncate">
                    {playbackSource || (waveMode ? 'Моя волна' : 'YM')}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {canUseAirPlay && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('selection');
                        triggerAirPlayPicker();
                      }}
                      aria-label="Выбор устройства AirPlay"
                      title="Выбор устройства вывода (AirPlay)"
                      className="w-8 h-8 rounded-full bg-white/[0.06] border border-white/[0.1] flex items-center justify-center text-dark-on-surface hover:text-accent spring-press"
                    >
                      <Airplay size={14} />
                    </button>
                  )}
                  <span
                    className={`font-mono text-[11px] px-2.5 py-1 rounded-full border ${
                      isLossless
                        ? 'text-accent bg-accent/15 border-accent/40 font-semibold'
                        : 'text-muted bg-white/[0.06] border-white/[0.1]'
                    }`}
                  >
                    {qualityBadgeLabel}
                  </span>
                </div>
              </div>
            </header>

            {/* Expansive Cover Artwork Stage */}
            <main className="relative z-10 flex flex-col gap-gutter-lg my-auto py-gutter-md">
              <div
                ref={coverStageRef}
                onTouchStart={handleCoverTouchStart}
                onTouchMove={handleCoverTouchMove}
                onTouchEnd={handleCoverTouchEnd}
                onTouchCancel={handleCoverTouchEnd}
                className="w-full aspect-square max-w-[332px] mx-auto rounded-2xl overflow-hidden bg-dark-surface-container border border-white/10 select-none"
                style={{
                  willChange: 'transform, opacity',
                  boxShadow:
                    '0 22px 48px -12px rgba(0,0,0,0.8), 0 12px 32px -14px rgba(var(--dynamic-accent-rgb), 0.35)',
                }}
                aria-label="Обложка трека (свайп влево/вправо для переключения трека)"
              >
                {coverUrl ? (
                  <img
                    src={coverUrl}
                    alt={currentTrack?.title || ''}
                    className="w-full h-full object-cover pointer-events-none"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-accent pointer-events-none">
                    <Disc size={64} />
                  </div>
                )}
              </div>

              {/* Track Title & Clickable Artist + Heart */}
              <div className="flex items-center justify-between gap-gutter-md">
                <div className="flex flex-col gap-gutter-xs min-w-0">
                  <h1 className="font-display text-headline-lg text-white flex items-center min-w-0">
                    <span className="truncate">{currentTrack?.title || 'Нет трека'}</span>
                    {censorActive && (
                      <span
                        title={censorTooltip}
                        aria-label={censorTooltip}
                        className="ml-1 text-accent font-extrabold shrink-0"
                      >
                        *
                      </span>
                    )}
                  </h1>
                  <div className="font-body text-title-md text-white/70 truncate">
                    {currentTrack ? (
                      <ArtistLinks
                        artists={currentTrack.artists}
                        artistIds={currentTrack.artist_ids}
                        onNavigate={() => setNowPlayingOpen(false)}
                      />
                    ) : (
                      '—'
                    )}
                  </div>
                  {censorHasReplacement && (
                    <div className="mt-1">
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          toggleCurrentTrackCensor();
                        }}
                        aria-pressed={censorActive}
                        title={
                          censorActive
                            ? `${censorTooltip}. Переключить на оригинал Яндекса`
                            : 'Включить версию без цензуры (FckCensor)'
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold spring-press ${
                          censorActive
                            ? 'bg-accent/18 border-accent/45 text-accent'
                            : 'bg-white/[0.07] border-white/[0.14] text-white/80'
                        }`}
                      >
                        <span>{censorActive ? 'Без цензуры *' : 'Оригинал Яндекса'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {currentTrack && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('like');
                      setHeartPop(true);
                      setTimeout(() => setHeartPop(false), 380);
                      toggleLike(currentTrack);
                    }}
                    aria-label="Добавить в любимые"
                    className={`shrink-0 w-11 h-11 rounded-full bg-white/[0.06] border border-white/[0.1] flex items-center justify-center spring-press ${
                      heartPop ? 'animate-heart-pop' : ''
                    } ${trackLiked ? 'text-accent' : 'text-white/75 hover:text-white'}`}
                  >
                    <Heart size={20} fill={trackLiked ? 'currentColor' : 'none'} />
                  </button>
                )}
              </div>

              {/* Integrated Live Lyrics Peek */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setMobileTab('lyrics');
                }}
                className="w-full rounded-2xl bg-white/[0.06] border border-white/[0.1] px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.09] spring-press text-left"
              >
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="font-label text-label-xs uppercase tracking-wider" style={{ color: 'var(--dynamic-accent)' }}>
                    Текст сейчас
                  </span>
                  <p className="font-title text-body-md text-white truncate font-medium">
                    {lyrics?.lines && activeLineIndex >= 0 && lyrics.lines[activeLineIndex]
                      ? lyrics.lines[activeLineIndex].text
                      : 'Нажмите, чтобы открыть текст песни'}
                  </p>
                </div>
                <Maximize2 size={17} className="text-white/60 shrink-0" />
              </button>
            </main>

            {/* Thumb-Zone Controls & Waveform Scrubber */}
            <footer
              className="relative z-10 flex flex-col gap-gutter-lg shrink-0"
              onTouchStart={(e) => e.stopPropagation()}
            >
              <div className="flex flex-col gap-gutter-xs">
                <DynamicTrackWaveform
                  trackId={currentTrack?.id || ''}
                  currentTime={currentTime}
                  duration={duration}
                  isPlaying={isPlaying}
                  onSeek={seek}
                />
                <div className="flex items-center justify-between px-1">
                  <span className="font-mono text-mono-sm text-white/60 tabular-nums">
                    {formatDuration(currentTime * 1000)}
                  </span>
                  <span className="font-mono text-mono-sm text-white/60 tabular-nums">
                    {formatDuration(duration * 1000)}
                  </span>
                </div>
              </div>

              {/* Primary Transport */}
              <div className="flex items-center justify-between gap-gutter-md">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    toggleShuffle();
                  }}
                  aria-label="Перемешать"
                  className={`w-11 h-11 rounded-full flex items-center justify-center spring-press ${
                    shuffle ? 'text-accent' : 'text-white/65 hover:text-white'
                  }`}
                >
                  <Shuffle size={20} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    playPrev();
                  }}
                  aria-label="Предыдущий трек"
                  className="w-12 h-12 rounded-full flex items-center justify-center text-white spring-press"
                >
                  <SkipBack size={26} fill="currentColor" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    togglePlay();
                  }}
                  aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
                  className="w-20 h-14 rounded-full bg-white text-[#10131C] flex items-center justify-center shadow-xl spring-press"
                >
                  {isPlaying ? (
                    <Pause size={28} fill="currentColor" />
                  ) : (
                    <Play size={28} fill="currentColor" className="ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    playNext();
                  }}
                  aria-label="Следующий трек"
                  className="w-12 h-12 rounded-full flex items-center justify-center text-white spring-press"
                >
                  <SkipForward size={26} fill="currentColor" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    toggleRepeat();
                  }}
                  aria-label="Повтор"
                  className={`w-11 h-11 rounded-full flex items-center justify-center spring-press ${
                    repeat !== 'off' ? 'text-accent' : 'text-white/65 hover:text-white'
                  }`}
                >
                  {repeat === 'one' ? <Repeat1 size={20} /> : <Repeat size={20} />}
                </button>
              </div>

              {/* Thumb-Reachable Utility Strip */}
              <div className="grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    if (currentTrack) {
                      usePlayerStore.getState().startEntityWave('track', currentTrack.id);
                    }
                  }}
                  className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-white/[0.06] border border-white/[0.08] text-white/90 hover:bg-white/[0.1] spring-press"
                >
                  <Radio size={17} style={{ color: 'var(--dynamic-accent)' }} />
                  <span className="font-label text-[11px]">Похожие</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setMobileTab('lyrics');
                  }}
                  className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-white/[0.06] border border-white/[0.08] text-white/90 hover:bg-white/[0.1] spring-press"
                >
                  <Mic2 size={17} />
                  <span className="font-label text-[11px]">Текст</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setEqOpen(true);
                  }}
                  className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-white/[0.06] border border-white/[0.08] text-white/90 hover:bg-white/[0.1] spring-press"
                >
                  <Sliders size={17} />
                  <span className="font-label text-[11px]">Звук</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setMobileTab('queue');
                  }}
                  className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-white/[0.06] border border-white/[0.08] text-white/90 hover:bg-white/[0.1] spring-press"
                >
                  <ListMusic size={17} />
                  <span className="font-label text-[11px]">Очередь</span>
                </button>
              </div>
            </footer>
          </div>

          {/* Mounted OVER the Player so swiping them down seamlessly reveals the Player underneath! */}
          {mobileTab === 'lyrics' && (
            <LyricsModal onBackToPlayer={() => setMobileTab('player')} />
          )}
          {mobileTab === 'queue' && (
            <MobileQueueModal onBackToPlayer={() => setMobileTab('player')} />
          )}
        </div>
      ) : (
        <div className="relative flex flex-col h-full w-full bg-[#0D1018] overflow-hidden animate-fade-in">
          <AmbientBackgroundVisualizer coverUrl={coverUrl} opacity={0.68} />

          {/* DESKTOP TOP HEADER (Floating Glass Controls, Zero Boxy Bar) */}
          <header className="relative h-16 px-8 flex items-center justify-between z-20 shrink-0">
            <button
              type="button"
              onClick={() => setNowPlayingOpen(false)}
              className="glass-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-white text-xs font-semibold spring-press cursor-pointer"
            >
              <ChevronDown size={15} />
              <span>Свернуть</span>
            </button>

            <div className="flex items-center gap-2.5">
              <div className="glass-chip inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.06]">
                <span
                  className="w-2 h-2 rounded-full bg-accent animate-pulse"
                  style={{ boxShadow: '0 0 12px rgba(var(--accent-rgb), 0.9)' }}
                />
                {audioDevice && <Headphones size={13} className="text-white/75" />}
                <span className="font-label text-[11px] font-semibold uppercase tracking-wider text-white/85">
                  {sourceLabel}
                </span>
              </div>
              <span
                className={`glass-chip font-mono text-[11px] px-3 py-1.5 rounded-full ${
                  isLossless
                    ? 'text-accent bg-accent/15 font-bold'
                    : 'text-white/75 bg-white/[0.05]'
                }`}
              >
                {qualityBadgeLabel}
              </span>
              {censorHasReplacement && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    toggleCurrentTrackCensor();
                  }}
                  aria-pressed={censorActive}
                  title={
                    censorActive
                      ? `${censorTooltip}. Нажмите, чтобы переключить на оригинал Яндекса`
                      : 'Играет оригинал Яндекса. Нажмите, чтобы включить версию без цензуры (FckCensor)'
                  }
                  className={`glass-chip inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold transition-all spring-press cursor-pointer border ${
                    censorActive
                      ? 'text-accent bg-accent/15 border-accent/45 hover:bg-accent/25'
                      : 'text-white/80 bg-white/[0.06] border-white/[0.14] hover:text-white'
                  }`}
                >
                  <span>{censorActive ? 'Без цензуры *' : 'Оригинал Яндекса'}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setNowPlayingOpen(false);
                  setZenStageOpen(true);
                }}
                className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold text-white/90 hover:text-white spring-press cursor-pointer"
                title="Открыть Живое ядро (Zen Stage)"
              >
                <Maximize2 size={14} className="text-accent" />
                <span>Zen</span>
              </button>

              <button
                type="button"
                onClick={() => setEqOpen(true)}
                className="glass-btn w-9 h-9 rounded-full text-white/85 hover:text-white flex items-center justify-center spring-press cursor-pointer"
                title="Эквалайзер"
              >
                <Sliders size={15} />
              </button>

              {isTauri() && (
                <button
                  type="button"
                  onClick={async () => {
                    setNowPlayingOpen(false);
                    await invoke('cmd_show_mini_player').catch(() => {});
                  }}
                  className="glass-btn w-9 h-9 rounded-full text-white/85 hover:text-white flex items-center justify-center spring-press cursor-pointer"
                  title="Мини-плеер"
                >
                  <Minimize2 size={15} />
                </button>
              )}
            </div>
          </header>

          {/* DESKTOP 2-COLUMN STUDIO STAGE */}
          <div className="relative flex-1 min-h-0 grid grid-cols-[minmax(360px,460px)_minmax(420px,1fr)] gap-10 lg:gap-12 xl:grid-cols-[minmax(420px,540px)_minmax(500px,1fr)] xl:gap-20 2xl:gap-24 px-10 xl:px-16 pt-2 pb-8 z-10 overflow-hidden max-w-[1640px] mx-auto w-full items-center">
            {/* LEFT COLUMN: Sculpted Cover Stage + Meta + Transport */}
            <div className="flex flex-col items-center w-full max-h-full justify-center">
              {/* Illuminated Cover Art */}
              <div className="relative mb-6 shrink-0">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-7 rounded-[42px] opacity-65 transition-all duration-700"
                  style={{
                    background:
                      'radial-gradient(circle at 50% 45%, rgba(var(--accent-rgb), 0.36) 0%, rgba(var(--accent-rgb), 0.12) 48%, transparent 74%)',
                  }}
                />
                <div
                  className={`glass-panel w-[min(360px,42vh)] lg:w-[min(400px,45vh)] xl:w-[min(460px,49vh)] aspect-square rounded-[26px] p-1.5 relative overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isPlaying ? 'scale-100 opacity-100' : 'scale-[0.95] opacity-90'
                  }`}
                >
                  <div className="w-full h-full rounded-[20px] overflow-hidden bg-dark-surface-container relative">
                    {coverUrl ? (
                      <img
                        src={coverUrl}
                        alt={currentTrack?.title || ''}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-white/40">
                        <Disc size={64} />
                      </div>
                    )}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-black/25 via-transparent to-white/10"
                    />
                  </div>
                </div>
              </div>

              {/* Track Title, Artists, Album & Like */}
              <div className="w-full max-w-[390px] xl:max-w-[460px] flex items-center justify-between gap-3 mb-4">
                <div className="min-w-0 flex-1">
                  <div
                    className="font-display text-xl xl:text-[25px] font-extrabold text-white flex items-center min-w-0 tracking-tight leading-snug"
                    title={
                      currentTrack
                        ? censorActive
                          ? `${currentTrack.title} * — ${censorTooltip}`
                          : currentTrack.title
                        : undefined
                    }
                  >
                    <span className="truncate">{currentTrack?.title || 'Музыка не воспроизводится'}</span>
                    {censorActive && (
                      <span
                        title={censorTooltip}
                        aria-label={censorTooltip}
                        className="ml-1 text-accent font-extrabold shrink-0"
                      >
                        *
                      </span>
                    )}
                  </div>
                  <div className="text-sm text-white/70 truncate mt-1 flex items-center gap-1.5">
                    {currentTrack ? (
                      <>
                        <ArtistLinks
                          artists={currentTrack.artists}
                          artistIds={currentTrack.artist_ids}
                          onNavigate={() => setNowPlayingOpen(false)}
                        />
                        {currentTrack.album_id && currentTrack.album_title && (
                          <>
                            <span className="opacity-45">·</span>
                            <button
                              type="button"
                              onClick={() => {
                                setNowPlayingOpen(false);
                                openAlbum(currentTrack.album_id!, currentTrack.album_title);
                              }}
                              className="hover:text-white hover:underline truncate cursor-pointer"
                            >
                              {currentTrack.album_title}
                            </button>
                          </>
                        )}
                      </>
                    ) : (
                      'Выберите трек'
                    )}
                  </div>
                </div>

                {currentTrack && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('like');
                      setHeartPop(true);
                      setTimeout(() => setHeartPop(false), 380);
                      toggleLike(currentTrack);
                    }}
                    className={`glass-btn w-10 h-10 rounded-full flex items-center justify-center spring-press cursor-pointer shrink-0 ${
                      heartPop ? 'animate-heart-pop' : ''
                    } ${trackLiked ? 'text-accent bg-accent/15' : 'text-white/75 hover:text-white'}`}
                    title={trackLiked ? 'В любимых' : 'Добавить в любимые'}
                  >
                    <Heart size={19} fill={trackLiked ? 'currentColor' : 'none'} />
                  </button>
                )}
              </div>

              {/* Interactive Scrubber with Hover Time Pill */}
              <div className="w-full max-w-[390px] xl:max-w-[460px] mb-5">
                <div
                  ref={scrubberRef}
                  onMouseDown={handleScrubberMouseDown}
                  onMouseMove={(e) => {
                    if (!duration) return;
                    setHoverPercent(calculateScrubRatio(e.clientX) * 100);
                  }}
                  onMouseLeave={() => setHoverPercent(null)}
                  className="w-full h-5 flex items-center cursor-pointer relative group"
                >
                  {hoverPercent !== null && duration > 0 && (
                    <div
                      className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-[#12151F]/95 border border-white/15 font-mono text-[10px] text-white shadow-lg"
                      style={{ left: `${hoverPercent}%` }}
                    >
                      {formatDuration(((hoverPercent / 100) * duration) * 1000)}
                    </div>
                  )}
                  <div className="w-full h-1.5 group-hover:h-2 transition-all bg-white/[0.14] rounded-full relative overflow-hidden">
                    <div
                      className="h-full bg-accent rounded-full transition-[width] duration-75"
                      style={{
                        width: `${Math.min(100, Math.max(0, displayedPercent))}%`,
                        boxShadow: '0 0 14px rgba(var(--accent-rgb), 0.72)',
                      }}
                    />
                  </div>
                  <div
                    className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
                    style={{ left: `${Math.min(100, Math.max(0, displayedPercent))}%` }}
                  />
                </div>
                <div className="flex justify-between font-mono text-[11px] text-white/60 tabular-nums mt-0.5">
                  <span>{formatDuration((isScrubbing && scrubPercent !== null ? (scrubPercent / 100) * duration : currentTime) * 1000)}</span>
                  <span>{formatDuration(duration * 1000)}</span>
                </div>
              </div>

              {/* Primary Transport Controls */}
              <div className="flex items-center gap-4 mb-5">
                <button
                  type="button"
                  onClick={toggleShuffle}
                  className={`w-9 h-9 rounded-full flex items-center justify-center spring-press cursor-pointer ${
                    shuffle ? 'glass-btn text-accent bg-accent/15' : 'text-white/60 hover:text-white hover:bg-white/[0.06]'
                  }`}
                  title="Перемешать"
                >
                  <Shuffle size={16} />
                </button>

                <button
                  type="button"
                  onClick={playPrev}
                  className="glass-btn w-11 h-11 rounded-full text-white flex items-center justify-center spring-press cursor-pointer"
                  title="Предыдущий трек"
                >
                  <SkipBack size={20} fill="currentColor" />
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  className="w-14 h-14 rounded-full bg-accent hover:bg-accent-hover text-white flex items-center justify-center border border-white/30 spring-press cursor-pointer"
                  style={{
                    boxShadow:
                      'inset 0 1px 1px rgba(255,255,255,0.42), 0 10px 28px -4px rgba(var(--accent-rgb), 0.65)',
                  }}
                  title={isPlaying ? 'Пауза' : 'Воспроизведение'}
                >
                  {isPlaying ? (
                    <Pause size={24} fill="currentColor" />
                  ) : (
                    <Play size={24} fill="currentColor" className="ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={playNext}
                  className="glass-btn w-11 h-11 rounded-full text-white flex items-center justify-center spring-press cursor-pointer"
                  title="Следующий трек"
                >
                  <SkipForward size={20} fill="currentColor" />
                </button>

                <button
                  type="button"
                  onClick={toggleRepeat}
                  className={`w-9 h-9 rounded-full flex items-center justify-center spring-press cursor-pointer ${
                    repeat !== 'off' ? 'glass-btn text-accent bg-accent/15' : 'text-white/60 hover:text-white hover:bg-white/[0.06]'
                  }`}
                  title="Повтор"
                >
                  {repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
                </button>
              </div>

              {/* Dynamic Accent Volume Slider */}
              <div className="flex items-center gap-3 w-full max-w-[260px]">
                <button
                  type="button"
                  onClick={toggleMute}
                  className="p-1.5 rounded-lg text-white/70 hover:text-white flex items-center cursor-pointer spring-press"
                  title={isMuted || volume === 0 ? 'Включить звук' : 'Без звука'}
                >
                  {isMuted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
                </button>
                <div className="relative flex-1 h-5 flex items-center group">
                  <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-75"
                      style={{
                        width: `${Math.round((isMuted ? 0 : volume) * 100)}%`,
                        boxShadow: '0 0 10px rgba(var(--accent-rgb), 0.5)',
                      }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => setVolume(parseFloat(e.target.value))}
                    aria-label="Громкость"
                    className="absolute inset-0 w-full opacity-0 cursor-pointer"
                  />
                </div>
                <span className="font-mono text-[10px] text-white/55 tabular-nums w-8 text-right">
                  {Math.round((isMuted ? 0 : volume) * 100)}%
                </span>
              </div>
            </div>

            {/* RIGHT COLUMN: Liquid Glass Studio Panel (Cinema Lyrics / Studio Queue) */}
            <div className="glass-panel h-full max-h-[calc(100vh-128px)] min-h-0 flex flex-col rounded-3xl p-6 overflow-hidden">
              <div className="flex items-center justify-between gap-3 mb-4 shrink-0 border-b border-white/[0.08] pb-3.5">
                <div className="glass-chip inline-flex items-center p-1 rounded-2xl bg-white/[0.04] gap-1">
                  <button
                    type="button"
                    onClick={() => setDesktopRightTab('lyrics')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold spring-press cursor-pointer ${
                      desktopRightTab === 'lyrics'
                        ? 'glass-btn bg-accent text-white'
                        : 'text-white/70 hover:text-white'
                    }`}
                  >
                    <Mic2 size={13} />
                    <span>Текст песни</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDesktopRightTab('queue')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold spring-press cursor-pointer ${
                      desktopRightTab === 'queue'
                        ? 'glass-btn bg-accent text-white'
                        : 'text-white/70 hover:text-white'
                    }`}
                  >
                    <ListMusic size={13} />
                    <span>Очередь</span>
                    <span className="font-mono text-[10px] opacity-80">({queue.length})</span>
                  </button>
                </div>

                {desktopRightTab === 'lyrics' && lyrics && (
                  <div className="flex items-center gap-2 shrink-0">
                    {lyrics.is_synced ? (
                      <div className="glass-chip flex items-center gap-1 rounded-full bg-white/[0.05] px-2 py-1">
                        <button
                          type="button"
                          onClick={() => setSyncOffsetMs(syncOffsetMs - 200)}
                          title="Замедлить текст (-0.2с)"
                          className="w-5 h-5 rounded-full flex items-center justify-center text-white/70 hover:text-white cursor-pointer"
                        >
                          <Minus size={11} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setSyncOffsetMs(220)}
                          title="Сбросить тайминг текста"
                          className="font-mono text-[10px] text-white/85 px-1 tabular-nums inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>{syncOffsetMs >= 0 ? `+${(syncOffsetMs / 1000).toFixed(1)}` : (syncOffsetMs / 1000).toFixed(1)}с</span>
                          {syncOffsetMs !== 220 && <RotateCcw size={9} className="text-accent" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSyncOffsetMs(syncOffsetMs + 200)}
                          title="Ускорить текст (+0.2с)"
                          className="w-5 h-5 rounded-full flex items-center justify-center text-white/70 hover:text-white cursor-pointer"
                        >
                          <Plus size={11} />
                        </button>
                      </div>
                    ) : (
                      lyrics.lines.length > 0 && (
                        <span className="glass-chip text-[11px] text-white/70 bg-white/[0.05] px-2.5 py-1 rounded-full">
                          Без синхронизации
                        </span>
                      )
                    )}

                    {lyrics.lines.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const lineText =
                            activeLineIndex >= 0 && lyrics.lines[activeLineIndex]
                              ? lyrics.lines[activeLineIndex].text
                              : lyrics.lines[0]?.text;
                          if (!lineText) return;
                          const quoteText = `«${lineText}» — ${currentTrack?.artists.join(', ')} (${currentTrack?.title})`;
                          navigator.clipboard?.writeText(quoteText).then(() => {
                            setCopiedQuote(true);
                            setTimeout(() => setCopiedQuote(false), 1800);
                          }).catch(() => {});
                        }}
                        title="Скопировать текущую строку"
                        className="glass-btn w-8 h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white spring-press cursor-pointer"
                      >
                        {copiedQuote ? <Check size={14} className="text-emerald-400" /> : <Quote size={13} />}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {desktopRightTab === 'lyrics' ? (
                <div
                  ref={lyricsContainerRef}
                  className="flex-1 min-h-0 overflow-y-auto no-scrollbar pr-2"
                  style={
                    lyrics?.is_synced
                      ? {
                          maskImage:
                            'linear-gradient(to bottom, transparent 0%, black 12%, black 86%, transparent 100%)',
                          WebkitMaskImage:
                            'linear-gradient(to bottom, transparent 0%, black 12%, black 86%, transparent 100%)',
                        }
                      : undefined
                  }
                >
                  {lyricsLoading ? (
                    <div className="flex flex-col items-center justify-center h-full gap-3 text-white/70">
                      <Loader2 size={26} className="animate-spin text-accent" />
                      <span className="text-xs font-mono tracking-wider">ЗАГРУЖАЕМ ТЕКСТ...</span>
                    </div>
                  ) : lyrics && lyrics.lines && lyrics.lines.length > 0 ? (
                    <div className={lyrics.is_synced ? 'py-[18vh] space-y-5 xl:space-y-6' : 'py-2 space-y-3.5'}>
                      {lyrics.lines.map((line, idx) => {
                        const isActive = lyrics.is_synced && idx === activeLineIndex;
                        const isNear = lyrics.is_synced && Math.abs(idx - activeLineIndex) === 1;
                        return (
                          <div
                            key={`${line.time_ms}-${idx}`}
                            ref={isActive ? activeLineRef : null}
                            onClick={() => {
                              if (lyrics.is_synced && line.time_ms !== undefined) seek(line.time_ms / 1000);
                            }}
                            className={`px-2 py-1 origin-left transition-[transform,opacity] duration-300 ease-out ${
                              lyrics.is_synced ? 'cursor-pointer' : ''
                            } ${
                              !lyrics.is_synced
                                ? 'font-body text-[17px] text-white/90 leading-relaxed'
                                : isActive
                                ? 'opacity-100 scale-[1.03]'
                                : isNear
                                ? 'opacity-55 hover:opacity-90 scale-100'
                                : 'opacity-28 hover:opacity-80 scale-100'
                            }`}
                          >
                            <p
                              className={
                                !lyrics.is_synced
                                  ? 'font-body text-[17px] xl:text-[19px] text-white/90'
                                  : isActive
                                  ? 'font-title text-2xl xl:text-[30px] 2xl:text-[32px] font-extrabold text-white leading-snug tracking-tight'
                                  : 'font-title text-lg xl:text-[22px] font-semibold text-white leading-snug tracking-tight'
                              }
                              style={
                                isActive
                                  ? {
                                      textShadow: '0 0 26px rgba(var(--accent-rgb), 0.5)',
                                    }
                                  : undefined
                              }
                            >
                              {line.text}
                            </p>
                            {isActive && (
                              <span
                                className="inline-block mt-2 w-16 h-[3px] rounded-full bg-accent"
                                style={{
                                  boxShadow: '0 0 12px rgba(var(--accent-rgb), 0.85)',
                                }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-full text-white/60 text-center">
                      <div className="glass-btn w-14 h-14 rounded-full flex items-center justify-center mb-3 text-white/50">
                        <Mic2 size={24} />
                      </div>
                      <div className="text-sm font-bold text-white mb-1">Текст пока не добавлен</div>
                      <p className="text-xs max-w-xs text-white/60">
                        Для этой композиции текст песни отсутствует в каталоге и базе LRC.
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar space-y-4 pr-1">
                  {currentTrack && (
                    <div>
                      <div className="text-[11px] font-mono uppercase tracking-wider text-accent font-bold mb-2 px-1">
                        Сейчас играет
                      </div>
                      <div className="glass-chip rounded-2xl bg-accent/15 p-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-xl overflow-hidden bg-dark-surface-container shrink-0 border border-white/15">
                            {currentTrack.cover_uri ? (
                              <img
                                src={formatCoverUrl(currentTrack.cover_uri, '100x100')}
                                alt={currentTrack.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-accent">
                                <Disc size={18} />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white flex items-center min-w-0">
                              <span className="truncate">{currentTrack.title}</span>
                              {censorActive && (
                                <span
                                  title={censorTooltip}
                                  aria-label={censorTooltip}
                                  className="ml-0.5 text-accent font-extrabold shrink-0"
                                >
                                  *
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-white/70 truncate">{currentTrack.artists.join(', ')}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 pr-1">
                          {isPlaying && (
                            <span className="eq-bars">
                              <span />
                              <span />
                              <span />
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-white/75 tabular-nums">
                            {formatDuration(currentTrack.duration_ms)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="text-[11px] font-mono uppercase tracking-wider text-white/50 font-semibold mb-2 px-1">
                      Список очереди · {queue.length}
                    </div>
                    <div className="space-y-1">
                      {queue.map((t, idx) => {
                        const isCur = idx === queueIndex;
                        const rowCensor =
                          censorEnabled && censorDbLoaded && !censorBypassTrackIds[t.id]
                            ? resolveTrackOverride(t)
                            : null;
                        const rowCensorActive = Boolean(rowCensor?.active && rowCensor.entry);
                        const rowCensorTip =
                          rowCensor?.entry?.reason === 'restored'
                            ? 'Восстановлен удалённый трек (FckCensor)'
                            : 'Убраны запикивания (FckCensor)';
                        return (
                          <button
                            key={`${t.id}-${idx}`}
                            type="button"
                            onClick={() => playTrack(t, queue, idx, waveMode)}
                            className={`w-full flex items-center justify-between gap-3 p-2 rounded-xl text-left transition-all cursor-pointer group ${
                              isCur
                                ? 'glass-chip bg-accent/15 text-white'
                                : 'hover:bg-white/[0.06] text-white/75 hover:text-white'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className={`font-mono text-[11px] w-5 text-center shrink-0 tabular-nums ${isCur ? 'text-accent font-bold' : 'text-white/40'}`}>
                                {idx + 1}
                              </span>
                              <div className="w-10 h-10 rounded-lg overflow-hidden bg-dark-surface-container shrink-0 relative border border-white/10">
                                {t.cover_uri ? (
                                  <img src={formatCoverUrl(t.cover_uri, '100x100')} alt="" className="w-full h-full object-cover" />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-white/30">
                                    <Disc size={14} />
                                  </div>
                                )}
                                <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                  <Play size={13} fill="white" className="text-white ml-0.5" />
                                </div>
                              </div>
                              <div className="min-w-0">
                                <div className={`text-[13px] font-semibold flex items-center min-w-0 ${isCur ? 'text-accent' : 'text-white'}`}>
                                  <span className="truncate">{t.title}</span>
                                  {rowCensorActive && (
                                    <span
                                      title={rowCensorTip}
                                      aria-label={rowCensorTip}
                                      className="ml-0.5 text-accent font-bold shrink-0"
                                    >
                                      *
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-white/55 truncate">{t.artists.join(', ')}</div>
                              </div>
                            </div>
                            <span className="font-mono text-[11px] text-white/50 shrink-0 tabular-nums pr-1">
                              {formatDuration(t.duration_ms)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
