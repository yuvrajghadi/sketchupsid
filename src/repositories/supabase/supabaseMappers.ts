import type {
  Artwork,
  ArtworkCreateInput,
  ArtworkMedium,
  ArtworkStatus,
  ArtworkUpdateInput,
  PrintSizeOption,
} from '../../types/artwork';
import type { FrameCreateInput, FrameMolding, FrameStyle, FrameUpdateInput, GrainPattern } from '../../types/framing';
import type { JournalCreateInput, JournalEntry, JournalStatus, JournalUpdateInput } from '../../types/journal';
import { ALL_LEAD_STATUSES, type CustomerLead, type InquiryType, type LeadCreateInput, type LeadStatus } from '../../types/lead';
import { createValidationError } from '../errors';
import type { ArtistSettings } from '../../types/settings';
import { inrToPaise, nullableInrToPaise, paiseToWholeInr } from '../../utils/money';
import type {
  CustomerAddressCreateInput,
  CustomerAddressRecord,
  CustomerCreateInput,
  CustomerRecord,
  CustomerUpdateInput,
  InventoryCreateInput,
  InventoryRecord,
  InventoryTrackingMode,
  OrderCreateInput,
  OrderFulfillmentStatus,
  OrderItemSnapshot,
  OrderPaymentMethod,
  OrderPaymentStatus,
  OrderRecord,
  OrderStatus,
} from '../types';

