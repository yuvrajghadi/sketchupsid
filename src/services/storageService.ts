import {
  DEFAULT_ARTIST_SETTINGS,
  SEED_ARTWORKS,
  SEED_FRAMES,
} from '../data/seedData';
import type { Artwork, ArtworkCreateInput, ArtworkUpdateInput } from '../types/artwork';
import type { FrameCreateInput, FrameMolding, FrameUpdateInput } from '../types/framing';
import type { CustomerLead, LeadCreateInput, LeadStatus } from '../types/lead';
import type { ArtistSettings } from '../types/settings';
import type {
  JournalCreateInput,
  JournalEntry,
  JournalUpdateInput,
} from '../types/journal';

export const STORAGE_KEYS = {
  CATALOG: 'art_gallery_catalog_v1',
  FRAMES: 'art_gallery_frames_v1',
  LEADS: 'art_gallery_leads_v1',
  SETTINGS: 'art_gallery_settings_v1',
  JOURNAL: 'art_gallery_journal_v1',
} as const;

export interface GalleryRepository {
  getArtworks(): Artwork[];
  getArtworkBySlug(slug: string): Artwork | null;
  saveArtwork(input: ArtworkCreateInput): Artwork;
  updateArtwork(id: string, patch: ArtworkUpdateInput): Artwork | null;
  deleteArtwork(id: string): boolean;
  getFrames(): FrameMolding[];
  saveFrame(input: FrameCreateInput): FrameMolding;
  updateFrame(id: string, patch: FrameUpdateInput): FrameMolding | null;
  deleteFrame(id: string): boolean;
  getLeads(): CustomerLead[];
  saveLead(input: LeadCreateInput): CustomerLead;
  updateLeadStatus(id: string, status: LeadStatus): CustomerLead | null;
  updateLead?(
    id: string,
    patch: { status?: LeadStatus; internalNotes?: string }
  ): CustomerLead | null;
  exportLeads(format: 'json' | 'csv'): string;
  getArtistSettings(): ArtistSettings;
  updateArtistSettings(patch: Partial<ArtistSettings>): ArtistSettings;
  getJournalEntries(): JournalEntry[];
  getJournalEntryBySlug(slug: string): JournalEntry | null;
  saveJournalEntry(input: JournalCreateInput): JournalEntry;
  updateJournalEntry(id: string, patch: JournalUpdateInput): JournalEntry | null;
  deleteJournalEntry(id: string): boolean;
}

const memoryFallback = new Map<string, string>();
let lastStorageQuotaExceeded = false;

export interface StorageHealth {
  persistedToLocalStorage: boolean;
  estimatedBytesUsed: number;
  quotaWarning: string | null;
}

export function getStorageHealth(): StorageHealth {
  let estimatedBytesUsed = 0;
  const storage = getStorage();
  if (storage) {
    try {
      for (const key of Object.values(STORAGE_KEYS)) {
        const val = storage.getItem(key);
        if (val) estimatedBytesUsed += val.length * 2;
      }
    } catch {
      // ignore read estimation errors
    }
  }
  return {
    persistedToLocalStorage: !lastStorageQuotaExceeded && storage !== null,
    estimatedBytesUsed,
    quotaWarning: lastStorageQuotaExceeded
      ? 'Browser storage quota was exceeded when saving. Large uploaded images are kept only in memory for this session—use a smaller image or host large files in public/artworks/.'
      : null,
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Private browsing or restricted storage environment
  }
  return null;
}

function readRaw(key: string): string | null {
  const storage = getStorage();
  if (storage) {
    try {
      return storage.getItem(key);
    } catch {
      return memoryFallback.get(key) ?? null;
    }
  }
  return memoryFallback.get(key) ?? null;
}

function writeRaw(key: string, value: string): void {
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(key, value);
      lastStorageQuotaExceeded = false;
      return;
    } catch {
      // Fallback to in-memory map if quota exceeded
      lastStorageQuotaExceeded = true;
    }
  }
  memoryFallback.set(key, value);
}

