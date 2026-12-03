/**
 * Cross-platform Micro-Haptics utility (Android Vibration API + iOS Safari 17.4+/18 Taptic Switch fallback).
 */

export type HapticStyle =
  | 'tap'
  | 'selection'
  | 'light'
  | 'medium'
  | 'heavy'
  | 'success'
  | 'like'
  | 'warning'
  | 'error';

export interface HapticOptions {
  /** Skip synthetic iOS switch click during active touchmove so WebKit touch/scroll tracking never stalls */
  fromTouchMove?: boolean;
}

const HAPTICS_STORAGE_KEY = 'ym_haptics_enabled';
const IOS_TAPTIC_COOLDOWN_MS = 60;
let iosSwitchLabelEl: HTMLLabelElement | null = null;
let lastIosTapticAt = 0;

export function isHapticsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(HAPTICS_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

function isAppleTouchEnvironment(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPhone|iPad|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function triggerIosTapticSwitch(): void {
  if (typeof document === 'undefined' || !document.body) return;
  const now = performance.now();
  if (now - lastIosTapticAt < IOS_TAPTIC_COOLDOWN_MS) return;
  lastIosTapticAt = now;

  try {
    if (!iosSwitchLabelEl) {
      const label = document.createElement('label');
      label.setAttribute('aria-hidden', 'true');
      label.style.position = 'fixed';
      label.style.top = '0px';
      label.style.left = '0px';
      label.style.width = '0px';
      label.style.height = '0px';
      label.style.overflow = 'hidden';
      label.style.opacity = '0';
      label.style.pointerEvents = 'none';
      label.style.zIndex = '-1';

      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('switch', '');
      input.tabIndex = -1;

      label.addEventListener('click', (e) => {
        e.stopPropagation();
      });

      label.appendChild(input);
      document.body.appendChild(label);
      iosSwitchLabelEl = label;
    }
    iosSwitchLabelEl.click();
  } catch {
    // Ignore on unsupported WebKit versions
  }
}

export function triggerHaptic(style: HapticStyle = 'light', options?: HapticOptions): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (!isHapticsEnabled()) return;

  try {
    if ('vibrate' in navigator && typeof navigator.vibrate === 'function') {
      let didVibrate = false;
      switch (style) {
        case 'tap':
          didVibrate = navigator.vibrate(5);
          break;
        case 'selection':
          didVibrate = navigator.vibrate(6);
          break;
        case 'light':
          didVibrate = navigator.vibrate(10);
          break;
        case 'medium':
          didVibrate = navigator.vibrate(18);
          break;
        case 'heavy':
          didVibrate = navigator.vibrate(28);
          break;
        case 'like':
          didVibrate = navigator.vibrate([10, 35, 16]);
          break;
        case 'success':
          didVibrate = navigator.vibrate([8, 40, 12]);
          break;
        case 'warning':
          didVibrate = navigator.vibrate([15, 60, 15]);
          break;
        case 'error':
          didVibrate = navigator.vibrate([20, 45, 20, 45, 28]);
          break;
      }
      if (didVibrate) return;
    }

    if (isAppleTouchEnvironment()) {
      if (options?.fromTouchMove) return;
      triggerIosTapticSwitch();
    }
  } catch {
    // Fail silently if blocked by browser policy
  }
}
