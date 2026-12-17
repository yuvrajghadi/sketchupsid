import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EditorialDeleteResult, RepositoryProvider } from '../../repositories/interfaces';
import {
  resetRepositoryProviderCache,
  setRepositoryProviderForTesting,
} from '../../repositories/provider';
import { createConflictError } from '../../repositories/errors';
import { SupabaseStorageRepository } from '../../repositories/supabase/supabaseStorageRepository';
import { JournalManager } from '../../components/admin/JournalManager';
import { SettingsManager } from '../../components/admin/SettingsManager';
import {
  extractCanonicalEditorialPathFromUrlOrPath,
} from '../editorialPathUtils';
import {
  extractCanonicalEditorialPath,
  normalizeEditorialReferenceValue,
} from '../../../supabase/functions/_shared/storagePolicy';
import {
  EDITORIAL_REFERENCE_PAGE_SIZE,
  deleteEditorialMediaWorkflow,
  type ArtworkStorageServiceClient,
  type WorkflowDependencies,
} from '../../../supabase/functions/_shared/artworkStorageWorkflow';
import { handleAdminArtworkMediaRequest } from '../../../supabase/functions/admin-artwork-media/index';
import type { JournalEntry } from '../../types/journal';
import type { ArtistSettings } from '../../types/settings';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';
const UUID_4 = '44444444-4444-4444-8444-444444444444';

function makeIndexedUuid(index: number): string {
  const hex = index.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
}

function validWebpBytes(): Uint8Array {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
    0x20, 0x0e, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x10, 0x00, 0x10, 0x00,
  ]);
}

function validPngFile(name = 'valid.png'): File {
  return new File(
    [
      new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52,
      ]),
    ],
    name,
    { type: 'image/png' }
  );
}

function mockBrowserWebpCanvas() {
  const origFileReader = globalThis.FileReader;
  const origImage = globalThis.Image;

  class MockFileReader {
    result: string | null = null;
    onload: (() => void) | null = null;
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
    cb(new Blob([validWebpBytes().slice()], { type: 'image/webp' }));
  });

  return () => {
    globalThis.FileReader = origFileReader;
    globalThis.Image = origImage;
  };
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

interface PaginatedMockOptions {
  journalRows?: Array<{ id: string; cover_image_path: string | null }>;
  studioRows?: Array<{ id: number; artist_portrait_path: string | null }>;
  pageHook?: (ctx: {
    table: 'journal_entries' | 'studio_settings';
    pageCall: number;
    lastId: string | number | null;
    limit: number;
    defaultResult: { data: unknown[]; error: null; count: number };
  }) => Promise<{ data: unknown[] | null; error: { message?: string } | null; count?: number | null }>;
  removeResult?: (paths: string[]) => Promise<{ data: unknown; error: { message?: string } | null }>;
  callerAuth?: {
    hasUser?: boolean;
    userId?: string;
    aal?: string;
    isAdminRpc?: boolean;
    adminRowActive?: boolean;
  };
}

