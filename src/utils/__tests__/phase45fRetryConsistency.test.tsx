import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepositoryProvider } from '../../repositories/interfaces';
import {
  resetRepositoryProviderCache,
  setRepositoryProviderForTesting,
} from '../../repositories/provider';
import { SupabaseArtworkRepository } from '../../repositories/supabase/supabaseCoreRepositories';
import { ArtworkManager } from '../../components/admin/ArtworkManager';
import {
  uploadArtworkMediaWorkflow,
  type ArtworkStorageServiceClient,
  type WorkflowDependencies,
} from '../../../supabase/functions/_shared/artworkStorageWorkflow';
import type { Artwork, PrintSizeOption } from '../../types/artwork';
import type { SupabaseClient } from '@supabase/supabase-js';

function createValidJpegFile(name = 'monsoon.jpg'): File {
  // Minimal valid JPEG SOI + SOF markers sufficient for file object & canvas mocks
  return new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], name, {
    type: 'image/jpeg',
  });
}

function mockBrowserWebpCanvas(options?: { failToBlob?: boolean }) {
  const origFileReader = globalThis.FileReader;
  const origImage = globalThis.Image;

  class MockFileReader {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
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
    if (options?.failToBlob) {
      cb(null);
      return;
    }
    // Minimal RIFF....WEBP binary signature for derivative validation
    cb(
      new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x0c, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])], {
        type: 'image/webp',
      })
    );
  });

  return () => {
    globalThis.FileReader = origFileReader;
    globalThis.Image = origImage;
  };
}

interface StrictDbRecord {
  artwork: Artwork & { isArchived: boolean };
  images: Array<{
    id: string;
    artworkId: string;
    displayUrl: string;
    thumbnailUrl: string;
    sortOrder: number;
  }>;
}

