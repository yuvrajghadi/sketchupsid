// ============================================================================
// Sid's Artverse — Compensating Storage + PostgreSQL Artwork Media Workflows
// Coordinates atomic-equivalent Storage uploads, DB commits, rollbacks,
// safe replacement ordering, and short-lived private signed URL generation.
// ============================================================================

import {
  ORIGINALS_ARTWORK_BUCKET,
  PUBLIC_ARTWORK_BUCKET,
  SIGNED_URL_TTL_SECONDS,
  StorageSecurityError,
  assertCanonicalEditorialPath,
  assertSafeStoragePath,
  assertValidUuid,
  buildArtworkObjectPaths,
  buildJournalObjectPath,
  buildStudioObjectPath,
  inspectAndValidateImageBinary,
  normalizeEditorialReferenceValue,
  MAX_PUBLIC_OBJECT_BYTES,
} from './storagePolicy.ts';
import type { ImageProcessorAdapter, PreEncodedDerivativesInput } from './imageProcessor.ts';
import { stripImageMetadata } from './imageProcessor.ts';
import { verifyArtistAdminRequest, type CallerAuthClient, type AdminTableReaderClient } from './adminAuth.ts';
import { sanitizeErrorForLog } from './edgeRuntime.ts';

export interface StorageBucketAdapter {
  upload: (
    path: string,
    bytes: Uint8Array,
    options: { contentType: string; cacheControl?: string; upsert: boolean }
  ) => Promise<{ data: { path: string } | null; error: { message?: string } | null }>;
  remove: (paths: string[]) => Promise<{ data: unknown; error: { message?: string } | null }>;
  createSignedUrl: (
    path: string,
    expiresIn: number,
    options?: { download?: string | boolean }
  ) => Promise<{ data: { signedUrl: string } | null; error: { message?: string } | null }>;
}

export interface DbArtworkImageRecord {
  id: string;
  artwork_id: string;
  original_path: string | null;
  display_path: string | null;
  thumbnail_path: string | null;
  alt_text: string | null;
  natural_width: number | null;
  natural_height: number | null;
  sort_order: number;
  created_at?: string;
  version?: number;
}

export interface EditorialReferencePageResult<TRow> {
  data: TRow[] | null;
  error: { message?: string } | null;
  count?: number | null;
}

export interface EditorialReferenceFilterChain<TRow>
  extends PromiseLike<EditorialReferencePageResult<TRow>> {
  not: (column: string, operator: string, value: unknown) => EditorialReferenceFilterChain<TRow>;
  neq: (column: string, value: unknown) => EditorialReferenceFilterChain<TRow>;
  order: (column: string, options?: { ascending?: boolean }) => EditorialReferenceFilterChain<TRow>;
  limit: (count: number) => EditorialReferenceFilterChain<TRow>;
  gt: (column: string, value: string | number) => EditorialReferenceFilterChain<TRow>;
}

export interface EditorialReferenceQueryBuilder<TRow> {
  select: (
    columns: string,
    options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }
  ) => EditorialReferenceFilterChain<TRow>;
}

export interface ArtworkStorageServiceClient extends AdminTableReaderClient {
  storage: {
    from: (bucket: string) => StorageBucketAdapter;
  };
  from: ((table: 'admin_users') => ReturnType<AdminTableReaderClient['from']>) &
    ((table: 'artworks') => {
      select: (columns: string) => {
        eq: (col: string, val: string) => {
          maybeSingle: () => Promise<{
            data: { id: string; title?: string } | null;
            error: { message?: string } | null;
          }>;
        };
      };
    }) &
    ((table: 'artwork_images') => {
      select: (columns: string) => {
        eq: (col: string, val: string) => {
          maybeSingle: () => Promise<{
            data: DbArtworkImageRecord | null;
            error: { message?: string } | null;
          }>;
        };
      };
      insert: (payload: Record<string, unknown>) => {
        select: (columns: string) => {
          single: () => Promise<{
            data: DbArtworkImageRecord | null;
            error: { message?: string } | null;
          }>;
        };
      };
      update: (payload: Record<string, unknown>) => {
        eq: (col: string, val: string) => {
          select: (columns: string) => {
            single: () => Promise<{
              data: DbArtworkImageRecord | null;
              error: { message?: string } | null;
            }>;
          };
        };
      };
      delete: () => {
        eq: (col: string, val: string) => Promise<{ error: { message?: string } | null }>;
      };
    }) &
    ((table: 'journal_entries') => EditorialReferenceQueryBuilder<{ id: string; cover_image_path: string | null }>) &
    ((table: 'studio_settings') => EditorialReferenceQueryBuilder<{ id: number; artist_portrait_path: string | null }>) &
    ((table: 'audit_logs') => {
      insert: (payload: Record<string, unknown>) => Promise<{ error: { message?: string } | null }>;
    });
  rpc?: (
    fn: string,
    args?: Record<string, unknown>
  ) => Promise<{ data: unknown; error: { message?: string; code?: string } | null }>;
}

export interface WorkflowDependencies {
  authorizationHeader: string | null | undefined;
  userClient: CallerAuthClient;
  serviceClient: ArtworkStorageServiceClient;
  imageProcessor: ImageProcessorAdapter;
  requireAal2?: boolean;
  uuidGenerator?: () => string;
  editorialReferencePageSize?: number;
}

interface UploadedObjectRef {
  bucket: string;
  path: string;
}

interface MockUploadIdempotencyEntry {
  payloadHash: string;
  status: 'in_progress' | 'completed' | 'failed';
  imageId: string | null;
  artworkId: string;
  expiresAtMs: number;
  updatedAtMs: number;
}

const mockUploadIdempotencyByClient = new WeakMap<
  object,
  Map<string, MockUploadIdempotencyEntry>
>();

const CANONICAL_ARTWORK_PUBLIC_PATH_REGEX =
  /^artworks\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(display|thumb)\.webp$/;
const CANONICAL_ARTWORK_ORIGINAL_PATH_REGEX =
  /^originals\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

function classifyCanonicalArtworkPath(
  rawPath: string
): { bucket: string; path: string } | null {
  const safePath = assertSafeStoragePath(rawPath);
  if (CANONICAL_ARTWORK_PUBLIC_PATH_REGEX.test(safePath)) {
    return { bucket: PUBLIC_ARTWORK_BUCKET, path: safePath };
  }
  if (CANONICAL_ARTWORK_ORIGINAL_PATH_REGEX.test(safePath)) {
    return { bucket: ORIGINALS_ARTWORK_BUCKET, path: safePath };
  }
  return null;
}

