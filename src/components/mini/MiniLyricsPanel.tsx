import { useRef, useEffect } from 'react';
import { Mic2 } from 'lucide-react';

interface LyricsData {
  lines: Array<{ time_ms: number; text: string }>;
}

interface MiniLyricsPanelProps {
  lyrics: LyricsData | null;
  activeLineIndex: number;
  sendAction: (action: string, payload?: unknown) => void;
}

export function MiniLyricsPanel({
  lyrics,
  activeLineIndex,
  sendAction,
}: MiniLyricsPanelProps) {
  const activeLyricRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeLyricRef.current) {
      activeLyricRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeLineIndex]);

  return (
    <div className="mp-drawer">
      <div className="mp-drawer-scroll mp-nodrag">
        {lyrics?.lines && lyrics.lines.length > 0 ? (
          <div className="mp-lyrics-list">
            {lyrics.lines.map((line, idx) => {
              const isActive = idx === activeLineIndex;
              const isPast = activeLineIndex >= 0 && idx < activeLineIndex;
              return (
                <div
                  key={`${line.time_ms}-${idx}`}
                  ref={isActive ? activeLyricRef : null}
                  className={`mp-lyric-line ${isActive ? 'active' : isPast ? 'past' : ''}`}
                  onClick={() => sendAction('seek', line.time_ms / 1000)}
                >
                  {line.text || '♪'}
                </div>
              );
            })}
          </div>
        ) : (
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
              textAlign: 'center',
            }}
          >
            <Mic2 size={24} style={{ opacity: 0.45 }} />
            <span>Текст для этого трека не найден</span>
          </div>
        )}
      </div>
    </div>
  );
}
