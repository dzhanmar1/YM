export type RGBFloat = [number, number, number];

export interface OrbColorSet {
  c1: RGBFloat;
  c2: RGBFloat;
  c3: RGBFloat;
}

export interface DynamicPalette {
  accent: string;
  rgb: string;
  glow: string;
  normalizedRgb: RGBFloat;
  orbColors: OrbColorSet;
  isAchromatic?: boolean;
}

export const DEFAULT_PALETTE: DynamicPalette = {
  accent: 'rgb(255, 59, 92)',
  rgb: '255, 59, 92',
  glow: 'rgba(255, 59, 92, 0.28)',
  normalizedRgb: [1.0, 59 / 255, 92 / 255],
  orbColors: {
    c1: [1.0, 0.23, 0.36],
    c2: [0.47, 0.16, 0.79],
    c3: [1.0, 0.48, 0.24],
  },
  isAchromatic: false,
};

const PALETTE_CACHE_MAX = 150;
const paletteCache = new Map<string, DynamicPalette>();
const pendingExtractions = new Map<string, Promise<DynamicPalette>>();
let sharedCanvas: HTMLCanvasElement | null = null;
let sharedCanvasCtx: CanvasRenderingContext2D | null = null;
let currentPalette: DynamicPalette = DEFAULT_PALETTE;
const accentListeners = new Set<(palette: DynamicPalette) => void>();

function normalizeCoverCacheKey(coverUrl: string): string {
  // Share LRU cache across different Yandex cover sizes (e.g. 100x100 vs 200x200 vs 600x600)
  return coverUrl.replace(/\/\d+x\d+(?=[?#]|$)/, '/%%');
}

function getFromPaletteLru(key: string): DynamicPalette | undefined {
  const hit = paletteCache.get(key);
  if (!hit) return undefined;
  // Promote to most-recently-used position
  paletteCache.delete(key);
  paletteCache.set(key, hit);
  return hit;
}

function setInPaletteLru(key: string, palette: DynamicPalette): void {
  if (paletteCache.has(key)) {
    paletteCache.delete(key);
  }
  paletteCache.set(key, palette);
  while (paletteCache.size > PALETTE_CACHE_MAX) {
    const oldest = paletteCache.keys().next().value;
    if (!oldest) break;
    paletteCache.delete(oldest);
  }
}

function getSharedExtractionContext(size: number): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!sharedCanvas) {
    sharedCanvas = document.createElement('canvas');
    sharedCanvas.width = size;
    sharedCanvas.height = size;
    sharedCanvasCtx = sharedCanvas.getContext('2d', { willReadFrequently: true });
  }
  return sharedCanvasCtx;
}

export function getCachedPalette(coverUrl?: string | null): DynamicPalette | null {
  if (!coverUrl) return null;
  const hit = getFromPaletteLru(normalizeCoverCacheKey(coverUrl));
  return hit ?? null;
}

export function getCurrentAccentRgb(): RGBFloat {
  return currentPalette.normalizedRgb;
}

export function getCurrentOrbColors(): OrbColorSet {
  return currentPalette.orbColors;
}

export function getCurrentPalette(): DynamicPalette {
  return currentPalette;
}

export function subscribeAccentColor(cb: (palette: DynamicPalette) => void): () => void {
  accentListeners.add(cb);
  return () => {
    accentListeners.delete(cb);
  };
}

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
  const hn = ((h % 1) + 1) % 1;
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
    Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, hn) * 255),
    Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  ];
}

function hslToFloat(h: number, s: number, l: number): RGBFloat {
  const [r, g, b] = hslToRgb(h, s, l);
  return [r / 255, g / 255, b / 255];
}

function circularBucketDist(a: number, b: number, totalBuckets = 12): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, totalBuckets - diff);
}

interface HueBucket {
  index: number;
  weight: number;
  sumR: number;
  sumG: number;
  sumB: number;
}