async function sha256Hex(input: Uint8Array | string): Promise<string> {
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const copied = new Uint8Array(bytes.byteLength);
  copied.set(bytes);
  try {
    const digest = await crypto.subtle.digest('SHA-256', copied.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch (err) {
    // Support Node+jsdom dual-realm Uint8Array instances during test execution
    const nodeBufferCtor = (
      globalThis as { Buffer?: { from: (arr: Uint8Array) => Uint8Array } }
    ).Buffer;
    if (nodeBufferCtor && typeof nodeBufferCtor.from === 'function') {
      const buf = nodeBufferCtor.from(copied);
      const digest = await crypto.subtle.digest(
        'SHA-256',
        buf as unknown as BufferSource
      );
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    throw err;
  }
}

export async function computeArtworkUploadPayloadHash(params: {
  artworkId: string;
  originalBytes: Uint8Array;
  declaredMime?: string | null;
  altText?: string | null;
  sortOrder: number;
  preEncodedDerivatives?: PreEncodedDerivativesInput;
}): Promise<string> {
  const originalSha256 = await sha256Hex(params.originalBytes);
  const displaySha256 = params.preEncodedDerivatives?.displayBytes
    ? await sha256Hex(params.preEncodedDerivatives.displayBytes)
    : null;
  const thumbnailSha256 = params.preEncodedDerivatives?.thumbnailBytes
    ? await sha256Hex(params.preEncodedDerivatives.thumbnailBytes)
    : null;

  const canonical = JSON.stringify({
    artworkId: params.artworkId,
    sortOrder: params.sortOrder,
    altText: (params.altText ?? '').trim(),
    declaredMime: (params.declaredMime ?? '').trim().toLowerCase(),
    originalSha256,
    displaySha256,
    thumbnailSha256,
  });

  return sha256Hex(canonical);
}

async function cleanupUploadedObjectsDetailed(
  serviceClient: ArtworkStorageServiceClient,
  objects: UploadedObjectRef[]
): Promise<{ warnings: string[]; failedPaths: string[] }> {
  const warnings: string[] = [];
  const failedPaths: string[] = [];
  const byBucket = new Map<string, string[]>();
  for (const obj of objects) {
    if (!obj.path) continue;
    const list = byBucket.get(obj.bucket) ?? [];
    list.push(obj.path);
    byBucket.set(obj.bucket, list);
  }
  for (const [bucket, paths] of byBucket.entries()) {
    const { error } = await serviceClient.storage.from(bucket).remove(paths);
    if (error) {
      warnings.push(`Failed removing ${bucket}:${paths.join(',')} (${error.message ?? 'unknown error'})`);
      for (const p of paths) {
        if (!failedPaths.includes(p)) {
          failedPaths.push(p);
        }
      }
    }
  }
  return { warnings, failedPaths };
}

async function cleanupUploadedObjects(
  serviceClient: ArtworkStorageServiceClient,
  objects: UploadedObjectRef[]
): Promise<string[]> {
  const { warnings } = await cleanupUploadedObjectsDetailed(serviceClient, objects);
  return warnings;
}

async function uploadBatchWithRollback(
  serviceClient: ArtworkStorageServiceClient,
  items: Array<{
    bucket: string;
    path: string;
    bytes: Uint8Array;
    contentType: string;
    cacheControl?: string;
  }>
): Promise<UploadedObjectRef[]> {
  const uploaded: UploadedObjectRef[] = [];
  for (const item of items) {
    const { error } = await serviceClient.storage.from(item.bucket).upload(item.path, item.bytes, {
      contentType: item.contentType,
      cacheControl: item.cacheControl,
      upsert: false,
    });
    if (error) {
      const rollbackWarnings = await cleanupUploadedObjects(serviceClient, uploaded);
      if (rollbackWarnings.length > 0 && typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error(
          '[artwork-storage] rollback cleanup partial failure:',
          JSON.stringify(rollbackWarnings.map((w) => sanitizeErrorForLog(w)))
        );
      }
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[artwork-storage] upload failed:', JSON.stringify(sanitizeErrorForLog(error)));
      }
      throw new StorageSecurityError(
        'STORAGE_UPLOAD_FAILED',
        'Storage upload failed. Please retry.',
        502
      );
    }
    uploaded.push({ bucket: item.bucket, path: item.path });
  }
  return uploaded;
}

async function recordAuditLogSafe(
  serviceClient: ArtworkStorageServiceClient,
  actorUserId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata: Record<string, unknown>
): Promise<void> {
  try {
    await serviceClient.from('audit_logs').insert({
      actor_user_id: actorUserId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      metadata,
    });
  } catch {
    // Non-fatal in storage workflow; never leak tokens or raw bytes into metadata
  }
}

export async function uploadArtworkMediaWorkflow(
  deps: WorkflowDependencies,
  input: {
    artworkId: string;
    originalBytes: Uint8Array;
    declaredMime?: string | null;
    originalFilename?: string | null;
    altText?: string | null;
    sortOrder?: number;
    idempotencyKey?: string | null;
    preEncodedDerivatives?: PreEncodedDerivativesInput;
  }
): Promise<{
  image: DbArtworkImageRecord;
  uploadedPaths: { displayPath: string; thumbnailPath: string };
  deduplicated?: boolean;
}> {
  const admin = await verifyArtistAdminRequest({
    authorizationHeader: deps.authorizationHeader,
    userClient: deps.userClient,
    serviceClient: deps.serviceClient,
    requireAal2: deps.requireAal2,
  });

  const artworkId = assertValidUuid(input.artworkId, 'artworkId');
  if (
    input.sortOrder !== undefined &&
    (!Number.isInteger(input.sortOrder) || input.sortOrder < 0)
  ) {
    throw new StorageSecurityError(
      'INVALID_SORT_ORDER',
      'sortOrder must be a non-negative integer.',
      400
    );
  }
  const sortOrder = typeof input.sortOrder === 'number' ? input.sortOrder : 0;

  const trimmedIdemKey = input.idempotencyKey?.trim();
  const idempotencyKey = trimmedIdemKey
    ? assertValidUuid(trimmedIdemKey, 'idempotencyKey')
    : null;

  const { data: artworkRow, error: artworkErr } = await deps.serviceClient
    .from('artworks')
    .select('id, title')
    .eq('id', artworkId)
    .maybeSingle();

  if (artworkErr || !artworkRow) {
    throw new StorageSecurityError('ARTWORK_NOT_FOUND', `Artwork ${artworkId} does not exist.`, 404);
  }

  let payloadHash: string | null = null;
  let mockIdemMap: Map<string, MockUploadIdempotencyEntry> | null = null;
  let mockIdemScopeKey: string | null = null;

  if (idempotencyKey) {
    payloadHash = await computeArtworkUploadPayloadHash({
      artworkId,
      originalBytes: input.originalBytes,
      declaredMime: input.declaredMime,
      altText: input.altText,
      sortOrder,
      preEncodedDerivatives: input.preEncodedDerivatives,
    });

    if (typeof deps.serviceClient.rpc === 'function') {
      const { data: beginRows, error: beginErr } = await deps.serviceClient.rpc(
        'begin_artwork_upload_idempotency',
        {
          p_admin_user_id: admin.userId,
          p_artwork_id: artworkId,
          p_idempotency_key: idempotencyKey,
          p_payload_hash: payloadHash,
        }
      );

      if (beginErr) {
        if (/ARTWORK_NOT_FOUND/i.test(beginErr.message ?? '')) {
          throw new StorageSecurityError('ARTWORK_NOT_FOUND', `Artwork ${artworkId} does not exist.`, 404);
        }
        throw new StorageSecurityError(
          'IDEMPOTENCY_CHECK_FAILED',
          'Unable to verify artwork upload idempotency state.',
          500
        );
      }

      const beginRow = (Array.isArray(beginRows) ? beginRows[0] : beginRows) as
        | ({ outcome?: string; image_id?: string | null } & Partial<DbArtworkImageRecord>)
        | null
        | undefined;

      switch (beginRow?.outcome) {
        case 'conflict':
          throw new StorageSecurityError(
            'IDEMPOTENCY_CONFLICT',
            'This upload operation key was already used with a different image or metadata.',
            409
          );
        case 'in_progress':
          throw new StorageSecurityError(
            'UPLOAD_IN_PROGRESS',
            'An artwork upload with this operation key is already in progress. Please wait and retry.',
            409
          );
        case 'expired':
          throw new StorageSecurityError(
            'IDEMPOTENCY_KEY_EXPIRED',
            'This upload operation key has expired. Please start a fresh upload.',
            409
          );
        case 'incomplete':
          throw new StorageSecurityError(
            'UPLOAD_STATE_INCOMPLETE',
            'Previous artwork upload database record was incomplete. Please retry the upload.',
            409
          );
        case 'replay': {
          if (
            !beginRow.image_id ||
            !beginRow.original_path ||
            !beginRow.display_path ||
            !beginRow.thumbnail_path
          ) {
            throw new StorageSecurityError(
              'UPLOAD_STATE_INCOMPLETE',
              'Previous artwork upload database record was incomplete. Please retry the upload.',
              409
            );
          }
          const replayedImage: DbArtworkImageRecord = {
            id: beginRow.image_id,
            artwork_id: beginRow.artwork_id ?? artworkId,
            original_path: beginRow.original_path,
            display_path: beginRow.display_path,
            thumbnail_path: beginRow.thumbnail_path,
            alt_text: beginRow.alt_text ?? null,
            natural_width: beginRow.natural_width ?? null,
            natural_height: beginRow.natural_height ?? null,
            sort_order: beginRow.sort_order ?? sortOrder,
            created_at: beginRow.created_at,
            version: typeof beginRow.version === 'number' ? beginRow.version : 1,
          };
          return {
            image: replayedImage,
            uploadedPaths: {
              displayPath: beginRow.display_path,
              thumbnailPath: beginRow.thumbnail_path,
            },
            deduplicated: true,
          };
        }
        case 'acquired':
          break;
        default:
          throw new StorageSecurityError(
            'IDEMPOTENCY_CHECK_FAILED',
            'Unexpected idempotency state returned by database.',
            500
          );
      }
    } else {
      let existingMap = mockUploadIdempotencyByClient.get(deps.serviceClient);
      if (!existingMap) {
        existingMap = new Map();
        mockUploadIdempotencyByClient.set(deps.serviceClient, existingMap);
      }
      mockIdemMap = existingMap;
      mockIdemScopeKey = `${admin.userId}:${artworkId}:${idempotencyKey}`;
      const existingEntry = existingMap.get(mockIdemScopeKey);
      const now = Date.now();
      if (existingEntry) {
        if (existingEntry.payloadHash !== payloadHash) {
          throw new StorageSecurityError(
            'IDEMPOTENCY_CONFLICT',
            'This upload operation key was already used with a different image or metadata.',
            409
          );
        }
        if (existingEntry.status === 'completed') {
          if (existingEntry.expiresAtMs <= now) {
            throw new StorageSecurityError(
              'IDEMPOTENCY_KEY_EXPIRED',
              'This upload operation key has expired. Please start a fresh upload.',
              409
            );
          }
          if (existingEntry.imageId) {
            const { data: verifiedImg } = await deps.serviceClient
              .from('artwork_images')
              .select(
                'id, artwork_id, original_path, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, created_at, version'
              )
              .eq('id', existingEntry.imageId)
              .maybeSingle();
            if (
              verifiedImg &&
              verifiedImg.original_path &&
              verifiedImg.display_path &&
              verifiedImg.thumbnail_path
            ) {
              return {
                image: verifiedImg,
                uploadedPaths: {
                  displayPath: verifiedImg.display_path,
                  thumbnailPath: verifiedImg.thumbnail_path,
                },
                deduplicated: true,
              };
            }
          }
          existingEntry.status = 'failed';
          existingEntry.updatedAtMs = now;
          throw new StorageSecurityError(
            'UPLOAD_STATE_INCOMPLETE',
            'Previous artwork upload database record was incomplete. Please retry the upload.',
            409
          );
        }
        if (existingEntry.status === 'in_progress' && now - existingEntry.updatedAtMs < 300_000) {
          throw new StorageSecurityError(
            'UPLOAD_IN_PROGRESS',
            'An artwork upload with this operation key is already in progress. Please wait and retry.',
            409
          );
        }
      }
      existingMap.set(mockIdemScopeKey, {
        payloadHash,
        status: 'in_progress',
        imageId: null,
        artworkId,
        expiresAtMs: now + 86_400_000,
        updatedAtMs: now,
      });
    }
  }

  const markIdempotencyFailedSafe = async () => {
    if (!idempotencyKey || !payloadHash) return;
    if (typeof deps.serviceClient.rpc === 'function') {
      try {
        await deps.serviceClient.rpc('fail_artwork_upload_idempotency', {
          p_admin_user_id: admin.userId,
          p_artwork_id: artworkId,
          p_idempotency_key: idempotencyKey,
          p_payload_hash: payloadHash,
        });
      } catch {
        // Never mask primary error
      }
    } else if (mockIdemMap && mockIdemScopeKey) {
      const entry = mockIdemMap.get(mockIdemScopeKey);
      if (entry && entry.status === 'in_progress' && entry.payloadHash === payloadHash) {
        entry.status = 'failed';
        entry.updatedAtMs = Date.now();
      }
    }
  };

  let uploaded: UploadedObjectRef[] = [];
  try {
    const processed = await deps.imageProcessor.processArtworkUpload({
      originalBytes: input.originalBytes,
      declaredMime: input.declaredMime,
      originalFilename: input.originalFilename,
      preEncodedDerivatives: input.preEncodedDerivatives,
    });

    const imageId = (deps.uuidGenerator ?? (() => crypto.randomUUID()))();
    const paths = buildArtworkObjectPaths(artworkId, imageId, processed.original.mimeType);

    uploaded = await uploadBatchWithRollback(deps.serviceClient, [
      {
        bucket: ORIGINALS_ARTWORK_BUCKET,
        path: paths.originalPath,
        bytes: processed.original.bytes,
        contentType: processed.original.mimeType,
        cacheControl: 'no-store',
      },
      {
        bucket: PUBLIC_ARTWORK_BUCKET,
        path: paths.displayPath,
        bytes: processed.display.bytes,
        contentType: 'image/webp',
        cacheControl: '31536000',
      },
      {
        bucket: PUBLIC_ARTWORK_BUCKET,
        path: paths.thumbnailPath,
        bytes: processed.thumbnail.bytes,
        contentType: 'image/webp',
        cacheControl: '31536000',
      },
    ]);

    const resolvedAltText = input.altText?.trim() || artworkRow.title || 'Artwork';
    let insertedRow: DbArtworkImageRecord | null = null;
    let insertErr: { message?: string; code?: string } | null = null;

    if (idempotencyKey && payloadHash && typeof deps.serviceClient.rpc === 'function') {
      const { data: finRows, error: finErr } = await deps.serviceClient.rpc(
        'finalize_artwork_upload_idempotency',
        {
          p_admin_user_id: admin.userId,
          p_artwork_id: artworkId,
          p_idempotency_key: idempotencyKey,
          p_payload_hash: payloadHash,
          p_image_id: imageId,
          p_original_path: paths.originalPath,
          p_display_path: paths.displayPath,
          p_thumbnail_path: paths.thumbnailPath,
          p_alt_text: resolvedAltText,
          p_natural_width: processed.original.naturalWidth,
          p_natural_height: processed.original.naturalHeight,
          p_sort_order: sortOrder,
        }
      );
      insertErr = finErr;
      insertedRow = (Array.isArray(finRows) ? finRows[0] : finRows) as DbArtworkImageRecord | null;
    } else {
      const insertRes = await deps.serviceClient
        .from('artwork_images')
        .insert({
          id: imageId,
          artwork_id: artworkId,
          original_path: paths.originalPath,
          display_path: paths.displayPath,
          thumbnail_path: paths.thumbnailPath,
          alt_text: resolvedAltText,
          natural_width: processed.original.naturalWidth,
          natural_height: processed.original.naturalHeight,
          sort_order: sortOrder,
        })
        .select('id, artwork_id, original_path, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, created_at')
        .single();
      insertedRow = insertRes.data;
      insertErr = insertRes.error as { message?: string; code?: string } | null;
    }

    if (insertErr || !insertedRow) {
      await cleanupUploadedObjects(deps.serviceClient, uploaded);
      await markIdempotencyFailedSafe();
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[artwork-storage] metadata insert failed:', JSON.stringify(sanitizeErrorForLog(insertErr)));
      }
      if (
        insertErr?.code === '23505' ||
        /duplicate key|artwork_images_primary_sort0_uidx/i.test(insertErr?.message ?? '')
      ) {
        throw new StorageSecurityError(
          'ARTWORK_PRIMARY_IMAGE_EXISTS',
          'A primary image already exists for this artwork. Refresh and use image replacement instead.',
          409
        );
      }
      throw new StorageSecurityError(
        'DB_PERSISTENCE_FAILED',
        'Failed to save artwork media metadata (uploads rolled back).',
        500
      );
    }

    if (mockIdemMap && mockIdemScopeKey && payloadHash) {
      mockIdemMap.set(mockIdemScopeKey, {
        payloadHash,
        status: 'completed',
        imageId: insertedRow.id,
        artworkId,
        expiresAtMs: Date.now() + 86_400_000,
        updatedAtMs: Date.now(),
      });
    }

    await recordAuditLogSafe(deps.serviceClient, admin.userId, 'ARTWORK_IMAGE_UPLOADED', 'artwork_images', insertedRow.id, {
      artworkId,
      displayPath: paths.displayPath,
      thumbnailPath: paths.thumbnailPath,
      idempotencyKey: idempotencyKey ?? undefined,
    });

    return {
      image: insertedRow,
      uploadedPaths: {
        displayPath: paths.displayPath,
        thumbnailPath: paths.thumbnailPath,
      },
      deduplicated: false,
    };
  } catch (err) {
    if (uploaded.length > 0 && !(err instanceof StorageSecurityError && err.code === 'DB_PERSISTENCE_FAILED')) {
      // Storage errors in uploadBatchWithRollback already clean up `uploaded`; ensure fail transition runs
    }
    await markIdempotencyFailedSafe();
    throw err;
  }
}

function assertValidExpectedDisplayPath(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new StorageSecurityError(
      'MISSING_EXPECTED_DISPLAY_PATH',
      'expectedDisplayPath is required for artwork image replacement.',
      400
    );
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new StorageSecurityError(
      'MISSING_EXPECTED_DISPLAY_PATH',
      'expectedDisplayPath is required for artwork image replacement.',
      400
    );
  }
  if (
    trimmed.length > 512 ||
    /^(data:|blob:|originals\/|artwork-originals\/)/i.test(trimmed) ||
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    /%2e|%5c/i.test(trimmed)
  ) {
    throw new StorageSecurityError(
      'INVALID_EXPECTED_DISPLAY_PATH',
      'expectedDisplayPath must be a valid display path without traversal or private original prefixes.',
      400
    );
  }
  if (!trimmed.startsWith('/') && !/^https:\/\//i.test(trimmed)) {
    assertSafeStoragePath(trimmed, PUBLIC_ARTWORK_BUCKET);
  }
  return trimmed;
}

