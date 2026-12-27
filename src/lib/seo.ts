import type { MovieRecord, NavSection, StreamingFilter } from './types';

export const SITE_URL = 'https://www.trendcalldoom.bond';
export const DEFAULT_OG_IMAGE = `${SITE_URL}/tcd-og.png`;

export interface SeoPayload {
  title: string;
  description: string;
  canonicalPath: string;
  ogType?: 'website' | 'video.movie' | 'video.tv_show';
  ogImage?: string;
  robots?: string;
}

export const DEFAULT_HOME_SEO: SeoPayload = {
  title: 'TRENDCALLDOOM (TCD) — Watch HD Movies, Web Series, TV Shows & Upcoming Trailers Online',
  description:
    'Stream the latest Bollywood, Hollywood Hindi dubbed, South Indian movies, web series, TV shows, anime, and upcoming movie trailers in HD & 4K on TRENDCALLDOOM (TCD).',
  canonicalPath: '/',
  ogType: 'website',
  ogImage: DEFAULT_OG_IMAGE,
  robots: 'index, follow, max-image-preview:large',
};

const ROUTE_SEO: Record<'movies' | 'tv-shows' | 'web-series' | 'anime' | 'premium' | 'admin', SeoPayload> = {
  movies: {
    title: 'HD Movies Online — TRENDCALLDOOM (TCD)',
    description:
      'Watch Bollywood, Hollywood Hindi dubbed, and South Indian HD & 4K movies online on TRENDCALLDOOM (TCD).',
    canonicalPath: '/movies',
    ogType: 'website',
  },
  'tv-shows': {
    title: 'TV Shows Streaming Online — TRENDCALLDOOM (TCD)',
    description:
      'Stream trending drama, action, thriller, and comedy TV shows in HD with English and Hindi audio on TRENDCALLDOOM (TCD).',
    canonicalPath: '/tv-shows',
    ogType: 'website',
  },
  'web-series': {
    title: 'Web Series Online — TRENDCALLDOOM (TCD)',
    description:
      'Binge-watch popular Hindi and English web series in HD & 4K anytime on TRENDCALLDOOM (TCD).',
    canonicalPath: '/web-series',
    ogType: 'website',
  },
  anime: {
    title: 'Anime Online (Hindi & English) — TRENDCALLDOOM (TCD)',
    description:
      'Watch top action, fantasy, and trending anime series in HD with Hindi and English audio on TRENDCALLDOOM (TCD).',
    canonicalPath: '/anime',
    ogType: 'website',
  },
  premium: {
    title: 'Premium Plans & VIP Access — TRENDCALLDOOM (TCD)',
    description:
      'Unlock unlimited HD & 4K streaming, exclusive movies, and Ultimate VIP access on TRENDCALLDOOM (TCD).',
    canonicalPath: '/premium',
    ogType: 'website',
  },
  admin: {
    title: 'Studio Admin — TRENDCALLDOOM (TCD)',
    description: 'TRENDCALLDOOM Studio Admin Console.',
    canonicalPath: '/admin',
    ogType: 'website',
    robots: 'noindex, nofollow',
  },
};

function toAbsoluteImageUrl(raw?: string): string {
  if (!raw) return DEFAULT_OG_IMAGE;
  if (raw.startsWith('https://') || raw.startsWith('http://')) return raw;
  if (raw.startsWith('/src/') || raw.startsWith('/api/media/')) return DEFAULT_OG_IMAGE;
  if (raw.startsWith('/')) return `${SITE_URL}${raw}`;
  return DEFAULT_OG_IMAGE;
}

function setMetaTag(attr: 'name' | 'property', key: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setCanonicalLink(url: string): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', url);
}

export function getRouteSeo(
  mode: 'public' | 'premium' | 'admin',
  activeNav: NavSection,
  streamingFilter: StreamingFilter,
  searchQuery?: string,
): SeoPayload {
  if (mode === 'admin') return ROUTE_SEO.admin;
  if (mode === 'premium' || activeNav === 'premium') return ROUTE_SEO.premium;

  const trimmedQuery = searchQuery?.trim();
  if (trimmedQuery) {
    const safeQuery = trimmedQuery.slice(0, 60);
    return {
      title: `Search "${safeQuery}" — TRENDCALLDOOM (TCD)`,
      description: `Browse movies, web series, TV shows, and anime matching "${safeQuery}" in HD & 4K on TRENDCALLDOOM (TCD).`,
      canonicalPath: '/',
      ogType: 'website',
      robots: 'noindex, follow',
    };
  }

  if (activeNav === 'movie') return ROUTE_SEO.movies;
  if (activeNav === 'tv_show') return ROUTE_SEO['tv-shows'];
  if (activeNav === 'web_series') return ROUTE_SEO['web-series'];
  if (activeNav === 'home' && streamingFilter === 'anime') return ROUTE_SEO.anime;
  if (activeNav === 'home' && streamingFilter === 'tv_show') return ROUTE_SEO['tv-shows'];

  return DEFAULT_HOME_SEO;
}

export function getMovieSeo(movie: MovieRecord): SeoPayload {
  const cleanSynopsis = movie.synopsis.replace(/\s+/g, ' ').trim();
  const shortDesc =
    cleanSynopsis.length > 155
      ? `${cleanSynopsis.slice(0, 152).trimEnd()}...`
      : cleanSynopsis || `Watch ${movie.title} (${movie.releaseYear}) in ${movie.quality} online on TRENDCALLDOOM (TCD).`;

  const kindLabel =
    movie.category === 'tv_show'
      ? 'TV Show'
      : movie.category === 'web_series'
        ? 'Web Series'
        : movie.category === 'anime'
          ? 'Anime'
          : 'Movie';

  return {
    title: `Watch ${movie.title} (${movie.releaseYear}) ${movie.quality} ${kindLabel} — TRENDCALLDOOM (TCD)`,
    description: shortDesc,
    canonicalPath: `/watch/${movie.id}`,
    ogType: movie.category === 'movie' ? 'video.movie' : 'video.tv_show',
    ogImage: toAbsoluteImageUrl(movie.backdropUrl || movie.posterUrl),
    robots: 'index, follow, max-image-preview:large',
  };
}

export function applyDocumentSeo(seo: SeoPayload): void {
  if (typeof document === 'undefined') return;
  const normalizedPath = seo.canonicalPath.startsWith('/') ? seo.canonicalPath : `/${seo.canonicalPath}`;
  const canonicalUrl = `${SITE_URL}${normalizedPath}`;
  const ogImage = toAbsoluteImageUrl(seo.ogImage);
  const ogType = seo.ogType || 'website';
  const robots = seo.robots || 'index, follow, max-image-preview:large';

  document.title = seo.title;
  setMetaTag('name', 'description', seo.description);
  setMetaTag('name', 'robots', robots);
  setCanonicalLink(canonicalUrl);

  setMetaTag('property', 'og:title', seo.title);
  setMetaTag('property', 'og:description', seo.description);
  setMetaTag('property', 'og:url', canonicalUrl);
  setMetaTag('property', 'og:type', ogType);
  setMetaTag('property', 'og:image', ogImage);

  setMetaTag('name', 'twitter:card', 'summary_large_image');
  setMetaTag('name', 'twitter:title', seo.title);
  setMetaTag('name', 'twitter:description', seo.description);
  setMetaTag('name', 'twitter:url', canonicalUrl);
  setMetaTag('name', 'twitter:image', ogImage);
}