function safeParseArray<T>(raw: string | null, validator: (item: unknown) => item is T): T[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(validator);
  } catch {
    return null;
  }
}

function safeParseObject<T extends object>(raw: string | null): Partial<T> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Partial<T>;
  } catch {
    return null;
  }
}

function isValidArtwork(item: unknown): item is Artwork {
  if (!item || typeof item !== 'object') return false;
  const a = item as Record<string, unknown>;
  return (
    typeof a.id === 'string' &&
    typeof a.title === 'string' &&
    typeof a.slug === 'string' &&
    typeof a.widthInches === 'number' &&
    typeof a.heightInches === 'number' &&
    typeof a.basePriceINR === 'number'
  );
}

function isValidFrame(item: unknown): item is FrameMolding {
  if (!item || typeof item !== 'object') return false;
  const f = item as Record<string, unknown>;
  return (
    typeof f.id === 'string' &&
    typeof f.sku === 'string' &&
    typeof f.name === 'string' &&
    typeof f.borderWidthInches === 'number' &&
    typeof f.pricePerRunningFootINR === 'number'
  );
}

function isValidLead(item: unknown): item is CustomerLead {
  if (!item || typeof item !== 'object') return false;
  const l = item as Record<string, unknown>;
  return (
    typeof l.id === 'string' &&
    typeof l.customerName === 'string' &&
    typeof l.artworkTitle === 'string' &&
    typeof l.totalPriceINR === 'number'
  );
}

function isValidJournalEntry(item: unknown): item is JournalEntry {
  if (!item || typeof item !== 'object') return false;
  const j = item as Record<string, unknown>;
  return (
    typeof j.id === 'string' &&
    typeof j.title === 'string' &&
    typeof j.slug === 'string' &&
    typeof j.excerpt === 'string' &&
    typeof j.content === 'string' &&
    (j.status === 'draft' || j.status === 'published') &&
    typeof j.createdAt === 'string' &&
    typeof j.updatedAt === 'string'
  );
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'artwork'
  );
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function ensureInitialized(): void {
  if (readRaw(STORAGE_KEYS.CATALOG) === null) {
    writeRaw(STORAGE_KEYS.CATALOG, JSON.stringify(SEED_ARTWORKS));
  }
  if (readRaw(STORAGE_KEYS.FRAMES) === null) {
    writeRaw(STORAGE_KEYS.FRAMES, JSON.stringify(SEED_FRAMES));
  }
  if (readRaw(STORAGE_KEYS.LEADS) === null) {
    writeRaw(STORAGE_KEYS.LEADS, JSON.stringify([]));
  }
  if (readRaw(STORAGE_KEYS.SETTINGS) === null) {
    writeRaw(STORAGE_KEYS.SETTINGS, JSON.stringify(DEFAULT_ARTIST_SETTINGS));
  }
  if (readRaw(STORAGE_KEYS.JOURNAL) === null) {
    writeRaw(STORAGE_KEYS.JOURNAL, JSON.stringify([]));
  }
}

const USER_ARTWORK_MIGRATION_KEY = 'art_gallery_sketchupsid_v2_public_artworks';

const LEGACY_PLACEHOLDER_IDS = new Set([
  'art-solstice-estuary',
  'art-nocturne-ochre',
  'art-quiet-geometry',
  'art-monsoon-study',
  'art-remnants-amber',
  'art-coastal-light-print',
]);

const BRAND_CATALOG_MIGRATION_KEY = 'art_gallery_sids_artverse_v5_catalog';

function replaceLegacyBrandText(value: string): string {
  return value
    .replace(/SKETCHUPSID\s+Studio/gi, "Sid's Artverse")
    .replace(/SKETCH_UP_SID/gi, "Sid's Artverse")
    .replace(/SKETCHUPSID/gi, "Sid's Artverse");
}

