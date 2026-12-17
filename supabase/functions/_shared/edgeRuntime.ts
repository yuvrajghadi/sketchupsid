// ============================================================================
// Sid's Artverse — Shared Deno Edge Runtime Helpers (CORS, Env, Client Setup)
// Hardened in Phase 4.4E against raw 500 error leakage (NEW-02) and unsafe
// production localhost CORS fallbacks (NEW-05).
// ============================================================================

import { createClient } from '@supabase/supabase-js';
import { StorageSecurityError } from './storagePolicy.ts';

declare const Deno:
  | {
      env?: {
        get?: (key: string) => string | undefined;
      };
    }
  | undefined;

export interface CorsRuntimeOptions {
  isDevelopment?: boolean;
  environment?: string;
  supabaseUrl?: string;
}

function readEdgeEnv(key: string): string | undefined {
  if (typeof Deno !== 'undefined' && typeof Deno.env?.get === 'function') {
    return Deno.env.get(key);
  }
  return undefined;
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]';
}

export function isDevelopmentEdgeEnvironment(options?: CorsRuntimeOptions): boolean {
  if (options?.isDevelopment === true) {
    return true;
  }
  if (options?.isDevelopment === false) {
    return false;
  }

  const envName = (
    options?.environment ??
    readEdgeEnv('ENVIRONMENT') ??
    readEdgeEnv('APP_ENV') ??
    readEdgeEnv('DENO_ENV') ??
    ''
  )
    .trim()
    .toLowerCase();

  if (envName === 'development' || envName === 'local') {
    return true;
  }

  const supabaseUrl = (options?.supabaseUrl ?? readEdgeEnv('SUPABASE_URL') ?? '').trim();
  if (supabaseUrl) {
    try {
      const parsed = new URL(supabaseUrl);
      if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

// Explicitly approved local Vite dev loopback origins permitted inside ALLOWED_ORIGIN
// even when hosted Supabase Edge Functions execute in non-development runtime mode.
// Arbitrary HTTP origins and non-5173 localhost ports remain strictly rejected in prod.
const APPROVED_PRODUCTION_DEV_LOOPBACK_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

export function parseAllowedOrigins(
  rawAllowed: string,
  isDevelopment: boolean
): { origins: string[]; invalidEntries: string[] } {
  const trimmed = rawAllowed.trim();
  if (!trimmed) {
    return { origins: [], invalidEntries: [] };
  }

  const origins: string[] = [];
  const invalidEntries: string[] = [];

  for (const part of trimmed.split(',')) {
    const entry = part.trim();
    if (!entry || entry === '*') {
      invalidEntries.push(entry || '(empty)');
      continue;
    }
    try {
      const url = new URL(entry);
      const isApprovedProdLoopback =
        url.protocol === 'http:' && APPROVED_PRODUCTION_DEV_LOOPBACK_ORIGINS.has(url.origin);
      const validProtocol =
        url.protocol === 'https:' ||
        isApprovedProdLoopback ||
        (isDevelopment && url.protocol === 'http:' && isLoopbackHost(url.hostname));

      if (
        !validProtocol ||
        url.origin !== entry ||
        url.username !== '' ||
        url.password !== '' ||
        url.search !== '' ||
        url.hash !== ''
      ) {
        invalidEntries.push(entry);
        continue;
      }

      if (origins.includes(url.origin)) {
        invalidEntries.push(entry);
        continue;
      }

      origins.push(url.origin);
    } catch {
      invalidEntries.push(entry);
    }
  }

  return { origins, invalidEntries };
}

export function hasValidCorsConfig(
  allowedOriginOverride?: string,
  options?: CorsRuntimeOptions
): boolean {
  const isDev = isDevelopmentEdgeEnvironment(options);
  const rawAllowed = (allowedOriginOverride ?? readEdgeEnv('ALLOWED_ORIGIN') ?? '').trim();
  const { origins, invalidEntries } = parseAllowedOrigins(rawAllowed, isDev);

  if (invalidEntries.length > 0) {
    return false;
  }
  if (origins.length > 0) {
    return true;
  }
  return isDev;
}

function resolveEffectiveAllowedOrigins(
  allowedOriginOverride?: string,
  options?: CorsRuntimeOptions
): { isDev: boolean; origins: string[]; invalidEntries: string[] } {
  const isDev = isDevelopmentEdgeEnvironment(options);
  const rawAllowed = (allowedOriginOverride ?? readEdgeEnv('ALLOWED_ORIGIN') ?? '').trim();
  const { origins, invalidEntries } = parseAllowedOrigins(rawAllowed, isDev);
  const effectiveOrigins =
    origins.length > 0
      ? origins
      : isDev
        ? ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173']
        : [];
  return { isDev, origins: effectiveOrigins, invalidEntries };
}

export function isAllowedCorsOrigin(
  requestOrigin: string | null,
  allowedOriginOverride?: string,
  options?: CorsRuntimeOptions
): boolean {
  if (!requestOrigin) {
    // Requests without an Origin header are not browser CORS cross-origin requests.
    return true;
  }
  const { origins, invalidEntries } = resolveEffectiveAllowedOrigins(allowedOriginOverride, options);
  if (invalidEntries.length > 0 || origins.length === 0) {
    return false;
  }
  return origins.includes(requestOrigin);
}

export function buildCorsHeaders(
  requestOrigin: string | null,
  allowedOriginOverride?: string,
  options?: CorsRuntimeOptions
): Record<string, string> {
  const { origins, invalidEntries } = resolveEffectiveAllowedOrigins(allowedOriginOverride, options);

  const baseHeaders: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };

  // Fail closed when ALLOWED_ORIGIN contains malformed entries, is missing outside dev,
  // or when requestOrigin is not explicitly in the trusted allowlist.
  if (invalidEntries.length > 0 || origins.length === 0) {
    return baseHeaders;
  }

  if (requestOrigin && origins.includes(requestOrigin)) {
    return {
      'Access-Control-Allow-Origin': requestOrigin,
      ...baseHeaders,
    };
  }

  return baseHeaders;
}

export const MAX_ADMIN_JSON_REQUEST_BYTES = 32 * 1024;
export const MAX_ADMIN_MULTIPART_REQUEST_BYTES = 26 * 1024 * 1024;

export function assertContentLengthWithinLimit(req: Request, maxBytes: number): void {
  const header = req.headers.get('Content-Length');
  if (header === null) return;
  const trimmed = header.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new StorageSecurityError(
      'INVALID_CONTENT_LENGTH',
      'Invalid Content-Length header.',
      400
    );
  }
  if (Number(trimmed) > maxBytes) {
    throw new StorageSecurityError(
      'PAYLOAD_TOO_LARGE',
      `Request payload exceeds maximum limit of ${maxBytes} bytes.`,
      413
    );
  }
}

export async function readBoundedBytes(
  req: Request,
  maxBytes: number
): Promise<Uint8Array> {
  assertContentLengthWithinLimit(req, maxBytes);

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
            throw new StorageSecurityError(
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
      throw new StorageSecurityError(
        'PAYLOAD_TOO_LARGE',
        `Request payload exceeds maximum limit of ${maxBytes} bytes.`,
        413
      );
    }
    if (buf.byteLength > 0) chunks.push(buf);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function readBoundedMultipartFormData(
  req: Request,
  contentType: string,
  maxBytes: number = MAX_ADMIN_MULTIPART_REQUEST_BYTES
): Promise<FormData> {
  const bodyBytes = await readBoundedBytes(req, maxBytes);
  if (bodyBytes.byteLength === 0) {
    throw new StorageSecurityError('INVALID_MULTIPART', 'Multipart request body is empty.', 400);
  }
  const boundedReq = new Request(req.url, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: bodyBytes.buffer.slice(
      bodyBytes.byteOffset,
      bodyBytes.byteOffset + bodyBytes.byteLength
    ) as ArrayBuffer,
  });
  try {
    return await boundedReq.formData();
  } catch {
    throw new StorageSecurityError('INVALID_MULTIPART', 'Malformed multipart form-data body.', 400);
  }
}

export async function readBoundedJsonObject(
  req: Request,
  maxBytes: number = MAX_ADMIN_JSON_REQUEST_BYTES
): Promise<Record<string, unknown>> {
  const combined = await readBoundedBytes(req, maxBytes);

  if (combined.byteLength === 0) {
    throw new StorageSecurityError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(combined);
  } catch {
    throw new StorageSecurityError('INVALID_JSON', 'Request body must be valid UTF-8 JSON.', 400);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new StorageSecurityError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StorageSecurityError('INVALID_JSON', 'JSON request body must be an object.', 400);
  }
  return raw as Record<string, unknown>;
}

export function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

export function sanitizeErrorForLog(err: unknown): {
  name: string;
  code?: string;
  message: string;
} {
  const name = err instanceof Error && err.name ? err.name : 'UnknownError';
  const rawCode =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : undefined;
  const rawMsg =
    err instanceof Error && typeof err.message === 'string'
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Unexpected internal error';

  const sanitized = rawMsg
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[redacted-db-uri]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted-token]')
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, '[redacted-jwt]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/\+?\d[\d\s()-]{6,}\d/g, '[redacted-phone]')
    .slice(0, 240);

  return {
    name,
    ...(rawCode ? { code: rawCode } : {}),
    message: sanitized,
  };
}

