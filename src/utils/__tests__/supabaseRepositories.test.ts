import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RepositoryError,
  createSupabaseRepositoryProvider,
  getRepositoryProvider,
  isRepositoryError,
  mapArtworkCreateToDb,
  mapArtworkRowToDomain,
  mapCustomerCreateToDb,
  mapFrameCreateToDb,
  mapFrameRowToDomain,
  mapJournalRowToDomain,
  mapOrderCreateToDb,
  mapSettingsRowToDomain,
  resetRepositoryProviderCache,
} from '../../repositories';
import { STORAGE_KEYS } from '../../services/storageService';
import {
  getSupabaseClient,
  getSupabaseConfigStatus,
  resetSupabaseClientCache,
} from '../../services/supabaseClient';
import { checkIsArtistAdmin, signInArtistAdmin } from '../../services/authService';
import type {
  DbArtworkRow,
  DbFrameProfileRow,
  DbInventoryRow,
  DbJournalEntryRow,
  DbOrderRow,
  DbPrintSizeRow,
  DbPublicArtworkImageRow,
  DbStudioSettingsRow,
} from '../../repositories/supabase/supabaseMappers';

interface MockResponse {
  data: unknown;
  error: unknown;
}

/**
 * Lightweight deterministic SupabaseClient mock for isolated adapter unit tests
 * (distinct from live staging Supabase integration tests).
 */
function createMockSupabaseClient(options: {
  fromHandler: (table: string, state: { op: string; payload?: unknown; filters: Array<[string, unknown]> }) => Promise<MockResponse> | MockResponse;
  rpcHandler?: (fn: string, params?: Record<string, unknown>) => Promise<MockResponse> | MockResponse;
  authOverrides?: Partial<{
    signInWithPassword: () => Promise<unknown>;
    signOut: () => Promise<unknown>;
    getSession: () => Promise<unknown>;
  }>;
}): { client: SupabaseClient; rpcCalls: Array<{ fn: string; params?: Record<string, unknown> }>; queryCalls: Array<{ table: string; op: string }> } {
  const rpcCalls: Array<{ fn: string; params?: Record<string, unknown> }> = [];
  const queryCalls: Array<{ table: string; op: string }> = [];

  const from = (table: string) => {
    const state: { op: string; payload?: unknown; filters: Array<[string, unknown]> } = {
      op: 'select',
      filters: [],
    };

    const execute = async () => {
      queryCalls.push({ table, op: state.op });
      return options.fromHandler(table, state);
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (payload: unknown) => {
        state.op = 'insert';
        state.payload = payload;
        return builder;
      },
      update: (payload: unknown) => {
        state.op = 'update';
        state.payload = payload;
        return builder;
      },
      delete: () => {
        state.op = 'delete';
        return builder;
      },
      eq: (col: string, val: unknown) => {
        state.filters.push([col, val]);
        return builder;
      },
      in: (col: string, val: unknown) => {
        state.filters.push([col, val]);
        return builder;
      },
      order: () => builder,
      maybeSingle: () => execute(),
      single: () => execute(),
      then: (resolve: (value: MockResponse) => unknown, reject?: (err: unknown) => unknown) =>
        execute().then(resolve, reject),
    };

    return builder;
  };

  const rpc = async (fn: string, params?: Record<string, unknown>) => {
    rpcCalls.push({ fn, params });
    if (options.rpcHandler) {
      return options.rpcHandler(fn, params);
    }
    return { data: null, error: null };
  };

  const auth = {
    signInWithPassword: options.authOverrides?.signInWithPassword ?? vi.fn(),
    signOut: options.authOverrides?.signOut ?? vi.fn().mockResolvedValue({ error: null }),
    getSession: options.authOverrides?.getSession ?? vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
  };

  return {
    client: { from, rpc, auth } as unknown as SupabaseClient,
    rpcCalls,
    queryCalls,
  };
}

