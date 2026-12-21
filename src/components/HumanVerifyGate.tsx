import { Check, ChevronRight, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { UILanguage } from '../lib/types';

const SESSION_KEY = 'tcd_human_verified';

function shouldSkipGate(): boolean {
  try {
    const path = window.location.pathname.replace(/\/+$/, '') || '/';
    if (path === '/admin') return true;
    const params = new URLSearchParams(window.location.search);
    if (params.has('tcd_payment') || params.has('tcd_order') || params.has('order_id')) {
      window.sessionStorage.setItem(SESSION_KEY, '1');
      return true;
    }
    return window.sessionStorage.getItem(SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

interface HumanVerifyGateProps {
  language: UILanguage;
}

export function HumanVerifyGate({ language }: HumanVerifyGateProps) {
  const [visible, setVisible] = useState<boolean>(() => !shouldSkipGate());
  const [verified, setVerified] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [progress, setProgress] = useState(0); // 0 to 1
  const [dragging, setDragging] = useState(false);

  const trackRef = useRef<HTMLDivElement>(null);
  const startXRef = useRef(0);
  const maxTravelRef = useRef(200);
  const doneRef = useRef(false);
  const exitTimersRef = useRef<number[]>([]);
  const isHi = language === 'HI';

  useEffect(() => {
    return () => {
      exitTimersRef.current.forEach((id) => window.clearTimeout(id));
      exitTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [visible]);

  const completeVerification = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    setProgress(1);
    setDragging(false);
    setVerified(true);
    try {
      window.sessionStorage.setItem(SESSION_KEY, '1');
    } catch {
      // ignore restricted sessionStorage
    }
    const t1 = window.setTimeout(() => {
      setLeaving(true);
    }, 450);
    const t2 = window.setTimeout(() => {
      setVisible(false);
    }, 780);
    exitTimersRef.current.push(t1, t2);
  }, []);

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (doneRef.current) return;
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    maxTravelRef.current = Math.max(120, rect.width - 56);
    startXRef.current = e.clientX - progress * maxTravelRef.current;
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!dragging || doneRef.current) return;
    const delta = e.clientX - startXRef.current;
    const next = Math.max(0, Math.min(1, delta / maxTravelRef.current));
    setProgress(next);
    if (next >= 0.88) {
      completeVerification();
    }
  };

  const handlePointerUp = () => {
    if (doneRef.current) return;
    setDragging(false);
    if (progress >= 0.86) {
      completeVerification();
    } else {
      setProgress(0);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (doneRef.current) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'End') {
      e.preventDefault();
      completeVerification();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = Math.min(1, progress + 0.25);
      setProgress(next);
      if (next >= 0.88) completeVerification();
    }
  };

  if (!visible) return null;

  const pct = Math.round(progress * 100);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isHi ? 'मानव सत्यापन' : 'Human Verification'}
      className={`fixed inset-0 z-[100] flex items-center justify-center bg-[#0b0c0e]/70 p-4 backdrop-blur-2xl transition-opacity duration-300 ${
        leaving ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="w-full max-w-sm rounded-2xl border border-[#24282e] bg-[#141619]/95 p-6 text-center shadow-2xl sm:p-7">
        <img
          src="/tcd-logo-white.png"
          alt="TCD"
          width={600}
          height={209}
          decoding="async"
          className="mx-auto h-7 w-auto select-none object-contain"
        />

        <div className="mx-auto mt-4 flex h-12 w-12 items-center justify-center rounded-full border border-[#c8f31d]/40 bg-[#c8f31d]/10 text-[#c8f31d]">
          {verified ? <Check className="h-6 w-6" /> : <ShieldCheck className="h-6 w-6" />}
        </div>

        <h1 className="mt-4 font-display text-xl font-bold text-white sm:text-2xl">
          {verified
            ? isHi
              ? 'स्वागत है!'
              : 'Verified!'
            : isHi
              ? 'क्या आप इंसान हैं?'
              : 'Are you human?'}
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-[#9ca3af] sm:text-sm">
          {verified
            ? isHi
              ? 'TRENDCALLDOOM खुल रहा है...'
              : 'Entering TRENDCALLDOOM...'
            : isHi
              ? 'आगे बढ़ने के लिए नीचे स्लाइडर को दाईं ओर खींचें।'
              : 'Slide across to unlock streaming on TRENDCALLDOOM.'}
        </p>

        {/* Tactile Slide-to-Verify Track */}
        <div
          ref={trackRef}
          className="relative mt-6 h-14 w-full select-none overflow-hidden rounded-full border border-[#2a2f37] bg-[#0b0c0e] p-1"
        >
          {/* Filled neon progress track */}
          <div
            className={`absolute inset-y-0 left-0 rounded-full bg-[#c8f31d]/20 ${
              dragging ? '' : 'transition-all duration-200'
            }`}
            style={{ width: verified ? '100%' : `calc(${pct}% + 52px)` }}
          />

          {/* Track Hint Label */}
          <div
            className="pointer-events-none absolute inset-0 flex items-center justify-center pl-8 text-xs font-semibold tracking-wide text-[#d1d5db] transition-opacity duration-150"
            style={{ opacity: verified ? 0 : Math.max(0, 1 - progress * 1.4) }}
          >
            {isHi ? 'सत्यापित करने के लिए स्लाइड करें' : 'Slide to verify'}
          </div>

          {/* Verified Label */}
          {verified && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-xs font-bold tracking-wide text-[#c8f31d]">
              <Check className="h-4 w-4" />
              <span>{isHi ? 'सत्यापन सफल' : 'Access Granted'}</span>
            </div>
          )}

          {/* Draggable Thumb */}
          <button
            type="button"
            role="slider"
            aria-label={isHi ? 'सत्यापित करने के लिए दाईं ओर स्लाइड करें' : 'Slide right to verify'}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            disabled={verified}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={handleKeyDown}
            style={{
              left: verified
                ? 'calc(100% - 52px)'
                : `calc(${progress} * (100% - 56px) + 4px)`,
            }}
            className={`absolute top-1 flex h-12 w-12 touch-none items-center justify-center rounded-full bg-[#c8f31d] text-[#0b0c0e] shadow-lg focus:outline-none focus:ring-2 focus:ring-white/60 ${
              dragging ? 'scale-105 cursor-grabbing' : 'cursor-grab transition-all duration-200'
            }`}
          >
            {verified ? (
              <Check className="h-5 w-5 stroke-[2.5]" />
            ) : (
              <ChevronRight className="h-5 w-5 stroke-[2.5]" />
            )}
          </button>
        </div>

        <p className="mt-4 text-[11px] text-[#6b7280]">
          {isHi ? 'इस सेशन में केवल एक बार पूछा जाएगा' : 'Quick check · Once per session'}
        </p>
      </div>
    </div>
  );
}
