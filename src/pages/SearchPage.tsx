import { useState, useEffect, useCallback, useRef } from 'react';
import { Search as SearchIcon, X, Loader2, Disc, User, Clock, Trash2, Play } from 'lucide-react';
import * as api from '../api';
import { useIsMobile } from '../hooks/useIsMobile';
import { useNavigationStore } from '../store/navigationStore';
import { usePlayerStore } from '../store/playerStore';
import { TrackItemRow } from '../components/TrackItemRow';
import { SearchResultsSkeleton } from '../components/Skeletons';
import { cachedFetch, getCached } from '../utils/pageCache';
import type { SearchResults } from '../types';
import { formatCoverUrl } from '../types';
import { triggerHaptic } from '../utils/haptics';

const RECENT_SEARCHES_KEY = 'ym_recent_searches';

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function persistRecentSearches(list: string[]) {
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list.slice(0, 8)));
  } catch {}
}

interface SearchPageProps {
  query?: string;
  onQueryChange?: (q: string) => void;
  isActive?: boolean;
}

export function SearchPage({ query: propQuery, onQueryChange, isActive = true }: SearchPageProps) {
  const isMobile = useIsMobile();
  const [internalQuery, setInternalQuery] = useState('');
  const query = propQuery !== undefined ? propQuery : internalQuery;
  const setQuery = useCallback(
    (newQ: string) => {
      if (onQueryChange) onQueryChange(newQ);
      setInternalQuery(newQ);
    },
    [onQueryChange]
  );

  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'tracks' | 'artists' | 'albums'>('all');
  const [recentSearches, setRecentSearches] = useState<string[]>(loadRecentSearches);

  const requestIdRef = useRef(0);

  const openArtist = useNavigationStore((s) => s.openArtist);
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const searchQueryRequest = useNavigationStore((s) => s.searchQueryRequest);
  const consumeSearchQueryRequest = useNavigationStore((s) => s.consumeSearchQueryRequest);
  const playTrack = usePlayerStore((s) => s.playTrack);

  const saveSearchTerm = useCallback((term: string) => {
    const cleaned = term.trim();
    if (cleaned.length < 2) return;
    setRecentSearches((prev) => {
      const next = [cleaned, ...prev.filter((item) => item.toLowerCase() !== cleaned.toLowerCase())].slice(0, 8);
      persistRecentSearches(next);
      return next;
    });
  }, []);

  const executeSearch = useCallback(
    async (searchTerm: string) => {
      const trimmed = searchTerm.trim();
      if (!trimmed) return;
      const reqId = ++requestIdRef.current;
      const cacheKey = `search:results:${trimmed.toLowerCase()}`;
      const cached = getCached<SearchResults>(cacheKey);

      setSuggestions([]);
      saveSearchTerm(trimmed);

      if (cached) {
        setResults(cached);
        setLoading(false);
      } else {
        setLoading(true);
      }

      try {
        const res = await cachedFetch<SearchResults>(cacheKey, () => api.searchMusic(trimmed), {
          onRevalidate: (fresh) => {
            if (requestIdRef.current === reqId) setResults(fresh);
          },
        });
        if (requestIdRef.current === reqId) {
          setResults(res);
        }
      } catch (e) {
        console.error('Search failed:', e);
      } finally {
        if (requestIdRef.current === reqId) {
          setLoading(false);
        }
      }
    },
    [saveSearchTerm]
  );

  useEffect(() => {
    if (searchQueryRequest !== null) {
      setQuery(searchQueryRequest);
      if (searchQueryRequest.trim()) {
        executeSearch(searchQueryRequest);
      }
      consumeSearchQueryRequest();
    }
  }, [searchQueryRequest, setQuery, executeSearch, consumeSearchQueryRequest]);

  useEffect(() => {
    if (!isActive) return;
    const trimmed = query.trim();
    if (!trimmed) {
      requestIdRef.current += 1;
      setSuggestions([]);
      setResults(null);
      setLoading(false);
      return;
    }

    const cacheKey = `search:results:${trimmed.toLowerCase()}`;
    const cachedImmediate = getCached<SearchResults>(cacheKey);
    if (cachedImmediate) {
      setResults(cachedImmediate);
      setLoading(false);
    }

    let cancelled = false;
    const sugTimer = setTimeout(async () => {
      try {
        const sugKey = `search:suggest:${trimmed.toLowerCase()}`;
        const sugs = await cachedFetch<string[]>(sugKey, () => api.getSuggestions(trimmed), {
          ttlMs: 5 * 60 * 1000,
          staleMs: 15 * 60 * 1000,
        });
        if (!cancelled) setSuggestions((sugs || []).slice(0, 5));
      } catch {}
    }, 180);

    const searchTimer = setTimeout(async () => {
      if (trimmed.length >= 2) {
        const reqId = ++requestIdRef.current;
        if (!cachedImmediate) {
          setLoading(true);
        }
        try {
          const res = await cachedFetch<SearchResults>(cacheKey, () => api.searchMusic(trimmed), {
            onRevalidate: (fresh) => {
              if (!cancelled && requestIdRef.current === reqId) setResults(fresh);
            },
          });
          if (!cancelled && requestIdRef.current === reqId) {
            setResults(res);
            saveSearchTerm(trimmed);
          }
        } catch (e) {
          console.error('Search failed:', e);
        } finally {
          if (!cancelled && requestIdRef.current === reqId) {
            setLoading(false);
          }
        }
      }
    }, cachedImmediate ? 120 : 380);

    return () => {
      cancelled = true;
      clearTimeout(sugTimer);
      clearTimeout(searchTimer);
    };
  }, [query, isActive, saveSearchTerm]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      executeSearch(query);
    }
  };

  const removeRecentItem = (term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item !== term);
      persistRecentSearches(next);
      return next;
    });
  };

  const clearAllRecent = () => {
    setRecentSearches([]);
    persistRecentSearches([]);
  };

  const sourceLabel = query.trim() ? `Поиск: ${query.trim()}` : 'Поиск';
  const topArtist = results?.artists?.[0] || null;
  const topTrack = results?.tracks?.[0] || null;

  return (
    <div
      className={`h-full flex flex-col text-dark-on-surface overflow-y-auto no-scrollbar ${
        isMobile
          ? 'px-4 pt-[calc(14px+var(--sat,0px))] pb-[calc(168px+var(--sab,0px))]'
          : 'px-6 lg:px-10 py-6 pb-28'
      }`}
    >
      <div className="ym-page-container">
        {/* Header (Mobile keeps search input; Desktop uses unified TitleBar input) */}
        {isMobile ? (
          <div className="mb-5 relative">
            <h1 className="font-display text-2xl font-extrabold text-white tracking-tight mb-3">
              Поиск
            </h1>

            <div className="relative">
              <SearchIcon
                size={16}
                className="text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="text"
                placeholder="Треки, артисты, альбомы..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                className="w-full bg-white/[0.06] border border-white/[0.1] rounded-2xl text-white text-[16px] py-3 pl-10 pr-10 placeholder:text-muted focus:border-accent focus:outline-none transition-colors"
              />
              {loading && (
                <div className={`absolute top-1/2 -translate-y-1/2 flex ${query ? 'right-9' : 'right-3.5'}`}>
                  <Loader2 size={15} className="animate-spin text-accent" />
                </div>
              )}
              {query && (
                <button
                  type="button"
                  aria-label="Очистить поиск"
                  onClick={() => {
                    triggerHaptic('selection');
                    setQuery('');
                    setResults(null);
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-white p-1 cursor-pointer"
                >
                  <X size={15} />
                </button>
              )}

              {suggestions.length > 0 && !results && (
                <div className="absolute top-full inset-x-0 mt-1.5 glass-surface rounded-2xl overflow-hidden z-30">
                  {suggestions.map((sug, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        triggerHaptic('selection');
                        setQuery(sug);
                        executeSearch(sug);
                      }}
                      className={`w-full px-4 py-2.5 text-left text-sm text-white hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer transition-colors ${
                        i < suggestions.length - 1 ? 'border-b border-white/[0.06]' : ''
                      }`}
                    >
                      <SearchIcon size={13} className="text-muted shrink-0" />
                      <span className="truncate">{sug}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] pb-4 mb-6">
            <div>
              <h1 className="font-display text-2xl font-extrabold text-white tracking-tight">
                {query.trim() ? `Результаты: «${query.trim()}»` : 'Поиск'}
              </h1>
              <p className="text-xs text-muted mt-0.5">
                Используйте строку поиска сверху или Ctrl+K для быстрого перехода
              </p>
            </div>
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setResults(null);
                }}
                className="px-3.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-white spring-press cursor-pointer"
              >
                Очистить
              </button>
            )}
          </div>
        )}

        {/* Empty State: Recent Searches */}
        {!query.trim() && !loading && !results && (
          <div className="max-w-2xl">
            {recentSearches.length > 0 ? (
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="inline-flex items-center gap-1.5 font-label text-xs uppercase tracking-wider text-muted font-semibold">
                    <Clock size={13} />
                    Недавние запросы
                  </span>
                  <button
                    type="button"
                    onClick={clearAllRecent}
                    className="inline-flex items-center gap-1 text-xs text-muted hover:text-accent transition-colors cursor-pointer"
                  >
                    <Trash2 size={12} />
                    <span>Очистить</span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {recentSearches.map((term) => (
                    <div
                      key={term}
                      className="inline-flex items-center gap-1.5 pl-3.5 pr-1.5 py-1.5 rounded-full bg-white/[0.05] border border-white/[0.08] hover:border-accent/40 spring-press"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          setQuery(term);
                          executeSearch(term);
                        }}
                        className="text-xs font-medium text-white cursor-pointer"
                      >
                        {term}
                      </button>
                      <button
                        type="button"
                        aria-label={`Удалить ${term}`}
                        onClick={() => removeRecentItem(term)}
                        className="p-0.5 rounded-full text-muted hover:text-white cursor-pointer"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="py-12 px-6 text-center rounded-2xl glass-surface text-sm text-muted">
                Введите название трека, имя исполнителя или альбома
              </div>
            )}
          </div>
        )}

        {/* Loading state (Native Dark-Glass Shimmer Skeleton) */}
        {loading && !results && <SearchResultsSkeleton />}

        {/* Search results view */}
        {results && (
          <div className="space-y-8">
            {/* Sub-tabs filter */}
            <div className="flex flex-wrap gap-2">
              {(['all', 'tracks', 'artists', 'albums'] as const).map((tab) => {
                const labels = {
                  all: 'Всё',
                  tracks: `Треки (${results.tracks.length})`,
                  artists: `Артисты (${results.artists.length})`,
                  albums: `Альбомы (${results.albums.length})`,
                };
                const isSelected = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setActiveTab(tab);
                    }}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border spring-press cursor-pointer ${
                      isSelected
                        ? 'bg-accent border-accent text-white shadow-sm'
                        : 'bg-white/[0.04] border-white/[0.08] text-muted hover:text-white'
                    }`}
                  >
                    {labels[tab]}
                  </button>
                );
              })}
            </div>

            {/* Best Match + Top Tracks Split on Desktop "All" View */}
            {!isMobile && activeTab === 'all' && (topArtist || topTrack) && (
              <section className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 items-start">
                <div>
                  <h2 className="font-headline text-base font-bold text-white mb-3">Лучший результат</h2>
                  {topArtist ? (
                    <div
                      onClick={() => openArtist(topArtist.id, topArtist.name)}
                      className="ym-card rounded-2xl p-5 cursor-pointer flex flex-col gap-3"
                    >
                      <div className="w-24 h-24 rounded-full overflow-hidden bg-dark-surface-container border border-white/10 shadow-xl flex items-center justify-center">
                        {topArtist.cover_uri ? (
                          <img
                            src={formatCoverUrl(topArtist.cover_uri, '300x300')}
                            alt={topArtist.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <User size={32} className="text-muted" />
                        )}
                      </div>
                      <div>
                        <div className="font-display text-xl font-extrabold text-white truncate">
                          {topArtist.name}
                        </div>
                        <div className="text-xs text-muted mt-1 capitalize">
                          {topArtist.genres.slice(0, 2).join(' · ') || 'Исполнитель'}
                        </div>
                      </div>
                    </div>
                  ) : topTrack ? (
                    <div
                      onClick={() => playTrack(topTrack, results.tracks, 0, false, sourceLabel)}
                      className="ym-card rounded-2xl p-5 cursor-pointer flex flex-col gap-3 group"
                    >
                      <div className="w-24 h-24 rounded-xl overflow-hidden bg-dark-surface-container border border-white/10 shadow-xl relative">
                        {topTrack.cover_uri ? (
                          <img
                            src={formatCoverUrl(topTrack.cover_uri, '300x300')}
                            alt={topTrack.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Disc size={32} className="text-muted" />
                        )}
                        <span className="absolute right-2 bottom-2 w-8 h-8 rounded-full bg-accent text-white flex items-center justify-center shadow-lg">
                          <Play size={14} fill="currentColor" className="ml-0.5" />
                        </span>
                      </div>
                      <div>
                        <div className="font-display text-lg font-extrabold text-white truncate">
                          {topTrack.title}
                        </div>
                        <div className="text-xs text-muted mt-0.5 truncate">
                          {topTrack.artists.join(', ')}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>

                {results.tracks.length > 0 && (
                  <div>
                    <h2 className="font-headline text-base font-bold text-white mb-3">Треки</h2>
                    <div className="space-y-0.5">
                      {results.tracks.slice(0, 5).map((track, i) => (
                        <TrackItemRow
                          key={`${track.id}-${i}`}
                          track={track}
                          index={i}
                          tracks={results.tracks}
                          compact={true}
                          showAlbum={false}
                          playbackSource={sourceLabel}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Artists Section */}
            {(activeTab === 'all' || activeTab === 'artists') && results.artists.length > 0 && (
              <section>
                <h2 className="font-headline text-base font-bold text-white mb-3">Исполнители</h2>
                <div className={isMobile ? 'grid grid-cols-3 gap-2.5' : 'ym-grid-cards-sm'}>
                  {results.artists.slice(0, activeTab === 'all' ? 8 : 24).map((artist) => (
                    <button
                      key={artist.id}
                      type="button"
                      onClick={() => {
                        triggerHaptic('tap');
                        openArtist(artist.id, artist.name);
                      }}
                      className="ym-card rounded-2xl p-3 flex flex-col items-center text-center cursor-pointer group"
                    >
                      <div className="w-16 h-16 md:w-20 md:h-20 rounded-full overflow-hidden bg-dark-surface-container mb-2.5 border border-white/10 flex items-center justify-center">
                        {artist.cover_uri ? (
                          <img
                            src={formatCoverUrl(artist.cover_uri, '200x200')}
                            alt={artist.name}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <User size={26} className="text-muted" />
                        )}
                      </div>
                      <div className="text-xs font-semibold text-white truncate w-full">
                        {artist.name}
                      </div>
                      <div className="text-[11px] text-muted truncate w-full mt-0.5 capitalize">
                        {artist.genres.slice(0, 1).join(', ') || 'Артист'}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Tracks Section (Mobile All OR Tracks tab) */}
            {((isMobile && activeTab === 'all') || activeTab === 'tracks') && results.tracks.length > 0 && (
              <section>
                <h2 className="font-headline text-base font-bold text-white mb-3">Треки</h2>
                <div className="space-y-0.5">
                  {results.tracks.slice(0, activeTab === 'all' ? 12 : 50).map((track, i) => (
                    <TrackItemRow
                      key={`${track.id}-${i}`}
                      track={track}
                      index={i}
                      tracks={results.tracks}
                      playbackSource={sourceLabel}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Albums Section */}
            {(activeTab === 'all' || activeTab === 'albums') && results.albums.length > 0 && (
              <section>
                <h2 className="font-headline text-base font-bold text-white mb-3">Альбомы</h2>
                <div className={isMobile ? 'grid grid-cols-2 gap-3' : 'ym-grid-cards'}>
                  {results.albums.slice(0, activeTab === 'all' ? 12 : 24).map((album) => (
                    <button
                      key={album.id}
                      type="button"
                      onClick={() => {
                        triggerHaptic('tap');
                        openAlbum(album.id, album.title);
                      }}
                      className="ym-card text-left rounded-2xl p-2.5 md:p-3 cursor-pointer group"
                    >
                      <div className="w-full aspect-square rounded-xl overflow-hidden bg-dark-surface-container mb-2.5 border border-white/5 flex items-center justify-center">
                        {album.cover_uri ? (
                          <img
                            src={formatCoverUrl(album.cover_uri, '300x300')}
                            alt={album.title}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <Disc size={28} className="text-muted" />
                        )}
                      </div>
                      <div className="text-[13px] font-semibold text-white truncate">
                        {album.title}
                      </div>
                      <div className="text-[11px] text-muted truncate mt-0.5">
                        {album.artist_name || 'Альбом'} {album.year ? `· ${album.year}` : ''}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
export default SearchPage;
