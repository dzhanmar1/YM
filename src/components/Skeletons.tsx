import React from 'react';

interface SkeletonBlockProps {
  className?: string;
}

export function SkeletonBlock({ className = '' }: SkeletonBlockProps) {
  return <div aria-hidden="true" className={`ym-skeleton ${className}`} />;
}

interface TrackListSkeletonProps {
  count?: number;
  compact?: boolean;
  showAlbum?: boolean;
  className?: string;
}

export function TrackListSkeleton({
  count = 8,
  compact = false,
  showAlbum = true,
  className = '',
}: TrackListSkeletonProps) {
  return (
    <div aria-busy="true" aria-label="Загрузка треков" className={`space-y-1 ${className}`}>
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className={`flex items-center gap-3 rounded-xl px-2.5 ${
            compact ? 'py-1.5' : 'py-2'
          } bg-white/[0.02] border border-white/[0.03]`}
        >
          <SkeletonBlock className="w-5 h-3.5 rounded shrink-0 hidden sm:block" />
          <SkeletonBlock
            className={`${compact ? 'w-9 h-9' : 'w-10 h-10'} rounded-lg shrink-0`}
          />
          <div className="flex-1 min-w-0 space-y-1.5">
            <SkeletonBlock
              className="h-3.5 rounded-md"
              /* subtle varied widths for organic feel */
            />
            <div className="flex items-center gap-2">
              <SkeletonBlock className={`h-2.5 rounded-md ${idx % 3 === 0 ? 'w-2/5' : idx % 3 === 1 ? 'w-1/3' : 'w-1/2'}`} />
            </div>
          </div>
          {showAlbum && (
            <SkeletonBlock className="hidden md:block w-32 h-3 rounded-md shrink-0" />
          )}
          <SkeletonBlock className="w-10 h-3 rounded-md shrink-0" />
        </div>
      ))}
    </div>
  );
}

interface CardsGridSkeletonProps {
  count?: number;
  variant?: 'default' | 'sm' | 'artist';
  className?: string;
}

export function CardsGridSkeleton({
  count = 6,
  variant = 'default',
  className = '',
}: CardsGridSkeletonProps) {
  const gridClass =
    variant === 'sm' || variant === 'artist' ? 'ym-grid-cards-sm' : 'ym-grid-cards';

  return (
    <div aria-busy="true" aria-label="Загрузка карточек" className={`${gridClass} ${className}`}>
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className={`rounded-2xl p-2.5 md:p-3 bg-white/[0.03] border border-white/[0.06] ${
            variant === 'artist' ? 'flex flex-col items-center text-center' : ''
          }`}
        >
          {variant === 'artist' ? (
            <>
              <SkeletonBlock className="w-20 h-20 rounded-full mb-2.5" />
              <SkeletonBlock className="h-3.5 w-3/4 rounded-md mb-1.5" />
              <SkeletonBlock className="h-2.5 w-1/2 rounded-md" />
            </>
          ) : (
            <>
              <SkeletonBlock className="w-full aspect-square rounded-xl mb-2.5" />
              <SkeletonBlock className="h-3.5 w-4/5 rounded-md mb-1.5" />
              <SkeletonBlock className="h-2.5 w-1/2 rounded-md" />
            </>
          )}
        </div>
      ))}
    </div>
  );
}

interface ArtistPageSkeletonProps {
  withHero?: boolean;
}

export function ArtistPageSkeleton({ withHero = false }: ArtistPageSkeletonProps) {
  return (
    <div aria-busy="true" aria-label="Загрузка профиля артиста" className="space-y-8">
      {withHero && (
        <div className="rounded-3xl glass-surface p-5 md:p-7">
          <div className="flex flex-col md:flex-row md:items-end gap-5">
            <SkeletonBlock className="w-32 h-32 md:w-44 md:h-44 rounded-full shrink-0 mx-auto md:mx-0" />
            <div className="flex-1 space-y-3 flex flex-col items-center md:items-start">
              <SkeletonBlock className="h-8 md:h-10 w-56 md:w-72 rounded-xl" />
              <div className="flex gap-3">
                <SkeletonBlock className="h-3.5 w-32 rounded-md" />
                <SkeletonBlock className="h-3.5 w-24 rounded-md" />
              </div>
              <div className="flex gap-3 pt-2">
                <SkeletonBlock className="h-10 w-44 rounded-xl" />
                <SkeletonBlock className="h-10 w-36 rounded-xl" />
              </div>
            </div>
          </div>
        </div>
      )}

      <section className="space-y-3">
        <SkeletonBlock className="h-5 w-44 rounded-lg" />
        <TrackListSkeleton count={5} />
      </section>

      <section className="space-y-3">
        <SkeletonBlock className="h-5 w-32 rounded-lg" />
        <CardsGridSkeleton count={6} />
      </section>
    </div>
  );
}