export async function replaceArtworkMediaWorkflow(
  deps: WorkflowDependencies,
  input: {
    imageId: string;
    originalBytes: Uint8Array;
    declaredMime?: string | null;
    originalFilename?: string | null;
    altText?: string | null;
    expectedVersion: number;
    expectedDisplayPath: string;
    preEncodedDerivatives?: PreEncodedDerivativesInput;
  }
): Promise<{
  image: DbArtworkImageRecord;
  cleanupWarnings: string[];
  failedCleanupPaths: string[];
}> {
  const admin = await verifyArtistAdminRequest({
    authorizationHeader: deps.authorizationHeader,
    userClient: deps.userClient,
    serviceClient: deps.serviceClient,
    requireAal2: deps.requireAal2,
  });

  const imageId = assertValidUuid(input.imageId, 'imageId');
  if (input.expectedVersion === undefined || input.expectedVersion === null) {
    throw new StorageSecurityError(
      'MISSING_EXPECTED_VERSION',
      'expectedVersion is required for artwork image replacement.',
      400
    );
  }
  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw new StorageSecurityError(
      'INVALID_EXPECTED_VERSION',
      'expectedVersion must be a positive integer.',
      400
    );
  }
  const expectedDisplayTrimmed = assertValidExpectedDisplayPath(input.expectedDisplayPath);

  const { data: existing, error: fetchErr } = await deps.serviceClient
    .from('artwork_images')
    .select('id, artwork_id, original_path, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, version')
    .eq('id', imageId)
    .maybeSingle();

  if (fetchErr || !existing) {
    throw new StorageSecurityError('IMAGE_NOT_FOUND', `Artwork image ${imageId} was not found.`, 404);
  }

  if (
    typeof existing.version === 'number' &&
    existing.version !== input.expectedVersion
  ) {
    throw new StorageSecurityError(
      'CONCURRENT_MODIFICATION',
      'This artwork image was modified by another session. Refresh to load the latest version before retrying.',
      409
    );
  }
  if (existing.display_path !== expectedDisplayTrimmed) {
    throw new StorageSecurityError(
      'CONCURRENT_MODIFICATION',
      'This artwork image was replaced by another session. Refresh to load the latest version before retrying.',
      409
    );
  }

  const effectiveExpectedVersion = input.expectedVersion;
  const effectiveExpectedDisplayPath = expectedDisplayTrimmed;

  const processed = await deps.imageProcessor.processArtworkUpload({
    originalBytes: input.originalBytes,
    declaredMime: input.declaredMime,
    originalFilename: input.originalFilename,
    preEncodedDerivatives: input.preEncodedDerivatives,
  });

  // Always allocate a brand-new file UUID so previous objects remain intact until DB commits
  const nextObjectUuid = (deps.uuidGenerator ?? (() => crypto.randomUUID()))();
  const nextPaths = buildArtworkObjectPaths(existing.artwork_id, nextObjectUuid, processed.original.mimeType);

  const newlyUploaded = await uploadBatchWithRollback(deps.serviceClient, [
    {
      bucket: ORIGINALS_ARTWORK_BUCKET,
      path: nextPaths.originalPath,
      bytes: processed.original.bytes,
      contentType: processed.original.mimeType,
      cacheControl: 'no-store',
    },
    {
      bucket: PUBLIC_ARTWORK_BUCKET,
      path: nextPaths.displayPath,
      bytes: processed.display.bytes,
      contentType: 'image/webp',
      cacheControl: '31536000',
    },
    {
      bucket: PUBLIC_ARTWORK_BUCKET,
      path: nextPaths.thumbnailPath,
      bytes: processed.thumbnail.bytes,
      contentType: 'image/webp',
      cacheControl: '31536000',
    },
  ]);

  let updatedRow: DbArtworkImageRecord | null = null;
  let oldOriginalPath: string | null = existing.original_path;
  let oldDisplayPath: string | null = existing.display_path;
  let oldThumbnailPath: string | null = existing.thumbnail_path;

  if (typeof deps.serviceClient.rpc === 'function') {
    const { data: casRows, error: casErr } = await deps.serviceClient.rpc(
      'commit_artwork_image_replacement',
      {
        p_image_id: imageId,
        p_new_original_path: nextPaths.originalPath,
        p_new_display_path: nextPaths.displayPath,
        p_new_thumbnail_path: nextPaths.thumbnailPath,
        p_alt_text: input.altText !== undefined ? input.altText : existing.alt_text,
        p_natural_width: processed.original.naturalWidth,
        p_natural_height: processed.original.naturalHeight,
        p_expected_version: effectiveExpectedVersion,
        p_expected_display_path: effectiveExpectedDisplayPath,
      }
    );

    if (casErr) {
      // Roll back ONLY this caller's newly uploaded objects; never touch winner's objects
      await cleanupUploadedObjects(deps.serviceClient, newlyUploaded);
      const errMsg = casErr.message ?? '';
      if (casErr.code === '40001' || /CONCURRENT_MODIFICATION/i.test(errMsg)) {
        throw new StorageSecurityError(
          'CONCURRENT_MODIFICATION',
          'This artwork image was modified concurrently by another administrator. Refresh to view the latest image.',
          409
        );
      }
      if (/ARTWORK_IMAGE_NOT_FOUND/i.test(errMsg) || casErr.code === 'P0002') {
        throw new StorageSecurityError('IMAGE_NOT_FOUND', `Artwork image ${imageId} was not found.`, 404);
      }
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[artwork-storage] metadata CAS update failed:', JSON.stringify(sanitizeErrorForLog(casErr)));
      }
      throw new StorageSecurityError(
        'DB_UPDATE_FAILED',
        'Failed updating artwork media metadata; previous media preserved and new uploads rolled back.',
        500
      );
    }

    const row = (Array.isArray(casRows) ? casRows[0] : casRows) as
      | (DbArtworkImageRecord & {
          old_original_path?: string | null;
          old_display_path?: string | null;
          old_thumbnail_path?: string | null;
        })
      | null;

    if (!row) {
      await cleanupUploadedObjects(deps.serviceClient, newlyUploaded);
      throw new StorageSecurityError(
        'DB_UPDATE_FAILED',
        'Failed updating artwork media metadata; previous media preserved and new uploads rolled back.',
        500
      );
    }

    updatedRow = row;
    oldOriginalPath = row.old_original_path ?? existing.original_path;
    oldDisplayPath = row.old_display_path ?? existing.display_path;
    oldThumbnailPath = row.old_thumbnail_path ?? existing.thumbnail_path;
  } else {
    // Re-read current record before update so mocked concurrent modifications fail cleanly
    const { data: latestRow } = await deps.serviceClient
      .from('artwork_images')
      .select('id, artwork_id, original_path, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, version')
      .eq('id', imageId)
      .maybeSingle();

    if (!latestRow) {
      await cleanupUploadedObjects(deps.serviceClient, newlyUploaded);
      throw new StorageSecurityError('IMAGE_NOT_FOUND', `Artwork image ${imageId} was not found.`, 404);
    }

    if (
      (typeof latestRow.version === 'number' && latestRow.version !== effectiveExpectedVersion) ||
      (effectiveExpectedDisplayPath && latestRow.display_path !== effectiveExpectedDisplayPath)
    ) {
      await cleanupUploadedObjects(deps.serviceClient, newlyUploaded);
      throw new StorageSecurityError(
        'CONCURRENT_MODIFICATION',
        'This artwork image was modified concurrently by another administrator. Refresh to view the latest image.',
        409
      );
    }

    const { data: updated, error: updateErr } = await deps.serviceClient
      .from('artwork_images')
      .update({
        original_path: nextPaths.originalPath,
        display_path: nextPaths.displayPath,
        thumbnail_path: nextPaths.thumbnailPath,
        alt_text: input.altText !== undefined ? input.altText : existing.alt_text,
        natural_width: processed.original.naturalWidth,
        natural_height: processed.original.naturalHeight,
        version: typeof latestRow.version === 'number' ? latestRow.version + 1 : 2,
      })
      .eq('id', imageId)
      .select('id, artwork_id, original_path, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, created_at, version')
      .single();

    if (updateErr || !updated) {
      await cleanupUploadedObjects(deps.serviceClient, newlyUploaded);
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[artwork-storage] metadata update failed:', JSON.stringify(sanitizeErrorForLog(updateErr)));
      }
      throw new StorageSecurityError(
        'DB_UPDATE_FAILED',
        'Failed updating artwork media metadata; previous media preserved and new uploads rolled back.',
        500
      );
    }

    updatedRow = updated;
    oldOriginalPath = latestRow.original_path;
    oldDisplayPath = latestRow.display_path;
    oldThumbnailPath = latestRow.thumbnail_path;
  }

  // Delete superseded Storage objects only AFTER DB update succeeded
  const oldObjects: UploadedObjectRef[] = [];
  if (oldOriginalPath && oldOriginalPath !== nextPaths.originalPath) {
    oldObjects.push({ bucket: ORIGINALS_ARTWORK_BUCKET, path: oldOriginalPath });
  }
  if (oldDisplayPath && oldDisplayPath !== nextPaths.displayPath && !oldDisplayPath.startsWith('/')) {
    oldObjects.push({ bucket: PUBLIC_ARTWORK_BUCKET, path: oldDisplayPath });
  }
  if (oldThumbnailPath && oldThumbnailPath !== nextPaths.thumbnailPath && !oldThumbnailPath.startsWith('/')) {
    oldObjects.push({ bucket: PUBLIC_ARTWORK_BUCKET, path: oldThumbnailPath });
  }

  const { warnings: cleanupWarnings, failedPaths: failedCleanupPaths } =
    await cleanupUploadedObjectsDetailed(deps.serviceClient, oldObjects);

  await recordAuditLogSafe(deps.serviceClient, admin.userId, 'ARTWORK_IMAGE_REPLACED', 'artwork_images', imageId, {
    artworkId: existing.artwork_id,
    displayPath: nextPaths.displayPath,
    version: updatedRow.version,
    cleanupWarnings,
    failedCleanupPaths,
  });

  return {
    image: updatedRow,
    cleanupWarnings,
    failedCleanupPaths,
  };
}

