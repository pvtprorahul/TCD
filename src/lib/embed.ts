import type { EmbedProvider } from './types';

export interface NormalizedEmbed {
  embedUrl: string;
  provider: EmbedProvider;
}

/**
 * Extracts a safe HTTPS src URL (or internal uploaded stream path) from either a pasted URL
 * or a raw <iframe> snippet, converting YouTube and Google Drive links into embeddable URLs.
 */
export function normalizeEmbedInput(rawInput: string): NormalizedEmbed | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Accept internal uploaded media stream path directly
  if (/^\/api\/media\/stream\/[a-zA-Z0-9_-]+$/.test(trimmed)) {
    return {
      embedUrl: trimmed,
      provider: 'upload',
    };
  }

  let candidate = trimmed;

  // Support pasting a full <iframe src="..."> snippet safely via regex extraction (never renders raw HTML).
  const iframeSrcMatch = trimmed.match(/src\s*=\s*["']([^"']+)["']/i);
  if (iframeSrcMatch?.[1]) {
    candidate = iframeSrcMatch[1].trim();
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

  // Auto-normalize Hugging Face /blob/ links to direct /resolve/ media URLs
  if (
    (host === 'huggingface.co' || host.endsWith('.huggingface.co')) &&
    parsed.pathname.includes('/blob/')
  ) {
    parsed.pathname = parsed.pathname.replace('/blob/', '/resolve/');
  }

  // Direct Cloudflare R2 / Hugging Face / HTTPS video & HLS stream URLs -> play natively inside TCDPlayer
  const isR2Host =
    host.endsWith('.r2.dev') || host.endsWith('.r2.cloudflarestorage.com');
  const hasDirectVideoExt = /\.(mp4|mkv|webm|mov|m4v|m3u8)(\?.*)?$/i.test(
    parsed.pathname + parsed.search,
  );
  if ((isR2Host || hasDirectVideoExt) && parsed.toString().length <= 500) {
    return {
      embedUrl: parsed.toString(),
      provider: 'upload',
    };
  }

  // Legacy Firebase Cloud Storage video URLs (if any exist in older records)
  if (
    host === 'firebasestorage.googleapis.com' &&
    /\/o\/(videos|trailers)%2F/i.test(parsed.pathname) &&
    candidate.length <= 500
  ) {
    return {
      embedUrl: parsed.toString(),
      provider: 'upload',
    };
  }

  // YouTube handling: watch?v=, youtu.be/, shorts/, embed/, live/
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
    const watchId = parsed.searchParams.get('v');
    if (watchId && /^[a-zA-Z0-9_-]{6,20}$/.test(watchId)) {
      return {
        embedUrl: `https://www.youtube-nocookie.com/embed/${watchId}`,
        provider: 'youtube',
      };
    }

    const pathMatch = parsed.pathname.match(/^\/(embed|shorts|live)\/([a-zA-Z0-9_-]{6,20})/);
    if (pathMatch?.[2]) {
      return {
        embedUrl: `https://www.youtube-nocookie.com/embed/${pathMatch[2]}`,
        provider: 'youtube',
      };
    }
  }

  if (host === 'youtu.be') {
    const id = parsed.pathname.replace(/^\//, '').split('/')[0];
    if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
      return {
        embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
        provider: 'youtube',
      };
    }
  }

  // Google Drive handling: /file/d/<ID>/view -> /file/d/<ID>/preview
  if (host === 'drive.google.com') {
    const fileMatch = parsed.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (fileMatch?.[1]) {
      return {
        embedUrl: `https://drive.google.com/file/d/${fileMatch[1]}/preview`,
        provider: 'drive',
      };
    }
    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]+$/.test(idParam)) {
      return {
        embedUrl: `https://drive.google.com/file/d/${idParam}/preview`,
        provider: 'drive',
      };
    }
  }

  if (candidate.length > 500) {
    return null;
  }

  return {
    embedUrl: parsed.toString(),
    provider: 'iframe',
  };
}

