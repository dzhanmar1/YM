import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Force IPv4 lookup first across all Node.js operations
dns.setDefaultResultOrder('ipv4first');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '3000', 10);
const DIST_DIR = path.join(__dirname, 'dist');
const SECRET = 'XGRlBW9FXlekgbPrRHuSiA';
const FILE_INFO_SIGN_KEY = 'p93jhgh689SBReK6ghtw62';
const CLIENT_VERSION = 'YandexMusicAndroid/24023621';
const BUILD_STARTED_AT = new Date().toISOString();

let APP_VERSION = '0.4.0';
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

// In-memory stream resolution cache to avoid redundant Yandex API round-trips on Range requests (3 min TTL)
const STREAM_CACHE_TTL_MS = 3 * 60 * 1000;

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
const STREAM_CACHE_MAX = 250;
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

// Follow storage redirects and stream audio directly
function streamWithRedirect(url, headers = {}, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = https.get(
      parsed,
      {
        family: 4,
        headers: {
          'User-Agent': CLIENT_VERSION,
          'X-Yandex-Music-Client': CLIENT_VERSION,
          ...headers,
        },
        timeout: 25000,
      },
      (res) => {
        if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          if (maxRedirects <= 0) return reject(new Error('Too many audio redirects'));
          const nextUrl = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, url).href;
          return resolve(streamWithRedirect(nextUrl, headers, maxRedirects - 1));
        }
        resolve(res);
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Audio stream timeout'));
    });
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

  // 3. Audio Streaming Proxy with Range Support (/api/stream)
  if (pathname === '/api/stream') {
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
      const resolved = await resolveTrackStream(trackId, token, quality, codecs);

      // Forward Range request from browser audio player
      const forwardHeaders = {};
      if (req.headers.range) {
        forwardHeaders['Range'] = req.headers.range;
      }

      // Stream audio directly from storage node, following redirects
      const audioRes = await streamWithRedirect(resolved.directUrl, forwardHeaders);

      const responseHeaders = {
        'Content-Type': resolved.mime || mimeFromCodecAndUrl(resolved.codec, resolved.directUrl),
        'Accept-Ranges': 'bytes',
        'X-Audio-Codec': resolved.codec || 'mp3',
        'X-Audio-Bitrate': String(resolved.bitrate || 320),
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range, Authorization',
        'Access-Control-Expose-Headers': 'X-Audio-Codec, X-Audio-Bitrate, Content-Range, Content-Length',
      };

      if (audioRes.headers['content-range']) responseHeaders['Content-Range'] = audioRes.headers['content-range'];
      if (audioRes.headers['content-length']) responseHeaders['Content-Length'] = audioRes.headers['content-length'];

      res.writeHead(audioRes.statusCode || 200, responseHeaders);

      // Prevent upstream socket leaks ONLY when client aborts before response completes
      res.on('close', () => {
        if (!res.writableEnded && !audioRes.destroyed) audioRes.destroy();
      });
      audioRes.on('error', (streamErr) => {
        console.error(`[Audio Upstream Error] trackId=${trackId}:`, streamErr.message);
        if (!res.writableEnded) res.end();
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

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[YM PWA Server] Listening on http://0.0.0.0:${PORT} (IPv4 strict mode active)`);
});
