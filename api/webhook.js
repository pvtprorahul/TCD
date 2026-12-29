import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const config = {
  api: {
    bodyParser: false,
  },
};

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function safeTimingEqualHex(expectedHex, receivedHex) {
  const normExpected = String(expectedHex || '').trim().toLowerCase();
  const normReceived = String(receivedHex || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normExpected) || !/^[0-9a-f]{64}$/.test(normReceived)) {
    return false;
  }
  return crypto.timingSafeEqual(
    Buffer.from(normExpected, 'hex'),
    Buffer.from(normReceived, 'hex'),
  );
}

async function readRawBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf-8');
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function getPlanDurationDays(itemId) {
  switch (itemId) {
    case 'monthly_99':
      return 30;
    case 'quarterly_249':
      return 90;
    case 'annual_699':
      return 365;
    case 'vip_999':
      return null; // Lifetime VIP
    default:
      return 30;
  }
}

function activateInLocalStore(orderId, event) {
  const dataDir = path.resolve(process.cwd(), '.tcd-data');
  const storePath = path.resolve(dataDir, 'payments.json');
  if (!fs.existsSync(storePath)) {
    return { found: false, activated: false };
  }

  const raw = fs.readFileSync(storePath, 'utf-8');
  const store = JSON.parse(raw);
  const orders = store.orders || {};
  const entitlements = store.entitlements || {};
  const order = orders[orderId];
  if (!order) {
    return { found: false, activated: false };
  }
  if (order.status === 'paid') {
    return { found: true, activated: true, alreadyPaid: true };
  }

  const rawAmount = event.payable_amount ?? event.amount;
  if (rawAmount !== undefined && rawAmount !== null && String(rawAmount).trim() !== '') {
    const paidAmount = Number.parseFloat(String(rawAmount));
    if (!Number.isFinite(paidAmount) || paidAmount + 0.01 < Number(order.amountInr || 0)) {
      return { found: true, activated: false, error: 'Paid amount does not match order amount.' };
    }
  }

  const cleanUtr =
    typeof event.utr === 'string'
      ? event.utr.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
      : '';
  const cleanTxnId =
    typeof event.transaction_id === 'string'
      ? event.transaction_id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
      : '';
  const cleanSender =
    typeof event.sender_name === 'string' ? event.sender_name.trim().slice(0, 120) : '';

  if (cleanUtr) {
    const duplicate = Object.values(orders).some(
      (o) =>
        o.orderId !== order.orderId &&
        o.status === 'paid' &&
        o.utr &&
        String(o.utr).toLowerCase() === cleanUtr.toLowerCase(),
    );
    if (duplicate) {
      return { found: true, activated: false, error: 'Transaction UTR already used on another order.' };
    }
  }

  const nowIso = new Date().toISOString();
  order.status = 'paid';
  order.paymentId = cleanTxnId || cleanUtr || order.orderId;
  order.utr = cleanUtr || null;
  order.senderName = cleanSender || null;
  order.paidAt = nowIso;

  const existing = entitlements[order.uid] || {
    uid: order.uid,
    email: order.email || '',
    activePlanId: null,
    planExpiresAt: null,
    unlockedMovieIds: [],
    updatedAt: nowIso,
  };

  if (order.itemId === 'movie_999' && order.movieId) {
    if (!Array.isArray(existing.unlockedMovieIds)) existing.unlockedMovieIds = [];
    if (!existing.unlockedMovieIds.includes(order.movieId)) {
      existing.unlockedMovieIds.push(order.movieId);
    }
  } else if (order.itemId) {
    const durationDays = getPlanDurationDays(order.itemId);
    existing.activePlanId = order.itemId;
    if (durationDays === null) {
      existing.planExpiresAt = null;
    } else {
      const currentMs = existing.planExpiresAt ? Date.parse(existing.planExpiresAt) : 0;
      const baseMs = Number.isFinite(currentMs) && currentMs > Date.now() ? currentMs : Date.now();
      existing.planExpiresAt = new Date(baseMs + durationDays * 86_400_000).toISOString();
    }
  }
  existing.email = order.email || existing.email || '';
  existing.updatedAt = nowIso;
  entitlements[order.uid] = existing;

  store.orders = orders;
  store.entitlements = entitlements;

  const tmpPath = path.resolve(dataDir, `payments.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf-8');
  fs.renameSync(tmpPath, storePath);

  return { found: true, activated: true, alreadyPaid: false };
}

async function activateInFirestoreIfConfigured(orderId, event) {
  const serviceAccountRaw = (process.env.FIREBASE_SERVICE_ACCOUNT_KEY || '').trim();
  if (!serviceAccountRaw) return { configured: false, activated: false };

  const { cert, getApp, getApps, initializeApp } = await import('firebase-admin/app');
  const { getFirestore, FieldValue } = await import('firebase-admin/firestore');

  const credentials = JSON.parse(serviceAccountRaw);
  const app = getApps().length
    ? getApp()
    : initializeApp({ credential: cert(credentials), projectId: credentials.project_id });
  const db = getFirestore(app);

  const orderRef = db.collection('payment_orders').doc(orderId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) {
      return { configured: true, found: false, activated: false };
    }
    const order = snap.data() || {};
    if (order.status === 'paid') {
      return { configured: true, found: true, activated: true, alreadyPaid: true };
    }

    const rawAmount = event.payable_amount ?? event.amount;
    if (rawAmount !== undefined && rawAmount !== null && String(rawAmount).trim() !== '') {
      const paidAmount = Number.parseFloat(String(rawAmount));
      if (!Number.isFinite(paidAmount) || paidAmount + 0.01 < Number(order.amountInr || 0)) {
        return {
          configured: true,
          found: true,
          activated: false,
          error: 'Paid amount does not match order amount.',
        };
      }
    }

    const cleanUtr =
      typeof event.utr === 'string'
        ? event.utr.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
        : '';
    const cleanTxnId =
      typeof event.transaction_id === 'string'
        ? event.transaction_id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
        : '';

    const nowIso = new Date().toISOString();
    tx.update(orderRef, {
      status: 'paid',
      paymentId: cleanTxnId || cleanUtr || orderId,
      utr: cleanUtr || null,
      paidAt: nowIso,
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (order.uid && SAFE_ID_RE.test(String(order.uid))) {
      const entRef = db.collection('entitlements').doc(String(order.uid));
      const entSnap = await tx.get(entRef);
      const ent = entSnap.exists ? entSnap.data() || {} : {};
      const unlocked = Array.isArray(ent.unlockedMovieIds) ? [...ent.unlockedMovieIds] : [];

      let activePlanId = ent.activePlanId || null;
      let planExpiresAt = ent.planExpiresAt || null;

      if (order.itemId === 'movie_999' && order.movieId) {
        if (!unlocked.includes(order.movieId)) unlocked.push(order.movieId);
      } else if (order.itemId) {
        const durationDays = getPlanDurationDays(order.itemId);
        activePlanId = order.itemId;
        if (durationDays === null) {
          planExpiresAt = null;
        } else {
          const currentMs = planExpiresAt ? Date.parse(planExpiresAt) : 0;
          const baseMs = Number.isFinite(currentMs) && currentMs > Date.now() ? currentMs : Date.now();
          planExpiresAt = new Date(baseMs + durationDays * 86_400_000).toISOString();
        }
      }

      tx.set(
        entRef,
        {
          uid: String(order.uid),
          email: order.email || ent.email || '',
          activePlanId,
          planExpiresAt,
          unlockedMovieIds: unlocked,
          updatedAt: nowIso,
        },
        { merge: true },
      );
    }

    return { configured: true, found: true, activated: true, alreadyPaid: false };
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  // Uses the single existing FamGateway Default API Key (no separate webhook secret required)
  const apiKey = (process.env.FAMGATEWAY_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(503).json({ error: 'Payment gateway not configured.' });
  }

  const signature = String(req.headers['x-famgateway-signature'] || '').trim();
  const rawBody = await readRawBody(req);
  if (!rawBody || rawBody.length === 0 || !signature) {
    return res.status(401).json({ error: 'Missing webhook signature or payload.' });
  }

  const expected = crypto.createHmac('sha256', apiKey).update(rawBody).digest('hex');
  if (!safeTimingEqualHex(expected, signature)) {
    return res.status(401).json({ error: 'Invalid webhook signature.' });
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString('utf-8'));
  } catch {
    return res.status(400).json({ error: 'Malformed webhook JSON.' });
  }

  const orderId = typeof event?.order_id === 'string' ? event.order_id.trim() : '';
  const isSuccess =
    event?.event === 'payment.success' &&
    String(event?.status || 'success').toLowerCase() === 'success';

  if (isSuccess && orderId && SAFE_ID_RE.test(orderId)) {
    try {
      const localResult = activateInLocalStore(orderId, event);
      if (localResult.error) {
        return res.status(409).json({ received: false, error: localResult.error });
      }
      if (localResult.activated) {
        return res.status(200).json({
          received: true,
          verified: true,
          activated: true,
          orderId,
          alreadyPaid: Boolean(localResult.alreadyPaid),
        });
      }

      const firestoreResult = await activateInFirestoreIfConfigured(orderId, event);
      if (firestoreResult.error) {
        return res.status(409).json({ received: false, error: firestoreResult.error });
      }

      return res.status(200).json({
        received: true,
        verified: true,
        activated: Boolean(firestoreResult.activated),
        orderId,
      });
    } catch {
      return res.status(500).json({ received: false, error: 'Failed to process payment activation.' });
    }
  }

  return res.status(200).json({ received: true, verified: true });
}
