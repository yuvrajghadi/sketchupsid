import type { CustomerLead, LeadCreateInput, LeadStatus } from '../types/lead';
import { formatDimensions, formatINR } from '../utils/formatCurrency';
import { storageRepository } from './storageService';

export function buildWhatsAppInquiryMessage(lead: CustomerLead): string {
  const isCommission = lead.inquiryType === 'commission_or_print';
  const heading = isCommission
    ? 'Commission / Archival Print Inquiry'
    : 'Original Artwork & Custom Framing Inquiry';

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
    `- Artwork Base Price: ${formatINR(lead.priceBreakdown.artworkBasePriceINR)}`,
    `- Frame Molding: ${formatINR(lead.priceBreakdown.frameCostINR)}`,
    `- Matboard: ${formatINR(lead.priceBreakdown.matCostINR)}`,
    `- Glazing: ${formatINR(lead.priceBreakdown.glazingCostINR)}`,
    `*Estimated Total: ${formatINR(lead.totalPriceINR)}*`,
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

  exportAs(format: 'json' | 'csv'): string {
    return storageRepository.exportLeads(format);
  },
};
