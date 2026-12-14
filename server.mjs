import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Force IPv4 lookup first across all Node.js operations
dns.setDefaultResultOrder('ipv4first');

// Keep-alive agents for upstream audio streaming so sequential Android/iOS Range requests reuse TLS sockets
const streamHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: 64,
  maxFreeSockets: 16,
  timeout: 30000,
});
const streamHttpAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: 32,
  maxFreeSockets: 8,
  timeout: 30000,
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '3000', 10);
const DIST_DIR = path.join(__dirname, 'dist');
const SECRET = 'XGRlBW9FXlekgbPrRHuSiA';
const FILE_INFO_SIGN_KEY = 'p93jhgh689SBReK6ghtw62';
const CLIENT_VERSION = 'YandexMusicAndroid/24023621';
const BUILD_STARTED_AT = new Date().toISOString();

let APP_VERSION = '0.7.0';
try {
  const pkgJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  if (pkgJson?.version) APP_VERSION = String(pkgJson.version);
} catch {}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

// In-memory stream resolution cache to avoid redundant Yandex API round-trips (40 min TTL)
const STREAM_CACHE_TTL_MS = 40 * 60 * 1000;
const UID_CACHE_TTL_MS = 60 * 60 * 1000;
const tokenUidCache = new Map();

// Polite MusicBrainz + Wikipedia metadata cache & rate-limit queue (1.1s between MB requests)
const MB_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const mbMetaCache = new Map();
let mbQueue = Promise.resolve();
let mbLastRequestAt = 0;

function enqueueMusicBrainz(fn) {
  const run = async () => {
    const gap = Date.now() - mbLastRequestAt;
    if (gap < 1100) {
      await new Promise((r) => setTimeout(r, 1100 - gap));
    }
    mbLastRequestAt = Date.now();
    return await fn();
  };
  const next = mbQueue.then(run, run);
  mbQueue = next.catch(() => {});
  return next;
}

