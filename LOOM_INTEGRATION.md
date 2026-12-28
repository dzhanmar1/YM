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

### 2.2. Телеметрия (`ym:media:state` и `ym:media:lyrics`)
При изменениях в `usePlayerStore` (с throttle `250ms` по `currentTime`, мгновенно при смене трека/паузы/громкости/лайка/наличия текста) отправляется объект:
```ts
{
  playing: boolean;
  trackId: string | null;
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  progress: number;
  duration: number;
  volume: number;
  muted: boolean;
  liked: boolean;
  hasLyrics: boolean;
  source: 'yandex' | 'loom-cloud';
}
```
- В коллбек `window.__LOOM_MEDIA_BRIDGE__?.onState(state)`.
- Через `window.postMessage({ type: 'ym:media:state', state, ...state }, '*')` (и в `window.parent`, если открыто во фрейме).

Тексты песен (`SyncedLyrics`) **не** гоняются в `ym:media:state` на каждый тик `timeupdate`, а отправляются отдельным событием только при смене трека/загрузке текста или по вызову `getLyrics(force?)`:
```ts
{
  trackKey: string;
  synced: boolean;
  lines: Array<{ timeMs: number; text: string }>; // до 300 строк
  plain: string; // до 12 000 символов
}
```
- В коллбек `window.__LOOM_MEDIA_BRIDGE__?.onLyrics(lyrics)`.
- Через `window.postMessage({ type: 'ym:media:lyrics', lyrics }, '*')`.

### 2.3. Команды управления (`window.__YM_LOOM_BRIDGE__` и `loom:media:cmd`)
Экспортируемые методы на `window.__YM_LOOM_BRIDGE__`:
- `play()`, `pause()`, `toggle()`
- `next()`, `prev()`
- `seek(sec: number)`
- `setVolume(volume: number)` (диапазон `0..1`)
- `toggleMute()`, `toggleLike()`
- `startWave()` — запуск/продолжение «Моей волны»
- `setWaveMood(mood: string)` -> `Promise<boolean>` — запуск/переключение «Моей волны» по характеру/настроению (`favorite`, `discover`, `popular`, `energy`/`active`, `happy`/`fun`, `calm`, `sad`; пустое значение/`default`/`all` запускает обычную волну)
- `getHome()` -> `Promise<LoomHomePayload>` — `{ playlists: LoomPlaylistSummary[], moods: LoomWaveMood[] }` (до 30 подборок из `api.getLanding()` + доступные настроения волны)
- `getPlaylists()` -> `Promise<LoomPlaylistSummary[]>` — плейлисты пользователя из `api.getUserPlaylists()` (до 60 штук; `ownerUid: ''` — владелец определяется текущим аккаунтом)
- `getPlaylistTracks(kind: number, ownerUid?: string)` -> `Promise<LoomPlaylistTracksPayload>` — `{ kind, ownerUid, title, coverUrl, tracks }` (до 100 треков `LoomTrackSummary[]`)
- `playPlaylist(kind: number, ownerUid?: string, startIndex?: number)` -> `Promise<boolean>` — загружает плейлист и запускает воспроизведение с `startIndex` в `playerStore`
- `searchTracks(query: string)` -> `Promise<LoomTrackSummary[]>` (до 20 треков)
- `getLikes()` -> `Promise<LoomTrackSummary[]>` (до 50 треков)
- `playTrackById(id: string)` -> `Promise<boolean>` (из кеша поиска/лайков/плейлистов, очереди, истории или `api.getTracksByIds`)
- `getLyrics(force?: boolean)` -> `Promise<LoomLyricsPayload | null>` (использует кеш/`useLyricsStore`/`api.getLyrics`, для `loom-cloud` всегда `null`)
- `playExternal({ url, title?, artist?, album?, coverUrl?, durationMs? })`
- `getState()`

Формат `LoomTrackSummary`:
`{ id, title, artist, album, duration, coverUrl, liked }` (`duration` в секундах).

Формат `LoomPlaylistSummary`:
`{ kind, ownerUid, title, description, trackCount, coverUrl }`.

Формат `LoomWaveMood`:
`{ id, label }` (`favorite`, `discover`, `popular`, `energy`, `happy`, `calm`, `sad`).

Те же команды поддерживаются через `window.postMessage({ type: 'loom:media:cmd', cmd: '...', ... })`:
- `play`, `pause`, `toggle` / `playpause`, `next`, `prev`, `seek`, `setVolume` / `volume`, `toggleMute` / `mute`, `toggleLike` / `toggle_like` / `like`, `playExternal`, `getState`
- `startWave` / `start_wave`, `setWaveMood` / `wave_mood` / `waveMood` (`{ mood }`)
- `getHome` / `get_home` (`{ reqId? }` -> ответ `ym:media:home_result` с `{ reqId, playlists, moods }`)
- `getPlaylists` / `get_playlists` (`{ reqId? }` -> ответ `ym:media:playlists_result` с `{ reqId, playlists }`)
- `getPlaylistTracks` / `get_playlist_tracks` (`{ kind, ownerUid? | owner?, reqId? }` -> ответ `ym:media:playlist_tracks_result` с `{ reqId, kind, owner, ownerUid, title, coverUrl, tracks }`)
- `playPlaylist` / `play_playlist` (`{ kind, ownerUid? | owner?, startIndex? | start_index? | index? }`)
- `searchTracks` / `search_tracks` (`{ query, reqId? }` -> ответ `ym:media:search_result` с `{ reqId, query, tracks }`)
- `getLikes` / `get_likes` (`{ reqId? }` -> ответ `ym:media:likes_result` с `{ reqId, tracks }`)
- `playTrackById` / `play_track_by_id` (`{ id }` / `{ trackId }` / `{ track_id }`)
- `getLyrics` / `get_lyrics` / `request_lyrics` (`{ force? }` -> ответ `ym:media:lyrics`)

### 2.4. Воспроизведение аудио из `loom-cloud`
- Через `window.__YM_LOOM_BRIDGE__.playExternal({ url, title, artist })` или query-параметры `?playUrl=<url>&playTitle=<name>&playArtist=<artist>`.
- `playerStore.ts` воспроизводит `track.external_url` напрямую (без ослабления SSRF-фильтра `/api/external-stream`) и **не отправляет** прослушивания и запросы текстов на серверы Яндекс Музыки.

---

## 3. Неприкосновенные инварианты YM
Интеграция Loom строго соблюдает все правила из `AGENTS.md`:
- Single-window архитектура с постоянно смонтированным `<AudioEngine />`.
- SSRF-защита `/api/external-stream` в `server.mjs` не ослаблена.
- Cooldown/mutex в `playNext` / `playPrev` и политика MediaSession/Web Audio не затронуты.