function migrateBrandOnArtworks(items: Artwork[]): Artwork[] {
  if (readRaw(BRAND_CATALOG_MIGRATION_KEY) !== null) {
    return items;
  }
  let changed = false;
  const migrated = items.map((item) => {
    const nextArtist = replaceLegacyBrandText(item.artistName);
    const nextProvenance = replaceLegacyBrandText(item.provenance);
    if (nextArtist !== item.artistName || nextProvenance !== item.provenance) {
      changed = true;
      return {
        ...item,
        artistName: nextArtist,
        provenance: nextProvenance,
      };
    }
    return item;
  });
  if (changed) {
    writeRaw(STORAGE_KEYS.CATALOG, JSON.stringify(migrated));
  }
  writeRaw(BRAND_CATALOG_MIGRATION_KEY, '1');
  return migrated;
}

export function getArtworks(): Artwork[] {
  ensureInitialized();
  const parsed = safeParseArray(readRaw(STORAGE_KEYS.CATALOG), isValidArtwork);
  if (parsed === null) {
    writeRaw(STORAGE_KEYS.CATALOG, JSON.stringify(SEED_ARTWORKS));
    writeRaw(USER_ARTWORK_MIGRATION_KEY, '1');
    writeRaw(BRAND_CATALOG_MIGRATION_KEY, '1');
    return [...SEED_ARTWORKS];
  }
  if (readRaw(USER_ARTWORK_MIGRATION_KEY) === null) {
    // Replace legacy demo placeholders while keeping any custom user-created artworks
    const customOnly = parsed.filter(
      (a) => !LEGACY_PLACEHOLDER_IDS.has(a.id) && !SEED_ARTWORKS.some((s) => s.id === a.id)
    );
    const migrated = [...customOnly, ...SEED_ARTWORKS];
    writeRaw(STORAGE_KEYS.CATALOG, JSON.stringify(migrated));
    writeRaw(USER_ARTWORK_MIGRATION_KEY, '1');
    writeRaw(BRAND_CATALOG_MIGRATION_KEY, '1');
    return migrated;
  }
  // Backfill newly introduced collection/provisional flags on untouched seed entries
  const seedMap = new Map(SEED_ARTWORKS.map((s) => [s.id, s]));
  let backfilled = false;
  const normalized = parsed.map((item) => {
    const seed = seedMap.get(item.id);
    if (!seed) return item;
    if (
      item.category === undefined ||
      item.isProvisional === undefined ||
      item.isDemo === undefined
    ) {
      backfilled = true;
      return {
        ...item,
        category: item.category ?? seed.category,
        isProvisional: item.isProvisional ?? seed.isProvisional,
        isDemo: item.isDemo ?? seed.isDemo,
      };
    }
    return item;
  });
  if (backfilled) {
    writeRaw(STORAGE_KEYS.CATALOG, JSON.stringify(normalized));
  }
  return migrateBrandOnArtworks(normalized);
}

export function getArtworkBySlug(slug: string): Artwork | null {
  const artworks = getArtworks();
  return artworks.find((item) => item.slug === slug) ?? null;
}

export function saveArtwork(input: ArtworkCreateInput): Artwork {
  const artworks = getArtworks();
  const baseSlug = slugify(input.slug || input.title);
  let uniqueSlug = baseSlug;
  let suffix = 2;
  while (artworks.some((a) => a.slug === uniqueSlug)) {
    uniqueSlug = `${baseSlug}-${suffix++}`;
  }

  const newArtwork: Artwork = {
    ...input,
    id: input.id || generateId('art'),
    slug: uniqueSlug,
    widthInches: Math.max(1, Number(input.widthInches) || 12),
    heightInches: Math.max(1, Number(input.heightInches) || 12),
    depthInches: Math.max(0.05, Number(input.depthInches) || 1.5),
    basePriceINR: Math.max(0, Math.round(Number(input.basePriceINR) || 0)),
  };

  const next = [newArtwork, ...artworks];
  writeRaw(STORAGE_KEYS.CATALOG, JSON.stringify(next));
  return newArtwork;
}

