import React from 'react';
import { Radio, Search, Library } from 'lucide-react';
import { triggerHaptic } from '../../utils/haptics';
import { useNavigationStore } from '../../store/navigationStore';

export type MobileTab = 'landing' | 'collection' | 'search';

interface BottomNavProps {
  currentTab: MobileTab;
  onSelectTab: (tab: MobileTab) => void;
}

const TABS: Array<{ id: MobileTab; label: string; icon: typeof Radio }> = [
  { id: 'landing', label: 'Поток', icon: Radio },
  { id: 'search', label: 'Поиск', icon: Search },
  { id: 'collection', label: 'Коллекция', icon: Library },
];

export function BottomNav({ currentTab, onSelectTab }: BottomNavProps) {
  const activeStackLen = useNavigationStore((s) => s.stack.length);
  const activeIndex = Math.max(
    0,
    TABS.findIndex((t) => t.id === currentTab)
  );

  return (
    <nav
      aria-label="Основная навигация"
      className="glass-surface rounded-full p-1 select-none"
    >
      <div className="relative grid grid-cols-3 items-center">
        {/* Animated sliding pill indicator */}
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-1/3 rounded-full transition-transform duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)] pointer-events-none"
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
              onClick={() => {
                if (tab.id !== currentTab) {
                  triggerHaptic('selection');
                } else if (activeStackLen > 0) {
                  triggerHaptic('light');
                } else {
                  triggerHaptic('selection');
                }
                onSelectTab(tab.id);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`relative z-10 w-full flex items-center justify-center gap-1.5 py-2.5 rounded-full spring-press cursor-pointer ${
                isActive ? 'text-white' : 'text-muted hover:text-dark-on-surface'
              }`}
            >
              <Icon
                size={17}
                className="transition-colors duration-200"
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
