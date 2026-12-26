import type { User } from 'firebase/auth';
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
  if (!res.ok) {
    throw new Error('Unable to load payment configuration.');
  }
  return (await res.json()) as PaymentConfigResponse;
}

export async function fetchUserEntitlements(user: User): Promise<UserEntitlements> {
  const token = await user.getIdToken();
  const res = await fetch('/api/payments/entitlements', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error('Unable to load subscription status.');
  }
  return (await res.json()) as UserEntitlements;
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

  const data = (await res.json()) as FamGatewayOrder & { error?: string; configured?: boolean };
  if (!res.ok) {
    return {
      ok: false,
      configured: data.configured,
      error: data.error || 'Could not start UPI checkout right now.',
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
  const data = (await res.json()) as OrderStatusResponse;
  if (!res.ok && res.status !== 409) {
    throw new Error(data.error || 'Unable to verify payment status right now.');
  }
  return data;
}

export interface CoAdminEntry {
  uid: string;
  email: string;
  displayName?: string;
  addedBy?: string;
  createdAt?: string | unknown;
}

export async function fetchCoAdmins(
  user: User,
): Promise<{ ownerEmail: string; coAdmins: CoAdminEntry[] }> {
  const token = await user.getIdToken();
  const res = await fetch('/api/admin/co-admins', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as {
    ownerEmail?: string;
    coAdmins?: CoAdminEntry[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load admin team.');
  }
  return {
    ownerEmail: data.ownerEmail || '',
    coAdmins: Array.isArray(data.coAdmins) ? data.coAdmins : [],
  };
}

export async function addServerCoAdmin(
  user: User,
  payload: { uid: string; email: string; displayName?: string },
): Promise<CoAdminEntry[]> {
  const token = await user.getIdToken();
  const res = await fetch('/api/admin/co-admins', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { coAdmins?: CoAdminEntry[]; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to register co-admin on server.');
  }
  return Array.isArray(data.coAdmins) ? data.coAdmins : [];
}

export async function removeServerCoAdmin(user: User, uid: string): Promise<CoAdminEntry[]> {
  const token = await user.getIdToken();
  const res = await fetch(`/api/admin/co-admins/${encodeURIComponent(uid)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as { coAdmins?: CoAdminEntry[]; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to remove co-admin on server.');
  }
  return Array.isArray(data.coAdmins) ? data.coAdmins : [];
}

