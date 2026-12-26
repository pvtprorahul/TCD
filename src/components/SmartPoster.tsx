import { Film } from 'lucide-react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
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
export const SmartPoster = memo(function SmartPoster({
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
  const [failed, setFailed] = useState(!src);
  const triedRef = useRef(false);
  const reqTokenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reqTokenRef.current += 1;
    };
  }, []);

  const tryLiveFallback = useCallback(
    async (currentSrc: string) => {
      if (triedRef.current) {
        if (mountedRef.current) setFailed(true);
        return;
      }
      triedRef.current = true;
      const token = ++reqTokenRef.current;
      try {
        const hit = await fetchFallbackPoster({ title, year, imdbId, tmdbId, category });
        if (!mountedRef.current || reqTokenRef.current !== token) return;
        const nextUrl = variant === 'backdrop' ? hit.backdropUrl || hit.posterUrl : hit.posterUrl;
        if (nextUrl && nextUrl !== currentSrc) {
          setResolvedSrc(nextUrl);
          setFailed(false);
        } else {
          setFailed(true);
        }
      } catch {
        if (mountedRef.current && reqTokenRef.current === token) {
          setFailed(true);
        }
      }
    },
    [title, year, imdbId, tmdbId, category, variant],
  );

  useEffect(() => {
    reqTokenRef.current += 1;
    triedRef.current = false;
    setResolvedSrc(src || '');
    setFailed(!src);
    if (!src) {
      void tryLiveFallback('');
    }
  }, [src, title, tryLiveFallback]);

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
        void tryLiveFallback(resolvedSrc);
      }}
      className={className}
    />
  );
});