export async function retryArtworkCleanupWorkflow(
  deps: Omit<WorkflowDependencies, 'imageProcessor' | 'uuidGenerator'>,
  input: { paths: string[] }
): Promise<{
  cleanedPaths: string[];
  skippedReferencedPaths: string[];
  remainingWarnings: string[];
  remainingFailedPaths: string[];
}> {
  const admin = await verifyArtistAdminRequest({
    authorizationHeader: deps.authorizationHeader,
    userClient: deps.userClient,
    serviceClient: deps.serviceClient,
    requireAal2: deps.requireAal2,
  });

  if (!Array.isArray(input.paths) || input.paths.length === 0 || input.paths.length > 24) {
    throw new StorageSecurityError(
      'INVALID_CLEANUP_PATHS',
      'Provide between 1 and 24 canonical artwork media paths to retry cleanup.',
      400
    );
  }

  const classifiedByPath = new Map<string, UploadedObjectRef>();
  for (const rawPath of input.paths) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) {
      throw new StorageSecurityError(
        'INVALID_CLEANUP_PATH',
        'Cleanup retry path must be a non-empty string.',
        400
      );
    }
    const classified = classifyCanonicalArtworkPath(rawPath);
    if (!classified) {
      throw new StorageSecurityError(
        'INVALID_CLEANUP_PATH',
        'Only canonical artwork display, thumbnail, or original object paths may be cleaned up through this endpoint.',
        400
      );
    }
    classifiedByPath.set(classified.path, classified);
  }

  const uniquePaths = Array.from(classifiedByPath.keys());
  if (typeof deps.serviceClient.rpc !== 'function') {
    throw new StorageSecurityError(
      'CLEANUP_REF_CHECK_FAILED',
      'Server-side reference lookup is unavailable to verify cleanup safety.',
      500
    );
  }

  const { data: refRows, error: refErr } = await deps.serviceClient.rpc(
    'find_referenced_artwork_paths',
    { p_paths: uniquePaths }
  );
  if (refErr) {
    throw new StorageSecurityError(
      'CLEANUP_REF_CHECK_FAILED',
      'Unable to verify whether cleanup target paths are still referenced.',
      500
    );
  }

  const referencedSet = new Set<string>();
  if (Array.isArray(refRows)) {
    for (const row of refRows as Array<{ referenced_path?: unknown }>) {
      if (typeof row?.referenced_path === 'string' && row.referenced_path.trim()) {
        referencedSet.add(row.referenced_path.trim());
      }
    }
  }

  const skippedReferencedPaths: string[] = [];
  const candidatesToDelete: UploadedObjectRef[] = [];
  for (const path of uniquePaths) {
    if (referencedSet.has(path)) {
      skippedReferencedPaths.push(path);
    } else {
      candidatesToDelete.push(classifiedByPath.get(path)!);
    }
  }

  const { warnings: remainingWarnings, failedPaths: remainingFailedPaths } =
    await cleanupUploadedObjectsDetailed(deps.serviceClient, candidatesToDelete);
  const failedSet = new Set(remainingFailedPaths);
  const cleanedPaths = candidatesToDelete
    .map((c) => c.path)
    .filter((p) => !failedSet.has(p));

  await recordAuditLogSafe(deps.serviceClient, admin.userId, 'ARTWORK_CLEANUP_RETRIED', 'artwork_images', null, {
    cleanedPaths,
    skippedReferencedPaths,
    remainingWarnings,
    remainingFailedPaths,
  });

  return {
    cleanedPaths,
    skippedReferencedPaths,
    remainingWarnings,
    remainingFailedPaths,
  };
}

