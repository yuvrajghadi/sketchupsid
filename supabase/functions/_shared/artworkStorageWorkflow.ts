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
  assertSafeStoragePath,
  assertValidUuid,
  buildArtworkObjectPaths,
  buildJournalObjectPath,
  buildStudioObjectPath,
  inspectAndValidateImageBinary,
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
    ((table: 'audit_logs') => {
      insert: (payload: Record<string, unknown>) => Promise<{ error: { message?: string } | null }>;
    });
}

export interface WorkflowDependencies {
  authorizationHeader: string | null | undefined;
  userClient: CallerAuthClient;
  serviceClient: ArtworkStorageServiceClient;
  imageProcessor: ImageProcessorAdapter;
  requireAal2?: boolean;
  uuidGenerator?: () => string;
}

interface UploadedObjectRef {
  bucket: string;
  path: string;
}

async function cleanupUploadedObjects(
  serviceClient: ArtworkStorageServiceClient,
  objects: UploadedObjectRef[]
): Promise<string[]> {
  const warnings: string[] = [];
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
    }
  }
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
      await cleanupUploadedObjects(serviceClient, uploaded);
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
    preEncodedDerivatives?: PreEncodedDerivativesInput;
  }
): Promise<{
  image: DbArtworkImageRecord;
  uploadedPaths: { displayPath: string; thumbnailPath: string };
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
  const { data: artworkRow, error: artworkErr } = await deps.serviceClient
    .from('artworks')
    .select('id, title')
    .eq('id', artworkId)
    .maybeSingle();

  if (artworkErr || !artworkRow) {
    throw new StorageSecurityError('ARTWORK_NOT_FOUND', `Artwork ${artworkId} does not exist.`, 404);
  }

  const processed = await deps.imageProcessor.processArtworkUpload({
    originalBytes: input.originalBytes,
    declaredMime: input.declaredMime,
    originalFilename: input.originalFilename,
    preEncodedDerivatives: input.preEncodedDerivatives,
  });

  const imageId = (deps.uuidGenerator ?? (() => crypto.randomUUID()))();
  const paths = buildArtworkObjectPaths(artworkId, imageId, processed.original.mimeType);

  const uploaded = await uploadBatchWithRollback(deps.serviceClient, [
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

  const { data: insertedRow, error: insertErr } = await deps.serviceClient
    .from('artwork_images')
    .insert({
      id: imageId,
      artwork_id: artworkId,
      original_path: paths.originalPath,
      display_path: paths.displayPath,
      thumbnail_path: paths.thumbnailPath,
      alt_text: input.altText?.trim() || artworkRow.title || 'Artwork',
      natural_width: processed.original.naturalWidth,
      natural_height: processed.original.naturalHeight,
      sort_order: typeof input.sortOrder === 'number' ? input.sortOrder : 0,
    })
    .select('id, artwork_id, original_path, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, created_at')
    .single();

  if (insertErr || !insertedRow) {
    // Compensating rollback: remove newly uploaded objects so zero orphans remain
    await cleanupUploadedObjects(deps.serviceClient, uploaded);
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[artwork-storage] metadata insert failed:', JSON.stringify(sanitizeErrorForLog(insertErr)));
    }
    throw new StorageSecurityError(
      'DB_PERSISTENCE_FAILED',
      'Failed to save artwork media metadata (uploads rolled back).',
      500
    );
  }

  await recordAuditLogSafe(deps.serviceClient, admin.userId, 'ARTWORK_IMAGE_UPLOADED', 'artwork_images', imageId, {
    artworkId,
    displayPath: paths.displayPath,
    thumbnailPath: paths.thumbnailPath,
  });

  return {
    image: insertedRow,
    uploadedPaths: {
      displayPath: paths.displayPath,
      thumbnailPath: paths.thumbnailPath,
    },
  };
}

export async function replaceArtworkMediaWorkflow(
  deps: WorkflowDependencies,
  input: {
    imageId: string;
    originalBytes: Uint8Array;
    declaredMime?: string | null;
    originalFilename?: string | null;
    altText?: string | null;
    preEncodedDerivatives?: PreEncodedDerivativesInput;
  }
): Promise<{
  image: DbArtworkImageRecord;
  cleanupWarnings: string[];
}> {
  const admin = await verifyArtistAdminRequest({
    authorizationHeader: deps.authorizationHeader,
    userClient: deps.userClient,
    serviceClient: deps.serviceClient,
    requireAal2: deps.requireAal2,
  });

  const imageId = assertValidUuid(input.imageId, 'imageId');
  const { data: existing, error: fetchErr } = await deps.serviceClient
    .from('artwork_images')
    .select('id, artwork_id, original_path, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order')
    .eq('id', imageId)
    .maybeSingle();

  if (fetchErr || !existing) {
    throw new StorageSecurityError('IMAGE_NOT_FOUND', `Artwork image ${imageId} was not found.`, 404);
  }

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

  const { data: updatedRow, error: updateErr } = await deps.serviceClient
    .from('artwork_images')
    .update({
      original_path: nextPaths.originalPath,
      display_path: nextPaths.displayPath,
      thumbnail_path: nextPaths.thumbnailPath,
      alt_text: input.altText !== undefined ? input.altText : existing.alt_text,
      natural_width: processed.original.naturalWidth,
      natural_height: processed.original.naturalHeight,
    })
    .eq('id', imageId)
    .select('id, artwork_id, original_path, display_path, thumbnail_path, alt_text, natural_width, natural_height, sort_order, created_at')
    .single();

  if (updateErr || !updatedRow) {
    // Roll back ONLY the new objects; preserve the previous image intact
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

  // Delete superseded Storage objects only AFTER DB update succeeded
  const oldObjects: UploadedObjectRef[] = [];
  if (existing.original_path && existing.original_path !== nextPaths.originalPath) {
    oldObjects.push({ bucket: ORIGINALS_ARTWORK_BUCKET, path: existing.original_path });
  }
  if (existing.display_path && existing.display_path !== nextPaths.displayPath && !existing.display_path.startsWith('/')) {
    oldObjects.push({ bucket: PUBLIC_ARTWORK_BUCKET, path: existing.display_path });
  }
  if (existing.thumbnail_path && existing.thumbnail_path !== nextPaths.thumbnailPath && !existing.thumbnail_path.startsWith('/')) {
    oldObjects.push({ bucket: PUBLIC_ARTWORK_BUCKET, path: existing.thumbnail_path });
  }

  const cleanupWarnings = await cleanupUploadedObjects(deps.serviceClient, oldObjects);

  await recordAuditLogSafe(deps.serviceClient, admin.userId, 'ARTWORK_IMAGE_REPLACED', 'artwork_images', imageId, {
    artworkId: existing.artwork_id,
    displayPath: nextPaths.displayPath,
    cleanupWarnings,
  });

  return {
    image: updatedRow,
    cleanupWarnings,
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
