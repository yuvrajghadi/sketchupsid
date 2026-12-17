import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  replaceArtworkMediaWorkflow,
  type ArtworkStorageServiceClient,
  type DbArtworkImageRecord,
} from '../../../supabase/functions/_shared/artworkStorageWorkflow';
import { handleAdminArtworkMediaRequest } from '../../../supabase/functions/admin-artwork-media/index';
import type { ImageProcessorAdapter } from '../../../supabase/functions/_shared/imageProcessor';
import { PUBLIC_ARTWORK_BUCKET } from '../../../supabase/functions/_shared/storagePolicy';
import {
  resetRepositoryProviderCache,
  setRepositoryProviderForTesting,
} from '../../repositories/provider';
import type { RepositoryProvider } from '../../repositories/interfaces';
import { SupabaseArtworkRepository } from '../../repositories/supabase/supabaseCoreRepositories';
import { SupabaseStorageRepository } from '../../repositories/supabase/supabaseStorageRepository';
import { ArtworkManager } from '../../components/admin/ArtworkManager';
import type { Artwork } from '../../types/artwork';

const ADMIN_UID = 'aaaaaaaa-47f1-4000-8000-000000000001';
const ARTWORK_ID = 'bbbbbbbb-47f1-4000-8000-000000000001';
const IMAGE_ID = 'dddddddd-47f1-4000-8000-000000000001';
const NEXT_UUID = 'eeeeeeee-47f1-4000-8000-000000000002';

const VALID_JPEG_1 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_JPEG_2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x50, 0x49, 0x43, 0x32]);
const VALID_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x0c, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

function makeProcessor(): ImageProcessorAdapter {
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
        bytes: new Uint8Array(VALID_WEBP),
        mimeType: 'image/webp' as const,
        width: 1200,
        height: 900,
        quality: 86,
      },
      thumbnail: {
        bytes: new Uint8Array(VALID_WEBP),
        mimeType: 'image/webp' as const,
        width: 600,
        height: 450,
        quality: 80,
      },
      exifStripped: true,
    })),
  };
}

