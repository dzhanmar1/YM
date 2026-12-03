import React, { useRef, useEffect } from 'react';
import { Play, Pause, Disc, Radio, ArrowLeft, Trash2, Shuffle } from 'lucide-react';
import { usePlayerStore } from '../../store/playerStore';
import { formatCoverUrl, formatDuration } from '../../types';
import { useDraggableSheet } from '../../hooks/useDraggableSheet';
import { triggerHaptic } from '../../utils/haptics';

interface MobileQueueModalProps {
  onBackToPlayer: () => void;
}

export function MobileQueueModal({ onBackToPlayer }: MobileQueueModalProps) {
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const waveMode = usePlayerStore((s) => s.waveMode);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);

  const activeTrackRef = useRef<HTMLLIElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);

  const { sheetRef, dismissWithAnimation } = useDraggableSheet({
    onDismiss: onBackToPlayer,
    backdropRef,
    scrollContainerRef,
    threshold: 90,
  });

  useEffect(() => {
    if (activeTrackRef.current) {
      activeTrackRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [queueIndex]);

  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center overflow-hidden">
      <div
        ref={backdropRef}
        onClick={dismissWithAnimation}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm animate-fade-in"
      />

      <div
        ref={sheetRef}
        className="relative z-10 h-[94%] w-full max-w-lg mx-auto flex flex-col justify-between overflow-hidden rounded-t-3xl bg-[#10131C]/92 backdrop-blur-2xl border-t border-white/[0.12] text-dark-on-surface antialiased select-none overscroll-contain shadow-2xl animate-sheet-up"
        style={{ willChange: 'transform' }}
      >
        {/* Header */}
        <header className="sticky top-0 z-20 bg-[#10131C]/80 backdrop-blur-md px-page-margin pt-3 pb-gutter-md flex flex-col gap-gutter-md border-b border-white/[0.08] shrink-0">
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                dismissWithAnimation();
              }}
              aria-label="Вернуться к плееру"
              className="py-1 px-gutter-xl focus:outline-none spring-press"
            >
              <span className="block w-10 h-1 rounded-full bg-white/25 hover:bg-white/45 transition-colors" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-gutter-sm min-w-0">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  dismissWithAnimation();
                }}
                className="w-8 h-8 rounded-full bg-white/[0.06] border border-white/[0.1] flex items-center justify-center text-muted hover:text-white spring-press"
              >
                <ArrowLeft size={16} />
              </button>
              <h1 className="font-headline text-title-lg text-white truncate">
                Очередь
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {waveMode && (
                <span className="inline-flex items-center gap-1 font-mono text-label-sm text-accent bg-accent/15 px-2.5 py-0.5 rounded-full border border-accent/30">
                  <Radio size={12} />
                  <span>Волна</span>
                </span>
              )}
              <span className="font-mono text-label-sm text-white/70 bg-white/[0.06] px-2.5 py-0.5 rounded-full border border-white/[0.1] tabular-nums">
                {queue.length}
              </span>
            </div>
          </div>
        </header>

        {/* Queue Track List */}
        <main
          ref={scrollContainerRef}
          className="relative z-10 flex-1 px-page-margin py-gutter-md overflow-y-auto no-scrollbar"
        >
          {queue.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-center text-muted font-mono text-body-sm">
              Очередь пуста
            </div>
          ) : (
            <ul className="flex flex-col gap-1 pb-16">
              {queue.map((track, idx) => {
                const isCurrent = idx === queueIndex;
                const cover = track.cover_uri ? formatCoverUrl(track.cover_uri, '100x100') : null;

                return (
                  <li
                    key={`${track.id}-${idx}`}
                    ref={isCurrent ? activeTrackRef : null}
                    onClick={() => {
                      triggerHaptic('light');
                      playTrack(track, queue, idx, waveMode);
                    }}
                    className={`flex items-center justify-between gap-gutter-md p-2 rounded-2xl cursor-pointer transition-all spring-press ${
                      isCurrent
                        ? 'bg-white/[0.1] border border-white/[0.14] text-white shadow-sm'
                        : 'hover:bg-white/[0.05] text-muted hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-gutter-md min-w-0 flex-1">
                      <span
                        className={`font-mono text-label-sm w-5 text-center tabular-nums shrink-0 flex items-center justify-center ${
                          isCurrent ? 'text-accent font-bold' : 'text-muted'
                        }`}
                      >
                        {isCurrent && isPlaying ? (
                          <span className="eq-bars">
                            <span />
                            <span />
                            <span />
                          </span>
                        ) : (
                          idx + 1
                        )}
                      </span>

                      {cover ? (
                        <img
                          src={cover}
                          alt={track.title}
                          className="w-11 h-11 rounded-xl object-cover shrink-0 bg-dark-surface-container shadow-sm"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-xl bg-dark-surface-container flex items-center justify-center shrink-0 text-muted">
                          <Disc size={20} />
                        </div>
                      )}

                      <div className="flex flex-col min-w-0">
                        <span
                          className={`font-title text-title-md truncate ${
                            isCurrent ? 'text-white font-semibold' : 'text-white/90'
                          }`}
                        >
                          {track.title}
                        </span>
                        <span className="font-body text-body-sm text-white/60 truncate">
                          {track.artists.join(', ')}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-label-sm text-white/55 tabular-nums">
                        {formatDuration(track.duration_ms)}
                      </span>
                      {!isCurrent && (
                        <button
                          type="button"
                          aria-label="Убрать из очереди"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerHaptic('selection');
                            removeFromQueue(idx);
                          }}
                          className="p-1.5 rounded-lg text-muted hover:text-accent transition-colors"
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </main>

        {/* Floating Bottom Control Pill */}
        <footer className="sticky bottom-0 z-20 px-page-margin pb-[calc(18px+var(--sab,0px))] pt-gutter-md bg-gradient-to-t from-[#10131C] via-[#10131C]/90 to-transparent shrink-0">
          <div className="rounded-2xl glass-surface p-gutter-md flex items-center justify-between gap-gutter-md">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                dismissWithAnimation();
              }}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-full bg-white/[0.06] border border-white/[0.08] text-white hover:bg-white/[0.1] spring-press"
            >
              <Disc size={17} />
              <span className="font-label text-label-md">Плеер</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                togglePlay();
              }}
              aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
              className="w-12 h-12 rounded-full bg-white text-[#10131C] flex items-center justify-center spring-press shadow-lg"
            >
              {isPlaying ? (
                <Pause size={22} fill="currentColor" />
              ) : (
                <Play size={22} fill="currentColor" className="ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                toggleShuffle();
              }}
              className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-full bg-white/[0.06] border spring-press ${
                shuffle ? 'text-accent border-accent/50' : 'text-white border-white/[0.08] hover:bg-white/[0.1]'
              }`}
            >
              <Shuffle size={17} />
              <span className="font-label text-label-md">Микс</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
export default MobileQueueModal;