export async function deleteArtworkMediaWorkflow(
  deps: Omit<WorkflowDependencies, 'imageProcessor' | 'uuidGenerator'>,
  input: { imageId: string }
): Promise<{ deleted: true; cleanupWarnings: string[] }> {
  const admin = await verifyArtistAdminRequest({
    authorizationHeader: deps.authorizationHeader,
    userClient: deps.userClient,
    serviceClient: deps.serviceClient,
    requireAal2: deps.requireAal2,
  });

  const imageId = assertValidUuid(input.imageId, 'imageId');
  const { data: existing, error: fetchErr } = await deps.serviceClient
    .from('artwork_images')
    .select('id, artwork_id, original_path, display_path, thumbnail_path')
    .eq('id', imageId)
    .maybeSingle();

  if (fetchErr || !existing) {
    throw new StorageSecurityError('IMAGE_NOT_FOUND', `Artwork image ${imageId} was not found.`, 404);
  }

  // Delete DB row FIRST so synchronization triggers clear public_artwork_image_catalogue immediately
  const { error: delErr } = await deps.serviceClient.from('artwork_images').delete().eq('id', imageId);
  if (delErr) {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[artwork-storage] metadata delete failed:', JSON.stringify(sanitizeErrorForLog(delErr)));
    }
    throw new StorageSecurityError(
      'DB_DELETE_FAILED',
      'Failed deleting artwork media metadata.',
      500
    );
  }

  const toDelete: UploadedObjectRef[] = [];
  if (existing.original_path) {
    toDelete.push({ bucket: ORIGINALS_ARTWORK_BUCKET, path: existing.original_path });
  }
  if (existing.display_path && !existing.display_path.startsWith('/')) {
    toDelete.push({ bucket: PUBLIC_ARTWORK_BUCKET, path: existing.display_path });
  }
  if (existing.thumbnail_path && !existing.thumbnail_path.startsWith('/')) {
    toDelete.push({ bucket: PUBLIC_ARTWORK_BUCKET, path: existing.thumbnail_path });
  }

  const cleanupWarnings = await cleanupUploadedObjects(deps.serviceClient, toDelete);

  await recordAuditLogSafe(deps.serviceClient, admin.userId, 'ARTWORK_IMAGE_DELETED', 'artwork_images', imageId, {
    artworkId: existing.artwork_id,
    cleanupWarnings,
  });

  return { deleted: true, cleanupWarnings };
}

