import { describe, it, expect, beforeEach } from 'vitest';
import { SEED_ARTWORKS, SEED_FRAMES } from '../../data/seedData';
import {
  STORAGE_KEYS,
  getArtworks,
  getArtworkBySlug,
  saveArtwork,
  updateArtwork,
  deleteArtwork,
  getFrames,
  saveLead,
  getLeads,
  updateLeadStatus,
  exportLeads,
  getArtistSettings,
  updateArtistSettings,
} from '../../services/storageService';
import { artworkService } from '../../services/artworkService';
import { calculateFramingQuotation } from '../pricing';
import { formatINR } from '../formatCurrency';
import { buildWhatsAppUrl } from '../../services/leadService';

describe('Phase 1: Pricing Engine', () => {
  it('returns zero framing cost when No Frame is selected', () => {
    const result = calculateFramingQuotation({
      artworkBasePriceINR: 12000,
      artWidthInches: 24,
      artHeightInches: 18,
      frame: null,
      matboardWidthInches: 2.5,
      glazingId: 'museum-glass',
    });

    expect(result.frameCostINR).toBe(0);
    expect(result.matCostINR).toBe(0);
    expect(result.glazingCostINR).toBe(0);
    expect(result.outerWidthInches).toBe(24);
    expect(result.outerHeightInches).toBe(18);
    expect(result.totalPriceINR).toBe(12000);
  });

  it('calculates traditional frame + matboard + glazing accurately', () => {
    const oakFrame = SEED_FRAMES.find((f) => f.sku === 'OAK-NAT-03')!;
    // Art: 16 x 20, Mat: 1.5, Frame border: 1.5, Glazing: clear-acrylic (150)
    // Perimeter (ft) = 2 * (16 + 20 + 4*1.5 + 4*1.5) / 12 = 2 * (36 + 6 + 6) / 12 = 96 / 12 = 8 ft
    // Frame cost = ceil(8) * 360 = 2880
    // Matted: 19 x 23 = 437 sq in; Art: 320 sq in; Mat Area = (437 - 320) / 144 = 117 / 144 = 0.8125 sq ft -> round(0.8125 * 120) = 98
    // Glazing Area = 437 / 144 = 3.03472 sq ft -> round(3.03472 * 150) = 455
    const result = calculateFramingQuotation({
      artworkBasePriceINR: 24000,
      artWidthInches: 16,
      artHeightInches: 20,
      frame: oakFrame,
      matboardWidthInches: 1.5,
      glazingId: 'clear-acrylic',
    });

    expect(result.perimeterFeet).toBe(8);
    expect(result.billedPerimeterFeet).toBe(8);
    expect(result.frameCostINR).toBe(2880);
    expect(result.matCostINR).toBe(98);
    expect(result.glazingCostINR).toBe(455);
    expect(result.outerWidthInches).toBe(22);
    expect(result.outerHeightInches).toBe(26);
    expect(result.totalPriceINR).toBe(24000 + 2880 + 98 + 455);
  });

  it('ignores matboard when a floater frame is selected', () => {
    const floater = SEED_FRAMES.find((f) => f.isFloater)!;
    const result = calculateFramingQuotation({
      artworkBasePriceINR: 54000,
      artWidthInches: 24,
      artHeightInches: 32,
      frame: floater,
      matboardWidthInches: 2.5,
      glazingId: 'none',
    });

    expect(result.matCostINR).toBe(0);
    expect(result.matAreaSqFt).toBe(0);
    expect(result.outerWidthInches).toBe(24 + 2 * floater.borderWidthInches);
    expect(result.outerHeightInches).toBe(32 + 2 * floater.borderWidthInches);
  });

  it('formats Indian currency cleanly', () => {
    expect(formatINR(15500)).toBe('₹15,500');
    expect(formatINR(125000)).toBe('₹1,25,000');
  });
});

