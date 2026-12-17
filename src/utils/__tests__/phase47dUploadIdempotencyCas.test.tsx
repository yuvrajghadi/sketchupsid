import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  replaceArtworkMediaWorkflow,
  retryArtworkCleanupWorkflow,
  uploadArtworkMediaWorkflow,
  type ArtworkStorageServiceClient,
  type DbArtworkImageRecord,
} from '../../../supabase/functions/_shared/artworkStorageWorkflow';
import { handleAdminArtworkMediaRequest } from '../../../supabase/functions/admin-artwork-media/index';
import type { ImageProcessorAdapter } from '../../../supabase/functions/_shared/imageProcessor';
import {
  ORIGINALS_ARTWORK_BUCKET,
  PUBLIC_ARTWORK_BUCKET,
} from '../../../supabase/functions/_shared/storagePolicy';
import {
  resetRepositoryProviderCache,
  setRepositoryProviderForTesting,
} from '../../repositories/provider';
import type { RepositoryProvider } from '../../repositories/interfaces';
import { SupabaseStorageRepository } from '../../repositories/supabase/supabaseStorageRepository';
import { createConflictError } from '../../repositories/errors';
import { ArtworkManager } from '../../components/admin/ArtworkManager';
import type { Artwork } from '../../types/artwork';

const ADMIN_A_UID = 'aaaaaaaa-47d1-4000-8000-000000000001';
const ADMIN_B_UID = 'aaaaaaaa-47d1-4000-8000-000000000002';
const ARTWORK_A_ID = 'bbbbbbbb-47d1-4000-8000-000000000001';
const ARTWORK_B_ID = 'bbbbbbbb-47d1-4000-8000-000000000002';
const OP_KEY_1 = 'cccccccc-47d1-4000-8000-000000000001';
const OP_KEY_2 = 'cccccccc-47d1-4000-8000-000000000002';
const IMG_1_ID = 'dddddddd-47d1-4000-8000-000000000001';

const VALID_JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_JPEG_ALT_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x41, 0x42, 0x43, 0x44]);
const VALID_WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x0c, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

function makeImageProcessor(): ImageProcessorAdapter {
  return {
    processArtworkUpload: vi.fn(async (input) => ({
      original: {
        bytes: input.originalBytes,
        mimeType: 'image/jpeg' as const,
        naturalWidth: 1200,
        naturalHeight: 900,
        orientation: 1,
        byteLength: input.originalBytes.byteLength,
      },
      display: {
        bytes: new Uint8Array(VALID_WEBP_BYTES),
        mimeType: 'image/webp' as const,
        width: 1200,
        height: 900,
        quality: 86,
      },
      thumbnail: {
        bytes: new Uint8Array(VALID_WEBP_BYTES),
        mimeType: 'image/webp' as const,
        width: 600,
        height: 450,
        quality: 80,
      },
      exifStripped: true,
    })),
  };
}

interface IdemStateRow {
  adminUserId: string;
  artworkId: string;
  idempotencyKey: string;
  payloadHash: string;
  status: 'in_progress' | 'completed' | 'failed';
  imageId: string | null;
  expiresAtMs: number;
  updatedAtMs: number;
}

