import { inrToPaise } from '../../utils/money';
import type { SupabaseClient } from '@supabase/supabase-js';
import { filterAndSortArtworks } from '../../services/artworkService';
import { filterCompatibleFrames } from '../../services/frameService';
import {
  ALL_LEAD_STATUSES,
  type CustomerLead,
  type LeadCreateInput,
  type LeadStatus,
} from '../../types/lead';
import {
  createConflictError,
  createNetworkError,
  createNotFoundError,
  createPayloadTooLargeError,
  createRateLimitError,
  createUnauthorizedError,
  createValidationError,
} from '../errors';
import type {
  ArtworkRepository,
  FrameRepository,
  InquiryRepository,
  InquiryUpdateInput,
  JournalRepository,
  SettingsRepository,
} from '../interfaces';
import type {
  Artwork,
  ArtworkCreateInput,
  ArtworkFilterOptions,
  ArtworkUpdateInput,
  ArtistSettings,
  FrameCreateInput,
  FrameMolding,
  FrameUpdateInput,
  JournalCreateInput,
  JournalEntry,
  JournalListOptions,
  JournalUpdateInput,
} from '../types';
import { mapSupabaseError } from './supabaseErrorHelper';
import { SupabaseStorageRepository } from './supabaseStorageRepository';
import {
  type DbArtworkRow,
  type DbFrameProfileRow,
  type DbInquiryRow,
  type DbJournalEntryRow,
  type DbPrintSizeRow,
  type DbPublicArtworkImageRow,
  type DbStudioSettingsRow,
  mapArtworkCreateToDb,
  mapArtworkPatchToDb,
  mapArtworkRowToDomain,
  mapFrameCreateToDb,
  mapFramePatchToDb,
  mapFrameRowToDomain,
  mapInquiryRowToDomain,
  mapJournalCreateToDb,
  mapJournalPatchToDb,
  mapJournalRowToDomain,
  mapLeadCreateToSubmissionPayload,
  mapSettingsPatchToDb,
  mapSettingsRowToDomain,
  normalizeInquiryArtworkUuid,
} from './supabaseMappers';

function slugifyTitle(title: string, fallbackPrefix = 'entry'): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return base || `${fallbackPrefix}-${Date.now().toString(36)}`;
}

function normalizeManualOrTitleSlug(slugInput: string | undefined, fallbackTitle: string, prefix = 'entry'): string {
  const raw = slugInput?.trim();
  if (raw) {
    return raw
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }
  return slugifyTitle(fallbackTitle, prefix);
}

function assertNonDataImageUrl(imageUrl: string): string {
  const trimmed = imageUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    throw createValidationError(
      'Inline Data URLs and temporary blob URLs cannot be stored in PostgreSQL; upload via Supabase Storage instead.'
    );
  }
  if (
    !trimmed.startsWith('/') &&
    !/^https:\/\//i.test(trimmed) &&
    !/^(artworks|journal|studio)\/[0-9a-f-]+/i.test(trimmed)
  ) {
    throw createValidationError('Image reference must be a canonical Storage path, static / path, or HTTPS URL.');
  }
  return trimmed;
}