function buildPaletteFromImageData(data: Uint8ClampedArray): DynamicPalette {
  const BUCKETS = 12;
  const buckets: HueBucket[] = Array.from({ length: BUCKETS }, (_, index) => ({
    index,
    weight: 0,
    sumR: 0,
    sumG: 0,
    sumB: 0,
  }));

  let validPixels = 0;
  let chromaticPixels = 0;
  let brightWhitePixels = 0;
  let sumL = 0;
  let sumS = 0;
  let tintR = 0;
  let tintG = 0;
  let tintB = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a < 180) continue;

    validPixels++;
    const [h, s, l] = rgbToHsl(r, g, b);
    sumL += l;
    sumS += s;
    tintR += r;
    tintG += g;
    tintB += b;

    if (l > 0.76 && s < 0.24) {
      brightWhitePixels++;
    }

    if (s >= 0.16 && l >= 0.08 && l <= 0.94) {
      chromaticPixels++;
      const bucketIdx = Math.min(BUCKETS - 1, Math.floor(h * BUCKETS) % BUCKETS);
      const weight = (s * s + 0.12) * (1 - Math.abs(l - 0.52) * 0.65);
      const bucket = buckets[bucketIdx];
      bucket.weight += weight;
      bucket.sumR += r * weight;
      bucket.sumG += g * weight;
      bucket.sumB += b * weight;
    }
  }

  if (validPixels === 0) return DEFAULT_PALETTE;

  const chromaticRatio = chromaticPixels / validPixels;
  const brightWhiteRatio = brightWhitePixels / validPixels;
  const meanL = sumL / validPixels;
  const avgR = tintR / validPixels;
  const avgG = tintG / validPixels;
  const avgB = tintB / validPixels;
  const [avgH, avgS] = rgbToHsl(avgR, avgG, avgB);

  // Case 1: White / Pearl / High-Key Cover
  if (chromaticRatio < 0.2 && (brightWhiteRatio > 0.38 || meanL > 0.7)) {
    const hasWarmTint = avgS > 0.04;
    const subtleHue = hasWarmTint ? avgH : 0.6;
    const c1: RGBFloat = hslToFloat(subtleHue, hasWarmTint ? 0.16 : 0.1, 0.94);
    const c2: RGBFloat = hslToFloat(subtleHue + 0.03, 0.26, 0.62);
    const c3: RGBFloat = [1.0, 1.0, 1.0];

    // Readable glacier-silver / warm-pearl UI accent so white text on bg-accent stays legible
    const [ar, ag, ab] = hslToRgb(subtleHue, hasWarmTint ? 0.34 : 0.38, 0.62);
    const rgb = `${ar}, ${ag}, ${ab}`;
    return {
      accent: `rgb(${rgb})`,
      rgb,
      glow: `rgba(${rgb}, 0.32)`,
      normalizedRgb: [ar / 255, ag / 255, ab / 255],
      orbColors: { c1, c2, c3 },
      isAchromatic: true,
    };
  }

  // Case 2: Dark Monochrome / B&W Cover
  if (chromaticRatio < 0.16 && meanL <= 0.7) {
    const c1: RGBFloat = [0.72, 0.78, 0.9];
    const c2: RGBFloat = [0.24, 0.3, 0.44];
    const c3: RGBFloat = [0.95, 0.98, 1.0];
    const ar = 138;
    const ag = 156;
    const ab = 188;
    const rgb = `${ar}, ${ag}, ${ab}`;
    return {
      accent: `rgb(${rgb})`,
      rgb,
      glow: `rgba(${rgb}, 0.28)`,
      normalizedRgb: [ar / 255, ag / 255, ab / 255],
      orbColors: { c1, c2, c3 },
      isAchromatic: true,
    };
  }

  // Case 3: Colorful Cover — Full 360° Multi-Tone Extraction
  const ranked = buckets.filter((b) => b.weight > 0).sort((a, b) => b.weight - a.weight);
  if (ranked.length === 0) return DEFAULT_PALETTE;

  const top = ranked[0];
  const topR = top.sumR / top.weight;
  const topG = top.sumG / top.weight;
  const topB = top.sumB / top.weight;
  const [h1, s1, l1] = rgbToHsl(topR, topG, topB);

  const c1: RGBFloat = hslToFloat(
    h1,
    Math.min(0.95, Math.max(0.62, s1 * 1.1)),
    Math.min(0.66, Math.max(0.48, l1))
  );

  // Secondary contrasting bucket (at least 60° away, >= 16% weight)
  const secondaryBucket = ranked.find(
    (b) => circularBucketDist(b.index, top.index, BUCKETS) >= 2 && b.weight >= top.weight * 0.16
  );

  let c2: RGBFloat;
  if (secondaryBucket) {
    const sr = secondaryBucket.sumR / secondaryBucket.weight;
    const sg = secondaryBucket.sumG / secondaryBucket.weight;
    const sb = secondaryBucket.sumB / secondaryBucket.weight;
    const [h2, s2, l2] = rgbToHsl(sr, sg, sb);
    c2 = hslToFloat(
      h2,
      Math.min(0.92, Math.max(0.55, s2)),
      Math.min(0.56, Math.max(0.38, l2))
    );
  } else {
    c2 = hslToFloat(h1 + 0.11, Math.min(0.9, Math.max(0.6, s1)), 0.42);
  }

  // Highlight bucket (distinct from c1 and ideally also distinct from c2, >= 10% weight)
  const tertiaryBucket =
    ranked.find(
      (b) =>
        b !== secondaryBucket &&
        circularBucketDist(b.index, top.index, BUCKETS) >= 2 &&
        b.weight >= top.weight * 0.1
    ) ||
    ranked.find(
      (b) => circularBucketDist(b.index, top.index, BUCKETS) >= 2 && b.weight >= top.weight * 0.12
    );

  let c3: RGBFloat;
  if (tertiaryBucket) {
    const tr = tertiaryBucket.sumR / tertiaryBucket.weight;
    const tg = tertiaryBucket.sumG / tertiaryBucket.weight;
    const tb = tertiaryBucket.sumB / tertiaryBucket.weight;
    const [h3, s3, l3] = rgbToHsl(tr, tg, tb);
    c3 = hslToFloat(
      h3,
      Math.min(0.96, Math.max(0.64, s3)),
      Math.min(0.82, Math.max(0.68, l3 + 0.14))
    );
  } else {
    c3 = hslToFloat(h1 - 0.08, Math.min(0.96, Math.max(0.66, s1)), 0.74);
  }

  // If cover is predominantly light pastel, keep orb luminous white/tint highlight
  if (brightWhiteRatio > 0.28) {
    c3 = [
      Math.min(1, c3[0] * 0.55 + 0.45),
      Math.min(1, c3[1] * 0.55 + 0.45),
      Math.min(1, c3[2] * 0.55 + 0.45),
    ];
  }

  // UI Accent preserves exact hue of c1 while guaranteeing button contrast
  const [ar, ag, ab] = hslToRgb(
    h1,
    Math.min(0.88, Math.max(0.6, s1 * 1.05)),
    Math.min(0.6, Math.max(0.48, l1))
  );
  const rgb = `${ar}, ${ag}, ${ab}`;

  return {
    accent: `rgb(${rgb})`,
    rgb,
    glow: `rgba(${rgb}, 0.28)`,
    normalizedRgb: [ar / 255, ag / 255, ab / 255],
    orbColors: { c1, c2, c3 },
    isAchromatic: false,
  };
}

