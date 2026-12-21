import {
  ArrowLeft,
  CheckCircle2,
  Cloud,
  CreditCard,
  DownloadCloud,
  Edit3,
  Eye,
  EyeOff,
  Film,
  HardDrive,
  ImagePlus,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Plus,
  Search,
  ShieldAlert,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { GENERATED_POSTER_OPTIONS, HERO_DEFAULT_BACKDROP, STARTER_CATALOG_ITEMS } from '../lib/constants';
import {
  buildHeroTrailerEmbedUrl,
  isDirectVideoPath,
  normalizeEmbedInput,
} from '../lib/embed';
import { db, getFriendlyAuthError, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  adminGrantSubscription,
  deleteUploadedMedia,
  fetchAdminOverview,
  formatBytes,
  syncUploadedMediaMeta,
  uploadMediaFile,
  type AdminOverviewResponse,
  type UploadProgress,
} from '../lib/media';
import { formatInr, PREMIUM_PLANS } from '../lib/plans';
import {
  fetchMetadataStatus,
  fetchMovieMetadataDetails,
  searchMovieMetadata,
  type MetadataSearchResult,
  type MetadataStatus,
} from '../lib/metadata';
import type {
  AccessTier,
  MediaCategory,
  MediaLanguage,
  MediaQuality,
  MovieFormInput,
  MovieRecord,
  UserDirectoryEntry,
} from '../lib/types';
import { slugifyId, validateMovieForm } from '../lib/validation';

interface AdminConsoleProps {
  onExit: () => void;
  onCatalogMutated: () => void;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
}

type AdminTab = 'movies' | 'users' | 'subscriptions';

const EMPTY_FORM: MovieFormInput = {
  title: '',
  synopsis: '',
  category: 'movie',
  isPremium: false,
  accessTier: 'free',
  isFeatured: false,
  isPublished: true,
  language: 'BOTH',
  genresText: 'Action, Drama',
  releaseYear: String(new Date().getFullYear()),
  duration: '125 min',
  rating: '8.0',
  quality: 'HD',
  posterUrl: GENERATED_POSTER_OPTIONS[0].url,
  posterFileId: '',
  backdropUrl: HERO_DEFAULT_BACKDROP,
  sourceMode: 'upload',
  rawEmbedInput: '',
  uploadedVideoUrl: '',
  videoFileId: '',
  videoSizeBytes: 0,
  videoMimeType: '',
  trailerInput: '',
  trailerFileId: '',
  cast: '',
  imdbId: '',
  tmdbId: '',
};

export function AdminConsole({ onExit, onCatalogMutated, onNotify }: AdminConsoleProps) {
  const { user, authReady, isAdmin, adminChecked, signInWithGoogle, signInWithEmail, logOut } = useAuth();

  const [activeTab, setActiveTab] = useState<AdminTab>('movies');

  // Admin Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Live Movie Catalog state
  const [movies, setMovies] = useState<MovieRecord[]>([]);
  const [loadingMovies, setLoadingMovies] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<MovieFormInput>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [importingStarter, setImportingStarter] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MovieRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Upload states (Trailer, Poster, 16:9 Hero Banner)
  const [trailerProgress, setTrailerProgress] = useState<UploadProgress | null>(null);
  const [trailerUploading, setTrailerUploading] = useState(false);
  const [posterUploading, setPosterUploading] = useState(false);
  const [bannerUploading, setBannerUploading] = useState(false);
  const trailerAbortRef = useRef<AbortController | null>(null);

  // Users & Subscriptions state
  const [directoryUsers, setDirectoryUsers] = useState<UserDirectoryEntry[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [grantBusyUid, setGrantBusyUid] = useState<string | null>(null);

  // IMDb / TMDb Metadata Auto-Fill state
  const [metadataStatus, setMetadataStatus] = useState<MetadataStatus | null>(null);
  const [metaQuery, setMetaQuery] = useState('');
  const [metaSearching, setMetaSearching] = useState(false);
  const [metaResults, setMetaResults] = useState<MetadataSearchResult[]>([]);
  const [metaApplyingId, setMetaApplyingId] = useState<string | null>(null);
  const [metaNotice, setMetaNotice] = useState<string | null>(null);

  // Real-time live sync for Movies in /admin
  useEffect(() => {
    if (!authReady || !adminChecked || !isAdmin) return;
    setLoadingMovies(true);
    const q = query(collection(db, 'movies'), limit(100));
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const rows: MovieRecord[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MovieRecord, 'id'>),
        }));
        rows.sort((a, b) => {
          if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
          return b.releaseYear - a.releaseYear || a.title.localeCompare(b.title);
        });
        setMovies(rows);
        setLoadingMovies(false);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'movies');
        } catch {
          onNotify('error', 'Unable to sync catalog live.');
        }
        setLoadingMovies(false);
      },
    );
    return unsubscribe;
  }, [authReady, adminChecked, isAdmin, onNotify]);

  // Real-time live sync for registered non-PII user directory in /admin
  useEffect(() => {
    if (!authReady || !adminChecked || !isAdmin) return;
    const q = query(collection(db, 'user_directory'), limit(100));
    const unsubscribe = onSnapshot(
      q,
      async (snap) => {
        const baseRows: UserDirectoryEntry[] = snap.docs.map((d) => ({
          uid: d.id,
          ...(d.data() as Omit<UserDirectoryEntry, 'uid'>),
        }));
        // Hydrate private email strictly as sole admin
        const enriched = await Promise.all(
          baseRows.map(async (row) => {
            try {
              const pSnap = await getDoc(doc(db, 'users', row.uid, 'private', 'profile'));
              if (pSnap.exists()) {
                return { ...row, email: (pSnap.data()?.email as string) || '' };
              }
            } catch {
              // ignore missing private profile
            }
            return row;
          }),
        );
        setDirectoryUsers(enriched);
      },
      () => {
        // Directory may be empty on brand new DB
      },
    );
    return unsubscribe;
  }, [authReady, adminChecked, isAdmin]);

  const loadOverview = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoadingOverview(true);
    try {
      const data = await fetchAdminOverview(user);
      setOverview(data);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to load payment stats.');
    } finally {
      setLoadingOverview(false);
    }
  }, [user, isAdmin, onNotify]);

  useEffect(() => {
    if (authReady && adminChecked && isAdmin && user) {
      void loadOverview();
      fetchMetadataStatus(user)
        .then(setMetadataStatus)
        .catch(() => {
          setMetadataStatus({ configured: false, tmdbConfigured: false, omdbConfigured: false });
        });
    }
  }, [authReady, adminChecked, isAdmin, user, loadOverview]);

  const detectedEmbed = useMemo(
    () => normalizeEmbedInput(form.rawEmbedInput),
    [form.rawEmbedInput],
  );

  const detectedR2Video = useMemo(
    () => normalizeEmbedInput(form.uploadedVideoUrl),
    [form.uploadedVideoUrl],
  );

  const heroTrailerPreviewUrl = useMemo(() => {
    const raw = form.trailerInput.trim();
    if (!raw) return null;
    if (isDirectVideoPath(raw) && raw.startsWith('https://')) {
      return { type: 'video' as const, url: raw };
    }
    const yt = buildHeroTrailerEmbedUrl(raw, true);
    if (yt) return { type: 'youtube' as const, url: yt };
    return null;
  }, [form.trailerInput]);

  const featuredHeroMovies = useMemo(
    () => movies.filter((m) => m.isFeatured),
    [movies],
  );

  const stats = useMemo(() => {
    const published = movies.filter((m) => m.isPublished).length;
    const featured = featuredHeroMovies.length;
    const drafts = movies.length - published;
    return { total: movies.length, published, featured, drafts };
  }, [movies, featuredHeroMovies.length]);

  const filteredMovies = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return movies;
    return movies.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.genres.some((g) => g.toLowerCase().includes(q)) ||
        String(m.releaseYear).includes(q),
    );
  }, [movies, searchTerm]);

  // Merge directory users + server entitlements so admin sees every known account
  const mergedUsers = useMemo(() => {
    const byUid = new Map<
      string,
      {
        uid: string;
        displayName: string;
        email: string;
        preferredLanguage: string;
        emailVerified: boolean;
        activePlanId: string | null;
        activePlanName: string | null;
        unlockedCount: number;
      }
    >();

    for (const u of directoryUsers) {
      byUid.set(u.uid, {
        uid: u.uid,
        displayName: u.displayName,
        email: u.email || 'Verified Viewer',
        preferredLanguage: u.preferredLanguage,
        emailVerified: u.emailVerified,
        activePlanId: null,
        activePlanName: null,
        unlockedCount: 0,
      });
    }

    for (const s of overview?.subscribers ?? []) {
      const existing = byUid.get(s.uid);
      byUid.set(s.uid, {
        uid: s.uid,
        displayName: existing?.displayName || (s.email ? s.email.split('@')[0] : 'Viewer'),
        email: existing?.email && existing.email !== 'Verified Viewer' ? existing.email : s.email || s.uid,
        preferredLanguage: existing?.preferredLanguage || 'EN',
        emailVerified: existing?.emailVerified ?? true,
        activePlanId: s.activePlanId,
        activePlanName: s.activePlanName,
        unlockedCount: s.unlockedMovieIds.length,
      });
    }

    const q = userSearch.trim().toLowerCase();
    const list = Array.from(byUid.values());
    if (!q) return list;
    return list.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q),
    );
  }, [directoryUsers, overview, userSearch]);

  const handleAdminGoogleLogin = async () => {
    setLoginBusy(true);
    setLoginError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setLoginError(getFriendlyAuthError(err));
    } finally {
      setLoginBusy(false);
    }
  };

  const handleAdminEmailLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError(null);
    try {
      await signInWithEmail(loginEmail, loginPassword);
    } catch (err) {
      setLoginError(getFriendlyAuthError(err));
    } finally {
      setLoginBusy(false);
    }
  };

  const openCreateForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setTrailerProgress(null);
    setMetaQuery('');
    setMetaResults([]);
    setMetaNotice(null);
    setFormOpen(true);
  };

  const openEditForm = (movie: MovieRecord) => {
    const isUpload = movie.mediaSource === 'upload' || movie.embedProvider === 'upload';
    setEditingId(movie.id);
    setTrailerProgress(null);
    setMetaQuery(movie.imdbId || movie.title);
    setMetaResults([]);
    setMetaNotice(null);
    setForm({
      title: movie.title,
      synopsis: movie.synopsis,
      category: movie.category,
      isPremium: movie.isPremium,
      accessTier: movie.accessTier ?? (movie.isPremium ? 'premium' : 'free'),
      isFeatured: movie.isFeatured,
      isPublished: movie.isPublished,
      language: movie.language,
      genresText: movie.genres.join(', '),
      releaseYear: String(movie.releaseYear),
      duration: movie.duration,
      rating: String(movie.rating),
      quality: movie.quality,
      posterUrl: movie.posterUrl,
      posterFileId: movie.posterFileId ?? '',
      backdropUrl: movie.backdropUrl ?? '',
      sourceMode: isUpload ? 'upload' : 'embed',
      rawEmbedInput: isUpload ? '' : movie.embedUrl,
      uploadedVideoUrl: isUpload ? movie.videoUrl || movie.embedUrl : '',
      videoFileId: movie.videoFileId ?? '',
      videoSizeBytes: movie.videoSizeBytes ?? 0,
      videoMimeType: movie.videoMimeType ?? '',
      trailerInput: movie.trailerUrl ?? '',
      trailerFileId: movie.trailerFileId ?? '',
      cast: movie.cast ?? '',
      imdbId: movie.imdbId ?? '',
      tmdbId: movie.tmdbId ?? '',
    });
    setFormOpen(true);
  };

  const handleSearchMetadata = async () => {
    if (!user) return;
    const trimmed = metaQuery.trim();
    if (trimmed.length < 2) {
      setMetaNotice('Enter a movie name or IMDb ID (e.g. tt0468569).');
      return;
    }
    setMetaSearching(true);
    setMetaNotice(null);
    try {
      const resp = await searchMovieMetadata(user, trimmed);
      setMetadataStatus(resp.status);
      setMetaResults(resp.results);
      if (resp.results.length === 0) {
        setMetaNotice('No matches found. Try another title or exact IMDb ID.');
      }
    } catch (err) {
      setMetaResults([]);
      setMetaNotice(err instanceof Error ? err.message : 'Unable to search movie database.');
    } finally {
      setMetaSearching(false);
    }
  };

  const handleApplyMetadata = async (item: MetadataSearchResult) => {
    if (!user) return;
    setMetaApplyingId(`${item.provider}:${item.id}`);
    setMetaNotice(null);
    try {
      const details = await fetchMovieMetadataDetails(user, item);
      setForm((prev) => ({
        ...prev,
        title: details.title || prev.title,
        synopsis: details.synopsis || prev.synopsis,
        category: details.category || prev.category,
        releaseYear: details.releaseYear || prev.releaseYear,
        duration: details.duration || prev.duration,
        rating: details.rating || prev.rating,
        genresText: details.genresText || prev.genresText,
        cast: details.cast || prev.cast,
        posterUrl: details.posterUrl || prev.posterUrl,
        posterFileId: details.posterUrl ? '' : prev.posterFileId,
        backdropUrl: details.backdropUrl || prev.backdropUrl,
        trailerInput:
          details.trailerUrl && !prev.trailerFileId
            ? details.trailerUrl
            : prev.trailerInput,
        imdbId: details.imdbId || prev.imdbId,
        tmdbId: details.tmdbId || prev.tmdbId,
      }));
      setMetaResults([]);
      onNotify(
        'success',
        `Auto-filled "${details.title}" from ${details.provider === 'tmdb' ? 'TMDb' : 'OMDb / IMDb'}.`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to apply movie details.');
    } finally {
      setMetaApplyingId(null);
    }
  };

  const handleUploadPosterFile = async (file: File) => {
    if (!user) return;
    setPosterUploading(true);
    try {
      const result = await uploadMediaFile({ user, file, kind: 'poster' });
      setForm((prev) => ({
        ...prev,
        posterUrl: result.url,
        posterFileId: result.fileId,
      }));
      onNotify('success', `Poster uploaded (${formatBytes(result.sizeBytes)}).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Poster upload failed.');
    } finally {
      setPosterUploading(false);
    }
  };

  const handleUploadBannerFile = async (file: File) => {
    if (!user) return;
    setBannerUploading(true);
    try {
      const result = await uploadMediaFile({ user, file, kind: 'banner' });
      setForm((prev) => ({
        ...prev,
        backdropUrl: result.url,
        isFeatured: true,
      }));
      onNotify('success', `16:9 Hero banner uploaded (${formatBytes(result.sizeBytes)}).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : '16:9 banner upload failed.');
    } finally {
      setBannerUploading(false);
    }
  };

  const handleUploadTrailerFile = async (file: File) => {
    if (!user) return;
    trailerAbortRef.current?.abort();
    const controller = new AbortController();
    trailerAbortRef.current = controller;
    setTrailerUploading(true);
    setTrailerProgress({
      percent: 0,
      uploadedBytes: 0,
      totalBytes: file.size,
      chunkIndex: 0,
      totalChunks: Math.max(1, Math.ceil(file.size / (5 * 1024 * 1024))),
    });
    try {
      const result = await uploadMediaFile({
        user,
        file,
        kind: 'trailer',
        signal: controller.signal,
        onProgress: setTrailerProgress,
      });
      setForm((prev) => ({
        ...prev,
        trailerInput: result.url,
        trailerFileId: result.fileId,
      }));
      onNotify('success', `Free trailer uploaded (${formatBytes(result.sizeBytes)}).`);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        onNotify('info', 'Trailer upload cancelled.');
      } else {
        onNotify('error', err instanceof Error ? err.message : 'Trailer upload failed.');
      }
      setTrailerProgress(null);
    } finally {
      setTrailerUploading(false);
      trailerAbortRef.current = null;
    }
  };

  const handleSaveMovie = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;
    if (trailerUploading || posterUploading || bannerUploading) {
      onNotify('info', 'Please wait for image or trailer uploads to finish before saving.');
      return;
    }

    const validated = validateMovieForm(form);
    if (!validated.ok) {
      onNotify('error', validated.error);
      return;
    }

    setSaving(true);
    try {
      const targetId = editingId ?? slugifyId('tcd');
      const movieRef = doc(db, 'movies', targetId);

      if (editingId) {
        await updateDoc(movieRef, {
          ...validated.payload,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(movieRef, {
          ...validated.payload,
          createdByUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Sync authoritative movieId & paywall tier onto uploaded media index
      await syncUploadedMediaMeta(
        user,
        [
          validated.payload.videoFileId ?? '',
          validated.payload.trailerFileId ?? '',
          validated.payload.posterFileId ?? '',
        ],
        targetId,
        validated.payload.accessTier,
      );

      onNotify(
        'success',
        editingId
          ? `Updated "${validated.payload.title}" live across all devices.`
          : `Published "${validated.payload.title}" live across all devices.`,
      );

      setFormOpen(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
      void loadOverview();
      onCatalogMutated();
    } catch (err) {
      try {
        handleFirestoreError(
          err,
          editingId ? OperationType.UPDATE : OperationType.CREATE,
          `movies/${editingId ?? 'new'}`,
        );
      } catch {
        onNotify('error', 'Save denied by security rules. Confirm you are signed in as the verified admin.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublished = async (movie: MovieRecord) => {
    try {
      await updateDoc(doc(db, 'movies', movie.id), {
        isPublished: !movie.isPublished,
        updatedAt: serverTimestamp(),
      });
      onCatalogMutated();
      onNotify('success', movie.isPublished ? 'Moved to drafts.' : 'Published live.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `movies/${movie.id}`);
      } catch {
        onNotify('error', 'Could not update publish status.');
      }
    }
  };

  const handleToggleFeatured = async (movie: MovieRecord) => {
    try {
      const nextFeatured = !movie.isFeatured;
      await updateDoc(doc(db, 'movies', movie.id), {
        isFeatured: nextFeatured,
        updatedAt: serverTimestamp(),
      });
      const currentCount = movies.filter((m) => m.isFeatured).length;
      const nextCount = Math.max(0, currentCount + (nextFeatured ? 1 : -1));
      onCatalogMutated();
      onNotify(
        'success',
        nextFeatured
          ? `"${movie.title}" added to Hero carousel (${nextCount} slides active).`
          : `Removed "${movie.title}" from Hero carousel (${nextCount} slides active).`,
      );
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `movies/${movie.id}`);
      } catch {
        onNotify('error', 'Could not update Hero carousel.');
      }
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !user) return;
    setDeleting(true);
    try {
      await deleteDoc(doc(db, 'movies', deleteTarget.id));
      // Clean up associated uploaded media files from local storage index (external R2 links are ignored)
      await Promise.all([
        deleteTarget.videoUrl ? deleteUploadedMedia(user, deleteTarget.videoUrl) : Promise.resolve(),
        deleteTarget.trailerUrl ? deleteUploadedMedia(user, deleteTarget.trailerUrl) : Promise.resolve(),
        deleteTarget.posterUrl ? deleteUploadedMedia(user, deleteTarget.posterUrl) : Promise.resolve(),
        deleteTarget.backdropUrl ? deleteUploadedMedia(user, deleteTarget.backdropUrl) : Promise.resolve(),
        deleteTarget.videoFileId ? deleteUploadedMedia(user, deleteTarget.videoFileId) : Promise.resolve(),
        deleteTarget.trailerFileId ? deleteUploadedMedia(user, deleteTarget.trailerFileId) : Promise.resolve(),
        deleteTarget.posterFileId ? deleteUploadedMedia(user, deleteTarget.posterFileId) : Promise.resolve(),
      ]);
      onNotify('success', `Deleted "${deleteTarget.title}" and cleaned uploaded media.`);
      setDeleteTarget(null);
      void loadOverview();
      onCatalogMutated();
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `movies/${deleteTarget.id}`);
      } catch {
        onNotify('error', 'Delete failed.');
      }
    } finally {
      setDeleting(false);
    }
  };

  const handleImportStarterCatalog = async () => {
    if (!user || !isAdmin) return;
    setImportingStarter(true);
    try {
      const existingCheck = await getDocs(query(collection(db, 'movies'), limit(5)));
      if (existingCheck.size >= 5) {
        onNotify('info', 'Catalog already contains starter titles.');
        setImportingStarter(false);
        return;
      }
      const batch = writeBatch(db);
      STARTER_CATALOG_ITEMS.forEach((item, index) => {
        const ref = doc(db, 'movies', `starter_${index + 1}`);
        batch.set(ref, {
          ...item,
          createdByUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      onCatalogMutated();
      onNotify('success', 'Imported 5 starter titles live into your database.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, 'movies');
      } catch {
        onNotify('error', 'Unable to import starter showcase.');
      }
    } finally {
      setImportingStarter(false);
    }
  };

  const handleGrantPlan = async (targetUid: string, targetEmail: string, planId: string) => {
    if (!user) return;
    setGrantBusyUid(targetUid);
    try {
      await adminGrantSubscription(user, { uid: targetUid, email: targetEmail, planId });
      await loadOverview();
      onNotify(
        'success',
        planId === 'revoke' ? 'Subscription revoked.' : `Updated user access to ${planId}.`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to update plan.');
    } finally {
      setGrantBusyUid(null);
    }
  };

  if (!authReady || (user && !adminChecked)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0b0c0e] text-[#c8f31d]">
        <Loader2 className="h-7 w-7 animate-spin" />
      </div>
    );
  }

  // Gate 1: Signed out
  if (!user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#0b0c0e] px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-[#24282e] bg-[#141619] p-7 shadow-2xl">
          <div className="flex items-center justify-between">
            <img
              src="/tcd-logo-white.png"
              alt="TCD"
              width={600}
              height={209}
              decoding="async"
              className="h-6 w-auto select-none object-contain"
            />
            <Lock className="h-5 w-5 text-[#c8f31d]" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-white">Admin Access</h1>
          <p className="mt-1.5 text-sm text-[#9ca3af]">
            Sign in with the designated TRENDCALLDOOM administrator account to upload movies and manage users.
          </p>

          <button
            type="button"
            onClick={handleAdminGoogleLogin}
            disabled={loginBusy}
            className="mt-6 flex min-h-[46px] w-full items-center justify-center gap-3 rounded-full bg-white px-5 text-sm font-semibold text-[#0b0c0e] transition-colors hover:bg-[#f3f4f6] disabled:opacity-60"
          >
            {loginBusy && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>Sign in with Google</span>
          </button>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-[#24282e]" />
            <span className="text-[11px] font-semibold tracking-wider text-[#9ca3af]">OR EMAIL</span>
            <div className="h-px flex-1 bg-[#24282e]" />
          </div>

          <form onSubmit={handleAdminEmailLogin} className="space-y-3">
            <input
              type="email"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              placeholder="Admin email"
              required
              autoComplete="email"
              className="min-h-[44px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3.5 text-sm text-white placeholder-[#9ca3af] focus:border-[#c8f31d] focus:outline-none"
            />
            <input
              type="password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              placeholder="Password"
              required
              autoComplete="current-password"
              className="min-h-[44px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3.5 text-sm text-white placeholder-[#9ca3af] focus:border-[#c8f31d] focus:outline-none"
            />

            {loginError && (
              <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginBusy}
              className="flex min-h-[46px] w-full items-center justify-center rounded-full border border-[#c8f31d] bg-[#c8f31d] px-5 text-sm font-bold text-[#0b0c0e] transition-colors hover:bg-[#d7ff36] disabled:opacity-60"
            >
              Sign In
            </button>
          </form>

          <button
            type="button"
            onClick={onExit}
            className="mt-6 flex w-full items-center justify-center gap-2 text-xs font-semibold text-[#9ca3af] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to TRENDCALLDOOM</span>
          </button>
        </div>
      </div>
    );
  }

  // Gate 2: Non-admin viewer
  if (!isAdmin) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#0b0c0e] px-4 py-12 text-center">
        <div className="w-full max-w-md rounded-2xl border border-[#24282e] bg-[#141619] p-7">
          <ShieldAlert className="mx-auto h-10 w-10 text-[#c8f31d]" />
          <h1 className="mt-4 font-display text-2xl font-bold text-white">Access Restricted</h1>
          <p className="mt-2 text-sm text-[#9ca3af]">
            Signed in as <span className="font-semibold text-white">{user.email}</span>.
            {!user.emailVerified
              ? ' Please verify your email address first.'
              : ' This account has read-only viewer access.'}
          </p>
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={onExit}
              className="min-h-[44px] rounded-full border border-[#24282e] px-5 text-xs font-semibold text-white hover:border-white/40"
            >
              Back to Site
            </button>
            <button
              type="button"
              onClick={() => void logOut()}
              className="min-h-[44px] rounded-full border border-[#c8f31d] px-5 text-xs font-bold text-[#c8f31d] hover:bg-[#c8f31d] hover:text-[#0b0c0e]"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0c0e] text-[#f8fafc]">
      {/* Admin Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#24282e] bg-[#0b0c0e]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <img
              src="/tcd-logo-white.png"
              alt="TCD"
              width={600}
              height={209}
              decoding="async"
              className="h-5 w-auto select-none object-contain"
            />
            <span className="h-4 w-px bg-[#24282e]" />
            <span className="font-display text-sm font-semibold text-[#c8f31d]">Studio Admin</span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={onExit}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#24282e] px-3.5 text-xs font-semibold text-white/90 hover:border-white/40"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">View Site</span>
            </button>
            <button
              type="button"
              onClick={() => void logOut()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#24282e] px-3.5 text-xs font-semibold text-[#9ca3af] hover:border-[#c8f31d] hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-3 py-6 sm:px-6 sm:py-8 lg:px-8">
        {/* Heading + Primary CTA */}
        <div className="flex flex-col gap-3.5 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Database & Studio Console
            </h1>
            <p className="mt-1 truncate text-xs text-[#9ca3af] sm:text-sm">
              {user.email} · Live real-time sync active across all devices.
            </p>
          </div>
          {activeTab === 'movies' && (
            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
              {movies.length === 0 && !loadingMovies && (
                <button
                  type="button"
                  onClick={handleImportStarterCatalog}
                  disabled={importingStarter}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-[#24282e] bg-[#141619] px-4 text-xs font-semibold text-white hover:border-[#c8f31d] disabled:opacity-60 sm:min-h-[44px] sm:px-5"
                >
                  {importingStarter ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#c8f31d]" />
                  ) : (
                    <DownloadCloud className="h-4 w-4 text-[#c8f31d]" />
                  )}
                  <span>Import 5 Starter Titles</span>
                </button>
              )}
              <button
                type="button"
                onClick={openCreateForm}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full bg-[#c8f31d] px-5 text-xs font-bold text-[#0b0c0e] transition-colors hover:bg-[#d7ff36] sm:min-h-[44px] sm:w-auto sm:px-6"
              >
                <Plus className="h-4 w-4" />
                <span>Add Movie</span>
              </button>
            </div>
          )}
        </div>

        {/* 3 Clean Scrollable Admin Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Admin sections"
          className="no-scrollbar -mx-3 mt-5 flex flex-nowrap gap-2 overflow-x-auto border-b border-[#24282e] px-3 pb-3.5 sm:mx-0 sm:mt-7 sm:px-0 sm:pb-4"
        >
          {(
            [
              { id: 'movies', label: 'Movies & Uploads', icon: Film, count: movies.length },
              { id: 'users', label: 'Users & Access', icon: Users, count: mergedUsers.length },
              {
                id: 'subscriptions',
                label: 'Subscriptions',
                icon: CreditCard,
                count: overview?.activeSubscribers ?? 0,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={active}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id !== 'movies') void loadOverview();
                }}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-xs font-semibold transition-colors sm:min-h-[42px] sm:gap-2 sm:px-5 ${
                  active
                    ? 'bg-[#c8f31d] text-[#0b0c0e]'
                    : 'border border-[#24282e] bg-[#141619] text-[#d1d5db] hover:border-[#c8f31d]/60 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
                <span className="tabular-nums opacity-75">({tab.count})</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: MOVIES & UPLOADS */}
        {activeTab === 'movies' && (
          <>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:mt-6 sm:grid-cols-4 sm:gap-4">
              {[
                { label: 'Total Titles', value: stats.total },
                { label: 'Published Live', value: stats.published },
                { label: 'Featured Hero', value: stats.featured },
                {
                  label: 'Uploaded Storage',
                  value: formatBytes(overview?.storageStats.totalBytes ?? 0),
                },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  className="rounded-xl border border-[#24282e] bg-[#141619] px-3.5 py-3 sm:px-5 sm:py-4"
                >
                  <p className="text-[11px] font-medium text-[#9ca3af] sm:text-xs">{kpi.label}</p>
                  <p className="mt-1 font-display text-xl font-bold tabular-nums text-white sm:text-3xl">
                    {kpi.value}
                  </p>
                </div>
              ))}
            </div>

            {/* Live 16:9 Hero Auto-Trailer Carousel Manager */}
            <div className="mt-6 rounded-2xl border border-[#24282e] bg-[#141619] p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-bold text-white sm:text-base">
                    Hero Auto-Trailer Carousel ({featuredHeroMovies.length})
                  </h2>
                  <p className="mt-0.5 text-[11px] text-[#9ca3af] sm:text-xs">
                    Star any movie below to feature it in the home 16:9 carousel. Movies with a Trailer URL or Cloudflare R2 MP4 preview automatically.
                  </p>
                </div>
              </div>

              {featuredHeroMovies.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-[#24282e] bg-[#0b0c0e] px-4 py-5 text-center text-xs text-[#9ca3af]">
                  No titles starred yet — click the star icon on any movie to add it to the auto-sliding Hero showcase.
                </p>
              ) : (
                <div className="no-scrollbar mt-4 flex gap-3 overflow-x-auto pb-1">
                  {featuredHeroMovies.map((slide) => {
                    const hasPreview = Boolean(
                      slide.trailerUrl?.trim() ||
                        (slide.videoUrl &&
                          isDirectVideoPath(slide.videoUrl) &&
                          slide.videoUrl.startsWith('https://')),
                    );
                    return (
                      <div
                        key={`hero_mgr_${slide.id}`}
                        className="group w-[220px] shrink-0 overflow-hidden rounded-xl border border-[#24282e] bg-[#0b0c0e] transition-colors hover:border-[#c8f31d]/60 sm:w-[248px]"
                      >
                        <div className="relative aspect-video w-full overflow-hidden bg-[#1b1e23]">
                          <img
                            src={slide.backdropUrl || slide.posterUrl}
                            alt={slide.title}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                          <span
                            className={`absolute top-2 left-2 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              hasPreview
                                ? 'bg-[#c8f31d] text-[#0b0c0e]'
                                : 'bg-[#0b0c0e]/80 text-[#d1d5db]'
                            }`}
                          >
                            {hasPreview ? 'Auto-Trailer' : 'Image Only'}
                          </span>
                          <p className="absolute right-2.5 bottom-2 left-2.5 truncate font-display text-xs font-bold text-white">
                            {slide.title}
                          </p>
                        </div>
                        <div className="flex items-center justify-between gap-2 p-2">
                          <button
                            type="button"
                            onClick={() => openEditForm(slide)}
                            className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg border border-[#24282e] text-[11px] font-semibold text-[#e5e7eb] transition-colors hover:border-[#c8f31d] hover:text-[#c8f31d]"
                          >
                            <Edit3 className="h-3 w-3" />
                            <span>Edit Trailer</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleFeatured(slide)}
                            title="Remove from Hero"
                            className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-[#24282e] text-[#c8f31d] transition-colors hover:border-red-500/60 hover:text-red-400"
                          >
                            <Star className="h-3.5 w-3.5 fill-current" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="mt-6 flex items-center gap-3 rounded-xl border border-[#24282e] bg-[#141619] px-4 focus-within:border-[#c8f31d]">
              <Search className="h-4 w-4 text-[#9ca3af]" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter uploaded titles by name, genre, or year..."
                className="min-h-[46px] w-full bg-transparent text-sm text-white placeholder-[#9ca3af] focus:outline-none"
              />
            </div>

            <div className="mt-6">
              {loadingMovies ? (
                <div className="flex items-center justify-center rounded-xl border border-[#24282e] bg-[#141619] py-16">
                  <Loader2 className="h-6 w-6 animate-spin text-[#c8f31d]" />
                </div>
              ) : filteredMovies.length === 0 ? (
                <div className="rounded-xl border border-[#24282e] bg-[#141619] px-6 py-16 text-center">
                  <p className="font-display text-lg font-semibold text-white">
                    No uploaded movies yet
                  </p>
                  <p className="mt-1.5 text-sm text-[#9ca3af]">
                    Click Add Movie to paste a Cloudflare R2 direct video URL or embed link.
                  </p>
                </div>
              ) : (
                <>
                  {/* Mobile Touch-Friendly Card List */}
                  <div className="grid gap-3 md:hidden">
                    {filteredMovies.map((movie) => {
                      const isUploaded =
                        movie.mediaSource === 'upload' || movie.embedProvider === 'upload';
                      return (
                        <div
                          key={`mob_${movie.id}`}
                          className="rounded-xl border border-[#24282e] bg-[#141619] p-3"
                        >
                          <div className="flex gap-3">
                            <img
                              src={movie.posterUrl}
                              alt={movie.title}
                              referrerPolicy="no-referrer"
                              className="h-20 w-14 shrink-0 rounded-lg bg-[#0b0c0e] object-cover"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <p className="truncate font-display text-sm font-bold text-white">
                                  {movie.title}
                                </p>
                                <span
                                  className={`shrink-0 text-[10px] font-bold ${
                                    movie.isPublished ? 'text-[#c8f31d]' : 'text-[#9ca3af]'
                                  }`}
                                >
                                  {movie.isPublished ? 'Live' : 'Draft'}
                                </span>
                              </div>
                              <p className="mt-0.5 text-[11px] tabular-nums text-[#9ca3af]">
                                {movie.releaseYear} · {movie.quality} · ★ {movie.rating.toFixed(1)}
                              </p>
                              <p className="mt-1 text-[11px] text-[#d1d5db]">
                                <span className={isUploaded ? 'font-semibold text-[#c8f31d]' : ''}>
                                  {isUploaded ? 'Cloudflare R2' : movie.embedProvider.toUpperCase()}
                                </span>
                                {movie.trailerUrl ? ' · Trailer Ready' : ''}
                                {movie.isFeatured ? ' · In Hero' : ''}
                              </p>
                              <p className="mt-0.5 text-[10px] font-medium text-[#9ca3af]">
                                {(movie.accessTier ?? (movie.isPremium ? 'premium' : 'free')) ===
                                'exclusive_999'
                                  ? '₹999 Exclusive'
                                  : movie.isPremium
                                    ? 'Premium ₹99+'
                                    : 'Free'}
                              </p>
                            </div>
                          </div>
                          <div className="mt-3 grid grid-cols-4 gap-2 border-t border-[#24282e] pt-2.5">
                            <button
                              type="button"
                              onClick={() => void handleToggleFeatured(movie)}
                              className={`flex min-h-[38px] items-center justify-center gap-1 rounded-lg border text-[11px] font-semibold ${
                                movie.isFeatured
                                  ? 'border-[#c8f31d] bg-[#c8f31d]/15 text-[#c8f31d]'
                                  : 'border-[#24282e] text-[#9ca3af]'
                              }`}
                            >
                              <Star className={`h-3.5 w-3.5 ${movie.isFeatured ? 'fill-current' : ''}`} />
                              <span>Hero</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleTogglePublished(movie)}
                              className="flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-[#24282e] text-[11px] font-semibold text-[#d1d5db]"
                            >
                              {movie.isPublished ? (
                                <Eye className="h-3.5 w-3.5" />
                              ) : (
                                <EyeOff className="h-3.5 w-3.5" />
                              )}
                              <span>{movie.isPublished ? 'Live' : 'Draft'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditForm(movie)}
                              className="flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-[#24282e] text-[11px] font-semibold text-[#d1d5db]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(movie)}
                              className="flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-[#24282e] text-[11px] font-semibold text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Del</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Table */}
                  <div className="hidden overflow-x-auto rounded-xl border border-[#24282e] bg-[#141619] md:block">
                    <table className="w-full min-w-[700px] text-left text-sm">
                    <thead className="border-b border-[#24282e] text-xs font-semibold text-[#9ca3af]">
                      <tr>
                        <th className="px-4 py-3.5">Title</th>
                        <th className="px-4 py-3.5">Source</th>
                        <th className="px-4 py-3.5">Lang / Year</th>
                        <th className="px-4 py-3.5">Status & Tier</th>
                        <th className="px-4 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#24282e]">
                      {filteredMovies.map((movie) => {
                        const isUploaded =
                          movie.mediaSource === 'upload' || movie.embedProvider === 'upload';
                        return (
                          <tr key={movie.id} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-3">
                                <img
                                  src={movie.posterUrl}
                                  alt={movie.title}
                                  referrerPolicy="no-referrer"
                                  className="h-14 w-10 shrink-0 rounded object-cover bg-[#0b0c0e]"
                                />
                                <div className="min-w-0">
                                  <p className="truncate font-display font-semibold text-white">
                                    {movie.title}
                                  </p>
                                  <p className="truncate text-xs text-[#9ca3af]">
                                    {movie.quality} · {movie.duration} · ★ {movie.rating.toFixed(1)}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-xs text-[#d1d5db]">
                              <p className={isUploaded ? 'font-semibold text-[#c8f31d]' : ''}>
                                {isUploaded ? 'Cloudflare R2' : movie.embedProvider.toUpperCase()}
                              </p>
                              {movie.videoSizeBytes ? (
                                <p className="text-[11px] tabular-nums text-[#9ca3af]">
                                  {formatBytes(movie.videoSizeBytes)}
                                </p>
                              ) : null}
                              {movie.trailerUrl && (
                                <p className="text-[10px] text-[#9ca3af]">+ Free Trailer</p>
                              )}
                            </td>
                            <td className="px-4 py-3 text-xs tabular-nums text-[#d1d5db]">
                              {movie.language === 'BOTH' ? 'EN / HI' : movie.language} · {movie.releaseYear}
                            </td>
                            <td className="px-4 py-3 text-xs font-semibold">
                              <span className={movie.isPublished ? 'text-[#c8f31d]' : 'text-[#9ca3af]'}>
                                {movie.isPublished ? 'Published' : 'Draft'}
                              </span>
                              {movie.isFeatured && <span className="ml-2 text-white">· Hero</span>}
                              <p className="mt-0.5 text-[10px] font-medium text-[#9ca3af]">
                                {(movie.accessTier ?? (movie.isPremium ? 'premium' : 'free')) === 'exclusive_999'
                                  ? '₹999 Exclusive'
                                  : movie.isPremium
                                    ? 'Premium ₹99+'
                                    : 'Free'}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleToggleFeatured(movie)}
                                  title={movie.isFeatured ? 'Remove from Hero' : 'Feature in Hero'}
                                  className={`flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border transition-colors ${
                                    movie.isFeatured
                                      ? 'border-[#c8f31d] bg-[#c8f31d]/15 text-[#c8f31d]'
                                      : 'border-[#24282e] text-[#9ca3af] hover:border-white/40 hover:text-white'
                                  }`}
                                >
                                  <Star className={`h-4 w-4 ${movie.isFeatured ? 'fill-current' : ''}`} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleTogglePublished(movie)}
                                  title={movie.isPublished ? 'Hide as Draft' : 'Publish Live'}
                                  className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[#24282e] text-[#9ca3af] hover:border-white/40 hover:text-white"
                                >
                                  {movie.isPublished ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditForm(movie)}
                                  title="Edit title"
                                  className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[#24282e] text-[#9ca3af] hover:border-[#c8f31d] hover:text-[#c8f31d]"
                                >
                                  <Edit3 className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(movie)}
                                  title="Delete title"
                                  className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[#24282e] text-[#9ca3af] hover:border-red-500/60 hover:text-red-400"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {/* TAB 2: USERS & ACCESS */}
        {activeTab === 'users' && (
          <div className="mt-6 space-y-6">
            <div className="flex items-center gap-3 rounded-xl border border-[#24282e] bg-[#141619] px-4 focus-within:border-[#c8f31d]">
              <Search className="h-4 w-4 text-[#9ca3af]" />
              <input
                type="search"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search registered viewers by name or email..."
                className="min-h-[46px] w-full bg-transparent text-sm text-white placeholder-[#9ca3af] focus:outline-none"
              />
            </div>

            {mergedUsers.length === 0 ? (
              <div className="rounded-xl border border-[#24282e] bg-[#141619] px-6 py-16 text-center">
                <p className="font-display text-lg font-semibold text-white">No viewers registered yet</p>
                <p className="mt-1.5 text-sm text-[#9ca3af]">
                  Verified viewers who sign in with Google or Email will appear here live.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[#24282e] bg-[#141619]">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead className="border-b border-[#24282e] text-xs font-semibold text-[#9ca3af]">
                    <tr>
                      <th className="px-4 py-3.5">Viewer</th>
                      <th className="px-4 py-3.5">Language</th>
                      <th className="px-4 py-3.5">Current Plan</th>
                      <th className="px-4 py-3.5 text-right">Manual Access Override</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#24282e]">
                    {mergedUsers.map((viewer) => (
                      <tr key={viewer.uid} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3.5">
                          <p className="font-display font-semibold text-white">{viewer.displayName}</p>
                          <p className="text-xs text-[#9ca3af]">{viewer.email}</p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[#d1d5db]">{viewer.preferredLanguage}</td>
                        <td className="px-4 py-3.5 text-xs font-semibold">
                          <span className={viewer.activePlanId ? 'text-[#c8f31d]' : 'text-[#9ca3af]'}>
                            {viewer.activePlanName || 'Free Viewer'}
                          </span>
                          {viewer.unlockedCount > 0 && (
                            <span className="ml-2 text-[#d1d5db]">
                              · {viewer.unlockedCount} movie unlocked
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <select
                            disabled={grantBusyUid === viewer.uid}
                            value={viewer.activePlanId || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (!val) return;
                              void handleGrantPlan(viewer.uid, viewer.email, val);
                            }}
                            className="min-h-[36px] rounded-lg border border-[#24282e] bg-[#0b0c0e] px-2.5 text-xs text-white focus:border-[#c8f31d] focus:outline-none"
                          >
                            <option value="">Change Plan...</option>
                            {PREMIUM_PLANS.map((plan) => (
                              <option key={plan.id} value={plan.id}>
                                Grant {plan.name} ({formatInr(plan.priceInr)})
                              </option>
                            ))}
                            {viewer.activePlanId && <option value="revoke">Revoke Plan</option>}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: SUBSCRIPTIONS & PAYMENTS */}
        {activeTab === 'subscriptions' && (
          <div className="mt-6 space-y-6">
            {loadingOverview ? (
              <div className="flex justify-center py-14">
                <Loader2 className="h-6 w-6 animate-spin text-[#c8f31d]" />
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div className="rounded-xl border border-[#24282e] bg-[#141619] px-5 py-4">
                    <p className="text-xs text-[#9ca3af]">Total Revenue</p>
                    <p className="mt-1 font-display text-3xl font-bold tabular-nums text-[#c8f31d]">
                      {formatInr(overview?.totalRevenueInr ?? 0)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#24282e] bg-[#141619] px-5 py-4">
                    <p className="text-xs text-[#9ca3af]">Active Subscribers</p>
                    <p className="mt-1 font-display text-3xl font-bold tabular-nums text-white">
                      {overview?.activeSubscribers ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#24282e] bg-[#141619] px-5 py-4">
                    <p className="text-xs text-[#9ca3af]">Uploaded Media Files</p>
                    <p className="mt-1 font-display text-3xl font-bold tabular-nums text-white">
                      {(overview?.storageStats.videoCount ?? 0) +
                        (overview?.storageStats.trailerCount ?? 0) +
                        (overview?.storageStats.posterCount ?? 0)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#24282e] bg-[#141619] px-5 py-4">
                    <p className="text-xs text-[#9ca3af] inline-flex items-center gap-1">
                      <HardDrive className="h-3.5 w-3.5 text-[#c8f31d]" /> Disk Used
                    </p>
                    <p className="mt-1 font-display text-3xl font-bold tabular-nums text-white">
                      {formatBytes(overview?.storageStats.totalBytes ?? 0)}
                    </p>
                  </div>
                </div>

                {/* Plan Breakdown */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {PREMIUM_PLANS.map((plan) => (
                    <div
                      key={plan.id}
                      className="rounded-xl border border-[#24282e] bg-[#141619] px-4 py-3"
                    >
                      <p className="text-xs text-[#9ca3af]">{plan.name}</p>
                      <p className="mt-1 flex items-baseline justify-between">
                        <span className="font-display text-xl font-bold tabular-nums text-white">
                          {overview?.planCounts[plan.id] ?? 0}
                        </span>
                        <span className="text-xs font-semibold text-[#c8f31d]">
                          {formatInr(plan.priceInr)}
                        </span>
                      </p>
                    </div>
                  ))}
                </div>

                {/* Payment Ledger */}
                <div className="overflow-x-auto rounded-xl border border-[#24282e] bg-[#141619]">
                  <div className="border-b border-[#24282e] px-4 py-3 text-xs font-semibold text-[#d1d5db]">
                    Recent Verified Payments & Grants
                  </div>
                  {(overview?.orders.length ?? 0) === 0 ? (
                    <p className="px-4 py-12 text-center text-sm text-[#9ca3af]">
                      No completed payments recorded yet.
                    </p>
                  ) : (
                    <table className="w-full min-w-[660px] text-left text-xs">
                      <thead className="border-b border-[#24282e] text-[#9ca3af]">
                        <tr>
                          <th className="px-4 py-3">User</th>
                          <th className="px-4 py-3">Item</th>
                          <th className="px-4 py-3">Source</th>
                          <th className="px-4 py-3">Amount</th>
                          <th className="px-4 py-3">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#24282e] text-[#e5e7eb]">
                        {overview?.orders.map((order) => (
                          <tr key={order.orderId}>
                            <td className="px-4 py-3">{order.email || order.uid}</td>
                            <td className="px-4 py-3 font-semibold text-white">{order.itemId}</td>
                            <td className="px-4 py-3 uppercase text-[#9ca3af]">
                              {order.source === 'admin_grant'
                                ? 'Admin Grant'
                                : order.source === 'razorpay'
                                  ? 'Razorpay'
                                  : 'FamGateway UPI'}
                            </td>
                            <td className="px-4 py-3 font-bold tabular-nums text-[#c8f31d]">
                              {formatInr(order.amountInr)}
                            </td>
                            <td className="px-4 py-3 tabular-nums text-[#9ca3af]">
                              {order.paidAt ? new Date(order.paidAt).toLocaleDateString('en-IN') : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {/* ADD / EDIT MOVIE MODAL (WITH IMDb/TMDb AUTO-FILL + DIRECT DEVICE CHUNKED UPLOADER) */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b0c0e]/85 p-2.5 backdrop-blur-sm sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="tcd-fade-up max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#24282e] bg-[#141619] p-4 shadow-2xl sm:p-6">
            <div className="flex items-center justify-between border-b border-[#24282e] pb-3.5 sm:pb-4">
              <h2 className="font-display text-lg font-bold text-white sm:text-xl">
                {editingId ? 'Edit Title' : 'Add Movie'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  trailerAbortRef.current?.abort();
                  setFormOpen(false);
                }}
                aria-label="Close form"
                className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-full text-[#9ca3af] hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMovie} className="mt-4 space-y-4 sm:mt-5 sm:space-y-5">
              {/* IMDb / TMDb Auto-Fill Lookup (keys stay strictly on server) */}
              <div className="rounded-xl border border-[#24282e] bg-[#0b0c0e] p-3.5 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white">
                    Auto-Fill from IMDb / TMDb
                  </span>
                  <span className="text-[10px] font-semibold text-[#9ca3af]">
                    {metadataStatus?.configured
                      ? [
                          metadataStatus.tmdbConfigured ? 'TMDb Connected' : null,
                          metadataStatus.omdbConfigured ? 'OMDb Connected' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : 'Add TMDB_API_KEY / OMDB_API_KEY in Secrets'}
                  </span>
                </div>

                <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={metaQuery}
                    onChange={(e) => setMetaQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSearchMetadata();
                      }
                    }}
                    placeholder="Movie name or IMDb ID (e.g. tt0468569)"
                    className="min-h-[42px] flex-1 rounded-lg border border-[#24282e] bg-[#141619] px-3 text-xs text-white placeholder-[#9ca3af] focus:border-[#c8f31d] focus:outline-none sm:text-sm"
                  />
                  <button
                    type="button"
                    disabled={metaSearching}
                    onClick={() => void handleSearchMetadata()}
                    className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-full border border-[#c8f31d] px-5 text-xs font-bold text-[#c8f31d] transition-colors hover:bg-[#c8f31d] hover:text-[#0b0c0e] disabled:opacity-60"
                  >
                    {metaSearching ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Search className="h-3.5 w-3.5" />
                    )}
                    <span>Fetch Info</span>
                  </button>
                </div>

                {metaNotice && (
                  <p className="mt-2 text-xs text-[#d1d5db]">{metaNotice}</p>
                )}

                {metaResults.length > 0 && (
                  <div className="mt-3 max-h-60 space-y-2 overflow-y-auto pr-1">
                    {metaResults.map((item) => {
                      const key = `${item.provider}:${item.id}`;
                      const applying = metaApplyingId === key;
                      return (
                        <div
                          key={key}
                          className="flex items-center justify-between gap-3 rounded-lg border border-[#24282e] bg-[#141619] p-2.5"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            {item.posterUrl ? (
                              <img
                                src={item.posterUrl}
                                alt={item.title}
                                referrerPolicy="no-referrer"
                                className="h-12 w-8 shrink-0 rounded object-cover bg-[#0b0c0e]"
                              />
                            ) : (
                              <div className="flex h-12 w-8 shrink-0 items-center justify-center rounded bg-[#0b0c0e] text-[#c8f31d]">
                                <Film className="h-4 w-4" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-display text-xs font-semibold text-white sm:text-sm">
                                {item.title}
                              </p>
                              <p className="truncate text-[11px] text-[#9ca3af] tabular-nums">
                                {item.year || '—'} · {item.provider === 'tmdb' ? 'TMDb' : 'OMDb'}
                                {typeof item.rating === 'number' ? ` · ★ ${item.rating.toFixed(1)}` : ''}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(metaApplyingId)}
                            onClick={() => void handleApplyMetadata(item)}
                            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-full bg-[#c8f31d] px-3.5 text-[11px] font-bold text-[#0b0c0e] hover:bg-[#d7ff36] disabled:opacity-60"
                          >
                            {applying && <Loader2 className="h-3 w-3 animate-spin" />}
                            <span>Use</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Source Mode Toggle: Cloudflare R2 Direct URL vs Embed Link */}
              <div>
                <span className="text-xs font-semibold text-[#d1d5db]">Video Source *</span>
                <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-xl bg-[#0b0c0e] p-1 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, sourceMode: 'upload' }))}
                    className={`flex min-h-[42px] items-center justify-center gap-2 rounded-lg text-xs font-bold transition-colors ${
                      form.sourceMode === 'upload'
                        ? 'bg-[#c8f31d] text-[#0b0c0e]'
                        : 'text-[#9ca3af] hover:text-white'
                    }`}
                  >
                    <Cloud className="h-4 w-4" />
                    <span>Cloudflare R2 URL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, sourceMode: 'embed' }))}
                    className={`flex min-h-[42px] items-center justify-center gap-2 rounded-lg text-xs font-bold transition-colors ${
                      form.sourceMode === 'embed'
                        ? 'bg-[#c8f31d] text-[#0b0c0e]'
                        : 'text-[#9ca3af] hover:text-white'
                    }`}
                  >
                    <Link2 className="h-4 w-4" />
                    <span>Embed Link (YT / Drive)</span>
                  </button>
                </div>
              </div>

              {/* Direct Cloudflare R2 Public Video URL Input */}
              {form.sourceMode === 'upload' ? (
                <div className="rounded-xl border border-[#24282e] bg-[#0b0c0e] p-4 transition-colors focus-within:border-[#c8f31d]/70">
                  <label className="block">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">
                        Cloudflare R2 Direct Video URL (MP4, WebM, MOV) *
                      </span>
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-[#c8f31d]">
                        Native TCDPlayer
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#9ca3af]">
                      Paste your public Cloudflare R2 link — saved directly to Firestore so movies always play across restarts.
                    </p>
                    <input
                      type="url"
                      value={form.uploadedVideoUrl}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          uploadedVideoUrl: e.target.value,
                          videoFileId: '',
                          videoSizeBytes: 0,
                          videoMimeType: '',
                        }))
                      }
                      placeholder="https://pub-xxxxxxxx.r2.dev/movie.mp4"
                      autoComplete="off"
                      spellCheck={false}
                      className="mt-2.5 min-h-[44px] w-full rounded-lg border border-[#24282e] bg-[#141619] px-3.5 text-sm text-white placeholder-[#6b7280] transition-colors focus:border-[#c8f31d] focus:outline-none"
                    />
                  </label>

                  {form.uploadedVideoUrl.trim() && (
                    <div className="mt-2.5 flex items-center gap-2 text-xs">
                      {detectedR2Video?.provider === 'upload' ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#c8f31d]" />
                          <span className="truncate font-medium text-[#c8f31d]">
                            Valid direct video URL detected — ready to stream in TCDPlayer
                          </span>
                        </>
                      ) : detectedR2Video ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#d1d5db]" />
                          <span className="truncate text-[#d1d5db]">
                            Detected {detectedR2Video.provider.toUpperCase()} HTTPS link: {detectedR2Video.embedUrl}
                          </span>
                        </>
                      ) : (
                        <span className="text-red-400">
                          Enter a valid public HTTPS URL (e.g., https://pub-xxxxxxxx.r2.dev/movie.mp4).
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block">
                    <span className="text-xs font-semibold text-[#d1d5db]">
                      Video Embed Link or &lt;iframe&gt; Snippet (YouTube, Google Drive, HTTPS) *
                    </span>
                    <input
                      type="text"
                      value={form.rawEmbedInput}
                      onChange={(e) => setForm({ ...form, rawEmbedInput: e.target.value })}
                      placeholder="https://www.youtube.com/watch?v=... or https://drive.google.com/file/d/.../view"
                      className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm text-white focus:border-[#c8f31d] focus:outline-none"
                    />
                  </label>
                  {form.rawEmbedInput.trim() && (
                    <p className={`mt-1.5 text-xs ${detectedEmbed ? 'text-[#c8f31d]' : 'text-red-400'}`}>
                      {detectedEmbed
                        ? `Detected ${detectedEmbed.provider.toUpperCase()} embed: ${detectedEmbed.embedUrl}`
                        : 'Must be a valid HTTPS YouTube, Google Drive, or iframe URL.'}
                    </p>
                  )}
                </div>
              )}

              {/* Optional Free Trailer Upload or Link */}
              <div className="rounded-xl border border-[#24282e] bg-[#0b0c0e] p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-xs font-semibold text-[#d1d5db]">
                    Optional Free Trailer (Clip Upload or YouTube Link)
                  </span>
                  <label className="inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[#24282e] px-3.5 text-[11px] font-semibold text-white hover:border-[#c8f31d]">
                    <Film className="h-3.5 w-3.5 text-[#c8f31d]" />
                    <span>{trailerUploading ? 'Uploading...' : 'Upload Trailer Clip'}</span>
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,video/x-m4v"
                      className="sr-only"
                      disabled={trailerUploading}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadTrailerFile(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                <input
                  type="text"
                  value={form.trailerInput}
                  onChange={(e) => setForm({ ...form, trailerInput: e.target.value })}
                  placeholder="Optional YouTube trailer link or auto-filled uploaded trailer clip"
                  className="mt-2.5 min-h-[40px] w-full rounded-lg border border-[#24282e] bg-[#141619] px-3 text-xs text-white focus:border-[#c8f31d] focus:outline-none"
                />
                {trailerUploading && trailerProgress && (
                  <p className="mt-2 text-[11px] tabular-nums text-[#c8f31d]">
                    Trailer upload {trailerProgress.percent}% ({formatBytes(trailerProgress.uploadedBytes)})
                  </p>
                )}
                {heroTrailerPreviewUrl && (
                  <div className="mt-3 overflow-hidden rounded-lg border border-[#24282e] bg-black">
                    <div className="flex items-center justify-between border-b border-[#24282e] bg-[#141619] px-3 py-1.5 text-[10px] font-semibold text-[#c8f31d]">
                      <span>Live Hero Auto-Trailer Preview (muted loop)</span>
                      <span className="text-[#9ca3af] uppercase">{heroTrailerPreviewUrl.type}</span>
                    </div>
                    <div className="aspect-video w-full">
                      {heroTrailerPreviewUrl.type === 'video' ? (
                        <video
                          key={heroTrailerPreviewUrl.url}
                          src={heroTrailerPreviewUrl.url}
                          muted
                          autoPlay
                          loop
                          playsInline
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <iframe
                          key={heroTrailerPreviewUrl.url}
                          src={heroTrailerPreviewUrl.url}
                          title="Admin trailer preview"
                          allow="autoplay; encrypted-media"
                          className="h-full w-full border-0"
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Poster Upload + URL */}
              <div className="rounded-xl border border-[#24282e] bg-[#0b0c0e] p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <img
                    src={form.posterUrl}
                    alt="Poster preview"
                    className="h-24 w-[72px] shrink-0 rounded-lg border border-[#24282e] object-cover bg-[#141619]"
                  />
                  <div className="flex-1 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#d1d5db]">Poster Artwork *</span>
                      <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full border border-[#c8f31d]/70 px-3.5 text-[11px] font-semibold text-[#c8f31d] hover:bg-[#c8f31d] hover:text-[#0b0c0e]">
                        {posterUploading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ImagePlus className="h-3.5 w-3.5" />
                        )}
                        <span>Upload from Device</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="sr-only"
                          disabled={posterUploading}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void handleUploadPosterFile(file);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                    <input
                      type="text"
                      required
                      value={form.posterUrl}
                      onChange={(e) => setForm({ ...form, posterUrl: e.target.value })}
                      placeholder="https://... or uploaded poster path"
                      className="min-h-[40px] w-full rounded-lg border border-[#24282e] bg-[#141619] px-3 text-xs text-white focus:border-[#c8f31d] focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {GENERATED_POSTER_OPTIONS.map((opt) => (
                        <button
                          key={opt.url}
                          type="button"
                          onClick={() => setForm({ ...form, posterUrl: opt.url, posterFileId: '' })}
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                            form.posterUrl === opt.url
                              ? 'border-[#c8f31d] bg-[#c8f31d]/15 text-[#c8f31d]'
                              : 'border-[#24282e] text-[#9ca3af] hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Custom 16:9 Hero Banner Upload + URL */}
              <div className="rounded-xl border border-[#24282e] bg-[#0b0c0e] p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <div className="aspect-video w-full shrink-0 overflow-hidden rounded-lg border border-[#24282e] bg-[#141619] sm:w-44">
                    {form.backdropUrl ? (
                      <img
                        src={form.backdropUrl}
                        alt="16:9 hero banner preview"
                        className="h-full w-full object-cover object-center"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[10px] text-[#6b7280]">
                        16:9 Preview
                      </div>
                    )}
                  </div>
                  <div className="flex-1 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-semibold text-[#d1d5db]">
                          16:9 Hero Banner Image
                        </span>
                        <p className="text-[10px] text-[#9ca3af]">
                          Shown in the home 16:9 rotating carousel when starred.
                        </p>
                      </div>
                      <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full border border-[#c8f31d]/70 px-3.5 text-[11px] font-semibold text-[#c8f31d] hover:bg-[#c8f31d] hover:text-[#0b0c0e]">
                        {bannerUploading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ImagePlus className="h-3.5 w-3.5" />
                        )}
                        <span>{bannerUploading ? 'Uploading...' : 'Upload 16:9 Banner'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="sr-only"
                          disabled={bannerUploading}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void handleUploadBannerFile(file);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                    <input
                      type="text"
                      value={form.backdropUrl}
                      onChange={(e) => setForm({ ...form, backdropUrl: e.target.value })}
                      placeholder="https://... or upload a 16:9 banner from your device"
                      className="min-h-[40px] w-full rounded-lg border border-[#24282e] bg-[#141619] px-3 text-xs text-white focus:border-[#c8f31d] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Metadata Grid */}
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block sm:col-span-2">
                  <span className="text-xs font-semibold text-[#d1d5db]">Title *</span>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="e.g., Shadow Circuit"
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm text-white focus:border-[#c8f31d] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-semibold text-[#d1d5db]">Category *</span>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value as MediaCategory })}
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm text-white focus:border-[#c8f31d] focus:outline-none"
                  >
                    <option value="movie">Movie</option>
                    <option value="tv_show">TV Show</option>
                    <option value="web_series">Web Series</option>
                    <option value="anime">Anime</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-semibold text-[#d1d5db]">Language *</span>
                  <select
                    value={form.language}
                    onChange={(e) => setForm({ ...form, language: e.target.value as MediaLanguage })}
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm text-white focus:border-[#c8f31d] focus:outline-none"
                  >
                    <option value="BOTH">English & Hindi (Dual)</option>
                    <option value="EN">English</option>
                    <option value="HI">Hindi</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-semibold text-[#d1d5db]">Release Year *</span>
                  <input
                    type="number"
                    min={1900}
                    max={2035}
                    required
                    value={form.releaseYear}
                    onChange={(e) => setForm({ ...form, releaseYear: e.target.value })}
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm tabular-nums text-white focus:border-[#c8f31d] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-semibold text-[#d1d5db]">Duration *</span>
                  <input
                    type="text"
                    required
                    maxLength={32}
                    value={form.duration}
                    onChange={(e) => setForm({ ...form, duration: e.target.value })}
                    placeholder="132 min or S1 · 8 Eps"
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm text-white focus:border-[#c8f31d] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-semibold text-[#d1d5db]">Rating (0–10) *</span>
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    max={10}
                    required
                    value={form.rating}
                    onChange={(e) => setForm({ ...form, rating: e.target.value })}
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm tabular-nums text-white focus:border-[#c8f31d] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-semibold text-[#d1d5db]">Quality *</span>
                  <select
                    value={form.quality}
                    onChange={(e) => setForm({ ...form, quality: e.target.value as MediaQuality })}
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm text-white focus:border-[#c8f31d] focus:outline-none"
                  >
                    <option value="HD">HD</option>
                    <option value="4K">4K</option>
                    <option value="CAM">CAM</option>
                  </select>
                </label>

                <label className="block sm:col-span-2">
                  <span className="text-xs font-semibold text-[#d1d5db]">Genres (comma-separated, max 5) *</span>
                  <input
                    type="text"
                    required
                    value={form.genresText}
                    onChange={(e) => setForm({ ...form, genresText: e.target.value })}
                    placeholder="Action, Thriller, Drama"
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm text-white focus:border-[#c8f31d] focus:outline-none"
                  />
                </label>

                <label className="block sm:col-span-2">
                  <span className="text-xs font-semibold text-[#d1d5db]">Cast (optional)</span>
                  <input
                    type="text"
                    maxLength={240}
                    value={form.cast}
                    onChange={(e) => setForm({ ...form, cast: e.target.value })}
                    placeholder="Actor One, Actor Two"
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm text-white focus:border-[#c8f31d] focus:outline-none"
                  />
                </label>

                <label className="block sm:col-span-2">
                  <span className="text-xs font-semibold text-[#d1d5db]">Synopsis *</span>
                  <textarea
                    rows={3}
                    required
                    maxLength={1200}
                    value={form.synopsis}
                    onChange={(e) => setForm({ ...form, synopsis: e.target.value })}
                    placeholder="Brief description of the story..."
                    className="mt-1.5 w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] p-3 text-sm text-white focus:border-[#c8f31d] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-semibold text-[#d1d5db]">IMDb ID (optional, for live poster fallback)</span>
                  <input
                    type="text"
                    maxLength={20}
                    value={form.imdbId}
                    onChange={(e) => setForm({ ...form, imdbId: e.target.value })}
                    placeholder="tt0468569"
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm font-mono text-white focus:border-[#c8f31d] focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-semibold text-[#d1d5db]">TMDb ID (optional)</span>
                  <input
                    type="text"
                    maxLength={20}
                    value={form.tmdbId}
                    onChange={(e) => setForm({ ...form, tmdbId: e.target.value })}
                    placeholder="155"
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm font-mono text-white focus:border-[#c8f31d] focus:outline-none"
                  />
                </label>
              </div>

              {/* Access Tier & Visibility */}
              <div className="flex flex-wrap gap-5 border-t border-[#24282e] pt-4 text-xs font-semibold text-[#d1d5db]">
                <label className="block w-full">
                  <span className="text-xs font-semibold text-[#d1d5db]">Access & Pricing Tier *</span>
                  <select
                    value={form.accessTier}
                    onChange={(e) => {
                      const nextTier = e.target.value as AccessTier;
                      setForm({ ...form, accessTier: nextTier, isPremium: nextTier !== 'free' });
                    }}
                    className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#24282e] bg-[#0b0c0e] px-3 text-sm text-white focus:border-[#c8f31d] focus:outline-none"
                  >
                    <option value="free">Free (Requires viewer login)</option>
                    <option value="premium">Premium (Unlocks with ₹99/mo+ plan)</option>
                    <option value="exclusive_999">Exclusive ₹999 (Single ₹999 unlock or Ultimate VIP ₹999)</option>
                  </select>
                </label>

                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.isPublished}
                    onChange={(e) => setForm({ ...form, isPublished: e.target.checked })}
                    className="h-4 w-4 accent-[#c8f31d]"
                  />
                  <span>Published (syncs live to viewers)</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.isFeatured}
                    onChange={(e) => setForm({ ...form, isFeatured: e.target.checked })}
                    className="h-4 w-4 accent-[#c8f31d]"
                  />
                  <span>Featured in 16:9 Hero Carousel (multiple allowed)</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-[#24282e] pt-4">
                <button
                  type="button"
                  onClick={() => {
                    trailerAbortRef.current?.abort();
                    setFormOpen(false);
                  }}
                  disabled={saving}
                  className="min-h-[42px] rounded-full border border-[#24282e] px-5 text-xs font-semibold text-[#d1d5db] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || trailerUploading || posterUploading || bannerUploading}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#c8f31d] px-6 text-xs font-bold text-[#0b0c0e] hover:bg-[#d7ff36] disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{editingId ? 'Save Changes' : 'Publish Live'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b0c0e]/85 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#24282e] bg-[#141619] p-6">
            <h3 className="font-display text-lg font-bold text-white">Delete Title?</h3>
            <p className="mt-2 text-sm text-[#9ca3af]">
              Remove <span className="font-semibold text-white">{deleteTarget.title}</span> and its uploaded media files permanently?
            </p>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="min-h-[40px] rounded-full border border-[#24282e] px-4 text-xs font-semibold text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-red-600 px-5 text-xs font-bold text-white hover:bg-red-500 disabled:opacity-60"
              >
                {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
