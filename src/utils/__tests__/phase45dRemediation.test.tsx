import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthChangeEvent, Session, SupabaseClient } from '@supabase/supabase-js';
import type { RepositoryProvider } from '../../repositories/interfaces';
import {
  resetRepositoryProviderCache,
  setRepositoryProviderForTesting,
} from '../../repositories/provider';
import { SupabaseArtworkRepository } from '../../repositories/supabase/supabaseCoreRepositories';
import { SupabaseStorageRepository } from '../../repositories/supabase/supabaseStorageRepository';
import { buildCorsHeaders } from '../../../supabase/functions/_shared/edgeRuntime';
import { handleAdminArtworkMediaRequest } from '../../../supabase/functions/admin-artwork-media/index';
import { handleAdminOriginalSignedUrlRequest } from '../../../supabase/functions/admin-original-signed-url/index';
import { uploadArtworkMediaWorkflow } from '../../../supabase/functions/_shared/artworkStorageWorkflow';
import { AdminAuthGate } from '../../components/admin/AdminAuthGate';
import { ArtworkManager } from '../../components/admin/ArtworkManager';
import { JournalManager } from '../../components/admin/JournalManager';
import { SettingsManager } from '../../components/admin/SettingsManager';
import { AboutPage } from '../../pages/AboutPage';
import { ContactPage } from '../../pages/ContactPage';
import type { Artwork } from '../../types/artwork';
import type { JournalEntry } from '../../types/journal';
import type { ArtistSettings } from '../../types/settings';

function createBaseSettings(): ArtistSettings {
  return {
    artistName: "Sid's Artverse",
    displayArtistName: 'Siddhesh Gaonkar',
    studioTitle: 'Original Works & Framing Atelier',
    tagline: 'Where imagination becomes art.',
    heroHeadline: 'Where imagination becomes art.',
    artistBiography: 'Studio biography',
    artistPhilosophy: 'Philosophy',
    paintingTechniques: 'Techniques',
    exhibitionInfo: 'Goa studio',
    artistPortraitUrl: '',
    whatsappNumber: '+91 87932 42979',
    email: 'studio@sidsartverse.example',
    instagramUrl: 'https://instagram.com/sketchupsid',
    location: 'Goa, India',
  };
}

function createSampleArtwork(overrides?: Partial<Artwork>): Artwork {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Konkan Tide',
    slug: 'konkan-tide',
    artistName: 'Siddhesh Gaonkar',
    medium: 'Acrylic on Canvas',
    year: 2026,
    widthInches: 18,
    heightInches: 24,
    depthInches: 0.75,
    basePriceINR: 28000,
    status: 'available',
    isStretchedCanvas: true,
    imageUrl: 'https://cdn.example/artwork-public/artworks/111/222/display.webp',
    thumbnailUrl: 'https://cdn.example/artwork-public/artworks/111/222/thumb.webp',
    primaryImageId: '22222222-2222-4222-8222-222222222222',
    description: 'Oil on canvas study.',
    provenance: 'Artist studio.',
    ...overrides,
  };
}

function mockBrowserWebpCanvas() {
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
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
    cb(
      new Blob(
        [new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x04, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])],
        { type: 'image/webp' }
      )
    )
  );

  return () => {
    globalThis.FileReader = origFileReader;
    globalThis.Image = origImage;
  };
}

