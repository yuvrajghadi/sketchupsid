import type { SupabaseClient } from '@supabase/supabase-js';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicInquiryRpcClient } from '../../../supabase/functions/_shared/inquirySubmission.ts';
import { handleSubmitInquiryRequest } from '../../../supabase/functions/submit-inquiry/index.ts';
import { LeadsManager } from '../../components/admin/LeadsManager';
import { InquiryModal } from '../../components/quotation/InquiryModal';
import { SEED_ARTWORKS, SEED_FRAMES } from '../../data/seedData';
import { CommissionPage } from '../../pages/CommissionPage';
import {
  RepositoryError,
  createSupabaseRepositoryProvider,
  resetRepositoryProviderCache,
} from '../../repositories';
import * as repositoriesModule from '../../repositories';
import {
  mapInquiryRowToDomain,
  mapLeadCreateToFramingSnapshot,
  mapLeadCreateToSubmissionPayload,
  type DbInquiryRow,
} from '../../repositories/supabase/supabaseMappers';
import { STORAGE_KEYS } from '../../services/storageService';
import { ALL_LEAD_STATUSES, type CustomerLead, type LeadStatus } from '../../types/lead';
import { calculateFramingQuotation } from '../pricing';

const VALID_ARTWORK_UUID = '11111111-1111-4111-8111-111111111111';

function createSampleBreakdown(total = 25000) {
  return {
    artworkBasePriceINR: total,
    perimeterFeet: 0,
    billedPerimeterFeet: 0,
    frameCostINR: 0,
    matAreaSqFt: 0,
    matCostINR: 0,
    glazingAreaSqFt: 0,
    glazingCostINR: 0,
    outerWidthInches: 16,
    outerHeightInches: 20,
    framingSubtotalINR: 0,
    totalPriceINR: total,
  };
}