function escapeCsvCell(value: string | number | undefined): string {
  const raw = String(value ?? '');
  const text = /^[=@\t\r]|^[+-](?!\d+[\d\s()-]*$)/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export class SupabaseArtworkRepository implements ArtworkRepository {
  private readonly client: SupabaseClient;
  private readonly storage: SupabaseStorageRepository;

  constructor(client: SupabaseClient, storage?: SupabaseStorageRepository) {
    this.client = client;
    this.storage = storage ?? new SupabaseStorageRepository(client);
  }

  private async hydrateArtworks(rows: DbArtworkRow[]): Promise<Artwork[]> {
    if (rows.length === 0) return [];
    const artworkIds = rows.map((r) => r.id);

    const [imagesRes, printsRes] = await Promise.all([
      this.client
        .from('public_artwork_images')
        .select('id, artwork_id, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, created_at, version')
        .in('artwork_id', artworkIds)
        .order('sort_order', { ascending: true }),
      this.client
        .from('artwork_print_sizes')
        .select('id, artwork_id, code, label, width_inches, height_inches, price_paise, edition_limit, is_active, sort_order')
        .in('artwork_id', artworkIds)
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
    ]);

    if (imagesRes.error) {
      throw mapSupabaseError(imagesRes.error, 'Failed to load public artwork images.');
    }
    if (printsRes.error) {
      throw mapSupabaseError(printsRes.error, 'Failed to load artwork print sizes.');
    }

    const imagesByArtwork = new Map<string, DbPublicArtworkImageRow[]>();
    for (const img of (imagesRes.data ?? []) as DbPublicArtworkImageRow[]) {
      const list = imagesByArtwork.get(img.artwork_id) ?? [];
      list.push(img);
      imagesByArtwork.set(img.artwork_id, list);
    }

    const printsByArtwork = new Map<string, DbPrintSizeRow[]>();
    for (const pr of (printsRes.data ?? []) as DbPrintSizeRow[]) {
      const list = printsByArtwork.get(pr.artwork_id) ?? [];
      list.push(pr);
      printsByArtwork.set(pr.artwork_id, list);
    }

    return rows.map((row) =>
      mapArtworkRowToDomain(
        row,
        imagesByArtwork.get(row.id) ?? [],
        printsByArtwork.get(row.id) ?? [],
        (path) => this.storage.resolvePublicUrl(path)
      )
    );
  }

  async getById(id: string): Promise<Artwork | null> {
    try {
      const { data, error } = await this.client
        .from('artworks')
        .select('*')
        .eq('id', id)
        .eq('is_archived', false)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to fetch artwork by id.');
      if (!data) return null;
      const hydrated = await this.hydrateArtworks([data as DbArtworkRow]);
      return hydrated[0] ?? null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to fetch artwork by id.');
    }
  }

  async getBySlug(slug: string): Promise<Artwork | null> {
    try {
      const { data, error } = await this.client
        .from('artworks')
        .select('*')
        .eq('slug', slug)
        .eq('is_archived', false)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to fetch artwork by slug.');
      if (!data) return null;
      const hydrated = await this.hydrateArtworks([data as DbArtworkRow]);
      return hydrated[0] ?? null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to fetch artwork by slug.');
    }
  }

  async getAll(options?: ArtworkFilterOptions): Promise<Artwork[]> {
    try {
      const { data, error } = await this.client
        .from('artworks')
        .select('*')
        .eq('is_archived', false)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: false });

      if (error) throw mapSupabaseError(error, 'Failed to list artworks from Supabase.');
      const items = await this.hydrateArtworks((data ?? []) as DbArtworkRow[]);
      return filterAndSortArtworks(items, options);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to list artworks from Supabase.');
    }
  }

  async getMediums(): Promise<string[]> {
    const items = await this.getAll();
    const set = new Set<string>();
    for (const item of items) {
      const medium = item.medium?.trim();
      if (medium) set.add(medium);
    }
    return Array.from(set);
  }

  async getCategories(): Promise<string[]> {
    const items = await this.getAll();
    const set = new Set<string>();
    for (const item of items) {
      const category = item.category?.trim();
      if (category) set.add(category);
    }
    return Array.from(set);
  }

  private async syncArtworkPrintSizes(
    artworkId: string,
    printSizes: Artwork['printSizes']
  ): Promise<void> {
    const delRes = await this.client
      .from('artwork_print_sizes')
      .delete()
      .eq('artwork_id', artworkId);
    if (delRes.error) {
      throw mapSupabaseError(delRes.error, 'Failed to synchronize artwork print sizes.');
    }

    if (!printSizes || printSizes.length === 0) {
      return;
    }

    const rows = printSizes.map((ps, index) => ({
      artwork_id: artworkId,
      code: ps.id?.trim() || slugifyTitle(ps.label, `print-${index + 1}`),
      label: ps.label.trim() || `Edition ${index + 1}`,
      width_inches: ps.widthInches,
      height_inches: ps.heightInches,
      price_paise: inrToPaise(ps.priceINR),
      is_active: true,
      sort_order: index,
    }));

    const insertRes = await this.client.from('artwork_print_sizes').insert(rows);
    if (insertRes.error) {
      throw mapSupabaseError(insertRes.error, 'Failed to save artwork print sizes.');
    }
  }

  async create(input: ArtworkCreateInput): Promise<Artwork> {
    if (!input.title?.trim()) {
      throw createValidationError('Artwork title is required.');
    }
    const resolvedSlug = normalizeManualOrTitleSlug(input.slug, input.title, 'artwork');
    if (!resolvedSlug) {
      throw createValidationError('Artwork URL slug could not be derived from title.');
    }
    const safeDirectImageUrl = input.imageUrl ? assertNonDataImageUrl(input.imageUrl) : '';

    try {
      const { data, error } = await this.client
        .from('artworks')
        .insert(mapArtworkCreateToDb({ ...input, slug: resolvedSlug }))
        .select('*')
        .single();

      if (error) throw mapSupabaseError(error, 'Failed to create artwork.');
      const created = data as DbArtworkRow;

      try {
        if (input.printSizes && input.printSizes.length > 0) {
          await this.syncArtworkPrintSizes(created.id, input.printSizes);
        }

        if (safeDirectImageUrl) {
          const imgRes = await this.client.from('artwork_images').insert({
            artwork_id: created.id,
            display_path: safeDirectImageUrl,
            thumbnail_path: safeDirectImageUrl,
            alt_text: created.title,
            sort_order: 0,
          });
          if (imgRes.error) {
            throw mapSupabaseError(
              imgRes.error,
              'Artwork created, but failed saving display image path.'
            );
          }
        }
      } catch (childErr) {
        // Compensating cleanup so half-created artwork records do not linger cleanly
        await this.client.from('artworks').delete().eq('id', created.id);
        throw childErr;
      }

      const hydrated = await this.hydrateArtworks([created]);
      return hydrated[0];
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to create artwork.');
    }
  }

  async update(id: string, patch: ArtworkUpdateInput): Promise<Artwork> {
    const normalizedPatch: ArtworkUpdateInput = { ...patch };
    if (normalizedPatch.slug !== undefined) {
      if (!normalizedPatch.slug.trim()) {
        throw createValidationError('Artwork URL slug cannot be blank.');
      }
      const cleaned = normalizeManualOrTitleSlug(normalizedPatch.slug, '', 'artwork');
      if (!cleaned) {
        throw createValidationError('Artwork URL slug cannot be blank.');
      }
      normalizedPatch.slug = cleaned;
    }
    const directImageUrl =
      normalizedPatch.imageUrl !== undefined
        ? assertNonDataImageUrl(normalizedPatch.imageUrl)
        : undefined;

    try {
      const dbPatch = mapArtworkPatchToDb(normalizedPatch);
      const { data, error } = await this.client
        .from('artworks')
        .update(dbPatch)
        .eq('id', id)
        .select('*')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to update artwork.', { entity: 'Artwork', identifier: id });
      }
      if (!data) throw createNotFoundError('Artwork', id);

      if (normalizedPatch.printSizes !== undefined) {
        await this.syncArtworkPrintSizes(
          id,
          normalizedPatch.status === 'print_edition' ? normalizedPatch.printSizes : []
        );
      }

      if (directImageUrl !== undefined && directImageUrl !== '') {
        const existingImagesRes = await this.client
          .from('artwork_images')
          .select('id, version, display_path')
          .eq('artwork_id', id)
          .order('sort_order', { ascending: true });
        if (existingImagesRes.error) {
          throw mapSupabaseError(existingImagesRes.error, 'Failed to inspect artwork image record.');
        }
        const firstImage = (
          existingImagesRes.data as Array<{
            id: string;
            version?: number;
            display_path?: string | null;
          }> | null
        )?.[0];
        if (firstImage?.id) {
          const expectedVersion = normalizedPatch.expectedImageVersion;
          const expectedDisplayPath = normalizedPatch.expectedImageDisplayPath?.trim();
          if (
            typeof expectedVersion !== 'number' ||
            !Number.isInteger(expectedVersion) ||
            expectedVersion < 1 ||
            !expectedDisplayPath
          ) {
            throw createValidationError(
              'Updating an existing artwork image URL requires expectedImageVersion and expectedImageDisplayPath.'
            );
          }

          if (typeof this.client.rpc === 'function') {
            const rpcRes = await this.client.rpc('commit_artwork_direct_image_url', {
              p_artwork_id: id,
              p_image_id: firstImage.id,
              p_new_display_path: directImageUrl,
              p_expected_version: expectedVersion,
              p_expected_display_path: expectedDisplayPath,
            });
            if (rpcRes.error) {
              throw mapSupabaseError(rpcRes.error, 'Failed to update artwork image URL.');
            }
          } else {
            if (
              (typeof firstImage.version === 'number' && firstImage.version !== expectedVersion) ||
              firstImage.display_path !== expectedDisplayPath
            ) {
              throw createConflictError(
                'This artwork image was modified concurrently. Refresh and retry your change.'
              );
            }
            const updImgRes = await this.client
              .from('artwork_images')
              .update({
                display_path: directImageUrl,
                thumbnail_path: directImageUrl,
                version: (firstImage.version ?? expectedVersion) + 1,
              })
              .eq('id', firstImage.id);
            if (updImgRes.error) {
              throw mapSupabaseError(updImgRes.error, 'Failed to update artwork image URL.');
            }
          }
        } else {
          const insImgRes = await this.client.from('artwork_images').insert({
            artwork_id: id,
            display_path: directImageUrl,
            thumbnail_path: directImageUrl,
            alt_text: (data as DbArtworkRow).title,
            sort_order: 0,
            version: 1,
          });
          if (insImgRes.error) {
            throw mapSupabaseError(insImgRes.error, 'Failed to save artwork image URL.');
          }
        }
      }

      const hydrated = await this.hydrateArtworks([data as DbArtworkRow]);
      return hydrated[0];
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to update artwork.', { entity: 'Artwork', identifier: id });
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      // Soft-archive to preserve historical references cleanly
      const { data, error } = await this.client
        .from('artworks')
        .update({ is_archived: true })
        .eq('id', id)
        .select('id')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to archive artwork.', { entity: 'Artwork', identifier: id });
      }
      if (!data) throw createNotFoundError('Artwork', id);
      return true;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to archive artwork.', { entity: 'Artwork', identifier: id });
    }
  }
}

