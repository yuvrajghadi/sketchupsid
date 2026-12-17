import { describe, expect, it, vi } from 'vitest';
import type { CallerAuthClient } from '../../../supabase/functions/_shared/adminAuth';
import {
  replaceArtworkMediaWorkflow,
  uploadArtworkMediaWorkflow,
  uploadEditorialMediaWorkflow,
  type ArtworkStorageServiceClient,
  type DbArtworkImageRecord,
} from '../../../supabase/functions/_shared/artworkStorageWorkflow';
import {
  computeTargetDimensions,
  createImageProcessor,
  stripImageMetadata,
  type PixelResizeWebpEncoder,
} from '../../../supabase/functions/_shared/imageProcessor';
import {
  MAX_DISPLAY_BYTES,
  MAX_ORIGINAL_OBJECT_BYTES,
  MAX_THUMB_BYTES,
  ORIGINALS_ARTWORK_BUCKET,
  PUBLIC_ARTWORK_BUCKET,
  inspectAndValidateImageBinary,
} from '../../../supabase/functions/_shared/storagePolicy';
import { encodeImageFileToSingleWebp } from '../imageUtils';

const ARTWORK_ID = '11111111-1111-4111-8111-111111111111';
const ENTRY_ID = '22222222-2222-4222-8222-222222222222';
const IMAGE_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function loadRealArtworkFile(filename: string): Promise<Uint8Array> {
  const specifier = 'node:' + 'fs/promises';
  const fsMod = (await import(/* @vite-ignore */ specifier)) as {
    readFile: (path: string) => Promise<Uint8Array>;
  };
  return new Uint8Array(await fsMod.readFile(`public/artworks/${filename}`));
}

