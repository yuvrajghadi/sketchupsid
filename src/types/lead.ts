import type { PriceBreakdown } from './framing';

export type LeadStatus = 'new' | 'contacted';

export type InquiryType = 'acquisition' | 'commission_or_print';

export interface CustomerLead {
  id: string;
  createdAt: string;
  customerName: string;
  phone: string;
  email: string;
  notes: string;
  inquiryType: InquiryType;
  artworkId: string;
  artworkTitle: string;
  artworkDimensions: string;
  selectedFrameSKU: string;
  selectedFrameName: string;
  matboardWidth: number;
  matboardColor: string;
  glazing: string;
  printSize?: string;
  priceBreakdown: PriceBreakdown;
  totalPriceINR: number;
  status: LeadStatus;
}

export type LeadCreateInput = Omit<CustomerLead, 'id' | 'createdAt' | 'status'>;