function fetchJsonHttps(targetUrl, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: 'GET',
        family: 4,
        timeout: 8000,
        headers: {
          'User-Agent': `YMDesktop/${APP_VERSION} (https://github.com/dzhanmar1/YM)`,
          Accept: 'application/json',
          ...headers,
        },
      },
      (upstream) => {
        let raw = '';
        upstream.on('data', (c) => (raw += c));
        upstream.on('end', () => {
          if (upstream.statusCode && upstream.statusCode >= 200 && upstream.statusCode < 300) {
            try {
              resolve(JSON.parse(raw));
            } catch (e) {
              reject(e);
            }
          } else {
            reject(new Error(`HTTP ${upstream.statusCode}`));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function resolveArtistExternalMeta(name) {
  const clean = String(name || '').trim();
  if (!clean) return { found: false, ended: false, tags: [] };
  const key = `artist:${clean.toLowerCase()}`;
  const cached = mbMetaCache.get(key);
  if (cached && Date.now() - cached.ts < MB_CACHE_TTL_MS) return cached.data;

  const empty = { found: false, ended: false, tags: [] };
  try {
    const q = encodeURIComponent(`artist:"${clean.replace(/"/g, '')}"`);
    const searchJson = await enqueueMusicBrainz(() =>
      fetchJsonHttps(`https://musicbrainz.org/ws/2/artist?query=${q}&limit=3&fmt=json`)
    );
    const list = Array.isArray(searchJson?.artists) ? searchJson.artists : [];
    const best = list.find(
      (a) => (a.score || 0) >= 88 || String(a.name || '').toLowerCase() === clean.toLowerCase()
    );
    if (!best) {
      mbMetaCache.set(key, { ts: Date.now(), data: empty });
      return empty;
    }

    let tags = Array.isArray(best.tags) ? best.tags.map((t) => t.name).filter(Boolean).slice(0, 5) : [];
    let wikipedia_url;
    let wikiLang;
    let wikiTitle;

    if (best.id) {
      try {
        const detail = await enqueueMusicBrainz(() =>
          fetchJsonHttps(`https://musicbrainz.org/ws/2/artist/${best.id}?inc=url-rels+tags&fmt=json`)
        );
        if (tags.length === 0 && Array.isArray(detail?.tags)) {
          tags = [...detail.tags]
            .sort((a, b) => (b.count || 0) - (a.count || 0))
            .map((t) => t.name)
            .filter(Boolean)
            .slice(0, 5);
        }
        const rels = Array.isArray(detail?.relations) ? detail.relations : [];
        let fallbackWiki = null;
        for (const rel of rels) {
          const resUrl = rel?.url?.resource;
          if (typeof resUrl === 'string' && resUrl.includes('wikipedia.org/wiki/')) {
            const u = new URL(resUrl);
            const lang = u.hostname.split('.')[0] || 'en';
            const title = u.pathname.replace(/^\/wiki\//, '');
            if (lang === 'ru') {
              wikipedia_url = resUrl;
              wikiLang = lang;
              wikiTitle = title;
              break;
            } else if (!fallbackWiki) {
              fallbackWiki = { resUrl, lang, title };
            }
          }
        }
        if (!wikipedia_url && fallbackWiki) {
          wikipedia_url = fallbackWiki.resUrl;
          wikiLang = fallbackWiki.lang;
          wikiTitle = fallbackWiki.title;
        }
      } catch {}
    }

    let summary;
    if (wikiLang && wikiTitle) {
      try {
        const wJson = await fetchJsonHttps(
          `https://${wikiLang}.wikipedia.org/api/rest_v1/page/summary/${wikiTitle}`
        );
        if (typeof wJson?.extract === 'string' && wJson.extract.trim()) {
          summary = wJson.extract.trim();
        }
      } catch {}
    }

    const dto = {
      found: true,
      artist_type: best.type || undefined,
      country: best.country || undefined,
      area: best.area?.name || undefined,
      begin_year: best['life-span']?.begin ? String(best['life-span'].begin).split('-')[0] : undefined,
      end_year: best['life-span']?.end ? String(best['life-span'].end).split('-')[0] : undefined,
      ended: Boolean(best['life-span']?.ended),
      tags,
      summary,
      wikipedia_url,
    };
    mbMetaCache.set(key, { ts: Date.now(), data: dto });
    return dto;
  } catch {
    return empty;
  }
}

async function resolveAlbumExternalMeta(title, artist) {
  const cleanTitle = String(title || '').trim();
  const cleanArtist = String(artist || '').trim();
  if (!cleanTitle) return { found: false, tags: [] };
  const key = `album:${cleanArtist.toLowerCase()}::${cleanTitle.toLowerCase()}`;
  const cached = mbMetaCache.get(key);
  if (cached && Date.now() - cached.ts < MB_CACHE_TTL_MS) return cached.data;

  const empty = { found: false, tags: [] };
  try {
    const queryStr = cleanArtist
      ? `releasegroup:"${cleanTitle.replace(/"/g, '')}" AND artist:"${cleanArtist.replace(/"/g, '')}"`
      : `releasegroup:"${cleanTitle.replace(/"/g, '')}"`;
    const q = encodeURIComponent(queryStr);
    const searchJson = await enqueueMusicBrainz(() =>
      fetchJsonHttps(`https://musicbrainz.org/ws/2/release-group?query=${q}&limit=3&fmt=json`)
    );
    const groups = Array.isArray(searchJson?.['release-groups']) ? searchJson['release-groups'] : [];
    const best = groups.find((g) => (g.score || 0) >= 82);
    if (!best) {
      mbMetaCache.set(key, { ts: Date.now(), data: empty });
      return empty;
    }

    const dto = {
      found: true,
      release_type: best['primary-type'] || undefined,
      first_release_date: best['first-release-date'] || undefined,
      disambiguation: best.disambiguation || undefined,
      tags: Array.isArray(best.tags) ? best.tags.map((t) => t.name).filter(Boolean).slice(0, 5) : [],
    };
    mbMetaCache.set(key, { ts: Date.now(), data: dto });
    return dto;
  } catch {
    return empty;
  }
}
const STREAM_CACHE_MAX = 500;
const streamResolveCache = new Map();

function getCachedStream(key) {
  const entry = streamResolveCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    streamResolveCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCachedStream(key, value) {
  if (streamResolveCache.size >= STREAM_CACHE_MAX) {
    const oldestKey = streamResolveCache.keys().next().value;
    if (oldestKey) streamResolveCache.delete(oldestKey);
  }
  streamResolveCache.set(key, {
    value,
    expiresAt: Date.now() + STREAM_CACHE_TTL_MS,
  });
}

function invalidateCachedStream(key) {
  streamResolveCache.delete(key);
}

// ==================== SSRF PROTECTION & EXTERNAL AUDIO STREAMING ====================

function isBlockedIpv4(ip) {
  const parts = ip.split('.').map((n) => parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && (b & 0xc0) === 64) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  return false;
}

function isBlockedIpv6(ip) {
  const clean = ip.toLowerCase().split('%')[0];
  if (clean === '::1' || clean === '::' || clean === '0:0:0:0:0:0:0:1' || clean === '0:0:0:0:0:0:0:0') {
    return true;
  }
  if (clean.startsWith('::ffff:')) {
    const mapped = clean.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) return isBlockedIpv4(mapped);
    // Hex form ::ffff:7f00:1
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isBlockedIpv4(v4);
      }
    }
    return true;
  }
  if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // fc00::/7 ULA
  if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
    return true; // fe80::/10 link-local
  }
  if (clean.startsWith('fec') || clean.startsWith('fed') || clean.startsWith('fee') || clean.startsWith('fef')) {
    return true; // fec0::/10 site-local
  }
  if (clean.startsWith('ff')) return true; // ff00::/8 multicast
  return false;
}

function isBlockedIp(ip) {
  const ver = net.isIP(ip);
  if (ver === 4) return isBlockedIpv4(ip);
  if (ver === 6) return isBlockedIpv6(ip);
  return true;
}

const EXTERNAL_HOST_ALLOWLIST = [
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github.com',
  'cdn.jsdelivr.net',
  'fastly.jsdelivr.net',
  'gcore.jsdelivr.net',
];

const VALIDATED_HOST_CACHE = new Map();
const VALIDATED_HOST_TTL_MS = 5 * 60 * 1000;

function getFckCensorFallbackUrl(rawUrl) {
  const s = String(rawUrl || '');
  const jsdPrefix = 'https://cdn.jsdelivr.net/gh/Hazzz895/FckCensorData@main/';
  if (s.startsWith(jsdPrefix)) {
    return `https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/${s.slice(jsdPrefix.length)}`;
  }
  const rawMatch = s.match(/^https?:\/\/raw\.githubusercontent\.com\/Hazzz895\/FckCensorData\/(?:refs\/heads\/)?main\/(.+)$/i);
  if (rawMatch && rawMatch[1]) {
    return `https://cdn.jsdelivr.net/gh/Hazzz895/FckCensorData@main/${rawMatch[1]}`;
  }
  return null;
}

function isAllowedExternalHost(host) {
  const h = String(host || '').trim().replace(/\.$/, '').toLowerCase();
  if (!h) return false;
  for (const d of EXTERNAL_HOST_ALLOWLIST) {
    if (h === d || h.endsWith(`.${d}`)) return true;
  }
  return h.endsWith('.githubusercontent.com') || h.endsWith('.jsdelivr.net');
}

async function validateExternalUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw Object.assign(new Error('Invalid external URL'), { status: 400 });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Only http and https schemes are allowed'), { status: 400 });
  }
  if (parsed.username || parsed.password) {
    throw Object.assign(new Error('Credentials in URL are not allowed'), { status: 403 });
  }

  const hostRaw = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const hostTrimmed = hostRaw.replace(/\.$/, '');
  if (!hostTrimmed) {
    throw Object.assign(new Error('Missing host in URL'), { status: 400 });
  }

  const ipVer = net.isIP(hostTrimmed);
  if (ipVer === 4 || ipVer === 6) {
    // IP literals are never on the FckCensor CDN allowlist
    throw Object.assign(new Error('Host is not in the external audio allowlist'), { status: 403 });
  }

  if (!isAllowedExternalHost(hostTrimmed)) {
    throw Object.assign(new Error('Host is not in the external audio allowlist'), { status: 403 });
  }

  if (
    hostTrimmed === 'localhost' ||
    hostTrimmed.endsWith('.localhost') ||
    hostTrimmed.endsWith('.local') ||
    hostTrimmed.endsWith('.internal') ||
    hostTrimmed.endsWith('.lan') ||
    hostTrimmed.endsWith('.home.arpa') ||
    hostTrimmed === 'metadata' ||
    hostTrimmed === 'metadata.google.internal'
  ) {
    throw Object.assign(new Error('Local hostname blocked'), { status: 403 });
  }

  const cachedExp = VALIDATED_HOST_CACHE.get(hostTrimmed);
  if (!cachedExp || Date.now() >= cachedExp) {
    let addresses;
    try {
      addresses = await dns.promises.lookup(hostTrimmed, { all: true });
    } catch {
      throw Object.assign(new Error('Failed to resolve host'), { status: 502 });
    }

    if (!Array.isArray(addresses) || addresses.length === 0) {
      throw Object.assign(new Error('Host resolved to no addresses'), { status: 502 });
    }

    for (const addr of addresses) {
      if (isBlockedIp(addr.address)) {
        throw Object.assign(new Error('Host resolves to private/local IP'), { status: 403 });
      }
    }
    if (VALIDATED_HOST_CACHE.size > 64) VALIDATED_HOST_CACHE.clear();
    VALIDATED_HOST_CACHE.set(hostTrimmed, Date.now() + VALIDATED_HOST_TTL_MS);
  }

  return parsed;
}

