import { useMemo } from 'react';
import { BarChart3, Clock, Disc, Play, User } from 'lucide-react';
import { useStatsStore } from '../store/statsStore';
import { usePlayerStore } from '../store/playerStore';
import { formatCoverUrl } from '../types';
import { triggerHaptic } from '../utils/haptics';

const DAY_LABELS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export function WeeklyStatsCard({ compact = false }: { compact?: boolean }) {
  const entries = useStatsStore((s) => s.entries);
  const playTrack = usePlayerStore((s) => s.playTrack);

  const stats = useMemo(() => {
    const now = Date.now();
    const weekCutoff = now - 7 * 24 * 60 * 60 * 1000;
    const weekEntries = entries.filter((e) => e.listenedAt >= weekCutoff);
    if (weekEntries.length === 0) return null;

    let totalSec = 0;
    const dayCounts = [0, 0, 0, 0, 0, 0, 0];
    const artistCounts = new Map<string, number>();
    const trackMap = new Map<string, { count: number; sample: (typeof weekEntries)[0] }>();

    for (const item of weekEntries) {
      totalSec += item.durationSec || 180;
      const d = new Date(item.listenedAt);
      const dayIdx = (d.getDay() + 6) % 7; // Mon=0..Sun=6
      dayCounts[dayIdx] += 1;

      const mainArtist = item.artists[0];
      if (mainArtist) {
        artistCounts.set(mainArtist, (artistCounts.get(mainArtist) || 0) + 1);
      }

      const prev = trackMap.get(item.trackId);
      if (prev) {
        prev.count += 1;
      } else {
        trackMap.set(item.trackId, { count: 1, sample: item });
      }
    }

    let topArtist: string | null = null;
    let maxA = 0;
    for (const [name, cnt] of artistCounts.entries()) {
      if (cnt > maxA) {
        maxA = cnt;
        topArtist = name;
      }
    }

    let topTrack: (typeof weekEntries)[0] | null = null;
    let topTrackCount = 0;
    for (const v of trackMap.values()) {
      if (v.count > topTrackCount) {
        topTrackCount = v.count;
        topTrack = v.sample;
      }
    }

    const maxDay = Math.max(1, ...dayCounts);
    const totalMinutes = Math.max(1, Math.round(totalSec / 60));

    return {
      totalTracks: weekEntries.length,
      totalMinutes,
      topArtist,
      topTrack,
      topTrackCount,
      dayCounts,
      maxDay,
    };
  }, [entries]);

  if (!stats) return null;

  const handlePlayTop = () => {
    if (!stats.topTrack) return;
    triggerHaptic('light');
    playTrack(
      {
        id: stats.topTrack.trackId,
        title: stats.topTrack.title,
        artists: stats.topTrack.artists,
        artist_ids: [],
        cover_uri: stats.topTrack.cover_uri,
        duration_ms: (stats.topTrack.durationSec || 180) * 1000,
        available: true,
      },
      undefined,
      0,
      false,
      'Статистика недели'
    );
  };

  return (
    <section
      className={`bg-[#151822]/92 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_12px_30px_-14px_rgba(0,0,0,0.65)] rounded-2xl border border-white/[0.08] ${
        compact ? 'p-4' : 'p-5'
      } flex flex-col gap-3.5`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 size={16} className="text-accent" />
          <h2 className="font-headline text-sm sm:text-base font-bold text-white">
            Твоя неделя в музыке
          </h2>
        </div>
        <span className="font-mono text-[11px] text-muted tabular-nums">
          7 дней
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch">
        {/* Metrics */}
        <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] p-3 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted">
              <Clock size={12} className="text-accent" />
              <span>Время</span>
            </div>
            <div className="font-display text-xl font-extrabold text-white mt-0.5 tabular-nums">
              {stats.totalMinutes} мин
            </div>
            <div className="text-[11px] text-muted font-mono tabular-nums">
              {stats.totalTracks} треков
            </div>
          </div>

          {stats.topArtist && (
            <div className="text-right min-w-0 max-w-[135px]">
              <div className="inline-flex items-center gap-1 text-[11px] text-muted">
                <User size={11} className="text-accent" />
                <span>Артист #1</span>
              </div>
              <div className="text-xs font-bold text-white truncate mt-0.5">
                {stats.topArtist}
              </div>
            </div>
          )}
        </div>

        {/* 7-Day Activity Bar Chart */}
        <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] p-3 flex flex-col justify-between gap-2">
          <div className="text-[11px] text-muted">Ритм по дням</div>
          <div className="flex items-end justify-between gap-1.5 h-10">
            {stats.dayCounts.map((cnt, idx) => {
              const pct = cnt > 0 ? Math.max(18, Math.round((cnt / stats.maxDay) * 100)) : 8;
              return (
                <div key={idx} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                  <div
                    className="w-full rounded-t-md transition-all duration-300"
                    style={{
                      height: `${pct}%`,
                      backgroundColor: cnt > 0 ? 'var(--accent)' : 'rgba(255,255,255,0.08)',
                      opacity: cnt > 0 ? 0.55 + (cnt / stats.maxDay) * 0.45 : 1,
                    }}
                    title={`${DAY_LABELS[idx]}: ${cnt}`}
                  />
                  <span className="font-mono text-[9px] text-muted/80">{DAY_LABELS[idx]}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Top Track of the Week */}
        {stats.topTrack && (
          <button
            type="button"
            onClick={handlePlayTop}
            className="rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] p-3 flex items-center gap-3 text-left spring-press cursor-pointer group"
          >
            <div className="w-11 h-11 rounded-lg overflow-hidden bg-dark-surface-container shrink-0 relative border border-white/10">
              {stats.topTrack.cover_uri ? (
                <img
                  src={formatCoverUrl(stats.topTrack.cover_uri, '100x100')}
                  alt={stats.topTrack.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-accent">
                  <Disc size={18} />
                </div>
              )}
              <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                <Play size={14} fill="white" className="text-white ml-0.5" />
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-accent font-semibold">
                Хит недели · ×{stats.topTrackCount}
              </div>
              <div className="text-xs font-bold text-white truncate">{stats.topTrack.title}</div>
              <div className="text-[11px] text-muted truncate">
                {stats.topTrack.artists.join(', ')}
              </div>
            </div>
          </button>
        )}
      </div>
    </section>
  );
}