export function updateArtwork(id: string, patch: ArtworkUpdateInput): Artwork | null {
  const artworks = getArtworks();
  const idx = artworks.findIndex((a) => a.id === id);
  if (idx === -1) return null;

  const existing = artworks[idx];
  let resolvedSlug = existing.slug;
  if (patch.slug !== undefined && patch.slug.trim()) {
    const baseSlug = slugify(patch.slug);
    let candidate = baseSlug;
    let suffix = 2;
    while (artworks.some((a) => a.id !== id && a.slug === candidate)) {
      candidate = `${baseSlug}-${suffix++}`;
    }
    resolvedSlug = candidate;
  }

  const updated: Artwork = {
    ...existing,
    ...patch,
    id: existing.id,
    slug: resolvedSlug,
    widthInches:
      patch.widthInches !== undefined
        ? Math.max(1, Number(patch.widthInches) || existing.widthInches)
        : existing.widthInches,
    heightInches:
      patch.heightInches !== undefined
        ? Math.max(1, Number(patch.heightInches) || existing.heightInches)
        : existing.heightInches,
    depthInches:
      patch.depthInches !== undefined
        ? Math.max(0.05, Number(patch.depthInches) || existing.depthInches)
        : existing.depthInches,
    basePriceINR:
      patch.basePriceINR !== undefined
        ? Math.max(0, Math.round(Number(patch.basePriceINR) || 0))
        : existing.basePriceINR,
  };
  const next = [...artworks];
  next[idx] = updated;
  writeRaw(STORAGE_KEYS.CATALOG, JSON.stringify(next));
  return updated;
}

export function deleteArtwork(id: string): boolean {
  const artworks = getArtworks();
  const next = artworks.filter((a) => a.id !== id);
  if (next.length === artworks.length) return false;
  writeRaw(STORAGE_KEYS.CATALOG, JSON.stringify(next));
  return true;
}

export function getFrames(): FrameMolding[] {
  ensureInitialized();
  const parsed = safeParseArray(readRaw(STORAGE_KEYS.FRAMES), isValidFrame);
  if (parsed === null) {
    writeRaw(STORAGE_KEYS.FRAMES, JSON.stringify(SEED_FRAMES));
    return [...SEED_FRAMES];
  }
  return parsed;
}

export function saveFrame(input: FrameCreateInput): FrameMolding {
  const frames = getFrames();
  const newFrame: FrameMolding = {
    ...input,
    id: input.id || generateId('frame'),
    borderWidthInches: Math.max(0.25, Number(input.borderWidthInches) || 1),
    depthInches: Math.max(0.25, Number(input.depthInches) || 1.25),
    pricePerRunningFootINR: Math.max(0, Math.round(Number(input.pricePerRunningFootINR) || 0)),
  };
  const next = [...frames, newFrame];
  writeRaw(STORAGE_KEYS.FRAMES, JSON.stringify(next));
  return newFrame;
}

export function updateFrame(id: string, patch: FrameUpdateInput): FrameMolding | null {
  const frames = getFrames();
  const idx = frames.findIndex((f) => f.id === id);
  if (idx === -1) return null;

  const updated: FrameMolding = {
    ...frames[idx],
    ...patch,
    id: frames[idx].id,
  };
  const next = [...frames];
  next[idx] = updated;
  writeRaw(STORAGE_KEYS.FRAMES, JSON.stringify(next));
  return updated;
}

export function deleteFrame(id: string): boolean {
  const frames = getFrames();
  const next = frames.filter((f) => f.id !== id);
  if (next.length === frames.length) return false;
  writeRaw(STORAGE_KEYS.FRAMES, JSON.stringify(next));
  return true;
}