describe('Phase 1: Storage Repository & Persistence', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('seeds artworks, frames, and default settings on first load without overwriting user edits', () => {
    const artworks = getArtworks();
    expect(artworks.length).toBeGreaterThanOrEqual(6);
    expect(artworks.some((a) => a.status === 'sold')).toBe(true);
    expect(artworks.some((a) => a.status === 'print_edition')).toBe(true);

    const frames = getFrames();
    expect(frames.length).toBeGreaterThanOrEqual(6);
    expect(frames.filter((f) => f.isFloater).length).toBeGreaterThanOrEqual(2);

    const created = saveArtwork({
      ...SEED_ARTWORKS[0],
      id: undefined,
      title: 'Evening Harbor Study',
      slug: 'evening-harbor-study',
    });
    expect(getArtworkBySlug('evening-harbor-study')?.id).toBe(created.id);

    // Calling getArtworks again must preserve user addition
    expect(getArtworks().some((a) => a.id === created.id)).toBe(true);

    updateArtwork(created.id, { basePriceINR: 72000 });
    expect(getArtworkBySlug('evening-harbor-study')?.basePriceINR).toBe(72000);

    expect(deleteArtwork(created.id)).toBe(true);
    expect(getArtworkBySlug('evening-harbor-study')).toBeNull();
  });

  it('recovers gracefully from corrupted localStorage', () => {
    localStorage.setItem(STORAGE_KEYS.CATALOG, '{invalid-json');
    localStorage.setItem(STORAGE_KEYS.FRAMES, 'not-an-array');
    const artworks = getArtworks();
    const frames = getFrames();
    expect(artworks.length).toBe(SEED_ARTWORKS.length);
    expect(frames.length).toBe(SEED_FRAMES.length);
  });

  it('persists leads, exports CSV/JSON, and builds WhatsApp URL', () => {
    const breakdown = calculateFramingQuotation({
      artworkBasePriceINR: 42000,
      artWidthInches: 24,
      artHeightInches: 24,
      frame: SEED_FRAMES[0],
      matboardWidthInches: 0,
      glazingId: 'none',
    });

    const lead = saveLead({
      customerName: 'Aarav Mehta',
      phone: '+91 98200 12345',
      email: 'aarav@example.com',
      notes: 'Deliver to Bandra',
      inquiryType: 'acquisition',
      artworkId: SEED_ARTWORKS[2].id,
      artworkTitle: SEED_ARTWORKS[2].title,
      artworkDimensions: '24" × 24" × 1.5"',
      selectedFrameSKU: SEED_FRAMES[0].sku,
      selectedFrameName: SEED_FRAMES[0].name,
      matboardWidth: 0,
      matboardColor: 'None',
      glazing: 'Open Canvas / No Glass',
      priceBreakdown: breakdown,
      totalPriceINR: breakdown.totalPriceINR,
    });

    expect(getLeads().length).toBe(1);
    updateLeadStatus(lead.id, 'contacted');
    expect(getLeads()[0].status).toBe('contacted');

    const csv = exportLeads('csv');
    expect(csv).toContain('Aarav Mehta');
    expect(csv).toContain(SEED_FRAMES[0].sku);

    const json = exportLeads('json');
    expect(JSON.parse(json)).toHaveLength(1);

    // Without configured WhatsApp number, buildWhatsAppUrl returns null
    expect(buildWhatsAppUrl(getArtistSettings().whatsappNumber, lead)).toBeNull();

    const updatedSettings = updateArtistSettings({ whatsappNumber: '+91 98765 43210' });
    const url = buildWhatsAppUrl(updatedSettings.whatsappNumber, lead);
    expect(url).toContain('https://wa.me/919876543210?text=');
    expect(url).toContain(encodeURIComponent(SEED_ARTWORKS[2].title));
  });

  it('tracks provisional metadata, categories/collections, and safe slug editing', () => {
    const artworks = artworkService.list();
    expect(artworks.length).toBe(13);
    expect(artworks.every((a) => a.isDemo === false)).toBe(true);
    expect(artworks.every((a) => a.isProvisional === true)).toBe(true);

    const categories = artworkService.getCategories();
    expect(categories).toContain('Historical Portraits');
    expect(categories).toContain('Sacred & Devotional');
    expect(categories).toContain('Portrait Studies');

    const historical = artworkService.list({ category: 'Historical Portraits' });
    expect(historical.length).toBe(4);

    const updated = updateArtwork(SEED_ARTWORKS[0].id, {
      isProvisional: false,
      slug: 'shivaji-maharaj-verified',
      category: 'Royal Commissions',
    });
    expect(updated?.isProvisional).toBe(false);
    expect(updated?.slug).toBe('shivaji-maharaj-verified');
    expect(getArtworkBySlug('shivaji-maharaj-verified')?.category).toBe('Royal Commissions');
  });
});
