import { useEffect, useRef, useState } from 'react';
import {
  X,
  Sparkles,
  Play,
  Pause,
  Download,
  ChevronLeft,
  ChevronRight,
  Music2,
  User,
  Calendar,
  Award,
  Loader2,
  Check,
} from 'lucide-react';
import { useWindowStore } from '../store/windowStore';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { formatCoverUrl, formatDuration } from '../types';
import {
  buildYearRecap,
  exportRecapPosterPng,
  type YearRecapData,
} from '../utils/yearRecapAnalyzer';

const SLIDE_COUNT = 7;
const SLIDE_DURATION_MS = 7000;

export function YearRecapModal() {
  const open = useWindowStore((s) => s.yearRecapOpen);
  const setOpen = useWindowStore((s) => s.setYearRecapOpen);

  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const setQueue = usePlayerStore((s) => s.setQueue);

  const openArtist = useNavigationStore((s) => s.openArtist);

  const [recap, setRecap] = useState<YearRecapData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [slideProgress, setSlideProgress] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setSlide(0);
    setSlideProgress(0);
    setPaused(false);
    setExported(false);

    if (recap) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    buildYearRecap(2026)
      .then((res) => {
        if (!cancelled) setRecap(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Не удалось собрать итоги года');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, recap]);

  // Auto-advance Stories timer
  useEffect(() => {
    if (!open || loading || error || !recap || paused) return;

    const tickMs = 50;
    const step = (tickMs / SLIDE_DURATION_MS) * 100;
    const timer = window.setInterval(() => {
      setSlideProgress((prev) => {
        if (prev + step >= 100) {
          if (slide < SLIDE_COUNT - 1) {
            setSlide((s) => Math.min(SLIDE_COUNT - 1, s + 1));
            return 0;
          }
          setPaused(true);
          return 100;
        }
        return prev + step;
      });
    }, tickMs);

    return () => window.clearInterval(timer);
  }, [open, loading, error, recap, paused, slide]);

  // Keyboard navigation
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      } else if (e.key === 'ArrowRight') {
        goNextSlide();
      } else if (e.key === 'ArrowLeft') {
        goPrevSlide();
      } else if (e.key === ' ') {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!open) return null;

  const goNextSlide = () => {
    if (slide < SLIDE_COUNT - 1) {
      setSlide((s) => s + 1);
      setSlideProgress(0);
    } else {
      setSlideProgress(100);
      setPaused(true);
    }
  };

  const goPrevSlide = () => {
    if (slide > 0) {
      setSlide((s) => s - 1);
      setSlideProgress(0);
    } else {
      setSlideProgress(0);
    }
  };

  const handlePlayYearPlaylist = () => {
    if (!recap) return;
    const tracksToPlay = recap.yearPlaylist?.tracks?.length ? recap.yearPlaylist.tracks : recap.topTracks;
    if (tracksToPlay.length > 0) {
      setQueue(tracksToPlay, 0, recap.yearPlaylist?.title || `Мой ${recap.recapYear}`);
      setOpen(false);
    }
  };

  const handleExportPoster = async () => {
    if (!recap || exporting) return;
    setExporting(true);
    try {
      await exportRecapPosterPng(recap);
      setExported(true);
      setTimeout(() => setExported(false), 3000);
    } catch (e) {
      console.error('Export poster failed:', e);
    } finally {
      setExporting(false);
    }
  };

  const maxMonthlyCount = recap
    ? Math.max(1, ...recap.monthlyCounts.map((m) => m.count))
    : 1;

  return (
    <div
      className="fixed inset-0 z-[90] bg-[#0B0E17] text-dark-on-surface flex items-center justify-center overflow-hidden select-none"
      onTouchStart={(e) => {
        if (e.touches.length === 1) {
          touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }
      }}
      onTouchEnd={(e) => {
        if (!touchStartRef.current || e.changedTouches.length !== 1) return;
        const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
        const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
        touchStartRef.current = null;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (dx < 0) goNextSlide();
          else goPrevSlide();
        }
      }}
    >
      {/* Dynamic Story Background */}
      <div
        className="pointer-events-none absolute inset-0 transition-all duration-700"
        style={{
          background:
            slide === 0
              ? 'radial-gradient(circle at 20% 20%, rgba(255,59,92,0.28), transparent 55%), radial-gradient(circle at 80% 80%, rgba(124,58,237,0.24), transparent 55%), #0B0E17'
              : slide === 1
              ? 'radial-gradient(circle at 50% 30%, rgba(255,59,92,0.34), transparent 60%), #10131C'
              : slide === 2
              ? 'radial-gradient(circle at 75% 25%, rgba(245,158,11,0.22), transparent 55%), radial-gradient(circle at 25% 75%, rgba(255,59,92,0.22), transparent 55%), #10131C'
              : slide === 3
              ? 'radial-gradient(circle at 50% 25%, rgba(124,58,237,0.32), transparent 60%), #10131C'
              : slide === 4
              ? 'radial-gradient(circle at 30% 70%, rgba(16,185,129,0.22), transparent 55%), radial-gradient(circle at 80% 20%, rgba(255,59,92,0.22), transparent 55%), #10131C'
              : slide === 5
              ? 'radial-gradient(circle at 70% 40%, rgba(56,189,248,0.24), transparent 55%), radial-gradient(circle at 20% 70%, rgba(255,59,92,0.24), transparent 55%), #10131C'
              : 'radial-gradient(circle at 50% 20%, rgba(255,59,92,0.32), transparent 60%), radial-gradient(circle at 80% 80%, rgba(124,58,237,0.28), transparent 60%), #0B0E17',
        }}
      />

      {/* Story Card Container */}
      <div className="relative z-10 w-full h-full md:max-w-[520px] md:h-[90dvh] md:max-h-[860px] md:rounded-3xl md:border md:border-white/10 md:shadow-2xl bg-black/35 backdrop-blur-xl flex flex-col overflow-hidden pt-[calc(12px+var(--sat,0px))] pb-[calc(16px+var(--sab,0px))]">
        {/* Top Progress Bars + Controls */}
        <div className="px-4 pt-2 pb-3 flex flex-col gap-3 shrink-0 z-20">
          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: SLIDE_COUNT }).map((_, i) => {
              const fillPct = i < slide ? 100 : i === slide ? slideProgress : 0;
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setSlide(i);
                    setSlideProgress(0);
                  }}
                  aria-label={`Слайд ${i + 1}`}
                  className="h-1 rounded-full bg-white/20 overflow-hidden cursor-pointer"
                >
                  <div
                    className="h-full bg-white rounded-full transition-[width] duration-75"
                    style={{ width: `${fillPct}%` }}
                  />
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-md bg-accent text-white text-[10px] font-black flex items-center justify-center shadow-sm">
                YM
              </span>
              <span className="font-mono text-xs font-semibold text-white/90">
                Итоги {recap?.recapYear || 2026}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {!loading && recap && (
                <button
                  type="button"
                  onClick={() => setPaused((p) => !p)}
                  aria-label={paused ? 'Продолжить' : 'Пауза'}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
                >
                  {paused ? <Play size={14} fill="currentColor" /> : <Pause size={14} />}
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Закрыть итоги"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>

        {/* Left / Right Invisible Tap Zones (behind interactive elements) */}
        {!loading && !error && recap && (
          <>
            <button
              type="button"
              onClick={goPrevSlide}
              aria-label="Предыдущий слайд"
              className="hidden md:flex absolute left-2 top-1/2 -translate-y-1/2 z-30 w-9 h-9 rounded-full bg-black/45 hover:bg-black/75 border border-white/15 items-center justify-center text-white/80 hover:text-white cursor-pointer"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              onClick={goNextSlide}
              aria-label="Следующий слайд"
              className="hidden md:flex absolute right-2 top-1/2 -translate-y-1/2 z-30 w-9 h-9 rounded-full bg-black/45 hover:bg-black/75 border border-white/15 items-center justify-center text-white/80 hover:text-white cursor-pointer"
            >
              <ChevronRight size={18} />
            </button>
          </>
        )}

        {/* Main Story Stage */}
        <div
          className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 md:px-7 py-2 flex flex-col justify-center"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('button, a')) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = (e.clientX - rect.left) / rect.width;
            if (relX < 0.3) goPrevSlide();
            else if (relX > 0.7) goNextSlide();
          }}
        >
          {loading ? (
            <div className="flex flex-col items-center justify-center text-center gap-4 py-12">
              <div className="w-16 h-16 rounded-2xl bg-accent/20 border border-accent/40 flex items-center justify-center">
                <Loader2 size={28} className="animate-spin text-accent" />
              </div>
              <div>
                <h3 className="font-display text-xl font-bold text-white">Собираем твой 2026...</h3>
                <p className="text-xs text-muted mt-1">
                  Анализируем любимые треки, артистов и плейлист года
                </p>
              </div>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center text-center gap-4 py-12">
              <p className="text-sm text-rose-300">{error}</p>
              <button
                type="button"
                onClick={() => {
                  setRecap(null);
                  setError(null);
                }}
                className="px-4 py-2 rounded-xl bg-accent text-white text-xs font-bold cursor-pointer"
              >
                Попробовать снова
              </button>
            </div>
          ) : recap ? (
            <>
              {/* SLIDE 0: Intro */}
              {slide === 0 && (
                <div className="space-y-6 my-auto">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent/20 border border-accent/40 text-accent text-xs font-bold">
                    <Sparkles size={13} />
                    <span>ПЕРСОНАЛЬНЫЙ ОБЗОР</span>
                  </div>

                  <div>
                    <h2 className="font-display text-4xl sm:text-5xl font-extrabold tracking-tight text-white leading-none">
                      Твой {recap.recapYear}
                    </h2>
                    <p className="text-sm text-white/75 mt-3 leading-relaxed">
                      {recap.sourceLabel}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-4 rounded-2xl bg-white/[0.06] border border-white/10">
                      <div className="font-mono text-[11px] text-muted uppercase">
                        В {recap.recapYear} году
                      </div>
                      <div className="font-display text-3xl font-extrabold text-white mt-1 tabular-nums">
                        +{recap.yearLikedCount}
                      </div>
                      <div className="text-xs text-white/60 mt-0.5">любимых находок</div>
                    </div>

                    <div className="p-4 rounded-2xl bg-white/[0.06] border border-white/10">
                      <div className="font-mono text-[11px] text-muted uppercase">
                        Всего в коллекции
                      </div>
                      <div className="font-display text-3xl font-extrabold text-accent mt-1 tabular-nums">
                        {recap.totalLikedCount}
                      </div>
                      <div className="text-xs text-white/60 mt-0.5">сохранённых треков</div>
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-gradient-to-r from-accent/15 to-violet-500/15 border border-white/10 flex items-center justify-between">
                    <div>
                      <div className="font-mono text-[11px] text-white/70">Длительность итоговой подборки</div>
                      <div className="font-display text-xl font-bold text-white mt-0.5">
                        ~{recap.totalMinutes} мин музыки
                      </div>
                    </div>
                    <Music2 size={24} className="text-accent shrink-0" />
                  </div>
                </div>
              )}

              {/* SLIDE 1: #1 Top Track */}
              {slide === 1 && (
                <div className="flex flex-col items-center text-center gap-5 my-auto">
                  <span className="px-3 py-1 rounded-full bg-accent/20 border border-accent/40 text-accent font-mono text-[11px] font-bold uppercase tracking-wider">
                    Главный трек {recap.recapYear}
                  </span>

                  <div className="w-56 h-56 sm:w-64 sm:h-64 rounded-3xl overflow-hidden shadow-2xl border border-white/15 bg-dark-surface-container">
                    {recap.topTrack?.cover_uri ? (
                      <img
                        src={formatCoverUrl(recap.topTrack.cover_uri, '600x600')}
                        alt={recap.topTrack.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-muted">
                        <Music2 size={56} />
                      </div>
                    )}
                  </div>

                  {recap.topTrack ? (
                    <>
                      <div className="max-w-full px-2">
                        <h3 className="font-display text-2xl font-extrabold text-white truncate">
                          {recap.topTrack.title}
                        </h3>
                        <p className="text-sm text-white/75 mt-1 truncate">
                          {recap.topTrack.artists.join(', ')}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          if (!recap.topTrack) return;
                          if (currentTrack?.id === recap.topTrack.id) {
                            togglePlay();
                          } else {
                            playTrack(recap.topTrack, recap.topTracks, 0, false, `Итоги ${recap.recapYear}`);
                          }
                        }}
                        className="inline-flex items-center gap-2.5 px-6 py-3 rounded-full bg-accent hover:bg-accent-hover text-white font-bold text-sm shadow-xl shadow-accent/35 active:scale-95 transition-transform cursor-pointer"
                      >
                        {currentTrack?.id === recap.topTrack.id && isPlaying ? (
                          <>
                            <Pause size={18} fill="currentColor" />
                            <span>Пауза</span>
                          </>
                        ) : (
                          <>
                            <Play size={18} fill="currentColor" className="ml-0.5" />
                            <span>Включить трек</span>
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <p className="text-sm text-muted">Добавьте треки в любимые, чтобы увидеть хит года.</p>
                  )}
                </div>
              )}

              {/* SLIDE 2: Top 5 Tracks */}
              {slide === 2 && (
                <div className="space-y-4 my-auto">
                  <div>
                    <div className="font-mono text-[11px] text-accent uppercase tracking-widest font-bold">
                      Саундтрек года
                    </div>
                    <h3 className="font-display text-2xl font-extrabold text-white mt-1">
                      Топ-5 треков {recap.recapYear}
                    </h3>
                  </div>

                  <div className="space-y-2.5">
                    {recap.topTracks.map((t, idx) => {
                      const active = currentTrack?.id === t.id;
                      return (
                        <div
                          key={t.id}
                          className={`p-2.5 rounded-2xl border flex items-center gap-3 transition-colors ${
                            active
                              ? 'bg-accent/20 border-accent/60'
                              : 'bg-white/[0.06] border-white/10'
                          }`}
                        >
                          <span className="w-6 text-center font-mono text-sm font-bold text-accent shrink-0">
                            {idx + 1}
                          </span>
                          <div className="w-11 h-11 rounded-xl overflow-hidden bg-dark-surface-container shrink-0">
                            {t.cover_uri ? (
                              <img
                                src={formatCoverUrl(t.cover_uri, '100x100')}
                                alt={t.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-muted">
                                <Music2 size={16} />
                              </div>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-semibold text-white truncate">{t.title}</div>
                            <div className="text-xs text-white/65 truncate">{t.artists.join(', ')}</div>
                          </div>
                          <span className="font-mono text-[11px] text-white/50 hidden sm:inline shrink-0">
                            {formatDuration(t.duration_ms)}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (active) togglePlay();
                              else playTrack(t, recap.topTracks, idx, false, `Итоги ${recap.recapYear}`);
                            }}
                            aria-label="Воспроизвести"
                            className="w-8 h-8 rounded-full bg-white text-dark-surface flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
                          >
                            {active && isPlaying ? (
                              <Pause size={14} fill="currentColor" />
                            ) : (
                              <Play size={14} fill="currentColor" className="ml-0.5" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* SLIDE 3: Top Artists */}
              {slide === 3 && (
                <div className="space-y-4 my-auto">
                  <div>
                    <div className="font-mono text-[11px] text-accent uppercase tracking-widest font-bold">
                      Главные голоса
                    </div>
                    <h3 className="font-display text-2xl font-extrabold text-white mt-1">
                      Топ артистов года
                    </h3>
                  </div>

                  {recap.topArtists[0] && (
                    <button
                      type="button"
                      onClick={() => {
                        if (recap.topArtists[0].id) {
                          openArtist(recap.topArtists[0].id, recap.topArtists[0].name);
                          setOpen(false);
                        }
                      }}
                      className="w-full p-4 rounded-2xl bg-gradient-to-r from-accent/25 to-violet-500/20 border border-accent/40 flex items-center gap-4 text-left cursor-pointer hover:brightness-110 transition-all"
                    >
                      <div className="w-16 h-16 rounded-full overflow-hidden border-2 border-accent shrink-0 bg-dark-surface-container">
                        {recap.topArtists[0].cover_uri ? (
                          <img
                            src={formatCoverUrl(recap.topArtists[0].cover_uri, '200x200')}
                            alt={recap.topArtists[0].name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-muted">
                            <User size={24} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-mono text-[11px] font-bold text-accent uppercase">
                          #1 Артист года
                        </div>
                        <div className="font-display text-xl font-extrabold text-white truncate">
                          {recap.topArtists[0].name}
                        </div>
                        <div className="text-xs text-white/70 mt-0.5">
                          {recap.topArtists[0].trackCount} трек(ов) в вашей подборке года
                        </div>
                      </div>
                    </button>
                  )}

                  <div className="space-y-2">
                    {recap.topArtists.slice(1, 5).map((art, idx) => (
                      <button
                        key={art.name}
                        type="button"
                        onClick={() => {
                          if (art.id) {
                            openArtist(art.id, art.name);
                            setOpen(false);
                          }
                        }}
                        className="w-full p-2.5 rounded-2xl bg-white/[0.06] border border-white/10 hover:border-white/25 flex items-center gap-3 text-left cursor-pointer"
                      >
                        <span className="w-6 text-center font-mono text-xs font-bold text-white/70">
                          #{idx + 2}
                        </span>
                        <div className="w-10 h-10 rounded-full overflow-hidden bg-dark-surface-container shrink-0">
                          {art.cover_uri ? (
                            <img
                              src={formatCoverUrl(art.cover_uri, '100x100')}
                              alt={art.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-muted">
                              <User size={16} />
                            </div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold text-white truncate">{art.name}</div>
                          <div className="text-xs text-white/60 font-mono">
                            {art.trackCount} трек(а)
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* SLIDE 4: Monthly Rhythm */}
              {slide === 4 && (
                <div className="space-y-5 my-auto">
                  <div>
                    <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-400 uppercase tracking-widest font-bold">
                      <Calendar size={13} />
                      <span>Ритм {recap.recapYear}</span>
                    </div>
                    <h3 className="font-display text-2xl font-extrabold text-white mt-1">
                      Пик — {recap.peakMonth.fullLabel}
                    </h3>
                    <p className="text-xs text-white/70 mt-1">
                      В этом месяце вы добавили в любимые {recap.peakMonth.count} трек(ов)
                    </p>
                  </div>

                  <div className="p-4 rounded-2xl bg-white/[0.05] border border-white/10">
                    <div className="h-44 flex items-end justify-between gap-1.5 pt-4">
                      {recap.monthlyCounts.map((m) => {
                        const heightPct = m.count > 0 ? Math.max(12, Math.round((m.count / maxMonthlyCount) * 100)) : 6;
                        const isPeak = m.monthIndex === recap.peakMonth.monthIndex && m.count > 0;
                        return (
                          <div key={m.monthIndex} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                            <span className="font-mono text-[10px] text-white/75 tabular-nums">
                              {m.count > 0 ? m.count : ''}
                            </span>
                            <div
                              className={`w-full rounded-t-md transition-all duration-500 ${
                                isPeak
                                  ? 'bg-accent shadow-[0_0_16px_rgba(255,59,92,0.55)]'
                                  : m.count > 0
                                  ? 'bg-white/40'
                                  : 'bg-white/10'
                              }`}
                              style={{ height: `${heightPct}%` }}
                            />
                            <span
                              className={`font-mono text-[10px] ${
                                isPeak ? 'text-accent font-bold' : 'text-white/60'
                              }`}
                            >
                              {m.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* SLIDE 5: Genres & Music Archetype */}
              {slide === 5 && (
                <div className="space-y-5 my-auto">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-500/20 border border-sky-400/35 text-sky-300 font-mono text-[11px] font-bold">
                    <Award size={13} />
                    <span>{recap.archetype.badge}</span>
                  </div>

                  <div className="p-5 rounded-3xl bg-gradient-to-br from-white/[0.1] to-white/[0.03] border border-white/15 space-y-3">
                    <div className="font-mono text-[11px] text-white/60 uppercase">
                      Твой музыкальный портрет
                    </div>
                    <h3 className="font-display text-3xl font-extrabold text-white leading-tight">
                      {recap.archetype.title}
                    </h3>
                    <p className="text-sm text-white/75 leading-relaxed">
                      {recap.archetype.subtitle}
                    </p>
                  </div>

                  {recap.topGenres.length > 0 && (
                    <div>
                      <div className="font-mono text-[11px] text-white/60 uppercase mb-2.5">
                        Любимые жанры
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {recap.topGenres.map((genre) => (
                          <span
                            key={genre}
                            className="px-3.5 py-1.5 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-white capitalize"
                          >
                            {genre}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* SLIDE 6: Final Shareable Summary Card */}
              {slide === 6 && (
                <div className="space-y-5 my-auto">
                  <div className="text-center">
                    <div className="font-mono text-[11px] text-accent uppercase tracking-widest font-bold">
                      Итоговая открытка
                    </div>
                    <h3 className="font-display text-3xl font-extrabold text-white mt-1">
                      Мой {recap.recapYear} в YM
                    </h3>
                  </div>

                  <div className="p-4 rounded-3xl bg-gradient-to-br from-dark-surface-container to-dark-surface-container-lowest border border-white/15 space-y-4 shadow-xl">
                    <div className="flex items-center gap-3.5">
                      <div className="w-16 h-16 rounded-2xl overflow-hidden bg-dark-surface-container-high shrink-0">
                        {recap.topTrack?.cover_uri ? (
                          <img
                            src={formatCoverUrl(recap.topTrack.cover_uri, '200x200')}
                            alt={recap.topTrack.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-muted">
                            <Music2 size={24} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="font-mono text-[10px] text-accent font-bold uppercase">
                          Главный трек
                        </div>
                        <div className="font-bold text-base text-white truncate">
                          {recap.topTrack?.title || 'Твоя коллекция'}
                        </div>
                        <div className="text-xs text-white/70 truncate">
                          {recap.topTrack?.artists.join(', ') || ''}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center pt-2 border-t border-white/10">
                      <div>
                        <div className="font-display text-lg font-bold text-white">+{recap.yearLikedCount}</div>
                        <div className="font-mono text-[10px] text-muted">за год</div>
                      </div>
                      <div>
                        <div className="font-display text-lg font-bold text-accent">{recap.totalLikedCount}</div>
                        <div className="font-mono text-[10px] text-muted">всего</div>
                      </div>
                      <div>
                        <div className="font-display text-lg font-bold text-white">{recap.peakMonth.label}</div>
                        <div className="font-mono text-[10px] text-muted">пик</div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={handlePlayYearPlaylist}
                      className="w-full py-3.5 rounded-2xl bg-accent hover:bg-accent-hover text-white font-bold text-sm flex items-center justify-center gap-2 shadow-xl shadow-accent/30 cursor-pointer active:scale-[0.98] transition-all"
                    >
                      <Play size={18} fill="currentColor" />
                      <span>
                        {recap.yearPlaylist ? `Слушать «${recap.yearPlaylist.title}»` : `Слушать Топ ${recap.recapYear}`}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportPoster}
                      disabled={exporting}
                      className="w-full py-3 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-all disabled:opacity-60"
                    >
                      {exporting ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : exported ? (
                        <Check size={16} className="text-emerald-400" />
                      ) : (
                        <Download size={16} />
                      )}
                      <span>{exported ? 'Постер сохранён!' : 'Сохранить постер PNG'}</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default YearRecapModal;
