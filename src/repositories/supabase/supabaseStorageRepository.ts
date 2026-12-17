import type { SupabaseClient } from '@supabase/supabase-js';
import { createNetworkError, createUnexpectedError, createValidationError } from '../errors';
import type {
  ArtworkCleanupRetryResult,
  ArtworkStorageAdapter,
  ArtworkStorageMediaResult,
  EditorialDeleteResult,
  EditorialUploadResult,
  OriginalSignedUrlResult,
} from '../interfaces';
import { isCanonicalEditorialPath } from '../../utils/editorialPathUtils';
import { mapEdgeFunctionInvokeError, mapSupabaseError } from './supabaseErrorHelper';
import type { DbPublicArtworkImageRow } from './supabaseMappers';

export const PUBLIC_ARTWORK_STORAGE_BUCKET = 'artwork-public';
export const DEFAULT_MEDIA_UPLOAD_TIMEOUT_MS = 60_000;

function isDirectBrowserOrStaticUrl(value: string): boolean {
  return (
    value.startsWith('/') ||
    value.startsWith('data:') ||
    /^https?:\/\//i.test(value)
  );
}

function isPrivateOriginalPath(value: string): boolean {
  return value.startsWith('originals/') || value.startsWith('artwork-originals/');
}

function hasUnsafePathSegments(value: string): boolean {
  return (
    value.includes('..') ||
    value.includes('\\') ||
    value.includes('\0') ||
    /%2e/i.test(value)
  );
}

/**
 * Browser-safe Supabase Storage repository adapter.
 * - Resolves public display/thumbnail URLs cleanly while preserving local `/artworks/*` & Base64 Data URLs.
 * - Rejects private `originals/*` paths from ever resolving through public URL builders.
 * - Routes privileged uploads, replacements, deletions, and private signed URL requests
 *   exclusively through verified Edge Functions (never using service_role in browser code).
 */
export class SupabaseStorageRepository implements ArtworkStorageAdapter {
  private readonly client: SupabaseClient;
  private readonly inFlightEditorialDeletes = new Map<string, Promise<EditorialDeleteResult>>();

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  resolvePublicUrl(pathOrUrl: string | null | undefined): string {
    const raw = (pathOrUrl ?? '').trim();
    if (!raw) return '';

    if (raw.startsWith('data:')) {
      return raw;
    }

    if (hasUnsafePathSegments(raw)) {
      throw createValidationError('Invalid storage path containing traversal characters.');
    }

    if (isPrivateOriginalPath(raw)) {
      throw createValidationError(
        'Private artwork original paths cannot be exposed through public Storage URLs.'
      );
    }

    if (isDirectBrowserOrStaticUrl(raw)) {
      return raw;
    }

    const { data } = this.client.storage
      .from(PUBLIC_ARTWORK_STORAGE_BUCKET)
      .getPublicUrl(raw);

    return data?.publicUrl ?? '';
  }

  resolveArtworkImageUrls(
    image: Pick<DbPublicArtworkImageRow, 'display_path' | 'thumbnail_path'>
  ): { imageUrl: string; thumbnailUrl?: string } {
    const displayUrl = this.resolvePublicUrl(image.display_path);
    const thumbUrl = this.resolvePublicUrl(image.thumbnail_path);
    return {
      imageUrl: displayUrl || thumbUrl || '',
      ...(thumbUrl ? { thumbnailUrl: thumbUrl } : {}),
    };
  }

  async getOriginalSignedUrl(
    imageId: string,
    expiresInSeconds = 180
  ): Promise<OriginalSignedUrlResult> {
    if (!imageId.trim()) {
      throw createValidationError('Artwork image ID is required to request a signed URL.');
    }
    try {
      const { data, error } = await this.client.functions.invoke('admin-original-signed-url', {
        body: { imageId: imageId.trim(), expiresInSeconds },
      });

      if (error) {
        throw await mapEdgeFunctionInvokeError(
          error,
          'Failed to generate signed URL for private original.'
        );
      }

      const payload = data as { signedUrl?: string; expiresInSeconds?: number } | null;
      if (!payload?.signedUrl) {
        throw createValidationError('Signed URL response was empty.');
      }

      return {
        signedUrl: payload.signedUrl,
        expiresInSeconds: payload.expiresInSeconds ?? expiresInSeconds,
      };
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to generate signed URL for private original.');
    }
  }

