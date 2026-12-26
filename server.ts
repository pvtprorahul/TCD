import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';
import {
  EXCLUSIVE_MOVIE_PRICE_INR,
  EXCLUSIVE_MOVIE_PRICE_PAISE,
  findPlanById,
  PREMIUM_PLANS,
} from './src/lib/plans.ts';

dotenv.config();

const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const IS_PROD = process.env.NODE_ENV === 'production';
const DESIGNATED_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'kumargoodu470@gmail.com')
  .trim()
  .toLowerCase();

// Public Firebase projectId strictly for ID token verification (requires NO IAM roles)
const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
  projectId: string;
  firestoreDatabaseId?: string;
};

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

// Ephemeral HMAC key for stream tokens if not provided via env (not logged or persisted)
const STREAM_SECRET = process.env.STREAM_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

// Protected app storage directories outside public/ and dist/
const DATA_DIR = path.resolve(process.cwd(), '.tcd-data');
const STORE_PATH = path.resolve(DATA_DIR, 'payments.json');
const MEDIA_INDEX_PATH = path.resolve(DATA_DIR, 'media_index.json');
const MEDIA_DIR = path.resolve(DATA_DIR, 'media');
const VIDEOS_DIR = path.resolve(MEDIA_DIR, 'videos');
const POSTERS_DIR = path.resolve(MEDIA_DIR, 'posters');
const UPLOADS_TMP_DIR = path.resolve(MEDIA_DIR, 'uploads_tmp');

for (const dir of [DATA_DIR, MEDIA_DIR, VIDEOS_DIR, POSTERS_DIR, UPLOADS_TMP_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

const CHUNK_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB resumable chunks
const MAX_POSTER_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_TRAILER_BYTES = 250 * 1024 * 1024; // 250 MB
const MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB

const ALLOWED_VIDEO_MIMES: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-m4v': '.m4v',
};

const ALLOWED_POSTER_MIMES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function resolveInside(baseDir: string, fileName: string): string {
  const safeBase = path.basename(fileName);
  const resolved = path.resolve(baseDir, safeBase);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Blocked unsafe file path');
  }
  return resolved;
}

interface StoredOrder {
  orderId: string;
  uid: string;
  email: string;
  itemId: string;
  movieId: string | null;
  amountPaise: number;
  amountInr: number;
  currency: 'INR';
  status: 'created' | 'paid';
  paymentId: string | null;
  createdAt: string;
  paidAt: string | null;
  source?: 'famgateway' | 'razorpay' | 'admin_grant';
  utr?: string | null;
  senderName?: string | null;
  qrUrl?: string | null;
  checkoutUrl?: string | null;
  upiIntent?: string | null;
  upiId?: string | null;
  expiresAtIst?: string | null;
  expiresAtMs?: number | null;
}

interface UserEntitlement {
  uid: string;
  email: string;
  activePlanId: string | null;
  planExpiresAt: string | null;
  unlockedMovieIds: string[];
  updatedAt: string;
}

interface CoAdminRecord {
  uid: string;
  email: string;
  displayName?: string;
  addedBy: string;
  createdAt: string;
}

interface PaymentStore {
  orders: Record<string, StoredOrder>;
  entitlements: Record<string, UserEntitlement>;
  coAdmins: Record<string, CoAdminRecord>;
}

interface MediaEntry {
  fileId: string;
  kind: 'video' | 'trailer' | 'poster';
  mimeType: string;
  ext: string;
  sizeBytes: number;
  originalName: string;
  accessTier: 'free' | 'premium' | 'exclusive_999';
  movieId: string | null;
  createdAt: string;
  createdByUid: string;
}

interface PendingUploadSession {
  uploadId: string;
  kind: 'video' | 'trailer' | 'poster';
  mimeType: string;
  ext: string;
  sizeBytes: number;
  totalChunks: number;
  originalName: string;
  ownerUid: string;
  receivedChunks: Set<number>;
  createdAt: number;
}

const pendingUploads = new Map<string, PendingUploadSession>();

