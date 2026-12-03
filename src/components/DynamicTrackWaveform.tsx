import React, { useRef, useMemo, useEffect, useState, useCallback } from 'react';
import { audioVisualizer } from '../utils/audioVisualizer';

interface DynamicTrackWaveformProps {
  trackId: string;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  onSeek: (targetTime: number) => void;
}

// Generate unique deterministic bar heights from track ID
function generateTrackWaveform(trackId: string, count = 30): number[] {
  let hash = 0;
  for (let i = 0; i < trackId.length; i++) {
    hash = (hash << 5) - hash + trackId.charCodeAt(i);
    hash |= 0;
  }

  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    // Deterministic pseudo-random based on sine and hash
    const val = Math.sin(hash + i * 1.35) * 0.5 + 0.5;
    // Map to heights between 8px and 28px with realistic musical envelope
    const envelope = Math.sin((i / (count - 1)) * Math.PI) * 0.4 + 0.6;
    const height = Math.round(8 + val * 18 * envelope);
    bars.push(Math.max(6, Math.min(28, height)));
  }
  return bars;
}

export function DynamicTrackWaveform({
  trackId,
  currentTime,
  duration,
  isPlaying,
  onSeek,
}: DynamicTrackWaveformProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const barRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);

  const baseHeights = useMemo(() => generateTrackWaveform(trackId || 'default', 32), [trackId]);

  // Direct DOM animation loop (~24fps) without React state updates; pauses when hidden or off-screen
  useEffect(() => {
    const resetBars = () => {
      for (let i = 0; i < baseHeights.length; i++) {
        const el = barRefs.current[i];
        if (el) el.style.height = `${baseHeights[i]}px`;
      }
    };

    if (!isPlaying) {
      resetBars();
      return;
    }

    let animId: number | null = null;
    let isInViewport = true;
    let lastTick = 0;

    const stopLoop = () => {
      if (animId !== null) {
        cancelAnimationFrame(animId);
        animId = null;
      }
    };

    const update = (now: number) => {
      if (document.visibilityState === 'hidden' || !isInViewport) {
        animId = null;
        return;
      }

      if (now - lastTick >= 42) {
        lastTick = now;
        const data = audioVisualizer.isReady() ? audioVisualizer.getFrequencyData() : null;
        if (data && data.length > 0) {
          const step = Math.max(1, Math.floor(data.length / baseHeights.length));
          for (let i = 0; i < baseHeights.length; i++) {
            const amp = (data[i * step] || 0) / 255;
            const el = barRefs.current[i];
            if (el) {
              el.style.height = `${Math.max(6, Math.min(32, baseHeights[i] + amp * 12))}px`;
            }
          }
        } else {
          // Gentle procedural fallback when Web Audio is bypassed (e.g. iOS native mode)
          const t = now * 0.0055;
          for (let i = 0; i < baseHeights.length; i++) {
            const amp = Math.sin(t + i * 0.45) * 0.25 + 0.25;
            const el = barRefs.current[i];
            if (el) {
              el.style.height = `${Math.max(6, Math.min(32, baseHeights[i] + amp * 10))}px`;
            }
          }
        }
      }

      animId = requestAnimationFrame(update);
    };

    const startLoop = () => {
      if (animId === null && document.visibilityState === 'visible' && isInViewport) {
        animId = requestAnimationFrame(update);
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopLoop();
      } else {
        startLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    let observer: IntersectionObserver | null = null;
    if (containerRef.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          isInViewport = entries[0]?.isIntersecting ?? true;
          if (!isInViewport) stopLoop();
          else startLoop();
        },
        { threshold: 0.05 }
      );
      observer.observe(containerRef.current);
    }

    startLoop();
    return () => {
      stopLoop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      observer?.disconnect();
    };
  }, [isPlaying, baseHeights]);

  const currentRatio = duration > 0 ? currentTime / duration : 0;
  const activeRatio = isDragging && dragRatio !== null ? dragRatio : currentRatio;

  const calculateRatioFromClientX = useCallback((clientX: number) => {
    if (!containerRef.current) return 0;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
    const ratio = calculateRatioFromClientX(e.clientX);
    setDragRatio(ratio);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    const ratio = calculateRatioFromClientX(e.clientX);
    setDragRatio(ratio);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    setIsDragging(false);
    const finalRatio = calculateRatioFromClientX(e.clientX);
    setDragRatio(null);
    onSeek(finalRatio * (duration || 1));
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="w-full flex items-center justify-between gap-1 h-9 py-1 px-1 cursor-pointer select-none touch-none group"
      aria-label="Интерактивная волна трека"
    >
      {baseHeights.map((baseH, idx) => {
        const barRatio = idx / (baseHeights.length - 1);
        const isPassed = activeRatio >= barRatio;

        return (
          <div
            key={idx}
            className="flex-1 flex items-center justify-center h-full min-w-[2px]"
          >
            <div
              ref={(el) => {
                barRefs.current[idx] = el;
              }}
              className={`w-full max-w-[4px] rounded-full transition-[background-color,transform] duration-75 ${
                isPassed
                  ? 'bg-accent shadow-[0_0_8px_rgba(255,59,92,0.6)]'
                  : 'bg-dark-surface-container-highest group-hover:bg-dark-outline'
              }`}
              style={{
                height: `${baseH}px`,
                transform: isPassed ? 'scaleY(1)' : 'scaleY(0.95)',
              }}
            />
          </div>
        );
      })}
    </div>
  );
}
export default DynamicTrackWaveform;