  private async invokeMediaUploadEdge(
    body: FormData,
    fallbackErrorMessage: string,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<unknown> {
    const signal = options?.signal;
    const timeoutMs = options?.timeoutMs ?? DEFAULT_MEDIA_UPLOAD_TIMEOUT_MS;

    if (signal?.aborted) {
      throw createNetworkError('Upload was cancelled before completion.');
    }

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;

    const invokePromise = this.client.functions.invoke('admin-artwork-media', {
      body,
      timeout: timeoutMs,
      ...(signal ? { signal } : {}),
    });

    const guardPromise = new Promise<never>((_resolve, reject) => {
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        timeoutId = setTimeout(() => {
          reject(
            createNetworkError(
              'Upload timed out while contacting Supabase Storage. Please check your connection and retry.'
            )
          );
        }, timeoutMs);
      }
      if (signal) {
        onAbort = () => reject(createNetworkError('Upload was cancelled before completion.'));
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });

    try {
      const { data, error } = await Promise.race([invokePromise, guardPromise]);
      if (error) {
        throw await mapEdgeFunctionInvokeError(error, fallbackErrorMessage);
      }
      return data;
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }

  async uploadArtworkMedia(params: {
    artworkId: string;
    originalFile: File | Blob;
    displayWebp: Blob;
    thumbnailWebp: Blob;
    altText?: string;
    sortOrder?: number;
    idempotencyKey?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<ArtworkStorageMediaResult> {
    try {
      const form = new FormData();
      form.set('action', 'upload');
      form.set('artworkId', params.artworkId);
      form.set('original', params.originalFile);
      form.set('display', params.displayWebp, 'display.webp');
      form.set('thumbnail', params.thumbnailWebp, 'thumb.webp');
      if (params.altText !== undefined) form.set('altText', params.altText);
      if (params.sortOrder !== undefined) form.set('sortOrder', String(params.sortOrder));
      if (params.idempotencyKey !== undefined && params.idempotencyKey.trim()) {
        form.set('idempotencyKey', params.idempotencyKey.trim());
      }

      const data = await this.invokeMediaUploadEdge(form, 'Failed to upload artwork media.', {
        signal: params.signal,
        timeoutMs: params.timeoutMs,
      });

      const res = data as {
        image?: {
          id?: string;
          artwork_id?: string;
          display_path?: string | null;
          thumbnail_path?: string | null;
          version?: number;
        };
        uploadedPaths?: { displayPath?: string; thumbnailPath?: string };
        deduplicated?: boolean;
      } | null;

      const displayPath = res?.uploadedPaths?.displayPath ?? res?.image?.display_path ?? '';
      const thumbnailPath = res?.uploadedPaths?.thumbnailPath ?? res?.image?.thumbnail_path ?? '';
      const imageId = res?.image?.id ?? '';

      if (!imageId || !displayPath || !thumbnailPath) {
        throw createUnexpectedError('Artwork upload response was incomplete.');
      }

      return {
        imageId,
        artworkId: res?.image?.artwork_id ?? params.artworkId,
        displayUrl: this.resolvePublicUrl(displayPath),
        thumbnailUrl: this.resolvePublicUrl(thumbnailPath),
        displayPath,
        thumbnailPath,
        ...(typeof res?.image?.version === 'number' ? { version: res.image.version } : {}),
        deduplicated: res?.deduplicated === true,
      };
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to upload artwork media.');
    }
  }

  async replaceArtworkMedia(params: {
    imageId: string;
    originalFile: File | Blob;
    displayWebp: Blob;
    thumbnailWebp: Blob;
    altText?: string;
    expectedVersion: number;
    expectedDisplayPath: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<ArtworkStorageMediaResult> {
    if (!Number.isInteger(params.expectedVersion) || params.expectedVersion < 1) {
      throw createValidationError('expectedVersion positive integer is required for artwork media replacement.');
    }
    const trimmedExpectedDisplayPath =
      typeof params.expectedDisplayPath === 'string' ? params.expectedDisplayPath.trim() : '';
    if (
      !trimmedExpectedDisplayPath ||
      hasUnsafePathSegments(trimmedExpectedDisplayPath) ||
      isPrivateOriginalPath(trimmedExpectedDisplayPath) ||
      trimmedExpectedDisplayPath.startsWith('data:') ||
      trimmedExpectedDisplayPath.startsWith('blob:')
    ) {
      throw createValidationError('expectedDisplayPath is required and must be a valid display path.');
    }

    try {
      const form = new FormData();
      form.set('action', 'replace');
      form.set('imageId', params.imageId);
      form.set('original', params.originalFile);
      form.set('display', params.displayWebp, 'display.webp');
      form.set('thumbnail', params.thumbnailWebp, 'thumb.webp');
      if (params.altText !== undefined) form.set('altText', params.altText);
      form.set('expectedVersion', String(params.expectedVersion));
      form.set('expectedDisplayPath', trimmedExpectedDisplayPath);

      const data = await this.invokeMediaUploadEdge(form, 'Failed to replace artwork media.', {
        signal: params.signal,
        timeoutMs: params.timeoutMs,
      });

      const res = data as {
        image?: {
          id?: string;
          artwork_id?: string;
          display_path?: string | null;
          thumbnail_path?: string | null;
          version?: number;
        };
        cleanupWarnings?: unknown;
        failedCleanupPaths?: unknown;
      } | null;

      const displayPath = res?.image?.display_path ?? '';
      const thumbnailPath = res?.image?.thumbnail_path ?? '';
      const imageId = res?.image?.id ?? params.imageId;
      if (!imageId || !displayPath || !thumbnailPath) {
        throw createUnexpectedError('Artwork replacement response was incomplete.');
      }

      const cleanupWarnings = Array.isArray(res?.cleanupWarnings)
        ? res.cleanupWarnings.filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
        : [];
      const failedCleanupPaths = Array.isArray(res?.failedCleanupPaths)
        ? res.failedCleanupPaths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        : [];

      return {
        imageId,
        artworkId: res?.image?.artwork_id ?? '',
        displayUrl: this.resolvePublicUrl(displayPath),
        thumbnailUrl: this.resolvePublicUrl(thumbnailPath),
        displayPath,
        thumbnailPath,
        ...(typeof res?.image?.version === 'number' ? { version: res.image.version } : {}),
        cleanupWarnings,
        failedCleanupPaths,
      };
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to replace artwork media.');
    }
  }

  async retryArtworkMediaCleanup(paths: string[]): Promise<ArtworkCleanupRetryResult> {
    const normalized = Array.from(
      new Set(
        paths
          .map((p) => p.trim())
          .filter(Boolean)
      )
    );
    if (normalized.length === 0) {
      return {
        cleanedPaths: [],
        skippedReferencedPaths: [],
        remainingWarnings: [],
        remainingFailedPaths: [],
      };
    }
    const invalidPath = normalized.find(
      (p) =>
        hasUnsafePathSegments(p) ||
        !(
          /^artworks\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/(display|thumb)\.webp$/i.test(p) ||
          /^originals\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(p)
        )
    );
    if (invalidPath) {
      throw createValidationError('Invalid canonical artwork Storage path for cleanup retry.');
    }

    try {
      const { data, error } = await this.client.functions.invoke('admin-artwork-media', {
        body: { action: 'retry-artwork-cleanup', paths: normalized },
      });

      if (error) {
        throw await mapEdgeFunctionInvokeError(error, 'Failed retrying artwork cleanup.');
      }

      const res = data as {
        cleanedPaths?: unknown;
        skippedReferencedPaths?: unknown;
        remainingWarnings?: unknown;
        remainingFailedPaths?: unknown;
      } | null;

      if (!res || typeof res !== 'object') {
        throw createUnexpectedError('Artwork cleanup retry response was invalid.');
      }

      const strList = (val: unknown) =>
        Array.isArray(val) ? val.filter((x): x is string => typeof x === 'string') : [];

      return {
        cleanedPaths: strList(res.cleanedPaths),
        skippedReferencedPaths: strList(res.skippedReferencedPaths),
        remainingWarnings: strList(res.remainingWarnings),
        remainingFailedPaths: strList(res.remainingFailedPaths),
      };
    } catch (err) {
      throw mapSupabaseError(err, 'Failed retrying artwork cleanup.');
    }
  }

  async uploadEditorialMedia(params: {
    scope: 'journal' | 'studio';
    webpBlob: Blob;
    entryId?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<EditorialUploadResult> {
    if (params.scope === 'journal' && !params.entryId?.trim()) {
      throw createValidationError('Journal entry ID is required for journal editorial uploads.');
    }
    try {
      const form = new FormData();
      form.set('action', 'upload-editorial');
      form.set('scope', params.scope);
      if (params.entryId) {
        form.set('entryId', params.entryId.trim());
      }
      form.set('file', params.webpBlob, 'display.webp');

      const data = await this.invokeMediaUploadEdge(form, 'Failed to upload editorial image.', {
        signal: params.signal,
        timeoutMs: params.timeoutMs,
      });

      const res = data as { publicPath?: string; width?: number; height?: number } | null;
      if (!res?.publicPath) {
        throw createValidationError('Editorial media response was missing publicPath.');
      }

      return {
        publicPath: res.publicPath,
        publicUrl: this.resolvePublicUrl(res.publicPath),
        width: res.width ?? 0,
        height: res.height ?? 0,
      };
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to upload editorial image.');
    }
  }

  async deleteEditorialMedia(publicPath: string): Promise<EditorialDeleteResult> {
    if (!isCanonicalEditorialPath(publicPath) || isPrivateOriginalPath(publicPath)) {
      throw createValidationError('Invalid canonical editorial Storage path for cleanup.');
    }

    const existingInFlight = this.inFlightEditorialDeletes.get(publicPath);
    if (existingInFlight) {
      return existingInFlight;
    }

    const requestPromise = (async (): Promise<EditorialDeleteResult> => {
      try {
        const { data, error } = await this.client.functions.invoke('admin-artwork-media', {
          body: { action: 'delete-editorial', publicPath },
        });

        if (error) {
          throw await mapEdgeFunctionInvokeError(error, 'Failed to clean up editorial image.');
        }

        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw createUnexpectedError('Editorial deletion response was incomplete or invalid.');
        }

        const res = data as {
          deleted?: unknown;
          alreadyAbsent?: unknown;
          outcome?: unknown;
          publicPath?: unknown;
          cleanupWarnings?: unknown;
        };

        if (
          (res.outcome !== 'deleted' && res.outcome !== 'already_absent') ||
          typeof res.deleted !== 'boolean' ||
          typeof res.alreadyAbsent !== 'boolean'
        ) {
          throw createUnexpectedError('Editorial deletion response was incomplete or invalid.');
        }

        const flagsMatchOutcome =
          res.outcome === 'deleted'
            ? res.deleted === true && res.alreadyAbsent === false
            : res.deleted === false && res.alreadyAbsent === true;

        if (!flagsMatchOutcome) {
          throw createUnexpectedError('Editorial deletion response contained contradictory status flags.');
        }

        if (
          typeof res.publicPath !== 'string' ||
          !isCanonicalEditorialPath(res.publicPath) ||
          res.publicPath !== publicPath
        ) {
          throw createUnexpectedError('Editorial deletion response returned an invalid or mismatched publicPath.');
        }

        if (
          res.cleanupWarnings !== undefined &&
          (!Array.isArray(res.cleanupWarnings) ||
            !res.cleanupWarnings.every((w) => typeof w === 'string'))
        ) {
          throw createUnexpectedError('Editorial deletion response contained malformed cleanupWarnings.');
        }

        const warnings = Array.isArray(res.cleanupWarnings) ? res.cleanupWarnings : [];

        return {
          deleted: res.deleted,
          alreadyAbsent: res.alreadyAbsent,
          outcome: res.outcome,
          publicPath: res.publicPath,
          ...(warnings.length > 0 ? { cleanupWarnings: warnings } : {}),
        };
      } catch (err) {
        throw mapSupabaseError(err, 'Failed to clean up editorial image.');
      }
    })();

    this.inFlightEditorialDeletes.set(publicPath, requestPromise);
    try {
      return await requestPromise;
    } finally {
      this.inFlightEditorialDeletes.delete(publicPath);
    }
  }

  async deleteArtworkMedia(imageId: string): Promise<boolean> {
    if (!imageId.trim()) {
      throw createValidationError('Artwork image ID is required for deletion.');
    }
    try {
      const { error } = await this.client.functions.invoke('admin-artwork-media', {
        body: { action: 'delete', imageId: imageId.trim() },
      });

      if (error) {
        throw await mapEdgeFunctionInvokeError(error, 'Failed to delete artwork media.');
      }
      return true;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to delete artwork media.');
    }
  }
}
