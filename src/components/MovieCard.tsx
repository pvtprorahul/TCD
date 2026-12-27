import { Clock, Play, Star } from 'lucide-react';
import { memo } from 'react';
import { resolveMovieTier } from '../contexts/SubscriptionContext';
import { CROP_ZOOM_POSTERS } from '../lib/constants';
import type { MovieRecord } from '../lib/types';
import { SmartPoster } from './SmartPoster';

interface MovieCardProps {
  movie: MovieRecord;
  onSelect: (movie: MovieRecord) => void;
  index?: number;
}

export const MovieCard = memo(function MovieCard({ movie, onSelect, index = 0 }: MovieCardProps) {
  const needsCropZoom = CROP_ZOOM_POSTERS.has(movie.posterUrl);
  const tier = resolveMovieTier(movie);
  const delayMs = Math.min(index, 8) * 35;

  return (
    <button
      type="button"
      data-movie-card="true"
      data-spark="normal"
      onClick={() => onSelect(movie)}
      style={{ animationDelay: `${delayMs}ms` }}
      className="tcd-fade-up tcd-card-pop group flex w-full min-w-0 flex-col text-left transition-transform duration-200 ease-out hover:-translate-y-1 focus:outline-none"
      aria-label={`Open ${movie.title} (${movie.releaseYear})`}
    >
      {/* 3:4 Portrait Poster */}
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-[#0a0a0b] ring-1 ring-white/[0.08] transition-[box-shadow,border-color] duration-200 group-hover:ring-[#C81D1A] group-hover:shadow-[0_14px_34px_-10px_rgba(200,29,26,0.42)]">
        <SmartPoster
          src={movie.posterUrl}
          alt={`${movie.title} (${movie.releaseYear}) ${movie.quality} poster`}
          title={movie.title}
          year={movie.releaseYear}
          imdbId={movie.imdbId}
          tmdbId={movie.tmdbId}
          category={movie.category}
          variant="poster"
          loading="lazy"
          className={`h-full w-full object-cover object-center ${
            needsCropZoom ? 'tcd-poster-img-crop' : 'tcd-poster-img'
          }`}
        />

        {/* Soft bottom vignette for clean depth */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-[#000000]/85 via-[#000000]/30 to-transparent opacity-85 transition-opacity duration-200 group-hover:opacity-100"
        />

        {/* Hover play ring with sharp crimson pulse */}
        <div className="absolute inset-0 flex items-center justify-center bg-[#000000]/50 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
          <span className="tcd-play-pulse flex h-12 w-12 scale-90 items-center justify-center rounded-full border-2 border-[#C81D1A] bg-[#000000]/90 text-white transition-transform duration-200 group-hover:scale-100 sm:h-13 sm:w-13">
            <Play className="ml-0.5 h-4 w-4 fill-[#C81D1A] text-[#C81D1A] sm:h-5 sm:w-5" />
          </span>
        </div>

        {/* Quiet corner rating for quick mobile scanning */}
        <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded bg-[#000000]/92 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white ring-1 ring-[#6B0B0A]/65 sm:text-[11px]">
          <Star className="h-2.5 w-2.5 fill-[#C81D1A] text-[#C81D1A] sm:h-3 sm:w-3" />
          {movie.rating.toFixed(1)}
        </span>
      </div>

      {/* Row 1: Condensed Italic Title + Crimson Release Year */}
      <div className="mt-2.5 flex items-baseline justify-between gap-1.5 sm:mt-3 sm:gap-2">
        <h3 className="min-w-0 truncate font-display text-[17px] font-extrabold uppercase tracking-[0.02em] text-white transition-colors group-hover:text-[#C81D1A] sm:text-[19px]">
          {movie.title}
        </h3>
        <span className="shrink-0 text-[11px] font-bold tabular-nums text-[#C81D1A] sm:text-xs">
          {movie.releaseYear}
        </span>
      </div>

      {/* Row 2: Unboxed typographic metadata */}
      <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[10px] text-[#a1a1aa] sm:mt-1 sm:gap-2 sm:text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-bold text-white/90">{movie.quality}</span>
          <span aria-hidden="true" className="text-[#6B0B0A]">
            ·
          </span>
          <span className="truncate font-medium text-[#a1a1aa]">
            {movie.language === 'BOTH' ? 'EN / HI' : movie.language}
          </span>
          {tier === 'exclusive_999' && (
            <>
              <span aria-hidden="true" className="text-[#6B0B0A]">
                ·
              </span>
              <span className="shrink-0 font-bold text-[#C81D1A]">₹999</span>
            </>
          )}
          {tier === 'premium' && (
            <>
              <span aria-hidden="true" className="text-[#6B0B0A]">
                ·
              </span>
              <span className="shrink-0 font-bold text-white">Pro</span>
            </>
          )}
        </div>
        <span className="hidden shrink-0 items-center gap-1 tabular-nums sm:inline-flex">
          <Clock className="h-3 w-3 text-[#C81D1A]" />
          {movie.duration}
        </span>
      </div>
    </button>
  );
});
