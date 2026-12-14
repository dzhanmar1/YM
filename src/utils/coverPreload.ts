import { formatCoverUrl, type TrackItem } from '../types';

const LOADED_CACHE_MAX = 240;
const RETAINED_IMAGES_MAX = 48;
const FALLBACK_SIZES = ['1000x1000', '800x800', '600x600', '400x400', '300x300', '200x200', '100x100'] as const;

const loadedUrls = new Set<string>();
const inflightUrls = new Map<string, Promise<boolean>>();
const retainedImages = new Map<string, HTMLImageElement>();

function markLoaded(url: string, img?: HTMLImageElement): void {
  if (!url) return;
  if (loadedUrls.has(url)) {
    loadedUrls.delete(url);
  }
  loadedUrls.add(url);
  while (loadedUrls.size > LOADED_CACHE_MAX) {
    const oldest = loadedUrls.values().next().value;
    if (!oldest) break;
    loadedUrls.delete(oldest);
  }

  if (img) {
    if (retainedImages.has(url)) {
      retainedImages.delete(url);
    }
    retainedImages.set(url, img);
    while (retainedImages.size > RETAINED_IMAGES_MAX) {
      const oldestKey = retainedImages.keys().next().value;
      if (!oldestKey) break;
      retainedImages.delete(oldestKey);
    }
  }
}

export function isCoverLoaded(url: string): boolean {
  if (!url) return false;
  if (!loadedUrls.has(url)) return false;
  // Refresh LRU recency
  loadedUrls.delete(url);
  loadedUrls.add(url);
  return true;
}

export function preloadCoverUrl(url: string): Promise<boolean> {
  if (!url || typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(false);
  }
  if (loadedUrls.has(url)) {
    markLoaded(url);
    return Promise.resolve(true);
  }
  const existing = inflightUrls.get(url);
  if (existing) return existing;

  const promise = new Promise<boolean>((resolve) => {
    const img = new Image();
    img.decoding = 'async';

    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      inflightUrls.delete(url);
      if (ok) {
        markLoaded(url, img);
      }
      resolve(ok);
    };

    img.onload = () => {
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => done(true))
          .catch(() => done(true));
      } else {
        done(true);
      }
    };
    img.onerror = () => done(false);
    img.src = url;

    if (img.complete && img.naturalWidth > 0) {
      done(true);
    }
  });

  inflightUrls.set(url, promise);
  return promise;
}

/**
 * Preloads 200x200 (instant thumbnail/mini-player) and 600x600 (immersive cover)
 * into browser memory/HTTP cache for upcoming/previous tracks.
 */
export function preloadTrackCovers(tracks: TrackItem[]): void {
  if (typeof window === 'undefined' || !Array.isArray(tracks) || tracks.length === 0) return;

  const seenUris = new Set<string>();
  const uniqueUris: string[] = [];

  for (const track of tracks) {
    const uri = track?.cover_uri;
    if (!uri || seenUris.has(uri)) continue;
    seenUris.add(uri);
    uniqueUris.push(uri);
    if (uniqueUris.length >= 6) break;
  }

  // First warm 200x200 so instant low-latency thumbnails arrive first, then 600x600 hero art
  for (const uri of uniqueUris) {
    const thumbUrl = formatCoverUrl(uri, '200x200');
    if (thumbUrl) void preloadCoverUrl(thumbUrl);
  }
  for (const uri of uniqueUris) {
    const heroUrl = formatCoverUrl(uri, '600x600');
    if (heroUrl) void preloadCoverUrl(heroUrl);
  }
}

/**
 * Returns the requested targetSize URL if already loaded, otherwise returns the highest-resolution
 * already-loaded variant for the same cover_uri (while silently warming targetSize in background),
 * or falls back to the targetSize URL directly if nothing is cached yet.
 */
export function getBestLoadedCoverUrl(uri?: string, targetSize = '600x600'): string {
  if (!uri) return '';
  const targetUrl = formatCoverUrl(uri, targetSize);
  if (!targetUrl) return '';

  if (isCoverLoaded(targetUrl)) {
    return targetUrl;
  }

  // Kick off warming the exact targetSize asynchronously so subsequent renders get full res
  void preloadCoverUrl(targetUrl);

  for (const size of FALLBACK_SIZES) {
    if (size === targetSize) continue;
    const candidate = formatCoverUrl(uri, size);
    if (candidate && isCoverLoaded(candidate)) {
      return candidate;
    }
  }

  return targetUrl;
}
