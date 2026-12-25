import { useEffect, useLayoutEffect, useState, useCallback, useRef } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Loader2, WifiOff, ChevronLeft } from 'lucide-react';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { PlayerBar } from './components/PlayerBar';
import { AudioEngine } from './components/AudioEngine';
import { RightDrawer } from './components/RightDrawer';
import { ImmersiveNowPlaying } from './components/ImmersiveNowPlaying';
import { EqualizerModal } from './components/EqualizerModal';
import { WaveSettingsModal } from './components/WaveSettingsModal';
import { SettingsModal } from './components/SettingsModal';
import { WhatsNewModal } from './components/WhatsNewModal';
import { YearRecapModal } from './components/YearRecapModal';
import { ZenStageModal } from './components/ZenStageModal';
import { WinterSnowOverlay } from './components/WinterSnowOverlay';
import { MiniPlayerView } from './components/MiniPlayerView';
import { BottomNav } from './components/mobile/BottomNav';
import { MobileMiniPlayer } from './components/mobile/MobileMiniPlayer';
import { LandingPage } from './pages/LandingPage';
import { CollectionPage } from './pages/CollectionPage';
import { SearchPage } from './pages/SearchPage';
import { PlaylistPage } from './pages/PlaylistPage';
import { ArtistPage } from './pages/ArtistPage';
import { AlbumPage } from './pages/AlbumPage';
import { HistoryPage } from './pages/HistoryPage';
import { AuthModal } from './pages/AuthModal';
import { useAuthStore } from './store/authStore';
import { useEqualizerStore } from './store/equalizerStore';
import { useWindowStore } from './store/windowStore';
import { usePlayerStore } from './store/playerStore';
import { useNavigationStore, getActiveRouteKey } from './store/navigationStore';
import { useUpdaterStore } from './store/updaterStore';
import { useCensorStore } from './store/censorStore';
import { useViewportMode } from './hooks/useIsMobile';
import { useDynamicAccent } from './hooks/useDynamicAccent';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useRedWatchBridge } from './hooks/useRedWatchBridge';
import { isLoomEmbedded, useLoomBridge } from './hooks/useLoomBridge';
import { triggerHaptic } from './utils/haptics';

function findVerticalScrollContainer(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  if (root.classList.contains('overflow-y-auto')) return root;
  const candidate = root.querySelector<HTMLElement>('.overflow-y-auto');
  if (candidate) return candidate;
  const computed = window.getComputedStyle(root);
  if (computed.overflowY === 'auto' || computed.overflowY === 'scroll') {
    return root;
  }
  return null;
}

