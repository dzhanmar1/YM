import { useState, useEffect, useCallback } from 'react';
import { Search as SearchIcon, X, Loader2, Disc, User, Clock, Trash2 } from 'lucide-react';
import * as api from '../api';
import { useIsMobile } from '../hooks/useIsMobile';
import { useNavigationStore } from '../store/navigationStore';
import { TrackItemRow } from '../components/TrackItemRow';
import type { SearchResults } from '../types';
import { formatCoverUrl } from '../types';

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
}

export function SearchPage({ query: propQuery, onQueryChange }: SearchPageProps) {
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

  const openArtist = useNavigationStore((s) => s.openArtist);
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const searchQueryRequest = useNavigationStore((s) => s.searchQueryRequest);
  const consumeSearchQueryRequest = useNavigationStore((s) => s.consumeSearchQueryRequest);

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
      setLoading(true);
      setSuggestions([]);
      saveSearchTerm(trimmed);
      try {
        const res = await api.searchMusic(trimmed);
        setResults(res);
      } catch (e) {
        console.error('Search failed:', e);
      } finally {
        setLoading(false);
      }
    },
    [saveSearchTerm]
  );

  // Respond to external search triggers (e.g. fallback from unlinked artist)
  useEffect(() => {
    if (searchQueryRequest !== null) {
      setQuery(searchQueryRequest);
      if (searchQueryRequest.trim()) {
        executeSearch(searchQueryRequest);
      }
      consumeSearchQueryRequest();
    }
  }, [searchQueryRequest, setQuery, executeSearch, consumeSearchQueryRequest]);

  // Debounced live search & suggestions
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSuggestions([]);
      setResults(null);
      return;
    }

    const sugTimer = setTimeout(async () => {
      try {
        const sugs = await api.getSuggestions(trimmed);
        setSuggestions(sugs.slice(0, 5));
      } catch {}
    }, 200);

    const searchTimer = setTimeout(async () => {
      if (trimmed.length >= 2) {
        setLoading(true);
        try {
          const res = await api.searchMusic(trimmed);
          setResults(res);
          saveSearchTerm(trimmed);
        } catch (e) {
          console.error('Search failed:', e);
        } finally {
          setLoading(false);
        }
      }
    }, 450);

    return () => {
      clearTimeout(sugTimer);
      clearTimeout(searchTimer);
    };
  }, [query, saveSearchTerm]);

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

  return (
    <div
      className={`h-full flex flex-col bg-dark-surface text-dark-on-surface overflow-y-auto no-scrollbar ${
        isMobile
          ? 'px-4 pt-[calc(14px+var(--sat,0px))] pb-[calc(168px+var(--sab,0px))]'
          : 'px-10 py-9 pb-32'
      }`}
    >
      {/* Header & Search Bar */}
      <div className="max-w-2xl mb-5 md:mb-7 relative">
        <h1 className="font-display text-xl md:text-2xl font-bold text-dark-on-surface tracking-tight mb-3">
          Поиск
        </h1>

        <div className="relative">
          <SearchIcon
            size={16}
            className="text-dark-on-surface-variant absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
          />
          <input
            type="text"
            placeholder="Треки, артисты, альбомы..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            className="w-full bg-dark-surface-container border border-dark-outline-variant rounded-2xl text-dark-on-surface text-[16px] md:text-sm py-3 pl-10 pr-10 placeholder:text-dark-on-surface-variant/60 focus:border-accent focus:outline-none transition-colors"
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
                setQuery('');
                setResults(null);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-dark-on-surface-variant hover:text-dark-on-surface p-1 cursor-pointer"
            >
              <X size={15} />
            </button>
          )}

          {/* Autocomplete suggestions */}
          {suggestions.length > 0 && !results && (
            <div className="absolute top-full inset-x-0 mt-1.5 bg-dark-surface-container-highest border border-dark-outline-variant rounded-xl overflow-hidden z-30 shadow-2xl">
              {suggestions.map((sug, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setQuery(sug);
                    executeSearch(sug);
                  }}
                  className={`w-full px-4 py-2.5 text-left text-sm text-dark-on-surface hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer transition-colors ${
                    i < suggestions.length - 1 ? 'border-b border-dark-outline-variant/60' : ''
                  }`}
                >
                  <SearchIcon size={13} className="text-dark-on-surface-variant shrink-0" />
                  <span className="truncate">{sug}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Empty State: Recent Searches */}
      {!query.trim() && !loading && !results && (
        <div className="max-w-2xl">
          {recentSearches.length > 0 ? (
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="inline-flex items-center gap-1.5 font-label text-xs uppercase tracking-wider text-dark-on-surface-variant font-semibold">
                  <Clock size={13} />
                  Недавние запросы
                </span>
                <button
                  type="button"
                  onClick={clearAllRecent}
                  className="inline-flex items-center gap-1 text-xs text-dark-on-surface-variant hover:text-accent transition-colors cursor-pointer"
                >
                  <Trash2 size={12} />
                  <span>Очистить</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((term) => (
                  <div
                    key={term}
                    className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 rounded-full bg-dark-surface-container border border-dark-outline-variant/80 hover:border-accent/40 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setQuery(term);
                        executeSearch(term);
                      }}
                      className="text-xs font-medium text-dark-on-surface cursor-pointer"
                    >
                      {term}
                    </button>
                    <button
                      type="button"
                      aria-label={`Удалить ${term}`}
                      onClick={() => removeRecentItem(term)}
                      className="p-0.5 rounded-full text-dark-on-surface-variant hover:text-dark-on-surface cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-12 text-center rounded-2xl bg-dark-surface-container/40 border border-dark-outline-variant/50 text-sm text-dark-on-surface-variant">
              Введите название трека, имя исполнителя или альбома
            </div>
          )}
        </div>
      )}

      {/* Loading state */}
      {loading && (
        <div className="flex flex-col items-center justify-center h-48 gap-3 text-dark-on-surface-variant">
          <Loader2 size={24} className="animate-spin text-accent" />
          <span className="text-xs font-mono">Поиск музыки...</span>
        </div>
      )}

      {/* Search results view */}
      {!loading && results && (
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
              const isActive = activeTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-accent border-accent text-white shadow-sm'
                      : 'bg-dark-surface-container border-dark-outline-variant text-dark-on-surface-variant hover:text-dark-on-surface'
                  }`}
                >
                  {labels[tab]}
                </button>
              );
            })}
          </div>

          {/* Artists Section */}
          {(activeTab === 'all' || activeTab === 'artists') && results.artists.length > 0 && (
            <section>
              <h2 className="font-label text-xs font-bold text-dark-on-surface-variant uppercase tracking-wider mb-3">
                Исполнители
              </h2>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
                {results.artists.slice(0, activeTab === 'all' ? 6 : 24).map((artist) => (
                  <button
                    key={artist.id}
                    type="button"
                    onClick={() => openArtist(artist.id, artist.name)}
                    className="group bg-dark-surface-container border border-dark-outline-variant/60 hover:bg-dark-surface-container-high hover:border-accent/40 rounded-2xl p-3 flex flex-col items-center text-center transition-all cursor-pointer"
                  >
                    <div className="w-16 h-16 md:w-20 md:h-20 rounded-full overflow-hidden bg-dark-surface-container-highest mb-2.5 border border-white/10 flex items-center justify-center">
                      {artist.cover_uri ? (
                        <img
                          src={formatCoverUrl(artist.cover_uri, '200x200')}
                          alt={artist.name}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <User size={26} className="text-dark-on-surface-variant" />
                      )}
                    </div>
                    <div className="text-xs font-semibold text-dark-on-surface truncate w-full">
                      {artist.name}
                    </div>
                    <div className="text-[11px] text-dark-on-surface-variant truncate w-full mt-0.5 capitalize">
                      {artist.genres.slice(0, 1).join(', ') || 'Артист'}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Tracks Section */}
          {(activeTab === 'all' || activeTab === 'tracks') && results.tracks.length > 0 && (
            <section>
              <h2 className="font-label text-xs font-bold text-dark-on-surface-variant uppercase tracking-wider mb-3">
                Треки
              </h2>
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
              <h2 className="font-label text-xs font-bold text-dark-on-surface-variant uppercase tracking-wider mb-3">
                Альбомы
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 md:gap-4">
                {results.albums.slice(0, activeTab === 'all' ? 10 : 24).map((album) => (
                  <button
                    key={album.id}
                    type="button"
                    onClick={() => openAlbum(album.id, album.title)}
                    className="group text-left bg-dark-surface-container border border-dark-outline-variant/60 hover:bg-dark-surface-container-high hover:border-accent/40 rounded-2xl p-2.5 md:p-3 transition-all cursor-pointer"
                  >
                    <div className="w-full aspect-square rounded-xl overflow-hidden bg-dark-surface-container-highest mb-2.5 border border-white/5 flex items-center justify-center">
                      {album.cover_uri ? (
                        <img
                          src={formatCoverUrl(album.cover_uri, '300x300')}
                          alt={album.title}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <Disc size={28} className="text-dark-on-surface-variant" />
                      )}
                    </div>
                    <div className="text-[13px] font-semibold text-dark-on-surface truncate">
                      {album.title}
                    </div>
                    <div className="text-[11px] text-dark-on-surface-variant truncate mt-0.5">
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
  );
}