describe('Phase 4.5D Integration Defect Remediation Verification', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    sessionStorage.clear();
    resetRepositoryProviderCache();
    vi.stubGlobal('scrollTo', () => {});
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    resetRepositoryProviderCache();
    vi.restoreAllMocks();
  });

  it('F45C-01: persists/restores printSizes, rolls back partial create failures, and preserves edited artworks on replace error', async () => {
    // 1. Repository printSizes + duplicate slug conflict check
    let storedArtworkRow: Record<string, unknown> | null = null;
    const storedPrintRows: Array<Record<string, unknown>> = [];
    const printClient = {
      from: vi.fn((table: string) => {
        if (table === 'artworks') {
          return {
            insert: vi.fn((payload: Record<string, unknown>) => {
              if (payload.slug === 'duplicate-slug') {
                return {
                  select: vi.fn(() => ({
                    single: vi.fn(async () => ({
                      data: null,
                      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
                    })),
                  })),
                };
              }
              storedArtworkRow = {
                id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                created_at: '2026-06-01T00:00:00Z',
                updated_at: '2026-06-01T00:00:00Z',
                is_archived: false,
                sort_order: 0,
                ...payload,
              };
              return {
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({ data: storedArtworkRow, error: null })),
                })),
              };
            }),
            delete: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
          };
        }
        if (table === 'artwork_print_sizes') {
          return {
            delete: vi.fn(() => ({
              eq: vi.fn(async () => {
                storedPrintRows.length = 0;
                return { error: null };
              }),
            })),
            insert: vi.fn(async (rows: Array<Record<string, unknown>>) => {
              rows.forEach((r, idx) =>
                storedPrintRows.push({
                  id: `print-db-${idx + 1}`,
                  ...r,
                })
              );
              return { error: null };
            }),
            select: vi.fn(() => ({
              in: vi.fn(() => ({
                eq: vi.fn(() => ({
                  order: vi.fn(async () => ({ data: storedPrintRows, error: null })),
                })),
              })),
            })),
          };
        }
        return {
          select: vi.fn(() => ({
            in: vi.fn(() => ({
              order: vi.fn(async () => ({ data: [], error: null })),
            })),
          })),
        };
      }),
    } as unknown as SupabaseClient;

    const repo = new SupabaseArtworkRepository(printClient);
    await expect(
      repo.create({
        ...createSampleArtwork(),
        slug: 'duplicate-slug',
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const createdEdition = await repo.create({
      ...createSampleArtwork({
        id: undefined,
        slug: '',
        status: 'print_edition',
        imageUrl: '',
        printSizes: [
          { id: 'ed-sm', label: 'Small Edition', widthInches: 12, heightInches: 16, priceINR: 6500 },
        ],
      }),
    });
    expect(createdEdition.status).toBe('print_edition');
    expect(createdEdition.printSizes).toEqual([
      { id: 'ed-sm', label: 'Small Edition', widthInches: 12, heightInches: 16, priceINR: 6500 },
    ]);

    // 2. ArtworkManager UI compensating rollback on failed upload -> retry without duplicates + edit preservation
    const restoreCanvas = mockBrowserWebpCanvas();
    try {
      let artworks: Artwork[] = [];
      let uploadShouldFail = true;
      let createSeq = 0;
      const provider: RepositoryProvider = {
        kind: 'supabase',
        artworks: {
          getAll: vi.fn(async () => [...artworks]),
          getById: vi.fn(async (id) => artworks.find((a) => a.id === id) ?? null),
          getBySlug: vi.fn(async () => null),
          getMediums: vi.fn(async () => []),
          getCategories: vi.fn(async () => []),
          create: vi.fn(async (input) => {
            createSeq += 1;
            const item: Artwork = {
              ...input,
              id: `created-id-${createSeq}`,
              slug: input.slug || `konkan-${createSeq}`,
            };
            artworks = [...artworks, item];
            return item;
          }),
          update: vi.fn(async (id, patch) => {
            artworks = artworks.map((a) => (a.id === id ? { ...a, ...patch } : a));
            return artworks.find((a) => a.id === id)!;
          }),
          delete: vi.fn(async (id) => {
            artworks = artworks.filter((a) => a.id !== id);
            return true;
          }),
        },
        frames: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySku: vi.fn(), listCompatibleForArtwork: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        settings: { getSettings: vi.fn(async () => createBaseSettings()), updateSettings: vi.fn(), getAll: vi.fn(), getById: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        journal: { getAll: vi.fn(async () => []), listPublished: vi.fn(async () => []), getById: vi.fn(), getBySlug: vi.fn(), create: vi.fn(), update: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), delete: vi.fn() },
        inquiries: { getAll: vi.fn(async () => []), getById: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn(), exportLeads: vi.fn() },
        inventory: { getAll: vi.fn(), getById: vi.fn(), getByArtworkId: vi.fn(), getByPrintSizeId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), reserve: vi.fn(), release: vi.fn(), confirmSale: vi.fn() },
        orders: { getAll: vi.fn(), getById: vi.fn(), getByOrderNumber: vi.fn(), getByCustomerId: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn() },
        customers: { getAll: vi.fn(), getById: vi.fn(), getByAuthUserId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), listAddresses: vi.fn(), saveAddress: vi.fn(), deleteAddress: vi.fn() },
        storage: {
          resolvePublicUrl: (p) => p ?? '',
          getOriginalSignedUrl: vi.fn(),
          uploadArtworkMedia: vi.fn(async (params) => {
            if (uploadShouldFail) {
              throw new Error('501 IMAGE_ENCODER_UNAVAILABLE');
            }
            return {
              imageId: 'img-ok-1',
              artworkId: params.artworkId,
              displayUrl: 'https://cdn.example/ok/display.webp',
              thumbnailUrl: 'https://cdn.example/ok/thumb.webp',
            };
          }),
          replaceArtworkMedia: vi.fn(async () => {
            throw new Error('Storage replacement temporary failure');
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

      setRepositoryProviderForTesting(provider);
      await act(async () => {
        root.render(
          <MemoryRouter>
            <ArtworkManager />
          </MemoryRouter>
        );
      });

      const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Add Artwork')
      ) as HTMLButtonElement;
      await act(async () => {
        addBtn.click();
      });

      const titleInput = container.querySelector('form input[type="text"]') as HTMLInputElement;
      const fileInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'art.jpg', { type: 'image/jpeg' });
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(titleInput, 'Goan Coast Study');
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
        Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 20));
      });

      // Recoverable Phase 4.5F workflow preserves newly created artwork ID & slug cleanly instead of soft-archiving it
      expect(provider.artworks.delete).not.toHaveBeenCalled();
      expect(artworks.length).toBe(1);
      expect(artworks[0].id).toBe('created-id-1');
      expect(container.textContent).toContain('501 IMAGE_ENCODER_UNAVAILABLE');
      expect(container.querySelector('form')).not.toBeNull();

      // Retry after transient failure resumes upload against retained artwork ID without creating a duplicate record
      uploadShouldFail = false;
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(artworks.length).toBe(1);
      expect(artworks[0].id).toBe('created-id-1');
      expect(provider.artworks.create).toHaveBeenCalledTimes(1);
      expect(provider.artworks.update).toHaveBeenCalledWith(
        'created-id-1',
        expect.objectContaining({ slug: 'konkan-1' })
      );

      // Existing artwork replace failure must NEVER delete the artwork
      artworks[0] = {
        ...artworks[0],
        primaryImageId: 'img-ok-1',
        primaryImageVersion: 1,
        imageUrl: 'https://cdn.example/ok/display.webp',
      };
      await act(async () => {
        root.render(
          <MemoryRouter key="refresh-edit">
            <ArtworkManager />
          </MemoryRouter>
        );
      });
      const editBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Edit')
      ) as HTMLButtonElement;
      await act(async () => {
        editBtn.click();
      });
      const replaceFileInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      await act(async () => {
        Object.defineProperty(replaceFileInput, 'files', { value: [file], configurable: true });
        replaceFileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      const callsBefore = (provider.artworks.delete as ReturnType<typeof vi.fn>).mock.calls.length;
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 20));
      });
      expect((provider.artworks.delete as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);
      expect(artworks.length).toBe(1);
      expect(container.textContent).toContain('Storage replacement temporary failure');
    } finally {
      restoreCanvas();
    }
  });

  it('F45C-02: routes Journal cover and Settings portrait uploads through editorial WebP storage without Base64 persistence', async () => {
    const restoreCanvas = mockBrowserWebpCanvas();
    try {
      let journals: JournalEntry[] = [];
      let settings = createBaseSettings();
      const uploadEditorialMock = vi.fn(async (params: { scope: 'journal' | 'studio'; entryId?: string }) => ({
        publicPath:
          params.scope === 'journal'
            ? `journal/${params.entryId}/22222222-2222-4222-8222-222222222222/display.webp`
            : 'studio/33333333-3333-4333-8333-333333333333/display.webp',
        publicUrl: 'https://cdn.example/editorial/display.webp',
        width: 1200,
        height: 900,
      }));

      const provider: RepositoryProvider = {
        kind: 'supabase',
        artworks: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySlug: vi.fn(), getMediums: vi.fn(), getCategories: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        frames: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySku: vi.fn(), listCompatibleForArtwork: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        settings: {
          getSettings: vi.fn(async () => ({ ...settings })),
          updateSettings: vi.fn(async (patch) => {
            settings = { ...settings, ...patch };
            return settings;
          }),
          getAll: vi.fn(async () => [settings]),
          getById: vi.fn(),
          create: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(),
        },
        journal: {
          getAll: vi.fn(async () => [...journals]),
          listPublished: vi.fn(async () => []),
          getById: vi.fn(),
          getBySlug: vi.fn(),
          create: vi.fn(async (input) => {
            const entry: JournalEntry = {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              title: input.title,
              slug: input.slug || 'notes-slug',
              excerpt: input.excerpt,
              content: input.content,
              status: input.status,
              coverImageUrl: input.coverImageUrl,
              createdAt: '2026-06-01T00:00:00Z',
              updatedAt: '2026-06-01T00:00:00Z',
            };
            journals = [entry];
            return entry;
          }),
          update: vi.fn(async (id, patch) => {
            journals = journals.map((j) => (j.id === id ? { ...j, ...patch } : j));
            return journals[0];
          }),
          publish: vi.fn(),
          unpublish: vi.fn(),
          delete: vi.fn(async () => true),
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
          uploadEditorialMedia: uploadEditorialMock,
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
      const jpegFile = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'cover.jpg', {
        type: 'image/jpeg',
      });

      // Journal cover editorial upload
      await act(async () => {
        root.render(
          <MemoryRouter>
            <JournalManager />
          </MemoryRouter>
        );
      });
      await act(async () => {
        (Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('New Journal Entry')
        ) as HTMLButtonElement).click();
      });
      const textInputs = container.querySelectorAll('form input[type="text"]');
      const titleEl = textInputs[0] as HTMLInputElement;
      const slugEl = textInputs[1] as HTMLInputElement;
      const textareas = container.querySelectorAll('form textarea');
      const excerptEl = textareas[0] as HTMLTextAreaElement;
      const bodyEl = textareas[1] as HTMLTextAreaElement;
      const coverInput = container.querySelector('form input[type="file"]') as HTMLInputElement;

      await act(async () => {
        const setInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        const setTextarea = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
        setInput.call(titleEl, 'Studio Pigments');
        titleEl.dispatchEvent(new Event('input', { bubbles: true }));
        setInput.call(slugEl, 'pigment-custom');
        slugEl.dispatchEvent(new Event('input', { bubbles: true }));
        setTextarea.call(excerptEl, 'Short summary.');
        excerptEl.dispatchEvent(new Event('input', { bubbles: true }));
        setTextarea.call(bodyEl, 'Detailed pigment essay.');
        bodyEl.dispatchEvent(new Event('input', { bubbles: true }));
        Object.defineProperty(coverInput, 'files', { value: [jpegFile], configurable: true });
        coverInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => {
        (Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Save as Draft')
        ) as HTMLButtonElement).click();
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(uploadEditorialMock).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: 'journal',
          entryId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        })
      );
      expect(journals[0].coverImageUrl).toBe(
        'journal/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/22222222-2222-4222-8222-222222222222/display.webp'
      );
      expect(journals[0].coverImageUrl?.startsWith('data:')).toBe(false);

      // Settings portrait editorial upload
      await act(async () => {
        root.render(
          <MemoryRouter key="settings-tab">
            <SettingsManager />
          </MemoryRouter>
        );
      });
      const portraitInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      await act(async () => {
        Object.defineProperty(portraitInput, 'files', { value: [jpegFile], configurable: true });
        portraitInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(uploadEditorialMock).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'studio' })
      );
      expect(settings.artistPortraitUrl).toBe(
        'studio/33333333-3333-4333-8333-333333333333/display.webp'
      );
    } finally {
      restoreCanvas();
    }
  });

  it('F45C-03: maps all Edge HTTP error status/code variants and malformed bodies cleanly', async () => {
    const cases = [
      { status: 501, code: 'IMAGE_ENCODER_UNAVAILABLE', expectedCode: 'IMAGE_ENCODER_UNAVAILABLE' },
      { status: 403, code: 'MFA_AAL2_REQUIRED', expectedCode: 'MFA_AAL2_REQUIRED' },
      { status: 403, code: 'FORBIDDEN_NON_ADMIN', expectedCode: 'FORBIDDEN' },
      { status: 413, code: 'PAYLOAD_TOO_LARGE', expectedCode: 'PAYLOAD_TOO_LARGE' },
      { status: 401, code: 'INVALID_JWT', expectedCode: 'UNAUTHORIZED' },
      { status: 409, code: 'CONFLICT', expectedCode: 'CONFLICT' },
      { status: 429, code: 'RATE_LIMITED', expectedCode: 'RATE_LIMITED' },
    ];

    for (const testCase of cases) {
      const client = {
        functions: {
          invoke: vi.fn(async () => ({
            data: null,
            error: {
              name: 'FunctionsHttpError',
              message: 'Edge error',
              context: new Response(
                JSON.stringify({ error: `Handled ${testCase.code}`, code: testCase.code }),
                { status: testCase.status, headers: { 'Content-Type': 'application/json' } }
              ),
            },
          })),
        },
        storage: { from: vi.fn() },
      } as unknown as SupabaseClient;

      const repo = new SupabaseStorageRepository(client);
      await expect(repo.deleteArtworkMedia('22222222-2222-4222-8222-222222222222')).rejects.toMatchObject({
        code: testCase.expectedCode,
        status: testCase.status,
      });
    }

    // Unreadable / non-JSON 500 body never crashes or exposes raw server internals
    const malformed500Client = {
      functions: {
        invoke: vi.fn(async () => ({
          data: null,
          error: {
            name: 'FunctionsHttpError',
            message: 'postgres://postgres:secret@db.internal crashed',
            context: new Response('<html>500 Internal Server Error postgres://secret</html>', {
              status: 500,
              headers: { 'Content-Type': 'text/html' },
            }),
          },
        })),
      },
      storage: { from: vi.fn() },
    } as unknown as SupabaseClient;

    const repoMalformed = new SupabaseStorageRepository(malformed500Client);
    let caught: unknown;
    try {
      await repoMalformed.getOriginalSignedUrl('22222222-2222-4222-8222-222222222222');
    } catch (e) {
      caught = e;
    }
    expect(caught).toMatchObject({
      code: 'UNEXPECTED_ERROR',
      message: 'Failed to generate signed URL for private original.',
    });
  });

  it('F45C-04 & F45C-07: eliminates non-admin login race, supports multi-factor TOTP selector, and unenrolls cancelled MFA setup', async () => {
    const listeners = new Set<(event: AuthChangeEvent, session: Session | null) => void>();
    const unenrollSpy = vi.fn(async () => ({ error: null }));
    let verifiedWithFactorId = '';

    const aal1Session = {
      access_token: 'tok',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'admin-1', email: 'artist@sidsartverse.in' },
    } as Session;

    let currentSession: Session | null = null;
    let isAdmin = false;
    let currentLevel: 'aal1' | 'aal2' | null = null;
    let nextLevel: 'aal1' | 'aal2' | null = null;
    let verifiedFactors: Array<{ id: string; friendly_name: string; factor_type: string; status: 'verified' }> = [];

    const client = {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: currentSession }, error: null })),
        getUser: vi.fn(async () => ({ data: { user: currentSession?.user ?? null }, error: null })),
        signInWithPassword: vi.fn(async () => {
          currentSession = aal1Session;
          isAdmin = false;
          // Simulate synchronous supabase-js SIGNED_IN broadcast BEFORE is_artist_admin resolves false
          for (const cb of listeners) cb('SIGNED_IN', aal1Session);
          return { data: { session: aal1Session, user: aal1Session.user }, error: null };
        }),
        signOut: vi.fn(async () => {
          currentSession = null;
          return { error: null };
        }),
        onAuthStateChange: vi.fn((cb: (event: AuthChangeEvent, session: Session | null) => void) => {
          listeners.add(cb);
          return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
        }),
        mfa: {
          getAuthenticatorAssuranceLevel: vi.fn(async () => ({
            data: { currentLevel, nextLevel, currentAuthenticationMethods: [] },
            error: null,
          })),
          listFactors: vi.fn(async () => ({
            data: { totp: verifiedFactors, all: verifiedFactors },
            error: null,
          })),
          enroll: vi.fn(async () => ({
            data: {
              id: 'pending-totp-99',
              totp: {
                qr_code: 'data:image/svg+xml;utf8,<svg/>',
                secret: 'SECRET99',
                uri: 'otpauth://totp/test',
              },
            },
            error: null,
          })),
          challenge: vi.fn(async () => ({ data: { id: 'chal-1' }, error: null })),
          verify: vi.fn(async ({ factorId }: { factorId: string }) => {
            verifiedWithFactorId = factorId;
            currentLevel = 'aal2';
            nextLevel = 'aal2';
            return { data: {}, error: null };
          }),
          unenroll: unenrollSpy,
        },
      },
      rpc: vi.fn(async (fn: string) => {
        if (fn === 'is_artist_admin') return { data: isAdmin, error: null };
        if (fn === 'is_artist_admin_aal2') return { data: isAdmin && currentLevel === 'aal2', error: null };
        return { data: null, error: null };
      }),
    } as unknown as SupabaseClient;

    const provider: RepositoryProvider = {
      kind: 'supabase',
      artworks: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySlug: vi.fn(), getMediums: vi.fn(), getCategories: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      frames: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySku: vi.fn(), listCompatibleForArtwork: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      settings: { getSettings: vi.fn(async () => createBaseSettings()), updateSettings: vi.fn(), getAll: vi.fn(), getById: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      journal: { getAll: vi.fn(async () => []), listPublished: vi.fn(), getById: vi.fn(), getBySlug: vi.fn(), create: vi.fn(), update: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), delete: vi.fn() },
      inquiries: { getAll: vi.fn(async () => []), getById: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn(), exportLeads: vi.fn() },
      inventory: { getAll: vi.fn(), getById: vi.fn(), getByArtworkId: vi.fn(), getByPrintSizeId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), reserve: vi.fn(), release: vi.fn(), confirmSale: vi.fn() },
      orders: { getAll: vi.fn(), getById: vi.fn(), getByOrderNumber: vi.fn(), getByCustomerId: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn() },
      customers: { getAll: vi.fn(), getById: vi.fn(), getByAuthUserId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), listAddresses: vi.fn(), saveAddress: vi.fn(), deleteAddress: vi.fn() },
      getHealth: async () => ({ provider: 'supabase', configured: true, persistedToLocalStorage: false, estimatedBytesUsed: 0, quotaWarning: null }),
    };

    // Non-admin password login should cleanly land on sign-in error without flashing 403 Unauthorized screen
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route
              path="/admin"
              element={<AdminAuthGate providerOverride={provider} supabaseClientOverride={client} />}
            />
          </Routes>
        </MemoryRouter>
      );
    });
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(container.querySelector('#admin-email')!, 'viewer@example.com');
      container.querySelector('#admin-email')!.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(container.querySelector('#admin-password')!, 'pass1234');
      container.querySelector('#admin-password')!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toContain('not an authorized artist administrator');
    expect(container.textContent).not.toContain('403 · Unauthorized');

    // Multiple verified TOTP factors -> select second factor explicitly
    currentSession = aal1Session;
    isAdmin = true;
    currentLevel = 'aal1';
    nextLevel = 'aal2';
    verifiedFactors = [
      { id: 'factor-1', friendly_name: 'Primary Key', factor_type: 'totp', status: 'verified' },
      { id: 'factor-2', friendly_name: 'Backup Phone', factor_type: 'totp', status: 'verified' },
    ];
    await act(async () => {
      root.render(
        <MemoryRouter key="multi-mfa" initialEntries={['/admin']}>
          <Routes>
            <Route
              path="/admin"
              element={<AdminAuthGate providerOverride={provider} supabaseClientOverride={client} />}
            />
          </Routes>
        </MemoryRouter>
      );
    });
    const selectEl = container.querySelector('#mfa-factor-select') as HTMLSelectElement;
    expect(selectEl).not.toBeNull();
    await act(async () => {
      selectEl.value = 'factor-2';
      selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      setter.call(container.querySelector('#mfa-code')!, '654321');
      container.querySelector('#mfa-code')!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(verifiedWithFactorId).toBe('factor-2');
    expect(container.textContent).toContain('MFA AAL2 Verified');

    // Optional MFA modal cancellation cleans up unverified enrolled factor
    currentLevel = 'aal1';
    nextLevel = 'aal1';
    verifiedFactors = [];
    await act(async () => {
      root.render(
        <MemoryRouter key="opt-cancel" initialEntries={['/admin']}>
          <Routes>
            <Route
              path="/admin"
              element={<AdminAuthGate providerOverride={provider} supabaseClientOverride={client} />}
            />
          </Routes>
        </MemoryRouter>
      );
    });
    await act(async () => {
      (Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Enable 2FA')
      ) as HTMLButtonElement).click();
    });
    await act(async () => {
      (Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Cancel'
      ) as HTMLButtonElement).click();
    });
    expect(unenrollSpy).toHaveBeenCalledWith({ factorId: 'pending-totp-99' });
  });

  it('F45C-05 & F45C-06: sanitizes Storage workflow 500/502 errors, omits ACAO on unknown origins, and enforces streamed multipart limit', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Disallowed origin gets 403 ORIGIN_NOT_ALLOWED with zero Access-Control-Allow-Origin + Vary: Origin
    const badHeaders = buildCorsHeaders('https://evil.example', 'https://sidsartverse.vercel.app', {
      isDevelopment: false,
    });
    expect(badHeaders['Access-Control-Allow-Origin']).toBeUndefined();
    expect(badHeaders.Vary).toBe('Origin');

    const badOriginRes = await handleAdminOriginalSignedUrlRequest(
      new Request('https://edge.local/admin-original-signed-url', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
      { allowedOrigin: 'https://sidsartverse.vercel.app' }
    );
    expect(badOriginRes.status).toBe(403);
    expect(badOriginRes.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(await badOriginRes.json()).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });

    // 2. Chunked multipart request WITHOUT Content-Length exceeding maxMultipartBodyBytes is rejected with 413
    const chunkedStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(2048));
        controller.close();
      },
    });
    const oversizedMultipartReq = new Request('https://edge.local/admin-artwork-media', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer admin-jwt',
        'Content-Type': 'multipart/form-data; boundary=----abc',
      },
      body: chunkedStream,
      duplex: 'half',
    } as RequestInit);

    const chunkRes = await handleAdminArtworkMediaRequest(oversizedMultipartReq, {
      allowedOrigin: 'https://sidsartverse.vercel.app',
      maxMultipartBodyBytes: 512,
      createClients: () => ({
        userClient: {
          auth: { getUser: async () => ({ data: { user: { id: 'admin-1', aal: 'aal2' } }, error: null }) },
          rpc: async () => ({ data: true, error: null }),
        },
        serviceClient: {
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: 'admin-1', role: 'artist_admin', is_active: true },
                  error: null,
                }),
              }),
            }),
          }),
          storage: { from: vi.fn() },
        } as never,
        requireAal2: true,
      }),
    });
    expect(chunkRes.status).toBe(413);
    expect(await chunkRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    // 3. artworkStorageWorkflow never exposes bucket paths or DB error text on 502 upload failures
    const validPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0,
      10, 0, 0, 0, 10, 8, 2, 0, 0, 0,
    ]);
    const validWebp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 20, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58, 10, 0,
      0, 0, 0, 0, 0, 0, 9, 0, 0, 9, 0, 0,
    ]);

    await expect(
      uploadArtworkMediaWorkflow(
        {
          authorizationHeader: 'Bearer admin-jwt',
          userClient: {
            auth: { getUser: async () => ({ data: { user: { id: 'admin-1', aal: 'aal2' } }, error: null }) },
            rpc: async () => ({ data: true, error: null }),
          },
          serviceClient: {
            from: (table: string) => {
              if (table === 'admin_users') {
                return {
                  select: () => ({
                    eq: () => ({
                      maybeSingle: async () => ({
                        data: { id: 'admin-1', role: 'artist_admin', is_active: true },
                        error: null,
                      }),
                    }),
                  }),
                };
              }
              return {
                select: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: { id: '11111111-1111-4111-8111-111111111111', title: 'Test' },
                      error: null,
                    }),
                  }),
                }),
              };
            },
            storage: {
              from: () => ({
                upload: async () => ({
                  error: { message: 'postgres://secret@internal storage bucket permission details' },
                }),
                remove: async () => ({ data: [], error: null }),
                createSignedUrl: async () => ({ data: null, error: null }),
              }),
            },
          } as never,
          imageProcessor: {
            processArtworkUpload: async () => ({
              original: {
                bytes: validPng,
                mimeType: 'image/png',
                naturalWidth: 10,
                naturalHeight: 10,
                orientation: 1,
                byteLength: validPng.byteLength,
              },
              display: { bytes: validWebp, mimeType: 'image/webp', width: 10, height: 10, quality: 85 },
              thumbnail: { bytes: validWebp, mimeType: 'image/webp', width: 10, height: 10, quality: 80 },
              exifStripped: true,
            }),
          },
        },
        {
          artworkId: '11111111-1111-4111-8111-111111111111',
          originalBytes: validPng,
          declaredMime: 'image/png',
        }
      )
    ).rejects.toMatchObject({
      code: 'STORAGE_UPLOAD_FAILED',
      status: 502,
      message: 'Storage upload failed. Please retry.',
    });
    errSpy.mockRestore();
  });

  it('F45C-09: AboutPage & ContactPage render explicit error + Retry UI cleanly without localStorage fallback', async () => {
    let shouldFail = true;
    const provider: RepositoryProvider = {
      kind: 'supabase',
      artworks: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySlug: vi.fn(), getMediums: vi.fn(), getCategories: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      frames: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySku: vi.fn(), listCompatibleForArtwork: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      settings: {
        getSettings: vi.fn(async () => {
          if (shouldFail) throw new Error('Unable to fetch remote studio profile.');
          return { ...createBaseSettings(), location: 'Panaji, Goa' };
        }),
        updateSettings: vi.fn(),
        getAll: vi.fn(),
        getById: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      journal: { getAll: vi.fn(async () => []), listPublished: vi.fn(), getById: vi.fn(), getBySlug: vi.fn(), create: vi.fn(), update: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), delete: vi.fn() },
      inquiries: { getAll: vi.fn(async () => []), getById: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn(), exportLeads: vi.fn() },
      inventory: { getAll: vi.fn(), getById: vi.fn(), getByArtworkId: vi.fn(), getByPrintSizeId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), reserve: vi.fn(), release: vi.fn(), confirmSale: vi.fn() },
      orders: { getAll: vi.fn(), getById: vi.fn(), getByOrderNumber: vi.fn(), getByCustomerId: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn() },
      customers: { getAll: vi.fn(), getById: vi.fn(), getByAuthUserId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), listAddresses: vi.fn(), saveAddress: vi.fn(), deleteAddress: vi.fn() },
      getHealth: async () => ({ provider: 'supabase', configured: true, persistedToLocalStorage: false, estimatedBytesUsed: 0, quotaWarning: null }),
    };

    setRepositoryProviderForTesting(provider);

    await act(async () => {
      root.render(
        <MemoryRouter key="about-err">
          <AboutPage />
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Unable to fetch remote studio profile.');
    expect(container.textContent).not.toContain('studio@sidsartverse.example');

    shouldFail = false;
    await act(async () => {
      (Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Retry'
      ) as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain('Panaji, Goa');

    shouldFail = true;
    await act(async () => {
      root.render(
        <MemoryRouter key="contact-err">
          <ContactPage />
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Unable to fetch remote studio profile.');
    shouldFail = false;
    await act(async () => {
      (Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Retry'
      ) as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain('Panaji, Goa');
  });
});
