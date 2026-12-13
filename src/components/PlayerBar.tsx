import React, { useState, useRef, useCallback } from 'react';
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
import { formatCoverUrl, formatDuration } from '../types';
import { triggerHaptic } from '../utils/haptics';

interface PlayerScrubberProps {
  hasTrack: boolean;
  duration: number;
  seek: (time: number) => void;
}

function PlayerScrubber({ hasTrack, duration, seek }: PlayerScrubberProps) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubPercent, setScrubPercent] = useState<number | null>(null);
  const [hoverPercent, setHoverPercent] = useState<number | null>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);

  const calculateScrubRatio = useCallback((clientX: number) => {
    if (!scrubberRef.current) return 0;
    const rect = scrubberRef.current.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  const handleScrubberMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !hasTrack) return;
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

  const currentPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const displayedPercent = isScrubbing && scrubPercent !== null ? scrubPercent : currentPercent;
  const previewTimeSec =
    hoverPercent !== null && duration > 0 ? (hoverPercent / 100) * duration : null;

  return (
    <div className="w-full flex items-center gap-2.5">
      <span className="font-mono text-[11px] text-muted w-9 text-right tabular-nums shrink-0">
        {formatDuration((isScrubbing && scrubPercent !== null ? (scrubPercent / 100) * duration : currentTime) * 1000)}
      </span>

      <div
        ref={scrubberRef}
        onMouseDown={handleScrubberMouseDown}
        onMouseMove={(e) => {
          if (!duration) return;
          setHoverPercent(calculateScrubRatio(e.clientX) * 100);
        }}
        onMouseLeave={() => setHoverPercent(null)}
        className="group relative flex-1 h-4 flex items-center cursor-pointer"
      >
        {previewTimeSec !== null && hoverPercent !== null && (
          <div
            className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-dark-surface-container-highest border border-white/10 font-mono text-[10px] text-white shadow-lg"
            style={{ left: `${hoverPercent}%` }}
          >
            {formatDuration(previewTimeSec * 1000)}
          </div>
        )}

        <div className="w-full h-[3px] group-hover:h-[5px] transition-all rounded-full bg-white/[0.12] relative overflow-hidden">
          <div
            className="h-full rounded-full transition-[width] duration-75"
            style={{
              width: `${Math.min(100, Math.max(0, displayedPercent))}%`,
              backgroundColor: 'var(--dynamic-accent)',
            }}
          />
        </div>
        <div
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-white shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
          style={{ left: `${Math.min(100, Math.max(0, displayedPercent))}%` }}
        />
      </div>

      <span className="font-mono text-[11px] text-muted w-9 text-left tabular-nums shrink-0">
        {formatDuration(duration * 1000)}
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

  const handleLikeClick = () => {
    if (!currentTrack) return;
    triggerHaptic('like');
    setHeartAnimating(true);
    setTimeout(() => setHeartAnimating(false), 380);
    toggleLike(currentTrack);
  };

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
                {currentTrack.cover_uri ? (
                  <img
                    src={formatCoverUrl(currentTrack.cover_uri, '200x200')}
                    alt={currentTrack.title}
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
              onClick={playPrev}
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
              onClick={playNext}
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

          {/* Interactive Scrubber */}
          <PlayerScrubber
            hasTrack={Boolean(currentTrack)}
            duration={duration}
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
              className={`inline-flex items-center gap-1 px-2.5 h-7 rounded-full border text-[11px] font-semibold transition-all spring-press cursor-pointer shrink-0 ${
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
