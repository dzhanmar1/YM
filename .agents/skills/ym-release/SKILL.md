---
name: ym-release
description: >-
  Step-by-step release checklist for bumping versions, Service Worker cache,
  changelog, running full JS/Rust/Impeccable verification, tagging, and deploying YM.
  Use whenever preparing or shipping a new YM Desktop, PWA, or Android APK release.
---

# YM Release Procedure

## 1. Synchronize Version & SW Cache (11 Locations)
Update the version string (`X.Y.Z`) across every single location:
1. `package.json` (`"version"`)
2. `src-tauri/Cargo.toml` (`version`)
3. `src-tauri/tauri.conf.json` (`"version"`)
4. `server.mjs` (`let APP_VERSION = 'X.Y.Z'`)
5. `src/store/updaterStore.ts` (all fallback version strings)
6. `src/components/WhatsNewModal.tsx` (fallback string)
7. `src/App.tsx` (fallback string)
8. `public/sw.js` (increment `CACHE_NAME = 'ym-pwa-vN'`)
9. `src/api/webAdapter.ts` (match `'ym-pwa-vN'` in cache cleanup)
10. `CHANGELOG.md` (add Russian release section at top)
11. `src/data/changelog.ts` (add matching structured entry at top of `CHANGELOG`)

## 2. Full Verification Suite (Windows PowerShell 5.1)
Run every check and confirm exit code `0`:
```powershell
node --check server.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node --check scripts/apply-android-overlays.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
cargo check --manifest-path src-tauri/Cargo.toml; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
cargo test --manifest-path src-tauri/Cargo.toml; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```
If UI files changed, also run the Impeccable mechanical detector:
```powershell
& "C:\Users\dzhan\.gemini\config\skills\impeccable\scripts\impeccable.cmd" detect --json --changed
```

## 3. Git Commit, Tag & Push (Only When User Approves)
```powershell
git status --short
git add -A
git commit -m "feat: release vX.Y.Z (<concise summary>)"
git tag -a vX.Y.Z -m "YM vX.Y.Z"
git push origin main
git push origin vX.Y.Z
```
Tag push `vX.Y.Z` automatically builds Windows Desktop release (`release-desktop.yml`) and Android APK (`build-apk.yml`).

## 4. PWA Server Deploy Reminder
Provide the server update command in the final message:
```bash
cd ~/YM && git pull origin main && docker compose up -d --build
```
