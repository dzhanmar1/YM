import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Heart,
  X,
  Disc,
  Radio,
  Mic2,
  Sparkles,
  Flame,
  Waves,
} from 'lucide-react';
import { useWindowStore } from '../store/windowStore';
import { usePlayerStore } from '../store/playerStore';
import { useLyricsStore } from '../store/lyricsStore';
import { WaveVisualizerOrb, type OrbVibeOverride, type OrbVibeState } from './WaveVisualizerOrb';
import { formatCoverUrl } from '../types';
import { triggerHaptic } from '../utils/haptics';
import { getCurrentAudioTime } from '../utils/audioBridge';

export function ZenStageModal() {
  const zenStageOpen = useWindowStore((s) => s.zenStageOpen);
  const setZenStageOpen = useWindowStore((s) => s.setZenStageOpen);
  if (!zenStageOpen) return null;
  return <ZenStageContent onClose={() => setZenStageOpen(false)} />;
}

function ZenStageContent({ onClose }: { onClose: () => void }) {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const waveMode = usePlayerStore((s) => s.waveMode);
  const playbackSource = usePlayerStore((s) => s.playbackSource);
  const likedIds = usePlayerStore((s) => s.likedIds);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrev = usePlayerStore((s) => s.playPrev);
  const toggleLike = usePlayerStore((s) => s.toggleLike);
  const startWave = usePlayerStore((s) => s.startWave);

  const lyrics = useLyricsStore((s) => s.lyrics);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [showLyrics, setShowLyrics] = useState(true);
  const [heartPop, setHeartPop] = useState(false);
  const [vibeOverride, setVibeOverride] = useState<OrbVibeOverride>('auto');
  const [detectedVibe, setDetectedVibe] = useState<OrbVibeState>('calm');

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

  const coverUrl = currentTrack?.cover_uri ? formatCoverUrl(currentTrack.cover_uri, '200x200') : null;
  const trackLiked = currentTrack ? likedIds.has(currentTrack.id) : false;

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

  const vibeStateLabel =
    vibeOverride === 'rave'
      ? 'Рейв'
      : vibeOverride === 'chill'
      ? 'Чилл'
      : detectedVibe === 'drop'
      ? 'ДРОП'
      : detectedVibe === 'drive'
      ? 'Драйв'
      : detectedVibe === 'groove'
      ? 'Ритм'
      : 'Спокойствие';

  const cycleVibeOverride = () => {
    triggerHaptic('selection');
    setVibeOverride((prev) => (prev === 'auto' ? 'rave' : prev === 'rave' ? 'chill' : 'auto'));
  };

  const handleOrbToggle = () => {
    triggerHaptic('light');
    if (!currentTrack && !isPlaying) {
      startWave();
    } else {
      togglePlay();
    }
  };

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[96] bg-[#0B0E17] text-white flex flex-col justify-between overflow-hidden select-none animate-fade-in"
      onMouseMove={() => setControlsVisible(true)}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* Mobile swipe-down affordance bar (always above nebula canvas) */}
      <div className="sm:hidden relative z-30 flex justify-center pt-[max(10px,var(--sat,0px))] pointer-events-none">
        <span className="w-10 h-1 rounded-full bg-white/30" />
      </div>

      {/* Top Minimal Header — higher z-30 guarantees Close button ALWAYS stays above <main>'s fixed WebGL nebula */}
      <header
        className={`relative z-30 flex items-center justify-between px-4 sm:px-8 pt-2 sm:pt-[max(16px,calc(var(--sat,0px)+10px))] pb-2 transition-opacity duration-300 ${
          controlsVisible ? 'opacity-100' : 'opacity-80 hover:opacity-100'
        }`}
      >
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/[0.08] border border-white/[0.12] backdrop-blur-md">
          <Radio size={13} className={detectedVibe === 'drop' || vibeOverride === 'rave' ? 'text-accent animate-ping' : 'text-accent animate-pulse'} />
          <span className="font-label text-xs font-semibold text-white/95">
            {waveMode ? 'Живое Ядро · Волна' : `Живое Ядро · ${playbackSource || 'YM'}`}
          </span>
          <span className="text-white/30">·</span>
          <span
            className={`font-label text-[11px] font-bold ${
              detectedVibe === 'drop' || vibeOverride === 'rave'
                ? 'text-accent'
                : vibeOverride === 'chill'
                ? 'text-cyan-300'
                : 'text-white/75'
            }`}
          >
            {vibeStateLabel}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={cycleVibeOverride}
            title="Режим энергии: Авто / Рейв / Чилл"
            className={`min-h-[38px] px-3 py-1.5 rounded-full inline-flex items-center gap-1.5 border text-xs font-semibold spring-press cursor-pointer backdrop-blur-md ${
              vibeOverride === 'rave'
                ? 'bg-accent/25 border-accent/55 text-white shadow-[0_0_16px_rgba(var(--accent-rgb),0.35)]'
                : vibeOverride === 'chill'
                ? 'bg-cyan-400/15 border-cyan-300/40 text-cyan-100'
                : 'bg-white/[0.08] border-white/[0.12] text-white/85 hover:text-white'
            }`}
          >
            {vibeOverride === 'rave' ? (
              <Flame size={14} className="text-accent" />
            ) : vibeOverride === 'chill' ? (
              <Waves size={14} className="text-cyan-300" />
            ) : (
              <Sparkles size={14} className="text-accent" />
            )}
            <span>
              {vibeOverride === 'auto' ? 'Авто' : vibeOverride === 'rave' ? 'Рейв' : 'Чилл'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setShowLyrics((v) => !v);
            }}
            aria-pressed={showLyrics}
            title={showLyrics ? 'Скрыть текст' : 'Показать текст'}
            className={`min-h-[38px] px-3 py-1.5 rounded-full inline-flex items-center gap-1.5 border text-xs font-semibold spring-press cursor-pointer backdrop-blur-md ${
              showLyrics
                ? 'bg-accent/20 border-accent/45 text-white'
                : 'bg-white/[0.08] border-white/[0.12] text-white/75 hover:text-white'
            }`}
          >
            <Mic2 size={14} />
            <span className="hidden sm:inline">Текст</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onClose();
            }}
            aria-label="Выйти из режима Живое ядро"
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/[0.11] hover:bg-white/[0.18] border border-white/[0.16] text-xs font-bold text-white spring-press cursor-pointer backdrop-blur-md shadow-lg"
          >
            <X size={16} />
            <span>Выйти</span>
          </button>
        </div>
      </header>

      {/* Center Stage: Fullscreen Nebula Background + Interactive 3D Orb + Kinetic Lyrics */}
      <main
        className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center px-5 lg:px-10 gap-3 sm:gap-5 lg:gap-6"
        onClick={() => setControlsVisible((v) => !v)}
      >
        <div
          className={`w-full transition-[max-width] duration-300 ${
            hasSyncedLyrics
              ? 'max-w-[min(320px,68vw)] sm:max-w-[min(460px,46vh)] lg:max-w-[min(560px,52vh)] xl:max-w-[min(640px,56vh)]'
              : 'max-w-[min(420px,78vw)] sm:max-w-[min(540px,56vh)] lg:max-w-[min(660px,64vh)] xl:max-w-[min(740px,68vh)]'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          <WaveVisualizerOrb
            onTogglePlay={handleOrbToggle}
            isPlaying={isPlaying}
            hideCenterButton={true}
            showAmbientBackground={true}
            vibeOverride={vibeOverride}
            onVibeStateChange={setDetectedVibe}
            className="max-w-full"
          />
        </div>

        {/* Animated 3-Line Kinetic Lyrics Cinema & Track Medallion */}
        <div className="relative z-20 max-w-2xl lg:max-w-4xl xl:max-w-5xl w-full flex flex-col items-center text-center gap-3 lg:gap-4 pointer-events-none">
          {hasSyncedLyrics && activeLine && (
            <div className="w-full min-h-[104px] sm:min-h-[124px] lg:min-h-[146px] flex flex-col items-center justify-center gap-1.5 lg:gap-2.5 px-2">
              <p
                className="font-title text-xs sm:text-sm lg:text-base xl:text-lg text-white/35 line-clamp-1 transition-opacity duration-300 min-h-[18px]"
              >
                {prevLineText || '\u00A0'}
              </p>

              <div
                key={`zen-line-${activeLineIndex}`}
                className="animate-zen-lyric-enter flex flex-col items-center gap-2 lg:gap-3 max-w-full"
              >
                <p
                  className="font-title text-xl sm:text-3xl lg:text-4xl xl:text-[42px] font-extrabold text-white leading-snug tracking-tight"
                  style={{
                    textShadow:
                      '0 0 28px rgba(var(--accent-rgb), 0.55), 0 4px 20px rgba(0, 0, 0, 0.85)',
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

                <div className="w-24 sm:w-32 lg:w-44 h-[2px] lg:h-[3px] rounded-full bg-white/[0.12] overflow-hidden">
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

              <p
                className="font-title text-xs sm:text-sm lg:text-base xl:text-lg text-white/45 line-clamp-1 transition-opacity duration-300 min-h-[18px]"
              >
                {nextLine?.text || '\u00A0'}
              </p>
            </div>
          )}

          {currentTrack && (
            <div className="inline-flex items-center gap-3 lg:gap-3.5 px-4 lg:px-5 py-2 lg:py-2.5 rounded-full glass-surface border border-white/[0.1] max-w-full">
              <div className="w-8 h-8 lg:w-10 lg:h-10 rounded-full overflow-hidden bg-dark-surface-container border border-white/15 shrink-0 flex items-center justify-center">
                {coverUrl ? (
                  <img src={coverUrl} alt={currentTrack.title} className="w-full h-full object-cover" />
                ) : (
                  <Disc size={16} className="text-accent" />
                )}
              </div>
              <div className="min-w-0 text-left">
                <div className="font-title text-xs sm:text-sm lg:text-base font-bold text-white truncate max-w-[210px] sm:max-w-xs lg:max-w-md">
                  {currentTrack.title}
                </div>
                <div className="text-[11px] lg:text-xs text-white/65 truncate max-w-[210px] sm:max-w-xs lg:max-w-md">
                  {currentTrack.artists.join(', ')}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Bottom Floating Glass Transport Bar — z-30 keeps controls crisp above nebula */}
      <footer
        className={`relative z-30 flex items-center justify-center px-4 pb-[calc(20px+var(--sab,0px))] pt-2 transition-opacity duration-300 ${
          controlsVisible ? 'opacity-100' : 'opacity-65 hover:opacity-100'
        }`}
      >
        <div className="inline-flex items-center gap-3 sm:gap-4 lg:gap-5 px-5 lg:px-7 py-2.5 lg:py-3 rounded-full glass-surface border border-white/[0.12]">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              playPrev();
            }}
            aria-label="Предыдущий трек"
            className="w-9 h-9 lg:w-10 lg:h-10 rounded-full flex items-center justify-center text-white/80 hover:text-white spring-press cursor-pointer"
          >
            <SkipBack size={19} fill="currentColor" />
          </button>

          <button
            type="button"
            onClick={handleOrbToggle}
            aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
            className="w-12 h-12 lg:w-14 lg:h-14 rounded-full bg-accent text-white flex items-center justify-center shadow-[0_6px_22px_rgba(var(--accent-rgb),0.55)] spring-press cursor-pointer"
          >
            {isPlaying ? (
              <Pause size={21} fill="currentColor" />
            ) : (
              <Play size={21} fill="currentColor" className="ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              playNext();
            }}
            aria-label="Следующий трек"
            className="w-9 h-9 rounded-full flex items-center justify-center text-white/80 hover:text-white spring-press cursor-pointer"
          >
            <SkipForward size={19} fill="currentColor" />
          </button>

          {currentTrack && (
            <>
              <div className="w-px h-5 bg-white/[0.12]" />
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('like');
                  setHeartPop(true);
                  setTimeout(() => setHeartPop(false), 380);
                  toggleLike(currentTrack);
                }}
                aria-label={trackLiked ? 'Убрать из любимого' : 'Нравится'}
                className={`w-9 h-9 rounded-full flex items-center justify-center spring-press cursor-pointer ${
                  heartPop ? 'animate-heart-pop' : ''
                } ${trackLiked ? 'text-accent' : 'text-white/70 hover:text-white'}`}
              >
                <Heart size={18} fill={trackLiked ? 'currentColor' : 'none'} />
              </button>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}

export default ZenStageModal;
