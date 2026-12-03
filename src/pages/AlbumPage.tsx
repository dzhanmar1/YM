import { useEffect, useState } from 'react';
import { ArrowLeft, Play, Shuffle, Heart, Disc, Loader2 } from 'lucide-react';
import * as api from '../api';
import type { AlbumDetails, ExternalAlbumMeta } from '../types';
import { formatCoverUrl } from '../types';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { ArtistLinks } from '../components/ArtistLinks';
import { TrackItemRow } from '../components/TrackItemRow';

interface AlbumPageProps {
  albumId: string;
  title?: string;
}

export function AlbumPage({ albumId, title }: AlbumPageProps) {
  const [details, setDetails] = useState<AlbumDetails | null>(null);
  const [extMeta, setExtMeta] = useState<ExternalAlbumMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const goBack = useNavigationStore((s) => s.goBack);
  const setQueue = usePlayerStore((s) => s.setQueue);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const isAlbumLiked = usePlayerStore((s) => s.likedAlbumIds.has(albumId));
  const toggleAlbumLike = usePlayerStore((s) => s.toggleAlbumLike);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setExtMeta(null);

    api
      .getAlbumDetails(albumId)
      .then((res) => {
        if (!cancelled) {
          setDetails(res);
          const aTitle = res?.album?.title || title;
          const aArtist = res?.artists?.[0]?.name || res?.album?.artist_name || '';
          if (aTitle) {
            api
              .getAlbumExternalMeta(aTitle, aArtist)
              .then((meta) => {
                if (!cancelled && meta?.found) setExtMeta(meta);
              })
              .catch(() => {});
          }
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Не удалось загрузить альбом');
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
  const artistNames = details?.artists.map((a) => a.name) || (details?.album.artist_name ? [details.album.artist_name] : []);
  const artistIds = details?.artists.map((a) => a.id) || (details?.album.artist_id ? [details.album.artist_id] : []);

  const handleShuffle = () => {
    if (!details?.tracks?.length) return;
    const shuffled = [...details.tracks].sort(() => Math.random() - 0.5);
    playTrack(shuffled[0], shuffled, 0, false, displayTitle);
  };

  return (
    <div className="min-h-full bg-dark-surface text-dark-on-surface px-4 md:px-8 pt-[calc(14px+var(--sat,0px))] pb-[calc(168px+var(--sab,0px))] md:pb-28">
      <div className="ym-page-container">
        <div className="flex items-center gap-3 mb-5">
          <button
            type="button"
            onClick={() => goBack()}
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

            <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 mt-2 text-sm text-dark-on-surface-variant">
              {artistNames.length > 0 && (
                <ArtistLinks
                  artists={artistNames}
                  artistIds={artistIds}
                  className="text-dark-on-surface font-medium"
                />
              )}
              {details?.album.year && <span className="font-mono text-xs">· {details.album.year}</span>}
              {details?.tracks?.length ? (
                <span className="font-mono text-xs">· {details.tracks.length} треков</span>
              ) : null}
              {details?.genre && <span className="text-xs capitalize">· {details.genre}</span>}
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
                disabled={!details?.tracks?.length}
                onClick={() => details && setQueue(details.tracks, 0, displayTitle)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-white font-semibold text-sm shadow-lg shadow-accent/25 transition-all cursor-pointer"
              >
                <Play size={16} fill="currentColor" />
                <span>Слушать</span>
              </button>
              <button
                type="button"
                disabled={!details?.tracks?.length}
                onClick={handleShuffle}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-dark-surface-container-highest hover:bg-white/10 disabled:opacity-50 border border-dark-outline-variant text-dark-on-surface font-medium text-sm transition-colors cursor-pointer"
              >
                <Shuffle size={15} />
                <span>Перемешать</span>
              </button>
              <button
                type="button"
                onClick={() => toggleAlbumLike(albumId)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors cursor-pointer ${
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

      {loading ? (
        <div className="flex items-center justify-center py-20 text-dark-on-surface-variant gap-2.5">
          <Loader2 size={20} className="animate-spin text-accent" />
          <span className="text-sm">Загружаем треклист...</span>
        </div>
      ) : error ? (
        <div className="py-12 px-4 text-center rounded-2xl bg-dark-surface-container border border-dark-outline-variant text-sm text-dark-on-surface-variant">
          {error}
        </div>
      ) : details ? (
        <div className="space-y-0.5">
          {details.tracks.map((track, idx) => (
            <TrackItemRow
              key={`${track.id}-${idx}`}
              track={track}
              index={idx}
              tracks={details.tracks}
              showAlbum={false}
              playbackSource={displayTitle}
            />
          ))}
        </div>
      ) : null}
      </div>
    </div>
  );
}
