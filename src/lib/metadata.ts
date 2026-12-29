import type { User } from 'firebase/auth';
import { ApiError, parseJsonResponse, readJsonOrThrow } from './http';
import type { MediaCategory } from './types';

export interface MetadataStatus {
  configured: boolean;
  tmdbConfigured: boolean;
  omdbConfigured: boolean;
}

export interface MetadataSearchResult {
  provider: 'tmdb' | 'omdb';
  id: string;
  imdbId?: string;
  tmdbId?: string;
  mediaType: 'movie' | 'tv';
  title: string;
  year: string;
  posterUrl: string | null;
  rating?: number | null;
  overview?: string;
}

export interface MetadataDetails {
  provider: 'tmdb' | 'omdb';
  title: string;
  synopsis: string;
  category: MediaCategory;
  releaseYear: string;
  duration: string;
  rating: string;
  genresText: string;
  cast: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  trailerUrl: string | null;
  watchTrailerUrl?: string | null;
  releaseDate?: string | null;
  imdbId: string;
  tmdbId: string;
}

const posterCache = new Map<string, { posterUrl: string | null; backdropUrl: string | null }>();
const posterInFlight = new Map<string, Promise<{ posterUrl: string | null; backdropUrl: string | null }>>();

async function getAuthHeaders(user: User): Promise<Record<string, string>> {
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

export async function fetchMetadataStatus(user: User): Promise<MetadataStatus> {
  const headers = await getAuthHeaders(user);
  const res = await fetch('/api/metadata/status', { headers });
  return readJsonOrThrow<MetadataStatus>(res, 'Unable to check movie database status.');
}

export async function searchMovieMetadata(
  user: User,
  query: string,
): Promise<{ results: MetadataSearchResult[]; status: MetadataStatus }> {
  const headers = await getAuthHeaders(user);
  const res = await fetch(`/api/metadata/search?q=${encodeURIComponent(query.trim())}`, { headers });
  const parsed = await parseJsonResponse<{
    error?: string;
    results?: MetadataSearchResult[];
    status?: MetadataStatus;
  }>(res, 'Movie lookup failed.');
  const data = parsed.data ?? {};
  if (!res.ok || !parsed.isJson) {
    throw new ApiError(parsed.errorMessage || 'Movie lookup failed.', res.status, parsed.isJson);
  }
  return {
    results: data.results ?? [],
    status: data.status ?? { configured: false, tmdbConfigured: false, omdbConfigured: false },
  };
}

export async function fetchMovieMetadataDetails(
  user: User,
  item: MetadataSearchResult,
): Promise<MetadataDetails> {
  const headers = await getAuthHeaders(user);
  const params = new URLSearchParams({
    provider: item.provider,
    id: item.id,
    mediaType: item.mediaType,
  });
  const res = await fetch(`/api/metadata/details?${params.toString()}`, { headers });
  return readJsonOrThrow<MetadataDetails>(res, 'Unable to load movie details.');
}

/**
 * Lightweight cached live poster fallback for viewer cards, hero banners, and detail views.
 * Never throws; returns nulls when unconfigured or not found.
 */
export async function fetchFallbackPoster(input: {
  title: string;
  year?: number;
  imdbId?: string;
  tmdbId?: string;
  category?: MediaCategory;
}): Promise<{ posterUrl: string | null; backdropUrl: string | null }> {
  const key = `${input.imdbId || ''}|${input.tmdbId || ''}|${input.title.toLowerCase()}|${input.year || ''}`;
  const cached = posterCache.get(key);
  if (cached) return cached;

  const existing = posterInFlight.get(key);
  if (existing) return existing;

  const mediaType = input.category === 'tv_show' || input.category === 'web_series' ? 'tv' : 'movie';
  const params = new URLSearchParams();
  if (input.title) params.set('title', input.title.slice(0, 100));
  if (input.year) params.set('year', String(input.year));
  if (input.imdbId) params.set('imdbId', input.imdbId);
  if (input.tmdbId) params.set('tmdbId', input.tmdbId);
  params.set('mediaType', mediaType);

  const req = fetch(`/api/metadata/poster?${params.toString()}`)
    .then(async (res) => {
      if (!res.ok) return { posterUrl: null, backdropUrl: null };
      const parsed = await parseJsonResponse<{
        posterUrl?: string | null;
        backdropUrl?: string | null;
      }>(res);
      const data = parsed.data;
      return {
        posterUrl: typeof data?.posterUrl === 'string' ? data.posterUrl : null,
        backdropUrl: typeof data?.backdropUrl === 'string' ? data.backdropUrl : null,
      };
    })
    .catch(() => ({ posterUrl: null, backdropUrl: null }))
    .then((result) => {
      if (posterCache.size >= 300) {
        const firstKey = posterCache.keys().next().value;
        if (firstKey) posterCache.delete(firstKey);
      }
      posterCache.set(key, result);
      posterInFlight.delete(key);
      return result;
    });

  posterInFlight.set(key, req);
  return req;
}
