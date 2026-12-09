import { beforeEach, describe, expect, it } from 'vitest';
import { SEED_ARTWORKS, SEED_FRAMES } from '../../data/seedData';
import { STORAGE_KEYS } from '../../services/storageService';
import {
  RepositoryError,
  getRepositoryProvider,
  isRepositoryError,
} from '../../repositories';
import { COMMERCE_LOCAL_STORAGE_KEYS } from '../../repositories/local/localStoreHelper';
import {
  PAISE_PER_INR,
  formatPaiseINR,
  inrToPaise,
  nullableInrToPaise,
  nullablePaiseToInr,
  paiseToInr,
  paiseToWholeInr,
} from '../money';
import { calculateFramingQuotation } from '../pricing';

const SOURCE_FILES = import.meta.glob('../../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

describe('Phase 4.2A: Financial Currency Helpers (INR <-> Paise)', () => {
  it('converts whole INR and decimal INR to exact integer paise', () => {
    expect(PAISE_PER_INR).toBe(100);
    expect(inrToPaise(0)).toBe(0);
    expect(inrToPaise(100)).toBe(10000);
    expect(inrToPaise(1250.5)).toBe(125050);
    expect(inrToPaise(14500)).toBe(1450000);
  });

  it('converts paise back to INR and rounds cleanly to whole INR', () => {
    expect(paiseToInr(10000)).toBe(100);
    expect(paiseToInr(125050)).toBe(1250.5);
    expect(paiseToWholeInr(125050)).toBe(1251);
    expect(paiseToWholeInr(125049)).toBe(1250);
  });

  it('preserves null and undefined without converting unknown prices to zero', () => {
    expect(nullableInrToPaise(null)).toBeNull();
    expect(nullableInrToPaise(undefined)).toBeNull();
    expect(nullableInrToPaise(4500)).toBe(450000);

    expect(nullablePaiseToInr(null)).toBeNull();
    expect(nullablePaiseToInr(undefined)).toBeNull();
    expect(nullablePaiseToInr(450000)).toBe(4500);
  });

  it('formats paise using whole INR formatting rules', () => {
    expect(formatPaiseINR(1450000)).toBe('₹14,500');
  });

  it('rejects non-finite or non-integer paise arguments with RepositoryError', () => {
    expect(() => inrToPaise(Number.NaN)).toThrow(RepositoryError);
    expect(() => inrToPaise(Number.POSITIVE_INFINITY)).toThrow(RepositoryError);
    expect(() => paiseToInr(12.5)).toThrow(RepositoryError);
  });
});

describe('Phase 4.2A: Provider Resolution & Error Handling', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('returns the local provider with accurate health status', async () => {
    const provider = getRepositoryProvider('local');
    expect(provider.kind).toBe('local');

    const health = await provider.getHealth();
    expect(health.provider).toBe('local');
    expect(health.configured).toBe(true);
    expect(health.persistedToLocalStorage).toBe(true);
    expect(typeof health.estimatedBytesUsed).toBe('number');
  });

  it('rejects unconfigured remote provider requests explicitly rather than falling back silently', () => {
    try {
      getRepositoryProvider('remote', {
        VITE_SUPABASE_URL: '',
        VITE_SUPABASE_PUBLISHABLE_KEY: '',
      });
      throw new Error('Expected remote provider to throw');
    } catch (err: unknown) {
      expect(isRepositoryError(err)).toBe(true);
      if (isRepositoryError(err)) {
        expect(err.code).toBe('UNEXPECTED_ERROR');
      }
    }
  });

  it('surfaces RepositoryError instead of silently returning empty arrays on corrupted commerce storage', async () => {
    window.localStorage.setItem(COMMERCE_LOCAL_STORAGE_KEYS.ORDERS, '{corrupt-json');
    const provider = getRepositoryProvider('local');

    await expect(provider.orders.getAll()).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});

describe('Phase 4.2A: Core Portfolio & Journal LocalStorage Repositories', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('supports ArtworkRepository CRUD, filtering, sorting, and not-found errors', async () => {
    const provider = getRepositoryProvider('local');
    const initial = await provider.artworks.getAll();
    expect(initial).toHaveLength(SEED_ARTWORKS.length);

    const bySlug = await provider.artworks.getBySlug(SEED_ARTWORKS[0].slug);
    expect(bySlug?.id).toBe(SEED_ARTWORKS[0].id);

    const mediums = await provider.artworks.getMediums();
    expect(mediums.length).toBeGreaterThan(0);

    const sampleQuote = calculateFramingQuotation({
      artworkBasePriceINR: 9500,
      artWidthInches: 12,
      artHeightInches: 16,
      frame: null,
      matboardWidthInches: 0,
      glazingId: 'none',
    });

    const created = await provider.artworks.create({
      title: 'Test Nocturne Study',
      slug: 'test-nocturne-study',
      artistName: 'Siddhesh Gaonkar',
      description: 'Phase 4.2A repository verification artwork',
      provenance: 'Artist Studio, Virar',
      medium: SEED_ARTWORKS[0].medium,
      category: 'Test',
      widthInches: 12,
      heightInches: 16,
      depthInches: 0.5,
      year: 2026,
      basePriceINR: sampleQuote.artworkBasePriceINR,
      status: 'available',
      imageUrl: '/images/test.jpg',
      isStretchedCanvas: false,
      featured: false,
    });
    expect(created.id).toBeTruthy();

    const filtered = await provider.artworks.getAll({
      search: 'Nocturne Study',
      status: 'available',
      sort: 'price-asc',
    });
    expect(filtered.map((a) => a.id)).toContain(created.id);

    const updated = await provider.artworks.update(created.id, { basePriceINR: 10200 });
    expect(updated.basePriceINR).toBe(10200);

    expect(await provider.artworks.delete(created.id)).toBe(true);
    expect(await provider.artworks.getById(created.id)).toBeNull();

    await expect(provider.artworks.update('non-existent-id', { title: 'X' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('supports FrameRepository queries, canvas compatibility, and duplicate SKU conflict detection', async () => {
    const provider = getRepositoryProvider('local');
    const allFrames = await provider.frames.getAll();
    expect(allFrames.length).toBe(SEED_FRAMES.length);

    const oak = await provider.frames.getBySku('OAK-NAT-03');
    expect(oak).not.toBeNull();

    const canvasArtwork = { ...SEED_ARTWORKS[0], isStretchedCanvas: true };
    const compatible = await provider.frames.listCompatibleForArtwork(canvasArtwork);
    expect(compatible.every((f) => f.compatibleWithCanvas)).toBe(true);

    await expect(
      provider.frames.create({
        name: 'Duplicate SKU Frame',
        sku: 'OAK-NAT-03',
        style: 'Natural Oak',
        borderWidthInches: 1.5,
        depthInches: 1.25,
        pricePerRunningFootINR: 500,
        primaryColorHex: '#c8a87a',
        secondaryColorHex: '#a38152',
        grainPattern: 'wood-oak',
        isFloater: false,
        compatibleWithCanvas: false,
        description: 'Should conflict on duplicate SKU',
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('supports SettingsRepository identity persistence and prevents deletion', async () => {
    const provider = getRepositoryProvider('local');
    const settings = await provider.settings.getSettings();
    expect(settings.displayArtistName).toBe('Siddhesh Gaonkar');
    expect(settings.artistName).toBe("Sid's Artverse");

    const updated = await provider.settings.updateSettings({
      tagline: 'Where imagination becomes art.',
    });
    expect(updated.tagline).toBe('Where imagination becomes art.');
    expect(updated.displayArtistName).toBe('Siddhesh Gaonkar');

    await expect(provider.settings.delete('1')).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('supports JournalRepository draft/publish lifecycle while keeping drafts off public listings', async () => {
    const provider = getRepositoryProvider('local');

    const draft = await provider.journal.create({
      title: 'Studio Process Notes',
      excerpt: 'Preparing textured paper surfaces',
      content: 'Detailed studio notes on surface preparation.',
      tags: ['studio'],
      status: 'draft',
    });

    expect(await provider.journal.listPublished()).toHaveLength(0);
    expect(await provider.journal.getBySlug(draft.slug)).toBeNull();
    expect((await provider.journal.getBySlug(draft.slug, { includeDrafts: true }))?.id).toBe(draft.id);

    const published = await provider.journal.publish(draft.id);
    expect(published.status).toBe('published');
    expect(published.publishedAt).toBeTruthy();

    const publicList = await provider.journal.listPublished();
    expect(publicList.map((e) => e.id)).toContain(draft.id);

    const unpublished = await provider.journal.unpublish(draft.id);
    expect(unpublished.status).toBe('draft');
    expect(await provider.journal.listPublished()).toHaveLength(0);
  });

  it('supports InquiryRepository validation, creation, status updates, export, and delete protection', async () => {
    const provider = getRepositoryProvider('local');
    const quote = calculateFramingQuotation({
      artworkBasePriceINR: SEED_ARTWORKS[0].basePriceINR,
      artWidthInches: SEED_ARTWORKS[0].widthInches,
      artHeightInches: SEED_ARTWORKS[0].heightInches,
      frame: null,
      matboardWidthInches: 0,
      glazingId: 'none',
    });

    const baseLeadInput = {
      artworkId: SEED_ARTWORKS[0].id,
      artworkTitle: SEED_ARTWORKS[0].title,
      artworkDimensions: `${SEED_ARTWORKS[0].widthInches} × ${SEED_ARTWORKS[0].heightInches} in`,
      inquiryType: 'acquisition' as const,
      customerName: 'Aarav Kulkarni',
      email: '',
      selectedFrameSKU: 'UNFRAMED',
      selectedFrameName: 'No Frame',
      matboardWidth: 0,
      matboardColor: 'museum-white',
      glazing: 'none',
      priceBreakdown: quote,
      totalPriceINR: quote.totalPriceINR,
      notes: 'Interested in museum glass framing',
    };

    await expect(
      provider.inquiries.create({
        ...baseLeadInput,
        phone: '123',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const inquiry = await provider.inquiries.create({
      ...baseLeadInput,
      phone: '+91 98200 11223',
    });

    const updated = await provider.inquiries.updateStatus(inquiry.id, 'contacted');
    expect(updated.status).toBe('contacted');

    const csv = await provider.inquiries.exportLeads('csv');
    expect(csv).toContain('Aarav Kulkarni');

    await expect(provider.inquiries.delete(inquiry.id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('Phase 4.2A: Commerce Domain Repositories (Inventory, Customers, Orders)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('enforces single-target XOR, unique original capacity, and oversell protection in InventoryRepository', async () => {
    const provider = getRepositoryProvider('local');

    await expect(
      provider.inventory.create({
        artworkId: 'art-1',
        printSizeId: 'print-sm',
        sku: 'INVALID-XOR',
        quantityAvailable: 1,
        quantityReserved: 0,
        quantitySold: 0,
        trackingMode: 'unique_original',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const created = await provider.inventory.create({
      artworkId: SEED_ARTWORKS[0].id,
      printSizeId: null,
      sku: 'ORIG-01',
      quantityAvailable: 1,
      quantityReserved: 0,
      quantitySold: 0,
      trackingMode: 'unique_original',
    });
    expect(created.quantityAvailable).toBe(1);

    const reserved = await provider.inventory.reserve({ artworkId: SEED_ARTWORKS[0].id }, 1);
    expect(reserved.quantityAvailable).toBe(0);
    expect(reserved.quantityReserved).toBe(1);

    // Concurrent second buyer must fail with CONFLICT
    await expect(
      provider.inventory.reserve({ artworkId: SEED_ARTWORKS[0].id }, 1)
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const released = await provider.inventory.release({ artworkId: SEED_ARTWORKS[0].id }, 1);
    expect(released.quantityAvailable).toBe(1);
    expect(released.quantityReserved).toBe(0);

    await provider.inventory.reserve({ artworkId: SEED_ARTWORKS[0].id }, 1);
    const sold = await provider.inventory.confirmSale({ artworkId: SEED_ARTWORKS[0].id }, 1);
    expect(sold.quantityReserved).toBe(0);
    expect(sold.quantitySold).toBe(1);
  });

  it('enforces CustomerRepository phone validation and single default address toggling', async () => {
    const provider = getRepositoryProvider('local');

    await expect(
      provider.customers.create({
        authUserId: null,
        fullName: 'Meera Joshi',
        email: null,
        phone: '99',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const customer = await provider.customers.create({
      authUserId: 'auth-user-42',
      fullName: 'Meera Joshi',
      email: 'meera@example.com',
      phone: '+91 98201 44556',
    });
    expect((await provider.customers.getByAuthUserId('auth-user-42'))?.id).toBe(customer.id);

    const addr1 = await provider.customers.saveAddress(customer.id, {
      recipientName: 'Meera Joshi',
      phone: '+91 98201 44556',
      addressLine1: '101 Sea View',
      addressLine2: null,
      landmark: null,
      city: 'Virar',
      state: 'Maharashtra',
      postalCode: '401303',
      countryCode: 'IN',
      isDefault: true,
    });

    const addr2 = await provider.customers.saveAddress(customer.id, {
      recipientName: 'Meera Joshi',
      phone: '+91 98201 44556',
      addressLine1: '202 Hill Road',
      addressLine2: null,
      landmark: null,
      city: 'Mumbai',
      state: 'Maharashtra',
      postalCode: '400050',
      countryCode: 'IN',
      isDefault: true,
    });

    const addresses = await provider.customers.listAddresses(customer.id);
    expect(addresses).toHaveLength(2);
    expect(addresses.find((a) => a.id === addr1.id)?.isDefault).toBe(false);
    expect(addresses.find((a) => a.id === addr2.id)?.isDefault).toBe(true);
  });

  it('validates paise arithmetic, status transitions, and anti-delete rules in OrderRepository', async () => {
    const provider = getRepositoryProvider('local');
    const unitPaise = inrToPaise(14500);
    const framingPaise = inrToPaise(3200);
    const subtotalPaise = unitPaise + framingPaise;

    await expect(
      provider.orders.create({
        customerId: 'cust-1',
        status: 'pending_payment',
        paymentStatus: 'pending_online',
        fulfillmentStatus: 'unfulfilled',
        paymentMethod: 'online',
        currencyCode: 'INR',
        subtotalPaise,
        discountPaise: 0,
        taxPaise: 0,
        shippingPaise: 0,
        codFeePaise: 0,
        totalPaise: subtotalPaise + 100, // mismatched total
        customerNote: null,
        adminNote: null,
        addressSnapshot: { city: 'Virar' },
        items: [
          {
            id: 'item-1',
            artworkId: SEED_ARTWORKS[0].id,
            printSizeId: null,
            itemType: 'original',
            titleSnapshot: SEED_ARTWORKS[0].title,
            descriptionSnapshot: null,
            skuSnapshot: null,
            quantity: 1,
            unitPricePaise: unitPaise,
            framingPricePaise: framingPaise,
            itemTotalPaise: subtotalPaise,
          },
        ],
        expiresAt: null,
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const created = await provider.orders.create({
      customerId: 'cust-1',
      status: 'placed',
      paymentStatus: 'pending_cod',
      fulfillmentStatus: 'unfulfilled',
      paymentMethod: 'cod',
      currencyCode: 'INR',
      subtotalPaise,
      discountPaise: 0,
      taxPaise: 0,
      shippingPaise: 0,
      codFeePaise: 0,
      totalPaise: subtotalPaise,
      customerNote: null,
      adminNote: null,
      addressSnapshot: { city: 'Virar' },
      items: [
        {
          id: 'item-1',
          artworkId: SEED_ARTWORKS[0].id,
          printSizeId: null,
          itemType: 'original',
          titleSnapshot: SEED_ARTWORKS[0].title,
          descriptionSnapshot: null,
          skuSnapshot: null,
          quantity: 1,
          unitPricePaise: unitPaise,
          framingPricePaise: framingPaise,
          itemTotalPaise: subtotalPaise,
        },
      ],
      expiresAt: null,
    });

    expect((await provider.orders.getByOrderNumber(created.orderNumber))?.id).toBe(created.id);
    const confirmed = await provider.orders.updateStatus(created.id, 'confirmed');
    expect(confirmed.status).toBe('confirmed');
    expect(confirmed.confirmedAt).toBeTruthy();

    await expect(provider.orders.delete(created.id)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('Phase 4.2A: Pricing Parity, Storage Preservation & Boundary Isolation', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('preserves framing and sold-artwork pricing calculations cleanly with integer paise roundtrip', () => {
    const oak = SEED_FRAMES.find((f) => f.sku === 'OAK-NAT-03')!;

    const soldQuote = calculateFramingQuotation({
      artworkBasePriceINR: 0,
      artWidthInches: 18,
      artHeightInches: 24,
      frame: oak,
      matboardWidthInches: 2.5,
      glazingId: 'clear-acrylic',
    });

    expect(soldQuote.artworkBasePriceINR).toBe(0);
    expect(soldQuote.totalPriceINR).toBe(
      soldQuote.frameCostINR + soldQuote.matCostINR + soldQuote.glazingCostINR
    );
    expect(paiseToWholeInr(inrToPaise(soldQuote.totalPriceINR))).toBe(soldQuote.totalPriceINR);
  });

  it('preserves pre-existing localStorage data across repository reads', async () => {
    window.localStorage.setItem(
      STORAGE_KEYS.SETTINGS,
      JSON.stringify({
        artistName: "Sid's Artverse",
        displayArtistName: 'Siddhesh Gaonkar',
        studioTitle: "Sid's Artverse",
        whatsappNumber: '918793242979',
        location: 'Virar, Maharashtra, India',
      })
    );

    const provider = getRepositoryProvider('local');
    const loaded = await provider.settings.getSettings();
    expect(loaded.displayArtistName).toBe('Siddhesh Gaonkar');
    expect(loaded.artistName).toBe("Sid's Artverse");
  });

  it('ensures no direct localStorage dependencies exist outside storageService and local adapters', () => {
    const allowedSuffixes = [
      'services/storageService.ts',
      'repositories/local/localStoreHelper.ts',
    ];

    const offenders: string[] = [];
    for (const [relPath, content] of Object.entries(SOURCE_FILES)) {
      if (relPath.includes('.test.')) continue;
      if (allowedSuffixes.some((suffix) => relPath.endsWith(suffix))) continue;
      if (/\b(?:window\.|globalThis\.)?localStorage\b\s*(?:\.|\[)/.test(content)) {
        offenders.push(relPath);
      }
    }

    expect(offenders).toEqual([]);
  });
});
