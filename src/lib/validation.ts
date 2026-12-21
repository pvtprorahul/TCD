import { isValidAssetUrl, normalizeEmbedInput } from './embed';
import type { EmbedProvider, MovieFormInput } from './types';

export interface ValidatedMoviePayload {
  title: string;
  synopsis: string;
  category: MovieFormInput['category'];
  isPremium: boolean;
  accessTier: MovieFormInput['accessTier'];
  isFeatured: boolean;
  isPublished: boolean;
  language: MovieFormInput['language'];
  genres: string[];
  releaseYear: number;
  duration: string;
  rating: number;
  quality: MovieFormInput['quality'];
  posterUrl: string;
  backdropUrl?: string;
  embedUrl: string;
  embedProvider: EmbedProvider;
  mediaSource: EmbedProvider;
  videoUrl?: string;
  trailerUrl?: string;
  videoFileId?: string;
  trailerFileId?: string;
  posterFileId?: string;
  videoSizeBytes?: number;
  videoMimeType?: string;
  cast?: string;
  imdbId?: string;
  tmdbId?: string;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const IMDB_ID_RE = /^tt[0-9]{5,12}$/;
const TMDB_ID_RE = /^[0-9]{1,12}$/;

/**
 * Mirrors firebase-blueprint.json and firestore.rules constraints verbatim
 * so every outgoing write is guaranteed valid before hitting Firestore.
 */
export function validateMovieForm(
  form: MovieFormInput,
): { ok: true; payload: ValidatedMoviePayload } | { ok: false; error: string } {
  const title = form.title.trim();
  if (title.length < 1 || title.length > 120) {
    return { ok: false, error: 'Title must be between 1 and 120 characters.' };
  }

  const synopsis = form.synopsis.trim();
  if (synopsis.length < 1 || synopsis.length > 1200) {
    return { ok: false, error: 'Synopsis must be between 1 and 1200 characters.' };
  }

  const genres = form.genresText
    .split(',')
    .map((g) => g.trim())
    .filter((g) => g.length > 0 && g.length <= 32)
    .slice(0, 5);

  if (genres.length === 0) {
    return { ok: false, error: 'Enter at least one genre (e.g., Action, Drama).' };
  }

  const releaseYear = Number.parseInt(form.releaseYear.trim(), 10);
  if (!Number.isInteger(releaseYear) || releaseYear < 1900 || releaseYear > 2035) {
    return { ok: false, error: 'Release year must be between 1900 and 2035.' };
  }

  const duration = form.duration.trim();
  if (duration.length < 1 || duration.length > 32) {
    return { ok: false, error: 'Duration must be between 1 and 32 characters (e.g., 132 min).' };
  }

  const rating = Number.parseFloat(form.rating.trim());
  if (!Number.isFinite(rating) || rating < 0 || rating > 10) {
    return { ok: false, error: 'Rating must be a number between 0 and 10.' };
  }

  const posterUrl = form.posterUrl.trim();
  if (!isValidAssetUrl(posterUrl)) {
    return {
      ok: false,
      error: 'Upload a poster image or enter a valid HTTPS poster URL.',
    };
  }

  const backdropTrimmed = form.backdropUrl.trim();
  if (backdropTrimmed && !isValidAssetUrl(backdropTrimmed)) {
    return { ok: false, error: 'Backdrop URL must start with https:// or be left blank.' };
  }

  const rawPrimaryVideo =
    form.sourceMode === 'upload' ? form.uploadedVideoUrl.trim() : form.rawEmbedInput.trim();

  if (!rawPrimaryVideo) {
    return {
      ok: false,
      error:
        form.sourceMode === 'upload'
          ? 'Please paste a valid HTTPS Cloudflare R2 video URL (e.g., https://pub-xxxxxxxx.r2.dev/movie.mp4).'
          : 'Enter a valid HTTPS YouTube link, Google Drive link, or iframe embed URL.',
    };
  }

  const normalized = normalizeEmbedInput(rawPrimaryVideo);
  if (!normalized) {
    return {
      ok: false,
      error:
        form.sourceMode === 'upload'
          ? 'Video URL must start with https:// (e.g., https://pub-xxxxxxxx.r2.dev/movie.mp4).'
          : 'Enter a valid HTTPS YouTube link, Google Drive link, or iframe embed URL.',
    };
  }

  let trailerUrl: string | undefined;
  const trailerRaw = form.trailerInput.trim();
  if (trailerRaw) {
    const normalizedTrailer = normalizeEmbedInput(trailerRaw);
    if (!normalizedTrailer) {
      return {
        ok: false,
        error: 'Trailer must be a valid uploaded video clip or HTTPS YouTube / Drive link.',
      };
    }
    trailerUrl = normalizedTrailer.embedUrl;
  }

  const castTrimmed = form.cast.trim();
  if (castTrimmed.length > 240) {
    return { ok: false, error: 'Cast list must be 240 characters or fewer.' };
  }

  const accessTier = form.accessTier || (form.isPremium ? 'premium' : 'free');
  const payload: ValidatedMoviePayload = {
    title,
    synopsis,
    category: form.category,
    isPremium: accessTier !== 'free',
    accessTier,
    isFeatured: Boolean(form.isFeatured),
    isPublished: Boolean(form.isPublished),
    language: form.language,
    genres,
    releaseYear,
    duration,
    rating: Math.round(rating * 10) / 10,
    quality: form.quality,
    posterUrl,
    embedUrl: normalized.embedUrl,
    embedProvider: normalized.provider,
    mediaSource: normalized.provider,
  };

  if (normalized.provider === 'upload') {
    payload.videoUrl = normalized.embedUrl;
  }
  if (backdropTrimmed) {
    payload.backdropUrl = backdropTrimmed;
  }
  if (trailerUrl) {
    payload.trailerUrl = trailerUrl;
  }
  if (form.videoFileId && VALID_ID_RE.test(form.videoFileId)) {
    payload.videoFileId = form.videoFileId;
  }
  if (form.trailerFileId && VALID_ID_RE.test(form.trailerFileId)) {
    payload.trailerFileId = form.trailerFileId;
  }
  if (form.posterFileId && VALID_ID_RE.test(form.posterFileId)) {
    payload.posterFileId = form.posterFileId;
  }
  if (form.sourceMode === 'upload' && Number.isFinite(form.videoSizeBytes) && form.videoSizeBytes > 0) {
    payload.videoSizeBytes = Math.round(form.videoSizeBytes);
  }
  if (form.sourceMode === 'upload' && form.videoMimeType.trim()) {
    payload.videoMimeType = form.videoMimeType.trim().slice(0, 64);
  }
  if (castTrimmed) {
    payload.cast = castTrimmed;
  }
  const imdbTrimmed = form.imdbId.trim();
  if (imdbTrimmed) {
    if (!IMDB_ID_RE.test(imdbTrimmed)) {
      return { ok: false, error: 'IMDb ID must look like tt0468569 or be left blank.' };
    }
    payload.imdbId = imdbTrimmed;
  }
  const tmdbTrimmed = form.tmdbId.trim();
  if (tmdbTrimmed) {
    if (!TMDB_ID_RE.test(tmdbTrimmed)) {
      return { ok: false, error: 'TMDb ID must be numeric or left blank.' };
    }
    payload.tmdbId = tmdbTrimmed;
  }

  return { ok: true, payload };
}

export function slugifyId(prefix = 'tcd'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}