function createStrictPostgreSqlStyleProvider(controls: {
  failDbCreate?: boolean;
  failStorageUpload?: boolean;
  failStorageReplace?: boolean;
  failReload?: boolean;
  forceReturnPrimaryOnCreate?: boolean;
}) {
  let createSeq = 0;
  let imgSeq = 0;
  const rows: StrictDbRecord[] = [];
  const usedSlugs = new Set<string>(); // Enforces global non-partial UNIQUE(slug) including archived rows!

  const toPublicList = () =>
    rows
      .filter((r) => !r.artwork.isArchived)
      .map((r) => {
        const primary = [...r.images].sort((a, b) => a.sortOrder - b.sortOrder)[0];
        return {
          ...r.artwork,
          imageUrl: primary?.displayUrl ?? r.artwork.imageUrl,
          thumbnailUrl: primary?.thumbnailUrl ?? r.artwork.thumbnailUrl,
          primaryImageId: primary?.id ?? r.artwork.primaryImageId,
        };
      });

  const provider: RepositoryProvider = {
    kind: 'supabase',
    artworks: {
      getAll: vi.fn(async () => {
        if (controls.failReload) {
          throw new Error('Transient network timeout refreshing catalogue');
        }
        return toPublicList();
      }),
      getById: vi.fn(async (id) => toPublicList().find((a) => a.id === id) ?? null),
      getBySlug: vi.fn(async (slug) => toPublicList().find((a) => a.slug === slug) ?? null),
      getMediums: vi.fn(async () => []),
      getCategories: vi.fn(async () => []),
      create: vi.fn(async (input) => {
        if (controls.failDbCreate) {
          throw new Error('503 database write temporarily unavailable');
        }
        const resolvedSlug =
          input.slug?.trim() ||
          input.title
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9\s-]/g, '')
            .replace(/\s+/g, '-');
        if (usedSlugs.has(resolvedSlug)) {
          const dupErr = Object.assign(
            new Error('Artwork URL slug already exists (23505 unique constraint).'),
            { code: 'CONFLICT', status: 409 }
          );
          throw dupErr;
        }
        usedSlugs.add(resolvedSlug);
        createSeq += 1;
        const created: Artwork & { isArchived: boolean } = {
          ...input,
          id: `art-uuid-${createSeq}`,
          slug: resolvedSlug,
          isArchived: false,
          printSizes: input.printSizes ? input.printSizes.map((p: PrintSizeOption) => ({ ...p })) : undefined,
        };
        const images = controls.forceReturnPrimaryOnCreate
          ? [
              {
                id: 'img-preassigned-1',
                artworkId: created.id,
                displayUrl: 'https://cdn.example/artwork-public/artworks/pre/display.webp',
                thumbnailUrl: 'https://cdn.example/artwork-public/artworks/pre/thumb.webp',
                sortOrder: 0,
              },
            ]
          : [];
        rows.push({ artwork: created, images });
        return {
          ...created,
          ...(images[0]
            ? {
                primaryImageId: images[0].id,
                primaryImageVersion: 1,
                imageUrl: images[0].displayUrl,
                thumbnailUrl: images[0].thumbnailUrl,
              }
            : {}),
        };
      }),
      update: vi.fn(async (id, patch) => {
        const rec = rows.find((r) => r.artwork.id === id);
        if (!rec) throw new Error(`Artwork ${id} not found`);
        if (patch.slug !== undefined && patch.slug !== rec.artwork.slug) {
          if (!patch.slug.trim()) throw new Error('Artwork URL slug cannot be blank.');
          if (usedSlugs.has(patch.slug)) {
            throw Object.assign(new Error('Artwork URL slug already exists.'), {
              code: 'CONFLICT',
              status: 409,
            });
          }
          usedSlugs.delete(rec.artwork.slug);
          usedSlugs.add(patch.slug);
        }
        rec.artwork = {
          ...rec.artwork,
          ...patch,
          imageUrl: patch.imageUrl ?? rec.artwork.imageUrl,
          printSizes:
            patch.printSizes !== undefined
              ? patch.printSizes.map((p: PrintSizeOption) => ({ ...p }))
              : rec.artwork.printSizes,
        };
        const primary = [...rec.images].sort((a, b) => a.sortOrder - b.sortOrder)[0];
        return {
          ...rec.artwork,
          imageUrl: primary?.displayUrl ?? rec.artwork.imageUrl,
          thumbnailUrl: primary?.thumbnailUrl ?? rec.artwork.thumbnailUrl,
          primaryImageId: primary?.id ?? rec.artwork.primaryImageId,
        };
      }),
      delete: vi.fn(async (id) => {
        // Real PostgreSQL behavior: soft-archive retains row AND slug in usedSlugs!
        const rec = rows.find((r) => r.artwork.id === id);
        if (!rec) return false;
        rec.artwork.isArchived = true;
        return true;
      }),
    },
    frames: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySku: vi.fn(), listCompatibleForArtwork: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    settings: { getSettings: vi.fn(), updateSettings: vi.fn(), getAll: vi.fn(), getById: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    journal: { getAll: vi.fn(async () => []), listPublished: vi.fn(async () => []), getById: vi.fn(), getBySlug: vi.fn(), create: vi.fn(), update: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), delete: vi.fn() },
    inquiries: { getAll: vi.fn(async () => []), getById: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn(), exportLeads: vi.fn() },
    inventory: { getAll: vi.fn(), getById: vi.fn(), getByArtworkId: vi.fn(), getByPrintSizeId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), reserve: vi.fn(), release: vi.fn(), confirmSale: vi.fn() },
    orders: { getAll: vi.fn(), getById: vi.fn(), getByOrderNumber: vi.fn(), getByCustomerId: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn() },
    customers: { getAll: vi.fn(), getById: vi.fn(), getByAuthUserId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), listAddresses: vi.fn(), saveAddress: vi.fn(), deleteAddress: vi.fn() },
    storage: {
      resolvePublicUrl: (p) => p ?? '',
      getOriginalSignedUrl: vi.fn(),
      uploadArtworkMedia: vi.fn(async (params) => {
        if (controls.failStorageUpload) {
          throw new Error('503 object storage upload failed');
        }
        const rec = rows.find((r) => r.artwork.id === params.artworkId);
        if (!rec) throw new Error('Missing parent artwork row');
        imgSeq += 1;
        const imgId = `img-uuid-${imgSeq}`;
        const displayUrl = `https://cdn.example/artwork-public/artworks/${params.artworkId}/${imgId}/display.webp`;
        const thumbnailUrl = `https://cdn.example/artwork-public/artworks/${params.artworkId}/${imgId}/thumb.webp`;
        rec.images.push({
          id: imgId,
          artworkId: params.artworkId,
          displayUrl,
          thumbnailUrl,
          sortOrder: params.sortOrder ?? 0,
        });
        return {
          imageId: imgId,
          artworkId: params.artworkId,
          displayUrl,
          thumbnailUrl,
        };
      }),
      replaceArtworkMedia: vi.fn(async (params) => {
        if (controls.failStorageReplace) {
          throw new Error('Replacement edge upload failed');
        }
        for (const r of rows) {
          const img = r.images.find((i) => i.id === params.imageId);
          if (img) {
            img.displayUrl = `https://cdn.example/artwork-public/artworks/${r.artwork.id}/${img.id}/display-v2.webp`;
            img.thumbnailUrl = `https://cdn.example/artwork-public/artworks/${r.artwork.id}/${img.id}/thumb-v2.webp`;
            return {
              imageId: img.id,
              artworkId: r.artwork.id,
              displayUrl: img.displayUrl,
              thumbnailUrl: img.thumbnailUrl,
            };
          }
        }
        throw new Error('Image not found');
      }),
      uploadEditorialMedia: vi.fn(),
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

  return { provider, rows, usedSlugs };
}

function setReactInputValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Phase 4.5F Artwork Creation Rollback & Retry Consistency', () => {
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

  it('Scenario 1: New artwork creation with metadata, print sizes, and WebP media succeeds cleanly', async () => {
    const restoreCanvas = mockBrowserWebpCanvas();
    try {
      const ctx = createStrictPostgreSqlStyleProvider({});
      setRepositoryProviderForTesting(ctx.provider);

      await act(async () => {
        root.render(
          <MemoryRouter>
            <ArtworkManager />
          </MemoryRouter>
        );
      });

      const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Add Artwork')
      )!;
      await act(async () => {
        addBtn.click();
      });

      const titleInput = container.querySelector('form input[type="text"]') as HTMLInputElement;
      const selects = container.querySelectorAll('form select');
      const statusSelect = selects[1] as HTMLSelectElement;
      const fileInput = container.querySelector('form input[type="file"]') as HTMLInputElement;

      await act(async () => {
        setReactInputValue(titleInput, 'Monsoon Study');
        setReactInputValue(statusSelect, 'print_edition');
      });

      const addPrintBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Add Size')
      )!;
      await act(async () => {
        addPrintBtn.click();
        Object.defineProperty(fileInput, 'files', {
          value: [createValidJpegFile()],
          configurable: true,
        });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(ctx.rows).toHaveLength(1);
      expect(ctx.rows[0].artwork.slug).toBe('monsoon-study');
      expect(ctx.rows[0].artwork.isArchived).toBe(false);
      expect(ctx.rows[0].artwork.printSizes).toHaveLength(1);
      expect(ctx.rows[0].images).toHaveLength(1);
      expect(container.querySelector('form')).toBeNull();
    } finally {
      restoreCanvas();
    }
  });

  it('Scenarios 2-5: Failed upload retains original artwork ID & slug (no soft-archive), retry with original slug succeeds with zero duplicate artworks or media', async () => {
    const restoreCanvas = mockBrowserWebpCanvas();
    try {
      const controls = { failStorageUpload: true };
      const ctx = createStrictPostgreSqlStyleProvider(controls);
      setRepositoryProviderForTesting(ctx.provider);

      await act(async () => {
        root.render(
          <MemoryRouter>
            <ArtworkManager />
          </MemoryRouter>
        );
      });

      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Add Artwork'))!
          .click();
      });

      const titleInput = container.querySelector('form input[type="text"]') as HTMLInputElement;
      const selects = container.querySelectorAll('form select');
      const statusSelect = selects[1] as HTMLSelectElement;
      const fileInput = container.querySelector('form input[type="file"]') as HTMLInputElement;

      await act(async () => {
        setReactInputValue(titleInput, 'Konkan Dusk');
        setReactInputValue(statusSelect, 'print_edition');
      });

      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Add Size'))!
          .click();
        Object.defineProperty(fileInput, 'files', {
          value: [createValidJpegFile()],
          configurable: true,
        });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      // Attempt 1: upload fails
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      // Critical NEW-45E-01 checks:
      // 1. delete() was NOT called -> row is NOT soft-archived!
      // 2. Original artwork ID & slug remain retained without ghost duplicates.
      expect(ctx.provider.artworks.delete).not.toHaveBeenCalled();
      expect(ctx.rows).toHaveLength(1);
      expect(ctx.rows[0].artwork.isArchived).toBe(false);
      expect(ctx.rows[0].artwork.slug).toBe('konkan-dusk');
      expect(ctx.rows[0].images).toHaveLength(0);
      expect(container.querySelector('form')).not.toBeNull();
      expect(container.textContent).toContain('Retry Upload & Save');
      expect(container.textContent).toContain('konkan-dusk');

      // Attempt 2: Retry with exact same original slug (strict UNIQUE(slug) DB must accept update cleanly!)
      controls.failStorageUpload = false;
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(ctx.provider.artworks.create).toHaveBeenCalledTimes(1);
      expect(ctx.provider.artworks.update).toHaveBeenCalledTimes(1);
      expect(ctx.provider.artworks.update).toHaveBeenCalledWith(
        'art-uuid-1',
        expect.objectContaining({
          slug: 'konkan-dusk',
          printSizes: expect.arrayContaining([
            expect.objectContaining<Partial<PrintSizeOption>>({ widthInches: 16, heightInches: 20 }),
          ]),
        })
      );
      expect(ctx.rows).toHaveLength(1);
      expect(ctx.rows[0].artwork.id).toBe('art-uuid-1');
      expect(ctx.rows[0].artwork.slug).toBe('konkan-dusk');
      expect(ctx.rows[0].artwork.isArchived).toBe(false);
      expect(ctx.rows[0].artwork.printSizes).toHaveLength(1);
      expect(ctx.rows[0].images).toHaveLength(1);
      expect(container.querySelector('form')).toBeNull();
    } finally {
      restoreCanvas();
    }
  });

  it('Failure Stages: handles DB insert failure and pre-DB encoding failure cleanly with zero orphan records', async () => {
    // Stage 2: Client WebP encoding failure BEFORE DB insert
    const restoreFailingCanvas = mockBrowserWebpCanvas({ failToBlob: true });
    try {
      const controls = { failDbCreate: false };
      const ctx = createStrictPostgreSqlStyleProvider(controls);
      setRepositoryProviderForTesting(ctx.provider);

      await act(async () => {
        root.render(
          <MemoryRouter>
            <ArtworkManager />
          </MemoryRouter>
        );
      });

      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Add Artwork'))!
          .click();
      });

      const titleInput = container.querySelector('form input[type="text"]') as HTMLInputElement;
      const fileInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      await act(async () => {
        setReactInputValue(titleInput, 'Encoding Blip');
        Object.defineProperty(fileInput, 'files', {
          value: [createValidJpegFile()],
          configurable: true,
        });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      // Zero DB rows created when WebP encoding fails
      expect(ctx.provider.artworks.create).not.toHaveBeenCalled();
      expect(ctx.rows).toHaveLength(0);
    } finally {
      restoreFailingCanvas();
    }

    // Stage 1: DB insert failure leaves zero rows and retry succeeds cleanly
    const restoreCanvas = mockBrowserWebpCanvas();
    try {
      const controls = { failDbCreate: true };
      const ctx = createStrictPostgreSqlStyleProvider(controls);
      setRepositoryProviderForTesting(ctx.provider);

      await act(async () => {
        root.render(
          <MemoryRouter key="stage-1">
            <ArtworkManager />
          </MemoryRouter>
        );
      });

      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Add Artwork'))!
          .click();
      });

      const titleInput = container.querySelector('form input[type="text"]') as HTMLInputElement;
      const fileInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      await act(async () => {
        setReactInputValue(titleInput, 'Transient DB Failure');
        Object.defineProperty(fileInput, 'files', {
          value: [createValidJpegFile()],
          configurable: true,
        });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(ctx.rows).toHaveLength(0);
      expect(container.textContent).toContain('503 database write temporarily unavailable');

      controls.failDbCreate = false;
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(ctx.rows).toHaveLength(1);
      expect(ctx.rows[0].artwork.slug).toBe('transient-db-failure');
      expect(ctx.rows[0].images).toHaveLength(1);
    } finally {
      restoreCanvas();
    }
  });

  it('Failure Stage 4: uploadArtworkMediaWorkflow removes uploaded Storage files if artwork_images DB insert fails', async () => {
    const removedStorageSets: Array<{ bucket: string; paths: string[] }> = [];
    const jpegBytes = new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x10, 0x03, 0x01, 0x22, 0x00,
      0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
    ]);
    // Minimal RIFF....WEBP VP8 header (26+ bytes) with 16x16 dimensions
    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
      0x20, 0x0e, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x10, 0x00, 0x10, 0x00,
    ]);

    const mockServiceClient = {
      storage: {
        from: vi.fn((bucket: string) => ({
          upload: vi.fn(async (path: string) => ({ data: { path }, error: null })),
          remove: vi.fn(async (paths: string[]) => {
            removedStorageSets.push({ bucket, paths });
            return { data: paths, error: null };
          }),
          createSignedUrl: vi.fn(async () => ({
            data: { signedUrl: 'https://cdn.example/signed' },
            error: null,
          })),
        })),
      },
      from: vi.fn((table: string) => {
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
        if (table === 'artworks') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: '33333333-3333-4333-8333-333333333333', title: 'Coastal Light' },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          insert: () => ({
            select: () => ({
              single: async () => ({
                data: null,
                error: { message: 'simulated artwork_images constraint error' },
              }),
            }),
          }),
        };
      }),
    } as unknown as ArtworkStorageServiceClient;

    const deps: WorkflowDependencies = {
      authorizationHeader: 'Bearer valid-admin-jwt',
      userClient: {
        auth: {
          getUser: async () => ({
            data: { user: { id: 'admin-auth-1', email: 'sid@sidsartverse.test', aal: 'aal2' } },
            error: null,
          }),
        },
        rpc: async () => ({ data: true, error: null }),
      },
      serviceClient: mockServiceClient,
      imageProcessor: {
        processArtworkUpload: async () => ({
          original: {
            mimeType: 'image/jpeg',
            naturalWidth: 16,
            naturalHeight: 16,
            orientation: 1,
            byteLength: jpegBytes.byteLength,
            bytes: jpegBytes,
          },
          display: {
            bytes: webpBytes,
            mimeType: 'image/webp',
            width: 16,
            height: 16,
            quality: 86,
          },
          thumbnail: {
            bytes: webpBytes,
            mimeType: 'image/webp',
            width: 16,
            height: 16,
            quality: 82,
          },
          exifStripped: true,
        }),
      },
    };

    await expect(
      uploadArtworkMediaWorkflow(deps, {
        artworkId: '33333333-3333-4333-8333-333333333333',
        originalBytes: jpegBytes,
        declaredMime: 'image/jpeg',
        originalFilename: 'orig.jpg',
        sortOrder: 0,
      })
    ).rejects.toMatchObject({ status: 500 });

    // Verified compensation: both private original and public derivatives were cleaned up from Storage
    expect(removedStorageSets.some((s) => s.bucket === 'artwork-originals')).toBe(true);
    expect(removedStorageSets.some((s) => s.bucket === 'artwork-public')).toBe(true);
  });

  it('Failure Stages 5 & 6: Routes pre-assigned primaryImageId to replaceArtworkMedia (no duplicate image rows) and survives final reload() failure safely', async () => {
    const restoreCanvas = mockBrowserWebpCanvas();
    try {
      const controls = {
        forceReturnPrimaryOnCreate: true,
        failReload: false,
      };
      const ctx = createStrictPostgreSqlStyleProvider(controls);
      setRepositoryProviderForTesting(ctx.provider);

      await act(async () => {
        root.render(
          <MemoryRouter>
            <ArtworkManager />
          </MemoryRouter>
        );
      });

      // Stage 5 check: created artwork returns an existing primaryImageId -> uses replaceArtworkMedia rather than double-inserting artwork_images
      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Add Artwork'))!
          .click();
      });

      let titleInput = container.querySelector('form input[type="text"]') as HTMLInputElement;
      let fileInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      await act(async () => {
        setReactInputValue(titleInput, 'Primary Slot Reuse');
        Object.defineProperty(fileInput, 'files', {
          value: [createValidJpegFile()],
          configurable: true,
        });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      // Stage 6 check: reload fails ONLY after create + media upload finish cleanly
      controls.failReload = true;
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(ctx.provider.storage!.replaceArtworkMedia).toHaveBeenCalledTimes(1);
      expect(ctx.provider.storage!.uploadArtworkMedia).not.toHaveBeenCalled();
      expect(ctx.rows[0].images).toHaveLength(1);
      // Form closes cleanly rather than letting user re-submit; Retry button reloads safely without re-uploading
      expect(container.querySelector('form')).toBeNull();
      expect(container.textContent).toContain('refreshing the catalogue list failed');

      controls.failReload = false;
      const retryRefreshBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Retry')
      )!;
      await act(async () => {
        retryRefreshBtn.click();
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(ctx.rows).toHaveLength(1);
      expect(ctx.rows[0].images).toHaveLength(1);
      expect(container.textContent).toContain('Primary Slot Reuse');
    } finally {
      restoreCanvas();
    }
  });

  it('Scenario 7: Existing artwork replacement failure preserves old artwork and old primary image', async () => {
    const restoreCanvas = mockBrowserWebpCanvas();
    try {
      const ctx = createStrictPostgreSqlStyleProvider({ failStorageReplace: true });
      await ctx.provider.artworks.create({
        title: 'Existing Sea',
        slug: 'existing-sea',
        artistName: 'Siddhesh Gaonkar',
        medium: 'Acrylic on Canvas',
        year: 2026,
        widthInches: 24,
        heightInches: 24,
        depthInches: 0.75,
        basePriceINR: 30000,
        status: 'available',
        isStretchedCanvas: true,
        imageUrl: '',
        description: 'Existing piece',
        provenance: 'Studio',
      });
      ctx.rows[0].images.push({
        id: 'img-existing-1',
        artworkId: 'art-uuid-1',
        displayUrl: 'https://cdn.example/artwork-public/artworks/art-uuid-1/img-existing-1/display.webp',
        thumbnailUrl: 'https://cdn.example/artwork-public/artworks/art-uuid-1/img-existing-1/thumb.webp',
        sortOrder: 0,
      });

      setRepositoryProviderForTesting(ctx.provider);
      await act(async () => {
        root.render(
          <MemoryRouter>
            <ArtworkManager />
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
        Object.defineProperty(fileInput, 'files', {
          value: [createValidJpegFile('new-version.jpg')],
          configurable: true,
        });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(ctx.provider.artworks.delete).not.toHaveBeenCalled();
      expect(ctx.rows[0].artwork.isArchived).toBe(false);
      expect(ctx.rows[0].images[0].displayUrl).toContain('img-existing-1/display.webp');
      expect(container.textContent).toContain('Existing artwork data remains preserved');
    } finally {
      restoreCanvas();
    }
  });

  it('Scenario 8: SupabaseArtworkRepository rejects duplicate archived slugs and rejects blank explicit slugs on update', async () => {
    const fakeClient = {
      from: vi.fn(() => ({
        insert: () => ({
          select: () => ({
            single: async () => ({
              data: null,
              error: {
                code: '23505',
                message: 'duplicate key value violates unique constraint "artworks_slug_key"',
              },
            }),
          }),
        }),
      })),
    } as unknown as SupabaseClient;

    const repo = new SupabaseArtworkRepository(fakeClient);
    await expect(
      repo.create({
        title: 'Archived Original Title',
        slug: 'archived-slug',
        artistName: 'Siddhesh Gaonkar',
        medium: 'Acrylic on Canvas',
        year: 2026,
        widthInches: 18,
        heightInches: 24,
        depthInches: 0.75,
        basePriceINR: 25000,
        status: 'available',
        isStretchedCanvas: true,
        imageUrl: '',
        description: 'desc',
        provenance: 'Studio',
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    await expect(
      repo.update('11111111-1111-4111-8111-111111111111', {
        title: 'Still Titled',
        slug: '   ',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('Scenario 9: Local provider create & edit artwork behavior remains unchanged', async () => {
    const restoreCanvas = mockBrowserWebpCanvas();
    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <ArtworkManager />
          </MemoryRouter>
        );
      });

      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Add Artwork'))!
          .click();
      });

      const titleInput = container.querySelector('form input[type="text"]') as HTMLInputElement;
      const imageUrlInput = container.querySelector('form input[placeholder*="/images"]') as HTMLInputElement;
      await act(async () => {
        setReactInputValue(titleInput, 'Local Studio Sketch');
        if (imageUrlInput) {
          setReactInputValue(imageUrlInput, '/images/placeholder.jpg');
        }
      });

      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(container.querySelector('form')).toBeNull();
      expect(container.textContent).toContain('Local Studio Sketch');
    } finally {
      restoreCanvas();
    }
  });
});
