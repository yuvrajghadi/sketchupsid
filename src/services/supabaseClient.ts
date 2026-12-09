import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createUnexpectedError, createValidationError } from '../repositories/errors';

export interface SupabaseEnvInput {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

export interface SupabaseConfigStatus {
  configured: boolean;
  missingVariables: Array<'VITE_SUPABASE_URL' | 'VITE_SUPABASE_PUBLISHABLE_KEY'>;
  invalidReason: string | null;
}

function readEnv(override?: SupabaseEnvInput): { url: string; publishableKey: string } {
  const metaEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env ?? {};
  const url = (override?.VITE_SUPABASE_URL ?? metaEnv.VITE_SUPABASE_URL ?? '').trim();
  const publishableKey = (
    override?.VITE_SUPABASE_PUBLISHABLE_KEY ??
    metaEnv.VITE_SUPABASE_PUBLISHABLE_KEY ??
    ''
  ).trim();
  return { url, publishableKey };
}

function isPlaceholderValue(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    lower.includes('your-staging-project-ref') ||
    lower.includes('your_staging_publishable_key') ||
    lower === 'placeholder'
  );
}

function isValidSupabaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

function isForbiddenServerSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith('sb_secret_') || lower.includes('service_role');
}

/**
 * Validates Vite public Supabase configuration without ever printing secret values.
 */
export function getSupabaseConfigStatus(override?: SupabaseEnvInput): SupabaseConfigStatus {
  const { url, publishableKey } = readEnv(override);
  const missingVariables: Array<'VITE_SUPABASE_URL' | 'VITE_SUPABASE_PUBLISHABLE_KEY'> = [];

  if (!url) missingVariables.push('VITE_SUPABASE_URL');
  if (!publishableKey) missingVariables.push('VITE_SUPABASE_PUBLISHABLE_KEY');

  if (missingVariables.length > 0) {
    return {
      configured: false,
      missingVariables,
      invalidReason: `Missing Supabase environment variables: ${missingVariables.join(', ')}.`,
    };
  }

  if (isPlaceholderValue(url) || isPlaceholderValue(publishableKey)) {
    return {
      configured: false,
      missingVariables: [],
      invalidReason: 'Supabase environment variables still contain .env.example placeholder values.',
    };
  }

  if (!isValidSupabaseUrl(url)) {
    return {
      configured: false,
      missingVariables: [],
      invalidReason: 'VITE_SUPABASE_URL must be a valid https:// (or local dev http://localhost) URL.',
    };
  }

  if (isForbiddenServerSecretKey(publishableKey)) {
    return {
      configured: false,
      missingVariables: [],
      invalidReason:
        'Privileged secret/service_role keys must NEVER be exposed in VITE_SUPABASE_PUBLISHABLE_KEY.',
    };
  }

  return {
    configured: true,
    missingVariables: [],
    invalidReason: null,
  };
}

let cachedClient: SupabaseClient | null = null;
let cachedEnvSignature = '';

/**
 * Returns a typed Supabase browser client backed exclusively by the public publishable key.
 * Throws a safe RepositoryError when staging/dev credentials are missing or invalid.
 */
export function getSupabaseClient(override?: SupabaseEnvInput): SupabaseClient {
  const status = getSupabaseConfigStatus(override);
  if (!status.configured) {
    if (status.invalidReason?.includes('service_role')) {
      throw createValidationError(status.invalidReason);
    }
    throw createUnexpectedError(
      status.invalidReason ??
        'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to .env.local.'
    );
  }

  const { url, publishableKey } = readEnv(override);
  const signature = `${url}::${publishableKey.slice(0, 12)}`;
  if (!override && cachedClient && cachedEnvSignature === signature) {
    return cachedClient;
  }

  const client = createClient(url, publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });

  if (!override) {
    cachedClient = client;
    cachedEnvSignature = signature;
  }

  return client;
}

export function resetSupabaseClientCache(): void {
  cachedClient = null;
  cachedEnvSignature = '';
}
