import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Play, Shuffle, Search, Disc, Loader2 } from 'lucide-react';
import * as api from '../api';
import type { TrackItem } from '../types';
import { formatCoverUrl } from '../types';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { TrackItemRow } from '../components/TrackItemRow';

interface PlaylistPageProps {
  uid: string;
  kind: number;
  title?: string;
  coverUri?: string;
}

export function PlaylistPage({ uid, kind, title, coverUri }: PlaylistPageProps) {
  const [tracks, setTracks] = useState<TrackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterQuery, setFilterQuery] = useState('');

  const goBack = useNavigationStore((s) => s.goBack);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const setQueue = usePlayerStore((s) => s.setQueue);

  const displayTitle = title || 'Плейлист';
  const coverUrl = useMemo(() => {
    const uri = coverUri || tracks[0]?.cover_uri;
    return uri ? formatCoverUrl(uri, '400x400') : '';
  }, [coverUri, tracks]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFilterQuery('');

    api
      .getPlaylistTracks(kind, uid)
      .then((res) => {
        if (!cancelled) setTracks(res || []);
      })
      .catch(() => {
        if (!cancelled) setTracks([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [uid, kind]);

  const filteredTracks = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artists.some((a) => a.toLowerCase().includes(q)) ||
        (t.album_title || '').toLowerCase().includes(q)
    );
  }, [tracks, filterQuery]);

  const handlePlayAll = () => {
    if (tracks.length === 0) return;
    setQueue(tracks, 0, displayTitle);
  };

  const handleShufflePlay = () => {
    if (tracks.length === 0) return;
    const shuffled = [...tracks].sort(() => Math.random() - 0.5);
    playTrack(shuffled[0], shuffled, 0, false, displayTitle);
  };

  return (
    <div className="min-h-full bg-dark-surface text-dark-on-surface px-4 md:px-8 pt-[calc(14px+var(--sat,0px))] pb-[calc(168px+var(--sab,0px))] md:pb-32">
      {/* Top Bar */}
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

      {/* Hero Card */}
      <div className="relative overflow-hidden rounded-2xl bg-dark-surface-container border border-dark-outline-variant/80 p-5 md:p-7 mb-6">
        {coverUrl && (
          <div
            className="absolute inset-0 opacity-20 blur-3xl scale-125 pointer-events-none"
            style={{ backgroundImage: `url(${coverUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' }}
          />
        )}

        <div className="relative z-10 flex flex-col md:flex-row md:items-end gap-5">
          <div className="w-36 h-36 md:w-44 md:h-44 rounded-2xl overflow-hidden bg-dark-surface-container-highest border border-white/10 shadow-2xl shrink-0 mx-auto md:mx-0">
            {coverUrl ? (
              <img src={coverUrl} alt={displayTitle} className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-dark-on-surface-variant">
                <Disc size={44} />
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0 text-center md:text-left">
            <div className="font-label text-[11px] uppercase tracking-widest text-accent font-semibold mb-1.5">
              Плейлист
            </div>
            <h1 className="font-display text-2xl md:text-4xl font-extrabold tracking-tight text-dark-on-surface line-clamp-2">
              {displayTitle}
            </h1>
            <p className="text-sm text-dark-on-surface-variant mt-2 font-mono">
              {tracks.length} треков
            </p>

            <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 mt-5">
              <button
                type="button"
                onClick={handlePlayAll}
                disabled={tracks.length === 0}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 text-white font-semibold text-sm shadow-lg shadow-accent/25 transition-all cursor-pointer"
              >
                <Play size={16} fill="currentColor" />
                <span>Слушать</span>
              </button>
              <button
                type="button"
                onClick={handleShufflePlay}
                disabled={tracks.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-dark-surface-container-highest hover:bg-white/10 disabled:opacity-50 border border-dark-outline-variant text-dark-on-surface font-medium text-sm transition-colors cursor-pointer"
              >
                <Shuffle size={15} />
                <span>Перемешать</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Filter Input */}
      {tracks.length > 6 && (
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
      {loading ? (
        <div className="flex items-center justify-center py-20 text-dark-on-surface-variant gap-2.5">
          <Loader2 size={20} className="animate-spin text-accent" />
          <span className="text-sm">Загружаем треки...</span>
        </div>
      ) : filteredTracks.length === 0 ? (
        <div className="py-16 text-center text-sm text-dark-on-surface-variant bg-dark-surface-container/50 rounded-2xl border border-dark-outline-variant/50">
          {filterQuery ? 'Ничего не найдено по вашему запросу' : 'В этом плейлисте пока нет треков'}
        </div>
      ) : (
        <div className="space-y-0.5">
          {filteredTracks.map((track, idx) => (
            <TrackItemRow
              key={`${track.id}-${idx}`}
              track={track}
              index={idx}
              tracks={filteredTracks}
              playbackSource={displayTitle}
            />
          ))}
        </div>
      )}
    </div>
  );
}