export class SupabaseFrameRepository implements FrameRepository {
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  async getById(id: string): Promise<FrameMolding | null> {
    try {
      const { data, error } = await this.client
        .from('frame_profiles')
        .select('*')
        .eq('id', id)
        .eq('is_active', true)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to fetch frame profile.');
      return data ? mapFrameRowToDomain(data as DbFrameProfileRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to fetch frame profile.');
    }
  }

  async getBySku(sku: string): Promise<FrameMolding | null> {
    try {
      const normalized = sku.trim();
      const { data, error } = await this.client
        .from('frame_profiles')
        .select('*')
        .eq('sku', normalized)
        .eq('is_active', true)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to fetch frame profile by SKU.');
      return data ? mapFrameRowToDomain(data as DbFrameProfileRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to fetch frame profile by SKU.');
    }
  }

  async getAll(): Promise<FrameMolding[]> {
    try {
      const { data, error } = await this.client
        .from('frame_profiles')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });

      if (error) throw mapSupabaseError(error, 'Failed to list frame profiles.');
      return ((data ?? []) as DbFrameProfileRow[]).map(mapFrameRowToDomain);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to list frame profiles.');
    }
  }

  async listCompatibleForArtwork(artwork: Artwork): Promise<FrameMolding[]> {
    const frames = await this.getAll();
    return filterCompatibleFrames(frames, artwork);
  }

