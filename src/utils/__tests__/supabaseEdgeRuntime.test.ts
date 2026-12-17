import { describe, expect, it } from 'vitest';
import type { CallerAuthClient } from '../../../supabase/functions/_shared/adminAuth.ts';
import type {
  ArtworkStorageServiceClient,
  DbArtworkImageRecord,
} from '../../../supabase/functions/_shared/artworkStorageWorkflow.ts';
import {
  buildCorsHeaders,
  createEdgeSupabaseClients,
} from '../../../supabase/functions/_shared/edgeRuntime.ts';
import {
  createImageProcessor,
  stripImageMetadata,
  type PixelResizeWebpEncoder,
} from '../../../supabase/functions/_shared/imageProcessor.ts';
import {
  MAX_ORIGINAL_OBJECT_BYTES,
  MAX_PUBLIC_OBJECT_BYTES,
  ORIGINALS_ARTWORK_BUCKET,
  PUBLIC_ARTWORK_BUCKET,
  StorageSecurityError,
  inspectAndValidateImageBinary,
} from '../../../supabase/functions/_shared/storagePolicy.ts';
import { handleAdminArtworkMediaRequest } from '../../../supabase/functions/admin-artwork-media/index.ts';
import { handleAdminOriginalSignedUrlRequest } from '../../../supabase/functions/admin-original-signed-url/index.ts';

async function loadRealArtworkFile(filename: string): Promise<Uint8Array> {
  const specifier = 'node:' + 'fs/promises';
  const fsMod = (await import(/* @vite-ignore */ specifier)) as {
    readFile: (path: string) => Promise<Uint8Array>;
  };
  return new Uint8Array(await fsMod.readFile(`public/artworks/${filename}`));
}

function createMultipartRequest(
  url: string,
  parts: Array<{ name: string; value: string } | { name: string; filename: string; type: string; bytes: Uint8Array }>,
  headers?: Record<string, string>
): Request {
  const boundary = '----SidsArtverseTestBoundary7d9e2f';
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];

  for (const part of parts) {
    if ('value' in part) {
      chunks.push(
        enc.encode(
          `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value}\r\n`
        )
      );
    } else {
      chunks.push(
        enc.encode(
          `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\nContent-Type: ${part.type}\r\n\r\n`
        )
      );
      chunks.push(part.bytes);
      chunks.push(enc.encode('\r\n'));
    }
  }
  chunks.push(enc.encode(`--${boundary}--\r\n`));

  const totalLength = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const bodyBytes = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new Request(url, {
    method: 'POST',
    headers: {
      ...(headers ?? {}),
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    body: bodyBytes,
  });
}

function createValidPng(width = 640, height = 480, withMetadata = false): Uint8Array {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // RGB

  const makeChunk = (type: string, data: Uint8Array): number[] => {
    const out = [
      (data.length >>> 24) & 0xff,
      (data.length >>> 16) & 0xff,
      (data.length >>> 8) & 0xff,
      data.length & 0xff,
      type.charCodeAt(0),
      type.charCodeAt(1),
      type.charCodeAt(2),
      type.charCodeAt(3),
      ...data,
      0x00,
      0x00,
      0x00,
      0x00,
    ];
    return out;
  };

  const chunks: number[] = [...sig, ...makeChunk('IHDR', ihdrData)];
  if (withMetadata) {
    chunks.push(...makeChunk('eXIf', new Uint8Array([0x45, 0x78, 0x69, 0x66])));
    chunks.push(...makeChunk('tEXt', new TextEncoder().encode('Comment\0secret-exif')));
  }
  chunks.push(...makeChunk('IDAT', new Uint8Array([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])));
  chunks.push(...makeChunk('IEND', new Uint8Array(0)));
  return new Uint8Array(chunks);
}