describe('Phase 4.2B (Unit / Mocked): Supabase Client Configuration & Security Validation', () => {
  beforeEach(() => {
    resetSupabaseClientCache();
    resetRepositoryProviderCache();
  });

  it('reports missing configuration cleanly when env variables are empty', () => {
    const status = getSupabaseConfigStatus({
      VITE_SUPABASE_URL: '',
      VITE_SUPABASE_PUBLISHABLE_KEY: '',
    });
    expect(status.configured).toBe(false);
    expect(status.missingVariables).toEqual([
      'VITE_SUPABASE_URL',
      'VITE_SUPABASE_PUBLISHABLE_KEY',
    ]);
  });

  it('rejects unreplaced .env.example placeholder values and invalid URLs', () => {
    const placeholder = getSupabaseConfigStatus({
      VITE_SUPABASE_URL: 'https://your-staging-project-ref.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_your_staging_publishable_key',
    });
    expect(placeholder.configured).toBe(false);

    const badUrl = getSupabaseConfigStatus({
      VITE_SUPABASE_URL: 'not-a-url',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_valid_test_key',
    });
    expect(badUrl.configured).toBe(false);
    expect(badUrl.invalidReason).toContain('VITE_SUPABASE_URL');
  });

  it('explicitly blocks secret or service_role keys from frontend publishable configuration without leaking the key', () => {
    const secretAttempt = 'sb_secret_super_confidential_value_12345';
    const status = getSupabaseConfigStatus({
      VITE_SUPABASE_URL: 'https://staging-demo.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: secretAttempt,
    });
    expect(status.configured).toBe(false);
    expect(status.invalidReason).toContain('service_role');
    expect(status.invalidReason).not.toContain(secretAttempt);

    expect(() =>
      getSupabaseClient({
        VITE_SUPABASE_URL: 'https://staging-demo.supabase.co',
        VITE_SUPABASE_PUBLISHABLE_KEY: secretAttempt,
      })
    ).toThrow(RepositoryError);
  });

  it('constructs a Supabase client cleanly when valid staging URL and publishable key are supplied', () => {
    const client = getSupabaseClient({
      VITE_SUPABASE_URL: 'https://staging-demo.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_staging_test_only',
    });
    expect(client).toBeTruthy();
  });
});

describe('Phase 4.2B (Unit / Mocked): Provider Factory & No Silent Fallback', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetSupabaseClientCache();
    resetRepositoryProviderCache();
  });

  it('keeps local as default provider and throws explicit error for unconfigured supabase provider', () => {
    const defaultProvider = getRepositoryProvider();
    expect(defaultProvider.kind).toBe('local');

    expect(() =>
      getRepositoryProvider('supabase', {
        VITE_SUPABASE_URL: '',
        VITE_SUPABASE_PUBLISHABLE_KEY: '',
      })
    ).toThrow(RepositoryError);
  });

  it('selects supabase provider when staging configuration override is provided', async () => {
    const provider = getRepositoryProvider('supabase', {
      VITE_SUPABASE_URL: 'https://staging-demo.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_staging_test_only',
    });
    expect(provider.kind).toBe('supabase');
    const health = await provider.getHealth();
    expect(health.provider).toBe('supabase');
    expect(health.configured).toBe(true);
    expect(health.persistedToLocalStorage).toBe(false);
  });

  it('never falls back silently to localStorage when Supabase fails with RLS or network error', async () => {
    // Seed valid localStorage artworks to ensure a broken remote call NEVER silently reads local fallback
    window.localStorage.setItem(
      STORAGE_KEYS.CATALOG,
      JSON.stringify([{ id: 'local-art', title: 'Local Fallback Artwork' }])
    );

    const { client } = createMockSupabaseClient({
      fromHandler: () => {
        throw new TypeError('Failed to fetch');
      },
    });

    const provider = createSupabaseRepositoryProvider(client);
    await expect(provider.artworks.getAll()).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
  });
});