export async function createOriginalSignedUrlWorkflow(
  deps: Omit<WorkflowDependencies, 'imageProcessor' | 'uuidGenerator'>,
  input: { imageId: string; expiresInSeconds?: number }
): Promise<{ signedUrl: string; expiresInSeconds: number }> {
  const admin = await verifyArtistAdminRequest({
    authorizationHeader: deps.authorizationHeader,
    userClient: deps.userClient,
    serviceClient: deps.serviceClient,
    requireAal2: deps.requireAal2,
  });

  const imageId = assertValidUuid(input.imageId, 'imageId');
  if (
    input.expiresInSeconds !== undefined &&
    (!Number.isFinite(input.expiresInSeconds) || input.expiresInSeconds <= 0)
  ) {
    throw new StorageSecurityError(
      'INVALID_TTL',
      'expiresInSeconds must be a positive finite number.',
      400
    );
  }
  const ttl = Math.min(300, Math.max(30, Math.floor(input.expiresInSeconds ?? SIGNED_URL_TTL_SECONDS)));

  const { data: existing, error: fetchErr } = await deps.serviceClient
    .from('artwork_images')
    .select('id, artwork_id, original_path')
    .eq('id', imageId)
    .maybeSingle();

  if (fetchErr || !existing || !existing.original_path) {
    throw new StorageSecurityError(
      'ORIGINAL_NOT_FOUND',
      `Private original image record for ${imageId} was not found.`,
      404
    );
  }

  const safePath = assertSafeStoragePath(existing.original_path, ORIGINALS_ARTWORK_BUCKET);
  const { data: signedData, error: signErr } = await deps.serviceClient.storage
    .from(ORIGINALS_ARTWORK_BUCKET)
    .createSignedUrl(safePath, ttl, { download: true });

  if (signErr || !signedData?.signedUrl) {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[artwork-storage] signed URL failed:', JSON.stringify(sanitizeErrorForLog(signErr)));
    }
    throw new StorageSecurityError(
      'SIGNED_URL_FAILED',
      'Unable to create signed URL for private original.',
      502
    );
  }

  await recordAuditLogSafe(deps.serviceClient, admin.userId, 'ORIGINAL_SIGNED_URL_ISSUED', 'artwork_images', imageId, {
    artworkId: existing.artwork_id,
    expiresInSeconds: ttl,
  });

  return {
    signedUrl: signedData.signedUrl,
    expiresInSeconds: ttl,
  };
}