  async create(input: FrameCreateInput): Promise<FrameMolding> {
    if (!input.name?.trim() || !input.sku?.trim()) {
      throw createValidationError('Frame name and SKU are required.');
    }
    try {
      const { data, error } = await this.client
        .from('frame_profiles')
        .insert(mapFrameCreateToDb(input))
        .select('*')
        .single();

      if (error) throw mapSupabaseError(error, 'Failed to create frame profile.');
      return mapFrameRowToDomain(data as DbFrameProfileRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to create frame profile.');
    }
  }

  async update(id: string, patch: FrameUpdateInput): Promise<FrameMolding> {
    try {
      const { data, error } = await this.client
        .from('frame_profiles')
        .update(mapFramePatchToDb(patch))
        .eq('id', id)
        .select('*')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to update frame profile.', { entity: 'FrameMolding', identifier: id });
      }
      if (!data) throw createNotFoundError('FrameMolding', id);
      return mapFrameRowToDomain(data as DbFrameProfileRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to update frame profile.', { entity: 'FrameMolding', identifier: id });
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      const { data, error } = await this.client
        .from('frame_profiles')
        .update({ is_active: false })
        .eq('id', id)
        .select('id')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to deactivate frame profile.', { entity: 'FrameMolding', identifier: id });
      }
      if (!data) throw createNotFoundError('FrameMolding', id);
      return true;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to deactivate frame profile.', { entity: 'FrameMolding', identifier: id });
    }
  }
}

