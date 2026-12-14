import React, { useState, useRef, useCallback, useEffect } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Repeat,
  Repeat1,
  Shuffle,
  Heart,
  Disc,
  ThumbsDown,
  Loader2,
  Mic2,
  ListMusic,
  Sliders,
  Maximize2,
  Download,
  CheckCircle2,
} from 'lucide-react';
import { usePlayerStore } from '../store/playerStore';
import { useWindowStore } from '../store/windowStore';
import { useEqualizerStore } from '../store/equalizerStore';
import { VolumeControl } from './VolumeControl';
import { ArtistLinks } from './ArtistLinks';
import { formatDuration } from '../types';
import { getBestLoadedCoverUrl } from '../utils/coverPreload';
import { triggerHaptic } from '../utils/haptics';

const SKIP_GUARD_MS = 220;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

interface PlayerScrubberProps {
  trackId?: string;
  hasTrack: boolean;
  duration: number;
  isLoading: boolean;
  seek: (time: number) => void;
}

function PlayerScrubber({ trackId, hasTrack, duration, isLoading, seek }: PlayerScrubberProps) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [pendingSeekRatio, setPendingSeekRatio] = useState<number | null>(null);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [trackSync, setTrackSync] = useState<{
    trackId: string | undefined;
    awaitingReset: boolean;
  }>({ trackId, awaitingReset: false });

  const scrubberRef = useRef<HTMLDivElement>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const pendingSeekTimerRef = useRef<number | null>(null);

  // Immediately clamp progress to 0 on track switch before paint (no 100% flash)
  if (trackSync.trackId !== trackId) {
    setTrackSync({ trackId, awaitingReset: Boolean(trackId) });
    if (pendingSeekRatio !== null) setPendingSeekRatio(null);
    if (isScrubbing) {
      setIsScrubbing(false);
      setScrubRatio(null);
    }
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
    if (pendingSeekRatio === null || safeDuration <= 0) return;
    const actualRatio = clamp01(currentTime / safeDuration);
    if (Math.abs(actualRatio - pendingSeekRatio) < 0.025) {
      setPendingSeekRatio(null);
      if (pendingSeekTimerRef.current) {
        window.clearTimeout(pendingSeekTimerRef.current);
        pendingSeekTimerRef.current = null;
      }
    }
  }, [currentTime, safeDuration, pendingSeekRatio]);

  useEffect(() => {
    return () => {
      if (pendingSeekTimerRef.current) {
        window.clearTimeout(pendingSeekTimerRef.current);
      }
    };
  }, []);

  const calculateScrubRatio = useCallback((clientX: number) => {
    if (!scrubberRef.current) return 0;
    const rect = scrubberRef.current.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return clamp01((clientX - rect.left) / rect.width);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasTrack || safeDuration <= 0) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const initialRatio = calculateScrubRatio(e.clientX);
    setIsScrubbing(true);
    setScrubRatio(initialRatio);
    setTrackSync({ trackId, awaitingReset: false });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current === e.pointerId) {
      e.preventDefault();
      const ratio = calculateScrubRatio(e.clientX);
      setScrubRatio(ratio);
      if (e.pointerType === 'mouse') {
        setHoverRatio(ratio);
      }
    } else if (e.pointerType === 'mouse' && safeDuration > 0) {
      setHoverRatio(calculateScrubRatio(e.clientX));
    }
  };

  const finishScrub = (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    const finalRatio = calculateScrubRatio(e.clientX);
    setIsScrubbing(false);
    setScrubRatio(null);

    if (commit && safeDuration > 0) {
      setPendingSeekRatio(finalRatio);
      if (pendingSeekTimerRef.current) window.clearTimeout(pendingSeekTimerRef.current);
      pendingSeekTimerRef.current = window.setTimeout(() => {
        pendingSeekTimerRef.current = null;
        setPendingSeekRatio(null);
      }, 360);
      seek(finalRatio * safeDuration);
    }
  };

  const settledCurrentRatio =
    safeDuration > 0 && !trackSync.awaitingReset && Number.isFinite(currentTime) && currentTime >= 0
      ? clamp01(currentTime / safeDuration)
      : 0;

  const displayedRatio =
    isScrubbing && scrubRatio !== null
      ? scrubRatio
      : pendingSeekRatio !== null
      ? pendingSeekRatio
      : settledCurrentRatio;

  const displayedTimeSec = safeDuration > 0 ? displayedRatio * safeDuration : 0;
  const previewRatio = isScrubbing ? scrubRatio : hoverRatio;
  const previewTimeSec = previewRatio !== null && safeDuration > 0 ? previewRatio * safeDuration : null;

  return (
    <div className="w-full flex items-center gap-2.5">
      <span className="font-mono text-[11px] text-muted w-9 text-right tabular-nums shrink-0">
        {formatDuration(displayedTimeSec * 1000)}
      </span>

      <div
        ref={scrubberRef}
        role="slider"
        aria-label="Позиция воспроизведения"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(displayedTimeSec)}
        tabIndex={hasTrack ? 0 : -1}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishScrub(e, true)}
        onPointerCancel={(e) => finishScrub(e, false)}
        onPointerLeave={() => {
          if (!isScrubbing) setHoverRatio(null);
        }}
        className="group relative flex-1 h-5 flex items-center cursor-pointer touch-none select-none"
      >
        {previewTimeSec !== null && previewRatio !== null && (
          <div
            className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-dark-surface-container-highest border border-white/10 font-mono text-[10px] text-white tabular-nums shadow-lg"
            style={{ left: `${previewRatio * 100}%` }}
          >
            {formatDuration(previewTimeSec * 1000)}
          </div>
        )}

        <div
          className={`w-full rounded-full bg-white/[0.12] relative overflow-hidden transition-[height] duration-150 ${
            isScrubbing ? 'h-[5px]' : 'h-[3px] group-hover:h-[5px]'
          }`}
        >
          <div
            className="h-full w-full rounded-full origin-left will-change-transform"
            style={{
              transform: `scaleX(${displayedRatio})`,
              transformOrigin: 'left center',
              backgroundColor: 'var(--dynamic-accent)',
            }}
          />
        </div>

        <div
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-white shadow-md transition-opacity duration-150 ${
            isScrubbing ? 'opacity-100 scale-110' : 'opacity-0 group-hover:opacity-100'
          }`}
          style={{ left: `${displayedRatio * 100}%` }}
        />
      </div>

      <span className="font-mono text-[11px] text-muted w-9 text-left tabular-nums shrink-0">
        {formatDuration(safeDuration * 1000)}
      </span>
    </div>
  );
}

export function PlayerBar() {
  const sideDrawer = useWindowStore((s) => s.sideDrawer);
  const setSideDrawer = useWindowStore((s) => s.setSideDrawer);
  const setNowPlayingOpen = useWindowStore((s) => s.setNowPlayingOpen);
  const setZenStageOpen = useWindowStore((s) => s.setZenStageOpen);
  const setEqOpen = useEqualizerStore((s) => s.setModalOpen);
  const eqEnabled = useEqualizerStore((s) => s.enabled);

  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const duration = usePlayerStore((s) => s.duration);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const waveMode = usePlayerStore((s) => s.waveMode);
  const streamMeta = usePlayerStore((s) => s.streamMeta);
  const likedIds = usePlayerStore((s) => s.likedIds);
  const pinnedTrackIds = usePlayerStore((s) => s.pinnedTrackIds);
  const downloadingTrackIds = usePlayerStore((s) => s.downloadingTrackIds);
  const currentTrackCensor = usePlayerStore((s) => s.currentTrackCensor);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrev = usePlayerStore((s) => s.playPrev);
  const seek = usePlayerStore((s) => s.seek);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const toggleRepeat = usePlayerStore((s) => s.toggleRepeat);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const togglePinTrack = usePlayerStore((s) => s.togglePinTrack);
  const dislikeWaveTrack = usePlayerStore((s) => s.dislikeWaveTrack);
  const toggleCurrentTrackCensor = usePlayerStore((s) => s.toggleCurrentTrackCensor);

  const trackPinned = currentTrack ? pinnedTrackIds.has(currentTrack.id) : false;
  const trackDownloading = currentTrack ? downloadingTrackIds.has(currentTrack.id) : false;
  const desktopCapable = isTauri();

  const censorActive = Boolean(currentTrackCensor?.active);
  const censorHasReplacement = Boolean(currentTrackCensor?.hasReplacement);
  const censorTooltip =
    currentTrackCensor?.reason === 'restored'
      ? 'Восстановлен удалённый трек (FckCensor)'
      : 'Убраны запикивания (FckCensor)';

  const trackLiked = currentTrack ? likedIds.has(currentTrack.id) : false;
  const isLossless = Boolean(streamMeta && streamMeta.codec.toLowerCase().includes('flac'));
  const qualityTag = streamMeta
    ? isLossless
      ? 'FLAC'
      : `${streamMeta.codec.toUpperCase()} ${streamMeta.bitrate}`
    : null;

  const [heartAnimating, setHeartAnimating] = useState(false);
  const lastSkipAtRef = useRef(0);

  const handleSafePrev = useCallback(() => {
    const now = performance.now();
    if (now - lastSkipAtRef.current < SKIP_GUARD_MS) return;
    lastSkipAtRef.current = now;
    playPrev();
  }, [playPrev]);

  const handleSafeNext = useCallback(() => {
    const now = performance.now();
    if (now - lastSkipAtRef.current < SKIP_GUARD_MS) return;
    lastSkipAtRef.current = now;
    playNext();
  }, [playNext]);

  const handleLikeClick = () => {
    if (!currentTrack) return;
    triggerHaptic('like');
    setHeartAnimating(true);
    setTimeout(() => setHeartAnimating(false), 380);
    toggleLike(currentTrack);
  };

  const coverUrl = currentTrack?.cover_uri
    ? getBestLoadedCoverUrl(currentTrack.cover_uri, '200x200')
    : '';

  return (
    <div className="px-3 pb-3 pt-1 shrink-0 z-40 select-none">
      <footer
        className="glass-surface rounded-2xl h-[76px] px-4 lg:px-6 flex items-center justify-between gap-4 relative overflow-visible transition-shadow duration-500"
        style={{
          boxShadow: isPlaying
            ? 'inset 0 1px 0 rgba(255,255,255,0.09), 0 16px 40px -14px rgba(0,0,0,0.8), 0 8px 32px -16px rgba(var(--dynamic-accent-rgb), 0.32)'
            : undefined,
        }}
      >
        {/* Subtle top edge dynamic glow */}
        {isPlaying && (
          <div
            className="pointer-events-none absolute -top-px left-12 right-12 h-[1px] opacity-60 transition-opacity"
            style={{
              background:
                'linear-gradient(90deg, transparent, var(--dynamic-accent), transparent)',
            }}
          />
        )}

        {/* LEFT: Current Track Info */}
        <div className="flex items-center gap-3.5 w-[28%] lg:w-[30%] min-w-0">
          {currentTrack ? (
            <>
              <button
                type="button"
                onClick={() => setNowPlayingOpen(true)}
                className="w-12 h-12 rounded-xl overflow-hidden bg-dark-surface-container border border-white/10 shrink-0 playerbar-cover-hover cursor-pointer relative group"
                title="Развернуть плеер"
              >
                {coverUrl ? (
                  <img
                    src={coverUrl}
                    alt={currentTrack.title}
                    decoding="async"
                    fetchPriority="high"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-muted">
                    <Disc size={22} />
                  </div>
                )}
              </button>

              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setNowPlayingOpen(true)}
                  className="flex items-center max-w-full text-left font-title text-[14px] font-bold text-white hover:text-accent transition-colors cursor-pointer leading-snug"
                  title={censorActive ? `${currentTrack.title} * — ${censorTooltip}` : currentTrack.title}
                >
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
                </button>
                <div className="text-xs text-dark-on-surface-variant truncate mt-0.5">
                  <ArtistLinks
                    artists={currentTrack.artists}
                    artistIds={currentTrack.artist_ids}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleLikeClick}
                className={`p-2 rounded-full spring-press cursor-pointer shrink-0 ${
                  heartAnimating ? 'animate-heart-pop' : ''
                } ${trackLiked ? 'text-accent' : 'text-muted hover:text-white'}`}
                title={trackLiked ? 'В любимых' : 'Добавить в любимые'}
              >
                <Heart
                  size={17}
                  fill={trackLiked ? 'currentColor' : 'none'}
                />
              </button>

              {desktopCapable && (
                <button
                  type="button"
                  disabled={trackDownloading}
                  onClick={() => currentTrack && togglePinTrack(currentTrack)}
                  className={`p-2 rounded-full spring-press cursor-pointer shrink-0 ${
                    trackDownloading
                      ? 'text-accent'
                      : trackPinned
                      ? 'text-emerald-400'
                      : 'text-muted hover:text-white'
                  }`}
                  title={
                    trackDownloading
                      ? 'Сохранение трека на диск...'
                      : trackPinned
                      ? 'Сохранён на диске (нажмите, чтобы удалить)'
                      : 'Сохранить трек на диск'
                  }
                >
                  {trackDownloading ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : trackPinned ? (
                    <CheckCircle2 size={16} />
                  ) : (
                    <Download size={16} />
                  )}
                </button>
              )}
            </>
          ) : (
            <div className="text-xs text-muted">Включите трек или Мою Волну</div>
          )}
        </div>

        {/* CENTER: Transport & Interactive Scrubber */}
        <div className="flex flex-col items-center w-[42%] max-w-[540px] gap-1.5 min-w-0">
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={toggleShuffle}
              className={`p-1.5 rounded-lg spring-press cursor-pointer ${
                shuffle ? 'text-accent bg-accent/15' : 'text-muted hover:text-white'
              }`}
              title="Перемешать"
            >
              <Shuffle size={15} />
            </button>

            <button
              type="button"
              onClick={handleSafePrev}
              className="p-1.5 text-dark-on-surface hover:text-white spring-press cursor-pointer"
              title="Предыдущий трек"
            >
              <SkipBack size={18} fill="currentColor" />
            </button>

            <button
              type="button"
              onClick={togglePlay}
              disabled={!currentTrack}
              className="w-9 h-9 rounded-full text-white flex items-center justify-center spring-press cursor-pointer disabled:opacity-40 disabled:cursor-default"
              style={{
                backgroundColor: 'var(--dynamic-accent)',
                boxShadow: isPlaying
                  ? '0 4px 18px rgba(var(--dynamic-accent-rgb), 0.52)'
                  : '0 2px 10px rgba(0, 0, 0, 0.35)',
              }}
              title={isLoading ? 'Буферизация...' : isPlaying ? 'Пауза' : 'Слушать'}
            >
              {isLoading ? (
                <Loader2 size={16} className="animate-spin text-white" />
              ) : isPlaying ? (
                <Pause size={16} fill="currentColor" />
              ) : (
                <Play size={16} fill="currentColor" className="ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={handleSafeNext}
              className="p-1.5 text-dark-on-surface hover:text-white spring-press cursor-pointer"
              title="Следующий трек"
            >
              <SkipForward size={18} fill="currentColor" />
            </button>

            {waveMode ? (
              <button
                type="button"
                onClick={dislikeWaveTrack}
                disabled={!currentTrack}
                className="p-1.5 text-muted hover:text-accent spring-press cursor-pointer disabled:opacity-40"
                title="Не нравится (убрать из Волны)"
              >
                <ThumbsDown size={14} />
              </button>
            ) : (
              <button
                type="button"
                onClick={toggleRepeat}
                className={`p-1.5 rounded-lg spring-press cursor-pointer ${
                  repeat !== 'off' ? 'text-accent bg-accent/15' : 'text-muted hover:text-white'
                }`}
                title={`Повтор: ${repeat}`}
              >
                {repeat === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
              </button>
            )}
          </div>

          {/* Interactive GPU Scrubber */}
          <PlayerScrubber
            trackId={currentTrack?.id}
            hasTrack={Boolean(currentTrack)}
            duration={duration}
            isLoading={isLoading}
            seek={seek}
          />
        </div>

        {/* RIGHT: FckCensor Toggle, Quality, EQ, Lyrics/Queue & Volume */}
        <div className="flex items-center justify-end gap-1.5 lg:gap-2 w-[30%] min-w-0">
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
              className={`inline-flex items-center gap-1 px-2.5 h-7 rounded-full border text-[11px] font-semibold transition-[background-color,border-color,color,transform] spring-press cursor-pointer shrink-0 ${
                censorActive
                  ? 'bg-accent/15 border-accent/45 text-accent hover:bg-accent/25'
                  : 'bg-white/[0.05] border-white/[0.12] text-dark-on-surface-variant hover:text-white hover:border-white/25'
              }`}
            >
              <span className="truncate max-w-[130px]">
                {censorActive ? 'Без цензуры *' : 'Оригинал Яндекса'}
              </span>
            </button>
          )}

          {qualityTag && (
            <span
              className={`hidden xl:inline-flex font-mono text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                isLossless
                  ? 'text-accent bg-accent/15 border-accent/40'
                  : 'text-dark-on-surface-variant bg-white/[0.04] border-white/[0.08]'
              }`}
            >
              {qualityTag}
            </span>
          )}

          <button
            type="button"
            onClick={() => setZenStageOpen(true)}
            className="glass-btn w-8 h-8 rounded-xl flex items-center justify-center text-muted hover:text-white spring-press cursor-pointer shrink-0"
            title="Живое ядро (полноэкранный Zen-режим)"
          >
            <Maximize2 size={14} />
          </button>

          <button
            type="button"
            onClick={() => setEqOpen(true)}
            className={`glass-btn w-8 h-8 rounded-xl flex items-center justify-center spring-press cursor-pointer shrink-0 ${
              eqEnabled
                ? 'bg-accent/20 text-accent'
                : 'text-muted hover:text-white'
            }`}
            title="Эквалайзер"
          >
            <Sliders size={15} />
          </button>

          <button
            type="button"
            onClick={() => setSideDrawer(sideDrawer === 'lyrics' ? null : 'lyrics')}
            className={`glass-btn h-8 px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-semibold spring-press cursor-pointer shrink-0 ${
              sideDrawer === 'lyrics'
                ? 'bg-white/[0.16] text-white'
                : 'text-muted hover:text-white'
            }`}
            title="Текст песни"
          >
            <Mic2 size={15} />
            <span className="hidden lg:inline">Текст</span>
          </button>

          <button
            type="button"
            onClick={() => setSideDrawer(sideDrawer === 'queue' ? null : 'queue')}
            className={`glass-btn h-8 px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-semibold spring-press cursor-pointer shrink-0 ${
              sideDrawer === 'queue'
                ? 'bg-white/[0.16] text-white'
                : 'text-muted hover:text-white'
            }`}
            title="Очередь воспроизведения"
          >
            <ListMusic size={15} />
            <span className="hidden lg:inline">Очередь</span>
          </button>

          <div className="w-px h-4 bg-white/[0.09] mx-0.5 hidden sm:block" />

          <div className="hidden sm:block">
            <VolumeControl width={82} />
          </div>
        </div>
      </footer>
    </div>
  );
}
export default PlayerBar;