interface AlbumPlaylistSkeletonProps {
  withHero?: boolean;
  trackCount?: number;
}

export function AlbumPlaylistSkeleton({
  withHero = false,
  trackCount = 8,
}: AlbumPlaylistSkeletonProps) {
  return (
    <div aria-busy="true" aria-label="Загрузка треклиста" className="space-y-6">
      {withHero && (
        <div className="rounded-3xl glass-surface p-5 md:p-7">
          <div className="flex flex-col md:flex-row md:items-end gap-5">
            <SkeletonBlock className="w-36 h-36 md:w-44 md:h-44 rounded-2xl shrink-0 mx-auto md:mx-0" />
            <div className="flex-1 space-y-3 flex flex-col items-center md:items-start">
              <SkeletonBlock className="h-8 md:h-10 w-56 md:w-80 rounded-xl" />
              <div className="flex gap-2.5">
                <SkeletonBlock className="h-3.5 w-28 rounded-md" />
                <SkeletonBlock className="h-3.5 w-20 rounded-md" />
              </div>
              <div className="flex gap-3 pt-2">
                <SkeletonBlock className="h-10 w-32 rounded-xl" />
                <SkeletonBlock className="h-10 w-32 rounded-xl" />
              </div>
            </div>
          </div>
        </div>
      )}

      <TrackListSkeleton count={trackCount} showAlbum={false} />
    </div>
  );
}

export function SearchResultsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Поиск музыки" className="space-y-7">
      <div className="flex flex-wrap gap-2">
        <SkeletonBlock className="h-8 w-16 rounded-xl" />
        <SkeletonBlock className="h-8 w-24 rounded-xl" />
        <SkeletonBlock className="h-8 w-24 rounded-xl" />
        <SkeletonBlock className="h-8 w-24 rounded-xl" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 items-start">
        <div className="hidden lg:block space-y-3">
          <SkeletonBlock className="h-5 w-36 rounded-lg" />
          <div className="rounded-2xl p-5 bg-white/[0.03] border border-white/[0.06] space-y-3">
            <SkeletonBlock className="w-24 h-24 rounded-full" />
            <SkeletonBlock className="h-6 w-40 rounded-lg" />
            <SkeletonBlock className="h-3 w-24 rounded-md" />
          </div>
        </div>

        <div className="space-y-3">
          <SkeletonBlock className="h-5 w-24 rounded-lg" />
          <TrackListSkeleton count={5} compact showAlbum={false} />
        </div>
      </div>

      <section className="space-y-3">
        <SkeletonBlock className="h-5 w-32 rounded-lg" />
        <CardsGridSkeleton count={6} variant="artist" />
      </section>
    </div>
  );
}

export function LandingSkeleton() {
  return (
    <div aria-busy="true" aria-label="Загрузка главной страницы" className="space-y-8">
      <div className="rounded-3xl glass-surface p-6 md:p-8 space-y-4">
        <SkeletonBlock className="h-7 w-48 rounded-xl" />
        <SkeletonBlock className="h-4 w-72 max-w-full rounded-md" />
        <div className="flex flex-wrap gap-2 pt-2">
          <SkeletonBlock className="h-9 w-28 rounded-full" />
          <SkeletonBlock className="h-9 w-28 rounded-full" />
          <SkeletonBlock className="h-9 w-28 rounded-full" />
        </div>
      </div>

      <section className="space-y-3">
        <SkeletonBlock className="h-5 w-44 rounded-lg" />
        <CardsGridSkeleton count={6} />
      </section>

      <section className="space-y-3">
        <SkeletonBlock className="h-5 w-36 rounded-lg" />
        <TrackListSkeleton count={6} />
      </section>
    </div>
  );
}
