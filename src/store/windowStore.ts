import { create } from 'zustand';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';
import { ViewMode, SceneMode, AudioQuality } from '../types';
import { setAudioQuality as apiSetQuality, getAudioQuality as apiGetQuality } from '../api';

export type CrossfadeDuration = 0 | 3 | 5 | 8;

function readSavedCrossfade(): CrossfadeDuration {
  if (typeof window === 'undefined') return 0;
  try {
    const val = Number(localStorage.getItem('ym_crossfade_seconds') || '0');
    return val === 3 || val === 5 || val === 8 ? val : 0;
  } catch {
    return 0;
  }
}

interface WindowState {
  viewMode: ViewMode;
  alwaysOnTop: boolean;
  isIdle: boolean;
  miniKaraoke: boolean;
  sceneMode: SceneMode;
  audioQuality: AudioQuality;
  waveSettingsOpen: boolean;
  studioPlayerOpen: boolean;
  nowPlayingOpen: boolean;
  zenStageOpen: boolean;
  sideDrawer: 'lyrics' | 'queue' | 'history' | null;
  settingsOpen: boolean;
  yearRecapOpen: boolean;
  closeToTray: boolean;
  redWatchEnabled: boolean;
  hapticsEnabled: boolean;
  sidebarCollapsed: boolean;
  dynamicAccentEnabled: boolean;
  winterSnowEnabled: boolean;
  crossfadeSeconds: CrossfadeDuration;
  normalizeVolume: boolean;
  discordRpcEnabled: boolean;
  discordClientId: string;
  desktopMiniMode: boolean;
  landscapeAutoZen: boolean;

  setViewMode: (mode: ViewMode) => Promise<void>;
  setAlwaysOnTop: (always: boolean) => Promise<void>;
  setIsIdle: (idle: boolean) => void;
  toggleMiniKaraoke: () => Promise<void>;
  setSceneMode: (mode: SceneMode) => void;
  setAudioQuality: (quality: AudioQuality) => Promise<void>;
  setWaveSettingsOpen: (open: boolean) => void;
  setStudioPlayerOpen: (open: boolean) => void;
  setNowPlayingOpen: (open: boolean) => void;
  setZenStageOpen: (open: boolean) => void;
  setSideDrawer: (drawer: 'lyrics' | 'queue' | 'history' | null) => void;
  setSettingsOpen: (open: boolean) => void;
  setYearRecapOpen: (open: boolean) => void;
  setCloseToTray: (closeToTray: boolean) => void;
  setRedWatchEnabled: (enabled: boolean) => void;
  setHapticsEnabled: (enabled: boolean) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setDynamicAccentEnabled: (enabled: boolean) => void;
  setWinterSnowEnabled: (enabled: boolean) => void;
  setCrossfadeSeconds: (seconds: CrossfadeDuration) => void;
  setNormalizeVolume: (enabled: boolean) => void;
  setDiscordRpcEnabled: (enabled: boolean) => void;
  setDiscordClientId: (id: string) => void;
  setDesktopMiniMode: (enabled: boolean) => void;
  setLandscapeAutoZen: (enabled: boolean) => void;
  initWindow: () => Promise<void>;
}