export interface DbArtworkRow {
  id: string;
  legacy_id: string | null;
  slug: string;
  title: string;
  description: string | null;
  artist_name: string;
  provenance: string;
  medium: string | null;
  category: string | null;
  width_inches: number | string | null;
  height_inches: number | string | null;
  depth_inches: number | string | null;
  year: number | null;
  base_price_paise: number | null;
  availability_status: 'available' | 'reserved' | 'sold' | 'commission_only' | 'unavailable';
  is_stretched_canvas: boolean;
  is_provisional: boolean;
  is_featured: boolean;
  is_archived: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface DbPublicArtworkImageRow {
  id: string;
  artwork_id: string;
  display_path: string | null;
  thumbnail_path: string | null;
  alt_text: string | null;
  natural_width: number | null;
  natural_height: number | null;
  sort_order: number;
  created_at: string;
  version?: number;
}

export interface DbPrintSizeRow {
  id: string;
  artwork_id: string;
  code: string;
  label: string;
  width_inches: number | string;
  height_inches: number | string;
  price_paise: number;
  edition_limit: number | null;
  is_active: boolean;
  sort_order: number;
}

export interface DbFrameProfileRow {
  id: string;
  legacy_id: string | null;
  sku: string;
  name: string;
  description: string | null;
  style: string;
  material: string | null;
  finish: string | null;
  border_width_inches: number | string;
  depth_inches: number | string;
  primary_color_hex: string;
  secondary_color_hex: string;
  grain_pattern: string;
  is_floater: boolean;
  compatible_with_canvas: boolean;
  price_per_running_foot_paise: number;
  is_active: boolean;
  sort_order: number;
}

export interface DbStudioSettingsRow {
  id: number;
  studio_name?: string;
  artist_name: string;
  display_artist_name: string;
  studio_title: string;
  tagline: string;
  hero_headline: string;
  artist_biography: string;
  artist_philosophy: string;
  painting_techniques: string;
  exhibition_info: string;
  artist_portrait_path: string;
  whatsapp_number: string | null;
  email: string;
  instagram_url: string;
  location: string;
  checkout_enabled?: boolean;
}

export interface DbJournalEntryRow {
  id: string;
  legacy_id: string | null;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  tags: string[];
  status: JournalStatus;
  cover_image_path: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbInquiryRow {
  id: string;
  inquiry_number: string;
  legacy_id: string | null;
  customer_id: string | null;
  inquiry_type: 'artwork' | 'custom_framing' | 'commission' | 'general';
  artwork_id: string | null;
  status: string;
  subject: string | null;
  message: string;
  medium_request: string | null;
  requested_width: number | string | null;
  requested_height: number | string | null;
  source: string;
  internal_notes: string | null;
  created_at: string;
  updated_at: string;
  customers?: {
    full_name: string;
    email: string | null;
    phone: string;
  } | null;
  inquiry_framing_configs?: Array<{
    configuration_snapshot: Record<string, unknown>;
    estimated_total_paise: number | null;
  }>;
}

export interface DbInventoryRow {
  id: string;
  artwork_id: string | null;
  print_size_id: string | null;
  sku: string | null;
  quantity_available: number;
  quantity_reserved: number;
  quantity_sold: number;
  tracking_mode: InventoryTrackingMode;
  updated_at: string;
}

export interface DbCustomerRow {
  id: string;
  auth_user_id: string | null;
  full_name: string;
  email: string | null;
  phone: string;
  email_verified_at: string | null;
  phone_verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbCustomerAddressRow {
  id: string;
  customer_id: string;
  recipient_name: string;
  phone: string;
  address_line_1: string;
  address_line_2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  postal_code: string;
  country_code: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface DbOrderItemRow {
  id: string;
  order_id: string;
  artwork_id: string | null;
  print_size_id: string | null;
  item_type: 'original' | 'print_edition' | 'commission';
  title_snapshot: string;
  description_snapshot: string | null;
  sku_snapshot: string | null;
  quantity: number;
  unit_price_paise: number;
  framing_price_paise: number;
  item_total_paise: number;
}

export interface DbOrderRow {
  id: string;
  order_number: string;
  customer_id: string;
  status: OrderStatus;
  payment_status: OrderPaymentStatus;
  fulfillment_status: OrderFulfillmentStatus;
  payment_method: OrderPaymentMethod;
  currency_code: 'INR';
  subtotal_paise: number;
  discount_paise: number;
  tax_paise: number;
  shipping_paise: number;
  cod_fee_paise: number;
  total_paise: number;
  customer_note: string | null;
  admin_note: string | null;
  address_snapshot: Record<string, unknown>;
  expires_at: string | null;
  confirmed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  order_items?: DbOrderItemRow[];
}

function toNumberOrZero(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function mapAvailabilityToDomain(
  availability: DbArtworkRow['availability_status'],
  printSizes: PrintSizeOption[],
  basePricePaise: number | null
): ArtworkStatus {
  if (availability === 'sold') return 'sold';
  if (printSizes.length > 0 && basePricePaise === null) return 'print_edition';
  return 'available';
}

export function mapPrintSizeRowToDomain(row: DbPrintSizeRow): PrintSizeOption {
  return {
    id: row.code || row.id,
    label: row.label,
    widthInches: toNumberOrZero(row.width_inches),
    heightInches: toNumberOrZero(row.height_inches),
    priceINR: paiseToWholeInr(row.price_paise),
  };
}

export function mapArtworkRowToDomain(
  row: DbArtworkRow,
  images: DbPublicArtworkImageRow[] = [],
  printRows: DbPrintSizeRow[] = [],
  resolvePublicUrl?: (path: string | null | undefined) => string
): Artwork {
  const sortedImages = [...images].sort((a, b) => a.sort_order - b.sort_order);
  const primaryImage = sortedImages[0];
  const resolveUrl = resolvePublicUrl ?? ((path: string | null | undefined) => path ?? '');
  const resolvedDisplay = resolveUrl(primaryImage?.display_path);
  const resolvedThumb = resolveUrl(primaryImage?.thumbnail_path);
  const printSizes = [...printRows]
    .filter((p) => p.is_active)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map(mapPrintSizeRowToDomain);

  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    artistName: row.artist_name,
    medium: (row.medium ?? 'Mixed Media') as ArtworkMedium,
    year: row.year ?? new Date(row.created_at).getFullYear(),
    widthInches: toNumberOrZero(row.width_inches),
    heightInches: toNumberOrZero(row.height_inches),
    depthInches: toNumberOrZero(row.depth_inches),
    basePriceINR: row.base_price_paise !== null ? paiseToWholeInr(row.base_price_paise) : 0,
    status: mapAvailabilityToDomain(row.availability_status, printSizes, row.base_price_paise),
    isStretchedCanvas: row.is_stretched_canvas,
    imageUrl: resolvedDisplay || resolvedThumb || '',
    ...(resolvedThumb ? { thumbnailUrl: resolvedThumb } : {}),
    ...(primaryImage?.id ? { primaryImageId: primaryImage.id } : {}),
    ...(typeof primaryImage?.version === 'number' ? { primaryImageVersion: primaryImage.version } : {}),
    description: row.description ?? '',
    provenance: row.provenance,
    printSizes: printSizes.length > 0 ? printSizes : undefined,
    featured: row.is_featured,
    category: row.category ?? undefined,
    isProvisional: row.is_provisional,
  };
}

export function mapArtworkCreateToDb(input: ArtworkCreateInput): Record<string, unknown> {
  const isPrintEdition = input.status === 'print_edition' && (input.printSizes?.length ?? 0) > 0;
  const availability =
    input.status === 'sold'
      ? 'sold'
      : input.status === 'print_edition'
        ? 'available'
        : input.status;

  return {
    legacy_id: input.id ?? null,
    slug: input.slug,
    title: input.title,
    description: input.description || null,
    artist_name: input.artistName || 'Siddhesh Gaonkar',
    provenance: input.provenance ?? '',
    medium: input.medium || null,
    category: input.category ?? null,
    width_inches: input.widthInches > 0 ? input.widthInches : null,
    height_inches: input.heightInches > 0 ? input.heightInches : null,
    depth_inches: input.depthInches > 0 ? input.depthInches : null,
    year: input.year ?? null,
    base_price_paise: isPrintEdition ? null : nullableInrToPaise(input.basePriceINR),
    availability_status: availability,
    is_stretched_canvas: input.isStretchedCanvas,
    is_provisional: input.isProvisional ?? true,
    is_featured: input.featured ?? false,
  };
}

export function mapArtworkPatchToDb(patch: ArtworkUpdateInput): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};
  if (patch.slug !== undefined) mapped.slug = patch.slug;
  if (patch.title !== undefined) mapped.title = patch.title;
  if (patch.description !== undefined) mapped.description = patch.description;
  if (patch.artistName !== undefined) mapped.artist_name = patch.artistName;
  if (patch.provenance !== undefined) mapped.provenance = patch.provenance;
  if (patch.medium !== undefined) mapped.medium = patch.medium;
  if (patch.category !== undefined) mapped.category = patch.category;
  if (patch.widthInches !== undefined) mapped.width_inches = patch.widthInches > 0 ? patch.widthInches : null;
  if (patch.heightInches !== undefined) mapped.height_inches = patch.heightInches > 0 ? patch.heightInches : null;
  if (patch.depthInches !== undefined) mapped.depth_inches = patch.depthInches > 0 ? patch.depthInches : null;
  if (patch.year !== undefined) mapped.year = patch.year;
  if (patch.status === 'print_edition') {
    mapped.availability_status = 'available';
    mapped.base_price_paise = null;
  } else {
    if (patch.basePriceINR !== undefined) {
      mapped.base_price_paise = nullableInrToPaise(patch.basePriceINR);
    }
    if (patch.status !== undefined) {
      mapped.availability_status = patch.status === 'sold' ? 'sold' : 'available';
    }
  }
  if (patch.isStretchedCanvas !== undefined) mapped.is_stretched_canvas = patch.isStretchedCanvas;
  if (patch.isProvisional !== undefined) mapped.is_provisional = patch.isProvisional;
  if (patch.featured !== undefined) mapped.is_featured = patch.featured;
  return mapped;
}

export function mapFrameRowToDomain(row: DbFrameProfileRow): FrameMolding {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    style: row.style as FrameStyle,
    borderWidthInches: toNumberOrZero(row.border_width_inches),
    depthInches: toNumberOrZero(row.depth_inches),
    pricePerRunningFootINR: paiseToWholeInr(row.price_per_running_foot_paise),
    primaryColorHex: row.primary_color_hex,
    secondaryColorHex: row.secondary_color_hex,
    grainPattern: row.grain_pattern as GrainPattern,
    isFloater: row.is_floater,
    compatibleWithCanvas: row.compatible_with_canvas,
    description: row.description ?? undefined,
  };
}

export function mapFrameCreateToDb(input: FrameCreateInput): Record<string, unknown> {
  return {
    legacy_id: input.id ?? null,
    sku: input.sku,
    name: input.name,
    description: input.description ?? null,
    style: input.style,
    border_width_inches: input.borderWidthInches,
    depth_inches: input.depthInches,
    primary_color_hex: input.primaryColorHex,
    secondary_color_hex: input.secondaryColorHex,
    grain_pattern: input.grainPattern,
    is_floater: input.isFloater,
    compatible_with_canvas: input.compatibleWithCanvas,
    price_per_running_foot_paise: inrToPaise(input.pricePerRunningFootINR),
  };
}

export function mapFramePatchToDb(patch: FrameUpdateInput): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};
  if (patch.sku !== undefined) mapped.sku = patch.sku;
  if (patch.name !== undefined) mapped.name = patch.name;
  if (patch.description !== undefined) mapped.description = patch.description;
  if (patch.style !== undefined) mapped.style = patch.style;
  if (patch.borderWidthInches !== undefined) mapped.border_width_inches = patch.borderWidthInches;
  if (patch.depthInches !== undefined) mapped.depth_inches = patch.depthInches;
  if (patch.primaryColorHex !== undefined) mapped.primary_color_hex = patch.primaryColorHex;
  if (patch.secondaryColorHex !== undefined) mapped.secondary_color_hex = patch.secondaryColorHex;
  if (patch.grainPattern !== undefined) mapped.grain_pattern = patch.grainPattern;
  if (patch.isFloater !== undefined) mapped.is_floater = patch.isFloater;
  if (patch.compatibleWithCanvas !== undefined) mapped.compatible_with_canvas = patch.compatibleWithCanvas;
  if (patch.pricePerRunningFootINR !== undefined) {
    mapped.price_per_running_foot_paise = inrToPaise(patch.pricePerRunningFootINR);
  }
  return mapped;
}

