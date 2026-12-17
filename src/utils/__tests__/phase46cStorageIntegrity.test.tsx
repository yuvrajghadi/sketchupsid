import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { RepositoryProvider } from '../../repositories/interfaces';
import {
  getRepositoryProvider,
  resetRepositoryProviderCache,
  setRepositoryProviderForTesting,
} from '../../repositories/provider';
import { SupabaseStorageRepository } from '../../repositories/supabase/supabaseStorageRepository';
import { JournalManager } from '../../components/admin/JournalManager';
import { SettingsManager } from '../../components/admin/SettingsManager';
import { createConflictError } from '../../repositories/errors';
import {
  encodeImageFileToSingleWebp,
  encodeImageFileToWebpDerivatives,
  MAX_EDITORIAL_WEBP_BYTES,
  MAX_THUMB_WEBP_BYTES,
  validateSourceImageFile,
} from '../imageUtils';
import {
  extractCanonicalEditorialPathFromUrlOrPath,
  isCanonicalEditorialPath,
} from '../editorialPathUtils';
import {
  deleteEditorialMediaWorkflow,
  type ArtworkStorageServiceClient,
  type WorkflowDependencies,
} from '../../../supabase/functions/_shared/artworkStorageWorkflow';
import { assertCanonicalEditorialPath } from '../../../supabase/functions/_shared/storagePolicy';
import { handleAdminArtworkMediaRequest } from '../../../supabase/functions/admin-artwork-media/index';
import type { JournalEntry } from '../../types/journal';
import type { ArtistSettings } from '../../types/settings';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';

function validWebpBytes() {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
    0x20, 0x0e, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x10, 0x00, 0x10, 0x00,
  ]);
}

function validPngFile(): File {
  return new File(
    [
      new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52,
      ]),
    ],
    'valid.png',
    { type: 'image/png' }
  );
}

function createBaseSettings(portrait = `studio/${UUID_1}/display.webp`): ArtistSettings {
  return {
    artistName: "Sid's Artverse",
    displayArtistName: 'Siddhesh Gaonkar',
    studioTitle: 'Original Works & Framing Atelier',
    tagline: 'Where imagination becomes art.',
    heroHeadline: 'Where imagination becomes art.',
    artistBiography: 'Biography',
    artistPhilosophy: 'Philosophy',
    paintingTechniques: 'Techniques',
    exhibitionInfo: 'Studio info',
    artistPortraitUrl: portrait,
    whatsappNumber: '+91 87932 42979',
    email: 'studio@sidsartverse.example',
    instagramUrl: 'https://instagram.com/sketchupsid',
    location: 'Goa, India',
  };
}

