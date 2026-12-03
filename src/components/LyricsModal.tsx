import { useEffect, useRef, useState } from 'react';
import { Play, Pause, Disc, Quote, Mic2, Radio, Check, Loader2, Minus, Plus, RotateCcw } from 'lucide-react';
import { usePlayerStore } from '../store/playerStore';
import { useLyricsStore } from '../store/lyricsStore';
import { formatCoverUrl } from '../types';
import { useDraggableSheet } from '../hooks/useDraggableSheet';
import { triggerHaptic } from '../utils/haptics';
import { getCurrentAudioTime } from '../utils/audioBridge';

interface LyricsModalProps {
  onBackToPlayer?: () => void;
}

export function LyricsModal({ onBackToPlayer }: LyricsModalProps) {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const seek = usePlayerStore((s) => s.seek);

  const lyrics = useLyricsStore((s) => s.lyrics);
  const lyricsLoading = useLyricsStore((s) => s.isLoading);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);
  const syncOffsetMs = useLyricsStore((s) => s.syncOffsetMs);
  const setSyncOffsetMs = useLyricsStore((s) => s.setSyncOffsetMs);
  const [copied, setCopied] = useState(false);

  const activeLineRef = useRef<HTMLLIElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);

  // High-frequency audio clock polling (60ms) so iOS/PWA never lags behind Safari's throttled timeupdate
  useEffect(() => {
    if (!isPlaying || !lyrics?.is_synced) return;
    const syncOnce = () => {
      const t = getCurrentAudioTime();
      if (t !== null && Number.isFinite(t)) {
        useLyricsStore.getState().updateActiveLine(t * 1000);
      }
    };
    syncOnce();
    const timer = window.setInterval(syncOnce, 60);
    return () => window.clearInterval(timer);
  }, [isPlaying, lyrics?.is_synced]);

  // Center active line using container.scrollTo instead of scrollIntoView (eliminates Safari backdrop artifacts)
  useEffect(() => {
    const container = scrollContainerRef.current;
    const el = activeLineRef.current;
    if (!container || !el) return;

    const targetTop = Math.max(
      0,
      el.offsetTop - container.clientHeight * 0.42 + el.clientHeight * 0.5
    );
    container.scrollTo({ top: targetTop, behavior: 'smooth' });
  }, [activeLineIndex]);

  const coverUrl = currentTrack?.cover_uri
    ? formatCoverUrl(currentTrack.cover_uri, '200x200')
    : null;

  const handleCopyQuote = () => {
    const lineText =
      lyrics?.lines && activeLineIndex >= 0 && activeLineIndex < lyrics.lines.length
        ? lyrics.lines[activeLineIndex]?.text
        : lyrics?.lines?.[0]?.text || lyrics?.raw_text?.split('\n')[0];
    if (!lineText) return;

    const quoteText = `«${lineText}» — ${currentTrack?.artists.join(', ')} (${currentTrack?.title})`;
    navigator.clipboard.writeText(quoteText).then(() => {
      triggerHaptic('success');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  };

  const { sheetRef, dismissWithAnimation } = useDraggableSheet({
    onDismiss: () => onBackToPlayer?.(),
    backdropRef,
    scrollContainerRef,
    threshold: 90,
  });

  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center overflow-hidden">
      <div
        ref={backdropRef}
        onClick={dismissWithAnimation}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm animate-fade-in"
      />

      <div
        ref={sheetRef}
        className="relative z-10 h-[94%] w-full max-w-lg mx-auto flex flex-col justify-between overflow-hidden rounded-t-3xl bg-[#10131C]/95 border-t border-white/[0.12] text-dark-on-surface antialiased select-none overscroll-contain shadow-2xl animate-sheet-up"
        style={{ willChange: 'transform' }}
      >
        {/* Minimal Context Header */}
        <header className="sticky top-0 z-20 bg-[#10131C]/90 backdrop-blur-md px-page-margin pt-3 pb-gutter-md flex flex-col gap-gutter-sm border-b border-white/[0.08] shrink-0">
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                dismissWithAnimation();
              }}
              aria-label="Вернуться к обложке"
              className="py-1 px-gutter-xl focus:outline-none spring-press"
            >
              <span className="block w-10 h-1 rounded-full bg-white/25 hover:bg-white/45 transition-colors" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-gutter-md rounded-full bg-white/[0.05] border border-white/[0.09] p-gutter-xs pr-gutter-md">
            <div className="flex items-center gap-gutter-md min-w-0">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={currentTrack?.title || ''}
                  className="w-10 h-10 rounded-full object-cover shrink-0 border border-white/10"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-dark-surface-container flex items-center justify-center shrink-0 text-accent">
                  <Disc size={20} />
                </div>
              )}
              <div className="flex flex-col min-w-0">
                <span className="font-title text-label-lg text-white truncate">
                  {currentTrack?.title || 'Нет трека'}
                </span>
                <span className="font-body text-label-sm text-white/65 truncate">
                  {currentTrack?.artists.join(', ') || '—'}
                </span>
              </div>
            </div>

            {lyrics?.is_synced ? (
              <div className="flex items-center gap-1 rounded-full bg-white/[0.06] border border-white/[0.08] px-1.5 py-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    setSyncOffsetMs(syncOffsetMs - 200);
                  }}
                  title="Замедлить текст (-0.2с)"
                  className="w-5 h-5 rounded-full flex items-center justify-center text-white/70 hover:text-white"
                >
                  <Minus size={11} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setSyncOffsetMs(220);
                  }}
                  title="Сбросить тайминг текста"
                  className="font-mono text-[10px] text-white/85 px-1 tabular-nums inline-flex items-center gap-1"
                >
                  <span>{syncOffsetMs >= 0 ? `+${(syncOffsetMs / 1000).toFixed(1)}` : (syncOffsetMs / 1000).toFixed(1)}с</span>
                  {syncOffsetMs !== 220 && <RotateCcw size={9} className="text-accent" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    setSyncOffsetMs(syncOffsetMs + 200);
                  }}
                  title="Ускорить текст (+0.2с)"
                  className="w-5 h-5 rounded-full flex items-center justify-center text-white/70 hover:text-white"
                >
                  <Plus size={11} />
                </button>
              </div>
            ) : (
              <Radio size={18} className="shrink-0 animate-pulse text-accent" />
            )}
          </div>
        </header>

        {/* Smooth GPU-Composited Lyrics Stream */}
        <main
          ref={scrollContainerRef}
          className="relative z-10 flex-1 px-page-margin overflow-y-auto no-scrollbar"
        >
          {lyricsLoading ? (
            <div className="flex flex-col items-center justify-center h-full py-20 gap-3 text-dark-on-surface-variant">
              <Loader2 size={28} className="animate-spin text-accent" />
              <span className="font-mono text-xs uppercase tracking-wider">Загружаем текст...</span>
            </div>
          ) : lyrics && lyrics.lines && lyrics.lines.length > 0 ? (
            <div className={lyrics.is_synced ? 'py-[18vh]' : 'py-8'}>
              {!lyrics.is_synced && (
                <div className="mb-5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] font-medium text-white/75">
                  <span>Текст без синхронизации</span>
                </div>
              )}
              <ul className="flex flex-col gap-5">
                {lyrics.lines.map((line, idx) => {
                  const isActive = lyrics.is_synced && idx === activeLineIndex;
                  const isPast = lyrics.is_synced && idx < activeLineIndex;
                  return (
                    <li
                      key={`${line.time_ms}-${idx}`}
                      ref={isActive ? activeLineRef : null}
                      onClick={() => {
                        if (lyrics.is_synced && line.time_ms !== undefined) {
                          triggerHaptic('selection');
                          seek(line.time_ms / 1000);
                        }
                      }}
                      className={`origin-left transition-[transform,opacity] duration-200 ease-out ${
                        lyrics.is_synced ? 'cursor-pointer' : ''
                      } ${
                        !lyrics.is_synced
                          ? 'opacity-95'
                          : isActive
                          ? 'opacity-100 scale-[1.03]'
                          : isPast
                          ? 'opacity-45 hover:opacity-85 scale-100'
                          : 'opacity-55 hover:opacity-90 scale-100'
                      }`}
                    >
                      <p
                        className={
                          !lyrics.is_synced
                            ? 'font-body text-[17px] leading-relaxed text-white font-normal'
                            : 'font-title text-[21px] leading-[1.35] text-white font-bold tracking-tight'
                        }
                      >
                        {line.text}
                      </p>
                      {isActive && (
                        <span
                          className="inline-block mt-1.5 w-14 h-[3px] rounded-full bg-accent"
                          style={{
                            boxShadow: '0 0 12px rgba(var(--accent-rgb), 0.7)',
                          }}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-center py-20 gap-gutter-md">
              <div className="w-16 h-16 rounded-full bg-white/[0.06] flex items-center justify-center text-muted">
                <Mic2 size={32} />
              </div>
              <div className="flex flex-col gap-gutter-xs max-w-xs">
                <h2 className="font-display text-title-lg text-white">
                  Текст пока не добавлен
                </h2>
                <p className="font-body text-body-sm text-muted">
                  Для этой композиции текст песни отсутствует в каталоге.
                </p>
              </div>
            </div>
          )}
        </main>

        {/* Thumb-Zone Floating Bottom Control Pill */}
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
              <span className="font-label text-label-md">Обложка</span>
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
              onClick={handleCopyQuote}
              className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-full bg-white/[0.06] border spring-press ${
                copied ? 'text-accent border-accent/50' : 'text-white border-white/[0.08] hover:bg-white/[0.1]'
              }`}
            >
              {copied ? <Check size={17} /> : <Quote size={17} className="text-accent" />}
              <span className="font-prosto text-label-md tracking-wide">{copied ? 'Скопировано!' : 'Цитата'}</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
export default LyricsModal;
