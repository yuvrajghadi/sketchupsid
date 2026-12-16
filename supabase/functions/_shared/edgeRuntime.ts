// ============================================================================
// Sid's Artverse — Shared Deno Edge Runtime Helpers (CORS, Env, Client Setup)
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

function readEdgeEnv(key: string): string | undefined {
  if (typeof Deno !== 'undefined' && typeof Deno.env?.get === 'function') {
    return Deno.env.get(key);
  }
  return undefined;
}

export function buildCorsHeaders(
  requestOrigin: string | null,
  allowedOriginOverride?: string
): Record<string, string> {
  const rawAllowed = (allowedOriginOverride ?? readEdgeEnv('ALLOWED_ORIGIN') ?? '').trim();
  const allowedList = rawAllowed
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  const origin =
    requestOrigin && allowedList.includes(requestOrigin)
      ? requestOrigin
      : allowedList[0] || 'http://localhost:5173';

  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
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

export function errorToResponse(err: unknown, corsHeaders: Record<string, string>): Response {
  if (err instanceof StorageSecurityError) {
    return jsonResponse({ error: err.message, code: err.code }, err.status, corsHeaders);
  }
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  return jsonResponse({ error: message, code: 'UNEXPECTED_ERROR' }, 500, corsHeaders);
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
