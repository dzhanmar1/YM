import { ArrowLeft, Play, Trash2 } from 'lucide-react';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { TrackItemRow } from '../components/TrackItemRow';

export function HistoryPage() {
  const goBack = useNavigationStore((s) => s.goBack);
  const history = usePlayerStore((s) => s.history);
  const clearHistory = usePlayerStore((s) => s.clearHistory);
  const setQueue = usePlayerStore((s) => s.setQueue);

  return (
    <div className="min-h-full bg-dark-surface text-dark-on-surface px-4 md:px-8 pt-[calc(14px+var(--sat,0px))] pb-[calc(168px+var(--sab,0px))] md:pb-28">
      <div className="ym-page-container">
        <div className="flex items-center justify-between gap-3 mb-5">
          <button
            type="button"
            onClick={() => goBack()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.06] border border-white/[0.09] text-sm font-medium text-white hover:bg-white/[0.1] spring-press cursor-pointer"
          >
            <ArrowLeft size={16} />
            <span>Назад</span>
          </button>

          {history.length > 0 && (
            <button
              type="button"
              onClick={clearHistory}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.06] border border-white/[0.09] text-xs font-medium text-muted hover:text-accent hover:border-accent/40 spring-press cursor-pointer"
            >
              <Trash2 size={14} />
              <span>Очистить историю</span>
            </button>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
          <div>
            <h1 className="font-display text-2xl md:text-3xl font-extrabold tracking-tight text-white">
              История прослушивания
            </h1>
            <p className="text-xs text-muted font-mono mt-1">
              {history.length} треков
            </p>
          </div>

          {history.length > 0 && (
            <button
              type="button"
              onClick={() => setQueue(history, 0, 'История')}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-white font-semibold text-sm shadow-lg shadow-accent/25 spring-press cursor-pointer self-start sm:self-auto"
            >
              <Play size={16} fill="currentColor" />
              <span>Включить всё</span>
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="py-16 text-center rounded-2xl glass-surface text-sm text-muted">
            История пока пуста — включите любой трек или «Моя волна»
          </div>
        ) : (
          <div className="space-y-0.5">
            {history.map((track, idx) => (
              <TrackItemRow
                key={`${track.id}-${idx}`}
                track={track}
                index={idx}
                tracks={history}
                playbackSource="История"
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