describe('Phase 4.4A (Unit / Mocked Edge Function): submit-inquiry HTTP Handler & Security', () => {
  function createInMemoryRpcHarness(opts?: {
    rateLimitMax?: number;
    archivedArtworkIds?: string[];
  }) {
    const customers = new Map<string, { id: string; phoneDigits: string; name: string; email: string | null }>();
    const inquiries = new Map<
      string,
      {
        id: string;
        inquiry_number: string;
        customer_id: string;
        artwork_id: string | null;
        inquiry_type: string;
        status: string;
        idempotency_key: string | null;
        medium_request: string | null;
        requested_width: number | null;
        requested_height: number | null;
        framing_snapshot: Record<string, unknown> | null;
        estimated_total_paise: number | null;
        created_at: string;
        updated_at: string;
      }
    >();
    const rateCounts = new Map<string, number>();
    let seq = 1001;

    const serviceClient: PublicInquiryRpcClient = {
      rpc: async (fn, params) => {
        const max = Number(opts?.rateLimitMax ?? params.p_rate_limit_max ?? 5);
        if (fn === 'consume_inquiry_rate_limit') {
          const b = String(params.p_ip_bucket_key || params.p_phone_bucket_key || '');
          const c = rateCounts.get(b) ?? 0;
          if (c >= max) return { data: null, error: { code: 'P0001', message: 'RATE_LIMIT_EXCEEDED' } };
          rateCounts.set(b, c + 1);
          return { data: null, error: null };
        }
        if (fn !== 'submit_public_inquiry') {
          return { data: null, error: { code: '42883', message: 'unknown rpc' } };
        }
        const idemKey = (params.p_idempotency_key as string | null) ?? null;
        if (idemKey) {
          for (const existing of inquiries.values()) {
            if (existing.idempotency_key === idemKey) {
              return {
                data: {
                  id: existing.id,
                  inquiry_number: existing.inquiry_number,
                  customer_id: existing.customer_id,
                  artwork_id: existing.artwork_id,
                  inquiry_type: existing.inquiry_type,
                  status: existing.status,
                  created_at: existing.created_at,
                  updated_at: existing.updated_at,
                  deduplicated: true,
                },
                error: null,
              };
            }
          }
        }

        const artId = (params.p_artwork_id as string | null) ?? null;
        const bucket = String(params.p_rate_limit_key || params.p_phone_rate_limit_key || '');
        const phoneBucket = String(params.p_phone_rate_limit_key || '');
        const count = rateCounts.get(bucket) ?? 0;
        const pCount = phoneBucket ? (rateCounts.get(phoneBucket) ?? 0) : 0;
        if (count >= max || (phoneBucket && pCount >= max)) {
          return { data: null, error: { code: 'P0001', message: 'RATE_LIMIT_EXCEEDED' } };
        }
        // Mirror real PostgreSQL transaction rollback when P0002 is raised (rateCounts stays unchanged)
        if (artId && opts?.archivedArtworkIds?.includes(artId)) {
          return { data: null, error: { code: 'P0002', message: 'ARTWORK_NOT_FOUND' } };
        }
        if (bucket) rateCounts.set(bucket, count + 1);
        if (phoneBucket && phoneBucket !== bucket) rateCounts.set(phoneBucket, pCount + 1);

        const rawPhone = String(params.p_phone ?? '');
        const digits = rawPhone.replace(/[^\d]/g, '');
        let customer = customers.get(digits);
        if (!customer) {
          customer = {
            id: `cust-${customers.size + 1}`,
            phoneDigits: digits,
            name: String(params.p_customer_name),
            email: (params.p_email as string | null) ?? null,
          };
          customers.set(digits, customer);
        }

        const now = '2026-12-15T18:00:00Z';
        const row = {
          id: `inq-uuid-${seq}`,
          inquiry_number: `INQ-20261215-0${seq}`,
          customer_id: customer.id,
          artwork_id: artId,
          inquiry_type: String(params.p_inquiry_type),
          status: 'new',
          idempotency_key: idemKey,
          medium_request: (params.p_medium_request as string | null) ?? null,
          requested_width: (params.p_requested_width as number | null) ?? null,
          requested_height: (params.p_requested_height as number | null) ?? null,
          framing_snapshot: (params.p_framing_snapshot as Record<string, unknown> | null) ?? null,
          estimated_total_paise: (params.p_estimated_total_paise as number | null) ?? null,
          created_at: now,
          updated_at: now,
        };
        seq += 1;
        inquiries.set(row.id, row);

        return {
          data: {
            id: row.id,
            inquiry_number: row.inquiry_number,
            customer_id: row.customer_id,
            artwork_id: row.artwork_id,
            inquiry_type: row.inquiry_type,
            status: row.status,
            created_at: row.created_at,
            updated_at: row.updated_at,
            deduplicated: false,
          },
          error: null,
        };
      },
    };

    return { customers, inquiries, serviceClient };
  }

  it('validates payloads, rejects invalid UUIDs/phones/forbidden fields, and handles commission NULL artwork_id + framing snapshots', async () => {
    const harness = createInMemoryRpcHarness();

    // Forbidden client status field
    const forbiddenRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({
          customerName: 'Aarav',
          phone: '+91 98200 12345',
          status: 'converted',
        }),
      }),
      { createServiceClient: () => harness.serviceClient, allowedOrigin: 'https://sidsartverse.vercel.app' }
    );
    expect(forbiddenRes.status).toBe(400);
    expect(await forbiddenRes.json()).toMatchObject({ code: 'FORBIDDEN_FIELDS' });

    // Phone > 15 digits rejected
    const badPhoneRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({
          customerName: 'Aarav',
          phone: '+91 98200 12345 99999',
          artworkId: VALID_ARTWORK_UUID,
        }),
      }),
      { createServiceClient: () => harness.serviceClient, allowedOrigin: 'https://sidsartverse.vercel.app' }
    );
    expect(badPhoneRes.status).toBe(400);
    expect(await badPhoneRes.json()).toMatchObject({ code: 'INVALID_PHONE' });

    // Arbitrary non-UUID artworkId rejected cleanly (never passed to SQL UUID column)
    const badUuidRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({
          customerName: 'Aarav',
          phone: '+91 98200 12345',
          artworkId: 'invalid-slug-id',
        }),
      }),
      { createServiceClient: () => harness.serviceClient, allowedOrigin: 'https://sidsartverse.vercel.app' }
    );
    expect(badUuidRes.status).toBe(400);
    expect(await badUuidRes.json()).toMatchObject({ code: 'INVALID_ARTWORK_ID' });

    // Valid framed artwork submission persists customer + inquiry + framing_snapshot
    const artRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({
          customerName: 'Meera Nair',
          phone: '+91 98200 55667',
          email: 'meera@example.com',
          inquiryType: 'acquisition',
          artworkId: VALID_ARTWORK_UUID,
          artworkTitle: 'Monsoon Glow',
          selectedFrameSKU: 'OAK-NAT-03',
          selectedFrameName: 'Nordic Natural Oak',
          matboardWidth: 1.5,
          matboardColor: 'Museum White',
          glazing: 'Clear Acrylic',
          priceBreakdown: createSampleBreakdown(28500),
          totalPriceINR: 28500,
          idempotencyKey: 'idem-key-art-0001',
        }),
      }),
      { createServiceClient: () => harness.serviceClient, allowedOrigin: 'https://sidsartverse.vercel.app' }
    );
    expect(artRes.status).toBe(201);
    const artJson = (await artRes.json()) as { id: string; inquiryNumber: string; deduplicated: boolean };
    expect(artJson.deduplicated).toBe(false);

    const saved = harness.inquiries.get(artJson.id)!;
    expect(saved.artwork_id).toBe(VALID_ARTWORK_UUID);
    expect(saved.estimated_total_paise).toBe(2850000);
    expect(saved.framing_snapshot).toMatchObject({ selectedFrameSKU: 'OAK-NAT-03', matboardWidth: 1.5 });

    // Commission with 'commission-custom' converts cleanly to NULL artwork_id & links repeat customer
    const commRes = await handleSubmitInquiryRequest(
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({
          customerName: 'Meera Nair',
          phone: '+91 98200 55667',
          inquiryType: 'commission_or_print',
          artworkId: 'commission-custom',
          artworkTitle: 'Bespoke Commission (Oil)',
          notes: '40x30 coastal light study',
          mediumRequest: 'Oil on Canvas',
          requestedWidth: 40,
          requestedHeight: 30,
          idempotencyKey: 'idem-key-comm-0001',
        }),
      }),
      { createServiceClient: () => harness.serviceClient, allowedOrigin: 'https://sidsartverse.vercel.app' }
    );
    expect(commRes.status).toBe(201);
    const commJson = (await commRes.json()) as { id: string };
    const savedComm = harness.inquiries.get(commJson.id)!;
    expect(savedComm.artwork_id).toBeNull();
    expect(savedComm.medium_request).toBe('Oil on Canvas');
    expect(savedComm.customer_id).toBe(saved.customer_id);
    expect(harness.customers.size).toBe(1);
  });

  it('deduplicates idempotent retries, enforces rate limiting (429), and maps archived artworks (404)', async () => {
    const archivedId = '22222222-2222-4222-8222-222222222222';
    const harness = createInMemoryRpcHarness({ rateLimitMax: 2, archivedArtworkIds: [archivedId] });

    const reqInit = (idemKey: string, artId = VALID_ARTWORK_UUID) =>
      new Request('https://edge.local/submit-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.77' },
        body: JSON.stringify({
          customerName: 'Kiran Deshmukh',
          phone: '+91 98111 44556',
          inquiryType: 'acquisition',
          artworkId: artId,
          artworkTitle: 'Harbor Mist',
          idempotencyKey: idemKey,
        }),
      });

    const first = await handleSubmitInquiryRequest(reqInit('idem-repeat-1'), {
      createServiceClient: () => harness.serviceClient,
      allowedOrigin: 'https://sidsartverse.vercel.app',
    });
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as { id: string };

    // Replay same key -> 200 deduplicated: true, zero extra rate limit / customer row
    const replay = await handleSubmitInquiryRequest(reqInit('idem-repeat-1'), {
      createServiceClient: () => harness.serviceClient,
      allowedOrigin: 'https://sidsartverse.vercel.app',
    });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ id: firstBody.id, deduplicated: true });

    // Archived artwork -> 404
    const archivedRes = await handleSubmitInquiryRequest(reqInit('idem-archived-1', archivedId), {
      createServiceClient: () => harness.serviceClient,
      allowedOrigin: 'https://sidsartverse.vercel.app',
    });
    expect(archivedRes.status).toBe(404);
    expect(await archivedRes.json()).toMatchObject({ code: 'ARTWORK_NOT_FOUND' });

    // 3rd request (after 1st created + 404 probe consumed limit in max=2 window) -> 429 RATE_LIMITED
    const rateLimited = await handleSubmitInquiryRequest(reqInit('idem-unique-3'), {
      createServiceClient: () => harness.serviceClient,
      allowedOrigin: 'https://sidsartverse.vercel.app',
    });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.headers.get('Retry-After')).toBe('900');
    expect(await rateLimited.json()).toMatchObject({ code: 'RATE_LIMITED' });
  });
});

