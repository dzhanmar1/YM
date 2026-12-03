import React from 'react';
import * as api from '../api';
import { useNavigationStore } from '../store/navigationStore';

interface ArtistLinksProps {
  artists: string[] | string;
  artistIds?: string[];
  className?: string;
  linkClassName?: string;
  stopPropagation?: boolean;
  onNavigate?: () => void;
}

export const ArtistLinks = React.memo(function ArtistLinks({
  artists,
  artistIds,
  className = '',
  linkClassName = '',
  stopPropagation = true,
  onNavigate,
}: ArtistLinksProps) {
  const openArtist = useNavigationStore((s) => s.openArtist);
  const openSearch = useNavigationStore((s) => s.openSearch);

  const list = Array.isArray(artists)
    ? artists.filter(Boolean)
    : artists
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  if (list.length === 0) {
    return <span className={className}>Исполнитель</span>;
  }

  const handleClick = async (e: React.MouseEvent, name: string, index: number) => {
    if (stopPropagation) {
      e.stopPropagation();
    }
    onNavigate?.();

    const directId = artistIds?.[index]?.trim();
    if (directId) {
      openArtist(directId, name);
      return;
    }

    try {
      const results = await api.searchMusic(name);
      const exact =
        results.artists.find((a) => a.name.toLowerCase() === name.toLowerCase()) ||
        results.artists[0];
      if (exact?.id) {
        openArtist(exact.id, exact.name);
        return;
      }
    } catch {}

    openSearch(name);
  };

  return (
    <span className={className}>
      {list.map((name, idx) => (
        <React.Fragment key={`${name}-${idx}`}>
          {idx > 0 && <span className="opacity-60">, </span>}
          <button
            type="button"
            onClick={(e) => handleClick(e, name, idx)}
            className={`inline text-left hover:text-dark-on-surface hover:underline decoration-dark-outline transition-colors cursor-pointer ${linkClassName}`}
          >
            {name}
          </button>
        </React.Fragment>
      ))}
    </span>
  );
});
