import type { User } from 'firebase/auth';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Crown,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ShieldPlus,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { DESIGNATED_ADMIN_EMAIL } from '../lib/constants';
import { db } from '../lib/firebase';
import {
  addServerCoAdmin,
  fetchCoAdmins,
  removeServerCoAdmin,
  type CoAdminEntry,
} from '../lib/payments';
import type { MergedAdminUser } from './AdminUsersAnalyticsTab';

interface AdminTeamTabProps {
  ownerUser: User;
  firestoreAdmins: CoAdminEntry[];
  mergedUsers: MergedAdminUser[];
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
}

const SAFE_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function formatCreatedAt(value: unknown): string {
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

export function AdminTeamTab({
  ownerUser,
  firestoreAdmins,
  mergedUsers,
  onNotify,
}: AdminTeamTabProps) {
  const [serverAdmins, setServerAdmins] = useState<CoAdminEntry[]>([]);
  const [loadingServer, setLoadingServer] = useState(true);
  const [serverError, setServerError] = useState<string | null>(null);

  const [mode, setMode] = useState<'select' | 'manual'>('select');
  const [selectedUid, setSelectedUid] = useState('');
  const [manualUid, setManualUid] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [syncingUid, setSyncingUid] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<CoAdminEntry | null>(null);
  const [removing, setRemoving] = useState(false);

  const loadServerAdmins = useCallback(async () => {
    setLoadingServer(true);
    setServerError(null);
    try {
      const data = await fetchCoAdmins(ownerUser);
      setServerAdmins(data.coAdmins);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to check server admin list.');
    } finally {
      setLoadingServer(false);
    }
  }, [ownerUser]);

  useEffect(() => {
    void loadServerAdmins();
  }, [loadServerAdmins]);

  const firestoreByUid = useMemo(() => {
    const map = new Map<string, CoAdminEntry>();
    for (const a of firestoreAdmins) map.set(a.uid, a);
    return map;
  }, [firestoreAdmins]);

  const serverByUid = useMemo(() => {
    const map = new Map<string, CoAdminEntry>();
    for (const a of serverAdmins) map.set(a.uid, a);
    return map;
  }, [serverAdmins]);

  const usersByUid = useMemo(() => {
    const map = new Map<string, MergedAdminUser>();
    for (const u of mergedUsers) map.set(u.uid, u);
    return map;
  }, [mergedUsers]);

  const combinedAdmins = useMemo(() => {
    const uids = new Set<string>([...firestoreByUid.keys(), ...serverByUid.keys()]);
    const rows = Array.from(uids).map((uid) => {
      const fsItem = firestoreByUid.get(uid);
      const srvItem = serverByUid.get(uid);
      const userInfo = usersByUid.get(uid);
      return {
        uid,
        email: fsItem?.email || srvItem?.email || userInfo?.email || '',
        displayName:
          srvItem?.displayName ||
          userInfo?.displayName ||
          (fsItem?.email || srvItem?.email || '').split('@')[0] ||
          'Co-Admin',
        createdAt: fsItem?.createdAt || srvItem?.createdAt,
        inFirestore: Boolean(fsItem),
        inServer: Boolean(srvItem),
      };
    });
    rows.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return rows;
  }, [firestoreByUid, serverByUid, usersByUid]);

  const eligibleUsers = useMemo(() => {
    const activeAdminUids = new Set(firestoreByUid.keys());
    return mergedUsers.filter((u) => {
      const emailLower = (u.email || '').toLowerCase();
      if (!emailLower || emailLower === DESIGNATED_ADMIN_EMAIL.toLowerCase()) return false;
      if (activeAdminUids.has(u.uid)) return false;
      return true;
    });
  }, [firestoreByUid, mergedUsers]);

  useEffect(() => {
    if (eligibleUsers.length === 0) {
      if (mode === 'select' && selectedUid) setSelectedUid('');
      return;
    }
    if (!eligibleUsers.some((u) => u.uid === selectedUid)) {
      setSelectedUid(eligibleUsers[0].uid);
    }
  }, [eligibleUsers, mode, selectedUid]);

  const handleAddCoAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    let targetUid = '';
    let targetEmail = '';
    let targetName = '';

    if (mode === 'select') {
      const matched = eligibleUsers.find((u) => u.uid === selectedUid);
      if (!matched) {
        setFormError('Please select a registered user from the list or switch to Manual UID.');
        return;
      }
      targetUid = matched.uid.trim();
      targetEmail = matched.email.trim().toLowerCase();
      targetName = matched.displayName.trim();
    } else {
      targetUid = manualUid.trim();
      targetEmail = manualEmail.trim().toLowerCase();
      targetName = usersByUid.get(targetUid)?.displayName || targetEmail.split('@')[0] || 'Co-Admin';
    }

    if (!SAFE_UID_RE.test(targetUid)) {
      setFormError('Please enter a valid Firebase User UID (letters, numbers, _ or -).');
      return;
    }
    if (!targetEmail || targetEmail.length > 254 || !EMAIL_RE.test(targetEmail)) {
      setFormError('Please enter a valid verified email address.');
      return;
    }
    if (targetEmail === DESIGNATED_ADMIN_EMAIL.toLowerCase() || targetUid === ownerUser.uid) {
      setFormError('The primary owner already has permanent full admin access.');
      return;
    }

    setSubmitting(true);
    let wroteFirestore = false;
    const existedInFirestore = firestoreByUid.has(targetUid);
    try {
      // 1. Write Firestore admin record first (strictly enforced by isBootstrappedAdmin())
      if (!existedInFirestore) {
        await setDoc(doc(db, 'admins', targetUid), {
          uid: targetUid,
          email: targetEmail,
          createdAt: serverTimestamp(),
        });
        wroteFirestore = true;
      }

      // 2. Mirror record to backend server store so /api/admin/* & media routes accept the co-admin
      const updatedServerList = await addServerCoAdmin(ownerUser, {
        uid: targetUid,
        email: targetEmail,
        displayName: targetName.slice(0, 80),
      });
      setServerAdmins(updatedServerList);

      setManualUid('');
      setManualEmail('');
      onNotify('success', `${targetName} (${targetEmail}) is now a Co-Admin.`);
    } catch (err) {
      if (wroteFirestore) {
        try {
          await deleteDoc(doc(db, 'admins', targetUid));
        } catch {
          // Owner can use Sync/Remove button if rollback fails
        }
      }
      setFormError(err instanceof Error ? err.message : 'Unable to add co-admin.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncAdmin = async (entry: {
    uid: string;
    email: string;
    displayName: string;
    inFirestore: boolean;
    inServer: boolean;
  }) => {
    setSyncingUid(entry.uid);
    try {
      if (!entry.inFirestore) {
        await setDoc(doc(db, 'admins', entry.uid), {
          uid: entry.uid,
          email: entry.email.toLowerCase(),
          createdAt: serverTimestamp(),
        });
      }
      if (!entry.inServer) {
        const updatedServerList = await addServerCoAdmin(ownerUser, {
          uid: entry.uid,
          email: entry.email.toLowerCase(),
          displayName: entry.displayName,
        });
        setServerAdmins(updatedServerList);
      }
      onNotify('success', `Synced admin permissions for ${entry.displayName}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to sync co-admin.');
    } finally {
      setSyncingUid(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      // Remove from server first so API access is revoked immediately
      const updatedServerList = await removeServerCoAdmin(ownerUser, removeTarget.uid);
      setServerAdmins(updatedServerList);

      if (firestoreByUid.has(removeTarget.uid)) {
        await deleteDoc(doc(db, 'admins', removeTarget.uid));
      }

      onNotify('success', `Removed admin access for ${removeTarget.email || removeTarget.uid}.`);
      setRemoveTarget(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not remove co-admin.');
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className="mt-6 space-y-6">
      {/* Primary Owner Card */}
      <section className="rounded-2xl border border-[#C81D1A]/60 bg-[#0a0404] p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#C81D1A]/20 text-[#C81D1A]">
              <Crown className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-white">Primary Owner</h2>
                <span className="rounded bg-[#C81D1A] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                  Protected
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-[#d4d4d8]">{DESIGNATED_ADMIN_EMAIL}</p>
              <p className="mt-1 text-[11px] text-[#a1a1aa]">
                Only the Primary Owner can add or remove Co-Admins. Co-Admins can manage movies, uploads, reminders, users, and plans.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadServerAdmins()}
            disabled={loadingServer}
            className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-[#2a1111] bg-[#000000] px-4 text-xs font-semibold text-[#d4d4d8] hover:border-[#C81D1A] hover:text-white disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingServer ? 'animate-spin' : ''}`} />
            <span>Refresh Sync</span>
          </button>
        </div>
      </section>

      {/* Add Co-Admin Form */}
      <section className="rounded-2xl border border-[#2a1111] bg-[#0a0404] p-5 sm:p-6">
        <div className="flex items-center gap-2 text-[#C81D1A]">
          <UserPlus className="h-5 w-5" />
          <span className="tcd-display-label text-xs">Grant Admin Access</span>
        </div>
        <h3 className="mt-1 font-display text-xl font-bold text-white">Add a Co-Admin</h3>
        <p className="mt-1 text-xs text-[#a1a1aa]">
          Ask the person to sign in once with their verified Google/email account, then select them below (or enter their Firebase UID & email). After being added, they can open{' '}
          <span className="font-mono text-[#fca5a5]">/admin</span> directly.
        </p>

        <div className="mt-4 inline-grid grid-cols-2 gap-1 rounded-xl bg-[#000000] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('select');
              setFormError(null);
            }}
            className={`min-h-[36px] rounded-lg px-4 text-xs font-bold transition-colors ${
              mode === 'select' ? 'bg-[#C81D1A] text-white' : 'text-[#a1a1aa] hover:text-white'
            }`}
          >
            Select User ({eligibleUsers.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('manual');
              setFormError(null);
            }}
            className={`min-h-[36px] rounded-lg px-4 text-xs font-bold transition-colors ${
              mode === 'manual' ? 'bg-[#C81D1A] text-white' : 'text-[#a1a1aa] hover:text-white'
            }`}
          >
            Enter UID & Email
          </button>
        </div>

        <form onSubmit={handleAddCoAdmin} className="mt-4 space-y-4">
          {mode === 'select' ? (
            eligibleUsers.length > 0 ? (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#d4d4d8]">
                  Registered User *
                </label>
                <select
                  value={selectedUid}
                  onChange={(e) => setSelectedUid(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-[#2a1111] bg-[#000000] px-3.5 text-sm text-white focus:border-[#C81D1A] focus:outline-none"
                >
                  {eligibleUsers.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.displayName} — {u.email}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="rounded-xl border border-[#2a1111] bg-[#000000] px-4 py-4 text-xs text-[#a1a1aa]">
                No eligible registered viewers found yet. Ask them to sign in once, or switch to{' '}
                <button
                  type="button"
                  onClick={() => setMode('manual')}
                  className="font-semibold text-[#fca5a5] underline hover:text-white"
                >
                  Enter UID & Email
                </button>
                .
              </div>
            )
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#d4d4d8]">
                  Firebase User UID *
                </label>
                <input
                  type="text"
                  required
                  value={manualUid}
                  onChange={(e) => setManualUid(e.target.value)}
                  placeholder="e.g. a1B2c3D4e5F6g7H8..."
                  className="min-h-[44px] w-full rounded-xl border border-[#2a1111] bg-[#000000] px-3.5 font-mono text-xs text-white placeholder-[#71717a] focus:border-[#C81D1A] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#d4d4d8]">
                  Verified Email *
                </label>
                <input
                  type="email"
                  required
                  value={manualEmail}
                  onChange={(e) => setManualEmail(e.target.value)}
                  placeholder="coadmin@gmail.com"
                  className="min-h-[44px] w-full rounded-xl border border-[#2a1111] bg-[#000000] px-3.5 text-sm text-white placeholder-[#71717a] focus:border-[#C81D1A] focus:outline-none"
                />
              </div>
            </div>
          )}

          {formError && (
            <p
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-[#C81D1A]/60 bg-[#6B0B0A]/25 px-3.5 py-2.5 text-xs text-red-100"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-[#C81D1A]" />
              <span>{formError}</span>
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || (mode === 'select' && eligibleUsers.length === 0)}
              className="tcd-display-label inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#C81D1A] px-6 text-sm text-white transition-colors hover:bg-[#E02420] disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldPlus className="h-4 w-4" />
              )}
              <span>{submitting ? 'Adding Admin...' : 'Make Admin'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Active Co-Admins List */}
      <section className="rounded-2xl border border-[#2a1111] bg-[#0a0404] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-lg font-bold text-white">
              Active Co-Admins ({combinedAdmins.length})
            </h3>
            <p className="text-xs text-[#a1a1aa]">
              Co-Admins have full Studio access but cannot add/remove admins or touch the Primary Owner.
            </p>
          </div>
          {serverError && (
            <span className="text-xs text-[#fca5a5]">{serverError}</span>
          )}
        </div>

        {combinedAdmins.length === 0 ? (
          <div className="mt-4 rounded-xl border border-[#2a1111] bg-[#000000] px-5 py-10 text-center">
            <ShieldCheck className="mx-auto h-7 w-7 text-[#6B0B0A]" />
            <p className="mt-2 font-display text-base font-bold text-white">No Co-Admins yet</p>
            <p className="mt-1 text-xs text-[#a1a1aa]">
              Only you ({DESIGNATED_ADMIN_EMAIL}) currently have admin access.
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-2.5">
            {combinedAdmins.map((entry) => {
              const fullySynced = entry.inFirestore && entry.inServer;
              return (
                <div
                  key={entry.uid}
                  className="flex flex-col gap-3 rounded-xl border border-[#2a1111] bg-[#000000] p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-display text-sm font-bold text-white">
                        {entry.displayName}
                      </p>
                      <span className="rounded bg-[#6B0B0A]/60 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                        Co-Admin
                      </span>
                      {fullySynced ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          Synced
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-300">
                          <AlertCircle className="h-3 w-3" />
                          {entry.inFirestore ? 'Missing Server Sync' : 'Missing Rules Sync'}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[#d4d4d8]">{entry.email || '—'}</p>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-[#71717a]">
                      UID: {entry.uid} · Added: {formatCreatedAt(entry.createdAt)}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {!fullySynced && (
                      <button
                        type="button"
                        disabled={syncingUid === entry.uid}
                        onClick={() => void handleSyncAdmin(entry)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-500/60 bg-amber-950/30 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-900/40 disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${syncingUid === entry.uid ? 'animate-spin' : ''}`}
                        />
                        <span>Sync Now</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setRemoveTarget({
                          uid: entry.uid,
                          email: entry.email,
                          displayName: entry.displayName,
                        })
                      }
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#2a1111] px-3 text-xs font-semibold text-[#fca5a5] transition-colors hover:border-[#C81D1A] hover:bg-[#C81D1A] hover:text-white"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Confirm Removal Modal */}
      {removeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Remove co-admin access"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/92 p-4"
        >
          <div className="relative w-full max-w-md rounded-2xl border border-[#C81D1A]/70 bg-[#050202] p-6">
            <button
              type="button"
              onClick={() => setRemoveTarget(null)}
              aria-label="Close confirmation dialog"
              className="absolute top-3.5 right-3.5 flex h-8 w-8 items-center justify-center rounded-full text-[#a1a1aa] hover:bg-[#6B0B0A]/30 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
            <h4 className="font-display text-xl font-bold text-white">Remove Co-Admin?</h4>
            <p className="mt-2 text-xs leading-relaxed text-[#d4d4d8]">
              <strong className="text-white">{removeTarget.displayName || removeTarget.email}</strong>{' '}
              ({removeTarget.email || removeTarget.uid}) will immediately lose access to the Studio
              Admin panel and backend management tools.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRemoveTarget(null)}
                className="min-h-[40px] rounded-full border border-[#2a1111] px-4 text-xs font-semibold text-[#d4d4d8] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={removing}
                onClick={() => void handleConfirmRemove()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[#C81D1A] px-5 text-xs font-bold text-white hover:bg-[#E02420] disabled:opacity-60"
              >
                {removing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                <span>{removing ? 'Removing...' : 'Remove Access'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
