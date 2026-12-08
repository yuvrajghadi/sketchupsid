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
import { journalService } from '../../services/journalService';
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

    // Empty WhatsApp number returns null; default studio WhatsApp (+91 87932 42979) builds a valid URL
    expect(buildWhatsAppUrl('', lead)).toBeNull();
    expect(buildWhatsAppUrl(getArtistSettings().whatsappNumber, lead)).toContain(
      'https://wa.me/918793242979?text='
    );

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

  it('manages studio journal CRUD, unique slugs, draft/published filtering, and corrupted storage recovery', () => {
    // Initially empty with zero fabricated articles
    expect(journalService.list()).toEqual([]);
    expect(journalService.listPublished()).toEqual([]);

    const draft = journalService.create({
      title: 'Studio Process Note',
      excerpt: 'Working on charcoal contrast.',
      content: 'Paragraph one.\n\nParagraph two.',
      status: 'draft',
      tags: ['Charcoal', 'Study'],
    });
    expect(draft.slug).toBe('studio-process-note');
    expect(journalService.list()).toHaveLength(1);
    expect(journalService.listPublished()).toHaveLength(0);
    expect(journalService.getBySlug('studio-process-note')).toBeNull();
    expect(journalService.getBySlug('studio-process-note', { includeDrafts: true })?.id).toBe(
      draft.id
    );

    const dup = journalService.create({
      title: 'Studio Process Note',
      excerpt: 'Second study.',
      content: 'Second content.',
      status: 'published',
    });
    expect(dup.slug).toBe('studio-process-note-2');
    expect(dup.publishedAt).toBeTruthy();
    expect(journalService.listPublished()).toHaveLength(1);
    expect(journalService.getBySlug('studio-process-note-2')?.title).toBe('Studio Process Note');

    const published = journalService.publish(draft.id);
    expect(published?.status).toBe('published');
    expect(journalService.listPublished()).toHaveLength(2);

    journalService.unpublish(draft.id);
    expect(journalService.listPublished()).toHaveLength(1);
    expect(journalService.getBySlug('studio-process-note')).toBeNull();

    expect(journalService.remove(draft.id)).toBe(true);
    expect(journalService.remove(dup.id)).toBe(true);
    expect(journalService.list()).toHaveLength(0);

    // Corrupted journal storage recovers cleanly to []
    localStorage.setItem(STORAGE_KEYS.JOURNAL, '{corrupted-json');
    expect(journalService.list()).toEqual([]);
  });

  it('splits artist displayArtistName and migrates studio artistName cleanly to Sid\'s Artverse', () => {
    localStorage.setItem(
      STORAGE_KEYS.SETTINGS,
      JSON.stringify({
        artistName: 'SKETCH_UP_SID',
        tagline: 'Art that tells a story. Frames that complete it.',
        heroHeadline: 'Art that tells a story. Frames that complete it.',
        artistBiography: 'Artist biography placeholder — old copy',
        artistPhilosophy: 'Through SKETCH_UP_SID, sharing art everyday.',
        location: 'Configure studio location in Admin Settings',
        whatsappNumber: '',
      })
    );
    const migrated = getArtistSettings();
    expect(migrated.artistName).toBe("Sid's Artverse");
    expect(migrated.displayArtistName).toBe('Siddhesh Gaonkar');
    expect(migrated.tagline).toBe('Where imagination becomes art.');
    expect(migrated.heroHeadline).toBe('Where imagination becomes art.');
    expect(migrated.artistPhilosophy).toContain("Sid's Artverse");
    expect(migrated.location).toBe('Virar, Maharashtra, India');
    expect(migrated.whatsappNumber).toBe('+91 87932 42979');
  });

  it('supports case-insensitive search combined with category, medium, and availability filters', () => {
    // 1 & 3. Title search + case-insensitivity + whitespace trimming
    const shivajiTitle = artworkService.list({ search: '  shivaji  ' });
    expect(shivajiTitle.length).toBeGreaterThanOrEqual(3);
    expect(shivajiTitle.every((a) => a.title.toLowerCase().includes('shivaji'))).toBe(true);

    // 2. Description and subject terms
    const cobaltMatch = artworkService.list({ search: 'COBALT-BLUE SCROLLWORK' });
    expect(cobaltMatch.map((a) => a.id)).toContain('art-sketchupsid-shivaji');

    // 4 & 5. Combined with category and availability filters
    const combinedCat = artworkService.list({
      search: 'shivaji',
      category: 'Historical Portraits',
      status: 'print_edition',
    });
    expect(combinedCat).toHaveLength(1);
    expect(combinedCat[0].id).toBe('art-sketchupsid-rajmudra');
  });

  it('derives dynamic mediums solely from catalogue items and handles empty mediums safely', () => {
    // 6. Mediums contain only actual catalogue mediums (no unconfirmed Oil/Watercolor)
    const mediums = artworkService.getMediums();
    expect(mediums).toContain('Acrylic on Canvas');
    expect(mediums).toContain('Mixed Media');
    expect(mediums).toContain('Fine Art Print');
    expect(mediums).not.toContain('Oil on Canvas');
    expect(mediums).not.toContain('Watercolor');

    // 7. Empty / missing mediums do not crash getMediums or filtering
    const emptyMed = saveArtwork({
      ...SEED_ARTWORKS[0],
      id: undefined,
      title: 'Untitled Empty Medium Study',
      slug: 'untitled-empty-medium',
      medium: '' as never,
      year: undefined as unknown as number,
    });
    expect(artworkService.getMediums()).not.toContain('');
    expect(artworkService.list({ search: 'untitled empty medium' })).toHaveLength(1);
    deleteArtwork(emptyMed.id);
  });

  it('sorts artworks safely without mutating the underlying collection', () => {
    const baseline = artworkService.list();
    const baselineOrder = baseline.map((a) => a.id);

    // 12. Default curated order preserved
    expect(artworkService.list({ sort: 'curated' }).map((a) => a.id)).toEqual(baselineOrder);

    // 8. Price ascending
    const asc = artworkService.list({ sort: 'price-asc' });
    expect(asc[0].basePriceINR).toBeLessThanOrEqual(asc[asc.length - 1].basePriceINR);

    // 9. Price descending
    const desc = artworkService.list({ sort: 'price-desc' });
    expect(desc[0].basePriceINR).toBeGreaterThanOrEqual(desc[desc.length - 1].basePriceINR);

    // 10. Newest first (handles missing year cleanly at end without crashing)
    const noYearArt = saveArtwork({
      ...SEED_ARTWORKS[0],
      id: undefined,
      title: 'Undated Sketch',
      slug: 'undated-sketch',
      year: undefined as unknown as number,
    });
    const newest = artworkService.list({ sort: 'newest' });
    expect(newest[0].year).toBeGreaterThanOrEqual(2025);
    expect(newest[newest.length - 1].id).toBe(noYearArt.id);
    deleteArtwork(noYearArt.id);

    // 11. Available first: available -> print_edition -> sold
    const availFirst = artworkService.list({ sort: 'available-first' });
    const firstSoldIdx = availFirst.findIndex((a) => a.status === 'sold');
    const lastAvailIdx = availFirst.map((a) => a.status).lastIndexOf('available');
    expect(lastAvailIdx).toBeLessThan(firstSoldIdx);
    expect(availFirst[availFirst.length - 1].status).toBe('sold');

    // 13. Underlying repository order was NEVER mutated by sorting
    expect(artworkService.list().map((a) => a.id)).toEqual(baselineOrder);
  });
});
