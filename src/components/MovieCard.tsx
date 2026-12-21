import { Clock, Play, Star } from 'lucide-react';
import { resolveMovieTier } from '../contexts/SubscriptionContext';
import { CROP_ZOOM_POSTERS } from '../lib/constants';
import type { MovieRecord } from '../lib/types';
import { SmartPoster } from './SmartPoster';

interface MovieCardProps {
  movie: MovieRecord;
  onSelect: (movie: MovieRecord) => void;
  index?: number;
}

export function MovieCard({ movie, onSelect, index = 0 }: MovieCardProps) {
  const needsCropZoom = CROP_ZOOM_POSTERS.has(movie.posterUrl);
  const tier = resolveMovieTier(movie);
  const delayMs = Math.min(index, 10) * 40;

  return (
    <button
      type="button"
      onClick={() => onSelect(movie)}
      style={{ animationDelay: `${delayMs}ms` }}
      className="tcd-fade-up group flex w-full min-w-0 flex-col text-left transition-transform duration-200 ease-out hover:-translate-y-1 focus:outline-none"
      aria-label={`Open ${movie.title} (${movie.releaseYear})`}
    >
      {/* 3:4 Portrait Poster */}
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-[#141619] ring-1 ring-white/[0.06] transition-shadow duration-300 group-hover:ring-[#c8f31d]/60 group-hover:shadow-[0_14px_34px_-12px_rgba(200,243,29,0.22)]">
        <SmartPoster
          src={movie.posterUrl}
          alt={movie.title}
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
          className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-[#0b0c0e]/75 via-[#0b0c0e]/20 to-transparent opacity-80 transition-opacity duration-200 group-hover:opacity-100"
        />

        {/* Hover play ring (compositor-only opacity + scale) */}
        <div className="absolute inset-0 flex items-center justify-center bg-[#0b0c0e]/45 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
          <span className="flex h-11 w-11 scale-90 items-center justify-center rounded-full border-2 border-[#c8f31d] bg-[#0b0c0e]/80 text-white transition-transform duration-200 group-hover:scale-100 sm:h-12 sm:w-12">
            <Play className="ml-0.5 h-4 w-4 fill-[#c8f31d] text-[#c8f31d] sm:h-5 sm:w-5" />
          </span>
        </div>

        {/* Quiet corner rating for quick mobile scanning */}
        <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded bg-[#0b0c0e]/80 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white backdrop-blur-sm sm:text-[11px]">
          <Star className="h-2.5 w-2.5 fill-[#c8f31d] text-[#c8f31d] sm:h-3 sm:w-3" />
          {movie.rating.toFixed(1)}
        </span>
      </div>

      {/* Row 1: Title + Lime Release Year */}
      <div className="mt-2.5 flex items-baseline justify-between gap-1.5 sm:mt-3 sm:gap-2">
        <h3 className="min-w-0 truncate font-display text-[13px] font-semibold text-white transition-colors group-hover:text-[#c8f31d] sm:text-[15px]">
          {movie.title}
        </h3>
        <span className="shrink-0 text-[11px] font-bold tabular-nums text-[#c8f31d] sm:text-xs">
          {movie.releaseYear}
        </span>
      </div>

      {/* Row 2: Unboxed typographic metadata */}
      <div className="mt-1 flex items-center justify-between gap-1.5 text-[10px] text-[#9ca3af] sm:mt-1.5 sm:gap-2 sm:text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-semibold text-white/85">{movie.quality}</span>
          <span aria-hidden="true" className="text-white/30">
            ·
          </span>
          <span className="truncate font-medium text-[#9ca3af]">
            {movie.language === 'BOTH' ? 'EN / HI' : movie.language}
          </span>
          {tier === 'exclusive_999' && (
            <>
              <span aria-hidden="true" className="text-white/30">
                ·
              </span>
              <span className="shrink-0 font-bold text-[#c8f31d]">₹999</span>
            </>
          )}
          {tier === 'premium' && (
            <>
              <span aria-hidden="true" className="text-white/30">
                ·
              </span>
              <span className="shrink-0 font-bold text-[#e5e7eb]">Pro</span>
            </>
          )}
        </div>
        <span className="hidden shrink-0 items-center gap-1 tabular-nums sm:inline-flex">
          <Clock className="h-3 w-3 text-[#c8f31d]" />
          {movie.duration}
        </span>
      </div>
    </button>
  );
}