function mockWorkflowDeps(overrides?: {
  journalRows?: Array<{ id: string; cover_image_path: string | null }>;
  journalError?: { message: string } | null;
  journalReject?: boolean;
  studioRows?: Array<{ id: number; artist_portrait_path: string | null }>;
  studioError?: { message: string } | null;
  removeResult?: () => Promise<{ data: unknown; error: { message?: string } | null }>;
  postDeleteJournalRows?: Array<{ id: string; cover_image_path: string | null }>;
}) {
  const auditEvents: Array<{ action: string; entityType: string; metadata: Record<string, unknown> }> = [];
  let removeCompleted = false;

  const serviceClient = {
    storage: {
      from: () => ({
        upload: async () => ({ data: null, error: null }),
        remove: async (paths: string[]) => {
          const res = overrides?.removeResult
            ? await overrides.removeResult()
            : { data: [{ name: paths[0] }], error: null };
          removeCompleted = true;
          return res;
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
                data: { id: 'adm-1', role: 'artist_admin', is_active: true },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'journal_entries' || table === 'studio_settings') {
        const isJournal = table === 'journal_entries';
        const pathCol = isJournal ? 'cover_image_path' : 'artist_portrait_path';
        return {
          select: (_cols: string, _opts?: { count?: string }) => {
            let filterNotNull = false;
            let filterNotEmpty = false;
            let gtId: string | number | null = null;
            let limitCount = 1000;

            const execute = async () => {
              if (isJournal && overrides?.journalReject) {
                throw new Error('DB connection dropped during reference check');
              }
              const err = isJournal ? overrides?.journalError : overrides?.studioError;
              if (err) {
                return { data: null, error: err, count: null };
              }
              const baseRows: Array<{ id: string | number; [key: string]: unknown }> = isJournal
                ? removeCompleted && overrides?.postDeleteJournalRows
                  ? overrides.postDeleteJournalRows
                  : (overrides?.journalRows ?? [])
                : (overrides?.studioRows ?? []);

              let filtered = baseRows.filter((r) => {
                const v = r[pathCol];
                if (filterNotNull && (v === null || v === undefined)) return false;
                if (filterNotEmpty && v === '') return false;
                return true;
              });
              filtered = filtered.sort((a, b) =>
                typeof a.id === 'number' && typeof b.id === 'number'
                  ? a.id - b.id
                  : String(a.id).toLowerCase().localeCompare(String(b.id).toLowerCase())
              );
              if (gtId !== null) {
                filtered = filtered.filter((r) =>
                  typeof r.id === 'number' && typeof gtId === 'number'
                    ? r.id > gtId
                    : String(r.id).toLowerCase() > String(gtId).toLowerCase()
                );
              }
              const totalRemaining = filtered.length;
              return {
                data: filtered.slice(0, limitCount),
                error: null,
                count: totalRemaining,
              };
            };

            const chain = {
              not: (col: string, op: string, val: unknown) => {
                if (col === pathCol && op === 'is' && val === null) filterNotNull = true;
                return chain;
              },
              neq: (col: string, val: unknown) => {
                if (col === pathCol && val === '') filterNotEmpty = true;
                return chain;
              },
              order: () => chain,
              limit: (n: number) => {
                limitCount = n;
                return chain;
              },
              gt: (_col: string, val: string | number) => {
                gtId = val;
                return chain;
              },
              then: (
                onFulfilled: (val: unknown) => unknown,
                onRejected?: (err: unknown) => unknown
              ) => execute().then(onFulfilled, onRejected),
            };
            return chain;
          },
        };
      }
      return {
        insert: async (payload: { action: string; entity_type: string; metadata: Record<string, unknown> }) => {
          auditEvents.push({
            action: payload.action,
            entityType: payload.entity_type,
            metadata: payload.metadata,
          });
          return { error: null };
        },
      };
    },
  } as unknown as ArtworkStorageServiceClient;

  const deps: Omit<WorkflowDependencies, 'imageProcessor' | 'uuidGenerator'> = {
    authorizationHeader: 'Bearer admin-jwt',
    userClient: {
      auth: {
        getUser: async () => ({
          data: { user: { id: 'admin-auth-1', email: 'sid@sidsartverse.test', aal: 'aal2' } },
          error: null,
        }),
      },
      rpc: async () => ({ data: true, error: null }),
    },
    serviceClient,
  };

  return { deps, auditEvents };
}

function mockBrowserWebpCanvas(options?: {
  blobMode?: 'ok' | 'null' | 'empty' | 'wrong-mime' | 'oversized-thumb' | 'oversized-editorial';
}) {
  const origFileReader = globalThis.FileReader;
  const origImage = globalThis.Image;

  class MockFileReader {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL() {
      this.result = 'data:image/png;base64,AAAA';
      queueMicrotask(() => this.onload?.());
    }
  }
  class MockImage {
    naturalWidth = 1200;
    naturalHeight = 900;
    width = 1200;
    height = 900;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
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
    const mode = options?.blobMode ?? 'ok';
    if (mode === 'null') {
      cb(null);
      return;
    }
    if (mode === 'empty') {
      cb(new Blob([], { type: 'image/webp' }));
      return;
    }
    if (mode === 'wrong-mime') {
      cb(new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }));
      return;
    }
    if (mode === 'oversized-thumb') {
      const buf = new Uint8Array(MAX_THUMB_WEBP_BYTES + 1024);
      buf.set(validWebpBytes(), 0);
      cb(new Blob([buf], { type: 'image/webp' }));
      return;
    }
    if (mode === 'oversized-editorial') {
      const buf = new Uint8Array(MAX_EDITORIAL_WEBP_BYTES + 1024);
      buf.set(validWebpBytes(), 0);
      cb(new Blob([buf], { type: 'image/webp' }));
      return;
    }
    cb(new Blob([validWebpBytes()], { type: 'image/webp' }));
  });

  return () => {
    globalThis.FileReader = origFileReader;
    globalThis.Image = origImage;
  };
}

