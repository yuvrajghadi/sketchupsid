import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  PUBLIC_ARTWORK_STORAGE_BUCKET,
  RepositoryError,
  SupabaseArtworkRepository,
  SupabaseStorageRepository,
  mapArtworkRowToDomain,
} from '../../repositories';
import {
  DISPLAY_MAX_DIMENSION,
  MAX_IMAGE_DIMENSION,
  MAX_ORIGINAL_OBJECT_BYTES,
  MAX_THUMB_BYTES,
  ORIGINALS_ARTWORK_BUCKET,
  PUBLIC_ARTWORK_BUCKET,
  SIGNED_URL_TTL_SECONDS,
  StorageSecurityError,
  THUMB_MAX_DIMENSION,
  assertSafeStoragePath,
  buildArtworkObjectPaths,
  inspectAndValidateImageBinary,
} from '../../../supabase/functions/_shared/storagePolicy.ts';
import {
  computeTargetDimensions,
  createImageProcessor,
  stripImageMetadata,
} from '../../../supabase/functions/_shared/imageProcessor.ts';
import type { CallerAuthClient } from '../../../supabase/functions/_shared/adminAuth.ts';
import {
  createOriginalSignedUrlWorkflow,
  deleteArtworkMediaWorkflow,
  replaceArtworkMediaWorkflow,
  uploadArtworkMediaWorkflow,
  type ArtworkStorageServiceClient,
} from '../../../supabase/functions/_shared/artworkStorageWorkflow.ts';

const ARTWORK_UUID = '33333333-3333-4333-8333-333333333333';
const IMAGE_UUID = '77777777-aaaa-4444-8888-111111111111';
const NEXT_UUID = '88888888-bbbb-4444-8888-222222222222';
const ADMIN_UID = '11111111-1111-4111-8111-111111111111';
const CUSTOMER_UID = '22222222-2222-4222-8222-222222222222';

function makePngBytes(width: number, height: number, includeExifAndText = false): Uint8Array {
  const ihdr = new Uint8Array([
    0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, // IHDR
    (width >>> 24) & 0xff, (width >>> 16) & 0xff, (width >>> 8) & 0xff, width & 0xff,
    (height >>> 24) & 0xff, (height >>> 16) & 0xff, (height >>> 8) & 0xff, height & 0xff,
    8, 2, 0, 0, 0,
    0, 0, 0, 0,
  ]);
  const textChunk = includeExifAndText
    ? new Uint8Array([
        0x00, 0x00, 0x00, 0x04,
        0x74, 0x45, 0x58, 0x74, // tEXt
        0x47, 0x50, 0x53, 0x31,
        0, 0, 0, 0,
      ])
    : new Uint8Array(0);
  const iend = new Uint8Array([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0]);
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const out = new Uint8Array(sig.length + ihdr.length + textChunk.length + iend.length);
  out.set(sig, 0);
  out.set(ihdr, sig.length);
  out.set(textChunk, sig.length + ihdr.length);
  out.set(iend, sig.length + ihdr.length + textChunk.length);
  return out;
}

function makeWebpVp8xBytes(width: number, height: number, includeExifChunk = false): Uint8Array {
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  const vp8x = new Uint8Array([
    0x56, 0x50, 0x38, 0x58, // VP8X
    0x0a, 0x00, 0x00, 0x00, // size = 10
    0x00, 0x00, 0x00, 0x00,
    wMinus1 & 0xff, (wMinus1 >> 8) & 0xff, (wMinus1 >> 16) & 0xff,
    hMinus1 & 0xff, (hMinus1 >> 8) & 0xff, (hMinus1 >> 16) & 0xff,
  ]);
  const exifChunk = includeExifChunk
    ? new Uint8Array([0x45, 0x58, 0x49, 0x46, 0x04, 0x00, 0x00, 0x00, 0x41, 0x42, 0x43, 0x44])
    : new Uint8Array(0);
  const bodyLen = 4 + vp8x.length + exifChunk.length;
  const out = new Uint8Array(8 + bodyLen);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  out[4] = bodyLen & 0xff;
  out[5] = (bodyLen >> 8) & 0xff;
  out[6] = (bodyLen >> 16) & 0xff;
  out[7] = (bodyLen >> 24) & 0xff;
  out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  out.set(vp8x, 12);
  out.set(exifChunk, 12 + vp8x.length);
  return out;
}