describe('Phase 4.2B (Unit / Mocked): Row-to-Domain & Domain-to-DB Mappers', () => {
  it('maps artworks, public_artwork_images, print sizes, and integer paise accurately', () => {
    const row: DbArtworkRow = {
      id: 'uuid-art-1',
      legacy_id: 'art-1',
      slug: 'quiet-harbor',
      title: 'Quiet Harbor',
      description: 'Original watercolor study',
      artist_name: 'Siddhesh Gaonkar',
      provenance: 'Artist Studio, Virar',
      medium: 'Watercolor',
      category: 'Coastal',
      width_inches: '18.00',
      height_inches: '24.00',
      depth_inches: null,
      year: 2025,
      base_price_paise: 1450000,
      availability_status: 'available',
      is_stretched_canvas: false,
      is_provisional: true,
      is_featured: true,
      is_archived: false,
      sort_order: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const images: DbPublicArtworkImageRow[] = [
      {
        id: 'img-1',
        artwork_id: 'uuid-art-1',
        display_path: '/artworks/quiet-harbor-display.webp',
        thumbnail_path: '/artworks/quiet-harbor-thumb.webp',
        alt_text: 'Quiet Harbor',
        natural_width: 1200,
        natural_height: 1600,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
      },
    ];
    const prints: DbPrintSizeRow[] = [
      {
        id: 'ps-uuid-1',
        artwork_id: 'uuid-art-1',
        code: 'print-sm',
        label: '12 × 16 in Print',
        width_inches: 12,
        height_inches: 16,
        price_paise: 320000,
        edition_limit: 25,
        is_active: true,
        sort_order: 0,
      },
    ];

    const domain = mapArtworkRowToDomain(row, images, prints);
    expect(domain.basePriceINR).toBe(14500);
    expect(domain.widthInches).toBe(18);
    expect(domain.imageUrl).toBe('/artworks/quiet-harbor-display.webp');
    expect(domain.printSizes?.[0]).toEqual({
      id: 'print-sm',
      label: '12 × 16 in Print',
      widthInches: 12,
      heightInches: 16,
      priceINR: 3200,
    });

    const dbPayload = mapArtworkCreateToDb(domain);
    expect(dbPayload.base_price_paise).toBe(1450000);
    expect(dbPayload.artist_name).toBe('Siddhesh Gaonkar');
    expect(dbPayload.depth_inches).toBeNull();
  });

  it('maps frame profiles, studio settings, journal entries, customers, and orders between snake_case and camelCase', () => {
    const frameRow: DbFrameProfileRow = {
      id: 'frm-uuid-1',
      legacy_id: 'frm-1',
      sku: 'OAK-NAT-03',
      name: 'Natural Oak Gallery',
      description: 'Warm white oak moulding',
      style: 'Natural Oak',
      material: 'Oak',
      finish: 'Matte',
      border_width_inches: '1.50',
      depth_inches: '1.25',
      primary_color_hex: '#c8a87a',
      secondary_color_hex: '#a38152',
      grain_pattern: 'wood-oak',
      is_floater: false,
      compatible_with_canvas: true,
      price_per_running_foot_paise: 45000,
      is_active: true,
      sort_order: 1,
    };
    const frameDomain = mapFrameRowToDomain(frameRow);
    expect(frameDomain.pricePerRunningFootINR).toBe(450);
    expect(mapFrameCreateToDb(frameDomain).price_per_running_foot_paise).toBe(45000);

    const settingsRow: DbStudioSettingsRow = {
      id: 1,
      studio_name: "Sid's Artverse",
      artist_name: 'Siddhesh Gaonkar',
      display_artist_name: 'Siddhesh Gaonkar',
      studio_title: 'Siddhesh Gaonkar · Virar, Maharashtra, India',
      tagline: 'Where imagination becomes art.',
      hero_headline: 'Where imagination becomes art.',
      artist_biography: 'Bio text',
      artist_philosophy: '',
      painting_techniques: '',
      exhibition_info: '',
      artist_portrait_path: '',
      whatsapp_number: '918793242979',
      email: '',
      instagram_url: '',
      location: 'Virar, Maharashtra, India',
      checkout_enabled: false,
    };
    const settingsDomain = mapSettingsRowToDomain(settingsRow);
    expect(settingsDomain.artistName).toBe("Sid's Artverse");
    expect(settingsDomain.displayArtistName).toBe('Siddhesh Gaonkar');

    const journalRow: DbJournalEntryRow = {
      id: 'j-1',
      legacy_id: null,
      slug: 'studio-notes',
      title: 'Studio Notes',
      excerpt: 'Preparing textured surfaces',
      content: 'Full journal article text',
      tags: ['studio'],
      status: 'published',
      cover_image_path: null,
      published_at: '2026-03-01T10:00:00Z',
      created_at: '2026-03-01T09:00:00Z',
      updated_at: '2026-03-01T10:00:00Z',
    };
    expect(mapJournalRowToDomain(journalRow).publishedAt).toBe('2026-03-01T10:00:00Z');

    const customerDb = mapCustomerCreateToDb({
      authUserId: null,
      fullName: 'Meera Joshi',
      email: null,
      phone: '+91 98201 44556',
    });
    expect(customerDb.full_name).toBe('Meera Joshi');

    const orderDb = mapOrderCreateToDb(
      {
        customerId: 'cust-1',
        status: 'placed',
        paymentStatus: 'pending_cod',
        fulfillmentStatus: 'unfulfilled',
        paymentMethod: 'cod',
        currencyCode: 'INR',
        subtotalPaise: 1450000,
        discountPaise: 0,
        taxPaise: 0,
        shippingPaise: 0,
        codFeePaise: 0,
        totalPaise: 1450000,
        customerNote: null,
        adminNote: null,
        addressSnapshot: { city: 'Virar' },
        items: [
          {
            id: 'oi-1',
            artworkId: 'uuid-art-1',
            printSizeId: null,
            itemType: 'original',
            titleSnapshot: 'Quiet Harbor',
            descriptionSnapshot: null,
            skuSnapshot: null,
            quantity: 1,
            unitPricePaise: 1450000,
            framingPricePaise: 0,
            itemTotalPaise: 1450000,
          },
        ],
        expiresAt: null,
      },
      'ORD-TEST-01'
    );
    expect(orderDb.total_paise).toBe(1450000);
    expect(orderDb.order_number).toBe('ORD-TEST-01');
  });
});

describe('Phase 4.2B (Unit / Mocked): Supabase Repository CRUD, RPCs, RLS & Auth Guard', () => {
  it('hydrates public artworks using public_artwork_images view (omitting private originals)', async () => {
    const artworkRow: DbArtworkRow = {
      id: 'art-uuid-1',
      legacy_id: 'art-1',
      slug: 'monsoon-light',
      title: 'Monsoon Light',
      description: 'Studio study',
      artist_name: 'Siddhesh Gaonkar',
      provenance: 'Studio',
      medium: 'Acrylic on Canvas',
      category: 'Landscape',
      width_inches: 20,
      height_inches: 16,
      depth_inches: 1.5,
      year: 2026,
      base_price_paise: 1800000,
      availability_status: 'available',
      is_stretched_canvas: true,
      is_provisional: true,
      is_featured: true,
      is_archived: false,
      sort_order: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    const { client, queryCalls } = createMockSupabaseClient({
      fromHandler: (table) => {
        if (table === 'artworks') return { data: [artworkRow], error: null };
        if (table === 'public_artwork_images') {
          return {
            data: [
              {
                id: 'img-1',
                artwork_id: 'art-uuid-1',
                display_path: '/display.webp',
                thumbnail_path: '/thumb.webp',
                alt_text: 'Monsoon Light',
                natural_width: 1000,
                natural_height: 800,
                sort_order: 0,
                created_at: '2026-01-01T00:00:00Z',
              },
            ],
            error: null,
          };
        }
        if (table === 'artwork_print_sizes') return { data: [], error: null };
        return { data: [], error: null };
      },
    });

    const provider = createSupabaseRepositoryProvider(client);
    const results = await provider.artworks.getAll({ search: 'Monsoon' });
    expect(results).toHaveLength(1);
    expect(results[0].basePriceINR).toBe(18000);
    expect(queryCalls.map((q) => q.table)).toContain('public_artwork_images');
    expect(queryCalls.map((q) => q.table)).not.toContain('artwork_images');
  });

  it('maps PostgreSQL RLS violation 42501 into RepositoryError(UNAUTHORIZED)', async () => {
    const { client } = createMockSupabaseClient({
      fromHandler: () => ({
        data: null,
        error: {
          code: '42501',
          message: 'new row violates row-level security policy for table "customer_inquiries"',
        },
      }),
    });

    const provider = createSupabaseRepositoryProvider(client);
    await expect(
      provider.inquiries.create({
        artworkId: 'art-1',
        artworkTitle: 'Test Work',
        artworkDimensions: '12 x 16 in',
        inquiryType: 'acquisition',
        customerName: 'Rohan',
        phone: '+91 98200 12345',
        email: '',
        selectedFrameSKU: 'UNFRAMED',
        selectedFrameName: 'No Frame',
        matboardWidth: 0,
        matboardColor: 'museum-white',
        glazing: 'none',
        priceBreakdown: {
          artworkBasePriceINR: 5000,
          perimeterFeet: 0,
          billedPerimeterFeet: 0,
          frameCostINR: 0,
          matAreaSqFt: 0,
          matCostINR: 0,
          glazingAreaSqFt: 0,
          glazingCostINR: 0,
          outerWidthInches: 12,
          outerHeightInches: 16,
          framingSubtotalINR: 0,
          totalPriceINR: 5000,
        },
        totalPriceINR: 5000,
        notes: 'Test note',
      })
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('calls exact transactional inventory RPCs and translates conflict/RLS failures cleanly', async () => {
    const invRow: DbInventoryRow = {
      id: 'inv-1',
      artwork_id: 'art-uuid-1',
      print_size_id: null,
      sku: 'ORIG-01',
      quantity_available: 0,
      quantity_reserved: 1,
      quantity_sold: 0,
      tracking_mode: 'unique_original',
      updated_at: '2026-01-01T00:00:00Z',
    };

    const { client, rpcCalls } = createMockSupabaseClient({
      fromHandler: () => ({ data: null, error: null }),
      rpcHandler: (fn) => {
        if (fn === 'reserve_inventory_item') {
          return { data: invRow, error: null };
        }
        if (fn === 'confirm_inventory_sale') {
          return {
            data: null,
            error: { code: '42501', message: 'permission denied for function confirm_inventory_sale' },
          };
        }
        return { data: invRow, error: null };
      },
    });

    const provider = createSupabaseRepositoryProvider(client);
    const reserved = await provider.inventory.reserve({ artworkId: 'art-uuid-1' }, 1);
    expect(reserved.quantityReserved).toBe(1);
    expect(rpcCalls[0]).toEqual({
      fn: 'reserve_inventory_item',
      params: { p_artwork_id: 'art-uuid-1', p_print_size_id: null, p_quantity: 1 },
    });

    await provider.inventory.release({ artworkId: 'art-uuid-1' }, 1);
    expect(rpcCalls[1]).toEqual({
      fn: 'release_inventory_reservation',
      params: { p_artwork_id: 'art-uuid-1', p_print_size_id: null, p_quantity: 1 },
    });

    await expect(
      provider.inventory.confirmSale({ artworkId: 'art-uuid-1' }, 1)
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('reads public studio_settings view, filters draft journal slugs, and enforces anti-delete rules', async () => {
    const settingsRow: DbStudioSettingsRow = {
      id: 1,
      studio_name: "Sid's Artverse",
      artist_name: 'Siddhesh Gaonkar',
      display_artist_name: 'Siddhesh Gaonkar',
      studio_title: 'Siddhesh Gaonkar · Virar, Maharashtra, India',
      tagline: 'Where imagination becomes art.',
      hero_headline: 'Where imagination becomes art.',
      artist_biography: '',
      artist_philosophy: '',
      painting_techniques: '',
      exhibition_info: '',
      artist_portrait_path: '',
      whatsapp_number: '918793242979',
      email: '',
      instagram_url: '',
      location: 'Virar, Maharashtra, India',
      checkout_enabled: false,
    };

    const orderRow: DbOrderRow = {
      id: 'ord-1',
      order_number: 'ORD-001',
      customer_id: 'cust-1',
      status: 'confirmed',
      payment_status: 'pending_cod',
      fulfillment_status: 'preparing',
      payment_method: 'cod',
      currency_code: 'INR',
      subtotal_paise: 1450000,
      discount_paise: 0,
      tax_paise: 0,
      shipping_paise: 0,
      cod_fee_paise: 0,
      total_paise: 1450000,
      customer_note: null,
      admin_note: null,
      address_snapshot: { city: 'Virar' },
      expires_at: null,
      confirmed_at: '2026-01-01T00:00:00Z',
      cancelled_at: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      order_items: [],
    };

    const { client } = createMockSupabaseClient({
      fromHandler: (table, state) => {
        if (table === 'public_studio_settings') return { data: settingsRow, error: null };
        if (table === 'journal_entries') {
          expect(state.filters).toContainEqual(['status', 'published']);
          return { data: null, error: null };
        }
        if (table === 'orders' && state.op === 'select') {
          return { data: [orderRow], error: null };
        }
        return { data: null, error: null };
      },
    });

    const provider = createSupabaseRepositoryProvider(client);
    const settings = await provider.settings.getSettings();
    expect(settings.displayArtistName).toBe('Siddhesh Gaonkar');

    expect(await provider.journal.getBySlug('draft-entry')).toBeNull();
    expect(await provider.orders.getAll()).toHaveLength(1);

    await expect(provider.settings.delete('1')).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(provider.orders.delete('ord-1')).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('verifies admin login strictly through is_artist_admin() RPC and rejects non-admin accounts', async () => {
    const signOutMock = vi.fn().mockResolvedValue({ error: null });
    const { client } = createMockSupabaseClient({
      fromHandler: () => ({ data: null, error: null }),
      rpcHandler: (fn) => (fn === 'is_artist_admin' ? { data: false, error: null } : { data: null, error: null }),
      authOverrides: {
        signInWithPassword: vi.fn().mockResolvedValue({
          data: { session: { access_token: 'tok', user: { id: 'customer-uid' } } },
          error: null,
        }),
        signOut: signOutMock,
      },
    });

    expect(await checkIsArtistAdmin(client)).toBe(false);

    try {
      await signInArtistAdmin('customer@example.com', 'password123', client);
      throw new Error('Expected non-admin sign-in to fail');
    } catch (err: unknown) {
      expect(isRepositoryError(err)).toBe(true);
      if (isRepositoryError(err)) {
        expect(err.code).toBe('UNAUTHORIZED');
      }
      expect(signOutMock).toHaveBeenCalledOnce();
    }
  });
});
