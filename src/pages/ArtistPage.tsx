import { useEffect, useState } from 'react';
import { ArrowLeft, Play, Radio, Users, Heart, Disc, User, Loader2 } from 'lucide-react';
import * as api from '../api';
import type { ArtistDetails } from '../types';
import { formatCoverUrl } from '../types';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { TrackItemRow } from '../components/TrackItemRow';

interface ArtistPageProps {
  artistId: string;
  name?: string;
}

export function ArtistPage({ artistId, name }: ArtistPageProps) {
  const [details, setDetails] = useState<ArtistDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const goBack = useNavigationStore((s) => s.goBack);
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const openArtist = useNavigationStore((s) => s.openArtist);

  const setQueue = usePlayerStore((s) => s.setQueue);
  const startEntityWave = usePlayerStore((s) => s.startEntityWave);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    api
      .getArtistDetails(artistId)
      .then((res) => {
        if (!cancelled) setDetails(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Не удалось загрузить профиль артиста');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [artistId]);

  const artistName = details?.artist.name || name || 'Исполнитель';
  const coverUrl = details?.artist.cover_uri ? formatCoverUrl(details.artist.cover_uri, '400x400') : '';

  const formatStatCount = (val?: number) => {
    if (!val) return null;
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (val >= 1_000) return `${Math.round(val / 1_000)}K`;
    return String(val);
  };

  return (
    <div className="min-h-full bg-dark-surface text-dark-on-surface px-4 md:px-8 pt-[calc(14px+var(--sat,0px))] pb-[calc(168px+var(--sab,0px))] md:pb-32">
      <div className="flex items-center gap-3 mb-6">
        <button
          type="button"
          onClick={() => goBack()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-dark-surface-container border border-dark-outline-variant text-sm font-medium text-dark-on-surface hover:bg-dark-surface-container-high transition-colors cursor-pointer"
        >
          <ArrowLeft size={16} />
          <span>Назад</span>
        </button>
      </div>

      {/* Artist Hero */}
      <div className="relative overflow-hidden rounded-2xl bg-dark-surface-container border border-dark-outline-variant/80 p-5 md:p-7 mb-7">
        {coverUrl && (
          <div
            className="absolute inset-0 opacity-20 blur-3xl scale-125 pointer-events-none"
            style={{ backgroundImage: `url(${coverUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' }}
          />
        )}

        <div className="relative z-10 flex flex-col md:flex-row md:items-end gap-5">
          <div className="w-32 h-32 md:w-44 md:h-44 rounded-full overflow-hidden bg-dark-surface-container-highest border-2 border-white/10 shadow-2xl shrink-0 mx-auto md:mx-0">
            {coverUrl ? (
              <img src={coverUrl} alt={artistName} className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-dark-on-surface-variant">
                <User size={44} />
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0 text-center md:text-left">
            <div className="font-label text-[11px] uppercase tracking-widest text-accent font-semibold mb-1">
              Исполнитель
            </div>
            <h1 className="font-display text-2xl md:text-4xl font-extrabold tracking-tight text-dark-on-surface">
              {artistName}
            </h1>

            <div className="flex flex-wrap items-center justify-center md:justify-start gap-4 mt-2.5 text-xs text-dark-on-surface-variant">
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
                <span className="inline-flex items-center gap-1 font-mono text-muted">
                  #{details.ratings.month} в рейтинге
                </span>
              ) : null}
              {details?.artist.genres && details.artist.genres.length > 0 && (
                <span className="capitalize">{details.artist.genres.slice(0, 3).join(' · ')}</span>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 mt-5">
              <button
                type="button"
                disabled={!details?.popular_tracks?.length}
                onClick={() => details && setQueue(details.popular_tracks, 0, artistName)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-white font-semibold text-sm shadow-lg shadow-accent/25 transition-all cursor-pointer"
              >
                <Play size={16} fill="currentColor" />
                <span>Слушать популярное</span>
              </button>
              <button
                type="button"
                onClick={() => startEntityWave('artist', artistId)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-dark-surface-container-highest hover:bg-white/10 border border-dark-outline-variant text-dark-on-surface font-medium text-sm transition-colors cursor-pointer"
              >
                <Radio size={15} className="text-accent" />
                <span>Волна по артисту</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-dark-on-surface-variant gap-2.5">
          <Loader2 size={20} className="animate-spin text-accent" />
          <span className="text-sm">Загружаем дискографию...</span>
        </div>
      ) : error ? (
        <div className="py-12 px-4 text-center rounded-2xl bg-dark-surface-container border border-dark-outline-variant text-sm text-dark-on-surface-variant">
          {error}
        </div>
      ) : details ? (
        <div className="space-y-8">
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
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                {details.albums.slice(0, 15).map((alb) => (
                  <button
                    key={alb.id}
                    type="button"
                    onClick={() => openAlbum(alb.id, alb.title)}
                    className="group text-left p-2.5 rounded-2xl bg-dark-surface-container border border-dark-outline-variant/60 hover:bg-dark-surface-container-high hover:border-accent/40 transition-all cursor-pointer"
                  >
                    <div className="aspect-square rounded-xl overflow-hidden bg-dark-surface-container-highest mb-2.5 border border-white/5">
                      {alb.cover_uri ? (
                        <img
                          src={formatCoverUrl(alb.cover_uri, '300x300')}
                          alt={alb.title}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-dark-on-surface-variant">
                          <Disc size={28} />
                        </div>
                      )}
                    </div>
                    <div className="text-[13.5px] font-semibold text-dark-on-surface truncate">
                      {alb.title}
                    </div>
                    <div className="text-[11.5px] text-dark-on-surface-variant font-mono mt-0.5">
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
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                {details.also_albums.slice(0, 10).map((alb) => (
                  <button
                    key={alb.id}
                    type="button"
                    onClick={() => openAlbum(alb.id, alb.title)}
                    className="group text-left p-2.5 rounded-2xl bg-dark-surface-container border border-dark-outline-variant/60 hover:bg-dark-surface-container-high hover:border-accent/40 transition-all cursor-pointer"
                  >
                    <div className="aspect-square rounded-xl overflow-hidden bg-dark-surface-container-highest mb-2.5 border border-white/5">
                      {alb.cover_uri ? (
                        <img
                          src={formatCoverUrl(alb.cover_uri, '300x300')}
                          alt={alb.title}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-dark-on-surface-variant">
                          <Disc size={28} />
                        </div>
                      )}
                    </div>
                    <div className="text-[13.5px] font-semibold text-dark-on-surface truncate">
                      {alb.title}
                    </div>
                    <div className="text-[11.5px] text-dark-on-surface-variant font-mono mt-0.5">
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
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3.5">
                {details.similar_artists.slice(0, 12).map((sim) => (
                  <button
                    key={sim.id}
                    type="button"
                    onClick={() => openArtist(sim.id, sim.name)}
                    className="group flex flex-col items-center text-center p-2.5 rounded-2xl bg-dark-surface-container border border-dark-outline-variant/60 hover:bg-dark-surface-container-high hover:border-accent/40 transition-all cursor-pointer"
                  >
                    <div className="w-20 h-20 rounded-full overflow-hidden bg-dark-surface-container-highest mb-2 border border-white/10">
                      {sim.cover_uri ? (
                        <img
                          src={formatCoverUrl(sim.cover_uri, '200x200')}
                          alt={sim.name}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-dark-on-surface-variant">
                          <User size={24} />
                        </div>
                      )}
                    </div>
                    <div className="text-[12.5px] font-medium text-dark-on-surface truncate w-full">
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
  );
}