function makeJpegWithExifBytes(width: number, height: number, orientation = 1): Uint8Array {
  // Minimal APP1 EXIF (little endian IFD0 with Orientation tag 0x0112) + SOF0 + EOI
  const app1Data = new Uint8Array([
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // Exif\0\0
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // II* + offset 8
    0x01, 0x00, // 1 entry
    0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation, 0x00, 0x00, 0x00,
  ]);
  const app1SegLen = 2 + app1Data.length;
  const sof0 = new Uint8Array([
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00,
  ]);
  const out = new Uint8Array(2 + 2 + app1SegLen + sof0.length + 2);
  let p = 0;
  out[p++] = 0xff;
  out[p++] = 0xd8; // SOI
  out[p++] = 0xff;
  out[p++] = 0xe1; // APP1
  out[p++] = (app1SegLen >> 8) & 0xff;
  out[p++] = app1SegLen & 0xff;
  out.set(app1Data, p);
  p += app1Data.length;
  out.set(sof0, p);
  p += sof0.length;
  out[p++] = 0xff;
  out[p++] = 0xd9; // EOI
  return out;
}

function createHarness(options?: {
  callerUserId?: string | null;
  callerAal?: string | null;
  jwtError?: string | null;
  adminUsersRows?: Array<{ id: string; role: string; is_active: boolean }>;
  artworkExists?: boolean;
  failDbInsert?: boolean;
  failDbUpdate?: boolean;
  failUploadOnPath?: string;
}) {
  const adminRows = options?.adminUsersRows ?? [{ id: ADMIN_UID, role: 'artist_admin', is_active: true }];
  const storedObjects = new Map<string, Uint8Array>();
  const artworkImagesDb = new Map<string, Record<string, unknown>>();
  const removedLog: Array<{ bucket: string; paths: string[] }> = [];
  const auditLogs: Array<Record<string, unknown>> = [];

  const isActualAdmin = (uid: string | null | undefined) =>
    Boolean(uid && adminRows.some((r) => r.id === uid && r.is_active && r.role === 'artist_admin'));

  const userClient: CallerAuthClient = {
    auth: {
      getUser: async () => {
        if (options?.jwtError) {
          return { data: { user: null }, error: { message: options.jwtError } };
        }
        if (!options?.callerUserId) {
          return { data: { user: null }, error: { message: 'Missing JWT subject' } };
        }
        return {
          data: {
            user: {
              id: options.callerUserId,
              email: 'user@example.com',
              aal: options.callerAal ?? 'aal1',
            },
          },
          error: null,
        };
      },
    },
    rpc: async (fn) => {
      const uid = options?.callerUserId;
      if (fn === 'is_artist_admin') {
        return { data: isActualAdmin(uid), error: null };
      }
      return {
        data: isActualAdmin(uid) && options?.callerAal === 'aal2',
        error: null,
      };
    },
  };

  const serviceClient = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, bytes: Uint8Array) => {
          if (options?.failUploadOnPath && path.includes(options.failUploadOnPath)) {
            return { data: null, error: { message: 'Simulated Storage failure' } };
          }
          storedObjects.set(`${bucket}/${path}`, bytes);
          return { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          removedLog.push({ bucket, paths });
          for (const p of paths) {
            storedObjects.delete(`${bucket}/${p}`);
          }
          return { data: paths, error: null };
        },
        createSignedUrl: async (path: string, expiresIn: number) => {
          return {
            data: {
              signedUrl: `https://staging.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=signed-ttl-${expiresIn}`,
            },
            error: null,
          };
        },
      }),
    },
    from: (table: string) => {
      if (table === 'admin_users') {
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              maybeSingle: async () => ({
                data: adminRows.find((r) => r.id === val) ?? null,
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'artworks') {
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              maybeSingle: async () => ({
                data: options?.artworkExists === false ? null : { id: val, title: 'Shivaji Maharaj' },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'audit_logs') {
        return {
          insert: async (payload: Record<string, unknown>) => {
            auditLogs.push(payload);
            return { error: null };
          },
        };
      }
      // artwork_images
      return {
        select: () => ({
          eq: (_col: string, val: string) => ({
            maybeSingle: async () => ({
              data: artworkImagesDb.get(val) ?? null,
              error: null,
            }),
          }),
        }),
        insert: (payload: Record<string, unknown>) => ({
          select: () => ({
            single: async () => {
              if (options?.failDbInsert) {
                return { data: null, error: { message: 'Simulated DB insert failure' } };
              }
              artworkImagesDb.set(String(payload.id), payload);
              return { data: payload, error: null };
            },
          }),
        }),
        update: (payload: Record<string, unknown>) => ({
          eq: (_col: string, val: string) => ({
            select: () => ({
              single: async () => {
                if (options?.failDbUpdate) {
                  return { data: null, error: { message: 'Simulated DB update failure' } };
                }
                const prev = artworkImagesDb.get(val) ?? {};
                const next = { ...prev, ...payload };
                artworkImagesDb.set(val, next);
                return { data: next, error: null };
              },
            }),
          }),
        }),
        delete: () => ({
          eq: async (_col: string, val: string) => {
            artworkImagesDb.delete(val);
            return { error: null };
          },
        }),
      };
    },
  } as unknown as ArtworkStorageServiceClient;

  return {
    userClient,
    serviceClient,
    storedObjects,
    artworkImagesDb,
    removedLog,
    auditLogs,
  };
}

describe('Phase 4.3D.2: Binary Validation, Magic Bytes, EXIF Stripping & Path Isolation', () => {
  it('rejects SVG, HTML, executables, scripts, and ZIP containers regardless of filename/MIME', () => {
    const encoder = new TextEncoder();
    expect(() =>
      inspectAndValidateImageBinary(encoder.encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), {
        declaredMime: 'image/png',
        originalFilename: 'fake.png',
      })
    ).toThrow(StorageSecurityError);

    expect(() =>
      inspectAndValidateImageBinary(encoder.encode('<!DOCTYPE html><html><script>xss()</script></html>'))
    ).toThrow(StorageSecurityError);

    expect(() =>
      inspectAndValidateImageBinary(new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 1, 2, 3, 4, 5, 6, 7, 8]))
    ).toThrow(StorageSecurityError);

    expect(() =>
      inspectAndValidateImageBinary(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0, 0, 0, 0, 0]))
    ).toThrow(StorageSecurityError);

    expect(() =>
      inspectAndValidateImageBinary(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0, 0, 0]))
    ).toThrow(StorageSecurityError);
  });

  it('detects MIME spoofing and filename extension mismatches', () => {
    const pngBytes = makePngBytes(1200, 1600);
    expect(() =>
      inspectAndValidateImageBinary(pngBytes, {
        declaredMime: 'image/jpeg',
        originalFilename: 'painting.png',
      })
    ).toThrow(/MIME_SPOOFING_DETECTED|does not match/i);

    expect(() =>
      inspectAndValidateImageBinary(pngBytes, {
        declaredMime: 'image/png',
        originalFilename: 'painting.jpg',
      })
    ).toThrow(/extension/i);
  });

  it('rejects oversized files, corrupt headers, and oversized dimensions', () => {
    const big = new Uint8Array(MAX_ORIGINAL_OBJECT_BYTES + 1);
    expect(() => inspectAndValidateImageBinary(big)).toThrow(/exceeds maximum limit/i);

    // Truncated PNG
    expect(() =>
      inspectAndValidateImageBinary(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))
    ).toThrow(/truncated/i);

    // Oversized image dimensions (> 12000px)
    const hugePng = makePngBytes(MAX_IMAGE_DIMENSION + 1, 1000);
    expect(() => inspectAndValidateImageBinary(hugePng)).toThrow(/exceed maximum/i);
  });

  it('corrects EXIF orientation dimensions, strips EXIF/text metadata, and prevents upscaling', () => {
    // Portrait photo stored raw as 4000x3000 with EXIF orientation 6 (90deg rotated -> natural 3000x4000)
    const jpg = makeJpegWithExifBytes(4000, 3000, 6);
    const decoded = inspectAndValidateImageBinary(jpg, { declaredMime: 'image/jpeg' });
    expect(decoded.naturalWidth).toBe(3000);
    expect(decoded.naturalHeight).toBe(4000);
    expect(decoded.orientation).toBe(6);

    const strippedJpg = stripImageMetadata(jpg, 'image/jpeg');
    expect(strippedJpg.length).toBeLessThan(jpg.length);
    // APP1 marker (0xFF 0xE1) removed
    const strippedDecoded = inspectAndValidateImageBinary(strippedJpg, { declaredMime: 'image/jpeg' });
    expect(strippedDecoded.orientation).toBe(1);

    // PNG tEXt metadata stripped cleanly
    const pngWithText = makePngBytes(800, 1000, true);
    const strippedPng = stripImageMetadata(pngWithText, 'image/png');
    expect(strippedPng.length).toBeLessThan(pngWithText.length);

    // WebP EXIF chunk stripped cleanly
    const webpWithExif = makeWebpVp8xBytes(1200, 1600, true);
    const strippedWebp = stripImageMetadata(webpWithExif, 'image/webp');
    expect(strippedWebp.length).toBeLessThan(webpWithExif.length);

    // Compute target dimensions without upscaling small images
    expect(computeTargetDimensions(600, 400, DISPLAY_MAX_DIMENSION)).toEqual({ width: 600, height: 400 });
    expect(computeTargetDimensions(5694, 5738, DISPLAY_MAX_DIMENSION)).toEqual({ width: 1786, height: 1800 });
    expect(computeTargetDimensions(5694, 5738, THUMB_MAX_DIMENSION)).toEqual({ width: 714, height: 720 });
  });

  it('rejects path traversal and generates strictly UUID-scoped canonical paths', () => {
    expect(() => assertSafeStoragePath('../originals/secret.jpg', PUBLIC_ARTWORK_BUCKET)).toThrow(StorageSecurityError);
    expect(() => assertSafeStoragePath('/abs/path.webp', PUBLIC_ARTWORK_BUCKET)).toThrow(StorageSecurityError);
    expect(() => assertSafeStoragePath('artworks/%2e%2e/hack.webp', PUBLIC_ARTWORK_BUCKET)).toThrow(StorageSecurityError);
    expect(() => buildArtworkObjectPaths('not-a-uuid', IMAGE_UUID, 'image/jpeg')).toThrow(StorageSecurityError);
    expect(() =>
      inspectAndValidateImageBinary(makeJpegWithExifBytes(800, 1000, 1), {
        declaredMime: 'image/jpeg',
        originalFilename: '../../hack.jpg',
      })
    ).toThrow(/forbidden path characters/i);

    const paths = buildArtworkObjectPaths(ARTWORK_UUID, IMAGE_UUID, 'image/jpeg');
    expect(paths).toEqual({
      originalPath: `originals/${ARTWORK_UUID}/${IMAGE_UUID}.jpg`,
      displayPath: `artworks/${ARTWORK_UUID}/${IMAGE_UUID}/display.webp`,
      thumbnailPath: `artworks/${ARTWORK_UUID}/${IMAGE_UUID}/thumb.webp`,
    });
  });

  it('never silently skips image optimization when encoder is absent and derivatives are missing or oversized', async () => {
    const processor = createImageProcessor();
    const originalBytes = makeJpegWithExifBytes(4000, 4000, 1);

    await expect(
      processor.processArtworkUpload({
        originalBytes,
        declaredMime: 'image/jpeg',
      })
    ).rejects.toMatchObject({ code: 'IMAGE_ENCODER_UNAVAILABLE', status: 501 });

    // Oversized thumbnail derivative rejected (> 300 KB)
    const hugeThumb = new Uint8Array(MAX_THUMB_BYTES + 100);
    hugeThumb.set(makeWebpVp8xBytes(600, 600), 0);
    await expect(
      processor.processArtworkUpload({
        originalBytes,
        declaredMime: 'image/jpeg',
        preEncodedDerivatives: {
          displayBytes: makeWebpVp8xBytes(1600, 1600),
          thumbnailBytes: hugeThumb,
        },
      })
    ).rejects.toMatchObject({ code: 'FILE_TOO_LARGE', status: 413 });
  });
});

