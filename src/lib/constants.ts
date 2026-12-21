import type { MovieRecord, UILanguage } from './types';

// Single designated admin email mirrored from firestore.rules.
// Update both constants and firestore.rules when switching the permanent admin account.
export const DESIGNATED_ADMIN_EMAIL = 'kumargoodu470@gmail.com';

export const HERO_DEFAULT_BACKDROP = '/src/assets/images/hero_cinema_backdrop_1797614026620.jpg';

export const GENERATED_POSTER_OPTIONS = [
  {
    label: 'City Heist (Action)',
    url: '/src/assets/images/poster_neon_heist_1797614027308.jpg',
  },
  {
    label: 'Forest Outlaw (Thriller)',
    url: '/src/assets/images/poster_forest_outlaw_1797614026349.jpg',
  },
  {
    label: 'Stadium 45 (Sports)',
    url: '/src/assets/images/poster_cricket_legend_1797614025101.jpg',
  },
  {
    label: 'Tiger Guard (Drama)',
    url: '/src/assets/images/poster_ring_fighter_1797614028415.jpg',
  },
  {
    label: 'Lunar Blade (Anime)',
    url: '/src/assets/images/poster_crimson_anime_1797614028749.jpg',
  },
];

// Read-only starter showcase titles displayed cleanly only when the cloud catalog is empty.
// Admin can publish these to Cloud Firestore in one click inside /admin.
export const STARTER_CATALOG_ITEMS: Omit<MovieRecord, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt'>[] = [
  {
    title: 'Zero Hour Protocol',
    synopsis:
      'An ordinary analyst accidentally unlocks a rogue city simulation and races across sky-high chaos to rewrite the code before midnight.',
    category: 'movie',
    isPremium: true,
    accessTier: 'exclusive_999',
    isFeatured: true,
    isPublished: true,
    language: 'BOTH',
    genres: ['Action', 'Sci-Fi', 'Comedy'],
    releaseYear: 2026,
    duration: '128 min',
    rating: 8.1,
    quality: 'HD',
    posterUrl: '/src/assets/images/poster_neon_heist_1797614027308.jpg',
    backdropUrl: HERO_DEFAULT_BACKDROP,
    embedUrl: 'https://www.youtube.com/embed/X2m-08cOAbc',
    embedProvider: 'youtube',
    cast: 'Arjun Malhotra, Claire Vance, Devon Brooks',
  },
  {
    title: 'Silent Monsoon',
    synopsis:
      'Deep inside ancient southern forests, an elusive outlaw evades a relentless task force while rumors turn him into a dangerous legend.',
    category: 'movie',
    isPremium: false,
    accessTier: 'free',
    isFeatured: false,
    isPublished: true,
    language: 'HI',
    genres: ['Crime', 'Thriller', 'Drama'],
    releaseYear: 2026,
    duration: '134 min',
    rating: 7.9,
    quality: 'HD',
    posterUrl: '/src/assets/images/poster_forest_outlaw_1797614026349.jpg',
    backdropUrl: HERO_DEFAULT_BACKDROP,
    embedUrl: 'https://www.youtube.com/embed/6ZfuNTqbHE8',
    embedProvider: 'youtube',
    cast: 'Vikram Deshmukh, Karthik Nair, Meera Krishnan',
  },
  {
    title: 'Final Over: 45',
    synopsis:
      'Against relentless pressure and a stadium holding its breath, a quiet captain battles self-doubt to lead his nation into cricket history.',
    category: 'web_series',
    isPremium: true,
    accessTier: 'premium',
    isFeatured: false,
    isPublished: true,
    language: 'BOTH',
    genres: ['Sports', 'Biography', 'Drama'],
    releaseYear: 2026,
    duration: '142 min',
    rating: 8.8,
    quality: '4K',
    posterUrl: '/src/assets/images/poster_cricket_legend_1797614025101.jpg',
    backdropUrl: HERO_DEFAULT_BACKDROP,
    embedUrl: 'https://www.youtube.com/embed/YE7VzlLtp-4',
    embedProvider: 'youtube',
    cast: 'Rohan Kulkarni, Ananya Rao, Siddharth Verma',
  },
  {
    title: 'Iron Pulse',
    synopsis:
      'Raised in the underground ring, a fearless contender risks everything for one title bout that could rewrite her family name forever.',
    category: 'tv_show',
    isPremium: false,
    accessTier: 'free',
    isFeatured: false,
    isPublished: true,
    language: 'EN',
    genres: ['Action', 'Sports', 'Drama'],
    releaseYear: 2026,
    duration: 'S1 · 8 Eps',
    rating: 7.8,
    quality: 'HD',
    posterUrl: '/src/assets/images/poster_ring_fighter_1797614028415.jpg',
    backdropUrl: HERO_DEFAULT_BACKDROP,
    embedUrl: 'https://www.youtube.com/embed/aqz-KE-bpKQ',
    embedProvider: 'youtube',
    cast: 'Maya Santos, Kenji Sato, Elena Novak',
  },
  {
    title: 'Moonfall Blade',
    synopsis:
      'Above a rain-drenched neon metropolis, a lone blade-keeper stands watch beneath a glowing lunar eclipse as ancient seals shatter.',
    category: 'anime',
    isPremium: true,
    accessTier: 'exclusive_999',
    isFeatured: false,
    isPublished: true,
    language: 'BOTH',
    genres: ['Anime', 'Fantasy', 'Action'],
    releaseYear: 2026,
    duration: 'S1 · 12 Eps',
    rating: 9.1,
    quality: '4K',
    posterUrl: '/src/assets/images/poster_crimson_anime_1797614028749.jpg',
    backdropUrl: HERO_DEFAULT_BACKDROP,
    embedUrl: 'https://www.youtube.com/embed/ScMzIvxBSi4',
    embedProvider: 'youtube',
    cast: 'Renji Takahashi, Yui Harada, Daiki Mori',
  },
];

