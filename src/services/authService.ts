import type { AuthChangeEvent, Session, SupabaseClient } from '@supabase/supabase-js';
import { createUnauthorizedError, createValidationError, toRepositoryError } from '../repositories/errors';
import { getSupabaseClient } from './supabaseClient';

export interface AdminAuthResult {
  session: Session;
  isArtistAdmin: boolean;
}

export type AssuranceLevel = 'aal1' | 'aal2' | null;

export interface MfaAssuranceStatus {
  currentLevel: AssuranceLevel;
  nextLevel: AssuranceLevel;
  currentAuthenticationMethods: string[];
}

export interface MfaFactorSummary {
  id: string;
  friendlyName: string | null;
  factorType: string;
  status: 'verified' | 'unverified';
}

export interface TotpEnrollmentResult {
  factorId: string;
  qrCodeSvg: string;
  secret: string;
  uri: string;
}

export type AdminAuthStatus =
  | { state: 'unauthenticated'; reason?: 'no_session' | 'session_expired' }
  | { state: 'unauthorized'; email: string | null }
  | {
      state: 'mfa_required';
      session: Session;
      email: string | null;
      currentLevel: AssuranceLevel;
      nextLevel: AssuranceLevel;
      requireAal2Policy: boolean;
      verifiedFactors: MfaFactorSummary[];
      unverifiedFactors: MfaFactorSummary[];
    }
  | {
      state: 'authorized';
      session: Session;
      userId: string;
      email: string | null;
      currentLevel: AssuranceLevel;
      isAal2Verified: boolean;
      verifiedFactors: MfaFactorSummary[];
    };

export function isSessionExpired(session: Session | null): boolean {
  if (!session) return true;
  if (typeof session.expires_at === 'number' && Number.isFinite(session.expires_at)) {
    return session.expires_at * 1000 <= Date.now();
  }
  return false;
}

export function getSessionMsUntilExpiry(session: Session | null): number | null {
  if (!session || typeof session.expires_at !== 'number' || !Number.isFinite(session.expires_at)) {
    return null;
  }
  return Math.max(0, session.expires_at * 1000 - Date.now());
}

/**
 * Browser-only UX hint controlling whether `/admin` proactively prompts to enroll TOTP MFA
 * before a factor exists. Authoritative MFA enforcement is ALWAYS controlled server-side by
 * Edge Function env `ADMIN_REQUIRE_AAL2=true` and `public.is_artist_admin_aal2()`.
 */
export function isAdminAal2RequiredByEnv(): boolean {
  const metaEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env ?? {};
  return (metaEnv.VITE_ADMIN_REQUIRE_AAL2 ?? '').trim().toLowerCase() === 'true';
}

/**
 * Verifies administrator status through PostgreSQL SECURITY DEFINER RPC `is_artist_admin()`.
 * Never trusts client-side metadata (`user_metadata`) or email alone.
 */
export async function checkIsArtistAdmin(
  client: SupabaseClient = getSupabaseClient()
): Promise<boolean> {
  const { data, error } = await client.rpc('is_artist_admin');
  if (error) {
    throw toRepositoryError(error, 'Unable to verify artist administrator authorization.');
  }
  return Boolean(data);
}

/**
 * Verifies administrator status + AAL2 MFA assurance via `public.is_artist_admin_aal2()`.
 */
export async function checkIsArtistAdminAal2(
  client: SupabaseClient = getSupabaseClient()
): Promise<boolean> {
  const { data, error } = await client.rpc('is_artist_admin_aal2');
  if (error) {
    throw toRepositoryError(error, 'Unable to verify AAL2 artist administrator assurance.');
  }
  return Boolean(data);
}