function createJpegWithExifAndXmp(
  width: number,
  height: number,
  orientation: number,
  options?: { trailingXmpApp1?: boolean; omitSof?: boolean }
): Uint8Array {
  const out: number[] = [0xff, 0xd8];

  // APP1: Exif\0\0 + BigEndian TIFF ("MM") + Orientation tag (0x0112)
  const exifData = [
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // Exif\0\0
    0x4d, 0x4d, 0x00, 0x2a, // TIFF MM 42
    0x00, 0x00, 0x00, 0x08, // IFD0 offset = 8
    0x00, 0x01, // 1 directory entry
    0x01, 0x12, // Tag 0x0112 (Orientation)
    0x00, 0x03, // Type SHORT (3)
    0x00, 0x00, 0x00, 0x01, // Count 1
    (orientation >> 8) & 0xff, orientation & 0xff, 0x00, 0x00, // Value
    0x00, 0x00, 0x00, 0x00, // Next IFD offset
  ];
  const app1Len = 2 + exifData.length;
  out.push(0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...exifData);

  if (options?.trailingXmpApp1) {
    const xmpBytes = Array.from(new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>'));
    const xmpLen = 2 + xmpBytes.length;
    out.push(0xff, 0xe1, (xmpLen >> 8) & 0xff, xmpLen & 0xff, ...xmpBytes);
  }

  // COM comment segment
  const comBytes = Array.from(new TextEncoder().encode('Artist Camera Private Note'));
  const comLen = 2 + comBytes.length;
  out.push(0xff, 0xfe, (comLen >> 8) & 0xff, comLen & 0xff, ...comBytes);

  if (!options?.omitSof) {
    // SOF0 baseline DCT: precision 8, height, width, 3 components
    const sofPayload = [
      8,
      (height >> 8) & 0xff,
      height & 0xff,
      (width >> 8) & 0xff,
      width & 0xff,
      3,
      1, 0x11, 0,
      2, 0x11, 0,
      3, 0x11, 0,
    ];
    const sofLen = 2 + sofPayload.length;
    out.push(0xff, 0xc0, (sofLen >> 8) & 0xff, sofLen & 0xff, ...sofPayload);
  }

  out.push(0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9);
  return new Uint8Array(out);
}

function createValidPng(width: number, height: number, withMetadata = false): Uint8Array {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const chunk = (type: string, data: Uint8Array): number[] => [
    (data.length >>> 24) & 0xff,
    (data.length >>> 16) & 0xff,
    (data.length >>> 8) & 0xff,
    data.length & 0xff,
    type.charCodeAt(0),
    type.charCodeAt(1),
    type.charCodeAt(2),
    type.charCodeAt(3),
    ...data,
    0, 0, 0, 0,
  ];

  const out: number[] = [...sig, ...chunk('IHDR', ihdr)];
  if (withMetadata) {
    out.push(...chunk('eXIf', new Uint8Array([0x49, 0x49, 0x2a, 0x00])));
    out.push(...chunk('iTXt', new TextEncoder().encode('Author\0\0\0\0Private')));
  }
  out.push(...chunk('IDAT', new Uint8Array([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])));
  out.push(...chunk('IEND', new Uint8Array(0)));
  return new Uint8Array(out);
}

function createValidWebp(width: number, height: number, withMetadata = false, payloadPadBytes = 12): Uint8Array {
  const parts: Uint8Array[] = [];
  if (withMetadata) {
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x08 | 0x04; // EXIF + XMP feature bits
    vp8x[4] = (width - 1) & 0xff;
    vp8x[5] = ((width - 1) >> 8) & 0xff;
    vp8x[6] = ((width - 1) >> 16) & 0xff;
    vp8x[7] = (height - 1) & 0xff;
    vp8x[8] = ((height - 1) >> 8) & 0xff;
    vp8x[9] = ((height - 1) >> 16) & 0xff;
    parts.push(new Uint8Array([0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0]), vp8x);
  }

  const vp8lLen = payloadPadBytes % 2 === 0 ? payloadPadBytes : payloadPadBytes + 1;
  const vp8l = new Uint8Array(vp8lLen);
  vp8l[0] = 0x2f;
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  vp8l[1] = packed & 0xff;
  vp8l[2] = (packed >> 8) & 0xff;
  vp8l[3] = (packed >> 16) & 0xff;
  vp8l[4] = (packed >> 24) & 0xff;
  parts.push(
    new Uint8Array([
      0x56, 0x50, 0x38, 0x4c,
      vp8lLen & 0xff, (vp8lLen >> 8) & 0xff, (vp8lLen >> 16) & 0xff, (vp8lLen >>> 24) & 0xff,
    ]),
    vp8l
  );

  if (withMetadata) {
    parts.push(new Uint8Array([0x45, 0x58, 0x49, 0x46, 4, 0, 0, 0, 0x4d, 0x4d, 0x00, 0x2a]));
    parts.push(new Uint8Array([0x58, 0x4d, 0x50, 0x20, 4, 0, 0, 0, 0x3c, 0x78, 0x3e, 0x20]));
  }

  const chunksLen = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const riffSize = 4 + chunksLen;
  const out = new Uint8Array(12 + chunksLen);
  out.set([
    0x52, 0x49, 0x46, 0x46,
    riffSize & 0xff, (riffSize >> 8) & 0xff, (riffSize >> 16) & 0xff, (riffSize >>> 24) & 0xff,
    0x57, 0x45, 0x42, 0x50,
  ]);
  let offset = 12;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function createStorageHarness(opts?: {
  failUploadPathsMatching?: string;
  failRemoveMatching?: string;
  failDbInsert?: boolean;
  failDbUpdate?: boolean;
  existingImage?: DbArtworkImageRecord | null;
}) {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const uploadCalls: string[] = [];
  const removeCalls: Array<{ bucket: string; paths: string[] }> = [];
  let dbImage: DbArtworkImageRecord | null = opts?.existingImage ?? null;

  if (dbImage?.original_path) {
    objects.set(`${ORIGINALS_ARTWORK_BUCKET}:${dbImage.original_path}`, {
      bytes: new Uint8Array([0xff, 0xd8, 0xff]),
      contentType: 'image/jpeg',
    });
  }
  if (dbImage?.display_path) {
    objects.set(`${PUBLIC_ARTWORK_BUCKET}:${dbImage.display_path}`, {
      bytes: createValidWebp(1000, 1200),
      contentType: 'image/webp',
    });
  }
  if (dbImage?.thumbnail_path) {
    objects.set(`${PUBLIC_ARTWORK_BUCKET}:${dbImage.thumbnail_path}`, {
      bytes: createValidWebp(600, 720),
      contentType: 'image/webp',
    });
  }

  const userClient: CallerAuthClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: ADMIN_ID, email: 'sid@sidsartverse.test', aal: 'aal2' } },
        error: null,
      }),
    },
    rpc: async () => ({ data: true, error: null }),
  };

  const serviceClient = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, bytes: Uint8Array, options: { contentType: string }) => {
          const key = `${bucket}:${path}`;
          uploadCalls.push(key);
          if (opts?.failUploadPathsMatching && key.includes(opts.failUploadPathsMatching)) {
            return { data: null, error: { message: 'Simulated storage upload failure' } };
          }
          objects.set(key, { bytes, contentType: options.contentType });
          return { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          removeCalls.push({ bucket, paths });
          if (opts?.failRemoveMatching && paths.some((p) => `${bucket}:${p}`.includes(opts.failRemoveMatching!))) {
            return { data: null, error: { message: 'Simulated transient remove error' } };
          }
          for (const p of paths) {
            objects.delete(`${bucket}:${p}`);
          }
          return { data: paths.map((name) => ({ name })), error: null };
        },
        createSignedUrl: async () => ({ data: null, error: null }),
      }),
    },
    from: (table: string) => {
      if (table === 'admin_users') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: ADMIN_ID, role: 'artist_admin', is_active: true },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'artworks') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { id: ARTWORK_ID, title: 'Monsoon Study' }, error: null }),
            }),
          }),
        };
      }
      if (table === 'artwork_images') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: dbImage, error: null }),
            }),
          }),
          insert: (payload: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                if (opts?.failDbInsert) {
                  return { data: null, error: { message: 'Simulated DB insert failure' } };
                }
                dbImage = {
                  id: String(payload.id ?? IMAGE_ID),
                  artwork_id: String(payload.artwork_id),
                  original_path: String(payload.original_path),
                  display_path: String(payload.display_path),
                  thumbnail_path: String(payload.thumbnail_path),
                  alt_text: (payload.alt_text as string | null) ?? null,
                  natural_width: (payload.natural_width as number | null) ?? null,
                  natural_height: (payload.natural_height as number | null) ?? null,
                  sort_order: Number(payload.sort_order ?? 0),
                  created_at: '2026-12-17T10:00:00Z',
                };
                return { data: dbImage, error: null };
              },
            }),
          }),
          update: (payload: Record<string, unknown>) => ({
            eq: () => ({
              select: () => ({
                single: async () => {
                  if (opts?.failDbUpdate || !dbImage) {
                    return { data: null, error: { message: 'Simulated DB update failure' } };
                  }
                  dbImage = {
                    ...dbImage,
                    original_path: String(payload.original_path ?? dbImage.original_path),
                    display_path: String(payload.display_path ?? dbImage.display_path),
                    thumbnail_path: String(payload.thumbnail_path ?? dbImage.thumbnail_path),
                    natural_width: (payload.natural_width as number | null) ?? dbImage.natural_width,
                    natural_height: (payload.natural_height as number | null) ?? dbImage.natural_height,
                  };
                  return { data: dbImage, error: null };
                },
              }),
            }),
          }),
          delete: () => ({
            eq: async () => {
              dbImage = null;
              return { error: null };
            },
          }),
        };
      }
      return {
        insert: async () => ({ error: null }),
      };
    },
  } as unknown as ArtworkStorageServiceClient;

  return {
    objects,
    uploadCalls,
    removeCalls,
    getDbImage: () => dbImage,
    deps: {
      authorizationHeader: 'Bearer admin-jwt',
      userClient,
      serviceClient,
      requireAal2: true,
    },
  };
}

