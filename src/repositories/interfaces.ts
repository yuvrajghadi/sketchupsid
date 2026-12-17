import type {
  Artwork,
  ArtworkCreateInput,
  ArtworkFilterOptions,
  ArtworkUpdateInput,
  ArtistSettings,
  CustomerAddressCreateInput,
  CustomerAddressRecord,
  CustomerCreateInput,
  CustomerLead,
  CustomerRecord,
  CustomerUpdateInput,
  FrameCreateInput,
  FrameMolding,
  FrameUpdateInput,
  InventoryCreateInput,
  InventoryRecord,
  InventoryTarget,
  InventoryUpdateInput,
  JournalCreateInput,
  JournalEntry,
  JournalListOptions,
  JournalUpdateInput,
  LeadCreateInput,
  LeadStatus,
  OrderCreateInput,
  OrderFilterOptions,
  OrderRecord,
  OrderStatus,
  OrderUpdateInput,
} from './types';

export interface BaseCrudRepository<TEntity, TCreate, TUpdate, TListOptions = void> {
  getById(id: string): Promise<TEntity | null>;
  getAll(options?: TListOptions): Promise<TEntity[]>;
  create(input: TCreate): Promise<TEntity>;
  update(id: string, patch: TUpdate): Promise<TEntity>;
  delete(id: string): Promise<boolean>;
}

export interface ArtworkRepository
  extends BaseCrudRepository<Artwork, ArtworkCreateInput, ArtworkUpdateInput, ArtworkFilterOptions> {
  getBySlug(slug: string): Promise<Artwork | null>;
  getMediums(): Promise<string[]>;
  getCategories(): Promise<string[]>;
}

export interface FrameRepository
  extends BaseCrudRepository<FrameMolding, FrameCreateInput, FrameUpdateInput> {
  getBySku(sku: string): Promise<FrameMolding | null>;
  listCompatibleForArtwork(artwork: Artwork): Promise<FrameMolding[]>;
}

export interface SettingsRepository
  extends BaseCrudRepository<
    ArtistSettings,
    Partial<ArtistSettings>,
    Partial<ArtistSettings>
  > {
  getSettings(): Promise<ArtistSettings>;
  updateSettings(patch: Partial<ArtistSettings>): Promise<ArtistSettings>;
}

export interface JournalRepository
  extends BaseCrudRepository<JournalEntry, JournalCreateInput, JournalUpdateInput, JournalListOptions> {
  getBySlug(slug: string, options?: { includeDrafts?: boolean }): Promise<JournalEntry | null>;
  listPublished(): Promise<JournalEntry[]>;
  publish(id: string): Promise<JournalEntry>;
  unpublish(id: string): Promise<JournalEntry>;
}

export type InquiryUpdateInput = Partial<Pick<CustomerLead, 'status' | 'internalNotes'>>;

export interface InquiryRepository
  extends BaseCrudRepository<CustomerLead, LeadCreateInput, InquiryUpdateInput> {
  updateStatus(id: string, status: LeadStatus): Promise<CustomerLead>;
  exportLeads(format: 'json' | 'csv'): Promise<string>;
}

export interface InventoryRepository
  extends BaseCrudRepository<InventoryRecord, InventoryCreateInput, InventoryUpdateInput> {
  getByArtworkId(artworkId: string): Promise<InventoryRecord | null>;
  getByPrintSizeId(printSizeId: string): Promise<InventoryRecord | null>;
  reserve(target: InventoryTarget, quantity: number): Promise<InventoryRecord>;
  release(target: InventoryTarget, quantity: number): Promise<InventoryRecord>;
  confirmSale(target: InventoryTarget, quantity: number): Promise<InventoryRecord>;
}

export interface OrderRepository
  extends BaseCrudRepository<OrderRecord, OrderCreateInput, OrderUpdateInput, OrderFilterOptions> {
  getByOrderNumber(orderNumber: string): Promise<OrderRecord | null>;
  getByCustomerId(customerId: string): Promise<OrderRecord[]>;
  updateStatus(id: string, status: OrderStatus): Promise<OrderRecord>;
}

export interface CustomerRepository
  extends BaseCrudRepository<CustomerRecord, CustomerCreateInput, CustomerUpdateInput> {
  getByAuthUserId(authUserId: string): Promise<CustomerRecord | null>;
  listAddresses(customerId: string): Promise<CustomerAddressRecord[]>;
  saveAddress(
    customerId: string,
    input: CustomerAddressCreateInput
  ): Promise<CustomerAddressRecord>;
  deleteAddress(addressId: string): Promise<boolean>;
}

export interface OriginalSignedUrlResult {
  signedUrl: string;
  expiresInSeconds: number;
}

export interface ArtworkStorageMediaResult {
  imageId: string;
  artworkId: string;
  displayUrl: string;
  thumbnailUrl: string;
  displayPath?: string;
  thumbnailPath?: string;
  version?: number;
  deduplicated?: boolean;
  cleanupWarnings?: string[];
  failedCleanupPaths?: string[];
}

export interface ArtworkCleanupRetryResult {
  cleanedPaths: string[];
  skippedReferencedPaths: string[];
  remainingWarnings: string[];
  remainingFailedPaths: string[];
}

export interface EditorialUploadResult {
  publicPath: string;
  publicUrl: string;
  width: number;
  height: number;
}

export interface EditorialDeleteResult {
  deleted: boolean;
  alreadyAbsent: boolean;
  outcome: 'deleted' | 'already_absent';
  publicPath: string;
  cleanupWarnings?: string[];
}

export interface ArtworkStorageAdapter {
  resolvePublicUrl(pathOrUrl: string | null | undefined): string;
  getOriginalSignedUrl(imageId: string, expiresInSeconds?: number): Promise<OriginalSignedUrlResult>;
  uploadArtworkMedia(params: {
    artworkId: string;
    originalFile: File | Blob;
    displayWebp: Blob;
    thumbnailWebp: Blob;
    altText?: string;
    sortOrder?: number;
    idempotencyKey?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<ArtworkStorageMediaResult>;
  replaceArtworkMedia(params: {
    imageId: string;
    originalFile: File | Blob;
    displayWebp: Blob;
    thumbnailWebp: Blob;
    altText?: string;
    expectedVersion: number;
    expectedDisplayPath: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<ArtworkStorageMediaResult>;
  uploadEditorialMedia(params: {
    scope: 'journal' | 'studio';
    webpBlob: Blob;
    entryId?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<EditorialUploadResult>;
  deleteEditorialMedia?(publicPath: string): Promise<EditorialDeleteResult>;
  deleteArtworkMedia(imageId: string): Promise<boolean>;
  retryArtworkMediaCleanup?(paths: string[]): Promise<ArtworkCleanupRetryResult>;
}

export type ProviderKind = 'local' | 'supabase' | 'remote';

export interface BackendProviderHealth {
  provider: ProviderKind;
  configured: boolean;
  persistedToLocalStorage: boolean;
  estimatedBytesUsed: number;
  quotaWarning: string | null;
}

export interface RepositoryProvider {
  readonly kind: ProviderKind;
  artworks: ArtworkRepository;
  frames: FrameRepository;
  settings: SettingsRepository;
  journal: JournalRepository;
  inquiries: InquiryRepository;
  inventory: InventoryRepository;
  orders: OrderRepository;
  customers: CustomerRepository;
  storage?: ArtworkStorageAdapter;
  getHealth(): Promise<BackendProviderHealth>;
}