export const useWindowStore = create<WindowState>((set, get) => ({
  viewMode: 'full',
  alwaysOnTop: false,
  isIdle: false,
  miniKaraoke: false,
  sceneMode: 'default',
  audioQuality: 'hq_320',
  waveSettingsOpen: false,
  studioPlayerOpen: false,
  nowPlayingOpen: false,
  zenStageOpen: false,
  sideDrawer: null,
  settingsOpen: false,
  yearRecapOpen: false,
  setSideDrawer: (sideDrawer) => set({ sideDrawer }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setYearRecapOpen: (yearRecapOpen) => set({ yearRecapOpen }),
  setNowPlayingOpen: (nowPlayingOpen) => set({ nowPlayingOpen, studioPlayerOpen: nowPlayingOpen }),
  setZenStageOpen: (zenStageOpen) => set({ zenStageOpen }),
  closeToTray: typeof window !== 'undefined' ? localStorage.getItem('ym_close_to_tray') !== 'false' : true,
  setCloseToTray: (closeToTray: boolean) => {
    try {
      localStorage.setItem('ym_close_to_tray', String(closeToTray));
    } catch {}
    set({ closeToTray });
  },
  redWatchEnabled: typeof window !== 'undefined' ? localStorage.getItem('ym_redwatch_enabled') === 'true' : false,
  setRedWatchEnabled: (redWatchEnabled: boolean) => {
    try {
      localStorage.setItem('ym_redwatch_enabled', String(redWatchEnabled));
    } catch {}
    set({ redWatchEnabled });
  },
  hapticsEnabled: typeof window !== 'undefined' ? localStorage.getItem('ym_haptics_enabled') !== 'false' : true,
  setHapticsEnabled: (hapticsEnabled: boolean) => {
    try {
      localStorage.setItem('ym_haptics_enabled', String(hapticsEnabled));
    } catch {}
    set({ hapticsEnabled });
  },
  sidebarCollapsed: typeof window !== 'undefined' ? localStorage.getItem('ym_sidebar_collapsed') === 'true' : false,
  setSidebarCollapsed: (sidebarCollapsed: boolean) => {
    try {
      localStorage.setItem('ym_sidebar_collapsed', String(sidebarCollapsed));
    } catch {}
    set({ sidebarCollapsed });
  },
  dynamicAccentEnabled:
    typeof window !== 'undefined' ? localStorage.getItem('ym_dynamic_accent_enabled') !== 'false' : true,
  setDynamicAccentEnabled: (dynamicAccentEnabled: boolean) => {
    try {
      localStorage.setItem('ym_dynamic_accent_enabled', String(dynamicAccentEnabled));
    } catch {}
    set({ dynamicAccentEnabled });
  },
  winterSnowEnabled:
    typeof window !== 'undefined' ? localStorage.getItem('ym_winter_snow_enabled') !== 'false' : true,
  setWinterSnowEnabled: (winterSnowEnabled: boolean) => {
    try {
      localStorage.setItem('ym_winter_snow_enabled', String(winterSnowEnabled));
    } catch {}
    set({ winterSnowEnabled });
  },
  crossfadeSeconds: readSavedCrossfade(),
  setCrossfadeSeconds: (crossfadeSeconds: CrossfadeDuration) => {
    try {
      localStorage.setItem('ym_crossfade_seconds', String(crossfadeSeconds));
    } catch {}
    set({ crossfadeSeconds });
  },
  normalizeVolume:
    typeof window !== 'undefined' ? localStorage.getItem('ym_normalize_volume') === 'true' : false,
  setNormalizeVolume: (normalizeVolume: boolean) => {
    try {
      localStorage.setItem('ym_normalize_volume', String(normalizeVolume));
    } catch {}
    set({ normalizeVolume });
  },
  discordRpcEnabled:
    typeof window !== 'undefined' ? localStorage.getItem('ym_discord_rpc_enabled') === 'true' : false,
  setDiscordRpcEnabled: (discordRpcEnabled: boolean) => {
    try {
      localStorage.setItem('ym_discord_rpc_enabled', String(discordRpcEnabled));
    } catch {}
    set({ discordRpcEnabled });
  },
  discordClientId:
    typeof window !== 'undefined' ? localStorage.getItem('ym_discord_client_id') || '' : '',
  setDiscordClientId: (discordClientId: string) => {
    const clean = discordClientId.trim();
    try {
      localStorage.setItem('ym_discord_client_id', clean);
    } catch {}
    set({ discordClientId: clean });
  },
  desktopMiniMode: false,
  setDesktopMiniMode: (desktopMiniMode: boolean) => set({ desktopMiniMode }),
  landscapeAutoZen:
    typeof window !== 'undefined' ? localStorage.getItem('ym_landscape_auto_zen') !== 'false' : true,
  setLandscapeAutoZen: (landscapeAutoZen: boolean) => {
    try {
      localStorage.setItem('ym_landscape_auto_zen', String(landscapeAutoZen));
    } catch {}
    set({ landscapeAutoZen });
  },

  setViewMode: async (mode: ViewMode) => {
    set({ viewMode: mode, isIdle: false });

    if (!isTauri()) return;

    try {
      const appWin = getCurrentWindow();
      if (mode === 'full') {
        await appWin.setAlwaysOnTop(false);
        await appWin.setResizable(true);
        await appWin.setSize(new LogicalSize(1200, 780));
        await appWin.center();
        set({ alwaysOnTop: false });
      } else if (mode === 'mini') {
        const height = get().miniKaraoke ? 300 : 150;
        await appWin.setAlwaysOnTop(true);
        await appWin.setResizable(false);
        await appWin.setSize(new LogicalSize(380, height));
        set({ alwaysOnTop: true });
      } else if (mode === 'docked') {
        await appWin.setAlwaysOnTop(true);
        await appWin.setResizable(false);
        await appWin.setSize(new LogicalSize(64, 64));
        set({ alwaysOnTop: true });
      }
    } catch (e) {
      console.warn('Tauri window API not available in browser mode:', e);
    }
  },

  setAlwaysOnTop: async (always: boolean) => {
    if (!isTauri()) {
      set({ alwaysOnTop: always });
      return;
    }
    try {
      const appWin = getCurrentWindow();
      await appWin.setAlwaysOnTop(always);
      set({ alwaysOnTop: always });
    } catch (e) {
      console.warn('Failed to set always on top:', e);
    }
  },

  setIsIdle: (isIdle: boolean) => set({ isIdle }),

  toggleMiniKaraoke: async () => {
    const next = !get().miniKaraoke;
    set({ miniKaraoke: next });

    if (get().viewMode === 'mini' && isTauri()) {
      try {
        const appWin = getCurrentWindow();
        await appWin.setSize(new LogicalSize(380, next ? 300 : 150));
      } catch (e) {
        console.warn('Failed to resize mini window for karaoke:', e);
      }
    }
  },

  setSceneMode: (mode: SceneMode) => {
    set({ sceneMode: mode });
  },

  setAudioQuality: async (quality: AudioQuality) => {
    set({ audioQuality: quality });
    try {
      await apiSetQuality(quality);
    } catch (e) {
      console.error('Failed to set audio quality:', e);
    }
  },

  setWaveSettingsOpen: (waveSettingsOpen: boolean) => set({ waveSettingsOpen }),
  setStudioPlayerOpen: (studioPlayerOpen: boolean) => set({ studioPlayerOpen, nowPlayingOpen: studioPlayerOpen }),

  initWindow: async () => {
    try {
      const q = await apiGetQuality();
      if (q && ['hq_320', 'medium_192', 'low_128', 'lossless'].includes(q)) {
        set({ audioQuality: q as AudioQuality });
      }
    } catch (e) {
      console.warn('Failed to initialize audio quality:', e);
    }
  },
}));