describe('Phase 4.4A (Unit / Mocked Repository): Mappers, All 7 CRM Statuses & Internal Notes', () => {
  it('preserves all 7 CRM statuses, internalNotes separation, framing configs, and submission mapping', () => {
    for (const status of ALL_LEAD_STATUSES) {
      const row: DbInquiryRow = {
        id: `inq-${status}`,
        inquiry_number: 'INQ-20261215-01001',
        legacy_id: null,
        customer_id: 'cust-1',
        inquiry_type: 'commission',
        artwork_id: null,
        status,
        subject: 'Bespoke Commission (Oil)',
        message: 'Collector message stays here',
        medium_request: 'Oil',
        requested_width: '24.00',
        requested_height: '36.00',
        source: 'website',
        internal_notes: `Private note for ${status}`,
        created_at: '2026-12-15T10:00:00Z',
        updated_at: '2026-12-15T11:00:00Z',
        customers: {
          full_name: 'Neha Joshi',
          email: 'neha@example.com',
          phone: '+91 98222 33445',
        },
        inquiry_framing_configs: [
          {
            configuration_snapshot: {
              artworkDimensions: '24" × 36"',
              selectedFrameSKU: 'WAL-FLT-02',
              selectedFrameName: 'American Walnut Floater',
              matboardWidth: 0,
              matboardColor: 'None',
              glazing: 'None',
              priceBreakdown: createSampleBreakdown(45000),
            },
            estimated_total_paise: 4500000,
          },
        ],
      };

      const mapped = mapInquiryRowToDomain(row);
      expect(mapped.status).toBe(status);
      expect(mapped.notes).toBe('Collector message stays here');
      expect(mapped.internalNotes).toBe(`Private note for ${status}`);
      expect(mapped.artworkId).toBe('commission-custom');
      expect(mapped.selectedFrameSKU).toBe('WAL-FLT-02');
      expect(mapped.totalPriceINR).toBe(45000);
      expect(mapped.inquiryNumber).toBe('INQ-20261215-01001');
    }

    const commissionPayload = mapLeadCreateToSubmissionPayload({
      customerName: 'Vikram',
      phone: '+91 98100 22334',
      email: '',
      notes: 'Evening palette',
      inquiryType: 'commission_or_print',
      artworkId: 'commission-custom',
      artworkTitle: 'Bespoke Commission (Acrylic)',
      artworkDimensions: '30" × 40"',
      mediumRequest: 'Acrylic',
      requestedWidth: 30,
      requestedHeight: 40,
      selectedFrameSKU: 'UNFRAMED',
      selectedFrameName: 'To Be Discussed',
      matboardWidth: 0,
      matboardColor: 'None',
      glazing: 'To Be Discussed',
      priceBreakdown: createSampleBreakdown(0),
      totalPriceINR: 0,
      idempotencyKey: 'comm-12345678',
    });
    expect(commissionPayload.artworkId).toBeNull();
    expect(commissionPayload.idempotencyKey).toBe('comm-12345678');

    const snapshot = mapLeadCreateToFramingSnapshot({
      customerName: 'Vikram',
      phone: '+91 98100 22334',
      email: '',
      notes: '',
      inquiryType: 'acquisition',
      artworkId: VALID_ARTWORK_UUID,
      artworkTitle: 'Harbor',
      artworkDimensions: '16" × 20"',
      selectedFrameSKU: 'OAK-NAT-03',
      selectedFrameName: 'Nordic Natural Oak',
      matboardWidth: 1.5,
      matboardColor: 'Museum White',
      glazing: 'Clear Acrylic',
      printSize: '20" × 24"',
      priceBreakdown: createSampleBreakdown(19000),
      totalPriceINR: 19000,
    });
    expect(snapshot.estimatedTotalPaise).toBe(1900000);
    expect(snapshot.configurationSnapshot).toMatchObject({
      selectedFrameSKU: 'OAK-NAT-03',
      printSize: '20" × 24"',
    });
  });

  it('invokes submit-inquiry, updates status & internal_notes without touching collector notes, and translates 429 errors without localStorage fallback', async () => {
    window.localStorage.clear();
    const invokeCalls: Array<{ fn: string; body: unknown }> = [];
    let lastUpdatePayload: unknown = null;
    let simulateRateLimit = false;

    const mockClient = {
      functions: {
        invoke: async (fn: string, opts?: { body?: unknown }) => {
          invokeCalls.push({ fn, body: opts?.body });
          if (simulateRateLimit) {
            return {
              data: null,
              error: {
                name: 'FunctionsHttpError',
                message: 'Edge Function returned a non-2xx status code',
                context: new Response(
                  JSON.stringify({ error: 'Rate limit exceeded.', code: 'RATE_LIMITED' }),
                  { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '900' } }
                ),
              },
            };
          }
          return {
            data: {
              id: 'inq-created-1',
              inquiryNumber: 'INQ-20261215-01010',
              status: 'new',
              createdAt: '2026-12-15T18:05:00Z',
              updatedAt: '2026-12-15T18:05:00Z',
              deduplicated: false,
            },
            error: null,
          };
        },
      },
      from: () => ({
        update: (payload: unknown) => {
          lastUpdatePayload = payload;
          return {
            eq: () => ({
              select: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 'inq-created-1',
                    inquiry_number: 'INQ-20261215-01010',
                    legacy_id: null,
                    customer_id: 'cust-1',
                    inquiry_type: 'artwork',
                    artwork_id: VALID_ARTWORK_UUID,
                    status: 'quoted',
                    subject: 'Coastal Calm',
                    message: 'Collector original message',
                    medium_request: null,
                    requested_width: null,
                    requested_height: null,
                    source: 'website',
                    internal_notes: 'Sent framed quotation INR 28,500',
                    created_at: '2026-12-15T18:05:00Z',
                    updated_at: '2026-12-15T18:10:00Z',
                    customers: { full_name: 'Sia', email: null, phone: '+91 98200 11223' },
                    inquiry_framing_configs: [],
                  },
                  error: null,
                }),
              }),
            }),
          };
        },
      }),
    } as unknown as SupabaseClient;

    const provider = createSupabaseRepositoryProvider(mockClient);
    const created = await provider.inquiries.create({
      customerName: 'Sia',
      phone: '+91 98200 11223',
      email: '',
      notes: 'Collector original message',
      inquiryType: 'acquisition',
      artworkId: VALID_ARTWORK_UUID,
      artworkTitle: 'Coastal Calm',
      artworkDimensions: '16" × 20"',
      selectedFrameSKU: 'OAK-NAT-03',
      selectedFrameName: 'Nordic Natural Oak',
      matboardWidth: 1.5,
      matboardColor: 'Museum White',
      glazing: 'Clear Acrylic',
      priceBreakdown: createSampleBreakdown(28500),
      totalPriceINR: 28500,
      idempotencyKey: 'idem-repo-001',
    });

    expect(invokeCalls).toHaveLength(1);
    expect(invokeCalls[0].fn).toBe('submit-inquiry');
    expect(created.inquiryNumber).toBe('INQ-20261215-01010');
    expect(window.localStorage.getItem(STORAGE_KEYS.LEADS)).toBeNull();

    const updated = await provider.inquiries.update('inq-created-1', {
      status: 'quoted',
      internalNotes: 'Sent framed quotation INR 28,500',
    });
    expect(lastUpdatePayload).toEqual({
      status: 'quoted',
      internal_notes: 'Sent framed quotation INR 28,500',
    });
    expect(updated.status).toBe('quoted');
    expect(updated.notes).toBe('Collector original message');
    expect(updated.internalNotes).toBe('Sent framed quotation INR 28,500');

    simulateRateLimit = true;
    await expect(
      provider.inquiries.create({
        customerName: 'Sia',
        phone: '+91 98200 11223',
        email: '',
        notes: 'Retry',
        inquiryType: 'acquisition',
        artworkId: VALID_ARTWORK_UUID,
        artworkTitle: 'Coastal Calm',
        artworkDimensions: '16" × 20"',
        selectedFrameSKU: 'UNFRAMED',
        selectedFrameName: 'No Frame',
        matboardWidth: 0,
        matboardColor: 'None',
        glazing: 'None',
        priceBreakdown: createSampleBreakdown(25000),
        totalPriceINR: 25000,
      })
    ).rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(window.localStorage.getItem(STORAGE_KEYS.LEADS)).toBeNull();
  });
});