/**
 * Returns a clean, clutter-free embed URL for playback (upgrades YouTube embeds
 * to privacy-enhanced youtube-nocookie.com with minimal branding & no related video overlays).
 */
export function buildCleanEmbedUrl(rawUrl: string, autoplay = true): string {
  const normalized = normalizeEmbedInput(rawUrl);
  const candidate = normalized?.embedUrl ?? rawUrl;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtube-nocookie.com' || host === 'youtube.com') {
      const idMatch = parsed.pathname.match(/^\/embed\/([a-zA-Z0-9_-]{6,20})/);
      if (idMatch?.[1]) {
        const clean = new URL(`https://www.youtube-nocookie.com/embed/${idMatch[1]}`);
        clean.searchParams.set('modestbranding', '1');
        clean.searchParams.set('rel', '0');
        clean.searchParams.set('iv_load_policy', '3');
        clean.searchParams.set('playsinline', '1');
        clean.searchParams.set('color', 'white');
        clean.searchParams.set('controls', '1');
        if (autoplay) clean.searchParams.set('autoplay', '1');
        return clean.toString();
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function isValidAssetUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 500) return false;
  return /^(https:\/\/|\/src\/assets\/images\/|\/api\/media\/poster\/)[\S]+$/.test(trimmed);
}

export function isDirectVideoPath(url: string): boolean {
  if (!url) return false;
  if (/^\/api\/media\/stream\/[a-zA-Z0-9_-]+$/.test(url)) return true;
  if (/^https:\/\/[^/]+\.(r2\.dev|r2\.cloudflarestorage\.com)\/.+/i.test(url)) {
    return true;
  }
  if (/^https:\/\/firebasestorage\.googleapis\.com\/.+\/o\/(videos|trailers)%2F/i.test(url)) {
    return true;
  }
  return /^https:\/\/.+\.(mp4|mkv|webm|mov|m4v|m3u8)(\?.*)?$/i.test(url);
}

/**
 * Extracts a clean YouTube video ID from any supported YouTube URL or embed link.
 */
export function extractYouTubeId(rawUrl: string): string | null {
  if (!rawUrl) return null;
  const normalized = normalizeEmbedInput(rawUrl);
  const candidate = normalized?.embedUrl ?? rawUrl;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.replace(/^\//, '').split('/')[0];
      return id && /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? id : null;
    }
    if (
      host === 'youtube-nocookie.com' ||
      host === 'youtube.com' ||
      host === 'm.youtube.com'
    ) {
      const watchId = parsed.searchParams.get('v');
      if (watchId && /^[a-zA-Z0-9_-]{6,20}$/.test(watchId)) return watchId;
      const pathMatch = parsed.pathname.match(/^\/(embed|shorts|live)\/([a-zA-Z0-9_-]{6,20})/);
      if (pathMatch?.[2]) return pathMatch[2];
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Builds a privacy-enhanced, chromeless, looping YouTube embed URL for automatic
 * muted hero background trailer previews.
 */
export function buildHeroTrailerEmbedUrl(rawUrl: string, muted = true): string | null {
  const ytId = extractYouTubeId(rawUrl);
  if (!ytId) return null;
  const url = new URL(`https://www.youtube-nocookie.com/embed/${ytId}`);
  url.searchParams.set('autoplay', '1');
  url.searchParams.set('mute', muted ? '1' : '0');
  url.searchParams.set('controls', '0');
  url.searchParams.set('loop', '1');
  url.searchParams.set('playlist', ytId);
  url.searchParams.set('playsinline', '1');
  url.searchParams.set('modestbranding', '1');
  url.searchParams.set('rel', '0');
  url.searchParams.set('iv_load_policy', '3');
  url.searchParams.set('disablekb', '1');
  url.searchParams.set('fs', '0');
  url.searchParams.set('enablejsapi', '1');
  return url.toString();
}
