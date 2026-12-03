import { useEffect } from 'react';
import { formatCoverUrl } from '../types';
import { applyCssPalette, DEFAULT_PALETTE, extractPaletteFromCover } from '../utils/colorExtractor';

/**
 * Keeps root CSS variables (--accent-rgb, --accent, --dynamic-accent*)
 * synchronized with the dominant hue of the currently playing cover art,
 * or reverts cleanly to the signature crimson accent when disabled.
 */
export function useDynamicAccent(coverUri?: string | null, enabled = true): void {
  useEffect(() => {
    if (!enabled) {
      applyCssPalette(DEFAULT_PALETTE);
      return;
    }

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
  }, [coverUri, enabled]);
}