export function mapSettingsRowToDomain(
  row: DbStudioSettingsRow,
  resolvePublicUrl?: (path: string | null | undefined) => string
): ArtistSettings {
  const resolveUrl = resolvePublicUrl ?? ((path: string | null | undefined) => path ?? '');
  return {
    artistName: row.studio_name ?? row.artist_name,
    displayArtistName: row.display_artist_name,
    studioTitle: row.studio_title,
    tagline: row.tagline,
    heroHeadline: row.hero_headline,
    artistBiography: row.artist_biography,
    artistPhilosophy: row.artist_philosophy,
    paintingTechniques: row.painting_techniques,
    exhibitionInfo: row.exhibition_info,
    artistPortraitUrl: resolveUrl(row.artist_portrait_path),
    whatsappNumber: row.whatsapp_number ?? '',
    email: row.email ?? '',
    instagramUrl: row.instagram_url ?? '',
    location: row.location,
  };
}

export function mapSettingsPatchToDb(patch: Partial<ArtistSettings>): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};
  if (patch.artistName !== undefined) mapped.studio_name = patch.artistName;
  if (patch.displayArtistName !== undefined) {
    mapped.display_artist_name = patch.displayArtistName;
    mapped.artist_name = patch.displayArtistName;
  }
  if (patch.studioTitle !== undefined) mapped.studio_title = patch.studioTitle;
  if (patch.tagline !== undefined) mapped.tagline = patch.tagline;
  if (patch.heroHeadline !== undefined) mapped.hero_headline = patch.heroHeadline;
  if (patch.artistBiography !== undefined) mapped.artist_biography = patch.artistBiography;
  if (patch.artistPhilosophy !== undefined) mapped.artist_philosophy = patch.artistPhilosophy;
  if (patch.paintingTechniques !== undefined) mapped.painting_techniques = patch.paintingTechniques;
  if (patch.exhibitionInfo !== undefined) mapped.exhibition_info = patch.exhibitionInfo;
  if (patch.artistPortraitUrl !== undefined) mapped.artist_portrait_path = patch.artistPortraitUrl;
  if (patch.whatsappNumber !== undefined) mapped.whatsapp_number = patch.whatsappNumber || null;
  if (patch.email !== undefined) mapped.email = patch.email;
  if (patch.instagramUrl !== undefined) mapped.instagram_url = patch.instagramUrl;
  if (patch.location !== undefined) mapped.location = patch.location;
  return mapped;
}

