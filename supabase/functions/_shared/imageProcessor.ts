// ============================================================================
// Sid's Artverse — Server-Side Image Processor Module
// Handles aspect-locked dimension calculation, EXIF/metadata stripping,
// decoding verification, and WebP derivative orchestration.
// ============================================================================

import {
  DISPLAY_MAX_DIMENSION,
  MAX_DISPLAY_BYTES,
  MAX_ORIGINAL_OBJECT_BYTES,
  MAX_THUMB_BYTES,
  StorageSecurityError,
  THUMB_MAX_DIMENSION,
  inspectAndValidateImageBinary,
  type AllowedImageMimeType,
  type DecodedImageHeader,
} from './storagePolicy.ts';

export interface EncodedDerivative {
  bytes: Uint8Array;
  mimeType: 'image/webp';
  width: number;
  height: number;
  quality: number;
}

export interface ProcessedArtworkDerivatives {
  original: DecodedImageHeader & { bytes: Uint8Array };
  display: EncodedDerivative;
  thumbnail: EncodedDerivative;
  exifStripped: boolean;
}

export interface PreEncodedDerivativesInput {
  displayBytes?: Uint8Array;
  displayDeclaredMime?: string;
  thumbnailBytes?: Uint8Array;
  thumbnailDeclaredMime?: string;
}

export interface ImageProcessorAdapter {
  processArtworkUpload(input: {
    originalBytes: Uint8Array;
    declaredMime?: string | null;
    originalFilename?: string | null;
    preEncodedDerivatives?: PreEncodedDerivativesInput;
  }): Promise<ProcessedArtworkDerivatives>;
}

/**
 * Computes aspect-ratio-preserving target dimensions without ever upscaling.
 */
export function computeTargetDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxDimension: number
): { width: number; height: number } {
  const longest = Math.max(naturalWidth, naturalHeight);
  if (longest <= maxDimension) {
    return { width: naturalWidth, height: naturalHeight };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

/**
 * Strips unnecessary EXIF/APP/comment metadata from JPEG and PNG buffers
 * while leaving image payload chunks intact.
 */
export function stripImageMetadata(bytes: Uint8Array, mimeType: AllowedImageMimeType): Uint8Array {
  if (mimeType === 'image/jpeg') {
    const out: number[] = [0xff, 0xd8];
    let offset = 2;

    while (offset + 2 <= bytes.length) {
      if (bytes[offset] !== 0xff) {
        throw new StorageSecurityError('CORRUPT_IMAGE', 'Invalid JPEG marker while stripping EXIF.', 400);
      }
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset++;
      }
      if (offset >= bytes.length) break;

      const marker = bytes[offset++];
      if (marker === 0xd9) {
        out.push(0xff, 0xd9);
        break;
      }
      if (marker === 0xda) {
        // Start of Scan: copy marker + remaining entropy-coded stream verbatim
        out.push(0xff, 0xda);
        for (let i = offset; i < bytes.length; i++) {
          out.push(bytes[i]);
        }
        break;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        out.push(0xff, marker);
        continue;
      }

      if (offset + 2 > bytes.length) {
        throw new StorageSecurityError('CORRUPT_IMAGE', 'Truncated JPEG segment during EXIF strip.', 400);
      }
      const segLen = (bytes[offset] << 8) | bytes[offset + 1];
      if (segLen < 2 || offset + segLen > bytes.length) {
        throw new StorageSecurityError('CORRUPT_IMAGE', 'Out-of-bounds JPEG segment during EXIF strip.', 400);
      }

      // Drop APP1..APP15 (EXIF/XMP/IPTC, except APP0 JFIF) and COM comments
      const shouldDrop = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef);
      if (!shouldDrop) {
        out.push(0xff, marker);
        for (let i = offset; i < offset + segLen; i++) {
          out.push(bytes[i]);
        }
      }
      offset += segLen;
    }

    return new Uint8Array(out);
  }

  if (mimeType === 'image/png') {
    const strippedChunks = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);
    const out: number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    let offset = 8;

    while (offset + 12 <= bytes.length) {
      const len =
        (((bytes[offset] << 24) >>> 0) +
          (bytes[offset + 1] << 16) +
          (bytes[offset + 2] << 8) +
          bytes[offset + 3]) >>>
        0;
      const chunkEnd = offset + 12 + len;
      if (chunkEnd > bytes.length) {
        throw new StorageSecurityError('CORRUPT_IMAGE', 'Truncated PNG chunk during metadata strip.', 400);
      }
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7]
      );
      if (!strippedChunks.has(type)) {
        for (let i = offset; i < chunkEnd; i++) {
          out.push(bytes[i]);
        }
      }
      offset = chunkEnd;
      if (type === 'IEND') break;
    }

    return new Uint8Array(out);
  }

  // WebP: strip EXIF / XMP chunks inside RIFF if present while preserving VP8/VP8L/VP8X/ALPH/ICCP
  if (mimeType === 'image/webp' && bytes.length >= 12) {
    const out: number[] = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
    let offset = 12;
    let strippedExifOrXmp = false;
    let vp8xFlagsOutIdx = -1;
    while (offset + 8 <= bytes.length) {
      const chunkId = String.fromCharCode(
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3]
      );
      const chunkSize =
        (bytes[offset + 4] |
          (bytes[offset + 5] << 8) |
          (bytes[offset + 6] << 16) |
          ((bytes[offset + 7] << 24) >>> 0)) >>>
        0;
      const paddedSize = chunkSize + (chunkSize % 2);
      const chunkEnd = offset + 8 + paddedSize;
      if (chunkEnd > bytes.length) {
        throw new StorageSecurityError('CORRUPT_IMAGE', 'Truncated WebP chunk during metadata strip.', 400);
      }

      if (chunkId === 'EXIF' || chunkId === 'XMP ') {
        strippedExifOrXmp = true;
      } else {
        if (chunkId === 'VP8X' && chunkSize >= 1) {
          vp8xFlagsOutIdx = out.length + 8;
        }
        for (let i = offset; i < chunkEnd; i++) {
          out.push(bytes[i]);
        }
      }
      offset = chunkEnd;
    }

    if (offset !== bytes.length) {
      throw new StorageSecurityError('CORRUPT_IMAGE', 'Malformed trailing WebP chunk header.', 400);
    }

    if (!strippedExifOrXmp) {
      return bytes;
    }
    if (vp8xFlagsOutIdx !== -1 && vp8xFlagsOutIdx < out.length) {
      // Clear VP8X EXIF (0x08) and XMP (0x04) metadata presence bits cleanly
      out[vp8xFlagsOutIdx] = out[vp8xFlagsOutIdx] & ~(0x08 | 0x04);
    }
    if (out.length >= 12) {
      const riffSize = out.length - 8;
      out[4] = riffSize & 0xff;
      out[5] = (riffSize >> 8) & 0xff;
      out[6] = (riffSize >> 16) & 0xff;
      out[7] = (riffSize >>> 24) & 0xff;
      return new Uint8Array(out);
    }
  }

  return bytes;
}

