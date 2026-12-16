import {
  RepositoryError,
  createConflictError,
  createNetworkError,
  createNotFoundError,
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
    if (name === 'AuthRetryableFetchError' || /Failed to fetch|NetworkError|ECONNREFUSED|ETIMEDOUT/i.test(msg)) {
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

    if (code === '23505' || code === 'P0001' || status === 409) {
      return createConflictError(msg, pgErr.details ? { pgDetails: pgErr.details } : undefined);
    }

    if (code === '23502' || code === '23503' || code === '23514' || code === '22P02' || status === 400 || status === 422) {
      return createValidationError(msg, pgErr.details ? { pgDetails: pgErr.details } : undefined);
    }

    return createUnexpectedError(msg, err);
  }

  return createUnexpectedError(fallbackMessage, err);
}
