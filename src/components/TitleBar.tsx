import React, { useState, useEffect } from 'react';
import { isTauri, invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Search,
  X,
  Minus,
  Square,
  Copy,
  Radio,
  Sliders,
  Minimize2,
  Settings,
  ChevronLeft,
  ChevronRight,
  Download,
} from 'lucide-react';
import { usePlayerStore } from '../store/playerStore';
import { useEqualizerStore } from '../store/equalizerStore';
import { useWindowStore } from '../store/windowStore';
import { useNavigationStore } from '../store/navigationStore';
import { useUpdaterStore } from '../store/updaterStore';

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
  const waveMode = usePlayerStore((s) => s.waveMode);
  const setEqOpen = useEqualizerStore((s) => s.setModalOpen);
  const setWaveSettingsOpen = useWindowStore((s) => s.setWaveSettingsOpen);
  const setSettingsOpen = useWindowStore((s) => s.setSettingsOpen);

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

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    try {
      const win = getCurrentWindow();
      const checkMax = () => {
        win.isMaximized().then(setIsMaximized).catch(() => {});
      };
      checkMax();
      win.onResized(() => {
        checkMax();
      }).then((fn) => {
        unlisten = fn;
      }).catch(() => {});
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
    try {
      await invoke('cmd_show_mini_player');
    } catch (e) {
      console.error(e);
    }
  };

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={isTauri() ? handleToggleMaximize : undefined}
      onMouseDown={(e) => {
        if (!isTauri()) return;
        if (e.button === 0 && e.detail === 1) {
          const target = e.target as HTMLElement;
          if (!target.closest('button, input, [role="button"], a')) {
            getCurrentWindow().startDragging().catch(() => {});
          }
        }
      }}
      style={{
        height: 52,
        backgroundColor: '#10131C',
        borderBottom: '1px solid rgba(45, 48, 58, 0.75)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 0 0 16px',
        flexShrink: 0,
        zIndex: 50,
        userSelect: 'none',
      }}
    >
      {/* LEFT: Branding, History Nav & Main Navigation Tabs */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }} data-tauri-drag-region>
        {/* Brand Logo & Name */}
        <div
          data-tauri-drag-region
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            cursor: 'default',
          }}
        >
          <div
            style={{
              width: 28,
              height: 28,
              borderRadius: 8,
              backgroundColor: '#FF3B5C',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 900,
              fontSize: 13,
              letterSpacing: -0.5,
              boxShadow: '0 2px 12px rgba(255, 59, 92, 0.38)',
            }}
          >
            YM
          </div>
        </div>

        {/* History Back / Forward */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            disabled={!canGoBack}
            onClick={() => goBack()}
            title="Назад (Alt+←)"
            style={{
              width: 28,
              height: 28,
              borderRadius: 7,
              border: '1px solid rgba(45, 48, 58, 0.8)',
              backgroundColor: '#181B24',
              color: canGoBack ? '#E0E2EF' : '#53586E',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: canGoBack ? 'pointer' : 'default',
              opacity: canGoBack ? 1 : 0.45,
              transition: 'all 0.15s ease',
            }}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            disabled={!canGoForward}
            onClick={() => goForward()}
            title="Вперёд (Alt+→)"
            style={{
              width: 28,
              height: 28,
              borderRadius: 7,
              border: '1px solid rgba(45, 48, 58, 0.8)',
              backgroundColor: '#181B24',
              color: canGoForward ? '#E0E2EF' : '#53586E',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: canGoForward ? 'pointer' : 'default',
              opacity: canGoForward ? 1 : 0.45,
              transition: 'all 0.15s ease',
            }}
          >
            <ChevronRight size={15} />
          </button>
        </div>

        {/* Clean Nav Pills */}
        <nav
          style={{
            display: 'flex',
            alignItems: 'center',
            backgroundColor: '#181B24',
            border: '1px solid rgba(45, 48, 58, 0.7)',
            borderRadius: 9,
            padding: 3,
            gap: 2,
          }}
        >
          <button
            onClick={() => onSelectTab('landing')}
            style={{
              padding: '5px 14px',
              borderRadius: 6,
              border: 'none',
              backgroundColor: currentTab === 'landing' && navStackLen === 0 ? '#FF3B5C' : 'transparent',
              color: currentTab === 'landing' && navStackLen === 0 ? '#ffffff' : '#9EA3B8',
              fontSize: 12,
              fontWeight: currentTab === 'landing' && navStackLen === 0 ? 700 : 500,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            Главная
          </button>
          <button
            onClick={() => onSelectTab('collection')}
            style={{
              padding: '5px 14px',
              borderRadius: 6,
              border: 'none',
              backgroundColor: currentTab === 'collection' && navStackLen === 0 ? '#FF3B5C' : 'transparent',
              color: currentTab === 'collection' && navStackLen === 0 ? '#ffffff' : '#9EA3B8',
              fontSize: 12,
              fontWeight: currentTab === 'collection' && navStackLen === 0 ? 700 : 500,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            Моя коллекция
          </button>
        </nav>
      </div>

      {/* CENTER: Integrated Search Bar */}
      <div
        data-tauri-drag-region
        style={{
          flex: 1,
          maxWidth: 420,
          margin: '0 20px',
          display: 'flex',
          alignItems: 'center',
        }}
      >
        <div
          style={{
            width: '100%',
            height: 32,
            backgroundColor: 'rgba(255, 255, 255, 0.06)',
            borderRadius: 16,
            border: '1px solid rgba(255, 255, 255, 0.08)',
            display: 'flex',
            alignItems: 'center',
            padding: '0 12px',
            gap: 8,
            transition: 'all 0.15s ease',
          }}
          onFocus={(e) => {
            e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
            e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.25)';
          }}
          onBlur={(e) => {
            e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
            e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.08)';
          }}
        >
          <Search size={14} color="#888888" style={{ flexShrink: 0 }} />
          <input
            type="text"
            placeholder="Трек, исполнитель или плейлист..."
            value={searchQuery}
            onChange={(e) => {
              onSearchChange(e.target.value);
              if (currentTab !== 'search' && e.target.value.trim().length > 0) {
                onSelectTab('search');
              }
            }}
            onFocus={() => {
              if (searchQuery.trim().length > 0 && currentTab !== 'search') {
                onSelectTab('search');
              }
            }}
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: '#ffffff',
              fontSize: 12,
              minWidth: 0,
            }}
          />
          {searchQuery && (
            <button
              onClick={() => {
                onSearchChange('');
                if (currentTab === 'search') onSelectTab('landing');
              }}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#888888',
                cursor: 'pointer',
                padding: 2,
                display: 'flex',
                alignItems: 'center',
              }}
              title="Очистить поиск"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* RIGHT: Quick Action Icons & Custom Windows Controls */}
      <div style={{ display: 'flex', alignItems: 'center', height: '100%' }}>
        {/* Quick Tools */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginRight: 8 }}>
          {updateAvailable && updateInfo && (
            <button
              type="button"
              onClick={() => openWhatsNew('update')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                background: 'rgba(255, 59, 92, 0.18)',
                color: '#FF7088',
                border: '1px solid rgba(255, 59, 92, 0.55)',
                borderRadius: 7,
                padding: '4px 9px',
                cursor: 'pointer',
                fontSize: 11,
                fontWeight: 700,
                transition: 'all 0.15s ease',
              }}
              title={`Доступна версия v${updateInfo.latest_version}`}
            >
              <Download size={12} />
              <span>v{updateInfo.latest_version}</span>
            </button>
          )}

          {/* Wave Settings Quick Button */}
          <button
            onClick={() => setWaveSettingsOpen(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              background: waveMode ? 'rgba(255, 59, 92, 0.2)' : 'transparent',
              color: waveMode ? '#E0E2EF' : '#9EA3B8',
              border: waveMode ? '1px solid #FF3B5C' : '1px solid transparent',
              borderRadius: 7,
              padding: '5px 10px',
              cursor: 'pointer',
              fontSize: 11,
              fontWeight: 600,
              transition: 'all 0.15s ease',
            }}
            title="Настройки Моей Волны"
          >
            <Radio size={13} color={waveMode ? '#FF3B5C' : 'currentColor'} />
            <span>Волна</span>
          </button>

          {/* Equalizer */}
          <button
            onClick={() => setEqOpen(true)}
            style={{
              width: 32,
              height: 32,
              borderRadius: 6,
              border: 'none',
              backgroundColor: 'transparent',
              color: '#aaaaaa',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)'; e.currentTarget.style.color = '#ffffff'; }}
            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; e.currentTarget.style.color = '#aaaaaa'; }}
            title="Эквалайзер"
          >
            <Sliders size={14} />
          </button>

          {/* Mini Player */}
          <button
            onClick={handleShowMini}
            style={{
              width: 32,
              height: 32,
              borderRadius: 6,
              border: 'none',
              backgroundColor: 'transparent',
              color: '#aaaaaa',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)'; e.currentTarget.style.color = '#ffffff'; }}
            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; e.currentTarget.style.color = '#aaaaaa'; }}
            title="Мини-плеер поверх окон"
          >
            <Minimize2 size={14} />
          </button>

          {/* Settings */}
          <button
            onClick={() => setSettingsOpen(true)}
            style={{
              position: 'relative',
              width: 32,
              height: 32,
              borderRadius: 6,
              border: 'none',
              backgroundColor: 'transparent',
              color: '#9EA3B8',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)'; e.currentTarget.style.color = '#ffffff'; }}
            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; e.currentTarget.style.color = '#9EA3B8'; }}
            title={updateAvailable ? 'Доступно обновление — Настройки' : 'Настройки'}
          >
            <Settings size={14} />
            {updateAvailable && (
              <span
                style={{
                  position: 'absolute',
                  top: 6,
                  right: 6,
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  backgroundColor: '#FF3B5C',
                  boxShadow: '0 0 8px #FF3B5C',
                }}
              />
            )}
          </button>
        </div>

        {/* Custom Window Buttons (Minimize, Maximize/Restore, Close - Desktop Tauri only) */}
        {isTauri() && (
          <div style={{ display: 'flex', alignItems: 'center', height: '100%', borderLeft: '1px solid rgba(255, 255, 255, 0.06)' }}>
            <button
              onClick={handleMinimize}
              style={{
                width: 44,
                height: '100%',
                backgroundColor: 'transparent',
                border: 'none',
                color: '#888888',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'background-color 0.1s ease',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
              title="Свернуть"
            >
              <Minus size={14} />
            </button>

            <button
              onClick={handleToggleMaximize}
              style={{
                width: 44,
                height: '100%',
                backgroundColor: 'transparent',
                border: 'none',
                color: '#888888',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'background-color 0.1s ease',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
              title={isMaximized ? 'Восстановить' : 'Развернуть'}
            >
              {isMaximized ? <Copy size={12} /> : <Square size={12} />}
            </button>

            <button
              onClick={handleClose}
              style={{
                width: 46,
                height: '100%',
                backgroundColor: 'transparent',
                border: 'none',
                color: '#888888',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'all 0.1s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = '#e81123';
                e.currentTarget.style.color = '#ffffff';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
                e.currentTarget.style.color = '#888888';
              }}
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
