// ============================================================================
// Sid's Artverse — Shared Storage Policy, Binary Validation & Path Builder
// Web-standard TypeScript (compatible with Deno Edge Runtime & Vitest).
// ============================================================================

export const PUBLIC_ARTWORK_BUCKET = 'artwork-public' as const;
export const ORIGINALS_ARTWORK_BUCKET = 'artwork-originals' as const;

export const MAX_PUBLIC_OBJECT_BYTES = 5 * 1024 * 1024; // 5 MiB (bucket ceiling)
export const MAX_THUMB_BYTES = 300 * 1024; // 300 KB
export const MAX_DISPLAY_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_ORIGINAL_OBJECT_BYTES = 15 * 1024 * 1024; // 15 MiB

export const THUMB_MAX_DIMENSION = 720;
export const DISPLAY_MAX_DIMENSION = 1800;
export const MAX_IMAGE_DIMENSION = 12000;
export const MAX_IMAGE_PIXELS = 100_000_000;
export const SIGNED_URL_TTL_SECONDS = 180;

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export class StorageSecurityError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'StorageSecurityError';
    this.code = code;
    this.status = status;
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertValidUuid(value: string, fieldName: string): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID_REGEX.test(normalized)) {
    throw new StorageSecurityError(
      'INVALID_UUID',
      `${fieldName} must be a valid UUID.`,
      400
    );
  }
  return normalized;
}

