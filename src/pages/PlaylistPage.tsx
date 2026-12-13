import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Play, Shuffle, Search, Disc, Sparkles } from 'lucide-react';
import * as api from '../api';
import type { TrackItem } from '../types';
import { formatCoverUrl } from '../types';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { useCensorStore } from '../store/censorStore';
import { TrackItemRow } from '../components/TrackItemRow';
import { AlbumPlaylistSkeleton, SkeletonBlock } from '../components/Skeletons';
import { cachedFetch, getCached } from '../utils/pageCache';
import { triggerHaptic } from '../utils/haptics';

interface PlaylistPageProps {
  uid: string;
  kind: number;
  title?: string;
  coverUri?: string;
}

export function PlaylistPage({ uid, kind, title, coverUri }: PlaylistPageProps) {
  const cacheKey = `playlist:${uid}:${kind}`;
  const initialTracks = getCached<TrackItem[]>(cacheKey);

  const [tracks, setTracks] = useState<TrackItem[]>(initialTracks || []);
  const [loading, setLoading] = useState(!initialTracks);
  const [filterQuery, setFilterQuery] = useState('');

  const goBack = useNavigationStore((s) => s.goBack);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const setQueue = usePlayerStore((s) => s.setQueue);

  const censorEnabled = useCensorStore((s) => s.enabled);
  const censorDbLoaded = useCensorStore((s) => s.dbLoaded);
  const bypassTrackIds = useCensorStore((s) => s.bypassTrackIds);
  const resolveTrackOverride = useCensorStore((s) => s.resolveTrackOverride);

  const displayTitle = title || 'Плейлист';

  useEffect(() => {
    let cancelled = false;
    const key = `playlist:${uid}:${kind}`;
    const cached = getCached<TrackItem[]>(key);

    setTracks(cached || []);
    setLoading(!cached);
    setFilterQuery('');

    cachedFetch<TrackItem[]>(key, () => api.getPlaylistTracks(kind, uid), {
      onRevalidate: (fresh) => {
        if (!cancelled) setTracks(fresh || []);
      },
    })
      .then((res) => {
        if (!cancelled) setTracks(res || []);
      })
      .catch(() => {
        if (!cancelled && !cached) setTracks([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [uid, kind]);

  // Enrich unavailable/censored tracks with FckCensor metadata so restored tracks appear clean & playable
  const { effectiveTracks, censorReplacedCount } = useMemo(() => {
    let replaced = 0;
    const enriched = tracks.map((rawTrack) => {
      const override = resolveTrackOverride(rawTrack);
      if (override.active) {
        replaced += 1;
        const entry = override.entry;
        return {
          ...rawTrack,
          title: rawTrack.title || entry?.title || rawTrack.title,
          artists: rawTrack.artists?.length ? rawTrack.artists : entry?.artists || [],
          artist_ids: rawTrack.artist_ids?.length ? rawTrack.artist_ids : entry?.artistIds,
          cover_uri: rawTrack.cover_uri || entry?.coverUrl,
          album_title: rawTrack.album_title || entry?.albumTitle,
          album_id: rawTrack.album_id || entry?.albumId,
          duration_ms: rawTrack.duration_ms || entry?.durationMs || 0,
        };
      }
      return rawTrack;
    });
    return { effectiveTracks: enriched, censorReplacedCount: replaced };
  }, [tracks, censorEnabled, censorDbLoaded, bypassTrackIds, resolveTrackOverride]);

  const coverUrl = useMemo(() => {
    const uri = coverUri || effectiveTracks[0]?.cover_uri;
    return uri ? formatCoverUrl(uri, '400x400') : '';
  }, [coverUri, effectiveTracks]);

  const filteredTracks = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return effectiveTracks;
    return effectiveTracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artists.some((a) => a.toLowerCase().includes(q)) ||
        (t.album_title || '').toLowerCase().includes(q)
    );
  }, [effectiveTracks, filterQuery]);

  const handlePlayAll = () => {
    if (effectiveTracks.length === 0) return;
    triggerHaptic('light');
    setQueue(effectiveTracks, 0, displayTitle);
  };

  const handleShufflePlay = () => {
    if (effectiveTracks.length === 0) return;
    triggerHaptic('light');
    const shuffled = [...effectiveTracks].sort(() => Math.random() - 0.5);
    playTrack(shuffled[0], shuffled, 0, false, displayTitle);
  };

  return (
    <div className="min-h-full bg-dark-surface text-dark-on-surface px-4 md:px-8 pt-[calc(14px+var(--sat,0px))] pb-[calc(168px+var(--sab,0px))] md:pb-32">
      <div className="ym-page-container">
        {/* Top Bar */}
        <div className="flex items-center gap-3 mb-6">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              goBack();
            }}
            className="spring-press inline-flex items-center gap-2 px-3.5 py-2 rounded-xl glass-surface text-sm font-medium text-dark-on-surface hover:bg-dark-surface-container-high transition-colors cursor-pointer"
          >
            <ArrowLeft size={16} />
            <span>Назад</span>
          </button>
        </div>

        {/* Hero Card */}
        <div className="relative overflow-hidden rounded-3xl glass-surface p-5 md:p-7 mb-6 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.65)]">
          {coverUrl && (
            <div
              className="absolute inset-0 opacity-25 blur-3xl scale-125 pointer-events-none"
              style={{ backgroundImage: `url(${coverUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' }}
            />
          )}

          <div className="relative z-10 flex flex-col md:flex-row md:items-end gap-5">
            <div className="w-36 h-36 md:w-44 md:h-44 rounded-2xl overflow-hidden bg-dark-surface-container-highest border border-white/10 shadow-[0_18px_40px_-10px_rgba(0,0,0,0.7)] shrink-0 mx-auto md:mx-0">
              {coverUrl ? (
                <img src={coverUrl} alt={displayTitle} className="w-full h-full object-cover" />
              ) : loading ? (
                <SkeletonBlock className="w-full h-full rounded-2xl" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-dark-on-surface-variant">
                  <Disc size={44} />
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0 text-center md:text-left">
              <h1 className="font-display text-2xl md:text-4xl font-extrabold tracking-tight text-dark-on-surface line-clamp-2">
                {displayTitle}
              </h1>

              {loading && effectiveTracks.length === 0 ? (
                <div className="flex justify-center md:justify-start mt-3">
                  <SkeletonBlock className="h-3.5 w-24 rounded-md" />
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 mt-2">
                  <p className="text-sm text-dark-on-surface-variant font-mono">
                    {effectiveTracks.length} треков
                  </p>
                  {censorReplacedCount > 0 && (
                    <span
                      title="Треки с активной заменой или восстановлением FckCensor отмечены звёздочкой *"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent/15 border border-accent/30 text-[11px] font-medium text-accent"
                    >
                      <Sparkles size={10} />
                      <span>FckCensor * ({censorReplacedCount})</span>
                    </span>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 mt-5">
                <button
                  type="button"
                  onClick={handlePlayAll}
                  disabled={effectiveTracks.length === 0}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-white font-semibold text-sm shadow-lg shadow-accent/25 transition-all spring-press cursor-pointer"
                >
                  <Play size={16} fill="currentColor" />
                  <span>Слушать</span>
                </button>
                <button
                  type="button"
                  onClick={handleShufflePlay}
                  disabled={effectiveTracks.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-dark-surface-container-highest hover:bg-white/10 disabled:opacity-50 border border-dark-outline-variant text-dark-on-surface font-medium text-sm transition-colors spring-press cursor-pointer"
                >
                  <Shuffle size={15} />
                  <span>Перемешать</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Filter Input */}
        {effectiveTracks.length > 6 && (
          <div className="relative mb-4 max-w-md">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-dark-on-surface-variant" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Поиск внутри плейлиста..."
              className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-dark-surface-container border border-dark-outline-variant text-[16px] md:text-sm text-dark-on-surface placeholder:text-dark-on-surface-variant/60 focus:outline-none focus:border-accent"
            />
          </div>
        )}

        {/* Track List */}
        {loading && effectiveTracks.length === 0 ? (
          <AlbumPlaylistSkeleton withHero={false} trackCount={8} />
        ) : filteredTracks.length === 0 ? (
          <div className="py-16 text-center text-sm text-dark-on-surface-variant bg-dark-surface-container/50 rounded-2xl border border-dark-outline-variant/50">
            {filterQuery ? 'Ничего не найдено по вашему запросу' : 'В этом плейлисте пока нет треков'}
          </div>
        ) : (
          <div className="space-y-0.5">
            {filteredTracks.map((track, idx) => {
              const override = resolveTrackOverride(track);
              const isUnavailableWithoutReplacement = !track.available && !override.active;
              return (
                <div
                  key={`${track.id}-${idx}`}
                  className={isUnavailableWithoutReplacement ? 'opacity-50' : undefined}
                >
                  <TrackItemRow
                    track={track}
                    index={idx}
                    tracks={filteredTracks}
                    playbackSource={displayTitle}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
