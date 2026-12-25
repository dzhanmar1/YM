import React, { useState, useEffect, useRef } from 'react';
import { isTauri, invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Search,
  X,
  Minus,
  Square,
  Copy,
  Minimize2,
  Settings,
  ChevronLeft,
  ChevronRight,
  Download,
} from 'lucide-react';
import { useWindowStore } from '../store/windowStore';
import { useNavigationStore } from '../store/navigationStore';
import { useUpdaterStore } from '../store/updaterStore';
import { isLoomEmbedded } from '../hooks/useLoomBridge';

export type AppTab = 'landing' | 'collection' | 'search';

interface TitleBarProps {
  currentTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
}

export function TitleBar({
  currentTab,
  onSelectTab,
  searchQuery,
  onSearchChange,
}: TitleBarProps) {
  const [isMaximized, setIsMaximized] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const setSettingsOpen = useWindowStore((s) => s.setSettingsOpen);
  const setDesktopMiniMode = useWindowStore((s) => s.setDesktopMiniMode);

  const navStackLen = useNavigationStore((s) => s.stack.length);
  const navForwardLen = useNavigationStore((s) => s.forwardStack.length);
  const activeRootTab = useNavigationStore((s) => s.activeRootTab);
  const goBack = useNavigationStore((s) => s.goBack);
  const goForward = useNavigationStore((s) => s.goForward);
  const canGoBack = navStackLen > 0 || activeRootTab !== 'landing';
  const canGoForward = navForwardLen > 0;

  const updateAvailable = useUpdaterStore((s) => s.status === 'available');
  const updateInfo = useUpdaterStore((s) => s.updateInfo);
  const openWhatsNew = useUpdaterStore((s) => s.openWhatsNew);
  const loomEmbedded = isLoomEmbedded();

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    try {
      const win = getCurrentWindow();
      const checkMax = () => {
        win.isMaximized().then(setIsMaximized).catch(() => {});
      };
      checkMax();
      win
        .onResized(() => {
          checkMax();
        })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
    } catch {}

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleMinimize = async () => {
    try {
      await getCurrentWindow().minimize();
    } catch (e) {
      console.warn(e);
    }
  };

  const handleToggleMaximize = async () => {
    try {
      const win = getCurrentWindow();
      await win.toggleMaximize();
      const max = await win.isMaximized();
      setIsMaximized(max);
    } catch (e) {
      console.warn(e);
    }
  };

  const handleClose = async () => {
    try {
      const win = getCurrentWindow();
      const { closeToTray } = useWindowStore.getState();
      if (closeToTray) {
        await win.hide();
      } else {
        await win.close();
      }
    } catch (e) {
      console.warn(e);
    }
  };

  const handleShowMini = async () => {
    let width = 408;
    let height = 164;
    try {
      if (localStorage.getItem('ym_mini_mode') === 'pill') {
        width = 352;
        height = 58;
      }
    } catch {}
    setDesktopMiniMode(true);
    try {
      await invoke('cmd_show_mini_player', { width, height });
    } catch (e) {
      console.warn('cmd_show_mini_player error:', e);
      setDesktopMiniMode(false);
    }
  };

  const handleTitleBarMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (!isTauri() || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, a, [role="button"], nav')) return;
    getCurrentWindow().startDragging().catch(() => {});
  };

  return (
    <header
      data-tauri-drag-region
      onMouseDown={handleTitleBarMouseDown}
      className={`${
        loomEmbedded
          ? 'h-10 bg-[#0B0C0E]/96 shadow-none'
          : 'h-12 bg-[#10131C]/96 shadow-[inset_0_-1px_0_rgba(var(--accent-rgb),0.2)]'
      } shrink-0 flex items-center justify-between pl-3.5 pr-0 border-b border-white/[0.08] select-none z-50`}
    >
      {/* LEFT: Brand Mark + History Navigation */}
      <div data-tauri-drag-region className="flex items-center gap-3">
        {!loomEmbedded && (
          <button
            type="button"
            onClick={() => onSelectTab('landing')}
            className="flex items-center gap-2.5 spring-press cursor-pointer"
            title="На Главную"
          >
            <div
              className="w-7 h-7 rounded-lg text-white flex items-center justify-center font-black text-[12px] tracking-tight shadow-md transition-colors border border-white/25"
              style={{
                backgroundColor: 'var(--dynamic-accent)',
                boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.35), 0 4px 14px -2px rgba(var(--dynamic-accent-rgb), 0.55)',
              }}
            >
              YM
            </div>
          </button>
        )}

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canGoBack}
            onClick={() => goBack()}
            title="Назад (Alt+←)"
            className="glass-btn w-7 h-7 rounded-lg disabled:opacity-35 flex items-center justify-center text-dark-on-surface spring-press cursor-pointer disabled:cursor-default"
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            disabled={!canGoForward}
            onClick={() => goForward()}
            title="Вперёд (Alt+→)"
            className="glass-btn w-7 h-7 rounded-lg disabled:opacity-35 flex items-center justify-center text-dark-on-surface spring-press cursor-pointer disabled:cursor-default"
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>

      {/* CENTER: Unified Global Search */}
      <div data-tauri-drag-region className="flex-1 max-w-md mx-5 flex items-center">
        <div
          className={`glass-chip w-full h-8 rounded-full flex items-center px-3 gap-2 transition-all ${
            searchFocused
              ? 'bg-white/[0.09] border-white/25 shadow-[0_0_0_3px_rgba(var(--dynamic-accent-rgb),0.18)]'
              : 'bg-white/[0.045] hover:bg-white/[0.07]'
          }`}
        >
          <Search size={14} className="text-muted shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Поиск треков, артистов, альбомов..."
            value={searchQuery}
            onChange={(e) => {
              onSearchChange(e.target.value);
              if (currentTab !== 'search' && e.target.value.trim().length > 0) {
                onSelectTab('search');
              }
            }}
            onFocus={() => {
              setSearchFocused(true);
              if (searchQuery.trim().length > 0 && currentTab !== 'search') {
                onSelectTab('search');
              }
            }}
            onBlur={() => setSearchFocused(false)}
            className="flex-1 bg-transparent border-none outline-none text-xs text-white placeholder:text-muted/70 min-w-0"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                if (currentTab === 'search') onSelectTab('landing');
              }}
              className="text-muted hover:text-white p-0.5 cursor-pointer"
              title="Очистить поиск"
            >
              <X size={13} />
            </button>
          ) : !loomEmbedded ? (
            <kbd className="hidden lg:inline-flex items-center px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] font-mono text-[10px] text-muted/80">
              Ctrl K
            </kbd>
          ) : null}
        </div>
      </div>

      {/* RIGHT: Quick Actions & Window Controls */}
      <div className="flex items-center h-full">
        <div className="flex items-center gap-1.5 mr-2">
          {!loomEmbedded && updateAvailable && updateInfo && (
            <button
              type="button"
              onClick={() => openWhatsNew('update')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-accent/15 hover:bg-accent/25 border border-accent/50 text-accent text-[11px] font-bold spring-press cursor-pointer"
              title={`Доступна версия v${updateInfo.latest_version}`}
            >
              <Download size={12} />
              <span>v{updateInfo.latest_version}</span>
            </button>
          )}

          {!loomEmbedded && isTauri() && (
            <button
              type="button"
              onClick={handleShowMini}
              className="glass-btn w-8 h-8 rounded-lg flex items-center justify-center text-muted hover:text-white spring-press cursor-pointer"
              title="Мини-плеер поверх окон"
            >
              <Minimize2 size={14} />
            </button>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="glass-btn relative w-8 h-8 rounded-lg flex items-center justify-center text-muted hover:text-white spring-press cursor-pointer"
            title={!loomEmbedded && updateAvailable ? 'Доступно обновление — Настройки' : 'Настройки'}
          >
            <Settings size={14} />
            {!loomEmbedded && updateAvailable && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-accent shadow-[0_0_8px_var(--accent)]" />
            )}
          </button>
        </div>

        {!loomEmbedded && isTauri() && (
          <div className="flex items-center h-full border-l border-white/[0.06]">
            <button
              type="button"
              onClick={handleMinimize}
              className="w-11 h-full flex items-center justify-center text-muted hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              title="Свернуть"
            >
              <Minus size={14} />
            </button>

            <button
              type="button"
              onClick={handleToggleMaximize}
              className="w-11 h-full flex items-center justify-center text-muted hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              title={isMaximized ? 'Восстановить' : 'Развернуть'}
            >
              {isMaximized ? <Copy size={12} /> : <Square size={12} />}
            </button>

            <button
              type="button"
              onClick={handleClose}
              className="w-11 h-full flex items-center justify-center text-muted hover:text-white hover:bg-[#e81123] transition-colors cursor-pointer"
              title="Закрыть"
            >
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
export default TitleBar;