function makeReplaceMultipartRequest(fields: Record<string, string | undefined>): Request {
  const boundary = '----Phase47fReplaceBoundary';
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];

  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    chunks.push(
      enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
    );
  }
  const addFile = (name: string, filename: string, type: string, bytes: Uint8Array) => {
    chunks.push(
      enc.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`
      )
    );
    chunks.push(bytes);
    chunks.push(enc.encode('\r\n'));
  };
  addFile('original', 'work.jpg', 'image/jpeg', VALID_JPEG_1);
  addFile('display', 'display.webp', 'image/webp', VALID_WEBP);
  addFile('thumbnail', 'thumb.webp', 'image/webp', VALID_WEBP);
  chunks.push(enc.encode(`--${boundary}--\r\n`));

  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const body = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    body.set(c, off);
    off += c.byteLength;
  }

  return new Request('https://edge.local/admin-artwork-media', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer admin-jwt',
      Origin: 'http://localhost:5173',
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    body: body.buffer,
  });
}

function createStrictWorkflowHarness() {
  const storedObjects = new Map<string, Uint8Array>();
  const currentPath = `artworks/${ARTWORK_ID}/${IMAGE_ID}/display.webp`;
  let dbImage: DbArtworkImageRecord = {
    id: IMAGE_ID,
    artwork_id: ARTWORK_ID,
    original_path: `originals/${ARTWORK_ID}/${IMAGE_ID}.jpg`,
    display_path: currentPath,
    thumbnail_path: `artworks/${ARTWORK_ID}/${IMAGE_ID}/thumb.webp`,
    alt_text: 'Phase 4.7F',
    natural_width: 1200,
    natural_height: 900,
    sort_order: 0,
    version: 2,
  };
  storedObjects.set(`${PUBLIC_ARTWORK_BUCKET}/${currentPath}`, VALID_WEBP);

  const userClient = {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: ADMIN_UID, email: 'admin@sidsartverse.test', aal: 'aal2' } },
        error: null,
      })),
      getSession: vi.fn(async () => ({
        data: { session: { user: { id: ADMIN_UID } } },
        error: null,
      })),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(async () => ({
          data: { currentLevel: 'aal2', nextLevel: 'aal2' },
          error: null,
        })),
      },
    },
    rpc: vi.fn(async () => ({ data: true, error: null })),
  };

  const serviceClient = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, bytes: Uint8Array) => {
          storedObjects.set(`${bucket}/${path}`, bytes);
          return { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          for (const p of paths) storedObjects.delete(`${bucket}/${p}`);
          return { data: paths.map((p) => ({ name: p })), error: null };
        },
        createSignedUrl: async (path: string) => ({
          data: { signedUrl: `https://storage.local/${bucket}/${path}` },
          error: null,
        }),
      }),
    },
    from: (table: string) => {
      if (table === 'admin_users') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: ADMIN_UID, role: 'artist_admin', is_active: true },
                error: null,
              }),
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
        };
      }
      if (table === 'audit_logs') {
        return { insert: async () => ({ error: null }) };
      }
      return {};
    },
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'commit_artwork_image_replacement') {
        if (args.p_expected_version == null || args.p_expected_display_path == null) {
          return { data: null, error: { code: '23514', message: 'MISSING_CAS_PRECONDITION' } };
        }
        if (
          dbImage.version !== Number(args.p_expected_version) ||
          dbImage.display_path !== String(args.p_expected_display_path)
        ) {
          return { data: null, error: { code: '40001', message: 'CONCURRENT_MODIFICATION' } };
        }
        const prev = { ...dbImage };
        dbImage = {
          ...dbImage,
          original_path: String(args.p_new_original_path),
          display_path: String(args.p_new_display_path),
          thumbnail_path: String(args.p_new_thumbnail_path),
          version: (dbImage.version ?? 1) + 1,
        };
        return {
          data: [
            {
              ...dbImage,
              old_original_path: prev.original_path,
              old_display_path: prev.display_path,
              old_thumbnail_path: prev.thumbnail_path,
            },
          ],
          error: null,
        };
      }
      return { data: null, error: null };
    }),
  };

  return {
    storedObjects,
    getDbImage: () => dbImage,
    createClients: () => ({
      userClient: userClient as unknown as never,
      serviceClient: serviceClient as unknown as ArtworkStorageServiceClient,
      requireAal2: true,
    }),
    userClient: userClient as unknown as never,
    serviceClient: serviceClient as unknown as ArtworkStorageServiceClient,
  };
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

  const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
    cb(new Blob([new Uint8Array(VALID_WEBP).buffer], { type: 'image/webp' }));
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    drawImage: vi.fn(),
  })) as unknown as HTMLCanvasElement['getContext']);

  return {
    toBlobSpy,
    restore: () => {
      globalThis.FileReader = origFileReader;
      globalThis.Image = origImage;
    },
  };
}

function setInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Phase 4.7F — Final Upload Consistency Remediation', () => {
  let canvasMock: ReturnType<typeof mockBrowserWebpCanvas> | null = null;
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    canvasMock = mockBrowserWebpCanvas();
    resetRepositoryProviderCache();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:mock-47f');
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
    canvasMock?.restore();
    canvasMock = null;
    vi.restoreAllMocks();
    resetRepositoryProviderCache();
  });

  it('NEW-47E-01: retains idempotencyKey & derivatives on unchanged retry, rotates key when title or file changes, and resets on form reopen', async () => {
    const uploadCalls: Array<{ key?: string; altText?: string; displayBlob: Blob }> = [];
    let shouldFailUpload = true;
    let artworkSeq = 0;
    let items: Artwork[] = [];

    const provider: RepositoryProvider = {
      kind: 'supabase',
      artworks: {
        getAll: vi.fn(async () => items),
        getById: vi.fn(async (id) => items.find((a) => a.id === id) ?? null),
        create: vi.fn(async (input) => {
          artworkSeq += 1;
          const created: Artwork = {
            ...input,
            id: `art-47f-${artworkSeq}`,
            slug: input.slug || `slug-47f-${artworkSeq}`,
          };
          items = [created];
          return created;
        }),
        update: vi.fn(async (id, patch) => {
          const idx = items.findIndex((a) => a.id === id);
          items[idx] = { ...items[idx], ...patch } as Artwork;
          return items[idx];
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
          uploadCalls.push({
            key: params.idempotencyKey,
            altText: params.altText,
            displayBlob: params.displayWebp,
          });
          if (shouldFailUpload) {
            throw new Error('504 Gateway Timeout');
          }
          const updated = {
            ...items[0],
            primaryImageId: IMAGE_ID,
            primaryImageVersion: 1,
            imageUrl: `https://cdn.example/artwork-public/artworks/${params.artworkId}/${IMAGE_ID}/display.webp`,
          };
          items = [updated];
          return {
            imageId: IMAGE_ID,
            artworkId: params.artworkId,
            displayUrl: updated.imageUrl,
            thumbnailUrl: updated.imageUrl,
            version: 1,
          };
        }),
        replaceArtworkMedia: vi.fn(),
        uploadEditorialMedia: vi.fn(),
        deleteArtworkMedia: vi.fn(),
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
    const host = document.createElement('div');
    container = host;
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter>
          <ArtworkManager />
        </MemoryRouter>
      );
    });

    const addBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add Artwork')
    )!;
    await act(async () => {
      addBtn.click();
    });

    const titleInput = host.querySelector('form input[type="text"]') as HTMLInputElement;
    const fileInput = host.querySelector('form input[type="file"]') as HTMLInputElement;
    const file1 = new File([new Uint8Array(VALID_JPEG_1).buffer], 'first.jpg', {
      type: 'image/jpeg',
    });

    await act(async () => {
      setInputValue(titleInput, 'Evening Tide v1');
      Object.defineProperty(fileInput, 'files', { value: [file1], configurable: true });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Attempt 1 fails (timeout)
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(uploadCalls).toHaveLength(1);
    const keyInitial = uploadCalls[0].key;
    const blobInitial = uploadCalls[0].displayBlob;
    const canvasCallsAfterFirstAttempt = canvasMock!.toBlobSpy.mock.calls.length;

    // Attempt 2: Unchanged retry after timeout -> MUST reuse exact same key AND exact same prepared WebP blob (no re-encode!)
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(uploadCalls).toHaveLength(2);
    expect(uploadCalls[1].key).toBe(keyInitial);
    expect(uploadCalls[1].displayBlob).toBe(blobInitial);
    expect(canvasMock!.toBlobSpy.mock.calls.length).toBe(canvasCallsAfterFirstAttempt);

    // Attempt 3: User edits Title before retrying -> MUST rotate idempotencyKey while STILL reusing prepared WebP blob!
    await act(async () => {
      setInputValue(host.querySelector('form input[type="text"]') as HTMLInputElement, 'Evening Tide v2');
    });
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(uploadCalls).toHaveLength(3);
    expect(uploadCalls[2].altText).toBe('Evening Tide v2');
    expect(uploadCalls[2].key).not.toBe(keyInitial);
    expect(uploadCalls[2].displayBlob).toBe(blobInitial);
    expect(canvasMock!.toBlobSpy.mock.calls.length).toBe(canvasCallsAfterFirstAttempt);

    // Attempt 4: Selecting a different image generates a fresh key AND re-encodes new WebP derivatives
    const file2 = new File([new Uint8Array(VALID_JPEG_2).buffer], 'second.jpg', {
      type: 'image/jpeg',
    });
    await act(async () => {
      Object.defineProperty(fileInput, 'files', { value: [file2], configurable: true });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(uploadCalls).toHaveLength(4);
    expect(uploadCalls[3].key).not.toBe(uploadCalls[2].key);
    expect(uploadCalls[3].displayBlob).not.toBe(blobInitial);

    // Reopening form clears obsolete pending upload operation cleanly
    await act(async () => {
      (host.querySelector('button[aria-label="Close artwork editor"]') as HTMLButtonElement).click();
    });
    expect(host.querySelector('form')).toBeNull();

    // Opening Add Artwork again produces a fresh key when uploading
    shouldFailUpload = false;
    await act(async () => {
      Array.from(host.querySelectorAll('button'))
        .find((b) => b.textContent?.includes('Add Artwork'))!
        .click();
    });
    await act(async () => {
      setInputValue(host.querySelector('form input[type="text"]') as HTMLInputElement, 'Fresh Canvas');
      const fi = host.querySelector('form input[type="file"]') as HTMLInputElement;
      Object.defineProperty(fi, 'files', { value: [file1], configurable: true });
      fi.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(uploadCalls).toHaveLength(5);
    expect(uploadCalls[4].key).not.toBe(keyInitial);
    expect(uploadCalls[4].key).not.toBe(uploadCalls[3].key);
  });

  it('NEW-47E-02: rejects omitted, blank, malformed, and invalid replacement preconditions with HTTP 400 (never falls back) and preserves 409 for stale preconditions', async () => {
    const harness = createStrictWorkflowHarness();
    const processor = makeProcessor();
    const currentPath = harness.getDbImage().display_path!;

    const badRequests: Array<{ name: string; fields: Record<string, string | undefined>; expectedCode: string }> = [
      {
        name: 'missing expectedVersion',
        fields: { action: 'replace', imageId: IMAGE_ID, expectedDisplayPath: currentPath },
        expectedCode: 'MISSING_EXPECTED_VERSION',
      },
      {
        name: 'missing expectedDisplayPath',
        fields: { action: 'replace', imageId: IMAGE_ID, expectedVersion: '2' },
        expectedCode: 'MISSING_EXPECTED_DISPLAY_PATH',
      },
      {
        name: 'zero expectedVersion',
        fields: { action: 'replace', imageId: IMAGE_ID, expectedVersion: '0', expectedDisplayPath: currentPath },
        expectedCode: 'INVALID_EXPECTED_VERSION',
      },
      {
        name: 'decimal expectedVersion',
        fields: { action: 'replace', imageId: IMAGE_ID, expectedVersion: '1.5', expectedDisplayPath: currentPath },
        expectedCode: 'INVALID_EXPECTED_VERSION',
      },
      {
        name: 'non-numeric expectedVersion',
        fields: { action: 'replace', imageId: IMAGE_ID, expectedVersion: 'abc', expectedDisplayPath: currentPath },
        expectedCode: 'INVALID_EXPECTED_VERSION',
      },
      {
        name: 'traversal expectedDisplayPath',
        fields: { action: 'replace', imageId: IMAGE_ID, expectedVersion: '2', expectedDisplayPath: '../secret.webp' },
        expectedCode: 'INVALID_EXPECTED_DISPLAY_PATH',
      },
      {
        name: 'private originals/ expectedDisplayPath',
        fields: {
          action: 'replace',
          imageId: IMAGE_ID,
          expectedVersion: '2',
          expectedDisplayPath: `originals/${ARTWORK_ID}/${IMAGE_ID}.jpg`,
        },
        expectedCode: 'INVALID_EXPECTED_DISPLAY_PATH',
      },
      {
        name: 'data URI expectedDisplayPath',
        fields: {
          action: 'replace',
          imageId: IMAGE_ID,
          expectedVersion: '2',
          expectedDisplayPath: 'data:image/webp;base64,AAAA',
        },
        expectedCode: 'INVALID_EXPECTED_DISPLAY_PATH',
      },
    ];

    for (const tc of badRequests) {
      const res = await handleAdminArtworkMediaRequest(makeReplaceMultipartRequest(tc.fields), {
        createClients: harness.createClients,
        imageProcessor: processor,
        isDevelopment: true,
      });
      expect(res.status, tc.name).toBe(400);
      expect(await res.json(), tc.name).toMatchObject({ code: tc.expectedCode });
    }
    // Zero Storage files were uploaded by rejected precondition checks
    expect(harness.storedObjects.size).toBe(1);

    // Direct workflow check for omitted/null values
    await expect(
      replaceArtworkMediaWorkflow(
        {
          authorizationHeader: 'Bearer admin-jwt',
          userClient: harness.userClient,
          serviceClient: harness.serviceClient,
          imageProcessor: processor,
          uuidGenerator: () => NEXT_UUID,
          requireAal2: true,
        },
        {
          imageId: IMAGE_ID,
          originalBytes: VALID_JPEG_1,
          declaredMime: 'image/jpeg',
          expectedVersion: null as unknown as number,
          expectedDisplayPath: currentPath,
          preEncodedDerivatives: {
            displayBytes: VALID_WEBP,
            displayDeclaredMime: 'image/webp',
            thumbnailBytes: VALID_WEBP,
            thumbnailDeclaredMime: 'image/webp',
          },
        }
      )
    ).rejects.toMatchObject({ code: 'MISSING_EXPECTED_VERSION', status: 400 });

    // Stale preconditions still yield 409 CONCURRENT_MODIFICATION without deleting existing winner object
    const staleRes = await handleAdminArtworkMediaRequest(
      makeReplaceMultipartRequest({
        action: 'replace',
        imageId: IMAGE_ID,
        expectedVersion: '1',
        expectedDisplayPath: currentPath,
      }),
      {
        createClients: harness.createClients,
        imageProcessor: processor,
        isDevelopment: true,
      }
    );
    expect(staleRes.status).toBe(409);
    expect(await staleRes.json()).toMatchObject({ code: 'CONCURRENT_MODIFICATION' });
    expect(harness.storedObjects.has(`${PUBLIC_ARTWORK_BUCKET}/${currentPath}`)).toBe(true);

    // Client-side SupabaseStorageRepository validation rejects invalid preconditions immediately
    const storageRepo = new SupabaseStorageRepository({
      functions: { invoke: vi.fn() },
    } as unknown as SupabaseClient);
    await expect(
      storageRepo.replaceArtworkMedia({
        imageId: IMAGE_ID,
        originalFile: new Blob([VALID_JPEG_1.slice()], { type: 'image/jpeg' }),
        displayWebp: new Blob([VALID_WEBP.slice()], { type: 'image/webp' }),
        thumbnailWebp: new Blob([VALID_WEBP.slice()], { type: 'image/webp' }),
        expectedVersion: 0,
        expectedDisplayPath: currentPath,
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      storageRepo.replaceArtworkMedia({
        imageId: IMAGE_ID,
        originalFile: new Blob([VALID_JPEG_1.slice()], { type: 'image/jpeg' }),
        displayWebp: new Blob([VALID_WEBP.slice()], { type: 'image/webp' }),
        thumbnailWebp: new Blob([VALID_WEBP.slice()], { type: 'image/webp' }),
        expectedVersion: 2,
        expectedDisplayPath: '   ',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('NEW-47E-03: routes direct imageUrl updates through CAS RPC incrementing version, preserves version on metadata-only updates, and blocks unversioned changes', async () => {
    let artworkRow = {
      id: ARTWORK_ID,
      legacy_id: null,
      slug: 'phase47f-work',
      title: 'Initial Title',
      description: 'desc',
      artist_name: "Sid's Artverse",
      provenance: 'Studio',
      medium: 'Acrylic on Canvas',
      category: 'Portrait Studies',
      width_inches: 16,
      height_inches: 20,
      depth_inches: 0.75,
      year: 2026,
      base_price_paise: 2500000,
      availability_status: 'available' as const,
      is_stretched_canvas: true,
      is_provisional: false,
      is_featured: false,
      is_archived: false,
      sort_order: 0,
      created_at: '2026-12-17T00:00:00.000Z',
      updated_at: '2026-12-17T00:00:00.000Z',
    };
    let imageRow = {
      id: IMAGE_ID,
      artwork_id: ARTWORK_ID,
      display_path: `artworks/${ARTWORK_ID}/${IMAGE_ID}/display.webp`,
      thumbnail_path: `artworks/${ARTWORK_ID}/${IMAGE_ID}/thumb.webp`,
      alt_text: 'Initial',
      natural_width: 1200,
      natural_height: 900,
      sort_order: 0,
      created_at: '2026-12-17T00:00:00.000Z',
      version: 1,
    };
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    let artworkImagesQueryCount = 0;

    const mockClient = {
      storage: {
        from: () => ({
          getPublicUrl: (p: string) => ({
            data: { publicUrl: `https://cdn.example/artwork-public/${p}` },
          }),
        }),
      },
      from: (table: string) => {
        if (table === 'artworks') {
          return {
            update: (patch: Record<string, unknown>) => {
              artworkRow = { ...artworkRow, ...patch };
              return {
                eq: () => ({
                  select: () => ({
                    maybeSingle: async () => ({ data: artworkRow, error: null }),
                  }),
                }),
              };
            },
          };
        }
        if (table === 'artwork_images') {
          artworkImagesQueryCount += 1;
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({ data: [imageRow], error: null }),
              }),
            }),
          };
        }
        if (table === 'public_artwork_images') {
          return {
            select: () => ({
              in: () => ({
                order: async () => ({ data: [imageRow], error: null }),
              }),
            }),
          };
        }
        if (table === 'artwork_print_sizes') {
          return {
            select: () => ({
              in: () => ({
                eq: () => ({
                  order: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          };
        }
        return {};
      },
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        if (fn === 'commit_artwork_direct_image_url') {
          if (
            imageRow.version !== Number(args.p_expected_version) ||
            imageRow.display_path !== String(args.p_expected_display_path)
          ) {
            return { data: null, error: { code: '40001', message: 'CONCURRENT_MODIFICATION' } };
          }
          imageRow = {
            ...imageRow,
            display_path: String(args.p_new_display_path),
            thumbnail_path: String(args.p_new_display_path),
            version: imageRow.version + 1,
          };
          return {
            data: [
              {
                id: imageRow.id,
                artwork_id: imageRow.artwork_id,
                display_path: imageRow.display_path,
                thumbnail_path: imageRow.thumbnail_path,
                version: imageRow.version,
              },
            ],
            error: null,
          };
        }
        return { data: null, error: null };
      }),
    } as unknown as SupabaseClient;

    const repo = new SupabaseArtworkRepository(mockClient);

    // 1. Metadata-only update must NOT touch artwork_images mutations or increment version
    const metaUpdated = await repo.update(ARTWORK_ID, { title: 'Updated Title Only' });
    expect(metaUpdated.title).toBe('Updated Title Only');
    expect(metaUpdated.primaryImageVersion).toBe(1);
    expect(rpcCalls).toHaveLength(0);
    expect(artworkImagesQueryCount).toBe(0);

    // 2. Direct imageUrl update WITHOUT preconditions is rejected immediately
    await expect(
      repo.update(ARTWORK_ID, { imageUrl: 'https://cdn.example/artwork-public/new.webp' })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(imageRow.version).toBe(1);

    // 3. Direct imageUrl update WITH matching CAS preconditions increments version 1 -> 2 via CAS RPC
    const urlUpdated = await repo.update(ARTWORK_ID, {
      imageUrl: 'https://cdn.example/artwork-public/new.webp',
      expectedImageVersion: 1,
      expectedImageDisplayPath: `artworks/${ARTWORK_ID}/${IMAGE_ID}/display.webp`,
    });
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe('commit_artwork_direct_image_url');
    expect(urlUpdated.primaryImageVersion).toBe(2);
    expect(urlUpdated.imageUrl).toBe('https://cdn.example/artwork-public/new.webp');

    // 4. Stale version on direct URL update fails with CONFLICT and preserves v=2
    await expect(
      repo.update(ARTWORK_ID, {
        imageUrl: 'https://cdn.example/artwork-public/stale.webp',
        expectedImageVersion: 1,
        expectedImageDisplayPath: `artworks/${ARTWORK_ID}/${IMAGE_ID}/display.webp`,
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(imageRow.version).toBe(2);
  });
});
