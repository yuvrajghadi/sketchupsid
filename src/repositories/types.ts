import type { Artwork, ArtworkCreateInput, ArtworkUpdateInput } from '../types/artwork';
import type { FrameCreateInput, FrameMolding, FrameUpdateInput } from '../types/framing';
import type { JournalCreateInput, JournalEntry, JournalUpdateInput } from '../types/journal';
import type { CustomerLead, LeadCreateInput, LeadStatus } from '../types/lead';
import type { ArtistSettings } from '../types/settings';
import type { ArtworkFilterOptions } from '../services/artworkService';
import type { JournalListOptions } from '../services/journalService';

export type InventoryTrackingMode = 'unique_original' | 'limited_edition' | 'unlimited_commission';

export interface InventoryTarget {
  artworkId?: string | null;
  printSizeId?: string | null;
}

export interface InventoryRecord {
  id: string;
  artworkId: string | null;
  printSizeId: string | null;
  sku: string | null;
  quantityAvailable: number;
  quantityReserved: number;
  quantitySold: number;
  trackingMode: InventoryTrackingMode;
  updatedAt: string;
}

export type InventoryCreateInput = Omit<InventoryRecord, 'id' | 'updatedAt'> & { id?: string };
export type InventoryUpdateInput = Partial<Omit<InventoryRecord, 'id'>>;

export interface CustomerRecord {
  id: string;
  authUserId: string | null;
  fullName: string;
  email: string | null;
  phone: string;
  emailVerifiedAt: string | null;
  phoneVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type CustomerCreateInput = Omit<
  CustomerRecord,
  'id' | 'createdAt' | 'updatedAt' | 'emailVerifiedAt' | 'phoneVerifiedAt'
> & {
  id?: string;
};
export type CustomerUpdateInput = Partial<Omit<CustomerRecord, 'id' | 'createdAt'>>;

export interface CustomerAddressRecord {
  id: string;
  customerId: string;
  recipientName: string;
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  postalCode: string;
  countryCode: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CustomerAddressCreateInput = Omit<
  CustomerAddressRecord,
  'id' | 'customerId' | 'createdAt' | 'updatedAt'
>;

export type OrderStatus =
  | 'pending_payment'
  | 'placed'
  | 'confirmed'
  | 'preparing'
  | 'ready_to_ship'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'rejected'
  | 'on_hold';

export type OrderPaymentStatus =
  | 'unpaid'
  | 'pending_online'
  | 'authorized'
  | 'captured'
  | 'failed'
  | 'pending_cod'
  | 'collected'
  | 'cod_failed'
  | 'refund_pending'
  | 'partially_refunded'
  | 'refunded';

export type OrderFulfillmentStatus =
  | 'unfulfilled'
  | 'preparing'
  | 'ready_to_ship'
  | 'shipped'
  | 'delivered'
  | 'returned';

export type OrderPaymentMethod = 'online' | 'cod';

export interface OrderItemSnapshot {
  id: string;
  artworkId: string | null;
  printSizeId: string | null;
  itemType: 'original' | 'print_edition' | 'commission';
  titleSnapshot: string;
  descriptionSnapshot: string | null;
  skuSnapshot: string | null;
  quantity: number;
  unitPricePaise: number;
  framingPricePaise: number;
  itemTotalPaise: number;
  framingSnapshot?: Record<string, unknown> | null;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  customerId: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  fulfillmentStatus: OrderFulfillmentStatus;
  paymentMethod: OrderPaymentMethod;
  currencyCode: 'INR';
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  shippingPaise: number;
  codFeePaise: number;
  totalPaise: number;
  customerNote: string | null;
  adminNote: string | null;
  addressSnapshot: Record<string, unknown>;
  items: OrderItemSnapshot[];
  expiresAt: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type OrderCreateInput = Omit<
  OrderRecord,
  'id' | 'orderNumber' | 'createdAt' | 'updatedAt' | 'confirmedAt' | 'cancelledAt'
> & {
  id?: string;
  orderNumber?: string;
};

export type OrderUpdateInput = Partial<
  Pick<
    OrderRecord,
    'status' | 'paymentStatus' | 'fulfillmentStatus' | 'adminNote' | 'confirmedAt' | 'cancelledAt'
  >
>;

export interface OrderFilterOptions {
  customerId?: string;
  status?: OrderStatus;
  paymentStatus?: OrderPaymentStatus;
}

export type {
  Artwork,
  ArtworkCreateInput,
  ArtworkFilterOptions,
  ArtworkUpdateInput,
  ArtistSettings,
  CustomerLead,
  FrameCreateInput,
  FrameMolding,
  FrameUpdateInput,
  JournalCreateInput,
  JournalEntry,
  JournalListOptions,
  JournalUpdateInput,
  LeadCreateInput,
  LeadStatus,
};
