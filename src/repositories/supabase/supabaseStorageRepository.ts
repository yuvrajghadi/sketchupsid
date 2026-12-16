import type { SupabaseClient } from '@supabase/supabase-js';
import { createValidationError } from '../errors';
import type {
  ArtworkStorageAdapter,
  ArtworkStorageMediaResult,
  EditorialUploadResult,
  OriginalSignedUrlResult,
} from '../interfaces';
import { mapEdgeFunctionInvokeError, mapSupabaseError } from './supabaseErrorHelper';
import type { DbPublicArtworkImageRow } from './supabaseMappers';

export const PUBLIC_ARTWORK_STORAGE_BUCKET = 'artwork-public';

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

  async uploadArtworkMedia(params: {
    artworkId: string;
    originalFile: File | Blob;
    displayWebp: Blob;
    thumbnailWebp: Blob;
    altText?: string;
    sortOrder?: number;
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

      const { data, error } = await this.client.functions.invoke('admin-artwork-media', {
        body: form,
      });

      if (error) {
        throw await mapEdgeFunctionInvokeError(error, 'Failed to upload artwork media.');
      }

      const res = data as {
        image?: { id: string; artwork_id: string };
        uploadedPaths?: { displayPath?: string; thumbnailPath?: string };
      } | null;

      return {
        imageId: res?.image?.id ?? '',
        artworkId: res?.image?.artwork_id ?? params.artworkId,
        displayUrl: this.resolvePublicUrl(res?.uploadedPaths?.displayPath),
        thumbnailUrl: this.resolvePublicUrl(res?.uploadedPaths?.thumbnailPath),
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
  }): Promise<ArtworkStorageMediaResult> {
    try {
      const form = new FormData();
      form.set('action', 'replace');
      form.set('imageId', params.imageId);
      form.set('original', params.originalFile);
      form.set('display', params.displayWebp, 'display.webp');
      form.set('thumbnail', params.thumbnailWebp, 'thumb.webp');
      if (params.altText !== undefined) form.set('altText', params.altText);

      const { data, error } = await this.client.functions.invoke('admin-artwork-media', {
        body: form,
      });

      if (error) {
        throw await mapEdgeFunctionInvokeError(error, 'Failed to replace artwork media.');
      }

      const res = data as {
        image?: {
          id: string;
          artwork_id: string;
          display_path?: string | null;
          thumbnail_path?: string | null;
        };
      } | null;

      return {
        imageId: res?.image?.id ?? params.imageId,
        artworkId: res?.image?.artwork_id ?? '',
        displayUrl: this.resolvePublicUrl(res?.image?.display_path),
        thumbnailUrl: this.resolvePublicUrl(res?.image?.thumbnail_path),
      };
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to replace artwork media.');
    }
  }

  async uploadEditorialMedia(params: {
    scope: 'journal' | 'studio';
    webpBlob: Blob;
    entryId?: string;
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

      const { data, error } = await this.client.functions.invoke('admin-artwork-media', {
        body: form,
      });

      if (error) {
        throw await mapEdgeFunctionInvokeError(error, 'Failed to upload editorial image.');
      }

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