export async function uploadEditorialMediaWorkflow(
  deps: Omit<WorkflowDependencies, 'imageProcessor'>,
  input: {
    scope: 'journal' | 'studio';
    entryId?: string;
    imageBytes: Uint8Array;
    declaredMime?: string | null;
    originalFilename?: string | null;
  }
): Promise<{ publicPath: string; width: number; height: number }> {
  const admin = await verifyArtistAdminRequest({
    authorizationHeader: deps.authorizationHeader,
    userClient: deps.userClient,
    serviceClient: deps.serviceClient,
    requireAal2: deps.requireAal2,
  });

  const header = inspectAndValidateImageBinary(input.imageBytes, {
    maxBytes: MAX_PUBLIC_OBJECT_BYTES,
    declaredMime: input.declaredMime,
    originalFilename: input.originalFilename,
  });

  if (header.mimeType !== 'image/webp') {
    throw new StorageSecurityError(
      'WEBP_DERIVATIVE_REQUIRED',
      'Editorial and studio public assets must be encoded as WebP.',
      415
    );
  }

  const sanitizedBytes = stripImageMetadata(input.imageBytes, 'image/webp');
  const imageId = (deps.uuidGenerator ?? (() => crypto.randomUUID()))();
  const publicPath =
    input.scope === 'journal'
      ? buildJournalObjectPath(input.entryId ?? '', imageId)
      : buildStudioObjectPath(imageId);

  await uploadBatchWithRollback(deps.serviceClient, [
    {
      bucket: PUBLIC_ARTWORK_BUCKET,
      path: publicPath,
      bytes: sanitizedBytes,
      contentType: 'image/webp',
      cacheControl: '31536000',
    },
  ]);

  await recordAuditLogSafe(deps.serviceClient, admin.userId, 'EDITORIAL_MEDIA_UPLOADED', input.scope, null, {
    publicPath,
  });

  return {
    publicPath,
    width: header.naturalWidth,
    height: header.naturalHeight,
  };
}

export interface EditorialDeleteWorkflowResult {
  deleted: boolean;
  alreadyAbsent: boolean;
  outcome: 'deleted' | 'already_absent';
  publicPath: string;
  cleanupWarnings: string[];
}

function isStoredValueReferencingEditorialPath(
  storedValue: string | null | undefined,
  canonicalTargetPath: string
): boolean {
  if (!storedValue || !storedValue.trim()) return false;
  const normalized = normalizeEditorialReferenceValue(storedValue);
  if (normalized === canonicalTargetPath) return true;
  // Conservative substring fallback handles malformed/unusual URL encodings containing the target key
  return storedValue.toLowerCase().includes(canonicalTargetPath);
}

export const EDITORIAL_REFERENCE_PAGE_SIZE = 500;
const MAX_EDITORIAL_REFERENCE_PAGES = 1000;

function isStrictlyGreaterId(nextId: string | number, prevId: string | number): boolean {
  if (typeof nextId === 'number' && typeof prevId === 'number') {
    return Number.isFinite(nextId) && Number.isFinite(prevId) && nextId > prevId;
  }
  if (typeof nextId === 'string' && typeof prevId === 'string') {
    return nextId.length > 0 && nextId.toLowerCase() > prevId.toLowerCase();
  }
  return false;
}

function throwReferenceCheckFailed(reason: unknown): never {
  if (typeof console !== 'undefined' && typeof console.error === 'function') {
    console.error(
      '[artwork-storage] editorial reference check failed:',
      JSON.stringify(sanitizeErrorForLog(reason))
    );
  }
  throw new StorageSecurityError(
    'REFERENCE_CHECK_FAILED',
    'Unable to verify whether editorial media is currently referenced; deletion aborted.',
    503
  );
}

/**
 * Scans every non-null, non-empty row in an editorial table using deterministic keyset
 * pagination and exact remaining-count completeness checks.
 * Never truncates at PostgREST `max_rows = 1000`; fails closed (`503`) if completeness
 * cannot be verified across all pages.
 */
async function countEditorialTableReferences<
  TId extends string | number,
  TRow extends { id: TId },
