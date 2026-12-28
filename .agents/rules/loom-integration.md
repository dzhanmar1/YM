# Правило: Интеграция YM Desktop с экосистемой Loom (НЕ УДАЛЯТЬ)

Этот проект (`ym-desktop` / «Плеер») интегрирован с браузером **Loom** и облачным сервисом **`loom-cloud`**.

Перед изменением `App.tsx`, `TitleBar.tsx`, `playerStore.ts`, `types/index.ts` или `styles/index.css` **обязательно прочитай `LOOM_INTEGRATION.md`** в корне репозитория.

Запрещено:
1. Удалять или ломать `src/hooks/useLoomBridge.ts`, экспорт `window.__YM_LOOM_BRIDGE__` (включая `startWave`, `setWaveMood`, `getHome`, `getPlaylists`, `getPlaylistTracks`, `playPlaylist`, `searchTracks`, `getLikes`, `playTrackById`, `getLyrics`, `playExternal`, `getState`) и события `ym:media:state` / `ym:media:lyrics` / `ym:media:home_result` / `ym:media:playlists_result` / `ym:media:playlist_tracks_result` / `ym:media:search_result` / `ym:media:likes_result` / `loom:media:cmd`.
2. Удалять блок `html[data-loom="1"]` в `src/styles/index.css` или убирать скрытие лишнего хрома/модалок при `?loom=1` в `App.tsx` и `TitleBar.tsx`.
3. Удалять поддержку `external_url` и `source: 'loom-cloud'` в `src/types/index.ts` и `src/store/playerStore.ts` (или начинать отправлять `loom-cloud` треки в Yandex `/play-audio` / `loadLyrics` / `getLyrics`).
4. Ослаблять SSRF-защиту `/api/external-stream` в `server.mjs` или нарушать single-window архитектуру `<AudioEngine />`.
