import React, { useRef, useCallback, useEffect, useState } from 'react';
import { Play, Pause, SkipForward, SkipBack, Loader2, Radio } from 'lucide-react';
import { usePlayerStore } from '../../store/playerStore';
import { useWindowStore } from '../../store/windowStore';
import { getBestLoadedCoverUrl, preloadTrackCovers } from '../../utils/coverPreload';
import { triggerHaptic } from '../../utils/haptics';

const SKIP_GUARD_MS = 280;
const POST_SWIPE_CLICK_BLOCK_MS = 450;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

interface MobileMiniPlayerProps {
  compact?: boolean;
}

export function MobileMiniPlayer({ compact = false }: MobileMiniPlayerProps) {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const waveMode = usePlayerStore((s) => s.waveMode);
  const playbackSource = usePlayerStore((s) => s.playbackSource);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const currentTrackCensor = usePlayerStore((s) => s.currentTrackCensor);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrev = usePlayerStore((s) => s.playPrev);
  const setNowPlayingOpen = useWindowStore((s) => s.setNowPlayingOpen);

  const censorActive = Boolean(currentTrackCensor?.active);
  const censorTooltip =
    currentTrackCensor?.reason === 'restored'
      ? 'Восстановлен удалённый трек (FckCensor)'
      : 'Убраны запикивания (FckCensor)';

  const containerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const leftIndicatorRef = useRef<HTMLDivElement | null>(null);
  const rightIndicatorRef = useRef<HTMLDivElement | null>(null);

  const lastSkipAtRef = useRef(0);
  const lastSwipeCommitAtRef = useRef(0);
  const lastTouchHandledAtRef = useRef(0);
  const swipeCommitTimerRef = useRef<number | null>(null);

  // Zero-flicker track switch progress reset
  const trackId = currentTrack?.id;
  const [trackSync, setTrackSync] = useState<{
    trackId: string | undefined;
    awaitingReset: boolean;
  }>({ trackId, awaitingReset: false });

  if (trackSync.trackId !== trackId) {
    setTrackSync({ trackId, awaitingReset: Boolean(trackId) });
  }

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;

  useEffect(() => {
    if (!trackSync.awaitingReset) return;
    if (safeDuration > 0 && Number.isFinite(currentTime) && currentTime >= 0 && currentTime <= 2) {
      setTrackSync({ trackId, awaitingReset: false });
      return;
    }
    if (!isLoading && safeDuration > 0 && Number.isFinite(currentTime) && currentTime <= safeDuration) {
      const timer = window.setTimeout(() => {
        setTrackSync((prev) =>
          prev.trackId === trackId ? { trackId, awaitingReset: false } : prev
        );
      }, 180);
      return () => window.clearTimeout(timer);
    }
  }, [trackId, trackSync.awaitingReset, currentTime, safeDuration, isLoading]);

  useEffect(() => {
    return () => {
      if (swipeCommitTimerRef.current) {
        window.clearTimeout(swipeCommitTimerRef.current);
      }
    };
  }, []);

  // Gesture state tracking (zero React re-renders during drag!)
  const gestureState = useRef({
    tracking: false,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0,
    startTime: 0,
    isDragging: false,
    direction: null as 'horizontal' | 'vertical' | null,
    thresholdCrossed: false,
    recentTouches: [] as Array<{ x: number; y: number; t: number }>,
    rafId: 0,
  });

  // Preload neighbor track covers (200x200 + 600x600) so swipe/next switches have zero blank flash
  useEffect(() => {
    const neighbors = [queue[queueIndex + 1], queue[queueIndex + 2], queue[queueIndex - 1]].filter(
      (t): t is NonNullable<typeof t> => Boolean(t)
    );
    if (neighbors.length > 0) {
      preloadTrackCovers(neighbors);
    }
  }, [queue, queueIndex]);

  const progressRatio =
    safeDuration > 0 && !trackSync.awaitingReset && Number.isFinite(currentTime) && currentTime >= 0
      ? clamp01(currentTime / safeDuration)
      : 0;

  const artistsStr = currentTrack ? currentTrack.artists.join(', ') : '';
  const coverUrl = currentTrack?.cover_uri
    ? getBestLoadedCoverUrl(currentTrack.cover_uri, '200x200')
    : '';

  const commitSkip = useCallback(
    (direction: 'next' | 'prev') => {
      const now = performance.now();
      if (now - lastSkipAtRef.current < SKIP_GUARD_MS) return false;
      lastSkipAtRef.current = now;
      if (direction === 'next') {
        playNext();
      } else {
        playPrev();
      }
      return true;
    },
    [playNext, playPrev]
  );

  const handleSafeNextClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      const now = performance.now();
      if (now - lastSwipeCommitAtRef.current < POST_SWIPE_CLICK_BLOCK_MS) return;
      if (now - lastSkipAtRef.current < SKIP_GUARD_MS) return;
      triggerHaptic('light');
      commitSkip('next');
    },
    [commitSkip]
  );

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, [data-mini-controls]')) return;

    const touch = e.touches[0];
    // Safe edge check for iOS back gesture
    if (touch.clientX < 24 || touch.clientX > window.innerWidth - 24) return;

    const state = gestureState.current;
    const now = performance.now();
    state.tracking = true;
    state.startX = touch.clientX;
    state.startY = touch.clientY;
    state.currentX = touch.clientX;
    state.currentY = touch.clientY;
    state.startTime = now;
    state.isDragging = false;
    state.direction = null;
    state.thresholdCrossed = false;
    state.recentTouches = [{ x: touch.clientX, y: touch.clientY, t: now }];

    if (contentRef.current) {
      contentRef.current.style.transition = 'none';
      contentRef.current.style.willChange = 'transform';
    }
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    const state = gestureState.current;
    if (!state.tracking || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const now = performance.now();

    state.currentX = touch.clientX;
    state.currentY = touch.clientY;
    state.recentTouches.push({ x: touch.clientX, y: touch.clientY, t: now });
    if (state.recentTouches.length > 5) state.recentTouches.shift();

    const dx = state.currentX - state.startX;
    const dy = state.currentY - state.startY;

    // Direction locking after 8px
    if (state.direction === null) {
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (absX > 8 || absY > 8) {
        state.isDragging = true;
        state.direction = absX > absY ? 'horizontal' : 'vertical';
      } else {
        return;
      }
    }

    if (!state.isDragging) return;

    // Handle Vertical Swipe Up (Pull to expand Now Playing)
    if (state.direction === 'vertical') {
      if (dy < 0) {
        const pullUpDist = Math.abs(dy);
        const pullProgress = Math.min(1, pullUpDist / 50);

        if (containerRef.current) {
          containerRef.current.style.transform = `translate3d(0, ${dy * 0.4}px, 0) scale(${1 + pullProgress * 0.02})`;
        }

        if (pullUpDist >= 45 && !state.thresholdCrossed) {
          state.thresholdCrossed = true;
          triggerHaptic('selection', { fromTouchMove: true });
        } else if (pullUpDist < 45 && state.thresholdCrossed) {
          state.thresholdCrossed = false;
        }
      }
      return;
    }

    // Handle Horizontal Swipe (Track Switching)
    if (state.direction === 'horizontal') {
      const visualDx = Math.sign(dx) * Math.pow(Math.abs(dx), 0.82) * 1.8;
      const absDist = Math.abs(dx);
      const threshold = 65;

      if (absDist >= threshold && !state.thresholdCrossed) {
        state.thresholdCrossed = true;
        triggerHaptic('selection', { fromTouchMove: true });
      } else if (absDist < threshold && state.thresholdCrossed) {
        state.thresholdCrossed = false;
      }

      const progress = Math.min(1, absDist / threshold);

      if (state.rafId) cancelAnimationFrame(state.rafId);
      state.rafId = requestAnimationFrame(() => {
        if (contentRef.current) {
          contentRef.current.style.transform = `translate3d(${visualDx}px, 0, 0)`;
        }

        if (leftIndicatorRef.current && rightIndicatorRef.current) {
          if (dx > 0) {
            leftIndicatorRef.current.style.opacity = `${progress}`;
            leftIndicatorRef.current.style.transform = `translate3d(${Math.min(dx * 0.3, 16)}px, -50%, 0) scale(${0.8 + progress * 0.25})`;
            rightIndicatorRef.current.style.opacity = '0';
          } else {
            rightIndicatorRef.current.style.opacity = `${progress}`;
            rightIndicatorRef.current.style.transform = `translate3d(${Math.max(dx * 0.3, -16)}px, -50%, 0) scale(${0.8 + progress * 0.25})`;
            leftIndicatorRef.current.style.opacity = '0';
          }
        }
      });
    }
  }, []);

  const handleTouchEnd = useCallback(() => {
    const state = gestureState.current;
    if (!state.tracking) return;
    state.tracking = false;
    lastTouchHandledAtRef.current = performance.now();

    if (state.rafId) cancelAnimationFrame(state.rafId);

    const dx = state.currentX - state.startX;
    const dy = state.currentY - state.startY;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    // 1. Check for pure Tap (< 6px movement)
    if (!state.isDragging && absDx < 6 && absDy < 6) {
      setNowPlayingOpen(true);
      return;
    }

    // 2. Compute velocity
    let vx = 0;
    let vy = 0;
    if (state.recentTouches.length >= 2) {
      const first = state.recentTouches[0];
      const last = state.recentTouches[state.recentTouches.length - 1];
      const dt = Math.max(1, last.t - first.t);
      vx = (last.x - first.x) / dt;
      vy = (last.y - first.y) / dt;
    }

    // 3. Handle Vertical Swipe Up commit
    if (state.direction === 'vertical') {
      if (containerRef.current) {
        containerRef.current.style.transition = 'transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1)';
        containerRef.current.style.transform = 'translate3d(0, 0, 0)';
      }

      if (dy < -40 || (vy < -0.45 && dy < -20)) {
        triggerHaptic('medium');
        setNowPlayingOpen(true);
      }
      state.isDragging = false;
      return;
    }

    // 4. Handle Horizontal Swipe commit
    if (state.direction === 'horizontal') {
      const isFlick = Math.abs(vx) > 0.45 && absDx > 25;
      const reachedThreshold = absDx >= 65;

      if (reachedThreshold || isFlick) {
        const now = performance.now();
        if (now - lastSwipeCommitAtRef.current >= SKIP_GUARD_MS) {
          lastSwipeCommitAtRef.current = now;
          const goingNext = dx < 0 || (isFlick && vx < 0);
          triggerHaptic('light');

          if (contentRef.current) {
            contentRef.current.style.transition = 'transform 0.18s cubic-bezier(0.3, 0, 0.8, 0.15), opacity 0.18s';
            contentRef.current.style.transform = `translate3d(${goingNext ? '-110%' : '110%'}, 0, 0)`;
            contentRef.current.style.opacity = '0';
          }

          if (swipeCommitTimerRef.current) {
            window.clearTimeout(swipeCommitTimerRef.current);
          }

          swipeCommitTimerRef.current = window.setTimeout(() => {
            swipeCommitTimerRef.current = null;
            commitSkip(goingNext ? 'next' : 'prev');

            if (contentRef.current) {
              contentRef.current.style.transition = 'none';
              contentRef.current.style.transform = `translate3d(${goingNext ? '42%' : '-42%'}, 0, 0)`;
              contentRef.current.style.opacity = '0.45';

              requestAnimationFrame(() => {
                if (contentRef.current) {
                  contentRef.current.style.transition = 'transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s';
                  contentRef.current.style.transform = 'translate3d(0, 0, 0)';
                  contentRef.current.style.opacity = '1';
                }
              });
            }
          }, 140);
        } else if (contentRef.current) {
          contentRef.current.style.transition = 'transform 0.24s cubic-bezier(0.2, 0.9, 0.3, 1)';
          contentRef.current.style.transform = 'translate3d(0, 0, 0)';
        }
      } else if (contentRef.current) {
        contentRef.current.style.transition = 'transform 0.24s cubic-bezier(0.2, 0.9, 0.3, 1)';
        contentRef.current.style.transform = 'translate3d(0, 0, 0)';
      }

      if (leftIndicatorRef.current) {
        leftIndicatorRef.current.style.transition = 'opacity 0.2s';
        leftIndicatorRef.current.style.opacity = '0';
      }
      if (rightIndicatorRef.current) {
        rightIndicatorRef.current.style.transition = 'opacity 0.2s';
        rightIndicatorRef.current.style.opacity = '0';
      }
    }

    state.isDragging = false;
  }, [commitSkip, setNowPlayingOpen]);

  const handleContainerClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (target.closest('button, a, input, [data-mini-controls]')) return;
      const now = performance.now();
      // Ignore synthetic click immediately following a touch interaction
      if (now - lastTouchHandledAtRef.current < 450) return;
      if (now - lastSwipeCommitAtRef.current < POST_SWIPE_CLICK_BLOCK_MS) return;
      setNowPlayingOpen(true);
    },
    [setNowPlayingOpen]
  );

  if (!currentTrack) return null;

  return (
    <div
      ref={containerRef}
      onClick={handleContainerClick}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      className={`relative overflow-hidden rounded-2xl glass-surface flex items-center justify-between gap-2 cursor-pointer select-none touch-pan-y ${
        compact ? 'px-2.5 py-1' : 'px-gutter-md py-gutter-sm'
      }`}
      style={{
        willChange: 'transform',
        background:
          'linear-gradient(135deg, rgba(var(--dynamic-accent-rgb), 0.14), rgba(21, 24, 34, 0.88) 55%)',
      }}
      aria-label="Мини-плеер: текущий трек (свайп вверх — открыть, свайп влево/вправо — переключить)"
    >
      {/* Background Revealed Indicator: Previous Track (Left) */}
      <div
        ref={leftIndicatorRef}
        className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 flex items-center gap-1.5 text-accent opacity-0 z-0"
      >
        <div className="w-8 h-8 rounded-full bg-accent/20 border border-accent/40 flex items-center justify-center shadow-lg">
          <SkipBack size={16} className="text-accent" />
        </div>
        <span className="font-label text-[11px] font-semibold text-accent uppercase tracking-wider">
          Пред.
        </span>
      </div>

      {/* Background Revealed Indicator: Next Track (Right) */}
      <div
        ref={rightIndicatorRef}
        className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 flex items-center gap-1.5 text-accent opacity-0 z-0"
      >
        <span className="font-label text-[11px] font-semibold text-accent uppercase tracking-wider">
          След.
        </span>
        <div className="w-8 h-8 rounded-full bg-accent/20 border border-accent/40 flex items-center justify-center shadow-lg">
          <SkipForward size={16} className="text-accent" />
        </div>
      </div>

      {/* Swipable Track Link & Info Content */}
      <div
        ref={contentRef}
        className={`relative z-10 flex items-center min-w-0 flex-1 pointer-events-none ${
          compact ? 'gap-2.5' : 'gap-gutter-md'
        }`}
      >
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={currentTrack.title}
            decoding="async"
            fetchPriority="high"
            className={`${
              compact ? 'w-9 h-9' : 'w-11 h-11'
            } rounded-md object-cover shrink-0 bg-dark-surface-container shadow-md border border-dark-outline-variant/40`}
          />
        ) : (
          <div
            className={`${
              compact ? 'w-9 h-9' : 'w-11 h-11'
            } rounded-md bg-dark-surface-container flex items-center justify-center shrink-0 border border-dark-outline-variant/40 text-accent`}
          >
            <Radio size={compact ? 17 : 20} />
          </div>
        )}

        <div className="flex flex-col min-w-0">
          <span className="font-title text-label-lg text-dark-on-surface font-semibold flex items-center min-w-0 leading-tight">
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
          </span>
          <span className="font-body text-label-md text-muted truncate leading-tight mt-0.5">
            {artistsStr} · {playbackSource || (waveMode ? 'Моя Волна' : 'YM')}
          </span>
        </div>
      </div>

      {/* Transport Controls (44px touch targets; isolated from drag gestures) */}
      <div
        data-mini-controls="true"
        className="relative z-20 flex items-center gap-0.5 shrink-0"
        onTouchStart={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            triggerHaptic('light');
            togglePlay();
          }}
          aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
          className="w-11 h-11 rounded-full flex items-center justify-center spring-press cursor-pointer"
        >
          <span className="w-9 h-9 rounded-full bg-dark-on-surface text-dark-surface flex items-center justify-center shadow-md">
            {isLoading ? (
              <Loader2 size={16} className="animate-spin text-dark-surface" />
            ) : isPlaying ? (
              <Pause size={17} fill="currentColor" />
            ) : (
              <Play size={17} fill="currentColor" className="ml-0.5" />
            )}
          </span>
        </button>

        <button
          type="button"
          onClick={handleSafeNextClick}
          aria-label="Следующий трек"
          className="w-11 h-11 rounded-full flex items-center justify-center text-dark-on-surface hover:text-accent spring-press cursor-pointer"
        >
          <SkipForward size={19} />
        </button>
      </div>

      {/* Built-in 2px GPU Progress Line (zero layout thrash / zero track-switch flicker) */}
      <div className="absolute bottom-0 left-gutter-md right-gutter-md h-[2px] bg-white/10 rounded-full overflow-hidden pointer-events-none z-10">
        <div
          className="h-full w-full rounded-full origin-left will-change-transform"
          style={{
            transform: `scaleX(${progressRatio})`,
            transformOrigin: 'left center',
            backgroundColor: 'var(--dynamic-accent)',
          }}
        />
      </div>
    </div>
  );
}

export default MobileMiniPlayer;
