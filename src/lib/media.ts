import type { User } from 'firebase/auth';
import { ApiError, parseJsonResponse, readJsonOrThrow } from './http';
import type { AccessTier } from './types';

export { ApiError };

export type MediaUploadKind = 'video' | 'trailer' | 'poster' | 'banner';

export interface UploadProgress {
  percent: number;
  uploadedBytes: number;
  totalBytes: number;
  chunkIndex: number;
  totalChunks: number;
}

export interface UploadCompleteResult {
  fileId: string;
  kind: MediaUploadKind;
  url: string;
  sizeBytes: number;
  mimeType: string;
}

export interface AdminOverviewResponse {
  totalRevenueInr: number;
  activeSubscribers: number;
  planCounts: Record<string, number>;
  subscribers: {
    uid: string;
    email: string;
    activePlanId: string | null;
    activePlanName: string | null;
    planExpiresAt: string | null;
    unlockedMovieIds: string[];
    updatedAt: string;
  }[];
  orders: {
    orderId: string;
    uid: string;
    email: string;
    itemId: string;
    movieId: string | null;
    amountInr: number;
    paymentId: string | null;
    paidAt: string | null;
    source?: 'famgateway' | 'razorpay' | 'admin_grant';
  }[];
  storageStats: {
    videoCount: number;
    trailerCount: number;
    posterCount: number;
    totalBytes: number;
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Optional chunked uploader via our protected Express media route for
 * posters, 16:9 hero banners, and short trailer clips (no Firebase Storage needed).
 * For permanent full-length movies, paste a direct Cloudflare R2 HTTPS URL.
 */
export async function uploadMediaFile({
  user,
  file,
  kind,
  onProgress,
  signal,
}: {
  user: User;
  file: File;
  kind: MediaUploadKind;
  onProgress?: (p: UploadProgress) => void;
  signal?: AbortSignal;
}): Promise<UploadCompleteResult> {
  const token = await user.getIdToken();
  const isImage = kind === 'poster' || kind === 'banner';
  const mimeType = file.type || (isImage ? 'image/jpeg' : 'video/mp4');
  const approxChunkSize = 5 * 1024 * 1024;
  const totalChunks = Math.max(1, Math.ceil(file.size / approxChunkSize));

  const initRes = await fetch('/api/media/upload/init', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      kind: kind === 'banner' ? 'poster' : kind,
      fileName: file.name,
      mimeType,
      sizeBytes: file.size,
      totalChunks,
    }),
    signal,
  });

  const initParsed = await parseJsonResponse<{
    uploadId?: string;
    chunkSizeBytes?: number;
    totalChunks?: number;
    error?: string;
  }>(initRes, 'Could not start upload session.');
  const initData = initParsed.data;
  if (!initRes.ok || !initData?.uploadId || !initData?.chunkSizeBytes) {
    throw new ApiError(
      initParsed.errorMessage || 'Could not start upload session.',
      initRes.status,
      initParsed.isJson,
    );
  }

  const uploadId = initData.uploadId;
  const chunkSize = initData.chunkSizeBytes;
  const finalChunkCount = initData.totalChunks ?? totalChunks;

  const cleanup = async () => {
    try {
      const cleanupToken = await user.getIdToken();
      await fetch(`/api/media/upload/${encodeURIComponent(uploadId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${cleanupToken}` },
      });
    } catch {
      // ignore cleanup failures
    }
  };

  try {
    let uploadedBytes = 0;
    for (let i = 0; i < finalChunkCount; i += 1) {
      if (signal?.aborted) {
        await cleanup();
        throw new DOMException('Upload cancelled', 'AbortError');
      }

      const start = i * chunkSize;
      const end = Math.min(start + chunkSize, file.size);
      const blob = file.slice(start, end);

      let attempt = 0;
      let sent = false;
      while (!sent && attempt < 3) {
        attempt += 1;
        try {
          const chunkToken = await user.getIdToken();
          const res = await fetch(
            `/api/media/upload/${encodeURIComponent(uploadId)}/chunk?index=${i}`,
            {
              method: 'PUT',
              headers: {
                Authorization: `Bearer ${chunkToken}`,
                'Content-Type': 'application/octet-stream',
              },
              body: blob,
              signal,
            },
          );
          if (!res.ok) {
            const errParsed = await parseJsonResponse<{ error?: string }>(
              res,
              `Chunk ${i + 1} upload failed.`,
            );
            throw new ApiError(
              errParsed.errorMessage || `Chunk ${i + 1} upload failed.`,
              res.status,
              errParsed.isJson,
            );
          }
          sent = true;
        } catch (err) {
          if (signal?.aborted || attempt >= 3) throw err;
          await new Promise((r) => window.setTimeout(r, 700 * attempt));
        }
      }

      uploadedBytes = end;
      onProgress?.({
        percent: Math.min(99, Math.round((uploadedBytes / Math.max(1, file.size)) * 100)),
        uploadedBytes,
        totalBytes: file.size,
        chunkIndex: i + 1,
        totalChunks: finalChunkCount,
      });
    }

    const doneToken = await user.getIdToken();
    const completeRes = await fetch(
      `/api/media/upload/${encodeURIComponent(uploadId)}/complete`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${doneToken}` },
        signal,
      },
    );
    const doneParsed = await parseJsonResponse<UploadCompleteResult & { error?: string }>(
      completeRes,
      'Could not finalize uploaded file.',
    );
    const doneData = doneParsed.data;
    if (!completeRes.ok || !doneData?.fileId) {
      throw new ApiError(
        doneParsed.errorMessage || 'Could not finalize uploaded file.',
        completeRes.status,
        doneParsed.isJson,
      );
    }

    onProgress?.({
      percent: 100,
      uploadedBytes: file.size,
      totalBytes: file.size,
      chunkIndex: finalChunkCount,
      totalChunks: finalChunkCount,
    });

    return { ...doneData, kind };
  } catch (err) {
    if (signal?.aborted) {
      await cleanup();
    }
    throw err;
  }
}

export async function syncUploadedMediaMeta(
  user: User,
  fileIds: string[],
  movieId: string,
  accessTier: AccessTier,
): Promise<void> {
  const validIds = fileIds.filter(
    (id) => Boolean(id) && /^(vid|trl|img)_[a-z0-9]+_[a-f0-9]{10}$/.test(id),
  );
  if (validIds.length === 0) return;
  const token = await user.getIdToken();
  await fetch('/api/media/sync-meta', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ fileIds: validIds, movieId, accessTier }),
  }).catch(() => {
    // ignore if legacy local index does not exist
  });
}

export async function deleteUploadedMedia(user: User, fileIdOrUrl: string): Promise<void> {
  if (!fileIdOrUrl) return;
  // Skip external HTTPS URLs (e.g. Cloudflare R2) and bundled static asset paths
  if (/^https?:\/\//i.test(fileIdOrUrl)) return;
  const extracted = extractMediaFileId(fileIdOrUrl);
  const fileId =
    extracted || (/^(vid|trl|img)_[a-zA-Z0-9_-]+$/.test(fileIdOrUrl) ? fileIdOrUrl : null);
  if (!fileId) return;
  const token = await user.getIdToken();
  await fetch(`/api/media/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {
    // ignore missing legacy file or unavailable endpoint
  });
}

