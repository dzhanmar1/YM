import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/index.css';

declare global {
  interface Window {
    __YM_SW_REG__?: ServiceWorkerRegistration | null;
    __YM_APPLY_PWA_UPDATE__?: () => Promise<void>;
  }
}

window.__YM_APPLY_PWA_UPDATE__ = async () => {
  try {
    const reg = window.__YM_SW_REG__ || (await navigator.serviceWorker?.getRegistration?.());
    if (reg?.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (e) {
    console.warn('PWA update cleanup failed:', e);
  }
  window.location.reload();
};

// Register Service Worker for PWA (Web mode only)
if ('serviceWorker' in navigator && !(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        window.__YM_SW_REG__ = reg;
        if (reg.waiting) {
          window.dispatchEvent(new CustomEvent('ym-pwa-update-ready'));
        }
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              window.dispatchEvent(new CustomEvent('ym-pwa-update-ready'));
            }
          });
        });
      })
      .catch((err) => {
        console.warn('Service Worker registration failed:', err);
      });
  });
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