export function mapJournalRowToDomain(
  row: DbJournalEntryRow,
  resolvePublicUrl?: (path: string | null | undefined) => string
): JournalEntry {
  const resolveUrl = resolvePublicUrl ?? ((path: string | null | undefined) => path ?? '');
  const resolvedCover = row.cover_image_path ? resolveUrl(row.cover_image_path) : '';
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    excerpt: row.excerpt,
    content: row.content,
    coverImageUrl: resolvedCover || undefined,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at ?? undefined,
    tags: Array.isArray(row.tags) ? row.tags : [],
  };
}

export function mapJournalCreateToDb(input: JournalCreateInput, slug: string): Record<string, unknown> {
  const status: JournalStatus = input.status ?? 'draft';
  return {
    slug,
    title: input.title.trim(),
    excerpt: (input.excerpt ?? '').trim(),
    content: input.content.trim(),
    cover_image_path: input.coverImageUrl ?? null,
    status,
    published_at: status === 'published' ? new Date().toISOString() : null,
    tags: input.tags ?? [],
  };
}

export function mapJournalPatchToDb(patch: JournalUpdateInput): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};
  if (patch.title !== undefined) mapped.title = patch.title.trim();
  if (patch.slug !== undefined) mapped.slug = patch.slug.trim();
  if (patch.excerpt !== undefined) mapped.excerpt = patch.excerpt.trim();
  if (patch.content !== undefined) mapped.content = patch.content.trim();
  if (patch.coverImageUrl !== undefined) mapped.cover_image_path = patch.coverImageUrl || null;
  if (patch.status !== undefined) {
    mapped.status = patch.status;
    mapped.published_at = patch.status === 'published' ? (patch.publishedAt ?? new Date().toISOString()) : null;
  }
  if (patch.tags !== undefined) mapped.tags = patch.tags;
  return mapped;
}

