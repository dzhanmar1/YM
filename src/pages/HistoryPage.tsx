import { ArrowLeft, Clock, Play, Trash2 } from 'lucide-react';
import { usePlayerStore } from '../store/playerStore';
import { useNavigationStore } from '../store/navigationStore';
import { TrackItemRow } from '../components/TrackItemRow';

export function HistoryPage() {
  const goBack = useNavigationStore((s) => s.goBack);
  const history = usePlayerStore((s) => s.history);
  const clearHistory = usePlayerStore((s) => s.clearHistory);
  const setQueue = usePlayerStore((s) => s.setQueue);

  return (
    <div className="min-h-full bg-dark-surface text-dark-on-surface px-4 md:px-8 pt-[calc(14px+var(--sat,0px))] pb-[calc(168px+var(--sab,0px))] md:pb-32">
      <div className="flex items-center justify-between gap-3 mb-6">
        <button
          type="button"
          onClick={() => goBack()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-dark-surface-container border border-dark-outline-variant text-sm font-medium text-dark-on-surface hover:bg-dark-surface-container-high transition-colors cursor-pointer"
        >
          <ArrowLeft size={16} />
          <span>Назад</span>
        </button>

        {history.length > 0 && (
          <button
            type="button"
            onClick={clearHistory}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-dark-surface-container border border-dark-outline-variant text-xs font-medium text-dark-on-surface-variant hover:text-accent hover:border-accent/40 transition-colors cursor-pointer"
          >
            <Trash2 size={14} />
            <span>Очистить историю</span>
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <div className="inline-flex items-center gap-1.5 font-label text-[11px] uppercase tracking-widest text-accent font-semibold mb-1">
            <Clock size={12} />
            <span>Недавнее</span>
          </div>
          <h1 className="font-display text-2xl md:text-3xl font-extrabold tracking-tight">
            История прослушивания
          </h1>
          <p className="text-xs text-dark-on-surface-variant font-mono mt-1">
            {history.length} треков
          </p>
        </div>

        {history.length > 0 && (
          <button
            type="button"
            onClick={() => setQueue(history, 0, 'История')}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-white font-semibold text-sm shadow-lg shadow-accent/25 transition-all cursor-pointer self-start sm:self-auto"
          >
            <Play size={16} fill="currentColor" />
            <span>Включить всё</span>
          </button>
        )}
      </div>

      {history.length === 0 ? (
        <div className="py-16 text-center rounded-2xl bg-dark-surface-container/60 border border-dark-outline-variant/60 text-sm text-dark-on-surface-variant">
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
  );
}