export async function getMfaAssuranceLevel(
  client: SupabaseClient = getSupabaseClient()
): Promise<MfaAssuranceStatus> {
  const { data, error } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) {
    throw toRepositoryError(error, 'Unable to inspect multi-factor authentication assurance level.');
  }
  return {
    currentLevel: (data?.currentLevel as AssuranceLevel) ?? null,
    nextLevel: (data?.nextLevel as AssuranceLevel) ?? null,
    currentAuthenticationMethods: (data?.currentAuthenticationMethods ?? []).map((m) =>
      typeof m === 'string' ? m : m.method
    ),
  };
}

export async function listTotpFactors(
  client: SupabaseClient = getSupabaseClient()
): Promise<{ verified: MfaFactorSummary[]; unverified: MfaFactorSummary[] }> {
  const { data, error } = await client.auth.mfa.listFactors();
  if (error) {
    throw toRepositoryError(error, 'Unable to list registered authenticator factors.');
  }

  const allFactors = [...(data?.totp ?? []), ...(data?.all ?? [])];
  const seenIds = new Set<string>();
  const verified: MfaFactorSummary[] = [];
  const unverified: MfaFactorSummary[] = [];

  for (const factor of allFactors) {
    if (!factor || seenIds.has(factor.id)) continue;
    seenIds.add(factor.id);
    if (factor.factor_type !== 'totp') continue;
    const summary: MfaFactorSummary = {
      id: factor.id,
      friendlyName: factor.friendly_name ?? null,
      factorType: factor.factor_type,
      status: factor.status === 'verified' ? 'verified' : 'unverified',
    };
    if (summary.status === 'verified') {
      verified.push(summary);
    } else {
      unverified.push(summary);
    }
  }

  return { verified, unverified };
}

export async function enrollTotpMfa(
  client: SupabaseClient = getSupabaseClient(),
  friendlyName: string = "Sid's Artverse Studio"
): Promise<TotpEnrollmentResult> {
  const { data, error } = await client.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName,
  });

  if (error || !data?.id || !data.totp) {
    throw toRepositoryError(error ?? new Error('Missing TOTP payload'), 'Unable to start TOTP enrollment.');
  }

  return {
    factorId: data.id,
    qrCodeSvg: data.totp.qr_code,
    secret: data.totp.secret,
    uri: data.totp.uri,
  };
}

export async function verifyTotpChallenge(
  factorId: string,
  code: string,
  client: SupabaseClient = getSupabaseClient()
): Promise<void> {
  const cleanedCode = code.replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(cleanedCode)) {
    throw createValidationError('Please enter a valid 6-digit authenticator verification code.');
  }

  const { data: challengeData, error: challengeError } = await client.auth.mfa.challenge({
    factorId,
  });
  if (challengeError || !challengeData?.id) {
    throw toRepositoryError(challengeError ?? new Error('Missing challenge ID'), 'Failed to create MFA challenge.');
  }

  const { error: verifyError } = await client.auth.mfa.verify({
    factorId,
    challengeId: challengeData.id,
    code: cleanedCode,
  });
  if (verifyError) {
    throw createUnauthorizedError('Verification code is invalid or expired. Please try again.');
  }
}

/**
 * Removes an enrolled or abandoned/unverified TOTP factor cleanly so interrupted enrollments
 * do not leave stale unmanaged factors against GoTrue's max_enrolled_factors quota.
 */
export async function unenrollTotpFactor(
  factorId: string,
  client: SupabaseClient = getSupabaseClient()
): Promise<void> {
  if (!factorId.trim()) return;
  const unenroll = client.auth.mfa?.unenroll;
  if (typeof unenroll !== 'function') return;
  const { error } = await unenroll.call(client.auth.mfa, { factorId: factorId.trim() });
  if (error) {
    throw toRepositoryError(error, 'Unable to remove authenticator factor.');
  }
}