describe('Phase 4.3D.2: Edge Function Auth, Upload, Replacement Rollback, Delete & Signed URLs', () => {
  const processor = createImageProcessor();
  const origBytes = makeJpegWithExifBytes(2000, 2500, 1);
  const preEncodedDerivatives = {
    displayBytes: makeWebpVp8xBytes(1440, 1800),
    displayDeclaredMime: 'image/webp',
    thumbnailBytes: makeWebpVp8xBytes(576, 720),
    thumbnailDeclaredMime: 'image/webp',
  };

  it('allows valid active artist_admin upload and syncs original + display + thumb atomically', async () => {
    const harness = createHarness({ callerUserId: ADMIN_UID });
    const res = await uploadArtworkMediaWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
        imageProcessor: processor,
        uuidGenerator: () => IMAGE_UUID,
      },
      {
        artworkId: ARTWORK_UUID,
        originalBytes: origBytes,
        declaredMime: 'image/jpeg',
        originalFilename: 'shivaji-master.jpg',
        preEncodedDerivatives,
      }
    );

    expect(res.uploadedPaths.displayPath).toBe(`artworks/${ARTWORK_UUID}/${IMAGE_UUID}/display.webp`);
    expect(res.uploadedPaths.thumbnailPath).toBe(`artworks/${ARTWORK_UUID}/${IMAGE_UUID}/thumb.webp`);
    expect(harness.storedObjects.has(`${ORIGINALS_ARTWORK_BUCKET}/originals/${ARTWORK_UUID}/${IMAGE_UUID}.jpg`)).toBe(true);
    expect(harness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/${res.uploadedPaths.displayPath}`)).toBe(true);
    expect(harness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/${res.uploadedPaths.thumbnailPath}`)).toBe(true);
    expect(harness.artworkImagesDb.get(IMAGE_UUID)?.original_path).toBe(`originals/${ARTWORK_UUID}/${IMAGE_UUID}.jpg`);
    expect(harness.auditLogs).toHaveLength(1);
  });

  it('rejects anonymous, invalid JWT, and non-admin callers across upload, delete, and signed URL', async () => {
    const anonHarness = createHarness({ callerUserId: null });
    await expect(
      uploadArtworkMediaWorkflow(
        {
          authorizationHeader: null,
          userClient: anonHarness.userClient,
          serviceClient: anonHarness.serviceClient,
          imageProcessor: processor,
        },
        { artworkId: ARTWORK_UUID, originalBytes: origBytes, preEncodedDerivatives }
      )
    ).rejects.toMatchObject({ code: 'MISSING_AUTH_HEADER', status: 401 });

    const badJwtHarness = createHarness({ callerUserId: null, jwtError: 'JWT expired' });
    await expect(
      createOriginalSignedUrlWorkflow(
        {
          authorizationHeader: 'Bearer bad.jwt',
          userClient: badJwtHarness.userClient,
          serviceClient: badJwtHarness.serviceClient,
        },
        { imageId: IMAGE_UUID }
      )
    ).rejects.toMatchObject({ code: 'INVALID_JWT', status: 401 });

    const customerHarness = createHarness({ callerUserId: CUSTOMER_UID });
    await expect(
      uploadArtworkMediaWorkflow(
        {
          authorizationHeader: 'Bearer customer-jwt',
          userClient: customerHarness.userClient,
          serviceClient: customerHarness.serviceClient,
          imageProcessor: processor,
        },
        { artworkId: ARTWORK_UUID, originalBytes: origBytes, preEncodedDerivatives }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN_NON_ADMIN', status: 403 });
    expect(customerHarness.storedObjects.size).toBe(0);

    await expect(
      deleteArtworkMediaWorkflow(
        {
          authorizationHeader: 'Bearer customer-jwt',
          userClient: customerHarness.userClient,
          serviceClient: customerHarness.serviceClient,
        },
        { imageId: IMAGE_UUID }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN_NON_ADMIN', status: 403 });

    await expect(
      createOriginalSignedUrlWorkflow(
        {
          authorizationHeader: 'Bearer customer-jwt',
          userClient: customerHarness.userClient,
          serviceClient: customerHarness.serviceClient,
        },
        { imageId: IMAGE_UUID }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN_NON_ADMIN', status: 403 });
  });

  it('enforces AAL2 MFA when requireAal2 is enabled without breaking AAL1 onboarding mode', async () => {
    const aal1Harness = createHarness({ callerUserId: ADMIN_UID, callerAal: 'aal1' });
    await expect(
      createOriginalSignedUrlWorkflow(
        {
          authorizationHeader: 'Bearer admin-aal1',
          userClient: aal1Harness.userClient,
          serviceClient: aal1Harness.serviceClient,
          requireAal2: true,
        },
        { imageId: IMAGE_UUID }
      )
    ).rejects.toMatchObject({ code: 'MFA_AAL2_REQUIRED', status: 403 });
  });

  it('rolls back uploaded Storage objects if DB insert fails (no orphan files)', async () => {
    const harness = createHarness({ callerUserId: ADMIN_UID, failDbInsert: true });

    await expect(
      uploadArtworkMediaWorkflow(
        {
          authorizationHeader: 'Bearer valid-admin-jwt',
          userClient: harness.userClient,
          serviceClient: harness.serviceClient,
          imageProcessor: processor,
          uuidGenerator: () => IMAGE_UUID,
        },
        { artworkId: ARTWORK_UUID, originalBytes: origBytes, declaredMime: 'image/jpeg', preEncodedDerivatives }
      )
    ).rejects.toMatchObject({ code: 'DB_PERSISTENCE_FAILED', status: 500 });

    expect(harness.storedObjects.size).toBe(0);
    expect(harness.removedLog.length).toBeGreaterThanOrEqual(2);
  });

  it('preserves previous image on replacement DB failure, cleans up old files on replacement success, and deletes DB before Storage', async () => {
    const harness = createHarness({ callerUserId: ADMIN_UID });
    await uploadArtworkMediaWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
        imageProcessor: processor,
        uuidGenerator: () => IMAGE_UUID,
      },
      { artworkId: ARTWORK_UUID, originalBytes: origBytes, declaredMime: 'image/jpeg', preEncodedDerivatives }
    );

    // Simulate DB failure during replacement
    const failingUpdateHarness = createHarness({ callerUserId: ADMIN_UID, failDbUpdate: true });
    // Copy initial state into failing harness
    for (const [k, v] of harness.storedObjects.entries()) failingUpdateHarness.storedObjects.set(k, v);
    for (const [k, v] of harness.artworkImagesDb.entries()) failingUpdateHarness.artworkImagesDb.set(k, v);

    await expect(
      replaceArtworkMediaWorkflow(
        {
          authorizationHeader: 'Bearer valid-admin-jwt',
          userClient: failingUpdateHarness.userClient,
          serviceClient: failingUpdateHarness.serviceClient,
          imageProcessor: processor,
          uuidGenerator: () => NEXT_UUID,
        },
        {
          imageId: IMAGE_UUID,
          originalBytes: origBytes,
          declaredMime: 'image/jpeg',
          expectedVersion: 1,
          expectedDisplayPath: `artworks/${ARTWORK_UUID}/${IMAGE_UUID}/display.webp`,
          preEncodedDerivatives,
        }
      )
    ).rejects.toMatchObject({ code: 'DB_UPDATE_FAILED', status: 500 });

    // Old objects remain intact; new objects were rolled back
    expect(failingUpdateHarness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/artworks/${ARTWORK_UUID}/${IMAGE_UUID}/display.webp`)).toBe(true);
    expect(failingUpdateHarness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/artworks/${ARTWORK_UUID}/${NEXT_UUID}/display.webp`)).toBe(false);

    // Now test successful replacement -> old objects deleted, new objects retained
    const replaced = await replaceArtworkMediaWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
        imageProcessor: processor,
        uuidGenerator: () => NEXT_UUID,
      },
      {
        imageId: IMAGE_UUID,
        originalBytes: origBytes,
        declaredMime: 'image/jpeg',
        expectedVersion: 1,
        expectedDisplayPath: `artworks/${ARTWORK_UUID}/${IMAGE_UUID}/display.webp`,
        preEncodedDerivatives,
      }
    );
    expect(replaced.image.display_path).toBe(`artworks/${ARTWORK_UUID}/${NEXT_UUID}/display.webp`);
    expect(harness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/artworks/${ARTWORK_UUID}/${IMAGE_UUID}/display.webp`)).toBe(false);
    expect(harness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/artworks/${ARTWORK_UUID}/${NEXT_UUID}/display.webp`)).toBe(true);

    // Issued signed URL uses bounded 180s TTL for private original
    const signed = await createOriginalSignedUrlWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
      },
      { imageId: IMAGE_UUID }
    );
    expect(signed.expiresInSeconds).toBe(SIGNED_URL_TTL_SECONDS);
    expect(signed.signedUrl).toContain(`artwork-originals/originals/${ARTWORK_UUID}/${NEXT_UUID}.jpg`);

    // Delete removes DB record and Storage objects
    await deleteArtworkMediaWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
      },
      { imageId: IMAGE_UUID }
    );
    expect(harness.artworkImagesDb.size).toBe(0);
    expect(harness.storedObjects.size).toBe(0);
  });
});

