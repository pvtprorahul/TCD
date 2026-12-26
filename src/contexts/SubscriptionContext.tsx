import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  checkPaymentOrderStatus,
  clearPendingOrder,
  createPaymentOrder,
  fetchPaymentConfig,
  fetchUserEntitlements,
  isSafeFamGatewayUrl,
  readPendingOrder,
  savePendingOrder,
  type UserEntitlements,
} from '../lib/payments';
import { EXCLUSIVE_MOVIE_PRICE_INR, findPlanById, type CheckoutItemId } from '../lib/plans';
import type { AccessTier, MovieRecord } from '../lib/types';
import { useAuth } from './AuthContext';

export function resolveMovieTier(movie: MovieRecord): AccessTier {
  if (movie.accessTier === 'exclusive_999' || movie.accessTier === 'premium' || movie.accessTier === 'free') {
    return movie.accessTier;
  }
  return movie.isPremium ? 'premium' : 'free';
}

export interface ReturnVerificationBanner {
  status: 'verifying' | 'paid' | 'pending' | 'expired' | 'error';
  orderId: string;
  message: string;
  utr?: string | null;
}

interface SubscriptionContextValue {
  gatewayConfigured: boolean;
  loadingConfig: boolean;
  entitlements: UserEntitlements;
  loadingEntitlements: boolean;
  checkingOutId: string | null;
  returnNotice: ReturnVerificationBanner | null;
  retryReturnCheck: () => void;
  dismissReturnNotice: () => void;
  refreshEntitlements: () => Promise<void>;
  canWatchMovie: (movie: MovieRecord) => {
    allowed: boolean;
    reason: 'ok' | 'signin' | 'premium_required' | 'exclusive_999_required';
  };
  startCheckout: (options: {
    itemId: CheckoutItemId;
    movieId?: string;
    movieTitle?: string;
    onSuccess?: (entitlements: UserEntitlements) => void;
    onError?: (message: string, needsGatewayKeys?: boolean) => void;
    onRequireAuth?: () => void;
  }) => Promise<void>;
}

const EMPTY_ENTITLEMENTS: UserEntitlements = {
  activePlanId: null,
  activePlanName: null,
  planExpiresAt: null,
  hasPremiumAccess: false,
  hasExclusive999Access: false,
  unlockedMovieIds: [],
  payments: [],
};

