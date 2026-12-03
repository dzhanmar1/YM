import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Heart,
  Loader2,
  Shuffle,
  Disc,
  Search,
  X,
  Settings,
  Clock,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import * as api from '../api';
import { usePlayerStore } from '../store/playerStore';
import { useWindowStore } from '../store/windowStore';
import { useNavigationStore } from '../store/navigationStore';
import { useIsMobile } from '../hooks/useIsMobile';
import { TrackItemRow } from '../components/TrackItemRow';
import type { Playlist, TrackItem } from '../types';
import { formatCoverUrl } from '../types';

interface CollectionPageProps {
  onSelectTab?: (tab: 'landing' | 'collection' | 'search') => void;
  isActive?: boolean;
}

const LIKED_BATCH_SIZE = 100;

export function CollectionPage({ onSelectTab: _onSelectTab, isActive }: CollectionPageProps) {
  const isMobile = useIsMobile();
  const setSettingsOpen = useWindowStore((s) => s.setSettingsOpen);
  const openPlaylist = useNavigationStore((s) => s.openPlaylist);
  const openHistory = useNavigationStore((s) => s.openHistory);
  const [subTab, setSubTab] = useState<'liked' | 'playlists'>('liked');

  // Search filter inside collection
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');

  // Liked tracks state with unlimited pagination
  const [allLikedIds, setAllLikedIds] = useState<string[]>([]);
  const [loadedOffset, setLoadedOffset] = useState(0);
  const [likedTracks, setLikedTracks] = useState<TrackItem[]>([]);
  const [loadingLiked, setLoadingLiked] = useState(true);
  const [loadingMoreLiked, setLoadingMoreLiked] = useState(false);
  const [likedError, setLikedError] = useState<string | null>(null);

  const mobileSentinelRef = useRef<HTMLDivElement | null>(null);
  const desktopSentinelRef = useRef<HTMLDivElement | null>(null);

  // Playlists state
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loadingPlaylists, setLoadingPlaylists] = useState(true);

  const setQueue = usePlayerStore((s) => s.setQueue);
  const setLikedIds = usePlayerStore((s) => s.setLikedIds);
  const likedIds = usePlayerStore((s) => s.likedIds);
  const historyCount = usePlayerStore((s) => s.history.length);

  const loadAll = useCallback(async () => {
    setLoadingLiked(true);
    setLoadingPlaylists(true);
    setLikedError(null);
    try {
      const [refsResult, playlistsResult] = await Promise.allSettled([
        api.getLikedTrackIds(),
        api.getUserPlaylists(),
      ]);

      if (refsResult.status === 'fulfilled') {
        const refs = refsResult.value;
        const ids = refs.map((r) => r.id).filter(Boolean);
        setAllLikedIds(ids);

        if (ids.length > 0) {
          setLikedIds(ids);
          const firstBatchIds = ids.slice(0, LIKED_BATCH_SIZE);
          try {
            const firstTracks = await api.getTracksByIds(firstBatchIds);
            setLikedTracks(firstTracks);
            setLoadedOffset(firstBatchIds.length);
          } catch (batchErr) {
            const fallbackTracks = await api.getLikedTracks();
            setLikedTracks(fallbackTracks);
            setLoadedOffset(fallbackTracks.length);
            if (fallbackTracks.length === 0) throw batchErr;
          }
        } else {
          const fallbackTracks = await api.getLikedTracks();
          setLikedTracks(fallbackTracks);
          setLoadedOffset(fallbackTracks.length);
          if (fallbackTracks.length > 0 || usePlayerStore.getState().likedIds.size === 0) {
            setLikedIds(fallbackTracks.map((t) => t.id));
          }
        }
      } else {
        console.error('Failed to load liked tracks:', refsResult.reason);
        setLikedError('Не удалось загрузить любимые треки');
      }

      if (playlistsResult.status === 'fulfilled') {
        setPlaylists(playlistsResult.value);
      } else {
        console.error('Failed to load playlists:', playlistsResult.reason);
      }
    } catch (e) {
      console.error('Failed to load collection:', e);
      setLikedError('Не удалось загрузить любимые треки');
    } finally {
      setLoadingLiked(false);
      setLoadingPlaylists(false);
    }
  }, [setLikedIds]);

  const loadMoreLiked = useCallback(async () => {
    if (loadingMoreLiked || loadingLiked) return;
    if (loadedOffset >= allLikedIds.length) return;
    const nextBatch = allLikedIds.slice(loadedOffset, loadedOffset + LIKED_BATCH_SIZE);
    if (nextBatch.length === 0) return;

    setLoadingMoreLiked(true);
    try {
      const moreTracks = await api.getTracksByIds(nextBatch);
      setLikedTracks((prev) => {
        const seen = new Set(prev.map((t) => t.id));
        const unique = moreTracks.filter((t) => !seen.has(t.id));
        return [...prev, ...unique];
      });
      setLoadedOffset((prev) => prev + nextBatch.length);
    } catch (e) {
      console.error('Failed to load more liked tracks:', e);
    } finally {
      setLoadingMoreLiked(false);
    }
  }, [allLikedIds, loadedOffset, loadingLiked, loadingMoreLiked]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (isActive && (likedTracks.length === 0 || likedError) && !loadingLiked) {
      loadAll();
    }
  }, [isActive, likedTracks.length, likedError, loadingLiked, loadAll]);

  const hasMoreLiked = loadedOffset < allLikedIds.length;
  const totalLikedCounter = allLikedIds.length > 0 ? allLikedIds.length : likedTracks.length;

  // Auto-load next 100 liked tracks when scrolling near bottom
  useEffect(() => {
    if (!hasMoreLiked || loadingLiked || loadingMoreLiked) return;
    const target = isMobile ? mobileSentinelRef.current : desktopSentinelRef.current;
    if (!target) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMoreLiked();
        }
      },
      { rootMargin: '260px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMoreLiked, loadingLiked, loadingMoreLiked, isMobile, subTab, loadMoreLiked]);

  const visibleLiked = likedTracks
    .filter((t) => likedIds.size === 0 || likedIds.has(t.id))
    .filter((t) => {
      if (!filterQuery.trim()) return true;
      const q = filterQuery.toLowerCase();
      return (
        t.title.toLowerCase().includes(q) ||
        t.artists.some((a) => a.toLowerCase().includes(q))
      );
    });

  const visiblePlaylists = playlists.filter((p) => {
    if (!filterQuery.trim()) return true;
    return p.title.toLowerCase().includes(filterQuery.toLowerCase());
  });

  const handleShuffleLiked = () => {
    if (visibleLiked.length === 0) return;
    const shuffled = [...visibleLiked].sort(() => Math.random() - 0.5);
    setQueue(shuffled, 0, 'Любимые');
  };

  const handleSelectPlaylist = (playlist: Playlist) => {
    openPlaylist('', playlist.kind, {
      title: playlist.title,
      coverUri: playlist.cover_uri,
    });
  };

  // ==========================================
  // MOBILE VIEW: 04-collection-media.html
  // ==========================================
  if (isMobile) {
    return (
      <div className="h-full w-full flex flex-col relative pb-44 bg-dark-surface text-dark-on-surface antialiased select-none overflow-y-auto overflow-x-hidden no-scrollbar">
        {/* Clean Top Bar */}
        <header className="sticky top-0 z-20 bg-dark-surface/95 backdrop-blur-md px-page-margin pt-[calc(10px+var(--sat,0px))] pb-gutter-md flex items-center justify-between gap-gutter-md border-b border-dark-outline-variant/30 shrink-0">
          <h1 className="font-display text-headline-lg text-dark-on-surface">Коллекция</h1>

          <div className="flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={loadAll}
              disabled={loadingLiked}
              aria-label="Обновить коллекцию"
              title="Обновить"
              className="w-9 h-9 rounded-full bg-dark-surface-container-low border border-dark-outline-variant flex items-center justify-center text-dark-on-surface hover:text-accent active:scale-95 transition-transform disabled:opacity-50"
            >
              <RefreshCw size={15} className={loadingLiked ? 'animate-spin text-accent' : ''} />
            </button>

            <button
              type="button"
              onClick={() => setSearchOpen(!searchOpen)}
              aria-label="Поиск по коллекции"
              className={`w-9 h-9 rounded-full border border-dark-outline-variant flex items-center justify-center transition-colors ${
                searchOpen
                  ? 'bg-accent/15 text-accent border-accent'
                  : 'bg-dark-surface-container-low text-dark-on-surface'
              }`}
            >
              <Search size={16} />
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Настройки приложения"
              title="Настройки"
              className="w-9 h-9 rounded-full bg-dark-surface-container-low border border-dark-outline-variant flex items-center justify-center text-dark-on-surface hover:text-accent active:scale-95 transition-transform"
            >
              <Settings size={16} />
            </button>
          </div>
        </header>

        {/* Live Filter Bar (if toggled open) */}
        {searchOpen && (
          <div className="px-page-margin py-gutter-sm bg-dark-surface-container-low border-b border-dark-outline-variant flex items-center gap-gutter-sm">
            <Search size={14} className="text-muted" />
            <input
              type="text"
              autoFocus
              placeholder="Поиск по любимым и плейлистам..."
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              className="bg-transparent border-none text-[16px] text-dark-on-surface placeholder:text-muted focus:outline-none flex-1"
            />
            {filterQuery && (
              <button type="button" onClick={() => setFilterQuery('')} className="text-muted hover:text-dark-on-surface">
                <X size={14} />
              </button>
            )}
          </div>
        )}

        {/* Main Library Content */}
        <main className="flex-1 flex flex-col gap-gutter-xl px-page-margin pt-gutter-md">
          {/* 1. Visual Playlist Shelf (No hidden tabs!) */}
          <section className="flex flex-col gap-gutter-md" aria-labelledby="playlists-shelf-title">
            <div className="flex items-baseline justify-between">
              <h2 id="playlists-shelf-title" className="font-headline text-title-lg text-dark-on-surface">
                Плейлисты
              </h2>
              <span className="font-mono text-label-md text-muted tabular-nums">
                {visiblePlaylists.length}
              </span>
            </div>

            {loadingPlaylists ? (
              <div className="flex items-center gap-gutter-sm text-muted font-mono text-label-sm py-4">
                <Loader2 size={16} className="animate-spin text-accent" />
                <span>Загрузка плейлистов...</span>
              </div>
            ) : visiblePlaylists.length === 0 ? (
              <div className="text-muted text-body-sm py-3">Плейлистов не найдено</div>
            ) : (
              <div className="w-full overflow-x-auto no-scrollbar py-1">
                <div className="inline-flex items-stretch gap-gutter-md px-1">
                  {visiblePlaylists.map((pl) => (
                    <article
                      key={pl.kind}
                      onClick={() => handleSelectPlaylist(pl)}
                      className="w-32 shrink-0 rounded-xl bg-dark-surface-container-low p-gutter-sm flex flex-col gap-gutter-sm border border-dark-outline-variant cursor-pointer active:scale-95 transition-transform"
                    >
                      <div className="w-full aspect-square rounded-lg overflow-hidden bg-dark-surface-container shadow-sm">
                        {pl.cover_uri ? (
                          <img
                            src={formatCoverUrl(pl.cover_uri, '200x200')}
                            alt={pl.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-muted">
                            <Disc size={28} />
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="font-title text-label-lg text-dark-on-surface truncate">
                          {pl.title}
                        </span>
                        <span className="font-mono text-label-sm text-muted tabular-nums">
                          {pl.track_count || 0} треков
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 2. Liked Tracks + Instant Shuffle */}
          <section className="flex flex-col gap-gutter-md" aria-labelledby="liked-tracks-title">
            <div className="flex items-center justify-between gap-gutter-md">
              <div className="flex items-baseline gap-gutter-sm">
                <h2 id="liked-tracks-title" className="font-headline text-title-lg text-dark-on-surface">
                  Любимые
                </h2>
                <span className="font-mono text-label-md text-muted tabular-nums">
                  {filterQuery ? visibleLiked.length : totalLikedCounter}
                </span>
              </div>

              <button
                type="button"
                onClick={handleShuffleLiked}
                className="inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded-full bg-dark-on-surface text-dark-surface active:scale-95 transition-transform duration-state-change shadow-sm"
              >
                <Shuffle size={16} />
                <span className="font-label text-label-md">Перемешать</span>
              </button>
            </div>

            {loadingLiked ? (
              <div className="flex items-center gap-gutter-sm text-muted font-mono text-label-sm py-8 justify-center">
                <Loader2 size={18} className="animate-spin text-accent" />
                <span>Загрузка любимых треков...</span>
              </div>
            ) : likedError && visibleLiked.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-10 text-center">
                <p className="text-muted text-body-sm font-mono">{likedError}</p>
                <button
                  type="button"
                  onClick={loadAll}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-accent text-white text-label-md font-semibold active:scale-95 transition-transform"
                >
                  <RefreshCw size={14} />
                  <span>Повторить</span>
                </button>
              </div>
            ) : visibleLiked.length === 0 ? (
              <div className="text-center text-muted py-12 text-body-sm font-mono">
                {filterQuery ? 'Ничего не найдено по запросу' : 'У вас пока нет любимых треков'}
              </div>
            ) : (
              <div className="flex flex-col">
                {visibleLiked.map((track, idx) => (
                  <TrackItemRow
                    key={`${track.id}-${idx}`}
                    track={track}
                    index={idx}
                    tracks={visibleLiked}
                    showAlbum={false}
                    playbackSource="Любимые"
                  />
                ))}
                {hasMoreLiked && (
                  <div ref={mobileSentinelRef} className="pt-4 pb-2 flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={loadMoreLiked}
                      disabled={loadingMoreLiked}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-dark-surface-container-low border border-dark-outline-variant text-xs font-semibold text-dark-on-surface active:scale-95 transition-transform disabled:opacity-60"
                    >
                      {loadingMoreLiked && <Loader2 size={14} className="animate-spin text-accent" />}
                      <span>
                        {loadingMoreLiked
                          ? 'Загрузка...'
                          : `Загрузить ещё (показано ${likedTracks.length} из ${totalLikedCounter})`}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 3. History Quick Card */}
          <section className="pb-4">
            <button
              type="button"
              onClick={openHistory}
              className="w-full flex items-center justify-between p-3.5 rounded-2xl bg-dark-surface-container border border-dark-outline-variant/80 active:scale-[0.99] transition-transform"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-accent/15 text-accent flex items-center justify-center">
                  <Clock size={18} />
                </div>
                <div className="text-left">
                  <div className="text-sm font-semibold text-dark-on-surface">История прослушивания</div>
                  <div className="text-xs text-dark-on-surface-variant font-mono">
                    {historyCount} недавних треков
                  </div>
                </div>
              </div>
              <ChevronRight size={18} className="text-dark-on-surface-variant" />
            </button>
          </section>
        </main>
      </div>
    );
  }

  // ==========================================
  // DESKTOP VIEW
  // ==========================================
  return (
    <div className="h-full flex flex-col overflow-hidden bg-dark-surface text-dark-on-surface">
      {/* Top Header / Switcher */}
      <div className="p-6 border-b border-dark-outline-variant flex items-center justify-between shrink-0">
        <div className="flex items-center gap-4">
          <h1 className="font-display text-2xl font-bold tracking-tight text-dark-on-surface">
            Моя коллекция
          </h1>

          <div className="flex items-center bg-dark-surface-container-low border border-dark-outline-variant rounded-lg p-1 gap-1">
            <button
              type="button"
              onClick={() => setSubTab('liked')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-md text-label-sm font-semibold transition-colors ${
                subTab === 'liked'
                  ? 'bg-dark-on-surface text-dark-surface'
                  : 'text-muted hover:text-dark-on-surface'
              }`}
            >
              <Heart size={14} fill={subTab === 'liked' ? 'currentColor' : 'none'} />
              <span>Любимые треки</span>
              <span className="opacity-70 font-mono">({filterQuery ? visibleLiked.length : totalLikedCounter})</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('playlists')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-md text-label-sm font-semibold transition-colors ${
                subTab === 'playlists'
                  ? 'bg-dark-on-surface text-dark-surface'
                  : 'text-muted hover:text-dark-on-surface'
              }`}
            >
              <span>Плейлисты</span>
              <span className="opacity-70 font-mono">({playlists.length})</span>
            </button>

            <button
              type="button"
              onClick={openHistory}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-label-sm font-semibold text-muted hover:text-dark-on-surface transition-colors"
            >
              <Clock size={14} />
              <span>История</span>
            </button>
          </div>
        </div>

        {subTab === 'liked' && visibleLiked.length > 0 && (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleShuffleLiked}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-dark-surface-container-low border border-dark-outline-variant text-label-sm font-semibold text-dark-on-surface hover:bg-dark-surface-container transition-colors"
            >
              <Shuffle size={15} />
              <span>Перемешать</span>
            </button>

            <button
              type="button"
              onClick={() => setQueue(visibleLiked, 0, 'Любимые')}
              className="flex items-center gap-2 px-5 py-2 rounded-lg bg-accent text-white text-label-sm font-semibold shadow-md active:scale-95 transition-transform"
            >
              <Play size={15} fill="currentColor" />
              <span>Слушать всё</span>
            </button>
          </div>
        )}
      </div>

      {/* Main View Area */}
      <div className="flex-1 overflow-y-auto no-scrollbar p-6 pb-28">
        {subTab === 'liked' ? (
          loadingLiked ? (
            <div className="flex items-center justify-center h-48 gap-3 text-muted font-mono text-label-md">
              <Loader2 size={24} className="animate-spin text-accent" />
              <span>ЗАГРУЗКА ЛЮБИМЫХ ТРЕКОВ...</span>
            </div>
          ) : likedError && visibleLiked.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 gap-3 text-center">
              <p className="text-muted font-mono text-body-sm">{likedError}</p>
              <button
                type="button"
                onClick={loadAll}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-white text-label-sm font-semibold active:scale-95 transition-transform"
              >
                <RefreshCw size={14} />
                <span>Повторить</span>
              </button>
            </div>
          ) : visibleLiked.length === 0 ? (
            <div className="text-center text-muted py-20 font-mono text-body-sm">
              У вас пока нет любимых треков.
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {visibleLiked.map((track, idx) => (
                <TrackItemRow
                  key={`${track.id}-${idx}`}
                  track={track}
                  index={idx}
                  tracks={visibleLiked}
                  playbackSource="Любимые"
                />
              ))}
              {hasMoreLiked && (
                <div ref={desktopSentinelRef} className="pt-5 pb-2 flex justify-center">
                  <button
                    type="button"
                    onClick={loadMoreLiked}
                    disabled={loadingMoreLiked}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-dark-surface-container-low border border-dark-outline-variant hover:border-accent/50 text-xs font-semibold text-dark-on-surface cursor-pointer disabled:opacity-60"
                  >
                    {loadingMoreLiked && <Loader2 size={14} className="animate-spin text-accent" />}
                    <span>
                      {loadingMoreLiked
                        ? 'Подгружаем следующие 100...'
                        : `Загрузить ещё (показано ${likedTracks.length} из ${totalLikedCounter})`}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )
        ) : loadingPlaylists ? (
          <div className="flex items-center justify-center h-48 gap-3 text-muted font-mono text-label-md">
            <Loader2 size={24} className="animate-spin text-accent" />
            <span>ЗАГРУЗКА ПЛЕЙЛИСТОВ...</span>
          </div>
        ) : playlists.length === 0 ? (
          <div className="text-center text-muted py-20 font-mono text-body-sm">
            Плейлистов пока нет.
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-4">
            {playlists.map((pl) => (
              <div
                key={pl.kind}
                onClick={() => handleSelectPlaylist(pl)}
                className="p-3.5 rounded-xl bg-dark-surface-container-low border border-dark-outline-variant hover:bg-dark-surface-container cursor-pointer transition-all group"
              >
                <div className="w-full aspect-square rounded-lg overflow-hidden bg-dark-surface-container mb-3 relative shadow-md">
                  {pl.cover_uri ? (
                    <img
                      src={formatCoverUrl(pl.cover_uri, '400x400')}
                      alt={pl.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted">
                      <Disc size={36} />
                    </div>
                  )}
                </div>
                <h3 className="font-headline text-title-md text-dark-on-surface truncate">
                  {pl.title}
                </h3>
                <p className="font-mono text-label-sm text-muted mt-1">
                  {pl.track_count || 0} треков
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
export default CollectionPage;
