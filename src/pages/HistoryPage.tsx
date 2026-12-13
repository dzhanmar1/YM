import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Play, Trash2, Cloud, Laptop } from 'lucide-react';
import * as api from '../api';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { TrackItemRow } from '../components/TrackItemRow';
import { TrackListSkeleton } from '../components/Skeletons';
import { cachedFetch, getCached } from '../utils/pageCache';
import type { TrackItem } from '../types';
import { triggerHaptic } from '../utils/haptics';

const YANDEX_HISTORY_CACHE_KEY = 'history:yandex';

export function HistoryPage() {
  const goBack = useNavigationStore((s) => s.goBack);
  const localHistory = usePlayerStore((s) => s.history);
  const clearHistory = usePlayerStore((s) => s.clearHistory);
  const setQueue = usePlayerStore((s) => s.setQueue);

  const initialServerTracks = getCached<TrackItem[]>(YANDEX_HISTORY_CACHE_KEY);
  const [serverTracks, setServerTracks] = useState<TrackItem[]>(initialServerTracks || []);
  const [loadingServer, setLoadingServer] = useState(!initialServerTracks);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'local' | 'yandex'>('all');

  useEffect(() => {
    let cancelled = false;
    const cached = getCached<TrackItem[]>(YANDEX_HISTORY_CACHE_KEY);
    if (cached) {
      setServerTracks(cached);
      setLoadingServer(false);
    }

    const fetchYandexHistoryTracks = async (): Promise<TrackItem[]> => {
      const fn = (api as unknown as {
        getYandexHistory?: () => Promise<Array<{ track?: TrackItem } | TrackItem>>;
      }).getYandexHistory;
      if (typeof fn !== 'function') return [];
      const items = await fn();
      if (!Array.isArray(items)) return [];
      const tracks: TrackItem[] = [];
      for (const item of items) {
        if (item && 'track' in item && item.track?.id) {
          tracks.push(item.track);
        } else if (item && 'id' in item && (item as TrackItem).id) {
          tracks.push(item as TrackItem);
        }
      }
      return tracks;
    };

    cachedFetch<TrackItem[]>(YANDEX_HISTORY_CACHE_KEY, fetchYandexHistoryTracks, {
      ttlMs: 2 * 60 * 1000,
      staleMs: 15 * 60 * 1000,
      onRevalidate: (fresh) => {
        if (!cancelled) setServerTracks(fresh || []);
      },
    })
      .then((res) => {
        if (!cancelled) setServerTracks(res || []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingServer(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const mergedTracks = useMemo(() => {
    const seen = new Set<string>();
    const out: TrackItem[] = [];
    for (const t of localHistory) {
      if (t?.id && !seen.has(t.id)) {
        seen.add(t.id);
        out.push(t);
      }
    }
    for (const t of serverTracks) {
      if (t?.id && !seen.has(t.id)) {
        seen.add(t.id);
        out.push(t);
      }
    }
    return out;
  }, [localHistory, serverTracks]);

  const displayedTracks = useMemo(() => {
    if (sourceFilter === 'local') return localHistory;
    if (sourceFilter === 'yandex') return serverTracks;
    return mergedTracks;
  }, [sourceFilter, localHistory, serverTracks, mergedTracks]);

  return (
    <div className="min-h-full bg-dark-surface text-dark-on-surface px-4 md:px-8 pt-[calc(14px+var(--sat,0px))] pb-[calc(168px+var(--sab,0px))] md:pb-28">
      <div className="ym-page-container">
        <div className="flex items-center justify-between gap-3 mb-5">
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

          {localHistory.length > 0 && (
            <button
              type="button"
              onClick={clearHistory}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.06] border border-white/[0.09] text-xs font-medium text-muted hover:text-accent hover:border-accent/40 spring-press cursor-pointer"
            >
              <Trash2 size={14} />
              <span>Очистить локальную</span>
            </button>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
          <div>
            <h1 className="font-display text-2xl md:text-3xl font-extrabold tracking-tight text-white">
              История прослушивания
            </h1>
            <p className="text-xs text-muted font-mono mt-1">
              {displayedTracks.length} треков
            </p>
          </div>

          {displayedTracks.length > 0 && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setQueue(displayedTracks, 0, 'История');
              }}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-white font-semibold text-sm shadow-lg shadow-accent/25 spring-press cursor-pointer self-start sm:self-auto"
            >
              <Play size={16} fill="currentColor" />
              <span>Включить всё</span>
            </button>
          )}
        </div>

        {/* Source filter tabs when Yandex server history is available */}
        {serverTracks.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-5">
            {(
              [
                { id: 'all', label: `Все (${mergedTracks.length})` },
                { id: 'local', label: `Это устройство (${localHistory.length})`, icon: Laptop },
                { id: 'yandex', label: `Яндекс Музыка (${serverTracks.length})`, icon: Cloud },
              ] as const
            ).map((tab) => {
              const isSelected = sourceFilter === tab.id;
              const Icon = 'icon' in tab ? tab.icon : null;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setSourceFilter(tab.id);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold border spring-press cursor-pointer ${
                    isSelected
                      ? 'bg-accent border-accent text-white shadow-sm'
                      : 'bg-white/[0.04] border-white/[0.08] text-muted hover:text-white'
                  }`}
                >
                  {Icon && <Icon size={12} />}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {loadingServer && displayedTracks.length === 0 ? (
          <TrackListSkeleton count={8} />
        ) : displayedTracks.length === 0 ? (
          <div className="py-16 text-center rounded-2xl glass-surface text-sm text-muted">
            История пока пуста — включите любой трек или «Моя волна»
          </div>
        ) : (
          <div className="space-y-0.5">
            {displayedTracks.map((track, idx) => (
              <TrackItemRow
                key={`${track.id}-${idx}`}
                track={track}
                index={idx}
                tracks={displayedTracks}
                playbackSource="История"
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