export class StreamUnavailableError extends Error {
  readonly code = 'MEDIA_UNAVAILABLE';
  constructor(message = 'This video is temporarily unavailable right now.') {
    super(message);
    this.name = 'StreamUnavailableError';
  }
}

export async function requestStreamToken(
  user: User | null,
  fileId: string,
): Promise<{ streamUrl: string; mimeType: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (user) {
    const token = await user.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch('/api/media/stream-token', {
    method: 'POST',
    headers,
    body: JSON.stringify({ fileId }),
  });
  const parsed = await parseJsonResponse<{
    streamUrl?: string;
    mimeType?: string;
    code?: string;
    error?: string;
  }>(res, 'Unable to start video playback right now.');
  const data = parsed.data ?? {};
  if (res.status === 404 || data.code === 'MEDIA_UNAVAILABLE') {
    throw new StreamUnavailableError(
      parsed.errorMessage || data.error || 'This video is temporarily unavailable right now.',
    );
  }
  if (!res.ok || !data.streamUrl) {
    throw new ApiError(
      parsed.errorMessage || 'Unable to start video playback right now.',
      res.status,
      parsed.isJson,
    );
  }
  return { streamUrl: data.streamUrl, mimeType: data.mimeType || 'video/mp4' };
}

export async function fetchAdminOverview(user: User): Promise<AdminOverviewResponse> {
  const token = await user.getIdToken();
  const res = await fetch('/api/admin/overview', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return readJsonOrThrow<AdminOverviewResponse>(res, 'Unable to load admin overview.');
}

export async function adminGrantSubscription(
  user: User,
  payload: { uid: string; email: string; planId: string; movieId?: string },
): Promise<void> {
  const token = await user.getIdToken();
  const res = await fetch('/api/admin/subscriptions/grant', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const parsed = await parseJsonResponse<{ error?: string }>(
      res,
      'Could not update subscription.',
    );
    throw new ApiError(
      parsed.errorMessage || 'Could not update subscription.',
      res.status,
      parsed.isJson,
    );
  }
}

export function extractMediaFileId(url?: string): string | null {
  if (!url) return null;
  const match = url.match(/^\/api\/media\/(?:stream|poster)\/([a-zA-Z0-9_-]+)$/);
  return match?.[1] ?? null;
}
