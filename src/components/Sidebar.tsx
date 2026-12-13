import { useEffect, useState } from 'react';
import {
  Radio,
  Library,
  Search,
  Clock,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Disc,
  Heart,
} from 'lucide-react';
import * as api from '../api';
import { useAuthStore } from '../store/authStore';
import { useNavigationStore } from '../store/navigationStore';
import { useWindowStore } from '../store/windowStore';
import { useUpdaterStore } from '../store/updaterStore';
import { formatCoverUrl, type Playlist } from '../types';
import { cachedFetch, getCached } from '../utils/pageCache';

interface SidebarProps {
  currentTab: 'landing' | 'collection' | 'search';
  onSelectTab: (tab: 'landing' | 'collection' | 'search') => void;
}

const PLAYLISTS_CACHE_KEY = 'user:playlists';

export function Sidebar({ currentTab, onSelectTab }: SidebarProps) {
  const collapsed = useWindowStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useWindowStore((s) => s.setSidebarCollapsed);
  const setSettingsOpen = useWindowStore((s) => s.setSettingsOpen);
  const setYearRecapOpen = useWindowStore((s) => s.setYearRecapOpen);
  const updateAvailable = useUpdaterStore((s) => s.status === 'available');

  const authenticated = useAuthStore((s) => s.status?.authenticated);
  const stack = useNavigationStore((s) => s.stack);
  const tabStacks = useNavigationStore((s) => s.tabStacks);
  const openPlaylist = useNavigationStore((s) => s.openPlaylist);
  const openHistory = useNavigationStore((s) => s.openHistory);
  const resetTabToRoot = useNavigationStore((s) => s.resetTabToRoot);

  const [playlists, setPlaylists] = useState<Playlist[]>(
    () => getCached<Playlist[]>(PLAYLISTS_CACHE_KEY) || []
  );

  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    cachedFetch<Playlist[]>(PLAYLISTS_CACHE_KEY, () => api.getUserPlaylists(), {
      onRevalidate: (fresh) => {
        if (!cancelled) setPlaylists(fresh || []);
      },
    })
      .then((list) => {
        if (!cancelled) setPlaylists(list || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authenticated]);

  const topDetail = stack.length > 0 ? stack[stack.length - 1] : null;
  const isHistoryActive = topDetail?.type === 'history';
  const activePlaylistKind = topDetail?.type === 'playlist' ? topDetail.kind : null;
  const isSidebarPlaylistActive =
    activePlaylistKind !== null && playlists.some((pl) => pl.kind === activePlaylistKind);

  const navItems: Array<{
    id: 'landing' | 'collection' | 'search' | 'history';
    label: string;
    icon: typeof Radio;
    active: boolean;
    hasNestedStack?: boolean;
    onClick: () => void;
  }> = [
    {
      id: 'landing',
      label: 'Главная',
      icon: Radio,
      active: currentTab === 'landing' && !isHistoryActive && !isSidebarPlaylistActive,
      hasNestedStack: tabStacks.landing.length > 0,
      onClick: () => onSelectTab('landing'),
    },
    {
      id: 'collection',
      label: 'Коллекция',
      icon: Library,
      active: currentTab === 'collection' && !isHistoryActive && !isSidebarPlaylistActive,
      hasNestedStack: tabStacks.collection.length > 0,
      onClick: () => onSelectTab('collection'),
    },
    {
      id: 'search',
      label: 'Поиск',
      icon: Search,
      active: currentTab === 'search' && !isHistoryActive && !isSidebarPlaylistActive,
      hasNestedStack: tabStacks.search.length > 0,
      onClick: () => onSelectTab('search'),
    },
    {
      id: 'history',
      label: 'История',
      icon: Clock,
      active: isHistoryActive,
      onClick: () => openHistory(),
    },
  ];

  return (
    <aside
      aria-label="Боковая панель навигации"
      className={`h-full shrink-0 flex flex-col border-r border-white/[0.08] shadow-[inset_-1px_0_0_rgba(var(--accent-rgb),0.14)] bg-[#12151F]/96 transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] select-none z-20 ${
        collapsed ? 'w-[74px]' : 'w-[228px]'
      }`}
    >
      {/* Primary Navigation */}
      <div className="p-2.5 flex flex-col gap-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              title={
                collapsed
                  ? item.label
                  : item.active && item.hasNestedStack
                  ? 'Нажмите ещё раз, чтобы вернуться в начало раздела'
                  : undefined
              }
              className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold spring-press cursor-pointer ${
                collapsed ? 'justify-center px-0' : ''
              } ${
                item.active
                  ? 'glass-chip bg-white/[0.09] text-white'
                  : 'text-dark-on-surface-variant hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              {item.active && (
                <span
                  className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full transition-all"
                  style={{
                    backgroundColor: 'var(--dynamic-accent)',
                    boxShadow: '0 0 10px rgba(var(--accent-rgb), 0.8)',
                  }}
                />
              )}
              <Icon
                size={18}
                className="shrink-0 transition-colors"
                style={{ color: item.active ? 'var(--dynamic-accent)' : undefined }}
              />
              {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
              {!collapsed && item.hasNestedStack && !item.active && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-white/30 shrink-0"
                  title="Открыта страница внутри раздела"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Year Recap Quick Entry */}
      <div className="px-2.5 pb-2.5">
        <button
          type="button"
          onClick={() => setYearRecapOpen(true)}
          title={collapsed ? 'Итоги 2026' : undefined}
          className={`glass-btn w-full flex items-center gap-2.5 rounded-xl py-2.5 bg-gradient-to-r from-accent/25 via-violet-500/15 to-transparent text-white spring-press cursor-pointer ${
            collapsed ? 'justify-center px-0' : 'px-3'
          }`}
        >
          <Sparkles size={16} className="text-accent shrink-0" />
          {!collapsed && (
            <div className="min-w-0 text-left flex-1">
              <div className="text-xs font-bold truncate">Итоги 2026</div>
              <div className="text-[10px] text-white/65 truncate">Твоя история года</div>
            </div>
          )}
        </button>
      </div>

      {/* User Playlists List */}
      <div className="mx-3 border-t border-white/[0.06]" />
      <div className="flex-1 min-h-0 flex flex-col py-2">
        {!collapsed && (
          <div className="px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted/75">
            Плейлисты
          </div>
        )}

        <div className="flex-1 overflow-y-auto no-scrollbar px-2 space-y-0.5">
          <button
            type="button"
            onClick={() => resetTabToRoot('collection')}
            title={collapsed ? 'Любимые треки' : undefined}
            className={`w-full flex items-center gap-2.5 rounded-lg py-2 spring-press cursor-pointer ${
              collapsed ? 'justify-center px-0' : 'px-2.5'
            } text-dark-on-surface-variant hover:text-white hover:bg-white/[0.04]`}
          >
            <span className="w-7 h-7 rounded-md bg-gradient-to-br from-accent to-rose-700 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Heart size={13} fill="currentColor" />
            </span>
            {!collapsed && <span className="text-xs font-medium truncate">Любимые треки</span>}
          </button>

          {playlists.slice(0, 18).map((pl) => {
            const isPlActive = activePlaylistKind === pl.kind;
            return (
              <button
                key={pl.kind}
                type="button"
                onClick={() =>
                  openPlaylist('', pl.kind, {
                    title: pl.title,
                    coverUri: pl.cover_uri,
                  })
                }
                title={collapsed ? pl.title : undefined}
                className={`w-full flex items-center gap-2.5 rounded-lg py-1.5 spring-press cursor-pointer ${
                  collapsed ? 'justify-center px-0' : 'px-2.5'
                } ${
                  isPlActive
                    ? 'bg-white/[0.09] text-white'
                    : 'text-dark-on-surface-variant hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <div className="w-7 h-7 rounded-md overflow-hidden bg-dark-surface-container shrink-0 flex items-center justify-center">
                  {pl.cover_uri ? (
                    <img
                      src={formatCoverUrl(pl.cover_uri, '100x100')}
                      alt={pl.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Disc size={13} className="text-muted" />
                  )}
                </div>
                {!collapsed && (
                  <span className="text-xs font-medium truncate flex-1 text-left">
                    {pl.title}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Controls: Settings + Collapse Toggle */}
      <div className="p-2.5 border-t border-white/[0.06] flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="Настройки"
          className={`relative flex items-center gap-2 rounded-lg py-2 text-xs font-medium text-dark-on-surface-variant hover:text-white hover:bg-white/[0.05] spring-press cursor-pointer ${
            collapsed ? 'flex-1 justify-center px-0' : 'px-2.5 flex-1'
          }`}
        >
          <Settings size={15} className="shrink-0" />
          {!collapsed && <span>Настройки</span>}
          {updateAvailable && (
            <span className="w-2 h-2 rounded-full bg-accent shrink-0 shadow-[0_0_8px_var(--accent)]" />
          )}
        </button>

        {!collapsed && (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(true)}
            title="Свернуть панель"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted hover:text-white hover:bg-white/[0.05] spring-press cursor-pointer shrink-0"
          >
            <PanelLeftClose size={15} />
          </button>
        )}
      </div>

      {collapsed && (
        <div className="px-2.5 pb-2.5">
          <button
            type="button"
            onClick={() => setSidebarCollapsed(false)}
            title="Развернуть панель"
            className="w-full h-8 rounded-lg flex items-center justify-center text-muted hover:text-white hover:bg-white/[0.05] spring-press cursor-pointer"
          >
            <PanelLeftOpen size={15} />
          </button>
        </div>
      )}
    </aside>
  );
}

export default Sidebar;