export function App() {
  const { isMobile, isMobileLandscape } = useViewportMode();
  const currentTrackCover = usePlayerStore((s) => s.currentTrack?.cover_uri);
  const hasCurrentTrack = usePlayerStore((s) => Boolean(s.currentTrack));
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const dynamicAccentEnabled = useWindowStore((s) => s.dynamicAccentEnabled);
  useDynamicAccent(currentTrackCover, dynamicAccentEnabled);
  useKeyboardShortcuts();
  useRedWatchBridge();

  const [searchQuery, setSearchQuery] = useState('');
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [isEdgeSwiping, setIsEdgeSwiping] = useState(false);

  const status = useAuthStore((s) => s.status);
  const isLoading = useAuthStore((s) => s.isLoading);
  const checkAuth = useAuthStore((s) => s.checkAuth);
  const loomEmbedded = isLoomEmbedded();
  useLoomBridge(Boolean(status?.authenticated));

  const eqOpen = useEqualizerStore((s) => s.modalOpen);
  const setEqOpen = useEqualizerStore((s) => s.setModalOpen);

  const nowPlayingOpen = useWindowStore((s) => s.nowPlayingOpen);
  const setNowPlayingOpen = useWindowStore((s) => s.setNowPlayingOpen);
  const zenStageOpen = useWindowStore((s) => s.zenStageOpen);
  const setZenStageOpen = useWindowStore((s) => s.setZenStageOpen);
  const landscapeAutoZen = useWindowStore((s) => s.landscapeAutoZen);
  const desktopMiniMode = useWindowStore((s) => s.desktopMiniMode);
  const setDesktopMiniMode = useWindowStore((s) => s.setDesktopMiniMode);
  const winterSnowEnabled = useWindowStore((s) => s.winterSnowEnabled);
  const settingsOpen = useWindowStore((s) => s.settingsOpen);
  const setSettingsOpen = useWindowStore((s) => s.setSettingsOpen);
  const waveSettingsOpen = useWindowStore((s) => s.waveSettingsOpen);
  const setWaveSettingsOpen = useWindowStore((s) => s.setWaveSettingsOpen);

  const activeRootTab = useNavigationStore((s) => s.activeRootTab);
  const stack = useNavigationStore((s) => s.stack);
  const direction = useNavigationStore((s) => s.direction);
  const transitionKey = useNavigationStore((s) => s.transitionKey);
  const scrollToTopNonce = useNavigationStore((s) => s.scrollToTopNonce);
  const setRootTab = useNavigationStore((s) => s.setRootTab);
  const goBack = useNavigationStore((s) => s.goBack);
  const goForward = useNavigationStore((s) => s.goForward);

  const currentTab: 'landing' | 'collection' | 'search' =
    activeRootTab === 'collection' || activeRootTab === 'search' ? activeRootTab : 'landing';
  const topDetail = stack.length > 0 ? stack[stack.length - 1] : null;
  const activeRouteKey = getActiveRouteKey(activeRootTab, stack);

  // Sync single-window Desktop Mini-Player mode with Rust backend ('mini-mode-changed')
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlisten: (() => void) | null = null;

    listen<boolean>('mini-mode-changed', (event) => {
      if (!active) return;
      setDesktopMiniMode(Boolean(event.payload));
    })
      .then((fn) => {
        if (!active) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [setDesktopMiniMode]);

  // Auto-Zen on phone landscape rotation (with manual-dismiss respect until next portrait->landscape cycle)
  const isDesktopTauri =
    isTauri() &&
    typeof navigator !== 'undefined' &&
    !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const prevLandscapeRef = useRef(isMobileLandscape);
  const autoOpenedByLandscapeRef = useRef(false);
  const userDismissedInLandscapeRef = useRef(false);

  // Detect manual exit from Zen while still in landscape
  useEffect(() => {
    if (isDesktopTauri) return;
    if (isMobileLandscape && !zenStageOpen && autoOpenedByLandscapeRef.current) {
      autoOpenedByLandscapeRef.current = false;
      userDismissedInLandscapeRef.current = true;
    }
  }, [isDesktopTauri, isMobileLandscape, zenStageOpen]);

  // Handle portrait <-> landscape transitions
  useEffect(() => {
    const wasLandscape = prevLandscapeRef.current;
    prevLandscapeRef.current = isMobileLandscape;

    if (isDesktopTauri || desktopMiniMode || !status?.authenticated) return;

    if (!wasLandscape && isMobileLandscape) {
      userDismissedInLandscapeRef.current = false;
      if (
        landscapeAutoZen &&
        isPlaying &&
        !useWindowStore.getState().zenStageOpen
      ) {
        autoOpenedByLandscapeRef.current = true;
        setZenStageOpen(true);
      }
    } else if (wasLandscape && !isMobileLandscape) {
      userDismissedInLandscapeRef.current = false;
      if (autoOpenedByLandscapeRef.current) {
        autoOpenedByLandscapeRef.current = false;
        if (useWindowStore.getState().zenStageOpen) {
          setZenStageOpen(false);
        }
      }
    }
  }, [
    isDesktopTauri,
    isMobileLandscape,
    landscapeAutoZen,
    isPlaying,
    desktopMiniMode,
    status?.authenticated,
    setZenStageOpen,
  ]);

  // Refs for scroll preservation across per-tab stacks and root views
  const mainRef = useRef<HTMLElement | null>(null);
  const landingViewRef = useRef<HTMLDivElement | null>(null);
  const collectionViewRef = useRef<HTMLDivElement | null>(null);
  const searchViewRef = useRef<HTMLDivElement | null>(null);
  const detailStageRef = useRef<HTMLDivElement | null>(null);
  const edgeScrimRef = useRef<HTMLDivElement | null>(null);
  const edgeIndicatorRef = useRef<HTMLDivElement | null>(null);

  const activeRouteKeyRef = useRef(activeRouteKey);
  const hasDetailRef = useRef(Boolean(topDetail));
  const currentTabRef = useRef(currentTab);
  activeRouteKeyRef.current = activeRouteKey;
  hasDetailRef.current = Boolean(topDetail);
  currentTabRef.current = currentTab;

  const getActiveContainerElement = useCallback((): HTMLElement | null => {
    if (hasDetailRef.current) {
      return detailStageRef.current;
    }
    if (currentTabRef.current === 'collection') return collectionViewRef.current;
    if (currentTabRef.current === 'search') return searchViewRef.current;
    return landingViewRef.current;
  }, []);

  // Capture vertical scroll position for the active route without re-rendering App
  useEffect(() => {
    const mainEl = mainRef.current;
    if (!mainEl) return;

    let rafId = 0;
    let pendingKey = '';
    let pendingTop = 0;

    const handleScrollCapture = (e: Event) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;

      const activeContainer = getActiveContainerElement();
      if (!activeContainer || (target !== activeContainer && !activeContainer.contains(target))) {
        return;
      }

      // Ignore horizontal carousels so they don't overwrite vertical page scroll with 0
      const overflowY = window.getComputedStyle(target).overflowY;
      if (overflowY !== 'auto' && overflowY !== 'scroll') return;

      pendingKey = activeRouteKeyRef.current;
      pendingTop = target.scrollTop;

      if (!rafId) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          if (pendingKey) {
            useNavigationStore.getState().saveScrollPosition(pendingKey, pendingTop);
          }
        });
      }
    };

    mainEl.addEventListener('scroll', handleScrollCapture, { capture: true, passive: true });
    return () => {
      mainEl.removeEventListener('scroll', handleScrollCapture, { capture: true });
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [getActiveContainerElement, status?.authenticated, desktopMiniMode]);

  // Restore scroll position on tab switch or stack pop/push
  useLayoutEffect(() => {
    if (!status?.authenticated || desktopMiniMode) return;
    const savedTop = useNavigationStore.getState().getScrollPosition(activeRouteKey);
    const applyScroll = () => {
      const container = getActiveContainerElement();
      const scrollEl = findVerticalScrollContainer(container);
      if (scrollEl) {
        scrollEl.scrollTop = savedTop;
      }
    };

    applyScroll();
    let rafId = 0;
    if (savedTop > 0) {
      rafId = window.requestAnimationFrame(applyScroll);
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [activeRouteKey, transitionKey, getActiveContainerElement, status?.authenticated, desktopMiniMode]);

  // Smooth scroll-to-top when user taps the already active root tab at root
  useEffect(() => {
    if (scrollToTopNonce === 0) return;
    const container = getActiveContainerElement();
    const scrollEl = findVerticalScrollContainer(container);
    if (scrollEl) {
      scrollEl.scrollTo({ top: 0, behavior: 'smooth' });
      useNavigationStore.getState().saveScrollPosition(activeRouteKeyRef.current, 0);
    }
  }, [scrollToTopNonce, getActiveContainerElement]);

  // Startup Auth, Tray Close, Online/Offline listeners
  useEffect(() => {
    checkAuth();

    const eqHandler = () => setEqOpen(true);
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);

    window.addEventListener('open-equalizer', eqHandler);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    let unlistenClose: (() => void) | null = null;
    if (isTauri()) {
      try {
        const win = getCurrentWindow();
        win
          .onCloseRequested(async (event) => {
            const { closeToTray } = useWindowStore.getState();
            if (closeToTray) {
              event.preventDefault();
              await win.hide();
            }
          })
          .then((unlisten) => {
            unlistenClose = unlisten;
          })
          .catch(() => {});
      } catch {}
    }

    return () => {
      window.removeEventListener('open-equalizer', eqHandler);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (unlistenClose) unlistenClose();
    };
  }, [checkAuth, setEqOpen]);

  // Preload liked albums, silent FckCensor DB init, background update check & "What's New" modal
  useEffect(() => {
    if (!status?.authenticated) return;
    usePlayerStore.getState().loadLikedAlbums().catch(() => {});
    if (isTauri()) {
      usePlayerStore.getState().loadCachedTracks().catch(() => {});
    }
    // Non-blocking background initialization of FckCensor DB (uses 6h localStorage cache)
    useCensorStore.getState().initDb().catch(() => {});

    // Suppress WhatsNewModal and PWA update banners when embedded inside Loom Browser (?loom=1)
    if (isLoomEmbedded()) {
      return undefined;
    }

    const currentVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.7.0';
    try {
      const lastSeen = localStorage.getItem('ym_last_seen_version');
      if (lastSeen && lastSeen !== currentVersion) {
        useUpdaterStore.getState().openWhatsNew('changelog');
      } else if (!lastSeen) {
        useUpdaterStore.getState().openWhatsNew('changelog');
      }
    } catch {}

    const runSilentCheck = () => {
      useUpdaterStore.getState().checkForUpdates(true).catch(() => {});
    };

    const initialTimer = setTimeout(runSilentCheck, 2500);
    const periodicTimer = setInterval(runSilentCheck, 20 * 60 * 1000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        runSilentCheck();
      }
    };
    const onSwUpdateReady = () => {
      runSilentCheck();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('ym-pwa-update-ready', onSwUpdateReady);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(periodicTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('ym-pwa-update-ready', onSwUpdateReady);
    };
  }, [status?.authenticated]);

  // Browser / OS PopState & Mouse Side-Buttons (Back/Forward)
  useEffect(() => {
    const handlePopState = () => {
      if (useWindowStore.getState().zenStageOpen) {
        setZenStageOpen(false);
        return;
      }
      if (useWindowStore.getState().nowPlayingOpen) {
        setNowPlayingOpen(false);
        return;
      }
      goBack(true);
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        goBack();
      } else if (e.button === 4) {
        e.preventDefault();
        goForward();
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [goBack, goForward, setNowPlayingOpen, setZenStageOpen]);

  // Keyboard / Hardware Back & Alt+Left/Right Navigation
  const handleNavigationKey = useCallback(
    (e: KeyboardEvent) => {
      if (isTauri() && useWindowStore.getState().desktopMiniMode) return;

      if (e.altKey && e.code === 'ArrowLeft') {
        e.preventDefault();
        goBack();
        return;
      }
      if (e.altKey && e.code === 'ArrowRight') {
        e.preventDefault();
        goForward();
        return;
      }

      if (e.key === 'Escape' || e.key === 'Back' || (e as any).keyCode === 27) {
        if (zenStageOpen) {
          e.preventDefault();
          setZenStageOpen(false);
          return;
        }
        if (nowPlayingOpen) {
          e.preventDefault();
          setNowPlayingOpen(false);
          return;
        }
        if (settingsOpen) {
          e.preventDefault();
          setSettingsOpen(false);
          return;
        }
        if (waveSettingsOpen) {
          e.preventDefault();
          setWaveSettingsOpen(false);
          return;
        }
        if (eqOpen) {
          e.preventDefault();
          setEqOpen(false);
          return;
        }
        if (goBack()) {
          e.preventDefault();
        }
      }
    },
    [
      zenStageOpen,
      nowPlayingOpen,
      settingsOpen,
      waveSettingsOpen,
      eqOpen,
      setZenStageOpen,
      setNowPlayingOpen,
      setSettingsOpen,
      setWaveSettingsOpen,
      setEqOpen,
      goBack,
      goForward,
    ]
  );

  useEffect(() => {
    window.addEventListener('keydown', handleNavigationKey);
    return () => window.removeEventListener('keydown', handleNavigationKey);
  }, [handleNavigationKey]);

  // Native iOS-style Mobile Left-Edge Swipe-Back on Detail Stack Views
  const swipeTimerRef = useRef<number | null>(null);
  const edgeSwipeRef = useRef({
    active: false,
    locked: null as 'swipe' | 'scroll' | null,
    startX: 0,
    startY: 0,
    startTime: 0,
    dx: 0,
    dy: 0,
    thresholdCrossed: false,
  });

  useEffect(() => {
    return () => {
      if (swipeTimerRef.current) {
        window.clearTimeout(swipeTimerRef.current);
      }
    };
  }, []);

  const handleDetailTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (!isMobile || stack.length === 0 || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const stageLeft = detailStageRef.current?.getBoundingClientRect().left ?? 0;
      if (touch.clientX - stageLeft > 28) return;

      if (swipeTimerRef.current) {
        window.clearTimeout(swipeTimerRef.current);
        swipeTimerRef.current = null;
      }

      edgeSwipeRef.current = {
        active: true,
        locked: null,
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: performance.now(),
        dx: 0,
        dy: 0,
        thresholdCrossed: false,
      };
    },
    [isMobile, stack.length]
  );

  const handleDetailTouchMove = useCallback((e: React.TouchEvent) => {
    const st = edgeSwipeRef.current;
    if (!st.active || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const rawDx = touch.clientX - st.startX;
    st.dx = Math.max(0, rawDx);
    st.dy = touch.clientY - st.startY;

    if (st.locked === null) {
      if (st.dx > 8 && Math.abs(st.dx) > Math.abs(st.dy) * 1.15) {
        st.locked = 'swipe';
        setIsEdgeSwiping(true);
        if (detailStageRef.current) {
          detailStageRef.current.style.transition = 'none';
          detailStageRef.current.style.animation = 'none';
        }
      } else if (Math.abs(st.dy) > 10) {
        st.locked = 'scroll';
        st.active = false;
        return;
      } else {
        return;
      }
    }

    if (st.locked !== 'swipe') return;

    const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
    const clampedDx = Math.min(st.dx, vw);
    const progress = Math.min(1, clampedDx / 70);

    if (clampedDx > 70 && !st.thresholdCrossed) {
      st.thresholdCrossed = true;
      triggerHaptic('selection', { fromTouchMove: true });
    } else if (clampedDx <= 70 && st.thresholdCrossed) {
      st.thresholdCrossed = false;
    }

    if (detailStageRef.current) {
      detailStageRef.current.style.transform = `translate3d(${clampedDx}px, 0, 0)`;
    }
    if (edgeScrimRef.current) {
      const scrimOpacity = Math.max(0, 0.48 * (1 - clampedDx / vw));
      edgeScrimRef.current.style.opacity = `${scrimOpacity}`;
    }
    if (edgeIndicatorRef.current) {
      edgeIndicatorRef.current.style.opacity = `${Math.min(1, progress * 1.15)}`;
      edgeIndicatorRef.current.style.transform = `translate3d(${Math.min(clampedDx * 0.25, 22)}px, -50%, 0) scale(${
        0.78 + progress * 0.26
      })`;
    }
  }, []);

  const handleDetailTouchEnd = useCallback(() => {
    const st = edgeSwipeRef.current;
    if (!st.active) return;
    st.active = false;

    const wasSwiping = st.locked === 'swipe';
    st.locked = null;
    if (!wasSwiping) return;

    const dt = Math.max(1, performance.now() - st.startTime);
    const velocity = st.dx / dt;
    const shouldGoBack =
      (st.dx > 70 && Math.abs(st.dx) > Math.abs(st.dy) * 1.25) ||
      (st.dx > 42 && velocity > 0.48 && Math.abs(st.dx) > Math.abs(st.dy) * 1.25);

    if (shouldGoBack) {
      triggerHaptic('light');
      if (detailStageRef.current) {
        detailStageRef.current.style.transition = 'transform 0.18s cubic-bezier(0.22, 1, 0.36, 1)';
        detailStageRef.current.style.transform = 'translate3d(100%, 0, 0)';
      }
      if (edgeScrimRef.current) {
        edgeScrimRef.current.style.transition = 'opacity 0.18s ease';
        edgeScrimRef.current.style.opacity = '0';
      }
      if (edgeIndicatorRef.current) {
        edgeIndicatorRef.current.style.opacity = '0';
      }
      swipeTimerRef.current = window.setTimeout(() => {
        swipeTimerRef.current = null;
        setIsEdgeSwiping(false);
        goBack();
      }, 170);
    } else {
      if (detailStageRef.current) {
        detailStageRef.current.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
        detailStageRef.current.style.transform = 'translate3d(0, 0, 0)';
      }
      if (edgeScrimRef.current) {
        edgeScrimRef.current.style.transition = 'opacity 0.22s ease';
        edgeScrimRef.current.style.opacity = '0';
      }
      if (edgeIndicatorRef.current) {
        edgeIndicatorRef.current.style.opacity = '0';
      }
      swipeTimerRef.current = window.setTimeout(() => {
        swipeTimerRef.current = null;
        setIsEdgeSwiping(false);
      }, 220);
    }
  }, [goBack]);

  if (isLoading && !status) {
    return (
      <div className="h-[100dvh] w-screen bg-dark-surface flex flex-col items-center justify-center gap-4 text-dark-on-surface-variant">
        <Loader2 size={32} className="animate-spin text-accent" />
        <span className="text-sm font-medium text-dark-on-surface-variant">Загрузка Музыки...</span>
      </div>
    );
  }

  if (!status?.authenticated) {
    return <AuthModal />;
  }

  const handleSelectTab = (tab: 'landing' | 'collection' | 'search') => {
    setRootTab(tab);
  };

  const isDesktopMini = isTauri() && desktopMiniMode;
  const showWinterAtmosphere = winterSnowEnabled && !zenStageOpen;
  const peekRootUnderSwipe = isEdgeSwiping && stack.length === 1;

  return (
    <>
      {/* Permanently Mounted Audio Engine & Background State Sync (audio never interrupts in Mini Mode) */}
      <AudioEngine />

      {isDesktopMini ? (
        <MiniPlayerView />
      ) : (
        <div
          className={`flex flex-col h-[100dvh] w-screen overflow-hidden overflow-x-clip bg-dark-surface text-dark-on-surface relative select-none ${
            showWinterAtmosphere ? 'ym-winter-frost' : ''
          }`}
        >
          {showWinterAtmosphere && (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none fixed top-0 left-0 right-0 h-[2px] z-[46] ym-shell-frost"
              />
              <WinterSnowOverlay />
            </>
          )}

          {/* Subtle Dynamic Cover Ambient Top Glow (Zero-blur GPU gradient) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 right-0 h-[280px] z-0"
            style={{
              background:
                'radial-gradient(ellipse 68% 100% at 50% 0%, rgba(var(--dynamic-accent-rgb), 0.16) 0%, transparent 72%)',
            }}
          />

          {/* Desktop Frameless TitleBar */}
          {!isMobile && (
            <TitleBar
              currentTab={currentTab}
              onSelectTab={handleSelectTab}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
            />
          )}

          {/* Offline Status Banner */}
          {isOffline && (
            <div className="bg-amber-500/15 border-b border-amber-500/30 text-amber-200 px-4 py-1.5 text-xs font-medium flex items-center justify-center gap-2 shrink-0 pt-[calc(6px+var(--sat,0px))] md:pt-1.5 relative z-20">
              <WifiOff size={13} />
              <span>Нет подключения к интернету — часть функций ограничена</span>
            </div>
          )}

          {/* WORKSPACE SHELL: Desktop Left Sidebar OR Mobile Landscape Left Rail + Main Viewport */}
          <div className="flex-1 min-h-0 flex overflow-hidden relative z-10">
            {!isMobile && (
              <Sidebar currentTab={currentTab} onSelectTab={handleSelectTab} />
            )}

            {isMobileLandscape && (
              <BottomNav
                variant="rail"
                currentTab={currentTab}
                onSelectTab={handleSelectTab}
              />
            )}

            {/* MAIN VIEWPORT CONTAINER */}
            <div
              className={`flex-1 min-w-0 min-h-0 h-full flex flex-col relative overflow-hidden ${
                isMobileLandscape ? 'pr-[var(--sar,0px)]' : ''
              }`}
            >
              <main
                ref={mainRef}
                className="flex-1 min-w-0 min-h-0 h-full overflow-hidden relative bg-transparent"
              >
                <div
                  ref={landingViewRef}
                  className={`spa-view ${
                    currentTab === 'landing' && (!topDetail || peekRootUnderSwipe)
                      ? !topDetail && direction === 'tab'
                        ? 'nav-enter-tab'
                        : ''
                      : 'inactive'
                  }`}
                  aria-hidden={currentTab !== 'landing' || Boolean(topDetail)}
                >
                  <LandingPage
                    onSelectTab={handleSelectTab}
                    isActive={currentTab === 'landing' && !topDetail}
                  />
                </div>

                <div
                  ref={collectionViewRef}
                  className={`spa-view ${
                    currentTab === 'collection' && (!topDetail || peekRootUnderSwipe)
                      ? !topDetail && direction === 'tab'
                        ? 'nav-enter-tab'
                        : ''
                      : 'inactive'
                  }`}
                  aria-hidden={currentTab !== 'collection' || Boolean(topDetail)}
                >
                  <CollectionPage
                    onSelectTab={handleSelectTab}
                    isActive={currentTab === 'collection' && !topDetail}
                  />
                </div>

                <div
                  ref={searchViewRef}
                  className={`spa-view ${
                    currentTab === 'search' && (!topDetail || peekRootUnderSwipe)
                      ? !topDetail && direction === 'tab'
                        ? 'nav-enter-tab'
                        : ''
                      : 'inactive'
                  }`}
                  aria-hidden={currentTab !== 'search' || Boolean(topDetail)}
                >
                  <SearchPage
                    query={searchQuery}
                    onQueryChange={setSearchQuery}
                    isActive={currentTab === 'search' && !topDetail}
                  />
                </div>

                {/* Left-edge Swipe-Back Scrim & Tactile Chevron Feedback */}
                {topDetail && isEdgeSwiping && (
                  <>
                    <div
                      ref={edgeScrimRef}
                      aria-hidden="true"
                      className="absolute inset-0 z-[9] bg-black pointer-events-none"
                      style={{ opacity: 0.45 }}
                    />
                    <div
                      ref={edgeIndicatorRef}
                      aria-hidden="true"
                      className="absolute left-2 top-1/2 z-[12] w-9 h-9 rounded-full glass-surface flex items-center justify-center text-white pointer-events-none shadow-xl"
                      style={{ opacity: 0, transform: 'translate3d(0, -50%, 0) scale(0.8)' }}
                    >
                      <ChevronLeft size={18} />
                    </div>
                  </>
                )}

                {/* Active Detail Route from Current Tab's Navigation Stack */}
                {topDetail && (
                  <div
                    ref={detailStageRef}
                    key={`${activeRootTab}:${transitionKey}`}
                    onTouchStart={handleDetailTouchStart}
                    onTouchMove={handleDetailTouchMove}
                    onTouchEnd={handleDetailTouchEnd}
                    onTouchCancel={handleDetailTouchEnd}
                    className={`absolute inset-0 z-10 bg-dark-surface overflow-y-auto no-scrollbar ${
                      isEdgeSwiping ? 'ym-edge-swipe-stage' : ''
                    } ${
                      direction === 'backward'
                        ? 'nav-enter-backward'
                        : direction === 'tab'
                        ? 'nav-enter-tab'
                        : 'nav-enter-forward'
                    }`}
                  >
                    {topDetail.type === 'playlist' && (
                      <PlaylistPage
                        uid={topDetail.uid}
                        kind={topDetail.kind}
                        title={topDetail.title}
                        coverUri={topDetail.coverUri}
                      />
                    )}
                    {topDetail.type === 'artist' && (
                      <ArtistPage artistId={topDetail.artistId} name={topDetail.name} />
                    )}
                    {topDetail.type === 'album' && (
                      <AlbumPage albumId={topDetail.albumId} title={topDetail.title} />
                    )}
                    {topDetail.type === 'history' && <HistoryPage />}
                  </div>
                )}
              </main>

              {/* Mobile Landscape Compact Floating Mini-Player (clear of left rail) */}
              {isMobileLandscape && hasCurrentTrack && (
                <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-30 px-3 pb-[max(8px,var(--sab,0px))] pt-2 bg-gradient-to-t from-dark-surface via-dark-surface/85 to-transparent">
                  <div className="max-w-2xl mx-auto pointer-events-auto">
                    <MobileMiniPlayer compact />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* FOOTER: Mobile Portrait 2-Tier Floating Dock vs Desktop Glass PlayerDock */}
          {isMobile && !isMobileLandscape ? (
            <div className="fixed bottom-0 left-0 right-0 z-30 w-full max-w-lg mx-auto px-4 pb-[calc(14px+var(--sab,0px))] pt-3 bg-gradient-to-t from-dark-surface via-dark-surface/90 to-transparent pointer-events-none">
              <div className="flex flex-col gap-gutter-sm pointer-events-auto">
                <MobileMiniPlayer />
                <BottomNav variant="bottom" currentTab={currentTab} onSelectTab={handleSelectTab} />
              </div>
            </div>
          ) : !isMobile ? (
            <>
              <PlayerBar />
              <RightDrawer />
            </>
          ) : null}

          {/* IMMERSIVE NOW PLAYING OVERLAY */}
          <ImmersiveNowPlaying />

          {/* GLOBAL MODALS */}
          <SettingsModal />
          <EqualizerModal />
          <WaveSettingsModal />
          {!loomEmbedded && <WhatsNewModal />}
          <YearRecapModal />
          <ZenStageModal />
        </div>
      )}
    </>
  );
}

export default App;