function sniffAudioMime(buf) {
  if (!buf || buf.length < 2) return null;
  if (buf.length >= 3 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'audio/mpeg'; // ID3
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'audio/mpeg'; // MPEG frame sync
  if (buf.length >= 4 && buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) return 'audio/flac'; // fLaC
  if (buf.length >= 4 && buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return 'audio/ogg'; // OggS
  if (buf.length >= 8 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) return 'audio/mp4'; // ftyp
  if (buf.length >= 4 && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'audio/wav'; // RIFF
  return null;
}

function inferExternalAudioMimeFromMeta(urlStr, upstreamCt) {
  if (upstreamCt) {
    const baseCt = String(upstreamCt).toLowerCase().split(';')[0].trim();
    if (baseCt.startsWith('audio/') || baseCt === 'video/mp4') {
      return upstreamCt;
    }
  }
  const pathLower = String(urlStr || '').split('?')[0].toLowerCase();
  if (pathLower.endsWith('.flac')) return 'audio/flac';
  if (pathLower.endsWith('.m4a') || pathLower.endsWith('.mp4')) return 'audio/mp4';
  if (pathLower.endsWith('.ogg') || pathLower.endsWith('.oga')) return 'audio/ogg';
  if (pathLower.endsWith('.opus')) return 'audio/opus';
  if (pathLower.endsWith('.wav')) return 'audio/wav';
  if (pathLower.endsWith('.aac')) return 'audio/aac';
  if (pathLower.endsWith('.webm')) return 'audio/webm';
  if (pathLower.endsWith('.mp3')) return 'audio/mpeg';
  return null;
}

async function openExternalStreamSingle(rawUrl, method, rangeHeader, maxRedirects = 5) {
  let currentUrl = await validateExternalUrl(rawUrl);
  for (let i = 0; i <= maxRedirects; i++) {
    const mod = currentUrl.protocol === 'https:' ? https : http;
    const headers = {
      'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) YMDesktop/${APP_VERSION}`,
      Accept: '*/*',
    };
    if (rangeHeader) headers['Range'] = rangeHeader;

    const upstreamRes = await new Promise((resolve, reject) => {
      const req = mod.request(
        currentUrl,
        {
          method: method === 'HEAD' ? 'HEAD' : 'GET',
          family: 4,
          headers,
          timeout: 25000,
        },
        resolve
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy(new Error('External audio stream timeout'));
      });
      req.end();
    });

    if ([301, 302, 303, 307, 308].includes(upstreamRes.statusCode) && upstreamRes.headers.location) {
      upstreamRes.resume();
      if (i >= maxRedirects) {
        throw Object.assign(new Error('Too many redirects'), { status: 502 });
      }
      const nextHref = new URL(upstreamRes.headers.location, currentUrl).href;
      currentUrl = await validateExternalUrl(nextHref);
      continue;
    }

    return { upstreamRes, finalUrl: currentUrl.href };
  }
  throw Object.assign(new Error('Too many redirects'), { status: 502 });
}

async function openExternalStream(rawUrl, method, rangeHeader, maxRedirects = 5) {
  const fallbackUrl = getFckCensorFallbackUrl(rawUrl);
  try {
    const primary = await openExternalStreamSingle(rawUrl, method, rangeHeader, maxRedirects);
    const st = primary.upstreamRes.statusCode || 200;
    if ((st >= 200 && st < 300) || !fallbackUrl) {
      return primary;
    }
    primary.upstreamRes.resume();
    return await openExternalStreamSingle(fallbackUrl, method, rangeHeader, maxRedirects);
  } catch (err) {
    if (fallbackUrl) {
      return await openExternalStreamSingle(fallbackUrl, method, rangeHeader, maxRedirects);
    }
    throw err;
  }
}

// ==================== PLAY-AUDIO & YANDEX HISTORY HELPERS ====================

function readRequestBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function postJsonIPv4(url, jsonBody, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const bodyBuf = Buffer.from(JSON.stringify(jsonBody), 'utf8');
    const req = https.request(
      parsed,
      {
        method: 'POST',
        family: 4,
        headers: {
          'User-Agent': CLIENT_VERSION,
          'X-Yandex-Music-Client': CLIENT_VERSION,
          'Content-Type': 'application/json',
          'Content-Length': bodyBuf.length,
          Accept: 'application/json',
          ...extraHeaders,
        },
        timeout: 15000,
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let data = null;
          try {
            data = JSON.parse(raw);
          } catch {}
          resolve({ status: res.statusCode || 200, data, raw });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('POST JSON timeout to ' + url));
    });
    req.write(bodyBuf);
    req.end();
  });
}

function postFormIPv4(url, formParams, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const bodyStr = new URLSearchParams(formParams).toString();
    const bodyBuf = Buffer.from(bodyStr, 'utf8');
    const req = https.request(
      parsed,
      {
        method: 'POST',
        family: 4,
        headers: {
          'User-Agent': CLIENT_VERSION,
          'X-Yandex-Music-Client': CLIENT_VERSION,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': bodyBuf.length,
          Accept: 'application/json',
          ...extraHeaders,
        },
        timeout: 15000,
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let data = null;
          try {
            data = JSON.parse(raw);
          } catch {}
          resolve({ status: res.statusCode || 200, data, raw });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('POST timeout to ' + url));
    });
    req.write(bodyBuf);
    req.end();
  });
}

async function resolveUidForToken(token) {
  const cached = tokenUidCache.get(token);
  if (cached && Date.now() < cached.expiresAt) return cached.uid;
  const resp = await getJsonIPv4('https://api.music.yandex.net/account/status', {
    Authorization: `OAuth ${token}`,
  });
  const uid = resp.data?.result?.account?.uid;
  if (uid != null) {
    const uidStr = String(uid);
    if (tokenUidCache.size > 200) tokenUidCache.clear();
    tokenUidCache.set(token, { uid: uidStr, expiresAt: Date.now() + UID_CACHE_TTL_MS });
    return uidStr;
  }
  return null;
}

function parseServerTrackDto(val) {
  if (!val || typeof val !== 'object') return null;
  const id = val.id != null ? String(val.id) : null;
  if (!id) return null;
  const artists = [];
  const artist_ids = [];
  if (Array.isArray(val.artists)) {
    for (const a of val.artists) {
      if (a?.name) {
        artists.push(a.name);
        artist_ids.push(a.id != null ? String(a.id) : '');
      }
    }
  }
  const alb = Array.isArray(val.albums) && val.albums.length > 0 ? val.albums[0] : null;
  return {
    id,
    title: val.title || 'Без названия',
    duration_ms: Number(val.durationMs) || 0,
    cover_uri: val.coverUri || val.ogImage || undefined,
    artists,
    artist_ids,
    album_title: alb?.title,
    album_id: alb?.id != null ? String(alb.id) : undefined,
    available: val.available !== false,
  };
}

