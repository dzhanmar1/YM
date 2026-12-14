import { useEffect, useState } from 'react';
import {
  Database,
  LogOut,
  Trash2,
  ShieldCheck,
  Check,
  Sliders,
  Keyboard,
  History,
  Monitor,
  Info,
  Radio,
  Download,
  RefreshCw,
  ExternalLink,
  Loader2,
  Vibrate,
  Palette,
  Snowflake,
  AudioWaveform,
  MessageSquare,
  ShieldOff,
  Smartphone,
} from 'lucide-react';
import * as api from '../api';
import { triggerHaptic } from '../utils/haptics';
import { isTauri } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useAuthStore } from '../store/authStore';
import { useWindowStore } from '../store/windowStore';
import { useEqualizerStore } from '../store/equalizerStore';
import { usePlayerStore } from '../store/playerStore';
import { useUpdaterStore } from '../store/updaterStore';
import { useCensorStore } from '../store/censorStore';
import { useViewportMode } from '../hooks/useIsMobile';
import { usePwaInstall } from '../hooks/usePwaInstall';
import type { CacheMode, CacheStats, AudioQuality } from '../types';

export function SettingsPage() {
  const { isMobile, isMobileLandscape } = useViewportMode();
  const { isInstallable, isInstalled, promptInstall } = usePwaInstall();
  const status = useAuthStore((s) => s.status);
  const logout = useAuthStore((s) => s.logout);

  const audioQuality = useWindowStore((s) => s.audioQuality);
  const setAudioQuality = useWindowStore((s) => s.setAudioQuality);
  const closeToTray = useWindowStore((s) => s.closeToTray);
  const setCloseToTray = useWindowStore((s) => s.setCloseToTray);
  const redWatchEnabled = useWindowStore((s) => s.redWatchEnabled);
  const setRedWatchEnabled = useWindowStore((s) => s.setRedWatchEnabled);
  const hapticsEnabled = useWindowStore((s) => s.hapticsEnabled);
  const setHapticsEnabled = useWindowStore((s) => s.setHapticsEnabled);
  const landscapeAutoZen = useWindowStore((s) => s.landscapeAutoZen);
  const setLandscapeAutoZen = useWindowStore((s) => s.setLandscapeAutoZen);
  const dynamicAccentEnabled = useWindowStore((s) => s.dynamicAccentEnabled);
  const setDynamicAccentEnabled = useWindowStore((s) => s.setDynamicAccentEnabled);
  const winterSnowEnabled = useWindowStore((s) => s.winterSnowEnabled);
  const setWinterSnowEnabled = useWindowStore((s) => s.setWinterSnowEnabled);
  const crossfadeSeconds = useWindowStore((s) => s.crossfadeSeconds);
  const setCrossfadeSeconds = useWindowStore((s) => s.setCrossfadeSeconds);
  const normalizeVolume = useWindowStore((s) => s.normalizeVolume);
  const setNormalizeVolume = useWindowStore((s) => s.setNormalizeVolume);
  const discordRpcEnabled = useWindowStore((s) => s.discordRpcEnabled);
  const setDiscordRpcEnabled = useWindowStore((s) => s.setDiscordRpcEnabled);
  const discordClientId = useWindowStore((s) => s.discordClientId);
  const setDiscordClientId = useWindowStore((s) => s.setDiscordClientId);

  const setEqModalOpen = useEqualizerStore((s) => s.setModalOpen);

  const historyCount = usePlayerStore((s) => s.history.length);
  const clearHistory = usePlayerStore((s) => s.clearHistory);

  const updateStatus = useUpdaterStore((s) => s.status);
  const updateInfo = useUpdaterStore((s) => s.updateInfo);
  const updateProgress = useUpdaterStore((s) => s.progress);
  const updateError = useUpdaterStore((s) => s.error);
  const downloadedInstallerPath = useUpdaterStore((s) => s.downloadedInstallerPath);
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);
  const installUpdate = useUpdaterStore((s) => s.installUpdate);
  const openWhatsNew = useUpdaterStore((s) => s.openWhatsNew);

  const censorEnabled = useCensorStore((s) => s.enabled);
  const setCensorEnabled = useCensorStore((s) => s.setEnabled);
  const censorDbLoaded = useCensorStore((s) => s.dbLoaded);
  const censorDbLoading = useCensorStore((s) => s.dbLoading);
  const censorTrackCount = useCensorStore((s) => s.trackCount);
  const censorAlbumCount = useCensorStore((s) => s.albumCount);
  const censorLastUpdated = useCensorStore((s) => s.lastUpdated);
  const censorError = useCensorStore((s) => s.error);
  const refreshCensorDb = useCensorStore((s) => s.refreshDb);

  const formattedCensorUpdated = censorLastUpdated
    ? new Date(censorLastUpdated).toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.2.2';

  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [clearing, setClearing] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [historyCleared, setHistoryCleared] = useState(false);

  useEffect(() => {
    loadStats();
  }, []);

  const [savingCacheSettings, setSavingCacheSettings] = useState(false);

  const loadStats = async () => {
    try {
      const stats = await api.getCacheStats();
      setCacheStats(stats);
    } catch (e) {
      console.error('Failed to load cache stats:', e);
    }
  };

  const handleCacheSettingsChange = async (mode: CacheMode, limitMb: number) => {
    setSavingCacheSettings(true);
    try {
      const updated = await api.setCacheSettings(mode, limitMb);
      setCacheStats(updated);
      usePlayerStore.getState().loadCachedTracks().catch(() => {});
    } catch (e) {
      console.error('Failed to update cache settings:', e);
    } finally {
      setSavingCacheSettings(false);
    }
  };

  const handleClearCache = async (keepPinned = false) => {
    setClearing(true);
    try {
      await api.clearCache(keepPinned);
      await loadStats();
      usePlayerStore.getState().loadCachedTracks().catch(() => {});
      setCleared(true);
      setTimeout(() => setCleared(false), 2000);
    } catch (e) {
      console.error('Failed to clear cache:', e);
    } finally {
      setClearing(false);
    }
  };

  const handleClearHistory = () => {
    clearHistory();
    setHistoryCleared(true);
    setTimeout(() => setHistoryCleared(false), 2000);
  };

  const shortcuts = [
    { keys: ['Пробел'], action: 'Воспроизведение / Пауза' },
    { keys: ['Shift', '→'], alt: 'N', action: 'Следующий трек' },
    { keys: ['Shift', '←'], alt: 'P', action: 'Предыдущий трек' },
    { keys: ['→'], action: 'Перемотка на 5 сек вперёд' },
    { keys: ['←'], action: 'Перемотка на 5 сек назад' },
    { keys: ['↑'], action: 'Увеличить громкость (+5%)' },
    { keys: ['↓'], action: 'Уменьшить громкость (-5%)' },
    { keys: ['L'], action: 'Поставить / снять лайк' },
    { keys: ['M'], action: 'Вкл / выкл звук (Mute)' },
    { keys: ['Esc'], action: 'Закрыть модальные окна' },
  ];

  return (
    <div
      className={`h-full flex flex-col gap-5 text-dark-on-surface select-none ${
        isMobile ? (isMobileLandscape ? 'p-4 pb-20' : 'p-4 pb-36') : 'p-6'
      }`}
    >
      {/* Account Section */}
      <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
        <div className="flex items-center gap-2 text-muted">
          <ShieldCheck size={16} className="text-accent" />
          <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
            Аккаунт Яндекс
          </h2>
        </div>

        <div className="flex items-center justify-between">
          <div className="flex flex-col min-w-0">
            <span className="font-headline text-title-md text-dark-on-surface font-semibold truncate">
              {status?.name || status?.login || 'Пользователь'}
            </span>
            <span className="font-mono text-label-xs text-muted">
              UID: {status?.uid || '—'}
            </span>
          </div>

          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg border border-dark-outline-variant text-muted hover:text-dark-on-surface bg-dark-surface-container text-label-sm active:scale-95 transition-[color,border-color,transform] cursor-pointer"
          >
            <LogOut size={14} />
            <span>Выйти</span>
          </button>
        </div>
      </section>

      {/* Audio Quality & Equalizer Section */}
      <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sliders size={16} className="text-accent" />
            <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
              Качество звука и эквалайзер
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setEqModalOpen(true)}
            className="px-3 py-1 rounded-lg bg-accent/15 border border-accent/40 text-accent font-label text-label-sm font-semibold active:scale-95 transition-[background-color,transform] hover:bg-accent/25 cursor-pointer"
          >
            Эквалайзер
          </button>
        </div>

        <p className="font-body text-body-sm text-muted">
          Выберите предпочтительное качество входящего аудиопотока при загрузке с серверов Яндекс Музыки.
        </p>

        <div className="flex flex-col gap-2">
          {[
            {
              id: 'lossless',
              title: 'Lossless (FLAC / FLAC-MP4)',
              desc: 'Максимальное качество без потерь (подписка Плюс, кодек по платформе)',
            },
            {
              id: 'hq_320',
              title: 'Высокое качество (320 kbps)',
              desc: 'Чёткий звук MP3/AAC 320 kbps без избыточного трафика',
            },
            {
              id: 'medium_192',
              title: 'Оптимальное (192 kbps)',
              desc: 'Стандартный баланс скорости и детализации',
            },
            {
              id: 'low_128',
              title: 'Экономия трафика (128 kbps)',
              desc: 'Минимальный объем данных и быстрый запуск',
            },
          ].map((q) => {
            const isSelected = audioQuality === q.id;
            return (
              <div
                key={q.id}
                onClick={() => setAudioQuality(q.id as AudioQuality)}
                className={`flex items-center justify-between p-3 rounded-lg border cursor-pointer active:scale-[0.99] transition-[background-color,border-color,color,transform] ${
                  isSelected
                    ? 'bg-accent/15 border-accent text-dark-on-surface shadow-sm'
                    : 'bg-dark-surface-container/50 border-dark-outline-variant/40 text-muted hover:border-dark-on-surface/40'
                }`}
              >
                <div className="flex flex-col min-w-0">
                  <span
                    className={`font-title text-title-sm truncate ${
                      isSelected ? 'text-accent font-semibold' : 'text-dark-on-surface'
                    }`}
                  >
                    {q.title}
                  </span>
                  <span className="font-body text-label-xs text-muted truncate">{q.desc}</span>
                </div>

                {isSelected && <Check size={16} className="text-accent shrink-0 ml-2" />}
              </div>
            );
          })}
        </div>
      </section>

      {/* FckCensor: Anti-Censorship & Restored Tracks Section */}
      <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldOff size={16} className="text-accent" />
            <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
              Антицензура и удалённые треки (FckCensor)
            </h2>
          </div>
          <span
            className={`px-2 py-0.5 rounded font-mono text-[10px] border ${
              censorEnabled
                ? 'bg-accent/15 border-accent/40 text-accent font-semibold'
                : 'bg-dark-surface-container border-dark-outline-variant text-muted'
            }`}
          >
            {censorEnabled ? 'Активно' : 'Выкл'}
          </span>
        </div>

        <div
          onClick={() => {
            const next = !censorEnabled;
            setCensorEnabled(next);
            triggerHaptic('selection');
          }}
          className="flex items-center justify-between p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40 cursor-pointer spring-press"
        >
          <div className="min-w-0">
            <span className="font-title text-title-sm text-dark-on-surface">
              Автозамена зацензуренных и удалённых треков
            </span>
            <p className="font-body text-label-xs text-muted mt-0.5">
              Подменяет треки с запикиваниями и восстанавливает удалённые композиции из базы FckCensor. Заменённые треки помечаются звёздочкой <span className="text-accent font-bold">*</span> — в плеере всегда можно в 1 клик переключиться обратно на оригинал Яндекса.
            </p>
          </div>

          <div
            className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ml-4 ${
              censorEnabled ? 'bg-accent' : 'bg-dark-surface-container-highest'
            }`}
          >
            <div
              className={`w-4 h-4 rounded-full bg-dark-on-surface absolute top-1 transition-transform ${
                censorEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40">
          <div className="flex flex-col min-w-0">
            <span className="font-title text-title-sm text-dark-on-surface truncate">
              {censorDbLoading && !censorDbLoaded
                ? 'Загрузка базы FckCensor...'
                : censorDbLoaded
                ? `В базе ${censorTrackCount.toLocaleString('ru-RU')} треков${
                    censorAlbumCount > 0 ? ` · ${censorAlbumCount} альб.` : ''
                  }`
                : 'База ещё не загружена'}
            </span>
            <span className="font-mono text-label-xs text-muted truncate">
              {formattedCensorUpdated
                ? `Обновлено: ${formattedCensorUpdated}`
                : 'Кэш обновляется автоматически раз в 6 часов'}
            </span>
            {censorError && (
              <span className="font-body text-label-xs text-rose-400 mt-0.5 break-words">
                {censorError}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              refreshCensorDb(true);
            }}
            disabled={censorDbLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dark-outline-variant text-dark-on-surface hover:border-accent/50 bg-dark-surface-container text-label-sm active:scale-95 transition-[border-color,color,transform] disabled:opacity-50 shrink-0 self-start sm:self-center cursor-pointer"
          >
            {censorDbLoading ? (
              <Loader2 size={14} className="animate-spin text-accent" />
            ) : (
              <RefreshCw size={14} />
            )}
            <span>{censorDbLoading ? 'Обновление...' : 'Обновить базу'}</span>
          </button>
        </div>
      </section>

      {/* Playback History Section */}
      <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
        <div className="flex items-center gap-2">
          <History size={16} className="text-accent" />
          <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
            История воспроизведения
          </h2>
        </div>

        <p className="font-body text-body-sm text-muted">
          Приложение сохраняет последние прослушанные треки для быстрого доступа и восстановления контекста.
        </p>

        <div className="flex items-center justify-between p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40">
          <div className="flex flex-col min-w-0">
            <span className="font-title text-title-sm text-dark-on-surface truncate">
              {historyCount > 0 ? `${historyCount} треков сохранено` : 'История пуста'}
            </span>
            <span className="font-body text-label-xs text-muted truncate">
              Хранится локально в кэше текущей сессии
            </span>
          </div>

          <button
            type="button"
            onClick={handleClearHistory}
            disabled={historyCount === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dark-outline-variant text-muted hover:text-dark-on-surface bg-dark-surface-container text-label-sm active:scale-95 transition-[color,border-color,transform] disabled:opacity-40 cursor-pointer"
          >
            {historyCleared ? (
              <>
                <Check size={14} className="text-accent" />
                <span className="text-accent">Очищено</span>
              </>
            ) : (
              <>
                <Trash2 size={14} />
                <span>Очистить</span>
              </>
            )}
          </button>
        </div>
      </section>

      {/* Disk Cache Section */}
      <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database size={16} className="text-accent" />
            <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
              Локальный аудио-кэш и хранилище
            </h2>
          </div>
          {savingCacheSettings && <Loader2 size={14} className="animate-spin text-accent" />}
        </div>

        <p className="font-body text-body-sm text-muted">
          Управляйте тем, какие треки сохраняются на диск для мгновенного запуска без трафика. Любой трек можно дополнительно закрепить вручную иконкой загрузки — закреплённые треки не удаляются автоочисткой.
        </p>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40">
          <div className="flex flex-col min-w-0 gap-0.5">
            <span className="font-title text-title-sm text-dark-on-surface truncate">
              {cacheStats ? `${cacheStats.count} треков сохранено` : 'Загрузка статистики...'}
            </span>
            <span className="font-mono text-label-xs text-muted truncate">
              Размер на диске: {cacheStats?.formatted_size || '0 байт'}
              {cacheStats && (cacheStats.pinned_count ?? 0) > 0
                ? ` • Вручную: ${cacheStats.pinned_count} (${cacheStats.formatted_pinned_size || '0 байт'})`
                : ' • Аудиофайлы на диске'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isTauri() && (cacheStats?.pinned_count ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => handleClearCache(true)}
                disabled={clearing || (cacheStats?.count ?? 0) <= (cacheStats?.pinned_count ?? 0)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dark-outline-variant text-muted hover:text-dark-on-surface bg-dark-surface-container text-label-sm active:scale-95 transition-[color,border-color,transform] disabled:opacity-40 cursor-pointer"
                title="Удалить только автокэш, оставив вручную сохранённые треки"
              >
                <Trash2 size={13} />
                <span>Автокэш</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleClearCache(false)}
              disabled={clearing || cacheStats?.count === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dark-outline-variant text-muted hover:text-dark-on-surface bg-dark-surface-container text-label-sm active:scale-95 transition-[color,border-color,transform] disabled:opacity-40 cursor-pointer"
            >
              {cleared ? (
                <>
                  <Check size={14} className="text-accent" />
                  <span className="text-accent">Очищено</span>
                </>
              ) : (
                <>
                  <Trash2 size={14} />
                  <span>{clearing ? 'Очистка...' : 'Очистить всё'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {isTauri() && (
          <div className="flex flex-col gap-3 pt-1">
            {/* Auto-cache mode */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-dark-surface-container/40 border border-dark-outline-variant/30">
              <div className="min-w-0">
                <span className="font-title text-title-sm text-dark-on-surface">
                  Режим автокэширования
                </span>
                <p className="font-body text-label-xs text-muted mt-0.5">
                  Какие треки сохранять автоматически при прослушивании
                </p>
              </div>
              <div className="inline-flex flex-wrap items-center p-1 rounded-xl bg-dark-surface-container border border-dark-outline-variant/50 gap-1 shrink-0 self-start sm:self-center">
                {(
                  [
                    { id: 'liked_only', label: 'Только любимые' },
                    { id: 'all', label: 'Все треки' },
                    { id: 'manual', label: 'Только вручную' },
                  ] as const
                ).map((opt) => {
                  const curMode = (cacheStats?.cache_mode as CacheMode) || 'liked_only';
                  const curLimit = cacheStats?.cache_limit_mb ?? 2048;
                  const active = curMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={savingCacheSettings}
                      onClick={() => {
                        triggerHaptic('selection');
                        handleCacheSettingsChange(opt.id, curLimit);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-accent text-white shadow-sm'
                          : 'text-muted hover:text-dark-on-surface'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Auto-cache disk limit */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-dark-surface-container/40 border border-dark-outline-variant/30">
              <div className="min-w-0">
                <span className="font-title text-title-sm text-dark-on-surface">
                  Лимит автокэша на диске
                </span>
                <p className="font-body text-label-xs text-muted mt-0.5">
                  При превышении старые треки удаляются автоматически (кроме закреплённых вручную)
                </p>
              </div>
              <div className="inline-flex flex-wrap items-center p-1 rounded-xl bg-dark-surface-container border border-dark-outline-variant/50 gap-1 shrink-0 self-start sm:self-center">
                {(
                  [
                    { mb: 512, label: '500 МБ' },
                    { mb: 1024, label: '1 ГБ' },
                    { mb: 2048, label: '2 ГБ' },
                    { mb: 5120, label: '5 ГБ' },
                    { mb: 0, label: 'Без лимита' },
                  ] as const
                ).map((opt) => {
                  const curMode = (cacheStats?.cache_mode as CacheMode) || 'liked_only';
                  const curLimit = cacheStats?.cache_limit_mb ?? 2048;
                  const active = curLimit === opt.mb;
                  return (
                    <button
                      key={opt.mb}
                      type="button"
                      disabled={savingCacheSettings}
                      onClick={() => {
                        triggerHaptic('selection');
                        handleCacheSettingsChange(curMode, opt.mb);
                      }}
                      className={`px-2.5 py-1 rounded-lg font-mono text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-accent text-white shadow-sm'
                          : 'text-muted hover:text-dark-on-surface'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* PWA Installation Card (Web mode) */}
      {(isInstallable || isInstalled) && (
        <section className="bg-dark-surface-container-low border border-accent/40 rounded-xl p-4 sm:p-5 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Download size={16} className="text-accent" />
              <h2 className="font-label text-label-xs uppercase tracking-wider text-accent font-bold">
                {isInstalled ? 'Приложение установлено' : 'Установить приложение (PWA)'}
              </h2>
            </div>
            <p className="font-body text-body-sm text-muted">
              {isInstalled
                ? 'Вы используете автономную PWA версию YM на главном экране.'
                : 'Установите YM на главный экран или рабочий стол для быстрого запуска, фонового воспроизведения и управления с экрана блокировки.'}
            </p>
          </div>

          {isInstallable && (
            <button
              type="button"
              onClick={() => promptInstall()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-accent text-dark-surface font-headline font-bold text-label-sm shadow-md active:scale-95 transition-transform shrink-0 cursor-pointer"
            >
              <Download size={14} />
              <span>Установить</span>
            </button>
          )}
        </section>
      )}

      {/* Desktop Only: Behavior & Hotkeys */}
      {!isMobile && (
        <>
          {/* Keyboard Shortcuts Section */}
          <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-5 flex flex-col gap-3.5">
            <div className="flex items-center gap-2">
              <Keyboard size={16} className="text-accent" />
              <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
                Горячие клавиши
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {shortcuts.map((sc, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between p-2.5 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40"
                >
                  <span className="font-body text-body-sm text-muted">{sc.action}</span>
                  <div className="flex items-center gap-1">
                    {sc.keys.map((k, ki) => (
                      <kbd
                        key={ki}
                        className="px-2 py-0.5 rounded bg-dark-surface-container-high border border-dark-outline-variant font-mono text-[11px] text-dark-on-surface"
                      >
                        {k}
                      </kbd>
                    ))}
                    {sc.alt && (
                      <>
                        <span className="font-body text-[11px] text-muted">/</span>
                        <kbd className="px-2 py-0.5 rounded bg-dark-surface-container-high border border-dark-outline-variant font-mono text-[11px] text-dark-on-surface">
                          {sc.alt}
                        </kbd>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Behavior Section */}
          <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-5 flex flex-col gap-3.5">
            <div className="flex items-center gap-2">
              <Monitor size={16} className="text-accent" />
              <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
                Поведение приложения
              </h2>
            </div>

            <div
              onClick={() => setCloseToTray(!closeToTray)}
              className="flex items-center justify-between p-3.5 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40 cursor-pointer"
            >
              <div>
                <span className="font-title text-title-sm text-dark-on-surface">
                  Сворачивать в трей при закрытии окна
                </span>
                <p className="font-body text-label-xs text-muted mt-0.5">
                  При нажатии на крестик окно сворачивается в системный трей Windows, не прерывая воспроизведение
                </p>
              </div>

              <div
                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ml-4 ${
                  closeToTray ? 'bg-accent' : 'bg-dark-surface-container-highest'
                }`}
              >
                <div
                  className={`w-4 h-4 rounded-full bg-dark-on-surface absolute top-1 transition-transform ${
                    closeToTray ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </div>
            </div>
          </section>
        </>
      )}

      {/* Appearance & Dynamic Accent Section */}
      <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Palette size={16} className="text-accent" />
          <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
            Внешний вид
          </h2>
        </div>

        <div
          onClick={() => {
            const next = !dynamicAccentEnabled;
            setDynamicAccentEnabled(next);
            triggerHaptic('selection');
          }}
          className="flex items-center justify-between p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40 cursor-pointer spring-press"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="w-4 h-4 rounded-full shrink-0 border border-white/25 transition-colors duration-300"
              style={{
                backgroundColor: 'var(--accent)',
                boxShadow: '0 0 12px rgba(var(--accent-rgb), 0.55)',
              }}
            />
            <div className="min-w-0">
              <span className="font-title text-title-sm text-dark-on-surface">
                Динамический акцент из обложки
              </span>
              <p className="font-body text-label-xs text-muted mt-0.5">
                Подстраивает единый акцентный цвет всего приложения и ядра под обложку текущего трека (при выключении используется фирменный малиновый цвет)
              </p>
            </div>
          </div>

          <div
            className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ml-4 ${
              dynamicAccentEnabled ? 'bg-accent' : 'bg-dark-surface-container-highest'
            }`}
          >
            <div
              className={`w-4 h-4 rounded-full bg-dark-on-surface absolute top-1 transition-transform ${
                dynamicAccentEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </div>
        </div>

        <div
          onClick={() => {
            const next = !winterSnowEnabled;
            setWinterSnowEnabled(next);
            triggerHaptic('selection');
          }}
          className="flex items-center justify-between p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40 cursor-pointer spring-press"
        >
          <div className="flex items-center gap-3 min-w-0">
            <Snowflake size={16} className="text-sky-200 shrink-0" />
            <div className="min-w-0">
              <span className="font-title text-title-sm text-dark-on-surface">
                Зимний снег и иней
              </span>
              <p className="font-body text-label-xs text-muted mt-0.5">
                Лёгкий снегопад и тонкий морозный блик по верхней кромке карточек (автоматически скрывается в Zen-режиме)
              </p>
            </div>
          </div>

          <div
            className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ml-4 ${
              winterSnowEnabled ? 'bg-accent' : 'bg-dark-surface-container-highest'
            }`}
          >
            <div
              className={`w-4 h-4 rounded-full bg-dark-on-surface absolute top-1 transition-transform ${
                winterSnowEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </div>
        </div>
      </section>

      {/* Sound & Transitions Section (Crossfade + Loudness Normalization) */}
      <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
        <div className="flex items-center gap-2">
          <AudioWaveform size={16} className="text-accent" />
          <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
            Звук и переходы
          </h2>
        </div>

        <div className="p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40 flex flex-col gap-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="font-title text-title-sm text-dark-on-surface">
                Плавный кроссфейд между треками
              </span>
              <p className="font-body text-label-xs text-muted mt-0.5">
                Плавное перетекание треков в конце воспроизведения. На iOS PWA работает при открытом экране (в заблокированном фоне iOS ограничивает одновременное воспроизведение двух дорожек)
              </p>
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-dark-surface-container border border-dark-outline-variant/50 gap-1 shrink-0 self-start sm:self-center">
              {([0, 3, 5, 8] as const).map((sec) => {
                const active = crossfadeSeconds === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setCrossfadeSeconds(sec);
                    }}
                    className={`px-2.5 py-1 rounded-lg font-mono text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-accent text-white shadow-sm'
                        : 'text-muted hover:text-dark-on-surface'
                    }`}
                  >
                    {sec === 0 ? 'Выкл' : `${sec}с`}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div
          onClick={() => {
            const next = !normalizeVolume;
            setNormalizeVolume(next);
            triggerHaptic('selection');
          }}
          className="flex items-center justify-between p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40 cursor-pointer spring-press"
        >
          <div className="min-w-0">
            <span className="font-title text-title-sm text-dark-on-surface">
              Выравнивание громкости (LUFS)
            </span>
            <p className="font-body text-label-xs text-muted mt-0.5">
              Мягкий динамический компрессор сглаживает резкие перепады громкости между тихими и громкими треками
            </p>
          </div>

          <div
            className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ml-4 ${
              normalizeVolume ? 'bg-accent' : 'bg-dark-surface-container-highest'
            }`}
          >
            <div
              className={`w-4 h-4 rounded-full bg-dark-on-surface absolute top-1 transition-transform ${
                normalizeVolume ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </div>
        </div>
      </section>

      {/* Desktop Discord Rich Presence Section */}
      {isTauri() && (
        <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
          <div className="flex items-center gap-2">
            <MessageSquare size={16} className="text-accent" />
            <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
              Discord Rich Presence
            </h2>
          </div>

          <div
            onClick={() => setDiscordRpcEnabled(!discordRpcEnabled)}
            className="flex items-center justify-between p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40 cursor-pointer"
          >
            <div className="min-w-0">
              <span className="font-title text-title-sm text-dark-on-surface">
                Показывать текущий трек в профиле Discord
              </span>
              <p className="font-body text-label-xs text-muted mt-0.5">
                Локальное IPC-подключение к запущенному Discord Desktop (без токенов)
              </p>
            </div>

            <div
              className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ml-4 ${
                discordRpcEnabled ? 'bg-accent' : 'bg-dark-surface-container-highest'
              }`}
            >
              <div
                className={`w-4 h-4 rounded-full bg-dark-on-surface absolute top-1 transition-transform ${
                  discordRpcEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </div>
          </div>

          {discordRpcEnabled && (
            <div className="flex flex-col gap-1.5 px-1">
              <label
                htmlFor="discord-app-id"
                className="font-label text-label-xs text-muted"
              >
                Application ID из Discord Developer Portal (укажите ID созданного приложения «YM» для показа статуса)
              </label>
              <input
                id="discord-app-id"
                type="text"
                value={discordClientId}
                onChange={(e) => setDiscordClientId(e.target.value)}
                placeholder="Например: 1234567890123456789"
                className="w-full px-3 py-2 rounded-lg bg-dark-surface-container border border-dark-outline-variant text-xs font-mono text-dark-on-surface placeholder:text-muted/50 focus:outline-none focus:border-accent"
              />
            </div>
          )}
        </section>
      )}

      {/* Haptics, Gestures & Mobile Rotation Section */}
      <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Vibrate size={16} className="text-accent" />
          <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
            Тактильный отклик и жесты
          </h2>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={hapticsEnabled}
          onClick={() => {
            const next = !hapticsEnabled;
            setHapticsEnabled(next);
            if (next) setTimeout(() => triggerHaptic('success'), 20);
          }}
          className="w-full min-h-[56px] text-left flex items-center justify-between p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40 cursor-pointer spring-press"
        >
          <div className="min-w-0">
            <span className="font-title text-title-sm text-dark-on-surface">
              Вибрация и Taptic-отклик
            </span>
            <p className="font-body text-label-xs text-muted mt-0.5">
              Лёгкий тактильный отклик при лайках, переключении вкладок и свайпах (Android + iOS)
            </p>
          </div>

          <div
            className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ml-4 ${
              hapticsEnabled ? 'bg-accent' : 'bg-dark-surface-container-highest'
            }`}
          >
            <div
              className={`w-4 h-4 rounded-full bg-dark-on-surface absolute top-1 transition-transform ${
                hapticsEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </div>
        </button>

        <button
          type="button"
          role="switch"
          aria-checked={landscapeAutoZen}
          onClick={() => {
            const next = !landscapeAutoZen;
            setLandscapeAutoZen(next);
            triggerHaptic('selection');
          }}
          className="w-full min-h-[56px] text-left flex items-center justify-between p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40 cursor-pointer spring-press"
        >
          <div className="flex items-center gap-3 min-w-0">
            <Smartphone size={16} className="text-accent shrink-0 rotate-90" />
            <div className="min-w-0">
              <span className="font-title text-title-sm text-dark-on-surface">
                Авто-Zen при повороте телефона
              </span>
              <p className="font-body text-label-xs text-muted mt-0.5">
                Автоматически открывает полноэкранный Zen-режим при горизонтальном повороте во время воспроизведения и закрывает при возврате в портрет
              </p>
            </div>
          </div>

          <div
            className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ml-4 ${
              landscapeAutoZen ? 'bg-accent' : 'bg-dark-surface-container-highest'
            }`}
          >
            <div
              className={`w-4 h-4 rounded-full bg-dark-on-surface absolute top-1 transition-transform ${
                landscapeAutoZen ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </div>
        </button>
      </section>

      {/* App Updates & Version Section */}
      <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Download size={16} className="text-accent" />
            <h2 className="font-label text-label-xs uppercase tracking-wider text-muted font-bold">
              Обновления и версия
            </h2>
          </div>
          <span className="px-2 py-0.5 rounded bg-dark-surface-container border border-dark-outline-variant text-accent font-mono text-[10px]">
            v{appVersion}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg bg-dark-surface-container/50 border border-dark-outline-variant/40">
          <div className="min-w-0">
            <div className="font-title text-title-sm text-dark-on-surface">
              {updateStatus === 'available' && updateInfo
                ? `Доступна версия ${updateInfo.latest_version}`
                : updateStatus === 'downloading'
                ? `Загрузка обновления... ${updateProgress}%`
                : updateStatus === 'ready'
                ? 'Обновление готово к установке'
                : updateStatus === 'up-to-date'
                ? 'Установлена актуальная версия'
                : updateStatus === 'error'
                ? 'Ошибка проверки обновлений'
                : `YM (${isTauri() ? 'Desktop' : 'Web / PWA'})`}
            </div>
            {updateError && (
              <p className="font-body text-label-xs text-rose-400 mt-0.5 break-words">{updateError}</p>
            )}
            {downloadedInstallerPath && (
              <p className="font-mono text-[10px] text-emerald-400 mt-1 break-all">
                Файл сохранён: {downloadedInstallerPath}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => openWhatsNew('changelog')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dark-outline-variant text-dark-on-surface-variant hover:text-dark-on-surface hover:border-dark-outline bg-dark-surface-container text-label-sm transition-colors cursor-pointer"
            >
              <History size={14} />
              <span>Что нового</span>
            </button>

            <button
              type="button"
              onClick={() => checkForUpdates(false)}
              disabled={updateStatus === 'checking' || updateStatus === 'downloading'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dark-outline-variant text-dark-on-surface hover:border-accent/50 bg-dark-surface-container text-label-sm disabled:opacity-50 transition-colors cursor-pointer"
            >
              {updateStatus === 'checking' ? (
                <Loader2 size={14} className="animate-spin text-accent" />
              ) : (
                <RefreshCw size={14} />
              )}
              <span>Проверить</span>
            </button>

            {updateStatus === 'available' && updateInfo && (
              <button
                type="button"
                onClick={installUpdate}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-label-sm font-semibold shadow-sm transition-colors cursor-pointer"
              >
                <Download size={14} />
                <span>{updateInfo.source === 'tauri' || updateInfo.source === 'pwa' ? 'Обновить' : 'Скачать'}</span>
              </button>
            )}

            {updateInfo?.html_url && (
              <button
                type="button"
                onClick={() => {
                  const u = updateInfo.html_url!;
                  if (isTauri()) openUrl(u).catch(() => window.open(u, '_blank'));
                  else window.open(u, '_blank');
                }}
                title="Открыть на GitHub"
                className="p-1.5 rounded-lg border border-dark-outline-variant text-muted hover:text-dark-on-surface bg-dark-surface-container cursor-pointer"
              >
                <ExternalLink size={14} />
              </button>
            )}
          </div>
        </div>

        {updateStatus === 'downloading' && (
          <div className="w-full h-1.5 rounded-full bg-dark-surface-container overflow-hidden">
            <div
              className="h-full w-full bg-accent origin-left will-change-transform"
              style={{
                transform: `scaleX(${Math.max(0, Math.min(1, updateProgress / 100))})`,
                transformOrigin: 'left center',
              }}
            />
          </div>
        )}

        {updateStatus === 'available' && updateInfo?.release_notes && (
          <pre className="whitespace-pre-wrap font-body text-xs text-muted bg-dark-surface-container/60 border border-dark-outline-variant/40 rounded-lg p-3 max-h-32 overflow-y-auto">
            {updateInfo.release_notes}
          </pre>
        )}
      </section>

      {/* Technology & Version Stack */}
      <section className="bg-dark-surface-container-low border border-dark-outline-variant/40 rounded-xl p-4 sm:p-5 font-mono text-label-xs text-muted leading-relaxed flex flex-col gap-1.5">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-1.5 font-sans font-bold text-dark-on-surface text-label-sm">
            <Info size={14} className="text-accent" />
            <span>Спецификация клиента</span>
          </div>
          <span className="px-2 py-0.5 rounded bg-dark-surface-container border border-dark-outline-variant text-accent font-mono text-[10px]">
            YM v{appVersion}
          </span>
        </div>
        <div>• Ядро: Rust 2021 + Tauri v2 + React 19 + Tailwind v3.4</div>
        <div>• Клиент: YM Desktop &amp; Web PWA</div>
        <div>• API: yandex-music v0.7.0 + Axum Streaming Proxy</div>
        <div>• Аудио: Web Audio API / Native FLAC-MP4 + LRC Karaoke</div>
      </section>
    </div>
  );
}