export type PixelResizeWebpEncoder = (input: {
  sourceBytes: Uint8Array;
  sourceMime: AllowedImageMimeType;
  targetWidth: number;
  targetHeight: number;
  quality: number;
  orientation: number;
}) => Promise<Uint8Array>;

function assertAspectLocked(
  origW: number,
  origH: number,
  derivW: number,
  derivH: number,
  label: string
): void {
  const origRatio = origW / Math.max(1, origH);
  const derivRatio = derivW / Math.max(1, derivH);
  if (Math.abs(origRatio - derivRatio) > 0.03) {
    throw new StorageSecurityError(
      'ASPECT_RATIO_MISMATCH',
      `${label} aspect ratio (${derivW}x${derivH}) does not match original (${origW}x${origH}).`,
      400
    );
  }
}

function validateProcessedWebpDerivative(
  rawBytes: Uint8Array,
  params: {
    label: 'Display derivative' | 'Thumbnail derivative';
    declaredMime: string;
    maxBytes: number;
    maxDimension: number;
    dimensionErrorCode: 'DISPLAY_DIMENSION_INVALID' | 'THUMB_DIMENSION_INVALID';
    quality: number;
    originalHeader: DecodedImageHeader;
  }
): EncodedDerivative {
  if (!(rawBytes instanceof Uint8Array) || rawBytes.byteLength === 0) {
    throw new StorageSecurityError(
      'ENCODER_INVALID_OUTPUT',
      `${params.label} encoder output was empty or invalid.`,
      500
    );
  }

  // Enforce max byte cap and signature BEFORE chunk parsing/metadata stripping
  const rawHeader = inspectAndValidateImageBinary(rawBytes, {
    maxBytes: params.maxBytes,
    declaredMime: params.declaredMime,
  });
  if (rawHeader.mimeType !== 'image/webp') {
    throw new StorageSecurityError(
      'DERIVATIVE_FORMAT_REQUIRED',
      'Public artwork derivatives must be encoded as WebP.',
      415
    );
  }

  const cleanBytes = stripImageMetadata(rawBytes, 'image/webp');
  const derivHeader = inspectAndValidateImageBinary(cleanBytes, {
    maxBytes: params.maxBytes,
    declaredMime: 'image/webp',
  });

  if (derivHeader.mimeType !== 'image/webp') {
    throw new StorageSecurityError(
      'DERIVATIVE_FORMAT_REQUIRED',
      'Public artwork derivatives must be encoded as WebP.',
      415
    );
  }

  const maxDerivSide = Math.max(derivHeader.naturalWidth, derivHeader.naturalHeight);
  const maxOrigSide = Math.max(params.originalHeader.naturalWidth, params.originalHeader.naturalHeight);
  if (maxDerivSide > params.maxDimension || maxDerivSide > maxOrigSide) {
    throw new StorageSecurityError(
      params.dimensionErrorCode,
      `${params.label} exceeds ${params.maxDimension}px or upscales original.`,
      400
    );
  }

  assertAspectLocked(
    params.originalHeader.naturalWidth,
    params.originalHeader.naturalHeight,
    derivHeader.naturalWidth,
    derivHeader.naturalHeight,
    params.label
  );

  return {
    bytes: cleanBytes,
    mimeType: 'image/webp',
    width: derivHeader.naturalWidth,
    height: derivHeader.naturalHeight,
    quality: params.quality,
  };
}

