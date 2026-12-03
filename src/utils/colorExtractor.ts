export interface DynamicPalette {
  accent: string;
  rgb: string;
  glow: string;
}

const DEFAULT_PALETTE: DynamicPalette = {
  accent: '#FF3B5C',
  rgb: '255, 59, 92',
  glow: 'rgba(255, 59, 92, 0.26)',
};

const paletteCache = new Map<string, DynamicPalette>();

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const val = Math.round(l * 255);
    return [val, val, val];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

function clampPaletteColor(r: number, g: number, b: number): DynamicPalette {
  const [h, s, l] = rgbToHsl(r, g, b);
  if (s < 0.14) {
    return DEFAULT_PALETTE;
  }
  const clampedS = Math.min(0.82, Math.max(0.56, s));
  const clampedL = Math.min(0.62, Math.max(0.5, l));
  const [nr, ng, nb] = hslToRgb(h, clampedS, clampedL);
  const rgb = `${nr}, ${ng}, ${nb}`;
  return {
    accent: `rgb(${rgb})`,
    rgb,
    glow: `rgba(${rgb}, 0.25)`,
  };
}

export function extractPaletteFromCover(coverUrl?: string | null): Promise<DynamicPalette> {
  if (!coverUrl || typeof document === 'undefined') {
    return Promise.resolve(DEFAULT_PALETTE);
  }
  const cached = paletteCache.get(coverUrl);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    const finish = (palette: DynamicPalette) => {
      if (paletteCache.size > 160) {
        const oldest = paletteCache.keys().next().value;
        if (oldest) paletteCache.delete(oldest);
      }
      paletteCache.set(coverUrl, palette);
      resolve(palette);
    };

    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return finish(DEFAULT_PALETTE);

        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        let bestR = 255;
        let bestG = 59;
        let bestB = 92;
        let totalWeight = 0;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;

          const [, s, l] = rgbToHsl(r, g, b);
          if (l < 0.14 || l > 0.88) continue;

          // Prefer vivid mid-tone pixels over muddy grays
          const weight = Math.pow(s + 0.05, 2) * (1 - Math.abs(l - 0.5));
          sumR += r * weight;
          sumG += g * weight;
          sumB += b * weight;
          totalWeight += weight;
        }

        if (totalWeight > 0.01) {
          bestR = Math.round(sumR / totalWeight);
          bestG = Math.round(sumG / totalWeight);
          bestB = Math.round(sumB / totalWeight);
          return finish(clampPaletteColor(bestR, bestG, bestB));
        }

        finish(DEFAULT_PALETTE);
      } catch {
        finish(DEFAULT_PALETTE);
      }
    };

    img.onerror = () => finish(DEFAULT_PALETTE);
    img.src = coverUrl;
  });
}

export function applyCssPalette(palette: DynamicPalette): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  root.setProperty('--dynamic-accent', palette.accent);
  root.setProperty('--dynamic-accent-rgb', palette.rgb);
  root.setProperty('--dynamic-glow', palette.glow);
}