function parseHistoryTimestampMs(raw) {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const ms = Date.parse(`${trimmed}T12:00:00.000Z`);
    return Number.isFinite(ms) ? ms : undefined;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : undefined;
}

function collectHistoryEntries(node, inheritedDate, resolved, pendingIds) {
  if (!node || typeof node !== 'object') return;
  const localDate =
    (typeof node.timestamp === 'string' && node.timestamp) ||
    (typeof node.playedAt === 'string' && node.playedAt) ||
    (typeof node.date === 'string' && node.date) ||
    inheritedDate;

  if (node.fullModel && typeof node.fullModel === 'object' && (node.fullModel.artists || node.fullModel.durationMs != null)) {
    const dto = parseServerTrackDto(node.fullModel);
    if (dto) {
      resolved.push({
        track: dto,
        played_at: localDate || undefined,
        timestamp_ms: parseHistoryTimestampMs(localDate),
      });
      return;
    }
  }

  if (node.track && typeof node.track === 'object') {
    const dto = parseServerTrackDto(node.track);
    if (dto) {
      resolved.push({
        track: dto,
        played_at: localDate || undefined,
        timestamp_ms: parseHistoryTimestampMs(localDate),
      });
      return;
    }
  }

  if (node.itemId && typeof node.itemId === 'object' && node.itemId.trackId != null) {
    const tid = String(node.itemId.trackId);
    if (tid) {
      pendingIds.push({ id: tid, playedAt: localDate || undefined });
      return;
    }
  }

  if (node.id != null && node.title && Array.isArray(node.artists)) {
    const dto = parseServerTrackDto(node);
    if (dto) {
      resolved.push({
        track: dto,
        played_at: localDate || undefined,
        timestamp_ms: parseHistoryTimestampMs(localDate),
      });
      return;
    }
  }

  for (const key of ['historyTabs', 'tabs', 'items', 'tracks', 'events', 'days']) {
    if (Array.isArray(node[key])) {
      for (const child of node[key]) {
        collectHistoryEntries(child, localDate, resolved, pendingIds);
      }
    }
  }
  if (Array.isArray(node.data)) {
    for (const child of node.data) {
      collectHistoryEntries(child, localDate, resolved, pendingIds);
    }
  } else if (node.data && typeof node.data === 'object') {
    collectHistoryEntries(node.data, localDate, resolved, pendingIds);
  }
  if (node.item && typeof node.item === 'object') {
    collectHistoryEntries(node.item, localDate, resolved, pendingIds);
  }
}

async function fetchYandexHistoryServer(token) {
  const resolved = [];
  const pendingIds = [];
  const endpoints = [
    'https://api.music.yandex.net/music-history?fullModelsCount=100',
    'https://api.music.yandex.net/music-history/tabs',
  ];

  for (const url of endpoints) {
    try {
      const resp = await getJsonIPv4(url, { Authorization: `OAuth ${token}` });
      if (resp.status >= 200 && resp.status < 300 && resp.data) {
        const root = resp.data.result || resp.data;
        collectHistoryEntries(root, null, resolved, pendingIds);
        if (resolved.length > 0 || pendingIds.length > 0) break;
      }
    } catch {}
  }

  if (pendingIds.length > 0) {
    const uniqueIds = [...new Set(pendingIds.map((p) => p.id))].slice(0, 100);
    const chunks = [];
    for (let i = 0; i < uniqueIds.length; i += 50) {
      chunks.push(uniqueIds.slice(i, i + 50));
    }
    const batchResults = await Promise.all(
      chunks.map(async (chunk) => {
        try {
          const r = await postFormIPv4(
            'https://api.music.yandex.net/tracks',
            { 'track-ids': chunk.join(',') },
            { Authorization: `OAuth ${token}` }
          );
          return Array.isArray(r.data?.result) ? r.data.result : [];
        } catch {
          return [];
        }
      })
    );
    const trackMap = new Map();
    for (const arr of batchResults) {
      for (const rawTrack of arr) {
        const dto = parseServerTrackDto(rawTrack);
        if (dto) trackMap.set(dto.id, dto);
      }
    }
    for (const item of pendingIds.slice(0, 200)) {
      const dto = trackMap.get(item.id);
      if (dto) {
        resolved.push({
          track: dto,
          played_at: item.playedAt,
          timestamp_ms: parseHistoryTimestampMs(item.playedAt),
        });
      }
    }
  }

  return resolved;
}

function mimeFromCodecAndUrl(codec, url) {
  const c = (codec || '').toLowerCase();
  const u = (url || '').toLowerCase();
  if (c === 'flac' || (u.includes('.flac') && !u.includes('.mp4'))) return 'audio/flac';
  if (c.includes('mp4') || u.includes('.mp4') || u.includes('.m4a')) return 'audio/mp4';
  if (c.includes('aac')) return 'audio/aac';
  return 'audio/mpeg';
}

// Robust IPv4 HTTPS GET helper for JSON or text
function getRequestIPv4(url, extraHeaders = {}, parseJson = true) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = https.request(
      parsed,
      {
        method: 'GET',
        family: 4, // STRICTLY IPv4: avoids Yandex Antirobot captcha on dynamic IPv6 ranges
        headers: {
          'User-Agent': CLIENT_VERSION,
          'X-Yandex-Music-Client': CLIENT_VERSION,
          Accept: parseJson ? 'application/json' : '*/*',
          ...extraHeaders,
        },
        timeout: 12000,
      },
      (res) => {
        if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          const nextUrl = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, url).href;
          return resolve(getRequestIPv4(nextUrl, extraHeaders, parseJson));
        }

        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          if (!parseJson) {
            return resolve({ status: res.statusCode || 200, raw: body });
          }
          try {
            const data = JSON.parse(body);
            resolve({ status: res.statusCode || 200, data });
          } catch {
            resolve({ status: res.statusCode || 200, raw: body });
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timeout to ' + url));
    });
    req.end();
  });
}

function getJsonIPv4(url, extraHeaders = {}) {
  return getRequestIPv4(url, extraHeaders, true);
}

// Follow storage redirects and stream audio directly with keep-alive pooling
function streamWithRedirect(url, headers = {}, maxRedirects = 5, method = 'GET') {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const mod = parsed.protocol === 'http:' ? http : https;
    const agent = parsed.protocol === 'http:' ? streamHttpAgent : streamHttpsAgent;
    const req = mod.request(
      parsed,
      {
        method: method === 'HEAD' ? 'HEAD' : 'GET',
        family: 4,
        agent,
        headers: {
          'User-Agent': CLIENT_VERSION,
          'X-Yandex-Music-Client': CLIENT_VERSION,
          Connection: 'keep-alive',
          ...headers,
        },
        timeout: 20000,
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          if (maxRedirects <= 0) return reject(new Error('Too many audio redirects'));
          const nextUrl = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, url).href;
          return resolve(streamWithRedirect(nextUrl, headers, maxRedirects - 1, method));
        }
        resolve(res);
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Audio stream timeout'));
    });
    req.end();
  });
}

