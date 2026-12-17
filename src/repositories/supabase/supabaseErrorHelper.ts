import {
  RepositoryError,
  createConflictError,
  createNetworkError,
  createNotFoundError,
  createPayloadTooLargeError,
  createRateLimitError,
  createUnauthorizedError,
  createUnexpectedError,
  createValidationError,
  isRepositoryError,
} from '../errors';

export interface PostgrestLikeError {
  message?: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
  status?: number;
}

function isNetworkFailure(err: unknown): boolean {
  if (err instanceof TypeError && /fetch|network/i.test(err.message)) {
    return true;
  }
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name : '';
    const msg = typeof rec.message === 'string' ? rec.message : '';
    if (
      name === 'AuthRetryableFetchError' ||
      name === 'FunctionsFetchError' ||
      name === 'FunctionsRelayError' ||
      name === 'AbortError' ||
      name === 'TimeoutError' ||
      /Failed to fetch|NetworkError|ECONNREFUSED|ETIMEDOUT|aborted|timed?\s*out/i.test(msg)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Translates Supabase / PostgREST / PostgreSQL errors into typed RepositoryError values.
 * Never swallows RLS denials or network outages cleanly into empty datasets.
 */
export function mapSupabaseError(
  err: unknown,
  fallbackMessage: string,
  entityHint?: { entity: string; identifier: string }
): RepositoryError {
  if (isRepositoryError(err)) {
    return err;
  }

  if (isNetworkFailure(err)) {
    const message =
      err instanceof Error && err.message
        ? `Network error contacting Supabase: ${err.message}`
        : `Network error contacting Supabase during: ${fallbackMessage}`;
    return createNetworkError(message, err);
  }

  if (err && typeof err === 'object') {
    const pgErr = err as PostgrestLikeError;
    const code = pgErr.code ?? '';
    const status = pgErr.status;
    const msg = pgErr.message || fallbackMessage;

    if (code === 'PGRST116' || code === 'P0002' || status === 404) {
      if (entityHint) {
        return createNotFoundError(entityHint.entity, entityHint.identifier);
      }
      return new RepositoryError('NOT_FOUND', msg, { status: 404, cause: err });
    }

    if (code === '42501' || status === 401 || status === 403 || /row-level security|permission denied|JWT/i.test(msg)) {
      return createUnauthorizedError(msg);
    }

    if (status === 429 || /RATE_LIMIT_EXCEEDED/i.test(msg)) {
      return createRateLimitError(msg);
    }

    if (code === '23505' || code === '40001' || code === 'P0001' || status === 409) {
      return createConflictError(msg, pgErr.details ? { pgDetails: pgErr.details } : undefined);
    }

    if (code === '23502' || code === '23503' || code === '23514' || code === '22P02' || status === 400 || status === 422) {
      return createValidationError(msg, pgErr.details ? { pgDetails: pgErr.details } : undefined);
    }

    return createUnexpectedError(msg, err);
  }

  return createUnexpectedError(fallbackMessage, err);
}

interface FunctionsHttpLikeError {
  message?: string;
  status?: number;
  context?: {
    status?: number;
    headers?: { get: (name: string) => string | null };
    json?: () => Promise<unknown>;
  };
}

function sanitizePublicEdgeMessage(rawMessage: string | undefined, fallbackMessage: string): string {
  if (!rawMessage || !rawMessage.trim()) {
    return fallbackMessage;
  }
  const msg = rawMessage.trim();
  if (/postgres(?:ql)?:\/\/|service_role|Bearer\s+|eyJ[A-Za-z0-9_-]{8,}/i.test(msg)) {
    return fallbackMessage;
  }
  return msg.slice(0, 240);
}

/**
 * Extracts structured HTTP status + JSON `{ error, code }` from Supabase FunctionsHttpError responses
 * without ever exposing internal server stack traces or credentials.
 */
export async function mapEdgeFunctionInvokeError(
  err: unknown,
  fallbackMessage: string
): Promise<RepositoryError> {
  if (isRepositoryError(err)) {
    return err;
  }

  const edgeErr = (err && typeof err === 'object' ? err : {}) as FunctionsHttpLikeError & {
    name?: string;
  };
  const ctx = edgeErr.context;

  if (edgeErr.name === 'FunctionsFetchError' || edgeErr.name === 'FunctionsRelayError') {
    const causeName =
      ctx && typeof ctx === 'object' && 'name' in ctx && typeof (ctx as { name?: unknown }).name === 'string'
        ? (ctx as { name: string }).name
        : '';
    const causeMsg =
      ctx && typeof ctx === 'object' && 'message' in ctx && typeof (ctx as { message?: unknown }).message === 'string'
        ? (ctx as { message: string }).message
        : '';
    if (causeName === 'TimeoutError' || /timed?\s*out/i.test(causeMsg)) {
      return createNetworkError(
        'Upload timed out while contacting Supabase Storage. Please check your connection and retry.',
        err
      );
    }
    if (causeName === 'AbortError' || /aborted|cancelled/i.test(causeMsg)) {
      return createNetworkError('Upload was cancelled before completion.', err);
    }
    return createNetworkError(
      'Network error contacting Supabase Edge Function. Please retry.',
      err
    );
  }

  if (isNetworkFailure(err)) {
    return mapSupabaseError(err, fallbackMessage);
  }

  if (!ctx) {
    return mapSupabaseError(err, fallbackMessage);
  }

  const status = typeof ctx.status === 'number' ? ctx.status : edgeErr.status;
  let bodyCode: string | undefined;
  let bodyError: string | undefined;

  if (typeof ctx.json === 'function') {
    try {
      const parsed = (await ctx.json()) as { error?: unknown; code?: unknown } | null;
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.code === 'string' && parsed.code.trim()) {
          bodyCode = parsed.code.trim();
        }
        if (typeof parsed.error === 'string' && parsed.error.trim()) {
          bodyError = parsed.error.trim();
        }
      }
    } catch {
      // Handle unreadable or malformed JSON response bodies safely using status fallback
    }
  }

  const safeMsg = sanitizePublicEdgeMessage(bodyError ?? edgeErr.message, fallbackMessage);

  if (status === 501 || bodyCode === 'IMAGE_ENCODER_UNAVAILABLE') {
    return new RepositoryError(
      'IMAGE_ENCODER_UNAVAILABLE',
      bodyError || 'Server-side WebP encoder is unavailable and required derivatives were not supplied.',
      { status: 501, details: { edgeCode: bodyCode ?? 'IMAGE_ENCODER_UNAVAILABLE' }, cause: err }
    );
  }

  if (bodyCode === 'MFA_AAL2_REQUIRED') {
    return new RepositoryError(
      'MFA_AAL2_REQUIRED',
      bodyError || 'Multi-factor authentication (AAL2) is required for this administrator operation.',
      { status: 403, details: { edgeCode: 'MFA_AAL2_REQUIRED' }, cause: err }
    );
  }

  if (
    status === 401 ||
    bodyCode === 'UNAUTHORIZED' ||
    bodyCode === 'MISSING_AUTH_HEADER' ||
    bodyCode === 'INVALID_AUTH_HEADER' ||
    bodyCode === 'INVALID_JWT'
  ) {
    return new RepositoryError('UNAUTHORIZED', safeMsg, {
      status: 401,
      details: bodyCode ? { edgeCode: bodyCode } : undefined,
      cause: err,
    });
  }

  if (
    status === 403 ||
    bodyCode === 'FORBIDDEN' ||
    bodyCode === 'FORBIDDEN_NON_ADMIN' ||
    bodyCode === 'ADMIN_RECORD_INACTIVE' ||
    bodyCode === 'ORIGIN_NOT_ALLOWED'
  ) {
    return new RepositoryError('FORBIDDEN', safeMsg, {
      status: 403,
      details: bodyCode ? { edgeCode: bodyCode } : undefined,
      cause: err,
    });
  }

  if (status === 413 || bodyCode === 'PAYLOAD_TOO_LARGE' || bodyCode === 'FILE_TOO_LARGE') {
    return createPayloadTooLargeError(safeMsg, {
      status: 413,
      edgeCode: bodyCode ?? 'PAYLOAD_TOO_LARGE',
    });
  }

  if (
    status === 409 ||
    bodyCode === 'CONFLICT' ||
    bodyCode === 'IDEMPOTENCY_CONFLICT' ||
    bodyCode === 'CONCURRENT_MODIFICATION' ||
    bodyCode === 'UPLOAD_IN_PROGRESS' ||
    bodyCode === 'IDEMPOTENCY_KEY_EXPIRED' ||
    bodyCode === 'UPLOAD_STATE_INCOMPLETE'
  ) {
    return createConflictError(safeMsg, bodyCode ? { edgeCode: bodyCode } : undefined);
  }

  if (status === 429 || bodyCode === 'RATE_LIMITED') {
    const retryAfterRaw = ctx.headers?.get('Retry-After');
    const retryAfter = retryAfterRaw ? Number(retryAfterRaw) : undefined;
    return createRateLimitError(
      safeMsg,
      retryAfter !== undefined && Number.isFinite(retryAfter) ? retryAfter : undefined
    );
  }

  if (status === 404) {
    return new RepositoryError('NOT_FOUND', safeMsg, {
      status: 404,
      details: bodyCode ? { edgeCode: bodyCode } : undefined,
      cause: err,
    });
  }

  if (status === 400 || status === 415 || status === 422) {
    return createValidationError(safeMsg, bodyCode ? { edgeCode: bodyCode, status } : { status });
  }

  // Unexpected 5xx: never expose sensitive server exception strings
  return createUnexpectedError(
    status && status >= 500 ? fallbackMessage : safeMsg,
    err
  );
}