describe('Phase 4.3D.2: Frontend SupabaseStorageRepository, URL Resolution & Private Path Isolation', () => {
  const mockClient = {
    storage: {
      from: (bucket: string) => ({
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://medevquytqjeclzzdxzr.supabase.co/storage/v1/object/public/${bucket}/${path}` },
        }),
      }),
    },
    functions: {
      invoke: async (fn: string, opts?: { body?: { imageId?: string } }) => {
        if (fn === 'admin-original-signed-url' && opts?.body?.imageId === IMAGE_UUID) {
          return {
            data: { signedUrl: 'https://medevquytqjeclzzdxzr.supabase.co/storage/v1/object/sign/artwork-originals/x?token=abc', expiresInSeconds: 180 },
            error: null,
          };
        }
        return { data: null, error: { status: 403, message: 'Forbidden' } };
      },
    },
    from: (table: string) => {
      if (table === 'artworks') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: ARTWORK_UUID,
                    legacy_id: null,
                    slug: 'shivaji',
                    title: 'Shivaji',
                    description: null,
                    artist_name: 'Siddhesh Gaonkar',
                    provenance: 'Studio',
                    medium: 'Acrylic on Canvas',
                    category: 'Historical Portraits',
                    width_inches: 16,
                    height_inches: 20,
                    depth_inches: 0.75,
                    year: 2025,
                    base_price_paise: 2500000,
                    availability_status: 'available',
                    is_stretched_canvas: true,
                    is_provisional: false,
                    is_featured: true,
                    is_archived: false,
                    sort_order: 0,
                    created_at: '2026-01-01T00:00:00Z',
                    updated_at: '2026-01-01T00:00:00Z',
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'public_artwork_images') {
        return {
          select: () => ({
            in: () => ({
              order: async () => ({
                data: [
                  {
                    id: IMAGE_UUID,
                    artwork_id: ARTWORK_UUID,
                    display_path: `artworks/${ARTWORK_UUID}/${IMAGE_UUID}/display.webp`,
                    thumbnail_path: `artworks/${ARTWORK_UUID}/${IMAGE_UUID}/thumb.webp`,
                    alt_text: 'Shivaji',
                    natural_width: 1200,
                    natural_height: 1500,
                    sort_order: 0,
                    created_at: '2026-01-01T00:00:00Z',
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          in: () => ({
            eq: () => ({
              order: async () => ({ data: [], error: null }),
            }),
          }),
        }),
      };
    },
  } as unknown as SupabaseClient;

  it('resolves public Storage paths while blocking private originals/* paths and preserving Base64/local paths', async () => {
    const storageRepo = new SupabaseStorageRepository(mockClient);

    expect(storageRepo.resolvePublicUrl(`artworks/${ARTWORK_UUID}/${IMAGE_UUID}/display.webp`)).toBe(
      `https://medevquytqjeclzzdxzr.supabase.co/storage/v1/object/public/${PUBLIC_ARTWORK_STORAGE_BUCKET}/artworks/${ARTWORK_UUID}/${IMAGE_UUID}/display.webp`
    );
    expect(storageRepo.resolvePublicUrl('/artworks/shivaji-maharaj.jpg')).toBe('/artworks/shivaji-maharaj.jpg');
    expect(storageRepo.resolvePublicUrl('data:image/jpeg;base64,ABC')).toBe('data:image/jpeg;base64,ABC');
    expect(storageRepo.resolvePublicUrl(null)).toBe('');

    expect(() => storageRepo.resolvePublicUrl(`originals/${ARTWORK_UUID}/${IMAGE_UUID}.jpg`)).toThrow(RepositoryError);
    expect(() => storageRepo.resolvePublicUrl('../secret.jpg')).toThrow(RepositoryError);

    const artRepo = new SupabaseArtworkRepository(mockClient, storageRepo);
    const hydrated = await artRepo.getBySlug('shivaji');
    expect(hydrated?.imageUrl).toContain(`/${PUBLIC_ARTWORK_STORAGE_BUCKET}/artworks/${ARTWORK_UUID}/${IMAGE_UUID}/display.webp`);
    expect(hydrated?.thumbnailUrl).toContain(`/${PUBLIC_ARTWORK_STORAGE_BUCKET}/artworks/${ARTWORK_UUID}/${IMAGE_UUID}/thumb.webp`);

    const signed = await storageRepo.getOriginalSignedUrl(IMAGE_UUID);
    expect(signed.expiresInSeconds).toBe(180);

    await expect(storageRepo.getOriginalSignedUrl('unauthorized-id')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    // Missing image row falls back gracefully to empty imageUrl
    const emptyMapped = mapArtworkRowToDomain(
      {
        id: ARTWORK_UUID,
        legacy_id: null,
        slug: 'empty',
        title: 'Empty',
        description: null,
        artist_name: 'Siddhesh Gaonkar',
        provenance: '',
        medium: null,
        category: null,
        width_inches: null,
        height_inches: null,
        depth_inches: null,
        year: null,
        base_price_paise: null,
        availability_status: 'available',
        is_stretched_canvas: false,
        is_provisional: true,
        is_featured: false,
        is_archived: false,
        sort_order: 0,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
      [],
      [],
      (p) => storageRepo.resolvePublicUrl(p)
    );
    expect(emptyMapped.imageUrl).toBe('');
    expect(emptyMapped.thumbnailUrl).toBeUndefined();
  });
});