function createValidWebp(width = 640, height = 480, withMetadata = false): Uint8Array {
  const chunks: number[] = [];

  if (withMetadata) {
    // VP8X header chunk (10 bytes payload)
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x08 | 0x04; // EXIF + XMP flags
    vp8x[4] = (width - 1) & 0xff;
    vp8x[5] = ((width - 1) >> 8) & 0xff;
    vp8x[6] = ((width - 1) >> 16) & 0xff;
    vp8x[7] = (height - 1) & 0xff;
    vp8x[8] = ((height - 1) >> 8) & 0xff;
    vp8x[9] = ((height - 1) >> 16) & 0xff;
    chunks.push(0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, ...vp8x);
  }

  // VP8L lossless bitstream chunk (pad to >= 12 bytes so minimal container stays >= 32 bytes)
  const vp8l = new Uint8Array(12);
  vp8l[0] = 0x2f;
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  vp8l[1] = packed & 0xff;
  vp8l[2] = (packed >> 8) & 0xff;
  vp8l[3] = (packed >> 16) & 0xff;
  vp8l[4] = (packed >> 24) & 0xff;
  chunks.push(0x56, 0x50, 0x38, 0x4c, vp8l.length, 0, 0, 0, ...vp8l);

  if (withMetadata) {
    chunks.push(0x45, 0x58, 0x49, 0x46, 4, 0, 0, 0, 0x49, 0x49, 0x2a, 0x00); // EXIF
    chunks.push(0x58, 0x4d, 0x50, 0x20, 4, 0, 0, 0, 0x3c, 0x78, 0x3e, 0x20); // 'XMP '
  }

  const riffSize = 4 + chunks.length;
  const header = [
    0x52,
    0x49,
    0x46,
    0x46, // RIFF
    riffSize & 0xff,
    (riffSize >> 8) & 0xff,
    (riffSize >> 16) & 0xff,
    (riffSize >> 24) & 0xff,
    0x57,
    0x45,
    0x42,
    0x50, // WEBP
  ];
  return new Uint8Array([...header, ...chunks]);
}

function createInMemoryServiceHarness(opts?: {
  callerRole?: 'anon' | 'invalid-jwt' | 'non-admin' | 'admin';
  callerAal?: 'aal1' | 'aal2';
  requireAal2?: boolean;
  artworkExists?: boolean;
  failDbInsert?: boolean;
  failDbUpdate?: boolean;
  existingImage?: DbArtworkImageRecord | null;
}) {
  const artworkId = '11111111-1111-4111-8111-111111111111';
  const adminUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const imageId = '22222222-2222-4222-8222-222222222222';
  const storedObjects = new Map<string, { bytes: Uint8Array; contentType: string; cacheControl?: string }>();
  const auditLogs: Array<Record<string, unknown>> = [];
  let imageRecord: DbArtworkImageRecord | null = opts?.existingImage ?? null;

  if (imageRecord?.original_path) {
    storedObjects.set(`${ORIGINALS_ARTWORK_BUCKET}:${imageRecord.original_path}`, {
      bytes: new Uint8Array([0xff, 0xd8, 0xff]),
      contentType: 'image/jpeg',
    });
  }
  if (imageRecord?.display_path) {
    storedObjects.set(`${PUBLIC_ARTWORK_BUCKET}:${imageRecord.display_path}`, {
      bytes: createValidWebp(1200, 1400),
      contentType: 'image/webp',
    });
  }
  if (imageRecord?.thumbnail_path) {
    storedObjects.set(`${PUBLIC_ARTWORK_BUCKET}:${imageRecord.thumbnail_path}`, {
      bytes: createValidWebp(600, 700),
      contentType: 'image/webp',
    });
  }

  const callerRole = opts?.callerRole ?? 'admin';
  const callerAal = opts?.callerAal ?? 'aal1';

  const userClient: CallerAuthClient = {
    auth: {
      getUser: async () => {
        if (callerRole === 'anon' || callerRole === 'invalid-jwt') {
          return { data: { user: null }, error: { message: 'Invalid JWT' } };
        }
        return {
          data: {
            user: {
              id: callerRole === 'admin' ? adminUserId : 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              email: callerRole === 'admin' ? 'sid@example.com' : 'viewer@example.com',
              aal: callerAal,
            },
          },
          error: null,
        };
      },
    },
    rpc: async (fn) => {
      if (fn === 'is_artist_admin') {
        return { data: callerRole === 'admin', error: null };
      }
      if (fn === 'is_artist_admin_aal2') {
        return { data: callerRole === 'admin' && callerAal === 'aal2', error: null };
      }
      return { data: false, error: null };
    },
  };

  const serviceClient: ArtworkStorageServiceClient = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path, bytes, options) => {
          const key = `${bucket}:${path}`;
          if (!options.upsert && storedObjects.has(key)) {
            return { data: null, error: { message: 'The resource already exists' } };
          }
          storedObjects.set(key, {
            bytes,
            contentType: options.contentType,
            cacheControl: options.cacheControl,
          });
          return { data: { path }, error: null };
        },
        remove: async (paths) => {
          for (const p of paths) {
            storedObjects.delete(`${bucket}:${p}`);
          }
          return { data: paths, error: null };
        },
        createSignedUrl: async (path, expiresIn) => {
          if (!storedObjects.has(`${bucket}:${path}`)) {
            return { data: null, error: { message: 'Object not found' } };
          }
          return {
            data: {
              signedUrl: `https://project.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=signed&expires=${expiresIn}`,
            },
            error: null,
          };
        },
      }),
    },
    from: ((table: string) => {
      if (table === 'admin_users') {
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              maybeSingle: async () => {
                if (val === adminUserId && callerRole === 'admin') {
                  return {
                    data: { id: adminUserId, role: 'artist_admin', is_active: true },
                    error: null,
                  };
                }
                return { data: null, error: null };
              },
            }),
          }),
        };
      }
      if (table === 'artworks') {
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              maybeSingle: async () => {
                if (opts?.artworkExists !== false && val === artworkId) {
                  return { data: { id: artworkId, title: 'Crimson Quietude' }, error: null };
                }
                return { data: null, error: null };
              },
            }),
          }),
        };
      }
      if (table === 'artwork_images') {
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              maybeSingle: async () => {
                if (imageRecord && imageRecord.id === val) {
                  return { data: imageRecord, error: null };
                }
                return { data: null, error: null };
              },
            }),
          }),
          insert: (payload: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                if (opts?.failDbInsert) {
                  return { data: null, error: { message: 'Simulated DB insert failure' } };
                }
                imageRecord = {
                  id: String(payload.id ?? imageId),
                  artwork_id: String(payload.artwork_id),
                  original_path: String(payload.original_path ?? ''),
                  display_path: String(payload.display_path ?? ''),
                  thumbnail_path: String(payload.thumbnail_path ?? ''),
                  alt_text: (payload.alt_text as string | null) ?? null,
                  natural_width: (payload.natural_width as number | null) ?? null,
                  natural_height: (payload.natural_height as number | null) ?? null,
                  sort_order: Number(payload.sort_order ?? 0),
                  created_at: '2026-12-15T12:00:00Z',
                };
                return { data: imageRecord, error: null };
              },
            }),
          }),
          update: (payload: Record<string, unknown>) => ({
            eq: (_col: string, val: string) => ({
              select: () => ({
                single: async () => {
                  if (opts?.failDbUpdate || !imageRecord || imageRecord.id !== val) {
                    return { data: null, error: { message: 'Simulated DB update failure' } };
                  }
                  imageRecord = {
                    ...imageRecord,
                    original_path: String(payload.original_path ?? imageRecord.original_path),
                    display_path: String(payload.display_path ?? imageRecord.display_path),
                    thumbnail_path: String(payload.thumbnail_path ?? imageRecord.thumbnail_path),
                    alt_text: (payload.alt_text as string | null) ?? imageRecord.alt_text,
                    natural_width: (payload.natural_width as number | null) ?? imageRecord.natural_width,
                    natural_height: (payload.natural_height as number | null) ?? imageRecord.natural_height,
                  };
                  return { data: imageRecord, error: null };
                },
              }),
            }),
          }),
          delete: () => ({
            eq: async (_col: string, val: string) => {
              if (imageRecord?.id === val) {
                imageRecord = null;
              }
              return { error: null };
            },
          }),
        };
      }
      return {
        insert: async (payload: Record<string, unknown>) => {
          auditLogs.push(payload);
          return { error: null };
        },
      };
    }) as ArtworkStorageServiceClient['from'],
  };

  return {
    artworkId,
    imageId,
    storedObjects,
    auditLogs,
    getCurrentDbImage: () => imageRecord,
    createClients: () => ({
      userClient,
      serviceClient,
      requireAal2: opts?.requireAal2 ?? false,
    }),
  };
}

