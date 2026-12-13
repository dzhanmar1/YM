import { useEffect, useMemo, useState } from 'react';
import { Award, Clock, Disc3, Headphones, Sparkles, User } from 'lucide-react';
import * as api from '../api';
import {
  computeMonthlyTopArtists,
  useStatsStore,
  type MonthlyTopArtist,
} from '../store/statsStore';
import { useNavigationStore } from '../store/navigationStore';
import { cachedFetch } from '../utils/pageCache';
import { formatCoverUrl } from '../types';
import { triggerHaptic } from '../utils/haptics';

interface MonthlyTopArtistsProps {
  variant?: 'compact' | 'full';
  limit?: number;
  className?: string;
}

function pluralizeTracks(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} трек`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} трека`;
  return `${count} треков`;
}

function formatListeningDuration(totalSeconds: number): string {
  const totalMinutes = Math.max(1, Math.round(totalSeconds / 60));
  if (totalMinutes < 60) {
    return `${totalMinutes} мин`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (mins === 0) return `${hours} ч`;
  return `${hours} ч ${mins} мин`;
}

function getRankBadgeClass(rank: number): string {
  if (rank === 1) {
    return 'bg-amber-400/20 text-amber-300 border-amber-400/45 shadow-[0_0_12px_rgba(251,191,36,0.28)]';
  }
  if (rank === 2) {
    return 'bg-slate-200/15 text-slate-200 border-slate-300/35';
  }
  if (rank === 3) {
    return 'bg-orange-400/15 text-orange-300 border-orange-400/35';
  }
  return 'bg-white/[0.06] text-muted border-white/[0.1]';
}

export function MonthlyTopArtists({
  variant = 'full',
  limit,
  className = '',
}: MonthlyTopArtistsProps) {
  const isCompact = variant === 'compact';
  const resolvedLimit = limit ?? (isCompact ? 5 : 8);

  const artistLogs = useStatsStore((s) => s.artistLogs);
  const mergeYandexHistory = useStatsStore((s) => s.mergeYandexHistory);
  const openArtist = useNavigationStore((s) => s.openArtist);
  const openSearch = useNavigationStore((s) => s.openSearch);

  const [syncing, setSyncing] = useState(false);

  // Enrich monthly artist stats once via SWR cache with real Yandex listening history
  useEffect(() => {
    let cancelled = false;
    setSyncing(true);
    cachedFetch(
      'yandex:history:monthly-artists',
      () => api.getYandexHistory(),
      {
        ttlMs: 10 * 60 * 1000,
        staleMs: 30 * 60 * 1000,
        onRevalidate: (fresh) => {
          if (!cancelled && Array.isArray(fresh) && fresh.length > 0) {
            mergeYandexHistory(fresh);
          }
        },
      }
    )
      .then((items) => {
        if (!cancelled && Array.isArray(items) && items.length > 0) {
          mergeYandexHistory(items);
        }
      })
      .catch(() => {
        // Silent fail — local stats continue working seamlessly
      })
      .finally(() => {
        if (!cancelled) setSyncing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mergeYandexHistory]);

  const topArtists = useMemo(
    () => computeMonthlyTopArtists(artistLogs, resolvedLimit),
    [artistLogs, resolvedLimit]
  );

  const maxScore = useMemo(() => {
    if (topArtists.length === 0) return 1;
    return Math.max(
      1,
      ...topArtists.map((a) => (a.totalSeconds > 0 ? a.totalSeconds : a.plays * 180))
    );
  }, [topArtists]);

  const totalMonthSummary = useMemo(() => {
    if (topArtists.length === 0) return null;
    const totalPlays = topArtists.reduce((acc, a) => acc + a.plays, 0);
    const totalSec = topArtists.reduce((acc, a) => acc + a.totalSeconds, 0);
    return { totalPlays, totalSec };
  }, [topArtists]);

  const handleArtistClick = (artist: MonthlyTopArtist) => {
    triggerHaptic('tap');
    if (artist.artistId) {
      openArtist(artist.artistId, artist.artistName);
    } else {
      openSearch(artist.artistName);
    }
  };

  return (
    <section
      aria-labelledby="monthly-top-artists-title"
      className={`glass-panel rounded-2xl relative overflow-hidden ${
        isCompact ? 'p-4' : 'p-5'
      } flex flex-col gap-3.5 ${className}`}
    >
      {/* Subtle accent radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-16 -right-12 w-48 h-48 rounded-full opacity-25 blur-3xl"
        style={{ background: 'var(--dynamic-accent)' }}
      />

      {/* Header */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-xl bg-accent/15 border border-accent/30 text-accent flex items-center justify-center shrink-0">
            <Award size={15} />
          </span>
          <div className="min-w-0">
            <h2
              id="monthly-top-artists-title"
              className="font-headline text-sm sm:text-base font-bold text-white truncate"
            >
              Топ месяца по артистам
            </h2>
            {!isCompact && totalMonthSummary && (
              <p className="text-[11px] text-muted truncate">
                {pluralizeTracks(totalMonthSummary.totalPlays)} ·{' '}
                {formatListeningDuration(totalMonthSummary.totalSec)} за последние 30 дней
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {syncing && topArtists.length === 0 && (
            <span className="w-2 h-2 rounded-full bg-accent animate-pulse" aria-hidden="true" />
          )}
          <span className="glass-chip px-2.5 py-0.5 rounded-full font-mono text-[10.5px] text-muted tabular-nums bg-white/[0.04]">
            30 дней
          </span>
        </div>
      </div>

      {/* Empty State */}
      {topArtists.length === 0 ? (
        <div className="relative z-10 rounded-xl bg-white/[0.03] border border-white/[0.07] px-4 py-5 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-accent/12 border border-accent/25 text-accent flex items-center justify-center shrink-0">
            <Headphones size={20} />
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-[13px] font-semibold text-white">
              Послушайте пару треков — здесь появится ваш топ месяца
            </div>
            <p className="text-[11px] text-muted mt-0.5">
              Учитываются ваши прослушивания в YM и история Яндекс Музыки за 30 дней
            </p>
          </div>
        </div>
      ) : (
        <div
          className={`relative z-10 ${
            isCompact
              ? 'flex flex-col gap-2'
              : 'grid grid-cols-1 md:grid-cols-2 gap-2.5'
          }`}
        >
          {topArtists.map((artist, idx) => {
            const rank = idx + 1;
            const score = artist.totalSeconds > 0 ? artist.totalSeconds : artist.plays * 180;
            const barPercent = Math.max(10, Math.min(100, Math.round((score / maxScore) * 100)));
            const isTop = rank === 1;

            return (
              <button
                key={`${artist.artistId || artist.artistName}-${rank}`}
                type="button"
                onClick={() => handleArtistClick(artist)}
                className={`group w-full rounded-xl text-left transition-all spring-press cursor-pointer border flex items-center gap-3 ${
                  isCompact ? 'px-3 py-2.5' : 'px-3.5 py-3'
                } ${
                  isTop
                    ? 'bg-white/[0.06] border-accent/30 hover:border-accent/55 hover:bg-white/[0.09]'
                    : 'bg-white/[0.035] border-white/[0.07] hover:border-white/[0.16] hover:bg-white/[0.065]'
                }`}
              >
                {/* Rank Badge */}
                <span
                  className={`w-7 h-7 rounded-lg border font-mono text-[11px] font-bold tabular-nums flex items-center justify-center shrink-0 ${getRankBadgeClass(
                    rank
                  )}`}
                >
                  #{rank}
                </span>

                {/* Circular Artist Cover / Avatar */}
                <div
                  className={`relative rounded-full overflow-hidden bg-dark-surface-container border shrink-0 flex items-center justify-center ${
                    isCompact ? 'w-10 h-10' : 'w-11 h-11'
                  } ${isTop ? 'border-accent/45' : 'border-white/[0.12]'}`}
                >
                  {artist.coverUri ? (
                    <img
                      src={formatCoverUrl(artist.coverUri, '200x200')}
                      alt={artist.artistName}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-accent/25 to-white/[0.04] text-white/80">
                      <User size={18} />
                    </div>
                  )}
                </div>

                {/* Artist Name, Stats & Relative Bar */}
                <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-2 min-w-0">
                    <span className="font-title text-[13.5px] font-bold text-white group-hover:text-accent transition-colors truncate flex items-center gap-1.5">
                      <span className="truncate">{artist.artistName}</span>
                      {isTop && (
                        <Sparkles size={11} className="text-amber-300 shrink-0" aria-hidden="true" />
                      )}
                    </span>
                    <span className="font-mono text-[10.5px] text-muted tabular-nums shrink-0 inline-flex items-center gap-1">
                      <Disc3 size={10} className="opacity-70 hidden sm:inline" />
                      <span>{pluralizeTracks(artist.plays)}</span>
                      <span className="opacity-45">·</span>
                      <Clock size={10} className="opacity-70 hidden sm:inline" />
                      <span>{formatListeningDuration(artist.totalSeconds)}</span>
                    </span>
                  </div>

                  {/* Horizontal Relative Bar */}
                  <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-[width] duration-500 ease-out"
                      style={{
                        width: `${barPercent}%`,
                        background: isTop
                          ? 'linear-gradient(90deg, var(--dynamic-accent), #F59E0B)'
                          : 'var(--dynamic-accent)',
                        opacity: isTop ? 1 : Math.max(0.45, 0.9 - idx * 0.08),
                      }}
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default MonthlyTopArtists;
