import React from 'react';
import { AlertTriangle, RefreshCw, Trash2 } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Непредвиденная ошибка интерфейса',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('ErrorBoundary caught render error:', error, info);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleResetAndReload = async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      localStorage.removeItem('ym_player_session_state');
    } catch {}
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen w-full bg-[#10131C] text-[#E0E2EF] flex items-center justify-center p-6 select-none">
        <div className="max-w-md w-full rounded-2xl bg-[#181B24] border border-[#2D303A] p-7 text-center shadow-2xl">
          <div className="w-12 h-12 rounded-2xl bg-[#FF3B5C]/15 border border-[#FF3B5C]/40 text-[#FF3B5C] flex items-center justify-center mx-auto mb-4">
            <AlertTriangle size={24} />
          </div>
          <h1 className="font-display text-xl font-bold mb-2">Что-то пошло не так</h1>
          <p className="text-xs text-[#9EA3B8] leading-relaxed mb-5 break-words">
            {this.state.errorMessage}
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center">
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FF3B5C] hover:brightness-110 text-white text-xs font-semibold cursor-pointer"
            >
              <RefreshCw size={14} />
              <span>Перезагрузить</span>
            </button>
            <button
              type="button"
              onClick={this.handleResetAndReload}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#272A33] border border-[#2D303A] text-[#E0E2EF] hover:bg-white/10 text-xs font-medium cursor-pointer"
            >
              <Trash2 size={14} />
              <span>Сбросить кэш</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