describe('Phase 4.6C Editorial Storage Integrity Remediation (Mocked Browser/Storage Adapters)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    sessionStorage.clear();
    resetRepositoryProviderCache();
    vi.stubGlobal('scrollTo', () => {});
    vi.stubGlobal('confirm', () => true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    resetRepositoryProviderCache();
  });

  it('NEW-46B-01: distinguishes deleted vs already_absent vs failed Storage deletion, never logs success on failure, and maps typed client errors cleanly', async () => {
    const targetPath = `studio/${UUID_1}/display.webp`;

    // 1. Successful deletion
    const okCtx = mockWorkflowDeps({
      removeResult: async () => ({ data: [{ name: targetPath }], error: null }),
    });
    const okRes = await deleteEditorialMediaWorkflow(okCtx.deps, { publicPath: targetPath });
    expect(okRes).toEqual({
      deleted: true,
      alreadyAbsent: false,
      outcome: 'deleted',
      publicPath: targetPath,
      cleanupWarnings: [],
    });
    expect(okCtx.auditEvents.map((e) => e.action)).toContain('EDITORIAL_MEDIA_DELETED');

    // 2. Already-absent object (idempotent remove returns empty data[])
    const absentCtx = mockWorkflowDeps({
      removeResult: async () => ({ data: [], error: null }),
    });
    const absentRes = await deleteEditorialMediaWorkflow(absentCtx.deps, { publicPath: targetPath });
    expect(absentRes).toEqual({
      deleted: false,
      alreadyAbsent: true,
      outcome: 'already_absent',
      publicPath: targetPath,
      cleanupWarnings: [],
    });

    // 3. Storage deletion failure -> NEVER returns deleted:true, NEVER logs EDITORIAL_MEDIA_DELETED, throws 502
    const errCtx = mockWorkflowDeps({
      removeResult: async () => ({ data: null, error: { message: 'internal bucket IO failure' } }),
    });
    await expect(deleteEditorialMediaWorkflow(errCtx.deps, { publicPath: targetPath })).rejects.toMatchObject({
      status: 502,
      code: 'EDITORIAL_DELETE_FAILED',
    });
    expect(errCtx.auditEvents.map((e) => e.action)).not.toContain('EDITORIAL_MEDIA_DELETED');
    expect(errCtx.auditEvents.map((e) => e.action)).toContain('EDITORIAL_MEDIA_DELETE_FAILED');

    // 4. Client SupabaseStorageRepository: maps 502 safely without raw provider leakage, rejects incomplete responses, and supports retry
    let failFirstAttempt = true;
    const mockSupabase = {
      functions: {
        invoke: vi.fn(async () => {
          if (failFirstAttempt) {
            failFirstAttempt = false;
            return {
              data: null,
              error: {
                name: 'FunctionsHttpError',
                message: 'Edge non-2xx',
                context: new Response(
                  JSON.stringify({
                    code: 'EDITORIAL_DELETE_FAILED',
                    error: 'Unable to delete editorial media from Storage. Please retry.',
                  }),
                  { status: 502, headers: { 'Content-Type': 'application/json' } }
                ),
              },
            };
          }
          return {
            data: {
              deleted: true,
              alreadyAbsent: false,
              outcome: 'deleted',
              publicPath: targetPath,
            },
            error: null,
          };
        }),
      },
    } as unknown as SupabaseClient;

    const storageRepo = new SupabaseStorageRepository(mockSupabase);
    await expect(storageRepo.deleteEditorialMedia(targetPath)).rejects.toMatchObject({
      code: 'UNEXPECTED_ERROR',
      status: 500,
    });
    // Retry succeeds cleanly
    await expect(storageRepo.deleteEditorialMedia(targetPath)).resolves.toMatchObject({
      deleted: true,
      alreadyAbsent: false,
      outcome: 'deleted',
      publicPath: targetPath,
    });

    // HTTP Edge handler preserves 502 safe response and fails closed when Edge payload omitted deleted/outcome
    const badClient = {
      functions: {
        invoke: async () => ({ data: { ok: true }, error: null }),
      },
    } as unknown as SupabaseClient;
    await expect(new SupabaseStorageRepository(badClient).deleteEditorialMedia(targetPath)).rejects.toMatchObject({
      code: 'UNEXPECTED_ERROR',
    });

    const httpReq = new Request('https://example.supabase.co/functions/v1/admin-artwork-media', {
      method: 'POST',
      headers: {
        Origin: 'https://studio.sidsartverse.test',
        Authorization: 'Bearer admin-jwt',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'delete-editorial', publicPath: targetPath }),
    });
    const httpErrCtx = mockWorkflowDeps({
      removeResult: async () => ({ data: null, error: { message: 'secret internal detail postgres://' } }),
    });
    const httpRes = await handleAdminArtworkMediaRequest(httpReq, {
      allowedOrigin: 'https://studio.sidsartverse.test',
      isDevelopment: false,
      createClients: () => ({
        userClient: httpErrCtx.deps.userClient,
        serviceClient: httpErrCtx.deps.serviceClient,
        requireAal2: true,
      }),
    });
    expect(httpRes.status).toBe(502);
    const httpJson = (await httpRes.json()) as { code: string; error: string };
    expect(httpJson.code).toBe('EDITORIAL_DELETE_FAILED');
    expect(httpJson.error).not.toContain('postgres');
  });

  it('NEW-46B-02: prevents deletion of editorial media referenced by journal_entries, multiple entries, studio_settings, URL/signed forms, fails closed on lookup error, and warns on concurrent reference appearance', async () => {
    const journalPath = `journal/${UUID_1}/${UUID_2}/display.webp`;
    const studioPath = `studio/${UUID_3}/display.webp`;

    // 1. Referenced by a journal entry (direct path) -> 409 MEDIA_IN_USE
    const refJ = mockWorkflowDeps({
      journalRows: [{ id: UUID_1, cover_image_path: journalPath }],
    });
    await expect(deleteEditorialMediaWorkflow(refJ.deps, { publicPath: journalPath })).rejects.toMatchObject({
      status: 409,
      code: 'MEDIA_IN_USE',
    });

    // 2. Referenced across multiple journal entries via public URL & signed URL token query
    const refMultiUrl = mockWorkflowDeps({
      journalRows: [
        {
          id: UUID_1,
          cover_image_path: `https://proj.supabase.co/storage/v1/object/public/artwork-public/${journalPath}?v=2`,
        },
        {
          id: UUID_2,
          cover_image_path: `/storage/v1/object/sign/artwork-public/journal/${UUID_1}/${UUID_2}/display%2Ewebp?token=abc`,
        },
      ],
    });
    await expect(deleteEditorialMediaWorkflow(refMultiUrl.deps, { publicPath: journalPath })).rejects.toMatchObject({
      status: 409,
      code: 'MEDIA_IN_USE',
    });

    // 3. Referenced by studio_settings -> 409 MEDIA_IN_USE
    const refStudio = mockWorkflowDeps({
      studioRows: [{ id: 1, artist_portrait_path: `artwork-public/${studioPath}#cache` }],
    });
    await expect(deleteEditorialMediaWorkflow(refStudio.deps, { publicPath: studioPath })).rejects.toMatchObject({
      status: 409,
      code: 'MEDIA_IN_USE',
    });

    // 4. Reference lookup query errors or rejects -> fail closed (503 REFERENCE_CHECK_FAILED)
    const errLookup = mockWorkflowDeps({ journalError: { message: 'timeout' } });
    await expect(deleteEditorialMediaWorkflow(errLookup.deps, { publicPath: journalPath })).rejects.toMatchObject({
      status: 503,
      code: 'REFERENCE_CHECK_FAILED',
    });
    const rejLookup = mockWorkflowDeps({ journalReject: true });
    await expect(deleteEditorialMediaWorkflow(rejLookup.deps, { publicPath: journalPath })).rejects.toMatchObject({
      status: 503,
      code: 'REFERENCE_CHECK_FAILED',
    });

    // 5. Concurrent reference created mid-delete surfaces conservative concurrency warning & audit log
    const raceCtx = mockWorkflowDeps({
      journalRows: [],
      postDeleteJournalRows: [{ id: UUID_2, cover_image_path: journalPath }],
    });
    const raceRes = await deleteEditorialMediaWorkflow(raceCtx.deps, { publicPath: journalPath });
    expect(raceRes.cleanupWarnings.length).toBeGreaterThan(0);
    expect(raceCtx.auditEvents.map((e) => e.action)).toContain('EDITORIAL_MEDIA_RACE_WARNING');
  });

  it('NEW-46B-03: rejects truncated RIFF, bad WebP marker, empty/null/wrong-MIME/oversized canvas blobs, and keeps client/server canonical path checks identical', async () => {
    // 1. WebP magic-byte tests
    const fullWebp = new File([validWebpBytes()], 'valid.webp', { type: 'image/webp' });
    expect(await validateSourceImageFile(fullWebp)).toBe('image/webp');

    const truncatedRiff = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00])], 'trunc.webp', {
      type: 'image/webp',
    });
    await expect(validateSourceImageFile(truncatedRiff)).rejects.toThrow(/Invalid or spoofed/i);

    const aviRiff = new File(
      [new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x1a, 0, 0, 0, 0x41, 0x56, 0x49, 0x20])],
      'avi.webp',
      { type: 'image/webp' }
    );
    await expect(validateSourceImageFile(aviRiff)).rejects.toThrow(/Invalid or spoofed/i);

    // 2. Canvas output validation (null, zero-byte empty blob, wrong MIME, oversized thumb & editorial)
    for (const [mode, expectedPattern] of [
      ['null', /WebP encoding is not supported/i],
      ['empty', /empty zero-byte/i],
      ['wrong-mime', /WebP encoding is not supported/i],
      ['oversized-thumb', /exceeds the/i],
    ] as const) {
      const restore = mockBrowserWebpCanvas({ blobMode: mode });
      try {
        await expect(encodeImageFileToWebpDerivatives(validPngFile())).rejects.toThrow(expectedPattern);
        if (mode !== 'oversized-thumb') {
          await expect(encodeImageFileToSingleWebp(validPngFile())).rejects.toThrow(expectedPattern);
        }
      } finally {
        restore();
      }
    }
    const restoreBigEditorial = mockBrowserWebpCanvas({ blobMode: 'oversized-editorial' });
    try {
      await expect(encodeImageFileToSingleWebp(validPngFile())).rejects.toThrow(/exceeds the/i);
    } finally {
      restoreBigEditorial();
    }

    // 3. Client vs server path consistency
    const validPaths = [
      `journal/${UUID_1}/${UUID_2}/display.webp`,
      `studio/${UUID_3}/display.webp`,
    ];
    for (const p of validPaths) {
      expect(isCanonicalEditorialPath(p)).toBe(true);
      expect(assertCanonicalEditorialPath(p)).toBe(p);
    }

    const storageRepo = new SupabaseStorageRepository({} as SupabaseClient);
    const hexUuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const invalidPaths = [
      `studio/${hexUuid.toUpperCase()}/display.webp`, // uppercase UUID
      'studio/not-a-uuid/display.webp', // invalid UUID
      `journal/${UUID_1}/%2e%2e/display.webp`, // encoded traversal
      `journal/${UUID_1}%2f${UUID_2}/display.webp`, // encoded slash
      `artworks/${UUID_1}/${UUID_2}/display.webp`, // wrong namespace (artworks)
      `originals/${UUID_1}/${UUID_2}.jpg`, // wrong namespace (originals)
      `studio/${UUID_3}/thumb.webp`, // non-editorial filename
      `https://example.supabase.co/storage/v1/object/public/artwork-public/studio/${UUID_3}/display.webp`,
    ];
    for (const bad of invalidPaths) {
      expect(isCanonicalEditorialPath(bad)).toBe(false);
      await expect(storageRepo.deleteEditorialMedia(bad)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
      expect(() => assertCanonicalEditorialPath(bad)).toThrow();
    }

    // URL/path normalizer extracts canonical paths cleanly without letting artworks/ pass
    expect(
      extractCanonicalEditorialPathFromUrlOrPath(
        `https://proj.supabase.co/storage/v1/object/public/artwork-public/journal/${UUID_1}/${UUID_2}/display.webp?t=123`
      )
    ).toBe(`journal/${UUID_1}/${UUID_2}/display.webp`);
    expect(
      extractCanonicalEditorialPathFromUrlOrPath(
        `https://proj.supabase.co/storage/v1/object/public/artwork-public/artworks/${UUID_1}/${UUID_2}/display.webp`
      )
    ).toBeNull();
  });

  it('NEW-46B-04: replacement cleanup preserves successful updates if old-media cleanup fails, supports idempotent retry cleanup, respects 409 references, and keeps local provider unchanged', async () => {
    const restoreCanvas = mockBrowserWebpCanvas({ blobMode: 'ok' });
    try {
      const oldCover = `journal/${UUID_1}/${UUID_1}/display.webp`;
      const newCover = `journal/${UUID_1}/${UUID_2}/display.webp`;
      const thirdCover = `journal/${UUID_1}/${UUID_3}/display.webp`;

      let entry: JournalEntry = {
        id: UUID_1,
        title: 'Existing Journal Entry',
        slug: 'existing-journal-entry',
        excerpt: 'Summary',
        content: 'Body',
        status: 'published',
        coverImageUrl: `https://cdn.example/storage/v1/object/public/artwork-public/${oldCover}`,
        createdAt: '2026-06-01T00:00:00Z',
        updatedAt: '2026-06-01T00:00:00Z',
      };

      let uploadCount = 0;
      let cleanupShouldFail = true;
      let cleanupAlreadyAbsent = false;
      const cleanupCalls: string[] = [];

      let settings = createBaseSettings(`studio/${UUID_1}/display.webp`);
      let portraitUploadIdx = 0;
      let portraitCleanupShouldReturn409 = true;
      const portraitCleanupCalls: string[] = [];

      const provider: RepositoryProvider = {
        kind: 'supabase',
        artworks: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySlug: vi.fn(), getMediums: vi.fn(), getCategories: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        frames: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySku: vi.fn(), listCompatibleForArtwork: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        settings: {
          getSettings: vi.fn(async () => ({ ...settings })),
          updateSettings: vi.fn(async (patch) => {
            settings = { ...settings, ...patch };
            return { ...settings };
          }),
          getAll: vi.fn(async () => [settings]),
          getById: vi.fn(),
          create: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(),
        },
        journal: {
          getAll: vi.fn(async () => [entry]),
          listPublished: vi.fn(async () => [entry]),
          getById: vi.fn(async () => entry),
          getBySlug: vi.fn(async () => entry),
          create: vi.fn(),
          update: vi.fn(async (_id, patch) => {
            entry = { ...entry, ...patch };
            return entry;
          }),
          publish: vi.fn(),
          unpublish: vi.fn(),
          delete: vi.fn(),
        },
        inquiries: { getAll: vi.fn(async () => []), getById: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn(), exportLeads: vi.fn() },
        inventory: { getAll: vi.fn(), getById: vi.fn(), getByArtworkId: vi.fn(), getByPrintSizeId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), reserve: vi.fn(), release: vi.fn(), confirmSale: vi.fn() },
        orders: { getAll: vi.fn(), getById: vi.fn(), getByOrderNumber: vi.fn(), getByCustomerId: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn() },
        customers: { getAll: vi.fn(), getById: vi.fn(), getByAuthUserId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), listAddresses: vi.fn(), saveAddress: vi.fn(), deleteAddress: vi.fn() },
        storage: {
          resolvePublicUrl: (p) => p ?? '',
          getOriginalSignedUrl: vi.fn(),
          uploadArtworkMedia: vi.fn(),
          replaceArtworkMedia: vi.fn(),
          uploadEditorialMedia: vi.fn(async (params) => {
            if (params.scope === 'journal') {
              uploadCount += 1;
              const p = uploadCount === 1 ? newCover : thirdCover;
              return { publicPath: p, publicUrl: p, width: 1400, height: 900 };
            }
            portraitUploadIdx += 1;
            const p = `studio/${UUID_2}/display.webp`;
            return { publicPath: p, publicUrl: p, width: 900, height: 900 };
          }),
          deleteEditorialMedia: vi.fn(async (publicPath: string) => {
            if (publicPath.startsWith('studio/')) {
              portraitCleanupCalls.push(publicPath);
              if (portraitCleanupShouldReturn409) {
                throw createConflictError('Referenced by studio record');
              }
              return {
                deleted: true,
                alreadyAbsent: false,
                outcome: 'deleted' as const,
                publicPath,
              };
            }
            cleanupCalls.push(publicPath);
            if (cleanupShouldFail) {
              throw new Error('502 transient cleanup outage');
            }
            return cleanupAlreadyAbsent
              ? {
                  deleted: false,
                  alreadyAbsent: true,
                  outcome: 'already_absent' as const,
                  publicPath,
                }
              : { deleted: true, alreadyAbsent: false, outcome: 'deleted' as const, publicPath };
          }),
          deleteArtworkMedia: vi.fn(),
        },
        getHealth: async () => ({
          provider: 'supabase',
          configured: true,
          persistedToLocalStorage: false,
          estimatedBytesUsed: 0,
          quotaWarning: null,
        }),
      };

      // 1. Journal cover replacement: old cleanup fails (502) -> content save stays intact & Retry Cleanup appears!
      setRepositoryProviderForTesting(provider);
      await act(async () => {
        root.render(
          <MemoryRouter>
            <JournalManager />
          </MemoryRouter>
        );
      });
      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Edit'))!
          .click();
      });

      const fileInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      await act(async () => {
        Object.defineProperty(fileInput, 'files', { value: [validPngFile()], configurable: true });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Publish Entry'))!
          .click();
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(entry.coverImageUrl).toBe(newCover);
      expect(cleanupCalls).toEqual([oldCover]);
      expect(container.querySelector('form')).toBeNull();
      expect(container.textContent).toContain('Retry Cleanup');

      // Retry Cleanup succeeds idempotently (subsequent call sees already_absent)
      cleanupShouldFail = false;
      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Retry Cleanup'))!
          .click();
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(cleanupCalls).toEqual([oldCover, oldCover]);
      expect(container.textContent).not.toContain('Retry Cleanup');

      // Duplicate cleanup call directly via repository adapter stays safe (`already_absent`)
      cleanupAlreadyAbsent = true;
      await expect(provider.storage!.deleteEditorialMedia!(oldCover)).resolves.toMatchObject({
        deleted: false,
        alreadyAbsent: true,
        outcome: 'already_absent',
      });

      // 2. Settings portrait replacement where old portrait returns 409 MEDIA_IN_USE -> settings stay saved cleanly without broken retry!
      await act(async () => {
        root.render(
          <MemoryRouter key="settings-46c">
            <SettingsManager />
          </MemoryRouter>
        );
      });
      const portraitInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      await act(async () => {
        Object.defineProperty(portraitInput, 'files', { value: [validPngFile()], configurable: true });
        portraitInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });
      expect(settings.artistPortraitUrl).toBe(`studio/${UUID_2}/display.webp`);
      expect(portraitCleanupCalls).toEqual([`studio/${UUID_1}/display.webp`]);
      expect(container.textContent).toContain('remains preserved');
      expect(container.textContent).not.toContain('Retry Cleanup');

      // 3. Local repository behavior remains intact
      const local = getRepositoryProvider('local');
      const localEntry = await local.journal.create({
        title: 'Local Phase 4.6C Note',
        excerpt: 'Short summary',
        content: 'Detailed note',
        status: 'draft',
      });
      expect(localEntry.slug).toBe('local-phase-4-6c-note');
      await expect(
        local.journal.update(localEntry.id, { slug: '  ' })
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    } finally {
      restoreCanvas();
    }
  });
});