describe('Phase 4.7A — Image Processing Security, Fail-Closed Guards & Workflow Regression', () => {
  it('validates real JPEG, valid PNG, and valid WebP inputs while preserving EXIF orientation even when trailing XMP APP1 exists', async () => {
    const shivajiJpg = await loadRealArtworkFile('shivaji-maharaj.jpg');
    const mockEncoder: PixelResizeWebpEncoder = async ({ targetWidth, targetHeight }) =>
      createValidWebp(targetWidth, targetHeight, false);

    const processor = createImageProcessor(mockEncoder);

    // 1. Valid real JPEG
    const jpgOut = await processor.processArtworkUpload({
      originalBytes: shivajiJpg,
      declaredMime: 'image/jpeg',
      originalFilename: 'shivaji-maharaj.jpg',
    });
    expect(jpgOut.original.bytes).toBe(shivajiJpg);
    expect(jpgOut.display.width).toBe(709);
    expect(jpgOut.thumbnail.height).toBe(720);

    // 2. Valid PNG
    const pngBytes = createValidPng(2400, 1600, true);
    const pngOut = await processor.processArtworkUpload({
      originalBytes: pngBytes,
      declaredMime: 'image/png',
      originalFilename: 'work.png',
    });
    expect(pngOut.display).toMatchObject({ width: 1800, height: 1200, mimeType: 'image/webp' });
    expect(pngOut.thumbnail).toMatchObject({ width: 720, height: 480, mimeType: 'image/webp' });

    // 3. Valid WebP
    const webpBytes = createValidWebp(3000, 1500, true);
    const webpOut = await processor.processArtworkUpload({
      originalBytes: webpBytes,
      declaredMime: 'image/webp',
      originalFilename: 'work.webp',
    });
    expect(webpOut.display).toMatchObject({ width: 1800, height: 900, mimeType: 'image/webp' });
    expect(webpOut.thumbnail).toMatchObject({ width: 720, height: 360, mimeType: 'image/webp' });

    // 4. EXIF Orientation 6 followed by trailing XMP APP1 must still swap dimensions to portrait (900x1600)
    const rotatedJpg = createJpegWithExifAndXmp(1600, 900, 6, { trailingXmpApp1: true });
    const orientedHeader = inspectAndValidateImageBinary(rotatedJpg, {
      maxBytes: MAX_ORIGINAL_OBJECT_BYTES,
      declaredMime: 'image/jpeg',
    });
    expect(orientedHeader.orientation).toBe(6);
    expect(orientedHeader.naturalWidth).toBe(900);
    expect(orientedHeader.naturalHeight).toBe(1600);

    const rotatedOut = await processor.processArtworkUpload({
      originalBytes: rotatedJpg,
      declaredMime: 'image/jpeg',
    });
    expect(rotatedOut.display).toMatchObject({ width: 900, height: 1600 });
    expect(rotatedOut.thumbnail).toMatchObject({ width: 405, height: 720 });
  });

  it('rejects invalid magic bytes, spoofed MIME/extensions, truncated containers, decoder corruption, oversized files, dimensions > 12000px, and > 100MP bombs', () => {
    // 1. Invalid magic bytes (PE/MZ, random binary, SVG)
    expect(() =>
      inspectAndValidateImageBinary(new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff]))
    ).toThrowError(expect.objectContaining({ code: 'FORBIDDEN_EXECUTABLE', status: 415 }));

    expect(() =>
      inspectAndValidateImageBinary(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), {
        declaredMime: 'image/webp',
      })
    ).toThrowError(expect.objectContaining({ code: 'FORBIDDEN_ACTIVE_CONTENT', status: 415 }));

    expect(() =>
      inspectAndValidateImageBinary(new Uint8Array(32).fill(0x11))
    ).toThrowError(expect.objectContaining({ code: 'UNSUPPORTED_IMAGE_SIGNATURE', status: 415 }));

    // 2. Spoofed MIME & extension mismatch
    const validPng = createValidPng(800, 600);
    expect(() =>
      inspectAndValidateImageBinary(validPng, { declaredMime: 'image/jpeg' })
    ).toThrowError(expect.objectContaining({ code: 'MIME_SPOOFING_DETECTED', status: 415 }));

    expect(() =>
      inspectAndValidateImageBinary(validPng, { originalFilename: 'fake.jpg' })
    ).toThrowError(expect.objectContaining({ code: 'EXTENSION_MISMATCH', status: 415 }));

    // 3. Truncated containers & corrupt JPEG without SOF
    expect(() =>
      inspectAndValidateImageBinary(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]))
    ).toThrowError(expect.objectContaining({ code: 'CORRUPT_IMAGE', status: 400 }));

    expect(() =>
      inspectAndValidateImageBinary(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0, 0]))
    ).toThrowError(expect.objectContaining({ code: 'CORRUPT_IMAGE', status: 400 }));

    expect(() =>
      inspectAndValidateImageBinary(createJpegWithExifAndXmp(800, 600, 1, { omitSof: true }))
    ).toThrowError(expect.objectContaining({ code: 'CORRUPT_IMAGE', status: 400 }));

    // 4. Oversized file (> 15 MiB)
    const oversized = new Uint8Array(MAX_ORIGINAL_OBJECT_BYTES + 1);
    oversized[0] = 0xff;
    oversized[1] = 0xd8;
    oversized[2] = 0xff;
    expect(() =>
      inspectAndValidateImageBinary(oversized, { maxBytes: MAX_ORIGINAL_OBJECT_BYTES })
    ).toThrowError(expect.objectContaining({ code: 'FILE_TOO_LARGE', status: 413 }));

    // 5. Excessive single dimension (> 12000px) & decompression bomb pixel budget (> 100 MP)
    expect(() =>
      inspectAndValidateImageBinary(createValidPng(12001, 100))
    ).toThrowError(expect.objectContaining({ code: 'DIMENSIONS_EXCEEDED', status: 400 }));

    expect(() =>
      inspectAndValidateImageBinary(createValidPng(11000, 11000)) // 121 MP (> 100 MP)
    ).toThrowError(expect.objectContaining({ code: 'PIXEL_BUDGET_EXCEEDED', status: 400 }));
  });

  it('strips metadata from JPEG, PNG, and WebP (clearing VP8X EXIF/XMP flags cleanly) and rejects truncated WebP chunks', () => {
    const dirtyJpg = createJpegWithExifAndXmp(1200, 800, 6, { trailingXmpApp1: true });
    const cleanJpg = stripImageMetadata(dirtyJpg, 'image/jpeg');
    expect(cleanJpg.byteLength).toBeLessThan(dirtyJpg.byteLength);
    expect(new TextDecoder().decode(cleanJpg)).not.toContain('Artist Camera Private Note');
    expect(inspectAndValidateImageBinary(cleanJpg).orientation).toBe(1);

    const dirtyPng = createValidPng(1200, 800, true);
    const cleanPng = stripImageMetadata(dirtyPng, 'image/png');
    expect(new TextDecoder().decode(cleanPng)).not.toContain('Private');
    expect(inspectAndValidateImageBinary(cleanPng)).toMatchObject({ naturalWidth: 1200, naturalHeight: 800 });

    const dirtyWebp = createValidWebp(1200, 800, true);
    const cleanWebp = stripImageMetadata(dirtyWebp, 'image/webp');
    expect(cleanWebp.byteLength).toBeLessThan(dirtyWebp.byteLength);
    // VP8X flags byte (offset 20) has EXIF (0x08) and XMP (0x04) bits cleared
    expect(cleanWebp[20] & (0x08 | 0x04)).toBe(0);
    expect(inspectAndValidateImageBinary(cleanWebp)).toMatchObject({ naturalWidth: 1200, naturalHeight: 800 });

    // Truncated WebP chunk fails closed rather than returning corrupted container silently
    const truncWebp = createValidWebp(800, 600, false);
    const shortened = truncWebp.slice(0, truncWebp.length - 4);
    expect(() => stripImageMetadata(shortened, 'image/webp')).toThrowError(
      expect.objectContaining({ code: 'CORRUPT_IMAGE', status: 400 })
    );
  });

  it('keeps 501 IMAGE_ENCODER_UNAVAILABLE by default and enforces aspect ratio, non-upscaling, size limits, and fail-closed encoder error guards', async () => {
    const sourcePng = createValidPng(2000, 1000);

    // Default runtime without encoder and without preEncodedDerivatives fails closed with 501
    await expect(
      createImageProcessor().processArtworkUpload({ originalBytes: sourcePng, declaredMime: 'image/png' })
    ).rejects.toMatchObject({ code: 'IMAGE_ENCODER_UNAVAILABLE', status: 501 });

    // Distorted aspect ratio from encoder (1800x1800 vs 2000x1000) is rejected
    await expect(
      createImageProcessor(async ({ targetWidth }) => createValidWebp(targetWidth, targetWidth)).processArtworkUpload({
        originalBytes: sourcePng,
        declaredMime: 'image/png',
      })
    ).rejects.toMatchObject({ code: 'ASPECT_RATIO_MISMATCH', status: 400 });

    // Upscaling small original (600x400 -> 1200x800) rejected on Path 1
    await expect(
      createImageProcessor(async () => createValidWebp(1200, 800)).processArtworkUpload({
        originalBytes: createValidPng(600, 400),
        declaredMime: 'image/png',
      })
    ).rejects.toMatchObject({ code: 'DISPLAY_DIMENSION_INVALID', status: 400 });

    // Thumbnail > 300 KB rejected cleanly
    await expect(
      createImageProcessor(async ({ targetWidth, targetHeight }) =>
        createValidWebp(
          targetWidth,
          targetHeight,
          false,
          targetWidth <= 720 ? MAX_THUMB_BYTES + 128 : 64
        )
      ).processArtworkUpload({
        originalBytes: sourcePng,
        declaredMime: 'image/png',
      })
    ).rejects.toMatchObject({ code: 'FILE_TOO_LARGE', status: 413 });

    // Display > 2 MB rejected cleanly
    await expect(
      createImageProcessor(async ({ targetWidth, targetHeight }) =>
        createValidWebp(
          targetWidth,
          targetHeight,
          false,
          targetWidth > 720 ? MAX_DISPLAY_BYTES + 128 : 64
        )
      ).processArtworkUpload({
        originalBytes: sourcePng,
        declaredMime: 'image/png',
      })
    ).rejects.toMatchObject({ code: 'FILE_TOO_LARGE', status: 413 });

    // Unexpected raw encoder error fails closed without leaking internal secrets
    await expect(
      createImageProcessor(async () => {
        throw new Error('WASM panic postgres://secret');
      }).processArtworkUpload({
        originalBytes: sourcePng,
        declaredMime: 'image/png',
      })
    ).rejects.toMatchObject({ code: 'IMAGE_ENCODER_FAILED', status: 500 });

    // Empty output buffer rejected
    await expect(
      createImageProcessor(async () => new Uint8Array(0)).processArtworkUpload({
        originalBytes: sourcePng,
        declaredMime: 'image/png',
      })
    ).rejects.toMatchObject({ code: 'ENCODER_INVALID_OUTPUT', status: 500 });

    expect(computeTargetDimensions(800, 400, 1800)).toEqual({ width: 800, height: 400 });
  });

  it('rolls back partial Storage uploads, cleans up after DB failure, preserves previous replacement assets, and handles cleanup retries cleanly', async () => {
    const sourcePng = createValidPng(2400, 1600, true);
    const displayWebp = createValidWebp(1800, 1200, false);
    const thumbWebp = createValidWebp(720, 480, false);

    // 1. Original uploads cleanly, then derivative upload fails -> rolls back original from artwork-originals!
    const derivFailHarness = createStorageHarness({ failUploadPathsMatching: 'artwork-public:artworks/' });
    await expect(
      uploadArtworkMediaWorkflow(
        { ...derivFailHarness.deps, imageProcessor: createImageProcessor(), uuidGenerator: () => IMAGE_ID },
        {
          artworkId: ARTWORK_ID,
          originalBytes: sourcePng,
          declaredMime: 'image/png',
          preEncodedDerivatives: { displayBytes: displayWebp, thumbnailBytes: thumbWebp },
        }
      )
    ).rejects.toMatchObject({ code: 'STORAGE_UPLOAD_FAILED', status: 502 });
    expect(derivFailHarness.objects.size).toBe(0);

    // 2. DB insert failure cleans up all 3 uploaded objects (original + display + thumbnail)
    const dbInsertFailHarness = createStorageHarness({ failDbInsert: true });
    await expect(
      uploadArtworkMediaWorkflow(
        { ...dbInsertFailHarness.deps, imageProcessor: createImageProcessor(), uuidGenerator: () => IMAGE_ID },
        {
          artworkId: ARTWORK_ID,
          originalBytes: sourcePng,
          declaredMime: 'image/png',
          preEncodedDerivatives: { displayBytes: displayWebp, thumbnailBytes: thumbWebp },
        }
      )
    ).rejects.toMatchObject({ code: 'DB_PERSISTENCE_FAILED', status: 500 });
    expect(dbInsertFailHarness.objects.size).toBe(0);

    // 3. Replacement upload failure on DB update preserves prior DB record and all 3 prior objects
    const priorRecord: DbArtworkImageRecord = {
      id: IMAGE_ID,
      artwork_id: ARTWORK_ID,
      original_path: `originals/${ARTWORK_ID}/${IMAGE_ID}.png`,
      display_path: `artworks/${ARTWORK_ID}/${IMAGE_ID}/display.webp`,
      thumbnail_path: `artworks/${ARTWORK_ID}/${IMAGE_ID}/thumb.webp`,
      alt_text: 'Original',
      natural_width: 2400,
      natural_height: 1600,
      sort_order: 0,
    };
    const nextUuid = '44444444-4444-4444-8444-444444444444';
    const replaceFailHarness = createStorageHarness({ existingImage: priorRecord, failDbUpdate: true });
    await expect(
      replaceArtworkMediaWorkflow(
        { ...replaceFailHarness.deps, imageProcessor: createImageProcessor(), uuidGenerator: () => nextUuid },
        {
          imageId: IMAGE_ID,
          originalBytes: sourcePng,
          declaredMime: 'image/png',
          expectedVersion: 1,
          expectedDisplayPath: priorRecord.display_path!,
          preEncodedDerivatives: { displayBytes: displayWebp, thumbnailBytes: thumbWebp },
        }
      )
    ).rejects.toMatchObject({ code: 'DB_UPDATE_FAILED', status: 500 });
    expect(replaceFailHarness.getDbImage()).toEqual(priorRecord);
    expect(replaceFailHarness.objects.has(`${ORIGINALS_ARTWORK_BUCKET}:${priorRecord.original_path}`)).toBe(true);
    expect(replaceFailHarness.objects.has(`${PUBLIC_ARTWORK_BUCKET}:${priorRecord.display_path}`)).toBe(true);
    expect(replaceFailHarness.objects.has(`${PUBLIC_ARTWORK_BUCKET}:${priorRecord.thumbnail_path}`)).toBe(true);
    expect(replaceFailHarness.objects.has(`${PUBLIC_ARTWORK_BUCKET}:artworks/${ARTWORK_ID}/${nextUuid}/display.webp`)).toBe(false);

    // 4. Successful replacement where old-object cleanup fails surfaces cleanupWarnings without undoing replacement
    const cleanupWarnHarness = createStorageHarness({
      existingImage: priorRecord,
      failRemoveMatching: IMAGE_ID,
    });
    const replaced = await replaceArtworkMediaWorkflow(
      { ...cleanupWarnHarness.deps, imageProcessor: createImageProcessor(), uuidGenerator: () => nextUuid },
      {
        imageId: IMAGE_ID,
        originalBytes: sourcePng,
        declaredMime: 'image/png',
        expectedVersion: 1,
        expectedDisplayPath: priorRecord.display_path!,
        preEncodedDerivatives: { displayBytes: displayWebp, thumbnailBytes: thumbWebp },
      }
    );
    expect(replaced.image.display_path).toBe(`artworks/${ARTWORK_ID}/${nextUuid}/display.webp`);
    expect(replaced.cleanupWarnings.length).toBeGreaterThan(0);
  });

  it('preserves editorial WebP upload validation and client single-WebP encoding contracts', async () => {
    const harness = createStorageHarness();
    const dirtyEditorialWebp = createValidWebp(1400, 900, true);

    const editorialRes = await uploadEditorialMediaWorkflow(
      { ...harness.deps, uuidGenerator: () => IMAGE_ID },
      {
        scope: 'journal',
        entryId: ENTRY_ID,
        imageBytes: dirtyEditorialWebp,
        declaredMime: 'image/webp',
        originalFilename: 'cover.webp',
      }
    );
    expect(editorialRes.publicPath).toBe(`journal/${ENTRY_ID}/${IMAGE_ID}/display.webp`);
    const savedBytes = harness.objects.get(`${PUBLIC_ARTWORK_BUCKET}:${editorialRes.publicPath}`)!.bytes;
    expect(savedBytes.byteLength).toBeLessThan(dirtyEditorialWebp.byteLength);

    // Rejects non-WebP editorial uploads (JPEG disguised or declared)
    await expect(
      uploadEditorialMediaWorkflow(
        { ...harness.deps, uuidGenerator: () => IMAGE_ID },
        {
          scope: 'studio',
          imageBytes: createValidPng(800, 800),
          declaredMime: 'image/png',
          originalFilename: 'portrait.png',
        }
      )
    ).rejects.toMatchObject({ code: 'WEBP_DERIVATIVE_REQUIRED', status: 415 });

    // Client encodeImageFileToSingleWebp regression check with mocked Canvas
    const origFR = globalThis.FileReader;
    const origImg = globalThis.Image;
    class MockFR {
      result: string | null = null;
      onload: (() => void) | null = null;
      readAsDataURL() {
        this.result = 'data:image/png;base64,AAAA';
        queueMicrotask(() => this.onload?.());
      }
    }
    class MockImg {
      naturalWidth = 2800;
      naturalHeight = 1400;
      width = 2800;
      height = 1400;
      onload: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.FileReader = MockFR as unknown as typeof FileReader;
    globalThis.Image = MockImg as unknown as typeof Image;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
      drawImage: vi.fn(),
    })) as unknown as HTMLCanvasElement['getContext']);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
      cb(new Blob([new Uint8Array(createValidWebp(1400, 700)).slice()], { type: 'image/webp' }));
    });
    try {
      const pngFile = new File([new Uint8Array(createValidPng(2800, 1400)).slice()], 'cover.png', {
        type: 'image/png',
      });
      const encoded = await encodeImageFileToSingleWebp(pngFile, 1400);
      expect(encoded.webpBlob.type).toBe('image/webp');
      expect(encoded.naturalWidth).toBe(2800);
      expect(encoded.naturalHeight).toBe(1400);
    } finally {
      globalThis.FileReader = origFR;
      globalThis.Image = origImg;
      vi.restoreAllMocks();
    }
  });
});