export class SupabaseSettingsRepository implements SettingsRepository {
  private readonly client: SupabaseClient;
  private readonly storage: SupabaseStorageRepository;

  constructor(client: SupabaseClient, storage?: SupabaseStorageRepository) {
    this.client = client;
    this.storage = storage ?? new SupabaseStorageRepository(client);
  }

  async getById(id: string): Promise<ArtistSettings | null> {
    if (id !== '1' && id !== 'default') return null;
    return this.getSettings();
  }

  async getAll(): Promise<ArtistSettings[]> {
    return [await this.getSettings()];
  }

  async getSettings(): Promise<ArtistSettings> {
    try {
      // Reads safe public projection view (enforced in 0010_rls_policies.sql & 0013)
      const { data, error } = await this.client
        .from('public_studio_settings')
        .select('*')
        .eq('id', 1)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to fetch studio settings.');
      if (!data) {
        throw createNotFoundError('StudioSettings', '1');
      }
      return mapSettingsRowToDomain(data as DbStudioSettingsRow, (p) => this.storage.resolvePublicUrl(p));
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to fetch studio settings.');
    }
  }

  async create(input: Partial<ArtistSettings>): Promise<ArtistSettings> {
    return this.updateSettings(input);
  }

  async update(id: string, patch: Partial<ArtistSettings>): Promise<ArtistSettings> {
    if (id !== '1' && id !== 'default') {
      throw createNotFoundError('ArtistSettings', id);
    }
    return this.updateSettings(patch);
  }

  async updateSettings(patch: Partial<ArtistSettings>): Promise<ArtistSettings> {
    const safePatch: Partial<ArtistSettings> = { ...patch };
    if (safePatch.artistPortraitUrl !== undefined) {
      safePatch.artistPortraitUrl = assertNonDataImageUrl(safePatch.artistPortraitUrl);
    }

    try {
      const { data, error } = await this.client
        .from('studio_settings')
        .update(mapSettingsPatchToDb(safePatch))
        .eq('id', 1)
        .select('*')
        .single();

      if (error) throw mapSupabaseError(error, 'Failed to update studio settings.');
      return mapSettingsRowToDomain(data as DbStudioSettingsRow, (p) => this.storage.resolvePublicUrl(p));
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to update studio settings.');
    }
  }

  async delete(): Promise<boolean> {
    throw createConflictError('Studio settings cannot be deleted.');
  }
}

export class SupabaseJournalRepository implements JournalRepository {
  private readonly client: SupabaseClient;
  private readonly storage: SupabaseStorageRepository;

  constructor(client: SupabaseClient, storage?: SupabaseStorageRepository) {
    this.client = client;
    this.storage = storage ?? new SupabaseStorageRepository(client);
  }

  async getById(id: string): Promise<JournalEntry | null> {
    try {
      const { data, error } = await this.client
        .from('journal_entries')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to load journal entry.');
      return data
        ? mapJournalRowToDomain(data as DbJournalEntryRow, (p) => this.storage.resolvePublicUrl(p))
        : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to load journal entry.');
    }
  }

