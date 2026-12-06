import { describe, it, expect, beforeEach } from 'vitest';
import { SEED_ARTWORKS, SEED_FRAMES } from '../../data/seedData';
import { artworkService } from '../../services/artworkService';
import { frameService } from '../../services/frameService';
import { buildWhatsAppInquiryMessage, buildWhatsAppUrl, leadService } from '../../services/leadService';
import { settingsService } from '../../services/settingsService';
import { calculateFramingQuotation } from '../pricing';

describe('Phase 6 Audit: Complete Workflow & Edge Cases', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('filters artworks cleanly by medium and availability', () => {
    expect(artworkService.list({ medium: 'Acrylic on Canvas' }).length).toBeGreaterThanOrEqual(2);
    expect(artworkService.list({ status: 'sold' }).length).toBe(1);
    expect(artworkService.list({ status: 'print_edition' }).length).toBe(1);
    expect(artworkService.list({ medium: 'Mixed Media', status: 'available' }).length).toBeGreaterThanOrEqual(5);
  });

  it('manages frames CRUD and canvas compatibility filtering', () => {
    const paperWork = artworkService.list({ medium: 'Mixed Media' })[0];
    const compatible = frameService.listCompatibleForArtwork(paperWork);
    expect(compatible.every((f) => !f.isFloater)).toBe(true);

    const added = frameService.create({
      sku: 'TST-OAK-99',
      name: 'Test Smoked Oak',
      style: 'Natural Oak',
      borderWidthInches: 1.5,
      depthInches: 1.25,
      pricePerRunningFootINR: 400,
      primaryColorHex: '#8C6D46',
      secondaryColorHex: '#5C4426',
      grainPattern: 'wood-oak',
      isFloater: false,
      compatibleWithCanvas: true,
    });
    expect(frameService.getById(added.id)?.sku).toBe('TST-OAK-99');

    frameService.update(added.id, { pricePerRunningFootINR: 450 });
    expect(frameService.getById(added.id)?.pricePerRunningFootINR).toBe(450);

    expect(frameService.remove(added.id)).toBe(true);
    expect(frameService.getById(added.id)).toBeNull();
  });

  it('guards pricing against negative inputs and computes museum glass properly', () => {
    const ornate = SEED_FRAMES.find((f) => f.sku === 'ORN-HER-07')!;
    const result = calculateFramingQuotation({
      artworkBasePriceINR: -500,
      artWidthInches: 18,
      artHeightInches: 24,
      frame: ornate,
      matboardWidthInches: 2.5,
      glazingId: 'museum-glass',
    });

    expect(result.artworkBasePriceINR).toBe(0);
    expect(result.frameCostINR).toBeGreaterThan(0);
    expect(result.matCostINR).toBeGreaterThan(0);
    expect(result.glazingCostINR).toBeGreaterThan(0);
    expect(result.totalPriceINR).toBe(
      result.frameCostINR + result.matCostINR + result.glazingCostINR
    );
  });

  it('constructs complete WhatsApp inquiry payload for print editions and sold commissions', () => {
    const printArt = SEED_ARTWORKS.find((a) => a.status === 'print_edition')!;
    const size = printArt.printSizes![2];
    const frame = SEED_FRAMES[3];
    const breakdown = calculateFramingQuotation({
      artworkBasePriceINR: size.priceINR,
      artWidthInches: size.widthInches,
      artHeightInches: size.heightInches,
      frame,
      matboardWidthInches: 1.5,
      glazingId: 'clear-acrylic',
    });

    const lead = leadService.submitInquiry({
      customerName: 'Rohan Kapoor',
      phone: '+91 98111 22233',
      email: '',
      notes: 'Include hanging cleat',
      inquiryType: 'acquisition',
      artworkId: printArt.id,
      artworkTitle: printArt.title,
      artworkDimensions: `${size.widthInches}" × ${size.heightInches}"`,
      printSize: size.label,
      selectedFrameSKU: frame.sku,
      selectedFrameName: frame.name,
      matboardWidth: 1.5,
      matboardColor: 'Museum White',
      glazing: 'Clear Acrylic',
      priceBreakdown: breakdown,
      totalPriceINR: breakdown.totalPriceINR,
    });

    const message = buildWhatsAppInquiryMessage(lead);
    expect(message).toContain('Rohan Kapoor');
    expect(message).toContain(printArt.title);
    expect(message).toContain(frame.sku);
    expect(message).toContain('Include hanging cleat');

    settingsService.update({ whatsappNumber: '+91 99887 76655' });
    const url = buildWhatsAppUrl(settingsService.get().whatsappNumber, lead);
    expect(url).toMatch(/^https:\/\/wa\.me\/919988776655\?text=/);
  });

  it('builds clean bespoke commission WhatsApp messages without ₹0 totals or unframed SKUs', () => {
    const zeroBreakdown = calculateFramingQuotation({
      artworkBasePriceINR: 0,
      artWidthInches: 24,
      artHeightInches: 36,
      frame: null,
      matboardWidthInches: 0,
      glazingId: 'none',
    });

    const commissionLead = leadService.submitInquiry({
      customerName: 'Neha Deshmukh',
      phone: '+91 98200 55443',
      email: 'neha@example.com',
      notes: 'Medium: Acrylic on Canvas | Desired Size: 24" × 36"\nWarm saffron background portrait.',
      inquiryType: 'commission_or_print',
      artworkId: 'commission-custom',
      artworkTitle: 'Bespoke Commission (Acrylic on Canvas)',
      artworkDimensions: '24" × 36"',
      selectedFrameSKU: 'UNFRAMED',
      selectedFrameName: 'To Be Discussed',
      matboardWidth: 0,
      matboardColor: 'None',
      glazing: 'To Be Discussed',
      priceBreakdown: zeroBreakdown,
      totalPriceINR: 0,
    });

    const msg = buildWhatsAppInquiryMessage(commissionLead);
    expect(msg).not.toContain('₹0');
    expect(msg).not.toContain('Estimated Total: ₹0');
    expect(msg).toContain('Custom quote based on size and medium');
    expect(msg).toContain('Neha Deshmukh');
    expect(msg).toContain('Acrylic on Canvas');
    expect(msg).toContain('24" × 36"');
    expect(msg).toContain('Warm saffron background portrait.');
  });
});
