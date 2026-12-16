// ============================================================================
// Sid's Artverse — Edge Function: submit-inquiry
// Public visitor inquiry endpoint backed strictly by service_role RPCs with:
//   - Fail-closed CORS origin validation (NEW-05)
//   - Trusted Cloudflare `cf-connecting-ip` requirement (NEW-01)
//   - 32 KiB streaming body ceiling (F-06)
//   - Safe sanitized error responses (NEW-02)
// ============================================================================

import {
  DEFAULT_IDEMPOTENCY_TTL_SECONDS,
  DEFAULT_INQUIRY_RATE_LIMIT_MAX,
  DEFAULT_INQUIRY_RATE_LIMIT_WINDOW_SECONDS,
  InquirySubmissionError,
  MAX_INQUIRY_REQUEST_BYTES,
  chargeInquiryRateLimit,
  deriveRateLimitBucketKey,
  submitPublicInquiryWorkflow,
  type PublicInquiryRpcClient,
} from '../_shared/inquirySubmission.ts';
import {
  buildCorsHeaders,
  createEdgeServiceClient,
  errorToResponse,
  hasValidCorsConfig,
  isAllowedCorsOrigin,
  isDevelopmentEdgeEnvironment,
  jsonResponse,
} from '../_shared/edgeRuntime.ts';

declare const Deno:
  | {
      serve?: (handler: (req: Request) => Promise<Response> | Response) => void;
    }
  | undefined;

export interface SubmitInquiryRuntimeDeps {
  createServiceClient?: () => PublicInquiryRpcClient;
  allowedOrigin?: string;
  isDevelopment?: boolean;
  rateLimitMax?: number;
  rateLimitWindowSeconds?: number;
  idempotencyTtlSeconds?: number;
  maxBodyBytes?: number;
  checkInMemoryRateLimit?: (bucketKey: string) => { allowed: boolean; retryAfterSeconds?: number };
}

async function readBoundedJsonBody(req: Request, maxBytes: number): Promise<unknown> {
  const contentLengthHeader = req.headers.get('Content-Length');
  if (contentLengthHeader !== null) {
    const trimmed = contentLengthHeader.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new InquirySubmissionError(
        'INVALID_CONTENT_LENGTH',
        'Invalid Content-Length header.',
        400
      );
    }
    if (Number(trimmed) > maxBytes) {
      throw new InquirySubmissionError(
        'PAYLOAD_TOO_LARGE',
        `Request payload exceeds maximum limit of ${maxBytes} bytes.`,
        413
      );
    }
  }

  let totalBytes = 0;
  const chunks: Uint8Array[] = [];

  if (req.body) {
    const reader = req.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel('Payload too large');
            throw new InquirySubmissionError(
              'PAYLOAD_TOO_LARGE',
              `Request payload exceeds maximum limit of ${maxBytes} bytes.`,
              413
            );
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    const buf = new Uint8Array(await req.arrayBuffer());
    totalBytes = buf.byteLength;
    if (totalBytes > maxBytes) {
      throw new InquirySubmissionError(
        'PAYLOAD_TOO_LARGE',
        `Request payload exceeds maximum limit of ${maxBytes} bytes.`,
        413
      );
    }
    if (buf.byteLength > 0) chunks.push(buf);
  }

  if (totalBytes === 0) {
    throw new InquirySubmissionError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(combined);
  } catch {
    throw new InquirySubmissionError('INVALID_JSON', 'Request body must be valid UTF-8 JSON.', 400);
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new InquirySubmissionError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }
}