const INQUIRY_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeInquiryArtworkUuid(artworkId: string | null | undefined): string | null {
  if (!artworkId) return null;
  const trimmed = artworkId.trim();
  if (!trimmed || trimmed === 'commission' || trimmed === 'commission-custom') {
    return null;
  }
  if (!INQUIRY_UUID_REGEX.test(trimmed)) {
    throw createValidationError('artworkId must be a valid artwork UUID or commission inquiry.');
  }
  return trimmed.toLowerCase();
}

export function mapInquiryRowToDomain(row: DbInquiryRow): CustomerLead {
  const config = row.inquiry_framing_configs?.[0];
  const snapshot = (config?.configuration_snapshot ?? {}) as Record<string, unknown>;
  const estimatedPaise =
    config?.estimated_total_paise !== null && config?.estimated_total_paise !== undefined
      ? config.estimated_total_paise
      : null;

  const emptyBreakdown = {
    artworkBasePriceINR: 0,
    perimeterFeet: 0,
    billedPerimeterFeet: 0,
    frameCostINR: 0,
    matAreaSqFt: 0,
    matCostINR: 0,
    glazingAreaSqFt: 0,
    glazingCostINR: 0,
    outerWidthInches: 0,
    outerHeightInches: 0,
    framingSubtotalINR: 0,
    totalPriceINR: estimatedPaise !== null ? paiseToWholeInr(estimatedPaise) : 0,
  };

  const inquiryType: InquiryType =
    row.inquiry_type === 'commission'
      ? 'commission_or_print'
      : row.inquiry_type === 'general'
        ? 'general'
        : 'acquisition';

  const leadStatus: LeadStatus = (ALL_LEAD_STATUSES as readonly string[]).includes(row.status)
    ? (row.status as LeadStatus)
    : 'new';

  const fallbackArtworkId =
    inquiryType === 'commission_or_print'
      ? 'commission-custom'
      : inquiryType === 'general'
        ? 'general-inquiry'
        : 'archived-artwork';

  return {
    id: row.id,
    inquiryNumber: row.inquiry_number,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    customerId: row.customer_id ?? undefined,
    customerName: row.customers?.full_name ?? '',
    phone: row.customers?.phone ?? '',
    email: row.customers?.email ?? '',
    notes: row.message,
    internalNotes: row.internal_notes ?? '',
    inquiryType,
    artworkId: row.artwork_id ?? fallbackArtworkId,
    artworkTitle: row.subject ?? 'Artwork Inquiry',
    artworkDimensions:
      row.requested_width && row.requested_height
        ? `${row.requested_width}" × ${row.requested_height}"`
        : String(snapshot.artworkDimensions ?? ''),
    mediumRequest: row.medium_request ?? undefined,
    requestedWidth:
      row.requested_width !== null && row.requested_width !== undefined
        ? toNumberOrZero(row.requested_width)
        : undefined,
    requestedHeight:
      row.requested_height !== null && row.requested_height !== undefined
        ? toNumberOrZero(row.requested_height)
        : undefined,
    selectedFrameSKU: String(snapshot.selectedFrameSKU ?? 'UNFRAMED'),
    selectedFrameName: String(snapshot.selectedFrameName ?? 'No Frame'),
    matboardWidth: Number(snapshot.matboardWidth ?? 0),
    matboardColor: String(snapshot.matboardColor ?? 'museum-white'),
    glazing: String(snapshot.glazing ?? 'none'),
    printSize: typeof snapshot.printSize === 'string' ? snapshot.printSize : undefined,
    priceBreakdown:
      (snapshot.priceBreakdown as CustomerLead['priceBreakdown'] | undefined) ?? emptyBreakdown,
    totalPriceINR: estimatedPaise !== null ? paiseToWholeInr(estimatedPaise) : 0,
    status: leadStatus,
  };
}

