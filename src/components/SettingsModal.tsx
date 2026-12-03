import React, { useEffect, useRef } from 'react';
import { X, Settings } from 'lucide-react';
import { useWindowStore } from '../store/windowStore';
import { useIsMobile } from '../hooks/useIsMobile';
import { useDraggableSheet } from '../hooks/useDraggableSheet';
import { SettingsPage } from '../pages/SettingsPage';

export function SettingsModal() {
  const isMobile = useIsMobile();
  const { settingsOpen, setSettingsOpen } = useWindowStore();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);

  const { sheetRef, dismissWithAnimation } = useDraggableSheet({
    isOpen: settingsOpen && isMobile,
    onDismiss: () => setSettingsOpen(false),
    backdropRef,
    scrollContainerRef,
    dragHandleSelector: '.sheet-drag-handle',
    threshold: 85,
  });

  const handleClose = () => {
    if (isMobile) dismissWithAnimation();
    else setSettingsOpen(false);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && settingsOpen) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [settingsOpen, setSettingsOpen]);

  if (!settingsOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 select-none">
      <div
        ref={backdropRef}
        className="absolute inset-0 bg-black/75 backdrop-blur-md animate-fade-in"
        onClick={handleClose}
      />
      <div
        ref={isMobile ? sheetRef : undefined}
        onClick={(e) => e.stopPropagation()}
        style={{ willChange: isMobile ? 'transform' : 'auto' }}
        className={`relative z-10 w-full sm:max-w-2xl glass-surface flex flex-col overflow-hidden text-dark-on-surface overscroll-contain ${
          isMobile
            ? 'rounded-t-3xl h-[88vh] animate-sheet-up pb-[calc(18px+var(--sab,0px))]'
            : 'rounded-2xl h-[84vh] max-h-[800px]'
        }`}
      >
        {/* Mobile Swipe Handle */}
        {isMobile && (
          <div className="sheet-drag-handle flex justify-center pt-3 pb-1 shrink-0 cursor-grab">
            <span className="w-10 h-1 rounded-full bg-dark-outline-variant hover:bg-muted transition-colors" />
          </div>
        )}

        {/* Modal Header */}
        <div className="sheet-drag-handle h-14 px-5 border-b border-dark-outline-variant/30 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-accent/20 border border-accent/40 flex items-center justify-center text-accent">
              <Settings size={16} />
            </div>
            <h2 className="font-headline text-title-md text-dark-on-surface font-bold">
              Настройки
            </h2>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Закрыть (Esc)"
            className="w-8 h-8 rounded-lg bg-dark-surface-container-low border border-dark-outline-variant text-muted hover:text-dark-on-surface flex items-center justify-center active:scale-95 transition-transform"
          >
            <X size={16} />
          </button>
        </div>

        {/* Modal Body: Settings Content */}
        <div ref={scrollContainerRef} className="flex-1 overflow-y-auto no-scrollbar">
          <SettingsPage />
        </div>
      </div>
    </div>
  );
}
