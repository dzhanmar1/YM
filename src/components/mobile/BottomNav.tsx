import React from 'react';
import { Radio, Search, Library } from 'lucide-react';
import { triggerHaptic } from '../../utils/haptics';
import { useNavigationStore } from '../../store/navigationStore';

export type MobileTab = 'landing' | 'collection' | 'search';

interface BottomNavProps {
  currentTab: MobileTab;
  onSelectTab: (tab: MobileTab) => void;
  variant?: 'bottom' | 'rail';
}

const TABS: Array<{ id: MobileTab; label: string; railLabel: string; icon: typeof Radio }> = [
  { id: 'landing', label: 'Поток', railLabel: 'Поток', icon: Radio },
  { id: 'search', label: 'Поиск', railLabel: 'Поиск', icon: Search },
  { id: 'collection', label: 'Коллекция', railLabel: 'Медиа', icon: Library },
];

export function BottomNav({ currentTab, onSelectTab, variant = 'bottom' }: BottomNavProps) {
  const activeStackLen = useNavigationStore((s) => s.stack.length);
  const activeIndex = Math.max(
    0,
    TABS.findIndex((t) => t.id === currentTab)
  );

  const handleSelect = (tabId: MobileTab) => {
    if (tabId !== currentTab) {
      triggerHaptic('selection');
    } else if (activeStackLen > 0) {
      triggerHaptic('light');
    } else {
      triggerHaptic('selection');
    }
    onSelectTab(tabId);
  };

  if (variant === 'rail') {
    return (
      <nav
        aria-label="Основная навигация"
        className="shrink-0 h-full w-[calc(64px+var(--sal,0px))] pl-[var(--sal,0px)] py-2.5 px-1.5 flex flex-col items-center justify-center bg-[#12151F]/90 border-r border-white/[0.08] select-none z-30"
      >
        <div className="glass-surface rounded-2xl p-1 w-full">
          <div className="relative grid grid-rows-3 items-center w-full">
            {/* Animated vertical sliding pill indicator */}
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-1/3 rounded-xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] pointer-events-none"
              style={{
                transform: `translate3d(0, ${activeIndex * 100}%, 0)`,
                background:
                  'linear-gradient(135deg, rgba(var(--dynamic-accent-rgb), 0.24), rgba(255,255,255,0.08))',
                boxShadow:
                  'inset 0 1px 0 rgba(255,255,255,0.14), 0 4px 14px -4px rgba(var(--dynamic-accent-rgb), 0.35)',
                border: '1px solid rgba(var(--dynamic-accent-rgb), 0.3)',
              }}
            />

            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = currentTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelect(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={tab.label}
                  title={tab.label}
                  className={`relative z-10 w-full min-h-[52px] flex flex-col items-center justify-center gap-0.5 py-2 px-0.5 rounded-xl spring-press cursor-pointer ${
                    isActive ? 'text-white' : 'text-muted hover:text-dark-on-surface'
                  }`}
                >
                  <Icon
                    size={18}
                    className="transition-colors duration-200 shrink-0"
                    style={{ color: isActive ? 'var(--dynamic-accent)' : undefined }}
                  />
                  <span className="font-label text-[10px] leading-tight font-semibold truncate max-w-full">
                    {tab.railLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>
    );
  }

  return (
    <nav
      aria-label="Основная навигация"
      className="glass-surface rounded-full p-1 select-none"
    >
      <div className="relative grid grid-cols-3 items-center">
        {/* Animated sliding pill indicator */}
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-1/3 rounded-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] pointer-events-none"
          style={{
            transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
            background:
              'linear-gradient(135deg, rgba(var(--dynamic-accent-rgb), 0.24), rgba(255,255,255,0.08))',
            boxShadow:
              'inset 0 1px 0 rgba(255,255,255,0.14), 0 4px 14px -4px rgba(var(--dynamic-accent-rgb), 0.35)',
            border: '1px solid rgba(var(--dynamic-accent-rgb), 0.3)',
          }}
        />

        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelect(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative z-10 w-full min-h-[44px] flex items-center justify-center gap-1.5 py-2.5 rounded-full spring-press cursor-pointer ${
                isActive ? 'text-white' : 'text-muted hover:text-dark-on-surface'
              }`}
            >
              <Icon
                size={17}
                className="transition-colors duration-200 shrink-0"
                style={{ color: isActive ? 'var(--dynamic-accent)' : undefined }}
              />
              <span className="font-label text-label-md font-semibold">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
export default BottomNav;
