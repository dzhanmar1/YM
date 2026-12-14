// Native Android WebView bridge (`window.__YM_ANDROID__`) for Tauri v2 APK builds.
// Complete no-op on Desktop (Windows/macOS/Linux), iOS, and Web PWA.

export type AndroidMediaAction =
  | 'play'
  | 'pause'
  | 'toggle'
  | 'next'
  | 'prev'
  | 'like';

export interface AndroidMediaPayload {
  title: string;
  artist: string;
  album?: string;
  coverUrl?: string | null;
  isPlaying: boolean;
  isLiked?: boolean;
  positionMs?: number;
  durationMs?: number;
}

export interface AndroidMediaActionEventDetail {
  action: AndroidMediaAction;
}

export const ANDROID_MEDIA_ACTION_EVENT = 'ym-android-media-action';

interface YmAndroidNativeInterface {
  updatePlaybackState: (json: string) => void;
  stopService: () => void;
  requestNotificationPermission?: () => void;
}

declare global {
  interface Window {
    __YM_ANDROID__?: YmAndroidNativeInterface;
  }
}

const VALID_ACTIONS: ReadonlySet<string> = new Set<AndroidMediaAction>([
  'play',
  'pause',
  'toggle',
  'next',
  'prev',
  'like',
]);

let lastSentSignature = '';
let lastSentPositionMs = -1;
let lastSentAt = 0;
let notificationPermissionRequested = false;

function getNativeBridge(): YmAndroidNativeInterface | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.__YM_ANDROID__;
  if (!bridge || typeof bridge.updatePlaybackState !== 'function') {
    return null;
  }
  return bridge;
}

function sanitizeNonNegativeMs(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.round(value);
}

/**
 * Returns true ONLY inside the native Tauri Android APK where `MainActivity`
 * has injected `window.__YM_ANDROID__`. Always false on Desktop, iOS, and PWA.
 */
export function isNativeAndroidApp(): boolean {
  return getNativeBridge() !== null;
}

/**
 * Requests Android 13+ (API 33+) `POST_NOTIFICATIONS` runtime permission once
 * so the Foreground Media Playback notification is visible in the shade and lock screen.
 * Safe no-op on non-Android platforms and Android <= 12.
 */
export function requestAndroidNotificationPermission(): void {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.requestNotificationPermission !== 'function') {
    return;
  }
  try {
    notificationPermissionRequested = true;
    bridge.requestNotificationPermission();
  } catch {
    // Ignore bridge errors on unsupported devices
  }
}

/**
 * Pushes current track metadata, play state, artwork URL, like state, and
 * timeline position to native `YmMediaService` (MediaSessionCompat + AudioFocus +
 * WakeLock + MediaStyle Notification) and `YmPlayerWidgetProvider` (4x1/4x2 widget).
 *
 * Automatically deduplicates high-frequency position ticks while passing track,
 * play/pause, like, and seek jumps through immediately.
 */
export function syncAndroidNativeMedia(payload: AndroidMediaPayload): void {
  const bridge = getNativeBridge();
  if (!bridge) return;

  const title = (payload.title || '').trim() || 'YM';
  const artist = (payload.artist || '').trim();
  const album = (payload.album || '').trim();
  const coverUrl = (payload.coverUrl || '').trim();
  const isPlaying = Boolean(payload.isPlaying);
  const isLiked = Boolean(payload.isLiked);
  const positionMs = sanitizeNonNegativeMs(payload.positionMs);
  const durationMs = sanitizeNonNegativeMs(payload.durationMs);

  const signature = `${title}\0${artist}\0${album}\0${coverUrl}\0${isPlaying ? 1 : 0}\0${isLiked ? 1 : 0}\0${durationMs}`;
  const now = Date.now();
  const positionDelta = Math.abs(positionMs - lastSentPositionMs);

  // Skip redundant JNI calls when only smooth playback time ticked slightly
  if (
    signature === lastSentSignature &&
    now - lastSentAt < 1500 &&
    positionDelta < 2000
  ) {
    return;
  }

  lastSentSignature = signature;
  lastSentPositionMs = positionMs;
  lastSentAt = now;

  if (isPlaying && !notificationPermissionRequested) {
    requestAndroidNotificationPermission();
  }

  try {
    const serialized = JSON.stringify({
      title,
      artist,
      album,
      coverUrl,
      isPlaying,
      isLiked,
      positionMs,
      durationMs,
    });
    bridge.updatePlaybackState(serialized);
  } catch {
    // Never let native bridge failures interrupt JS audio playback
  }
}

/**
 * Stops the native Android Foreground Media Service, releases WakeLock & AudioFocus,
 * and clears active playback state on the Home Screen Widget.
 * Safe no-op on non-Android platforms.
 */
export function stopAndroidNativeMedia(): void {
  lastSentSignature = '';
  lastSentPositionMs = -1;
  lastSentAt = 0;

  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.stopService !== 'function') return;

  try {
    bridge.stopService();
  } catch {
    // Ignore bridge teardown errors
  }
}

/**
 * Subscribes to native media actions triggered from the Android MediaStyle
 * notification, lock screen, Bluetooth headset buttons, or Home Screen Widget.
 * Returns an unsubscribe cleanup function. Complete no-op on non-Android platforms.
 */
export function subscribeAndroidMediaActions(
  handler: (action: AndroidMediaAction) => void,
): () => void {
  if (!isNativeAndroidApp() || typeof window === 'undefined') {
    return () => {};
  }

  const listener = (event: Event) => {
    const detail = (event as CustomEvent<AndroidMediaActionEventDetail | undefined>)
      ?.detail;
    const action = detail?.action;
    if (typeof action !== 'string' || !VALID_ACTIONS.has(action)) {
      return;
    }
    try {
      handler(action as AndroidMediaAction);
    } catch {
      // Isolate consumer errors from native WebView event dispatch
    }
  };

  window.addEventListener(ANDROID_MEDIA_ACTION_EVENT, listener);
  return () => {
    window.removeEventListener(ANDROID_MEDIA_ACTION_EVENT, listener);
  };
}
