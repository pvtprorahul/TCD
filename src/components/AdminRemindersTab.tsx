import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Bell,
  Calendar,
  Edit3,
  Eye,
  EyeOff,
  Film,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { formatCountdownLabel } from '../lib/analytics';
import { GENERATED_POSTER_OPTIONS, HERO_DEFAULT_BACKDROP } from '../lib/constants';
import { isValidAssetUrl } from '../lib/embed';
import { db } from '../lib/firebase';
import {
  fetchMetadataStatus,
  fetchMovieMetadataDetails,
  searchMovieMetadata,
  type MetadataSearchResult,
  type MetadataStatus,
} from '../lib/metadata';
import type { ReminderFormInput, UpcomingReminder, UserReminderSubscription } from '../lib/types';
import { slugifyId } from '../lib/validation';

interface AdminRemindersTabProps {
  adminUser: User;
  adminUid: string;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
}

const IMDB_ID_RE = /^tt[0-9]{5,12}$/;
const TMDB_ID_RE = /^[0-9]{1,12}$/;

function defaultFutureDateTime(): string {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}

function toDateTimeLocal(rawDate?: string | null): string | null {
  if (!rawDate) return null;
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T18:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 16);
  }
  return null;
}

const EMPTY_REMINDER: ReminderFormInput = {
  title: '',
  synopsis: '',
  posterUrl: GENERATED_POSTER_OPTIONS[0].url,
  backdropUrl: HERO_DEFAULT_BACKDROP,
  releaseDate: defaultFutureDateTime(),
  trailerUrl: '',
  countdownBadge: '',
  imdbId: '',
  tmdbId: '',
  showOnHome: true,
  isPublished: true,
};