async function resolveViaFileInfo(trackId, token, quality, codecsParam) {
  const ymQuality = quality === 'lossless' ? 'lossless' : quality === 'low_128' ? 'lq' : 'nq';
  const defaultCodecs = quality === 'lossless' ? 'flac,flac-mp4,aac-mp4,mp3' : 'mp3,aac';
  const codecsRaw = (codecsParam || defaultCodecs)
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  const codecsConcat = codecsRaw.join('');
  const codecsDelimited = codecsRaw.join(',');
  const transport = 'raw';
  const ts = Math.floor(Date.now() / 1000).toString();
  const signStr = `${ts}${trackId}${ymQuality}${codecsConcat}${transport}`;
  const sign = crypto
    .createHmac('sha256', FILE_INFO_SIGN_KEY)
    .update(signStr)
    .digest('base64')
    .slice(0, -1);

  const params = new URLSearchParams({
    ts,
    trackId,
    quality: ymQuality,
    codecs: codecsDelimited,
    transports: transport,
    sign,
  });

  const resp = await getJsonIPv4(`https://api.music.yandex.net/get-file-info?${params.toString()}`, {
    Authorization: `OAuth ${token}`,
  });

  const info = resp.data?.result?.downloadInfo;
  if (resp.status === 200 && info && (info.url || (Array.isArray(info.urls) && info.urls[0]))) {
    const directUrl = info.url || info.urls[0];
    const codec = info.codec || (quality === 'lossless' ? 'flac' : 'mp3');
    const bitrate = Number(info.bitrate) || (codec.includes('flac') ? 1411 : 320);
    return {
      directUrl,
      codec,
      bitrate,
      quality: info.quality || ymQuality,
      mime: mimeFromCodecAndUrl(codec, directUrl),
    };
  }
  return null;
}

