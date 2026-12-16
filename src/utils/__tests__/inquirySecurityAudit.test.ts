import { describe, expect, it } from 'vitest';
import {
  MAX_INQUIRY_REQUEST_BYTES,
  derivePhoneRateLimitBucketKey,
  deriveRateLimitBucketKey,
  validatePublicInquiryPayload,
  type PublicInquiryRpcClient,
} from '../../../supabase/functions/_shared/inquirySubmission.ts';
import { handleSubmitInquiryRequest } from '../../../supabase/functions/submit-inquiry/index.ts';

const VALID_ARTWORK_UUID = '11111111-1111-4111-8111-111111111111';

describe('Phase 4.4C Security Remediation Tests — submit-inquiry Edge Function', () => {
  it('F-01: ignores client-spoofable x-forwarded-for proxy chains, handles missing IP safely, and derives hashed IP + phone buckets', async () => {
    // Missing IP headers and arbitrary x-forwarded-for chains must NOT produce spoofable IP keys
    const missingIp = await deriveRateLimitBucketKey(
      new Request('https://edge.local/submit-inquiry', { method: 'POST' })
    );
    expect(missingIp).toBeNull();

    const spoofedXff = await deriveRateLimitBucketKey(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'x-forwarded-for': '1.1.1.1, 8.8.8.8, 203.0.113.99' },
      })
    );
    expect(spoofedXff).toBeNull();

    // Cloudflare-overwritten cf-connecting-ip takes precedence over any spoofed x-forwarded-for
    const bucketA = await deriveRateLimitBucketKey(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: {
          'cf-connecting-ip': '198.51.100.42',
          'x-forwarded-for': '10.0.0.1, 172.16.0.2',
        },
      })
    );
    const bucketB = await deriveRateLimitBucketKey(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: {
          'cf-connecting-ip': '198.51.100.42',
          'x-forwarded-for': '9.9.9.9, 4.4.4.4',
        },
      })
    );
    expect(bucketA).toBe(bucketB);
    expect(bucketA).toMatch(/^ip:[0-9a-f]{32}$/);
    expect(bucketA).not.toContain('198.51.100.42');

    // Phone bucket normalizes formatting and stores only SHA-256 prefix
    const p1 = await derivePhoneRateLimitBucketKey('+91 98200 12345');
    const p2 = await derivePhoneRateLimitBucketKey('919820012345');
    expect(p1).toBe(p2);
    expect(p1).toMatch(/^phone:[0-9a-f]{32}$/);
    expect(p1).not.toContain('9820012345');
  });

  it('F-01 & F-02: enforces secondary phone rate limit on missing/rotating IP, returns 409 IDEMPOTENCY_CONFLICT, and charges invalid probes', async () => {
    const rateCounts = new Map<string, number>();
    const idemStore = new Map<string, { payloadSig: string; id: string }>();

    const harnessClient: PublicInquiryRpcClient = {
      rpc: async (fn, params) => {
        const max = Number(params.p_rate_limit_max ?? 2);
        if (fn === 'consume_inquiry_rate_limit') {
          const ipKey = params.p_ip_bucket_key as string | null;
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
              created_at: '2026-12-15T18:00:00Z',
              updated_at: '2026-12-15T18:00:00Z',
              deduplicated: true,
            },
            error: null,
          };
        }

        for (const k of [params.p_rate_limit_key as string | null, params.p_phone_rate_limit_key as string | null]) {
          if (k) {
            const c = rateCounts.get(k) ?? 0;
            if (c >= max) return { data: null, error: { code: 'P0001', message: 'RATE_LIMIT_EXCEEDED' } };
            rateCounts.set(k, c + 1);
          }
        }

        const id = `inq-${idemStore.size + 1}`;
        if (idemKey) idemStore.set(idemKey, { payloadSig, id });
        return {
          data: {
            id,
            inquiry_number: 'INQ-NEW',
            customer_id: 'cust-1',
            artwork_id: null,
            inquiry_type: 'general',
            status: 'new',
            created_at: '2026-12-15T18:00:00Z',
            updated_at: '2026-12-15T18:00:00Z',
            deduplicated: false,
          },
          error: null,
        };
      },
    };

    // Valid request with spoofed x-forwarded-for and NO cf-connecting-ip (p_rate_limit_key = null)
    const r1 = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
        body: JSON.stringify({
          customerName: 'Aarav',
          phone: '+91 98200 12345',
          inquiryType: 'general',
          notes: 'Original inquiry message',
          idempotencyKey: 'idem-bind-0001',
        }),
      }),
      { createServiceClient: () => harnessClient, rateLimitMax: 2 }
    );
    expect(r1.status).toBe(201);

    // Same idempotency key + DIFFERENT message with rotated x-forwarded-for -> 409 IDEMPOTENCY_CONFLICT (and counts toward limit!)
    const conflict = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '9.9.9.9' },
        body: JSON.stringify({
          customerName: 'Aarav',
          phone: '+91 98200 12345',
          inquiryType: 'general',
          notes: 'Tampered different message',
          idempotencyKey: 'idem-bind-0001',
        }),
      }),
      { createServiceClient: () => harnessClient, rateLimitMax: 2 }
    );
    expect(conflict.status).toBe(409);
    const conflictBody = await conflict.text();
    expect(JSON.parse(conflictBody)).toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(conflictBody).not.toContain('9820012345');

    // Next attempt (same phone, missing/rotated x-forwarded-for) hits secondary phone rate limit -> 429!
    const throttled = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '7.7.7.7' },
        body: JSON.stringify({
          customerName: 'Aarav',
          phone: '+91 98200 12345',
          inquiryType: 'general',
          notes: '3rd inquiry attempt',
          idempotencyKey: 'idem-bind-0002',
        }),
      }),
      { createServiceClient: () => harnessClient, rateLimitMax: 2 }
    );
    expect(throttled.status).toBe(429);
    expect(await throttled.json()).toMatchObject({ code: 'RATE_LIMITED' });

    // Invalid probes with trusted IP also charge IP bucket until 429
    for (let i = 0; i < 2; i += 1) {
      const badRes = await handleSubmitInquiryRequest(
        new Request('https://edge.local/submit-inquiry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.88' },
          body: '{broken-json',
        }),
        { createServiceClient: () => harnessClient, rateLimitMax: 2 }
      );
      expect(badRes.status).toBe(400);
    }
    const thirdBadRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.88' },
        body: '{broken-json',
      }),
      { createServiceClient: () => harnessClient, rateLimitMax: 2 }
    );
    expect(thirdBadRes.status).toBe(429);
  });

  it('F-06: rejects Content-Length > 32 KiB early, missing/inaccurate Content-Length oversized streaming bodies (413), and invalid Content-Length (400)', async () => {
    const rpcSpyClient: PublicInquiryRpcClient = {
      rpc: async () => {
        throw new Error('RPC should never be reached for oversized payloads');
      },
    };

    // 1. Oversized Content-Length header rejected immediately
    const bigHeaderRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(MAX_INQUIRY_REQUEST_BYTES + 1),
        },
        body: JSON.stringify({ customerName: 'Test' }),
      }),
      { createServiceClient: () => rpcSpyClient }
    );
    expect(bigHeaderRes.status).toBe(413);
    expect(await bigHeaderRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    // 2. Missing Content-Length + streaming body exceeding 32 KiB -> 413
    const hugePadding = 'a'.repeat(MAX_INQUIRY_REQUEST_BYTES + 512);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`{"notes":"${hugePadding}"}`));
        controller.close();
      },
    });
    const streamReq = new Request('https://edge.local/submit-inquiry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: stream,
      // Node Request requires duplex when passing ReadableStream
      ...({ duplex: 'half' } as Record<string, unknown>),
    });
    const bigStreamRes = await handleSubmitInquiryRequest(streamReq, {
      createServiceClient: () => rpcSpyClient,
    });
    expect(bigStreamRes.status).toBe(413);
    expect(await bigStreamRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    // 3. Invalid non-numeric Content-Length -> 400
    const badClRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': '-5' },
        body: '{}',
      }),
      { createServiceClient: () => rpcSpyClient }
    );
    expect(badClRes.status).toBe(400);
    expect(await badClRes.json()).toMatchObject({ code: 'INVALID_CONTENT_LENGTH' });
  });

  it('rejects non-POST (405), non-JSON (415), arrays (400), untrusted CORS, forbidden fields, and redacts DB secrets in 500 errors', async () => {
    const methodRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'DELETE',
        headers: { Origin: 'https://evil-attacker.example' },
      }),
      { allowedOrigin: 'https://sidsartverse.vercel.app' }
    );
    expect(methodRes.status).toBe(405);
    expect(methodRes.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://sidsartverse.vercel.app'
    );
    expect(methodRes.headers.get('Cache-Control')).toBe('no-store');

    const ctRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'customerName=Attacker',
      })
    );
    expect(ctRes.status).toBe(415);

    const arrayJsonRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([{ customerName: 'ArrayPayload' }]),
      }),
      { createServiceClient: () => ({ rpc: async () => ({ data: null, error: null }) }) }
    );
    expect(arrayJsonRes.status).toBe(400);
    expect(await arrayJsonRes.json()).toMatchObject({ code: 'INVALID_JSON' });

    for (const field of [
      'status',
      'internalNotes',
      'internal_notes',
      'assignedTo',
      'assigned_to',
      'convertedOrderId',
      'converted_order_id',
      'customerId',
      'customer_id',
      'inquiryNumber',
      'inquiry_number',
    ]) {
      expect(() =>
        validatePublicInquiryPayload({
          customerName: 'Adversary',
          phone: '+91 98200 12345',
          [field]: 'injected-value',
        })
      ).toThrowError(expect.objectContaining({ code: 'FORBIDDEN_FIELDS', status: 400 }));
    }

    const leakyRpcClient: PublicInquiryRpcClient = {
      rpc: async () => ({
        data: null,
        error: {
          code: 'XX000',
          message:
            'FATAL: password authentication failed for postgres://postgres:supersecret@db.internal:5432/postgres phone +919820012345',
        },
      }),
    };

    const errRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Aarav',
          phone: '+91 98200 12345',
          artworkId: VALID_ARTWORK_UUID,
          inquiryType: 'acquisition',
          notes: "Check'; DROP TABLE public.customer_inquiries;--",
        }),
      }),
      { createServiceClient: () => leakyRpcClient }
    );

    expect(errRes.status).toBe(500);
    const bodyText = await errRes.text();
    expect(bodyText).not.toContain('supersecret');
    expect(bodyText).not.toContain('postgres://');
    expect(bodyText).not.toContain('9820012345');
    expect(JSON.parse(bodyText)).toMatchObject({ code: 'INQUIRY_PERSISTENCE_FAILED' });
  });
});