// Posters requiring subtle crop zoom to remove white print margins
export const CROP_ZOOM_POSTERS = new Set<string>([
  '/src/assets/images/poster_crimson_anime_1797614028749.jpg',
]);

export const UI_COPY: Record<
  UILanguage,
  {
    navHome: string;
    navMovie: string;
    navTvShow: string;
    navWebSeries: string;
    navPremium: string;
    signIn: string;
    signOut: string;
    searchPlaceholder: string;
    heroBrand: string;
    heroBefore: string;
    heroAccent: string;
    heroAfter: string;
    playNow: string;
    onlineStreaming: string;
    upcomingMovies: string;
    tvShowsHeading: string;
    webSeriesHeading: string;
    animeHeading: string;
    premiumHeading: string;
    searchHeading: string;
    tabMovies: string;
    tabTvShows: string;
    tabAnime: string;
    back: string;
    signInToWatch: string;
    watchPrompt: string;
    relatedTitles: string;
    noResults: string;
    resetFilters: string;
    loadingCatalog: string;
    viewerAccount: string;
    allLanguages: string;
  }
> = {
  EN: {
    navHome: 'HOME',
    navMovie: 'MOVIE',
    navTvShow: 'TV SHOW',
    navWebSeries: 'WEB SERIES',
    navPremium: 'PREMIUM',
    signIn: 'SIGN IN',
    signOut: 'SIGN OUT',
    searchPlaceholder: 'Search movies, shows, genres, year...',
    heroBrand: 'TRENDCALLDOOM',
    heroBefore: 'Unlimited ',
    heroAccent: 'Entertainment',
    heroAfter: ', Movies, TVs shows, & More.',
    playNow: 'PLAY NOW',
    onlineStreaming: 'ONLINE STREAMING',
    upcomingMovies: 'Upcoming Movies',
    tvShowsHeading: 'TV Shows',
    webSeriesHeading: 'Web Series',
    animeHeading: 'Anime Collection',
    premiumHeading: 'Premium Picks',
    searchHeading: 'Search Results',
    tabMovies: 'Movies',
    tabTvShows: 'TVs Shows',
    tabAnime: 'Anime',
    back: 'Back',
    signInToWatch: 'Sign In to Watch',
    watchPrompt: 'Create a free viewer account or sign in with Google to start streaming on any device.',
    relatedTitles: 'More Like This',
    noResults: 'No matching titles found in this section.',
    resetFilters: 'Show All Titles',
    loadingCatalog: 'Loading catalog...',
    viewerAccount: 'Viewer',
    allLanguages: 'EN / HI',
  },
  HI: {
    navHome: 'होम',
    navMovie: 'फ़िल्में',
    navTvShow: 'टीवी शो',
    navWebSeries: 'वेब सीरीज़',
    navPremium: 'प्रीमियम',
    signIn: 'साइन इन',
    signOut: 'लॉग आउट',
    searchPlaceholder: 'फ़िल्म, शो, शैली या वर्ष खोजें...',
    heroBrand: 'TRENDCALLDOOM',
    heroBefore: 'असीमित ',
    heroAccent: 'मनोरंजन',
    heroAfter: ', फ़िल्में, टीवी शो और बहुत कुछ।',
    playNow: 'अभी देखें',
    onlineStreaming: 'ऑनलाइन स्ट्रीमिंग',
    upcomingMovies: 'लोकप्रिय फ़िल्में',
    tvShowsHeading: 'टीवी शो',
    webSeriesHeading: 'वेब सीरीज़',
    animeHeading: 'एनीमे संग्रह',
    premiumHeading: 'प्रीमियम चयन',
    searchHeading: 'खोज परिणाम',
    tabMovies: 'फ़िल्में',
    tabTvShows: 'टीवी शो',
    tabAnime: 'एनीमे',
    back: 'वापस',
    signInToWatch: 'देखने के लिए साइन इन करें',
    watchPrompt: 'किसी भी डिवाइस पर देखने के लिए Google या ईमेल से साइन इन करें।',
    relatedTitles: 'मिलती-जुलती फ़िल्में',
    noResults: 'इस श्रेणी में कोई परिणाम नहीं मिला।',
    resetFilters: 'सभी टाइटल देखें',
    loadingCatalog: 'लोड हो रहा है...',
    viewerAccount: 'दर्शक',
    allLanguages: 'HI / EN',
  },
};