async function resolveViaDownloadInfo(trackId, token, quality) {
  const infoResp = await getJsonIPv4(`https://api.music.yandex.net/tracks/${trackId}/download-info`, {
    Authorization: `OAuth ${token}`,
  });

  if (infoResp.status !== 200 || !infoResp.data?.result) {
    const err = new Error('Failed to fetch download-info from Yandex');
    err.status = infoResp.status;
    err.details = infoResp.raw || infoResp.data;
    throw err;
  }

  const results = infoResp.data.result;
  if (!Array.isArray(results) || results.length === 0) {
    const err = new Error('No download info found');
    err.status = 404;
    throw err;
  }

  const mp3Items = results.filter((r) => r.codec === 'mp3');
  let best = results[0];

  if (quality === 'low_128' && mp3Items.length > 0) {
    best = [...mp3Items].sort((a, b) => (a.bitrateInKbps || 320) - (b.bitrateInKbps || 320))[0];
  } else if (quality === 'medium_192' && mp3Items.length > 0) {
    best = [...mp3Items].sort(
      (a, b) => Math.abs((a.bitrateInKbps || 320) - 192) - Math.abs((b.bitrateInKbps || 320) - 192)
    )[0];
  } else if (mp3Items.length > 0) {
    best = [...mp3Items].sort((a, b) => (b.bitrateInKbps || 0) - (a.bitrateInKbps || 0))[0];
  }

  const downloadInfoUrl = best.downloadInfoUrl || best.download_info_url;
  const jsonUrl = downloadInfoUrl.includes('?') ? `${downloadInfoUrl}&format=json` : `${downloadInfoUrl}?format=json`;
  const jsonResp = await getJsonIPv4(jsonUrl);
  const { host, path: audioPath, ts } = jsonResp.data || {};

  if (!host || !audioPath || !ts) {
    const err = new Error('Incomplete download parameters');
    err.status = 500;
    err.details = jsonResp.raw || jsonResp.data;
    throw err;
  }

  const pathClean = audioPath.replace(/^\//, '');
  const sign = crypto.createHash('md5').update(`${SECRET}${pathClean}${ts}`).digest('hex');
  const directUrl = `https://${host}/get-mp3/${sign}/${ts}${audioPath}`;
  const codec = best.codec || 'mp3';
  const bitrate = Number(best.bitrateInKbps) || 320;

  return {
    directUrl,
    codec,
    bitrate,
    quality,
    mime: mimeFromCodecAndUrl(codec, directUrl),
  };
}

async function resolveTrackStream(trackId, token, quality = 'hq_320', codecsParam = '') {
  const tokenHint = token.slice(-8);
  const cacheKey = `${trackId}:${quality}:${codecsParam}:${tokenHint}`;
  const cached = getCachedStream(cacheKey);
  if (cached) return cached;

  let resolved = null;

  // For lossless and hq_320 use signed /get-file-info first (enables real FLAC / FLAC-MP4 / 320kbps)
  if (quality === 'lossless' || quality === 'hq_320') {
    try {
      resolved = await resolveViaFileInfo(trackId, token, quality, codecsParam);
    } catch (err) {
      console.warn(`[get-file-info fallback] trackId=${trackId}:`, err.message);
    }
  }

  // For medium_192 / low_128 or if get-file-info returned nothing, use download-info
  if (!resolved) {
    try {
      resolved = await resolveViaDownloadInfo(trackId, token, quality);
    } catch (err) {
      if (quality !== 'lossless' && quality !== 'hq_320') {
        resolved = await resolveViaFileInfo(trackId, token, quality, codecsParam);
      }
      if (!resolved) throw err;
    }
  }

  setCachedStream(cacheKey, resolved);
  return resolved;
}

const server = http.createServer(async (req, res) => {
  // 1. Enable Global CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Yandex-Music-Client, Range');
  res.setHeader('Access-Control-Expose-Headers', 'X-Audio-Codec, X-Audio-Bitrate, Content-Range, Content-Length');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;

  // 1b. App Version Endpoint (/api/version) for PWA Auto-Update checks
  if (pathname === '/api/version') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    });
    res.end(
      JSON.stringify({
        version: APP_VERSION,
        startedAt: BUILD_STARTED_AT,
      })
    );
    return;
  }

  // 2. Health & Diagnostics Endpoint (/api/health)
  if (pathname === '/api/health') {
    try {
      const ymCheck = await getJsonIPv4('https://api.music.yandex.net/account/status');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          {
            status: 'ok',
            node: process.version,
            dns_order: dns.getDefaultResultOrder(),
            ym_api_status: ymCheck.status,
            ym_region: ymCheck.data?.result?.account?.regionCode || 'unknown',
          },
          null,
          2
        )
      );
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', error: String(err) }));
    }
    return;
  }

  // 2b. Stream Metadata Endpoint & Pre-Resolver (/api/stream-info)
  if (pathname === '/api/stream-info') {
    const trackId = reqUrl.searchParams.get('trackId');
    const token = reqUrl.searchParams.get('token') || req.headers.authorization?.replace(/^OAuth\s+/, '');
    const quality = reqUrl.searchParams.get('quality') || 'hq_320';
    const codecs = reqUrl.searchParams.get('codecs') || '';

    if (!trackId || !token) {
      res.writeHead(trackId ? 401 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: trackId ? 'Missing OAuth token' : 'Missing trackId parameter' }));
      return;
    }

    try {
      const resolved = await resolveTrackStream(trackId, token, quality, codecs);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(
        JSON.stringify({
          codec: resolved.codec,
          bitrate: resolved.bitrate,
          mime: resolved.mime,
          quality: resolved.quality,
        })
      );
    } catch (err) {
      res.writeHead(err.status || 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message || String(err), details: err.details }));
    }
    return;
  }

  // 2c. Official Yandex Signed Lyrics Proxy (/api/lyrics)
  if (pathname === '/api/lyrics') {
    const trackId = reqUrl.searchParams.get('trackId');
    const token = reqUrl.searchParams.get('token') || req.headers.authorization?.replace(/^OAuth\s+/, '');

    if (!trackId || !token) {
      res.writeHead(trackId ? 401 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: trackId ? 'Missing OAuth token' : 'Missing trackId parameter' }));
      return;
    }

    try {
      for (const fmt of ['LRC', 'TEXT']) {
        const ts = Math.floor(Date.now() / 1000).toString();
        const signRaw = crypto
          .createHmac('sha256', FILE_INFO_SIGN_KEY)
          .update(`${trackId}${ts}`)
          .digest('base64');
        const lyricsMetaUrl = `https://api.music.yandex.net/tracks/${encodeURIComponent(
          trackId
        )}/lyrics?format=${fmt}&timeStamp=${ts}&sign=${encodeURIComponent(signRaw)}`;

        const metaResp = await getJsonIPv4(lyricsMetaUrl, {
          Authorization: `OAuth ${token}`,
        });

        const downloadUrl = metaResp.data?.result?.downloadUrl;
        if (metaResp.status === 200 && downloadUrl) {
          const textResp = await getRequestIPv4(downloadUrl, {}, false);
          if (textResp.status === 200 && textResp.raw && textResp.raw.trim()) {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=3600' });
            res.end(
              JSON.stringify({
                content: textResp.raw,
                format: fmt,
                writers: metaResp.data?.result?.writers || [],
              })
            );
            return;
          }
        }
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Lyrics not found' }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(err) }));
    }
    return;
  }

  // 3. Audio Streaming Proxy with Range Support & Auto-Retry (/api/stream)
  if (pathname === '/api/stream' && (req.method === 'GET' || req.method === 'HEAD')) {
    const trackId = reqUrl.searchParams.get('trackId');
    const token = reqUrl.searchParams.get('token') || req.headers.authorization?.replace(/^OAuth\s+/, '');
    const quality = reqUrl.searchParams.get('quality') || 'hq_320';
    const codecs = reqUrl.searchParams.get('codecs') || '';

    if (!trackId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing trackId parameter' }));
      return;
    }
    if (!token) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing OAuth token' }));
      return;
    }

    try {
      const tokenHint = token.slice(-8);
      const cacheKey = `${trackId}:${quality}:${codecs}:${tokenHint}`;
      const method = req.method === 'HEAD' ? 'HEAD' : 'GET';

      // Forward Range request cleanly from mobile/desktop audio players
      const forwardHeaders = { Connection: 'keep-alive' };
      if (req.headers.range) {
        forwardHeaders['Range'] = req.headers.range;
      }

      const RETRYABLE_UPSTREAM_STATUS = new Set([401, 403, 404, 410, 429, 500, 502, 503, 504]);
      const openUpstream = async (forceRefresh) => {
        if (forceRefresh) {
          invalidateCachedStream(cacheKey);
        }
        const resolvedInfo = await resolveTrackStream(trackId, token, quality, codecs);
        const upstream = await streamWithRedirect(resolvedInfo.directUrl, forwardHeaders, 5, method);
        return { resolvedInfo, upstream };
      };

      let resolved;
      let audioRes;
      try {
        const initial = await openUpstream(false);
        resolved = initial.resolvedInfo;
        audioRes = initial.upstream;

        // Automatic 1-time retry + fresh URL re-resolve on expired/denied/transient upstream error (403/410/5xx)
        if (RETRYABLE_UPSTREAM_STATUS.has(audioRes.statusCode || 0)) {
          audioRes.resume();
          const retried = await openUpstream(true);
          resolved = retried.resolvedInfo;
          audioRes = retried.upstream;
        }
      } catch (firstErr) {
        // Automatic 1-time retry + fresh URL re-resolve on socket reset / timeout
        console.warn(`[Stream Retry] trackId=${trackId}: ${firstErr?.message || firstErr}`);
        const retried = await openUpstream(true);
        resolved = retried.resolvedInfo;
        audioRes = retried.upstream;
      }

      const statusCode =
        audioRes.statusCode || (req.headers.range && audioRes.headers['content-range'] ? 206 : 200);
      const responseHeaders = {
        'Content-Type': resolved.mime || mimeFromCodecAndUrl(resolved.codec, resolved.directUrl),
        'Accept-Ranges': 'bytes',
        Connection: 'keep-alive',
        'Keep-Alive': 'timeout=60',
        'Cache-Control': 'private, no-transform',
        'X-Audio-Codec': resolved.codec || 'mp3',
        'X-Audio-Bitrate': String(resolved.bitrate || 320),
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range, Authorization',
        'Access-Control-Expose-Headers':
          'X-Audio-Codec, X-Audio-Bitrate, Content-Range, Content-Length, Accept-Ranges, ETag',
      };

      if (audioRes.headers['content-range']) responseHeaders['Content-Range'] = audioRes.headers['content-range'];
      if (audioRes.headers['content-length']) responseHeaders['Content-Length'] = audioRes.headers['content-length'];
      if (audioRes.headers['etag']) responseHeaders['ETag'] = audioRes.headers['etag'];
      if (audioRes.headers['last-modified']) responseHeaders['Last-Modified'] = audioRes.headers['last-modified'];

      res.writeHead(statusCode, responseHeaders);

      if (method === 'HEAD') {
        audioRes.resume();
        res.end();
        return;
      }

      // Prevent upstream socket leaks ONLY when client aborts before response completes
      res.on('close', () => {
        if (!res.writableEnded && !audioRes.destroyed) audioRes.destroy();
      });
      audioRes.on('error', (streamErr) => {
        console.error(`[Audio Upstream Error] trackId=${trackId}:`, streamErr.message);
        if (!res.writableEnded && !res.destroyed) res.destroy();
      });

      audioRes.pipe(res);
      return;
    } catch (err) {
      console.error(`[Stream Error] trackId=${trackId}:`, err);
      if (!res.headersSent) {
        res.writeHead(err.status || 500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: err.message || String(err), details: err.details }));
      }
      return;
    }
  }

  // 3b. Official Yandex Listening History Sync (POST /api/play-audio)
  if (pathname === '/api/play-audio' && req.method === 'POST') {
    try {
      const rawBody = await readRequestBody(req);
      let payload = {};
      if (rawBody.trim()) {
        try {
          payload = JSON.parse(rawBody);
        } catch {
          const sp = new URLSearchParams(rawBody);
          payload = Object.fromEntries(sp.entries());
        }
      }

      const token =
        req.headers.authorization?.replace(/^OAuth\s+/i, '').trim() ||
        reqUrl.searchParams.get('token') ||
        payload.token ||
        '';
      if (!token) {
        res.writeHead(401, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'Missing OAuth token' }));
        return;
      }

      const trackId = String(payload.trackId ?? payload['track-id'] ?? '').trim();
      if (!trackId) {
        res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'Missing trackId' }));
        return;
      }

      const uid = payload.uid ? String(payload.uid) : await resolveUidForToken(token);
      if (!uid) {
        res.writeHead(401, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'Unable to resolve uid' }));
        return;
      }

      const nowIso = new Date().toISOString();
      const radioSessionId = String(payload.radioSessionId ?? payload['radio-session-id'] ?? '').trim();
      const contextVal = String(payload.context || (radioSessionId ? 'radio' : 'various')).trim();
      const contextItem = String(payload.contextItem || '').trim();
      const sendReason = String(payload.sendReason || '').trim();
      const defaultFrom = radioSessionId
        ? 'mobile-home-rup_main-radio-default'
        : 'mobile-home-playlist-default';
      const fromVal = String(payload.from || defaultFrom);
      const fromCacheBool = payload.fromCache === true || payload['from-cache'] === 'true';
      const playId = String(payload.playId ?? payload['play-id'] ?? crypto.randomUUID());
      const timestampVal = String(payload.timestamp || nowIso);
      const clientNowVal = String(payload.clientNow ?? payload['client-now'] ?? nowIso);
      const trackLenInt = Math.max(0, Math.round(Number(payload.trackLengthSeconds ?? payload['track-length-seconds'] ?? 0) || 0));
      const totalPlayedNum = Math.round(Math.max(0, Number(payload.totalPlayedSeconds ?? payload['total-played-seconds'] ?? 0) || 0) * 100) / 100;
      const endPosNum = Math.round(Math.max(0, Number(payload.endPositionSeconds ?? payload['end-position-seconds'] ?? 0) || 0) * 100) / 100;
      const albumId = String(payload.albumId ?? payload['album-id'] ?? '').trim();
      const playlistId = String(payload.playlistId ?? payload['playlist-id'] ?? '').trim();

      // 1. Modern batch /plays endpoint (feeds /music-history & My Wave)
      const playObj = {
        playId,
        trackId,
        from: fromVal,
        fromCache: fromCacheBool,
        timestamp: timestampVal,
        trackLengthSeconds: trackLenInt,
        totalPlayedSeconds: totalPlayedNum,
        endPositionSeconds: endPosNum,
        uid: Number(uid) || uid,
        context: contextVal,
      };
      if (albumId) playObj.albumId = albumId;
      if (playlistId) playObj.playlistId = playlistId;
      if (radioSessionId) playObj.radioSessionId = radioSessionId;
      if (contextItem) playObj.contextItem = contextItem;
      if (sendReason) playObj.sendReason = sendReason;

      // 2. Classic /play-audio endpoint (strictly integer track-length-seconds & valid form fields)
      const formFields = {
        'track-id': trackId,
        from: fromVal,
        'from-cache': fromCacheBool ? 'true' : 'false',
        'play-id': playId,
        uid,
        timestamp: timestampVal,
        'client-now': clientNowVal,
        'track-length-seconds': String(trackLenInt),
        'total-played-seconds': totalPlayedNum.toFixed(2),
        'end-position-seconds': endPosNum.toFixed(2),
      };
      if (albumId) formFields['album-id'] = albumId;
      if (playlistId) formFields['playlist-id'] = playlistId;

      const playsUrl = `https://api.music.yandex.net/plays?clientNow=${encodeURIComponent(clientNowVal)}`;
      const [playsResp, legacyResp] = await Promise.allSettled([
        postJsonIPv4(playsUrl, { plays: [playObj] }, { Authorization: `OAuth ${token}` }),
        postFormIPv4('https://api.music.yandex.net/play-audio', formFields, { Authorization: `OAuth ${token}` }),
      ]);

      const playsOk = playsResp.status === 'fulfilled' && playsResp.value.status >= 200 && playsResp.value.status < 300;
      const legacyOk = legacyResp.status === 'fulfilled' && legacyResp.value.status >= 200 && legacyResp.value.status < 300;
      const statusOut = playsOk || legacyOk ? 200 : (playsResp.status === 'fulfilled' ? playsResp.value.status : 502);

      res.writeHead(statusOut, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(
        JSON.stringify({
          ok: playsOk || legacyOk,
          playsStatus: playsResp.status === 'fulfilled' ? playsResp.value.status : 0,
          legacyStatus: legacyResp.status === 'fulfilled' ? legacyResp.value.status : 0,
        })
      );
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ ok: false, error: err.message || String(err) }));
    }
    return;
  }

  // 3c. Yandex Server Listening History (GET /api/yandex-history)
  if (pathname === '/api/yandex-history' && req.method === 'GET') {
    const token =
      req.headers.authorization?.replace(/^OAuth\s+/i, '').trim() ||
      reqUrl.searchParams.get('token') ||
      '';
    if (!token) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end('[]');
      return;
    }

    try {
      const items = await fetchYandexHistoryServer(token);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'private, max-age=60',
      });
      res.end(JSON.stringify(items));
    } catch {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('[]');
    }
    return;
  }

  // 3d. Safe Range-Capable External Audio Stream Proxy (GET/HEAD /api/external-stream?url=...)
  if (pathname === '/api/external-stream' && (req.method === 'GET' || req.method === 'HEAD')) {
    const targetUrl = reqUrl.searchParams.get('url');
    if (!targetUrl) {
      res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ error: 'Missing url parameter' }));
      return;
    }

    try {
      const { upstreamRes, finalUrl } = await openExternalStream(targetUrl, req.method, req.headers.range);
      const inferredMime = inferExternalAudioMimeFromMeta(finalUrl, upstreamRes.headers['content-type']);

      const buildHeaders = (mime) => {
        const h = {
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          Connection: 'keep-alive',
          'Keep-Alive': 'timeout=60',
          'Cache-Control': 'private, no-transform',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range',
          'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
        };
        if (upstreamRes.headers['content-range']) h['Content-Range'] = upstreamRes.headers['content-range'];
        if (upstreamRes.headers['content-length']) h['Content-Length'] = upstreamRes.headers['content-length'];
        if (upstreamRes.headers['etag']) h['ETag'] = upstreamRes.headers['etag'];
        if (upstreamRes.headers['last-modified']) h['Last-Modified'] = upstreamRes.headers['last-modified'];
        return h;
      };

      res.on('close', () => {
        if (!res.writableEnded && !upstreamRes.destroyed) upstreamRes.destroy();
      });
      upstreamRes.on('error', (streamErr) => {
        console.error('[External Stream Upstream Error]:', streamErr.message);
        if (!res.writableEnded) res.end();
      });

      if (req.method === 'HEAD') {
        upstreamRes.resume();
        res.writeHead(upstreamRes.statusCode || 200, buildHeaders(inferredMime || 'audio/mpeg'));
        res.end();
        return;
      }

      if (inferredMime) {
        res.writeHead(upstreamRes.statusCode || 200, buildHeaders(inferredMime));
        upstreamRes.pipe(res);
        return;
      }

      // Sniff magic bytes on first chunk when upstream returns application/octet-stream (e.g. raw.githubusercontent.com)
      let headersSent = false;
      const onFirstData = (chunk) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (buf.length === 0) return;
        upstreamRes.pause();
        upstreamRes.removeListener('data', onFirstData);
        upstreamRes.removeListener('end', onEmptyEnd);
        const mime = sniffAudioMime(buf) || 'audio/mpeg';
        headersSent = true;
        res.writeHead(upstreamRes.statusCode || 200, buildHeaders(mime));
        res.write(buf);
        upstreamRes.pipe(res);
      };
      const onEmptyEnd = () => {
        if (!headersSent && !res.headersSent) {
          res.writeHead(upstreamRes.statusCode || 200, buildHeaders('audio/mpeg'));
          res.end();
        }
      };
      upstreamRes.on('data', onFirstData);
      upstreamRes.once('end', onEmptyEnd);
      return;
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(err.status || 502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: err.message || String(err) }));
      }
      return;
    }
  }

  // 4. Yandex Music API Streaming Proxy (/api/ym/*)
  if (pathname.startsWith('/api/ym/')) {
    const subpath = pathname.replace(/^\/api\/ym\//, '');
    const upstreamUrl = `https://api.music.yandex.net/${subpath}${reqUrl.search}`;
    const parsedUpstream = new URL(upstreamUrl);

    // Filter headers: NEVER forward Origin or Referer to Yandex (causes 403 Forbidden!)
    const upstreamHeaders = {
      Host: parsedUpstream.host,
      'User-Agent': CLIENT_VERSION,
      'X-Yandex-Music-Client': CLIENT_VERSION,
      Accept: 'application/json',
    };

    if (req.headers.authorization) upstreamHeaders['Authorization'] = req.headers.authorization;
    if (req.headers['content-type']) upstreamHeaders['Content-Type'] = req.headers['content-type'];
    if (req.headers['content-length']) upstreamHeaders['Content-Length'] = req.headers['content-length'];
    if (req.headers.range) upstreamHeaders['Range'] = req.headers.range;

    const proxyReq = https.request(
      parsedUpstream,
      {
        method: req.method,
        family: 4, // Force IPv4: Yandex antirobot flags/blocks residential IPv6 prefixes
        headers: upstreamHeaders,
        timeout: 25000,
      },
      (upstreamRes) => {
        const responseHeaders = {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Yandex-Music-Client, Range',
        };
        if (upstreamRes.headers['content-type']) responseHeaders['Content-Type'] = upstreamRes.headers['content-type'];
        if (upstreamRes.headers['content-length']) responseHeaders['Content-Length'] = upstreamRes.headers['content-length'];
        if (upstreamRes.headers['content-range']) responseHeaders['Content-Range'] = upstreamRes.headers['content-range'];

        res.writeHead(upstreamRes.statusCode || 200, responseHeaders);
        upstreamRes.pipe(res);
      }
    );

    proxyReq.on('timeout', () => {
      proxyReq.destroy(new Error('Upstream request timeout'));
    });

    proxyReq.on('error', (err) => {
      console.error(`[Proxy Error] ${req.method} ${upstreamUrl}:`, err.message);
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'Proxy request failed: ' + err.message }));
      }
    });

    res.on('close', () => {
      if (!res.writableEnded && !proxyReq.destroyed) proxyReq.destroy();
    });

    if (req.method === 'GET' || req.method === 'HEAD') {
      proxyReq.end();
    } else {
      req.pipe(proxyReq);
    }
    return;
  }

  // 4b. External Metadata (MusicBrainz + Wikipedia)
  if (pathname === '/api/meta/artist' && req.method === 'GET') {
    try {
      const artistName = reqUrl.searchParams.get('name') || '';
      const meta = await resolveArtistExternalMeta(artistName);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(JSON.stringify(meta));
    } catch {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify({ found: false, tags: [] }));
    }
    return;
  }

  if (pathname === '/api/meta/album' && req.method === 'GET') {
    try {
      const albumTitle = reqUrl.searchParams.get('title') || '';
      const artistName = reqUrl.searchParams.get('artist') || '';
      const meta = await resolveAlbumExternalMeta(albumTitle, artistName);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(JSON.stringify(meta));
    } catch {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify({ found: false, tags: [] }));
    }
    return;
  }

  // 5. Static Files & SPA Fallback
  let filePath = path.join(DIST_DIR, pathname);

  // Security: prevent path traversal
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      filePath = path.join(DIST_DIR, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    const headers = {
      'Content-Type': contentType,
      'Access-Control-Allow-Origin': '*',
    };

    if (filePath.endsWith('sw.js')) {
      headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
      headers['Service-Worker-Allowed'] = '/';
    } else if (filePath.endsWith('manifest.json')) {
      headers['Cache-Control'] = 'public, max-age=0, must-revalidate';
      headers['Content-Type'] = 'application/manifest+json';
    } else if (ext === '.js' || ext === '.css' || ext === '.png' || ext === '.woff2') {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    }

    fs.readFile(filePath, (readErr, content) => {
      if (readErr) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      res.writeHead(200, headers);
      res.end(content);
    });
  });
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[YM PWA Server] Listening on http://0.0.0.0:${PORT} (IPv4 strict mode active)`);
});
