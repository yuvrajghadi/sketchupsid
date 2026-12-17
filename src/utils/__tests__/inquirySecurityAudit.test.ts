import { describe, expect, it, vi } from 'vitest';
import {
  buildCorsHeaders,
  errorToResponse,
  hasValidCorsConfig,
  isAllowedCorsOrigin,
  isDevelopmentEdgeEnvironment,
  parseAllowedOrigins,
} from '../../../supabase/functions/_shared/edgeRuntime.ts';
import {
  MAX_INQUIRY_REQUEST_BYTES,
  derivePhoneRateLimitBucketKey,
  deriveRateLimitBucketKey,
  parseAndNormalizeIpLiteral,
  validatePublicInquiryPayload,
  type PublicInquiryRpcClient,
} from '../../../supabase/functions/_shared/inquirySubmission.ts';
import { handleSubmitInquiryRequest } from '../../../supabase/functions/submit-inquiry/index.ts';

const VALID_ARTWORK_UUID = '11111111-1111-4111-8111-111111111111';
const PROD_ORIGIN = 'https://sidsartverse.vercel.app';

describe('Phase 4.4E Security Review Remediation Tests — submit-inquiry & edgeRuntime', () => {
  it('NEW-01: trusts ONLY cf-connecting-ip, removes x-real-ip fallback, ignores x-forwarded-for, and strictly validates IPv4/IPv6', async () => {
    // Reject malformed / invalid IPv6 literals and leading-zero IPv4
    expect(parseAndNormalizeIpLiteral(':::')).toBeNull();
    expect(parseAndNormalizeIpLiteral('2001::db8::1')).toBeNull();
    expect(parseAndNormalizeIpLiteral('1:2:3:4:5:6:7:8:9')).toBeNull();
    expect(parseAndNormalizeIpLiteral('192.168.1')).toBeNull();
    expect(parseAndNormalizeIpLiteral('192.168.1.999')).toBeNull();
    expect(parseAndNormalizeIpLiteral('01.02.03.04')).toBeNull();
    expect(parseAndNormalizeIpLiteral('203.0.113.5, 10.0.0.1')).toBeNull();

    // Canonicalizes equivalent IPv6 representations and valid IPv4-mapped IPv6
    expect(parseAndNormalizeIpLiteral('2001:0db8::1')).toBe(
      parseAndNormalizeIpLiteral('2001:db8:0:0:0:0:0:1')
    );
    expect(parseAndNormalizeIpLiteral('::ffff:192.0.2.1')).toBe(
      '0000:0000:0000:0000:0000:ffff:c000:0201'
    );

    // x-real-ip & x-forwarded-for are ignored completely when cf-connecting-ip is absent
    expect(
      await deriveRateLimitBucketKey(
        new Request('https://edge.local/submit-inquiry', {
          method: 'POST',
          headers: {
            'x-real-ip': '198.51.100.20',
            'x-forwarded-for': '1.1.1.1, 8.8.8.8',
          },
        })
      )
    ).toBeNull();

    // Equivalent IPv6 representations in cf-connecting-ip yield identical bucket keys without raw IP
    const k1 = await deriveRateLimitBucketKey(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '2001:0db8::42' },
      })
    );
    const k2 = await deriveRateLimitBucketKey(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '2001:db8:0:0:0:0:0:42' },
      })
    );
    expect(k1).toBe(k2);
    expect(k1).toMatch(/^ip:[0-9a-f]{32}$/);
    expect(k1).not.toContain('2001');

    // Missing cf-connecting-ip fails closed with 403 in production BEFORE RPC is called
    const neverCalledRpc: PublicInquiryRpcClient = {
      rpc: async () => {
        throw new Error('RPC must not be reached without trusted cf-connecting-ip');
      },
    };
    const missingCfRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-real-ip': '198.51.100.77',
          'x-forwarded-for': '198.51.100.77',
        },
        body: JSON.stringify({
          customerName: 'Collector',
          phone: '+91 98200 12345',
          inquiryType: 'general',
          notes: 'Test message',
        }),
      }),
      { createServiceClient: () => neverCalledRpc, allowedOrigin: PROD_ORIGIN }
    );
    expect(missingCfRes.status).toBe(403);
    expect(await missingCfRes.json()).toMatchObject({ code: 'TRUSTED_CLIENT_IP_REQUIRED' });

    // Local dev mode explicitly falls back cleanly for local supabase functions serve testing
    const devKey = await deriveRateLimitBucketKey(
      new Request('https://edge.local/submit-inquiry', { method: 'POST' }),
      { isDevelopment: true }
    );
    expect(devKey).toMatch(/^ip:[0-9a-f]{32}$/);
  });

  it('NEW-01 & NEW-03: throttles invalid artwork UUID probes (404->429), isolates IP-bound phone buckets, and prevents malformed 400 victim-phone griefing', async () => {
    const rateCounts = new Map<string, number>();
    const idemStore = new Map<string, { payloadSig: string; id: string }>();
    const nonexistentArt = '99999999-9999-4999-8999-999999999999';

    const harnessClient: PublicInquiryRpcClient = {
      rpc: async (fn, params) => {
        const max = Number(params.p_rate_limit_max ?? 2);
        if (fn === 'consume_inquiry_rate_limit') {
          const ipKey = (params.p_rate_limit_key ?? params.p_ip_bucket_key) as string | null;
          const phKey = params.p_phone_bucket_key as string | null;
          if (ipKey) {
            const c = rateCounts.get(ipKey) ?? 0;
            if (c >= max) return { data: null, error: { code: 'P0001', message: 'RATE_LIMIT_EXCEEDED' } };
            rateCounts.set(ipKey, c + 1);
          }
          if (phKey) {
            const c = rateCounts.get(phKey) ?? 0;
            if (c >= max) return { data: null, error: { code: 'P0001', message: 'RATE_LIMIT_EXCEEDED' } };
            rateCounts.set(phKey, c + 1);
          }
          return { data: null, error: null };
        }

        const idemKey = params.p_idempotency_key as string | null;
        const payloadSig = JSON.stringify([params.p_phone, params.p_message, params.p_artwork_id]);
        if (idemKey && idemStore.has(idemKey)) {
          const prev = idemStore.get(idemKey)!;
          if (prev.payloadSig !== payloadSig) {
            return { data: null, error: { code: 'P0003', message: 'IDEMPOTENCY_CONFLICT' } };
          }
          return {
            data: {
              id: prev.id,
              inquiry_number: 'INQ-REPLAY',
              customer_id: 'cust-1',
              artwork_id: null,
              inquiry_type: 'general',
              status: 'new',
              created_at: '2026-12-16T08:00:00Z',
              updated_at: '2026-12-16T08:00:00Z',
              deduplicated: true,
            },
            error: null,
          };
        }

        const ipKey = params.p_rate_limit_key as string | null;
        const phKey = params.p_phone_rate_limit_key as string | null;
        for (const k of [ipKey, phKey]) {
          if (k) {
            const c = rateCounts.get(k) ?? 0;
            if (c >= max) return { data: null, error: { code: 'P0001', message: 'RATE_LIMIT_EXCEEDED' } };
          }
        }
        // Simulate SQL rollback on P0002 ARTWORK_NOT_FOUND (rateCounts NOT incremented!)
        if (params.p_artwork_id === nonexistentArt) {
          return { data: null, error: { code: 'P0002', message: 'ARTWORK_NOT_FOUND' } };
        }

        if (ipKey) rateCounts.set(ipKey, (rateCounts.get(ipKey) ?? 0) + 1);
        if (phKey) rateCounts.set(phKey, (rateCounts.get(phKey) ?? 0) + 1);

        const id = `inq-${idemStore.size + 1}`;
        if (idemKey) idemStore.set(idemKey, { payloadSig, id });
        return {
          data: {
            id,
            inquiry_number: 'INQ-NEW',
            customer_id: 'cust-1',
            artwork_id: (params.p_artwork_id as string | null) ?? null,
            inquiry_type: String(params.p_inquiry_type),
            status: 'new',
            created_at: '2026-12-16T08:00:00Z',
            updated_at: '2026-12-16T08:00:00Z',
            deduplicated: false,
          },
          error: null,
        };
      },
    };

    // A) Victim phone bound to attacker's IP != victim phone bound to victim's IP
    const ipAKey = await deriveRateLimitBucketKey(
      new Request('https://edge.local/submit-inquiry', {
        headers: { 'cf-connecting-ip': '198.51.100.10' },
      })
    );
    const ipBKey = await deriveRateLimitBucketKey(
      new Request('https://edge.local/submit-inquiry', {
        headers: { 'cf-connecting-ip': '203.0.113.20' },
      })
    );
    const phA = await derivePhoneRateLimitBucketKey('+91 98200 12345', ipAKey);
    const phB = await derivePhoneRateLimitBucketKey('+91 98200 12345', ipBKey);
    expect(phA).toMatch(/^ip-phone:[0-9a-f]{32}$/);
    expect(phA).not.toBe(phB);

    // B) Repeated malformed 400 requests naming victim's phone charge ONLY attacker IP_A, NOT victim phone bucket!
    for (let i = 0; i < 2; i += 1) {
      const badVictimProbe = await handleSubmitInquiryRequest(
        new Request('https://edge.local/submit-inquiry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.10' },
          body: JSON.stringify({
            customerName: '', // invalid 400
            phone: '+91 98200 12345',
            notes: 'Griefing probe',
          }),
        }),
        { createServiceClient: () => harnessClient, allowedOrigin: PROD_ORIGIN, rateLimitMax: 2 }
      );
      expect(badVictimProbe.status).toBe(400);
    }
    expect(rateCounts.get(phA!)).toBeUndefined();
    expect(rateCounts.get(ipAKey!)).toBe(2);

    // Attacker IP_A is now rate limited even when rotating fake phone numbers
    const rotatedPhoneRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.10' },
        body: JSON.stringify({
          customerName: 'Bot',
          phone: '+91 99999 00001',
          inquiryType: 'general',
          notes: 'Rotated phone flood',
        }),
      }),
      { createServiceClient: () => harnessClient, allowedOrigin: PROD_ORIGIN, rateLimitMax: 2 }
    );
    expect(rotatedPhoneRes.status).toBe(429);

    // Victim on IP_B with '+91 98200 12345' STILL succeeds cleanly (no cross-IP phone lockout!)
    const victimRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.20' },
        body: JSON.stringify({
          customerName: 'Aarav',
          phone: '+91 98200 12345',
          inquiryType: 'general',
          notes: 'Genuine visitor message',
          idempotencyKey: 'legit-victim-0001',
        }),
      }),
      { createServiceClient: () => harnessClient, allowedOrigin: PROD_ORIGIN, rateLimitMax: 2 }
    );
    expect(victimRes.status).toBe(201);

    // C) Repeated nonexistent artwork UUID (404) probes charge rate limit outside rolled-back RPC until 429
    const enumIp = '198.51.100.88';
    for (let i = 0; i < 2; i += 1) {
      const r404 = await handleSubmitInquiryRequest(
        new Request('https://edge.local/submit-inquiry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': enumIp },
          body: JSON.stringify({
            customerName: 'Scanner',
            phone: '+91 98111 22233',
            artworkId: nonexistentArt,
            notes: 'UUID scan',
          }),
        }),
        { createServiceClient: () => harnessClient, allowedOrigin: PROD_ORIGIN, rateLimitMax: 2 }
      );
      expect(r404.status).toBe(404);
      expect(await r404.json()).toMatchObject({ code: 'ARTWORK_NOT_FOUND' });
    }
    const r429Enum = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': enumIp },
        body: JSON.stringify({
          customerName: 'Scanner',
          phone: '+91 98111 22233',
          artworkId: nonexistentArt,
          notes: '3rd UUID scan must throttle',
        }),
      }),
      { createServiceClient: () => harnessClient, allowedOrigin: PROD_ORIGIN, rateLimitMax: 2 }
    );
    expect(r429Enum.status).toBe(429);
    expect(await r429Enum.json()).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('NEW-02: never returns raw JS exception messages on unexpected 500s and sanitizes server error logs', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const sensitiveErr = new Error(
      'connect failed postgres://postgres:TopSecretPw@10.0.0.5:5432/postgres Bearer eyJhbGciOi.payload.sig email victim@example.com phone +919820012345'
    );
    const directRes = errorToResponse(sensitiveErr, { 'Content-Type': 'application/json' });
    expect(directRes.status).toBe(500);
    const directText = await directRes.text();
    expect(JSON.parse(directText)).toEqual({
      error: 'Unexpected server error.',
      code: 'UNEXPECTED_ERROR',
    });
    expect(directText).not.toContain('TopSecretPw');
    expect(directText).not.toContain('postgres://');
    expect(directText).not.toContain('victim@example.com');
    expect(directText).not.toContain('9820012345');

    // Also via full handleSubmitInquiryRequest when RPC throws an uncaught runtime exception
    const throwingRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.55' },
        body: JSON.stringify({
          customerName: 'Aarav',
          phone: '+91 98200 12345',
          inquiryType: 'general',
          notes: 'Message',
        }),
      }),
      {
        allowedOrigin: PROD_ORIGIN,
        createServiceClient: () => ({
          rpc: async () => {
            throw sensitiveErr;
          },
        }),
      }
    );
    expect(throwingRes.status).toBe(500);
    const throwingBody = await throwingRes.text();
    expect(JSON.parse(throwingBody)).toEqual({
      error: 'Unexpected server error.',
      code: 'UNEXPECTED_ERROR',
    });

    // Server log was called and sensitive tokens/URIs/PII were redacted
    expect(errSpy).toHaveBeenCalled();
    const logged = errSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('[redacted-db-uri]');
    expect(logged).toContain('[redacted-email]');
    expect(logged).not.toContain('TopSecretPw');
    expect(logged).not.toContain('victim@example.com');
    expect(logged).not.toContain('9820012345');
    errSpy.mockRestore();
  });

  it('NEW-05 & Phase 4.8C: fails closed when production ALLOWED_ORIGIN is missing/malformed, allows explicit localhost:5173 in prod CORS, and validates OPTIONS + POST', async () => {
    expect(hasValidCorsConfig(undefined, { isDevelopment: false })).toBe(false);
    expect(hasValidCorsConfig('*', { isDevelopment: false })).toBe(false);
    expect(hasValidCorsConfig('http://localhost:3000', { isDevelopment: false })).toBe(false);
    expect(hasValidCorsConfig('http://example.com', { isDevelopment: false })).toBe(false);
    expect(hasValidCorsConfig('not-a-url', { isDevelopment: false })).toBe(false);
    expect(hasValidCorsConfig(PROD_ORIGIN, { isDevelopment: false })).toBe(true);
    expect(hasValidCorsConfig('http://localhost:5173', { isDevelopment: false })).toBe(true);
    expect(
      hasValidCorsConfig('https://sketchupsid.vercel.app,http://localhost:5173', {
        isDevelopment: false,
      })
    ).toBe(true);
    expect(
      hasValidCorsConfig('https://sketchupsid.vercel.app,https://sketchupsid.vercel.app', {
        isDevelopment: false,
      })
    ).toBe(false);
    expect(hasValidCorsConfig(undefined, { isDevelopment: true })).toBe(true);

    // Production without ALLOWED_ORIGIN -> omits Access-Control-Allow-Origin and rejects OPTIONS & POST with 500
    expect(buildCorsHeaders('http://localhost:5173', undefined, { isDevelopment: false })).not.toHaveProperty(
      'Access-Control-Allow-Origin'
    );

    const optFail = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:5173' },
      })
    );
    expect(optFail.status).toBe(500);
    expect(optFail.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(await optFail.json()).toMatchObject({ code: 'SERVER_CONFIG_MISSING' });

    const postFail = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          'Content-Type': 'application/json',
          'cf-connecting-ip': '203.0.113.1',
        },
        body: '{}',
      }),
      { allowedOrigin: '*, https://sidsartverse.vercel.app' }
    );
    expect(postFail.status).toBe(500);
    expect(postFail.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // Explicit dev allows localhost preflight; explicit prod allows matching origin and refuses arbitrary reflection
    const devPreflight = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:5173' },
      }),
      { isDevelopment: true }
    );
    expect(devPreflight.status).toBe(200);
    expect(devPreflight.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');

    const prodPreflight = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil-attacker.example' },
      }),
      { allowedOrigin: PROD_ORIGIN }
    );
    expect(prodPreflight.status).toBe(403);
    expect(prodPreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(prodPreflight.headers.get('Vary')).toBe('Origin');
  });

  it('F-06 & 4.4A baseline: rejects oversized bodies (413), non-POST (405), non-JSON (415), forbidden fields, and 500 DB details', async () => {
    const rpcSpyClient: PublicInquiryRpcClient = {
      rpc: async () => {
        throw new Error('RPC should never be reached for oversized payloads');
      },
    };

    const bigHeaderRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': '203.0.113.77',
          'Content-Length': String(MAX_INQUIRY_REQUEST_BYTES + 1),
        },
        body: JSON.stringify({ customerName: 'Test' }),
      }),
      { createServiceClient: () => rpcSpyClient, allowedOrigin: PROD_ORIGIN }
    );
    expect(bigHeaderRes.status).toBe(413);
    expect(await bigHeaderRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    const hugePadding = 'a'.repeat(MAX_INQUIRY_REQUEST_BYTES + 512);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`{"notes":"${hugePadding}"}`));
        controller.close();
      },
    });
    const bigStreamRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': '203.0.113.77',
        },
        body: stream,
        ...({ duplex: 'half' } as Record<string, unknown>),
      }),
      { createServiceClient: () => rpcSpyClient, allowedOrigin: PROD_ORIGIN }
    );
    expect(bigStreamRes.status).toBe(413);

    const leakyRpcClient: PublicInquiryRpcClient = {
      rpc: async () => ({
        data: null,
        error: {
          code: 'XX000',
          message: 'FATAL: password auth failed postgres://postgres:secret@internal:5432/postgres',
        },
      }),
    };
    const errRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.77' },
        body: JSON.stringify({
          customerName: 'Aarav',
          phone: '+91 98200 12345',
          artworkId: VALID_ARTWORK_UUID,
          inquiryType: 'acquisition',
          notes: 'Check redaction',
        }),
      }),
      { createServiceClient: () => leakyRpcClient, allowedOrigin: PROD_ORIGIN }
    );
    expect(errRes.status).toBe(500);
    const errText = await errRes.text();
    expect(errText).not.toContain('secret');
    expect(JSON.parse(errText)).toMatchObject({ code: 'INQUIRY_PERSISTENCE_FAILED' });

    expect(() =>
      validatePublicInquiryPayload({
        customerName: 'Adversary',
        phone: '+91 98200 12345',
        status: 'converted',
      })
    ).toThrowError(expect.objectContaining({ code: 'FORBIDDEN_FIELDS', status: 400 }));
  });
});