describe('Phase 4.3D.2A — Real Artwork Image Validation & Optimization Contracts', () => {
  it('validates real artwork JPEGs from public/artworks and enforces 5 MiB public vs 15 MiB original limits', async () => {
    const heroJpg = await loadRealArtworkFile('20261206_111834.jpg');
    const shivajiJpg = await loadRealArtworkFile('shivaji-maharaj.jpg');

    const heroOriginalMeta = inspectAndValidateImageBinary(heroJpg, {
      maxBytes: MAX_ORIGINAL_OBJECT_BYTES,
      declaredMime: 'image/jpeg',
      originalFilename: '20261206_111834.jpg',
    });
    expect(heroOriginalMeta.mimeType).toBe('image/jpeg');
    expect(heroOriginalMeta.naturalWidth).toBeGreaterThan(2000);
    expect(heroOriginalMeta.naturalHeight).toBeGreaterThan(2000);

    // 5.24 MB raw camera file exceeds 5 MiB artwork-public cap and must never be stored raw in public bucket
    expect(() =>
      inspectAndValidateImageBinary(heroJpg, {
        maxBytes: MAX_PUBLIC_OBJECT_BYTES,
        declaredMime: 'image/jpeg',
      })
    ).toThrow(StorageSecurityError);

    const shivajiMeta = inspectAndValidateImageBinary(shivajiJpg, {
      maxBytes: MAX_ORIGINAL_OBJECT_BYTES,
      declaredMime: 'image/jpeg',
      originalFilename: 'shivaji-maharaj.jpg',
    });
    expect(shivajiMeta.mimeType).toBe('image/jpeg');
    expect(shivajiMeta.naturalWidth).toBe(709);
    expect(shivajiMeta.naturalHeight).toBe(841);

    // Metadata stripper keeps valid JPEG SOI/EOI markers intact and readable
    const stripped = stripImageMetadata(shivajiJpg, 'image/jpeg');
    expect(stripped[0]).toBe(0xff);
    expect(stripped[1]).toBe(0xd8);
    expect(stripped[stripped.length - 2]).toBe(0xff);
    expect(stripped[stripped.length - 1]).toBe(0xd9);
    const reRead = inspectAndValidateImageBinary(stripped, {
      maxBytes: MAX_ORIGINAL_OBJECT_BYTES,
      declaredMime: 'image/jpeg',
    });
    expect(reRead.naturalWidth).toBe(709);
    expect(reRead.naturalHeight).toBe(841);
  });

  it('strips PNG eXIf/tEXt metadata and WebP EXIF/XMP chunks while preserving image dimensions', () => {
    const pngWithMeta = createValidPng(1600, 1200, true);
    const pngMeta = inspectAndValidateImageBinary(pngWithMeta, {
      maxBytes: MAX_ORIGINAL_OBJECT_BYTES,
      declaredMime: 'image/png',
      originalFilename: 'study.png',
    });
    expect(pngMeta).toMatchObject({ mimeType: 'image/png', naturalWidth: 1600, naturalHeight: 1200 });

    const strippedPng = stripImageMetadata(pngWithMeta, 'image/png');
    expect(strippedPng.byteLength).toBeLessThan(pngWithMeta.byteLength);
    expect(new TextDecoder().decode(strippedPng)).not.toContain('secret-exif');
    expect(
      inspectAndValidateImageBinary(strippedPng, { maxBytes: MAX_ORIGINAL_OBJECT_BYTES })
    ).toMatchObject({ mimeType: 'image/png', naturalWidth: 1600, naturalHeight: 1200 });

    const webpWithMeta = createValidWebp(1200, 900, true);
    const strippedWebp = stripImageMetadata(webpWithMeta, 'image/webp');
    expect(strippedWebp.byteLength).toBeLessThan(webpWithMeta.byteLength);
    expect(
      inspectAndValidateImageBinary(strippedWebp, { maxBytes: MAX_ORIGINAL_OBJECT_BYTES })
    ).toMatchObject({ mimeType: 'image/webp', naturalWidth: 1200, naturalHeight: 900 });
  });

  it('refuses to bypass WebP optimization when no server WASM encoder or pre-encoded WebPs exist', async () => {
    const shivajiJpg = await loadRealArtworkFile('shivaji-maharaj.jpg');
    const processor = createImageProcessor();

    await expect(
      processor.processArtworkUpload({
        originalBytes: shivajiJpg,
        declaredMime: 'image/jpeg',
        originalFilename: 'shivaji-maharaj.jpg',
      })
    ).rejects.toMatchObject({
      code: 'IMAGE_ENCODER_UNAVAILABLE',
      status: 501,
    });
  });

  it('computes non-upscaling aspect-ratio-locked targets and preserves original binary verbatim with injected encoder', async () => {
    const shivajiJpg = await loadRealArtworkFile('shivaji-maharaj.jpg');
    const calls: Array<{ width: number; height: number }> = [];
    const encoder: PixelResizeWebpEncoder = async ({ targetWidth, targetHeight }) => {
      calls.push({ width: targetWidth, height: targetHeight });
      return createValidWebp(targetWidth, targetHeight, false);
    };

    const processor = createImageProcessor(encoder);
    const processed = await processor.processArtworkUpload({
      originalBytes: shivajiJpg,
      declaredMime: 'image/jpeg',
      originalFilename: 'shivaji-maharaj.jpg',
    });

    // 709x841 display must not upscale; thumbnail scales height 841 -> 720 preserving aspect ratio
    expect(calls).toEqual([
      { width: 709, height: 841 },
      { width: 607, height: 720 },
    ]);
    expect(processed.original.bytes).toBe(shivajiJpg);
    expect(processed.display.bytes.slice(0, 4)).toEqual(new Uint8Array([0x52, 0x49, 0x46, 0x46]));
    expect(processed.thumbnail.bytes.slice(8, 12)).toEqual(new Uint8Array([0x57, 0x45, 0x42, 0x50]));
  });
});

