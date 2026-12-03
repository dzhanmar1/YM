import { useEffect } from 'react';
import { formatCoverUrl } from '../types';
import { applyCssPalette, extractPaletteFromCover } from '../utils/colorExtractor';

/**
 * Keeps root CSS variables (--dynamic-accent, --dynamic-accent-rgb, --dynamic-glow)
 * synchronized with the dominant hue of the currently playing cover art.
 */
export function useDynamicAccent(coverUri?: string | null): void {
  useEffect(() => {
    let cancelled = false;
    const url = coverUri ? formatCoverUrl(coverUri, '100x100') : null;

    extractPaletteFromCover(url).then((palette) => {
      if (!cancelled) {
        applyCssPalette(palette);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [coverUri]);
}
