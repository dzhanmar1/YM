import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  User,
} from 'lucide-react';
import * as api from '../api';
import { usePlayerStore } from '../store/playerStore';
import { useWindowStore } from '../store/windowStore';
import { useNavigationStore } from '../store/navigationStore';
import { useIsMobile } from '../hooks/useIsMobile';
import { TrackItemRow } from '../components/TrackItemRow';
import { MonthlyTopArtists } from '../components/MonthlyTopArtists';
import { CardsGridSkeleton, TrackListSkeleton } from '../components/Skeletons';
import { cachedFetch, getCached, invalidateCache, setCached } from '../utils/pageCache';
import type { Artist, LikedTrackRef, Playlist, TrackItem } from '../types';
import { formatCoverUrl } from '../types';
import { triggerHaptic } from '../utils/haptics';

interface CollectionPageProps {
  onSelectTab?: (tab: 'landing' | 'collection' | 'search') => void;
  isActive?: boolean;
}

const LIKED_BATCH_SIZE = 100;
const COLLECTION_LIKED_REFS_KEY = 'collection:liked-refs';
const COLLECTION_LIKED_TRACKS_KEY = 'collection:liked-first-batch';
const COLLECTION_PLAYLISTS_KEY = 'collection:playlists';
const COLLECTION_ARTISTS_KEY = 'collection:artists';