const jsonFileCache = new Map<string, { mtimeMs: number; size: number; raw: string }>();

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) {
      jsonFileCache.delete(filePath);
      return fallback;
    }
    const stat = fs.statSync(filePath);
    const cached = jsonFileCache.get(filePath);
    const raw =
      cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size
        ? cached.raw
        : fs.readFileSync(filePath, 'utf-8');
    if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
      jsonFileCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, raw });
    }
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmpPath = path.resolve(DATA_DIR, `${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  if (!tmpPath.startsWith(DATA_DIR + path.sep) || !filePath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid store path');
  }
  const raw = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmpPath, raw, 'utf-8');
  fs.renameSync(tmpPath, filePath);
  try {
    const stat = fs.statSync(filePath);
    jsonFileCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, raw });
  } catch {
    jsonFileCache.delete(filePath);
  }
}

function readStore(): PaymentStore {
  const parsed = readJsonFile<Partial<PaymentStore>>(STORE_PATH, {});
  return {
    orders: parsed.orders ?? {},
    entitlements: parsed.entitlements ?? {},
    coAdmins: parsed.coAdmins ?? {},
  };
}

function writeStore(store: PaymentStore): void {
  writeJsonAtomic(STORE_PATH, store);
}

function readMediaIndex(): Record<string, MediaEntry> {
  return readJsonFile<Record<string, MediaEntry>>(MEDIA_INDEX_PATH, {});
}

function writeMediaIndex(index: Record<string, MediaEntry>): void {
  writeJsonAtomic(MEDIA_INDEX_PATH, index);
}

function safeRemoveDir(dirPath: string): void {
  if (!dirPath.startsWith(UPLOADS_TMP_DIR + path.sep)) return;
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }
}

function removeMediaFile(fileId: string): boolean {
  if (!SAFE_ID_RE.test(fileId)) return false;
  const index = readMediaIndex();
  const entry = index[fileId];
  if (!entry) return false;
  const baseDir = entry.kind === 'poster' ? POSTERS_DIR : VIDEOS_DIR;
  try {
    const filePath = resolveInside(baseDir, `${entry.fileId}${entry.ext}`);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore missing file
  }
  delete index[fileId];
  writeMediaIndex(index);
  return true;
}

function grantEntitlement(store: PaymentStore, order: StoredOrder): UserEntitlement {
  const existing: UserEntitlement = store.entitlements[order.uid] ?? {
    uid: order.uid,
    email: order.email,
    activePlanId: null,
    planExpiresAt: null,
    unlockedMovieIds: [],
    updatedAt: new Date().toISOString(),
  };

  if (order.itemId === 'movie_999' && order.movieId) {
    if (!existing.unlockedMovieIds.includes(order.movieId)) {
      existing.unlockedMovieIds = [...existing.unlockedMovieIds, order.movieId];
    }
  } else {
    const plan = findPlanById(order.itemId);
    if (plan) {
      if (existing.activePlanId === 'vip_999' && plan.id !== 'vip_999' && order.source !== 'admin_grant') {
        // Never downgrade lifetime VIP on automated purchase
      } else if (plan.durationDays === null) {
        existing.activePlanId = plan.id;
        existing.planExpiresAt = null;
      } else {
        const now = Date.now();
        const currentExpiry =
          existing.planExpiresAt && existing.activePlanId
            ? Date.parse(existing.planExpiresAt)
            : 0;
        const baseTime = currentExpiry > now && order.source !== 'admin_grant' ? currentExpiry : now;
        const nextExpiry = new Date(baseTime + plan.durationDays * 24 * 60 * 60 * 1000);
        existing.activePlanId = plan.id;
        existing.planExpiresAt = nextExpiry.toISOString();
      }
    }
  }

  existing.email = order.email || existing.email;
  existing.updatedAt = new Date().toISOString();
  store.entitlements[order.uid] = existing;
  return existing;
}

function formatEntitlementResponse(uid: string, store: PaymentStore) {
  const ent = store.entitlements[uid];
  const now = Date.now();

  let activePlanId: string | null = ent?.activePlanId ?? null;
  let planExpiresAt: string | null = ent?.planExpiresAt ?? null;
  let isActive = false;

  if (activePlanId) {
    if (activePlanId === 'vip_999' || planExpiresAt === null) {
      isActive = true;
    } else if (Date.parse(planExpiresAt) > now) {
      isActive = true;
    } else {
      activePlanId = null;
      planExpiresAt = null;
      isActive = false;
    }
  }

  const plan = activePlanId ? findPlanById(activePlanId) : undefined;
  const orders = Object.values(store.orders)
    .filter((o) => o.uid === uid && o.status === 'paid')
    .sort((a, b) => (b.paidAt || '').localeCompare(a.paidAt || ''))
    .slice(0, 20)
    .map((o) => ({
      orderId: o.orderId,
      paymentId: o.paymentId,
      utr: o.utr ?? null,
      itemId: o.itemId,
      movieId: o.movieId,
      amountInr: o.amountInr,
      paidAt: o.paidAt,
    }));

  return {
    activePlanId,
    activePlanName: plan?.name ?? null,
    planExpiresAt,
    hasPremiumAccess: isActive,
    hasExclusive999Access: Boolean(isActive && plan?.includesExclusive999),
    unlockedMovieIds: ent?.unlockedMovieIds ?? [],
    payments: orders,
  };
}

function getFamGatewayConfig(): { apiKey: string; webhookUrlOverride: string } {
  return {
    apiKey: (process.env.FAMGATEWAY_API_KEY || '').trim(),
    webhookUrlOverride: (process.env.FAMGATEWAY_WEBHOOK_URL || '').trim(),
  };
}

function sanitizeFamGatewayUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 600) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'famgateway.in' && host !== 'www.famgateway.in') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeUpiIntent(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 600) return null;
  if (!/^upi:\/\/pay\?/i.test(trimmed)) return null;
  return trimmed;
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function safeTimingEqualHex(expectedHex: string, receivedHex: string): boolean {
  const normExpected = expectedHex.trim().toLowerCase();
  const normReceived = receivedHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normExpected) || !/^[0-9a-f]{64}$/.test(normReceived)) {
    return false;
  }
  return crypto.timingSafeEqual(
    Buffer.from(normExpected, 'hex'),
    Buffer.from(normReceived, 'hex'),
  );
}

// Lightweight bounded in-memory sliding-window rate limiter
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  if (rateLimitBuckets.size > 5000) {
    for (const [k, v] of rateLimitBuckets.entries()) {
      if (v.resetAt <= now) rateLimitBuckets.delete(k);
    }
  }
  const existing = rateLimitBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= maxRequests) return false;
  existing.count += 1;
  return true;
}

function getClientIp(req: Request): string {
  return String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
}

function markOrderPaidWithChecks(
  store: PaymentStore,
  order: StoredOrder,
  details: {
    amount?: unknown;
    transactionId?: unknown;
    utr?: unknown;
    senderName?: unknown;
  },
): { ok: true; alreadyPaid: boolean } | { ok: false; error: string } {
  if (order.status === 'paid') {
    return { ok: true, alreadyPaid: true };
  }

  // Verify received amount matches or exceeds server-recorded order amount
  if (details.amount !== undefined && details.amount !== null && String(details.amount).trim() !== '') {
    const paidAmount = Number.parseFloat(String(details.amount));
    if (!Number.isFinite(paidAmount) || paidAmount + 0.01 < order.amountInr) {
      return { ok: false, error: 'Paid amount does not match order amount.' };
    }
  }

  const cleanUtr =
    typeof details.utr === 'string'
      ? details.utr.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
      : '';
  const cleanTxnId =
    typeof details.transactionId === 'string'
      ? details.transactionId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
      : '';
  const cleanSender =
    typeof details.senderName === 'string' ? details.senderName.trim().slice(0, 120) : '';

  // Prevent replay of the same bank UTR across different orders
  if (cleanUtr) {
    const duplicate = Object.values(store.orders).some(
      (o) =>
        o.orderId !== order.orderId &&
        o.status === 'paid' &&
        o.utr &&
        o.utr.toLowerCase() === cleanUtr.toLowerCase(),
    );
    if (duplicate) {
      return { ok: false, error: 'Transaction UTR already used on another order.' };
    }
  }

  order.status = 'paid';
  order.paymentId = cleanTxnId || cleanUtr || order.orderId;
  order.utr = cleanUtr || null;
  order.senderName = cleanSender || null;
  order.paidAt = new Date().toISOString();
  grantEntitlement(store, order);
  writeStore(store);
  return { ok: true, alreadyPaid: false };
}

function signStreamToken(fileId: string, uid: string, exp: number): string {
  return crypto
    .createHmac('sha256', STREAM_SECRET)
    .update(`${fileId}|${uid}|${exp}`)
    .digest('hex');
}

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

async function verifyOptionalUser(req: Request): Promise<VerifiedUser | null> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: (decoded.email || '').toLowerCase(),
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch {
    return null;
  }
}

async function requireFirebaseUser(req: Request, res: Response): Promise<VerifiedUser | null> {
  const user = await verifyOptionalUser(req);
  if (!user) {
    res.status(401).json({ error: 'Please sign in first to continue.' });
    return null;
  }
  return user;
}

const ADMIN_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isServerOwner(user: VerifiedUser): boolean {
  return user.emailVerified && user.email === DESIGNATED_ADMIN_EMAIL;
}

function isServerAdmin(user: VerifiedUser): boolean {
  if (!user.emailVerified) return false;
  if (isServerOwner(user)) return true;
  const store = readStore();
  const entry = store.coAdmins[user.uid];
  if (!entry) return false;
  return entry.uid === user.uid && entry.email.toLowerCase() === user.email;
}

async function requireOwnerUser(req: Request, res: Response): Promise<VerifiedUser | null> {
  const user = await requireFirebaseUser(req, res);
  if (!user) return null;
  if (!isServerOwner(user)) {
    res.status(403).json({ error: 'Only the primary site owner can manage admins.' });
    return null;
  }
  return user;
}

async function requireAdminUser(req: Request, res: Response): Promise<VerifiedUser | null> {
  const user = await requireFirebaseUser(req, res);
  if (!user) return null;
  if (!isServerAdmin(user)) {
    res.status(403).json({ error: 'Admin access restricted to authorized administrators.' });
    return null;
  }
  return user;
}

async function concatChunksToFile(
  sessionDir: string,
  totalChunks: number,
  destPath: string,
): Promise<number> {
  let totalWritten = 0;
  const writeStream = fs.createWriteStream(destPath);
  try {
    for (let i = 0; i < totalChunks; i += 1) {
      const chunkPath = resolveInside(sessionDir, `chunk_${i}`);
      if (!fs.existsSync(chunkPath)) {
        throw new Error(`Missing upload chunk ${i}`);
      }
      await new Promise<void>((resolve, reject) => {
        const readStream = fs.createReadStream(chunkPath);
        readStream.on('data', (buf) => {
          totalWritten += buf.length;
        });
        readStream.on('error', reject);
        readStream.on('end', resolve);
        readStream.pipe(writeStream, { end: false });
      });
    }
    await new Promise<void>((resolve, reject) => {
      writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });
    return totalWritten;
  } catch (err) {
    writeStream.destroy();
    try {
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Raw body routes must be registered BEFORE express.json()
  app.use('/api/payments/fam-webhook', express.raw({ type: 'application/json', limit: '256kb' }));
  app.use('/api/payments/webhook', express.raw({ type: 'application/json', limit: '256kb' }));
  app.use(
    '/api/media/upload/:uploadId/chunk',
    express.raw({ type: '*/*', limit: '8mb' }),
  );
  app.use(express.json({ limit: '128kb' }));

  // Basic security headers (no X-Frame-Options so AI Studio preview iframe works smoothly)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // =========================================================================
  // MEDIA UPLOAD & STREAMING ROUTES (Admin uploads, signed HTTP 206 playback)
  // =========================================================================

  app.post('/api/media/upload/init', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;

    const body = req.body as {
      kind?: unknown;
      fileName?: unknown;
      mimeType?: unknown;
      sizeBytes?: unknown;
      totalChunks?: unknown;
    };

    const kind = body?.kind === 'banner' ? 'poster' : body?.kind;
    if (kind !== 'video' && kind !== 'trailer' && kind !== 'poster') {
      res.status(400).json({ error: 'Invalid upload kind.' });
      return;
    }

    const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const allowedMap = kind === 'poster' ? ALLOWED_POSTER_MIMES : ALLOWED_VIDEO_MIMES;
    const ext = allowedMap[mimeType];
    if (!ext) {
      res.status(400).json({
        error:
          kind === 'poster'
            ? 'Unsupported image format. Use JPG, PNG, or WebP.'
            : 'Unsupported video format. Use MP4, WebM, MOV, or M4V.',
      });
      return;
    }

    const sizeBytes = Number(body?.sizeBytes);
    const maxBytes =
      kind === 'poster' ? MAX_POSTER_BYTES : kind === 'trailer' ? MAX_TRAILER_BYTES : MAX_VIDEO_BYTES;
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxBytes) {
      res.status(400).json({
        error: `File exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
      });
      return;
    }

    const totalChunks = Number(body?.totalChunks);
    const expectedChunks = Math.ceil(sizeBytes / CHUNK_SIZE_BYTES);
    if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > expectedChunks + 2 || totalChunks > 900) {
      res.status(400).json({ error: 'Invalid chunk count.' });
      return;
    }

    const originalName = (typeof body?.fileName === 'string' ? path.basename(body.fileName) : `file${ext}`)
      .slice(0, 120);

    const uploadId = `up_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
    const sessionDir = resolveInside(UPLOADS_TMP_DIR, uploadId);
    fs.mkdirSync(sessionDir, { recursive: true });

    pendingUploads.set(uploadId, {
      uploadId,
      kind,
      mimeType,
      ext,
      sizeBytes,
      totalChunks,
      originalName,
      ownerUid: admin.uid,
      receivedChunks: new Set(),
      createdAt: Date.now(),
    });

    res.json({
      uploadId,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      totalChunks,
    });
  });

  app.put('/api/media/upload/:uploadId/chunk', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;

    const uploadId = req.params.uploadId;
    if (!SAFE_ID_RE.test(uploadId)) {
      res.status(400).json({ error: 'Invalid upload ID.' });
      return;
    }

    const session = pendingUploads.get(uploadId);
    if (!session || session.ownerUid !== admin.uid) {
      res.status(404).json({ error: 'Upload session not found or expired.' });
      return;
    }

    const chunkIndex = Number.parseInt(String(req.query.index ?? ''), 10);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= session.totalChunks) {
      res.status(400).json({ error: 'Invalid chunk index.' });
      return;
    }

    const rawChunk = req.body as Buffer;
    if (!Buffer.isBuffer(rawChunk) || rawChunk.length === 0 || rawChunk.length > CHUNK_SIZE_BYTES + 1024 * 1024) {
      res.status(400).json({ error: 'Invalid chunk payload.' });
      return;
    }

    const sessionDir = resolveInside(UPLOADS_TMP_DIR, uploadId);
    const chunkPath = resolveInside(sessionDir, `chunk_${chunkIndex}`);
    fs.writeFileSync(chunkPath, rawChunk);
    session.receivedChunks.add(chunkIndex);

    res.json({
      uploadId,
      index: chunkIndex,
      received: session.receivedChunks.size,
      totalChunks: session.totalChunks,
    });
  });

  app.post('/api/media/upload/:uploadId/complete', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;

    const uploadId = req.params.uploadId;
    if (!SAFE_ID_RE.test(uploadId)) {
      res.status(400).json({ error: 'Invalid upload ID.' });
      return;
    }

    const session = pendingUploads.get(uploadId);
    if (!session || session.ownerUid !== admin.uid) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }

    if (session.receivedChunks.size !== session.totalChunks) {
      res.status(400).json({
        error: `Upload incomplete (${session.receivedChunks.size}/${session.totalChunks} chunks received).`,
      });
      return;
    }

    const fileId = `${session.kind === 'poster' ? 'img' : session.kind === 'trailer' ? 'trl' : 'vid'}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
    const sessionDir = resolveInside(UPLOADS_TMP_DIR, uploadId);
    const destDir = session.kind === 'poster' ? POSTERS_DIR : VIDEOS_DIR;
    const destPath = resolveInside(destDir, `${fileId}${session.ext}`);

    try {
      const actualSize = await concatChunksToFile(sessionDir, session.totalChunks, destPath);
      const index = readMediaIndex();
      // Fail-closed: uploaded full videos default to 'premium' until admin syncs movie tier
      index[fileId] = {
        fileId,
        kind: session.kind,
        mimeType: session.mimeType,
        ext: session.ext,
        sizeBytes: actualSize,
        originalName: session.originalName,
        accessTier: session.kind === 'trailer' ? 'free' : 'premium',
        movieId: null,
        createdAt: new Date().toISOString(),
        createdByUid: admin.uid,
      };
      writeMediaIndex(index);

      pendingUploads.delete(uploadId);
      safeRemoveDir(sessionDir);

      const url =
        session.kind === 'poster'
          ? `/api/media/poster/${fileId}`
          : `/api/media/stream/${fileId}`;

      res.json({
        fileId,
        kind: session.kind,
        url,
        sizeBytes: actualSize,
        mimeType: session.mimeType,
      });
    } catch (error) {
      console.error('Upload assembly failed:', error);
      res.status(500).json({ error: 'Failed to finalize uploaded file.' });
    }
  });

  app.delete('/api/media/upload/:uploadId', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;
    const uploadId = req.params.uploadId;
    if (!SAFE_ID_RE.test(uploadId)) {
      res.status(400).json({ error: 'Invalid upload ID.' });
      return;
    }
    const session = pendingUploads.get(uploadId);
    if (session && session.ownerUid === admin.uid) {
      pendingUploads.delete(uploadId);
      safeRemoveDir(resolveInside(UPLOADS_TMP_DIR, uploadId));
    }
    res.json({ aborted: true });
  });

  // Sync movie ID & authoritative accessTier onto uploaded media record (admin-only)
  app.post('/api/media/sync-meta', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;
    const body = req.body as {
      fileIds?: unknown;
      movieId?: unknown;
      accessTier?: unknown;
    };
    const movieId =
      typeof body?.movieId === 'string' && SAFE_ID_RE.test(body.movieId) ? body.movieId : null;
    const accessTier =
      body?.accessTier === 'free' || body?.accessTier === 'premium' || body?.accessTier === 'exclusive_999'
        ? body.accessTier
        : 'premium';
    const fileIds = Array.isArray(body?.fileIds) ? body.fileIds.slice(0, 5) : [];

    const index = readMediaIndex();
    let updated = 0;
    for (const rawId of fileIds) {
      if (typeof rawId !== 'string' || !SAFE_ID_RE.test(rawId)) continue;
      const entry = index[rawId];
      if (!entry) continue;
      entry.movieId = movieId;
      entry.accessTier = entry.kind === 'trailer' ? 'free' : accessTier;
      updated += 1;
    }
    if (updated > 0) writeMediaIndex(index);
    res.json({ updated });
  });

  app.delete('/api/media/:fileId', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;
    const fileId = req.params.fileId;
    if (!SAFE_ID_RE.test(fileId)) {
      res.status(400).json({ error: 'Invalid media ID.' });
      return;
    }
    res.json({ deleted: removeMediaFile(fileId) });
  });

  // Public cached poster image route
  app.get('/api/media/poster/:fileId', (req, res) => {
    const fileId = req.params.fileId;
    if (!SAFE_ID_RE.test(fileId)) {
      res.status(400).end();
      return;
    }
    const index = readMediaIndex();
    const entry = index[fileId];
    if (!entry || entry.kind !== 'poster') {
      res.status(404).json({ error: 'Poster not found.' });
      return;
    }
    const filePath = resolveInside(POSTERS_DIR, `${entry.fileId}${entry.ext}`);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Poster file missing.' });
      return;
    }
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(filePath).pipe(res);
  });

  // Issue short-lived signed playback token after verifying auth + server entitlement tier
  app.post('/api/media/stream-token', async (req, res) => {
    if (!checkRateLimit(`stream:${getClientIp(req)}`, 60, 60_000)) {
      res.status(429).json({ error: 'Too many playback requests. Please wait a moment.' });
      return;
    }
    const body = req.body as { fileId?: unknown };
    const fileId = typeof body?.fileId === 'string' ? body.fileId.trim() : '';
    if (!SAFE_ID_RE.test(fileId)) {
      res.status(400).json({ error: 'Invalid media file ID.' });
      return;
    }

    const index = readMediaIndex();
    const entry = index[fileId];
    if (!entry || entry.kind === 'poster') {
      res.status(404).json({
        code: 'MEDIA_UNAVAILABLE',
        error: 'This video is temporarily unavailable right now.',
      });
      return;
    }

    const user = await verifyOptionalUser(req);

    // Free trailers can play cleanly even before upgrade/login
    if (entry.kind === 'trailer') {
      const uid = user?.uid ?? 'guest';
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const sig = signStreamToken(fileId, uid, exp);
      res.json({
        streamUrl: `/api/media/stream/${fileId}?uid=${encodeURIComponent(uid)}&exp=${exp}&sig=${sig}`,
        mimeType: entry.mimeType,
        expiresAt: exp * 1000,
      });
      return;
    }

    // Full uploaded movies always require viewer sign-in
    if (!user) {
      res.status(401).json({ error: 'Please sign in to watch this movie.' });
      return;
    }

    const isAdmin = isServerAdmin(user);
    if (!isAdmin) {
      const store = readStore();
      const ent = formatEntitlementResponse(user.uid, store);
      if (entry.accessTier === 'premium') {
        if (!ent.hasPremiumAccess && !ent.hasExclusive999Access) {
          res.status(403).json({ error: 'Premium plan required (starting at ₹99/mo).' });
          return;
        }
      } else if (entry.accessTier === 'exclusive_999') {
        const unlocked =
          ent.hasExclusive999Access ||
          (entry.movieId ? ent.unlockedMovieIds.includes(entry.movieId) : false);
        if (!unlocked) {
          res.status(403).json({ error: '₹999 Exclusive unlock or Ultimate VIP required.' });
          return;
        }
      }
    }

    const exp = Math.floor(Date.now() / 1000) + 7200; // 2-hour playback token
    const sig = signStreamToken(fileId, user.uid, exp);
    res.json({
      streamUrl: `/api/media/stream/${fileId}?uid=${encodeURIComponent(user.uid)}&exp=${exp}&sig=${sig}`,
      mimeType: entry.mimeType,
      expiresAt: exp * 1000,
    });
  });

  // Protected HTTP 206 Range streaming endpoint (smooth seeking on low-end mobile devices)
  app.get('/api/media/stream/:fileId', (req, res) => {
    const fileId = req.params.fileId;
    if (!SAFE_ID_RE.test(fileId)) {
      res.status(400).end();
      return;
    }
    const uid = String(req.query.uid ?? '');
    const exp = Number.parseInt(String(req.query.exp ?? '0'), 10);
    const sig = String(req.query.sig ?? '');

    if (!uid || !Number.isFinite(exp) || !sig || exp < Math.floor(Date.now() / 1000)) {
      res.status(403).json({ error: 'Playback link expired or unauthorized.' });
      return;
    }

    const expected = signStreamToken(fileId, uid, exp);
    if (!safeTimingEqual(expected, sig)) {
      res.status(403).json({ error: 'Invalid playback signature.' });
      return;
    }

    const index = readMediaIndex();
    const entry = index[fileId];
    if (!entry || entry.kind === 'poster') {
      res.status(404).json({
        code: 'MEDIA_UNAVAILABLE',
        error: 'This video is temporarily unavailable right now.',
      });
      return;
    }

    const filePath = resolveInside(VIDEOS_DIR, `${entry.fileId}${entry.ext}`);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({
        code: 'MEDIA_UNAVAILABLE',
        error: 'This video is temporarily unavailable right now.',
      });
      return;
    }

    const stat = fs.statSync(filePath);
    const totalSize = stat.size;
    const range = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (range) {
      const match = range.match(/bytes=(\d*)-(\d*)/);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(Number.parseInt(match[2], 10), totalSize - 1) : totalSize - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Content-Length': chunkSize,
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Length': totalSize });
      fs.createReadStream(filePath).pipe(res);
    }
  });

  // =========================================================================
  // ADMIN OVERVIEW & MANUAL SUBSCRIPTION GRANT ROUTES (Sole admin only)
  // =========================================================================

  app.get('/api/admin/overview', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;

    const store = readStore();
    const mediaIndex = readMediaIndex();
    const now = Date.now();

    const paidOrders = Object.values(store.orders)
      .filter((o) => o.status === 'paid')
      .sort((a, b) => (b.paidAt || '').localeCompare(a.paidAt || ''));

    const totalRevenueInr = paidOrders
      .filter((o) => o.source !== 'admin_grant')
      .reduce((sum, o) => sum + (Number(o.amountInr) || 0), 0);

    const planCounts: Record<string, number> = {
      monthly_99: 0,
      quarterly_249: 0,
      annual_699: 0,
      vip_999: 0,
    };

    const subscribers = Object.values(store.entitlements).map((ent) => {
      const isLifetime = ent.activePlanId === 'vip_999' || (ent.activePlanId && ent.planExpiresAt === null);
      const isActive = Boolean(
        ent.activePlanId && (isLifetime || (ent.planExpiresAt && Date.parse(ent.planExpiresAt) > now)),
      );
      if (isActive && ent.activePlanId && ent.activePlanId in planCounts) {
        planCounts[ent.activePlanId] += 1;
      }
      return {
        uid: ent.uid,
        email: ent.email,
        activePlanId: isActive ? ent.activePlanId : null,
        activePlanName: isActive && ent.activePlanId ? findPlanById(ent.activePlanId)?.name ?? ent.activePlanId : null,
        planExpiresAt: isActive ? ent.planExpiresAt : null,
        unlockedMovieIds: ent.unlockedMovieIds ?? [],
        updatedAt: ent.updatedAt,
      };
    });

    const mediaItems = Object.values(mediaIndex);
    const storageStats = {
      videoCount: mediaItems.filter((m) => m.kind === 'video').length,
      trailerCount: mediaItems.filter((m) => m.kind === 'trailer').length,
      posterCount: mediaItems.filter((m) => m.kind === 'poster').length,
      totalBytes: mediaItems.reduce((sum, m) => sum + (m.sizeBytes || 0), 0),
    };

    res.json({
      totalRevenueInr,
      activeSubscribers: subscribers.filter((s) => Boolean(s.activePlanId)).length,
      planCounts,
      subscribers,
      orders: paidOrders.slice(0, 100),
      storageStats,
    });
  });

  // =========================================================================
  // CO-ADMIN MANAGEMENT ROUTES (Strictly Primary Owner Only)
  // =========================================================================

  app.get('/api/admin/co-admins', async (req, res) => {
    const owner = await requireOwnerUser(req, res);
    if (!owner) return;

    const store = readStore();
    const coAdmins = Object.values(store.coAdmins).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || ''),
    );
    res.json({
      ownerEmail: DESIGNATED_ADMIN_EMAIL,
      coAdmins,
    });
  });

  app.post('/api/admin/co-admins', async (req, res) => {
    const owner = await requireOwnerUser(req, res);
    if (!owner) return;

    const body = req.body as { uid?: unknown; email?: unknown; displayName?: unknown };
    const uid = typeof body?.uid === 'string' ? body.uid.trim() : '';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const displayName =
      typeof body?.displayName === 'string' ? body.displayName.trim().slice(0, 80) : '';

    if (!uid || !SAFE_ID_RE.test(uid)) {
      res.status(400).json({ error: 'Please provide a valid Firebase User UID.' });
      return;
    }
    if (!email || email.length > 254 || !ADMIN_EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address for the admin.' });
      return;
    }
    if (email === DESIGNATED_ADMIN_EMAIL || uid === owner.uid) {
      res.status(400).json({ error: 'The primary site owner already has full admin access.' });
      return;
    }

    const store = readStore();
    const existing = store.coAdmins[uid];
    const record: CoAdminRecord = {
      uid,
      email,
      displayName: displayName || existing?.displayName || email.split('@')[0] || 'Admin',
      addedBy: owner.email,
      createdAt: existing?.createdAt || new Date().toISOString(),
    };
    store.coAdmins[uid] = record;
    writeStore(store);

    const coAdmins = Object.values(store.coAdmins).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || ''),
    );
    res.status(201).json({ coAdmin: record, coAdmins });
  });

  app.delete('/api/admin/co-admins/:uid', async (req, res) => {
    const owner = await requireOwnerUser(req, res);
    if (!owner) return;

    const uid = typeof req.params.uid === 'string' ? req.params.uid.trim() : '';
    if (!uid || !SAFE_ID_RE.test(uid)) {
      res.status(400).json({ error: 'Invalid admin UID.' });
      return;
    }
    if (uid === owner.uid) {
      res.status(400).json({ error: 'The primary site owner cannot be removed.' });
      return;
    }

    const store = readStore();
    delete store.coAdmins[uid];
    writeStore(store);

    const coAdmins = Object.values(store.coAdmins).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || ''),
    );
    res.json({ ok: true, removedUid: uid, coAdmins });
  });

  app.post('/api/admin/subscriptions/grant', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;

    const body = req.body as {
      uid?: unknown;
      email?: unknown;
      planId?: unknown;
      movieId?: unknown;
    };

    const uid = typeof body?.uid === 'string' && SAFE_ID_RE.test(body.uid.trim()) ? body.uid.trim() : '';
    const email = typeof body?.email === 'string' ? body.email.trim().slice(0, 254) : '';
    const planId = typeof body?.planId === 'string' ? body.planId.trim() : '';
    const movieId =
      typeof body?.movieId === 'string' && SAFE_ID_RE.test(body.movieId.trim())
        ? body.movieId.trim()
        : null;

    if (!uid) {
      res.status(400).json({ error: 'Valid user UID is required.' });
      return;
    }

    const store = readStore();

    if (planId === 'revoke') {
      if (store.entitlements[uid]) {
        store.entitlements[uid].activePlanId = null;
        store.entitlements[uid].planExpiresAt = null;
        store.entitlements[uid].updatedAt = new Date().toISOString();
        writeStore(store);
      }
      res.json({ ok: true, entitlements: formatEntitlementResponse(uid, store) });
      return;
    }

    if (planId !== 'movie_999' && !findPlanById(planId)) {
      res.status(400).json({ error: 'Invalid plan selection.' });
      return;
    }

    if (planId === 'movie_999' && !movieId) {
      res.status(400).json({ error: 'Movie ID is required for single-movie unlock.' });
      return;
    }

    const orderId = `grant_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const order: StoredOrder = {
      orderId,
      uid,
      email,
      itemId: planId,
      movieId,
      amountPaise: 0,
      amountInr: 0,
      currency: 'INR',
      status: 'paid',
      paymentId: 'ADMIN_GRANT',
      createdAt: new Date().toISOString(),
      paidAt: new Date().toISOString(),
      source: 'admin_grant',
    };
    store.orders[orderId] = order;
    grantEntitlement(store, order);
    writeStore(store);

    res.json({ ok: true, entitlements: formatEntitlementResponse(uid, store) });
  });

  // =========================================================================
  // MOVIE METADATA API PROXY ROUTES (OMDb / IMDb + TMDb, keys server-side only)
  // =========================================================================

  const IMDB_ID_RE = /^tt[0-9]{5,12}$/;
  const TMDB_ID_RE = /^[0-9]{1,12}$/;
  const METADATA_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const posterFallbackCache = new Map<
    string,
    { posterUrl: string | null; backdropUrl: string | null; expiresAt: number }
  >();

  function getMetadataCredentials() {
    const tmdbKey = (process.env.TMDB_API_KEY || '').trim();
    const omdbKey = (process.env.OMDB_API_KEY || '').trim();
    return { tmdbKey, omdbKey };
  }

  function isTrustedPosterUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'N/A' || trimmed.length > 500) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return null;
      const host = parsed.hostname.toLowerCase();
      const allowed =
        host === 'image.tmdb.org' ||
        host === 'm.media-amazon.com' ||
        host === 'ia.media-imdb.com';
      return allowed ? parsed.toString() : null;
    } catch {
      return null;
    }
  }

  async function fetchTmdbJson(apiPath: string, params: Record<string, string>, tmdbKey: string) {
    const url = new URL(`https://api.themoviedb.org/3${apiPath}`);
    const isBearer = tmdbKey.startsWith('eyJ') || tmdbKey.length > 60;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (isBearer) {
      headers.Authorization = `Bearer ${tmdbKey}`;
    } else {
      url.searchParams.set('api_key', tmdbKey);
    }
    for (const [k, v] of Object.entries(params)) {
      if (v) url.searchParams.set(k, v);
    }
    const resp = await fetch(url.toString(), { headers, signal: AbortSignal.timeout(8000) });
    if (!resp.ok) return null;
    return (await resp.json()) as Record<string, unknown>;
  }

  async function fetchOmdbJson(params: Record<string, string>, omdbKey: string) {
    const url = new URL('https://www.omdbapi.com/');
    url.searchParams.set('apikey', omdbKey);
    for (const [k, v] of Object.entries(params)) {
      if (v) url.searchParams.set(k, v);
    }
    const resp = await fetch(url.toString(), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as Record<string, unknown>;
    if (json.Response === 'False') return null;
    return json;
  }

  function mapTmdbCategory(mediaType: 'movie' | 'tv', genreNames: string[]): 'movie' | 'tv_show' | 'web_series' | 'anime' {
    const lowerGenres = genreNames.map((g) => g.toLowerCase());
    if (lowerGenres.includes('animation') && mediaType === 'tv') return 'anime';
    if (mediaType === 'tv') return 'web_series';
    return 'movie';
  }

  function parseOmdbReleaseDate(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'N/A') return null;
    const parsed = new Date(`${trimmed} UTC`);
    if (Number.isNaN(parsed.getTime())) return null;
    const y = parsed.getUTCFullYear();
    const m = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    const d = String(parsed.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  app.get('/api/metadata/status', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;
    const { tmdbKey, omdbKey } = getMetadataCredentials();
    res.json({
      configured: Boolean(tmdbKey || omdbKey),
      tmdbConfigured: Boolean(tmdbKey),
      omdbConfigured: Boolean(omdbKey),
    });
  });

  app.get('/api/metadata/search', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;

    const { tmdbKey, omdbKey } = getMetadataCredentials();
    const status = {
      configured: Boolean(tmdbKey || omdbKey),
      tmdbConfigured: Boolean(tmdbKey),
      omdbConfigured: Boolean(omdbKey),
    };

    if (!status.configured) {
      res.status(503).json({
        error:
          'No movie database API key configured yet. Add TMDB_API_KEY and/or OMDB_API_KEY in AI Studio Secrets.',
        results: [],
        status,
      });
      return;
    }

    const q = String(req.query.q ?? '').trim().slice(0, 100);
    if (q.length < 2) {
      res.status(400).json({ error: 'Enter at least 2 characters or an IMDb ID (e.g. tt0468569).', results: [], status });
      return;
    }

    const results: Array<{
      provider: 'tmdb' | 'omdb';
      id: string;
      imdbId?: string;
      tmdbId?: string;
      mediaType: 'movie' | 'tv';
      title: string;
      year: string;
      posterUrl: string | null;
      rating?: number | null;
      overview?: string;
    }> = [];

    const isImdbLookup = IMDB_ID_RE.test(q);

    try {
      // 1. TMDb lookup (preferred for high-res posters, backdrops & trailers)
      if (tmdbKey) {
        if (isImdbLookup) {
          const found = await fetchTmdbJson(`/find/${encodeURIComponent(q)}`, { external_source: 'imdb_id' }, tmdbKey);
          const movieMatches = Array.isArray(found?.movie_results) ? (found.movie_results as Record<string, unknown>[]) : [];
          const tvMatches = Array.isArray(found?.tv_results) ? (found.tv_results as Record<string, unknown>[]) : [];
          for (const item of [...movieMatches, ...tvMatches].slice(0, 6)) {
            const isTv = tvMatches.includes(item);
            const idStr = String(item.id ?? '');
            if (!TMDB_ID_RE.test(idStr)) continue;
            const dateStr = String((isTv ? item.first_air_date : item.release_date) ?? '');
            const posterPath = typeof item.poster_path === 'string' ? item.poster_path : '';
            results.push({
              provider: 'tmdb',
              id: idStr,
              imdbId: q,
              tmdbId: idStr,
              mediaType: isTv ? 'tv' : 'movie',
              title: String((isTv ? item.name : item.title) ?? ''),
              year: dateStr.slice(0, 4),
              posterUrl: posterPath ? isTrustedPosterUrl(`https://image.tmdb.org/t/p/w500${posterPath}`) : null,
              rating: typeof item.vote_average === 'number' ? Math.round(item.vote_average * 10) / 10 : null,
              overview: typeof item.overview === 'string' ? item.overview.slice(0, 220) : '',
            });
          }
        } else {
          const data = await fetchTmdbJson('/search/multi', { query: q, include_adult: 'false', page: '1' }, tmdbKey);
          const list = Array.isArray(data?.results) ? (data.results as Record<string, unknown>[]) : [];
          for (const item of list) {
            const mediaType = item.media_type === 'tv' ? 'tv' : item.media_type === 'movie' ? 'movie' : null;
            if (!mediaType) continue;
            const idStr = String(item.id ?? '');
            if (!TMDB_ID_RE.test(idStr)) continue;
            const dateStr = String((mediaType === 'tv' ? item.first_air_date : item.release_date) ?? '');
            const posterPath = typeof item.poster_path === 'string' ? item.poster_path : '';
            results.push({
              provider: 'tmdb',
              id: idStr,
              tmdbId: idStr,
              mediaType,
              title: String((mediaType === 'tv' ? item.name : item.title) ?? ''),
              year: dateStr.slice(0, 4),
              posterUrl: posterPath ? isTrustedPosterUrl(`https://image.tmdb.org/t/p/w500${posterPath}`) : null,
              rating: typeof item.vote_average === 'number' ? Math.round(item.vote_average * 10) / 10 : null,
              overview: typeof item.overview === 'string' ? item.overview.slice(0, 220) : '',
            });
            if (results.length >= 8) break;
          }
        }
      }

      // 2. OMDb lookup (ideal for IMDb IDs & IMDb ratings)
      if (omdbKey) {
        if (isImdbLookup) {
          const item = await fetchOmdbJson({ i: q, plot: 'short' }, omdbKey);
          if (item && typeof item.imdbID === 'string' && IMDB_ID_RE.test(item.imdbID)) {
            const parsedRating = Number.parseFloat(String(item.imdbRating ?? ''));
            results.push({
              provider: 'omdb',
              id: item.imdbID,
              imdbId: item.imdbID,
              mediaType: item.Type === 'series' ? 'tv' : 'movie',
              title: String(item.Title ?? ''),
              year: String(item.Year ?? '').slice(0, 4),
              posterUrl: isTrustedPosterUrl(item.Poster),
              rating: Number.isFinite(parsedRating) ? parsedRating : null,
              overview: typeof item.Plot === 'string' && item.Plot !== 'N/A' ? item.Plot.slice(0, 220) : '',
            });
          }
        } else {
          const data = await fetchOmdbJson({ s: q, page: '1' }, omdbKey);
          const list = Array.isArray(data?.Search) ? (data.Search as Record<string, unknown>[]) : [];
          for (const item of list.slice(0, 6)) {
            const imdbId = typeof item.imdbID === 'string' ? item.imdbID : '';
            if (!IMDB_ID_RE.test(imdbId)) continue;
            results.push({
              provider: 'omdb',
              id: imdbId,
              imdbId,
              mediaType: item.Type === 'series' ? 'tv' : 'movie',
              title: String(item.Title ?? ''),
              year: String(item.Year ?? '').slice(0, 4),
              posterUrl: isTrustedPosterUrl(item.Poster),
            });
          }
        }
      }

      res.json({ results, status });
    } catch {
      res.status(502).json({ error: 'Unable to reach movie database API right now.', results: [], status });
    }
  });

  app.get('/api/metadata/details', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;

    const { tmdbKey, omdbKey } = getMetadataCredentials();
    const provider = req.query.provider === 'omdb' ? 'omdb' : req.query.provider === 'tmdb' ? 'tmdb' : null;
    const id = String(req.query.id ?? '').trim();
    const mediaType = req.query.mediaType === 'tv' ? 'tv' : 'movie';

    if (!provider || !id) {
      res.status(400).json({ error: 'Valid provider and ID are required.' });
      return;
    }

    try {
      if (provider === 'tmdb') {
        if (!tmdbKey || !TMDB_ID_RE.test(id)) {
          res.status(400).json({ error: 'TMDb key not configured or invalid TMDb ID.' });
          return;
        }
        const data = await fetchTmdbJson(
          `/${mediaType}/${id}`,
          { append_to_response: 'credits,videos,external_ids' },
          tmdbKey,
        );
        if (!data) {
          res.status(404).json({ error: 'Title not found on TMDb.' });
          return;
        }
        const genreArr = Array.isArray(data.genres)
          ? (data.genres as Array<{ name?: string }>).map((g) => String(g.name || '')).filter(Boolean)
          : [];
        const credits = (data.credits ?? {}) as { cast?: Array<{ name?: string }> };
        const castList = Array.isArray(credits.cast)
          ? credits.cast.slice(0, 5).map((c) => String(c.name || '')).filter(Boolean).join(', ')
          : '';
        const videos = (data.videos ?? {}) as { results?: Array<{ site?: string; type?: string; key?: string }> };
        const ytTrailer = Array.isArray(videos.results)
          ? videos.results.find(
              (v) =>
                v.site === 'YouTube' &&
                (v.type === 'Trailer' || v.type === 'Teaser') &&
                typeof v.key === 'string' &&
                /^[a-zA-Z0-9_-]{6,20}$/.test(v.key),
            )
          : undefined;
        const ext = (data.external_ids ?? {}) as { imdb_id?: string };
        const imdbId = typeof ext.imdb_id === 'string' && IMDB_ID_RE.test(ext.imdb_id) ? ext.imdb_id : '';
        const runtimeNum = Number(data.runtime ?? 0);
        const seasonsNum = Number(data.number_of_seasons ?? 0);
        const episodesNum = Number(data.number_of_episodes ?? 0);
        const duration =
          mediaType === 'tv'
            ? seasonsNum > 0
              ? `S${seasonsNum} · ${episodesNum || 1} Eps`
              : 'Series'
            : runtimeNum > 0
              ? `${runtimeNum} min`
              : '120 min';
        const releaseDate = String((mediaType === 'tv' ? data.first_air_date : data.release_date) ?? '');
        const posterPath = typeof data.poster_path === 'string' ? data.poster_path : '';
        const backdropPath = typeof data.backdrop_path === 'string' ? data.backdrop_path : '';
        const ratingNum = typeof data.vote_average === 'number' ? Math.round(data.vote_average * 10) / 10 : 7.5;

        // Optionally enhance IMDb rating from OMDb when both keys are available
        let finalRating = ratingNum;
        if (omdbKey && imdbId) {
          const omdbExtra = await fetchOmdbJson({ i: imdbId }, omdbKey);
          const imdbScore = Number.parseFloat(String(omdbExtra?.imdbRating ?? ''));
          if (Number.isFinite(imdbScore) && imdbScore >= 0 && imdbScore <= 10) {
            finalRating = Math.round(imdbScore * 10) / 10;
          }
        }

        res.json({
          provider: 'tmdb',
          title: String((mediaType === 'tv' ? data.name : data.title) ?? '').slice(0, 120),
          synopsis: String(data.overview ?? '').slice(0, 1200) || 'Description coming soon.',
          category: mapTmdbCategory(mediaType, genreArr),
          releaseYear: releaseDate.slice(0, 4) || String(new Date().getFullYear()),
          duration,
          rating: String(finalRating),
          genresText: genreArr.slice(0, 5).join(', ') || 'Drama',
          cast: castList.slice(0, 240),
          posterUrl: posterPath ? isTrustedPosterUrl(`https://image.tmdb.org/t/p/w500${posterPath}`) : null,
          backdropUrl: backdropPath ? isTrustedPosterUrl(`https://image.tmdb.org/t/p/w1280${backdropPath}`) : null,
          trailerUrl: ytTrailer?.key ? `https://www.youtube-nocookie.com/embed/${ytTrailer.key}` : null,
          watchTrailerUrl: ytTrailer?.key ? `https://www.youtube.com/watch?v=${ytTrailer.key}` : null,
          releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(releaseDate) ? releaseDate : null,
          imdbId,
          tmdbId: id,
        });
        return;
      }

      // OMDb provider
      if (!omdbKey || !IMDB_ID_RE.test(id)) {
        res.status(400).json({ error: 'OMDb key not configured or invalid IMDb ID.' });
        return;
      }
      const data = await fetchOmdbJson({ i: id, plot: 'full' }, omdbKey);
      if (!data) {
        res.status(404).json({ error: 'Title not found on OMDb.' });
        return;
      }

      let backdropUrl: string | null = null;
      let trailerUrl: string | null = null;
      let watchTrailerUrl: string | null = null;
      let tmdbId = '';

      // Enrich backdrop + trailer from TMDb when both keys exist
      if (tmdbKey) {
        const found = await fetchTmdbJson(`/find/${encodeURIComponent(id)}`, { external_source: 'imdb_id' }, tmdbKey);
        const match =
          (Array.isArray(found?.movie_results) ? (found.movie_results[0] as Record<string, unknown>) : null) ??
          (Array.isArray(found?.tv_results) ? (found.tv_results[0] as Record<string, unknown>) : null);
        if (match && TMDB_ID_RE.test(String(match.id ?? ''))) {
          tmdbId = String(match.id);
          const bp = typeof match.backdrop_path === 'string' ? match.backdrop_path : '';
          if (bp) backdropUrl = isTrustedPosterUrl(`https://image.tmdb.org/t/p/w1280${bp}`);
          const mt = match.first_air_date ? 'tv' : 'movie';
          const vids = await fetchTmdbJson(`/${mt}/${tmdbId}/videos`, {}, tmdbKey);
          const ytTrailer = Array.isArray(vids?.results)
            ? (vids.results as Array<{ site?: string; type?: string; key?: string }>).find(
                (v) =>
                  v.site === 'YouTube' &&
                  (v.type === 'Trailer' || v.type === 'Teaser') &&
                  typeof v.key === 'string' &&
                  /^[a-zA-Z0-9_-]{6,20}$/.test(v.key),
              )
            : undefined;
          if (ytTrailer?.key) {
            trailerUrl = `https://www.youtube-nocookie.com/embed/${ytTrailer.key}`;
            watchTrailerUrl = `https://www.youtube.com/watch?v=${ytTrailer.key}`;
          }
        }
      }

      const rawGenres = typeof data.Genre === 'string' && data.Genre !== 'N/A' ? data.Genre : 'Drama';
      const genresList = rawGenres.split(',').map((g) => g.trim()).filter(Boolean);
      const isSeries = data.Type === 'series';
      const ratingNum = Number.parseFloat(String(data.imdbRating ?? ''));

      res.json({
        provider: 'omdb',
        title: String(data.Title ?? '').slice(0, 120),
        synopsis:
          typeof data.Plot === 'string' && data.Plot !== 'N/A'
            ? data.Plot.slice(0, 1200)
            : 'Description coming soon.',
        category: mapTmdbCategory(isSeries ? 'tv' : 'movie', genresList),
        releaseYear: String(data.Year ?? '').slice(0, 4) || String(new Date().getFullYear()),
        duration:
          typeof data.Runtime === 'string' && data.Runtime !== 'N/A'
            ? data.Runtime.slice(0, 32)
            : isSeries
              ? 'Series'
              : '120 min',
        rating: Number.isFinite(ratingNum) ? String(Math.round(ratingNum * 10) / 10) : '7.5',
        genresText: genresList.slice(0, 5).join(', '),
        cast:
          typeof data.Actors === 'string' && data.Actors !== 'N/A'
            ? data.Actors.slice(0, 240)
            : '',
        posterUrl: isTrustedPosterUrl(data.Poster),
        backdropUrl,
        trailerUrl,
        watchTrailerUrl,
        releaseDate: parseOmdbReleaseDate(data.Released),
        imdbId: id,
        tmdbId,
      });
    } catch {
      res.status(502).json({ error: 'Unable to fetch full movie details right now.' });
    }
  });

  // Public cached live poster fallback (safe image URLs only, zero keys exposed)
  app.get('/api/metadata/poster', async (req, res) => {
    if (!checkRateLimit(`poster:${getClientIp(req)}`, 60, 60_000)) {
      res.status(429).json({ error: 'Too many poster requests.' });
      return;
    }
    const { tmdbKey, omdbKey } = getMetadataCredentials();
    if (!tmdbKey && !omdbKey) {
      res.json({ posterUrl: null, backdropUrl: null });
      return;
    }

    const title = String(req.query.title ?? '').trim().slice(0, 100);
    const year = String(req.query.year ?? '').replace(/[^0-9]/g, '').slice(0, 4);
    const imdbId = String(req.query.imdbId ?? '').trim();
    const tmdbId = String(req.query.tmdbId ?? '').trim();
    const mediaType = req.query.mediaType === 'tv' ? 'tv' : 'movie';

    const cacheKey = `${imdbId}|${tmdbId}|${title.toLowerCase()}|${year}|${mediaType}`;
    const cached = posterFallbackCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({ posterUrl: cached.posterUrl, backdropUrl: cached.backdropUrl });
      return;
    }

    let posterUrl: string | null = null;
    let backdropUrl: string | null = null;

    try {
      if (tmdbKey && TMDB_ID_RE.test(tmdbId)) {
        const data = await fetchTmdbJson(`/${mediaType}/${tmdbId}`, {}, tmdbKey);
        if (typeof data?.poster_path === 'string') {
          posterUrl = isTrustedPosterUrl(`https://image.tmdb.org/t/p/w500${data.poster_path}`);
        }
        if (typeof data?.backdrop_path === 'string') {
          backdropUrl = isTrustedPosterUrl(`https://image.tmdb.org/t/p/w1280${data.backdrop_path}`);
        }
      }

      if (!posterUrl && tmdbKey && IMDB_ID_RE.test(imdbId)) {
        const found = await fetchTmdbJson(`/find/${encodeURIComponent(imdbId)}`, { external_source: 'imdb_id' }, tmdbKey);
        const match =
          (Array.isArray(found?.movie_results) ? (found.movie_results[0] as Record<string, unknown>) : null) ??
          (Array.isArray(found?.tv_results) ? (found.tv_results[0] as Record<string, unknown>) : null);
        if (typeof match?.poster_path === 'string') {
          posterUrl = isTrustedPosterUrl(`https://image.tmdb.org/t/p/w500${match.poster_path}`);
        }
        if (typeof match?.backdrop_path === 'string') {
          backdropUrl = isTrustedPosterUrl(`https://image.tmdb.org/t/p/w1280${match.backdrop_path}`);
        }
      }

      if (!posterUrl && omdbKey && (IMDB_ID_RE.test(imdbId) || title.length >= 2)) {
        const omdbParams: Record<string, string> = IMDB_ID_RE.test(imdbId)
          ? { i: imdbId }
          : { t: title, ...(year ? { y: year } : {}) };
        const data = await fetchOmdbJson(omdbParams, omdbKey);
        posterUrl = isTrustedPosterUrl(data?.Poster);
      }

      if (!posterUrl && tmdbKey && title.length >= 2) {
        const data = await fetchTmdbJson(
          `/search/${mediaType}`,
          { query: title, ...(year ? { year } : {}), page: '1' },
          tmdbKey,
        );
        const first = Array.isArray(data?.results) ? (data.results[0] as Record<string, unknown>) : null;
        if (typeof first?.poster_path === 'string') {
          posterUrl = isTrustedPosterUrl(`https://image.tmdb.org/t/p/w500${first.poster_path}`);
        }
        if (!backdropUrl && typeof first?.backdrop_path === 'string') {
          backdropUrl = isTrustedPosterUrl(`https://image.tmdb.org/t/p/w1280${first.backdrop_path}`);
        }
      }
    } catch {
      // Fail softly without breaking viewer cards
    }

    if (posterFallbackCache.size >= 500) {
      const oldestKey = posterFallbackCache.keys().next().value;
      if (oldestKey) posterFallbackCache.delete(oldestKey);
    }
    posterFallbackCache.set(cacheKey, {
      posterUrl,
      backdropUrl,
      expiresAt: Date.now() + METADATA_CACHE_TTL_MS,
    });

    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json({ posterUrl, backdropUrl });
  });

  // =========================================================================
  // FAMGATEWAY v2.0 AUTOMATED UPI PAYMENT ROUTES (Key strictly server-side)
  // =========================================================================

  app.get('/api/payments/config', (_req, res) => {
    const { apiKey } = getFamGatewayConfig();
    const configured = Boolean(apiKey);
    res.json({
      configured,
      provider: 'famgateway',
      currency: 'INR',
      plans: PREMIUM_PLANS,
      exclusiveMoviePriceInr: EXCLUSIVE_MOVIE_PRICE_INR,
    });
  });

  app.get('/api/payments/entitlements', async (req, res) => {
    const user = await requireFirebaseUser(req, res);
    if (!user) return;
    const store = readStore();
    res.json(formatEntitlementResponse(user.uid, store));
  });

  app.post('/api/payments/create-order', async (req, res) => {
    const user = await requireFirebaseUser(req, res);
    if (!user) return;

    if (!checkRateLimit(`create-order:${user.uid}:${getClientIp(req)}`, 10, 60_000)) {
      res.status(429).json({ error: 'Too many order attempts. Please wait a minute and try again.' });
      return;
    }

    const { apiKey, webhookUrlOverride } = getFamGatewayConfig();
    if (!apiKey) {
      res.status(503).json({
        configured: false,
        error: 'UPI checkout is temporarily unavailable right now. Please try again shortly.',
      });
      return;
    }

    const body = req.body as { itemId?: unknown; movieId?: unknown; returnPath?: unknown };
    const itemId = typeof body?.itemId === 'string' ? body.itemId.trim() : '';
    const movieId =
      typeof body?.movieId === 'string' && SAFE_ID_RE.test(body.movieId.trim())
        ? body.movieId.trim()
        : null;
    const rawReturn = typeof body?.returnPath === 'string' ? body.returnPath.trim() : '';
    const safeReturnPath =
      rawReturn.startsWith('/') && !rawReturn.startsWith('//') && rawReturn.length <= 160
        ? rawReturn.replace(/[^a-zA-Z0-9/_-]/g, '')
        : '/premium';

    let amountPaise = 0;
    let amountInr = 0;

    if (itemId === 'movie_999') {
      if (!movieId) {
        res.status(400).json({ error: 'Please select a valid movie to unlock.' });
        return;
      }
      amountPaise = EXCLUSIVE_MOVIE_PRICE_PAISE;
      amountInr = EXCLUSIVE_MOVIE_PRICE_INR;
    } else {
      const plan = findPlanById(itemId);
      if (!plan) {
        res.status(400).json({ error: 'Selected plan is invalid.' });
        return;
      }
      amountPaise = plan.amountPaise;
      amountInr = plan.priceInr;
    }

    let appBase = '';
    if (process.env.APP_URL && /^https:\/\//i.test(process.env.APP_URL.trim())) {
      appBase = process.env.APP_URL.trim().replace(/\/+$/, '');
    } else {
      const proto = req.protocol === 'https' ? 'https' : 'http';
      const host = String(req.get('host') || '').trim();
      if (host && /^[a-zA-Z0-9.:-]+$/.test(host)) {
        appBase = `${proto}://${host}`;
      }
    }

    let webhookUrl: string | undefined;
    if (webhookUrlOverride && /^https:\/\//i.test(webhookUrlOverride)) {
      webhookUrl = webhookUrlOverride;
    } else if (appBase && /^https:\/\//i.test(appBase)) {
      webhookUrl = `${appBase}/api/payments/fam-webhook`;
    }

    const redirectUrl =
      appBase && /^https:\/\//i.test(appBase)
        ? `${appBase}${safeReturnPath || '/premium'}?tcd_payment=return`
        : undefined;

    try {
      const fgPayload: Record<string, unknown> = {
        amount: amountInr,
        customer_email: user.email || undefined,
      };
      if (webhookUrl) {
        fgPayload.webhook_url = webhookUrl;
      }
      if (redirectUrl) {
        fgPayload.redirect_url = redirectUrl;
      }

      const fgRes = await fetch('https://famgateway.in/api/create-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Api-Key': apiKey,
        },
        body: JSON.stringify(fgPayload),
        signal: AbortSignal.timeout(12_000),
      });

      if (!fgRes.ok) {
        console.error('FamGateway create-order HTTP status:', fgRes.status);
        res.status(502).json({
          error: 'Could not open UPI checkout right now. Please try again in a moment.',
        });
        return;
      }

      const fgJson = (await fgRes.json()) as {
        status?: string;
        data?: {
          order_id?: string;
          qr_url?: string;
          checkout_url?: string;
          upi_id?: string;
          upi_intent?: string;
          expires_at_ist?: string;
        };
      };

      const orderData = fgJson?.data;
      const orderId = typeof orderData?.order_id === 'string' ? orderData.order_id.trim() : '';
      if (fgJson?.status !== 'success' || !orderId || !SAFE_ID_RE.test(orderId)) {
        res.status(502).json({
          error: 'Could not initialize payment session. Please try again.',
        });
        return;
      }

      const qrUrl =
        sanitizeFamGatewayUrl(orderData?.qr_url) ??
        `https://famgateway.in/api/qr-image.php?order_id=${encodeURIComponent(orderId)}`;
      const checkoutUrl =
        sanitizeFamGatewayUrl(orderData?.checkout_url) ??
        `https://famgateway.in/pay.php?order_id=${encodeURIComponent(orderId)}`;
      const upiIntent = sanitizeUpiIntent(orderData?.upi_intent);
      const upiId =
        typeof orderData?.upi_id === 'string'
          ? orderData.upi_id.trim().slice(0, 120)
          : null;
      const expiresAtIst =
        typeof orderData?.expires_at_ist === 'string'
          ? orderData.expires_at_ist.trim().slice(0, 60)
          : null;
      const expiresAtMs = Date.now() + 10 * 60 * 1000;

      const store = readStore();
      store.orders[orderId] = {
        orderId,
        uid: user.uid,
        email: user.email,
        itemId,
        movieId,
        amountPaise,
        amountInr,
        currency: 'INR',
        status: 'created',
        paymentId: null,
        createdAt: new Date().toISOString(),
        paidAt: null,
        source: 'famgateway',
        utr: null,
        senderName: null,
        qrUrl,
        checkoutUrl,
        upiIntent,
        upiId,
        expiresAtIst,
        expiresAtMs,
      };
      writeStore(store);

      res.json({
        orderId,
        itemId,
        movieId,
        amountInr,
        currency: 'INR',
        checkoutUrl,
        expiresAtMs,
      });
    } catch {
      res.status(502).json({ error: 'Unable to reach UPI checkout right now. Please try again.' });
    }
  });

  // Authoritative server-to-server order verification & polling (requires auth + ownership)
  app.get('/api/payments/order-status/:orderId', async (req, res) => {
    const user = await requireFirebaseUser(req, res);
    if (!user) return;

    if (!checkRateLimit(`order-status:${user.uid}:${getClientIp(req)}`, 40, 60_000)) {
      res.status(429).json({ error: 'Polling too fast. Please wait a few seconds.' });
      return;
    }

    const orderId = String(req.params.orderId ?? '').trim();
    if (!SAFE_ID_RE.test(orderId)) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }

    const store = readStore();
    const order = store.orders[orderId];
    if (!order || order.uid !== user.uid) {
      res.status(404).json({ error: 'Order not found for this account.' });
      return;
    }

    if (order.status === 'paid') {
      res.json({
        status: 'paid',
        orderId: order.orderId,
        amountInr: order.amountInr,
        utr: order.utr ?? null,
        entitlements: formatEntitlementResponse(user.uid, store),
      });
      return;
    }

    const { apiKey } = getFamGatewayConfig();
    if (!apiKey) {
      res.status(503).json({ error: 'Payment gateway is not configured.' });
      return;
    }

    try {
      const verifyUrl = new URL('https://famgateway.in/api/verify-order.php');
      verifyUrl.searchParams.set('api_key', apiKey);
      verifyUrl.searchParams.set('order_id', orderId);

      const verifyRes = await fetch(verifyUrl.toString(), {
        headers: {
          Accept: 'application/json',
          'X-Api-Key': apiKey,
        },
        signal: AbortSignal.timeout(10_000),
      });

      if (!verifyRes.ok) {
        const isExpiredLocal = Boolean(order.expiresAtMs && Date.now() > order.expiresAtMs);
        res.json({
          status: isExpiredLocal ? 'expired' : 'pending',
          orderId: order.orderId,
          amountInr: order.amountInr,
        });
        return;
      }

      const payload = (await verifyRes.json()) as {
        status?: string;
        data?: {
          status?: string;
          amount?: string | number;
          payable_amount?: string | number;
          transaction_id?: string;
          utr?: string;
          sender_name?: string;
        };
        amount?: string | number;
        payable_amount?: string | number;
        transaction_id?: string;
        utr?: string;
        sender_name?: string;
      };

      const record = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
      const remoteStatus = String(record?.status || payload?.status || '').toLowerCase();

      if (remoteStatus === 'success' || remoteStatus === 'paid') {
        const markResult = markOrderPaidWithChecks(store, order, {
          amount: record?.payable_amount ?? record?.amount,
          transactionId: record?.transaction_id,
          utr: record?.utr,
          senderName: record?.sender_name,
        });
        if (!markResult.ok) {
          res.status(409).json({
            status: 'pending',
            orderId: order.orderId,
            error: markResult.error,
          });
          return;
        }
        res.json({
          status: 'paid',
          orderId: order.orderId,
          amountInr: order.amountInr,
          utr: order.utr ?? null,
          entitlements: formatEntitlementResponse(user.uid, store),
        });
        return;
      }

      if (remoteStatus === 'expired' || (order.expiresAtMs && Date.now() > order.expiresAtMs)) {
        res.json({
          status: 'expired',
          orderId: order.orderId,
          amountInr: order.amountInr,
        });
        return;
      }

      res.json({
        status: 'pending',
        orderId: order.orderId,
        amountInr: order.amountInr,
      });
    } catch {
      const isExpiredLocal = Boolean(order.expiresAtMs && Date.now() > order.expiresAtMs);
      res.json({
        status: isExpiredLocal ? 'expired' : 'pending',
        orderId: order.orderId,
        amountInr: order.amountInr,
      });
    }
  });

  // Timing-safe HMAC-SHA256 webhook receiver (both /fam-webhook and /webhook aliases)
  const handleFamGatewayWebhook = (req: Request, res: Response) => {
    const { apiKey } = getFamGatewayConfig();
    if (!apiKey) {
      res.status(503).json({ error: 'Payment gateway not configured.' });
      return;
    }

    const signature = String(req.headers['x-famgateway-signature'] || '').trim();
    const rawBody = req.body as Buffer;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0 || !signature) {
      res.status(401).json({ error: 'Missing webhook signature or payload.' });
      return;
    }

    const expected = crypto.createHmac('sha256', apiKey).update(rawBody).digest('hex');
    if (!safeTimingEqualHex(expected, signature)) {
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    try {
      const event = JSON.parse(rawBody.toString('utf-8')) as {
        event?: string;
        order_id?: string;
        amount?: string | number;
        payable_amount?: string | number;
        status?: string;
        transaction_id?: string;
        utr?: string;
        sender_name?: string;
      };

      const orderId = typeof event?.order_id === 'string' ? event.order_id.trim() : '';
      const isSuccess =
        event?.event === 'payment.success' &&
        String(event?.status || 'success').toLowerCase() === 'success';

      if (isSuccess && orderId && SAFE_ID_RE.test(orderId)) {
        const store = readStore();
        const order = store.orders[orderId];
        if (order) {
          const result = markOrderPaidWithChecks(store, order, {
            amount: event.payable_amount ?? event.amount,
            transactionId: event.transaction_id,
            utr: event.utr,
            senderName: event.sender_name,
          });
          if (!result.ok) {
            res.status(409).json({ received: false, error: result.error });
            return;
          }
        }
      }

      res.json({ received: true });
    } catch {
      res.status(400).json({ error: 'Malformed webhook JSON.' });
    }
  };

  app.post('/api/payments/fam-webhook', handleFamGatewayWebhook);
  app.post('/api/payments/webhook', handleFamGatewayWebhook);

  // Periodic cleanup for abandoned temp upload sessions older than 6 hours
  const cleanupInterval = setInterval(() => {
    const cutoff = Date.now() - 6 * 60 * 60 * 1000;
    for (const [id, session] of pendingUploads.entries()) {
      if (session.createdAt < cutoff) {
        pendingUploads.delete(id);
        safeRemoveDir(resolveInside(UPLOADS_TMP_DIR, id));
      }
    }
  }, 30 * 60 * 1000);
  cleanupInterval.unref();

  // Vite dev middleware or production static build
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found' });
        return;
      }
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TRENDCALLDOOM server listening on http://localhost:${PORT}`);
  });
}

void startServer();