>(options: {
  fetchPage: (lastId: TId | null, pageSize: number) => Promise<EditorialReferencePageResult<TRow>>;
  getPathValue: (row: TRow) => string | null;
  safePath: string;
  pageSize: number;
}): Promise<number> {
  let matchCount = 0;
  let lastId: TId | null = null;
  const seenIds = new Set<TId>();

  for (let pageIndex = 0; pageIndex < MAX_EDITORIAL_REFERENCE_PAGES; pageIndex += 1) {
    let pageRes: EditorialReferencePageResult<TRow>;
    try {
      pageRes = await options.fetchPage(lastId, options.pageSize);
    } catch (err) {
      throwReferenceCheckFailed(err);
    }

    if (pageRes?.error) {
      throwReferenceCheckFailed(pageRes.error);
    }

    const rows = pageRes?.data;
    const remainingCount = pageRes?.count;

    if (!Array.isArray(rows)) {
      throwReferenceCheckFailed('Malformed reference query data');
    }
    if (
      typeof remainingCount !== 'number' ||
      !Number.isInteger(remainingCount) ||
      remainingCount < 0
    ) {
      throwReferenceCheckFailed('Missing exact count for completeness verification');
    }
    if (rows.length > remainingCount) {
      throwReferenceCheckFailed('Returned page rows exceeded remaining exact count');
    }
    if (remainingCount > 0 && rows.length === 0) {
      throwReferenceCheckFailed('Premature empty page returned while references remained');
    }
    if (rows.length < options.pageSize && rows.length < remainingCount) {
      throwReferenceCheckFailed('Reference query truncated before completing remaining rows');
    }

    let pagePrevId = lastId;
    for (const row of rows) {
      const rowId = row?.id;
      const validId =
        (typeof rowId === 'string' && rowId.length > 0) ||
        (typeof rowId === 'number' && Number.isFinite(rowId));
      if (!validId || seenIds.has(rowId)) {
        throwReferenceCheckFailed('Duplicate or invalid keyset ID encountered during reference scan');
      }
      if (pagePrevId !== null && !isStrictlyGreaterId(rowId, pagePrevId)) {
        throwReferenceCheckFailed('Non-monotonic keyset ordering encountered during reference scan');
      }
      seenIds.add(rowId);
      pagePrevId = rowId;

      if (isStoredValueReferencingEditorialPath(options.getPathValue(row), options.safePath)) {
        matchCount += 1;
      }
    }

    if (rows.length === remainingCount) {
      return matchCount;
    }

    lastId = rows[rows.length - 1].id;
  }

  throwReferenceCheckFailed('Editorial reference pagination exceeded safety page ceiling');
}

async function findActiveEditorialReferences(
  serviceClient: ArtworkStorageServiceClient,
  safePath: string,
  pageSize: number = EDITORIAL_REFERENCE_PAGE_SIZE
): Promise<{ journalCount: number; studioCount: number }> {
  const effectivePageSize =
    Number.isInteger(pageSize) && pageSize > 0 && pageSize <= 1000
      ? pageSize
      : EDITORIAL_REFERENCE_PAGE_SIZE;

  const [journalCount, studioCount] = await Promise.all([
    countEditorialTableReferences<string, { id: string; cover_image_path: string | null }>({
      pageSize: effectivePageSize,
      safePath,
      getPathValue: (row) => row.cover_image_path,
      fetchPage: async (lastId, limit) => {
        let query = serviceClient
          .from('journal_entries')
          .select('id, cover_image_path', { count: 'exact' })
          .not('cover_image_path', 'is', null)
          .neq('cover_image_path', '')
          .order('id', { ascending: true })
          .limit(limit);
        if (lastId !== null) {
          query = query.gt('id', lastId);
        }
        return await query;
      },
    }),
    countEditorialTableReferences<number, { id: number; artist_portrait_path: string | null }>({
      pageSize: effectivePageSize,
      safePath,
      getPathValue: (row) => row.artist_portrait_path,
      fetchPage: async (lastId, limit) => {
        let query = serviceClient
          .from('studio_settings')
          .select('id, artist_portrait_path', { count: 'exact' })
          .not('artist_portrait_path', 'is', null)
          .neq('artist_portrait_path', '')
          .order('id', { ascending: true })
          .limit(limit);
        if (lastId !== null) {
          query = query.gt('id', lastId);
        }
        return await query;
      },
    }),
  ]);

  return { journalCount, studioCount };
}

export async function deleteEditorialMediaWorkflow(
  deps: Omit<WorkflowDependencies, 'imageProcessor' | 'uuidGenerator'>,
  input: { publicPath: string }
): Promise<EditorialDeleteWorkflowResult> {
  const admin = await verifyArtistAdminRequest({
    authorizationHeader: deps.authorizationHeader,
    userClient: deps.userClient,
    serviceClient: deps.serviceClient,
    requireAal2: deps.requireAal2,
  });

  const safePath = assertCanonicalEditorialPath(input.publicPath ?? '');

  // Fail closed if reference status cannot be verified or any row references this object.
  // Note: Without a cross-service DB/Storage lock, an external process inserting a reference
  // between check and remove cannot be atomically serialized; callers should only clean up
  // unreferenced or freshly superseded paths.
  const refs = await findActiveEditorialReferences(
    deps.serviceClient,
    safePath,
    deps.editorialReferencePageSize
  );
  if (refs.journalCount > 0 || refs.studioCount > 0) {
    throw new StorageSecurityError(
      'MEDIA_IN_USE',
      'Editorial media is still referenced by active studio or journal content and cannot be deleted.',
      409
    );
  }

  const { data: removedData, error: removeErr } = await deps.serviceClient.storage
    .from(PUBLIC_ARTWORK_BUCKET)
    .remove([safePath]);

  if (removeErr) {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[artwork-storage] editorial delete failed:', JSON.stringify(sanitizeErrorForLog(removeErr)));
    }
    await recordAuditLogSafe(deps.serviceClient, admin.userId, 'EDITORIAL_MEDIA_DELETE_FAILED', 'artwork_public', null, {
      publicPath: safePath,
    });
    throw new StorageSecurityError(
      'EDITORIAL_DELETE_FAILED',
      'Unable to delete editorial media from Storage. Please retry.',
      502
    );
  }

  const cleanupWarnings: string[] = [];
  // Post-delete conservative race check: surface an observable warning if a concurrent request created a reference mid-delete
  try {
    const postRefs = await findActiveEditorialReferences(
      deps.serviceClient,
      safePath,
      deps.editorialReferencePageSize
    );
    if (postRefs.journalCount > 0 || postRefs.studioCount > 0) {
      cleanupWarnings.push('Reference appeared concurrently while deleting obsolete editorial path.');
      await recordAuditLogSafe(deps.serviceClient, admin.userId, 'EDITORIAL_MEDIA_RACE_WARNING', 'artwork_public', null, {
        publicPath: safePath,
        journalCount: postRefs.journalCount,
        studioCount: postRefs.studioCount,
      });
    }
  } catch {
    cleanupWarnings.push('Post-delete reference verification could not complete.');
  }

  const removedCount = Array.isArray(removedData) ? removedData.length : 0;
  const outcome: 'deleted' | 'already_absent' = removedCount > 0 ? 'deleted' : 'already_absent';

  await recordAuditLogSafe(deps.serviceClient, admin.userId, 'EDITORIAL_MEDIA_DELETED', 'artwork_public', null, {
    publicPath: safePath,
    outcome,
    cleanupWarnings,
  });

  return {
    deleted: outcome === 'deleted',
    alreadyAbsent: outcome === 'already_absent',
    outcome,
    publicPath: safePath,
    cleanupWarnings,
  };
}
