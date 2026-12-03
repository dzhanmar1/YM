import { useEffect, useState } from 'react';
import {
  Sparkles,
  Download,
  X,
  CheckCircle2,
  Wrench,
  Zap,
  ChevronDown,
  ChevronUp,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import { isTauri } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useUpdaterStore } from '../store/updaterStore';
import { CHANGELOG, getChangelogForVersion, type ChangelogEntry } from '../data/changelog';

function ChangelogSections({ entry }: { entry: ChangelogEntry }) {
  return (
    <div className="space-y-4">
      {entry.added && entry.added.length > 0 && (
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent mb-2">
            <Sparkles size={13} />
            <span>Новое</span>
          </div>
          <ul className="space-y-2">
            {entry.added.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2.5 text-sm text-dark-on-surface leading-relaxed">
                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {entry.improved && entry.improved.length > 0 && (
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-400 mb-2">
            <Zap size={13} />
            <span>Улучшения</span>
          </div>
          <ul className="space-y-2">
            {entry.improved.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2.5 text-sm text-dark-on-surface/90 leading-relaxed">
                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {entry.fixed && entry.fixed.length > 0 && (
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-sky-400 mb-2">
            <Wrench size={13} />
            <span>Исправления</span>
          </div>
          <ul className="space-y-2">
            {entry.fixed.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2.5 text-sm text-dark-on-surface/90 leading-relaxed">
                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function WhatsNewModal() {
  const whatsNewOpen = useUpdaterStore((s) => s.whatsNewOpen);
  const whatsNewMode = useUpdaterStore((s) => s.whatsNewMode);
  const closeWhatsNew = useUpdaterStore((s) => s.closeWhatsNew);
  const status = useUpdaterStore((s) => s.status);
  const updateInfo = useUpdaterStore((s) => s.updateInfo);
  const progress = useUpdaterStore((s) => s.progress);
  const error = useUpdaterStore((s) => s.error);
  const installUpdate = useUpdaterStore((s) => s.installUpdate);

  const [historyExpanded, setHistoryExpanded] = useState(false);

  const currentVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.2.2';

  useEffect(() => {
    if (!whatsNewOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeWhatsNew();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [whatsNewOpen, closeWhatsNew]);

  if (!whatsNewOpen) return null;

  const isUpdateMode = whatsNewMode === 'update' && updateInfo?.has_update;
  const targetVersion = isUpdateMode ? updateInfo!.latest_version : currentVersion;
  const matchedChangelog = getChangelogForVersion(targetVersion) || CHANGELOG[0];
  const olderVersions = CHANGELOG.filter((c) => c.version !== matchedChangelog.version);

  return (
    <div
      className="fixed inset-0 z-[95] bg-black/75 backdrop-blur-md flex items-center justify-center p-4 pt-[calc(16px+var(--sat,0px))] pb-[calc(16px+var(--sab,0px))]"
      onClick={closeWhatsNew}
    >
      <div
        className="w-full max-w-lg max-h-[86dvh] bg-dark-surface-container border border-dark-outline-variant rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="relative px-5 py-4 border-b border-dark-outline-variant/60 bg-gradient-to-r from-accent/15 via-dark-surface-container to-dark-surface-container-low flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-accent/20 border border-accent/35 text-accent font-mono text-[11px] font-semibold mb-2">
              {isUpdateMode ? (
                <>
                  <Download size={12} />
                  <span>v{currentVersion} → v{targetVersion}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={12} />
                  <span>Версия v{currentVersion}</span>
                </>
              )}
            </div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-dark-on-surface leading-snug">
              {isUpdateMode ? `Доступно обновление v${targetVersion}` : `Что нового в YM v${currentVersion}`}
            </h2>
            <p className="text-xs text-muted mt-0.5">{matchedChangelog.title}</p>
          </div>

          <button
            type="button"
            onClick={closeWhatsNew}
            aria-label="Закрыть"
            className="w-8 h-8 rounded-lg bg-dark-surface-container-high/80 hover:bg-dark-surface-container-highest text-dark-on-surface-variant hover:text-dark-on-surface flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Changelog Body */}
        <div className="flex-1 overflow-y-auto no-scrollbar p-5 space-y-5">
          {isUpdateMode && updateInfo?.release_notes && !getChangelogForVersion(targetVersion) ? (
            <pre className="whitespace-pre-wrap font-body text-sm text-dark-on-surface leading-relaxed bg-dark-surface-container-low border border-dark-outline-variant/50 rounded-xl p-4">
              {updateInfo.release_notes}
            </pre>
          ) : (
            <ChangelogSections entry={matchedChangelog} />
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-300">
              {error}
            </div>
          )}

          {status === 'downloading' && (
            <div className="space-y-1.5 p-3 rounded-xl bg-dark-surface-container-low border border-dark-outline-variant/60">
              <div className="flex items-center justify-between text-xs font-mono text-dark-on-surface">
                <span>Установка обновления...</span>
                <span>{progress}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-dark-surface-container-highest overflow-hidden">
                <div
                  className="h-full bg-accent transition-all duration-150"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {/* Previous Versions Accordion */}
          {olderVersions.length > 0 && (
            <div className="border-t border-dark-outline-variant/50 pt-4">
              <button
                type="button"
                onClick={() => setHistoryExpanded(!historyExpanded)}
                className="w-full flex items-center justify-between text-xs font-semibold text-muted hover:text-dark-on-surface py-1 cursor-pointer"
              >
                <span>Предыдущие версии ({olderVersions.length})</span>
                {historyExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {historyExpanded && (
                <div className="mt-3 space-y-5">
                  {olderVersions.map((entry) => (
                    <div
                      key={entry.version}
                      className="p-3.5 rounded-xl bg-dark-surface-container-low/70 border border-dark-outline-variant/40 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-accent">v{entry.version}</span>
                        <span className="font-mono text-[11px] text-muted">{entry.date}</span>
                      </div>
                      <div className="text-xs font-semibold text-dark-on-surface">{entry.title}</div>
                      <ChangelogSections entry={entry} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-dark-outline-variant/60 bg-dark-surface-container-low flex items-center justify-between gap-3 shrink-0">
          {updateInfo?.html_url ? (
            <button
              type="button"
              onClick={() => {
                const u = updateInfo.html_url!;
                if (isTauri()) openUrl(u).catch(() => window.open(u, '_blank'));
                else window.open(u, '_blank');
              }}
              className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-dark-on-surface cursor-pointer"
            >
              <ExternalLink size={13} />
              <span>GitHub Release</span>
            </button>
          ) : (
            <span className="text-[11px] font-mono text-muted">{matchedChangelog.date}</span>
          )}

          <div className="flex items-center gap-2">
            {isUpdateMode ? (
              <>
                <button
                  type="button"
                  onClick={closeWhatsNew}
                  className="px-3.5 py-2 rounded-xl border border-dark-outline-variant text-xs font-semibold text-muted hover:text-dark-on-surface cursor-pointer"
                >
                  Позже
                </button>
                <button
                  type="button"
                  disabled={status === 'downloading'}
                  onClick={installUpdate}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-60 text-white text-xs font-bold shadow-lg shadow-accent/25 cursor-pointer transition-all"
                >
                  {status === 'downloading' ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Download size={14} />
                  )}
                  <span>
                    {status === 'downloading'
                      ? `Обновление ${progress}%`
                      : updateInfo?.source === 'pwa'
                      ? 'Обновить сейчас'
                      : 'Установить и перезапустить'}
                  </span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={closeWhatsNew}
                className="px-5 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-bold shadow-md shadow-accent/25 cursor-pointer"
              >
                Отлично
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default WhatsNewModal;