export function CollectionPage({ onSelectTab: _onSelectTab, isActive = true }: CollectionPageProps) {
  const isMobile = useIsMobile();
  const setSettingsOpen = useWindowStore((s) => s.setSettingsOpen);
  const openPlaylist = useNavigationStore((s) => s.openPlaylist);
  const openArtist = useNavigationStore((s) => s.openArtist);
  const openHistory = useNavigationStore((s) => s.openHistory);
  const activeRootTab = useNavigationStore((s) => s.activeRootTab);
  const scrollToTopNonce = useNavigationStore((s) => s.scrollToTopNonce);
  const [subTab, setSubTab] = useState<'liked' | 'playlists' | 'artists'>('liked');

  const [searchOpen, setSearchOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');

  const initialLikedRefs = useMemo(() => getCached<LikedTrackRef[]>(COLLECTION_LIKED_REFS_KEY), []);
  const initialLikedTracks = useMemo(() => getCached<TrackItem[]>(COLLECTION_LIKED_TRACKS_KEY), []);
  const initialPlaylists = useMemo(() => getCached<Playlist[]>(COLLECTION_PLAYLISTS_KEY), []);
  const initialArtists = useMemo(() => getCached<Artist[]>(COLLECTION_ARTISTS_KEY), []);

  // Liked tracks state with unlimited pagination
  const [allLikedIds, setAllLikedIds] = useState<string[]>(() =>
    initialLikedRefs ? initialLikedRefs.map((r) => r.id).filter(Boolean) : []
  );
  const [loadedOffset, setLoadedOffset] = useState(() => initialLikedTracks?.length || 0);
  const [likedTracks, setLikedTracks] = useState<TrackItem[]>(() => initialLikedTracks || []);
  const [loadingLiked, setLoadingLiked] = useState(!initialLikedTracks);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMoreLiked, setLoadingMoreLiked] = useState(false);
  const [likedError, setLikedError] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const prevScrollNonceRef = useRef<number | null>(null);
  const mobileSentinelRef = useRef<HTMLDivElement | null>(null);
  const desktopSentinelRef = useRef<HTMLDivElement | null>(null);

  // Playlists & Artists state
  const [playlists, setPlaylists] = useState<Playlist[]>(() => initialPlaylists || []);
  const [loadingPlaylists, setLoadingPlaylists] = useState(!initialPlaylists);
  const [likedArtists, setLikedArtists] = useState<Artist[]>(() => initialArtists || []);
  const [loadingArtists, setLoadingArtists] = useState(!initialArtists);

  const setQueue = usePlayerStore((s) => s.setQueue);
  const setLikedIds = usePlayerStore((s) => s.setLikedIds);
  const likedIds = usePlayerStore((s) => s.likedIds);
  const historyCount = usePlayerStore((s) => s.history.length);

  const applyLikedRefs = useCallback(
    async (refs: LikedTrackRef[], force = false) => {
      const ids = refs.map((r) => r.id).filter(Boolean);
      setAllLikedIds(ids);

      if (ids.length > 0) {
        setLikedIds(ids);
        const firstBatchIds = ids.slice(0, LIKED_BATCH_SIZE);
        try {
          const firstTracks = await cachedFetch<TrackItem[]>(
            COLLECTION_LIKED_TRACKS_KEY,
            () => api.getTracksByIds(firstBatchIds),
            {
              ttlMs: 5 * 60 * 1000,
              staleMs: 30 * 60 * 1000,
              force,
              onRevalidate: (fresh) => {
                setLikedTracks((prev) => {
                  if (prev.length <= LIKED_BATCH_SIZE) return fresh;
                  const seen = new Set(fresh.map((t) => t.id));
                  return [...fresh, ...prev.filter((t) => !seen.has(t.id))];
                });
              },
            }
          );
          setLikedTracks(firstTracks);
          setLoadedOffset(firstBatchIds.length);
        } catch (batchErr) {
          const fallbackTracks = await api.getLikedTracks();
          setCached(COLLECTION_LIKED_TRACKS_KEY, fallbackTracks);
          setLikedTracks(fallbackTracks);
          setLoadedOffset(fallbackTracks.length);
          if (fallbackTracks.length === 0) throw batchErr;
        }
      } else {
        const fallbackTracks = await api.getLikedTracks();
        setCached(COLLECTION_LIKED_TRACKS_KEY, fallbackTracks);
        setLikedTracks(fallbackTracks);
        setLoadedOffset(fallbackTracks.length);
        if (fallbackTracks.length > 0 || usePlayerStore.getState().likedIds.size === 0) {
          setLikedIds(fallbackTracks.map((t) => t.id));
        }
      }
    },
    [setLikedIds]
  );

  const loadAll = useCallback(
    async (force = false) => {
      if (force) {
        invalidateCache('collection:');
        setRefreshing(true);
      }
      if (!getCached<TrackItem[]>(COLLECTION_LIKED_TRACKS_KEY)) {
        setLoadingLiked(true);
      }
      if (!getCached<Playlist[]>(COLLECTION_PLAYLISTS_KEY)) {
        setLoadingPlaylists(true);
      }
      if (!getCached<Artist[]>(COLLECTION_ARTISTS_KEY)) {
        setLoadingArtists(true);
      }
      setLikedError(null);
      try {
        const [refsResult, playlistsResult, artistsResult] = await Promise.allSettled([
          cachedFetch<LikedTrackRef[]>(COLLECTION_LIKED_REFS_KEY, () => api.getLikedTrackIds(), {
            ttlMs: 5 * 60 * 1000,
            staleMs: 30 * 60 * 1000,
            force,
            onRevalidate: (freshRefs) => {
              applyLikedRefs(freshRefs, true).catch(() => {});
            },
          }),
          cachedFetch<Playlist[]>(COLLECTION_PLAYLISTS_KEY, () => api.getUserPlaylists(), {
            ttlMs: 5 * 60 * 1000,
            staleMs: 30 * 60 * 1000,
            force,
            onRevalidate: (fresh) => setPlaylists(fresh),
          }),
          cachedFetch<Artist[]>(COLLECTION_ARTISTS_KEY, () => api.getLikedArtists(), {
            ttlMs: 5 * 60 * 1000,
            staleMs: 30 * 60 * 1000,
            force,
            onRevalidate: (fresh) => setLikedArtists(fresh),
          }),
        ]);

        if (refsResult.status === 'fulfilled') {
          await applyLikedRefs(refsResult.value, force);
        } else {
          console.error('Failed to load liked tracks:', refsResult.reason);
          if (likedTracks.length === 0) {
            setLikedError('Не удалось загрузить любимые треки');
          }
        }

        if (playlistsResult.status === 'fulfilled') {
          setPlaylists(playlistsResult.value);
        } else {
          console.error('Failed to load playlists:', playlistsResult.reason);
        }

        if (artistsResult.status === 'fulfilled') {
          setLikedArtists(artistsResult.value);
        }
      } catch (e) {
        console.error('Failed to load collection:', e);
        if (likedTracks.length === 0) {
          setLikedError('Не удалось загрузить любимые треки');
        }
      } finally {
        setLoadingLiked(false);
        setLoadingPlaylists(false);
        setLoadingArtists(false);
        setRefreshing(false);
      }
    },
    [applyLikedRefs, likedTracks.length]
  );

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
    loadAll(false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isActive) return;
    if ((likedTracks.length === 0 || likedError) && !loadingLiked) {
      loadAll(false);
    }
  }, [isActive, likedTracks.length, likedError, loadingLiked, loadAll]);

  // Smooth scroll to top when tapping already-active Collection tab
  useEffect(() => {
    if (prevScrollNonceRef.current === null) {
      prevScrollNonceRef.current = scrollToTopNonce;
      return;
    }
    if (scrollToTopNonce !== prevScrollNonceRef.current) {
      prevScrollNonceRef.current = scrollToTopNonce;
      if (isActive && activeRootTab === 'collection') {
        scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  }, [scrollToTopNonce, isActive, activeRootTab]);

  const hasMoreLiked = loadedOffset < allLikedIds.length;
  const totalLikedCounter = allLikedIds.length > 0 ? allLikedIds.length : likedTracks.length;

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
    triggerHaptic('light');
    const shuffled = [...visibleLiked].sort(() => Math.random() - 0.5);
    setQueue(shuffled, 0, 'Любимые');
  };

  const handleSelectPlaylist = (playlist: Playlist) => {
    triggerHaptic('tap');
    openPlaylist('', playlist.kind, {
      title: playlist.title,
      coverUri: playlist.cover_uri,
    });
  };

  // ==========================================
  // MOBILE VIEW
  // ==========================================
  if (isMobile) {
    return (
      <div
        ref={scrollContainerRef}
        className="h-full w-full flex flex-col relative pb-44 bg-transparent text-dark-on-surface antialiased select-none overflow-y-auto overflow-x-hidden no-scrollbar"
      >
        <header className="sticky top-0 z-20 bg-[#10131C]/82 backdrop-blur-xl px-page-margin pt-[calc(10px+var(--sat,0px))] pb-gutter-md flex items-center justify-between gap-gutter-md border-b border-white/[0.06] shrink-0">
          <h1 className="font-display text-headline-lg text-white">Коллекция</h1>

          <div className="flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                loadAll(true);
              }}
              disabled={loadingLiked || refreshing}
              aria-label="Обновить коллекцию"
              title="Обновить"
              className="w-9 h-9 rounded-full bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-dark-on-surface hover:text-accent spring-press disabled:opacity-50"
            >
              <RefreshCw size={15} className={loadingLiked || refreshing ? 'animate-spin text-accent' : ''} />
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setSearchOpen(!searchOpen);
              }}
              aria-label="Поиск по коллекции"
              className={`w-9 h-9 rounded-full border flex items-center justify-center spring-press ${
                searchOpen
                  ? 'bg-accent/15 text-accent border-accent'
                  : 'bg-white/[0.05] border-white/[0.09] text-dark-on-surface'
              }`}
            >
              <Search size={16} />
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setSettingsOpen(true);
              }}
              aria-label="Настройки приложения"
              title="Настройки"
              className="w-9 h-9 rounded-full bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-dark-on-surface hover:text-accent spring-press"
            >
              <Settings size={16} />
            </button>
          </div>
        </header>

        {searchOpen && (
          <div className="px-page-margin py-gutter-sm bg-white/[0.04] border-b border-white/[0.08] flex items-center gap-gutter-sm">
            <Search size={14} className="text-muted" />
            <input
              type="text"
              autoFocus
              placeholder="Поиск по любимым и плейлистам..."
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              className="bg-transparent border-none text-[16px] text-white placeholder:text-muted focus:outline-none flex-1"
            />
            {filterQuery && (
              <button type="button" onClick={() => setFilterQuery('')} className="text-muted hover:text-white">
                <X size={14} />
              </button>
            )}
          </div>
        )}

        <main className="flex-1 flex flex-col gap-7 px-page-margin pt-4">
          {/* 0. Monthly Top Artists Highlight */}
          <MonthlyTopArtists variant="compact" />

          {/* 1. Playlists Shelf */}
          <section className="flex flex-col gap-gutter-md" aria-labelledby="playlists-shelf-title">
            <div className="flex items-baseline justify-between">
              <h2 id="playlists-shelf-title" className="font-headline text-title-lg text-white">
                Плейлисты
              </h2>
              <span className="font-mono text-label-md text-muted tabular-nums">
                {visiblePlaylists.length}
              </span>
            </div>

            {loadingPlaylists ? (
              <CardsGridSkeleton count={3} variant="sm" />
            ) : visiblePlaylists.length === 0 ? (
              <div className="text-muted text-body-sm py-3">Плейлистов не найдено</div>
            ) : (
              <div className="w-full overflow-x-auto no-scrollbar py-1">
                <div className="inline-flex items-stretch gap-3 px-0.5">
                  {visiblePlaylists.map((pl) => (
                    <article
                      key={pl.kind}
                      onClick={() => handleSelectPlaylist(pl)}
                      className="ym-card w-32 shrink-0 rounded-2xl p-2 flex flex-col gap-2 cursor-pointer"
                    >
                      <div className="w-full aspect-square rounded-xl overflow-hidden bg-dark-surface-container shadow-sm">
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
                        <span className="font-title text-label-lg text-white truncate">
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

          {/* 1b. Liked Artists Horizontal Strip */}
          {likedArtists.length > 0 && (
            <section className="flex flex-col gap-gutter-md" aria-labelledby="liked-artists-mobile">
              <div className="flex items-baseline justify-between">
                <h2 id="liked-artists-mobile" className="font-headline text-title-lg text-white">
                  Любимые артисты
                </h2>
                <span className="font-mono text-label-md text-muted tabular-nums">
                  {likedArtists.length}
                </span>
              </div>
              <div className="w-full overflow-x-auto no-scrollbar py-1">
                <div className="inline-flex items-stretch gap-3 px-0.5">
                  {likedArtists.map((art) => (
                    <button
                      key={art.id}
                      type="button"
                      onClick={() => {
                        triggerHaptic('tap');
                        openArtist(art.id, art.name);
                      }}
                      className="w-24 shrink-0 flex flex-col items-center gap-2 text-center spring-press"
                    >
                      <div className="w-20 h-20 rounded-full overflow-hidden bg-dark-surface-container border border-white/10 shadow-md flex items-center justify-center">
                        {art.cover_uri ? (
                          <img
                            src={formatCoverUrl(art.cover_uri, '200x200')}
                            alt={art.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <User size={24} className="text-muted" />
                        )}
                      </div>
                      <span className="text-xs font-medium text-white truncate w-full">
                        {art.name}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* 2. Liked Tracks + Instant Shuffle */}
          <section className="flex flex-col gap-gutter-md" aria-labelledby="liked-tracks-title">
            <div className="flex items-center justify-between gap-gutter-md">
              <div className="flex items-baseline gap-gutter-sm">
                <h2 id="liked-tracks-title" className="font-headline text-title-lg text-white">
                  Любимые
                </h2>
                <span className="font-mono text-label-md text-muted tabular-nums">
                  {filterQuery ? visibleLiked.length : totalLikedCounter}
                </span>
              </div>

              <button
                type="button"
                onClick={handleShuffleLiked}
                className="inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded-full bg-white text-[#10131C] font-semibold spring-press shadow-sm"
              >
                <Shuffle size={15} />
                <span className="font-label text-label-md">Перемешать</span>
              </button>
            </div>

            {loadingLiked ? (
              <TrackListSkeleton count={8} showAlbum={false} />
            ) : likedError && visibleLiked.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-10 text-center">
                <p className="text-muted text-body-sm font-mono">{likedError}</p>
                <button
                  type="button"
                  onClick={() => loadAll(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-accent text-white text-label-md font-semibold spring-press"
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
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/[0.06] border border-white/[0.1] text-xs font-semibold text-white spring-press disabled:opacity-60"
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
              onClick={() => {
                triggerHaptic('selection');
                openHistory();
              }}
              className="w-full flex items-center justify-between p-3.5 rounded-2xl glass-surface spring-press"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-accent/15 text-accent flex items-center justify-center">
                  <Clock size={18} />
                </div>
                <div className="text-left">
                  <div className="text-sm font-semibold text-white">История прослушивания</div>
                  <div className="text-xs text-muted font-mono">
                    {historyCount} недавних треков
                  </div>
                </div>
              </div>
              <ChevronRight size={18} className="text-muted" />
            </button>
          </section>
        </main>
      </div>
    );
  }

  // ==========================================
  // DESKTOP VIEW (Adaptive Container + Artists Tab)
  // ==========================================
  return (
    <div
      ref={scrollContainerRef}
      className="h-full overflow-y-auto no-scrollbar px-6 lg:px-10 py-6 pb-28 text-dark-on-surface"
    >
      <div className="ym-page-container flex flex-col gap-6">
        {/* Top Header & Sub-Tab Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div className="flex flex-wrap items-center gap-4">
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-white">
              Моя коллекция
            </h1>

            <div className="flex items-center bg-white/[0.04] border border-white/[0.08] rounded-xl p-1 gap-1">
              <button
                type="button"
                onClick={() => setSubTab('liked')}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold spring-press cursor-pointer ${
                  subTab === 'liked'
                    ? 'bg-white text-[#10131C]'
                    : 'text-muted hover:text-white'
                }`}
              >
                <Heart size={13} fill={subTab === 'liked' ? 'currentColor' : 'none'} />
                <span>Любимые</span>
                <span className="opacity-70 font-mono">({filterQuery ? visibleLiked.length : totalLikedCounter})</span>
              </button>

              <button
                type="button"
                onClick={() => setSubTab('playlists')}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold spring-press cursor-pointer ${
                  subTab === 'playlists'
                    ? 'bg-white text-[#10131C]'
                    : 'text-muted hover:text-white'
                }`}
              >
                <Disc size={13} />
                <span>Плейлисты</span>
                <span className="opacity-70 font-mono">({playlists.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setSubTab('artists')}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold spring-press cursor-pointer ${
                  subTab === 'artists'
                    ? 'bg-white text-[#10131C]'
                    : 'text-muted hover:text-white'
                }`}
              >
                <User size={13} />
                <span>Артисты</span>
                <span className="opacity-70 font-mono">({likedArtists.length})</span>
              </button>
            </div>
          </div>

          {subTab === 'liked' && visibleLiked.length > 0 && (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleShuffleLiked}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.09] text-xs font-semibold text-white spring-press cursor-pointer"
              >
                <Shuffle size={14} />
                <span>Перемешать</span>
              </button>

              <button
                type="button"
                onClick={() => setQueue(visibleLiked, 0, 'Любимые')}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-bold shadow-lg shadow-accent/25 spring-press cursor-pointer"
              >
                <Play size={14} fill="currentColor" />
                <span>Слушать всё</span>
              </button>
            </div>
          )}
        </div>

        {/* Monthly Top Artists Highlight */}
        <MonthlyTopArtists variant="full" />

        {/* Main Content Area */}
        {subTab === 'liked' ? (
          loadingLiked ? (
            <TrackListSkeleton count={10} showAlbum={true} />
          ) : likedError && visibleLiked.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 gap-3 text-center">
              <p className="text-muted font-mono text-body-sm">{likedError}</p>
              <button
                type="button"
                onClick={() => loadAll(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-accent text-white text-label-sm font-semibold spring-press"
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
            <div className="flex flex-col gap-0.5">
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
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/[0.06] border border-white/[0.1] hover:border-accent/50 text-xs font-semibold text-white spring-press cursor-pointer disabled:opacity-60"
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
        ) : subTab === 'playlists' ? (
          loadingPlaylists ? (
            <CardsGridSkeleton count={8} variant="default" />
          ) : playlists.length === 0 ? (
            <div className="text-center text-muted py-20 font-mono text-body-sm">
              Плейлистов пока нет.
            </div>
          ) : (
            <div className="ym-grid-cards">
              {playlists.map((pl) => (
                <div
                  key={pl.kind}
                  onClick={() => handleSelectPlaylist(pl)}
                  className="ym-card p-3.5 rounded-2xl cursor-pointer group"
                >
                  <div className="w-full aspect-square rounded-xl overflow-hidden bg-dark-surface-container mb-3 relative shadow-md">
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
                  <h3 className="font-headline text-[15px] font-bold text-white truncate">
                    {pl.title}
                  </h3>
                  <p className="font-mono text-[11.5px] text-muted mt-0.5 tabular-nums">
                    {pl.track_count || 0} треков
                  </p>
                </div>
              ))}
            </div>
          )
        ) : loadingArtists ? (
          <CardsGridSkeleton count={8} variant="artist" />
        ) : likedArtists.length === 0 ? (
          <div className="text-center text-muted py-20 font-mono text-body-sm">
            Пока нет любимых исполнителей. Ставьте лайк артистам на их странице или в поиске.
          </div>
        ) : (
          <div className="ym-grid-cards-sm">
            {likedArtists.map((art) => (
              <button
                key={art.id}
                type="button"
                onClick={() => openArtist(art.id, art.name)}
                className="ym-card p-4 rounded-2xl flex flex-col items-center text-center cursor-pointer group"
              >
                <div className="w-24 h-24 rounded-full overflow-hidden bg-dark-surface-container mb-3 border border-white/10 shadow-md flex items-center justify-center">
                  {art.cover_uri ? (
                    <img
                      src={formatCoverUrl(art.cover_uri, '200x200')}
                      alt={art.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <User size={30} className="text-muted" />
                  )}
                </div>
                <div className="text-sm font-bold text-white truncate w-full">{art.name}</div>
                {art.genres?.length > 0 && (
                  <div className="text-xs text-muted truncate w-full mt-0.5 capitalize">
                    {art.genres.slice(0, 2).join(' · ')}
                  </div>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
export default CollectionPage;