const SubscriptionContext = createContext<SubscriptionContextValue | null>(null);

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { user, authReady, isAdmin } = useAuth();
  const [gatewayConfigured, setGatewayConfigured] = useState(false);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [entitlements, setEntitlements] = useState<UserEntitlements>(EMPTY_ENTITLEMENTS);
  const [loadingEntitlements, setLoadingEntitlements] = useState(false);
  const [checkingOutId, setCheckingOutId] = useState<string | null>(null);
  const [returnNotice, setReturnNotice] = useState<ReturnVerificationBanner | null>(null);
  const checkedReturnRef = useRef(false);

  useEffect(() => {
    let active = true;
    fetchPaymentConfig()
      .then((cfg) => {
        if (active) setGatewayConfigured(Boolean(cfg.configured));
      })
      .catch(() => {
        if (active) setGatewayConfigured(false);
      })
      .finally(() => {
        if (active) setLoadingConfig(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshEntitlements = useCallback(async () => {
    if (!user) {
      setEntitlements(EMPTY_ENTITLEMENTS);
      return;
    }
    setLoadingEntitlements(true);
    try {
      const next = await fetchUserEntitlements(user);
      setEntitlements(next);
    } catch {
      setEntitlements(EMPTY_ENTITLEMENTS);
    } finally {
      setLoadingEntitlements(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setEntitlements(EMPTY_ENTITLEMENTS);
      return;
    }
    void refreshEntitlements();
  }, [authReady, user, refreshEntitlements]);

  const verifyOrderOnReturn = useCallback(
    async (orderId: string, maxAttempts = 4) => {
      if (!user || !orderId) return;
      setReturnNotice({
        status: 'verifying',
        orderId,
        message: 'Confirming your UPI payment securely...',
      });

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const result = await checkPaymentOrderStatus(user, orderId);
          if (result.status === 'paid' && result.entitlements) {
            clearPendingOrder();
            setEntitlements(result.entitlements);
            setReturnNotice({
              status: 'paid',
              orderId,
              utr: result.utr ?? null,
              message: 'Payment verified! Your access is now active.',
            });
            return;
          }

          if (result.status === 'expired') {
            clearPendingOrder();
            setReturnNotice({
              status: 'expired',
              orderId,
              message: 'Payment session expired. If money was deducted, tap Check Again below.',
            });
            return;
          }

          if (result.error) {
            setReturnNotice({
              status: 'error',
              orderId,
              message: result.error,
            });
            return;
          }

          if (attempt < maxAttempts - 1) {
            await new Promise((r) => window.setTimeout(r, 2500));
          }
        } catch (err) {
          if (attempt === maxAttempts - 1) {
            setReturnNotice({
              status: 'error',
              orderId,
              message:
                err instanceof Error ? err.message : 'Unable to confirm payment right now.',
            });
            return;
          }
        }
      }

      setReturnNotice({
        status: 'pending',
        orderId,
        message: 'Payment confirmation is still pending. Tap Check Again after a few seconds.',
      });
    },
    [user],
  );

  // Automatically verify FamGateway checkout return once auth is ready
  useEffect(() => {
    if (!authReady || !user || checkedReturnRef.current) return;

    const params = new URLSearchParams(window.location.search);
    const urlOrderId = (params.get('tcd_order') || params.get('order_id') || '').trim();
    const isReturnFlag = params.get('tcd_payment') === 'return';
    const savedPending = readPendingOrder();
    const targetOrderId =
      (/^[a-zA-Z0-9_-]{1,128}$/.test(urlOrderId) ? urlOrderId : '') ||
      (savedPending && Date.now() - savedPending.startedAt < 45 * 60 * 1000
        ? savedPending.orderId
        : '');

    if (!targetOrderId && !isReturnFlag) return;

    checkedReturnRef.current = true;

    // Clean payment query parameters from the address bar
    if (params.has('tcd_payment') || params.has('tcd_order') || params.has('order_id')) {
      params.delete('tcd_payment');
      params.delete('tcd_order');
      params.delete('order_id');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }

    if (targetOrderId) {
      void verifyOrderOnReturn(targetOrderId, isReturnFlag ? 4 : 1);
    }
  }, [authReady, user, verifyOrderOnReturn]);

  const retryReturnCheck = useCallback(() => {
    const orderId = returnNotice?.orderId || readPendingOrder()?.orderId || '';
    if (orderId) {
      void verifyOrderOnReturn(orderId, 2);
    }
  }, [returnNotice?.orderId, verifyOrderOnReturn]);

  const dismissReturnNotice = useCallback(() => {
    if (returnNotice?.status === 'paid' || returnNotice?.status === 'expired') {
      clearPendingOrder();
    }
    setReturnNotice(null);
  }, [returnNotice?.status]);

  const canWatchMovie = useCallback(
    (movie: MovieRecord) => {
      if (!user) return { allowed: false as const, reason: 'signin' as const };
      // Sole admin always has full preview access to verify uploaded embeds
      if (isAdmin) return { allowed: true as const, reason: 'ok' as const };

      const tier = resolveMovieTier(movie);
      if (tier === 'free') {
        return { allowed: true as const, reason: 'ok' as const };
      }

      if (tier === 'premium') {
        return entitlements.hasPremiumAccess || entitlements.hasExclusive999Access
          ? { allowed: true as const, reason: 'ok' as const }
          : { allowed: false as const, reason: 'premium_required' as const };
      }

      // exclusive_999 requires either Ultimate VIP (₹999) or this movie's single unlock
      const unlocked =
        entitlements.hasExclusive999Access || entitlements.unlockedMovieIds.includes(movie.id);
      return unlocked
        ? { allowed: true as const, reason: 'ok' as const }
        : { allowed: false as const, reason: 'exclusive_999_required' as const };
    },
    [user, isAdmin, entitlements],
  );

  const startCheckout = useCallback(
    async ({
      itemId,
      movieId,
      movieTitle,
      onError,
      onRequireAuth,
    }: {
      itemId: CheckoutItemId;
      movieId?: string;
      movieTitle?: string;
      onSuccess?: (entitlements: UserEntitlements) => void;
      onError?: (message: string, needsGatewayKeys?: boolean) => void;
      onRequireAuth?: () => void;
    }) => {
      if (!user) {
        onRequireAuth?.();
        return;
      }

      const key = itemId === 'movie_999' && movieId ? `${itemId}:${movieId}` : itemId;
      setCheckingOutId(key);

      try {
        const returnPath = window.location.pathname || '/premium';
        const orderResp = await createPaymentOrder(user, itemId, movieId, returnPath);
        if (!orderResp.ok) {
          onError?.(orderResp.error, orderResp.configured === false);
          setCheckingOutId(null);
          return;
        }

        if (!isSafeFamGatewayUrl(orderResp.order.checkoutUrl)) {
          onError?.('Unable to open secure checkout link. Please try again.');
          setCheckingOutId(null);
          return;
        }

        const plan = findPlanById(itemId);
        const description =
          itemId === 'movie_999'
            ? `Unlock "${movieTitle || 'Exclusive Movie'}" (₹${EXCLUSIVE_MOVIE_PRICE_INR})`
            : `${plan?.name ?? 'Premium'} Plan`;

        savePendingOrder({
          orderId: orderResp.order.orderId,
          description,
          startedAt: Date.now(),
        });

        // Direct same-tab redirect to official FamGateway hosted checkout
        window.location.assign(orderResp.order.checkoutUrl);
      } catch (err) {
        onError?.(err instanceof Error ? err.message : 'Could not open UPI checkout right now.');
        setCheckingOutId(null);
      }
    },
    [user],
  );

  const contextValue = useMemo(
    () => ({
      gatewayConfigured,
      loadingConfig,
      entitlements,
      loadingEntitlements,
      checkingOutId,
      returnNotice,
      retryReturnCheck,
      dismissReturnNotice,
      refreshEntitlements,
      canWatchMovie,
      startCheckout,
    }),
    [
      gatewayConfigured,
      loadingConfig,
      entitlements,
      loadingEntitlements,
      checkingOutId,
      returnNotice,
      retryReturnCheck,
      dismissReturnNotice,
      refreshEntitlements,
      canWatchMovie,
      startCheckout,
    ],
  );

  return <SubscriptionContext.Provider value={contextValue}>{children}</SubscriptionContext.Provider>;
}

export function useSubscription(): SubscriptionContextValue {
  const ctx = useContext(SubscriptionContext);
  if (!ctx) throw new Error('useSubscription must be used inside SubscriptionProvider');
  return ctx;
}
