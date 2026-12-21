import { ArrowLeft, Check, CreditCard, Crown, Loader2, ShieldCheck, Smartphone, Sparkles } from 'lucide-react';
import { useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { resolveMovieTier, useSubscription } from '../contexts/SubscriptionContext';
import { EXCLUSIVE_MOVIE_PRICE_INR, formatInr, PREMIUM_PLANS, type PlanId } from '../lib/plans';
import type { MovieRecord, UILanguage } from '../lib/types';
import { MovieCard } from './MovieCard';

interface PremiumPlansViewProps {
  language: UILanguage;
  catalog: MovieRecord[];
  onBack: () => void;
  onSelectMovie: (movie: MovieRecord) => void;
  onRequireAuth: () => void;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function PremiumPlansView({
  language,
  catalog,
  onBack,
  onSelectMovie,
  onRequireAuth,
  onNotify,
}: PremiumPlansViewProps) {
  const { user } = useAuth();
  const { entitlements, checkingOutId, startCheckout } = useSubscription();
  const isHi = language === 'HI';

  const exclusiveMovies = useMemo(
    () => catalog.filter((m) => resolveMovieTier(m) === 'exclusive_999'),
    [catalog],
  );

  const handleSelectPlan = (planId: PlanId) => {
    void startCheckout({
      itemId: planId,
      onRequireAuth,
      onSuccess: () => {
        onNotify(
          'success',
          isHi
            ? 'आपका प्रीमियम प्लान सक्रिय हो गया है!'
            : 'Your TRENDCALLDOOM Premium plan is now active!',
        );
      },
      onError: (msg) => {
        onNotify('error', msg);
      },
    });
  };

  return (
    <div className="min-h-screen bg-[#0b0c0e] pt-18 pb-16 sm:pt-24 sm:pb-20">
      <div className="mx-auto max-w-7xl px-3.5 sm:px-6 lg:px-8">
        {/* Back link */}
        <button
          type="button"
          onClick={onBack}
          className="mb-4 inline-flex min-h-[40px] items-center gap-2 rounded-full px-2.5 text-xs font-semibold text-white/85 transition-colors hover:bg-white/10 hover:text-[#c8f31d] sm:mb-6 sm:px-3 sm:text-sm"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{isHi ? 'वापस' : 'Back to Home'}</span>
        </button>

        {/* Hero Heading */}
        <div className="max-w-3xl">
          <p className="font-display text-xs font-semibold tracking-[0.24em] text-[#c8f31d]">
            {isHi ? 'TRENDCALLDOOM प्रीमियम' : 'TRENDCALLDOOM PREMIUM'}
          </p>
          <h1
            className="mt-3 font-display text-[clamp(2rem,4.5vw,3.4rem)] leading-[1.08] font-bold tracking-tight text-white"
            style={{ textWrap: 'balance' }}
          >
            {isHi ? (
              <>
                चुनें अपना <span className="text-[#c8f31d]">प्रीमियम</span> प्लान
              </>
            ) : (
              <>
                Upgrade to <span className="text-[#c8f31d]">Unlimited</span> Cinema
              </>
            )}
          </h1>
          <p className="mt-3 max-w-2xl text-sm text-[#9ca3af] sm:text-base">
            {isHi
              ? '₹99/माह से शुरुआत करें या ₹999 वन-टाइम अल्टीमेट VIP के साथ सभी एक्सक्लूसिव फ़िल्में हमेशा के लिए अनलॉक करें।'
              : 'Start from ₹99/month or unlock every ₹999 exclusive blockbuster permanently with Ultimate VIP. Smooth streaming on mobile and desktop.'}
          </p>
        </div>

        {/* Active Subscription Status Banner */}
        {user && entitlements.hasPremiumAccess && (
          <div className="mt-7 flex flex-col gap-2 rounded-2xl border border-[#c8f31d]/45 bg-[#141712] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <Crown className="h-5 w-5 shrink-0 text-[#c8f31d]" />
              <div>
                <p className="font-display text-sm font-bold text-white">
                  {isHi ? 'सक्रिय प्लान: ' : 'Active Plan: '}
                  <span className="text-[#c8f31d]">{entitlements.activePlanName}</span>
                </p>
                <p className="text-xs text-[#d1d5db]">
                  {entitlements.planExpiresAt
                    ? `${isHi ? 'वैधता: ' : 'Valid until '}${new Date(entitlements.planExpiresAt).toLocaleDateString('en-IN')}`
                    : isHi
                      ? 'लाइफ़टाइम VIP एक्सेस — सभी ₹999 एक्सक्लूसिव फ़िल्में अनलॉक'
                      : 'Lifetime VIP Access — all ₹999 Exclusive movies unlocked'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Clean Pay with UPI Indicator */}
        <div className="mt-6 flex flex-wrap items-center gap-2.5 text-xs font-medium text-[#d1d5db]">
          <Smartphone className="h-4 w-4 shrink-0 text-[#c8f31d]" />
          <span className="font-semibold text-white">
            {isHi ? 'UPI से सुरक्षित भुगतान करें' : 'Pay with UPI'}
          </span>
          <span aria-hidden="true" className="text-[#4b5563]">·</span>
          <span className="text-[#9ca3af]">
            {isHi ? 'GPay, PhonePe, Paytm और FamPay' : 'GPay, PhonePe, Paytm & FamPay'}
          </span>
        </div>

        {/* 4 Plans Grid */}
        <div className="mt-7 grid grid-cols-1 gap-4 sm:mt-10 sm:gap-5 md:grid-cols-2 xl:grid-cols-4">
          {PREMIUM_PLANS.map((plan) => {
            const isVip = plan.id === 'vip_999';
            const isPopular = plan.id === 'quarterly_249';
            const isCurrent = entitlements.activePlanId === plan.id;
            const isBusy = checkingOutId === plan.id;

            return (
              <div
                key={plan.id}
                className={`relative flex flex-col rounded-2xl border p-5 transition-colors sm:p-6 ${
                  isVip
                    ? 'border-[#c8f31d] bg-[#151812]'
                    : isPopular
                      ? 'border-[#c8f31d]/45 bg-[#141619]'
                      : 'border-[#24282e] bg-[#141619]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white">
                      {isHi ? plan.nameHi : plan.name}
                    </h2>
                    <p className="mt-1 text-xs font-medium text-[#9ca3af]">{plan.maxQuality}</p>
                  </div>
                  {(plan.badge || isVip) && (
                    <span
                      className={`shrink-0 text-[11px] font-bold tracking-wide ${
                        isVip ? 'text-[#c8f31d]' : 'text-white/90'
                      }`}
                    >
                      {isHi ? plan.badgeHi : plan.badge}
                    </span>
                  )}
                </div>

                {/* Price */}
                <div className="mt-5 flex items-baseline gap-1.5 tabular-nums">
                  <span className="font-display text-4xl font-extrabold text-white">
                    {formatInr(plan.priceInr)}
                  </span>
                  <span className="text-xs font-medium text-[#9ca3af]">
                    {isHi ? plan.billingLabelHi : plan.billingLabel}
                  </span>
                </div>

                <p className="mt-3 text-xs leading-relaxed text-[#d1d5db]">
                  {isHi ? plan.summaryHi : plan.summary}
                </p>

                <ul className="mt-5 flex-1 space-y-2.5 border-t border-[#24282e] pt-5 text-xs text-[#e5e7eb]">
                  {(isHi ? plan.featuresHi : plan.features).map((feature) => (
                    <li key={feature} className="flex items-start gap-2.5">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#c8f31d]" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  disabled={Boolean(checkingOutId) || isCurrent}
                  onClick={() => handleSelectPlan(plan.id)}
                  className={`mt-6 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full px-5 text-xs font-bold tracking-[0.06em] transition-colors disabled:opacity-60 ${
                    isCurrent
                      ? 'border border-[#c8f31d]/40 bg-transparent text-[#c8f31d]'
                      : isVip || isPopular
                        ? 'bg-[#c8f31d] text-[#0b0c0e] hover:bg-[#d7ff36]'
                        : 'border border-[#c8f31d] bg-transparent text-white hover:bg-[#c8f31d] hover:text-[#0b0c0e]'
                  }`}
                >
                  {isBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : isVip ? (
                    <Crown className="h-3.5 w-3.5" />
                  ) : null}
                  <span>
                    {isCurrent
                      ? isHi
                        ? 'सक्रिय प्लान'
                        : 'CURRENT PLAN'
                      : isHi
                        ? `${formatInr(plan.priceInr)} में चुनें`
                        : `CHOOSE ${formatInr(plan.priceInr)}`}
                  </span>
                </button>
              </div>
            );
          })}
        </div>

        {/* Supported Payment Methods & Guarantees */}
        <div className="mt-10 grid grid-cols-1 gap-4 border-y border-[#24282e] py-6 text-xs text-[#d1d5db] sm:grid-cols-3">
          <div className="flex items-center gap-3">
            <Smartphone className="h-5 w-5 shrink-0 text-[#c8f31d]" />
            <span>
              {isHi
                ? 'Pay with UPI • GPay, PhonePe, Paytm, FamPay'
                : 'Pay with UPI • GPay, PhonePe, Paytm & FamPay'}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <CreditCard className="h-5 w-5 shrink-0 text-[#c8f31d]" />
            <span>
              {isHi
                ? 'आधिकारिक सुरक्षित चेकआउट पेज पर भुगतान'
                : 'Official hosted checkout redirect'}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 shrink-0 text-[#c8f31d]" />
            <span>
              {isHi
                ? 'वापस आने पर तुरंत ऑटो वेरिफिकेशन'
                : 'Instant automatic verification on return'}
            </span>
          </div>
        </div>

        {/* Recent Payments History */}
        {user && entitlements.payments.length > 0 && (
          <section className="mt-12">
            <h2 className="font-display text-xl font-bold text-white">
              {isHi ? 'आपकी पेमेंट रसीदें' : 'Recent Payments'}
            </h2>
            <div className="mt-4 overflow-x-auto rounded-xl border border-[#24282e] bg-[#141619]">
              <table className="w-full min-w-[520px] text-left text-xs">
                <thead className="border-b border-[#24282e] text-[#9ca3af]">
                  <tr>
                    <th className="px-4 py-3">Item</th>
                    <th className="px-4 py-3">Order ID</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#24282e] text-[#e5e7eb]">
                  {entitlements.payments.map((p) => (
                    <tr key={p.orderId}>
                      <td className="px-4 py-3 font-semibold text-white">
                        {p.itemId === 'movie_999'
                          ? `Exclusive Movie (${p.movieId ?? ''})`
                          : p.itemId}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#9ca3af]">{p.orderId}</td>
                      <td className="px-4 py-3 font-bold tabular-nums text-[#c8f31d]">
                        {formatInr(p.amountInr)}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-[#9ca3af]">
                        {p.paidAt ? new Date(p.paidAt).toLocaleDateString('en-IN') : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* ₹999 Exclusive Movies Showcase */}
        {exclusiveMovies.length > 0 && (
          <section className="mt-16">
            <div className="flex items-center gap-2 text-[#c8f31d]">
              <Sparkles className="h-4 w-4" />
              <p className="font-display text-xs font-semibold tracking-[0.2em]">
                {formatInr(EXCLUSIVE_MOVIE_PRICE_INR)} {isHi ? 'एक्सक्लूसिव' : 'EXCLUSIVE'}
              </p>
            </div>
            <h2 className="mt-1.5 font-display text-2xl font-bold text-white sm:text-3xl">
              {isHi
                ? 'सिर्फ़ ₹999 अनलॉक या अल्टीमेट VIP के साथ'
                : '₹999 Exclusive Releases (Included in Ultimate VIP)'}
            </h2>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:mt-6 sm:gap-6 md:grid-cols-3 lg:grid-cols-4">
              {exclusiveMovies.map((movie) => (
                <MovieCard key={movie.id} movie={movie} onSelect={onSelectMovie} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
