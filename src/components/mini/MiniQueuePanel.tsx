import React, { useState } from 'react';
import { GripVertical, ChevronUp, ChevronDown, Trash2, ListMusic } from 'lucide-react';

interface TrackSimple {
  id: string;
  title: string;
  artists?: string[];
}

interface MiniQueuePanelProps {
  queue: TrackSimple[];
  queueIndex: number;
  queueOffset?: number;
  isPlaying: boolean;
  sendAction: (action: string, payload?: unknown) => void;
}

export function MiniQueuePanel({
  queue,
  queueIndex,
  queueOffset = 0,
  isPlaying,
  sendAction,
}: MiniQueuePanelProps) {
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIdx(index);
    e.dataTransfer.setData('text/plain', String(index));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverIdx !== index) setDragOverIdx(index);
  };

  const handleDrop = (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    const sourceIndex = draggedIdx !== null ? draggedIdx : Number(e.dataTransfer.getData('text/plain'));
    if (!Number.isNaN(sourceIndex) && sourceIndex !== targetIndex) {
      sendAction('move_queue_item', {
        from: sourceIndex + queueOffset,
        to: targetIndex + queueOffset,
      });
    }
    setDraggedIdx(null);
    setDragOverIdx(null);
  };

  return (
    <div className="mp-drawer">
      <div className="mp-drawer-scroll mp-nodrag">
        {queue.length === 0 ? (
          <div
            style={{
              height: '100%',
              minHeight: 190,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              color: 'var(--text-dim)',
              fontSize: 12,
            }}
          >
            <ListMusic size={24} style={{ opacity: 0.45 }} />
            <span>Очередь воспроизведения пуста</span>
          </div>
        ) : (
          <div className="mp-queue-list">
            {queue.map((t, idx) => {
              const isCurrent = idx === queueIndex;
              const isDragging = draggedIdx === idx;
              const isDragTarget = dragOverIdx === idx && draggedIdx !== idx;
              const globalIdx = idx + queueOffset;

              return (
                <div
                  key={`${t.id}-${globalIdx}`}
                  draggable
                  onDragStart={(e) => handleDragStart(e, idx)}
                  onDragOver={(e) => handleDragOver(e, idx)}
                  onDragLeave={() => dragOverIdx === idx && setDragOverIdx(null)}
                  onDrop={(e) => handleDrop(e, idx)}
                  onDragEnd={() => {
                    setDraggedIdx(null);
                    setDragOverIdx(null);
                  }}
                  className={`mp-queue-item ${isCurrent ? 'active' : ''}`}
                  style={{
                    opacity: isDragging ? 0.35 : 1,
                    borderTop: isDragTarget ? '2px solid var(--dynamic-accent)' : undefined,
                  }}
                  onClick={() => sendAction('play_queue_index', globalIdx)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
                    <span
                      style={{ color: 'var(--text-dim)', cursor: 'grab', display: 'inline-flex', alignItems: 'center' }}
                      title="Перетащить"
                    >
                      <GripVertical size={12} />
                    </span>

                    {isCurrent ? (
                      <div className={`mp-live-eq ${isPlaying ? 'playing' : 'paused'}`}>
                        <div className="mp-live-eq-bar bar-1" />
                        <div className="mp-live-eq-bar bar-2" />
                        <div className="mp-live-eq-bar bar-3" />
                      </div>
                    ) : (
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 10,
                          color: 'var(--text-dim)',
                          width: 22,
                          textAlign: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {String(globalIdx + 1).padStart(2, '0')}
                      </span>
                    )}

                    <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column' }}>
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: isCurrent ? 700 : 600,
                          color: isCurrent ? '#ffffff' : 'var(--text-white)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {t.title}
                      </span>
                      <span
                        style={{
                          fontSize: 10.5,
                          color: 'var(--text-muted)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {t.artists?.join(', ') || 'Исполнитель'}
                      </span>
                    </div>
                  </div>

                  <div
                    style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="mp-icon-btn"
                      disabled={globalIdx === 0}
                      onClick={() => sendAction('move_queue_item', { from: globalIdx, to: globalIdx - 1 })}
                      title="Выше"
                      style={{ opacity: globalIdx === 0 ? 0.25 : 1, width: 20, height: 20 }}
                    >
                      <ChevronUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="mp-icon-btn"
                      disabled={idx === queue.length - 1}
                      onClick={() => sendAction('move_queue_item', { from: globalIdx, to: globalIdx + 1 })}
                      title="Ниже"
                      style={{ opacity: idx === queue.length - 1 ? 0.25 : 1, width: 20, height: 20 }}
                    >
                      <ChevronDown size={12} />
                    </button>
                    <button
                      type="button"
                      className="mp-icon-btn"
                      onClick={() => sendAction('remove_from_queue', globalIdx)}
                      title="Удалить"
                      style={{ width: 20, height: 20 }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
