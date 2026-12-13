import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Play, Shuffle, Heart, Disc, Sparkles } from 'lucide-react';
import * as api from '../api';
import type { AlbumDetails, ExternalAlbumMeta, TrackItem } from '../types';
import { formatCoverUrl } from '../types';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { useCensorStore } from '../store/censorStore';
import { getRestoredTracksForAlbum } from '../services/fckCensor';
import { ArtistLinks } from '../components/ArtistLinks';
import { TrackItemRow } from '../components/TrackItemRow';
import { AlbumPlaylistSkeleton, SkeletonBlock } from '../components/Skeletons';
import { cachedFetch, getCached } from '../utils/pageCache';
import { triggerHaptic } from '../utils/haptics';

interface AlbumPageProps {
  albumId: string;
  title?: string;
}

const ALBUM_EXT_TTL_MS = 30 * 60 * 1000;
const ALBUM_EXT_STALE_MS = 2 * 60 * 60 * 1000;

export function AlbumPage({ albumId, title }: AlbumPageProps) {
  const albumCacheKey = `album:${albumId}`;
  const initialDetails = getCached<AlbumDetails>(albumCacheKey);

  const [details, setDetails] = useState<AlbumDetails | null>(initialDetails);
  const [extMeta, setExtMeta] = useState<ExternalAlbumMeta | null>(null);
  const [loading, setLoading] = useState(!initialDetails);
  const [error, setError] = useState<string | null>(null);

  const goBack = useNavigationStore((s) => s.goBack);
  const setQueue = usePlayerStore((s) => s.setQueue);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const isAlbumLiked = usePlayerStore((s) => s.likedAlbumIds.has(albumId));
  const toggleAlbumLike = usePlayerStore((s) => s.toggleAlbumLike);

  const censorEnabled = useCensorStore((s) => s.enabled);
  const censorDbLoaded = useCensorStore((s) => s.dbLoaded);
  const bypassTrackIds = useCensorStore((s) => s.bypassTrackIds);
  const resolveTrackOverride = useCensorStore((s) => s.resolveTrackOverride);

  useEffect(() => {
    let cancelled = false;
    const key = `album:${albumId}`;
    const cached = getCached<AlbumDetails>(key);

    setDetails(cached);
    setLoading(!cached);
    setError(null);

    const fetchExtMeta = (aTitle: string, aArtist: string) => {
      const cleanTitle = aTitle.trim();
      if (!cleanTitle) return;
      const extKey = `album-ext:${cleanTitle.toLowerCase()}:${aArtist.trim().toLowerCase()}`;
      const cachedExt = getCached<ExternalAlbumMeta>(extKey);
      if (cachedExt?.found) {
        setExtMeta(cachedExt);
      }
      cachedFetch<ExternalAlbumMeta>(extKey, () => api.getAlbumExternalMeta(cleanTitle, aArtist), {
        ttlMs: ALBUM_EXT_TTL_MS,
        staleMs: ALBUM_EXT_STALE_MS,
        onRevalidate: (freshExt) => {
          if (!cancelled && freshExt?.found) setExtMeta(freshExt);
        },
      })
        .then((meta) => {
          if (!cancelled && meta?.found) setExtMeta(meta);
        })
        .catch(() => {});
    };

    const initialTitle = cached?.album?.title || title || '';
    const initialArtist = cached?.artists?.[0]?.name || cached?.album?.artist_name || '';
    if (initialTitle) {
      const extKey = `album-ext:${initialTitle.trim().toLowerCase()}:${initialArtist.trim().toLowerCase()}`;
      const cachedExt = getCached<ExternalAlbumMeta>(extKey);
      setExtMeta(cachedExt?.found ? cachedExt : null);
      if (initialArtist) {
        fetchExtMeta(initialTitle, initialArtist);
      }
    } else {
      setExtMeta(null);
    }

    cachedFetch<AlbumDetails>(key, () => api.getAlbumDetails(albumId), {
      onRevalidate: (fresh) => {
        if (!cancelled) {
          setDetails(fresh);
          const aTitle = fresh?.album?.title || title || '';
          const aArtist = fresh?.artists?.[0]?.name || fresh?.album?.artist_name || '';
          if (aTitle) fetchExtMeta(aTitle, aArtist);
        }
      },
    })
      .then((res) => {
        if (!cancelled) {
          setDetails(res);
          const aTitle = res?.album?.title || title || '';
          const aArtist = res?.artists?.[0]?.name || res?.album?.artist_name || '';
          if (aTitle && (aTitle !== initialTitle || aArtist !== initialArtist || !initialArtist)) {
            fetchExtMeta(aTitle, aArtist);
          }
        }
      })
      .catch((err) => {
        if (!cancelled && !cached) {
          setError(err?.message || 'Не удалось загрузить альбом');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [albumId, title]);

  const displayTitle = details?.album.title || title || 'Альбом';
  const coverUrl = details?.album.cover_uri ? formatCoverUrl(details.album.cover_uri, '400x400') : '';
  const artistNames = useMemo(
    () =>
      details?.artists.map((a) => a.name) ||
      (details?.album.artist_name ? [details.album.artist_name] : []),
    [details]
  );
  const artistIds = useMemo(
    () =>
      details?.artists.map((a) => a.id) ||
      (details?.album.artist_id ? [details.album.artist_id] : []),
    [details]
  );

  // Merge Yandex tracks with FckCensor restored tracks & metadata enrichments
  const { effectiveTracks, censorReplacedCount } = useMemo(() => {
    const baseTracks = details?.tracks || [];
    const seenIds = new Set<string>();
    const merged: TrackItem[] = [];
    let replacedCount = 0;

    for (const rawTrack of baseTracks) {
      seenIds.add(String(rawTrack.id));
      const override = resolveTrackOverride(rawTrack);
      if (override.active) {
        replacedCount += 1;
        const entry = override.entry;
        const enriched: TrackItem = {
          ...rawTrack,
          title: rawTrack.title || entry?.title || rawTrack.title,
          artists: rawTrack.artists?.length ? rawTrack.artists : entry?.artists || artistNames,
          artist_ids: rawTrack.artist_ids?.length ? rawTrack.artist_ids : entry?.artistIds || artistIds,
          cover_uri: rawTrack.cover_uri || entry?.coverUrl || details?.album.cover_uri,
          duration_ms: rawTrack.duration_ms || entry?.durationMs || 0,
        };
        merged.push(enriched);
      } else {
        merged.push(rawTrack);
      }
    }

    if (censorEnabled && censorDbLoaded) {
      const restored = getRestoredTracksForAlbum(albumId);
      for (const item of restored) {
        if (seenIds.has(String(item.id))) continue;
        seenIds.add(String(item.id));
        const normalized: TrackItem = {
          ...item,
          artists: item.artists?.length ? item.artists : artistNames,
          artist_ids: item.artist_ids?.length ? item.artist_ids : artistIds,
          cover_uri: item.cover_uri || details?.album.cover_uri,
          album_title: item.album_title || details?.album.title || title,
          album_id: item.album_id || albumId,
        };
        const override = resolveTrackOverride(normalized);
        if (override.active) {
          replacedCount += 1;
        }
        merged.push(normalized);
      }
    }

    return { effectiveTracks: merged, censorReplacedCount: replacedCount };
  }, [
    details,
    albumId,
    title,
    artistNames,
    artistIds,
    censorEnabled,
    censorDbLoaded,
    bypassTrackIds,
    resolveTrackOverride,
  ]);

  const handleShuffle = () => {
    if (!effectiveTracks.length) return;
    triggerHaptic('light');
    const shuffled = [...effectiveTracks].sort(() => Math.random() - 0.5);
    playTrack(shuffled[0], shuffled, 0, false, displayTitle);
  };

  return (
    <div className="min-h-full bg-dark-surface text-dark-on-surface px-4 md:px-8 pt-[calc(14px+var(--sat,0px))] pb-[calc(168px+var(--sab,0px))] md:pb-28">
      <div className="ym-page-container">
        <div className="flex items-center gap-3 mb-5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              goBack();
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.06] border border-white/[0.09] text-sm font-medium text-white hover:bg-white/[0.1] spring-press cursor-pointer"
          >
            <ArrowLeft size={16} />
            <span>Назад</span>
          </button>
        </div>

        {/* Album Hero */}
        <div className="relative overflow-hidden rounded-3xl glass-surface p-5 md:p-7 mb-7">
          {coverUrl && (
            <div
              className="absolute inset-0 opacity-20 blur-3xl scale-125 pointer-events-none"
              style={{ backgroundImage: `url(${coverUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' }}
            />
          )}

          <div className="relative z-10 flex flex-col md:flex-row md:items-end gap-5">
            <div className="w-36 h-36 md:w-44 md:h-44 rounded-2xl overflow-hidden bg-dark-surface-container border border-white/10 shadow-2xl shrink-0 mx-auto md:mx-0">
              {coverUrl ? (
                <img src={coverUrl} alt={displayTitle} className="w-full h-full object-cover" />
              ) : loading ? (
                <SkeletonBlock className="w-full h-full rounded-2xl" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-muted">
                  <Disc size={44} />
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0 text-center md:text-left">
              <h1 className="font-display text-2xl md:text-4xl font-extrabold tracking-tight text-white">
                {displayTitle}
              </h1>

              {loading && !details ? (
                <div className="flex flex-wrap items-center justify-center md:justify-start gap-2.5 mt-3">
                  <SkeletonBlock className="h-3.5 w-32 rounded-md" />
                  <SkeletonBlock className="h-3.5 w-20 rounded-md" />
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 mt-2 text-sm text-dark-on-surface-variant">
                  {artistNames.length > 0 && (
                    <ArtistLinks
                      artists={artistNames}
                      artistIds={artistIds}
                      className="text-dark-on-surface font-medium"
                    />
                  )}
                  {details?.album.year && <span className="font-mono text-xs">· {details.album.year}</span>}
                  {effectiveTracks.length > 0 ? (
                    <span className="font-mono text-xs">· {effectiveTracks.length} треков</span>
                  ) : null}
                  {details?.genre && <span className="text-xs capitalize">· {details.genre}</span>}
                  {censorReplacedCount > 0 && (
                    <span
                      title="Треки с активной заменой или восстановлением FckCensor отмечены звёздочкой *"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent/15 border border-accent/30 text-[11px] font-medium text-accent"
                    >
                      <Sparkles size={10} />
                      <span>FckCensor * ({censorReplacedCount})</span>
                    </span>
                  )}
                  {extMeta?.found && extMeta.release_type && (
                    <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.09] text-[11px] text-white/85">
                      {extMeta.release_type === 'Album'
                        ? 'Альбом'
                        : extMeta.release_type === 'Single'
                        ? 'Сингл'
                        : extMeta.release_type}
                    </span>
                  )}
                  {extMeta?.found && extMeta.first_release_date && !details?.album.year && (
                    <span className="font-mono text-xs">· {extMeta.first_release_date}</span>
                  )}
                </div>
              )}

              {extMeta?.found && extMeta.tags.length > 0 && (
                <div className="flex flex-wrap items-center justify-center md:justify-start gap-1.5 mt-2.5">
                  {extMeta.tags.slice(0, 4).map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded-full bg-accent/12 border border-accent/25 text-[11px] text-accent capitalize"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 mt-5">
                <button
                  type="button"
                  disabled={!effectiveTracks.length}
                  onClick={() => {
                    triggerHaptic('light');
                    if (effectiveTracks.length) setQueue(effectiveTracks, 0, displayTitle);
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-white font-semibold text-sm shadow-lg shadow-accent/25 transition-all spring-press cursor-pointer"
                >
                  <Play size={16} fill="currentColor" />
                  <span>Слушать</span>
                </button>
                <button
                  type="button"
                  disabled={!effectiveTracks.length}
                  onClick={handleShuffle}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-dark-surface-container-highest hover:bg-white/10 disabled:opacity-50 border border-dark-outline-variant text-dark-on-surface font-medium text-sm transition-colors spring-press cursor-pointer"
                >
                  <Shuffle size={15} />
                  <span>Перемешать</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    toggleAlbumLike(albumId);
                  }}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors spring-press cursor-pointer ${
                    isAlbumLiked
                      ? 'bg-accent/15 border-accent/40 text-accent'
                      : 'bg-dark-surface-container-highest border-dark-outline-variant text-dark-on-surface hover:bg-white/10'
                  }`}
                >
                  <Heart size={15} fill={isAlbumLiked ? 'currentColor' : 'none'} />
                  <span>{isAlbumLiked ? 'В коллекции' : 'Сохранить'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {loading && !details ? (
          <AlbumPlaylistSkeleton withHero={false} trackCount={8} />
        ) : error && !details && effectiveTracks.length === 0 ? (
          <div className="py-12 px-4 text-center rounded-2xl bg-dark-surface-container border border-dark-outline-variant text-sm text-dark-on-surface-variant">
            {error}
          </div>
        ) : effectiveTracks.length > 0 ? (
          <div className="space-y-0.5">
            {effectiveTracks.map((track, idx) => {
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
                    tracks={effectiveTracks}
                    showAlbum={false}
                    playbackSource={displayTitle}
                  />
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
