import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import type { AuditEventType, MovieRecord, UpcomingReminder } from './types';

const HUMAN_VERIFIED_SESSION_KEY = 'tcd_human_verified';

export function isHumanVerifiedInSession(): boolean {
  try {
    return window.sessionStorage.getItem(HUMAN_VERIFIED_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function getPrivacySafeDeviceSummary(): string {
  if (typeof navigator === 'undefined') return 'Unknown device';
  const ua = navigator.userAgent || '';
  let os = 'Desktop';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  let tz = '';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    tz = '';
  }

  return `${os} · ${browser}${tz ? ` · ${tz}` : ''}`.slice(0, 120);
}

export function formatCountdownLabel(releaseDateIso: string): {
  label: string;
  isPast: boolean;
  formattedDate: string;
} {
  const target = new Date(releaseDateIso);
  if (Number.isNaN(target.getTime())) {
    return { label: 'Coming Soon', isPast: false, formattedDate: 'TBA' };
  }
  const formattedDate = target.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const diffMs = target.getTime() - Date.now();
  if (diffMs <= 0) {
    return { label: 'Out Now', isPast: true, formattedDate };
  }
  const totalMins = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days >= 1) {
    return { label: `${days}d ${hours}h left`, isPast: false, formattedDate };
  }
  if (hours >= 1) {
    return { label: `${hours}h ${mins}m left`, isPast: false, formattedDate };
  }
  return { label: `${Math.max(1, mins)}m left`, isPast: false, formattedDate };
}

export async function recordAuditEvent(
  eventType: AuditEventType,
  details?: { targetId?: string; targetTitle?: string },
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) return;

  const displayName = (
    currentUser.displayName ||
    currentUser.email?.split('@')[0] ||
    'Viewer'
  ).slice(0, 80);
  const deviceSummary = getPrivacySafeDeviceSummary();
  const humanVerified = isHumanVerifiedInSession();

  try {
    const payload: Record<string, unknown> = {
      uid: currentUser.uid,
      displayName,
      eventType,
      deviceSummary,
      humanVerified,
      createdAt: serverTimestamp(),
    };
    if (details?.targetId && /^[a-zA-Z0-9_-]{1,128}$/.test(details.targetId)) {
      payload.targetId = details.targetId;
    }
    if (details?.targetTitle?.trim()) {
      payload.targetTitle = details.targetTitle.trim().slice(0, 120);
    }
    await addDoc(collection(db, 'audit_logs'), payload);

    // Best-effort compact update to the user's directory summary
    const dirRef = doc(db, 'user_directory', currentUser.uid);
    const dirUpdate: Record<string, unknown> = {
      deviceSummary,
      humanVerified,
      updatedAt: serverTimestamp(),
    };
    if (eventType === 'login' || eventType === 'signup') {
      dirUpdate.lastLoginAt = serverTimestamp();
    }
    if (eventType === 'movie_watch' || eventType === 'movie_open') {
      dirUpdate.watchedCount = increment(1);
      if (details?.targetTitle?.trim()) {
        dirUpdate.lastWatchedTitle = details.targetTitle.trim().slice(0, 120);
      }
    }
    await updateDoc(dirRef, dirUpdate);
  } catch {
    // Non-blocking telemetry: never interrupt streaming UX
  }
}

export async function toggleUserReminderSubscription(
  reminder: UpcomingReminder,
  currentlySubscribed: boolean,
): Promise<boolean> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    throw new Error('Please sign in with a verified account to set reminders.');
  }
  const subId = `${currentUser.uid}_${reminder.id}`;
  const ref = doc(db, 'user_reminders', subId);

  if (currentlySubscribed) {
    await deleteDoc(ref);
    void recordAuditEvent('reminder_remove', {
      targetId: reminder.id,
      targetTitle: reminder.title,
    });
    return false;
  }

  await setDoc(ref, {
    uid: currentUser.uid,
    reminderId: reminder.id,
    reminderTitle: reminder.title.slice(0, 120),
    releaseDate: reminder.releaseDate.slice(0, 40),
    createdAt: serverTimestamp(),
  });
  void recordAuditEvent('reminder_set', {
    targetId: reminder.id,
    targetTitle: reminder.title,
  });
  return true;
}

export async function toggleMovieWatchlist(
  movie: MovieRecord,
  currentlySaved: boolean,
): Promise<boolean> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    throw new Error('Please sign in with a verified account to save to Watchlist.');
  }
  const itemId = `${currentUser.uid}_${movie.id}`;
  const ref = doc(db, 'watchlist', itemId);

  if (currentlySaved) {
    await deleteDoc(ref);
    void recordAuditEvent('watchlist_remove', {
      targetId: movie.id,
      targetTitle: movie.title,
    });
    return false;
  }

  await setDoc(ref, {
    uid: currentUser.uid,
    movieId: movie.id,
    movieTitle: movie.title.slice(0, 120),
    posterUrl: movie.posterUrl.slice(0, 500),
    createdAt: serverTimestamp(),
  });
  void recordAuditEvent('watchlist_add', {
    targetId: movie.id,
    targetTitle: movie.title,
  });
  return true;
}

export function sanitizeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  // Guard against spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function downloadCsvFile(filename: string, headers: string[], rows: unknown[][]): void {
  const lines = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
