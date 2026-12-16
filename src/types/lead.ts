import type { PriceBreakdown } from './framing';

export type LeadStatus =
  | 'new'
  | 'contacted'
  | 'awaiting_customer'
  | 'quoted'
  | 'converted'
  | 'closed'
  | 'spam';

export const ALL_LEAD_STATUSES: readonly LeadStatus[] = [
  'new',
  'contacted',
  'awaiting_customer',
  'quoted',
  'converted',
  'closed',
  'spam',
] as const;

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  awaiting_customer: 'Awaiting Customer',
  quoted: 'Quoted',
  converted: 'Converted',
  closed: 'Closed',
  spam: 'Spam',
};

export type InquiryType = 'acquisition' | 'commission_or_print' | 'general';

export interface CustomerLead {
  id: string;
  inquiryNumber?: string;
  createdAt: string;
  updatedAt?: string;
  customerId?: string;
  customerName: string;
  phone: string;
  email: string;
  notes: string;
  internalNotes?: string;
  inquiryType: InquiryType;
  artworkId: string;
  artworkTitle: string;
  artworkDimensions: string;
  mediumRequest?: string;
  requestedWidth?: number;
  requestedHeight?: number;
  selectedFrameSKU: string;
  selectedFrameName: string;
  matboardWidth: number;
  matboardColor: string;
  glazing: string;
  printSize?: string;
  priceBreakdown: PriceBreakdown;
  totalPriceINR: number;
  status: LeadStatus;
  idempotencyKey?: string;
}

export type LeadCreateInput = Omit<
  CustomerLead,
  'id' | 'createdAt' | 'updatedAt' | 'status' | 'inquiryNumber' | 'internalNotes' | 'customerId'
> & {
  source?: 'website' | 'whatsapp' | 'other';
};
