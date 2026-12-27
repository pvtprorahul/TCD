import { CheckCircle2, Crown, Gift, Sparkles, X } from 'lucide-react';
import { useEffect } from 'react';
import { findPlanById } from '../lib/plans';
import { triggerSparkBurst } from '../lib/sparks';
import type { UILanguage, UserNotificationEntry } from '../lib/types';

interface SubscriptionWelcomeModalProps {
  notification: UserNotificationEntry | null;
  language: UILanguage;
  onDismiss: (notif: UserNotificationEntry) => void;
  onViewPlan: (notif: UserNotificationEntry) => void;
}

export function SubscriptionWelcomeModal({
  notification,
  language,
  onDismiss,
  onViewPlan,
}: SubscriptionWelcomeModalProps) {
  const isHi = language === 'HI';

  useEffect(() => {
    if (!notification) return;
    const t = window.setTimeout(() => {
      triggerSparkBurst(window.innerWidth / 2, window.innerHeight * 0.36, 'strong');
    }, 160);
    return () => window.clearTimeout(t);
  }, [notification]);

  if (!notification) return null;

  const isRevoked = notification.kind === 'plan_revoked';
  const matchedPlan = notification.planId ? findPlanById(notification.planId) : undefined;
  const perks = matchedPlan ? (isHi ? matchedPlan.featuresHi : matchedPlan.features).slice(0, 4) : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={notification.title}
      className="fixed inset-0 z-[95] flex items-center justify-center bg-[#000000]/92 p-4"
    >
      <div className="tcd-fade-up relative w-full max-w-md overflow-hidden rounded-2xl border border-[#C81D1A]/80 bg-gradient-to-b from-[#170505] via-[#090202] to-[#000000] p-6 text-center shadow-[0_24px_90px_-15px_rgba(200,29,26,0.65)] sm:p-7">
        <button
          type="button"
          onClick={() => onDismiss(notification)}
          aria-label="Close notification"
          className="absolute top-3.5 right-3.5 flex h-9 w-9 items-center justify-center rounded-full text-[#a1a1aa] transition-colors hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Subtle crimson top accent bar */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 right-0 left-0 h-1 bg-gradient-to-r from-[#6B0B0A] via-[#C81D1A] to-[#6B0B0A]"
        />

        <img
          src="/tcd-crimson-logo.png"
          alt="TRENDCALLDOOM (TCD) logo"
          width={760}
          height={372}
          decoding="async"
          className="mx-auto h-12 w-auto select-none object-contain"
        />

        <div className="mx-auto mt-3 flex h-14 w-14 items-center justify-center rounded-full border border-[#C81D1A] bg-[#C81D1A]/20 text-white shadow-[0_0_28px_rgba(200,29,26,0.5)]">
          {isRevoked ? (
            <Gift className="h-6 w-6 text-[#fca5a5]" />
          ) : (
            <Crown className="h-7 w-7 text-[#fbbf24]" />
          )}
        </div>

        <p className="tcd-display-label mt-3 inline-flex items-center gap-1.5 text-xs text-[#C81D1A]">
          <Sparkles className="h-3.5 w-3.5" />
          <span>
            {isRevoked
              ? isHi
                ? 'प्लान अपडेट'
                : 'PLAN UPDATE'
              : isHi
                ? 'बधाई हो · खास तोहफ़ा'
                : 'CONGRATULATIONS · SPECIAL GIFT'}
          </span>
        </p>

        <h2 className="tcd-display-grunge mt-1 text-2xl text-white sm:text-3xl">
          {notification.title}
        </h2>

        {notification.planName && !isRevoked && (
          <div className="mx-auto mt-3 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-[#C81D1A]/60 bg-[#6B0B0A]/35 px-4 py-1.5">
            <span className="font-display text-sm font-extrabold uppercase text-white">
              {notification.planName}
            </span>
            {notification.expiresLabel && (
              <span className="text-[11px] font-semibold text-[#fca5a5]">
                · {notification.expiresLabel}
              </span>
            )}
          </div>
        )}

        <p className="mt-4 rounded-xl border border-[#2a1111] bg-[#000000]/80 px-4 py-3 text-sm leading-relaxed text-[#f4f4f5]">
          {notification.message}
        </p>

        {!isRevoked && perks.length > 0 && (
          <ul className="mt-4 space-y-1.5 text-left text-xs text-[#d4d4d8]">
            {perks.map((perk) => (
              <li key={perk} className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#C81D1A]" />
                <span>{perk}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
          <button
            type="button"
            data-spark="strong"
            onClick={() => onDismiss(notification)}
            className="tcd-play-pulse tcd-display-label inline-flex min-h-[44px] flex-1 items-center justify-center rounded-full bg-[#C81D1A] px-5 text-sm text-white transition-colors hover:bg-[#E02420]"
          >
            {isRevoked
              ? isHi
                ? 'समझ गया'
                : 'Got It'
              : isHi
                ? 'अभी देखना शुरू करें'
                : 'Start Watching Now'}
          </button>
          {!isRevoked && (
            <button
              type="button"
              onClick={() => onViewPlan(notification)}
              className="tcd-display-label inline-flex min-h-[44px] items-center justify-center rounded-full border border-[#6B0B0A] px-5 text-sm text-white transition-colors hover:border-[#C81D1A] hover:bg-[#6B0B0A]/30"
            >
              {isHi ? 'मेरा प्लान' : 'View Plan'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