export function AdminRemindersTab({ adminUser, adminUid, onNotify }: AdminRemindersTabProps) {
  const [reminders, setReminders] = useState<UpcomingReminder[]>([]);
  const [subscriptions, setSubscriptions] = useState<UserReminderSubscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ReminderFormInput>(EMPTY_REMINDER);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [posterPreviewFailed, setPosterPreviewFailed] = useState(false);

  // TMDb / OMDb Auto-Fill state
  const [metadataStatus, setMetadataStatus] = useState<MetadataStatus | null>(null);
  const [metaQuery, setMetaQuery] = useState('');
  const [metaSearching, setMetaSearching] = useState(false);
  const [metaResults, setMetaResults] = useState<MetadataSearchResult[]>([]);
  const [metaApplyingId, setMetaApplyingId] = useState<string | null>(null);
  const [metaNotice, setMetaNotice] = useState<string | null>(null);

  useEffect(() => {
    fetchMetadataStatus(adminUser)
      .then(setMetadataStatus)
      .catch(() => {
        setMetadataStatus({ configured: false, tmdbConfigured: false, omdbConfigured: false });
      });
  }, [adminUser]);

  useEffect(() => {
    const q = query(collection(db, 'reminders'), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: UpcomingReminder[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<UpcomingReminder, 'id'>),
        }));
        list.sort(
          (a, b) =>
            (new Date(a.releaseDate).getTime() || 0) - (new Date(b.releaseDate).getTime() || 0),
        );
        setReminders(list);
        setLoading(false);
      },
      () => setLoading(false),
    );
    return unsub;
  }, []);

  useEffect(() => {
    const q = query(collection(db, 'user_reminders'), limit(200));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setSubscriptions(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<UserReminderSubscription, 'id'>),
          })),
        );
      },
      () => setSubscriptions([]),
    );
    return unsub;
  }, []);

  const subCountByReminder = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of subscriptions) {
      map.set(s.reminderId, (map.get(s.reminderId) || 0) + 1);
    }
    return map;
  }, [subscriptions]);

  const openCreate = () => {
    setEditingId(null);
    setForm({ ...EMPTY_REMINDER, releaseDate: defaultFutureDateTime() });
    setFormError(null);
    setPosterPreviewFailed(false);
    setMetaQuery('');
    setMetaResults([]);
    setMetaNotice(null);
    setModalOpen(true);
  };

  const openEdit = (rem: UpcomingReminder) => {
    setEditingId(rem.id);
    setForm({
      title: rem.title,
      synopsis: rem.synopsis,
      posterUrl: rem.posterUrl,
      backdropUrl: rem.backdropUrl || '',
      releaseDate: toDateTimeLocal(rem.releaseDate) || defaultFutureDateTime(),
      trailerUrl: rem.trailerUrl || '',
      countdownBadge: rem.countdownBadge || '',
      imdbId: rem.imdbId || '',
      tmdbId: rem.tmdbId || '',
      showOnHome: rem.showOnHome,
      isPublished: rem.isPublished,
    });
    setFormError(null);
    setPosterPreviewFailed(false);
    setMetaQuery(rem.imdbId || rem.title);
    setMetaResults([]);
    setMetaNotice(null);
    setModalOpen(true);
  };

  const handleSearchMetadata = async () => {
    const trimmed = metaQuery.trim();
    if (trimmed.length < 2) {
      setMetaNotice('Enter a movie/series name or IMDb ID (e.g. tt0468569).');
      return;
    }
    setMetaSearching(true);
    setMetaNotice(null);
    try {
      const resp = await searchMovieMetadata(adminUser, trimmed);
      setMetadataStatus(resp.status);
      setMetaResults(resp.results);
      if (resp.results.length === 0) {
        setMetaNotice('No matches found. Try another title or exact IMDb ID.');
      }
    } catch (err) {
      setMetaResults([]);
      setMetaNotice(err instanceof Error ? err.message : 'Unable to search TMDb / OMDb right now.');
    } finally {
      setMetaSearching(false);
    }
  };

  const handleApplyMetadata = async (item: MetadataSearchResult) => {
    setMetaApplyingId(`${item.provider}:${item.id}`);
    setMetaNotice(null);
    try {
      const details = await fetchMovieMetadataDetails(adminUser, item);
      const parsedRelease = toDateTimeLocal(details.releaseDate);
      const ratingLabel =
        details.rating && Number.parseFloat(details.rating) > 0
          ? `IMDb ${Number.parseFloat(details.rating).toFixed(1)}`
          : '';
      setPosterPreviewFailed(false);
      setForm((prev) => ({
        ...prev,
        title: (details.title || prev.title).slice(0, 120),
        synopsis: (details.synopsis || prev.synopsis).slice(0, 600),
        posterUrl: details.posterUrl || prev.posterUrl,
        backdropUrl: details.backdropUrl || prev.backdropUrl,
        releaseDate: parsedRelease || prev.releaseDate,
        trailerUrl: details.watchTrailerUrl || details.trailerUrl || prev.trailerUrl,
        countdownBadge: (prev.countdownBadge.trim() || ratingLabel || 'Premiere').slice(0, 40),
        imdbId: details.imdbId || prev.imdbId,
        tmdbId: details.tmdbId || prev.tmdbId,
      }));
      setMetaResults([]);
      setMetaNotice(
        `Auto-filled "${details.title}" from ${details.provider === 'tmdb' ? 'TMDb' : 'OMDb / IMDb'}${parsedRelease ? ` · Release ${details.releaseDate}` : ''}.`,
      );
      onNotify(
        'success',
        `Loaded "${details.title}" poster & details from ${details.provider === 'tmdb' ? 'TMDb' : 'OMDb'}.`,
      );
    } catch (err) {
      setMetaNotice(err instanceof Error ? err.message : 'Unable to load title details.');
    } finally {
      setMetaApplyingId(null);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const title = form.title.trim();
    const synopsis = form.synopsis.trim();
    const posterUrl = form.posterUrl.trim();
    const backdropUrl = form.backdropUrl.trim();
    const trailerUrl = form.trailerUrl.trim();
    const releaseDate = form.releaseDate.trim();
    const countdownBadge = form.countdownBadge.trim();
    const imdbId = form.imdbId.trim();
    const tmdbId = form.tmdbId.trim();

    if (!title || title.length > 120) {
      setFormError('Title is required (max 120 characters).');
      return;
    }
    if (!synopsis || synopsis.length > 600) {
      setFormError('Short synopsis is required (max 600 characters).');
      return;
    }
    if (!isValidAssetUrl(posterUrl)) {
      setFormError('Poster URL must start with https:// or a valid local poster path.');
      return;
    }
    if (backdropUrl && !isValidAssetUrl(backdropUrl)) {
      setFormError('Backdrop URL must start with https:// or a valid local poster path.');
      return;
    }
    if (trailerUrl && (!trailerUrl.startsWith('https://') || trailerUrl.length > 500 || /\s/.test(trailerUrl))) {
      setFormError('Trailer / preview URL must be a valid https:// link without spaces.');
      return;
    }
    if (!releaseDate || Number.isNaN(new Date(releaseDate).getTime())) {
      setFormError('Please select a valid release date and time.');
      return;
    }
    if (imdbId && !IMDB_ID_RE.test(imdbId)) {
      setFormError('IMDb ID must look like tt0468569 or be left blank.');
      return;
    }
    if (tmdbId && !TMDB_ID_RE.test(tmdbId)) {
      setFormError('TMDb ID must be numeric or left blank.');
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        title,
        synopsis,
        posterUrl,
        releaseDate,
        showOnHome: form.showOnHome,
        isPublished: form.isPublished,
        updatedAt: serverTimestamp(),
      };

      if (editingId) {
        payload.backdropUrl = backdropUrl ? backdropUrl : deleteField();
        payload.trailerUrl = trailerUrl ? trailerUrl : deleteField();
        payload.countdownBadge = countdownBadge ? countdownBadge.slice(0, 40) : deleteField();
        payload.imdbId = imdbId ? imdbId : deleteField();
        payload.tmdbId = tmdbId ? tmdbId : deleteField();
        await updateDoc(doc(db, 'reminders', editingId), payload);
        onNotify('success', `Updated reminder "${title}".`);
      } else {
        if (backdropUrl) payload.backdropUrl = backdropUrl;
        if (trailerUrl) payload.trailerUrl = trailerUrl;
        if (countdownBadge) payload.countdownBadge = countdownBadge.slice(0, 40);
        if (imdbId) payload.imdbId = imdbId;
        if (tmdbId) payload.tmdbId = tmdbId;
        const docId = `${slugifyId('rem').slice(0, 42)}`;
        await setDoc(doc(db, 'reminders', docId), {
          ...payload,
          createdByUid: adminUid,
          createdAt: serverTimestamp(),
        });
        onNotify('success', `Scheduled reminder "${title}".`);
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save reminder.');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublish = async (rem: UpcomingReminder) => {
    try {
      await updateDoc(doc(db, 'reminders', rem.id), {
        isPublished: !rem.isPublished,
        updatedAt: serverTimestamp(),
      });
      onNotify(
        'info',
        rem.isPublished ? `Moved "${rem.title}" to draft.` : `Published "${rem.title}" live.`,
      );
    } catch {
      onNotify('error', 'Could not update reminder status.');
    }
  };

  const handleToggleHome = async (rem: UpcomingReminder) => {
    try {
      await updateDoc(doc(db, 'reminders', rem.id), {
        showOnHome: !rem.showOnHome,
        updatedAt: serverTimestamp(),
      });
      onNotify(
        'info',
        rem.showOnHome ? 'Hidden from homepage rail.' : 'Surfaced on homepage rail.',
      );
    } catch {
      onNotify('error', 'Could not update homepage toggle.');
    }
  };

  const handleDelete = async (rem: UpcomingReminder) => {
    try {
      await deleteDoc(doc(db, 'reminders', rem.id));
      onNotify('success', `Deleted reminder "${rem.title}".`);
    } catch {
      onNotify('error', 'Could not delete reminder.');
    }
  };

  return (
    <div className="mt-6 space-y-6">
      {/* Header + Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        <div className="rounded-xl border border-[#2a1111] bg-[#0a0404] p-4">
          <p className="text-xs font-medium text-[#a1a1aa]">Scheduled Drops</p>
          <p className="mt-1 font-display text-3xl font-extrabold text-white">{reminders.length}</p>
        </div>
        <div className="rounded-xl border border-[#2a1111] bg-[#0a0404] p-4">
          <p className="text-xs font-medium text-[#a1a1aa]">Live on Homepage</p>
          <p className="mt-1 font-display text-3xl font-extrabold text-[#C81D1A]">
            {reminders.filter((r) => r.isPublished && r.showOnHome).length}
          </p>
        </div>
        <div className="col-span-2 rounded-xl border border-[#2a1111] bg-[#0a0404] p-4 sm:col-span-1">
          <p className="text-xs font-medium text-[#a1a1aa]">Total "Remind Me" Subscribers</p>
          <p className="mt-1 font-display text-3xl font-extrabold text-white">{subscriptions.length}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="tcd-display-grunge text-2xl text-white">Upcoming Movie Reminders</h2>
          <p className="text-xs text-[#a1a1aa]">
            Connected to TMDb & OMDb — search any movie to auto-fill poster, title, synopsis, trailer & release date.
          </p>
        </div>
        <button
          type="button"
          data-spark="normal"
          onClick={openCreate}
          className="tcd-display-label inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#C81D1A] px-5 text-sm text-white transition-colors hover:bg-[#E02420]"
        >
          <Plus className="h-4 w-4" />
          <span>New Reminder</span>
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-[#C81D1A]">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : reminders.length === 0 ? (
        <div className="rounded-xl border border-[#2a1111] bg-[#0a0404] px-6 py-14 text-center">
          <Bell className="mx-auto h-7 w-7 text-[#C81D1A]" />
          <p className="mt-3 font-display text-xl font-bold text-white">No upcoming reminders yet</p>
          <p className="mt-1 text-xs text-[#a1a1aa]">
            Create your first scheduled drop using TMDb / OMDb auto-fill.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {reminders.map((rem) => {
            const info = formatCountdownLabel(rem.releaseDate);
            const subCount = subCountByReminder.get(rem.id) || 0;
            return (
              <div
                key={rem.id}
                className="flex gap-3.5 rounded-xl border border-[#2a1111] bg-[#0a0404] p-3.5 transition-colors hover:border-[#6B0B0A]"
              >
                <img
                  src={rem.posterUrl}
                  alt={`${rem.title} upcoming movie poster`}
                  referrerPolicy="no-referrer"
                  className="h-28 w-20 shrink-0 rounded-lg bg-[#000000] object-cover ring-1 ring-[#2a1111]"
                />
                <div className="flex min-w-0 flex-1 flex-col justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                          rem.isPublished
                            ? 'bg-[#C81D1A]/20 text-[#fca5a5]'
                            : 'bg-white/10 text-[#a1a1aa]'
                        }`}
                      >
                        {rem.isPublished ? 'Published' : 'Draft'}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#C81D1A]">
                        <Calendar className="h-3 w-3" />
                        {rem.countdownBadge || info.label}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-white/80">
                        <Users className="h-3 w-3 text-[#C81D1A]" />
                        {subCount} waiting
                      </span>
                    </div>
                    <h3 className="mt-1 truncate font-display text-lg font-extrabold uppercase text-white">
                      {rem.title}
                    </h3>
                    <p className="line-clamp-2 text-[11px] text-[#a1a1aa]">{rem.synopsis}</p>
                    <p className="mt-1 text-[10px] text-[#d4d4d8]">
                      {info.formattedDate}
                      {rem.imdbId ? ` · ${rem.imdbId}` : rem.tmdbId ? ` · TMDb #${rem.tmdbId}` : ''}
                    </p>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleToggleHome(rem)}
                      className={`inline-flex min-h-[30px] items-center rounded-full border px-2.5 text-[10px] font-semibold transition-colors ${
                        rem.showOnHome
                          ? 'border-[#C81D1A] bg-[#6B0B0A]/40 text-white'
                          : 'border-[#2a1111] text-[#a1a1aa] hover:text-white'
                      }`}
                    >
                      {rem.showOnHome ? 'On Home & Bell' : 'Bell Only'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTogglePublish(rem)}
                      title={rem.isPublished ? 'Unpublish' : 'Publish'}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#2a1111] text-[#a1a1aa] hover:border-white/40 hover:text-white"
                    >
                      {rem.isPublished ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(rem)}
                      title="Edit reminder"
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#2a1111] text-[#a1a1aa] hover:border-[#C81D1A] hover:text-[#C81D1A]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(rem)}
                      title="Delete reminder"
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#2a1111] text-[#a1a1aa] hover:border-red-500/70 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal with TMDb + OMDb Auto-Fill */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/92 p-4"
        >
          <div className="relative max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#6B0B0A] bg-[#050202] p-5 shadow-2xl sm:p-6">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              aria-label="Close reminder dialog"
              className="absolute top-3.5 right-3.5 flex h-9 w-9 items-center justify-center rounded-full text-[#a1a1aa] hover:bg-[#6B0B0A]/30 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
            <h3 className="tcd-display-grunge text-2xl text-white">
              {editingId ? 'Edit Upcoming Reminder' : 'Schedule Movie Reminder'}
            </h3>

            {/* TMDb / OMDb Auto-Fill Search Panel */}
            <div className="mt-4 rounded-xl border border-[#2a1111] bg-[#000000] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                  <Sparkles className="h-3.5 w-3.5 text-[#C81D1A]" />
                  <span>Auto-Fill from TMDb / OMDb</span>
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
                  placeholder="Search movie/series name or IMDb ID (tt0468569)"
                  className="min-h-[40px] flex-1 rounded-lg border border-[#2a1111] bg-[#0a0404] px-3 text-xs text-white placeholder-[#71717a] focus:border-[#C81D1A] focus:outline-none sm:text-sm"
                />
                <button
                  type="button"
                  disabled={metaSearching}
                  onClick={() => void handleSearchMetadata()}
                  className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-[#C81D1A] px-4 text-xs font-bold text-[#C81D1A] transition-colors hover:bg-[#C81D1A] hover:text-white disabled:opacity-60"
                >
                  {metaSearching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                  <span>Fetch Info</span>
                </button>
              </div>

              {metaNotice && <p className="mt-2 text-[11px] text-[#d4d4d8]">{metaNotice}</p>}

              {metaResults.length > 0 && (
                <div className="mt-3 max-h-52 space-y-2 overflow-y-auto pr-1">
                  {metaResults.map((item) => {
                    const key = `${item.provider}:${item.id}`;
                    const applying = metaApplyingId === key;
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-3 rounded-lg border border-[#2a1111] bg-[#0a0404] p-2"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {item.posterUrl ? (
                            <img
                              src={item.posterUrl}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              className="h-12 w-8 shrink-0 rounded bg-[#000000] object-cover"
                            />
                          ) : (
                            <div className="flex h-12 w-8 shrink-0 items-center justify-center rounded bg-[#000000] text-[#C81D1A]">
                              <Film className="h-4 w-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate font-display text-xs font-bold text-white sm:text-sm">
                              {item.title}
                            </p>
                            <p className="truncate text-[11px] text-[#9ca3af] tabular-nums">
                              {item.year || 'TBA'} · {item.provider === 'tmdb' ? 'TMDb' : 'OMDb'}
                              {typeof item.rating === 'number' ? ` · ★ ${item.rating.toFixed(1)}` : ''}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={Boolean(metaApplyingId)}
                          onClick={() => void handleApplyMetadata(item)}
                          className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full bg-[#C81D1A] px-3.5 text-[11px] font-bold text-white hover:bg-[#E02420] disabled:opacity-60"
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

            <form onSubmit={handleSave} className="mt-4 space-y-3.5">
              {/* Live Poster Preview + Title */}
              <div className="flex gap-3">
                <div className="h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-[#2a1111] bg-[#000000]">
                  {form.posterUrl && !posterPreviewFailed ? (
                    <img
                      src={form.posterUrl}
                      alt="Poster preview"
                      referrerPolicy="no-referrer"
                      onError={() => setPosterPreviewFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#6B0B0A]">
                      <Film className="h-5 w-5" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">
                    Movie Title *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={form.title}
                    onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 text-sm text-white focus:border-[#C81D1A] focus:outline-none"
                    placeholder="e.g. Red Eclipse"
                  />
                  {posterPreviewFailed && (
                    <p className="mt-1 text-[10px] text-[#fca5a5]">
                      Poster preview could not load — try fetching from TMDb/OMDb or check the URL.
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">
                  Short Synopsis *
                </label>
                <textarea
                  required
                  maxLength={600}
                  rows={2}
                  value={form.synopsis}
                  onChange={(e) => setForm((f) => ({ ...f, synopsis: e.target.value }))}
                  className="w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 py-2 text-sm text-white focus:border-[#C81D1A] focus:outline-none"
                  placeholder="Brief teaser description..."
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">
                    Release Date & Time *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={form.releaseDate}
                    onChange={(e) => setForm((f) => ({ ...f, releaseDate: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 text-xs text-white focus:border-[#C81D1A] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">
                    Countdown / Rating Badge (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={form.countdownBadge}
                    onChange={(e) => setForm((f) => ({ ...f, countdownBadge: e.target.value }))}
                    placeholder="e.g. Premiere Friday / IMDb 8.5"
                    className="min-h-[42px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 text-sm text-white focus:border-[#C81D1A] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">
                    Poster URL *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.posterUrl}
                    onChange={(e) => {
                      setPosterPreviewFailed(false);
                      setForm((f) => ({ ...f, posterUrl: e.target.value }));
                    }}
                    className="min-h-[42px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 text-xs text-white focus:border-[#C81D1A] focus:outline-none"
                    placeholder="https://image.tmdb.org/..."
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">
                    Backdrop URL (optional)
                  </label>
                  <input
                    type="text"
                    value={form.backdropUrl}
                    onChange={(e) => setForm((f) => ({ ...f, backdropUrl: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 text-xs text-white focus:border-[#C81D1A] focus:outline-none"
                    placeholder="https://image.tmdb.org/..."
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">
                  Trailer / Link URL (optional)
                </label>
                <input
                  type="url"
                  value={form.trailerUrl}
                  onChange={(e) => setForm((f) => ({ ...f, trailerUrl: e.target.value }))}
                  className="min-h-[42px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 text-xs text-white focus:border-[#C81D1A] focus:outline-none"
                  placeholder="https://www.youtube.com/watch?v=..."
                />
              </div>

              {(form.imdbId || form.tmdbId) && (
                <p className="text-[11px] text-[#9ca3af]">
                  Linked IDs:{' '}
                  <span className="font-mono text-white">
                    {[form.imdbId && `IMDb ${form.imdbId}`, form.tmdbId && `TMDb ${form.tmdbId}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </p>
              )}

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-white">
                  <input
                    type="checkbox"
                    checked={form.showOnHome}
                    onChange={(e) => setForm((f) => ({ ...f, showOnHome: e.target.checked }))}
                    className="h-4 w-4 accent-[#C81D1A]"
                  />
                  <span>Show on Homepage Rail</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-white">
                  <input
                    type="checkbox"
                    checked={form.isPublished}
                    onChange={(e) => setForm((f) => ({ ...f, isPublished: e.target.checked }))}
                    className="h-4 w-4 accent-[#C81D1A]"
                  />
                  <span>Published Live</span>
                </label>
              </div>

              {formError && (
                <p
                  role="alert"
                  className="rounded-lg border border-[#C81D1A]/60 bg-[#6B0B0A]/25 px-3 py-2 text-xs text-red-100"
                >
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[40px] rounded-full border border-[#2a1111] px-4 text-xs font-semibold text-[#d4d4d8] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="tcd-display-label inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[#C81D1A] px-6 text-sm text-white hover:bg-[#E02420] disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{editingId ? 'Save Changes' : 'Publish Reminder'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
