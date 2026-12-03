import { useEffect, useState, useCallback, useRef } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Loader2, WifiOff, Download, X } from 'lucide-react';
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
import { useNavigationStore } from './store/navigationStore';
import { useUpdaterStore } from './store/updaterStore';
import { useIsMobile } from './hooks/useIsMobile';
import { useDynamicAccent } from './hooks/useDynamicAccent';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useRedWatchBridge } from './hooks/useRedWatchBridge';

export function App() {
  const isMobile = useIsMobile();
  const currentTrackCover = usePlayerStore((s) => s.currentTrack?.cover_uri);
  useDynamicAccent(currentTrackCover);
  useKeyboardShortcuts();
  useRedWatchBridge();

  const [searchQuery, setSearchQuery] = useState('');
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  const status = useAuthStore((s) => s.status);
  const isLoading = useAuthStore((s) => s.isLoading);
  const checkAuth = useAuthStore((s) => s.checkAuth);

  const eqOpen = useEqualizerStore((s) => s.modalOpen);
  const setEqOpen = useEqualizerStore((s) => s.setModalOpen);

  const nowPlayingOpen = useWindowStore((s) => s.nowPlayingOpen);
  const setNowPlayingOpen = useWindowStore((s) => s.setNowPlayingOpen);
  const settingsOpen = useWindowStore((s) => s.settingsOpen);
  const setSettingsOpen = useWindowStore((s) => s.setSettingsOpen);
  const waveSettingsOpen = useWindowStore((s) => s.waveSettingsOpen);
  const setWaveSettingsOpen = useWindowStore((s) => s.setWaveSettingsOpen);

  const activeRootTab = useNavigationStore((s) => s.activeRootTab);
  const stack = useNavigationStore((s) => s.stack);
  const direction = useNavigationStore((s) => s.direction);
  const transitionKey = useNavigationStore((s) => s.transitionKey);
  const setRootTab = useNavigationStore((s) => s.setRootTab);
  const goBack = useNavigationStore((s) => s.goBack);
  const goForward = useNavigationStore((s) => s.goForward);

  const updateStatus = useUpdaterStore((s) => s.status);
  const updateInfo = useUpdaterStore((s) => s.updateInfo);
  const bannerDismissed = useUpdaterStore((s) => s.bannerDismissed);
  const openWhatsNew = useUpdaterStore((s) => s.openWhatsNew);
  const dismissBanner = useUpdaterStore((s) => s.dismissBanner);

  const currentTab: 'landing' | 'collection' | 'search' =
    activeRootTab === 'collection' || activeRootTab === 'search' ? activeRootTab : 'landing';
  const topDetail = stack.length > 0 ? stack[stack.length - 1] : null;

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

  // Preload liked albums, background update check (Desktop & PWA) & "What's New" modal after version bump
  useEffect(() => {
    if (!status?.authenticated) return;
    usePlayerStore.getState().loadLikedAlbums().catch(() => {});

    const currentVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.2.2';
    try {
      const lastSeen = localStorage.getItem('ym_last_seen_version');
      if (lastSeen && lastSeen !== currentVersion) {
        useUpdaterStore.getState().openWhatsNew('changelog');
      } else if (!lastSeen) {
        // First run on updated build with changelog tracking: show What's New once and mark seen on close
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
  }, [goBack, goForward, setNowPlayingOpen]);

  // Keyboard / Hardware Back & Alt+Left/Right Navigation
  const handleNavigationKey = useCallback(
    (e: KeyboardEvent) => {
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
      nowPlayingOpen,
      settingsOpen,
      waveSettingsOpen,
      eqOpen,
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

  // Mobile Left-Edge Swipe-Back on Detail Stack Views
  const detailStageRef = useRef<HTMLDivElement | null>(null);
  const edgeSwipeRef = useRef({ active: false, startX: 0, startY: 0, dx: 0, dy: 0 });

  const handleDetailTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (!isMobile || stack.length === 0 || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (touch.clientX > 28) return;
      edgeSwipeRef.current = {
        active: true,
        startX: touch.clientX,
        startY: touch.clientY,
        dx: 0,
        dy: 0,
      };
      if (detailStageRef.current) {
        detailStageRef.current.style.transition = 'none';
        detailStageRef.current.style.animation = 'none';
      }
    },
    [isMobile, stack.length]
  );

  const handleDetailTouchMove = useCallback((e: React.TouchEvent) => {
    const st = edgeSwipeRef.current;
    if (!st.active || e.touches.length !== 1) return;
    const touch = e.touches[0];
    st.dx = Math.max(0, touch.clientX - st.startX);
    st.dy = touch.clientY - st.startY;
    if (st.dx > 10 && Math.abs(st.dx) > Math.abs(st.dy) && detailStageRef.current) {
      detailStageRef.current.style.transform = `translate3d(${Math.min(st.dx, 220)}px, 0, 0)`;
    }
  }, []);

  const handleDetailTouchEnd = useCallback(() => {
    const st = edgeSwipeRef.current;
    if (!st.active) return;
    st.active = false;
    if (detailStageRef.current) {
      detailStageRef.current.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
      detailStageRef.current.style.transform = 'translate3d(0, 0, 0)';
    }
    if (st.dx > 64 && Math.abs(st.dx) > Math.abs(st.dy) * 1.4) {
      goBack();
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

  return (
    <div className="flex flex-col h-[100dvh] w-screen overflow-hidden bg-dark-surface text-dark-on-surface relative select-none">
      {/* Subtle Dynamic Cover Ambient Top Glow (Zero-blur GPU gradient) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 right-0 h-[280px] z-0"
        style={{
          background:
            'radial-gradient(ellipse 68% 100% at 50% 0%, rgba(var(--dynamic-accent-rgb), 0.16) 0%, transparent 72%)',
        }}
      />

      {/* Invisible Audio Engine & Background State Sync */}
      <AudioEngine />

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

      {/* Desktop Update Available Banner */}
      {!isMobile && isTauri() && updateStatus === 'available' && updateInfo && !bannerDismissed && (
        <div className="bg-accent/15 border-b border-accent/35 px-4 py-1.5 text-xs flex items-center justify-between shrink-0 relative z-20">
          <div className="flex items-center gap-2 text-dark-on-surface">
            <Download size={14} className="text-accent" />
            <span>
              Доступна новая версия <strong>YM Desktop {updateInfo.latest_version}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openWhatsNew('update')}
              className="px-3 py-1 rounded-md bg-accent hover:bg-accent-hover text-white font-semibold transition-colors cursor-pointer"
            >
              Подробнее и обновить
            </button>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label="Скрыть уведомление об обновлении"
              className="p-1 text-dark-on-surface-variant hover:text-dark-on-surface cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* WORKSPACE SHELL: Desktop Left Sidebar + Main Viewport */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative z-10">
        {!isMobile && (
          <Sidebar currentTab={currentTab} onSelectTab={handleSelectTab} />
        )}

        {/* MAIN VIEWPORT (Cached Root Tabs + Animated Stack Detail View) */}
        <main className="flex-1 min-w-0 min-h-0 h-full overflow-hidden relative bg-transparent">
          <div
            className={`spa-view ${
              currentTab === 'landing' && !topDetail
                ? direction === 'tab'
                  ? 'nav-enter-tab'
                  : ''
                : 'inactive'
            }`}
            aria-hidden={currentTab !== 'landing' || Boolean(topDetail)}
          >
            <LandingPage onSelectTab={handleSelectTab} />
          </div>

          <div
            className={`spa-view ${
              currentTab === 'collection' && !topDetail
                ? direction === 'tab'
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
            className={`spa-view ${
              currentTab === 'search' && !topDetail
                ? direction === 'tab'
                  ? 'nav-enter-tab'
                  : ''
                : 'inactive'
            }`}
            aria-hidden={currentTab !== 'search' || Boolean(topDetail)}
          >
            <SearchPage query={searchQuery} onQueryChange={setSearchQuery} />
          </div>

          {/* Active Detail Route from Navigation Stack */}
          {topDetail && (
            <div
              ref={detailStageRef}
              key={transitionKey}
              onTouchStart={handleDetailTouchStart}
              onTouchMove={handleDetailTouchMove}
              onTouchEnd={handleDetailTouchEnd}
              onTouchCancel={handleDetailTouchEnd}
              className={`absolute inset-0 z-10 bg-dark-surface overflow-y-auto no-scrollbar ${
                direction === 'backward' ? 'nav-enter-backward' : 'nav-enter-forward'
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
      </div>

      {/* FOOTER: Mobile 2-Tier Floating Dock vs Desktop Glass PlayerDock */}
      {isMobile ? (
        <div className="fixed bottom-0 left-0 right-0 z-30 w-full max-w-lg mx-auto px-4 pb-[calc(14px+var(--sab,0px))] pt-3 bg-gradient-to-t from-dark-surface via-dark-surface/90 to-transparent pointer-events-none">
          <div className="flex flex-col gap-gutter-sm pointer-events-auto">
            <MobileMiniPlayer />
            <BottomNav currentTab={currentTab} onSelectTab={handleSelectTab} />
          </div>
        </div>
      ) : (
        <>
          <PlayerBar />
          <RightDrawer />
        </>
      )}

      {/* IMMERSIVE NOW PLAYING OVERLAY */}
      <ImmersiveNowPlaying />

      {/* GLOBAL MODALS */}
      <SettingsModal />
      <EqualizerModal />
      <WaveSettingsModal />
      <WhatsNewModal />
      <YearRecapModal />
    </div>
  );
}

export default App;