function createRpcBackedStorageHarness(options?: {
  callerUserId?: string;
  failRemoveOnCall?: (paths: string[]) => boolean;
  onBeforeCasCommit?: () => Promise<void> | void;
}) {
  const callerUserId = options?.callerUserId ?? ADMIN_A_UID;
  const storedObjects = new Map<string, Uint8Array>();
  const artworkImages = new Map<string, DbArtworkImageRecord>();
  const idempotencyRows = new Map<string, IdemStateRow>();
  const auditLogs: Array<Record<string, unknown>> = [];

  const userClient = {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: callerUserId, email: 'artist@sidsartverse.test', aal: 'aal2' } },
        error: null,
      })),
      getSession: vi.fn(async () => ({
        data: { session: { user: { id: callerUserId } } },
        error: null,
      })),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(async () => ({
          data: { currentLevel: 'aal2', nextLevel: 'aal2' },
          error: null,
        })),
      },
    },
    rpc: vi.fn(async (fn: string) => ({
      data:
        fn === 'is_artist_admin' || fn === 'is_artist_admin_aal2'
          ? callerUserId === ADMIN_A_UID || callerUserId === ADMIN_B_UID
          : false,
      error: null,
    })),
  };

  const serviceClient = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, bytes: Uint8Array) => {
          const full = `${bucket}/${path}`;
          if (storedObjects.has(full)) {
            return { data: null, error: { message: 'Object already exists' } };
          }
          storedObjects.set(full, bytes);
          return { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          if (options?.failRemoveOnCall?.(paths)) {
            return { data: null, error: { message: 'Transient Storage remove timeout' } };
          }
          const deleted: Array<{ name: string }> = [];
          for (const p of paths) {
            const full = `${bucket}/${p}`;
            if (storedObjects.delete(full)) {
              deleted.push({ name: p });
            }
          }
          return { data: deleted, error: null };
        },
        createSignedUrl: async (path: string, expiresIn: number) => ({
          data: { signedUrl: `https://storage.local/${bucket}/${path}?ttl=${expiresIn}` },
          error: null,
        }),
      }),
    },
    from: (table: string) => {
      if (table === 'admin_users') {
        return {
          select: () => ({
            eq: (_c: string, id: string) => ({
              maybeSingle: async () => ({
                data: id === ADMIN_A_UID || id === ADMIN_B_UID
                  ? { id, role: 'artist_admin', is_active: true }
                  : null,
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'artworks') {
        return {
          select: () => ({
            eq: (_c: string, id: string) => ({
              maybeSingle: async () => ({
                data:
                  id === ARTWORK_A_ID || id === ARTWORK_B_ID
                    ? { id, title: `Artwork ${id.slice(-4)}` }
                    : null,
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'artwork_images') {
        return {
          select: () => ({
            eq: (_c: string, id: string) => ({
              maybeSingle: async () => ({
                data: artworkImages.get(id) ?? null,
                error: null,
              }),
            }),
          }),
          insert: (payload: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                const row: DbArtworkImageRecord = {
                  id: String(payload.id),
                  artwork_id: String(payload.artwork_id),
                  original_path: (payload.original_path as string) ?? null,
                  display_path: (payload.display_path as string) ?? null,
                  thumbnail_path: (payload.thumbnail_path as string) ?? null,
                  alt_text: (payload.alt_text as string) ?? null,
                  natural_width: (payload.natural_width as number) ?? null,
                  natural_height: (payload.natural_height as number) ?? null,
                  sort_order: Number(payload.sort_order ?? 0),
                  created_at: new Date().toISOString(),
                  version: 1,
                };
                artworkImages.set(row.id, row);
                return { data: row, error: null };
              },
            }),
          }),
          update: () => ({ eq: () => ({ select: () => ({ single: async () => ({ data: null, error: null }) }) }) }),
          delete: () => ({
            eq: async (_c: string, id: string) => {
              artworkImages.delete(id);
              return { error: null };
            },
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
      return {};
    },
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      if (fn === 'begin_artwork_upload_idempotency') {
        const key = `${args.p_admin_user_id}:${args.p_artwork_id}:${args.p_idempotency_key}`;
        const existing = idempotencyRows.get(key);
        const now = Date.now();
        if (!existing) {
          idempotencyRows.set(key, {
            adminUserId: String(args.p_admin_user_id),
            artworkId: String(args.p_artwork_id),
            idempotencyKey: String(args.p_idempotency_key),
            payloadHash: String(args.p_payload_hash),
            status: 'in_progress',
            imageId: null,
            expiresAtMs: now + 86_400_000,
            updatedAtMs: now,
          });
          return { data: [{ outcome: 'acquired' }], error: null };
        }
        if (existing.payloadHash !== String(args.p_payload_hash)) {
          return { data: [{ outcome: 'conflict' }], error: null };
        }
        if (existing.status === 'completed') {
          if (existing.expiresAtMs <= now) {
            return { data: [{ outcome: 'expired' }], error: null };
          }
          const img = existing.imageId ? artworkImages.get(existing.imageId) : undefined;
          if (!img || !img.original_path || !img.display_path || !img.thumbnail_path) {
            existing.status = 'failed';
            existing.updatedAtMs = now;
            return { data: [{ outcome: 'incomplete' }], error: null };
          }
          return {
            data: [
              {
                outcome: 'replay',
                image_id: img.id,
                artwork_id: img.artwork_id,
                original_path: img.original_path,
                display_path: img.display_path,
                thumbnail_path: img.thumbnail_path,
                alt_text: img.alt_text,
                natural_width: img.natural_width,
                natural_height: img.natural_height,
                sort_order: img.sort_order,
                created_at: img.created_at,
                version: img.version ?? 1,
              },
            ],
            error: null,
          };
        }
        if (existing.status === 'in_progress') {
          return { data: [{ outcome: 'in_progress' }], error: null };
        }
        existing.status = 'in_progress';
        existing.imageId = null;
        existing.updatedAtMs = now;
        return { data: [{ outcome: 'acquired' }], error: null };
      }

      if (fn === 'finalize_artwork_upload_idempotency') {
        const key = `${args.p_admin_user_id}:${args.p_artwork_id}:${args.p_idempotency_key}`;
        const idem = idempotencyRows.get(key);
        if (!idem || idem.status !== 'in_progress' || idem.payloadHash !== String(args.p_payload_hash)) {
          return { data: null, error: { code: '40001', message: 'IDEMPOTENCY_STATE_INVALID' } };
        }
        for (const existingImg of artworkImages.values()) {
          if (existingImg.artwork_id === args.p_artwork_id && existingImg.sort_order === 0 && (args.p_sort_order ?? 0) === 0) {
            return { data: null, error: { code: '23505', message: 'duplicate key artwork_images_primary_sort0_uidx' } };
          }
        }
        const row: DbArtworkImageRecord = {
          id: String(args.p_image_id),
          artwork_id: String(args.p_artwork_id),
          original_path: String(args.p_original_path),
          display_path: String(args.p_display_path),
          thumbnail_path: String(args.p_thumbnail_path),
          alt_text: (args.p_alt_text as string) ?? null,
          natural_width: (args.p_natural_width as number) ?? null,
          natural_height: (args.p_natural_height as number) ?? null,
          sort_order: Number(args.p_sort_order ?? 0),
          created_at: new Date().toISOString(),
          version: 1,
        };
        artworkImages.set(row.id, row);
        idem.status = 'completed';
        idem.imageId = row.id;
        idem.updatedAtMs = Date.now();
        return { data: [row], error: null };
      }

      if (fn === 'fail_artwork_upload_idempotency') {
        const key = `${args.p_admin_user_id}:${args.p_artwork_id}:${args.p_idempotency_key}`;
        const idem = idempotencyRows.get(key);
        if (idem && idem.status === 'in_progress' && idem.payloadHash === String(args.p_payload_hash)) {
          idem.status = 'failed';
          idem.updatedAtMs = Date.now();
          return { data: true, error: null };
        }
        return { data: false, error: null };
      }

      if (fn === 'commit_artwork_image_replacement') {
        if (options?.onBeforeCasCommit) {
          await options.onBeforeCasCommit();
        }
        const img = artworkImages.get(String(args.p_image_id));
        if (!img) {
          return { data: null, error: { code: 'P0002', message: 'ARTWORK_IMAGE_NOT_FOUND' } };
        }
        if (
          args.p_expected_version != null &&
          (img.version ?? 1) !== Number(args.p_expected_version)
        ) {
          return {
            data: null,
            error: { code: '40001', message: 'CONCURRENT_MODIFICATION: version mismatch' },
          };
        }
        if (
          args.p_expected_display_path != null &&
          img.display_path !== String(args.p_expected_display_path)
        ) {
          return {
            data: null,
            error: { code: '40001', message: 'CONCURRENT_MODIFICATION: display_path mismatch' },
          };
        }
        const oldOrig = img.original_path;
        const oldDisp = img.display_path;
        const oldThumb = img.thumbnail_path;
        const next: DbArtworkImageRecord = {
          ...img,
          original_path: String(args.p_new_original_path),
          display_path: String(args.p_new_display_path),
          thumbnail_path: String(args.p_new_thumbnail_path),
          alt_text: (args.p_alt_text as string | null) ?? img.alt_text,
          natural_width: (args.p_natural_width as number | null) ?? img.natural_width,
          natural_height: (args.p_natural_height as number | null) ?? img.natural_height,
          version: (img.version ?? 1) + 1,
        };
        artworkImages.set(next.id, next);
        return {
          data: [
            {
              ...next,
              old_original_path: oldOrig,
              old_display_path: oldDisp,
              old_thumbnail_path: oldThumb,
            },
          ],
          error: null,
        };
      }

      if (fn === 'find_referenced_artwork_paths') {
        const candidates = (args.p_paths as string[]) ?? [];
        const matched: Array<{ referenced_path: string }> = [];
        for (const candidate of candidates) {
          for (const row of artworkImages.values()) {
            if (
              row.original_path === candidate ||
              row.display_path === candidate ||
              row.thumbnail_path === candidate
            ) {
              matched.push({ referenced_path: candidate });
              break;
            }
          }
        }
        return { data: matched, error: null };
      }

      return { data: null, error: { message: `Unknown RPC ${fn}` } };
    },
  };

  return {
    callerUserId,
    storedObjects,
    artworkImages,
    idempotencyRows,
    auditLogs,
    createClients: () => ({
      userClient: userClient as unknown as never,
      serviceClient: serviceClient as unknown as ArtworkStorageServiceClient,
      requireAal2: true,
    }),
    userClient: userClient as unknown as never,
    serviceClient: serviceClient as unknown as ArtworkStorageServiceClient,
  };
}

function makeUploadMultipartRequest(fields: {
  artworkId: string;
  idempotencyKey?: string;
  altText?: string;
  bytes?: Uint8Array;
}): Request {
  const boundary = '----Phase47dBoundary987654';
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];

  const appendText = (name: string, value: string) => {
    chunks.push(
      enc.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
      )
    );
  };
  const appendFile = (name: string, filename: string, type: string, bytes: Uint8Array) => {
    chunks.push(
      enc.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`
      )
    );
    chunks.push(bytes);
    chunks.push(enc.encode('\r\n'));
  };

  appendText('action', 'upload');
  appendText('artworkId', fields.artworkId);
  if (fields.idempotencyKey) appendText('idempotencyKey', fields.idempotencyKey);
  if (fields.altText !== undefined) appendText('altText', fields.altText);
  appendFile('original', 'painting.jpg', 'image/jpeg', fields.bytes ?? VALID_JPEG_BYTES);
  appendFile('display', 'display.webp', 'image/webp', VALID_WEBP_BYTES);
  appendFile('thumbnail', 'thumb.webp', 'image/webp', VALID_WEBP_BYTES);
  chunks.push(enc.encode(`--${boundary}--\r\n`));

  const totalLen = chunks.reduce((s, c) => s + c.byteLength, 0);
  const body = new Uint8Array(totalLen);
  let off = 0;
  for (const chunk of chunks) {
    body.set(chunk, off);
    off += chunk.byteLength;
  }

  return new Request('https://edge.local/admin-artwork-media', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer valid-admin-jwt',
      Origin: 'http://localhost:5173',
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    body: body.buffer,
  });
}

function mockBrowserWebpCanvas() {
  const origFileReader = globalThis.FileReader;
  const origImage = globalThis.Image;

  class MockFileReader {
    result: string | null = null;
    onload: (() => void) | null = null;
    readAsDataURL() {
      this.result = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
      queueMicrotask(() => this.onload?.());
    }
  }

  class MockImage {
    naturalWidth = 1200;
    naturalHeight = 900;
    width = 1200;
    height = 900;
    onload: (() => void) | null = null;
    set src(_v: string) {
      queueMicrotask(() => this.onload?.());
    }
  }

  globalThis.FileReader = MockFileReader as unknown as typeof FileReader;
  globalThis.Image = MockImage as unknown as typeof Image;

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    drawImage: vi.fn(),
  })) as unknown as HTMLCanvasElement['getContext']);

  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
    cb(new Blob([VALID_WEBP_BYTES], { type: 'image/webp' }));
  });

  return () => {
    globalThis.FileReader = origFileReader;
    globalThis.Image = origImage;
  };
}

describe('Phase 4.7D — Artwork Upload Idempotency, CAS Concurrency & Cleanup Observability', () => {
  let restoreCanvas: (() => void) | null = null;
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    restoreCanvas = mockBrowserWebpCanvas();
    resetRepositoryProviderCache();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:mock-preview');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
    restoreCanvas?.();
    restoreCanvas = null;
    vi.restoreAllMocks();
    resetRepositoryProviderCache();
  });

  it('C-01: deduplicates identical retry with HTTP 200, rejects changed payload with 409 IDEMPOTENCY_CONFLICT, and scopes per artwork/admin', async () => {
    const harness = createRpcBackedStorageHarness();
    const processor = makeImageProcessor();
    let seq = 0;

    // 1. Initial upload (201, deduplicated: false)
    const req1 = makeUploadMultipartRequest({
      artworkId: ARTWORK_A_ID,
      idempotencyKey: OP_KEY_1,
      altText: 'Monsoon Echoes',
    });
    const res1 = await handleAdminArtworkMediaRequest(req1, {
      createClients: () => ({
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
        requireAal2: true,
      }),
      imageProcessor: processor,
      isDevelopment: true,
    });
    expect(res1.status).toBe(201);
    const body1 = await res1.json();
    expect(body1.deduplicated).toBe(false);
    expect(harness.artworkImages.size).toBe(1);
    expect(harness.storedObjects.size).toBe(3);

    // 2. Identical retry (lost-response recovery) -> 200 deduplicated: true, no duplicate files/rows
    const res2 = await handleAdminArtworkMediaRequest(
      makeUploadMultipartRequest({
        artworkId: ARTWORK_A_ID,
        idempotencyKey: OP_KEY_1,
        altText: 'Monsoon Echoes',
      }),
      {
        createClients: harness.createClients,
        imageProcessor: processor,
        isDevelopment: true,
      }
    );
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.deduplicated).toBe(true);
    expect(body2.image.id).toBe(body1.image.id);
    expect(harness.artworkImages.size).toBe(1);
    expect(harness.storedObjects.size).toBe(3);

    // 3. Different payload with same idempotencyKey -> 409 IDEMPOTENCY_CONFLICT
    const resConflict = await handleAdminArtworkMediaRequest(
      makeUploadMultipartRequest({
        artworkId: ARTWORK_A_ID,
        idempotencyKey: OP_KEY_1,
        altText: 'Monsoon Echoes',
        bytes: VALID_JPEG_ALT_BYTES,
      }),
      {
        createClients: harness.createClients,
        imageProcessor: processor,
        isDevelopment: true,
      }
    );
    expect(resConflict.status).toBe(409);
    expect(await resConflict.json()).toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

    // 4. Same idempotencyKey on DIFFERENT artwork -> succeeds independently (201)
    const resOtherArtwork = await uploadArtworkMediaWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
        imageProcessor: processor,
        uuidGenerator: () => `eeeeeeee-47d1-4000-8000-00000000000${++seq}`,
        requireAal2: true,
      },
      {
        artworkId: ARTWORK_B_ID,
        originalBytes: VALID_JPEG_BYTES,
        declaredMime: 'image/jpeg',
        altText: 'Second Canvas',
        idempotencyKey: OP_KEY_1,
        preEncodedDerivatives: {
          displayBytes: VALID_WEBP_BYTES,
          displayDeclaredMime: 'image/webp',
          thumbnailBytes: VALID_WEBP_BYTES,
          thumbnailDeclaredMime: 'image/webp',
        },
      }
    );
    expect(resOtherArtwork.deduplicated).toBe(false);
    expect(harness.artworkImages.size).toBe(2);

    // 5. Incomplete DB state: if DB row is missing, retry NEVER returns deduplicated success
    harness.artworkImages.delete(body1.image.id);
    await expect(
      uploadArtworkMediaWorkflow(
        {
          authorizationHeader: 'Bearer valid-admin-jwt',
          userClient: harness.userClient,
          serviceClient: harness.serviceClient,
          imageProcessor: processor,
          requireAal2: true,
        },
        {
          artworkId: ARTWORK_A_ID,
          originalBytes: VALID_JPEG_BYTES,
          declaredMime: 'image/jpeg',
          altText: 'Monsoon Echoes',
          idempotencyKey: OP_KEY_1,
          preEncodedDerivatives: {
            displayBytes: VALID_WEBP_BYTES,
            displayDeclaredMime: 'image/webp',
            thumbnailBytes: VALID_WEBP_BYTES,
            thumbnailDeclaredMime: 'image/webp',
          },
        }
      )
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_INCOMPLETE', status: 409 });

    // 6. Expired idempotency key never returns stale cached result
    const idemRow = harness.idempotencyRows.get(`${ADMIN_A_UID}:${ARTWORK_B_ID}:${OP_KEY_1}`)!;
    idemRow.expiresAtMs = Date.now() - 10_000;
    await expect(
      uploadArtworkMediaWorkflow(
        {
          authorizationHeader: 'Bearer valid-admin-jwt',
          userClient: harness.userClient,
          serviceClient: harness.serviceClient,
          imageProcessor: processor,
          requireAal2: true,
        },
        {
          artworkId: ARTWORK_B_ID,
          originalBytes: VALID_JPEG_BYTES,
          declaredMime: 'image/jpeg',
          altText: 'Second Canvas',
          idempotencyKey: OP_KEY_1,
          preEncodedDerivatives: {
            displayBytes: VALID_WEBP_BYTES,
            displayDeclaredMime: 'image/webp',
            thumbnailBytes: VALID_WEBP_BYTES,
            thumbnailDeclaredMime: 'image/webp',
          },
        }
      )
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_EXPIRED', status: 409 });
  });

  it('C-02: rejects concurrent/stale replacement with 409 CONCURRENT_MODIFICATION, rolls back ONLY loser uploads, and preserves winner media', async () => {
    const processor = makeImageProcessor();
    let winnerId = '11111111-47d1-4000-8000-000000000001';
    const loserId = '22222222-47d1-4000-8000-000000000002';

    const harness = createRpcBackedStorageHarness({
      onBeforeCasCommit: () => {
        // Simulate another admin winning right before this second caller reaches commit
      },
    });

    await uploadArtworkMediaWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
        imageProcessor: processor,
        uuidGenerator: () => IMG_1_ID,
        requireAal2: true,
      },
      {
        artworkId: ARTWORK_A_ID,
        originalBytes: VALID_JPEG_BYTES,
        declaredMime: 'image/jpeg',
        preEncodedDerivatives: {
          displayBytes: VALID_WEBP_BYTES,
          displayDeclaredMime: 'image/webp',
          thumbnailBytes: VALID_WEBP_BYTES,
          thumbnailDeclaredMime: 'image/webp',
        },
      }
    );

    const initialDisplayPath = `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`;
    // Caller 1 succeeds against version 1
    const winRes = await replaceArtworkMediaWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
        imageProcessor: processor,
        uuidGenerator: () => winnerId,
        requireAal2: true,
      },
      {
        imageId: IMG_1_ID,
        originalBytes: VALID_JPEG_BYTES,
        declaredMime: 'image/jpeg',
        expectedVersion: 1,
        expectedDisplayPath: initialDisplayPath,
        preEncodedDerivatives: {
          displayBytes: VALID_WEBP_BYTES,
          displayDeclaredMime: 'image/webp',
          thumbnailBytes: VALID_WEBP_BYTES,
          thumbnailDeclaredMime: 'image/webp',
        },
      }
    );
    expect(winRes.image.version).toBe(2);
    expect(harness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/artworks/${ARTWORK_A_ID}/${winnerId}/display.webp`)).toBe(true);

    // Caller 2 sends stale version=1 -> immediate 409 CONCURRENT_MODIFICATION before touching Storage
    await expect(
      replaceArtworkMediaWorkflow(
        {
          authorizationHeader: 'Bearer valid-admin-jwt',
          userClient: harness.userClient,
          serviceClient: harness.serviceClient,
          imageProcessor: processor,
          uuidGenerator: () => loserId,
          requireAal2: true,
        },
        {
          imageId: IMG_1_ID,
          originalBytes: VALID_JPEG_BYTES,
          declaredMime: 'image/jpeg',
          expectedVersion: 1,
          expectedDisplayPath: initialDisplayPath,
          preEncodedDerivatives: {
            displayBytes: VALID_WEBP_BYTES,
            displayDeclaredMime: 'image/webp',
            thumbnailBytes: VALID_WEBP_BYTES,
            thumbnailDeclaredMime: 'image/webp',
          },
        }
      )
    ).rejects.toMatchObject({ code: 'CONCURRENT_MODIFICATION', status: 409 });

    // Simulate race AFTER upload succeeded (commit-time CAS conflict): loser uploads must roll back cleanly, winner intact
    const raceHarness = createRpcBackedStorageHarness({
      onBeforeCasCommit: () => {
        const current = raceHarness.artworkImages.get(IMG_1_ID)!;
        if ((current.version ?? 1) === 1) {
          // Mutate row right before CAS commit to simulate concurrent winner finishing mid-upload
          raceHarness.artworkImages.set(IMG_1_ID, {
            ...current,
            version: 2,
            display_path: `artworks/${ARTWORK_A_ID}/${winnerId}/display.webp`,
            thumbnail_path: `artworks/${ARTWORK_A_ID}/${winnerId}/thumb.webp`,
            original_path: `originals/${ARTWORK_A_ID}/${winnerId}.jpg`,
          });
          raceHarness.storedObjects.set(
            `${PUBLIC_ARTWORK_BUCKET}/artworks/${ARTWORK_A_ID}/${winnerId}/display.webp`,
            VALID_WEBP_BYTES
          );
        }
      },
    });
    raceHarness.artworkImages.set(IMG_1_ID, {
      id: IMG_1_ID,
      artwork_id: ARTWORK_A_ID,
      original_path: `originals/${ARTWORK_A_ID}/${IMG_1_ID}.jpg`,
      display_path: initialDisplayPath,
      thumbnail_path: `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/thumb.webp`,
      alt_text: 'Initial',
      natural_width: 1200,
      natural_height: 900,
      sort_order: 0,
      version: 1,
    });

    await expect(
      replaceArtworkMediaWorkflow(
        {
          authorizationHeader: 'Bearer valid-admin-jwt',
          userClient: raceHarness.userClient,
          serviceClient: raceHarness.serviceClient,
          imageProcessor: processor,
          uuidGenerator: () => loserId,
          requireAal2: true,
        },
        {
          imageId: IMG_1_ID,
          originalBytes: VALID_JPEG_BYTES,
          declaredMime: 'image/jpeg',
          expectedVersion: 1,
          expectedDisplayPath: initialDisplayPath,
          preEncodedDerivatives: {
            displayBytes: VALID_WEBP_BYTES,
            displayDeclaredMime: 'image/webp',
            thumbnailBytes: VALID_WEBP_BYTES,
            thumbnailDeclaredMime: 'image/webp',
          },
        }
      )
    ).rejects.toMatchObject({ code: 'CONCURRENT_MODIFICATION', status: 409 });

    // Loser files rolled back; winner file untouched
    expect(raceHarness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/artworks/${ARTWORK_A_ID}/${loserId}/display.webp`)).toBe(false);
    expect(raceHarness.storedObjects.has(`${ORIGINALS_ARTWORK_BUCKET}/originals/${ARTWORK_A_ID}/${loserId}.jpg`)).toBe(false);
    expect(raceHarness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/artworks/${ARTWORK_A_ID}/${winnerId}/display.webp`)).toBe(true);
  });

  it('C-03: surfaces cleanupWarnings & failedCleanupPaths on replacement, and retryArtworkCleanup skips referenced paths while removing superseded objects', async () => {
    const processor = makeImageProcessor();
    let allowRemove = false;
    const harness = createRpcBackedStorageHarness({
      failRemoveOnCall: () => !allowRemove,
    });

    await uploadArtworkMediaWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
        imageProcessor: processor,
        uuidGenerator: () => IMG_1_ID,
        requireAal2: true,
      },
      {
        artworkId: ARTWORK_A_ID,
        originalBytes: VALID_JPEG_BYTES,
        declaredMime: 'image/jpeg',
        preEncodedDerivatives: {
          displayBytes: VALID_WEBP_BYTES,
          displayDeclaredMime: 'image/webp',
          thumbnailBytes: VALID_WEBP_BYTES,
          thumbnailDeclaredMime: 'image/webp',
        },
      }
    );

    const newImgUuid = '33333333-47d1-4000-8000-000000000003';
    const replaceRes = await replaceArtworkMediaWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
        imageProcessor: processor,
        uuidGenerator: () => newImgUuid,
        requireAal2: true,
      },
      {
        imageId: IMG_1_ID,
        originalBytes: VALID_JPEG_BYTES,
        declaredMime: 'image/jpeg',
        expectedVersion: 1,
        expectedDisplayPath: `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`,
        preEncodedDerivatives: {
          displayBytes: VALID_WEBP_BYTES,
          displayDeclaredMime: 'image/webp',
          thumbnailBytes: VALID_WEBP_BYTES,
          thumbnailDeclaredMime: 'image/webp',
        },
      }
    );

    expect(replaceRes.image.version).toBe(2);
    expect(replaceRes.cleanupWarnings.length).toBeGreaterThan(0);
    expect(replaceRes.failedCleanupPaths).toEqual(
      expect.arrayContaining([
        `originals/${ARTWORK_A_ID}/${IMG_1_ID}.jpg`,
        `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`,
        `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/thumb.webp`,
      ])
    );

    // Non-artwork / editorial paths must be rejected cleanly by retryArtworkCleanupWorkflow
    await expect(
      retryArtworkCleanupWorkflow(
        {
          authorizationHeader: 'Bearer valid-admin-jwt',
          userClient: harness.userClient,
          serviceClient: harness.serviceClient,
          requireAal2: true,
        },
        { paths: [`journal/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`] }
      )
    ).rejects.toMatchObject({ code: 'INVALID_CLEANUP_PATH', status: 400 });

    // Even if an admin accidentally sends the ACTIVE path alongside superseded paths, reference lookup protects it
    allowRemove = true;
    const activeDisplay = `artworks/${ARTWORK_A_ID}/${newImgUuid}/display.webp`;
    const retryRes = await retryArtworkCleanupWorkflow(
      {
        authorizationHeader: 'Bearer valid-admin-jwt',
        userClient: harness.userClient,
        serviceClient: harness.serviceClient,
        requireAal2: true,
      },
      {
        paths: [
          ...replaceRes.failedCleanupPaths,
          activeDisplay,
        ],
      }
    );

    expect(retryRes.skippedReferencedPaths).toEqual([activeDisplay]);
    expect(retryRes.cleanedPaths).toHaveLength(3);
    expect(retryRes.remainingFailedPaths).toEqual([]);
    expect(harness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/${activeDisplay}`)).toBe(true);
    expect(harness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`)).toBe(false);
  });

  it('SupabaseStorageRepository propagates idempotencyKey, CAS fields, cleanupWarnings, and validates retry cleanup paths', async () => {
    const invokeMock = vi.fn(async (fnName: string, opts: { body: unknown }) => {
      expect(fnName).toBe('admin-artwork-media');
      if (opts.body instanceof FormData) {
        const action = opts.body.get('action');
        if (action === 'upload') {
          expect(opts.body.get('idempotencyKey')).toBe(OP_KEY_2);
          return {
            data: {
              image: {
                id: IMG_1_ID,
                artwork_id: ARTWORK_A_ID,
                display_path: `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`,
                thumbnail_path: `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/thumb.webp`,
                version: 1,
              },
              uploadedPaths: {
                displayPath: `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`,
                thumbnailPath: `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/thumb.webp`,
              },
              deduplicated: true,
            },
            error: null,
          };
        }
        if (action === 'replace') {
          expect(opts.body.get('expectedVersion')).toBe('3');
          expect(opts.body.get('expectedDisplayPath')).toBe(
            `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`
          );
          return {
            data: {
              image: {
                id: IMG_1_ID,
                artwork_id: ARTWORK_A_ID,
                display_path: `artworks/${ARTWORK_A_ID}/44444444-47d1-4000-8000-000000000004/display.webp`,
                thumbnail_path: `artworks/${ARTWORK_A_ID}/44444444-47d1-4000-8000-000000000004/thumb.webp`,
                version: 4,
              },
              cleanupWarnings: ['Failed removing artwork-public:old'],
              failedCleanupPaths: [`artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`],
            },
            error: null,
          };
        }
      }
      return {
        data: {
          cleanedPaths: [`artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`],
          skippedReferencedPaths: [],
          remainingWarnings: [],
          remainingFailedPaths: [],
        },
        error: null,
      };
    });

    const mockSupabase = {
      functions: { invoke: invokeMock },
      storage: {
        from: () => ({
          getPublicUrl: (p: string) => ({ data: { publicUrl: `https://cdn.example/artwork-public/${p}` } }),
        }),
      },
    } as unknown as SupabaseClient;

    const repo = new SupabaseStorageRepository(mockSupabase);

    const up = await repo.uploadArtworkMedia({
      artworkId: ARTWORK_A_ID,
      originalFile: new Blob([VALID_JPEG_BYTES], { type: 'image/jpeg' }),
      displayWebp: new Blob([VALID_WEBP_BYTES], { type: 'image/webp' }),
      thumbnailWebp: new Blob([VALID_WEBP_BYTES], { type: 'image/webp' }),
      idempotencyKey: OP_KEY_2,
    });
    expect(up.deduplicated).toBe(true);
    expect(up.version).toBe(1);

    const rep = await repo.replaceArtworkMedia({
      imageId: IMG_1_ID,
      originalFile: new Blob([VALID_JPEG_BYTES], { type: 'image/jpeg' }),
      displayWebp: new Blob([VALID_WEBP_BYTES], { type: 'image/webp' }),
      thumbnailWebp: new Blob([VALID_WEBP_BYTES], { type: 'image/webp' }),
      expectedVersion: 3,
      expectedDisplayPath: `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`,
    });
    expect(rep.version).toBe(4);
    expect(rep.cleanupWarnings).toEqual(['Failed removing artwork-public:old']);
    expect(rep.failedCleanupPaths).toEqual([`artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`]);

    await expect(
      repo.retryArtworkMediaCleanup(['../etc/passwd'])
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const cleanupRes = await repo.retryArtworkMediaCleanup(rep.failedCleanupPaths!);
    expect(cleanupRes.cleanedPaths).toEqual([`artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`]);
  });

  it('ArtworkManager UI reuses stable idempotencyKey across failed upload retries, handles 409 stale conflicts by refreshing, and surfaces Retry Cleanup notice', async () => {
    const capturedKeys: string[] = [];
    let uploadAttempts = 0;
    const staleOldUrl = `https://cdn.example/storage/v1/object/public/artwork-public/artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`;
    const refreshedUrl = `https://cdn.example/storage/v1/object/public/artwork-public/artworks/${ARTWORK_A_ID}/99999999-47d1-4000-8000-000000000009/display.webp`;

    let catalogue: Artwork[] = [];
    let staleMode = false;

    const retryCleanupMock = vi.fn(async (paths: string[]) => ({
      cleanedPaths: paths,
      skippedReferencedPaths: [],
      remainingWarnings: [],
      remainingFailedPaths: [],
    }));

    const provider: RepositoryProvider = {
      kind: 'supabase',
      artworks: {
        getAll: vi.fn(async () => catalogue),
        getById: vi.fn(async (id: string) => catalogue.find((a) => a.id === id) ?? null),
        create: vi.fn(async (input) => {
          const item: Artwork = {
            ...input,
            id: ARTWORK_A_ID,
            slug: input.slug || 'retry-test-work',
          };
          catalogue = [item];
          return item;
        }),
        update: vi.fn(async (id, patch) => {
          const idx = catalogue.findIndex((a) => a.id === id);
          const updated = { ...catalogue[idx], ...patch } as Artwork;
          catalogue[idx] = updated;
          return updated;
        }),
        delete: vi.fn(async () => true),
      } as unknown as RepositoryProvider['artworks'],
      frames: {} as RepositoryProvider['frames'],
      journal: {} as RepositoryProvider['journal'],
      settings: {} as RepositoryProvider['settings'],
      inquiries: {} as RepositoryProvider['inquiries'],
      inventory: {} as RepositoryProvider['inventory'],
      orders: {} as RepositoryProvider['orders'],
      customers: {} as RepositoryProvider['customers'],
      storage: {
        resolvePublicUrl: (p) => p ?? '',
        getOriginalSignedUrl: vi.fn(),
        uploadArtworkMedia: vi.fn(async (params) => {
          if (params.idempotencyKey) capturedKeys.push(params.idempotencyKey);
          uploadAttempts += 1;
          if (uploadAttempts === 1) {
            throw new Error('502 Bad Gateway after server commit');
          }
          const updated = {
            ...catalogue[0],
            imageUrl: staleOldUrl,
            primaryImageId: IMG_1_ID,
            primaryImageVersion: 1,
          };
          catalogue = [updated];
          return {
            imageId: IMG_1_ID,
            artworkId: ARTWORK_A_ID,
            displayUrl: staleOldUrl,
            thumbnailUrl: staleOldUrl,
            version: 1,
            deduplicated: true,
          };
        }),
        replaceArtworkMedia: vi.fn(async (params) => {
          if (staleMode) {
            expect(params.expectedVersion).toBe(1);
            expect(params.expectedDisplayPath).toBe(
              `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/display.webp`
            );
            catalogue = [
              {
                ...catalogue[0],
                imageUrl: refreshedUrl,
                primaryImageVersion: 2,
              },
            ];
            throw createConflictError('Concurrent modification', {
              edgeCode: 'CONCURRENT_MODIFICATION',
            });
          }
          expect(params.expectedVersion).toBe(2);
          catalogue = [
            {
              ...catalogue[0],
              imageUrl: refreshedUrl,
              primaryImageVersion: 3,
            },
          ];
          return {
            imageId: IMG_1_ID,
            artworkId: ARTWORK_A_ID,
            displayUrl: refreshedUrl,
            thumbnailUrl: refreshedUrl,
            version: 3,
            cleanupWarnings: ['Failed removing artwork-public:old-thumb'],
            failedCleanupPaths: [`artworks/${ARTWORK_A_ID}/${IMG_1_ID}/thumb.webp`],
          };
        }),
        uploadEditorialMedia: vi.fn(),
        deleteArtworkMedia: vi.fn(),
        retryArtworkMediaCleanup: retryCleanupMock,
      },
      getHealth: vi.fn(async () => ({
        provider: 'supabase' as const,
        configured: true,
        persistedToLocalStorage: false,
        estimatedBytesUsed: 0,
        quotaWarning: null,
      })),
    };

    setRepositoryProviderForTesting(provider);

    const hostContainer = document.createElement('div');
    container = hostContainer;
    document.body.appendChild(hostContainer);
    root = createRoot(hostContainer);

    await act(async () => {
      root!.render(
        <MemoryRouter>
          <ArtworkManager />
        </MemoryRouter>
      );
    });

    // 1. Open Create Artwork modal, fill title + select file, submit -> fails first time
    const addBtn = Array.from(hostContainer.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add Artwork')
    )!;
    await act(async () => {
      addBtn.click();
    });

    const titleInput = hostContainer.querySelector('input[type="text"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(titleInput, 'Solstice Horizon');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      titleInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const fileInput = hostContainer.querySelector('input[type="file"]') as HTMLInputElement;
    const uploadFile = new File([new Uint8Array(VALID_JPEG_BYTES).buffer], 'solstice.jpg', {
      type: 'image/jpeg',
    });
    await act(async () => {
      Object.defineProperty(fileInput, 'files', { value: [uploadFile], configurable: true });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const formEl = hostContainer.querySelector('form')!;
    await act(async () => {
      formEl.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(hostContainer.textContent).toContain('image upload failed');

    // Retry submit -> MUST reuse exact same idempotencyKey and NOT duplicate create()
    await act(async () => {
      formEl.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(provider.artworks.create).toHaveBeenCalledTimes(1);
    expect(capturedKeys).toHaveLength(2);
    expect(capturedKeys[0]).toBe(capturedKeys[1]);
    expect(capturedKeys[0]).toMatch(/^[0-9a-f-]{36}$/i);

    // 2. Edit artwork, trigger stale replacement 409 conflict -> refreshes catalogue to v2 and explains clearly
    staleMode = true;
    const editBtn = Array.from(hostContainer.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Edit'
    ) as HTMLButtonElement;
    await act(async () => {
      editBtn.click();
    });

    const editFileInput = hostContainer.querySelector('input[type="file"]') as HTMLInputElement;
    const nextFile = new File([new Uint8Array(VALID_JPEG_ALT_BYTES).buffer], 'v2.jpg', {
      type: 'image/jpeg',
    });
    await act(async () => {
      Object.defineProperty(editFileInput, 'files', { value: [nextFile], configurable: true });
      editFileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await act(async () => {
      hostContainer
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(hostContainer.textContent).toContain('Image replacement conflict');

    // 3. Re-select file with refreshed version=2 -> succeeds with cleanup warning & Retry Cleanup button
    staleMode = false;
    await act(async () => {
      Object.defineProperty(editFileInput, 'files', { value: [nextFile], configurable: true });
      editFileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      hostContainer
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(hostContainer.textContent).toContain('cleanup of superseded storage files was incomplete');
    const retryCleanupBtn = Array.from(hostContainer.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry Cleanup')
    )!;
    await act(async () => {
      retryCleanupBtn.click();
    });

    expect(retryCleanupMock).toHaveBeenCalledWith([
      `artworks/${ARTWORK_A_ID}/${IMG_1_ID}/thumb.webp`,
    ]);
    expect(hostContainer.textContent).not.toContain('cleanup of superseded storage files was incomplete');
  });
});
