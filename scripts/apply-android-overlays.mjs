#!/usr/bin/env node
/**
 * Idempotently applies YM's native Android overlays (Foreground Media Service,
 * MediaSessionCompat, AudioFocus, WakeLock, Home Screen Widget 4x1/4x2, and
 * WebView JS Bridge) onto `src-tauri/gen/android`.
 *
 * Works both locally and in GitHub Actions right after `npx tauri android init --ci`.
 *
 * Usage:
 *   node scripts/apply-android-overlays.mjs
 *   node scripts/apply-android-overlays.mjs --android-dir /path/to/gen/android
 *   node scripts/apply-android-overlays.mjs --package com.ym.desktop
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const OVERLAY_ROOT = path.join(REPO_ROOT, 'src-tauri', 'android-overlays');
const DEFAULT_ANDROID_DIR = path.join(REPO_ROOT, 'src-tauri', 'gen', 'android');
const TAURI_CONF_PATH = path.join(REPO_ROOT, 'src-tauri', 'tauri.conf.json');
const DEFAULT_PACKAGE = 'com.ym.desktop';

const REQUIRED_PERMISSIONS = [
  'android.permission.INTERNET',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'android.permission.WAKE_LOCK',
  'android.permission.POST_NOTIFICATIONS',
];

const MANIFEST_START_MARKER = '<!-- YM_ANDROID_OVERLAY_START -->';
const MANIFEST_END_MARKER = '<!-- YM_ANDROID_OVERLAY_END -->';

const PROGUARD_START_MARKER = '# YM_ANDROID_OVERLAY_PROGUARD_START';
const PROGUARD_END_MARKER = '# YM_ANDROID_OVERLAY_PROGUARD_END';

function parseArgs(argv) {
  let androidDir = DEFAULT_ANDROID_DIR;
  let pkg = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--android-dir' && argv[i + 1]) {
      androidDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--android-dir=')) {
      androidDir = path.resolve(arg.slice('--android-dir='.length));
    } else if (arg === '--package' && argv[i + 1]) {
      pkg = argv[i + 1].trim();
      i += 1;
    } else if (arg.startsWith('--package=')) {
      pkg = arg.slice('--package='.length).trim();
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/apply-android-overlays.mjs [--android-dir <dir>] [--package <id>]',
      );
      process.exit(0);
    }
  }

  return { androidDir, pkg };
}

function detectPackageName(explicitPkg) {
  if (explicitPkg) return explicitPkg;
  try {
    const conf = JSON.parse(fs.readFileSync(TAURI_CONF_PATH, 'utf8'));
    if (typeof conf.identifier === 'string' && conf.identifier.trim()) {
      return conf.identifier.trim();
    }
  } catch {
    // Fallback to default package name
  }
  return DEFAULT_PACKAGE;
}

function adaptPackageContent(content, targetPackage) {
  if (targetPackage === DEFAULT_PACKAGE) return content;
  return content
    .replaceAll(`package ${DEFAULT_PACKAGE}`, `package ${targetPackage}`)
    .replaceAll(`"${DEFAULT_PACKAGE}.`, `"${targetPackage}.`)
    .replaceAll(`class ${DEFAULT_PACKAGE}.`, `class ${targetPackage}.`);
}

function writeIfChanged(destPath, content) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  if (fs.existsSync(destPath)) {
    const existing = fs.readFileSync(destPath, 'utf8');
    if (existing === content) {
      return false;
    }
  }
  fs.writeFileSync(destPath, content, 'utf8');
  return true;
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function copyKotlinSources(androidDir, pkgName) {
  const srcJavaDir = path.join(OVERLAY_ROOT, 'java');
  const pkgSegments = pkgName.split('.');
  const destJavaDir = path.join(androidDir, 'app', 'src', 'main', 'java', ...pkgSegments);

  let updated = 0;
  let unchanged = 0;

  for (const srcFile of walkFiles(srcJavaDir)) {
    if (!srcFile.endsWith('.kt') && !srcFile.endsWith('.java')) continue;
    const rel = path.relative(srcJavaDir, srcFile);
    const destFile = path.join(destJavaDir, rel);
    const raw = fs.readFileSync(srcFile, 'utf8');
    const adapted = adaptPackageContent(raw, pkgName);
    if (writeIfChanged(destFile, adapted)) {
      updated += 1;
    } else {
      unchanged += 1;
    }
  }

  return { updated, unchanged, destJavaDir };
}

function copyXmlResources(androidDir) {
  const srcResDir = path.join(OVERLAY_ROOT, 'res');
  const destResDir = path.join(androidDir, 'app', 'src', 'main', 'res');

  let updated = 0;
  let unchanged = 0;

  for (const srcFile of walkFiles(srcResDir)) {
    const rel = path.relative(srcResDir, srcFile);
    const destFile = path.join(destResDir, rel);
    const raw = fs.readFileSync(srcFile, 'utf8');
    if (writeIfChanged(destFile, raw)) {
      updated += 1;
    } else {
      unchanged += 1;
    }
  }

  return { updated, unchanged };
}

function extractMarkedBlock(templateContent, startMarker, endMarker) {
  const startIdx = templateContent.indexOf(startMarker);
  const endIdx = templateContent.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    throw new Error(`Missing markers ${startMarker} .. ${endMarker} in overlay template`);
  }
  return templateContent.slice(startIdx, endIdx + endMarker.length).trim();
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function patchAndroidManifest(androidDir, pkgName) {
  const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
  }

  const templatePath = path.join(OVERLAY_ROOT, 'templates', 'manifest-additions.xml');
  const templateRaw = fs.readFileSync(templatePath, 'utf8');
  const componentsBlock = adaptPackageContent(
    extractMarkedBlock(templateRaw, MANIFEST_START_MARKER, MANIFEST_END_MARKER),
    pkgName,
  );

  const original = fs.readFileSync(manifestPath, 'utf8');
  const newline = original.includes('\r\n') ? '\r\n' : '\n';
  let content = original.replace(/\r\n/g, '\n');

  // 1. Ensure required Android 13+/14+ permissions exist before <application
  const missingPermissions = REQUIRED_PERMISSIONS.filter((perm) => {
    const permRegex = new RegExp(
      `<uses-permission[^>]*android:name\\s*=\\s*"${escapeRegExp(perm)}"[^>]*/?>`,
    );
    return !permRegex.test(content);
  });

  if (missingPermissions.length > 0) {
    const permLines = missingPermissions
      .map((perm) => `    <uses-permission android:name="${perm}" />`)
      .join('\n');

    const appTagIndex = content.search(/^[ \t]*<application\b/m);
    if (appTagIndex === -1) {
      throw new Error('Could not find <application> tag in AndroidManifest.xml');
    }
    content =
      content.slice(0, appTagIndex) +
      permLines +
      '\n\n' +
      content.slice(appTagIndex);
  }

  // 2. Ensure android:networkSecurityConfig="@xml/network_security_config" on <application>
  if (!/android:networkSecurityConfig\s*=/.test(content)) {
    content = content.replace(
      /(^[ \t]*<application\b[^>]*?)(>)/ms,
      (match, opening, closing) => {
        const trimmedOpening = opening.replace(/\s+$/, '');
        return `${trimmedOpening}\n        android:networkSecurityConfig="@xml/network_security_config"${closing}`;
      },
    );
  }

  // 3. Inject or refresh service, MediaButtonReceiver, and AppWidgetProvider block
  const markerBlockRegex = new RegExp(
    `[ \\t]*${escapeRegExp(MANIFEST_START_MARKER)}[\\s\\S]*?${escapeRegExp(MANIFEST_END_MARKER)}`,
  );

  const indentedBlock = componentsBlock
    .split('\n')
    .map((line) => (line.startsWith('        ') || line.trim() === '' ? line : `        ${line}`))
    .join('\n');

  if (markerBlockRegex.test(content)) {
    content = content.replace(markerBlockRegex, indentedBlock);
  } else {
    const closingAppIdx = content.lastIndexOf('</application>');
    if (closingAppIdx === -1) {
      throw new Error('Could not find </application> closing tag in AndroidManifest.xml');
    }
    const before = content.slice(0, closingAppIdx).replace(/\s*$/, '');
    const after = content.slice(closingAppIdx);
    content = `${before}\n\n${indentedBlock}\n    ${after}`;
  }

  const finalContent = newline === '\r\n' ? content.replace(/\n/g, '\r\n') : content;
  if (finalContent === original) {
    return false;
  }
  fs.writeFileSync(manifestPath, finalContent, 'utf8');
  return true;
}

function patchBuildGradle(androidDir) {
  const gradlePath = path.join(androidDir, 'app', 'build.gradle.kts');
  if (!fs.existsSync(gradlePath)) {
    throw new Error(`app/build.gradle.kts not found at ${gradlePath}`);
  }

  const templatePath = path.join(OVERLAY_ROOT, 'templates', 'gradle-dependencies.txt');
  const desiredDeps = fs
    .readFileSync(templatePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const original = fs.readFileSync(gradlePath, 'utf8');
  const newline = original.includes('\r\n') ? '\r\n' : '\n';
  let content = original.replace(/\r\n/g, '\n');

  const missingDeps = desiredDeps.filter((depLine) => {
    // Match by Maven coordinate group:artifact (e.g. androidx.media:media)
    const coordMatch = depLine.match(/"([^":]+:[^":]+)(?::[^"]+)?"/);
    if (coordMatch) {
      return !content.includes(coordMatch[1]);
    }
    return !content.includes(depLine);
  });

  if (missingDeps.length === 0) {
    return false;
  }

  const depsBlockRegex = /(dependencies\s*\{)/;
  if (!depsBlockRegex.test(content)) {
    throw new Error('Could not find dependencies { block in app/build.gradle.kts');
  }

  const injection = missingDeps.map((line) => `    ${line}`).join('\n');
  content = content.replace(depsBlockRegex, `$1\n${injection}`);

  const finalContent = newline === '\r\n' ? content.replace(/\n/g, '\r\n') : content;
  if (finalContent === original) {
    return false;
  }
  fs.writeFileSync(gradlePath, finalContent, 'utf8');
  return true;
}

function patchProguardRules(androidDir, pkgName) {
  const proguardPath = path.join(androidDir, 'app', 'proguard-rules.pro');
  if (!fs.existsSync(proguardPath)) {
    return false;
  }

  const templatePath = path.join(OVERLAY_ROOT, 'templates', 'proguard-additions.pro');
  const block = adaptPackageContent(
    extractMarkedBlock(
      fs.readFileSync(templatePath, 'utf8'),
      PROGUARD_START_MARKER,
      PROGUARD_END_MARKER,
    ),
    pkgName,
  );

  const original = fs.readFileSync(proguardPath, 'utf8');
  const newline = original.includes('\r\n') ? '\r\n' : '\n';
  let content = original.replace(/\r\n/g, '\n');

  const markerRegex = new RegExp(
    `${escapeRegExp(PROGUARD_START_MARKER)}[\\s\\S]*?${escapeRegExp(PROGUARD_END_MARKER)}`,
  );

  if (markerRegex.test(content)) {
    content = content.replace(markerRegex, block);
  } else {
    const trimmed = content.replace(/\s*$/, '');
    content = `${trimmed}\n\n${block}\n`;
  }

  const finalContent = newline === '\r\n' ? content.replace(/\n/g, '\r\n') : content;
  if (finalContent === original) {
    return false;
  }
  fs.writeFileSync(proguardPath, finalContent, 'utf8');
  return true;
}

function main() {
  const { androidDir, pkg } = parseArgs(process.argv.slice(2));
  const pkgName = detectPackageName(pkg);

  if (!fs.existsSync(OVERLAY_ROOT)) {
    console.error(`[android-overlays] Missing overlay directory: ${OVERLAY_ROOT}`);
    process.exit(1);
  }

  if (!fs.existsSync(androidDir)) {
    console.error(
      `[android-overlays] Android project not found at ${androidDir}.\n` +
        'Run `npx tauri android init --ci` first before applying overlays.',
    );
    process.exit(1);
  }

  const kotlinResult = copyKotlinSources(androidDir, pkgName);
  const xmlResult = copyXmlResources(androidDir);
  const manifestChanged = patchAndroidManifest(androidDir, pkgName);
  const gradleChanged = patchBuildGradle(androidDir);
  const proguardChanged = patchProguardRules(androidDir, pkgName);

  console.log(`[android-overlays] Applied native Android overlays (package=${pkgName}):`);
  console.log(
    `  Kotlin sources : ${kotlinResult.updated} updated, ${kotlinResult.unchanged} unchanged -> ${kotlinResult.destJavaDir}`,
  );
  console.log(
    `  XML resources  : ${xmlResult.updated} updated, ${xmlResult.unchanged} unchanged`,
  );
  console.log(`  AndroidManifest: ${manifestChanged ? 'patched' : 'already up to date'}`);
  console.log(`  build.gradle   : ${gradleChanged ? 'patched' : 'already up to date'}`);
  console.log(`  proguard-rules : ${proguardChanged ? 'patched' : 'already up to date'}`);
}

main();
