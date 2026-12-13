import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Play,
  Radio,
  Users,
  Heart,
  Disc,
  User,
  Globe,
  ExternalLink,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import * as api from '../api';
import type { ArtistDetails, ExternalArtistMeta } from '../types';
import { formatCoverUrl } from '../types';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { TrackItemRow } from '../components/TrackItemRow';
import { ArtistPageSkeleton, SkeletonBlock } from '../components/Skeletons';
import { cachedFetch, getCached } from '../utils/pageCache';
import { triggerHaptic } from '../utils/haptics';

interface ArtistPageProps {
  artistId: string;
  name?: string;
}

const ARTIST_EXT_TTL_MS = 30 * 60 * 1000;
const ARTIST_EXT_STALE_MS = 2 * 60 * 60 * 1000;

export function ArtistPage({ artistId, name }: ArtistPageProps) {
  const artistCacheKey = `artist:${artistId}`;
  const initialDetails = getCached<ArtistDetails>(artistCacheKey);
  const initialLookupName = initialDetails?.artist?.name || name || '';
  const initialExtMeta = initialLookupName
    ? getCached<ExternalArtistMeta>(`artist-ext:${initialLookupName.toLowerCase()}`)
    : null;

  const [details, setDetails] = useState<ArtistDetails | null>(initialDetails);
  const [extMeta, setExtMeta] = useState<ExternalArtistMeta | null>(
    initialExtMeta?.found ? initialExtMeta : null
  );
  const [bioExpanded, setBioExpanded] = useState(false);
  const [loading, setLoading] = useState(!initialDetails);
  const [error, setError] = useState<string | null>(null);

  const goBack = useNavigationStore((s) => s.goBack);
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const openArtist = useNavigationStore((s) => s.openArtist);

  const setQueue = usePlayerStore((s) => s.setQueue);
  const startEntityWave = usePlayerStore((s) => s.startEntityWave);

  useEffect(() => {
    let cancelled = false;
    const key = `artist:${artistId}`;
    const cached = getCached<ArtistDetails>(key);

    setDetails(cached);
    setLoading(!cached);
    setError(null);
    setBioExpanded(false);

    const fetchExternalMeta = (lookupName: string) => {
      const normalized = lookupName.trim().toLowerCase();
      if (!normalized) return;
      const extKey = `artist-ext:${normalized}`;
      const cachedExt = getCached<ExternalArtistMeta>(extKey);
      if (cachedExt?.found) {
        setExtMeta(cachedExt);
      }
      cachedFetch<ExternalArtistMeta>(extKey, () => api.getArtistExternalMeta(lookupName), {
        ttlMs: ARTIST_EXT_TTL_MS,
        staleMs: ARTIST_EXT_STALE_MS,
        onRevalidate: (freshMeta) => {
          if (!cancelled && freshMeta?.found) setExtMeta(freshMeta);
        },
      })
        .then((meta) => {
          if (!cancelled && meta?.found) setExtMeta(meta);
        })
        .catch(() => {});
    };

    const initialName = cached?.artist?.name || name;
    if (initialName) {
      const cachedExt = getCached<ExternalArtistMeta>(`artist-ext:${initialName.trim().toLowerCase()}`);
      setExtMeta(cachedExt?.found ? cachedExt : null);
      // Kick off external metadata fetch in parallel with artist details!
      fetchExternalMeta(initialName);
    } else {
      setExtMeta(null);
    }

    cachedFetch<ArtistDetails>(key, () => api.getArtistDetails(artistId), {
      onRevalidate: (fresh) => {
        if (!cancelled) {
          setDetails(fresh);
          if (fresh?.artist?.name && fresh.artist.name !== initialName) {
            fetchExternalMeta(fresh.artist.name);
          }
        }
      },
    })
      .then((res) => {
        if (!cancelled) {
          setDetails(res);
          const resolvedName = res?.artist?.name || name;
          if (resolvedName && resolvedName !== initialName) {
            fetchExternalMeta(resolvedName);
          }
        }
      })
      .catch((err) => {
        if (!cancelled && !cached) {
          setError(err?.message || 'Не удалось загрузить профиль артиста');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [artistId, name]);

  const artistName = details?.artist.name || name || 'Исполнитель';
  const coverUrl = details?.artist.cover_uri ? formatCoverUrl(details.artist.cover_uri, '400x400') : '';

  const formatStatCount = (val?: number) => {
    if (!val) return null;
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (val >= 1_000) return `${Math.round(val / 1_000)}K`;
    return String(val);
  };

  const derivedBg = details?.derived_color;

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

        {/* Artist Hero */}
        <div
          className="relative overflow-hidden rounded-3xl glass-surface p-5 md:p-7 mb-8"
          style={
            derivedBg
              ? {
                  background: `linear-gradient(135deg, ${derivedBg}30, rgba(20, 23, 34, 0.88) 65%)`,
                }
              : undefined
          }
        >
          {coverUrl && (
            <div
              className="absolute inset-0 opacity-20 blur-3xl scale-125 pointer-events-none"
              style={{ backgroundImage: `url(${coverUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' }}
            />
          )}

          <div className="relative z-10 flex flex-col md:flex-row md:items-end gap-5">
            <div className="w-32 h-32 md:w-44 md:h-44 rounded-full overflow-hidden bg-dark-surface-container-highest border-2 border-white/15 shadow-2xl shrink-0 mx-auto md:mx-0">
              {coverUrl ? (
                <img src={coverUrl} alt={artistName} className="w-full h-full object-cover" />
              ) : loading ? (
                <SkeletonBlock className="w-full h-full rounded-full" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-muted">
                  <User size={44} />
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0 text-center md:text-left">
              <h1 className="font-display text-2xl md:text-4xl font-extrabold tracking-tight text-white">
                {artistName}
              </h1>

              {loading && !details ? (
                <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 mt-3">
                  <SkeletonBlock className="h-3.5 w-36 rounded-md" />
                  <SkeletonBlock className="h-3.5 w-24 rounded-md" />
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center md:justify-start gap-4 mt-2.5 text-xs text-white/75">
                  {details?.monthly_listeners ? (
                    <span className="inline-flex items-center gap-1.5 font-mono">
                      <Users size={13} className="text-accent" />
                      <span>{formatStatCount(details.monthly_listeners)} слушателей в месяц</span>
                      {details.monthly_listeners_delta && details.monthly_listeners_delta > 0 ? (
                        <span className="text-emerald-400 font-semibold">
                          (+{formatStatCount(details.monthly_listeners_delta)})
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  {details?.likes_count ? (
                    <span className="inline-flex items-center gap-1.5 font-mono">
                      <Heart size={13} className="text-accent" />
                      {formatStatCount(details.likes_count)} лайков
                    </span>
                  ) : null}
                  {details?.ratings?.month ? (
                    <span className="inline-flex items-center gap-1 font-mono text-white/60">
                      #{details.ratings.month} в рейтинге
                    </span>
                  ) : null}
                  {details?.artist.genres && details.artist.genres.length > 0 && (
                    <span className="capitalize text-white/65">{details.artist.genres.slice(0, 3).join(' · ')}</span>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 mt-5">
                <button
                  type="button"
                  disabled={!details?.popular_tracks?.length}
                  onClick={() => {
                    triggerHaptic('light');
                    if (details) setQueue(details.popular_tracks, 0, artistName);
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-white font-semibold text-sm shadow-lg shadow-accent/25 spring-press cursor-pointer"
                >
                  <Play size={16} fill="currentColor" />
                  <span>Слушать популярное</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    startEntityWave('artist', artistId);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-white font-medium text-sm spring-press cursor-pointer"
                >
                  <Radio size={15} className="text-accent" />
                  <span>Волна по артисту</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {loading && !details ? (
          <ArtistPageSkeleton withHero={false} />
        ) : error && !details ? (
          <div className="py-12 px-4 text-center rounded-2xl bg-dark-surface-container border border-dark-outline-variant text-sm text-dark-on-surface-variant">
            {error}
          </div>
        ) : details ? (
          <div className="space-y-8">
            {/* MusicBrainz & Wikipedia Enrichment */}
            {extMeta && extMeta.found && (
              <section className="glass-surface rounded-2xl p-4 sm:p-5 space-y-3 border border-white/[0.08]">
                <div className="flex flex-wrap items-center gap-2">
                  {extMeta.artist_type && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.09] text-xs font-medium text-white/90">
                      <User size={11} className="text-accent" />
                      <span>
                        {extMeta.artist_type === 'Group'
                          ? 'Группа'
                          : extMeta.artist_type === 'Person'
                          ? 'Исполнитель'
                          : extMeta.artist_type}
                      </span>
                    </span>
                  )}
                  {(extMeta.area || extMeta.country) && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.09] text-xs font-medium text-white/90">
                      <Globe size={11} className="text-accent" />
                      <span>{extMeta.area || extMeta.country}</span>
                    </span>
                  )}
                  {extMeta.begin_year && (
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.09] font-mono text-[11px] text-white/80">
                      {extMeta.ended && extMeta.end_year
                        ? `${extMeta.begin_year} — ${extMeta.end_year}`
                        : `с ${extMeta.begin_year}`}
                    </span>
                  )}
                  {extMeta.tags.slice(0, 4).map((tag) => (
                    <span
                      key={tag}
                      className="px-2.5 py-0.5 rounded-full bg-accent/12 border border-accent/25 text-[11px] text-accent capitalize font-medium"
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                {extMeta.summary && (
                  <div className="space-y-2">
                    <p className={`text-sm text-dark-on-surface-variant leading-relaxed ${bioExpanded ? '' : 'line-clamp-3'}`}>
                      {extMeta.summary}
                    </p>
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => setBioExpanded(!bioExpanded)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline cursor-pointer"
                      >
                        {bioExpanded ? (
                          <>
                            <span>Свернуть</span>
                            <ChevronUp size={13} />
                          </>
                        ) : (
                          <>
                            <span>Читать полностью</span>
                            <ChevronDown size={13} />
                          </>
                        )}
                      </button>

                      {extMeta.wikipedia_url && (
                        <a
                          href={extMeta.wikipedia_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-muted hover:text-white transition-colors"
                        >
                          <span>Wikipedia</span>
                          <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Popular Tracks */}
            {details.popular_tracks.length > 0 && (
              <section>
                <h2 className="font-display text-lg font-bold mb-3">Популярные треки</h2>
                <div className="space-y-0.5">
                  {details.popular_tracks.slice(0, 10).map((track, idx) => (
                    <TrackItemRow
                      key={`${track.id}-${idx}`}
                      track={track}
                      index={idx}
                      tracks={details.popular_tracks}
                      playbackSource={artistName}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Albums */}
            {details.albums.length > 0 && (
              <section>
                <h2 className="font-display text-lg font-bold mb-3">Альбомы</h2>
                <div className="ym-grid-cards">
                  {details.albums.slice(0, 15).map((alb) => (
                    <button
                      key={alb.id}
                      type="button"
                      onClick={() => openAlbum(alb.id, alb.title)}
                      className="ym-card group text-left p-2.5 rounded-2xl cursor-pointer"
                    >
                      <div className="aspect-square rounded-xl overflow-hidden bg-dark-surface-container mb-2.5 border border-white/5">
                        {alb.cover_uri ? (
                          <img
                            src={formatCoverUrl(alb.cover_uri, '300x300')}
                            alt={alb.title}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-muted">
                            <Disc size={28} />
                          </div>
                        )}
                      </div>
                      <div className="text-[13.5px] font-semibold text-white truncate">
                        {alb.title}
                      </div>
                      <div className="text-[11.5px] text-muted font-mono mt-0.5">
                        {alb.year || 'Релиз'}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Singles / Also Albums */}
            {details.also_albums.length > 0 && (
              <section>
                <h2 className="font-display text-lg font-bold mb-3">Синглы и сборники</h2>
                <div className="ym-grid-cards">
                  {details.also_albums.slice(0, 10).map((alb) => (
                    <button
                      key={alb.id}
                      type="button"
                      onClick={() => openAlbum(alb.id, alb.title)}
                      className="ym-card group text-left p-2.5 rounded-2xl cursor-pointer"
                    >
                      <div className="aspect-square rounded-xl overflow-hidden bg-dark-surface-container mb-2.5 border border-white/5">
                        {alb.cover_uri ? (
                          <img
                            src={formatCoverUrl(alb.cover_uri, '300x300')}
                            alt={alb.title}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-muted">
                            <Disc size={28} />
                          </div>
                        )}
                      </div>
                      <div className="text-[13.5px] font-semibold text-white truncate">
                        {alb.title}
                      </div>
                      <div className="text-[11.5px] text-muted font-mono mt-0.5">
                        {alb.year || 'Релиз'}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Similar Artists */}
            {details.similar_artists.length > 0 && (
              <section>
                <h2 className="font-display text-lg font-bold mb-3">Похожие исполнители</h2>
                <div className="ym-grid-cards-sm">
                  {details.similar_artists.slice(0, 12).map((sim) => (
                    <button
                      key={sim.id}
                      type="button"
                      onClick={() => openArtist(sim.id, sim.name)}
                      className="ym-card group flex flex-col items-center text-center p-3 rounded-2xl cursor-pointer"
                    >
                      <div className="w-20 h-20 rounded-full overflow-hidden bg-dark-surface-container mb-2 border border-white/10">
                        {sim.cover_uri ? (
                          <img
                            src={formatCoverUrl(sim.cover_uri, '200x200')}
                            alt={sim.name}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-muted">
                            <User size={24} />
                          </div>
                        )}
                      </div>
                      <div className="text-[12.5px] font-medium text-white truncate w-full">
                        {sim.name}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