  async getBySlug(
    slug: string,
    options?: { includeDrafts?: boolean }
  ): Promise<JournalEntry | null> {
    try {
      let query = this.client.from('journal_entries').select('*').eq('slug', slug.trim());
      if (!options?.includeDrafts) {
        query = query.eq('status', 'published');
      }
      const { data, error } = await query.maybeSingle();
      if (error) throw mapSupabaseError(error, 'Failed to load journal entry by slug.');
      return data
        ? mapJournalRowToDomain(data as DbJournalEntryRow, (p) => this.storage.resolvePublicUrl(p))
        : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to load journal entry by slug.');
    }
  }

  async getAll(options?: JournalListOptions): Promise<JournalEntry[]> {
    try {
      let query = this.client
        .from('journal_entries')
        .select('*')
        .order('published_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false });

      if (options?.status && options.status !== 'all') {
        query = query.eq('status', options.status);
      }

      const { data, error } = await query;
      if (error) throw mapSupabaseError(error, 'Failed to list journal entries.');
      return ((data ?? []) as DbJournalEntryRow[]).map((row) =>
        mapJournalRowToDomain(row, (p) => this.storage.resolvePublicUrl(p))
      );
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to list journal entries.');
    }
  }

  async listPublished(): Promise<JournalEntry[]> {
    return this.getAll({ status: 'published' });
  }

  async create(input: JournalCreateInput): Promise<JournalEntry> {
    if (!input.title?.trim() || !input.content?.trim()) {
      throw createValidationError('Journal entry title and content are required.');
    }
    let slug: string;
    if (input.slug !== undefined) {
      if (!input.slug.trim()) {
        throw createValidationError('Journal URL slug cannot be blank.');
      }
      const cleaned = normalizeManualOrTitleSlug(input.slug, '', 'entry');
      if (!cleaned) {
        throw createValidationError('Journal URL slug cannot be blank.');
      }
      slug = cleaned;
    } else {
      slug = normalizeManualOrTitleSlug(undefined, input.title, 'entry');
      if (!slug) {
        throw createValidationError('Journal URL slug could not be derived.');
      }
    }
    const safeCover = input.coverImageUrl ? assertNonDataImageUrl(input.coverImageUrl) : undefined;
    try {
      const { data, error } = await this.client
        .from('journal_entries')
        .insert(mapJournalCreateToDb({ ...input, coverImageUrl: safeCover }, slug))
        .select('*')
        .single();

      if (error) throw mapSupabaseError(error, 'Failed to create journal entry.');
      return mapJournalRowToDomain(data as DbJournalEntryRow, (p) => this.storage.resolvePublicUrl(p));
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to create journal entry.');
    }
  }

  async update(id: string, patch: JournalUpdateInput): Promise<JournalEntry> {
    const normalizedPatch: JournalUpdateInput = { ...patch };
    if (normalizedPatch.slug !== undefined) {
      if (!normalizedPatch.slug.trim()) {
        throw createValidationError('Journal URL slug cannot be blank.');
      }
      const cleaned = normalizeManualOrTitleSlug(normalizedPatch.slug, '', 'entry');
      if (!cleaned) {
        throw createValidationError('Journal URL slug cannot be blank.');
      }
      normalizedPatch.slug = cleaned;
    }
    if (normalizedPatch.coverImageUrl !== undefined) {
      normalizedPatch.coverImageUrl = assertNonDataImageUrl(normalizedPatch.coverImageUrl);
    }
    try {
      const { data, error } = await this.client
        .from('journal_entries')
        .update(mapJournalPatchToDb(normalizedPatch))
        .eq('id', id)
        .select('*')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to update journal entry.', { entity: 'JournalEntry', identifier: id });
      }
      if (!data) throw createNotFoundError('JournalEntry', id);
      return mapJournalRowToDomain(data as DbJournalEntryRow, (p) => this.storage.resolvePublicUrl(p));
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to update journal entry.', { entity: 'JournalEntry', identifier: id });
    }
  }

  async publish(id: string): Promise<JournalEntry> {
    return this.update(id, { status: 'published', publishedAt: new Date().toISOString() });
  }