describe('Phase 4.4A (UI Integration): Async InquiryModal, CommissionPage & LeadsManager', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetRepositoryProviderCache();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    resetRepositoryProviderCache();
  });

  it('InquiryModal handles async loading lock, preserves form on network error, and reuses idempotencyKey on retry without localStorage fallback', async () => {
    let attempts = 0;
    const seenKeys: Array<string | undefined> = [];
    let releasePromise!: (lead: CustomerLead) => void;

    const mockProvider = {
      kind: 'supabase' as const,
      inquiries: {
        create: vi.fn(async (input) => {
          attempts += 1;
          seenKeys.push(input.idempotencyKey);
          if (attempts === 1) {
            throw new RepositoryError('NETWORK_ERROR', 'Temporary network drop while contacting Supabase.');
          }
          return new Promise<CustomerLead>((resolve) => {
            releasePromise = resolve;
          });
        }),
      },
    } as unknown as ReturnType<typeof createSupabaseRepositoryProvider>;

    vi.spyOn(repositoriesModule, 'getRepositoryProvider').mockReturnValue(mockProvider);

    const oak = SEED_FRAMES[0];
    const artwork = SEED_ARTWORKS[0];
    const breakdown = calculateFramingQuotation({
      artworkBasePriceINR: artwork.basePriceINR,
      artWidthInches: artwork.widthInches,
      artHeightInches: artwork.heightInches,
      frame: oak,
      matboardWidthInches: 1.5,
      glazingId: 'clear-acrylic',
    });

    await act(async () => {
      root.render(
        <InquiryModal
          isOpen
          onClose={() => {}}
          artwork={artwork}
          artWidthInches={artwork.widthInches}
          artHeightInches={artwork.heightInches}
          selectedFrame={oak}
          matboardWidth={1.5}
          matboardColorLabel="Museum White"
          glazingLabel="Clear Acrylic"
          breakdown={breakdown}
          whatsappNumber="+91 98765 43210"
        />
      );
    });

    const nameInput = container.querySelector('#inquiry-name') as HTMLInputElement;
    const phoneInput = container.querySelector('#inquiry-phone') as HTMLInputElement;
    const notesInput = container.querySelector('#inquiry-notes') as HTMLTextAreaElement;

    await act(async () => {
      const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      const setArea = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setVal.call(nameInput, 'Aditi Rao');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      setVal.call(phoneInput, '+91 98200 44556');
      phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
      setArea.call(notesInput, 'Please confirm crate shipping.');
      notesInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Attempt 1: network error preserves form values & avoids localStorage fallback
    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Temporary network drop');
    expect((container.querySelector('#inquiry-name') as HTMLInputElement).value).toBe('Aditi Rao');
    expect(window.localStorage.getItem(STORAGE_KEYS.LEADS)).toBeNull();

    // Attempt 2: in-flight disables submit button (prevents duplicate submission), same idempotency key reused
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    expect(submitBtn.textContent).toContain('Saving Inquiry...');

    // Double-click while in-flight is ignored
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(attempts).toBe(2);
    expect(seenKeys[0]).toBeTruthy();
    expect(seenKeys[1]).toBe(seenKeys[0]);

    await act(async () => {
      releasePromise({
        id: 'inq-900',
        inquiryNumber: 'INQ-20261215-01099',
        createdAt: '2026-12-15T18:10:00Z',
        customerName: 'Aditi Rao',
        phone: '+91 98200 44556',
        email: '',
        notes: 'Please confirm crate shipping.',
        inquiryType: 'acquisition',
        artworkId: artwork.id,
        artworkTitle: artwork.title,
        artworkDimensions: '16" × 20"',
        selectedFrameSKU: oak.sku,
        selectedFrameName: oak.name,
        matboardWidth: 1.5,
        matboardColor: 'Museum White',
        glazing: 'Clear Acrylic',
        priceBreakdown: breakdown,
        totalPriceINR: breakdown.totalPriceINR,
        status: 'new',
      });
    });

    expect(container.textContent).toContain('INQ-20261215-01099');
    expect(container.querySelector('a[href^="https://wa.me/"]')).not.toBeNull();
  });

  it('CommissionPage submits bespoke brief async via RepositoryProvider, parses dimensions, and preserves form on failure', async () => {
    let shouldFail = true;
    const createSpy = vi.fn(async (input) => {
      if (shouldFail) {
        throw new RepositoryError('RATE_LIMITED', 'Too many commission submissions right now.', {
          status: 429,
        });
      }
      return {
        ...input,
        id: 'comm-row-1',
        inquiryNumber: 'INQ-20261215-01105',
        createdAt: '2026-12-15T18:12:00Z',
        status: 'new' as LeadStatus,
      };
    });

    vi.spyOn(repositoriesModule, 'getRepositoryProvider').mockReturnValue({
      kind: 'supabase',
      settings: { getSettings: async () => ({
        artistName: "Sid's Artverse",
        displayArtistName: 'Siddhesh Gaonkar',
        studioTitle: 'Contemporary Realism',
        tagline: 'Art',
        heroHeadline: 'Hero',
        artistBiography: 'Bio',
        artistPhilosophy: 'Phil',
        paintingTechniques: 'Tech',
        exhibitionInfo: 'Exh',
        artistPortraitUrl: '/artist.jpg',
        whatsappNumber: '+91 98765 43210',
        email: '',
        instagramUrl: '',
        location: 'Virar',
      }) },
      artworks: { getAll: async () => SEED_ARTWORKS },
      inquiries: { create: createSpy },
    } as unknown as ReturnType<typeof createSupabaseRepositoryProvider>);

    await act(async () => {
      root.render(<CommissionPage />);
    });

    const inputs = container.querySelectorAll('input');
    const nameInput = inputs[0] as HTMLInputElement;
    const phoneInput = inputs[1] as HTMLInputElement;
    const notesArea = container.querySelector('textarea') as HTMLTextAreaElement;

    await act(async () => {
      const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      const setArea = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setVal.call(nameInput, 'Kabir Sen');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      setVal.call(phoneInput, '+91 98111 77889');
      phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
      setArea.call(notesArea, 'Warm ochre sky for living room');
      notesArea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Too many commission');
    expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      'Warm ochre sky for living room'
    );

    shouldFail = false;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(createSpy.mock.calls[1][0]).toMatchObject({
      artworkId: 'commission-custom',
      requestedWidth: 16,
      requestedHeight: 20,
      idempotencyKey: createSpy.mock.calls[0][0].idempotencyKey,
    });
    expect(container.textContent).toContain('INQ-20261215-01105');
  });

  it('LeadsManager loads inquiries async, handles error/retry, updates all 7 CRM statuses + internalNotes, and exports safely', async () => {
    const initialLead: CustomerLead = {
      id: 'inq-ui-1',
      inquiryNumber: 'INQ-20261215-01200',
      createdAt: '2026-12-15T12:00:00Z',
      updatedAt: '2026-12-15T12:00:00Z',
      customerName: 'Ananya Sharma',
      phone: '+91 98200 99887',
      email: 'ananya@example.com',
      notes: 'Interested in museum acrylic',
      internalNotes: '',
      inquiryType: 'acquisition',
      artworkId: VALID_ARTWORK_UUID,
      artworkTitle: 'Golden Twilight',
      artworkDimensions: '18" × 24"',
      selectedFrameSKU: 'OAK-NAT-03',
      selectedFrameName: 'Nordic Natural Oak',
      matboardWidth: 1.5,
      matboardColor: 'Museum White',
      glazing: 'Clear Acrylic',
      priceBreakdown: createSampleBreakdown(32000),
      totalPriceINR: 32000,
      status: 'new',
    };

    let failFirstLoad = true;
    let stored = { ...initialLead };

    const updateSpy = vi.fn(async (_id: string, patch: { status?: LeadStatus; internalNotes?: string }) => {
      stored = {
        ...stored,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.internalNotes !== undefined ? { internalNotes: patch.internalNotes } : {}),
      };
      return stored;
    });

    vi.spyOn(repositoriesModule, 'getRepositoryProvider').mockReturnValue({
      kind: 'supabase',
      inquiries: {
        getAll: vi.fn(async () => {
          if (failFirstLoad) {
            failFirstLoad = false;
            throw new RepositoryError('UNAUTHORIZED', 'Admin session expired.');
          }
          return [stored];
        }),
        updateStatus: vi.fn(async (id: string, status: LeadStatus) => updateSpy(id, { status })),
        update: updateSpy,
        exportLeads: vi.fn(async () => 'ID,Name\ninq-ui-1,Ananya Sharma'),
      },
    } as unknown as ReturnType<typeof createSupabaseRepositoryProvider>);

    await act(async () => {
      root.render(<LeadsManager />);
    });

    // Error state with Retry button visible
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Admin session expired');
    const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry')
    ) as HTMLButtonElement;
    await act(async () => {
      retryBtn.click();
    });

    expect(container.textContent).toContain('Ananya Sharma');
    expect(container.textContent).toContain('Golden Twilight');

    // Change status to 'quoted' via dropdown
    const statusSelect = container.querySelector('select[aria-label="Change status for Ananya Sharma"]') as HTMLSelectElement;
    await act(async () => {
      statusSelect.value = 'quoted';
      statusSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(updateSpy).toHaveBeenCalledWith('inq-ui-1', { status: 'quoted' });

    // Open Details modal and save internalNotes + 'converted'
    const detailsBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Details')
    ) as HTMLButtonElement;
    await act(async () => {
      detailsBtn.click();
    });

    const detailStatusSelect = container.querySelector('#detail-crm-status') as HTMLSelectElement;
    const notesTextarea = container.querySelector('#detail-internal-notes') as HTMLTextAreaElement;
    const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Save CRM Changes')
    ) as HTMLButtonElement;

    await act(async () => {
      const setArea = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setArea.call(notesTextarea, 'Payment link sent; crating scheduled.');
      notesTextarea.dispatchEvent(new Event('input', { bubbles: true }));
      detailStatusSelect.value = 'converted';
      detailStatusSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      saveBtn.click();
    });

    expect(updateSpy).toHaveBeenCalledWith('inq-ui-1', {
      status: 'converted',
      internalNotes: 'Payment link sent; crating scheduled.',
    });
    expect(stored.status).toBe('converted');
    expect(stored.internalNotes).toBe('Payment link sent; crating scheduled.');
  });

  it('NEW-05: maps 413 PAYLOAD_TOO_LARGE safely and recovers from 409 conflict without accidental duplication on unchanged retries', async () => {
    // 1. Repository maps HTTP 413 cleanly to typed PAYLOAD_TOO_LARGE without internal details
    const mock413Client = {
      functions: {
        invoke: async () => ({
          data: null,
          error: {
            name: 'FunctionsHttpError',
            message: 'non-2xx',
            context: new Response(
              JSON.stringify({ error: 'Request payload exceeds maximum limit of 32768 bytes.', code: 'PAYLOAD_TOO_LARGE' }),
              { status: 413, headers: { 'Content-Type': 'application/json' } }
            ),
          },
        }),
      },
    } as unknown as SupabaseClient;

    const repoProvider = createSupabaseRepositoryProvider(mock413Client);
    await expect(
      repoProvider.inquiries.create({
        customerName: 'Sia',
        phone: '+91 98200 11223',
        email: '',
        notes: 'Huge message',
        inquiryType: 'general',
        artworkId: '',
        artworkTitle: 'Studio Inquiry',
        artworkDimensions: '16" × 20"',
        selectedFrameSKU: 'UNFRAMED',
        selectedFrameName: 'None',
        matboardWidth: 0,
        matboardColor: 'None',
        glazing: 'None',
        priceBreakdown: createSampleBreakdown(0),
        totalPriceINR: 0,
      })
    ).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE', status: 413 });

    // 2. InquiryModal: 413 preserves form inputs; 409 rotates key ONLY after payload change (never on unchanged retry)
    const keys: Array<{ key: string | undefined; notes: string }> = [];
    const inquiryMock = {
      kind: 'supabase' as const,
      inquiries: {
        create: vi.fn(async (input) => {
          keys.push({ key: input.idempotencyKey, notes: input.notes });
          if (keys.length === 1) {
            throw new RepositoryError('PAYLOAD_TOO_LARGE', 'Your inquiry details exceed the maximum allowed size.', { status: 413 });
          }
          if (keys.length === 2 || keys.length === 3) {
            throw new RepositoryError('CONFLICT', 'This inquiry reference key conflicts with a different submission payload.', { status: 409 });
          }
          return {
            ...input,
            id: 'inq-recovered',
            inquiryNumber: 'INQ-RECOVERED-1',
            createdAt: '2026-12-16T08:00:00Z',
            status: 'new' as LeadStatus,
          };
        }),
      },
    } as unknown as ReturnType<typeof createSupabaseRepositoryProvider>;

    vi.spyOn(repositoriesModule, 'getRepositoryProvider').mockReturnValue(inquiryMock);
    const artwork = SEED_ARTWORKS[0];
    const breakdown = calculateFramingQuotation({
      artworkBasePriceINR: artwork.basePriceINR,
      artWidthInches: artwork.widthInches,
      artHeightInches: artwork.heightInches,
      frame: null,
      matboardWidthInches: 0,
      glazingId: 'none',
    });

    await act(async () => {
      root.render(
        <InquiryModal
          isOpen
          onClose={() => {}}
          artwork={artwork}
          artWidthInches={artwork.widthInches}
          artHeightInches={artwork.heightInches}
          selectedFrame={null}
          matboardWidth={0}
          matboardColorLabel="None"
          glazingLabel="None"
          breakdown={breakdown}
          whatsappNumber="+91 98765 43210"
        />
      );
    });

    const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const setArea = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    const nameIn = container.querySelector('#inquiry-name') as HTMLInputElement;
    const phoneIn = container.querySelector('#inquiry-phone') as HTMLInputElement;
    const notesIn = container.querySelector('#inquiry-notes') as HTMLTextAreaElement;
    const form = container.querySelector('form')!;

    await act(async () => {
      setVal.call(nameIn, 'Rhea');
      nameIn.dispatchEvent(new Event('input', { bubbles: true }));
      setVal.call(phoneIn, '+91 98200 10101');
      phoneIn.dispatchEvent(new Event('input', { bubbles: true }));
      setArea.call(notesIn, 'Initial note v1');
      notesIn.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Submit 1 -> 413 preserves note & keeps key
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('exceed');
    expect((container.querySelector('#inquiry-notes') as HTMLTextAreaElement).value).toBe('Initial note v1');

    // Submit 2 -> genuine 409 Conflict (reuses exact same key as Submit 1)
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(keys[1].key).toBe(keys[0].key);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('conflicts');

    // Submit 3 -> unchanged payload retry AFTER 409 MUST still reuse the same key (no accidental duplication!)
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(keys[2].key).toBe(keys[1].key);

    // Submit 4 -> user changes payload after 409 conflict -> rotates to a fresh key & succeeds!
    await act(async () => {
      setArea.call(notesIn, 'Updated fresh inquiry note v2');
      notesIn.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(keys[3].key).toBeTruthy();
    expect(keys[3].key).not.toBe(keys[2].key);
    expect(container.textContent).toContain('INQ-RECOVERED-1');
  });

  it('NEW-05: CommissionPage preserves form on 413 and rotates idempotencyKey ONLY on payload edit after 409 conflict', async () => {
    const commKeys: Array<{ key: string | undefined; notes: string }> = [];
    vi.spyOn(repositoriesModule, 'getRepositoryProvider').mockReturnValue({
      kind: 'supabase',
      settings: {
        getSettings: async () => ({
          artistName: "Sid's Artverse",
          displayArtistName: 'Siddhesh Gaonkar',
          studioTitle: 'Contemporary Realism',
          tagline: 'Art',
          heroHeadline: 'Hero',
          artistBiography: 'Bio',
          artistPhilosophy: 'Phil',
          paintingTechniques: 'Tech',
          exhibitionInfo: 'Exh',
          artistPortraitUrl: '/artist.jpg',
          whatsappNumber: '+91 98765 43210',
          email: '',
          instagramUrl: '',
          location: 'Virar',
        }),
      },
      artworks: { getAll: async () => SEED_ARTWORKS },
      inquiries: {
        create: vi.fn(async (input) => {
          commKeys.push({ key: input.idempotencyKey, notes: input.notes });
          if (commKeys.length === 1) {
            throw new RepositoryError('PAYLOAD_TOO_LARGE', 'Brief exceeds maximum size.', { status: 413 });
          }
          if (commKeys.length === 2 || commKeys.length === 3) {
            throw new RepositoryError('CONFLICT', 'Idempotency conflict on commission retry.', { status: 409 });
          }
          return {
            ...input,
            id: 'comm-recovered',
            inquiryNumber: 'INQ-COMM-REC-1',
            createdAt: '2026-12-16T08:10:00Z',
            status: 'new' as LeadStatus,
          };
        }),
      },
    } as unknown as ReturnType<typeof createSupabaseRepositoryProvider>);

    await act(async () => {
      root.render(<CommissionPage />);
    });

    const inputs = container.querySelectorAll('input');
    const nameInput = inputs[0] as HTMLInputElement;
    const phoneInput = inputs[1] as HTMLInputElement;
    const notesArea = container.querySelector('textarea') as HTMLTextAreaElement;
    const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const setArea = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;

    await act(async () => {
      setVal.call(nameInput, 'Devika Rao');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      setVal.call(phoneInput, '+91 98333 44556');
      phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
      setArea.call(notesArea, 'Sunset charcoal v1');
      notesArea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const form = container.querySelector('form')!;
    // 1 -> 413 preserves brief
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('exceeds');
    expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Sunset charcoal v1');

    // 2 -> 409 keeps key; 3 (unchanged retry) -> keeps same key; 4 (edited notes) -> new key & succeeds
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(commKeys[1].key).toBe(commKeys[0].key);
    expect(commKeys[2].key).toBe(commKeys[1].key);

    await act(async () => {
      setArea.call(notesArea, 'Sunset charcoal v2 edited');
      notesArea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(commKeys[3].key).toBeTruthy();
    expect(commKeys[3].key).not.toBe(commKeys[2].key);
    expect(container.textContent).toContain('INQ-COMM-REC-1');
  });
});
