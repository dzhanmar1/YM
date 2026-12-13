import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Sparkles,
  SlidersHorizontal,
  Search,
  Disc,
  Settings,
  Download,
  Heart,
  Compass,
  Flame,
  Zap,
  Sun,
  Coffee,
  CloudRain,
  Car,
  Headphones,
  ArrowLeft,
  ChevronRight,
  Maximize2,
} from 'lucide-react';
import * as api from '../api';
import { usePlayerStore } from '../store/playerStore';
import { useWindowStore } from '../store/windowStore';
import { useNavigationStore } from '../store/navigationStore';
import { useUpdaterStore } from '../store/updaterStore';
import { useIsMobile } from '../hooks/useIsMobile';
import { TrackItemRow } from '../components/TrackItemRow';
import { ArtistLinks } from '../components/ArtistLinks';
import { WaveVisualizerOrb } from '../components/WaveVisualizerOrb';
import { WeeklyStatsCard } from '../components/WeeklyStatsCard';
import { MonthlyTopArtists } from '../components/MonthlyTopArtists';
import { LandingSkeleton } from '../components/Skeletons';
import { cachedFetch, getCached } from '../utils/pageCache';
import type { LandingData, PersonalPlaylist } from '../types';
import { formatCoverUrl } from '../types';
import { triggerHaptic } from '../utils/haptics';

interface LandingPageProps {
  onSelectTab?: (tab: 'landing' | 'collection' | 'search') => void;
  isActive?: boolean;
}

const CHARACTER_CHIPS = [
  { id: 'favorite', label: 'Любимое', icon: Heart },
  { id: 'discover', label: 'Незнакомое', icon: Compass },
  { id: 'popular', label: 'Популярное', icon: Flame },
] as const;

const MOOD_CHIPS = [
  { id: 'active', label: 'Бодрое', type: 'mood' as const, icon: Zap, color: '#FF6B35' },
  { id: 'fun', label: 'Радостное', type: 'mood' as const, icon: Sun, color: '#F59E0B' },
  { id: 'calm', label: 'Спокойное', type: 'mood' as const, icon: Coffee, color: '#06B6D4' },
  { id: 'sad', label: 'Грустное', type: 'mood' as const, icon: CloudRain, color: '#8B5CF6' },
  { id: 'driving', label: 'Ночной драйв', type: 'activity' as const, icon: Car, color: '#EC4899' },
  { id: 'work-background', label: 'Фокус', type: 'activity' as const, icon: Headphones, color: '#10B981' },
  { id: 'workout', label: 'Тренировка', type: 'activity' as const, icon: Flame, color: '#EF4444' },
] as const;

const LANDING_CACHE_KEY = 'landing:data';

