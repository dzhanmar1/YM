import { useState, useEffect } from 'react';
import { isTauri } from '@tauri-apps/api/core';

export interface ViewportMode {
  isMobile: boolean;
  isLandscape: boolean;
  isMobileLandscape: boolean;
  width: number;
  height: number;
}

function computeViewportMode(breakpoint = 768): ViewportMode {
  if (typeof window === 'undefined') {
    return {
      isMobile: false,
      isLandscape: false,
      isMobileLandscape: false,
      width: 1280,
      height: 800,
    };
  }

  const width = window.innerWidth;
  const height = window.innerHeight;
  const isLandscape = width > height;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isPhoneUA = /Android.*Mobile|iPhone|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isDesktopTauri = isTauri() && !/Android|iPhone|iPad|iPod/i.test(ua);
  const isCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

  // Never switch Desktop Tauri into mobile/landscape layout during compact Mini-Player resizes
  if (isDesktopTauri) {
    return {
      isMobile: false,
      isLandscape,
      isMobileLandscape: false,
      width,
      height,
    };
  }

  // Keep phones rotated horizontally (or any short landscape viewport) inside mobile UI
  const isShortLandscape = isLandscape && height <= 520;
  const isTouchMobileLandscape =
    isLandscape && (isPhoneUA || (isCoarsePointer && height <= 600 && width <= 1024));
  const isMobileLandscape = isShortLandscape || isTouchMobileLandscape;
  const isMobile = isMobileLandscape || isMobileUA || width <= breakpoint;

  return {
    isMobile,
    isLandscape,
    isMobileLandscape,
    width,
    height,
  };
}

export function useViewportMode(breakpoint = 768): ViewportMode {
  const [mode, setMode] = useState<ViewportMode>(() => computeViewportMode(breakpoint));

  useEffect(() => {
    const update = () => {
      const next = computeViewportMode(breakpoint);
      setMode((prev) =>
        prev.isMobile === next.isMobile &&
        prev.isLandscape === next.isLandscape &&
        prev.isMobileLandscape === next.isMobileLandscape &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next
      );
    };

    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', update);

    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      vv?.removeEventListener('resize', update);
    };
  }, [breakpoint]);

  return mode;
}

export function useIsMobile(breakpoint = 768): boolean {
  return useViewportMode(breakpoint).isMobile;
}