export function getLeads(): CustomerLead[] {
  ensureInitialized();
  const parsed = safeParseArray(readRaw(STORAGE_KEYS.LEADS), isValidLead);
  if (parsed === null) {
    writeRaw(STORAGE_KEYS.LEADS, JSON.stringify([]));
    return [];
  }
  return parsed.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveLead(input: LeadCreateInput): CustomerLead {
  const leads = getLeads();
  if (input.idempotencyKey) {
    const existing = leads.find((l) => l.idempotencyKey === input.idempotencyKey);
    if (existing) {
      return existing;
    }
  }
  const now = new Date().toISOString();
  const newLead: CustomerLead = {
    ...input,
    id: generateId('lead'),
    createdAt: now,
    updatedAt: now,
    internalNotes: '',
    status: 'new',
  };
  const next = [newLead, ...leads];
  writeRaw(STORAGE_KEYS.LEADS, JSON.stringify(next));
  return newLead;
}

export function updateLead(
  id: string,
  patch: { status?: LeadStatus; internalNotes?: string }
): CustomerLead | null {
  const leads = getLeads();
  const idx = leads.findIndex((l) => l.id === id);
  if (idx === -1) return null;

  const existing = leads[idx];
  const updated: CustomerLead = {
    ...existing,
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.internalNotes !== undefined ? { internalNotes: patch.internalNotes } : {}),
    updatedAt: new Date().toISOString(),
  };
  const next = [...leads];
  next[idx] = updated;
  writeRaw(STORAGE_KEYS.LEADS, JSON.stringify(next));
  return updated;
}

export function updateLeadStatus(id: string, status: LeadStatus): CustomerLead | null {
  return updateLead(id, { status });
}

