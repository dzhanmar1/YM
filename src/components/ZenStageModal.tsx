import React, { useEffect, useRef, useState, useCallback } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Heart,
  X,
  Disc,
  Mic2,
} from 'lucide-react';
import { useWindowStore } from '../store/windowStore';
import { usePlayerStore } from '../store/playerStore';
import { useLyricsStore } from '../store/lyricsStore';
import { useViewportMode } from '../hooks/useIsMobile';
import { WaveVisualizerOrb } from './WaveVisualizerOrb';
import { formatCoverUrl } from '../types';
import { triggerHaptic } from '../utils/haptics';
import { getCurrentAudioTime } from '../utils/audioBridge';

const SKIP_TAP_GUARD_MS = 240;

export function ZenStageModal() {
  const zenStageOpen = useWindowStore((s) => s.zenStageOpen);
  const setZenStageOpen = useWindowStore((s) => s.setZenStageOpen);
  if (!zenStageOpen) return null;
  return <ZenStageContent onClose={() => setZenStageOpen(false)} />;
}

function ZenStageContent({ onClose }: { onClose: () => void }) {
  const { isMobile, isMobileLandscape } = useViewportMode();
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const waveMode = usePlayerStore((s) => s.waveMode);
  const playbackSource = usePlayerStore((s) => s.playbackSource);
  const likedIds = usePlayerStore((s) => s.likedIds);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrev = usePlayerStore((s) => s.playPrev);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const startWave = usePlayerStore((s) => s.startWave);

  const lyrics = useLyricsStore((s) => s.lyrics);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [showLyrics, setShowLyrics] = useState(true);
  const [heartPop, setHeartPop] = useState(false);
  const [slideDir, setSlideDir] = useState<'next' | 'prev'>('next');

  const idleTimerRef = useRef<number | null>(null);
  const prevTrackIdRef = useRef<string | undefined>(currentTrack?.id);
  const prevQueueIndexRef = useRef<number>(queueIndex);
  const lastSkipAtRef = useRef<number>(0);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const isDismissingRef = useRef(false);
  const dragStateRef = useRef({
    active: false,
    startY: 0,
    startX: 0,
    dy: 0,
    lastY: 0,
    lastT: 0,
    velocityY: 0,
    horizontal: false,
  });

  const handleSafePrev = useCallback(() => {
    const now = performance.now();
    if (now - lastSkipAtRef.current < SKIP_TAP_GUARD_MS) return;
    lastSkipAtRef.current = now;
    triggerHaptic('light');
    playPrev();
  }, [playPrev]);

  const handleSafeNext = useCallback(() => {
    const now = performance.now();
    if (now - lastSkipAtRef.current < SKIP_TAP_GUARD_MS) return;
    lastSkipAtRef.current = now;
    triggerHaptic('light');
    playNext();
  }, [playNext]);

  // Escape key closes Zen Stage
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // High-frequency 60ms audio clock polling so Zen lyrics stay in tight sync even on iOS/PWA
  useEffect(() => {
    if (!isPlaying || !lyrics?.is_synced || !showLyrics) return;
    const syncOnce = () => {
      const t = getCurrentAudioTime();
      if (t !== null && Number.isFinite(t)) {
        useLyricsStore.getState().updateActiveLine(t * 1000);
      }
    };
    syncOnce();
    const timer = window.setInterval(syncOnce, 60);
    return () => window.clearInterval(timer);
  }, [isPlaying, lyrics?.is_synced, showLyrics]);

  const dismissAnimated = () => {
    if (isDismissingRef.current) return;
    isDismissingRef.current = true;
    const el = rootRef.current;
    if (el) {
      el.style.transition = 'transform 0.24s cubic-bezier(0.32, 0, 0.67, 0), opacity 0.22s ease-out';
      el.style.transform = 'translate3d(0, 100%, 0)';
      el.style.opacity = '0';
      window.setTimeout(onClose, 235);
    } else {
      onClose();
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isDismissingRef.current || e.touches.length !== 1) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input')) return;
    const touch = e.touches[0];
    const now = performance.now();
    dragStateRef.current = {
      active: true,
      startY: touch.clientY,
      startX: touch.clientX,
      dy: 0,
      lastY: touch.clientY,
      lastT: now,
      velocityY: 0,
      horizontal: false,
    };
    if (rootRef.current) {
      rootRef.current.style.transition = 'none';
      rootRef.current.style.animation = 'none';
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active || st.horizontal || isDismissingRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const rawDy = touch.clientY - st.startY;
    const rawDx = touch.clientX - st.startX;

    if (st.dy === 0 && Math.abs(rawDx) > Math.abs(rawDy) && Math.abs(rawDx) > 10) {
      st.horizontal = true;
      st.active = false;
      return;
    }

    const now = performance.now();
    const dt = now - st.lastT;
    if (dt > 0) {
      st.velocityY = (touch.clientY - st.lastY) / dt;
    }
    st.lastY = touch.clientY;
    st.lastT = now;

    if (rawDy > 8) {
      st.dy = rawDy;
      if (rootRef.current) {
        const progress = Math.min(1, rawDy / 420);
        rootRef.current.style.transform = `translate3d(0, ${rawDy}px, 0)`;
        rootRef.current.style.opacity = String(1 - progress * 0.35);
      }
    }
  };

  const handleTouchEnd = () => {
    const st = dragStateRef.current;
    if (!st.active) return;
    st.active = false;
    if (st.dy > 95 || (st.dy > 45 && st.velocityY > 0.5)) {
      triggerHaptic('selection');
      dismissAnimated();
    } else if (rootRef.current) {
      rootRef.current.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease';
      rootRef.current.style.transform = 'translate3d(0, 0, 0)';
      rootRef.current.style.opacity = '1';
    }
  };

  // Track directional transition (for spatial track card & queue horizon motion)
  useEffect(() => {
    const prevId = prevTrackIdRef.current;
    const prevIdx = prevQueueIndexRef.current;
    if (currentTrack?.id && prevId && currentTrack.id !== prevId) {
      setSlideDir(queueIndex < prevIdx ? 'prev' : 'next');
    }
    prevTrackIdRef.current = currentTrack?.id;
    prevQueueIndexRef.current = queueIndex;
  }, [currentTrack?.id, queueIndex]);

  // Subtle auto-dimming of chrome controls when mouse is idle
  const bumpControlsActivity = () => {
    setControlsVisible(true);
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3200);
  };

  useEffect(() => {
    bumpControlsActivity();
    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
  }, []);

  const coverUrl = currentTrack?.cover_uri ? formatCoverUrl(currentTrack.cover_uri, '200x200') : null;
  const trackLiked = currentTrack ? likedIds.has(currentTrack.id) : false;

  const prevQueueTrack = queueIndex > 0 && queue[queueIndex - 1] ? queue[queueIndex - 1] : null;
  const upcomingTracks = queue.slice(queueIndex + 1, queueIndex + 3);

  const lines = lyrics?.is_synced ? lyrics.lines : [];
  const hasSyncedLyrics = showLyrics && lines.length > 0 && activeLineIndex >= 0 && activeLineIndex < lines.length;
  const prevLineText = hasSyncedLyrics && activeLineIndex > 0 ? lines[activeLineIndex - 1]?.text : null;
  const activeLine = hasSyncedLyrics ? lines[activeLineIndex] : null;
  const nextLine = hasSyncedLyrics && activeLineIndex + 1 < lines.length ? lines[activeLineIndex + 1] : null;
  const lineDurationMs = activeLine
    ? Math.max(1500, Math.min(9000, nextLine ? nextLine.time_ms - activeLine.time_ms : 4500))
    : 4000;

  const activeWords = activeLine ? activeLine.text.trim().split(/\s+/) : [];
  const useWordStagger = activeWords.length > 0 && activeWords.length <= 16;

  const handleOrbToggle = () => {
    triggerHaptic('light');
    if (!currentTrack && !isPlaying) {
      startWave();
    } else {
      togglePlay();
    }
  };

  const handleLikeClick = () => {
    if (!currentTrack) return;
    triggerHaptic('like');
    setHeartPop(true);
    setTimeout(() => setHeartPop(false), 380);
    toggleLike(currentTrack);
  };

  const handleEmptySpaceMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isTauri() || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, [data-no-drag]')) return;
    getCurrentWindow().startDragging().catch(() => {});
  };

  const handleEmptySpaceDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isTauri()) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, [data-no-drag]')) return;
    getCurrentWindow().toggleMaximize().catch(() => {});
  };

  // Dedicated Horizontal Landscape Stage for rotated phones (360-430px height, zero overlap)
  if (isMobileLandscape) {
    return (
      <div
        ref={rootRef}
        className="fixed inset-0 z-[96] bg-[#07090F] text-white flex overflow-hidden select-none animate-fade-in"
        style={{
          paddingTop: 'max(8px, var(--sat, 0px))',
          paddingBottom: 'max(10px, var(--sab, 0px))',
          paddingLeft: 'max(14px, var(--sal, 0px))',
          paddingRight: 'max(14px, var(--sar, 0px))',
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        <div className="w-full h-full max-w-4xl mx-auto grid grid-cols-[minmax(170px,38%)_minmax(0,1fr)] items-center gap-4">
          {/* Left Stage: Centered Reactive Orb */}
          <div className="h-full min-h-0 flex items-center justify-center">
            <div
              data-no-drag
              className="w-[min(230px,68dvh,35vw)] aspect-square flex items-center justify-center"
            >
              <WaveVisualizerOrb
                onTogglePlay={handleOrbToggle}
                isPlaying={isPlaying}
                hideCenterButton={true}
                showAmbientBackground={true}
                className="max-w-full"
              />
            </div>
          </div>

          {/* Right Stage: Header Actions + Compact Lyrics/Title + Space-Fused Capsule */}
          <div className="min-w-0 h-full min-h-0 flex flex-col justify-between gap-2 py-0.5">
            {/* Top-right compact buttons (44px touch targets) */}
            <header className="relative z-30 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setShowLyrics((v) => !v);
                }}
                aria-pressed={showLyrics}
                aria-label={showLyrics ? 'Скрыть текст' : 'Показать текст'}
                title={showLyrics ? 'Скрыть текст' : 'Показать текст'}
                className={`min-w-[44px] h-11 px-3 rounded-full inline-flex items-center justify-center gap-1.5 border text-xs font-medium spring-press cursor-pointer backdrop-blur-md transition-colors ${
                  showLyrics
                    ? 'bg-white/[0.1] border-white/[0.2] text-white'
                    : 'bg-white/[0.04] border-white/[0.08] text-white/60 hover:text-white'
                }`}
              >
                <Mic2 size={15} />
                <span>Текст</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onClose();
                }}
                aria-label="Выйти из режима Живое ядро"
                title="Выйти (Esc)"
                className="w-11 h-11 rounded-full inline-flex items-center justify-center bg-white/[0.06] hover:bg-white/[0.14] border border-white/[0.12] text-white/85 hover:text-white spring-press cursor-pointer backdrop-blur-md"
              >
                <X size={17} />
              </button>
            </header>

            {/* Center Kinetic Lyrics / Focused Track Info */}
            <div className="relative z-20 flex-1 min-h-0 flex flex-col justify-center items-start text-left overflow-hidden px-1 pointer-events-none">
              {hasSyncedLyrics && activeLine ? (
                <div className="w-full flex flex-col items-start justify-center gap-1">
                  <p className="font-title text-xs text-white/38 line-clamp-1 min-h-[16px] w-full">
                    {prevLineText || '\u00A0'}
                  </p>

                  <div
                    key={`zen-land-line-${activeLineIndex}`}
                    className="animate-zen-lyric-enter flex flex-col items-start gap-1.5 max-w-full"
                  >
                    <p
                      className="font-title text-lg font-extrabold text-white leading-snug tracking-tight line-clamp-2"
                      style={{
                        textShadow:
                          '0 0 24px rgba(var(--accent-rgb), 0.45), 0 4px 16px rgba(0, 0, 0, 0.85)',
                      }}
                    >
                      {useWordStagger
                        ? activeWords.map((word, wIdx) => (
                            <React.Fragment key={wIdx}>
                              <span
                                className="animate-zen-word"
                                style={{ animationDelay: `${Math.min(wIdx * 24, 300)}ms` }}
                              >
                                {word}
                              </span>
                              {wIdx < activeWords.length - 1 ? ' ' : ''}
                            </React.Fragment>
                          ))
                        : activeLine.text}
                    </p>

                    <div className="w-24 h-[2px] rounded-full bg-white/[0.12] overflow-hidden">
                      <div
                        key={`zen-land-prog-${activeLineIndex}`}
                        className="h-full w-full rounded-full bg-accent animate-zen-progress"
                        style={{
                          animationDuration: `${lineDurationMs}ms`,
                          animationPlayState: isPlaying ? 'running' : 'paused',
                          boxShadow: '0 0 10px rgba(var(--accent-rgb), 0.85)',
                        }}
                      />
                    </div>
                  </div>

                  <p className="font-title text-xs text-white/45 line-clamp-1 min-h-[16px] w-full">
                    {nextLine?.text || '\u00A0'}
                  </p>
                </div>
              ) : (
                <div className="w-full flex flex-col items-start justify-center gap-1">
                  <h2 className="font-display text-lg font-bold text-white leading-snug line-clamp-2">
                    {currentTrack?.title || 'Живое ядро'}
                  </h2>
                  <p className="font-body text-sm text-white/65 truncate max-w-full">
                    {currentTrack ? currentTrack.artists.join(', ') : 'Нажмите на сферу, чтобы запустить волну'}
                  </p>
                </div>
              )}
            </div>

            {/* Bottom Space-Fused Capsule Controls */}
            <footer className="relative z-30 shrink-0 flex items-center justify-start">
              <div
                data-no-drag
                className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full border border-white/[0.12] backdrop-blur-md max-w-full"
                style={{
                  background:
                    'radial-gradient(ellipse 85% 95% at 50% 0%, rgba(var(--accent-rgb), 0.22) 0%, rgba(255, 255, 255, 0.04) 72%)',
                  boxShadow:
                    'inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 12px 32px -10px rgba(0, 0, 0, 0.45)',
                }}
              >
                {currentTrack && (
                  <div
                    key={`zen-land-track-${currentTrack.id}`}
                    className={`inline-flex items-center gap-2 min-w-0 ${
                      slideDir === 'prev' ? 'animate-zen-slide-prev' : 'animate-zen-slide-next'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-full overflow-hidden bg-white/[0.06] border border-white/15 shrink-0 flex items-center justify-center">
                      {coverUrl ? (
                        <img
                          src={coverUrl}
                          alt={currentTrack.title}
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Disc size={14} className="text-accent" />
                      )}
                    </div>
                    <div className="min-w-0 text-left pr-0.5">
                      <div className="font-title text-xs font-bold text-white truncate max-w-[140px]">
                        {currentTrack.title}
                      </div>
                      <div className="text-[11px] text-white/60 truncate max-w-[140px]">
                        {currentTrack.artists.join(', ')}
                      </div>
                    </div>
                  </div>
                )}

                {currentTrack && <div className="w-px h-5 bg-white/[0.12] shrink-0" />}

                <div className="inline-flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleSafePrev}
                    aria-label="Предыдущий трек"
                    className="w-11 h-11 rounded-full flex items-center justify-center text-white/80 hover:text-white spring-press cursor-pointer"
                  >
                    <SkipBack size={17} fill="currentColor" />
                  </button>

                  <button
                    type="button"
                    onClick={handleOrbToggle}
                    aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
                    className="w-11 h-11 rounded-full bg-accent/90 hover:bg-accent text-white flex items-center justify-center border border-white/25 shadow-[0_0_18px_rgba(var(--accent-rgb),0.50)] spring-press cursor-pointer"
                  >
                    {isPlaying ? (
                      <Pause size={17} fill="currentColor" />
                    ) : (
                      <Play size={17} fill="currentColor" className="ml-0.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleSafeNext}
                    aria-label="Следующий трек"
                    className="w-11 h-11 rounded-full flex items-center justify-center text-white/80 hover:text-white spring-press cursor-pointer"
                  >
                    <SkipForward size={17} fill="currentColor" />
                  </button>

                  {currentTrack && (
                    <button
                      type="button"
                      onClick={handleLikeClick}
                      aria-label={trackLiked ? 'Убрать из любимого' : 'Нравится'}
                      className={`w-11 h-11 rounded-full flex items-center justify-center spring-press cursor-pointer ${
                        heartPop ? 'animate-heart-pop' : ''
                      } ${trackLiked ? 'text-accent' : 'text-white/70 hover:text-white'}`}
                    >
                      <Heart size={16} fill={trackLiked ? 'currentColor' : 'none'} />
                    </button>
                  )}
                </div>
              </div>
            </footer>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[96] bg-[#07090F] text-white grid grid-rows-[auto_1fr_auto] overflow-hidden select-none animate-fade-in"
      onMouseMove={bumpControlsActivity}
      onMouseDown={handleEmptySpaceMouseDown}
      onDoubleClick={handleEmptySpaceDoubleClick}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* Mobile swipe-down affordance bar */}
      {isMobile && (
        <div className="fixed top-0 left-0 right-0 z-30 flex justify-center pt-[max(10px,var(--sat,0px))] pointer-events-none">
          <span className="w-10 h-1 rounded-full bg-white/30" />
        </div>
      )}

      {/* Top Minimal Translucent Controls Only */}
      <header
        className={`relative z-30 flex items-center justify-end px-4 sm:px-7 pt-[max(10px,var(--sat,0px))] sm:pt-[max(14px,calc(var(--sat,0px)+8px))] pb-1 transition-opacity duration-500 ${
          controlsVisible ? 'opacity-90' : 'opacity-25 hover:opacity-100'
        }`}
      >
        <div data-no-drag className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setShowLyrics((v) => !v);
            }}
            aria-pressed={showLyrics}
            title={showLyrics ? 'Скрыть текст' : 'Показать текст'}
            className={`${
              isMobile ? 'w-11 h-11' : 'h-9 px-3'
            } rounded-full inline-flex items-center justify-center gap-1.5 border text-xs font-medium spring-press cursor-pointer backdrop-blur-md transition-colors ${
              showLyrics
                ? 'bg-white/[0.08] border-white/[0.16] text-white'
                : 'bg-white/[0.04] border-white/[0.08] text-white/55 hover:text-white'
            }`}
          >
            <Mic2 size={14} />
            {!isMobile && <span>Текст</span>}
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onClose();
            }}
            aria-label="Выйти из режима Живое ядро"
            title="Выйти (Esc)"
            className={`${
              isMobile ? 'w-11 h-11' : 'h-9 px-3'
            } rounded-full inline-flex items-center justify-center gap-1.5 bg-white/[0.05] hover:bg-white/[0.13] border border-white/[0.10] text-xs font-medium text-white/80 hover:text-white spring-press cursor-pointer backdrop-blur-md`}
          >
            <X size={15} />
            {!isMobile && <span>Выйти</span>}
          </button>
        </div>
      </header>

      {/* Center Stage: Strictly Fixed Orb Slot + Independent Kinetic Lyrics Slot */}
      <main className="relative z-10 min-h-0 flex flex-col items-center justify-between px-5 lg:px-10 pt-[1vh] pb-2">
        {/* Fixed Orb Slot (position & size NEVER shift with or without lyrics) */}
        <div className="flex-1 min-h-0 w-full flex items-center justify-center">
          <div
            data-no-drag
            className="w-[min(275px,62vw,34vh)] sm:w-[min(390px,42vh)] lg:w-[min(450px,46vh)] xl:w-[min(510px,50vh)] aspect-square flex items-center justify-center"
          >
            <WaveVisualizerOrb
              onTogglePlay={handleOrbToggle}
              isPlaying={isPlaying}
              hideCenterButton={true}
              showAmbientBackground={true}
              className="max-w-full"
            />
          </div>
        </div>

        {/* Dedicated Spatial Lyrics Slot (fixed height, never moves the orb or collides with bottom dock) */}
        <div className="relative z-20 h-[92px] sm:h-[114px] lg:h-[132px] shrink-0 max-w-2xl lg:max-w-4xl xl:max-w-5xl w-full flex flex-col items-center justify-center text-center pointer-events-none px-2">
          {hasSyncedLyrics && activeLine && (
            <div className="w-full flex flex-col items-center justify-center gap-1.5 lg:gap-2">
              <p className="font-title text-xs sm:text-sm lg:text-base text-white/35 line-clamp-1 transition-opacity duration-300 min-h-[18px]">
                {prevLineText || '\u00A0'}
              </p>

              <div
                key={`zen-line-${activeLineIndex}`}
                className="animate-zen-lyric-enter flex flex-col items-center gap-1.5 lg:gap-2.5 max-w-full"
              >
                <p
                  className="font-title text-lg sm:text-2xl lg:text-3xl xl:text-[38px] font-extrabold text-white leading-snug tracking-tight"
                  style={{
                    textShadow:
                      '0 0 28px rgba(var(--accent-rgb), 0.50), 0 4px 20px rgba(0, 0, 0, 0.85)',
                  }}
                >
                  {useWordStagger
                    ? activeWords.map((word, wIdx) => (
                        <React.Fragment key={wIdx}>
                          <span
                            className="animate-zen-word"
                            style={{ animationDelay: `${Math.min(wIdx * 28, 360)}ms` }}
                          >
                            {word}
                          </span>
                          {wIdx < activeWords.length - 1 ? ' ' : ''}
                        </React.Fragment>
                      ))
                    : activeLine.text}
                </p>

                <div className="w-24 sm:w-32 lg:w-40 h-[2px] rounded-full bg-white/[0.10] overflow-hidden">
                  <div
                    key={`zen-prog-${activeLineIndex}`}
                    className="h-full w-full rounded-full bg-accent animate-zen-progress"
                    style={{
                      animationDuration: `${lineDurationMs}ms`,
                      animationPlayState: isPlaying ? 'running' : 'paused',
                      boxShadow: '0 0 10px rgba(var(--accent-rgb), 0.85)',
                    }}
                  />
                </div>
              </div>

              <p className="font-title text-xs sm:text-sm lg:text-base text-white/42 line-clamp-1 transition-opacity duration-300 min-h-[18px]">
                {nextLine?.text || '\u00A0'}
              </p>
            </div>
          )}
        </div>
      </main>

      {/* Bottom Spatial Horizon: Queue Ghosts + Space-Fused Track Card & Compact Controls */}
      <footer
        className={`relative z-30 shrink-0 px-4 pb-[calc(18px+var(--sab,0px))] pt-1 flex items-center justify-center transition-opacity duration-500 ${
          controlsVisible ? 'opacity-100' : 'opacity-70 hover:opacity-100'
        }`}
      >
        <div data-no-drag className="flex items-center justify-center gap-2 sm:gap-3.5 max-w-full">
          {/* Previous Queue Track Ghost */}
          {prevQueueTrack && (
            <button
              type="button"
              onClick={handleSafePrev}
              title={`Назад: ${prevQueueTrack.title}`}
              className="group relative hidden sm:flex w-9 h-9 lg:w-10 lg:h-10 rounded-xl overflow-hidden border border-white/[0.12] bg-white/[0.04] opacity-40 hover:opacity-95 scale-90 hover:scale-100 transition-[opacity,transform] duration-300 cursor-pointer shrink-0 items-center justify-center backdrop-blur-md"
            >
              {prevQueueTrack.cover_uri ? (
                <img
                  src={formatCoverUrl(prevQueueTrack.cover_uri, '100x100')}
                  alt={prevQueueTrack.title}
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Disc size={14} className="text-white/60" />
              )}
              <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap px-2 py-0.5 rounded-md bg-[#0B0E17]/90 border border-white/15 text-[10px] font-medium text-white/90 shadow-lg">
                {prevQueueTrack.title}
              </span>
            </button>
          )}

          {/* Center Space-Fused Capsule (Track Card illuminated by space + compact controls) */}
          <div
            className="inline-flex items-center gap-2 sm:gap-3.5 px-3 sm:px-4 py-1.5 sm:py-2 rounded-full border border-white/[0.12] backdrop-blur-md max-w-[calc(100vw-24px)]"
            style={{
              background:
                'radial-gradient(ellipse 85% 95% at 50% 0%, rgba(var(--accent-rgb), 0.22) 0%, rgba(255, 255, 255, 0.04) 72%)',
              boxShadow:
                'inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 12px 32px -10px rgba(0, 0, 0, 0.45), 0 0 28px -12px rgba(var(--accent-rgb), 0.36)',
            }}
          >
            {currentTrack && (
              <div
                key={`zen-track-${currentTrack.id}`}
                className={`inline-flex items-center gap-2.5 min-w-0 ${
                  slideDir === 'prev' ? 'animate-zen-slide-prev' : 'animate-zen-slide-next'
                }`}
              >
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full overflow-hidden bg-white/[0.06] border border-white/15 shrink-0 flex items-center justify-center">
                  {coverUrl ? (
                    <img
                      src={coverUrl}
                      alt={currentTrack.title}
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Disc size={15} className="text-accent" />
                  )}
                </div>
                <div className="min-w-0 text-left pr-0.5">
                  <div className="font-title text-xs sm:text-[13px] font-bold text-white truncate max-w-[100px] sm:max-w-[190px] lg:max-w-[230px]">
                    {currentTrack.title}
                  </div>
                  <div className="text-[11px] text-white/60 truncate max-w-[100px] sm:max-w-[190px] lg:max-w-[230px]">
                    {currentTrack.artists.join(', ')}
                  </div>
                </div>
              </div>
            )}

            {currentTrack && <div className="w-px h-5 bg-white/[0.12] shrink-0" />}

            {/* Compact Space-Integrated Transport */}
            <div className="inline-flex items-center gap-0.5 sm:gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleSafePrev}
                aria-label="Предыдущий трек"
                className={`${
                  isMobile ? 'w-11 h-11' : 'w-8 h-8'
                } rounded-full flex items-center justify-center text-white/75 hover:text-white spring-press cursor-pointer`}
              >
                <SkipBack size={16} fill="currentColor" />
              </button>

              <button
                type="button"
                onClick={handleOrbToggle}
                aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
                className={`${
                  isMobile ? 'w-11 h-11' : 'w-9 h-9'
                } rounded-full bg-accent/85 hover:bg-accent text-white flex items-center justify-center border border-white/25 shadow-[0_0_18px_rgba(var(--accent-rgb),0.50)] spring-press cursor-pointer`}
              >
                {isPlaying ? (
                  <Pause size={16} fill="currentColor" />
                ) : (
                  <Play size={16} fill="currentColor" className="ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={handleSafeNext}
                aria-label="Следующий трек"
                className={`${
                  isMobile ? 'w-11 h-11' : 'w-8 h-8'
                } rounded-full flex items-center justify-center text-white/75 hover:text-white spring-press cursor-pointer`}
              >
                <SkipForward size={16} fill="currentColor" />
              </button>

              {currentTrack && (
                <button
                  type="button"
                  onClick={handleLikeClick}
                  aria-label={trackLiked ? 'Убрать из любимого' : 'Нравится'}
                  className={`${
                    isMobile ? 'w-11 h-11' : 'w-8 h-8'
                  } rounded-full flex items-center justify-center spring-press cursor-pointer ${
                    heartPop ? 'animate-heart-pop' : ''
                  } ${trackLiked ? 'text-accent' : 'text-white/65 hover:text-white'}`}
                >
                  <Heart size={15} fill={trackLiked ? 'currentColor' : 'none'} />
                </button>
              )}
            </div>
          </div>

          {/* Upcoming Spatial Queue Horizon */}
          {upcomingTracks.map((nextTrack, offset) => {
            const targetIndex = queueIndex + 1 + offset;
            return (
              <button
                key={`${nextTrack.id}-${targetIndex}`}
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  playTrack(nextTrack, queue, targetIndex, waveMode, playbackSource);
                }}
                title={`Далее: ${nextTrack.title}`}
                className={`group relative rounded-xl overflow-hidden border border-white/[0.12] bg-white/[0.04] transition-[opacity,transform] duration-300 cursor-pointer shrink-0 items-center justify-center backdrop-blur-md ${
                  offset === 0
                    ? 'hidden sm:flex w-9 h-9 lg:w-10 lg:h-10 opacity-45 hover:opacity-95 scale-95 hover:scale-105'
                    : 'hidden md:flex w-8 h-8 lg:w-9 lg:h-9 opacity-25 hover:opacity-85 scale-90 hover:scale-100'
                }`}
              >
                {nextTrack.cover_uri ? (
                  <img
                    src={formatCoverUrl(nextTrack.cover_uri, '100x100')}
                    alt={nextTrack.title}
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Disc size={13} className="text-white/55" />
                )}
                <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap px-2 py-0.5 rounded-md bg-[#0B0E17]/90 border border-white/15 text-[10px] font-medium text-white/90 shadow-lg">
                  {nextTrack.title}
                </span>
              </button>
            );
          })}
        </div>
      </footer>
    </div>
  );
}

export default ZenStageModal;
