import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createUnauthorizedError, toRepositoryError } from '../repositories/errors';
import { getSupabaseClient } from './supabaseClient';

export interface AdminAuthResult {
  session: Session;
  isArtistAdmin: boolean;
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
 * Authenticates an existing out-of-band provisioned artist administrator via email + password.
 * No public administrator signup flow exists: unauthorized users are signed out cleanly.
 */
export async function signInArtistAdmin(
  email: string,
  password: string,
  client: SupabaseClient = getSupabaseClient()
): Promise<AdminAuthResult> {
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });

  if (error || !data.session) {
    throw createUnauthorizedError(error?.message || 'Invalid artist credentials.');
  }

  const isAdmin = await checkIsArtistAdmin(client);
  if (!isAdmin) {
    await client.auth.signOut();
    throw createUnauthorizedError(
      'This account does not have active artist_admin authorization in public.admin_users.'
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