export function mapLeadCreateToFramingSnapshot(input: LeadCreateInput): {
  configurationSnapshot: Record<string, unknown>;
  estimatedTotalPaise: number;
} {
  return {
    configurationSnapshot: {
      artworkDimensions: input.artworkDimensions,
      selectedFrameSKU: input.selectedFrameSKU,
      selectedFrameName: input.selectedFrameName,
      matboardWidth: input.matboardWidth,
      matboardColor: input.matboardColor,
      glazing: input.glazing,
      ...(input.printSize ? { printSize: input.printSize } : {}),
      priceBreakdown: input.priceBreakdown,
    },
    estimatedTotalPaise: Math.max(0, inrToPaise(input.totalPriceINR)),
  };
}

export function mapLeadCreateToDbInquiry(input: LeadCreateInput, inquiryNumber: string): Record<string, unknown> {
  const artworkUuid = normalizeInquiryArtworkUuid(input.artworkId);
  return {
    inquiry_number: inquiryNumber,
    inquiry_type:
      input.inquiryType === 'commission_or_print'
        ? 'commission'
        : input.inquiryType === 'general'
          ? 'general'
          : 'artwork',
    artwork_id: artworkUuid,
    status: 'new',
    subject: input.artworkTitle,
    message: input.notes?.trim() || `Inquiry for ${input.artworkTitle}`,
    medium_request: input.mediumRequest ?? null,
    requested_width: input.requestedWidth ?? null,
    requested_height: input.requestedHeight ?? null,
    source: input.source ?? 'website',
  };
}

export function mapLeadCreateToSubmissionPayload(input: LeadCreateInput): Record<string, unknown> {
  const artworkUuid = normalizeInquiryArtworkUuid(input.artworkId);
  return {
    customerName: input.customerName.trim(),
    phone: input.phone.trim(),
    email: input.email?.trim() || undefined,
    inquiryType: input.inquiryType,
    artworkId: artworkUuid,
    artworkTitle: input.artworkTitle,
    subject: input.artworkTitle,
    notes: input.notes?.trim() || undefined,
    mediumRequest: input.mediumRequest,
    requestedWidth: input.requestedWidth,
    requestedHeight: input.requestedHeight,
    artworkDimensions: input.artworkDimensions,
    selectedFrameSKU: input.selectedFrameSKU,
    selectedFrameName: input.selectedFrameName,
    matboardWidth: input.matboardWidth,
    matboardColor: input.matboardColor,
    glazing: input.glazing,
    printSize: input.printSize,
    priceBreakdown: input.priceBreakdown,
    totalPriceINR: input.totalPriceINR,
    source: input.source ?? 'website',
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
  };
}

export function mapInventoryRowToDomain(row: DbInventoryRow): InventoryRecord {
  return {
    id: row.id,
    artworkId: row.artwork_id,
    printSizeId: row.print_size_id,
    sku: row.sku,
    quantityAvailable: row.quantity_available,
    quantityReserved: row.quantity_reserved,
    quantitySold: row.quantity_sold,
    trackingMode: row.tracking_mode,
    updatedAt: row.updated_at,
  };
}

export function mapInventoryCreateToDb(input: InventoryCreateInput): Record<string, unknown> {
  return {
    artwork_id: input.artworkId,
    print_size_id: input.printSizeId,
    sku: input.sku,
    quantity_available: input.quantityAvailable,
    quantity_reserved: input.quantityReserved,
    quantity_sold: input.quantitySold,
    tracking_mode: input.trackingMode,
  };
}

