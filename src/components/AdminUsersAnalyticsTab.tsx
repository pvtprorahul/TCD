import {
  Activity,
  Ban,
  CheckCircle2,
  Download,
  Gift,
  Search,
  Send,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import { downloadCsvFile } from '../lib/analytics';
import { DESIGNATED_ADMIN_EMAIL } from '../lib/constants';
import { db } from '../lib/firebase';
import { PREMIUM_PLANS } from '../lib/plans';
import type {
  AuditLogEntry,
  UserDirectoryEntry,
  UserReminderSubscription,
  WatchlistItem,
} from '../lib/types';

export interface MergedAdminUser {
  uid: string;
  displayName: string;
  email: string;
  preferredLanguage: string;
  activePlanId: string | null;
  activePlanName: string | null;
  unlockedCount: number;
  emailVerified?: boolean;
  humanVerified?: boolean;
  accountStatus?: 'active' | 'suspended';
  deviceSummary?: string;
  lastWatchedTitle?: string;
  watchedCount?: number;
  createdAt?: unknown;
  lastLoginAt?: unknown;
}

interface AdminUsersAnalyticsTabProps {
  mergedUsers: MergedAdminUser[];
  grantBusyUid: string | null;
  onGrantPlan: (uid: string, email: string, planId: string, customMessage?: string) => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
  directoryRaw: UserDirectoryEntry[];
  coAdminUids?: Set<string>;
}

const MESSAGE_PRESETS = [
  {
    label: 'Warm English',
    text: 'Welcome to TCD Premium! Your subscription is now active — enjoy unlimited HD streaming, early drops, and exclusive titles. Happy watching!',
  },
  {
    label: 'Sweet Hinglish',
    text: 'Aapko TRENDCALLDOOM ki taraf se Premium plan gift kiya gaya hai! Ab bina kisi rukawat ke saari HD movies aur exclusive titles enjoy karein. Happy Watching!',
  },
  {
    label: 'VIP Gift',
    text: 'Congratulations! You have been upgraded to Ultimate VIP on TRENDCALLDOOM. Every exclusive movie and 4K stream is now unlocked forever!',
  },
];

function formatTs(value: unknown): string {
  if (!value) return '—';
  const maybeTs = value as { toDate?: () => Date; seconds?: number };
  if (typeof maybeTs?.toDate === 'function') {
    return maybeTs.toDate().toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  if (typeof maybeTs?.seconds === 'number') {
    return new Date(maybeTs.seconds * 1000).toLocaleString();
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
  }
  return '—';
}

export function AdminUsersAnalyticsTab({
  mergedUsers,
  grantBusyUid,
  onGrantPlan,
  onNotify,
  directoryRaw,
  coAdminUids,
}: AdminUsersAnalyticsTabProps) {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'active' | 'suspended' | 'verified' | 'admin'>('all');
  const [subView, setSubView] = useState<'users' | 'logs'>('users');
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [reminders, setReminders] = useState<UserReminderSubscription[]>([]);
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [statusBusyUid, setStatusBusyUid] = useState<string | null>(null);

  // Gift / Grant Subscription modal state
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftMode, setGiftMode] = useState<'existing' | 'manual'>('existing');
  const [giftUid, setGiftUid] = useState('');
  const [giftEmail, setGiftEmail] = useState('');
  const [giftPlanId, setGiftPlanId] = useState<string>(PREMIUM_PLANS[0].id);
  const [giftMessage, setGiftMessage] = useState(MESSAGE_PRESETS[1].text);
  const [giftSending, setGiftSending] = useState(false);
  const [giftError, setGiftError] = useState<string | null>(null);

  const openGiftModal = (viewer?: { uid: string; email: string; activePlanId: string | null }) => {
    setGiftError(null);
    if (viewer) {
      setGiftMode('existing');
      setGiftUid(viewer.uid);
      setGiftEmail(viewer.email);
      setGiftPlanId(viewer.activePlanId || PREMIUM_PLANS[0].id);
    } else if (mergedUsers.length > 0) {
      setGiftMode('existing');
      setGiftUid(mergedUsers[0].uid);
      setGiftEmail(mergedUsers[0].email);
      setGiftPlanId(PREMIUM_PLANS[0].id);
    } else {
      setGiftMode('manual');
      setGiftUid('');
      setGiftEmail('');
      setGiftPlanId(PREMIUM_PLANS[0].id);
    }
    setGiftMessage(MESSAGE_PRESETS[1].text);
    setGiftOpen(true);
  };

  const handleSubmitGift = async (e: React.FormEvent) => {
    e.preventDefault();
    setGiftError(null);
    const targetUid = giftUid.trim();
    const targetEmail = giftEmail.trim();
    if (!targetUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      setGiftError('Please select a user or enter a valid Firebase User UID.');
      return;
    }
    if (!giftPlanId) {
      setGiftError('Please choose a subscription plan.');
      return;
    }
    setGiftSending(true);
    try {
      await onGrantPlan(targetUid, targetEmail, giftPlanId, giftMessage.trim());
      setGiftOpen(false);
    } catch (err) {
      setGiftError(err instanceof Error ? err.message : 'Unable to send subscription.');
    } finally {
      setGiftSending(false);
    }
  };

  useEffect(() => {
    const unsubLogs = onSnapshot(
      query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc'), limit(120)),
      (snap) => {
        setAuditLogs(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogEntry, 'id'>) })),
        );
      },
      () => setAuditLogs([]),
    );
    const unsubRems = onSnapshot(
      query(collection(db, 'user_reminders'), limit(200)),
      (snap) => {
        setReminders(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<UserReminderSubscription, 'id'>) })),
        );
      },
      () => setReminders([]),
    );
    const unsubWatch = onSnapshot(
      query(collection(db, 'watchlist'), limit(200)),
      (snap) => {
        setWatchlist(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WatchlistItem, 'id'>) })),
        );
      },
      () => setWatchlist([]),
    );
    return () => {
      unsubLogs();
      unsubRems();
      unsubWatch();
    };
  }, []);

  const dirByUid = useMemo(() => {
    const m = new Map<string, UserDirectoryEntry>();
    for (const d of directoryRaw) m.set(d.uid, d);
    return m;
  }, [directoryRaw]);

  const remCountByUid = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of reminders) m.set(r.uid, (m.get(r.uid) || 0) + 1);
    return m;
  }, [reminders]);

  const watchCountByUid = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of watchlist) m.set(w.uid, (m.get(w.uid) || 0) + 1);
    return m;
  }, [watchlist]);

  const enrichedUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mergedUsers
      .map((u) => {
        const d = dirByUid.get(u.uid);
        const isOwnerRole = u.email.toLowerCase() === DESIGNATED_ADMIN_EMAIL.toLowerCase();
        const isCoAdminRole = Boolean(coAdminUids?.has(u.uid));
        const isAdminRole = isOwnerRole || isCoAdminRole;
        return {
          ...u,
          humanVerified: d?.humanVerified ?? false,
          accountStatus: (d?.accountStatus || 'active') as 'active' | 'suspended',
          deviceSummary: d?.deviceSummary || '—',
          lastWatchedTitle: d?.lastWatchedTitle || '—',
          watchedCount: d?.watchedCount ?? 0,
          reminderCount: remCountByUid.get(u.uid) ?? 0,
          watchlistCount: watchCountByUid.get(u.uid) ?? 0,
          createdAt: d?.createdAt,
          lastLoginAt: d?.lastLoginAt,
          role: isAdminRole ? ('admin' as const) : ('viewer' as const),
          roleLabel: isOwnerRole ? 'owner' : isCoAdminRole ? 'co-admin' : 'viewer',
        };
      })
      .filter((u) => {
        if (filterMode === 'active' && u.accountStatus !== 'active') return false;
        if (filterMode === 'suspended' && u.accountStatus !== 'suspended') return false;
        if (filterMode === 'verified' && !u.humanVerified) return false;
        if (filterMode === 'admin' && u.role !== 'admin') return false;
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.uid.toLowerCase().includes(q) ||
          u.deviceSummary.toLowerCase().includes(q)
        );
      });
  }, [coAdminUids, dirByUid, filterMode, mergedUsers, remCountByUid, search, watchCountByUid]);

  const humanVerifiedCount = useMemo(
    () => directoryRaw.filter((d) => d.humanVerified).length,
    [directoryRaw],
  );

  const handleToggleAccountStatus = async (uid: string, currentStatus: 'active' | 'suspended') => {
    setStatusBusyUid(uid);
    const nextStatus = currentStatus === 'suspended' ? 'active' : 'suspended';
    try {
      await updateDoc(doc(db, 'user_directory', uid), {
        accountStatus: nextStatus,
        updatedAt: serverTimestamp(),
      });
      onNotify('success', `Account status updated to ${nextStatus}.`);
    } catch {
      onNotify('error', 'Could not update account status (directory record may not exist yet).');
    } finally {
      setStatusBusyUid(null);
    }
  };

  const handleExportUsersCsv = () => {
    downloadCsvFile(
      `tcd-users-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'UID',
        'Name',
        'Email',
        'Role',
        'Account Status',
        'Human Verified',
        'Language',
        'Plan',
        'Watched Count',
        'Reminder Subscriptions',
        'Watchlist Items',
        'Last Watched Title',
        'Device / Region',
        'Signup Date',
        'Last Login',
      ],
      enrichedUsers.map((u) => [
        u.uid,
        u.displayName,
        u.email,
        u.role,
        u.accountStatus,
        u.humanVerified ? 'Yes' : 'No',
        u.preferredLanguage,
        u.activePlanName || 'Free',
        u.watchedCount,
        u.reminderCount,
        u.watchlistCount,
        u.lastWatchedTitle,
        u.deviceSummary,
        formatTs(u.createdAt),
        formatTs(u.lastLoginAt),
      ]),
    );
    onNotify('success', 'Exported Users & Analytics CSV.');
  };

  const handleExportLogsCsv = () => {
    downloadCsvFile(
      `tcd-activity-logs-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Time', 'UID', 'User', 'Event', 'Target Title', 'Human Verified', 'Device / Region'],
      auditLogs.map((l) => [
        formatTs(l.createdAt),
        l.uid,
        l.displayName,
        l.eventType,
        l.targetTitle || '',
        l.humanVerified ? 'Yes' : 'No',
        l.deviceSummary,
      ]),
    );
    onNotify('success', 'Exported Activity Logs CSV.');
  };

  return (
    <div className="mt-6 space-y-6">
      {/* KPI Analytics Summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        <div className="rounded-xl border border-[#2a1111] bg-[#0a0404] p-4">
          <p className="text-xs text-[#a1a1aa]">Registered Viewers</p>
          <p className="mt-1 font-display text-3xl font-extrabold text-white">{mergedUsers.length}</p>
        </div>
        <div className="rounded-xl border border-[#2a1111] bg-[#0a0404] p-4">
          <p className="text-xs text-[#a1a1aa]">Human-Check Verified</p>
          <p className="mt-1 font-display text-3xl font-extrabold text-[#C81D1A]">{humanVerifiedCount}</p>
        </div>
        <div className="rounded-xl border border-[#2a1111] bg-[#0a0404] p-4">
          <p className="text-xs text-[#a1a1aa]">Reminder Subscriptions</p>
          <p className="mt-1 font-display text-3xl font-extrabold text-white">{reminders.length}</p>
        </div>
        <div className="rounded-xl border border-[#2a1111] bg-[#0a0404] p-4">
          <p className="text-xs text-[#a1a1aa]">Logged Events</p>
          <p className="mt-1 font-display text-3xl font-extrabold text-white">{auditLogs.length}</p>
        </div>
      </div>

      {/* Sub-view switcher + Export */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView('users')}
            className={`tcd-display-label inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 text-xs transition-colors ${
              subView === 'users'
                ? 'bg-[#C81D1A] text-white'
                : 'border border-[#2a1111] bg-[#0a0404] text-[#d4d4d8] hover:border-[#C81D1A]/60'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>Users ({enrichedUsers.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubView('logs')}
            className={`tcd-display-label inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 text-xs transition-colors ${
              subView === 'logs'
                ? 'bg-[#C81D1A] text-white'
                : 'border border-[#2a1111] bg-[#0a0404] text-[#d4d4d8] hover:border-[#C81D1A]/60'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Activity & Verification Logs ({auditLogs.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-spark="normal"
            onClick={() => openGiftModal()}
            className="tcd-display-label inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#C81D1A] px-4 text-xs text-white transition-colors hover:bg-[#E02420]"
          >
            <Gift className="h-3.5 w-3.5" />
            <span>Grant Plan & Message</span>
          </button>
          <button
            type="button"
            onClick={subView === 'users' ? handleExportUsersCsv : handleExportLogsCsv}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#6B0B0A] bg-[#0a0404] px-4 text-xs font-semibold text-white transition-colors hover:border-[#C81D1A] hover:bg-[#6B0B0A]/30"
          >
            <Download className="h-3.5 w-3.5 text-[#C81D1A]" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {subView === 'users' ? (
        <>
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex flex-1 items-center gap-3 rounded-xl border border-[#2a1111] bg-[#0a0404] px-4 focus-within:border-[#C81D1A]">
              <Search className="h-4 w-4 text-[#a1a1aa]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, email, UID, or device/region..."
                className="min-h-[44px] w-full bg-transparent text-sm text-white placeholder-[#71717a] focus:outline-none"
              />
            </div>

            <select
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as typeof filterMode)}
              aria-label="Filter users"
              className="min-h-[44px] rounded-xl border border-[#2a1111] bg-[#0a0404] px-3.5 text-xs font-semibold text-white focus:border-[#C81D1A] focus:outline-none"
            >
              <option value="all">All Users</option>
              <option value="active">Active Only</option>
              <option value="suspended">Suspended</option>
              <option value="verified">Human-Check Verified</option>
              <option value="admin">Admins</option>
            </select>
          </div>

          {enrichedUsers.length === 0 ? (
            <div className="rounded-xl border border-[#2a1111] bg-[#0a0404] px-6 py-14 text-center">
              <p className="font-display text-lg font-bold text-white">No matching users found</p>
              <p className="mt-1 text-xs text-[#a1a1aa]">
                Try clearing filters or wait for verified viewers to sign in.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#2a1111] bg-[#0a0404]">
              <table className="w-full min-w-[960px] text-left text-xs">
                <thead className="border-b border-[#2a1111] text-[11px] font-semibold uppercase tracking-wide text-[#a1a1aa]">
                  <tr>
                    <th className="px-4 py-3.5">User / Role</th>
                    <th className="px-4 py-3.5">Status / Verify</th>
                    <th className="px-4 py-3.5">Device / Region</th>
                    <th className="px-4 py-3.5">Engagement</th>
                    <th className="px-4 py-3.5">Signup / Last Login</th>
                    <th className="px-4 py-3.5 text-right">Plan & Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1f0d0d]">
                  {enrichedUsers.map((viewer) => (
                    <tr key={viewer.uid} className="hover:bg-[#140606]/60">
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          <p className="font-display text-sm font-bold text-white">{viewer.displayName}</p>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${
                              viewer.role === 'admin'
                                ? 'bg-[#C81D1A] text-white'
                                : 'bg-white/10 text-[#d4d4d8]'
                            }`}
                          >
                            {viewer.roleLabel}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#a1a1aa]">{viewer.email}</p>
                        <p className="truncate font-mono text-[10px] text-[#71717a]">{viewer.uid}</p>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            viewer.accountStatus === 'suspended'
                              ? 'bg-red-900/50 text-red-200'
                              : 'bg-emerald-950/60 text-emerald-300'
                          }`}
                        >
                          {viewer.accountStatus}
                        </span>
                        <div className="mt-1 flex items-center gap-1 text-[10px]">
                          {viewer.humanVerified ? (
                            <span className="inline-flex items-center gap-1 text-[#fca5a5]">
                              <ShieldCheck className="h-3 w-3 text-[#C81D1A]" />
                              Human Verified
                            </span>
                          ) : (
                            <span className="text-[#71717a]">Unverified session</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-[11px] text-[#d4d4d8]">
                        {viewer.deviceSummary}
                        <p className="mt-0.5 text-[10px] text-[#71717a]">Lang: {viewer.preferredLanguage}</p>
                      </td>
                      <td className="px-4 py-3.5 text-[11px] text-[#d4d4d8]">
                        <p>
                          Watched: <strong className="text-white">{viewer.watchedCount}</strong> · Reminders:{' '}
                          <strong className="text-[#C81D1A]">{viewer.reminderCount}</strong>
                        </p>
                        <p className="mt-0.5 text-[10px] text-[#a1a1aa]">
                          Watchlist: {viewer.watchlistCount} · Last: {viewer.lastWatchedTitle}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-[10px] text-[#a1a1aa]">
                        <p>Joined: {formatTs(viewer.createdAt)}</p>
                        <p className="mt-0.5 text-[#d4d4d8]">Last: {formatTs(viewer.lastLoginAt)}</p>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            data-spark="subtle"
                            disabled={grantBusyUid === viewer.uid}
                            onClick={() =>
                              openGiftModal({
                                uid: viewer.uid,
                                email: viewer.email,
                                activePlanId: viewer.activePlanId,
                              })
                            }
                            title="Grant subscription with a personal welcome message"
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#C81D1A]/75 bg-[#6B0B0A]/30 px-2.5 text-[11px] font-bold text-white transition-colors hover:bg-[#C81D1A] disabled:opacity-60"
                          >
                            <Gift className="h-3.5 w-3.5" />
                            <span>{viewer.activePlanName ? 'Manage' : 'Gift Plan'}</span>
                          </button>
                          <select
                            disabled={grantBusyUid === viewer.uid}
                            value={viewer.activePlanId || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (!val) return;
                              void onGrantPlan(viewer.uid, viewer.email, val).catch(() => {});
                            }}
                            aria-label={`Quick plan update for ${viewer.displayName}`}
                            className="min-h-[34px] rounded-lg border border-[#2a1111] bg-[#000000] px-2 text-[11px] text-white focus:border-[#C81D1A] focus:outline-none"
                          >
                            <option value="">{viewer.activePlanName || 'Free Viewer'}</option>
                            {PREMIUM_PLANS.map((plan) => (
                              <option key={plan.id} value={plan.id}>
                                Grant {plan.name}
                              </option>
                            ))}
                            {viewer.activePlanId && <option value="revoke">Revoke Plan</option>}
                          </select>
                          {viewer.role !== 'admin' && (
                            <button
                              type="button"
                              disabled={statusBusyUid === viewer.uid}
                              onClick={() => void handleToggleAccountStatus(viewer.uid, viewer.accountStatus)}
                              title={viewer.accountStatus === 'suspended' ? 'Restore account' : 'Suspend account'}
                              className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                                viewer.accountStatus === 'suspended'
                                  ? 'border-emerald-700/70 text-emerald-300 hover:bg-emerald-950/60'
                                  : 'border-[#2a1111] text-[#a1a1aa] hover:border-[#C81D1A] hover:text-[#C81D1A]'
                              }`}
                            >
                              {viewer.accountStatus === 'suspended' ? (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              ) : (
                                <Ban className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#2a1111] bg-[#0a0404]">
          {auditLogs.length === 0 ? (
            <div className="px-6 py-14 text-center text-xs text-[#a1a1aa]">
              No activity logs recorded yet. Logins, human verification passes, movie watches, and reminders will stream here live.
            </div>
          ) : (
            <table className="w-full min-w-[740px] text-left text-xs">
              <thead className="border-b border-[#2a1111] text-[11px] font-semibold uppercase tracking-wide text-[#a1a1aa]">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Title / Target</th>
                  <th className="px-4 py-3">Verify & Device / Region</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1f0d0d]">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#140606]/60">
                    <td className="px-4 py-3 tabular-nums text-[11px] text-[#a1a1aa]">
                      {formatTs(log.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-white">{log.displayName}</p>
                      <p className="font-mono text-[10px] text-[#71717a]">{log.uid}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded bg-[#6B0B0A]/50 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                        {log.eventType.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#d4d4d8]">{log.targetTitle || '—'}</td>
                    <td className="px-4 py-3 text-[11px] text-[#a1a1aa]">
                      <span className={log.humanVerified ? 'text-[#C81D1A] font-semibold' : ''}>
                        {log.humanVerified ? 'Human Verified' : 'Pending'}
                      </span>{' '}
                      · {log.deviceSummary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Grant / Gift Subscription Modal with Sweet Welcome Message */}
      {giftOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Grant subscription and send welcome message"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/92 p-4"
        >
          <div className="relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#C81D1A]/75 bg-[#050202] p-5 shadow-[0_24px_80px_-15px_rgba(200,29,26,0.5)] sm:p-6">
            <button
              type="button"
              onClick={() => setGiftOpen(false)}
              aria-label="Close grant dialog"
              className="absolute top-3.5 right-3.5 flex h-9 w-9 items-center justify-center rounded-full text-[#a1a1aa] hover:bg-[#6B0B0A]/30 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-2 text-[#C81D1A]">
              <Gift className="h-5 w-5" />
              <span className="tcd-display-label text-xs">SUBSCRIPTION GIFT & WELCOME NOTE</span>
            </div>
            <h3 className="tcd-display-grunge mt-1 text-2xl text-white">
              Grant Subscription Plan
            </h3>
            <p className="mt-1 text-xs text-[#a1a1aa]">
              Give any viewer instant access — they will receive a celebratory welcome popup and saved Inbox message.
            </p>

            <form onSubmit={handleSubmitGift} className="mt-4 space-y-4">
              {mergedUsers.length > 0 && (
                <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#000000] p-1">
                  <button
                    type="button"
                    onClick={() => setGiftMode('existing')}
                    className={`min-h-[36px] rounded-lg text-xs font-bold transition-colors ${
                      giftMode === 'existing'
                        ? 'bg-[#C81D1A] text-white'
                        : 'text-[#a1a1aa] hover:text-white'
                    }`}
                  >
                    Select User
                  </button>
                  <button
                    type="button"
                    onClick={() => setGiftMode('manual')}
                    className={`min-h-[36px] rounded-lg text-xs font-bold transition-colors ${
                      giftMode === 'manual'
                        ? 'bg-[#C81D1A] text-white'
                        : 'text-[#a1a1aa] hover:text-white'
                    }`}
                  >
                    Enter UID Manually
                  </button>
                </div>
              )}

              {giftMode === 'existing' && mergedUsers.length > 0 ? (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">Viewer *</label>
                  <select
                    value={giftUid}
                    onChange={(e) => {
                      const nextUid = e.target.value;
                      setGiftUid(nextUid);
                      const matched = mergedUsers.find((u) => u.uid === nextUid);
                      setGiftEmail(matched?.email || '');
                    }}
                    className="min-h-[42px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 text-xs text-white focus:border-[#C81D1A] focus:outline-none sm:text-sm"
                  >
                    {mergedUsers.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.displayName} ({u.email})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">
                      User UID *
                    </label>
                    <input
                      type="text"
                      required
                      value={giftUid}
                      onChange={(e) => setGiftUid(e.target.value)}
                      placeholder="Firebase UID"
                      className="min-h-[42px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 font-mono text-xs text-white focus:border-[#C81D1A] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">
                      Email (optional)
                    </label>
                    <input
                      type="email"
                      value={giftEmail}
                      onChange={(e) => setGiftEmail(e.target.value)}
                      placeholder="viewer@email.com"
                      className="min-h-[42px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 text-xs text-white focus:border-[#C81D1A] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#d4d4d8]">
                  Subscription Plan *
                </label>
                <select
                  value={giftPlanId}
                  onChange={(e) => setGiftPlanId(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 text-sm text-white focus:border-[#C81D1A] focus:outline-none"
                >
                  {PREMIUM_PLANS.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name} — ₹{plan.priceInr} ({plan.durationDays ? `${plan.durationDays} days` : 'Lifetime'})
                    </option>
                  ))}
                  <option value="revoke">Revoke Current Plan</option>
                </select>
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-[#d4d4d8]">
                    Sweet Welcome Message
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {MESSAGE_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setGiftMessage(preset.text)}
                        className="rounded-full border border-[#2a1111] bg-[#0a0404] px-2.5 py-0.5 text-[10px] font-semibold text-[#fca5a5] hover:border-[#C81D1A]"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={3}
                  maxLength={800}
                  value={giftMessage}
                  onChange={(e) => setGiftMessage(e.target.value)}
                  placeholder="Write a lovely message for this viewer..."
                  className="w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3 py-2 text-sm text-white focus:border-[#C81D1A] focus:outline-none"
                />
              </div>

              {giftError && (
                <p
                  role="alert"
                  className="rounded-lg border border-[#C81D1A]/60 bg-[#6B0B0A]/25 px-3 py-2 text-xs text-red-100"
                >
                  {giftError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setGiftOpen(false)}
                  className="min-h-[40px] rounded-full border border-[#2a1111] px-4 text-xs font-semibold text-[#d4d4d8] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-spark="strong"
                  disabled={giftSending}
                  className="tcd-display-label inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[#C81D1A] px-6 text-sm text-white hover:bg-[#E02420] disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>
                    {giftSending
                      ? 'Sending...'
                      : giftPlanId === 'revoke'
                        ? 'Revoke & Notify'
                        : 'Activate & Send Love'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
