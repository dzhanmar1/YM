import { useState, memo, useRef, useCallback, useEffect, useMemo } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import {
  Play,
  Heart,
  Radio,
  ListPlus,
  Check,
  MoreHorizontal,
  Disc,
  User,
  Trash2,
  Sparkles,
  Download,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import * as api from '../api';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { useCensorStore } from '../store/censorStore';
import { useIsMobile } from '../hooks/useIsMobile';
import { ArtistLinks } from './ArtistLinks';
import type { TrackItem } from '../types';
import { formatCoverUrl, formatDuration } from '../types';
import { triggerHaptic } from '../utils/haptics';

interface TrackItemRowProps {
  track: TrackItem;
  index: number;
  tracks: TrackItem[];
  rank?: number;
  rankShift?: number;
  showAlbum?: boolean;
  playbackSource?: string;
  onRemove?: () => void;
  compact?: boolean;
}

export const TrackItemRow = memo(function TrackItemRow({
  track,
  index,
  tracks,
  rank,
  rankShift,
  showAlbum = true,
  playbackSource,
  onRemove,
  compact = false,
}: TrackItemRowProps) {
  const isMobile = useIsMobile();
  const [isHovered, setIsHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [flashMessage, setFlashMessage] = useState<string | null>(null);

  const isCurrent = usePlayerStore((s) => s.currentTrack?.id === track.id);
  const isPlaying = usePlayerStore((s) => s.isPlaying && s.currentTrack?.id === track.id);
  const liked = usePlayerStore((s) => s.likedIds.has(track.id));

  const playTrack = usePlayerStore((s) => s.playTrack);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const togglePinTrack = usePlayerStore((s) => s.togglePinTrack);
  const isPinned = usePlayerStore((s) => s.pinnedTrackIds.has(track.id));
  const isDownloading = usePlayerStore((s) => s.downloadingTrackIds.has(track.id));
  const desktopCapable = isTauri();
  const startEntityWave = usePlayerStore((s) => s.startEntityWave);
  const playNextInQueue = usePlayerStore((s) => s.playNextInQueue);

  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const openArtist = useNavigationStore((s) => s.openArtist);

  const censorEnabled = useCensorStore((s) => s.enabled);
  const censorDbLoaded = useCensorStore((s) => s.dbLoaded);
  const censorBypassed = useCensorStore((s) => Boolean(s.bypassTrackIds[track.id]));
  const resolveTrackOverride = useCensorStore((s) => s.resolveTrackOverride);

  const censorInfo = useMemo(() => {
    if (!censorEnabled || !censorDbLoaded || censorBypassed) return null;
    const res = resolveTrackOverride(track);
    if (!res.active || !res.entry) return null;
    const tooltip =
      res.entry.reason === 'restored'
        ? 'Восстановлен удалённый трек (FckCensor)'
        : 'Убраны запикивания (FckCensor)';
    return { reason: res.entry.reason, tooltip };
  }, [censorEnabled, censorDbLoaded, censorBypassed, resolveTrackOverride, track]);

  const showFlash = useCallback((msg: string) => {
    setFlashMessage(msg);
    setTimeout(() => setFlashMessage(null), 1400);
  }, []);

  const handlePlayClick = useCallback(() => {
    if (isCurrent) {
      togglePlay();
    } else {
      playTrack(track, tracks, index, false, playbackSource);
    }
  }, [isCurrent, togglePlay, playTrack, track, tracks, index, playbackSource]);

  const rowContentRef = useRef<HTMLDivElement | null>(null);
  const leftActionRef = useRef<HTMLDivElement | null>(null);
  const rightActionRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const lastTouchEndRef = useRef(0);

  useEffect(() => {
    if (!menuOpen) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
    };
  }, [menuOpen]);

  const rowGesture = useRef({
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0,
    isDragging: false,
    direction: null as 'horizontal' | 'vertical' | null,
    thresholdCrossed: false,
    recentTouches: [] as Array<{ x: number; t: number }>,
    rafId: 0,
  });

  const handleRowTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (touch.clientX < 24) return;

    const now = performance.now();
    const state = rowGesture.current;
    state.startX = touch.clientX;
    state.startY = touch.clientY;
    state.currentX = touch.clientX;
    state.currentY = touch.clientY;
    state.isDragging = false;
    state.direction = null;
    state.thresholdCrossed = false;
    state.recentTouches = [{ x: touch.clientX, t: now }];

    if (rowContentRef.current) {
      rowContentRef.current.style.transition = 'none';
      rowContentRef.current.style.willChange = 'transform';
    }
  }, []);

  const handleRowTouchMove = useCallback((e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const state = rowGesture.current;
    state.currentY = touch.clientY;
    const now = performance.now();
    state.currentX = touch.clientX;
    state.recentTouches.push({ x: touch.clientX, t: now });
    if (state.recentTouches.length > 5) state.recentTouches.shift();

    const dx = touch.clientX - state.startX;
    const dy = touch.clientY - state.startY;

    if (state.direction === null) {
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (absX > 8 || absY > 8) {
        state.direction = absX > absY ? 'horizontal' : 'vertical';
        state.isDragging = state.direction === 'horizontal';
      } else {
        return;
      }
    }

    if (!state.isDragging || state.direction !== 'horizontal') return;
    if (e.cancelable) e.preventDefault();

    const visualDx = Math.sign(dx) * Math.pow(Math.abs(dx), 0.85) * 1.5;
    const absDist = Math.abs(dx);
    const threshold = 68;

    if (absDist >= threshold && !state.thresholdCrossed) {
      state.thresholdCrossed = true;
      triggerHaptic('selection', { fromTouchMove: true });
    } else if (absDist < threshold && state.thresholdCrossed) {
      state.thresholdCrossed = false;
    }

    const progress = Math.min(1, absDist / threshold);

    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = requestAnimationFrame(() => {
      if (rowContentRef.current) {
        rowContentRef.current.style.transform = `translate3d(${visualDx}px, 0, 0)`;
      }

      if (dx > 0) {
        if (leftActionRef.current) {
          leftActionRef.current.style.opacity = `${progress}`;
          leftActionRef.current.style.transform = `scale(${0.8 + progress * 0.25})`;
        }
        if (rightActionRef.current) rightActionRef.current.style.opacity = '0';
      } else {
        if (rightActionRef.current) {
          rightActionRef.current.style.opacity = `${progress}`;
          rightActionRef.current.style.transform = `scale(${0.8 + progress * 0.25})`;
        }
        if (leftActionRef.current) leftActionRef.current.style.opacity = '0';
      }
    });
  }, []);

  const handleRowTouchEnd = useCallback(() => {
    lastTouchEndRef.current = performance.now();
    const state = rowGesture.current;
    if (state.rafId) cancelAnimationFrame(state.rafId);

    const dx = state.currentX - state.startX;
    const dy = state.currentY - state.startY;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    if (!state.isDragging && absDx < 6 && absDy < 6) {
      handlePlayClick();
      return;
    }

    if (!state.isDragging) return;
    state.isDragging = false;

    let vx = 0;
    if (state.recentTouches.length >= 2) {
      const first = state.recentTouches[0];
      const last = state.recentTouches[state.recentTouches.length - 1];
      const dt = Math.max(1, last.t - first.t);
      vx = (last.x - first.x) / dt;
    }

    const isFlick = Math.abs(vx) > 0.45 && absDx > 25;
    const reachedThreshold = absDx >= 68;

    if (reachedThreshold || isFlick) {
      if (dx > 0) {
        triggerHaptic('success');
        playNextInQueue(track);
        showFlash('Следующим в очереди');
      } else {
        triggerHaptic('light');
        toggleLike(track);
        showFlash(liked ? 'Удалено из любимых' : 'Добавлено в любимые');
      }
    }

    if (rowContentRef.current) {
      rowContentRef.current.style.transition = 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
      rowContentRef.current.style.transform = 'translate3d(0, 0, 0)';
    }

    if (leftActionRef.current) {
      leftActionRef.current.style.transition = 'opacity 0.2s';
      leftActionRef.current.style.opacity = '0';
    }
    if (rightActionRef.current) {
      rightActionRef.current.style.transition = 'opacity 0.2s';
      rightActionRef.current.style.opacity = '0';
    }
  }, [handlePlayClick, liked, playNextInQueue, showFlash, toggleLike, track]);

  const handleOpenFirstArtist = useCallback(() => {
    const id = track.artist_ids?.[0];
    if (id) {
      openArtist(id, track.artists[0]);
    } else if (track.artists[0]) {
      useNavigationStore.getState().openSearch(track.artists[0]);
    }
  }, [track, openArtist]);

  const actionMenuNode = menuOpen && (
    <div
      ref={menuRef}
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      className="absolute right-2 top-11 z-40 w-56 rounded-2xl glass-surface py-1.5 animate-fade-in"
    >
      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          playNextInQueue(track);
          triggerHaptic('success');
          showFlash('Следующим в очереди');
        }}
        className="w-full px-3.5 py-2.5 text-left text-[13px] text-dark-on-surface hover:bg-white/[0.08] flex items-center gap-2.5 transition-colors cursor-pointer"
      >
        <ListPlus size={15} className="text-accent" />
        <span>Играть следующим</span>
      </button>
      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          triggerHaptic('light');
          startEntityWave('track', track.id);
        }}
        className="w-full px-3.5 py-2.5 text-left text-[13px] text-dark-on-surface hover:bg-white/[0.08] flex items-center gap-2.5 transition-colors cursor-pointer"
      >
        <Radio size={15} className="text-dark-on-surface-variant" />
        <span>Волна по треку</span>
      </button>
      <button
        type="button"
        onClick={async () => {
          setMenuOpen(false);
          triggerHaptic('light');
          try {
            const sim = await api.getSimilarTracks(track.id);
            if (sim.length > 0) {
              usePlayerStore.getState().setQueue(sim, 0, `Похожие на ${track.title}`);
            } else {
              showFlash('Похожие не найдены');
            }
          } catch {
            showFlash('Ошибка загрузки');
          }
        }}
        className="w-full px-3.5 py-2.5 text-left text-[13px] text-dark-on-surface hover:bg-white/[0.08] flex items-center gap-2.5 transition-colors cursor-pointer"
      >
        <Sparkles size={15} className="text-dark-on-surface-variant" />
        <span>Похожие треки</span>
      </button>
      {track.artists.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            handleOpenFirstArtist();
          }}
          className="w-full px-3 py-2 text-left text-[13px] text-dark-on-surface hover:bg-white/[0.06] flex items-center gap-2.5 transition-colors"
        >
          <User size={15} className="text-dark-on-surface-variant" />
          <span className="truncate">К исполнителю</span>
        </button>
      )}
      {track.album_id && (
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            openAlbum(track.album_id!, track.album_title);
          }}
          className="w-full px-3 py-2 text-left text-[13px] text-dark-on-surface hover:bg-white/[0.06] flex items-center gap-2.5 transition-colors"
        >
          <Disc size={15} className="text-dark-on-surface-variant" />
          <span className="truncate">К альбому</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          toggleLike(track);
        }}
        className="w-full px-3 py-2 text-left text-[13px] text-dark-on-surface hover:bg-white/[0.06] flex items-center gap-2.5 transition-colors"
      >
        <Heart size={15} className={liked ? 'text-accent' : 'text-dark-on-surface-variant'} fill={liked ? 'currentColor' : 'none'} />
        <span>{liked ? 'Убрать лайк' : 'В любимые'}</span>
      </button>
      {desktopCapable && (
        <button
          type="button"
          disabled={isDownloading}
          onClick={() => {
            setMenuOpen(false);
            togglePinTrack(track);
            showFlash(isPinned ? 'Удалено с диска' : 'Сохранение...');
          }}
          className="w-full px-3 py-2 text-left text-[13px] text-dark-on-surface hover:bg-white/[0.06] flex items-center gap-2.5 transition-colors disabled:opacity-50"
        >
          {isDownloading ? (
            <Loader2 size={15} className="animate-spin text-accent" />
          ) : isPinned ? (
            <CheckCircle2 size={15} className="text-emerald-400" />
          ) : (
            <Download size={15} className="text-dark-on-surface-variant" />
          )}
          <span>{isPinned ? 'Удалить с диска' : 'Сохранить на диск'}</span>
        </button>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onRemove();
          }}
          className="w-full px-3 py-2 text-left text-[13px] text-red-400 hover:bg-white/[0.06] flex items-center gap-2.5 transition-colors border-t border-dark-outline-variant/60 mt-1 pt-2"
        >
          <Trash2 size={15} />
          <span>Убрать из списка</span>
        </button>
      )}
    </div>
  );

  if (isMobile) {
    return (
      <div className="track-row-cv relative overflow-visible rounded-xl mb-1 select-none">
        <div className="relative overflow-hidden rounded-xl">
          {/* Swipe Right: Play Next */}
          <div
            ref={leftActionRef}
            className="absolute inset-y-0 left-0 pl-3 flex items-center gap-1.5 text-accent opacity-0 pointer-events-none z-0"
          >
            <div className="w-8 h-8 rounded-full bg-accent/20 border border-accent/40 flex items-center justify-center shadow-lg">
              <ListPlus size={16} className="text-accent" />
            </div>
            <span className="font-label text-[11px] font-semibold text-accent uppercase tracking-wider">
              В очередь
            </span>
          </div>

          {/* Swipe Left: Like */}
          <div
            ref={rightActionRef}
            className="absolute inset-y-0 right-0 pr-3 flex items-center gap-1.5 text-accent opacity-0 pointer-events-none z-0"
          >
            <span className="font-label text-[11px] font-semibold text-accent uppercase tracking-wider">
              {liked ? 'Убрать' : 'Любимое'}
            </span>
            <div className="w-8 h-8 rounded-full bg-accent/20 border border-accent/40 flex items-center justify-center shadow-lg">
              <Heart size={16} fill={liked ? 'currentColor' : 'none'} className="text-accent" />
            </div>
          </div>

          {/* Flash Feedback */}
          {flashMessage && (
            <div className="absolute inset-x-2 top-1/2 -translate-y-1/2 z-20 py-1 px-3 rounded-lg bg-dark-surface-container-highest/95 border border-accent/40 text-center font-label text-label-sm text-accent shadow-xl animate-fade-in flex items-center justify-center gap-1.5 pointer-events-none">
              <Check size={14} />
              <span>{flashMessage}</span>
            </div>
          )}

          {/* Foreground Card */}
          <div
            ref={rowContentRef}
            onClick={() => {
              if (lastTouchEndRef.current > 0 && performance.now() - lastTouchEndRef.current < 450) {
                return;
              }
              handlePlayClick();
            }}
            onTouchStart={handleRowTouchStart}
            onTouchMove={handleRowTouchMove}
            onTouchEnd={handleRowTouchEnd}
            onTouchCancel={handleRowTouchEnd}
            className={`relative z-10 touch-pan-y flex items-center gap-3 px-2.5 py-2 rounded-xl transition-colors cursor-pointer ${
              isCurrent
                ? 'bg-dark-surface-container-high border border-accent/35 shadow-sm'
                : 'bg-dark-surface-container/60 border border-transparent active:bg-dark-surface-container-high/80'
            }`}
          >
            {rank !== undefined && (
              <div className="w-6 shrink-0 flex flex-col items-center justify-center text-center">
                <span
                  className={`font-mono text-xs font-bold tabular-nums ${
                    rank <= 3 ? 'text-accent' : isCurrent ? 'text-dark-on-surface' : 'text-dark-on-surface-variant'
                  }`}
                >
                  {rank}
                </span>
                {rankShift !== undefined && rankShift !== 0 && (
                  <span
                    className={`font-mono text-[9px] leading-none mt-0.5 ${
                      rankShift > 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {rankShift > 0 ? `↑${rankShift}` : `↓${Math.abs(rankShift)}`}
                  </span>
                )}
              </div>
            )}

            {/* Cover */}
            <div className="relative w-11 h-11 rounded-lg overflow-hidden bg-dark-surface-container-high shrink-0 border border-dark-outline-variant/50">
              {track.cover_uri ? (
                <img
                  src={formatCoverUrl(track.cover_uri, '100x100')}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-dark-surface-container-highest" />
              )}

              {isCurrent && (
                <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                  {isPlaying ? (
                    <div className="flex items-end gap-[2px] h-3.5">
                      <div className="eq-bar-1 w-[2.5px] bg-accent rounded-full" />
                      <div className="eq-bar-2 w-[2.5px] bg-accent rounded-full" />
                      <div className="eq-bar-3 w-[2.5px] bg-accent rounded-full" />
                    </div>
                  ) : (
                    <Play size={15} fill="#FF3B5C" color="#FF3B5C" />
                  )}
                </div>
              )}
            </div>

            {/* Title & Artist */}
            <div className="flex-1 min-w-0">
              <div
                className={`text-[14px] leading-tight flex items-center min-w-0 ${
                  isCurrent ? 'font-bold text-accent' : 'font-medium text-dark-on-surface'
                }`}
              >
                <span className="truncate">{track.title}</span>
                {censorInfo && (
                  <span
                    title={censorInfo.tooltip}
                    aria-label={censorInfo.tooltip}
                    className="ml-0.5 text-accent font-bold shrink-0"
                  >
                    *
                  </span>
                )}
              </div>
              <div className="text-[12px] text-dark-on-surface-variant truncate mt-0.5">
                {track.artists.join(', ') || 'Исполнитель'}
              </div>
            </div>

            {/* Like & More Actions */}
            <div
              className="flex items-center gap-0.5 shrink-0"
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                aria-label={liked ? 'Убрать из любимых' : 'В любимые'}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleLike(track);
                }}
                className={`p-2 rounded-lg transition-colors ${
                  liked ? 'text-accent' : 'text-dark-on-surface-variant/70'
                }`}
              >
                <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
              </button>
              <button
                type="button"
                aria-label="Действия с треком"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen((v) => !v);
                }}
                className="p-2 rounded-lg text-dark-on-surface-variant/70 hover:text-dark-on-surface transition-colors"
              >
                <MoreHorizontal size={17} />
              </button>
            </div>
          </div>
        </div>
        {actionMenuNode}
      </div>
    );
  }

  // Desktop Aura v2 Layout
  return (
    <div
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onDoubleClick={handlePlayClick}
      className={`track-row-cv relative group grid items-center gap-3 px-3 rounded-xl transition-colors ${
        compact ? 'py-1.5' : 'py-2'
      } ${
        showAlbum
          ? 'grid-cols-[36px_42px_1.2fr_0.9fr_138px_52px]'
          : 'grid-cols-[36px_42px_1fr_138px_52px]'
      } ${
        isCurrent
          ? 'bg-dark-surface-container-high border border-accent/30'
          : 'hover:bg-dark-surface-container-high/70 border border-transparent'
      }`}
    >
      {/* Index / Rank / Playing Indicator */}
      <div className="flex items-center justify-center">
        {isHovered || isCurrent ? (
          <button
            type="button"
            onClick={handlePlayClick}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-accent hover:bg-accent/15 transition-colors cursor-pointer"
            title={isCurrent && isPlaying ? 'Пауза' : 'Слушать'}
          >
            {isCurrent && isPlaying ? (
              <div className="eq-bars">
                <span />
                <span />
                <span />
              </div>
            ) : (
              <Play size={14} fill="currentColor" />
            )}
          </button>
        ) : (
          <div className="flex flex-col items-center">
            <span
              className={`font-mono text-xs tabular-nums ${
                rank !== undefined && rank <= 3 ? 'text-accent font-bold' : 'text-dark-on-surface-variant'
              }`}
            >
              {rank ?? index + 1}
            </span>
            {rankShift !== undefined && rankShift !== 0 && (
              <span
                className={`font-mono text-[9px] leading-none ${
                  rankShift > 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {rankShift > 0 ? `↑${rankShift}` : `↓${Math.abs(rankShift)}`}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Cover */}
      <div
        onClick={handlePlayClick}
        className="w-[42px] h-[42px] rounded-lg overflow-hidden bg-dark-surface-container-highest border border-dark-outline-variant/50 cursor-pointer shrink-0"
      >
        {track.cover_uri ? (
          <img
            src={formatCoverUrl(track.cover_uri, '100x100')}
            alt=""
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-dark-surface-container-highest" />
        )}
      </div>

      {/* Title & Clickable Artists */}
      <div className="min-w-0 pr-2">
        <div
          onClick={handlePlayClick}
          className={`text-[13.5px] flex items-center min-w-0 cursor-pointer ${
            isCurrent ? 'font-bold text-accent' : 'font-medium text-dark-on-surface'
          }`}
        >
          <span className="truncate">{track.title}</span>
          {censorInfo && (
            <span
              title={censorInfo.tooltip}
              aria-label={censorInfo.tooltip}
              className="ml-0.5 text-accent font-bold shrink-0"
            >
              *
            </span>
          )}
        </div>
        <div className="text-[12px] text-dark-on-surface-variant truncate mt-0.5">
          <ArtistLinks artists={track.artists} artistIds={track.artist_ids} />
        </div>
      </div>

      {/* Album Link */}
      {showAlbum && (
        <div className="min-w-0 pr-2">
          {track.album_id && track.album_title ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openAlbum(track.album_id!, track.album_title);
              }}
              className="text-[12px] text-dark-on-surface-variant hover:text-dark-on-surface hover:underline truncate max-w-full text-left transition-colors cursor-pointer"
            >
              {track.album_title}
            </button>
          ) : (
            <span className="text-[12px] text-dark-on-surface-variant/60 truncate block">
              {track.album_title || '—'}
            </span>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="flex items-center justify-end gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            playNextInQueue(track);
            showFlash('В очередь');
          }}
          title="Играть следующим"
          className={`p-1.5 rounded-lg text-dark-on-surface-variant hover:text-dark-on-surface hover:bg-white/[0.06] transition-all cursor-pointer ${
            isHovered ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <ListPlus size={15} />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            startEntityWave('track', track.id);
          }}
          title="Волна по треку"
          className={`p-1.5 rounded-lg text-dark-on-surface-variant hover:text-accent hover:bg-accent/10 transition-all cursor-pointer ${
            isHovered ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <Radio size={14} />
        </button>

        {desktopCapable && (
          <button
            type="button"
            disabled={isDownloading}
            onClick={(e) => {
              e.stopPropagation();
              togglePinTrack(track);
              showFlash(isPinned ? 'Удалено с диска' : 'Сохранение...');
            }}
            title={isPinned ? 'Сохранён на диске (нажмите, чтобы удалить)' : 'Сохранить трек на диск'}
            className={`p-1.5 rounded-lg transition-all cursor-pointer ${
              isDownloading
                ? 'text-accent opacity-100'
                : isPinned
                ? 'text-emerald-400 opacity-100 hover:bg-emerald-500/10'
                : `text-dark-on-surface-variant hover:text-dark-on-surface hover:bg-white/[0.06] ${
                    isHovered ? 'opacity-100' : 'opacity-0'
                  }`
            }`}
          >
            {isDownloading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : isPinned ? (
              <CheckCircle2 size={14} />
            ) : (
              <Download size={14} />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleLike(track);
          }}
          title={liked ? 'Удалить из любимых' : 'Добавить в любимые'}
          className={`p-1.5 rounded-lg transition-all cursor-pointer ${
            liked
              ? 'text-accent opacity-100'
              : `text-dark-on-surface-variant hover:text-dark-on-surface ${isHovered ? 'opacity-100' : 'opacity-0'}`
          }`}
        >
          <Heart size={15} fill={liked ? 'currentColor' : 'none'} />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }}
          title="Ещё"
          className={`p-1.5 rounded-lg text-dark-on-surface-variant hover:text-dark-on-surface hover:bg-white/[0.06] transition-all cursor-pointer ${
            isHovered || menuOpen ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <MoreHorizontal size={15} />
        </button>
      </div>

      {/* Duration */}
      <div className="font-mono text-[11.5px] text-dark-on-surface-variant tabular-nums text-right">
        {formatDuration(track.duration_ms)}
      </div>

      {flashMessage && !isMobile && (
        <div className="absolute right-24 top-1/2 -translate-y-1/2 z-30 px-2.5 py-1 rounded-md bg-dark-surface-container-highest border border-accent/40 text-[11px] font-medium text-accent shadow-lg pointer-events-none">
          {flashMessage}
        </div>
      )}
      {actionMenuNode}
    </div>
  );
});
