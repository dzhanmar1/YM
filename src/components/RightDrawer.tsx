import React, { useEffect, useRef, useState } from 'react';
import { X, Mic2, ListMusic, Trash2, GripVertical, Clock, Play } from 'lucide-react';
import { useWindowStore } from '../store/windowStore';
import { usePlayerStore } from '../store/playerStore';
import { useLyricsStore } from '../store/lyricsStore';
import { formatCoverUrl } from '../types';

export function RightDrawer() {
  const sideDrawer = useWindowStore((s) => s.sideDrawer);
  const setSideDrawer = useWindowStore((s) => s.setSideDrawer);

  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const history = usePlayerStore((s) => s.history);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const moveQueueItem = usePlayerStore((s) => s.moveQueueItem);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const seek = usePlayerStore((s) => s.seek);
  const clearHistory = usePlayerStore((s) => s.clearHistory);

  const lyrics = useLyricsStore((s) => s.lyrics);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);

  const activeLineRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Drag and drop state for queue
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  // Auto-scroll lyrics to active line
  useEffect(() => {
    if (sideDrawer === 'lyrics' && activeLineRef.current && containerRef.current) {
      activeLineRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeLineIndex, sideDrawer]);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sideDrawer) {
        setSideDrawer(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [sideDrawer, setSideDrawer]);

  if (!sideDrawer) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 52,
        bottom: 78,
        right: 0,
        width: 410,
        maxWidth: '90vw',
        backgroundColor: '#181B24',
        borderLeft: '1px solid rgba(45, 48, 58, 0.9)',
        boxShadow: '-12px 0 32px rgba(0, 0, 0, 0.65)',
        zIndex: 45,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        animation: 'slideInRight 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      {/* Header */}
      <div
        style={{
          height: 52,
          padding: '0 14px',
          borderBottom: '1px solid rgba(45, 48, 58, 0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0,
        }}
      >
        {/* Tab switchers */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            backgroundColor: '#10131C',
            border: '1px solid rgba(45, 48, 58, 0.7)',
            borderRadius: 9,
            padding: 3,
            gap: 2,
          }}
        >
          <button
            onClick={() => setSideDrawer('lyrics')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              padding: '5px 11px',
              borderRadius: 6,
              border: 'none',
              backgroundColor: sideDrawer === 'lyrics' ? '#FF3B5C' : 'transparent',
              color: sideDrawer === 'lyrics' ? '#ffffff' : '#9EA3B8',
              fontSize: 12,
              fontWeight: sideDrawer === 'lyrics' ? 700 : 500,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            <Mic2 size={13} />
            <span>Текст</span>
          </button>

          <button
            onClick={() => setSideDrawer('queue')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              padding: '5px 11px',
              borderRadius: 6,
              border: 'none',
              backgroundColor: sideDrawer === 'queue' ? '#FF3B5C' : 'transparent',
              color: sideDrawer === 'queue' ? '#ffffff' : '#9EA3B8',
              fontSize: 12,
              fontWeight: sideDrawer === 'queue' ? 700 : 500,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            <ListMusic size={13} />
            <span>Очередь</span>
            {queue.length > 0 && <span style={{ opacity: 0.75, fontSize: 11 }}>({queue.length})</span>}
          </button>

          <button
            onClick={() => setSideDrawer('history')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              padding: '5px 11px',
              borderRadius: 6,
              border: 'none',
              backgroundColor: sideDrawer === 'history' ? '#FF3B5C' : 'transparent',
              color: sideDrawer === 'history' ? '#ffffff' : '#9EA3B8',
              fontSize: 12,
              fontWeight: sideDrawer === 'history' ? 700 : 500,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            <Clock size={13} />
            <span>История</span>
          </button>
        </div>

        {/* Close Button */}
        <button
          onClick={() => setSideDrawer(null)}
          style={{
            width: 32,
            height: 32,
            borderRadius: 6,
            border: 'none',
            backgroundColor: 'transparent',
            color: '#888888',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
            e.currentTarget.style.color = '#ffffff';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent';
            e.currentTarget.style.color = '#888888';
          }}
          title="Закрыть панель (Esc)"
        >
          <X size={16} />
        </button>
      </div>

      {/* Body: Lyrics */}
      {sideDrawer === 'lyrics' && (
        <div
          ref={containerRef}
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '24px 24px 60px',
            position: 'relative',
          }}
        >
          {lyrics && lyrics.lines && lyrics.lines.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              {lyrics.lines.map((line, idx) => {
                const isActive = idx === activeLineIndex;
                const isPast = idx < activeLineIndex;
                return (
                  <div
                    key={idx}
                    ref={isActive ? activeLineRef : null}
                    onClick={() => {
                      if (line.time_ms !== undefined) seek(line.time_ms / 1000);
                    }}
                    style={{
                      cursor: 'pointer',
                      fontSize: isActive ? 18 : 15,
                      fontWeight: isActive ? 800 : 500,
                      color: isActive ? '#ffffff' : isPast ? '#777777' : '#444444',
                      lineHeight: 1.4,
                      transition: 'all 0.15s cubic-bezier(0.16, 1, 0.3, 1)',
                      padding: '6px 10px',
                      borderRadius: 8,
                      backgroundColor: isActive ? 'rgba(255, 59, 92, 0.18)' : 'transparent',
                    }}
                    onMouseEnter={(e) => {
                      if (!isActive) e.currentTarget.style.color = '#ffffff';
                    }}
                    onMouseLeave={(e) => {
                      if (!isActive) e.currentTarget.style.color = isPast ? '#777777' : '#444444';
                    }}
                  >
                    {line.text}
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '80px 20px', color: '#666666' }}>
              <div style={{ width: 48, height: 48, borderRadius: '50%', backgroundColor: 'rgba(255, 255, 255, 0.05)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
                <Mic2 size={22} color="#666666" />
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#ffffff', marginBottom: 6 }}>
                Текст не найден
              </div>
              <p style={{ fontSize: 13, color: '#888888', maxWidth: 280, margin: '0 auto' }}>
                Для текущего трека синхронизированный текст песни пока отсутствует в базе.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Body: Queue */}
      {sideDrawer === 'queue' && (
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px 16px 60px',
            position: 'relative',
          }}
        >
          {queue.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '80px 20px', color: '#666666' }}>
              <div style={{ width: 48, height: 48, borderRadius: '50%', backgroundColor: 'rgba(255, 255, 255, 0.05)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
                <ListMusic size={22} color="#666666" />
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#ffffff', marginBottom: 6 }}>
                Очередь воспроизведения пуста
              </div>
              <p style={{ fontSize: 13, color: '#888888', maxWidth: 280, margin: '0 auto' }}>
                Включите любой трек или плейлист, и они добавятся в очередь.
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {queue.map((track, idx) => {
                const isCurrent = idx === queueIndex;
                const isDragging = draggedIdx === idx;
                const isDragTarget = dragOverIdx === idx && draggedIdx !== idx;

                return (
                  <div
                    key={`${track.id}-${idx}`}
                    draggable
                    onDragStart={(e) => {
                      setDraggedIdx(idx);
                      e.dataTransfer.setData('text/plain', String(idx));
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverIdx !== idx) setDragOverIdx(idx);
                    }}
                    onDragLeave={() => {
                      if (dragOverIdx === idx) setDragOverIdx(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const sourceIndex = draggedIdx !== null ? draggedIdx : Number(e.dataTransfer.getData('text/plain'));
                      if (!isNaN(sourceIndex) && sourceIndex !== idx) {
                        moveQueueItem(sourceIndex, idx);
                      }
                      setDraggedIdx(null);
                      setDragOverIdx(null);
                    }}
                    onDragEnd={() => {
                      setDraggedIdx(null);
                      setDragOverIdx(null);
                    }}
                    onClick={() => playTrack(track, queue, idx)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 10px',
                      borderRadius: 8,
                      backgroundColor: isCurrent
                        ? 'rgba(255, 59, 92, 0.15)'
                        : isDragTarget
                        ? 'rgba(255, 255, 255, 0.08)'
                        : 'transparent',
                      borderLeft: isCurrent ? '3px solid #FF3B5C' : '3px solid transparent',
                      borderTop: isDragTarget ? '2px solid #ffffff' : 'none',
                      opacity: isDragging ? 0.3 : 1,
                      cursor: 'pointer',
                      transition: 'all 0.12s ease',
                    }}
                    onMouseEnter={(e) => {
                      if (!isCurrent) e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.04)';
                    }}
                    onMouseLeave={(e) => {
                      if (!isCurrent) e.currentTarget.style.backgroundColor = 'transparent';
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                      <span
                        style={{ color: '#555555', cursor: 'grab', display: 'flex', alignItems: 'center' }}
                        title="Перетащить"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <GripVertical size={13} />
                      </span>

                      <span style={{ fontSize: 11, color: isCurrent ? '#FF3B5C' : '#6D7286', fontWeight: 800, width: 20 }}>
                        {idx + 1}
                      </span>

                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: isCurrent ? 700 : 500,
                            color: isCurrent ? '#ffffff' : '#dddddd',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {track.title}
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: '#888888',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {track.artists.join(', ')}
                        </div>
                      </div>
                    </div>

                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => removeFromQueue(idx)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: '#666666',
                          cursor: 'pointer',
                          padding: 4,
                          display: 'flex',
                          alignItems: 'center',
                          borderRadius: 4,
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.color = '#ff4444')}
                        onMouseLeave={(e) => (e.currentTarget.style.color = '#666666')}
                        title="Удалить из очереди"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Body: History */}
      {sideDrawer === 'history' && (
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px 16px 60px',
            position: 'relative',
          }}
        >
          {history.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '80px 20px', color: '#9EA3B8' }}>
              <div style={{ width: 48, height: 48, borderRadius: '50%', backgroundColor: 'rgba(255, 255, 255, 0.05)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
                <Clock size={22} color="#9EA3B8" />
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#E0E2EF', marginBottom: 6 }}>
                История пуста
              </div>
              <p style={{ fontSize: 13, color: '#9EA3B8', maxWidth: 280, margin: '0 auto' }}>
                Прослушанные треки будут появляться здесь автоматически.
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, padding: '0 4px' }}>
                <span style={{ fontSize: 11, color: '#9EA3B8', fontFamily: 'var(--font-mono)' }}>
                  {history.length} треков
                </span>
                <button
                  type="button"
                  onClick={clearHistory}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#9EA3B8',
                    fontSize: 11,
                    cursor: 'pointer',
                  }}
                >
                  Очистить
                </button>
              </div>
              {history.map((track, idx) => (
                <div
                  key={`${track.id}-${idx}`}
                  onClick={() => playTrack(track, history, idx, false, 'История')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '8px 10px',
                    borderRadius: 8,
                    cursor: 'pointer',
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.04)')}
                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    {track.cover_uri ? (
                      <img
                        src={formatCoverUrl(track.cover_uri, '100x100')}
                        alt=""
                        style={{ width: 34, height: 34, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                      />
                    ) : (
                      <div style={{ width: 34, height: 34, borderRadius: 6, backgroundColor: '#272A33', flexShrink: 0 }} />
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: '#E0E2EF', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {track.title}
                      </div>
                      <div style={{ fontSize: 11, color: '#9EA3B8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {track.artists.join(', ')}
                      </div>
                    </div>
                  </div>
                  <Play size={13} color="#FF3B5C" style={{ flexShrink: 0 }} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
