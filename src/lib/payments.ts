import type { User } from 'firebase/auth';
import { ApiError, parseJsonResponse, readJsonOrThrow } from './http';
import type { CheckoutItemId, SubscriptionPlan } from './plans';

export interface PaymentConfigResponse {
  configured: boolean;
  provider: 'famgateway';
  currency: 'INR';
  plans: SubscriptionPlan[];
  exclusiveMoviePriceInr: number;
}

export interface PaymentReceipt {
  orderId: string;
  paymentId: string | null;
  utr?: string | null;
  itemId: string;
  movieId: string | null;
  amountInr: number;
  paidAt: string | null;
}

export interface UserEntitlements {
  activePlanId: string | null;
  activePlanName: string | null;
  planExpiresAt: string | null;
  hasPremiumAccess: boolean;
  hasExclusive999Access: boolean;
  unlockedMovieIds: string[];
  payments: PaymentReceipt[];
}

export interface FamGatewayOrder {
  orderId: string;
  itemId: CheckoutItemId;
  movieId: string | null;
  amountInr: number;
  currency: 'INR';
  checkoutUrl: string;
  expiresAtMs: number;
}

export interface OrderStatusResponse {
  status: 'pending' | 'paid' | 'expired';
  orderId: string;
  amountInr?: number;
  utr?: string | null;
  entitlements?: UserEntitlements;
  error?: string;
}

const PENDING_ORDER_KEY = 'tcd_pending_order';

export interface PendingOrderSession {
  orderId: string;
  description: string;
  startedAt: number;
}

export function isSafeFamGatewayUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    return parsed.protocol === 'https:' && (host === 'famgateway.in' || host === 'www.famgateway.in');
  } catch {
    return false;
  }
}

export function savePendingOrder(session: PendingOrderSession): void {
  try {
    window.sessionStorage.setItem(PENDING_ORDER_KEY, JSON.stringify(session));
  } catch {
    // ignore storage limits
  }
}

export function readPendingOrder(): PendingOrderSession | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_ORDER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingOrderSession>;
    if (
      typeof parsed?.orderId === 'string' &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(parsed.orderId)
    ) {
      return {
        orderId: parsed.orderId,
        description: typeof parsed.description === 'string' ? parsed.description : 'TRENDCALLDOOM Upgrade',
        startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearPendingOrder(): void {
  try {
    window.sessionStorage.removeItem(PENDING_ORDER_KEY);
  } catch {
    // ignore
  }
}

export async function fetchPaymentConfig(): Promise<PaymentConfigResponse> {
  const res = await fetch('/api/payments/config');
  return readJsonOrThrow<PaymentConfigResponse>(res, 'Unable to load payment configuration.');
}

export async function fetchUserEntitlements(user: User): Promise<UserEntitlements> {
  const token = await user.getIdToken();
  const res = await fetch('/api/payments/entitlements', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return readJsonOrThrow<UserEntitlements>(res, 'Unable to load subscription status.');
}

export async function createPaymentOrder(
  user: User,
  itemId: CheckoutItemId,
  movieId?: string,
  returnPath?: string,
): Promise<{ ok: true; order: FamGatewayOrder } | { ok: false; configured?: boolean; error: string }> {
  const token = await user.getIdToken();
  const res = await fetch('/api/payments/create-order', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ itemId, movieId, returnPath }),
  });

  const parsed = await parseJsonResponse<
    FamGatewayOrder & { error?: string; configured?: boolean }
  >(res, 'Could not start UPI checkout right now.');
  const data = parsed.data;
  if (!res.ok || !parsed.isJson || !data) {
    return {
      ok: false,
      configured: data?.configured,
      error: parsed.errorMessage || 'Could not start UPI checkout right now.',
    };
  }
  return { ok: true, order: data };
}

export async function checkPaymentOrderStatus(
  user: User,
  orderId: string,
): Promise<OrderStatusResponse> {
  const token = await user.getIdToken();
  const res = await fetch(`/api/payments/order-status/${encodeURIComponent(orderId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const parsed = await parseJsonResponse<OrderStatusResponse>(
    res,
    'Unable to verify payment status right now.',
  );
  if ((!res.ok && res.status !== 409) || !parsed.isJson || !parsed.data) {
    throw new ApiError(
      parsed.errorMessage || 'Unable to verify payment status right now.',
      res.status,
      parsed.isJson,
    );
  }
  return parsed.data;
}