function createPaginatedWorkflowDeps(options: PaginatedMockOptions = {}) {
  const pageCalls: Array<{ table: string; lastId: string | number | null; limit: number }> = [];
  const auditEvents: Array<{ action: string; metadata: Record<string, unknown> }> = [];
  const removedBatches: string[][] = [];
  let journalPageCall = 0;
  let studioPageCall = 0;

  const serviceClient = {
    storage: {
      from: () => ({
        upload: async () => ({ data: null, error: null }),
        remove: async (paths: string[]) => {
          removedBatches.push(paths);
          if (options.removeResult) {
            return await options.removeResult(paths);
          }
          return { data: paths.map((p) => ({ name: p })), error: null };
        },
        createSignedUrl: async () => ({ data: null, error: null }),
      }),
    },
    from: (table: string) => {
      if (table === 'admin_users') {
        const isActive = options.callerAuth?.adminRowActive ?? true;
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: isActive
                  ? { id: 'adm-1', role: 'artist_admin', is_active: true }
                  : null,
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
            let limitCount = EDITORIAL_REFERENCE_PAGE_SIZE;

            const execute = async () => {
              const callNum = isJournal ? ++journalPageCall : ++studioPageCall;
              pageCalls.push({ table, lastId: gtId, limit: limitCount });

              const baseRows: Array<{ id: string | number; [k: string]: unknown }> = isJournal
                ? (options.journalRows ?? [])
                : (options.studioRows ?? []);

              let filtered = baseRows.filter((row) => {
                const v = row[pathCol];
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
              const defaultResult = {
                data: filtered.slice(0, limitCount),
                error: null,
                count: filtered.length,
              };
              if (options.pageHook) {
                return await options.pageHook({
                  table,
                  pageCall: callNum,
                  lastId: gtId,
                  limit: limitCount,
                  defaultResult,
                });
              }
              return defaultResult;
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
        insert: async (payload: { action: string; metadata: Record<string, unknown> }) => {
          auditEvents.push({ action: payload.action, metadata: payload.metadata });
          return { error: null };
        },
      };
    },
  } as unknown as ArtworkStorageServiceClient;

  const hasUser = options.callerAuth?.hasUser ?? true;
  const userId = options.callerAuth?.userId ?? 'admin-auth-1';
  const aal = options.callerAuth?.aal ?? 'aal2';
  const isAdminRpc = options.callerAuth?.isAdminRpc ?? true;

  const deps: Omit<WorkflowDependencies, 'imageProcessor' | 'uuidGenerator'> = {
    authorizationHeader: hasUser ? 'Bearer valid-jwt' : null,
    userClient: {
      auth: {
        getUser: async () =>
          hasUser
            ? { data: { user: { id: userId, email: 'sid@sidsartverse.test', aal } }, error: null }
            : { data: { user: null }, error: { message: 'Invalid JWT' } },
      },
      rpc: async (fnName: string) => ({
        data: fnName === 'is_artist_admin_aal2' ? isAdminRpc && aal === 'aal2' : isAdminRpc,
        error: null,
      }),
    },
    serviceClient,
    requireAal2: true,
  };

  return { deps, pageCalls, auditEvents, removedBatches };
}

describe('Phase 4.6E — Editorial Reference and Cleanup Hardening', () => {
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

  describe('NEW-46D-01 — URL normalization & EditorialDeleteResult validation', () => {
    it('normalizes valid public/signed URLs, query/hash variants, canonical paths, and encoded /artwork-public/ bucket boundaries identically on client and server', () => {
      const studioPath = `studio/${UUID_1}/display.webp`;
      const journalPath = `journal/${UUID_1}/${UUID_2}/display.webp`;

      const validCases: Array<[string, string]> = [
        [studioPath, studioPath],
        [journalPath, journalPath],
        [`artwork-public/${studioPath}#cache`, studioPath],
        [`/artwork-public/${journalPath}?v=1`, journalPath],
        [`https://proj.supabase.co/storage/v1/object/public/artwork-public/${journalPath}?t=123`, journalPath],
        [`/storage/v1/object/sign/artwork-public/journal/${UUID_1}/${UUID_2}/display%2Ewebp?token=abc`, journalPath],
        [`https://proj.supabase.co/storage/v1/object/public/artwork-public%2Fstudio%2F${UUID_1}%2Fdisplay.webp`, studioPath],
        [`/storage/v1/object/public/artwork-public%2Fjournal%2F${UUID_1}%2F${UUID_2}%2Fdisplay%2Ewebp?v=9`, journalPath],
        [`/artwork-public%2Fstudio%2F${UUID_1}%2Fdisplay.webp`, studioPath],
        [`%2Fartwork-public%2Fstudio%2F${UUID_1}%2Fdisplay.webp`, studioPath],
        [`artwork-public%2Fstudio%2F${UUID_1}%2Fdisplay.webp`, studioPath],
      ];

      for (const [input, expected] of validCases) {
        expect(extractCanonicalEditorialPath(input)).toBe(expected);
        expect(normalizeEditorialReferenceValue(input)).toBe(expected);
        expect(extractCanonicalEditorialPathFromUrlOrPath(input)).toBe(expected);
      }
    });

    it('fails safely on malformed percent encoding, double encoding, traversal, encoded separators, duplicate separators, leading slashes, and invalid namespaces without turning invalid paths into valid ones', () => {
      const studioPath = `studio/${UUID_1}/display.webp`;
      const invalidCases = [
        '',
        '   ',
        `/${studioPath}`,
        `studio//${UUID_1}/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public//studio/${UUID_1}/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public/studio//${UUID_1}/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public%2F%2Fstudio%2F${UUID_1}%2Fdisplay.webp`,
        `studio/%E0%A4%A/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public/studio/%ZZ/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public%2Fstudio%2F%2/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public%252Fstudio%252F${UUID_1}%252Fdisplay.webp`,
        `studio/%252e%252e/${UUID_1}/display.webp`,
        `journal/${UUID_1}%2f${UUID_2}/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public/journal/${UUID_1}%2f${UUID_2}/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public/journal/${UUID_1}/%2e%2e/${UUID_2}/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public/studio%5c${UUID_1}%5cdisplay.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public/studio/../journal/${UUID_1}/${UUID_2}/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public/artworks/${UUID_1}/${UUID_2}/display.webp`,
        `https://proj.supabase.co/storage/v1/object/public/artwork-public/originals/${UUID_1}/${UUID_2}.jpg`,
        `https://evil.example/${studioPath}`,
      ];

      for (const bad of invalidCases) {
        expect(extractCanonicalEditorialPath(bad)).toBeNull();
        expect(normalizeEditorialReferenceValue(bad)).toBe('');
        expect(extractCanonicalEditorialPathFromUrlOrPath(bad)).toBeNull();
      }
    });

    it('rejects missing, contradictory, or malformed EditorialDeleteResult payloads cleanly and accepts consistent outcomes', async () => {
      const targetPath = `studio/${UUID_1}/display.webp`;
      const makeRepo = (payload: unknown) =>
        new SupabaseStorageRepository({
          functions: {
            invoke: vi.fn(async () => ({ data: payload, error: null })),
          },
        } as unknown as SupabaseClient);

      const badPayloads: unknown[] = [
        null,
        [],
        {},
        { outcome: 'deleted', deleted: true, alreadyAbsent: true, publicPath: targetPath },
        { outcome: 'already_absent', deleted: false, alreadyAbsent: false, publicPath: targetPath },
        { outcome: 'deleted', deleted: false, alreadyAbsent: true, publicPath: targetPath },
        { outcome: 'already_absent', deleted: true, alreadyAbsent: false, publicPath: targetPath },
        { deleted: true, alreadyAbsent: false, publicPath: targetPath }, // missing outcome
        { outcome: 'deleted', deleted: true, alreadyAbsent: false }, // missing publicPath
        { outcome: 'deleted', deleted: true, alreadyAbsent: false, publicPath: `studio/${UUID_2}/display.webp` }, // mismatched path
        { outcome: 'deleted', deleted: true, alreadyAbsent: false, publicPath: targetPath, cleanupWarnings: [123] },
        { outcome: 'deleted', deleted: true, alreadyAbsent: false, publicPath: targetPath, cleanupWarnings: 'bad' },
      ];

      for (const payload of badPayloads) {
        await expect(makeRepo(payload).deleteEditorialMedia(targetPath)).rejects.toMatchObject({
          code: 'UNEXPECTED_ERROR',
        });
      }

      await expect(
        makeRepo({
          outcome: 'deleted',
          deleted: true,
          alreadyAbsent: false,
          publicPath: targetPath,
        }).deleteEditorialMedia(targetPath)
      ).resolves.toEqual({
        deleted: true,
        alreadyAbsent: false,
        outcome: 'deleted',
        publicPath: targetPath,
      });

      await expect(
        makeRepo({
          outcome: 'already_absent',
          deleted: false,
          alreadyAbsent: true,
          publicPath: targetPath,
          cleanupWarnings: ['Conservative check note'],
        }).deleteEditorialMedia(targetPath)
      ).resolves.toEqual({
        deleted: false,
        alreadyAbsent: true,
        outcome: 'already_absent',
        publicPath: targetPath,
        cleanupWarnings: ['Conservative check note'],
      });
    });

    it('blocks deletion when encoded /artwork-public%2F URL is stored in journal_entries', async () => {
      const targetPath = `journal/${UUID_1}/${UUID_2}/display.webp`;
      const encodedUrl = `https://proj.supabase.co/storage/v1/object/public/artwork-public%2Fjournal%2F${UUID_1}%2F${UUID_2}%2Fdisplay.webp`;

      const { deps, removedBatches } = createPaginatedWorkflowDeps({
        journalRows: [{ id: UUID_1, cover_image_path: encodedUrl }],
      });

      await expect(deleteEditorialMediaWorkflow(deps, { publicPath: targetPath })).rejects.toMatchObject({
        status: 409,
        code: 'MEDIA_IN_USE',
      });
      expect(removedBatches).toHaveLength(0);
    });
  });

  describe('NEW-46D-02 — Complete paginated editorial reference lookup (> 1,000 rows)', () => {
    it('scans > 1,000 journal records across multiple pages and detects references beyond page 1', async () => {
      const targetPath = `journal/${UUID_1}/${UUID_2}/display.webp`;
      const rows = Array.from({ length: 1250 }, (_, i) => ({
        id: makeIndexedUuid(i + 1),
        cover_image_path:
          i === 1199
            ? `https://proj.supabase.co/storage/v1/object/public/artwork-public/${targetPath}?v=4`
            : `journal/${makeIndexedUuid(i + 1)}/${UUID_3}/display.webp`,
      }));

      const { deps, pageCalls, removedBatches } = createPaginatedWorkflowDeps({ journalRows: rows });
      await expect(deleteEditorialMediaWorkflow(deps, { publicPath: targetPath })).rejects.toMatchObject({
        status: 409,
        code: 'MEDIA_IN_USE',
      });

      const journalPages = pageCalls.filter((c) => c.table === 'journal_entries');
      expect(journalPages.length).toBe(3); // 500 + 500 + 250
      expect(removedBatches).toHaveLength(0);
    });

    it('detects duplicate references across distant pages and completes cleanly when 0 of 1,250 rows match', async () => {
      const targetPath = `journal/${UUID_1}/${UUID_2}/display.webp`;
      const dupRows = Array.from({ length: 1250 }, (_, i) => ({
        id: makeIndexedUuid(i + 1),
        cover_image_path:
          i === 5 || i === 1210
            ? targetPath
            : `journal/${makeIndexedUuid(i + 1)}/${UUID_3}/display.webp`,
      }));

      const dupCtx = createPaginatedWorkflowDeps({ journalRows: dupRows });
      await expect(deleteEditorialMediaWorkflow(dupCtx.deps, { publicPath: targetPath })).rejects.toMatchObject({
        status: 409,
        code: 'MEDIA_IN_USE',
      });

      const cleanRows = Array.from({ length: 1250 }, (_, i) => ({
        id: makeIndexedUuid(i + 1),
        cover_image_path: `journal/${makeIndexedUuid(i + 1)}/${UUID_3}/display.webp`,
      }));
      const cleanCtx = createPaginatedWorkflowDeps({ journalRows: cleanRows });
      const res = await deleteEditorialMediaWorkflow(cleanCtx.deps, { publicPath: targetPath });
      expect(res.deleted).toBe(true);
      expect(res.outcome).toBe('deleted');
      expect(cleanCtx.removedBatches).toEqual([[targetPath]]);
      expect(cleanCtx.pageCalls.filter((c) => c.table === 'journal_entries').length).toBeGreaterThanOrEqual(6);
    });

    it('fails closed (503 REFERENCE_CHECK_FAILED) on query error, later-page pagination failure, missing count, or mid-page server truncation', async () => {
      const targetPath = `studio/${UUID_1}/display.webp`;
      const rows = Array.from({ length: 1100 }, (_, i) => ({
        id: makeIndexedUuid(i + 1),
        cover_image_path: `journal/${makeIndexedUuid(i + 1)}/${UUID_3}/display.webp`,
      }));

      // 1. Page 2 error
      const page2ErrCtx = createPaginatedWorkflowDeps({
        journalRows: rows,
        pageHook: async ({ table, pageCall, defaultResult }) =>
          table === 'journal_entries' && pageCall === 2
            ? { data: null, error: { message: 'page 2 statement timeout' }, count: null }
            : defaultResult,
      });
      await expect(deleteEditorialMediaWorkflow(page2ErrCtx.deps, { publicPath: targetPath })).rejects.toMatchObject({
        status: 503,
        code: 'REFERENCE_CHECK_FAILED',
      });
      expect(page2ErrCtx.removedBatches).toHaveLength(0);

      // 2. Missing exact count (completeness cannot be verified)
      const noCountCtx = createPaginatedWorkflowDeps({
        journalRows: rows.slice(0, 10),
        pageHook: async ({ table, defaultResult }) =>
          table === 'journal_entries'
            ? { data: defaultResult.data, error: null, count: null }
            : defaultResult,
      });
      await expect(deleteEditorialMediaWorkflow(noCountCtx.deps, { publicPath: targetPath })).rejects.toMatchObject({
        status: 503,
        code: 'REFERENCE_CHECK_FAILED',
      });

      // 3. Mid-page server truncation (server capped data below requested pageSize while count > returned)
      const truncatedCtx = createPaginatedWorkflowDeps({
        journalRows: rows,
        pageHook: async ({ table, defaultResult }) =>
          table === 'journal_entries'
            ? {
                data: (defaultResult.data ?? []).slice(0, 200),
                error: null,
                count: defaultResult.count,
              }
            : defaultResult,
      });
      await expect(deleteEditorialMediaWorkflow(truncatedCtx.deps, { publicPath: targetPath })).rejects.toMatchObject({
        status: 503,
        code: 'REFERENCE_CHECK_FAILED',
      });
      expect(truncatedCtx.removedBatches).toHaveLength(0);

      // 4. Studio query error also fails closed
      const studioErrCtx = createPaginatedWorkflowDeps({
        pageHook: async ({ table, defaultResult }) =>
          table === 'studio_settings'
            ? { data: null, error: { message: 'studio_settings unreachable' }, count: null }
            : defaultResult,
      });
      await expect(deleteEditorialMediaWorkflow(studioErrCtx.deps, { publicPath: targetPath })).rejects.toMatchObject({
        status: 503,
        code: 'REFERENCE_CHECK_FAILED',
      });
    });
  });

  describe('NEW-46D-03 — Editorial cleanup lifecycle & HTTP negative test matrix', () => {
    it('supports clearing & replacing covers/portraits, deleting entries with unreferenced/referenced covers, DB failure safety, retry locking, and transient recovery', async () => {
      const restoreCanvas = mockBrowserWebpCanvas();
      try {
        const coverA = `journal/${UUID_1}/${UUID_1}/display.webp`;
        const coverB = `journal/${UUID_1}/${UUID_2}/display.webp`;
        const sharedCover = `journal/${UUID_2}/${UUID_3}/display.webp`;
        const portraitA = `studio/${UUID_1}/display.webp`;
        const portraitB = `studio/${UUID_2}/display.webp`;

        let entries: JournalEntry[] = [
          {
            id: UUID_1,
            title: 'Entry One',
            slug: 'entry-one',
            excerpt: 'Summary one',
            content: 'Body one',
            status: 'published',
            coverImageUrl: `https://cdn.example/storage/v1/object/public/artwork-public/${coverA}`,
            createdAt: '2026-06-01T00:00:00Z',
            updatedAt: '2026-06-01T00:00:00Z',
          },
          {
            id: UUID_2,
            title: 'Entry Shared',
            slug: 'entry-shared',
            excerpt: 'Summary shared',
            content: 'Body shared',
            status: 'draft',
            coverImageUrl: `https://cdn.example/storage/v1/object/public/artwork-public/${sharedCover}`,
            createdAt: '2026-06-02T00:00:00Z',
            updatedAt: '2026-06-02T00:00:00Z',
          },
        ];

        let settings = createBaseSettings(portraitA);
        let failJournalUpdate = false;
        let failJournalCoverLink = false;
        let failSettingsUpdate = false;
        let deferredCleanupResolve: ((v: EditorialDeleteResult) => void) | null = null;
        let cleanupMode: 'ok' | 'fail' | 'conflict' | 'defer' = 'ok';
        const deleteCalls: string[] = [];
        const uploadedPaths: string[] = [];
        let portraitUploadSeq = 0;

        const provider: RepositoryProvider = {
          kind: 'supabase',
          artworks: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySlug: vi.fn(), getMediums: vi.fn(), getCategories: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
          frames: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySku: vi.fn(), listCompatibleForArtwork: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
          settings: {
            getSettings: vi.fn(async () => ({ ...settings })),
            updateSettings: vi.fn(async (patch) => {
              if (failSettingsUpdate) {
                throw new Error('DB update failed on studio_settings');
              }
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
            getAll: vi.fn(async () => [...entries]),
            listPublished: vi.fn(async () => entries.filter((e) => e.status === 'published')),
            getById: vi.fn(async (id) => entries.find((e) => e.id === id) ?? null),
            getBySlug: vi.fn(async () => null),
            create: vi.fn(),
            update: vi.fn(async (id, patch) => {
              if (failJournalUpdate) {
                throw new Error('DB update failed on journal_entries');
              }
              if (failJournalCoverLink && 'coverImageUrl' in patch && Object.keys(patch).length === 1) {
                throw new Error('DB cover link update failed');
              }
              entries = entries.map((e) => (e.id === id ? { ...e, ...patch } : e));
              return entries.find((e) => e.id === id)!;
            }),
            publish: vi.fn(),
            unpublish: vi.fn(),
            delete: vi.fn(async (id) => {
              entries = entries.filter((e) => e.id !== id);
              return true;
            }),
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
              const p = params.scope === 'journal' ? coverB : `studio/${++portraitUploadSeq === 1 ? UUID_2 : UUID_3}/display.webp`;
              uploadedPaths.push(p);
              return { publicPath: p, publicUrl: p, width: 1200, height: 900 };
            }),
            deleteEditorialMedia: vi.fn(async (publicPath: string): Promise<EditorialDeleteResult> => {
              deleteCalls.push(publicPath);
              if (cleanupMode === 'conflict') {
                throw createConflictError('Referenced by another record');
              }
              if (cleanupMode === 'fail') {
                throw new Error('502 transient Storage failure');
              }
              if (cleanupMode === 'defer') {
                return await new Promise<EditorialDeleteResult>((resolve) => {
                  deferredCleanupResolve = resolve;
                });
              }
              return {
                deleted: true,
                alreadyAbsent: false,
                outcome: 'deleted',
                publicPath,
              };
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

        setRepositoryProviderForTesting(provider);
        await act(async () => {
          root.render(
            <MemoryRouter>
              <JournalManager />
            </MemoryRouter>
          );
        });

        // 1. Journal DB failure during replacement preserves old cover & does NOT delete coverA
        await act(async () => {
          Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Edit'))!.click();
        });
        const jFile1 = container.querySelector('form input[type="file"]') as HTMLInputElement;
        await act(async () => {
          Object.defineProperty(jFile1, 'files', { value: [validPngFile()], configurable: true });
          jFile1.dispatchEvent(new Event('change', { bubbles: true }));
        });
        failJournalUpdate = true;
        await act(async () => {
          Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Publish Entry'))!.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        // Wait: upload happened after journal.update succeeded, so failing journal.update stops BEFORE coverB upload & coverA deletion!
        expect(entries[0].coverImageUrl).toContain(coverA);
        expect(deleteCalls).toEqual([]);
        failJournalUpdate = false;

        // 1b. DB cover-link failure AFTER uploadEditorialMedia cleans up orphaned coverB & preserves coverA
        failJournalCoverLink = true;
        await act(async () => {
          Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Publish Entry'))!.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(entries[0].coverImageUrl).toContain(coverA);
        expect(deleteCalls).toEqual([coverB]);
        failJournalCoverLink = false;
        deleteCalls.length = 0;

        // 2. Replace journal cover succeeds, transient cleanup failure -> Retry Cleanup double-click locked to 1 call, retry after second failure succeeds!
        cleanupMode = 'fail';
        await act(async () => {
          Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Publish Entry'))!.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(entries[0].coverImageUrl).toBe(coverB);
        expect(deleteCalls).toEqual([coverA]);
        expect(container.textContent).toContain('Retry Cleanup');

        // Retry once while still failing -> stays visible & retryable
        await act(async () => {
          Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Retry Cleanup'))!.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(deleteCalls).toEqual([coverA, coverA]);
        expect(container.textContent).toContain('Retry Cleanup');
        expect(entries[0].coverImageUrl).toBe(coverB); // saved content preserved

        // Double-click Retry Cleanup while in-flight -> only ONE additional call issued!
        cleanupMode = 'defer';
        await act(async () => {
          const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Retry Cleanup')
          )!;
          retryBtn.click();
          retryBtn.click();
        });
        expect(deleteCalls).toEqual([coverA, coverA, coverA]);
        await act(async () => {
          deferredCleanupResolve?.({
            deleted: true,
            alreadyAbsent: false,
            outcome: 'deleted',
            publicPath: coverA,
          });
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(container.textContent).not.toContain('Retry Cleanup');

        // 3. Clearing a journal cover with empty string cleans up coverB post-commit
        cleanupMode = 'ok';
        await act(async () => {
          Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Edit'))!.click();
        });
        await act(async () => {
          Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Clear')!.click();
        });
        await act(async () => {
          Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Publish Entry'))!.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(entries[0].coverImageUrl ?? '').toBe('');
        expect(deleteCalls[deleteCalls.length - 1]).toBe(coverB);

        // 4. Delete journal entry whose cover is still referenced elsewhere -> 409 preserves file cleanly without Retry button
        cleanupMode = 'conflict';
        await act(async () => {
          const delButtons = Array.from(container.querySelectorAll('button')).filter((b) =>
            b.textContent?.includes('Delete')
          );
          delButtons[1].click(); // Entry Shared
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(entries.some((e) => e.id === UUID_2)).toBe(false);
        expect(deleteCalls[deleteCalls.length - 1]).toBe(sharedCover);
        expect(container.textContent).toContain('remains preserved');
        expect(container.textContent).not.toContain('Retry Cleanup');

        // 5. Add a cover back to Entry One and delete Entry One with unreferenced cover -> deletes cover cleanly
        entries[0] = { ...entries[0], coverImageUrl: `journal/${UUID_1}/${UUID_4}/display.webp` };
        cleanupMode = 'ok';
        await act(async () => {
          root.render(
            <MemoryRouter key="journal-del-clean">
              <JournalManager />
            </MemoryRouter>
          );
        });
        await act(async () => {
          Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Delete'))!.click();
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(entries).toHaveLength(0);
        expect(deleteCalls[deleteCalls.length - 1]).toBe(`journal/${UUID_1}/${UUID_4}/display.webp`);

        // 6. SettingsManager: DB update failure cleans up uploaded portrait only & preserves old portrait
        await act(async () => {
          root.render(
            <MemoryRouter key="settings-db-fail">
              <SettingsManager />
            </MemoryRouter>
          );
        });
        const sFile1 = container.querySelector('form input[type="file"]') as HTMLInputElement;
        await act(async () => {
          Object.defineProperty(sFile1, 'files', { value: [validPngFile()], configurable: true });
          sFile1.dispatchEvent(new Event('change', { bubbles: true }));
        });
        failSettingsUpdate = true;
        await act(async () => {
          container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(settings.artistPortraitUrl).toBe(portraitA);
        expect(deleteCalls[deleteCalls.length - 1]).toBe(portraitB); // newly uploaded rolled back, old preserved!
        failSettingsUpdate = false;

        // 7. SettingsManager: replace portrait with transient failure + double-click Retry Cleanup lock + clear to ''
        cleanupMode = 'fail';
        await act(async () => {
          container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 20));
        });
        const newPortrait = settings.artistPortraitUrl;
        expect(newPortrait).toBe(`studio/${UUID_3}/display.webp`);
        expect(deleteCalls[deleteCalls.length - 1]).toBe(portraitA);
        expect(container.textContent).toContain('Retry Cleanup');

        cleanupMode = 'defer';
        const callCountBeforeRetry = deleteCalls.length;
        await act(async () => {
          const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Retry Cleanup')
          )!;
          retryBtn.click();
          retryBtn.click();
        });
        expect(deleteCalls.length).toBe(callCountBeforeRetry + 1);
        await act(async () => {
          deferredCleanupResolve?.({
            deleted: true,
            alreadyAbsent: false,
            outcome: 'deleted',
            publicPath: portraitA,
          });
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(container.textContent).not.toContain('Retry Cleanup');

        // Clear portrait to empty string -> deletes newPortrait cleanly
        cleanupMode = 'ok';
        await act(async () => {
          Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Clear'))!.click();
        });
        await act(async () => {
          container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 20));
        });
        expect(settings.artistPortraitUrl).toBe('');
        expect(deleteCalls[deleteCalls.length - 1]).toBe(newPortrait);

        // 8. Repository-level concurrent deduplication + retry idempotency
        let resolveRepoDefer: ((res: unknown) => void) | null = null;
        const invokeSpy = vi.fn(
          () =>
            new Promise((resolve) => {
              resolveRepoDefer = resolve;
            })
        );
        const dedupRepo = new SupabaseStorageRepository({
          functions: { invoke: invokeSpy },
        } as unknown as SupabaseClient);
        const p1 = dedupRepo.deleteEditorialMedia(portraitA);
        const p2 = dedupRepo.deleteEditorialMedia(portraitA);
        expect(invokeSpy).toHaveBeenCalledTimes(1);
        resolveRepoDefer!({
          data: { deleted: true, alreadyAbsent: false, outcome: 'deleted', publicPath: portraitA },
          error: null,
        });
        await expect(Promise.all([p1, p2])).resolves.toHaveLength(2);
      } finally {
        restoreCanvas();
      }
    });

    it('enforces full HTTP-level negative & positive test matrix on admin-artwork-media delete-editorial', async () => {
      const origin = 'https://studio.sidsartverse.test';
      const validPath = `studio/${UUID_1}/display.webp`;
      const callEdge = (req: Request, opts: PaginatedMockOptions = {}) => {
        const ctx = createPaginatedWorkflowDeps(opts);
        return handleAdminArtworkMediaRequest(req, {
          allowedOrigin: origin,
          isDevelopment: false,
          createClients: () => ({
            userClient: ctx.deps.userClient,
            serviceClient: ctx.deps.serviceClient,
            requireAal2: true,
          }),
        });
      };

      const makeReq = (body: string, headers?: Record<string, string>) =>
        new Request('https://example.supabase.co/functions/v1/admin-artwork-media', {
          method: 'POST',
          headers: {
            Origin: origin,
            Authorization: 'Bearer valid-jwt',
            'Content-Type': 'application/json',
            ...headers,
          },
          body,
        });

      // 1. Malformed JSON -> 400 INVALID_JSON
      const malformedRes = await callEdge(makeReq('{bad-json'));
      expect(malformedRes.status).toBe(400);
      expect(((await malformedRes.json()) as { code: string }).code).toBe('INVALID_JSON');

      // 2. Untrusted CORS Origin -> 403 ORIGIN_NOT_ALLOWED without ACAO header
      const badOriginRes = await callEdge(
        makeReq(JSON.stringify({ action: 'delete-editorial', publicPath: validPath }), {
          Origin: 'https://attacker.example',
        })
      );
      expect(badOriginRes.status).toBe(403);
      expect(badOriginRes.headers.get('Access-Control-Allow-Origin')).toBeNull();

      // 3. Unauthenticated request (missing header -> 401 MISSING_AUTH_HEADER, invalid JWT -> 401 INVALID_JWT)
      const unauthReq = new Request('https://example.supabase.co/functions/v1/admin-artwork-media', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete-editorial', publicPath: validPath }),
      });
      const unauthRes = await callEdge(unauthReq, { callerAuth: { hasUser: false } });
      expect(unauthRes.status).toBe(401);
      expect(((await unauthRes.json()) as { code: string }).code).toBe('MISSING_AUTH_HEADER');

      const badJwtRes = await callEdge(
        makeReq(JSON.stringify({ action: 'delete-editorial', publicPath: validPath })),
        { callerAuth: { hasUser: false } }
      );
      expect(badJwtRes.status).toBe(401);
      expect(((await badJwtRes.json()) as { code: string }).code).toBe('INVALID_JWT');

      // 4. Non-admin authenticated user -> 403 FORBIDDEN_NON_ADMIN
      const nonAdminRes = await callEdge(
        makeReq(JSON.stringify({ action: 'delete-editorial', publicPath: validPath })),
        { callerAuth: { isAdminRpc: false, adminRowActive: false } }
      );
      expect(nonAdminRes.status).toBe(403);
      expect(((await nonAdminRes.json()) as { code: string }).code).toBe('FORBIDDEN_NON_ADMIN');

      // 5. Admin without AAL2 MFA -> 403 MFA_AAL2_REQUIRED
      const aal1Res = await callEdge(
        makeReq(JSON.stringify({ action: 'delete-editorial', publicPath: validPath })),
        { callerAuth: { aal: 'aal1', isAdminRpc: true, adminRowActive: true } }
      );
      expect(aal1Res.status).toBe(403);
      expect(((await aal1Res.json()) as { code: string }).code).toBe('MFA_AAL2_REQUIRED');

      // 6. Invalid paths -> 400 (artworks/, originals/, traversal, empty)
      for (const badPath of [
        '',
        `artworks/${UUID_1}/${UUID_2}/display.webp`,
        `originals/${UUID_1}/${UUID_2}.jpg`,
        `studio/${UUID_1}/../display.webp`,
      ]) {
        const badPathRes = await callEdge(
          makeReq(JSON.stringify({ action: 'delete-editorial', publicPath: badPath }))
        );
        expect(badPathRes.status).toBe(400);
      }

      // 7. Referenced object -> 409 MEDIA_IN_USE
      const refRes = await callEdge(
        makeReq(JSON.stringify({ action: 'delete-editorial', publicPath: validPath })),
        { studioRows: [{ id: 1, artist_portrait_path: validPath }] }
      );
      expect(refRes.status).toBe(409);
      expect(((await refRes.json()) as { code: string }).code).toBe('MEDIA_IN_USE');

      // 8. Reference check failure -> 503 REFERENCE_CHECK_FAILED
      const refFailRes = await callEdge(
        makeReq(JSON.stringify({ action: 'delete-editorial', publicPath: validPath })),
        {
          pageHook: async () => ({
            data: null,
            error: { message: 'database read failed postgres://secret@db' },
            count: null,
          }),
        }
      );
      expect(refFailRes.status).toBe(503);
      expect(((await refFailRes.json()) as { code: string }).code).toBe('REFERENCE_CHECK_FAILED');

      // 9. Storage failure -> 502 EDITORIAL_DELETE_FAILED without leaking internal secrets
      const storageFailRes = await callEdge(
        makeReq(JSON.stringify({ action: 'delete-editorial', publicPath: validPath })),
        {
          removeResult: async () => ({
            data: null,
            error: { message: 'postgresql://secret:pass@db/main failure' },
          }),
        }
      );
      expect(storageFailRes.status).toBe(502);
      const storageFailBody = (await storageFailRes.json()) as { code: string; error: string };
      expect(storageFailBody.code).toBe('EDITORIAL_DELETE_FAILED');
      expect(storageFailBody.error).not.toContain('postgresql://');

      // 9. Successful deletion -> 200 deleted:true, alreadyAbsent:false
      const okRes = await callEdge(
        makeReq(JSON.stringify({ action: 'delete-editorial', publicPath: validPath }))
      );
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      await expect(okRes.json()).resolves.toEqual({
        deleted: true,
        alreadyAbsent: false,
        outcome: 'deleted',
        publicPath: validPath,
        cleanupWarnings: [],
      });

      // 10. Idempotent already-absent deletion -> 200 deleted:false, alreadyAbsent:true
      const absentRes = await callEdge(
        makeReq(JSON.stringify({ action: 'delete-editorial', publicPath: validPath })),
        { removeResult: async () => ({ data: [], error: null }) }
      );
      expect(absentRes.status).toBe(200);
      await expect(absentRes.json()).resolves.toEqual({
        deleted: false,
        alreadyAbsent: true,
        outcome: 'already_absent',
        publicPath: validPath,
        cleanupWarnings: [],
      });
    });
  });
});
