export type MediaCategory = 'movie' | 'tv_show' | 'web_series' | 'anime';
export type MediaLanguage = 'EN' | 'HI' | 'BOTH';
export type MediaQuality = 'HD' | '4K' | 'CAM';
export type EmbedProvider = 'youtube' | 'drive' | 'iframe' | 'upload';
export type UILanguage = 'EN' | 'HI';
export type NavSection = 'home' | 'movie' | 'tv_show' | 'web_series' | 'premium';
export type StreamingFilter = 'movie' | 'tv_show' | 'anime';
export type AccessTier = 'free' | 'premium' | 'exclusive_999';
export type AccountStatus = 'active' | 'suspended';
export type AuditEventType =
  | 'login'
  | 'signup'
  | 'human_verify'
  | 'movie_open'
  | 'movie_watch'
  | 'reminder_set'
  | 'reminder_remove'
  | 'watchlist_add'
  | 'watchlist_remove';

export interface MovieRecord {
  id: string;
  title: string;
  synopsis: string;
  category: MediaCategory;
  isPremium: boolean;
  accessTier?: AccessTier;
  isFeatured: boolean;
  isPublished: boolean;
  language: MediaLanguage;
  genres: string[];
  releaseYear: number;
  duration: string;
  rating: number;
  quality: MediaQuality;
  posterUrl: string;
  backdropUrl?: string;
  embedUrl: string;
  embedProvider: EmbedProvider;
  mediaSource?: EmbedProvider;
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
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  /** Internal UI flag for read-only bundled preview entries before cloud seeding */
  isLocalPreview?: boolean;
}

export interface MovieFormInput {
  title: string;
  synopsis: string;
  category: MediaCategory;
  isPremium: boolean;
  accessTier: AccessTier;
  isFeatured: boolean;
  isPublished: boolean;
  language: MediaLanguage;
  genresText: string;
  releaseYear: string;
  duration: string;
  rating: string;
  quality: MediaQuality;
  posterUrl: string;
  posterFileId: string;
  backdropUrl: string;
  sourceMode: 'upload' | 'embed';
  rawEmbedInput: string;
  uploadedVideoUrl: string;
  videoFileId: string;
  videoSizeBytes: number;
  videoMimeType: string;
  trailerInput: string;
  trailerFileId: string;
  cast: string;
  imdbId: string;
  tmdbId: string;
}

export interface UpcomingReminder {
  id: string;
  title: string;
  synopsis: string;
  posterUrl: string;
  backdropUrl?: string;
  releaseDate: string; // ISO date-time string e.g. 2026-12-31T18:30
  trailerUrl?: string;
  countdownBadge?: string;
  imdbId?: string;
  tmdbId?: string;
  showOnHome: boolean;
  isPublished: boolean;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReminderFormInput {
  title: string;
  synopsis: string;
  posterUrl: string;
  backdropUrl: string;
  releaseDate: string;
  trailerUrl: string;
  countdownBadge: string;
  imdbId: string;
  tmdbId: string;
  showOnHome: boolean;
  isPublished: boolean;
}

export interface UserReminderSubscription {
  id: string;
  uid: string;
  reminderId: string;
  reminderTitle: string;
  releaseDate: string;
  createdAt?: unknown;
}

export interface WatchlistItem {
  id: string;
  uid: string;
  movieId: string;
  movieTitle: string;
  posterUrl: string;
  createdAt?: unknown;
}

export interface AuditLogEntry {
  id: string;
  uid: string;
  displayName: string;
  eventType: AuditEventType;
  targetId?: string;
  targetTitle?: string;
  deviceSummary: string;
  humanVerified: boolean;
  createdAt?: unknown;
}

export interface UserNotificationEntry {
  id: string;
  uid: string;
  kind: 'plan_granted' | 'plan_revoked' | 'announcement';
  title: string;
  message: string;
  planId?: string;
  planName?: string;
  expiresLabel?: string;
  isRead: boolean;
  readAt?: unknown;
  createdByUid: string;
  createdAt?: unknown;
}

export interface ViewerProfile {
  uid: string;
  displayName: string;
  email: string;
  preferredLanguage: UILanguage;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserDirectoryEntry {
  uid: string;
  displayName: string;
  preferredLanguage: UILanguage;
  emailVerified: boolean;
  humanVerified?: boolean;
  accountStatus?: AccountStatus;
  role?: 'admin' | 'viewer';
  deviceSummary?: string;
  lastWatchedTitle?: string;
  lastLoginAt?: unknown;
  watchedCount?: number;
  reminderCount?: number;
  watchlistCount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
  email?: string;
}

export interface ToastMessage {
  id: string;
  tone: 'success' | 'error' | 'info';
  text: string;
}