export function LandingPage({ onSelectTab, isActive = true }: LandingPageProps) {
  const initialCached = useMemo(() => getCached<LandingData>(LANDING_CACHE_KEY), []);
  const [data, setData] = useState<LandingData | null>(initialCached);
  const [loading, setLoading] = useState(!initialCached);
  const [viewMode, setViewMode] = useState<'overview' | 'chart'>('overview');
  const [scrolledPastHero, setScrolledPastHero] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const prevScrollNonceRef = useRef<number | null>(null);

  const handleLandingScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const threshold = isMobile ? 300 : 220;
    const past = e.currentTarget.scrollTop > threshold;
    setScrolledPastHero((prev) => (prev === past ? prev : past));
  };

  const setQueue = usePlayerStore((s) => s.setQueue);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const waveMode = usePlayerStore((s) => s.waveMode);
  const waveSettings = usePlayerStore((s) => s.waveSettings);
  const startWave = usePlayerStore((s) => s.startWave);
  const startCustomWave = usePlayerStore((s) => s.startCustomWave);

  const setWaveSettingsOpen = useWindowStore((s) => s.setWaveSettingsOpen);
  const setSettingsOpen = useWindowStore((s) => s.setSettingsOpen);
  const setYearRecapOpen = useWindowStore((s) => s.setYearRecapOpen);
  const setZenStageOpen = useWindowStore((s) => s.setZenStageOpen);

  const updateStatus = useUpdaterStore((s) => s.status);
  const updateInfo = useUpdaterStore((s) => s.updateInfo);
  const openWhatsNew = useUpdaterStore((s) => s.openWhatsNew);

  const openPlaylist = useNavigationStore((s) => s.openPlaylist);
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const openSearch = useNavigationStore((s) => s.openSearch);
  const activeRootTab = useNavigationStore((s) => s.activeRootTab);
  const scrollToTopNonce = useNavigationStore((s) => s.scrollToTopNonce);

  const isMobile = useIsMobile();

  const loadLandingData = useCallback(async (force = false) => {
    if (!getCached<LandingData>(LANDING_CACHE_KEY)) {
      setLoading(true);
    }
    try {
      const res = await cachedFetch<LandingData>(
        LANDING_CACHE_KEY,
        () => api.getLanding(),
        {
          ttlMs: 5 * 60 * 1000,
          staleMs: 30 * 60 * 1000,
          force,
          onRevalidate: (fresh) => {
            setData(fresh);
          },
        }
      );
      setData(res);
    } catch (err) {
      console.error('Failed to load landing data:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLandingData(false);
  }, [loadLandingData]);

  // Silent SWR check when tab becomes active again
  useEffect(() => {
    if (isActive) {
      loadLandingData(false);
    }
  }, [isActive, loadLandingData]);

  // Smooth scroll to top when tapping already-active Home tab
  useEffect(() => {
    if (prevScrollNonceRef.current === null) {
      prevScrollNonceRef.current = scrollToTopNonce;
      return;
    }
    if (scrollToTopNonce !== prevScrollNonceRef.current) {
      prevScrollNonceRef.current = scrollToTopNonce;
      if (isActive && activeRootTab === 'landing') {
        if (viewMode === 'chart') setViewMode('overview');
        scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  }, [scrollToTopNonce, isActive, activeRootTab, viewMode]);

  const handleToggleCharacter = (charId: string) => {
    triggerHaptic('selection');
    const current = waveSettings || {};
    const isSelected = waveMode && current.character === charId;

    const nextSettings: { activity?: string; mood?: string; character?: string; language?: string } = {
      mood: current.mood,
      activity: current.activity,
      language: current.language,
      character: isSelected ? undefined : charId,
    };

    if (!nextSettings.character && !nextSettings.mood && !nextSettings.activity && !nextSettings.language) {
      startWave();
    } else {
      startCustomWave(nextSettings);
    }
  };

  const handleToggleMood = (item: { id: string; type: 'mood' | 'activity' }) => {
    triggerHaptic('selection');
    const current = waveSettings || {};
    const isSelected =
      waveMode &&
      ((item.type === 'mood' && current.mood === item.id) ||
       (item.type === 'activity' && current.activity === item.id));

    const nextSettings: { activity?: string; mood?: string; character?: string; language?: string } = {
      character: current.character,
      language: current.language,
      mood: item.type === 'mood' && !isSelected ? item.id : undefined,
      activity: item.type === 'activity' && !isSelected ? item.id : undefined,
    };

    if (!nextSettings.character && !nextSettings.mood && !nextSettings.activity && !nextSettings.language) {
      startWave();
    } else {
      startCustomWave(nextSettings);
    }
  };

  const handleSelectPlaylist = (playlist: PersonalPlaylist) => {
    triggerHaptic('tap');
    openPlaylist(playlist.owner_login, playlist.kind, {
      title: playlist.title,
      coverUri: playlist.cover_uri,
    });
  };

  const handleQuickPlayPlaylist = async (e: React.MouseEvent, playlist: PersonalPlaylist) => {
    e.stopPropagation();
    triggerHaptic('light');
    try {
      const tracks = await api.getPlaylistTracks(playlist.kind, playlist.owner_login);
      if (tracks.length > 0) {
        setQueue(tracks, 0, playlist.title);
      }
    } catch (err) {
      console.error('Failed to play playlist directly:', err);
    }
  };

  const handleWaveMainToggle = () => {
    triggerHaptic('light');
    if (isPlaying || waveMode) {
      togglePlay();
    } else {
      startWave();
    }
  };

  const personalPlaylists = data?.personal_playlists || [];
  const chartTracks = data?.chart_tracks || [];
  const newReleases = data?.new_releases || [];
  const allChartTracks = useMemo(() => chartTracks.map((ct) => ct.track), [chartTracks]);

  if (loading && !data) {
    return (
      <div className="h-full overflow-y-auto no-scrollbar px-4 sm:px-6 lg:px-10 py-6 pb-28">
        <div className="ym-page-container">
          <LandingSkeleton />
        </div>
      </div>
    );
  }

  const premierePlaylist =
    personalPlaylists.find(
      (p) =>
        p.title.toLowerCase().includes('премьера') ||
        p.header?.toLowerCase().includes('премьера')
    ) || personalPlaylists[0];

  const dejavuPlaylist =
    personalPlaylists.find(
      (p) =>
        p.title.toLowerCase().includes('дежавю') ||
        p.header?.toLowerCase().includes('дежавю')
    ) || personalPlaylists[1];

  const dailyMixPlaylist =
    personalPlaylists.find(
      (p) =>
        p.title.toLowerCase().includes('дня') ||
        p.title.toLowerCase().includes('микс') ||
        p.header?.toLowerCase().includes('дня')
    ) || personalPlaylists[2];

  const yearRecapPlaylist = personalPlaylists.find(
    (p) =>
      p.title.includes('2026') ||
      p.title.includes('2025') ||
      p.title.toLowerCase().includes('итог')
  );

  const bentoKinds = new Set<number>(
    [dailyMixPlaylist?.kind, premierePlaylist?.kind, dejavuPlaylist?.kind].filter(
      (k): k is number => typeof k === 'number'
    )
  );
  const extraPersonalPlaylists = personalPlaylists.filter((p) => !bentoKinds.has(p.kind));

  // Shared Wave Console (Character segmented capsule + expressive color-coded mood pills)
  const renderWaveConsole = (compact = false) => (
    <div className={`w-full flex flex-col ${compact ? 'gap-2.5' : 'gap-3'}`}>
      {/* Row 1: Character Segmented Capsule */}
      <div className={compact ? 'w-full overflow-x-auto no-scrollbar py-0.5' : ''}>
        <div
          className="glass-chip inline-flex items-center p-1 rounded-2xl bg-white/[0.04] gap-1"
          role="group"
          aria-label="Характер Волны"
        >
          {CHARACTER_CHIPS.map((chip) => {
            const Icon = chip.icon;
            const active = Boolean(waveMode && waveSettings?.character === chip.id);
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleToggleCharacter(chip.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold spring-press cursor-pointer shrink-0 ${
                  active
                    ? 'glass-btn bg-white/[0.14] text-white'
                    : 'text-dark-on-surface-variant hover:text-white hover:bg-white/[0.05]'
                }`}
              >
                <Icon
                  size={13}
                  style={{ color: active ? 'var(--dynamic-accent)' : undefined }}
                  fill={active && chip.id === 'favorite' ? 'currentColor' : 'none'}
                />
                <span>{chip.label}</span>
              </button>
            );
          })}

          <div className="w-px h-4 bg-white/[0.08] mx-0.5" />

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setWaveSettingsOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-muted hover:text-white hover:bg-white/[0.05] spring-press cursor-pointer shrink-0"
            title="Тонкая настройка (язык и сценарии)"
          >
            <SlidersHorizontal size={13} />
            <span>Фильтры</span>
          </button>
        </div>
      </div>

      {/* Row 2: Color-Coded Mood & Activity Pills */}
      <div className={compact ? 'w-full overflow-x-auto no-scrollbar py-0.5 overscroll-x-contain touch-pan-x' : ''}>
        <div
          className={compact ? 'inline-flex items-center gap-2 px-0.5' : 'flex flex-wrap items-center gap-2'}
          role="group"
          aria-label="Настроение потока"
        >
          {MOOD_CHIPS.map((chip) => {
            const Icon = chip.icon;
            const active = Boolean(
              waveMode &&
                ((chip.type === 'mood' && waveSettings?.mood === chip.id) ||
                  (chip.type === 'activity' && waveSettings?.activity === chip.id))
            );
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleToggleMood(chip)}
                className="glass-chip inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold spring-press cursor-pointer shrink-0"
                style={{
                  backgroundColor: active ? `${chip.color}28` : 'rgba(255, 255, 255, 0.04)',
                  borderColor: active ? `${chip.color}90` : undefined,
                  color: active ? '#ffffff' : '#A9ABB7',
                  boxShadow: active ? `inset 0 1px 0 rgba(255,255,255,0.28), 0 6px 18px -6px ${chip.color}85` : undefined,
                }}
              >
                <span
                  className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: active ? chip.color : `${chip.color}22`,
                    color: active ? '#ffffff' : chip.color,
                  }}
                >
                  <Icon size={10} />
                </span>
                <span>{chip.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  // ==========================================
  // MOBILE VIEW
  // ==========================================
  if (isMobile) {
    return (
      <div className="relative h-full w-full overflow-hidden">
        {/* Home-only dimmed ambient scroll orb */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 overflow-hidden flex items-center justify-end pr-[4vw] transition-opacity duration-700"
          style={{ opacity: scrolledPastHero ? 0.28 : 0 }}
        >
          <WaveVisualizerOrb
            onTogglePlay={handleWaveMainToggle}
            isPlaying={isPlaying}
            hideCenterButton={true}
            lowPowerMode={true}
            paused={!isActive || !scrolledPastHero}
            className="w-[min(420px,82vw)] sm:w-[min(560px,62vw)] max-w-none translate-x-[12%] -translate-y-[4%]"
          />
        </div>

        <div
          ref={scrollContainerRef}
          onScroll={handleLandingScroll}
          className="relative z-10 h-full w-full flex flex-col pb-44 bg-transparent text-dark-on-surface antialiased select-none overflow-y-auto overflow-x-hidden no-scrollbar"
        >
        {/* Minimal Clean Top Bar (No duplicate Wave icon!) */}
        <header className="sticky top-0 z-20 bg-[#10131C]/82 backdrop-blur-xl px-page-margin pt-[calc(10px+var(--sat,0px))] pb-gutter-md flex items-center justify-between gap-gutter-sm border-b border-white/[0.08] shadow-[inset_0_-1px_0_rgba(var(--accent-rgb),0.18)] shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              if (onSelectTab) onSelectTab('search');
              else openSearch();
            }}
            aria-label="Быстрый поиск музыки"
            className="glass-btn flex-1 flex items-center gap-gutter-sm px-4 py-2.5 rounded-full text-muted hover:text-white spring-press"
          >
            <Search size={15} />
            <span className="font-body text-body-sm truncate">Треки, артисты, плейлисты</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setSettingsOpen(true);
            }}
            aria-label="Настройки приложения"
            title="Настройки"
            className="glass-btn w-10 h-10 rounded-full flex items-center justify-center text-dark-on-surface spring-press shrink-0"
          >
            <Settings size={16} />
          </button>
        </header>

        <main className="flex-1 flex flex-col gap-7 px-page-margin pt-3">
          {/* Update Available Banner */}
          {updateStatus === 'available' && updateInfo && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                openWhatsNew('update');
              }}
              className="w-full p-3.5 rounded-2xl glass-surface border border-accent/45 flex items-center justify-between gap-3 text-left spring-press cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-accent text-white flex items-center justify-center shrink-0 shadow-sm">
                  <Download size={16} />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">
                    Доступно обновление v{updateInfo.latest_version}
                  </div>
                  <div className="text-[11px] text-white/65 truncate">
                    Список изменений и установка в 1 клик
                  </div>
                </div>
              </div>
              <span className="px-3 py-1.5 rounded-full bg-accent text-white text-[11px] font-bold shrink-0">
                Обновить
              </span>
            </button>
          )}

          {/* 1. Open Dynamic Wave Stage */}
          <section aria-label="Живая Волна" className="relative flex flex-col items-center text-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setZenStageOpen(true);
              }}
              aria-label="Открыть Живое ядро на весь экран"
              className="glass-btn absolute right-0 top-1 z-10 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-semibold text-white/85 hover:text-white spring-press"
            >
              <Maximize2 size={12} className="text-accent" />
              <span>Zen</span>
            </button>
            <WaveVisualizerOrb
              onTogglePlay={handleWaveMainToggle}
              isPlaying={isPlaying}
              hideCenterButton={true}
              paused={!isActive}
            />

            <div className="flex items-center justify-center gap-3.5 -mt-2 mb-1">
              <button
                type="button"
                onClick={handleWaveMainToggle}
                aria-label={isPlaying ? 'Пауза' : 'Включить Мою Волну'}
                className="w-12 h-12 rounded-full text-white flex items-center justify-center spring-press shrink-0 cursor-pointer"
                style={{
                  backgroundColor: 'var(--dynamic-accent)',
                  boxShadow: '0 6px 24px rgba(var(--dynamic-accent-rgb), 0.5)',
                }}
              >
                {isPlaying ? (
                  <Pause size={22} fill="currentColor" />
                ) : (
                  <Play size={22} className="ml-0.5" fill="currentColor" />
                )}
              </button>

              <div className="flex flex-col text-left">
                <div className="flex items-center gap-2">
                  <h1 className="font-display text-display-lg-mobile text-white">
                    Моя Волна
                  </h1>
                  {isPlaying && (
                    <span className="eq-bars">
                      <span />
                      <span />
                      <span />
                    </span>
                  )}
                </div>
                <p className="font-body text-body-xs text-muted truncate max-w-[230px]">
                  {waveMode && waveSettings?.character
                    ? `${waveSettings.character === 'discover' ? 'Незнакомое' : waveSettings.character === 'popular' ? 'Популярное' : 'Любимое'} · `
                    : ''}
                  {isPlaying ? 'Играет персональный поток' : 'Живой поток под ваш ритм'}
                </p>
              </div>
            </div>

            {renderWaveConsole(true)}
          </section>

          {/* 1b. Year Recap 2026 Banner */}
          <section
            onClick={() => {
              triggerHaptic('selection');
              setYearRecapOpen(true);
            }}
            className="rounded-2xl p-4 border border-white/[0.12] flex items-center justify-between gap-3 cursor-pointer spring-press shadow-xl"
            style={{
              background:
                'linear-gradient(135deg, rgba(var(--accent-rgb), 0.24), rgba(124, 58, 237, 0.22) 55%, rgba(24, 27, 36, 0.9))',
            }}
          >
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-accent">
                <Sparkles size={12} />
                <span>Итоги года</span>
              </div>
              <h2 className="font-display text-lg font-extrabold text-white mt-0.5">
                Твой 2026 в музыке
              </h2>
              <p className="text-xs text-white/70 truncate">
                {yearRecapPlaylist
                  ? `Плейлист «${yearRecapPlaylist.title}», топ-треки и артисты`
                  : 'Топ треков, любимые артисты и постер PNG'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {yearRecapPlaylist && (
                <button
                  type="button"
                  onClick={(e) => handleQuickPlayPlaylist(e, yearRecapPlaylist)}
                  aria-label={`Слушать ${yearRecapPlaylist.title}`}
                  className="w-9 h-9 rounded-full bg-white/15 border border-white/20 text-white flex items-center justify-center spring-press"
                >
                  <Play size={15} fill="currentColor" className="ml-0.5" />
                </button>
              )}
              <span className="px-3.5 py-2 rounded-full bg-accent text-white text-xs font-bold shadow-md">
                Открыть
              </span>
            </div>
          </section>

          {/* 1c. Local Weekly Stats Bento Card */}
          <WeeklyStatsCard compact={true} />

          {/* 1d. Monthly Top Artists Widget */}
          <MonthlyTopArtists variant="compact" />

          {/* 2. Bento Mixes ("Собрано для вас") */}
          <section className="flex flex-col gap-gutter-md" aria-labelledby="bento-mixes-title">
            <div className="flex items-baseline justify-between">
              <h2 id="bento-mixes-title" className="font-headline text-headline-md text-white">
                Собрано для вас
              </h2>
              <span className="font-label text-label-sm text-muted">Сегодня</span>
            </div>

            <div className="grid grid-cols-2 gap-gutter-md items-stretch">
              {dailyMixPlaylist && (
                <article
                  onClick={() => handleSelectPlaylist(dailyMixPlaylist)}
                  className="ym-card rounded-2xl p-gutter-md flex flex-col justify-between gap-gutter-md cursor-pointer"
                >
                  <div className="relative w-full aspect-square rounded-xl overflow-hidden bg-dark-surface-container shadow-sm">
                    {dailyMixPlaylist.cover_uri ? (
                      <img
                        src={formatCoverUrl(dailyMixPlaylist.cover_uri, '400x400')}
                        alt={dailyMixPlaylist.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-accent">
                        <Sparkles size={36} />
                      </div>
                    )}
                  </div>
                  <div className="flex items-end justify-between gap-gutter-sm">
                    <div className="flex flex-col gap-gutter-xs min-w-0">
                      <span className="font-label text-label-xs text-accent">Плейлист дня</span>
                      <h3 className="font-headline text-title-md text-white truncate">
                        {dailyMixPlaylist.title}
                      </h3>
                      <span className="font-mono text-label-xs text-muted tabular-nums">
                        {dailyMixPlaylist.track_count || 30} треков
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => handleQuickPlayPlaylist(e, dailyMixPlaylist)}
                      aria-label="Слушать Плейлист дня"
                      className="shrink-0 w-9 h-9 rounded-full bg-white text-[#10131C] flex items-center justify-center spring-press shadow-md"
                    >
                      <Play size={15} fill="currentColor" className="ml-0.5" />
                    </button>
                  </div>
                </article>
              )}

              <div className="flex flex-col gap-gutter-md">
                {premierePlaylist && (
                  <article
                    onClick={() => handleSelectPlaylist(premierePlaylist)}
                    className="ym-card flex-1 rounded-2xl p-gutter-md flex items-center gap-gutter-md cursor-pointer"
                  >
                    {premierePlaylist.cover_uri ? (
                      <img
                        src={formatCoverUrl(premierePlaylist.cover_uri, '200x200')}
                        alt={premierePlaylist.title}
                        className="w-14 h-14 rounded-xl object-cover shrink-0 bg-dark-surface-container shadow-sm"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-xl bg-dark-surface-container flex items-center justify-center shrink-0 text-accent">
                        <Sparkles size={24} />
                      </div>
                    )}
                    <div className="flex flex-col min-w-0">
                      <span className="font-label text-label-xs text-accent">Новинки</span>
                      <h3 className="font-headline text-title-sm text-white truncate">
                        {premierePlaylist.title}
                      </h3>
                      <span className="font-mono text-label-xs text-muted tabular-nums">
                        {premierePlaylist.track_count || 20} треков
                      </span>
                    </div>
                  </article>
                )}

                {dejavuPlaylist && (
                  <article
                    onClick={() => handleSelectPlaylist(dejavuPlaylist)}
                    className="ym-card flex-1 rounded-2xl p-gutter-md flex items-center gap-gutter-md cursor-pointer"
                  >
                    {dejavuPlaylist.cover_uri ? (
                      <img
                        src={formatCoverUrl(dejavuPlaylist.cover_uri, '200x200')}
                        alt={dejavuPlaylist.title}
                        className="w-14 h-14 rounded-xl object-cover shrink-0 bg-dark-surface-container shadow-sm"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-xl bg-dark-surface-container flex items-center justify-center shrink-0 text-accent">
                        <Sparkles size={24} />
                      </div>
                    )}
                    <div className="flex flex-col min-w-0">
                      <span className="font-label text-label-xs text-muted">Вспомнить</span>
                      <h3 className="font-headline text-title-sm text-white truncate">
                        {dejavuPlaylist.title}
                      </h3>
                      <span className="font-mono text-label-xs text-muted tabular-nums">
                        {dejavuPlaylist.track_count || 30} треков
                      </span>
                    </div>
                  </article>
                )}
              </div>
            </div>

            {extraPersonalPlaylists.length > 0 && (
              <div className="w-full overflow-x-auto no-scrollbar py-1 overscroll-x-contain touch-pan-x">
                <div className="inline-flex items-stretch gap-3 px-0.5">
                  {extraPersonalPlaylists.map((pl) => (
                    <article
                      key={pl.kind}
                      onClick={() => handleSelectPlaylist(pl)}
                      className="ym-card w-36 shrink-0 rounded-2xl p-2.5 flex flex-col gap-2 cursor-pointer"
                    >
                      <div className="relative w-full aspect-square rounded-xl overflow-hidden bg-dark-surface-container">
                        {pl.cover_uri ? (
                          <img
                            src={formatCoverUrl(pl.cover_uri, '300x300')}
                            alt={pl.title}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-accent">
                            <Sparkles size={26} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-white truncate">
                          {pl.title}
                        </div>
                        <div className="font-mono text-[11px] text-muted truncate mt-0.5 tabular-nums">
                          {pl.track_count} треков
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 3. Live Chart Strip */}
          <section className="flex flex-col gap-gutter-md" aria-labelledby="chart-strip-title">
            <div className="flex items-baseline justify-between">
              <h2 id="chart-strip-title" className="font-headline text-headline-md text-white">
                Чарт Топ-100
              </h2>
              <span className="font-label text-label-md text-accent">Топ треки</span>
            </div>

            <div className="flex flex-col">
              {chartTracks.slice(0, 15).map((item, index) => (
                <TrackItemRow
                  key={`${item.track.id}-${index}`}
                  track={item.track}
                  index={index}
                  tracks={allChartTracks}
                  rank={item.position || index + 1}
                  rankShift={item.shift}
                  showAlbum={false}
                  playbackSource="Чарт"
                />
              ))}
            </div>
          </section>

          {/* 4. New Releases Horizontal Shelf */}
          {newReleases.length > 0 && (
            <section className="flex flex-col gap-gutter-md" aria-labelledby="new-releases-title-mobile">
              <div className="flex items-baseline justify-between">
                <h2 id="new-releases-title-mobile" className="font-headline text-headline-md text-white">
                  Новые релизы
                </h2>
                <span className="font-label text-label-sm text-muted">Альбомы и синглы</span>
              </div>
              <div className="w-full overflow-x-auto no-scrollbar py-1 overscroll-x-contain touch-pan-x">
                <div className="inline-flex items-stretch gap-3 px-0.5">
                  {newReleases.slice(0, 16).map((alb) => (
                    <article
                      key={alb.id}
                      onClick={() => {
                        triggerHaptic('tap');
                        openAlbum(alb.id, alb.title);
                      }}
                      className="ym-card w-36 shrink-0 rounded-2xl p-2.5 flex flex-col gap-2 cursor-pointer"
                    >
                      <div className="w-full aspect-square rounded-xl overflow-hidden bg-dark-surface-container">
                        {alb.cover_uri ? (
                          <img
                            src={formatCoverUrl(alb.cover_uri, '300x300')}
                            alt={alb.title}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-muted">
                            <Disc size={28} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-white truncate">
                          {alb.title}
                        </div>
                        <div className="text-[11px] text-dark-on-surface-variant truncate mt-0.5">
                          {alb.artist_name || 'Релиз'}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            </section>
          )}
        </main>
        </div>
      </div>
    );
  }

  // ==========================================
  // DESKTOP VIEW (Responsive Container + Glass Hero + Inline Top-10 Chart)
  // ==========================================
  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* Home-only dimmed ambient scroll orb (soft backdrop when scrolling below Hero) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden flex items-center justify-end pr-[4vw] transition-opacity duration-700"
        style={{ opacity: scrolledPastHero ? 0.28 : 0 }}
      >
        <WaveVisualizerOrb
          onTogglePlay={handleWaveMainToggle}
          isPlaying={isPlaying}
          hideCenterButton={true}
          lowPowerMode={true}
          paused={!isActive || !scrolledPastHero}
          className="w-[min(560px,62vw)] max-w-none translate-x-[12%] -translate-y-[4%]"
        />
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={handleLandingScroll}
        className="relative z-10 h-full overflow-y-auto text-dark-on-surface px-6 lg:px-10 py-6 pb-28 no-scrollbar"
      >
      <div className="ym-page-container">
        {viewMode === 'chart' ? (
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setViewMode('overview')}
                  className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-white spring-press cursor-pointer"
                >
                  <ArrowLeft size={15} />
                  <span>На Главную</span>
                </button>
                <div>
                  <h1 className="font-display text-2xl font-extrabold text-white">Чарт Топ-100</h1>
                  <p className="text-xs text-muted">Самые популярные треки прямо сейчас</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (allChartTracks.length > 0) setQueue(allChartTracks, 0, 'Чарт Топ-100');
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-bold shadow-lg shadow-accent/25 spring-press cursor-pointer"
              >
                <Play size={14} fill="currentColor" />
                <span>Слушать чарт</span>
              </button>
            </div>

            <div className="space-y-0.5">
              {chartTracks.map((item, idx) => (
                <TrackItemRow
                  key={`${item.track.id}-${idx}`}
                  track={item.track}
                  index={idx}
                  tracks={allChartTracks}
                  rank={item.position || idx + 1}
                  rankShift={item.shift}
                  playbackSource="Чарт"
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-9">
            {/* HERO: Моя Волна (Glass Stage + Living Console) */}
            <section className="glass-panel rounded-3xl p-6 lg:p-8 flex flex-col md:flex-row items-center justify-between gap-6 lg:gap-10 relative overflow-hidden">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(circle at 12% 18%, rgba(var(--dynamic-accent-rgb), 0.22) 0%, transparent 58%)',
                }}
              />

              <div className="flex-1 min-w-0 z-10 flex flex-col gap-4 w-full">
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={handleWaveMainToggle}
                    className="w-[52px] h-[52px] rounded-full text-white flex items-center justify-center spring-press cursor-pointer shrink-0 border border-white/25"
                    style={{
                      backgroundColor: 'var(--dynamic-accent)',
                      boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.35), 0 8px 26px rgba(var(--dynamic-accent-rgb), 0.45)',
                    }}
                    aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
                  >
                    {isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} className="ml-0.5" fill="currentColor" />}
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-3">
                      <h1 className="font-display text-2xl lg:text-3xl font-extrabold text-white tracking-tight">
                        Моя Волна
                      </h1>
                      {waveMode && isPlaying && (
                        <span className="glass-chip inline-flex items-center gap-2 text-[11px] font-bold bg-white/10 text-white px-2.5 py-0.5 rounded-full">
                          <span className="eq-bars">
                            <span />
                            <span />
                            <span />
                          </span>
                          <span>В эфире</span>
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-muted mt-0.5">
                      Персональный поток музыки под ваш вкус и настроение
                    </p>
                  </div>
                </div>

                {renderWaveConsole(false)}
              </div>

              {/* Acoustic Fluid Orb + Zen Stage trigger */}
              <div className="w-56 h-56 lg:w-64 lg:h-64 shrink-0 relative flex items-center justify-center z-10 overflow-visible">
                <button
                  type="button"
                  onClick={() => setZenStageOpen(true)}
                  title="Открыть Живое ядро на весь экран"
                  className="glass-btn absolute -top-1 -right-1 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold text-white/85 hover:text-white spring-press cursor-pointer"
                >
                  <Maximize2 size={11} className="text-accent" />
                  <span>Zen</span>
                </button>
                <WaveVisualizerOrb
                  onTogglePlay={handleWaveMainToggle}
                  isPlaying={isPlaying}
                  paused={!isActive}
                />
              </div>
            </section>

            {/* Year Recap Banner */}
            <section
              onClick={() => setYearRecapOpen(true)}
              className="glass-panel rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 cursor-pointer hover:border-accent/60 spring-press"
              style={{
                background:
                  'linear-gradient(135deg, rgba(var(--accent-rgb), 0.22), rgba(124, 58, 237, 0.16) 50%, rgba(20, 24, 35, 0.94))',
              }}
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-accent text-white flex items-center justify-center shrink-0 shadow-lg shadow-accent/30 border border-white/25">
                  <Sparkles size={22} />
                </div>
                <div className="min-w-0">
                  <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-accent">
                    Итоги года 2026
                  </div>
                  <h2 className="font-display text-lg lg:text-xl font-extrabold text-white truncate">
                    Твой музыкальный 2026 год
                  </h2>
                  <p className="text-xs text-white/70 mt-0.5 truncate">
                    {yearRecapPlaylist
                      ? `Главные треки, любимые артисты, плейлист «${yearRecapPlaylist.title}» и постер`
                      : 'Топ треков, любимые артисты, ритм года и постер PNG'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                {yearRecapPlaylist && (
                  <button
                    type="button"
                    onClick={(e) => handleQuickPlayPlaylist(e, yearRecapPlaylist)}
                    className="glass-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-white spring-press cursor-pointer"
                  >
                    <Play size={14} fill="currentColor" />
                    <span>{yearRecapPlaylist.title}</span>
                  </button>
                )}
                <span className="px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-bold shadow-md shadow-accent/25 border border-white/20">
                  Смотреть итоги
                </span>
              </div>
            </section>

            {/* Local Weekly Listening Stats & Monthly Top Artists */}
            <WeeklyStatsCard />
            <MonthlyTopArtists variant="compact" />

            {/* Personal Playlists Adaptive Grid */}
            {personalPlaylists.length > 0 && (
              <section>
                <h2 className="font-headline text-xl font-bold text-white mb-4">
                  Собрано для вас
                </h2>
                <div className="ym-grid-cards">
                  {personalPlaylists.map((pl) => (
                    <div
                      key={pl.kind}
                      onClick={() => handleSelectPlaylist(pl)}
                      className="ym-card p-3.5 rounded-2xl cursor-pointer group"
                    >
                      <div className="w-full aspect-square rounded-xl overflow-hidden bg-dark-surface-container mb-3 relative">
                        {pl.cover_uri ? (
                          <img
                            src={formatCoverUrl(pl.cover_uri, '400x400')}
                            alt={pl.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-accent">
                            <Sparkles size={32} />
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={(e) => handleQuickPlayPlaylist(e, pl)}
                          aria-label={`Слушать ${pl.title}`}
                          className="absolute right-2.5 bottom-2.5 w-10 h-10 rounded-full bg-accent text-white flex items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 spring-press cursor-pointer"
                        >
                          <Play size={16} fill="currentColor" className="ml-0.5" />
                        </button>
                      </div>
                      <h3 className="font-headline text-[15px] font-bold text-white truncate">
                        {pl.title}
                      </h3>
                      <p className="font-mono text-[11.5px] text-muted mt-0.5 tabular-nums">
                        {pl.track_count} треков
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Chart Top-10 Inline Preview (Responsive 1 or 2 Columns) */}
            {chartTracks.length > 0 && (
              <section>
                <div className="flex items-center justify-between gap-4 mb-4">
                  <div>
                    <h2 className="font-headline text-xl font-bold text-white">Чарт сейчас</h2>
                    <p className="text-xs text-muted mt-0.5">Самые прослушиваемые треки дня</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewMode('chart')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-white spring-press cursor-pointer"
                  >
                    <span>Весь Топ-100</span>
                    <ChevronRight size={14} />
                  </button>
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-6 gap-y-1">
                  {chartTracks.slice(0, 10).map((item, idx) => (
                    <TrackItemRow
                      key={`${item.track.id}-${idx}`}
                      track={item.track}
                      index={idx}
                      tracks={allChartTracks}
                      rank={item.position || idx + 1}
                      rankShift={item.shift}
                      showAlbum={false}
                      compact={true}
                      playbackSource="Чарт"
                    />
                  ))}
                </div>
              </section>
            )}

            {/* New Releases Adaptive Grid */}
            {newReleases.length > 0 && (
              <section>
                <div className="flex items-baseline justify-between mb-4">
                  <h2 className="font-headline text-xl font-bold text-white">
                    Новые релизы
                  </h2>
                  <span className="font-label text-xs text-muted">Свежие альбомы и синглы</span>
                </div>
                <div className="ym-grid-cards">
                  {newReleases.slice(0, 12).map((alb) => (
                    <div
                      key={alb.id}
                      onClick={() => openAlbum(alb.id, alb.title)}
                      className="ym-card p-3.5 rounded-2xl cursor-pointer group"
                    >
                      <div className="w-full aspect-square rounded-xl overflow-hidden bg-dark-surface-container mb-3 relative">
                        {alb.cover_uri ? (
                          <img
                            src={formatCoverUrl(alb.cover_uri, '400x400')}
                            alt={alb.title}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-muted">
                            <Disc size={32} />
                          </div>
                        )}
                      </div>
                      <h3 className="font-headline text-[15px] font-bold text-white truncate">
                        {alb.title}
                      </h3>
                      <div className="text-xs text-muted truncate mt-0.5">
                        {alb.artist_name ? (
                          <ArtistLinks
                            artists={alb.artist_name}
                            artistIds={alb.artist_id ? [alb.artist_id] : undefined}
                          />
                        ) : (
                          <span>Релиз</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
export default LandingPage;