export function extractPaletteFromCover(coverUrl?: string | null): Promise<DynamicPalette> {
  if (!coverUrl || typeof document === 'undefined') {
    return Promise.resolve(DEFAULT_PALETTE);
  }
  const cacheKey = normalizeCoverCacheKey(coverUrl);
  const cached = getFromPaletteLru(cacheKey);
  if (cached) return Promise.resolve(cached);

  const pending = pendingExtractions.get(cacheKey);
  if (pending) return pending;

  const promise = new Promise<DynamicPalette>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    let settled = false;
    const finish = (palette: DynamicPalette, cacheResult = true) => {
      if (settled) return;
      settled = true;
      pendingExtractions.delete(cacheKey);
      if (cacheResult) {
        setInPaletteLru(cacheKey, palette);
      }
      resolve(palette);
    };

    img.onload = () => {
      try {
        const size = 36;
        const ctx = getSharedExtractionContext(size);
        if (!ctx) return finish(DEFAULT_PALETTE, false);

        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        finish(buildPaletteFromImageData(data), true);
      } catch {
        finish(DEFAULT_PALETTE, false);
      }
    };

    img.onerror = () => finish(DEFAULT_PALETTE, false);
    img.src = coverUrl;
  });

  pendingExtractions.set(cacheKey, promise);
  return promise;
}

export function applyCssPalette(palette: DynamicPalette): void {
  currentPalette = palette;
  if (typeof document !== 'undefined') {
    const root = document.documentElement.style;
    root.setProperty('--accent-rgb', palette.rgb);
    root.setProperty('--accent', palette.accent);
    root.setProperty('--accent-glow', palette.glow);
    root.setProperty('--dynamic-accent-rgb', palette.rgb);
    root.setProperty('--dynamic-accent', palette.accent);
    root.setProperty('--dynamic-glow', palette.glow);
  }
  accentListeners.forEach((cb) => {
    try {
      cb(palette);
    } catch {}
  });
}
