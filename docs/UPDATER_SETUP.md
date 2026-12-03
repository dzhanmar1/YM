# Настройка автоматического обновления (Tauri v2 Updater)

Desktop-приложение **YM Desktop** уже поддерживает два режима проверки и установки обновлений:

1. **GitHub Releases API (работает «из коробки»)** — проверяет последний релиз репозитория `dzhanmar1/YM` по тегу (`v*`), сравнивает semver-версию с текущей (`0.2.0`) и скачивает подходящий установщик (`.exe` / `.msi` / `.dmg` / `.AppImage`).
2. **Встроенный подписанный Tauri Updater (`@tauri-apps/plugin-updater`)** — автоматически скачивает delta/signed пакет, проверяет криптографическую подпись `minisign`, устанавливает и перезапускает приложение одной кнопкой.

Ниже описано, как включить подписанные автообновления через CI (`.github/workflows/release-desktop.yml`).

---

## Шаг 1. Сгенерируйте пару ключей подписи

Выполните локально (один раз):

```bash
npx tauri signer generate -w ~/.tauri/ym-desktop.key
```

Команда попросит придумать пароль и выведет:
- Путь к приватному ключу (`~/.tauri/ym-desktop.key`)
- Публичный ключ (`pubkey`) — длинная строка base64

---

## Шаг 2. Добавьте приватный ключ в GitHub Secrets

Откройте **Settings → Secrets and variables → Actions** вашего репозитория `dzhanmar1/YM` и создайте два секрета:

- `TAURI_SIGNING_PRIVATE_KEY` — содержимое файла `~/.tauri/ym-desktop.key`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — пароль, заданный при генерации (или пустая строка, если без пароля)

---

## Шаг 3. Включите `plugins.updater` в `src-tauri/tauri.conf.json`

> **Важно:** никогда не добавляйте `"pubkey": ""` в `tauri.conf.json` — Tauri CLI завершит сборку с ошибкой, если секция указана без валидного публичного ключа.

После генерации реального `pubkey` добавьте в `src-tauri/tauri.conf.json`:

```json
{
  "bundle": {
    "createUpdaterArtifacts": true
  },
  "plugins": {
    "updater": {
      "pubkey": "ВАШ_ПУБЛИЧНЫЙ_КЛЮЧ_BASE64",
      "endpoints": [
        "https://github.com/dzhanmar1/YM/releases/latest/download/latest.json"
      ]
    }
  }
}
```

---

## Шаг 4. Выпуск нового релиза

1. Поднимите версию в `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` и `vite.config.ts` (`__APP_VERSION__`).
2. Создайте и отправьте тег:

```bash
git tag v0.2.1
git push origin v0.2.1
```

GitHub Actions автоматически соберёт установщики для Windows, macOS и Linux и приложит `latest.json` с подписями в GitHub Release.
