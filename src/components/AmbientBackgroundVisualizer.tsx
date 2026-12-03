import React, { useEffect, useRef } from 'react';
import { audioVisualizer } from '../utils/audioVisualizer';
import { usePlayerStore } from '../store/playerStore';

interface AmbientBackgroundVisualizerProps {
  coverUrl?: string | null;
  accentColor?: string; // defaults to #FF3B5C (Aura v2 accent)
  opacity?: number;
  className?: string;
  style?: React.CSSProperties;
}

export function AmbientBackgroundVisualizer({
  coverUrl,
  accentColor = '#FF3B5C',
  opacity = 0.55,
  className = '',
  style,
}: AmbientBackgroundVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  // Smooth energy interpolation state
  const smoothBassRef = useRef(0);
  const smoothMidRef = useRef(0);
  const smoothTrebleRef = useRef(0);
  const phaseRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId: number | null = null;
    let lastTick = 0;

    const handleResize = () => {
      // Use lower resolution for canvas to maximize performance with CSS blur
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(120, Math.floor(rect.width / 4));
      const h = Math.max(90, Math.floor(rect.height / 4));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    handleResize();
    window.addEventListener('resize', handleResize);

    const stopLoop = () => {
      if (animId !== null) {
        cancelAnimationFrame(animId);
        animId = null;
      }
    };

    const render = (now: number) => {
      if (document.visibilityState === 'hidden') {
        animId = null;
        return;
      }

      // Throttle canvas fluid updates to ~30fps to reduce mobile GPU pressure
      if (now - lastTick < 32 && lastTick !== 0) {
        animId = requestAnimationFrame(render);
        return;
      }
      lastTick = now;

      const w = canvas.width;
      const h = canvas.height;

      let targetBass = 0;
      let targetMid = 0;
      let targetTreble = 0;

      if (isPlaying) {
        if (audioVisualizer.isReady()) {
          const energy = audioVisualizer.getEnergy(true);
          targetBass = energy.bass;
          targetMid = energy.mid;
          targetTreble = energy.treble;
        } else {
          // Gentle procedural breathing on iOS when Web Audio is bypassed
          const tSynth = now * 0.0018;
          targetBass = 0.24 + Math.sin(tSynth) * 0.1;
          targetMid = 0.2 + Math.cos(tSynth * 0.8) * 0.08;
          targetTreble = 0.15 + Math.sin(tSynth * 1.3) * 0.06;
        }
      }

      // Exponential moving average for liquid-smooth transitions
      smoothBassRef.current += (targetBass - smoothBassRef.current) * 0.12;
      smoothMidRef.current += (targetMid - smoothMidRef.current) * 0.08;
      smoothTrebleRef.current += (targetTreble - smoothTrebleRef.current) * 0.08;

      phaseRef.current += 0.008 + smoothBassRef.current * 0.02;

      ctx.clearRect(0, 0, w, h);

      // Aura v2 midnight surface background (#10131C)
      ctx.fillStyle = '#10131C';
      ctx.fillRect(0, 0, w, h);

      const bassVal = smoothBassRef.current;
      const midVal = smoothMidRef.current;
      const trebleVal = smoothTrebleRef.current;
      const t = phaseRef.current;

      // Center Blob: Unified Dynamic Accent Pulse
      const accentRgb =
        (typeof document !== 'undefined'
          ? getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim()
          : '') || '255, 59, 92';
      const cx1 = w * 0.38 + Math.cos(t * 1.1) * (w * 0.12);
      const cy1 = h * 0.45 + Math.sin(t * 0.9) * (h * 0.12);
      const r1 = Math.min(w, h) * (0.35 + bassVal * 0.45);

      const grad1 = ctx.createRadialGradient(cx1, cy1, 0, cx1, cy1, Math.max(1, r1));
      grad1.addColorStop(0, `rgba(${accentRgb}, ${0.42 + bassVal * 0.36})`);
      grad1.addColorStop(0.5, `rgba(${accentRgb}, ${0.18 + bassVal * 0.18})`);
      grad1.addColorStop(1, 'rgba(16, 19, 28, 0)');

      ctx.fillStyle = grad1;
      ctx.beginPath();
      ctx.arc(cx1, cy1, r1, 0, Math.PI * 2);
      ctx.fill();

      // Right Blob: Deep Indigo / Violet Aura
      const cx2 = w * 0.65 + Math.sin(t * 0.8) * (w * 0.15);
      const cy2 = h * 0.55 + Math.cos(t * 1.2) * (h * 0.14);
      const r2 = Math.min(w, h) * (0.3 + midVal * 0.35);

      const grad2 = ctx.createRadialGradient(cx2, cy2, 0, cx2, cy2, Math.max(1, r2));
      grad2.addColorStop(0, `rgba(120, 41, 201, ${0.34 + midVal * 0.28})`);
      grad2.addColorStop(0.6, `rgba(56, 30, 128, ${0.18 + midVal * 0.14})`);
      grad2.addColorStop(1, 'rgba(16, 19, 28, 0)');

      ctx.fillStyle = grad2;
      ctx.beginPath();
      ctx.arc(cx2, cy2, r2, 0, Math.PI * 2);
      ctx.fill();

      // Top Shimmer Blob: Coral / Rose highlight
      const cx3 = w * 0.5 + Math.cos(t * 0.6) * (w * 0.18);
      const cy3 = h * 0.3 + Math.sin(t * 0.7) * (h * 0.1);
      const r3 = Math.min(w, h) * (0.25 + trebleVal * 0.3);

      const grad3 = ctx.createRadialGradient(cx3, cy3, 0, cx3, cy3, Math.max(1, r3));
      grad3.addColorStop(0, `rgba(255, 102, 128, ${0.22 + trebleVal * 0.3})`);
      grad3.addColorStop(0.7, 'rgba(24, 27, 36, 0.08)');
      grad3.addColorStop(1, 'rgba(16, 19, 28, 0)');

      ctx.fillStyle = grad3;
      ctx.beginPath();
      ctx.arc(cx3, cy3, r3, 0, Math.PI * 2);
      ctx.fill();

      // Only schedule next frame if playing or still fading to silence
      if (isPlaying || bassVal > 0.005 || midVal > 0.005 || trebleVal > 0.005) {
        animId = requestAnimationFrame(render);
      } else {
        animId = null;
      }
    };

    const startLoop = () => {
      if (animId === null && document.visibilityState === 'visible') {
        animId = requestAnimationFrame(render);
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

    startLoop();

    return () => {
      stopLoop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', handleResize);
    };
  }, [isPlaying, accentColor]);

  return (
    <div
      className={className}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        zIndex: 0,
        ...style,
      }}
    >
      {/* Blurred Album Cover Backdrop */}
      {coverUrl && (
        <div
          style={{
            position: 'absolute',
            inset: -40,
            backgroundImage: `url(${coverUrl})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            filter: 'blur(80px) saturate(1.8) brightness(0.22)',
            opacity: 0.6,
            transform: 'scale(1.15)',
          }}
        />
      )}

      {/* Reactive Fluid Ambient Light Canvas */}
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          filter: 'blur(64px)',
          opacity,
          mixBlendMode: 'screen',
        }}
      />

      {/* Soft Vignette Overlay to maintain contrast for text and controls */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'radial-gradient(ellipse at center, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.75) 100%)',
        }}
      />
    </div>
  );
}
