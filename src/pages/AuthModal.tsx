import { useState, useEffect, useCallback } from 'react';
import {
  ExternalLink,
  Key,
  Cookie,
  Loader2,
  Clipboard,
  CheckCircle2,
  Smartphone,
  Minus,
  X,
} from 'lucide-react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useAuthStore } from '../store/authStore';
import { useIsMobile } from '../hooks/useIsMobile';

function extractOAuthToken(input: string): string {
  const cleaned = input.trim();
  if (cleaned.includes('access_token=')) {
    const match = cleaned.match(/access_token=([^&#\s]+)/);
    if (match && match[1]) {
      return match[1];
    }
  }
  return cleaned;
}

export function AuthModal() {
  const isMobile = useIsMobile();
  const [method, setMethod] = useState<'token' | 'cookies'>('token');
  const [value, setValue] = useState('');
  const [clipboardTokenDetected, setClipboardTokenDetected] = useState<string | null>(null);
  const { loginWithToken, loginWithCookies, isLoading, error } = useAuthStore();

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash) {
      const hash = window.location.hash;
      if (hash.includes('access_token=')) {
        const token = extractOAuthToken(hash);
        if (token.length > 20) {
          setValue(token);
          loginWithToken(token);
          try {
            window.history.replaceState(null, '', window.location.pathname);
          } catch {}
        }
      }
    }
  }, [loginWithToken]);

  const handleOpenOAuthUrl = async () => {
    const oauthUrl =
      'https://oauth.yandex.ru/authorize?response_type=token&client_id=23cabbbdc6cd418abb4b39c32c41195d';
    if (isTauri()) {
      try {
        await openUrl(oauthUrl);
        return;
      } catch {}
    }
    window.open(oauthUrl, '_blank');
  };

  const checkClipboard = useCallback(async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text && (text.includes('access_token=') || text.startsWith('y0_AgAAAA'))) {
          const extracted = extractOAuthToken(text);
          if (extracted.length > 20) {
            setClipboardTokenDetected(extracted);
            setValue(extracted);
            return extracted;
          }
        }
      }
    } catch {}
    return null;
  }, []);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkClipboard();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleVisibility);
    };
  }, [checkClipboard]);

  const handleQuickPasteAndLogin = async () => {
    let token = clipboardTokenDetected;
    if (!token) {
      token = await checkClipboard();
    }
    if (token) {
      await loginWithToken(token).catch(() => {});
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;

    if (method === 'token') {
      const cleanToken = extractOAuthToken(trimmed);
      setValue(cleanToken);
      await loginWithToken(cleanToken).catch(() => {});
    } else {
      await loginWithCookies(trimmed).catch(() => {});
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-dark-surface flex flex-col overflow-y-auto pt-[var(--sat,0px)] pb-[var(--sab,0px)]">
      {/* Frameless Desktop Window Controls Bar */}
      {isTauri() && (
        <div
          data-tauri-drag-region
          onMouseDown={(e) => {
            if (e.button === 0 && !(e.target as HTMLElement).closest('button')) {
              getCurrentWindow().startDragging().catch(() => {});
            }
          }}
          className="h-11 px-4 flex items-center justify-between border-b border-dark-outline-variant/60 bg-dark-surface-container-low/80 shrink-0 select-none"
        >
          <div className="flex items-center gap-2 pointer-events-none">
            <span className="w-5 h-5 rounded-md bg-accent text-white text-[10px] font-black flex items-center justify-center">
              YM
            </span>
            <span className="text-xs font-semibold text-dark-on-surface-variant">YM Aura</span>
          </div>
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => getCurrentWindow().minimize().catch(() => {})}
              className="w-9 h-9 flex items-center justify-center text-dark-on-surface-variant hover:text-dark-on-surface hover:bg-white/[0.06] rounded-lg transition-colors cursor-pointer"
              title="Свернуть"
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              onClick={() => getCurrentWindow().close().catch(() => {})}
              className="w-9 h-9 flex items-center justify-center text-dark-on-surface-variant hover:text-white hover:bg-accent rounded-lg transition-colors cursor-pointer"
              title="Закрыть"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Ambient Aura Glow */}
      <div className="pointer-events-none fixed -top-24 left-1/2 -translate-x-1/2 w-96 h-96 rounded-full bg-accent opacity-10 blur-3xl" />

      <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="relative z-10 w-full max-w-[440px] bg-dark-surface-container border border-dark-outline-variant rounded-2xl p-6 sm:p-8 shadow-2xl">
          {/* Brand Header */}
          <div className="text-center mb-6">
            <div className="w-12 h-12 rounded-2xl bg-accent text-white font-display font-black text-lg flex items-center justify-center mx-auto mb-3.5 shadow-lg shadow-accent/30">
              YM
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-extrabold text-dark-on-surface tracking-tight">
              Вход в Яндекс Музыку
            </h1>
            <p className="text-xs text-dark-on-surface-variant mt-1.5 leading-relaxed">
              {isMobile
                ? 'Войдите в Яндекс ID для «Моей волны» и ваших плейлистов'
                : 'Авторизуйтесь для доступа к библиотеке и персональным рекомендациям'}
            </p>
          </div>

          {/* One-Tap OAuth Helper Card */}
          <div className="bg-dark-surface-container-low border border-dark-outline-variant rounded-xl p-4 mb-5">
            <div className="flex items-center gap-2 mb-2 text-dark-on-surface font-semibold text-xs">
              <Smartphone size={15} className="text-accent" />
              <span>Быстрая авторизация через Яндекс ID:</span>
            </div>

            <div className="text-xs text-dark-on-surface-variant leading-relaxed mb-3.5">
              1. Нажмите кнопку входа и подтвердите доступ в браузере.
              <br />
              2. Скопируйте адрес страницы с токеном.
              <br />
              3. Вернитесь в YM — токен подхватится автоматически.
            </div>

            <button
              type="button"
              onClick={handleOpenOAuthUrl}
              className="w-full py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md shadow-accent/20 transition-all cursor-pointer"
            >
              <ExternalLink size={15} />
              <span>1. Открыть вход в Яндекс ID</span>
            </button>

            <button
              type="button"
              onClick={handleQuickPasteAndLogin}
              disabled={isLoading}
              className={`w-full mt-2 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                clipboardTokenDetected
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-dark-surface-container-highest border-dark-outline-variant text-dark-on-surface-variant hover:text-dark-on-surface'
              }`}
            >
              {clipboardTokenDetected ? <CheckCircle2 size={15} /> : <Clipboard size={15} />}
              <span>
                {clipboardTokenDetected
                  ? '2. Токен обнаружен! Нажмите, чтобы войти'
                  : '2. Вставить скопированный токен / URL'}
              </span>
            </button>
          </div>

          {/* Method Toggle */}
          <div className="grid grid-cols-2 bg-dark-surface-container-low border border-dark-outline-variant rounded-xl p-1 mb-4">
            <button
              type="button"
              onClick={() => setMethod('token')}
              className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                method === 'token'
                  ? 'bg-dark-surface-container-highest text-dark-on-surface'
                  : 'text-dark-on-surface-variant hover:text-dark-on-surface'
              }`}
            >
              <Key size={13} />
              <span>Ввести токен</span>
            </button>

            <button
              type="button"
              onClick={() => setMethod('cookies')}
              className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                method === 'cookies'
                  ? 'bg-dark-surface-container-highest text-dark-on-surface'
                  : 'text-dark-on-surface-variant hover:text-dark-on-surface'
              }`}
            >
              <Cookie size={13} />
              <span>Cookies</span>
            </button>
          </div>

          {/* Input Form (16px font on mobile prevents iOS Safari auto-zoom) */}
          <form onSubmit={handleLogin}>
            <div className="mb-4">
              <input
                type="text"
                placeholder={
                  method === 'token'
                    ? 'y0_AgAAAA... (или вставьте всю строку)'
                    : 'Session_id=3:17...'
                }
                value={value}
                onChange={(e) => {
                  const val = e.target.value;
                  if (method === 'token' && val.includes('access_token=')) {
                    setValue(extractOAuthToken(val));
                  } else {
                    setValue(val);
                  }
                }}
                className="w-full bg-dark-surface border border-dark-outline-variant rounded-xl text-dark-on-surface px-3.5 py-3 text-[16px] md:text-xs font-mono placeholder:text-dark-on-surface-variant/50 focus:border-accent focus:outline-none transition-colors"
              />
            </div>

            {error && (
              <div className="text-xs text-rose-400 mb-4 leading-relaxed break-words bg-rose-500/10 border border-rose-500/30 px-3 py-2.5 rounded-xl">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isLoading || !value.trim()}
              className="w-full py-3 rounded-xl bg-dark-on-surface hover:opacity-90 disabled:opacity-40 text-dark-surface font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              {isLoading && <Loader2 size={16} className="animate-spin" />}
              <span>{isLoading ? 'Авторизация...' : 'Войти в аккаунт'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
