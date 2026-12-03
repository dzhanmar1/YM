import { useEffect, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Heart,
  X,
  Disc,
  Radio,
} from 'lucide-react';
import { useWindowStore } from '../store/windowStore';
import { usePlayerStore } from '../store/playerStore';
import { useLyricsStore } from '../store/lyricsStore';
import { WaveVisualizerOrb } from './WaveVisualizerOrb';
import { formatCoverUrl } from '../types';
import { triggerHaptic } from '../utils/haptics';

export function ZenStageModal() {
  const zenStageOpen = useWindowStore((s) => s.zenStageOpen);
  const setZenStageOpen = useWindowStore((s) => s.setZenStageOpen);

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
  const [heartPop, setHeartPop] = useState(false);

  useEffect(() => {
    if (!zenStageOpen) return;
    setControlsVisible(true);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setZenStageOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zenStageOpen, setZenStageOpen]);

  if (!zenStageOpen) return null;

  const coverUrl = currentTrack?.cover_uri ? formatCoverUrl(currentTrack.cover_uri, '200x200') : null;
  const trackLiked = currentTrack ? likedIds.has(currentTrack.id) : false;
  const activeLyricText =
    lyrics?.is_synced && activeLineIndex >= 0 && lyrics.lines[activeLineIndex]
      ? lyrics.lines[activeLineIndex].text
      : null;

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
      className="fixed inset-0 z-[96] bg-[#0B0E17] text-white flex flex-col justify-between overflow-hidden select-none animate-fade-in"
      onMouseMove={() => setControlsVisible(true)}
    >
      {/* Top Minimal Header */}
      <header
        className={`relative z-10 flex items-center justify-between px-5 sm:px-8 pt-[calc(14px+var(--sat,0px))] pb-3 transition-opacity duration-300 ${
          controlsVisible ? 'opacity-100' : 'opacity-40'
        }`}
      >
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] backdrop-blur-md">
          <Radio size={13} className="text-accent animate-pulse" />
          <span className="font-label text-xs font-semibold text-white/90">
            {waveMode ? 'Живое Ядро · Волна' : `Живое Ядро · ${playbackSource || 'YM'}`}
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            triggerHaptic('selection');
            setZenStageOpen(false);
          }}
          aria-label="Выйти из режима Живое ядро"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] text-xs font-semibold text-white spring-press cursor-pointer backdrop-blur-md"
        >
          <X size={14} />
          <span className="hidden sm:inline">Закрыть</span>
        </button>
      </header>

      {/* Center Stage: Fullscreen Nebula Background + Large Interactive 3D Orb */}
      <main
        className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center px-6 gap-5"
        onClick={() => setControlsVisible((v) => !v)}
      >
        <div
          className="w-full max-w-[min(480px,78vw)] sm:max-w-[min(520px,54vh)]"
          onClick={(e) => e.stopPropagation()}
        >
          <WaveVisualizerOrb
            onTogglePlay={handleOrbToggle}
            isPlaying={isPlaying}
            hideCenterButton={true}
            showAmbientBackground={true}
            className="max-w-full"
          />
        </div>

        {/* Live Synchronized Lyric Line & Track Medallion */}
        <div className="max-w-xl w-full flex flex-col items-center text-center gap-3 pointer-events-none">
          {activeLyricText && (
            <p className="font-title text-lg sm:text-2xl font-bold text-white/95 leading-snug drop-shadow-[0_4px_24px_rgba(0,0,0,0.85)] px-3">
              {activeLyricText}
            </p>
          )}

          {currentTrack && (
            <div className="inline-flex items-center gap-3 px-4 py-2 rounded-full glass-surface border border-white/[0.1] max-w-full">
              <div className="w-8 h-8 rounded-full overflow-hidden bg-dark-surface-container border border-white/15 shrink-0 flex items-center justify-center">
                {coverUrl ? (
                  <img src={coverUrl} alt={currentTrack.title} className="w-full h-full object-cover" />
                ) : (
                  <Disc size={15} className="text-accent" />
                )}
              </div>
              <div className="min-w-0 text-left">
                <div className="font-title text-xs sm:text-sm font-bold text-white truncate max-w-[230px] sm:max-w-xs">
                  {currentTrack.title}
                </div>
                <div className="text-[11px] text-white/65 truncate max-w-[230px] sm:max-w-xs">
                  {currentTrack.artists.join(', ')}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Bottom Floating Glass Transport Bar */}
      <footer
        className={`relative z-10 flex items-center justify-center px-4 pb-[calc(22px+var(--sab,0px))] pt-2 transition-opacity duration-300 ${
          controlsVisible ? 'opacity-100' : 'opacity-25 hover:opacity-100'
        }`}
      >
        <div className="inline-flex items-center gap-3 sm:gap-4 px-5 py-2.5 rounded-full glass-surface border border-white/[0.12]">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              playPrev();
            }}
            aria-label="Предыдущий трек"
            className="w-9 h-9 rounded-full flex items-center justify-center text-white/80 hover:text-white spring-press cursor-pointer"
          >
            <SkipBack size={19} fill="currentColor" />
          </button>

          <button
            type="button"
            onClick={handleOrbToggle}
            aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
            className="w-12 h-12 rounded-full bg-accent text-white flex items-center justify-center shadow-[0_6px_22px_rgba(var(--accent-rgb),0.55)] spring-press cursor-pointer"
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