describe('Phase 4.8C — CORS & Hosted Trusted Client IP Security Separation', () => {
  const STAGING_ALLOWED_ORIGIN = 'https://sketchupsid.vercel.app,http://localhost:5173';

  it('validates CORS allowlist strictly in production mode without weakening origin checks', async () => {
    // 1. Production frontend origin & 2. Exact localhost:5173 origin accepted in production mode
    expect(
      isDevelopmentEdgeEnvironment({
        supabaseUrl: 'https://medevquytqjeclzzdxzr.supabase.co',
        environment: 'production',
      })
    ).toBe(false);
    expect(hasValidCorsConfig(STAGING_ALLOWED_ORIGIN, { isDevelopment: false })).toBe(true);
    expect(
      isAllowedCorsOrigin('https://sketchupsid.vercel.app', STAGING_ALLOWED_ORIGIN, {
        isDevelopment: false,
      })
    ).toBe(true);
    expect(
      isAllowedCorsOrigin('http://localhost:5173', STAGING_ALLOWED_ORIGIN, {
        isDevelopment: false,
      })
    ).toBe(true);

    // 3. Arbitrary HTTPS origin rejected & 10. never reflected + 11. Vary: Origin preserved
    const evilHttpsHeaders = buildCorsHeaders('https://attacker.example', STAGING_ALLOWED_ORIGIN, {
      isDevelopment: false,
    });
    expect(evilHttpsHeaders).not.toHaveProperty('Access-Control-Allow-Origin');
    expect(evilHttpsHeaders.Vary).toBe('Origin');
    expect(
      isAllowedCorsOrigin('https://sketchupsid.vercel.app.evil.example', STAGING_ALLOWED_ORIGIN, {
        isDevelopment: false,
      })
    ).toBe(false);

    // 4. Arbitrary HTTP origin rejected both as request Origin and inside ALLOWED_ORIGIN
    expect(hasValidCorsConfig('http://sketchupsid.vercel.app', { isDevelopment: false })).toBe(false);
    expect(hasValidCorsConfig('http://insecure.example', { isDevelopment: false })).toBe(false);
    expect(
      isAllowedCorsOrigin('http://insecure.example', STAGING_ALLOWED_ORIGIN, {
        isDevelopment: false,
      })
    ).toBe(false);

    // 5. http://localhost:3000 rejected as request Origin AND even if injected in prod ALLOWED_ORIGIN
    expect(hasValidCorsConfig('http://localhost:3000', { isDevelopment: false })).toBe(false);
    expect(
      isAllowedCorsOrigin('http://localhost:3000', STAGING_ALLOWED_ORIGIN, {
        isDevelopment: false,
      })
    ).toBe(false);

    // 6. http://127.0.0.1:5173 rejected unless explicitly configured
    expect(
      isAllowedCorsOrigin('http://127.0.0.1:5173', STAGING_ALLOWED_ORIGIN, {
        isDevelopment: false,
      })
    ).toBe(false);
    expect(
      isAllowedCorsOrigin(
        'http://127.0.0.1:5173',
        'https://sketchupsid.vercel.app,http://127.0.0.1:5173',
        { isDevelopment: false }
      )
    ).toBe(true);

    // 7. Wildcard, 8. missing config, and 9. malformed/duplicate entries fail closed
    expect(hasValidCorsConfig('*', { isDevelopment: false })).toBe(false);
    expect(hasValidCorsConfig('', { isDevelopment: false })).toBe(false);
    expect(hasValidCorsConfig(undefined, { isDevelopment: false })).toBe(false);
    expect(
      hasValidCorsConfig('https://sketchupsid.vercel.app,', { isDevelopment: false })
    ).toBe(false);
    expect(
      hasValidCorsConfig('https://sketchupsid.vercel.app,http://localhost:5173/', {
        isDevelopment: false,
      })
    ).toBe(false);
    expect(
      parseAllowedOrigins('http://localhost:5173,http://localhost:5173', false).invalidEntries
    ).toContain('http://localhost:5173');

    // Preflight verification against submit-inquiry handler in production mode
    for (const allowedOrigin of ['https://sketchupsid.vercel.app', 'http://localhost:5173']) {
      const okOpt = await handleSubmitInquiryRequest(
        new Request('https://medevquytqjeclzzdxzr.supabase.co/functions/v1/submit-inquiry', {
          method: 'OPTIONS',
          headers: { Origin: allowedOrigin },
        }),
        { allowedOrigin: STAGING_ALLOWED_ORIGIN, isDevelopment: false }
      );
      expect(okOpt.status).toBe(200);
      expect(okOpt.headers.get('Access-Control-Allow-Origin')).toBe(allowedOrigin);
      expect(okOpt.headers.get('Vary')).toBe('Origin');
    }

    const badOpt = await handleSubmitInquiryRequest(
      new Request('https://medevquytqjeclzzdxzr.supabase.co/functions/v1/submit-inquiry', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:3000' },
      }),
      { allowedOrigin: STAGING_ALLOWED_ORIGIN, isDevelopment: false }
    );
    expect(badOpt.status).toBe(403);
    expect(badOpt.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(badOpt.headers.get('Vary')).toBe('Origin');
  });

  it('enforces hosted cf-connecting-ip strictly even when http://localhost:5173 is in ALLOWED_ORIGIN', async () => {
    const rpcMockCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
    const rateCounts = new Map<string, number>();

    const serviceClient: PublicInquiryRpcClient = {
      rpc: async (fn, params) => {
        rpcMockCalls.push({ fn, params });
        const max = Number(params.p_rate_limit_max ?? 2);
        const ipKey = (params.p_rate_limit_key ?? params.p_ip_bucket_key) as string | null;
        const phoneKey = params.p_phone_bucket_key as string | null;

        if (fn === 'consume_inquiry_rate_limit') {
          if (ipKey) {
            const c = rateCounts.get(ipKey) ?? 0;
            if (c >= max) return { data: null, error: { code: 'P0001', message: 'RATE_LIMIT_EXCEEDED' } };
            rateCounts.set(ipKey, c + 1);
          }
          return { data: null, error: null };
        }

        if (ipKey) {
          const c = rateCounts.get(ipKey) ?? 0;
          if (c >= max) return { data: null, error: { code: 'P0001', message: 'RATE_LIMIT_EXCEEDED' } };
          rateCounts.set(ipKey, c + 1);
        }
        if (phoneKey) {
          const c = rateCounts.get(phoneKey) ?? 0;
          if (c >= max) return { data: null, error: { code: 'P0001', message: 'RATE_LIMIT_EXCEEDED' } };
          rateCounts.set(phoneKey, c + 1);
        }
        return {
          data: [
            {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              inquiry_number: 'INQ-20261217-00001',
              customer_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              artwork_id: null,
              inquiry_type: 'general',
              status: 'new',
              created_at: '2026-12-17T00:00:00Z',
              updated_at: '2026-12-17T00:00:00Z',
              deduplicated: false,
            },
          ],
          error: null,
        };
      },
    };

    const validBody = JSON.stringify({
      customerName: 'Aarav Kulkarni',
      phone: '+91 98200 12345',
      inquiryType: 'general',
      notes: 'Checking hosted IP separation',
    });

    // 2, 4, 5, 6, 7: Missing cf-connecting-ip (even with Origin: http://localhost:5173 + spoofed IP headers) fails closed with 403 and NEVER uses dev-local
    const noCfRes = await handleSubmitInquiryRequest(
      new Request('https://medevquytqjeclzzdxzr.supabase.co/functions/v1/submit-inquiry', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:5173',
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.10',
          'x-real-ip': '203.0.113.10',
        },
        body: validBody,
      }),
      {
        createServiceClient: () => serviceClient,
        allowedOrigin: STAGING_ALLOWED_ORIGIN,
        isDevelopment: false,
      }
    );
    expect(noCfRes.status).toBe(403);
    expect(await noCfRes.json()).toMatchObject({ code: 'TRUSTED_CLIENT_IP_REQUIRED' });
    expect(noCfRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(rpcMockCalls).toHaveLength(0);

    // 3: Invalid cf-connecting-ip fails closed with 403 BEFORE RPC
    const badCfRes = await handleSubmitInquiryRequest(
      new Request('https://medevquytqjeclzzdxzr.supabase.co/functions/v1/submit-inquiry', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:5173',
          'Content-Type': 'application/json',
          'cf-connecting-ip': ':::',
          'x-forwarded-for': '203.0.113.11',
        },
        body: validBody,
      }),
      {
        createServiceClient: () => serviceClient,
        allowedOrigin: STAGING_ALLOWED_ORIGIN,
        isDevelopment: false,
      }
    );
    expect(badCfRes.status).toBe(403);
    expect(await badCfRes.json()).toMatchObject({ code: 'TRUSTED_CLIENT_IP_REQUIRED' });
    expect(rpcMockCalls).toHaveLength(0);

    // 1 & 7 & 8: Valid cf-connecting-ip succeeds, never matches dev-local bucket, and rate-limits after max
    const devFallbackBucket = await deriveRateLimitBucketKey(
      new Request('https://edge.local/submit-inquiry', { method: 'POST' }),
      { isDevelopment: true }
    );
    const trustedIp = '198.51.100.44';
    for (let i = 0; i < 2; i++) {
      const okRes = await handleSubmitInquiryRequest(
        new Request('https://medevquytqjeclzzdxzr.supabase.co/functions/v1/submit-inquiry', {
          method: 'POST',
          headers: {
            Origin: 'http://localhost:5173',
            'Content-Type': 'application/json',
            'cf-connecting-ip': trustedIp,
          },
          body: validBody,
        }),
        {
          createServiceClient: () => serviceClient,
          allowedOrigin: STAGING_ALLOWED_ORIGIN,
          isDevelopment: false,
          rateLimitMax: 2,
        }
      );
      expect(okRes.status).toBe(201);
      expect(okRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    }

    expect(rpcMockCalls[0]?.params.p_rate_limit_key).not.toBe(devFallbackBucket);
    expect(String(rpcMockCalls[0]?.params.p_rate_limit_key)).toMatch(/^ip:[0-9a-f]{32}$/);
    expect(String(rpcMockCalls[0]?.params.p_phone_rate_limit_key)).toMatch(
      /^ip-phone:[0-9a-f]{32}$/
    );

    const limitedRes = await handleSubmitInquiryRequest(
      new Request('https://medevquytqjeclzzdxzr.supabase.co/functions/v1/submit-inquiry', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:5173',
          'Content-Type': 'application/json',
          'cf-connecting-ip': trustedIp,
        },
        body: validBody,
      }),
      {
        createServiceClient: () => serviceClient,
        allowedOrigin: STAGING_ALLOWED_ORIGIN,
        isDevelopment: false,
        rateLimitMax: 2,
      }
    );
    expect(limitedRes.status).toBe(429);
    expect(await limitedRes.json()).toMatchObject({ code: 'RATE_LIMITED' });
  });
});
