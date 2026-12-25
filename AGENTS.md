---
description: Architectural invariants, platform pitfalls, and engineering guardrails for YM (Desktop Tauri v2, Web/PWA, and Android APK).
---

# YM Engineering Guardrails

> ⚠️ **ВАЖНО (Интеграция с экосистемой Loom — НЕ УДАЛЯТЬ!):**
> Проект `ym-desktop` аддитивно интегрирован с закрытым браузером **Loom** и облачным сервисом **`loom-cloud`** (`src/hooks/useLoomBridge.ts`, `window.__YM_LOOM_BRIDGE__`, `ym:media:state` / `loom:media:cmd`, встроенный режим `?loom=1` / `html[data-loom="1"]` в Linear Dark, воспроизведение `TrackItem.external_url` с `source: 'loom-cloud'`).
> Перед рефакторингом `App.tsx`, `TitleBar.tsx`, `playerStore.ts`, `types/index.ts` или `styles/index.css` **обязательно прочитай [`LOOM_INTEGRATION.md`](./LOOM_INTEGRATION.md)** и сохраняй эти контракты рабочими!

## Environment & Shell
- Workspace shell is Windows PowerShell 5.1: NEVER use `&&` or `||`; chain commands with `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE };`.
- Always check real exit codes before claiming any build or test passed.

## Desktop (Tauri v2 / Windows WebView2)
- **Single-window architecture only:** NEVER add a second hidden transparent WebView2 window (e.g., `mini`) or call `main_win.hide()` for mini-player mode — it triggers Windows DWM/WebView2 deadlocks and suspends `AudioEngine`. Always use the single `"main"` window compact mode (`desktopMiniMode` + `<MiniPlayerView />`) while keeping `<AudioEngine />` mounted permanently.
- All window-manipulating Tauri commands MUST be `pub async fn` and dispatch Win32/window mutations via `app.run_on_main_thread(...)`, emitting events outside blocking window calls.
- Keep `tauri-plugin-single-instance` registered FIRST on desktop so duplicate launches focus the existing window/tray copy.
- Local audio cache (`audio_cache/` + `db.rs`) must respect `cache_mode` (`liked_only` default, `all`, `manual`) and `cache_limit_mb` LRU eviction without deleting manually pinned (`pinned = 1`) tracks.

## Mobile PWA & Android APK Audio / MediaSession
- **Never attach Web Audio `createMediaElementSource` on Android/iOS by default** (only when non-flat EQ or LUFS normalization is enabled; iOS foreground crossfade only when `crossfadeSeconds > 0` and visible). Android Chrome kills Web Audio contexts when the screen turns off.
- For mobile orb reactivity without hijacking audio output, use read-only foreground `captureStream()` (not connected to `destination`) with an organic rhythm fallback in `audioVisualizer.ts`.
- Never run aggressive `<audio>` `load()`/`rebind` while `document.visibilityState !== 'visible'` or on short `< 4s` mobile `stalled`/`suspend` events.
- Guard `playNext`/`playPrev`/`handleTrackEnded` with an advancing mutex/cooldown and ignore `MEDIA_ERR_ABORTED` (code 1) and stale track events.
- Keep MediaSession continuous on track transitions (never clear active `src = ''` on mobile). Always clear `seekforward`/`seekbackward` to `null` BEFORE registering `previoustrack`/`nexttrack`, re-assert handlers on `playing`, and pass `playbackRate: 1.0` (never `0.0`) to `setPositionState`.
- Keep Android native overlays inside `src-tauri/android-overlays/` and apply them idempotently via `scripts/apply-android-overlays.mjs` (since `src-tauri/gen/android` is generated in CI).

## Yandex Music & FckCensor API
- Listening history sync MUST report to BOTH `POST /plays?clientNow=<ISO_MILLIS_Z>` (JSON `{ plays: [...] }`) AND `POST /play-audio` (integer `track-length-seconds`, millisecond ISO `Z`, no invalid fields), including a 30s playback milestone.
- My Wave uses `Rotor Sessions` (`POST /rotor/session/new`, `/tracks`, `/feedback`) with composite `trackId:albumId` and safe fallback to legacy `/rotor/station/*`.
- External FckCensor audio proxy (`/external`, `/api/external-stream`) MUST enforce scheme + private-IP/DNS SSRF checks + GitHub/jsDelivr hostname allowlist, prefer `cdn.jsdelivr.net` with fallback to `raw.githubusercontent.com`, strip `X-Content-Type-Options: nosniff`, and sniff audio magic bytes to emit `audio/*` MIME.

## UI & Mobile Ergonomics
- Keep viewport anti-zoom (`maximum-scale=1.0, user-scalable=no, viewport-fit=cover`) and `touch-action: manipulation` on interactive controls.
- Render all track progress bars via GPU `transform: scaleX(...)` with `touch-action: none` and Pointer Events (never animate `width` with CSS transitions during playback).
- Guard `useIsMobile()` / `useViewportMode()` against Desktop Tauri compact mini-player sizes so Desktop never enters mobile landscape or Auto-Zen mode.
- Follow Impeccable craft-floor (44px+ mobile touch targets, `tabular-nums`, no decorative `border-left` > 1px side-tabs, themed focus rings and scrollbars).
