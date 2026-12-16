import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { SupabaseClient } from '@supabase/supabase-js';
import { KeyRound, Lock, LogOut, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { RepositoryProvider } from '../../repositories/interfaces';
import { getRepositoryProvider } from '../../repositories/provider';
import {
  enrollTotpMfa,
  evaluateAdminAuthStatus,
  getSessionMsUntilExpiry,
  onAdminAuthStateChange,
  signInArtistAdmin,
  signOutAuthSession,
  unenrollTotpFactor,
  verifyTotpChallenge,
  type AdminAuthStatus,
  type TotpEnrollmentResult,
} from '../../services/authService';
import { getSupabaseClient, getSupabaseConfigStatus } from '../../services/supabaseClient';
import { AdminPage, type AdminSessionContext } from '../../pages/AdminPage';

export interface AdminAuthGateProps {
  providerOverride?: RepositoryProvider;
  supabaseClientOverride?: SupabaseClient;
  requireAal2Override?: boolean;
}

type GateState =
  | { status: 'loading' }
  | { status: 'local_demo' }
  | { status: 'config_error'; message: string }
  | { status: 'auth_error'; message: string }
  | { status: 'ready'; auth: AdminAuthStatus };

function getReadableError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    return err.message;
  }
  return fallback;
}

export function AdminAuthGate({
  providerOverride,
  supabaseClientOverride,
  requireAal2Override,
}: AdminAuthGateProps = {}) {
  const [gate, setGate] = useState<GateState>({ status: 'loading' });

  // Login form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // MFA challenge & enrollment state
  const [mfaCode, setMfaCode] = useState('');
  const [selectedFactorId, setSelectedFactorId] = useState<string>('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [enrollment, setEnrollment] = useState<TotpEnrollmentResult | null>(null);
  const [showOptionalMfaModal, setShowOptionalMfaModal] = useState(false);

  const authCheckSeqRef = useRef(0);
  const signInInFlightRef = useRef(false);

  const resolveClient = useCallback((): SupabaseClient => {
    return supabaseClientOverride ?? getSupabaseClient();
  }, [supabaseClientOverride]);

  const refreshAuthStatus = useCallback(
    async (opts?: { silent?: boolean }) => {
      let provider: RepositoryProvider;
      try {
        provider = providerOverride ?? getRepositoryProvider();
      } catch (err) {
        setGate({
          status: 'config_error',
          message: getReadableError(err, 'Invalid repository provider configuration.'),
        });
        return;
      }

      if (provider.kind === 'local') {
        setGate({ status: 'local_demo' });
        return;
      }

      if (!supabaseClientOverride) {
        const cfg = getSupabaseConfigStatus();
        if (!cfg.configured) {
          setGate({
            status: 'config_error',
            message: cfg.invalidReason ?? 'Supabase environment configuration is incomplete.',
          });
          return;
        }
      }

      const checkId = ++authCheckSeqRef.current;

      if (!opts?.silent) {
        setGate({ status: 'loading' });
      }

      try {
        const client = resolveClient();
        const auth = await evaluateAdminAuthStatus(client, {
          requireAal2: requireAal2Override,
        });
        if (checkId !== authCheckSeqRef.current) return;
        setGate({ status: 'ready', auth });
      } catch (err) {
        if (checkId !== authCheckSeqRef.current) return;
        setGate({
          status: 'auth_error',
          message: getReadableError(err, 'Unable to verify studio administrator authentication.'),
        });
      }
    },
    [providerOverride, requireAal2Override, resolveClient, supabaseClientOverride]
  );

  useEffect(() => {
    let active = true;
    void refreshAuthStatus();

    let subscription: { unsubscribe: () => void } | null = null;
    try {
      const provider = providerOverride ?? getRepositoryProvider();
      if (provider.kind !== 'local') {
        const cfgReady = Boolean(supabaseClientOverride) || getSupabaseConfigStatus().configured;
        if (cfgReady) {
          const client = resolveClient();
          subscription = onAdminAuthStateChange((event, session) => {
            if (!active) return;
            // Ignore transient SIGNED_IN/SIGNED_OUT events emitted mid-flight by signInArtistAdmin until checkIsArtistAdmin settles
            if (signInInFlightRef.current) return;

            if (event === 'SIGNED_OUT' || !session) {
              authCheckSeqRef.current += 1;
              setEnrollment(null);
              setMfaCode('');
              setSelectedFactorId('');
              setShowOptionalMfaModal(false);
              setGate((prev) => {
                const wasAuthed =
                  prev.status === 'ready' &&
                  (prev.auth.state === 'authorized' || prev.auth.state === 'mfa_required');
                return {
                  status: 'ready',
                  auth: {
                    state: 'unauthenticated',
                    reason: wasAuthed && !session ? 'session_expired' : 'no_session',
                  },
                };
              });
              return;
            }
            void refreshAuthStatus({ silent: true });
          }, client);
        }
      }
    } catch {
      // Errors surface via refreshAuthStatus
    }

    return () => {
      active = false;
      authCheckSeqRef.current += 1;
      subscription?.unsubscribe();
    };
  }, [providerOverride, refreshAuthStatus, resolveClient, supabaseClientOverride]);

  // Proactive idle session-expiration lock using session.expires_at
  useEffect(() => {
    if (gate.status !== 'ready') return;
    if (gate.auth.state !== 'authorized' && gate.auth.state !== 'mfa_required') return;
    const msUntilExpiry = getSessionMsUntilExpiry(gate.auth.session);
    if (msUntilExpiry === null) return;

    const timerDelay = Math.min(msUntilExpiry, 2_147_483_647);
    const timer = window.setTimeout(() => {
      authCheckSeqRef.current += 1;
      setEnrollment(null);
      setMfaCode('');
      setShowOptionalMfaModal(false);
      setGate({
        status: 'ready',
        auth: { state: 'unauthenticated', reason: 'session_expired' },
      });
    }, timerDelay);

    return () => window.clearTimeout(timer);
  }, [gate]);

  // Keep selectedFactorId valid whenever verifiedFactors updates
  useEffect(() => {
    if (gate.status === 'ready' && gate.auth.state === 'mfa_required') {
      const verified = gate.auth.verifiedFactors;
      if (verified.length > 0 && !verified.some((f) => f.id === selectedFactorId)) {
        setSelectedFactorId(verified[0].id);
      } else if (verified.length === 0 && selectedFactorId !== '') {
        setSelectedFactorId('');
      }
    }
  }, [gate, selectedFactorId]);

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true);
    setLoginError(null);
    signInInFlightRef.current = true;
    try {
      const client = resolveClient();
      await signInArtistAdmin(email, password, client);
      setPassword('');
      signInInFlightRef.current = false;
      await refreshAuthStatus();
    } catch (err) {
      signInInFlightRef.current = false;
      setLoginError(getReadableError(err, 'Sign-in failed. Verify your artist credentials.'));
    } finally {
      signInInFlightRef.current = false;
      setLoginBusy(false);
    }
  };

  const handleSignOut = async () => {
    try {
      const client = resolveClient();
      authCheckSeqRef.current += 1;
      await signOutAuthSession(client);
      setEnrollment(null);
      setMfaCode('');
      setSelectedFactorId('');
      setShowOptionalMfaModal(false);
      setGate({ status: 'ready', auth: { state: 'unauthenticated', reason: 'no_session' } });
    } catch (err) {
      setLoginError(getReadableError(err, 'Failed to sign out cleanly.'));
    }
  };

  const handleDiscardUnverifiedFactor = async (factorId: string) => {
    if (mfaBusy) return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const client = resolveClient();
      await unenrollTotpFactor(factorId, client);
      if (enrollment?.factorId === factorId) {
        setEnrollment(null);
      }
      await refreshAuthStatus();
    } catch (err) {
      setMfaError(getReadableError(err, 'Unable to remove pending authenticator setup.'));
    } finally {
      setMfaBusy(false);
    }
  };

  const handleCloseOptionalMfaModal = async () => {
    setShowOptionalMfaModal(false);
    setMfaCode('');
    setMfaError(null);
    if (enrollment?.factorId) {
      const pendingId = enrollment.factorId;
      setEnrollment(null);
      try {
        await unenrollTotpFactor(pendingId, resolveClient());
      } catch {
        // Non-blocking cleanup if factor already verified or unavailable
      }
    }
  };

  const handleStartMfaEnrollment = async () => {
    if (mfaBusy) return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const client = resolveClient();
      const result = await enrollTotpMfa(client);
      setEnrollment(result);
    } catch (err) {
      setMfaError(getReadableError(err, 'Unable to initialize TOTP authenticator enrollment.'));
    } finally {
      setMfaBusy(false);
    }
  };

  const handleVerifyMfa = async (e: FormEvent, factorId: string) => {
    e.preventDefault();
    if (mfaBusy) return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const client = resolveClient();
      await verifyTotpChallenge(factorId, mfaCode, client);
      setMfaCode('');
      setEnrollment(null);
      setShowOptionalMfaModal(false);
      await refreshAuthStatus();
    } catch (err) {
      setMfaError(getReadableError(err, 'Invalid authenticator verification code.'));
    } finally {
      setMfaBusy(false);
    }
  };

  if (gate.status === 'local_demo') {
    return <AdminPage />;
  }

  if (gate.status === 'loading') {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center">
        <div className="border border-[#171717]/15 bg-white p-8">
          <Lock className="mx-auto h-6 w-6 animate-pulse text-[#244FDC]" />
          <p className="font-mono mt-4 text-xs tracking-[0.15em] text-[#171717]/70 uppercase">
            Verifying Artist Studio Session…
          </p>
        </div>
      </div>
    );
  }

  if (gate.status === 'config_error' || gate.status === 'auth_error') {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <div className="border border-[#B94E35]/40 bg-white p-8" role="alert">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#B94E35]" />
            <div>
              <h1 className="font-serif text-xl text-[#171717]">
                {gate.status === 'config_error'
                  ? 'Studio Backend Configuration Error'
                  : 'Unable to Verify Administrator Access'}
              </h1>
              <p className="mt-2 text-sm text-[#171717]/75">{gate.message}</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void refreshAuthStatus()}
                  className="inline-flex items-center gap-2 border border-[#171717] bg-[#171717] px-4 py-2 font-mono text-xs tracking-[0.12em] text-[#F4EBDD] uppercase"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Check
                </button>
                <Link
                  to="/"
                  className="border border-[#171717]/20 px-4 py-2 font-mono text-xs tracking-[0.12em] text-[#171717] uppercase"
                >
                  Return to Gallery
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const { auth } = gate;

  if (auth.state === 'unauthenticated') {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="border border-[#171717]/15 bg-white p-8">
          <div className="flex items-center gap-2 text-[#B94E35]">
            <Lock className="h-4 w-4" />
            <span className="font-mono text-[10px] tracking-[0.2em] uppercase">
              Protected Artist Studio
            </span>
          </div>
          <h1 className="font-serif mt-2 text-2xl text-[#171717]">Artist Administrator Sign In</h1>
          <p className="mt-2 text-xs leading-relaxed text-[#171717]/70">
            Access is restricted to provisioned studio administrator accounts. Public registration is disabled.
          </p>

          {auth.reason === 'session_expired' && (
            <div
              className="mt-4 border border-[#E9C943] bg-[#F4EBDD]/60 px-3 py-2 text-xs text-[#171717]"
              role="status"
            >
              Your studio session ended or expired. Please sign in again.
            </div>
          )}

          {loginError && (
            <div
              className="mt-4 border border-[#B94E35]/40 bg-[#B94E35]/10 px-3 py-2 text-xs text-[#B94E35]"
              role="alert"
            >
              {loginError}
            </div>
          )}

          <form onSubmit={(e) => void handleSignIn(e)} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="admin-email"
                className="font-mono block text-[11px] tracking-[0.14em] text-[#171717]/80 uppercase"
              >
                Studio Email
              </label>
              <input
                id="admin-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5 w-full border border-[#171717]/25 bg-[#F4EBDD]/25 px-3 py-2.5 text-sm text-[#171717] focus:border-[#244FDC] focus:outline-none"
                placeholder="artist@studio.example"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password"
                className="font-mono block text-[11px] tracking-[0.14em] text-[#171717]/80 uppercase"
              >
                Password
              </label>
              <input
                id="admin-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full border border-[#171717]/25 bg-[#F4EBDD]/25 px-3 py-2.5 text-sm text-[#171717] focus:border-[#244FDC] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full border border-[#171717] bg-[#171717] px-4 py-3 font-mono text-xs font-medium tracking-[0.15em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#244FDC] hover:border-[#244FDC] disabled:opacity-50"
            >
              {loginBusy ? 'Authenticating…' : 'Sign In to Studio'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (auth.state === 'unauthorized') {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="border border-[#B94E35]/40 bg-white p-8" role="alert">
          <div className="flex items-center gap-2 text-[#B94E35]">
            <ShieldAlert className="h-5 w-5" />
            <span className="font-mono text-[10px] tracking-[0.2em] uppercase">
              403 · Unauthorized
            </span>
          </div>
          <h1 className="font-serif mt-2 text-2xl text-[#171717]">Artist Authorization Required</h1>
          <p className="mt-2 text-sm text-[#171717]/75">
            {auth.email
              ? `Signed in as ${auth.email}, which is not listed as an active artist administrator.`
              : 'This account does not have active artist administrator privileges.'}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-2 border border-[#171717] bg-[#171717] px-4 py-2 font-mono text-xs tracking-[0.12em] text-[#F4EBDD] uppercase"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
            <Link
              to="/"
              className="border border-[#171717]/20 px-4 py-2 font-mono text-xs tracking-[0.12em] text-[#171717] uppercase"
            >
              Return to Gallery
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (auth.state === 'mfa_required') {
    const resolvedVerifiedId =
      selectedFactorId && auth.verifiedFactors.some((f) => f.id === selectedFactorId)
        ? selectedFactorId
        : (auth.verifiedFactors[0]?.id ?? '');
    const activeFactorId = enrollment?.factorId ?? (resolvedVerifiedId || null);

    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="border border-[#171717]/15 bg-white p-8">
          <div className="flex items-center gap-2 text-[#244FDC]">
            <KeyRound className="h-4 w-4" />
            <span className="font-mono text-[10px] tracking-[0.2em] uppercase">
              Multi-Factor Assurance (AAL2)
            </span>
          </div>
          <h1 className="font-serif mt-2 text-2xl text-[#171717]">
            {auth.verifiedFactors.length > 0
              ? 'Verify Authenticator Code'
              : 'Enroll Two-Factor Authentication'}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-[#171717]/70">
            {auth.verifiedFactors.length > 0
              ? `Enter the 6-digit TOTP code from your authenticator app${auth.email ? ` for ${auth.email}` : ''}.`
              : 'AAL2 policy is enabled for this studio. Scan the QR code with an authenticator app to complete enrollment.'}
          </p>

          {mfaError && (
            <div
              className="mt-4 border border-[#B94E35]/40 bg-[#B94E35]/10 px-3 py-2 text-xs text-[#B94E35]"
              role="alert"
            >
              {mfaError}
            </div>
          )}

          {auth.verifiedFactors.length === 0 && auth.unverifiedFactors.length > 0 && !enrollment && (
            <div className="mt-4 border border-[#E9C943] bg-[#F4EBDD]/50 p-3 text-xs text-[#171717]">
              <p>An incomplete authenticator setup was previously started.</p>
              <button
                type="button"
                disabled={mfaBusy}
                onClick={() => void handleDiscardUnverifiedFactor(auth.unverifiedFactors[0].id)}
                className="mt-2 font-mono text-[11px] text-[#B94E35] uppercase underline"
              >
                Discard Pending Setup &amp; Start Fresh
              </button>
            </div>
          )}

          {auth.verifiedFactors.length === 0 && !enrollment && (
            <button
              type="button"
              disabled={mfaBusy}
              onClick={() => void handleStartMfaEnrollment()}
              className="mt-6 w-full border border-[#171717] bg-[#171717] px-4 py-2.5 font-mono text-xs tracking-[0.14em] text-[#F4EBDD] uppercase disabled:opacity-50"
            >
              {mfaBusy ? 'Preparing QR Code…' : 'Set Up Authenticator App'}
            </button>
          )}

          {enrollment && (
            <div className="mt-4 space-y-3 border border-[#171717]/15 bg-[#F4EBDD]/30 p-4">
              {enrollment.qrCodeSvg.startsWith('data:image/') && (
                <img
                  src={enrollment.qrCodeSvg}
                  alt="TOTP authenticator setup QR code"
                  className="mx-auto h-40 w-40 bg-white p-2"
                />
              )}
              <div>
                <p className="font-mono text-[10px] tracking-[0.12em] text-[#171717]/65 uppercase">
                  Manual Setup Key
                </p>
                <p className="mt-1 break-all font-mono text-xs text-[#171717]">
                  {enrollment.secret}
                </p>
              </div>
              <button
                type="button"
                disabled={mfaBusy}
                onClick={() => void handleDiscardUnverifiedFactor(enrollment.factorId)}
                className="font-mono text-[11px] text-[#B94E35] uppercase underline"
              >
                Cancel Enrollment
              </button>
            </div>
          )}

          {activeFactorId && (
            <form onSubmit={(e) => void handleVerifyMfa(e, activeFactorId)} className="mt-5 space-y-4">
              {auth.verifiedFactors.length > 1 && !enrollment && (
                <div>
                  <label
                    htmlFor="mfa-factor-select"
                    className="font-mono block text-[11px] tracking-[0.14em] text-[#171717]/80 uppercase"
                  >
                    Authenticator Device
                  </label>
                  <select
                    id="mfa-factor-select"
                    value={resolvedVerifiedId}
                    onChange={(e) => setSelectedFactorId(e.target.value)}
                    className="mt-1.5 w-full border border-[#171717]/25 bg-[#F4EBDD]/25 px-3 py-2 text-sm text-[#171717] focus:border-[#244FDC] focus:outline-none"
                  >
                    {auth.verifiedFactors.map((factor, index) => (
                      <option key={factor.id} value={factor.id}>
                        {factor.friendlyName || `Authenticator ${index + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label
                  htmlFor="mfa-code"
                  className="font-mono block text-[11px] tracking-[0.14em] text-[#171717]/80 uppercase"
                >
                  6-Digit Verification Code
                </label>
                <input
                  id="mfa-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  className="mt-1.5 w-full border border-[#171717]/25 bg-[#F4EBDD]/25 px-3 py-2.5 font-mono text-base tracking-[0.3em] text-[#171717] focus:border-[#244FDC] focus:outline-none"
                  placeholder="000000"
                />
              </div>

              <button
                type="submit"
                disabled={mfaBusy}
                className="w-full border border-[#171717] bg-[#171717] px-4 py-2.5 font-mono text-xs tracking-[0.15em] text-[#F4EBDD] uppercase disabled:opacity-50"
              >
                {mfaBusy ? 'Verifying…' : 'Verify & Unlock Studio'}
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="mt-4 w-full border border-[#171717]/20 px-4 py-2 font-mono text-xs tracking-[0.12em] text-[#171717]/75 uppercase hover:text-[#171717]"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const sessionContext: AdminSessionContext = {
    providerKind: 'supabase',
    email: auth.email,
    isAal2Verified: auth.isAal2Verified,
    hasTotpEnrolled: auth.verifiedFactors.length > 0,
    onSignOut: () => void handleSignOut(),
    onOpenMfaSetup: () => {
      setShowOptionalMfaModal(true);
      setMfaError(null);
      if (!enrollment) {
        void handleStartMfaEnrollment();
      }
    },
  };

  return (
    <>
      <AdminPage sessionContext={sessionContext} />
      {showOptionalMfaModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Enroll Two-Factor Authentication"
        >
          <div className="w-full max-w-md border border-[#171717]/20 bg-white p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#244FDC]">
                <ShieldCheck className="h-4 w-4" />
                <span className="font-mono text-[10px] tracking-[0.18em] uppercase">
                  Studio Account Security
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleCloseOptionalMfaModal()}
                className="font-mono text-xs text-[#171717]/60 hover:text-[#171717]"
              >
                Cancel
              </button>
            </div>

            <h2 className="font-serif mt-2 text-xl text-[#171717]">Enroll Authenticator App (TOTP)</h2>
            {mfaError && (
              <p className="mt-3 text-xs text-[#B94E35]" role="alert">
                {mfaError}
              </p>
            )}

            {enrollment ? (
              <form onSubmit={(e) => void handleVerifyMfa(e, enrollment.factorId)} className="mt-4 space-y-4">
                {enrollment.qrCodeSvg.startsWith('data:image/') && (
                  <img
                    src={enrollment.qrCodeSvg}
                    alt="TOTP authenticator setup QR code"
                    className="mx-auto h-36 w-36 bg-[#F4EBDD]/30 p-2"
                  />
                )}
                <p className="break-all font-mono text-xs text-[#171717]/80">
                  Key: {enrollment.secret}
                </p>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  className="w-full border border-[#171717]/25 px-3 py-2 font-mono text-sm tracking-[0.25em]"
                />
                <button
                  type="submit"
                  disabled={mfaBusy}
                  className="w-full border border-[#171717] bg-[#171717] px-4 py-2 font-mono text-xs tracking-[0.12em] text-[#F4EBDD] uppercase disabled:opacity-50"
                >
                  {mfaBusy ? 'Confirming…' : 'Confirm 2FA Enrollment'}
                </button>
              </form>
            ) : (
              <p className="mt-4 font-mono text-xs text-[#171717]/60">Generating setup QR…</p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