  async unpublish(id: string): Promise<JournalEntry> {
    return this.update(id, { status: 'draft' });
  }

  async delete(id: string): Promise<boolean> {
    try {
      const { data, error } = await this.client
        .from('journal_entries')
        .delete()
        .eq('id', id)
        .select('id')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to delete journal entry.', { entity: 'JournalEntry', identifier: id });
      }
      if (!data) throw createNotFoundError('JournalEntry', id);
      return true;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to delete journal entry.', { entity: 'JournalEntry', identifier: id });
    }
  }
}

export class SupabaseInquiryRepository implements InquiryRepository {
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  async getById(id: string): Promise<CustomerLead | null> {
    try {
      const { data, error } = await this.client
        .from('customer_inquiries')
        .select('*, customers(full_name, email, phone), inquiry_framing_configs(configuration_snapshot, estimated_total_paise)')
        .eq('id', id)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to load inquiry.');
      return data ? mapInquiryRowToDomain(data as DbInquiryRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to load inquiry.');
    }
  }

  async getAll(): Promise<CustomerLead[]> {
    try {
      const { data, error } = await this.client
        .from('customer_inquiries')
        .select('*, customers(full_name, email, phone), inquiry_framing_configs(configuration_snapshot, estimated_total_paise)')
        .order('created_at', { ascending: false });

      if (error) throw mapSupabaseError(error, 'Failed to list inquiries.');
      return ((data ?? []) as DbInquiryRow[]).map(mapInquiryRowToDomain);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to list inquiries.');
    }
  }

  async create(input: LeadCreateInput): Promise<CustomerLead> {
    if (!input.customerName?.trim()) {
      throw createValidationError('Customer name is required.');
    }
    const digits = input.phone.replace(/[^\d]/g, '');
    if (digits.length < 7 || digits.length > 15) {
      throw createValidationError('Phone number must contain between 7 and 15 digits.');
    }

    const artworkUuid = normalizeInquiryArtworkUuid(input.artworkId);
    const payload = mapLeadCreateToSubmissionPayload(input);

    try {
      const { data, error } = await this.client.functions.invoke('submit-inquiry', {
        body: payload,
      });

      if (error) {
        const edgeErr = error as {
          name?: string;
          message?: string;
          context?: Response;
        };

        if (edgeErr.name === 'FunctionsFetchError') {
          throw createNetworkError(
            edgeErr.message || 'Unable to reach inquiry submission endpoint.'
          );
        }

        if (edgeErr.context && typeof edgeErr.context.json === 'function') {
          const status = edgeErr.context.status;
          let errPayload: { error?: string; code?: string } = {};
          try {
            errPayload = (await edgeErr.context.clone().json()) as {
              error?: string;
              code?: string;
            };
          } catch {
            // Fallback cleanly to outer message
          }
          const msg = errPayload.error || edgeErr.message || 'Failed to submit inquiry.';
          if (status === 429 || errPayload.code === 'RATE_LIMITED') {
            const retryAfterRaw = edgeErr.context.headers?.get('Retry-After');
            const retryAfter = retryAfterRaw ? Number(retryAfterRaw) : undefined;
            throw createRateLimitError(
              msg,
              Number.isFinite(retryAfter) ? retryAfter : undefined
            );
          }
          if (status === 404) {
            throw createNotFoundError('Artwork', artworkUuid ?? 'unknown');
          }
          if (status === 401 || status === 403) {
            throw createUnauthorizedError(msg);
          }
          if (status === 413 || errPayload.code === 'PAYLOAD_TOO_LARGE') {
            throw createPayloadTooLargeError(
              'Your inquiry details exceed the maximum allowed size. Please shorten your notes and try again.',
              { status: 413, code: errPayload.code ?? 'PAYLOAD_TOO_LARGE' }
            );
          }
          if (status === 400 || status === 415 || status === 422) {
            throw createValidationError(msg);
          }
          throw mapSupabaseError({ status, code: errPayload.code, message: msg }, msg);
        }

        throw mapSupabaseError(error, 'Failed to submit inquiry.');
      }

      const res = (data ?? {}) as {
        id?: string;
        inquiryNumber?: string;
        status?: LeadStatus;
        createdAt?: string;
        updatedAt?: string;
      };

      if (!res.id) {
        throw mapSupabaseError(new Error('Missing inquiry ID from submit-inquiry response.'), 'Failed to submit inquiry.');
      }

      return {
        id: res.id,
        inquiryNumber: res.inquiryNumber,
        createdAt: res.createdAt ?? new Date().toISOString(),
        updatedAt: res.updatedAt ?? res.createdAt ?? new Date().toISOString(),
        customerName: input.customerName.trim(),
        phone: input.phone.trim(),
        email: input.email.trim(),
        notes: input.notes?.trim() || `Inquiry for ${input.artworkTitle}`,
        internalNotes: '',
        inquiryType: input.inquiryType,
        artworkId: artworkUuid ?? (input.inquiryType === 'commission_or_print' ? 'commission-custom' : 'general-inquiry'),
        artworkTitle: input.artworkTitle,
        artworkDimensions: input.artworkDimensions,
        mediumRequest: input.mediumRequest,
        requestedWidth: input.requestedWidth,
        requestedHeight: input.requestedHeight,
        selectedFrameSKU: input.selectedFrameSKU,
        selectedFrameName: input.selectedFrameName,
        matboardWidth: input.matboardWidth,
        matboardColor: input.matboardColor,
        glazing: input.glazing,
        printSize: input.printSize,
        priceBreakdown: input.priceBreakdown,
        totalPriceINR: input.totalPriceINR,
        status:
          res.status && (ALL_LEAD_STATUSES as readonly string[]).includes(res.status)
            ? res.status
            : 'new',
      };
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to submit inquiry.');
    }
  }

  async update(id: string, patch: InquiryUpdateInput): Promise<CustomerLead> {
    const dbPatch: Record<string, unknown> = {};
    if (patch.status !== undefined) {
      if (!(ALL_LEAD_STATUSES as readonly string[]).includes(patch.status)) {
        throw createValidationError(`Invalid inquiry status: ${patch.status}`);
      }
      dbPatch.status = patch.status;
    }
    if (patch.internalNotes !== undefined) {
      dbPatch.internal_notes = patch.internalNotes;
    }

    if (Object.keys(dbPatch).length === 0) {
      const existing = await this.getById(id);
      if (!existing) throw createNotFoundError('CustomerLead', id);
      return existing;
    }

    try {
      const { data, error } = await this.client
        .from('customer_inquiries')
        .update(dbPatch)
        .eq('id', id)
        .select('*, customers(full_name, email, phone), inquiry_framing_configs(configuration_snapshot, estimated_total_paise)')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to update inquiry.', { entity: 'CustomerLead', identifier: id });
      }
      if (!data) throw createNotFoundError('CustomerLead', id);
      return mapInquiryRowToDomain(data as DbInquiryRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to update inquiry.', { entity: 'CustomerLead', identifier: id });
    }
  }

  async updateStatus(id: string, status: LeadStatus): Promise<CustomerLead> {
    return this.update(id, { status });
  }

  async exportLeads(format: 'json' | 'csv'): Promise<string> {
    const leads = await this.getAll();
    if (format === 'json') {
      return JSON.stringify(leads, null, 2);
    }
    const headers = [
      'ID',
      'InquiryNumber',
      'Date',
      'UpdatedAt',
      'Status',
      'InquiryType',
      'CustomerName',
      'Phone',
      'Email',
      'Artwork',
      'TotalINR',
      'CustomerNotes',
      'InternalNotes',
    ];
    const rows = leads.map((lead) =>
      [
        lead.id,
        lead.inquiryNumber ?? '',
        lead.createdAt,
        lead.updatedAt ?? lead.createdAt,
        lead.status,
        lead.inquiryType,
        lead.customerName,
        lead.phone,
        lead.email,
        lead.artworkTitle,
        lead.totalPriceINR,
        lead.notes,
        lead.internalNotes ?? '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    return [headers.join(','), ...rows].join('\r\n');
  }

  async delete(): Promise<boolean> {
    throw createConflictError('Customer inquiry records cannot be deleted directly.');
  }
}
