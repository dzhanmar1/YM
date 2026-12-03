import * as api from '../api';
import type { Artist, LikedTrackRef, PersonalPlaylist, TrackItem } from '../types';
import { formatCoverUrl } from '../types';

export interface MonthlyActivity {
  monthIndex: number;
  label: string;
  fullLabel: string;
  count: number;
}

export interface RecapArtistStat {
  id?: string;
  name: string;
  score: number;
  trackCount: number;
  cover_uri?: string;
  genres: string[];
}

export interface YearRecapData {
  recapYear: number;
  sourceKind: 'yandex_year_playlist' | 'collection';
  sourceLabel: string;
  totalLikedCount: number;
  yearLikedCount: number;
  totalMinutes: number;
  topTrack: TrackItem | null;
  topTracks: TrackItem[];
  topArtists: RecapArtistStat[];
  topArtistDetails: Artist | null;
  topGenres: string[];
  monthlyCounts: MonthlyActivity[];
  peakMonth: MonthlyActivity;
  archetype: {
    title: string;
    subtitle: string;
    badge: string;
  };
  yearPlaylist: {
    title: string;
    kind: number;
    owner: string;
    cover_uri?: string;
    tracks: TrackItem[];
  } | null;
}

const MONTH_SHORT = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
const MONTH_FULL = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

function computeArchetype(
  topGenres: string[],
  yearLikedCount: number,
  uniqueArtistsCount: number,
  peakMonth: MonthlyActivity
): YearRecapData['archetype'] {
  const joinedGenres = topGenres.join(' ').toLowerCase();

  if (joinedGenres.includes('rock') || joinedGenres.includes('metal') || joinedGenres.includes('punk') || joinedGenres.includes('рок')) {
    return {
      title: 'Энергия живого драйва',
      subtitle: `Гитары, плотный ритм и пик активности в месяце ${peakMonth.fullLabel.toLowerCase()}.`,
      badge: 'ROCK & DRIVE',
    };
  }
  if (joinedGenres.includes('rap') || joinedGenres.includes('hip') || joinedGenres.includes('рэп')) {
    return {
      title: 'Пульс урбан-ритма',
      subtitle: `${uniqueArtistsCount} артистов в ротации и уверенный бит весь год.`,
      badge: 'URBAN FLOW',
    };
  }
  if (
    joinedGenres.includes('electronic') ||
    joinedGenres.includes('house') ||
    joinedGenres.includes('techno') ||
    joinedGenres.includes('edm') ||
    joinedGenres.includes('synth')
  ) {
    return {
      title: 'Ночной исследователь',
      subtitle: 'Синтезаторы, глубокий бас и ночные плейлисты без границ.',
      badge: 'NIGHT PULSE',
    };
  }
  if (uniqueArtistsCount >= 25 || yearLikedCount >= 80) {
    return {
      title: 'Коллекционер открытий',
      subtitle: `Вы собрали ${yearLikedCount || uniqueArtistsCount} ярких находок и не зацикливались на одном жанре.`,
      badge: 'DISCOVERY',
    };
  }
  return {
    title: 'Верный меломан',
    subtitle: 'Точный вкус, проверенные любимые треки и гармоничный баланс новинок.',
    badge: 'PURE TASTE',
  };
}

function findYearPlaylist(
  personalPlaylists: PersonalPlaylist[],
  userPlaylists: { kind: number; title: string; cover_uri?: string; owner_name?: string }[],
  targetYear: number
): { kind: number; title: string; owner: string; cover_uri?: string; detectedYear: number } | null {
  const candidates = [targetYear, targetYear - 1];
  for (const yr of candidates) {
    const yrStr = String(yr);
    const fromPersonal = personalPlaylists.find(
      (p) =>
        p.title.includes(yrStr) ||
        (p.header && p.header.includes(yrStr)) ||
        (yr === targetYear && p.title.toLowerCase().includes('итог'))
    );
    if (fromPersonal) {
      return {
        kind: fromPersonal.kind,
        title: fromPersonal.title,
        owner: fromPersonal.owner_login || '',
        cover_uri: fromPersonal.cover_uri,
        detectedYear: yr,
      };
    }

    const fromUser = userPlaylists.find(
      (p) => p.title.includes(yrStr) || (yr === targetYear && p.title.toLowerCase().includes('итог'))
    );
    if (fromUser) {
      return {
        kind: fromUser.kind,
        title: fromUser.title,
        owner: '',
        cover_uri: fromUser.cover_uri,
        detectedYear: yr,
      };
    }
  }
  return null;
}

