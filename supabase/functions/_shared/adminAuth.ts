// ============================================================================
// Sid's Artverse — Edge Function Artist Admin Authentication & Authorization
// Verifies JWT, public.admin_users row, public.is_artist_admin(), and optional
// public.is_artist_admin_aal2() before any service_role operation runs.
// ============================================================================

import { StorageSecurityError } from './storagePolicy.ts';

export interface AuthUserSummary {
  id: string;
  email?: string | null;
  aal?: string | null;
}

export interface CallerAuthClient {
  auth: {
    getUser: () => Promise<{ data: { user: AuthUserSummary | null }; error: { message?: string } | null }>;
  };
  rpc: (
    fn: 'is_artist_admin' | 'is_artist_admin_aal2'
  ) => Promise<{ data: boolean | null; error: { message?: string } | null }>;
}

export interface AdminTableReaderClient {
  from: (table: 'admin_users') => {
    select: (columns: string) => {
      eq: (col: string, val: string) => {
        maybeSingle: () => Promise<{
          data: { id: string; role: string; is_active: boolean } | null;
          error: { message?: string } | null;
        }>;
      };
    };
  };
}

export interface VerifiedAdminContext {
  userId: string;
  email: string | null;
  role: 'artist_admin';
  aal: string | null;
}

export function extractBearerToken(authHeader: string | null | undefined): string {
  if (!authHeader) {
    throw new StorageSecurityError('MISSING_AUTH_HEADER', 'Authorization Bearer token is required.', 401);
  }
  const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
  if (!match || !match[1]) {
    throw new StorageSecurityError('INVALID_AUTH_HEADER', 'Malformed Authorization Bearer header.', 401);
  }
  return match[1];
}

/**
 * Verifies the caller against Supabase Auth JWT + PostgreSQL is_artist_admin()
 * + public.admin_users record (never user_metadata). Optionally enforces AAL2.
 */
export async function verifyArtistAdminRequest(params: {
  authorizationHeader: string | null | undefined;
  userClient: CallerAuthClient;
  serviceClient: AdminTableReaderClient;
  requireAal2?: boolean;
}): Promise<VerifiedAdminContext> {
  // Ensure Bearer token is present before touching auth client
  extractBearerToken(params.authorizationHeader);

  const { data: userData, error: userError } = await params.userClient.auth.getUser();
  if (userError || !userData?.user?.id) {
    throw new StorageSecurityError(
      'INVALID_JWT',
      userError?.message || 'Invalid or expired authentication token.',
      401
    );
  }

  const user = userData.user;

  // Check PostgreSQL SECURITY DEFINER authorization RPC first
  const { data: isAdminRpc, error: rpcError } = await params.userClient.rpc('is_artist_admin');
  if (rpcError) {
    throw new StorageSecurityError(
      'AUTHORIZATION_CHECK_FAILED',
      'Unable to verify administrator privileges.',
      403
    );
  }
  if (isAdminRpc !== true) {
    throw new StorageSecurityError(
      'FORBIDDEN_NON_ADMIN',
      'Caller is not an authorized artist administrator.',
      403
    );
  }

  // Independent service_role cross-check against public.admin_users
  const { data: adminRow, error: adminErr } = await params.serviceClient
    .from('admin_users')
    .select('id, role, is_active')
    .eq('id', user.id)
    .maybeSingle();

  if (adminErr || !adminRow || !adminRow.is_active || adminRow.role !== 'artist_admin') {
    throw new StorageSecurityError(
      'ADMIN_RECORD_INACTIVE',
      'Active artist_admin record not found in public.admin_users.',
      403
    );
  }

  if (params.requireAal2) {
    const { data: isAal2, error: aal2Error } = await params.userClient.rpc('is_artist_admin_aal2');
    if (aal2Error || isAal2 !== true || user.aal !== 'aal2') {
      throw new StorageSecurityError(
        'MFA_AAL2_REQUIRED',
        'Multi-factor authentication (AAL2) is required for this administrator operation.',
        403
      );
    }
  }

  return {
    userId: user.id,
    email: user.email ?? null,
    role: 'artist_admin',
    aal: user.aal ?? null,
  };
}
