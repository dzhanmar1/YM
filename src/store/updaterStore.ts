import { create } from 'zustand';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import * as api from '../api';
import { getChangelogForVersion } from '../data/changelog';
import type { AppUpdateInfo } from '../types';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'error';

function isNewerSemver(current: string, latest: string): boolean {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^[vV]/, '')
      .split(/[-+]/)[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const c = parse(current);
  const l = parse(latest);
  const len = Math.max(c.length, l.length);
  for (let i = 0; i < len; i++) {
    if ((l[i] || 0) > (c[i] || 0)) return true;
    if ((l[i] || 0) < (c[i] || 0)) return false;
  }
  return false;
}

function formatChangelogNotes(version: string): string {
  const entry = getChangelogForVersion(version);
  if (!entry) return '';
  const parts: string[] = [entry.title];
  if (entry.added?.length) parts.push('\nНовое:\n• ' + entry.added.join('\n• '));
  if (entry.improved?.length) parts.push('\nУлучшения:\n• ' + entry.improved.join('\n• '));
  if (entry.fixed?.length) parts.push('\nИсправления:\n• ' + entry.fixed.join('\n• '));
  return parts.join('\n');
}

interface UpdaterState {
  status: UpdateStatus;
  updateInfo: AppUpdateInfo | null;
  progress: number;
  downloadedInstallerPath: string | null;
  error: string | null;
  bannerDismissed: boolean;
  whatsNewOpen: boolean;
  whatsNewMode: 'update' | 'changelog';

  openWhatsNew: (mode?: 'update' | 'changelog') => void;
  closeWhatsNew: () => void;
  markVersionSeen: () => void;
  checkPwaUpdate: (silent?: boolean) => Promise<void>;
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
  whatsNewOpen: false,
  whatsNewMode: 'changelog',

  openWhatsNew: (mode = 'changelog') => set({ whatsNewOpen: true, whatsNewMode: mode }),

  closeWhatsNew: () => {
    get().markVersionSeen();
    set({ whatsNewOpen: false });
  },

  markVersionSeen: () => {
    const currentVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.2.2';
    try {
      localStorage.setItem('ym_last_seen_version', currentVersion);
    } catch {}
  },

  dismissBanner: () => set({ bannerDismissed: true }),

  checkPwaUpdate: async (silent = false) => {
    if (isTauri()) return;
    if (get().status === 'checking' || get().status === 'downloading') return;
    if (!silent) {
      set({ status: 'checking', error: null });
    }

    const currentVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.2.2';

    try {
      const reg = window.__YM_SW_REG__ || (await navigator.serviceWorker?.getRegistration?.());
      if (reg) {
        await reg.update().catch(() => {});
      }

      let serverVersion = currentVersion;
      let serverHasNewer = false;

      try {
        const resp = await fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store' });
        if (resp.ok) {
          const data = await resp.json();
          if (data?.version) {
            serverVersion = String(data.version);
            serverHasNewer = isNewerSemver(currentVersion, serverVersion);
          }
        }
      } catch {}

      const swWaiting = Boolean(reg?.waiting);

      if (serverHasNewer || swWaiting) {
        const targetVer = serverHasNewer ? serverVersion : currentVersion;
        set({
          status: 'available',
          bannerDismissed: false,
          error: null,
          updateInfo: {
            current_version: currentVersion,
            latest_version: targetVer,
            has_update: true,
            release_notes:
              formatChangelogNotes(targetVer) ||
              'Доступна обновлённая веб-версия YM. Нажмите «Обновить сейчас», чтобы применить изменения без перезапуска.',
            source: 'pwa',
          },
        });
        return;
      }

      set({
        status: silent ? 'idle' : 'up-to-date',
        error: null,
        updateInfo: {
          current_version: currentVersion,
          latest_version: currentVersion,
          has_update: false,
          release_notes: '',
          source: 'pwa',
        },
      });
    } catch (err: any) {
      set({
        status: silent ? 'idle' : 'error',
        error: err?.message || 'Не удалось проверить обновления PWA',
      });
    }
  },

  checkForUpdates: async (silent = false) => {
    if (!isTauri()) {
      await get().checkPwaUpdate(silent);
      return;
    }

    if (get().status === 'checking' || get().status === 'downloading') return;
    if (!silent) {
      set({ status: 'checking', error: null });
    }

    const currentVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.2.2';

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
            release_notes: update.body || formatChangelogNotes(update.version) || '',
            published_at: update.date,
            source: 'tauri',
          },
        });
        return;
      }
    } catch {
      pendingTauriUpdate = null;
    }

    try {
      const ghInfo = await api.checkGithubRelease();
      if (ghInfo.has_update) {
        set({
          status: 'available',
          updateInfo: {
            ...ghInfo,
            release_notes: ghInfo.release_notes || formatChangelogNotes(ghInfo.latest_version) || '',
          },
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

    // Path 0: PWA instant update (skipWaiting + clear stale caches + reload)
    if (!isTauri() || updateInfo.source === 'pwa') {
      set({ status: 'downloading', progress: 60, error: null });
      try {
        if (window.__YM_APPLY_PWA_UPDATE__) {
          await window.__YM_APPLY_PWA_UPDATE__();
        } else {
          window.location.reload();
        }
      } catch {
        window.location.reload();
      }
      return;
    }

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
      openUrl(targetUrl).catch(() => window.open(targetUrl, '_blank'));
    } else {
      window.open(targetUrl, '_blank');
    }
  },
}));