function escapeCsvCell(value: string | number | undefined): string {
  const raw = value === undefined ? '' : String(value);
  const str = /^[=@\t\r]|^[+-](?!\d+[\d\s()-]*$)/.test(raw) ? `'${raw}` : raw;
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportLeads(format: 'json' | 'csv'): string {
  const leads = getLeads();
  if (format === 'json') {
    return JSON.stringify(leads, null, 2);
  }

  const headers = [
    'Lead ID',
    'Created At',
    'Status',
    'Inquiry Type',
    'Customer Name',
    'Phone',
    'Email',
    'Artwork Title',
    'Artwork Dimensions',
    'Print Size',
    'Selected Frame',
    'Frame SKU',
    'Matboard Width (in)',
    'Matboard Color',
    'Glazing',
    'Artwork Price (INR)',
    'Frame Cost (INR)',
    'Mat Cost (INR)',
    'Glazing Cost (INR)',
    'Total Price (INR)',
    'Notes',
  ];

  const rows = leads.map((lead) =>
    [
      lead.id,
      lead.createdAt,
      lead.status,
      lead.inquiryType,
      lead.customerName,
      lead.phone,
      lead.email,
      lead.artworkTitle,
      lead.artworkDimensions,
      lead.printSize ?? '',
      lead.selectedFrameName,
      lead.selectedFrameSKU,
      lead.matboardWidth,
      lead.matboardColor,
      lead.glazing,
      lead.priceBreakdown.artworkBasePriceINR,
      lead.priceBreakdown.frameCostINR,
      lead.priceBreakdown.matCostINR,
      lead.priceBreakdown.glazingCostINR,
      lead.totalPriceINR,
      lead.notes,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\r\n');
}

const ARTIST_PROFILE_MIGRATION_KEY = 'art_gallery_sketchupsid_v4_artist_profile';
const BRAND_SETTINGS_MIGRATION_KEY = 'art_gallery_sids_artverse_v5_settings';

export function getArtistSettings(): ArtistSettings {
  ensureInitialized();
  const parsed = safeParseObject<ArtistSettings>(readRaw(STORAGE_KEYS.SETTINGS));
  if (!parsed) {
    writeRaw(STORAGE_KEYS.SETTINGS, JSON.stringify(DEFAULT_ARTIST_SETTINGS));
    writeRaw(ARTIST_PROFILE_MIGRATION_KEY, '1');
    writeRaw(BRAND_SETTINGS_MIGRATION_KEY, '1');
    return { ...DEFAULT_ARTIST_SETTINGS };
  }
  const normalizedBrandName = parsed.artistName?.trim() ?? '';
  const isLegacyBrand =
    !normalizedBrandName ||
    normalizedBrandName === 'Atelier Portfolio' ||
    normalizedBrandName.toLowerCase() === 'sketchupsid' ||
    normalizedBrandName === 'SKETCH_UP_SID' ||
    normalizedBrandName.toLowerCase() === 'sketchupsid studio';

  const migratedArtistName = isLegacyBrand
    ? DEFAULT_ARTIST_SETTINGS.artistName
    : parsed.artistName!;

  if (readRaw(ARTIST_PROFILE_MIGRATION_KEY) === null) {
    const isPlaceholderOrEarlierDefault = (
      val: string | undefined,
      needles: string[]
    ) => !val || needles.some((needle) => val.includes(needle));

    const upgraded: ArtistSettings = {
      ...DEFAULT_ARTIST_SETTINGS,
      ...parsed,
      artistName: migratedArtistName,
      displayArtistName: parsed.displayArtistName?.trim()
        ? parsed.displayArtistName
        : DEFAULT_ARTIST_SETTINGS.displayArtistName,
      studioTitle: isPlaceholderOrEarlierDefault(parsed.studioTitle, [
        'Original Fine Art & Studio Archive',
      ])
        ? DEFAULT_ARTIST_SETTINGS.studioTitle
        : (parsed.studioTitle as string),
      tagline:
        !parsed.tagline || parsed.tagline === 'Art that tells a story. Frames that complete it.'
          ? DEFAULT_ARTIST_SETTINGS.tagline
          : replaceLegacyBrandText(parsed.tagline),
      heroHeadline:
        !parsed.heroHeadline ||
        parsed.heroHeadline === 'Art that tells a story. Frames that complete it.'
          ? DEFAULT_ARTIST_SETTINGS.heroHeadline
          : replaceLegacyBrandText(parsed.heroHeadline),
      artistBiography: isPlaceholderOrEarlierDefault(parsed.artistBiography, [
        'placeholder',
        'more than just a hobby for him',
      ])
        ? DEFAULT_ARTIST_SETTINGS.artistBiography
        : replaceLegacyBrandText(parsed.artistBiography as string),
      artistPhilosophy: isPlaceholderOrEarlierDefault(parsed.artistPhilosophy, [
        'placeholder',
        'everyday life',
      ])
        ? DEFAULT_ARTIST_SETTINGS.artistPhilosophy
        : replaceLegacyBrandText(parsed.artistPhilosophy as string),
      paintingTechniques: isPlaceholderOrEarlierDefault(parsed.paintingTechniques, [
        'placeholder',
        'Acrylic and oil works',
      ])
        ? DEFAULT_ARTIST_SETTINGS.paintingTechniques
        : replaceLegacyBrandText(parsed.paintingTechniques as string),
      exhibitionInfo: isPlaceholderOrEarlierDefault(parsed.exhibitionInfo, [
        'placeholder',
        'aims to showcase his artwork',
      ])
        ? DEFAULT_ARTIST_SETTINGS.exhibitionInfo
        : replaceLegacyBrandText(parsed.exhibitionInfo as string),
      whatsappNumber: parsed.whatsappNumber?.trim()
        ? parsed.whatsappNumber
        : DEFAULT_ARTIST_SETTINGS.whatsappNumber,
      location: isPlaceholderOrEarlierDefault(parsed.location, ['Configure studio location'])
        ? DEFAULT_ARTIST_SETTINGS.location
        : (parsed.location as string),
    };
    writeRaw(STORAGE_KEYS.SETTINGS, JSON.stringify(upgraded));
    writeRaw(ARTIST_PROFILE_MIGRATION_KEY, '1');
    writeRaw(BRAND_SETTINGS_MIGRATION_KEY, '1');
    return upgraded;
  }

  if (readRaw(BRAND_SETTINGS_MIGRATION_KEY) === null) {
    const brandUpgraded: ArtistSettings = {
      ...DEFAULT_ARTIST_SETTINGS,
      ...parsed,
      artistName: migratedArtistName,
      displayArtistName: parsed.displayArtistName?.trim()
        ? parsed.displayArtistName
        : DEFAULT_ARTIST_SETTINGS.displayArtistName,
      tagline:
        !parsed.tagline || parsed.tagline === 'Art that tells a story. Frames that complete it.'
          ? DEFAULT_ARTIST_SETTINGS.tagline
          : replaceLegacyBrandText(parsed.tagline),
      heroHeadline:
        !parsed.heroHeadline ||
        parsed.heroHeadline === 'Art that tells a story. Frames that complete it.'
          ? DEFAULT_ARTIST_SETTINGS.heroHeadline
          : replaceLegacyBrandText(parsed.heroHeadline),
      artistBiography: replaceLegacyBrandText(
        parsed.artistBiography ?? DEFAULT_ARTIST_SETTINGS.artistBiography
      ),
      artistPhilosophy: replaceLegacyBrandText(
        parsed.artistPhilosophy ?? DEFAULT_ARTIST_SETTINGS.artistPhilosophy
      ),
      paintingTechniques: replaceLegacyBrandText(
        parsed.paintingTechniques ?? DEFAULT_ARTIST_SETTINGS.paintingTechniques
      ),
      exhibitionInfo: replaceLegacyBrandText(
        parsed.exhibitionInfo ?? DEFAULT_ARTIST_SETTINGS.exhibitionInfo
      ),
    };
    writeRaw(STORAGE_KEYS.SETTINGS, JSON.stringify(brandUpgraded));
    writeRaw(BRAND_SETTINGS_MIGRATION_KEY, '1');
    return brandUpgraded;
  }

  return {
    ...DEFAULT_ARTIST_SETTINGS,
    ...parsed,
    artistName: migratedArtistName,
    displayArtistName: parsed.displayArtistName?.trim()
      ? parsed.displayArtistName
      : DEFAULT_ARTIST_SETTINGS.displayArtistName,
  };
}

export function updateArtistSettings(patch: Partial<ArtistSettings>): ArtistSettings {
  const current = getArtistSettings();
  const next: ArtistSettings = {
    ...current,
    ...patch,
  };
  writeRaw(STORAGE_KEYS.SETTINGS, JSON.stringify(next));
  return next;
}

export function getJournalEntries(): JournalEntry[] {
  ensureInitialized();
  const parsed = safeParseArray(readRaw(STORAGE_KEYS.JOURNAL), isValidJournalEntry);
  if (parsed === null) {
    writeRaw(STORAGE_KEYS.JOURNAL, JSON.stringify([]));
    return [];
  }
  return parsed;
}

export function getJournalEntryBySlug(slug: string): JournalEntry | null {
  const entries = getJournalEntries();
  return entries.find((entry) => entry.slug === slug) ?? null;
}

export function saveJournalEntry(input: JournalCreateInput): JournalEntry {
  if (input.slug !== undefined && !input.slug.trim()) {
    throw new Error('Journal URL slug cannot be blank.');
  }
  const entries = getJournalEntries();
  const baseSlug = slugify(input.slug !== undefined ? input.slug.trim() : input.title);
  let uniqueSlug = baseSlug;
  let suffix = 2;
  while (entries.some((e) => e.slug === uniqueSlug)) {
    uniqueSlug = `${baseSlug}-${suffix++}`;
  }

  const now = new Date().toISOString();
  const cleanedTags = input.tags
    ?.map((t) => t.trim())
    .filter(Boolean);

  const created: JournalEntry = {
    id: input.id || generateId('jrn'),
    title: input.title.trim(),
    slug: uniqueSlug,
    excerpt: input.excerpt.trim(),
    content: input.content.trim(),
    coverImageUrl: input.coverImageUrl?.trim() || undefined,
    status: input.status,
    createdAt: now,
    updatedAt: now,
    publishedAt:
      input.status === 'published' ? input.publishedAt || now : input.publishedAt,
    tags: cleanedTags && cleanedTags.length > 0 ? cleanedTags : undefined,
  };

  const next = [created, ...entries];
  writeRaw(STORAGE_KEYS.JOURNAL, JSON.stringify(next));
  return created;
}

export function updateJournalEntry(
  id: string,
  patch: JournalUpdateInput
): JournalEntry | null {
  const entries = getJournalEntries();
  const idx = entries.findIndex((e) => e.id === id);
  if (idx === -1) return null;

  const existing = entries[idx];
  let resolvedSlug = existing.slug;
  if (patch.slug !== undefined) {
    if (!patch.slug.trim()) {
      throw new Error('Journal URL slug cannot be blank.');
    }
    const baseSlug = slugify(patch.slug);
    let candidate = baseSlug;
    let suffix = 2;
    while (entries.some((e) => e.id !== id && e.slug === candidate)) {
      candidate = `${baseSlug}-${suffix++}`;
    }
    resolvedSlug = candidate;
  }

  const nextStatus = patch.status ?? existing.status;
  const now = new Date().toISOString();
  const nextPublishedAt =
    patch.publishedAt !== undefined
      ? patch.publishedAt
      : nextStatus === 'published'
        ? existing.publishedAt || now
        : existing.publishedAt;

  const cleanedTags =
    patch.tags !== undefined
      ? patch.tags.map((t) => t.trim()).filter(Boolean)
      : existing.tags;

  const updated: JournalEntry = {
    ...existing,
    ...patch,
    id: existing.id,
    createdAt: existing.createdAt,
    title: patch.title !== undefined ? patch.title.trim() : existing.title,
    excerpt: patch.excerpt !== undefined ? patch.excerpt.trim() : existing.excerpt,
    content: patch.content !== undefined ? patch.content.trim() : existing.content,
    coverImageUrl:
      patch.coverImageUrl !== undefined
        ? patch.coverImageUrl.trim() || undefined
        : existing.coverImageUrl,
    slug: resolvedSlug,
    status: nextStatus,
    updatedAt: now,
    publishedAt: nextPublishedAt,
    tags: cleanedTags && cleanedTags.length > 0 ? cleanedTags : undefined,
  };

  const next = [...entries];
  next[idx] = updated;
  writeRaw(STORAGE_KEYS.JOURNAL, JSON.stringify(next));
  return updated;
}

export function deleteJournalEntry(id: string): boolean {
  const entries = getJournalEntries();
  const next = entries.filter((e) => e.id !== id);
  if (next.length === entries.length) return false;
  writeRaw(STORAGE_KEYS.JOURNAL, JSON.stringify(next));
  return true;
}

export const storageRepository: GalleryRepository = {
  getArtworks,
  getArtworkBySlug,
  saveArtwork,
  updateArtwork,
  deleteArtwork,
  getFrames,
  saveFrame,
  updateFrame,
  deleteFrame,
  getLeads,
  saveLead,
  updateLeadStatus,
  updateLead,
  exportLeads,
  getArtistSettings,
  updateArtistSettings,
  getJournalEntries,
  getJournalEntryBySlug,
  saveJournalEntry,
  updateJournalEntry,
  deleteJournalEntry,
};
