import { useEffect, useRef } from 'react';

interface Flake {
  x: number;
  y: number;
  size: number;
  speed: number;
  driftAmp: number;
  driftFreq: number;
  phase: number;
  alpha: number;
}

/**
 * Lightweight atmospheric winter snow overlay.
 * Uses a single 1x CSS-pixel canvas + pre-rendered radial sprite (no shadowBlur)
 * and automatically pauses when the tab/window is hidden.
 */
export function WinterSnowOverlay() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    // Pre-render crisp HiDPI radial snowflake sprite once (24x24px)
    const sprite = document.createElement('canvas');
    sprite.width = 24;
    sprite.height = 24;
    const sCtx = sprite.getContext('2d');
    if (sCtx) {
      const grad = sCtx.createRadialGradient(12, 12, 1.2, 12, 12, 12);
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      grad.addColorStop(0.42, 'rgba(235, 245, 255, 0.72)');
      grad.addColorStop(1, 'rgba(225, 238, 255, 0)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, 24, 24);
    }

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const isMobile = width < 768;
    const count = isMobile ? 22 : 38;

    const createFlake = (randomY: boolean): Flake => ({
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -8 - Math.random() * 20,
      size: 1.8 + Math.random() * 2.4,
      speed: 12 + Math.random() * 16,
      driftAmp: 6 + Math.random() * 10,
      driftFreq: 0.28 + Math.random() * 0.36,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.24 + Math.random() * 0.44,
    });

    const flakes: Flake[] = [];
    const syncSize = () => {
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pw = Math.round(width * dpr);
      const ph = Math.round(height * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (flakes.length === 0) {
        for (let i = 0; i < count; i++) {
          flakes.push(createFlake(true));
        }
      }
    };
    syncSize();
    window.addEventListener('resize', syncSize);

    let rafId = 0;
    let lastTime = performance.now();

    const draw = (now: number) => {
      if (document.visibilityState === 'hidden') {
        rafId = 0;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
      const t = now * 0.001;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.speed * dt;
        const wx = f.x + Math.sin(t * f.driftFreq + f.phase) * f.driftAmp;

        if (f.y > height + 12) {
          f.y = -10;
          f.x = Math.random() * width;
        }

        ctx.globalAlpha = f.alpha;
        const half = f.size * 0.5;
        ctx.drawImage(sprite, wx - half, f.y - half, f.size, f.size);
      }
      ctx.globalAlpha = 1;

      rafId = requestAnimationFrame(draw);
    };

    const start = () => {
      if (rafId === 0 && document.visibilityState !== 'hidden') {
        lastTime = performance.now();
        rafId = requestAnimationFrame(draw);
      }
    };

    const stop = () => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onVis = () => {
      if (document.visibilityState === 'hidden') stop();
      else start();
    };
    document.addEventListener('visibilitychange', onVis);
    start();

    return () => {
      stop();
      window.removeEventListener('resize', syncSize);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 w-full h-full pointer-events-none z-[45]"
    />
  );
}

export default WinterSnowOverlay;
