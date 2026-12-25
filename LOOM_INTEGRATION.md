# LOOM_INTEGRATION.md — Интеграция YM Desktop («Плеер») с экосистемой Loom

> **ВАЖНО ДЛЯ ВСЕХ БУДУЩИХ РАЗРАБОТЧИКОВ И ИИ-АГЕНТОВ: НЕ УДАЛЯТЬ И НЕ ЛОМАТЬ!**
> Репозиторий `ym-desktop` («Плеер») аддитивно интегрирован с закрытым браузером **Loom** и облачным сервисом **`loom-cloud`**.
> При автономном запуске (Tauri Desktop, обычный браузер, PWA, Android APK без Loom) все интеграции неактивны и **не влияют** на стандартное поведение приложения.

---

## 1. Добавленные и изменённые файлы

### Новые файлы (НЕ УДАЛЯТЬ):
- `src/hooks/useLoomBridge.ts` — мост управления и телеметрии (по образцу `useRedWatchBridge.ts`), детекция `?loom=1`, установка `document.documentElement.dataset.loom = '1'`, экспорт `window.__YM_LOOM_BRIDGE__`, подписка на `usePlayerStore.subscribe`, обработка `postMessage` (`loom:media:cmd` <-> `ym:media:state`) и query-параметра `?playUrl=...&playTitle=...`.
- `.agents/rules/loom-integration.md` — постоянное правило для ИИ-агентов.
- `LOOM_INTEGRATION.md` — этот документ.

### Изменённые файлы (сохранять интеграционные хуки при рефакторинге):
- `src/types/index.ts` — в `TrackItem` добавлены опциональные поля `external_url?: string;` и `source?: 'yandex' | 'loom-cloud';`.
- `src/store/playerStore.ts` — в `playTrack` и `warmNeighborTracks` добавлена прямая поддержка `track.external_url` / `source === 'loom-cloud'` (прямое воспроизведение без обхода SSRF-защиты `/api/external-stream`, без отправки телеметрии в Yandex `startPlayAudioSession`, без `api.getStreamInfo` и без `loadLyrics`).
- `src/styles/index.css` — блок `html[data-loom="1"]` с палитрой Linear Dark (`--bg-app: #0B0C0E`, `--bg-sidebar: #111216`, `--bg-card: #16181E`, `--border-medium: rgba(255,255,255,0.08)`, `--accent-rgb: 94, 106, 210`).
- `src/components/TitleBar.tsx` — при `isLoomEmbedded()` скрываются оконные кнопки, кнопка мини-плеера, бейдж обновлений, логотип `YM` и подсказка `Ctrl K` (сохранены компактная навигация Назад/Вперёд, Поиск и Настройки).
- `src/App.tsx` — подключён `useLoomBridge(Boolean(status?.authenticated))`; в режиме `?loom=1` подавляется автоматическое открытие `WhatsNewModal` и PWA-баннеры обновлений при полном сохранении `<AudioEngine />` и single-window архитектуры.
- `AGENTS.md` — добавлено предупреждение в начале документа со ссылкой на `LOOM_INTEGRATION.md`.

---

## 2. Контракты интеграции

### 2.1. Встроенный режим `?loom=1`
- Активируется при `?loom=1` в URL (сохраняется в `sessionStorage['ym_loom_embed']`, сбрасывается через `?loom=0`) или при наличии `window.__LOOM_MEDIA_BRIDGE__` / `window.__LOOM_BRIDGE__`.
- Выставляет **`document.documentElement.dataset.loom = '1'`**, что активирует Linear Dark токены в `src/styles/index.css`.

### 2.2. Телеметрия (`ym:media:state`)
При изменениях в `usePlayerStore` (с throttle `250ms` по `currentTime`, мгновенно при смене трека/паузы/громкости/лайка) отправляется объект:
```ts
{
  playing: boolean;
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  progress: number;
  duration: number;
  volume: number;
  muted: boolean;
  liked: boolean;
  source: 'yandex' | 'loom-cloud';
}
```
- В коллбек `window.__LOOM_MEDIA_BRIDGE__?.onState(state)`.
- Через `window.postMessage({ type: 'ym:media:state', state, ...state }, '*')` (и в `window.parent`, если открыто во фрейме).

### 2.3. Команды управления (`window.__YM_LOOM_BRIDGE__` и `loom:media:cmd`)
Экспортируемые методы на `window.__YM_LOOM_BRIDGE__`:
- `play()`, `pause()`, `toggle()`
- `next()`, `prev()`
- `seek(sec: number)`
- `setVolume(volume: number)` (диапазон `0..1`)
- `toggleMute()`, `toggleLike()`
- `playExternal({ url, title?, artist?, album?, coverUrl?, durationMs? })`
- `getState()`

Те же команды поддерживаются через `window.postMessage({ type: 'loom:media:cmd', cmd: '...', ... })`.

### 2.4. Воспроизведение аудио из `loom-cloud`
- Через `window.__YM_LOOM_BRIDGE__.playExternal({ url, title, artist })` или query-параметры `?playUrl=<url>&playTitle=<name>&playArtist=<artist>`.
- `playerStore.ts` воспроизводит `track.external_url` напрямую (без ослабления SSRF-фильтра `/api/external-stream`) и **не отправляет** прослушивания и запросы текстов на серверы Яндекс Музыки.

---

## 3. Неприкосновенные инварианты YM
Интеграция Loom строго соблюдает все правила из `AGENTS.md`:
- Single-window архитектура с постоянно смонтированным `<AudioEngine />`.
- SSRF-защита `/api/external-stream` в `server.mjs` не ослаблена.
- Cooldown/mutex в `playNext` / `playPrev` и политика MediaSession/Web Audio не затронуты.
