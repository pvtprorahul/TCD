import { Check, ChevronRight, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { recordAuditEvent } from '../lib/analytics';
import { triggerSparkBurst } from '../lib/sparks';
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
  const [progress, setProgress] = useState(0);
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
    const track = trackRef.current;
    if (track) {
      const rect = track.getBoundingClientRect();
      triggerSparkBurst(rect.right - 28, rect.top + rect.height / 2, 'strong');
    }
    void recordAuditEvent('human_verify');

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
    const track = trackRef.current;
    if (track) {
      maxTravelRef.current = Math.max(120, track.getBoundingClientRect().width - 56);
    }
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
      className={`fixed inset-0 z-[100] flex items-center justify-center bg-[#000000]/94 p-4 transition-opacity duration-300 ${
        leaving ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="w-full max-w-sm rounded-2xl border border-[#6B0B0A]/75 bg-[#050202] p-6 text-center shadow-[0_24px_80px_-20px_rgba(200,29,26,0.45)] sm:p-7">
        <img
          src="/tcd-crimson-logo.png"
          alt="TRENDCALLDOOM (TCD) logo"
          width={760}
          height={372}
          decoding="async"
          className="mx-auto h-14 w-auto select-none object-contain sm:h-16"
        />

        <div className="mx-auto mt-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#C81D1A]/60 bg-[#6B0B0A]/30 text-[#C81D1A]">
          {verified ? <Check className="h-6 w-6 text-white" /> : <ShieldCheck className="h-6 w-6" />}
        </div>

        <h1 className="tcd-display-grunge mt-4 text-3xl text-white sm:text-4xl">
          {verified
            ? isHi
              ? 'स्वागत है!'
              : 'Verified!'
            : isHi
              ? 'क्या आप इंसान हैं?'
              : 'Are you human?'}
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-[#d4d4d8] sm:text-sm">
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
          className="relative mt-6 h-14 w-full select-none overflow-hidden rounded-full border border-[#6B0B0A] bg-[#0a0404] p-1"
        >
          {/* Filled crimson/maroon progress track (GPU scaleX, zero layout thrash) */}
          <div
            className={`absolute inset-0 origin-left rounded-full bg-gradient-to-r from-[#6B0B0A]/80 to-[#C81D1A]/50 ${
              dragging ? '' : 'transition-transform duration-200'
            }`}
            style={{ transform: `scaleX(${verified ? 1 : Math.min(1, progress * 0.85 + 0.16)})` }}
          />

          {/* Track Hint Label */}
          <div
            className="tcd-display-label pointer-events-none absolute inset-0 flex items-center justify-center pl-8 text-sm text-white/85 transition-opacity duration-150"
            style={{ opacity: verified ? 0 : Math.max(0, 1 - progress * 1.4) }}
          >
            {isHi ? 'सत्यापित करने के लिए स्लाइड करें' : 'Slide to verify'}
          </div>

          {/* Verified Label */}
          {verified && (
            <div className="tcd-display-label pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-sm text-white">
              <Check className="h-4 w-4 text-[#C81D1A]" />
              <span>{isHi ? 'सत्यापन सफल' : 'Access Granted'}</span>
            </div>
          )}

          {/* Draggable Thumb (GPU translate3d, zero layout thrash) */}
          <button
            type="button"
            role="slider"
            data-spark="subtle"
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
              transform: `translate3d(${(verified ? 1 : progress) * maxTravelRef.current}px, 0, 0)`,
            }}
            className={`absolute top-1 left-1 flex h-12 w-12 touch-none items-center justify-center rounded-full bg-[#C81D1A] text-white shadow-[0_0_20px_rgba(200,29,26,0.55)] focus:outline-none focus:ring-2 focus:ring-white/70 ${
              dragging ? 'cursor-grabbing bg-[#E02420]' : 'cursor-grab transition-transform duration-200 hover:bg-[#E02420]'
            }`}
          >
            {verified ? (
              <Check className="h-5 w-5 stroke-[2.5]" />
            ) : (
              <ChevronRight className="h-5 w-5 stroke-[2.5]" />
            )}
          </button>
        </div>

        <p className="mt-4 text-[11px] font-medium tracking-wide text-[#9ca3af]">
          {isHi ? 'इस सेशन में केवल एक बार पूछा जाएगा' : 'Quick check · Once per session'}
        </p>
      </div>
    </div>
  );
}
