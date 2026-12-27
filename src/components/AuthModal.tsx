import { Loader2, Mail, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { getFriendlyAuthError } from '../lib/firebase';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  title?: string;
  subtitle?: string;
}

export function AuthModal({
  open,
  onClose,
  onSuccess,
  title = 'Sign In to TRENDCALLDOOM',
  subtitle = 'Continue with Google or email to watch movies and series across devices.',
}: AuthModalProps) {
  const { signInWithGoogle, signInWithEmail, signUpWithEmail } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!open) return null;

  const handleGoogle = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await signInWithGoogle();
      onSuccess?.();
      onClose();
    } catch (err) {
      setError(getFriendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'signin') {
        await signInWithEmail(email, password);
        onSuccess?.();
        onClose();
      } else {
        if (!displayName.trim()) {
          setError('Please enter your name.');
          setBusy(false);
          return;
        }
        await signUpWithEmail(displayName, email, password);
        setNotice('Account created! Check your inbox to verify your email.');
        onSuccess?.();
        if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = window.setTimeout(() => {
          closeTimerRef.current = null;
          onClose();
        }, 800);
      }
    } catch (err) {
      setError(getFriendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/92 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tcd-auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[#6B0B0A]/70 bg-[#050202] p-5 shadow-[0_24px_80px_-24px_rgba(200,29,26,0.45)] sm:p-7">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label="Close sign in dialog"
          className="absolute top-3.5 right-3.5 flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-[#a1a1aa] transition-colors hover:bg-[#6B0B0A]/30 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>

        <img
          src="/tcd-crimson-logo.png"
          alt="TRENDCALLDOOM (TCD) logo"
          width={760}
          height={372}
          decoding="async"
          className="h-11 w-auto select-none object-contain"
        />
        <h2 id="tcd-auth-modal-title" className="tcd-display-grunge mt-2 text-3xl text-white">
          {title}
        </h2>
        <p className="mt-1.5 text-sm text-[#a1a1aa]">{subtitle}</p>

        {/* Google Sign-In */}
        <button
          type="button"
          data-spark="normal"
          onClick={handleGoogle}
          disabled={busy}
          className="mt-6 flex min-h-[46px] w-full items-center justify-center gap-3 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-[#000000] transition-colors hover:bg-[#f3f4f6] disabled:opacity-60"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
          )}
          <span>Continue with Google</span>
        </button>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-[#2a1111]" />
          <span className="tcd-display-label text-xs text-[#a1a1aa]">OR EMAIL</span>
          <div className="h-px flex-1 bg-[#2a1111]" />
        </div>

        {/* Mode toggle tabs */}
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-[#0d0505] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setError(null);
            }}
            className={`tcd-display-label min-h-[38px] rounded-md text-sm transition-colors ${
              mode === 'signin'
                ? 'bg-[#6B0B0A]/65 text-white'
                : 'text-[#a1a1aa] hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
            className={`tcd-display-label min-h-[38px] rounded-md text-sm transition-colors ${
              mode === 'signup'
                ? 'bg-[#6B0B0A]/65 text-white'
                : 'text-[#a1a1aa] hover:text-white'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleEmailSubmit} className="space-y-3">
          {mode === 'signup' && (
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
              required
              maxLength={80}
              className="min-h-[44px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3.5 text-sm text-white placeholder-[#71717a] focus:border-[#C81D1A] focus:outline-none"
            />
          )}
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            required
            autoComplete="email"
            className="min-h-[44px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3.5 text-sm text-white placeholder-[#71717a] focus:border-[#C81D1A] focus:outline-none"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (min. 6 characters)"
            required
            minLength={6}
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            className="min-h-[44px] w-full rounded-lg border border-[#2a1111] bg-[#000000] px-3.5 text-sm text-white placeholder-[#71717a] focus:border-[#C81D1A] focus:outline-none"
          />

          {error && (
            <p role="alert" className="rounded-lg border border-[#C81D1A]/60 bg-[#6B0B0A]/25 px-3 py-2 text-xs text-red-100">
              {error}
            </p>
          )}
          {notice && (
            <p className="rounded-lg border border-[#C81D1A]/50 bg-[#6B0B0A]/20 px-3 py-2 text-xs text-white">
              {notice}
            </p>
          )}

          <button
            type="submit"
            data-spark="normal"
            disabled={busy}
            className="tcd-display-label flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full border border-[#C81D1A] bg-[#C81D1A] px-5 py-2.5 text-sm text-white transition-colors hover:bg-[#E02420] disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
            <span>{mode === 'signin' ? 'Sign In with Email' : 'Create Viewer Account'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
