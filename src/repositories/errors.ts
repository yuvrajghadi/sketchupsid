export type RepositoryErrorCode =
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'MFA_AAL2_REQUIRED'
  | 'IMAGE_ENCODER_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'CONFLICT'
  | 'UNEXPECTED_ERROR';

export interface RepositoryErrorOptions {
  status?: number;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class RepositoryError extends Error {
  readonly code: RepositoryErrorCode;
  readonly status?: number;
  readonly details?: Record<string, unknown>;
  override readonly cause?: unknown;

  constructor(code: RepositoryErrorCode, message: string, options?: RepositoryErrorOptions) {
    super(message);
    this.name = 'RepositoryError';
    this.code = code;
    this.status = options?.status;
    this.details = options?.details;
    this.cause = options?.cause;
  }
}

export function isRepositoryError(value: unknown): value is RepositoryError {
  return value instanceof RepositoryError;
}

export function createNotFoundError(entity: string, identifier: string): RepositoryError {
  return new RepositoryError('NOT_FOUND', `${entity} (${identifier}) was not found.`, {
    status: 404,
    details: { entity, identifier },
  });
}

export function createValidationError(
  message: string,
  details?: Record<string, unknown>
): RepositoryError {
  return new RepositoryError('VALIDATION_ERROR', message, {
    status: 400,
    details,
  });
}

export function createPayloadTooLargeError(
  message = 'Your submission exceeds the maximum allowed size. Please shorten your text and try again.',
  details?: Record<string, unknown>
): RepositoryError {
  return new RepositoryError('PAYLOAD_TOO_LARGE', message, {
    status: 413,
    details,
  });
}

export function createUnauthorizedError(
  message = 'Authentication or administrator authorization is required.'
): RepositoryError {
  return new RepositoryError('UNAUTHORIZED', message, { status: 401 });
}

export function createConflictError(
  message: string,
  details?: Record<string, unknown>
): RepositoryError {
  return new RepositoryError('CONFLICT', message, {
    status: 409,
    details,
  });
}

export function createRateLimitError(
  message = 'Too many requests. Please wait a few minutes and try again.',
  retryAfterSeconds?: number
): RepositoryError {
  return new RepositoryError('RATE_LIMITED', message, {
    status: 429,
    details: retryAfterSeconds !== undefined ? { retryAfterSeconds } : undefined,
  });
}

export function createNetworkError(message: string, cause?: unknown): RepositoryError {
  return new RepositoryError('NETWORK_ERROR', message, {
    status: 503,
    cause,
  });
}

export function createUnexpectedError(message: string, cause?: unknown): RepositoryError {
  return new RepositoryError('UNEXPECTED_ERROR', message, {
    status: 500,
    cause,
  });
}

export function toRepositoryError(err: unknown, fallbackMessage: string): RepositoryError {
  if (isRepositoryError(err)) {
    return err;
  }
  if (err instanceof Error) {
    return createUnexpectedError(err.message || fallbackMessage, err);
  }
  return createUnexpectedError(fallbackMessage, err);
}
