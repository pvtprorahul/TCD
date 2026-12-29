export class ApiError extends Error {
  readonly status: number;
  readonly isJson: boolean;

  constructor(message: string, status: number, isJson: boolean) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isJson = isJson;
  }
}

export interface ParsedApiResponse<T> {
  ok: boolean;
  status: number;
  isJson: boolean;
  rawText: string;
  data: T | null;
  errorMessage: string | null;
}

function extractErrorFromNonJson(rawText: string, status: number, fallback: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return status >= 400 ? `${fallback} (HTTP ${status})` : fallback;
  }
  const looksLikeHtml = /^<!doctype|^<html|^<head|^<body/i.test(trimmed);
  if (looksLikeHtml) {
    return status === 404
      ? 'This API endpoint is currently unavailable (404).'
      : `${fallback} (HTTP ${status})`;
  }
  if (/the page could not be found/i.test(trimmed)) {
    return 'This API endpoint is currently unavailable (404).';
  }
  return fallback;
}

export async function parseJsonResponse<T>(
  res: Response,
  fallbackError = 'Unexpected server response.',
): Promise<ParsedApiResponse<T>> {
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return {
      ok: res.ok,
      status: res.status,
      isJson: false,
      rawText: '',
      data: null,
      errorMessage: res.ok ? null : fallbackError,
    };
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: res.ok,
      status: res.status,
      isJson: false,
      rawText,
      data: null,
      errorMessage: res.ok ? null : `${fallbackError} (HTTP ${res.status})`,
    };
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const mightBeJson =
    contentType.includes('application/json') ||
    contentType.includes('+json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  if (mightBeJson) {
    try {
      const parsed = JSON.parse(trimmed) as T;
      const record = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      const serverError =
        record && typeof record.error === 'string' && record.error.trim()
          ? record.error.trim()
          : null;
      return {
        ok: res.ok,
        status: res.status,
        isJson: true,
        rawText,
        data: parsed,
        errorMessage: res.ok ? null : serverError || `${fallbackError} (HTTP ${res.status})`,
      };
    } catch {
      // Fall through to non-JSON error handling
    }
  }

  return {
    ok: res.ok,
    status: res.status,
    isJson: false,
    rawText,
    data: null,
    errorMessage: extractErrorFromNonJson(rawText, res.status, fallbackError),
  };
}

export async function readJsonOrThrow<T>(
  res: Response,
  fallbackError = 'Unable to complete request.',
): Promise<T> {
  const parsed = await parseJsonResponse<T>(res, fallbackError);
  if (!parsed.ok) {
    throw new ApiError(parsed.errorMessage || fallbackError, parsed.status, parsed.isJson);
  }
  if (!parsed.isJson || parsed.data === null) {
    throw new ApiError(
      parsed.errorMessage || `${fallbackError} (invalid server response)`,
      parsed.status,
      false,
    );
  }
  return parsed.data;
}