/**
 * Creates a reusable ImageProcessorAdapter.
 * - Preserves the original binary untouched for `artwork-originals`.
 * - Strips EXIF/metadata on derivatives.
 * - Uses an injected Deno/WASM encoder when available, or strictly validates
 *   pre-encoded WebP derivatives (never silently copying unoptimized originals
 *   into artwork-public).
 */
export function createImageProcessor(encoder?: PixelResizeWebpEncoder): ImageProcessorAdapter {
  return {
    async processArtworkUpload({
      originalBytes,
      declaredMime,
      originalFilename,
      preEncodedDerivatives,
    }): Promise<ProcessedArtworkDerivatives> {
      const originalHeader = inspectAndValidateImageBinary(originalBytes, {
        maxBytes: MAX_ORIGINAL_OBJECT_BYTES,
        declaredMime,
        originalFilename,
      });

      const targetDisplay = computeTargetDimensions(
        originalHeader.naturalWidth,
        originalHeader.naturalHeight,
        DISPLAY_MAX_DIMENSION
      );
      const targetThumb = computeTargetDimensions(
        originalHeader.naturalWidth,
        originalHeader.naturalHeight,
        THUMB_MAX_DIMENSION
      );

      // Path 1: Server-side pixel encoder (e.g. verified Deno WASM image pipeline)
      if (encoder) {
        const sanitizedSource = stripImageMetadata(originalBytes, originalHeader.mimeType);
        let rawDisplay: Uint8Array;
        let rawThumb: Uint8Array;
        try {
          [rawDisplay, rawThumb] = await Promise.all([
            encoder({
              sourceBytes: sanitizedSource,
              sourceMime: originalHeader.mimeType,
              targetWidth: targetDisplay.width,
              targetHeight: targetDisplay.height,
              quality: 84,
              orientation: originalHeader.orientation,
            }),
            encoder({
              sourceBytes: sanitizedSource,
              sourceMime: originalHeader.mimeType,
              targetWidth: targetThumb.width,
              targetHeight: targetThumb.height,
              quality: 80,
              orientation: originalHeader.orientation,
            }),
          ]);
        } catch (err) {
          if (err instanceof StorageSecurityError) {
            throw err;
          }
          throw new StorageSecurityError(
            'IMAGE_ENCODER_FAILED',
            'Unable to decode or encode image derivatives safely.',
            500
          );
        }

        const display = validateProcessedWebpDerivative(rawDisplay, {
          label: 'Display derivative',
          declaredMime: 'image/webp',
          maxBytes: MAX_DISPLAY_BYTES,
          maxDimension: DISPLAY_MAX_DIMENSION,
          dimensionErrorCode: 'DISPLAY_DIMENSION_INVALID',
          quality: 84,
          originalHeader,
        });
        const thumbnail = validateProcessedWebpDerivative(rawThumb, {
          label: 'Thumbnail derivative',
          declaredMime: 'image/webp',
          maxBytes: MAX_THUMB_BYTES,
          maxDimension: THUMB_MAX_DIMENSION,
          dimensionErrorCode: 'THUMB_DIMENSION_INVALID',
          quality: 80,
          originalHeader,
        });

        return {
          original: { ...originalHeader, bytes: originalBytes },
          display,
          thumbnail,
          exifStripped: true,
        };
      }

      // Path 2: Validated pre-encoded WebP derivatives (strictly verified against magic bytes, dimensions, and size caps)
      if (preEncodedDerivatives?.displayBytes && preEncodedDerivatives?.thumbnailBytes) {
        const display = validateProcessedWebpDerivative(preEncodedDerivatives.displayBytes, {
          label: 'Display derivative',
          declaredMime: preEncodedDerivatives.displayDeclaredMime ?? 'image/webp',
          maxBytes: MAX_DISPLAY_BYTES,
          maxDimension: DISPLAY_MAX_DIMENSION,
          dimensionErrorCode: 'DISPLAY_DIMENSION_INVALID',
          quality: 84,
          originalHeader,
        });
        const thumbnail = validateProcessedWebpDerivative(preEncodedDerivatives.thumbnailBytes, {
          label: 'Thumbnail derivative',
          declaredMime: preEncodedDerivatives.thumbnailDeclaredMime ?? 'image/webp',
          maxBytes: MAX_THUMB_BYTES,
          maxDimension: THUMB_MAX_DIMENSION,
          dimensionErrorCode: 'THUMB_DIMENSION_INVALID',
          quality: 80,
          originalHeader,
        });

        return {
          original: { ...originalHeader, bytes: originalBytes },
          display,
          thumbnail,
          exifStripped: true,
        };
      }

      // Never silently skip optimization or copy raw unoptimized originals into artwork-public
      throw new StorageSecurityError(
        'IMAGE_ENCODER_UNAVAILABLE',
        'Server WebP image encoder is unavailable in this runtime and validated WebP derivatives were not supplied.',
        501
      );
    },
  };
}