export async function evaluateAdminAuthStatus(
  client: SupabaseClient = getSupabaseClient(),
  options?: { requireAal2?: boolean }
): Promise<AdminAuthStatus> {
  const session = await getCurrentAuthSession(client);
  if (!session) {
    return { state: 'unauthenticated', reason: 'no_session' };
  }
  if (isSessionExpired(session)) {
    return { state: 'unauthenticated', reason: 'session_expired' };
  }

  // Cross-check active server user with getUser() when available before checking admin RPC
  if (typeof client.auth.getUser === 'function') {
    const { data: userData, error: userErr } = await client.auth.getUser();
    if (userErr || !userData?.user?.id) {
      return { state: 'unauthenticated', reason: 'session_expired' };
    }
  }

  const isAdmin = await checkIsArtistAdmin(client);
  if (!isAdmin) {
    return {
      state: 'unauthorized',
      email: session.user?.email ?? null,
    };
  }

  const [assurance, factors] = await Promise.all([
    getMfaAssuranceLevel(client),
    listTotpFactors(client),
  ]);

  const requireAal2Policy = options?.requireAal2 ?? isAdminAal2RequiredByEnv();
  const hasEnrolledTotp = factors.verified.length > 0;
  const needsStepUpForEnrolledFactor = assurance.nextLevel === 'aal2' && assurance.currentLevel !== 'aal2';
  const needsStepUpForPolicy = requireAal2Policy && assurance.currentLevel !== 'aal2';

  let isAal2Verified = assurance.currentLevel === 'aal2';
  if (isAal2Verified || requireAal2Policy) {
    isAal2Verified = await checkIsArtistAdminAal2(client);
  }

  if (needsStepUpForEnrolledFactor || needsStepUpForPolicy || (requireAal2Policy && !isAal2Verified)) {
    return {
      state: 'mfa_required',
      session,
      email: session.user?.email ?? null,
      currentLevel: assurance.currentLevel,
      nextLevel: hasEnrolledTotp ? 'aal2' : assurance.nextLevel,
      requireAal2Policy,
      verifiedFactors: factors.verified,
      unverifiedFactors: factors.unverified,
    };
  }

  return {
    state: 'authorized',
    session,
    userId: session.user.id,
    email: session.user?.email ?? null,
    currentLevel: assurance.currentLevel,
    isAal2Verified,
    verifiedFactors: factors.verified,
  };
}

/**
 * Authenticates an existing out-of-band provisioned artist administrator via email + password.
 * No public administrator signup flow exists: unauthorized users are signed out cleanly.
 */
export async function signInArtistAdmin(
  email: string,
  password: string,
  client: SupabaseClient = getSupabaseClient()
): Promise<AdminAuthResult> {
  const trimmedEmail = email.trim();
  if (!trimmedEmail || !password) {
    throw createValidationError('Email and password are required.');
  }

  const { data, error } = await client.auth.signInWithPassword({
    email: trimmedEmail,
    password,
  });

  if (error || !data.session) {
    throw createUnauthorizedError('Invalid artist email or password.');
  }

  const isAdmin = await checkIsArtistAdmin(client);
  if (!isAdmin) {
    await client.auth.signOut();
    throw createUnauthorizedError(
      'Access denied: this account is not an authorized artist administrator.'
    );
  }

  return {
    session: data.session,
    isArtistAdmin: true,
  };
}

export async function getCurrentAuthSession(
  client: SupabaseClient = getSupabaseClient()
): Promise<Session | null> {
  const { data, error } = await client.auth.getSession();
  if (error) {
    throw toRepositoryError(error, 'Failed to read current authentication session.');
  }
  return data.session;
}

export async function signOutAuthSession(
  client: SupabaseClient = getSupabaseClient()
): Promise<void> {
  const { error } = await client.auth.signOut();
  if (error) {
    throw toRepositoryError(error, 'Failed to sign out cleanly.');
  }
}

export function onAdminAuthStateChange(
  callback: (event: AuthChangeEvent, session: Session | null) => void,
  client: SupabaseClient = getSupabaseClient()
): { unsubscribe: () => void } {
  const { data } = client.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });
  return {
    unsubscribe: () => data.subscription.unsubscribe(),
  };
}
