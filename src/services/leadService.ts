import type { CustomerLead, LeadCreateInput, LeadStatus } from '../types/lead';
import { formatDimensions, formatINR } from '../utils/formatCurrency';
import { storageRepository } from './storageService';

export function buildWhatsAppInquiryMessage(lead: CustomerLead): string {
  const isCustomCommission =
    lead.artworkId === 'commission-custom' ||
    (lead.inquiryType === 'commission_or_print' &&
      lead.selectedFrameSKU === 'UNFRAMED' &&
      lead.totalPriceINR === 0);

  if (isCustomCommission) {
    const mediumMatch = lead.artworkTitle.match(/^Bespoke Commission \((.+)\)$/);
    const requestedMedium = mediumMatch ? mediumMatch[1] : lead.artworkTitle;
    const cleanedBrief = lead.notes
      .replace(/^Medium:[^\n]*\n?/, '')
      .trim();

    const commissionLines = [
      "*Sid's Artverse — Custom Commission Inquiry*",
      `Reference ID: ${lead.id}`,
      '',
      `*Collector:* ${lead.customerName}`,
      `*Phone:* ${lead.phone}`,
      lead.email ? `*Email:* ${lead.email}` : null,
      '',
      `*Requested Medium:* ${requestedMedium}`,
      `*Requested Dimensions:* ${lead.artworkDimensions}`,
      'Pricing: Custom quote based on size and medium.',
      cleanedBrief ? '' : null,
      cleanedBrief ? `*Creative Brief:* ${cleanedBrief}` : null,
    ].filter((line): line is string => line !== null);

    return commissionLines.join('\n');
  }

  const isCommission = lead.inquiryType === 'commission_or_print';
  const heading = isCommission
    ? "Sid's Artverse — Commission / Archival Print Inquiry"
    : "Sid's Artverse — Original Artwork & Custom Framing Inquiry";

  const isSoldCommissionRef = isCommission && lead.priceBreakdown.artworkBasePriceINR === 0;

  const lines = [
    `*${heading}*`,
    `Reference ID: ${lead.id}`,
    '',
    `*Collector:* ${lead.customerName}`,
    `*Phone:* ${lead.phone}`,
    lead.email ? `*Email:* ${lead.email}` : null,
    '',
    `*Artwork:* ${lead.artworkTitle}`,
    `*Format / Selection:* ${lead.printSize ? `Fine Art Print (${lead.printSize})` : 'Original Work'}`,
    `*Artwork Dimensions:* ${lead.artworkDimensions}`,
    '',
    `*Framing Configuration:*`,
    `- Frame: ${lead.selectedFrameName} (SKU: ${lead.selectedFrameSKU})`,
    `- Matboard: ${lead.matboardWidth > 0 ? `${lead.matboardWidth}" (${lead.matboardColor})` : 'None'}`,
    `- Glazing: ${lead.glazing}`,
    `- Outer Framed Dimensions: ${formatDimensions(
      lead.priceBreakdown.outerWidthInches,
      lead.priceBreakdown.outerHeightInches
    )}`,
    '',
    `*Quotation Breakdown:*`,
    isSoldCommissionRef
      ? '- Artwork / Commission Quote: Discussed with Artist'
      : `- Artwork Base Price: ${formatINR(lead.priceBreakdown.artworkBasePriceINR)}`,
    `- Frame Molding: ${formatINR(lead.priceBreakdown.frameCostINR)}`,
    `- Matboard: ${formatINR(lead.priceBreakdown.matCostINR)}`,
    `- Glazing: ${formatINR(lead.priceBreakdown.glazingCostINR)}`,
    isSoldCommissionRef
      ? `*Estimated Framing Reference: ${formatINR(lead.totalPriceINR)}*`
      : `*Estimated Total: ${formatINR(lead.totalPriceINR)}*`,
  ].filter((line): line is string => line !== null);

  if (lead.notes.trim()) {
    lines.push('', `*Additional Notes:* ${lead.notes.trim()}`);
  }

  return lines.join('\n');
}

export function normalizeWhatsAppDigits(rawNumber: string): string {
  return rawNumber.replace(/[^\d]/g, '');
}

export function buildWhatsAppUrl(whatsappNumber: string, lead: CustomerLead): string | null {
  const digits = normalizeWhatsAppDigits(whatsappNumber);
  if (digits.length < 8) {
    return null;
  }
  const message = buildWhatsAppInquiryMessage(lead);
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export const leadService = {
  list(): CustomerLead[] {
    return storageRepository.getLeads();
  },

  submitInquiry(input: LeadCreateInput): CustomerLead {
    return storageRepository.saveLead(input);
  },

  setStatus(id: string, status: LeadStatus): CustomerLead | null {
    return storageRepository.updateLeadStatus(id, status);
  },

  update(
    id: string,
    patch: { status?: LeadStatus; internalNotes?: string }
  ): CustomerLead | null {
    if (storageRepository.updateLead) {
      return storageRepository.updateLead(id, patch);
    }
    if (patch.status !== undefined) {
      return storageRepository.updateLeadStatus(id, patch.status);
    }
    return this.list().find((item) => item.id === id) ?? null;
  },

  exportAs(format: 'json' | 'csv'): string {
    return storageRepository.exportLeads(format);
  },
};
