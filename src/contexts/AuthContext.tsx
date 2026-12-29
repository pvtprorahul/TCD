import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DESIGNATED_ADMIN_EMAIL } from '../lib/constants';
import {
  getPrivacySafeDeviceSummary,
  isHumanVerifiedInSession,
  recordAuditEvent,
} from '../lib/analytics';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import type { UILanguage } from '../lib/types';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  adminChecked: boolean;
  signInWithGoogle: () => Promise<User>;
  signInWithEmail: (email: string, password: string) => Promise<User>;
  signUpWithEmail: (displayName: string, email: string, password: string) => Promise<User>;
  logOut: () => Promise<void>;
  syncPreferredLanguage: (lang: UILanguage) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminChecked, setAdminChecked] = useState(false);
  const profileEnsuredUidRef = useRef<string | null>(null);
  const lastAuthUidRef = useRef<string | null | undefined>(undefined);

  const checkAdminRole = useCallback(async (currentUser: User | null): Promise<boolean> => {
    if (!currentUser) {
      setIsAdmin(false);
      setAdminChecked(true);
      return false;
    }

    // Admin access strictly requires a verified email to prevent spoofing
    if (!currentUser.emailVerified) {
      setIsAdmin(false);
      setAdminChecked(true);
      return false;
    }

    const emailMatches =
      (currentUser.email ?? '').toLowerCase() === DESIGNATED_ADMIN_EMAIL.toLowerCase();

    if (emailMatches) {
      setIsAdmin(true);
      setAdminChecked(true);
      return true;
    }

    try {
      const snap = await getDoc(doc(db, 'admins', currentUser.uid));
      const allowed = snap.exists();
      setIsAdmin(allowed);
      setAdminChecked(true);
      return allowed;
    } catch {
      setIsAdmin(false);
      setAdminChecked(true);
      return false;
    }
  }, []);

  const ensureViewerProfile = useCallback(
    async (currentUser: User, preferredLanguage: UILanguage = 'EN', force = false) => {
      // Firestore rules require verified email for profile writes; skip silently for unverified email sign-ups
      if (!currentUser.emailVerified || !currentUser.email) return;
      if (!force && profileEnsuredUidRef.current === currentUser.uid) return;
      profileEnsuredUidRef.current = currentUser.uid;

      const path = `users/${currentUser.uid}/private/profile`;
      try {
        const profileRef = doc(db, 'users', currentUser.uid, 'private', 'profile');
        const existingSnap = await getDoc(profileRef);
        const safeName = (currentUser.displayName || currentUser.email.split('@')[0] || 'Viewer').slice(0, 80);

        if (!existingSnap.exists()) {
          await setDoc(profileRef, {
            uid: currentUser.uid,
            displayName: safeName,
            email: currentUser.email,
            preferredLanguage,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        // Sync non-PII directory record (strictly listable only by sole admin)
        const dirRef = doc(db, 'user_directory', currentUser.uid);
        const dirSnap = await getDoc(dirRef);
        if (!dirSnap.exists()) {
          await setDoc(dirRef, {
            uid: currentUser.uid,
            displayName: safeName,
            preferredLanguage,
            emailVerified: true,
            humanVerified: isHumanVerifiedInSession(),
            accountStatus: 'active',
            deviceSummary: getPrivacySafeDeviceSummary(),
            lastLoginAt: serverTimestamp(),
            watchedCount: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(dirRef, {
            displayName: safeName,
            emailVerified: true,
            humanVerified: isHumanVerifiedInSession(),
            deviceSummary: getPrivacySafeDeviceSummary(),
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        // Log via structured handler without blocking viewer playback
        try {
          handleFirestoreError(error, OperationType.WRITE, path);
        } catch {
          // Non-fatal for playback flow
        }
      }
    },
    [],
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      const nextUid = nextUser?.uid ?? null;
      if (!nextUser) {
        profileEnsuredUidRef.current = null;
      }
      if (lastAuthUidRef.current !== nextUid) {
        lastAuthUidRef.current = nextUid;
        setAdminChecked(false);
      }
      setUser(nextUser);
      setAuthReady(true);
      await checkAdminRole(nextUser);
      if (nextUser && nextUser.emailVerified) {
        void ensureViewerProfile(nextUser);
      }
    });
    return unsubscribe;
  }, [checkAdminRole, ensureViewerProfile]);

  const signInWithGoogle = useCallback(async (): Promise<User> => {
    const result = await signInWithPopup(auth, googleProvider);
    await checkAdminRole(result.user);
    await ensureViewerProfile(result.user, 'EN', true);
    void recordAuditEvent('login');
    return result.user;
  }, [checkAdminRole, ensureViewerProfile]);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<User> => {
      const result = await signInWithEmailAndPassword(auth, email.trim(), password);
      await checkAdminRole(result.user);
      if (result.user.emailVerified) {
        await ensureViewerProfile(result.user, 'EN', true);
        void recordAuditEvent('login');
      }
      return result.user;
    },
    [checkAdminRole, ensureViewerProfile],
  );

  const signUpWithEmail = useCallback(
    async (displayName: string, email: string, password: string): Promise<User> => {
      const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const trimmedName = displayName.trim().slice(0, 80);
      if (trimmedName) {
        await updateProfile(result.user, { displayName: trimmedName });
      }
      try {
        await sendEmailVerification(result.user);
      } catch {
        // Verification email delivery may fail in restricted environments; account remains usable for viewing
      }
      await checkAdminRole(result.user);
      return result.user;
    },
    [checkAdminRole],
  );

  const logOut = useCallback(async () => {
    await signOut(auth);
    profileEnsuredUidRef.current = null;
    setIsAdmin(false);
  }, []);

  const syncPreferredLanguage = useCallback(async (lang: UILanguage) => {
    const currentUser = auth.currentUser;
    if (!currentUser || !currentUser.emailVerified || !currentUser.email) return;
    const profileRef = doc(db, 'users', currentUser.uid, 'private', 'profile');
    try {
      const snap = await getDoc(profileRef);
      if (!snap.exists()) {
        await ensureViewerProfile(currentUser, lang, true);
        return;
      }
      const currentName = (snap.data()?.displayName as string) || currentUser.displayName || 'Viewer';
      await setDoc(
        profileRef,
        {
          uid: currentUser.uid,
          displayName: currentName.slice(0, 80),
          email: currentUser.email,
          preferredLanguage: lang,
          createdAt: snap.data()?.createdAt ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch {
      // Ignore profile sync error when user just toggled language UI
    }
  }, [ensureViewerProfile]);

  const contextValue = useMemo(
    () => ({
      user,
      authReady,
      isAdmin,
      adminChecked,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      logOut,
      syncPreferredLanguage,
    }),
    [
      user,
      authReady,
      isAdmin,
      adminChecked,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      logOut,
      syncPreferredLanguage,
    ],
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
