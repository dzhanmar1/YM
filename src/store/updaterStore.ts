import { create } from 'zustand';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import * as api from '../api';
import type { AppUpdateInfo } from '../types';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'error';

interface UpdaterState {
  status: UpdateStatus;
  updateInfo: AppUpdateInfo | null;
  progress: number;
  downloadedInstallerPath: string | null;
  error: string | null;
  bannerDismissed: boolean;

  checkForUpdates: (silent?: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

let pendingTauriUpdate: any = null;

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  status: 'idle',
  updateInfo: null,
  progress: 0,
  downloadedInstallerPath: null,
  error: null,
  bannerDismissed: false,

  dismissBanner: () => set({ bannerDismissed: true }),

  checkForUpdates: async (silent = false) => {
    if (get().status === 'checking' || get().status === 'downloading') return;
    if (!silent) {
      set({ status: 'checking', error: null });
    }

    const currentVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.2.0';

    if (isTauri()) {
      try {
        const { check } = await import('@tauri-apps/plugin-updater');
        const update = await check({ timeout: 8000 });
        if (update) {
          pendingTauriUpdate = update;
          set({
            status: 'available',
            bannerDismissed: false,
            error: null,
            updateInfo: {
              current_version: update.currentVersion || currentVersion,
              latest_version: update.version,
              has_update: true,
              release_notes: update.body || '',
              published_at: update.date,
              source: 'tauri',
            },
          });
          return;
        }
      } catch {
        // Fallback smoothly to GitHub Releases API when pubkey/latest.json is not yet configured
        pendingTauriUpdate = null;
      }
    }

    try {
      const ghInfo = await api.checkGithubRelease();
      if (ghInfo.has_update) {
        set({
          status: 'available',
          updateInfo: ghInfo,
          bannerDismissed: false,
          error: null,
        });
      } else {
        set({
          status: silent ? 'idle' : 'up-to-date',
          updateInfo: ghInfo,
          error: null,
        });
      }
    } catch (err: any) {
      set({
        status: silent ? 'idle' : 'error',
        error: err?.message || 'Не удалось проверить обновления',
      });
    }
  },

  installUpdate: async () => {
    const { updateInfo, status } = get();
    if (!updateInfo || status === 'downloading') return;

    // Path A: Signed Tauri native updater
    if (pendingTauriUpdate && updateInfo.source === 'tauri' && isTauri()) {
      set({ status: 'downloading', progress: 0, error: null });
      let downloaded = 0;
      let total = 0;
      try {
        await pendingTauriUpdate.downloadAndInstall((event: any) => {
          if (event.event === 'Started') {
            total = event.data?.contentLength || 0;
          } else if (event.event === 'Progress') {
            downloaded += event.data?.chunkLength || 0;
            const pct = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 50;
            set({ progress: pct });
          } else if (event.event === 'Finished') {
            set({ progress: 100 });
          }
        });
        set({ status: 'ready', progress: 100 });
        const { relaunch } = await import('@tauri-apps/plugin-process');
        await relaunch();
        return;
      } catch (err: any) {
        set({
          status: 'error',
          error: err?.message || 'Ошибка установки обновления Tauri',
        });
        return;
      }
    }

    // Path B: GitHub Release direct asset download or external browser page
    if (isTauri() && updateInfo.download_url && updateInfo.asset_name) {
      set({ status: 'downloading', progress: 0, error: null });
      let unlisten: (() => void) | null = null;
      try {
        unlisten = await listen<{ percent: number }>('update-download-progress', (event) => {
          set({ progress: Math.min(100, Math.max(0, event.payload?.percent ?? 0)) });
        });
        const savedPath = await api.downloadReleaseAsset(
          updateInfo.download_url,
          updateInfo.asset_name
        );
        set({ status: 'ready', progress: 100, downloadedInstallerPath: savedPath });
      } catch (err: any) {
        set({
          status: 'error',
          error: err?.message || 'Не удалось скачать установщик',
        });
      } finally {
        if (unlisten) unlisten();
      }
      return;
    }

    const targetUrl = updateInfo.html_url || 'https://github.com/dzhanmar1/YM/releases';
    if (isTauri()) {
      await openUrl(targetUrl).catch(() => window.open(targetUrl, '_blank'));
    } else {
      window.open(targetUrl, '_blank');
    }
  },
}));