function resolveEffectiveLikedYear(refs: LikedTrackRef[], preferredYear: number): number {
  const years = new Map<number, number>();
  for (const ref of refs) {
    if (!ref.timestamp) continue;
    const d = new Date(ref.timestamp);
    if (!Number.isNaN(d.getTime())) {
      const y = d.getFullYear();
      years.set(y, (years.get(y) || 0) + 1);
    }
  }
  if ((years.get(preferredYear) || 0) > 0) return preferredYear;
  let bestYear = preferredYear;
  let maxTimestampYear = -1;
  for (const y of years.keys()) {
    if (y > maxTimestampYear) {
      maxTimestampYear = y;
      bestYear = y;
    }
  }
  return bestYear;
}

export async function buildYearRecap(targetYear = 2026): Promise<YearRecapData> {
  const [landingRes, playlistsRes, likedRefsRes] = await Promise.allSettled([
    api.getLanding(),
    api.getUserPlaylists(),
    api.getLikedTrackIds(),
  ]);

  const personalPlaylists = landingRes.status === 'fulfilled' ? landingRes.value.personal_playlists : [];
  const userPlaylists = playlistsRes.status === 'fulfilled' ? playlistsRes.value : [];
  const likedRefs = likedRefsRes.status === 'fulfilled' ? likedRefsRes.value : [];

  const matchedYearPl = findYearPlaylist(personalPlaylists, userPlaylists, targetYear);
  let yearPlaylistTracks: TrackItem[] = [];

  if (matchedYearPl) {
    try {
      yearPlaylistTracks = await api.getPlaylistTracks(
        matchedYearPl.kind,
        matchedYearPl.owner || undefined
      );
    } catch (e) {
      console.warn('Failed to fetch year playlist tracks:', e);
    }
  }

  const effectiveYear = matchedYearPl?.detectedYear || resolveEffectiveLikedYear(likedRefs, targetYear);

  // Filter liked refs by effectiveYear
  const monthlyArr: MonthlyActivity[] = MONTH_SHORT.map((label, idx) => ({
    monthIndex: idx,
    label,
    fullLabel: MONTH_FULL[idx],
    count: 0,
  }));

  const yearRefs: LikedTrackRef[] = [];
  for (const ref of likedRefs) {
    if (!ref.timestamp) continue;
    const d = new Date(ref.timestamp);
    if (Number.isNaN(d.getTime())) continue;
    if (d.getFullYear() === effectiveYear) {
      yearRefs.push(ref);
      monthlyArr[d.getMonth()].count += 1;
    }
  }

  // Fallback if no timestamped likes matched
  const refsToLoad = (yearRefs.length > 0 ? yearRefs : likedRefs).slice(0, 100).map((r) => r.id);
  let yearLikedTracks: TrackItem[] = [];
  if (refsToLoad.length > 0) {
    try {
      yearLikedTracks = await api.getTracksByIds(refsToLoad);
    } catch (e) {
      console.warn('Failed to load year liked tracks details:', e);
    }
  }

  // Combine ordered tracks: Yandex Year Playlist first, then yearLikedTracks
  const seenTrackIds = new Set<string>();
  const combinedTracks: TrackItem[] = [];

  for (const t of yearPlaylistTracks) {
    if (!seenTrackIds.has(t.id)) {
      seenTrackIds.add(t.id);
      combinedTracks.push(t);
    }
  }
  for (const t of yearLikedTracks) {
    if (!seenTrackIds.has(t.id)) {
      seenTrackIds.add(t.id);
      combinedTracks.push(t);
    }
  }

  const topTracks = combinedTracks.slice(0, 5);
  const topTrack = topTracks[0] || null;

  // Aggregate artists with weighted scoring (higher weight for top positions in Year Playlist)
  const artistMap = new Map<string, RecapArtistStat>();
  const feedArtistStats = (list: TrackItem[], baseWeight: number) => {
    list.forEach((track, idx) => {
      const rankBoost = Math.max(1, (list.length - idx) / Math.max(list.length, 1)) * baseWeight;
      track.artists.forEach((name, artIdx) => {
        const key = name.trim().toLowerCase();
        if (!key) return;
        const id = track.artist_ids?.[artIdx] || undefined;
        const existing = artistMap.get(key);
        if (existing) {
          existing.score += rankBoost;
          existing.trackCount += 1;
          if (!existing.id && id) existing.id = id;
          if (!existing.cover_uri && track.cover_uri) existing.cover_uri = track.cover_uri;
        } else {
          artistMap.set(key, {
            id,
            name,
            score: rankBoost,
            trackCount: 1,
            cover_uri: track.cover_uri,
            genres: [],
          });
        }
      });
    });
  };

  if (yearPlaylistTracks.length > 0) {
    feedArtistStats(yearPlaylistTracks, 3.0);
  }
  feedArtistStats(yearLikedTracks, 1.0);

  const sortedArtists = Array.from(artistMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  // Fetch rich profile & genres for top 3 artists
  let topArtistDetails: Artist | null = null;
  const genreWeights = new Map<string, number>();

  await Promise.all(
    sortedArtists.slice(0, 3).map(async (stat, idx) => {
      if (!stat.id) return;
      try {
        const details = await api.getArtistDetails(stat.id);
        if (details.artist.cover_uri) {
          stat.cover_uri = details.artist.cover_uri;
        }
        stat.genres = details.artist.genres || [];
        if (idx === 0) {
          topArtistDetails = details.artist;
        }
        for (const g of stat.genres) {
          genreWeights.set(g, (genreWeights.get(g) || 0) + (3 - idx));
        }
      } catch {}
    })
  );

  const topGenres = Array.from(genreWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([g]) => g);

  const durationSource = yearPlaylistTracks.length > 0 ? yearPlaylistTracks : yearLikedTracks;
  const totalMs = durationSource.reduce((sum, t) => sum + (t.duration_ms || 0), 0);
  const totalMinutes = Math.max(1, Math.round(totalMs / 60000));

  const peakMonth = monthlyArr.reduce(
    (best, cur) => (cur.count > best.count ? cur : best),
    monthlyArr[0]
  );

  const archetype = computeArchetype(
    topGenres,
    yearRefs.length || yearLikedTracks.length,
    artistMap.size,
    peakMonth
  );

  const hasYandexPlaylist = Boolean(matchedYearPl && yearPlaylistTracks.length > 0);

  return {
    recapYear: effectiveYear,
    sourceKind: hasYandexPlaylist ? 'yandex_year_playlist' : 'collection',
    sourceLabel: hasYandexPlaylist
      ? `На основе плейлиста «${matchedYearPl!.title}» и вашей коллекции`
      : 'На основе вашей истории лайков и коллекции',
    totalLikedCount: likedRefs.length,
    yearLikedCount: yearRefs.length || yearLikedTracks.length,
    totalMinutes,
    topTrack,
    topTracks,
    topArtists: sortedArtists,
    topArtistDetails,
    topGenres,
    monthlyCounts: monthlyArr,
    peakMonth,
    archetype,
    yearPlaylist: matchedYearPl && yearPlaylistTracks.length > 0
      ? {
          title: matchedYearPl.title,
          kind: matchedYearPl.kind,
          owner: matchedYearPl.owner,
          cover_uri: matchedYearPl.cover_uri,
          tracks: yearPlaylistTracks,
        }
      : null,
  };
}

function loadImageCors(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function exportRecapPosterPng(recap: YearRecapData): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, 1080, 1920);
  bg.addColorStop(0, '#10131C');
  bg.addColorStop(0.5, '#191326');
  bg.addColorStop(1, '#0B0E17');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1080, 1920);

  // Crimson aura orb
  const glow1 = ctx.createRadialGradient(840, 280, 40, 840, 280, 560);
  glow1.addColorStop(0, 'rgba(255, 59, 92, 0.36)');
  glow1.addColorStop(1, 'rgba(255, 59, 92, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, 1080, 1920);

  // Indigo glow
  const glow2 = ctx.createRadialGradient(200, 1520, 40, 200, 1520, 620);
  glow2.addColorStop(0, 'rgba(124, 58, 237, 0.28)');
  glow2.addColorStop(1, 'rgba(124, 58, 237, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, 1080, 1920);

  // Top YM Badge
  drawRoundedRect(ctx, 84, 88, 72, 72, 18);
  ctx.fillStyle = '#FF3B5C';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('YM', 120, 125);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#9EA3B8';
  ctx.font = '600 26px sans-serif';
  ctx.fillText(`ИТОГИ ГОДА`, 178, 125);

  // Big Year Headline
  ctx.fillStyle = '#E0E2EF';
  ctx.font = '800 108px sans-serif';
  ctx.fillText(`МОЙ ${recap.recapYear}`, 84, 268);

  // Archetype Pill
  ctx.fillStyle = '#FF3B5C';
  ctx.font = '700 30px sans-serif';
  ctx.fillText(recap.archetype.title.toUpperCase(), 84, 344);

  // Cover card for #1 Track
  const coverUrl = recap.topTrack?.cover_uri ? formatCoverUrl(recap.topTrack.cover_uri, '600x600') : '';
  const coverImg = coverUrl ? await loadImageCors(coverUrl) : null;

  drawRoundedRect(ctx, 84, 410, 912, 340, 32);
  ctx.fillStyle = 'rgba(24, 27, 36, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 2;
  ctx.stroke();

  if (coverImg) {
    ctx.save();
    drawRoundedRect(ctx, 118, 444, 272, 272, 22);
    ctx.clip();
    ctx.drawImage(coverImg, 118, 444, 272, 272);
    ctx.restore();
  } else {
    drawRoundedRect(ctx, 118, 444, 272, 272, 22);
    ctx.fillStyle = '#272A33';
    ctx.fill();
  }

  ctx.fillStyle = '#FF3B5C';
  ctx.font = '700 22px monospace';
  ctx.fillText('#1 ТРЕК ГОДА', 426, 488);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 40px sans-serif';
  const trackTitle = (recap.topTrack?.title || 'Любимый трек').slice(0, 24);
  ctx.fillText(trackTitle, 426, 554);

  ctx.fillStyle = '#9EA3B8';
  ctx.font = '500 30px sans-serif';
  const artistNames = (recap.topTrack?.artists.join(', ') || 'Исполнитель').slice(0, 28);
  ctx.fillText(artistNames, 426, 610);

  // Top 5 Tracks & Top 5 Artists columns
  ctx.fillStyle = '#9EA3B8';
  ctx.font = '700 24px monospace';
  ctx.fillText('ТОП-5 ТРЕКОВ', 84, 840);
  ctx.fillText('ТОП-5 АРТИСТОВ', 566, 840);

  recap.topTracks.slice(0, 5).forEach((t, idx) => {
    const y = 905 + idx * 82;
    ctx.fillStyle = '#FF3B5C';
    ctx.font = '700 28px monospace';
    ctx.fillText(`0${idx + 1}`, 84, y);
    ctx.fillStyle = '#E0E2EF';
    ctx.font = '600 28px sans-serif';
    ctx.fillText(t.title.slice(0, 22), 144, y);
    ctx.fillStyle = '#747782';
    ctx.font = '400 22px sans-serif';
    ctx.fillText((t.artists[0] || '').slice(0, 26), 144, y + 32);
  });

  recap.topArtists.slice(0, 5).forEach((a, idx) => {
    const y = 905 + idx * 82;
    ctx.fillStyle = '#FF3B5C';
    ctx.font = '700 28px monospace';
    ctx.fillText(`0${idx + 1}`, 566, y);
    ctx.fillStyle = '#E0E2EF';
    ctx.font = '600 28px sans-serif';
    ctx.fillText(a.name.slice(0, 20), 626, y);
    ctx.fillStyle = '#747782';
    ctx.font = '400 22px sans-serif';
    ctx.fillText(`${a.trackCount} трек(а)`, 626, y + 32);
  });

  // Bottom Stats Strip
  const statBoxes = [
    { label: `В ${recap.recapYear} ГОДУ`, val: `+${recap.yearLikedCount}` },
    { label: 'ВСЕГО ЛЮБИМЫХ', val: String(recap.totalLikedCount) },
    { label: 'ПИКОВЫЙ МЕСЯЦ', val: recap.peakMonth.label.toUpperCase() },
  ];

  statBoxes.forEach((box, idx) => {
    const x = 84 + idx * 314;
    drawRoundedRect(ctx, x, 1390, 284, 176, 26);
    ctx.fillStyle = 'rgba(24, 27, 36, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(45, 48, 58, 0.9)';
    ctx.stroke();

    ctx.fillStyle = '#9EA3B8';
    ctx.font = '600 20px monospace';
    ctx.fillText(box.label, x + 28, 1444);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 54px sans-serif';
    ctx.fillText(box.val, x + 28, 1512);
  });

  // Footer
  ctx.fillStyle = '#747782';
  ctx.font = '500 24px monospace';
  ctx.fillText(`YM · Персональные итоги ${recap.recapYear}`, 84, 1820);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Не удалось сформировать PNG');

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `YM-${recap.recapYear}-Recap.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
