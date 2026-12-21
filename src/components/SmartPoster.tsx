import { Film } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchFallbackPoster } from '../lib/metadata';
import type { MediaCategory } from '../lib/types';

interface SmartPosterProps {
  src?: string;
  alt: string;
  title: string;
  year?: number;
  imdbId?: string;
  tmdbId?: string;
  category?: MediaCategory;
  variant?: 'poster' | 'backdrop';
  loading?: 'lazy' | 'eager';
  className?: string;
}

/**
 * Resilient movie artwork image with automatic one-shot IMDb/TMDb live fallback
 * when a stored URL is missing or fails to load.
 */
export function SmartPoster({
  src,
  alt,
  title,
  year,
  imdbId,
  tmdbId,
  category,
  variant = 'poster',
  loading = 'lazy',
  className = '',
}: SmartPosterProps) {
  const [resolvedSrc, setResolvedSrc] = useState<string>(src || '');
  const [triedFallback, setTriedFallback] = useState(false);
  const [failed, setFailed] = useState(!src);

  useEffect(() => {
    setResolvedSrc(src || '');
    setTriedFallback(false);
    setFailed(!src);
  }, [src, title]);

  const tryLiveFallback = async () => {
    if (triedFallback) {
      setFailed(true);
      return;
    }
    setTriedFallback(true);
    const hit = await fetchFallbackPoster({ title, year, imdbId, tmdbId, category });
    const nextUrl = variant === 'backdrop' ? hit.backdropUrl || hit.posterUrl : hit.posterUrl;
    if (nextUrl && nextUrl !== resolvedSrc) {
      setResolvedSrc(nextUrl);
      setFailed(false);
    } else {
      setFailed(true);
    }
  };

  useEffect(() => {
    if (!src && !triedFallback) {
      void tryLiveFallback();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, title]);

  if (failed || !resolvedSrc) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#140808] to-[#0e1013] p-4 text-center">
        <Film className="mb-2 h-8 w-8 text-[#C81D1A]/70" />
        <span className="line-clamp-2 font-display text-sm font-semibold text-white/90">
          {title}
        </span>
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        void tryLiveFallback();
      }}
      className={className}
    />
  );
}