describe('Phase 4.3D.2A — Edge Function HTTP & CORS Runtime Verification', () => {
  it('handles multi-origin CORS matching, rejects untrusted reflection, and fails safely without Deno env', () => {
    const multi = 'https://sidsartverse.vercel.app, http://localhost:5173';
    expect(buildCorsHeaders('https://sidsartverse.vercel.app', multi, { isDevelopment: true })).toMatchObject({
      'Access-Control-Allow-Origin': 'https://sidsartverse.vercel.app',
      Vary: 'Origin',
    });
    expect(buildCorsHeaders('http://localhost:5173', multi, { isDevelopment: true })).toMatchObject({
      'Access-Control-Allow-Origin': 'http://localhost:5173',
      Vary: 'Origin',
    });
    expect(
      buildCorsHeaders('https://attacker.example', multi, { isDevelopment: true })
    ).not.toHaveProperty('Access-Control-Allow-Origin');
    expect(
      buildCorsHeaders('https://attacker.example', multi, { isDevelopment: true }).Vary
    ).toBe('Origin');
    // Production mode rejects localhost and missing ALLOWED_ORIGIN
    expect(buildCorsHeaders('http://localhost:5173', undefined, { isDevelopment: false })).not.toHaveProperty(
      'Access-Control-Allow-Origin'
    );

    expect(() => createEdgeSupabaseClients('Bearer token')).toThrowError(
      expect.objectContaining({ code: 'SERVER_CONFIG_MISSING', status: 500 })
    );
  });

  it('handles OPTIONS, 405, malformed JSON, incomplete derivatives, and invalid sortOrder in admin-artwork-media', async () => {
    const harness = createInMemoryServiceHarness({ callerRole: 'admin' });

    const preflight = await handleAdminArtworkMediaRequest(
      new Request('https://edge.local/admin-artwork-media', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:5173' },
      }),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(preflight.status).toBe(200);
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toContain('POST');

    const prodFailClosedRes = await handleAdminArtworkMediaRequest(
      new Request('https://edge.local/admin-artwork-media', { method: 'OPTIONS' }),
      { createClients: harness.createClients, isDevelopment: false }
    );
    expect(prodFailClosedRes.status).toBe(500);
    expect(await prodFailClosedRes.json()).toMatchObject({ code: 'SERVER_CONFIG_MISSING' });

    const getRes = await handleAdminArtworkMediaRequest(
      new Request('https://edge.local/admin-artwork-media', { method: 'GET' }),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get('Cache-Control')).toBe('no-store');

    const badJsonRes = await handleAdminArtworkMediaRequest(
      new Request('https://edge.local/admin-artwork-media', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-jwt',
          'Content-Type': 'application/json',
        },
        body: '{invalid-json',
      }),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(badJsonRes.status).toBe(400);
    expect(await badJsonRes.json()).toMatchObject({ code: 'INVALID_JSON' });

    const partialRes = await handleAdminArtworkMediaRequest(
      createMultipartRequest(
        'https://edge.local/admin-artwork-media',
        [
          { name: 'action', value: 'upload' },
          { name: 'artworkId', value: harness.artworkId },
          { name: 'original', filename: 'art.png', type: 'image/png', bytes: createValidPng(800, 600) },
          { name: 'display', filename: 'display.webp', type: 'image/webp', bytes: createValidWebp(800, 600) },
        ],
        { Authorization: 'Bearer admin-jwt' }
      ),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(partialRes.status).toBe(400);
    expect(await partialRes.json()).toMatchObject({ code: 'INCOMPLETE_DERIVATIVES' });

    const badSortRes = await handleAdminArtworkMediaRequest(
      createMultipartRequest(
        'https://edge.local/admin-artwork-media',
        [
          { name: 'action', value: 'upload' },
          { name: 'artworkId', value: harness.artworkId },
          { name: 'sortOrder', value: '-5' },
          { name: 'original', filename: 'art.png', type: 'image/png', bytes: createValidPng(800, 600) },
          { name: 'display', filename: 'display.webp', type: 'image/webp', bytes: createValidWebp(800, 600) },
          { name: 'thumbnail', filename: 'thumb.webp', type: 'image/webp', bytes: createValidWebp(400, 300) },
        ],
        { Authorization: 'Bearer admin-jwt' }
      ),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(badSortRes.status).toBe(400);
    expect(await badSortRes.json()).toMatchObject({ code: 'INVALID_SORT_ORDER' });
    expect(harness.storedObjects.size).toBe(0);
  });

  it('rejects anonymous, non-admin, and non-AAL2 HTTP uploads while allowing authorized admin upload + delete', async () => {
    const shivajiJpg = await loadRealArtworkFile('shivaji-maharaj.jpg');
    const makeUploadReq = (token?: string) =>
      createMultipartRequest(
        'https://edge.local/admin-artwork-media',
        [
          { name: 'action', value: 'upload' },
          { name: 'artworkId', value: '11111111-1111-4111-8111-111111111111' },
          { name: 'altText', value: 'Chhatrapati Shivaji Maharaj' },
          { name: 'sortOrder', value: '1' },
          { name: 'original', filename: 'shivaji.jpg', type: 'image/jpeg', bytes: shivajiJpg },
          { name: 'display', filename: 'display.webp', type: 'image/webp', bytes: createValidWebp(709, 841) },
          { name: 'thumbnail', filename: 'thumb.webp', type: 'image/webp', bytes: createValidWebp(607, 720) },
        ],
        token ? { Authorization: `Bearer ${token}` } : undefined
      );

    const anonHarness = createInMemoryServiceHarness({ callerRole: 'anon' });
    const anonRes = await handleAdminArtworkMediaRequest(makeUploadReq(), {
      createClients: anonHarness.createClients,
      isDevelopment: true,
    });
    expect(anonRes.status).toBe(401);

    // Unauthorized caller sending malformed JSON still gets 401 before body parsing
    const anonMalformedRes = await handleAdminArtworkMediaRequest(
      new Request('https://edge.local/admin-artwork-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      }),
      { createClients: anonHarness.createClients, allowedOrigin: 'https://sidsartverse.vercel.app' }
    );
    expect(anonMalformedRes.status).toBe(401);

    const nonAdminHarness = createInMemoryServiceHarness({ callerRole: 'non-admin' });
    const nonAdminRes = await handleAdminArtworkMediaRequest(makeUploadReq('viewer-jwt'), {
      createClients: nonAdminHarness.createClients,
      isDevelopment: true,
    });
    expect(nonAdminRes.status).toBe(403);
    expect(nonAdminHarness.storedObjects.size).toBe(0);

    const aal1Harness = createInMemoryServiceHarness({
      callerRole: 'admin',
      callerAal: 'aal1',
      requireAal2: true,
    });
    const aal1Res = await handleAdminArtworkMediaRequest(makeUploadReq('admin-aal1-jwt'), {
      createClients: aal1Harness.createClients,
      isDevelopment: true,
    });
    expect(aal1Res.status).toBe(403);
    expect(await aal1Res.json()).toMatchObject({ code: 'MFA_AAL2_REQUIRED' });

    const adminHarness = createInMemoryServiceHarness({ callerRole: 'admin' });
    const uploadRes = await handleAdminArtworkMediaRequest(makeUploadReq('admin-jwt'), {
      createClients: adminHarness.createClients,
      isDevelopment: true,
    });
    expect(uploadRes.status).toBe(201);
    const uploadedBody = (await uploadRes.json()) as {
      image: DbArtworkImageRecord;
      uploadedPaths: { displayPath: string; thumbnailPath: string };
    };
    expect(uploadedBody.uploadedPaths.displayPath).toMatch(
      /^artworks\/11111111-1111-4111-8111-111111111111\/[0-9a-f-]+\/display\.webp$/
    );
    expect(adminHarness.storedObjects.size).toBe(3);

    // Delete via HTTP JSON
    const delRes = await handleAdminArtworkMediaRequest(
      new Request('https://edge.local/admin-artwork-media', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'delete', imageId: uploadedBody.image.id }),
      }),
      { createClients: adminHarness.createClients, isDevelopment: true }
    );
    expect(delRes.status).toBe(200);
    expect(adminHarness.storedObjects.size).toBe(0);
    expect(adminHarness.getCurrentDbImage()).toBeNull();
  });

  it('enforces auth, validates JSON/TTL, clamps bounds, and sets Cache-Control: no-store on admin-original-signed-url', async () => {
    const harness = createInMemoryServiceHarness({
      callerRole: 'admin',
      existingImage: {
        id: '22222222-2222-4222-8222-222222222222',
        artwork_id: '11111111-1111-4111-8111-111111111111',
        original_path:
          'originals/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg',
        display_path:
          'artworks/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/display.webp',
        thumbnail_path:
          'artworks/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/thumb.webp',
        alt_text: 'Original',
        natural_width: 709,
        natural_height: 841,
        sort_order: 0,
      },
    });

    const badTtlRes = await handleAdminOriginalSignedUrlRequest(
      new Request('https://edge.local/admin-original-signed-url', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          imageId: '22222222-2222-4222-8222-222222222222',
          expiresInSeconds: -10,
        }),
      }),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(badTtlRes.status).toBe(400);
    expect(await badTtlRes.json()).toMatchObject({ code: 'INVALID_TTL' });

    // Fail-closed CORS outside dev
    const signedUrlFailClosedRes = await handleAdminOriginalSignedUrlRequest(
      new Request('https://edge.local/admin-original-signed-url', { method: 'OPTIONS' }),
      { createClients: harness.createClients, isDevelopment: false }
    );
    expect(signedUrlFailClosedRes.status).toBe(500);
    expect(await signedUrlFailClosedRes.json()).toMatchObject({ code: 'SERVER_CONFIG_MISSING' });

    // Unauthorized caller sending invalid JSON fails before body parsing
    const anonSignedUrlRes = await handleAdminOriginalSignedUrlRequest(
      new Request('https://edge.local/admin-original-signed-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      }),
      { createClients: harness.createClients, allowedOrigin: 'https://sidsartverse.vercel.app' }
    );
    expect(anonSignedUrlRes.status).toBe(401);

    // Oversized JSON payload triggers 413
    const hugeSignedUrlRes = await handleAdminOriginalSignedUrlRequest(
      new Request('https://edge.local/admin-original-signed-url', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ imageId: 'x'.repeat(40000) }),
      }),
      { createClients: harness.createClients, allowedOrigin: 'https://sidsartverse.vercel.app' }
    );
    expect(hugeSignedUrlRes.status).toBe(413);
    expect(await hugeSignedUrlRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    const validRes = await handleAdminOriginalSignedUrlRequest(
      new Request('https://edge.local/admin-original-signed-url', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          imageId: '22222222-2222-4222-8222-222222222222',
          expiresInSeconds: 9999,
        }),
      }),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(validRes.status).toBe(200);
    expect(validRes.headers.get('Cache-Control')).toBe('no-store');
    expect(await validRes.json()).toMatchObject({
      expiresInSeconds: 300,
      signedUrl: expect.stringContaining('/object/sign/artwork-originals/originals/'),
    });

    const missingRes = await handleAdminOriginalSignedUrlRequest(
      new Request('https://edge.local/admin-original-signed-url', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          imageId: '99999999-9999-4999-8999-999999999999',
        }),
      }),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(missingRes.status).toBe(404);
    expect(await missingRes.json()).toMatchObject({ code: 'ORIGINAL_NOT_FOUND' });
  });

  it('rejects MIME spoofing (HTML/SVG) over HTTP with 415 and rolls back replacement objects when DB update fails', async () => {
    const existingRecord: DbArtworkImageRecord = {
      id: '22222222-2222-4222-8222-222222222222',
      artwork_id: '11111111-1111-4111-8111-111111111111',
      original_path:
        'originals/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg',
      display_path:
        'artworks/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/display.webp',
      thumbnail_path:
        'artworks/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/thumb.webp',
      alt_text: 'Previous',
      natural_width: 709,
      natural_height: 841,
      sort_order: 0,
    };

    const failHarness = createInMemoryServiceHarness({
      callerRole: 'admin',
      existingImage: existingRecord,
      failDbUpdate: true,
    });

    const spoofRes = await handleAdminArtworkMediaRequest(
      createMultipartRequest(
        'https://edge.local/admin-artwork-media',
        [
          { name: 'action', value: 'upload' },
          { name: 'artworkId', value: failHarness.artworkId },
          {
            name: 'original',
            filename: 'evil.webp',
            type: 'image/webp',
            bytes: new TextEncoder().encode('<svg onload="alert(1)"></svg>'),
          },
          { name: 'display', filename: 'display.webp', type: 'image/webp', bytes: createValidWebp(800, 600) },
          { name: 'thumbnail', filename: 'thumb.webp', type: 'image/webp', bytes: createValidWebp(400, 300) },
        ],
        { Authorization: 'Bearer admin-jwt' }
      ),
      { createClients: failHarness.createClients, isDevelopment: true }
    );
    expect(spoofRes.status).toBe(415);
    expect(await spoofRes.json()).toMatchObject({ code: 'FORBIDDEN_ACTIVE_CONTENT' });

    const replaceRes = await handleAdminArtworkMediaRequest(
      createMultipartRequest(
        'https://edge.local/admin-artwork-media',
        [
          { name: 'action', value: 'replace' },
          { name: 'imageId', value: existingRecord.id },
          { name: 'expectedVersion', value: '1' },
          { name: 'expectedDisplayPath', value: existingRecord.display_path! },
          { name: 'original', filename: 'new.png', type: 'image/png', bytes: createValidPng(1000, 1200) },
          { name: 'display', filename: 'display.webp', type: 'image/webp', bytes: createValidWebp(1000, 1200) },
          { name: 'thumbnail', filename: 'thumb.webp', type: 'image/webp', bytes: createValidWebp(600, 720) },
        ],
        { Authorization: 'Bearer admin-jwt' }
      ),
      { createClients: failHarness.createClients, isDevelopment: true }
    );
    expect(replaceRes.status).toBe(500);
    expect(await replaceRes.json()).toMatchObject({ code: 'DB_UPDATE_FAILED' });
    // Previous DB record + original 3 objects preserved, 0 orphaned replacement objects left behind
    expect(failHarness.getCurrentDbImage()).toEqual(existingRecord);
    expect(failHarness.storedObjects.size).toBe(3);
  });

  it('enforces WebP-only upload-editorial and 15 MiB oversized payload rejection (413) over HTTP', async () => {
    const harness = createInMemoryServiceHarness({ callerRole: 'admin' });
    const shivajiJpg = await loadRealArtworkFile('shivaji-maharaj.jpg');

    const nonWebpEditorialRes = await handleAdminArtworkMediaRequest(
      createMultipartRequest(
        'https://edge.local/admin-artwork-media',
        [
          { name: 'action', value: 'upload-editorial' },
          { name: 'scope', value: 'studio' },
          { name: 'file', filename: 'studio.jpg', type: 'image/jpeg', bytes: shivajiJpg },
        ],
        { Authorization: 'Bearer admin-jwt' }
      ),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(nonWebpEditorialRes.status).toBe(415);
    expect(await nonWebpEditorialRes.json()).toMatchObject({ code: 'WEBP_DERIVATIVE_REQUIRED' });

    const webpEditorialRes = await handleAdminArtworkMediaRequest(
      createMultipartRequest(
        'https://edge.local/admin-artwork-media',
        [
          { name: 'action', value: 'upload-editorial' },
          { name: 'scope', value: 'journal' },
          { name: 'entryId', value: '33333333-3333-4333-8333-333333333333' },
          { name: 'file', filename: 'entry.webp', type: 'image/webp', bytes: createValidWebp(1200, 900, true) },
        ],
        { Authorization: 'Bearer admin-jwt' }
      ),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(webpEditorialRes.status).toBe(200);
    expect(await webpEditorialRes.json()).toMatchObject({
      publicPath: expect.stringMatching(
        /^journal\/33333333-3333-4333-8333-333333333333\/[0-9a-f-]+\/display\.webp$/
      ),
      width: 1200,
      height: 900,
    });

    const oversizedBytes = new Uint8Array(MAX_ORIGINAL_OBJECT_BYTES + 1);
    oversizedBytes[0] = 0xff;
    oversizedBytes[1] = 0xd8;
    oversizedBytes[2] = 0xff;
    const oversizedRes = await handleAdminArtworkMediaRequest(
      createMultipartRequest(
        'https://edge.local/admin-artwork-media',
        [
          { name: 'action', value: 'upload' },
          { name: 'artworkId', value: harness.artworkId },
          { name: 'original', filename: 'huge.jpg', type: 'image/jpeg', bytes: oversizedBytes },
        ],
        { Authorization: 'Bearer admin-jwt' }
      ),
      { createClients: harness.createClients, isDevelopment: true }
    );
    expect(oversizedRes.status).toBe(413);
    expect(await oversizedRes.json()).toMatchObject({ code: 'FILE_TOO_LARGE' });
  });

  it('Phase 4.8C: accepts sketchupsid.vercel.app and localhost:5173 in prod mode across admin functions while rejecting untrusted origins', async () => {
    const harness = createInMemoryServiceHarness({ callerRole: 'admin' });
    const allowedOrigin = 'https://sketchupsid.vercel.app,http://localhost:5173';

    for (const origin of ['https://sketchupsid.vercel.app', 'http://localhost:5173']) {
      const mediaOpt = await handleAdminArtworkMediaRequest(
        new Request('https://medevquytqjeclzzdxzr.supabase.co/functions/v1/admin-artwork-media', {
          method: 'OPTIONS',
          headers: { Origin: origin },
        }),
        { createClients: harness.createClients, allowedOrigin, isDevelopment: false }
      );
      expect(mediaOpt.status).toBe(200);
      expect(mediaOpt.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(mediaOpt.headers.get('Vary')).toBe('Origin');

      const signedOpt = await handleAdminOriginalSignedUrlRequest(
        new Request(
          'https://medevquytqjeclzzdxzr.supabase.co/functions/v1/admin-original-signed-url',
          {
            method: 'OPTIONS',
            headers: { Origin: origin },
          }
        ),
        { createClients: harness.createClients, allowedOrigin, isDevelopment: false }
      );
      expect(signedOpt.status).toBe(200);
      expect(signedOpt.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(signedOpt.headers.get('Vary')).toBe('Origin');
    }

    for (const blockedOrigin of [
      'http://localhost:3000',
      'http://127.0.0.1:5173',
      'https://attacker.example',
    ]) {
      const blockedMedia = await handleAdminArtworkMediaRequest(
        new Request('https://medevquytqjeclzzdxzr.supabase.co/functions/v1/admin-artwork-media', {
          method: 'OPTIONS',
          headers: { Origin: blockedOrigin },
        }),
        { createClients: harness.createClients, allowedOrigin, isDevelopment: false }
      );
      expect(blockedMedia.status).toBe(403);
      expect(blockedMedia.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(blockedMedia.headers.get('Vary')).toBe('Origin');
    }
  });
});