export async function handleSubmitInquiryRequest(
  req: Request,
  runtimeDeps?: SubmitInquiryRuntimeDeps
): Promise<Response> {
  const requestOrigin = req.headers.get('Origin');
  const isDev = isDevelopmentEdgeEnvironment({ isDevelopment: runtimeDeps?.isDevelopment });
  const corsHeaders = buildCorsHeaders(requestOrigin, runtimeDeps?.allowedOrigin, {
    isDevelopment: isDev,
  });

  if (!hasValidCorsConfig(runtimeDeps?.allowedOrigin, { isDevelopment: isDev })) {
    return jsonResponse(
      { error: 'Server configuration error.', code: 'SERVER_CONFIG_MISSING' },
      500,
      corsHeaders
    );
  }

  if (!isAllowedCorsOrigin(requestOrigin, runtimeDeps?.allowedOrigin, { isDevelopment: isDev })) {
    return jsonResponse(
      { error: 'Origin not allowed.', code: 'ORIGIN_NOT_ALLOWED' },
      403,
      corsHeaders
    );
  }

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse(
      { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' },
      405,
      corsHeaders
    );
  }

  const maxBytes = runtimeDeps?.maxBodyBytes ?? MAX_INQUIRY_REQUEST_BYTES;
  const rateLimitMax = runtimeDeps?.rateLimitMax ?? DEFAULT_INQUIRY_RATE_LIMIT_MAX;
  const rateLimitWindowSeconds =
    runtimeDeps?.rateLimitWindowSeconds ?? DEFAULT_INQUIRY_RATE_LIMIT_WINDOW_SECONDS;

  try {
    const contentType = (req.headers.get('Content-Type') ?? '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return jsonResponse(
        { error: 'Expected application/json request body.', code: 'UNSUPPORTED_CONTENT_TYPE' },
        415,
        corsHeaders
      );
    }

    const rateLimitKey = await deriveRateLimitBucketKey(req, { isDevelopment: isDev });
    if (!rateLimitKey) {
      return jsonResponse(
        {
          error: 'Client network identity could not be verified.',
          code: 'TRUSTED_CLIENT_IP_REQUIRED',
        },
        403,
        corsHeaders
      );
    }

    if (runtimeDeps?.checkInMemoryRateLimit) {
      const memCheck = runtimeDeps.checkInMemoryRateLimit(rateLimitKey);
      if (!memCheck.allowed) {
        const retryAfter = String(memCheck.retryAfterSeconds ?? rateLimitWindowSeconds);
        return jsonResponse(
          {
            error: 'Too many inquiry submissions from this connection. Please wait and retry.',
            code: 'RATE_LIMITED',
          },
          429,
          { ...corsHeaders, 'Retry-After': retryAfter }
        );
      }
    }

    const serviceClient = (
      runtimeDeps?.createServiceClient ??
      (() => createEdgeServiceClient() as unknown as PublicInquiryRpcClient)
    )();

    let rawBody: unknown;
    try {
      rawBody = await readBoundedJsonBody(req, maxBytes);
    } catch (err) {
      if (
        err instanceof InquirySubmissionError &&
        (err.code === 'INVALID_JSON' || err.code === 'INVALID_CONTENT_LENGTH')
      ) {
        await chargeInquiryRateLimit(serviceClient, {
          ipRateLimitKey: rateLimitKey,
          phoneRateLimitKey: null,
          rateLimitMax,
          rateLimitWindowSeconds,
        });
      }
      throw err;
    }

    const result = await submitPublicInquiryWorkflow(
      {
        serviceClient,
        rateLimitKey,
        rateLimitMax,
        rateLimitWindowSeconds,
        idempotencyTtlSeconds:
          runtimeDeps?.idempotencyTtlSeconds ?? DEFAULT_IDEMPOTENCY_TTL_SECONDS,
      },
      rawBody
    );

    return jsonResponse(
      result as unknown as Record<string, unknown>,
      result.deduplicated ? 200 : 201,
      corsHeaders
    );
  } catch (err) {
    if (err instanceof InquirySubmissionError) {
      const extraHeaders =
        err.retryAfterSeconds !== undefined
          ? { ...corsHeaders, 'Retry-After': String(err.retryAfterSeconds) }
          : corsHeaders;
      return jsonResponse({ error: err.message, code: err.code }, err.status, extraHeaders);
    }
    return errorToResponse(err, corsHeaders);
  }
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((req: Request) => handleSubmitInquiryRequest(req));
}