export function assertSafeStoragePath(path: string, expectedBucket?: 'artwork-public' | 'artwork-originals'): string {
  const trimmed = path.trim();
  if (
    !trimmed ||
    trimmed !== path ||
    trimmed.startsWith('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    trimmed.includes('..') ||
    trimmed.includes('%') ||
    trimmed.includes('?') ||
    trimmed.includes('#')
  ) {
    throw new StorageSecurityError('INVALID_STORAGE_PATH', 'Unsafe or traversal-like storage path rejected.', 400);
  }

  if (expectedBucket === PUBLIC_ARTWORK_BUCKET) {
    const publicPattern =
      /^(artworks\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(thumb|display)\.webp|journal\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/display\.webp|studio\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/display\.webp)$/;
    if (!publicPattern.test(trimmed)) {
      throw new StorageSecurityError(
        'INVALID_PUBLIC_PATH',
        'Object path does not match canonical artwork-public UUID structure.',
        400
      );
    }
  } else if (expectedBucket === ORIGINALS_ARTWORK_BUCKET) {
    const privatePattern =
      /^originals\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
    if (!privatePattern.test(trimmed)) {
      throw new StorageSecurityError(
        'INVALID_PRIVATE_PATH',
        'Object path does not match canonical artwork-originals UUID structure.',
        400
      );
    }
  }

  return trimmed;
}

export const CANONICAL_EDITORIAL_PATH_REGEX =
  /^(journal\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/display\.webp|studio\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/display\.webp)$/;

export function assertCanonicalEditorialPath(rawPath: string): string {
  const safe = assertSafeStoragePath(rawPath, PUBLIC_ARTWORK_BUCKET);
  if (!CANONICAL_EDITORIAL_PATH_REGEX.test(safe)) {
    throw new StorageSecurityError(
      'INVALID_EDITORIAL_PATH',
      'Only canonical lowercase UUID journal/ or studio/ editorial paths are permitted.',
      400
    );
  }
  return safe;
}

const ENCODED_SEPARATOR_OR_UNSAFE_SEGMENT_REGEX = /%(?:2f|5c|25|3f|23|00)/i;

/**
 * Extracts and validates a canonical `journal/.../display.webp` or `studio/.../display.webp`
 * path from either a bare canonical path or an `artwork-public` Storage URL representation.
 *
 * Security invariants:
 * - Decodes query/fragment boundaries first (`split(/[?#]/)[0]`), then parses bucket prefixes
 *   before single-pass `decodeURIComponent` so encoded `/artwork-public%2F` boundaries cannot bypass extraction.
 * - Rejects malformed percent encoding, double encoding, traversal (`..`), encoded separators (`%2f`, `%5c`)
 *   inside path segments, duplicate separators (`//`), leading slashes, and non-editorial namespaces.
 * - Never collapses `//` or over-decodes an invalid path into a valid one.
 */
export function extractCanonicalEditorialPath(rawValue: string | null | undefined): string | null {
  const trimmed = (rawValue ?? '').trim();
  if (!trimmed) return null;

  const withoutQuery = (trimmed.split(/[?#]/)[0] ?? '').trim();
  if (!withoutQuery) return null;

  const bucketBoundaryMatch = /(?:^|\/|%2f)artwork-public(\/|%2f)/i.exec(withoutQuery);
  let candidate: string;

  if (bucketBoundaryMatch) {
    const delimiter = bucketBoundaryMatch[1].toLowerCase();
    const afterBucket = withoutQuery.slice(
      bucketBoundaryMatch.index + bucketBoundaryMatch[0].length
    );
    if (!afterBucket) return null;

    if (delimiter === '/') {
      // With literal `/artwork-public/` delimiter, disallow encoded slashes/backslashes/double-encoding inside key segments.
      if (ENCODED_SEPARATOR_OR_UNSAFE_SEGMENT_REGEX.test(afterBucket)) {
        return null;
      }
    }

    try {
      candidate = afterBucket.includes('%') ? decodeURIComponent(afterBucket) : afterBucket;
    } catch {
      return null;
    }
  } else {
    // Without an `artwork-public` bucket boundary, only bare canonical relative paths are permitted.
    if (withoutQuery.includes('%') || /^https?:\/\//i.test(withoutQuery)) {
      return null;
    }
    candidate = withoutQuery;
  }

  if (
    !candidate ||
    candidate !== candidate.trim() ||
    candidate.startsWith('/') ||
    candidate.includes('//') ||
    candidate.includes('\\') ||
    candidate.includes('\0') ||
    candidate.includes('..') ||
    candidate.includes('%') ||
    candidate.includes('?') ||
    candidate.includes('#')
  ) {
    return null;
  }

  const normalized = candidate.toLowerCase();
  return CANONICAL_EDITORIAL_PATH_REGEX.test(normalized) ? normalized : null;
}

/**
 * Normalizes any stored DB path or public/signed Storage URL representation for conservative
 * reference comparison against canonical `safePath` cleanly.
 * Returns `''` if the input is empty, malformed, double-encoded, or not a valid editorial path.
 */
export function normalizeEditorialReferenceValue(storedValue: string | null | undefined): string {
  return extractCanonicalEditorialPath(storedValue) ?? '';
}

export function mimeToCanonicalExtension(mime: AllowedImageMimeType): 'jpg' | 'png' | 'webp' {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  return 'webp';
}

export function buildArtworkObjectPaths(
  artworkId: string,
  imageId: string,
  originalMime: AllowedImageMimeType
): {
  originalPath: string;
  displayPath: string;
  thumbnailPath: string;
} {
  const safeArtId = assertValidUuid(artworkId, 'artworkId');
  const safeImageId = assertValidUuid(imageId, 'imageId');
  const ext = mimeToCanonicalExtension(originalMime);

  return {
    originalPath: assertSafeStoragePath(`originals/${safeArtId}/${safeImageId}.${ext}`, ORIGINALS_ARTWORK_BUCKET),
    displayPath: assertSafeStoragePath(`artworks/${safeArtId}/${safeImageId}/display.webp`, PUBLIC_ARTWORK_BUCKET),
    thumbnailPath: assertSafeStoragePath(`artworks/${safeArtId}/${safeImageId}/thumb.webp`, PUBLIC_ARTWORK_BUCKET),
  };
}

export function buildJournalObjectPath(entryId: string, imageId: string): string {
  const safeEntryId = assertValidUuid(entryId, 'entryId');
  const safeImageId = assertValidUuid(imageId, 'imageId');
  return assertSafeStoragePath(`journal/${safeEntryId}/${safeImageId}/display.webp`, PUBLIC_ARTWORK_BUCKET);
}

export function buildStudioObjectPath(imageId: string): string {
  const safeImageId = assertValidUuid(imageId, 'imageId');
  return assertSafeStoragePath(`studio/${safeImageId}/display.webp`, PUBLIC_ARTWORK_BUCKET);
}

function asciiSnippet(bytes: Uint8Array, length = 128): string {
  const slice = bytes.subarray(0, Math.min(bytes.length, length));
  let text = '';
  for (let i = 0; i < slice.length; i++) {
    const b = slice[i];
    if (b === 0) continue;
    text += String.fromCharCode(b);
  }
  return text.replace(/^\uFEFF/, '').trimStart().toLowerCase();
}

export function detectImageMimeFromMagicBytes(bytes: Uint8Array): AllowedImageMimeType {
  if (bytes.length < 12) {
    throw new StorageSecurityError('INVALID_FILE_SIGNATURE', 'File is too small to be a valid image.', 400);
  }

  // Explicitly detect dangerous payloads before accepting anything
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) {
    throw new StorageSecurityError('FORBIDDEN_EXECUTABLE', 'Executable files (PE/MZ) are strictly rejected.', 415);
  }
  if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) {
    throw new StorageSecurityError('FORBIDDEN_EXECUTABLE', 'Executable files (ELF) are strictly rejected.', 415);
  }
  if (bytes[0] === 0x23 && bytes[1] === 0x21) {
    throw new StorageSecurityError('FORBIDDEN_SCRIPT', 'Script payloads (#!) are strictly rejected.', 415);
  }
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    throw new StorageSecurityError('FORBIDDEN_ARCHIVE', 'ZIP/archive containers are strictly rejected.', 415);
  }

  const head = asciiSnippet(bytes, 256);
  if (
    head.startsWith('<svg') ||
    head.startsWith('<?xml') ||
    head.includes('<svg') ||
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.includes('<script')
  ) {
    throw new StorageSecurityError(
      'FORBIDDEN_ACTIVE_CONTENT',
      'SVG, XML, and HTML files are strictly rejected for security reasons.',
      415
    );
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF .... WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  throw new StorageSecurityError(
    'UNSUPPORTED_IMAGE_SIGNATURE',
    'Unsupported or unrecognized file signature. Only JPEG, PNG, and WebP images are allowed.',
    415
  );
}

export function validateDeclaredMimeAndExtension(
  detectedMime: AllowedImageMimeType,
  declaredMime?: string | null,
  originalFilename?: string | null
): void {
  if (declaredMime && declaredMime.trim()) {
    const normalizedMime = declaredMime.trim().toLowerCase().split(';')[0];
    const compatible =
      normalizedMime === detectedMime ||
      (detectedMime === 'image/jpeg' && normalizedMime === 'image/jpg');
    if (!compatible) {
      throw new StorageSecurityError(
        'MIME_SPOOFING_DETECTED',
        `Declared MIME type (${normalizedMime}) does not match actual file signature (${detectedMime}).`,
        415
      );
    }
  }

  if (originalFilename && originalFilename.trim()) {
    const cleanName = originalFilename.trim();
    if (cleanName.includes('..') || cleanName.includes('/') || cleanName.includes('\\') || cleanName.includes('\0')) {
      throw new StorageSecurityError('INVALID_FILENAME', 'Filename contains forbidden path characters.', 400);
    }
    const dotIdx = cleanName.lastIndexOf('.');
    if (dotIdx !== -1) {
      const ext = cleanName.slice(dotIdx + 1).toLowerCase();
      const validExts: Record<AllowedImageMimeType, string[]> = {
        'image/jpeg': ['jpg', 'jpeg'],
        'image/png': ['png'],
        'image/webp': ['webp'],
      };
      if (!validExts[detectedMime].includes(ext)) {
        throw new StorageSecurityError(
          'EXTENSION_MISMATCH',
          `File extension .${ext} does not match detected image type (${detectedMime}).`,
          415
        );
      }
    }
  }
}

export interface DecodedImageHeader {
  mimeType: AllowedImageMimeType;
  naturalWidth: number;
  naturalHeight: number;
  orientation: number;
  byteLength: number;
}

function readU16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function readU24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function parseExifOrientation(app1Payload: Uint8Array): number | null {
  // Expected: "Exif\0\0" followed by TIFF header ("II" or "MM")
  if (app1Payload.length < 14) return null;
  if (
    app1Payload[0] !== 0x45 ||
    app1Payload[1] !== 0x78 ||
    app1Payload[2] !== 0x69 ||
    app1Payload[3] !== 0x66 ||
    app1Payload[4] !== 0x00 ||
    app1Payload[5] !== 0x00
  ) {
    return null;
  }

  const tiffStart = 6;
  const littleEndian = app1Payload[tiffStart] === 0x49 && app1Payload[tiffStart + 1] === 0x49;
  const bigEndian = app1Payload[tiffStart] === 0x4d && app1Payload[tiffStart + 1] === 0x4d;
  if (!littleEndian && !bigEndian) return null;

  const read16 = (pos: number) => (littleEndian ? readU16LE(app1Payload, pos) : readU16BE(app1Payload, pos));
  const read32 = (pos: number) =>
    littleEndian
      ? (app1Payload[pos] |
          (app1Payload[pos + 1] << 8) |
          (app1Payload[pos + 2] << 16) |
          ((app1Payload[pos + 3] << 24) >>> 0)) >>> 0
      : readU32BE(app1Payload, pos);

  if (tiffStart + 8 > app1Payload.length) return null;
  const ifd0Offset = read32(tiffStart + 4);
  const ifdStart = tiffStart + ifd0Offset;
  if (ifdStart + 2 > app1Payload.length) return null;

  const entryCount = read16(ifdStart);
  for (let i = 0; i < entryCount; i++) {
    const entryOffset = ifdStart + 2 + i * 12;
    if (entryOffset + 12 > app1Payload.length) break;
    const tag = read16(entryOffset);
    if (tag === 0x0112) {
      const value = read16(entryOffset + 8);
      if (value >= 1 && value <= 8) return value;
    }
  }
  return null;
}

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 24) {
    throw new StorageSecurityError('CORRUPT_IMAGE', 'PNG header is truncated.', 400);
  }
  // Verify IHDR chunk type at offset 12..15
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) {
    throw new StorageSecurityError('CORRUPT_IMAGE', 'Invalid PNG IHDR chunk.', 400);
  }
  return {
    width: readU32BE(bytes, 16),
    height: readU32BE(bytes, 20),
  };
}

function parseWebpDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 30) {
    throw new StorageSecurityError('CORRUPT_IMAGE', 'WebP header is truncated.', 400);
  }
  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (chunk === 'VP8X') {
    return {
      width: 1 + readU24LE(bytes, 24),
      height: 1 + readU24LE(bytes, 27),
    };
  }
  if (chunk === 'VP8 ') {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      throw new StorageSecurityError('CORRUPT_IMAGE', 'Invalid VP8 keyframe signature in WebP.', 400);
    }
    return {
      width: readU16LE(bytes, 26) & 0x3fff,
      height: readU16LE(bytes, 28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f) {
      throw new StorageSecurityError('CORRUPT_IMAGE', 'Invalid VP8L signature in WebP.', 400);
    }
    const b0 = bytes[21];
    const b1 = bytes[22];
    const b2 = bytes[23];
    const b3 = bytes[24];
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return { width, height };
  }
  throw new StorageSecurityError('CORRUPT_IMAGE', `Unsupported WebP chunk header: ${chunk}`, 400);
}

function parseJpegHeader(bytes: Uint8Array): { width: number; height: number; orientation: number } {
  let offset = 2;
  let orientation = 1;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      throw new StorageSecurityError('CORRUPT_IMAGE', 'Malformed JPEG marker sequence.', 400);
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset++];
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    if (offset + 2 > bytes.length) {
      throw new StorageSecurityError('CORRUPT_IMAGE', 'Truncated JPEG segment length.', 400);
    }
    const segLen = readU16BE(bytes, offset);
    if (segLen < 2 || offset + segLen > bytes.length) {
      throw new StorageSecurityError('CORRUPT_IMAGE', 'Invalid JPEG segment bounds.', 400);
    }

    if (marker === 0xe1) {
      const exifOrientation = parseExifOrientation(bytes.subarray(offset + 2, offset + segLen));
      if (exifOrientation !== null) {
        orientation = exifOrientation;
      }
    }

    const isSof =
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2 ||
      marker === 0xc3 ||
      marker === 0xc5 ||
      marker === 0xc6 ||
      marker === 0xc7 ||
      marker === 0xc9 ||
      marker === 0xca ||
      marker === 0xcb ||
      marker === 0xcd ||
      marker === 0xce ||
      marker === 0xcf;

    if (isSof) {
      if (segLen < 7) {
        throw new StorageSecurityError('CORRUPT_IMAGE', 'Truncated JPEG SOF frame.', 400);
      }
      const height = readU16BE(bytes, offset + 3);
      const width = readU16BE(bytes, offset + 5);
      return { width, height, orientation };
    }

    offset += segLen;
  }

  throw new StorageSecurityError('CORRUPT_IMAGE', 'JPEG image is missing frame dimension markers.', 400);
}