export function errorToResponse(err: unknown, corsHeaders: Record<string, string>): Response {
  if (err instanceof StorageSecurityError) {
    return jsonResponse({ error: err.message, code: err.code }, err.status, corsHeaders);
  }

  const sanitized = sanitizeErrorForLog(err);
  if (typeof console !== 'undefined' && typeof console.error === 'function') {
    console.error('[edge-runtime] unexpected error:', JSON.stringify(sanitized));
  }

  // Never forward raw internal exception messages to public callers on unexpected 500s
  return jsonResponse({ error: 'Unexpected server error.', code: 'UNEXPECTED_ERROR' }, 500, corsHeaders);
}

export function createEdgeSupabaseClients(authorizationHeader: string | null) {
  const url = readEdgeEnv('SUPABASE_URL')?.trim() ?? '';
  const anonKey =
    (readEdgeEnv('SUPABASE_ANON_KEY') ?? readEdgeEnv('SUPABASE_PUBLISHABLE_KEY'))?.trim() ?? '';
  const serviceRoleKey = readEdgeEnv('SUPABASE_SERVICE_ROLE_KEY')?.trim() ?? '';

  if (!url || !anonKey || !serviceRoleKey) {
    throw new StorageSecurityError(
      'SERVER_CONFIG_MISSING',
      'Missing required server Supabase configuration.',
      500
    );
  }

  const userClient = createClient(url, anonKey, {
    global: {
      headers: authorizationHeader ? { Authorization: authorizationHeader } : {},
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const serviceClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const requireAal2 = readEdgeEnv('ADMIN_REQUIRE_AAL2') === 'true';

  return { userClient, serviceClient, requireAal2 };
}

export function createEdgeServiceClient() {
  const url = readEdgeEnv('SUPABASE_URL')?.trim() ?? '';
  const serviceRoleKey = readEdgeEnv('SUPABASE_SERVICE_ROLE_KEY')?.trim() ?? '';

  if (!url || !serviceRoleKey) {
    throw new StorageSecurityError(
      'SERVER_CONFIG_MISSING',
      'Missing required server Supabase service-role configuration.',
      500
    );
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