export function mapCustomerRowToDomain(row: DbCustomerRow): CustomerRecord {
  return {
    id: row.id,
    authUserId: row.auth_user_id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    emailVerifiedAt: row.email_verified_at,
    phoneVerifiedAt: row.phone_verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapCustomerCreateToDb(input: CustomerCreateInput): Record<string, unknown> {
  return {
    auth_user_id: input.authUserId,
    full_name: input.fullName.trim(),
    email: input.email ? input.email.trim() : null,
    phone: input.phone.trim(),
  };
}

export function mapCustomerPatchToDb(patch: CustomerUpdateInput): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};
  if (patch.authUserId !== undefined) mapped.auth_user_id = patch.authUserId;
  if (patch.fullName !== undefined) mapped.full_name = patch.fullName.trim();
  if (patch.email !== undefined) mapped.email = patch.email ? patch.email.trim() : null;
  if (patch.phone !== undefined) mapped.phone = patch.phone.trim();
  if (patch.emailVerifiedAt !== undefined) mapped.email_verified_at = patch.emailVerifiedAt;
  if (patch.phoneVerifiedAt !== undefined) mapped.phone_verified_at = patch.phoneVerifiedAt;
  return mapped;
}

export function mapAddressRowToDomain(row: DbCustomerAddressRow): CustomerAddressRecord {
  return {
    id: row.id,
    customerId: row.customer_id,
    recipientName: row.recipient_name,
    phone: row.phone,
    addressLine1: row.address_line_1,
    addressLine2: row.address_line_2,
    landmark: row.landmark,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
    countryCode: row.country_code,
    isDefault: row.is_default,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapAddressCreateToDb(
  customerId: string,
  input: CustomerAddressCreateInput
): Record<string, unknown> {
  return {
    customer_id: customerId,
    recipient_name: input.recipientName.trim(),
    phone: input.phone.trim(),
    address_line_1: input.addressLine1.trim(),
    address_line_2: input.addressLine2,
    landmark: input.landmark,
    city: input.city.trim(),
    state: input.state.trim(),
    postal_code: input.postalCode.trim(),
    country_code: input.countryCode || 'IN',
    is_default: input.isDefault,
  };
}

export function mapOrderItemRowToDomain(row: DbOrderItemRow): OrderItemSnapshot {
  return {
    id: row.id,
    artworkId: row.artwork_id,
    printSizeId: row.print_size_id,
    itemType: row.item_type,
    titleSnapshot: row.title_snapshot,
    descriptionSnapshot: row.description_snapshot,
    skuSnapshot: row.sku_snapshot,
    quantity: row.quantity,
    unitPricePaise: row.unit_price_paise,
    framingPricePaise: row.framing_price_paise,
    itemTotalPaise: row.item_total_paise,
  };
}

export function mapOrderRowToDomain(row: DbOrderRow): OrderRecord {
  return {
    id: row.id,
    orderNumber: row.order_number,
    customerId: row.customer_id,
    status: row.status,
    paymentStatus: row.payment_status,
    fulfillmentStatus: row.fulfillment_status,
    paymentMethod: row.payment_method,
    currencyCode: row.currency_code,
    subtotalPaise: row.subtotal_paise,
    discountPaise: row.discount_paise,
    taxPaise: row.tax_paise,
    shippingPaise: row.shipping_paise,
    codFeePaise: row.cod_fee_paise,
    totalPaise: row.total_paise,
    customerNote: row.customer_note,
    adminNote: row.admin_note,
    addressSnapshot: row.address_snapshot,
    items: (row.order_items ?? []).map(mapOrderItemRowToDomain),
    expiresAt: row.expires_at,
    confirmedAt: row.confirmed_at,
    cancelledAt: row.cancelled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapOrderCreateToDb(input: OrderCreateInput, orderNumber: string): Record<string, unknown> {
  return {
    order_number: orderNumber,
    customer_id: input.customerId,
    status: input.status,
    payment_status: input.paymentStatus,
    fulfillment_status: input.fulfillmentStatus,
    payment_method: input.paymentMethod,
    currency_code: input.currencyCode,
    subtotal_paise: input.subtotalPaise,
    discount_paise: input.discountPaise,
    tax_paise: input.taxPaise,
    shipping_paise: input.shippingPaise,
    cod_fee_paise: input.codFeePaise,
    total_paise: input.totalPaise,
    customer_note: input.customerNote,
    admin_note: input.adminNote,
    address_snapshot: input.addressSnapshot,
    expires_at: input.expiresAt,
  };
}