export function inspectAndValidateImageBinary(
  bytes: Uint8Array,
  options?: {
    maxBytes?: number;
    declaredMime?: string | null;
    originalFilename?: string | null;
  }
): DecodedImageHeader {
  const maxBytes = options?.maxBytes ?? MAX_ORIGINAL_OBJECT_BYTES;
  if (bytes.byteLength === 0) {
    throw new StorageSecurityError('EMPTY_FILE', 'Uploaded image file is empty.', 400);
  }
  if (bytes.byteLength > maxBytes) {
    throw new StorageSecurityError(
      'FILE_TOO_LARGE',
      `File size (${bytes.byteLength} bytes) exceeds maximum limit (${maxBytes} bytes).`,
      413
    );
  }

  const mimeType = detectImageMimeFromMagicBytes(bytes);
  validateDeclaredMimeAndExtension(mimeType, options?.declaredMime, options?.originalFilename);

  let rawWidth = 0;
  let rawHeight = 0;
  let orientation = 1;

  if (mimeType === 'image/png') {
    const dim = parsePngDimensions(bytes);
    rawWidth = dim.width;
    rawHeight = dim.height;
  } else if (mimeType === 'image/webp') {
    const dim = parseWebpDimensions(bytes);
    rawWidth = dim.width;
    rawHeight = dim.height;
  } else {
    const jpg = parseJpegHeader(bytes);
    rawWidth = jpg.width;
    rawHeight = jpg.height;
    orientation = jpg.orientation;
  }

  if (rawWidth < 1 || rawHeight < 1) {
    throw new StorageSecurityError('INVALID_DIMENSIONS', 'Decoded image dimensions must be positive.', 400);
  }

  // Apply EXIF orientation swap (5,6,7,8 rotate 90/270 degrees)
  const swap = orientation >= 5 && orientation <= 8;
  const naturalWidth = swap ? rawHeight : rawWidth;
  const naturalHeight = swap ? rawWidth : rawHeight;

  if (naturalWidth > MAX_IMAGE_DIMENSION || naturalHeight > MAX_IMAGE_DIMENSION) {
    throw new StorageSecurityError(
      'DIMENSIONS_EXCEEDED',
      `Image dimensions (${naturalWidth}x${naturalHeight}) exceed maximum (${MAX_IMAGE_DIMENSION}px).`,
      400
    );
  }

  if (naturalWidth * naturalHeight > MAX_IMAGE_PIXELS) {
    throw new StorageSecurityError(
      'PIXEL_BUDGET_EXCEEDED',
      `Image pixel count (${naturalWidth * naturalHeight}) exceeds maximum (${MAX_IMAGE_PIXELS}).`,
      400
    );
  }

  return {
    mimeType,
    naturalWidth,
    naturalHeight,
    orientation,
    byteLength: bytes.byteLength,
  };
}
