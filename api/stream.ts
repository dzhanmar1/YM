import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'crypto';

const SECRET = 'XGRlBW9FXlekgbPrRHuSiA';
const FILE_INFO_SIGN_KEY = 'p93jhgh689SBReK6ghtw62';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Enable CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Authorization, Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const { trackId, token, quality, codecs } = req.query;

  if (!trackId || typeof trackId !== 'string') {
    return res.status(400).json({ error: 'Missing trackId parameter' });
  }

  const authToken = (typeof token === 'string' && token) || req.headers.authorization?.replace(/^OAuth\s+/, '') || '';
  if (!authToken) {
    return res.status(401).json({ error: 'Missing OAuth token' });
  }

  const qualityStr = typeof quality === 'string' ? quality : 'hq_320';
  const codecsStr = typeof codecs === 'string' ? codecs : '';

  try {
    const rawClientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || (req.headers['x-real-ip'] as string);
    const clientIp = rawClientIp && !rawClientIp.startsWith('10.') && !rawClientIp.startsWith('192.168.') ? rawClientIp : '5.255.255.5';

    // 0. Try /get-file-info for lossless or hq_320
    if (qualityStr === 'lossless' || qualityStr === 'hq_320') {
      try {
        const ymQuality = qualityStr === 'lossless' ? 'lossless' : 'nq';
        const defaultCodecs = qualityStr === 'lossless' ? 'flac,flac-mp4,aac-mp4,mp3' : 'mp3,aac';
        const codecsList = (codecsStr || defaultCodecs).split(',').map((c) => c.trim()).filter(Boolean);
        const ts = Math.floor(Date.now() / 1000).toString();
        const signStr = `${ts}${trackId}${ymQuality}${codecsList.join('')}raw`;
        const sign = crypto.createHmac('sha256', FILE_INFO_SIGN_KEY).update(signStr).digest('base64').slice(0, -1);
        const params = new URLSearchParams({
          ts,
          trackId,
          quality: ymQuality,
          codecs: codecsList.join(','),
          transports: 'raw',
          sign,
        });
        const fiResp = await fetch(`https://api.music.yandex.net/get-file-info?${params.toString()}`, {
          headers: {
            Authorization: `OAuth ${authToken}`,
            'X-Yandex-Music-Client': 'YandexMusicAndroid/24023621',
            'User-Agent': 'YandexMusicAndroid/24023621',
            'X-Forwarded-For': `${clientIp}, 5.255.255.5`,
            'X-Real-IP': clientIp,
          },
        });
        if (fiResp.ok) {
          const fiJson: any = await fiResp.json();
          const directUrl = fiJson?.result?.downloadInfo?.url || fiJson?.result?.downloadInfo?.urls?.[0];
          if (directUrl) {
            res.setHeader('Location', directUrl);
            return res.status(302).end();
          }
        }
      } catch {}
    }

    // 1. Fetch download-info
    const infoResp = await fetch(`https://api.music.yandex.net/tracks/${trackId}/download-info`, {
      headers: {
        Authorization: `OAuth ${authToken}`,
        'X-Yandex-Music-Client': 'YandexMusicAndroid/24022432',
        'User-Agent': 'Yandex-Music-API',
        'X-Forwarded-For': `${clientIp}, 5.255.255.5`,
        'X-Real-IP': clientIp,
      },
    });

    if (!infoResp.ok) {
      return res.status(infoResp.status).json({ error: 'Failed to fetch download-info from Yandex' });
    }

    const infoData = await infoResp.json();
    const results = infoData.result;
    if (!Array.isArray(results) || results.length === 0) {
      return res.status(404).json({ error: 'No download info found' });
    }

    // Pick MP3 matching requested quality
    const mp3Items = results.filter((r: any) => r.codec === 'mp3');
    let best = results[0];
    if (qualityStr === 'low_128' && mp3Items.length > 0) {
      best = [...mp3Items].sort((a: any, b: any) => (a.bitrateInKbps || 320) - (b.bitrateInKbps || 320))[0];
    } else if (qualityStr === 'medium_192' && mp3Items.length > 0) {
      best = [...mp3Items].sort(
        (a: any, b: any) => Math.abs((a.bitrateInKbps || 320) - 192) - Math.abs((b.bitrateInKbps || 320) - 192)
      )[0];
    } else if (mp3Items.length > 0) {
      best = [...mp3Items].sort((a: any, b: any) => (b.bitrateInKbps || 0) - (a.bitrateInKbps || 0))[0];
    }

    const downloadInfoUrl = best.downloadInfoUrl || best.download_info_url;
    if (!downloadInfoUrl) {
      return res.status(500).json({ error: 'downloadInfoUrl missing' });
    }

    // 2. Fetch parameters from downloadInfoUrl
    const jsonUrl = downloadInfoUrl.includes('?') ? `${downloadInfoUrl}&format=json` : `${downloadInfoUrl}?format=json`;
    const jsonResp = await fetch(jsonUrl);
    if (!jsonResp.ok) {
      return res.status(500).json({ error: 'Failed to fetch download XML/JSON' });
    }

    const json = await jsonResp.json();
    const { host, path, ts } = json;
    if (!host || !path || !ts) {
      return res.status(500).json({ error: 'Incomplete download parameters' });
    }

    // 3. MD5 Sign
    const pathClean = path.replace(/^\//, '');
    const signStr = `${SECRET}${pathClean}${ts}`;
    const sign = crypto.createHash('md5').update(signStr).digest('hex');
    const directMp3Url = `https://${host}/get-mp3/${sign}/${ts}${path}`;

    // 4. Redirect directly to the signed audio file
    res.setHeader('Location', directMp3Url);
    return res.status(302).end();
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Internal proxy error' });
  }
}
