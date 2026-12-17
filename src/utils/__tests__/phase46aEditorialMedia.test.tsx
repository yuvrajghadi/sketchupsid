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
import {
  SupabaseJournalRepository,
  SupabaseSettingsRepository,
} from '../../repositories/supabase/supabaseCoreRepositories';
import { JournalManager } from '../../components/admin/JournalManager';
import { SettingsManager } from '../../components/admin/SettingsManager';
import {
  encodeImageFileToSingleWebp,
  encodeImageFileToWebpDerivatives,
  MAX_SOURCE_DIMENSION,
  MAX_SOURCE_IMAGE_BYTES,
  validateSourceImageFile,
} from '../imageUtils';
import {
  deleteEditorialMediaWorkflow,
  uploadArtworkMediaWorkflow,
  type ArtworkStorageServiceClient,
  type WorkflowDependencies,
} from '../../../supabase/functions/_shared/artworkStorageWorkflow';
import { handleAdminArtworkMediaRequest } from '../../../supabase/functions/admin-artwork-media/index';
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
    artistPortraitUrl: 'studio/00000000-0000-4000-8000-000000000001/display.webp',
    whatsappNumber: '+91 87932 42979',
    email: 'studio@sidsartverse.example',
    instagramUrl: 'https://instagram.com/sketchupsid',
    location: 'Goa, India',
  };
}

function validWebpBytes(): Uint8Array {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
    0x20, 0x0e, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x10, 0x00, 0x10, 0x00,
  ]);
}

function validPngFile(name = 'sample.png'): File {
  return new File(
    [
      new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x04, 0xb0, 0x00, 0x00, 0x03, 0x84,
      ]),
    ],
    name,
    { type: 'image/png' }
  );
}

async function loadRealLocalJpegBytes(): Promise<Uint8Array> {
  const specifier = 'node:' + 'fs/promises';
  const fsMod = (await import(/* @vite-ignore */ specifier)) as {
    readFile: (filePath: string) => Promise<Uint8Array>;
  };
  return new Uint8Array(await fsMod.readFile('public/artworks/image10.jpeg'));
}

async function realLocalJpegFile(): Promise<File> {
  const bytes = await loadRealLocalJpegBytes();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy], 'image10.jpeg', { type: 'image/jpeg' });
}

function createMultipartRequest(
  url: string,
  parts: Array<
    | { name: string; value: string }
    | { name: string; filename: string; type: string; bytes: Uint8Array }
  >,
  headers?: Record<string, string>
): Request {
  const boundary = '----Phase46ATestBoundary';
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

function mockBrowserWebpCanvas(options?: {
  naturalWidth?: number;
  naturalHeight?: number;
  blobBytesLength?: number;
  blobMime?: string;
}) {
  const origFileReader = globalThis.FileReader;
  const origImage = globalThis.Image;
  const natW = options?.naturalWidth ?? 2400;
  const natH = options?.naturalHeight ?? 1600;
  const blobLen = options?.blobBytesLength ?? 2048;
  const blobMime = options?.blobMime ?? 'image/webp';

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
    naturalWidth = natW;
    naturalHeight = natH;
    width = natW;
    height = natH;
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
    const out = new Uint8Array(Math.max(12, blobLen));
    out.set(validWebpBytes().slice(0, Math.min(12, out.length)));
    cb(new Blob([out], { type: blobMime }));
  });

  return () => {
    globalThis.FileReader = origFileReader;
    globalThis.Image = origImage;
  };
}

function setInputVal(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Phase 4.6A Editorial Workflow, Cleanup & Browser WebP Remediation', () => {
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

  it('Journal repositories preserve explicit custom slugs, auto-generate omitted slugs, reject explicit blank slugs, and surface duplicate conflicts', async () => {
    // 1. LocalJournalRepository checks
    const local = getRepositoryProvider('local');
    const localAuto = await local.journal.create({
      title: 'Local Auto Generated Title',
      excerpt: 'Excerpt text',
      content: 'Body text',
      status: 'draft',
    });
    expect(localAuto.slug).toBe('local-auto-generated-title');

    await expect(
      local.journal.create({
        title: 'Blank Explicit Local',
        slug: '   ',
        excerpt: 'Excerpt',
        content: 'Body',
        status: 'draft',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    await expect(local.journal.update(localAuto.id, { slug: '   ' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });

    // 2. SupabaseJournalRepository checks
    const insertedPayloads: Array<Record<string, unknown>> = [];
    const updatedPayloads: Array<Record<string, unknown>> = [];
    let forceConflict = false;

    const fakeClient = {
      from: vi.fn(() => ({
        insert: (row: Record<string, unknown>) => {
          insertedPayloads.push(row);
          return {
            select: () => ({
              single: async () => {
                if (forceConflict) {
                  return {
                    data: null,
                    error: {
                      code: '23505',
                      message: 'duplicate key value violates unique constraint "journal_entries_slug_key"',
                    },
                  };
                }
                return {
                  data: {
                    id: '11111111-1111-4111-8111-111111111111',
                    title: row.title,
                    slug: row.slug,
                    excerpt: row.excerpt,
                    content: row.content,
                    tags: [],
                    status: row.status,
                    cover_image_path: null,
                    published_at: null,
                    created_at: '2026-06-01T00:00:00Z',
                    updated_at: '2026-06-01T00:00:00Z',
                  },
                  error: null,
                };
              },
            }),
          };
        },
        update: (patch: Record<string, unknown>) => {
          updatedPayloads.push(patch);
          return {
            eq: () => ({
              select: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: '11111111-1111-4111-8111-111111111111',
                    title: 'Studio Note',
                    slug: patch.slug ?? 'preserved-slug',
                    excerpt: 'Excerpt',
                    content: 'Body',
                    tags: [],
                    status: 'draft',
                    cover_image_path: null,
                    published_at: null,
                    created_at: '2026-06-01T00:00:00Z',
                    updated_at: '2026-06-01T00:00:00Z',
                  },
                  error: null,
                }),
              }),
            }),
          };
        },
      })),
    } as unknown as SupabaseClient;

    const repo = new SupabaseJournalRepository(fakeClient);
    const createdCustom = await repo.create({
      title: 'My Raw Title',
      slug: 'Custom Pigment Study 01',
      excerpt: 'Excerpt',
      content: 'Content',
      status: 'draft',
    });
    expect(createdCustom.slug).toBe('custom-pigment-study-01');

    const createdOmitted = await repo.create({
      title: 'Monsoon Canvas Wash',
      excerpt: 'Excerpt',
      content: 'Content',
      status: 'draft',
    });
    expect(createdOmitted.slug).toBe('monsoon-canvas-wash');

    await expect(
      repo.create({
        title: 'Blank Slug Attempt',
        slug: '   ',
        excerpt: 'Excerpt',
        content: 'Content',
        status: 'draft',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    await expect(
      repo.update('11111111-1111-4111-8111-111111111111', {
        title: 'Still Titled',
        slug: '   ',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    await expect(
      repo.update('11111111-1111-4111-8111-111111111111', {
        title: 'Title Without Slug Touch',
      })
    ).resolves.toMatchObject({ slug: 'preserved-slug' });
    expect(updatedPayloads.at(-1)?.slug).toBeUndefined();

    forceConflict = true;
    await expect(
      repo.create({
        title: 'Duplicate',
        slug: 'already-taken',
        excerpt: 'Excerpt',
        content: 'Content',
        status: 'draft',
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('JournalManager retains created draft ID on upload failure, cleans up newly uploaded cover on DB update failure, preserves existing covers on replacement error, survives reload failure, and resets cleanly on cancel', async () => {
    const restoreCanvas = mockBrowserWebpCanvas();
    try {
      let entries: JournalEntry[] = [];
      let createCount = 0;
      let uploadShouldFail = true;
      let dbCoverUpdateShouldFail = false;
      let reloadShouldFail = false;
      const usedSlugs = new Set<string>();
      const uploadedPaths: string[] = [];
      const cleanedUpPaths: string[] = [];

      const provider: RepositoryProvider = {
        kind: 'supabase',
        artworks: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySlug: vi.fn(), getMediums: vi.fn(), getCategories: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        frames: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySku: vi.fn(), listCompatibleForArtwork: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        settings: { getSettings: vi.fn(), updateSettings: vi.fn(), getAll: vi.fn(), getById: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        journal: {
          getAll: vi.fn(async () => {
            if (reloadShouldFail) throw new Error('Network timeout reloading journal list');
            return [...entries];
          }),
          listPublished: vi.fn(async () => entries.filter((e) => e.status === 'published')),
          getById: vi.fn(async (id) => entries.find((e) => e.id === id) ?? null),
          getBySlug: vi.fn(async () => null),
          create: vi.fn(async (input) => {
            const slug = input.slug?.trim() || 'auto-monsoon-notes';
            if (usedSlugs.has(slug)) {
              throw Object.assign(new Error('Duplicate slug'), { code: 'CONFLICT', status: 409 });
            }
            usedSlugs.add(slug);
            createCount += 1;
            const created: JournalEntry = {
              id: `11111111-1111-4111-8111-00000000000${createCount}`,
              title: input.title,
              slug,
              excerpt: input.excerpt,
              content: input.content,
              status: input.status,
              coverImageUrl: input.coverImageUrl,
              createdAt: '2026-06-01T00:00:00Z',
              updatedAt: '2026-06-01T00:00:00Z',
            };
            entries = [created, ...entries];
            return created;
          }),
          update: vi.fn(async (id, patch) => {
            if (patch.coverImageUrl && dbCoverUpdateShouldFail) {
              throw new Error('500 DB error persisting cover_image_path');
            }
            entries = entries.map((e) =>
              e.id === id
                ? {
                    ...e,
                    ...patch,
                    slug: patch.slug ?? e.slug,
                    status: patch.status ?? e.status,
                    coverImageUrl:
                      patch.coverImageUrl !== undefined ? patch.coverImageUrl : e.coverImageUrl,
                  }
                : e
            );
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
            if (uploadShouldFail) {
              throw new Error('Transient cover upload failure');
            }
            const p = `journal/${params.entryId}/22222222-2222-4222-8222-22222222222${uploadedPaths.length + 1}/display.webp`;
            uploadedPaths.push(p);
            return { publicPath: p, publicUrl: p, width: 1400, height: 933 };
          }),
          deleteEditorialMedia: vi.fn(async (publicPath) => {
            cleanedUpPaths.push(publicPath);
            return {
              deleted: true,
              alreadyAbsent: false,
              outcome: 'deleted' as const,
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

      // Open New Entry
      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('New Journal Entry'))!
          .click();
      });

      const inputs = container.querySelectorAll('form input[type="text"]');
      const titleEl = inputs[0] as HTMLInputElement;
      const slugEl = inputs[1] as HTMLInputElement;
      const textareas = container.querySelectorAll('form textarea');
      const excerptEl = textareas[0] as HTMLTextAreaElement;
      const bodyEl = textareas[1] as HTMLTextAreaElement;
      const coverInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      const png = validPngFile();

      await act(async () => {
        setInputVal(titleEl, 'Studio Pigment Study');
        setInputVal(slugEl, 'studio-pigment-custom');
        setInputVal(excerptEl, 'Linen ground prep notes.');
        setInputVal(bodyEl, 'Detailed notes about gesso layers.');
        Object.defineProperty(coverInput, 'files', { value: [png], configurable: true });
        coverInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      // 1. Draft save where upload fails: must NOT delete draft and must keep status='draft' + original slug
      const draftBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Save as Draft')
      ) as HTMLButtonElement;
      await act(async () => {
        draftBtn.click();
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(provider.journal.delete).not.toHaveBeenCalled();
      expect(entries).toHaveLength(1);
      expect(entries[0].status).toBe('draft');
      expect(entries[0].slug).toBe('studio-pigment-custom');
      expect(container.querySelector('form')).not.toBeNull();
      expect(container.textContent).toContain('Transient cover upload failure');

      // 2. Upload succeeds, then DB cover update fails -> newly uploaded object is cleaned up!
      uploadShouldFail = false;
      dbCoverUpdateShouldFail = true;
      await act(async () => {
        draftBtn.click();
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(uploadedPaths).toHaveLength(1);
      expect(cleanedUpPaths).toEqual([uploadedPaths[0]]);
      expect(entries[0].coverImageUrl).toBeUndefined();
      expect(entries[0].status).toBe('draft');

      // 3. Retry succeeds cleanly, even if final reload() blips -> no duplicate entry/upload!
      dbCoverUpdateShouldFail = false;
      reloadShouldFail = true;
      await act(async () => {
        draftBtn.click();
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(createCount).toBe(1);
      expect(entries).toHaveLength(1);
      expect(entries[0].coverImageUrl).toBe(uploadedPaths[1]);
      expect(entries[0].status).toBe('draft');
      expect(container.querySelector('form')).toBeNull();
      expect(container.textContent).toContain('refreshing the list failed');

      reloadShouldFail = false;
      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Retry'))!
          .click();
        await new Promise((r) => setTimeout(r, 25));
      });

      // 4. Edit existing entry: failed cover replacement preserves existing cover URL & cancels cleanly
      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Edit'))!
          .click();
      });

      const editCoverInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      uploadShouldFail = true;
      await act(async () => {
        Object.defineProperty(editCoverInput, 'files', { value: [png], configurable: true });
        editCoverInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Save as Draft'))!
          .click();
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(entries[0].coverImageUrl).toBe(uploadedPaths[1]);
      expect(cleanedUpPaths).not.toContain(uploadedPaths[1]);
      expect(container.textContent).toContain('Existing cover image remains preserved');

      // Cancel edit discards unsaved pending file cleanly
      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Cancel'))!
          .click();
      });
      expect(container.querySelector('form')).toBeNull();
      expect(entries[0].coverImageUrl).toBe(uploadedPaths[1]);
    } finally {
      restoreCanvas();
    }
  });

  it('SettingsManager cleans up newly uploaded portrait when updateSettings fails, preserves previous portrait, supports retry and discard', async () => {
    const restoreCanvas = mockBrowserWebpCanvas();
    try {
      let settings = createBaseSettings();
      const initialPortrait = settings.artistPortraitUrl;
      let uploadFail = true;
      let dbSaveFail = false;
      const uploadedPaths: string[] = [];
      const cleanedPaths: string[] = [];

      const provider: RepositoryProvider = {
        kind: 'supabase',
        artworks: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySlug: vi.fn(), getMediums: vi.fn(), getCategories: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        frames: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySku: vi.fn(), listCompatibleForArtwork: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        settings: {
          getSettings: vi.fn(async () => ({ ...settings })),
          updateSettings: vi.fn(async (patch) => {
            if (dbSaveFail) {
              throw new Error('500 failed saving studio_settings');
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
        journal: { getAll: vi.fn(async () => []), listPublished: vi.fn(async () => []), getById: vi.fn(), getBySlug: vi.fn(), create: vi.fn(), update: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), delete: vi.fn() },
        inquiries: { getAll: vi.fn(async () => []), getById: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn(), exportLeads: vi.fn() },
        inventory: { getAll: vi.fn(), getById: vi.fn(), getByArtworkId: vi.fn(), getByPrintSizeId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), reserve: vi.fn(), release: vi.fn(), confirmSale: vi.fn() },
        orders: { getAll: vi.fn(), getById: vi.fn(), getByOrderNumber: vi.fn(), getByCustomerId: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn() },
        customers: { getAll: vi.fn(), getById: vi.fn(), getByAuthUserId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), listAddresses: vi.fn(), saveAddress: vi.fn(), deleteAddress: vi.fn() },
        storage: {
          resolvePublicUrl: (p) => p ?? '',
          getOriginalSignedUrl: vi.fn(),
          uploadArtworkMedia: vi.fn(),
          replaceArtworkMedia: vi.fn(),
          uploadEditorialMedia: vi.fn(async () => {
            if (uploadFail) throw new Error('Storage portrait upload failed');
            const p = `studio/44444444-4444-4444-8444-44444444444${uploadedPaths.length + 1}/display.webp`;
            uploadedPaths.push(p);
            return { publicPath: p, publicUrl: p, width: 900, height: 900 };
          }),
          deleteEditorialMedia: vi.fn(async (publicPath) => {
            cleanedPaths.push(publicPath);
            return {
              deleted: true,
              alreadyAbsent: false,
              outcome: 'deleted' as const,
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
            <SettingsManager />
          </MemoryRouter>
        );
      });

      const portraitInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      const jpeg = await realLocalJpegFile();
      await act(async () => {
        Object.defineProperty(portraitInput, 'files', { value: [jpeg], configurable: true });
        portraitInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      // 1. Storage upload fails -> existing portrait remains untouched
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });
      expect(settings.artistPortraitUrl).toBe(initialPortrait);
      expect(container.textContent).toContain('Storage portrait upload failed');

      // 2. Upload succeeds, DB update fails -> newly uploaded studio path cleaned up, previous portrait preserved
      uploadFail = false;
      dbSaveFail = true;
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });
      expect(uploadedPaths).toHaveLength(1);
      expect(cleanedPaths).toEqual([uploadedPaths[0]]);
      expect(settings.artistPortraitUrl).toBe(initialPortrait);
      expect(container.textContent).toContain('Discard Unsaved Changes');

      // 3. Retry succeeds cleanly with single updated portrait path
      dbSaveFail = false;
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });
      expect(settings.artistPortraitUrl).toBe(uploadedPaths[1]);
      expect(cleanedPaths).toEqual([uploadedPaths[0], initialPortrait]);

      // Verify SupabaseSettingsRepository never returns Base64
      await expect(
        new SupabaseSettingsRepository({} as SupabaseClient).updateSettings({
          artistPortraitUrl: 'data:image/png;base64,AAAA',
        })
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    } finally {
      restoreCanvas();
    }
  });

  it('Browser WebP validator/encoder handles real JPEG & PNG inputs, blocks spoofed/oversized/excess-dimension inputs, and enforces server fallback & editorial cleanup security', async () => {
    // 1. Real JPEG asset from workspace + PNG validation
    const realJpeg = await realLocalJpegFile();
    const realJpegBytes = await loadRealLocalJpegBytes();
    const realPng = validPngFile();
    expect(await validateSourceImageFile(realJpeg)).toBe('image/jpeg');
    expect(await validateSourceImageFile(realPng)).toBe('image/png');

    // Spoofed SVG/HTML disguised as image/jpeg -> rejected before canvas decode
    const spoofedHtmlAsJpeg = new File([new TextEncoder().encode('<svg onload=alert(1)>')], 'evil.jpg', {
      type: 'image/jpeg',
    });
    await expect(validateSourceImageFile(spoofedHtmlAsJpeg)).rejects.toThrow(/Invalid or spoofed/i);

    // Mismatched declared MIME vs magic bytes (PNG bytes declared as image/jpeg) -> rejected
    const mismatchedPngAsJpeg = new File([await realPng.arrayBuffer()], 'mismatch.jpg', {
      type: 'image/jpeg',
    });
    await expect(validateSourceImageFile(mismatchedPngAsJpeg)).rejects.toThrow(/does not match/i);

    // Oversized > 15 MiB -> rejected before decoding
    const oversized = {
      size: MAX_SOURCE_IMAGE_BYTES + 1,
      type: 'image/jpeg',
      name: 'huge.jpg',
    } as unknown as File;
    await expect(validateSourceImageFile(oversized)).rejects.toThrow(/15 MiB/);

    // 2. Excess pixel dimensions (>12000px) -> rejected cleanly
    const restoreHuge = mockBrowserWebpCanvas({
      naturalWidth: MAX_SOURCE_DIMENSION + 50,
      naturalHeight: 8000,
    });
    try {
      await expect(encodeImageFileToWebpDerivatives(realJpeg)).rejects.toThrow(/exceed maximum allowed/);
      await expect(encodeImageFileToSingleWebp(realPng)).rejects.toThrow(/exceed maximum allowed/);
    } finally {
      restoreHuge();
    }

    // 3. Oversized derivative blob ceiling enforced (> 300 KB thumb limit)
    const restoreBigBlob = mockBrowserWebpCanvas({
      naturalWidth: 1800,
      naturalHeight: 1200,
      blobBytesLength: 350 * 1024,
    });
    try {
      await expect(encodeImageFileToWebpDerivatives(realJpeg)).rejects.toThrow(/exceeds the 307200-byte ceiling/);
    } finally {
      restoreBigBlob();
    }

    // 4. Valid real JPEG & PNG produce both display + thumbnail WebP derivatives cleanly
    const restoreOk = mockBrowserWebpCanvas({
      naturalWidth: 2400,
      naturalHeight: 1600,
      blobBytesLength: 4096,
    });
    try {
      const artDerivatives = await encodeImageFileToWebpDerivatives(realJpeg);
      expect(artDerivatives.displayWebp.type).toBe('image/webp');
      expect(artDerivatives.thumbnailWebp.type).toBe('image/webp');
      const editorialSingle = await encodeImageFileToSingleWebp(realPng, 1400);
      expect(editorialSingle.webpBlob.type).toBe('image/webp');
    } finally {
      restoreOk();
    }

    // 5. Server Edge guards: 501 IMAGE_ENCODER_UNAVAILABLE preserved + delete-editorial validates paths & deletes safely
    const removedCalls: Array<{ bucket: string; paths: string[] }> = [];
    const deps: Omit<WorkflowDependencies, 'imageProcessor' | 'uuidGenerator'> = {
      authorizationHeader: 'Bearer admin-jwt',
      userClient: {
        auth: {
          getUser: async () => ({
            data: { user: { id: 'admin-1', email: 'sid@sidsartverse.test', aal: 'aal2' } },
            error: null,
          }),
        },
        rpc: async () => ({ data: true, error: null }),
      },
      serviceClient: {
        storage: {
          from: (bucket: string) => ({
            upload: async () => ({ data: null, error: null }),
            remove: async (paths: string[]) => {
              removedCalls.push({ bucket, paths });
              return { data: paths, error: null };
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
                    data: { id: 'adm-row', role: 'artist_admin', is_active: true },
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
                    data: { id: '33333333-3333-4333-8333-333333333333', title: 'Test Work' },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'journal_entries' || table === 'studio_settings') {
            const chain = {
              not: () => chain,
              neq: () => chain,
              order: () => chain,
              limit: () => chain,
              gt: () => chain,
              then: (
                onFulfilled: (val: { data: unknown[]; error: null; count: number }) => unknown,
                onRejected?: (err: unknown) => unknown
              ) => Promise.resolve({ data: [], error: null, count: 0 }).then(onFulfilled, onRejected),
            };
            return {
              select: () => chain,
            };
          }
          return {
            insert: async () => ({ error: null }),
          };
        },
      } as unknown as ArtworkStorageServiceClient,
    };

    // Rejects deleting artwork image or private original via editorial cleanup
    await expect(
      deleteEditorialMediaWorkflow(deps, {
        publicPath: 'artworks/33333333-3333-4333-8333-333333333333/44444444-4444-4444-8444-444444444444/display.webp',
      })
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_EDITORIAL_PATH' });

    const delRes = await deleteEditorialMediaWorkflow(deps, {
      publicPath: 'studio/44444444-4444-4444-8444-444444444444/display.webp',
    });
    expect(delRes.deleted).toBe(true);
    expect(removedCalls).toEqual([
      {
        bucket: 'artwork-public',
        paths: ['studio/44444444-4444-4444-8444-444444444444/display.webp'],
      },
    ]);

    // Edge HTTP endpoint rejects missing server encoder when preEncodedDerivatives are omitted (501)
    const edgeReq = createMultipartRequest(
      'https://example.supabase.co/functions/v1/admin-artwork-media',
      [
        { name: 'action', value: 'upload' },
        { name: 'artworkId', value: '33333333-3333-4333-8333-333333333333' },
        {
          name: 'original',
          filename: 'image10.jpeg',
          type: 'image/jpeg',
          bytes: realJpegBytes,
        },
      ],
      {
        Origin: 'https://studio.sidsartverse.test',
        Authorization: 'Bearer admin-jwt',
      }
    );
    const edgeRes = await handleAdminArtworkMediaRequest(edgeReq, {
      allowedOrigin: 'https://studio.sidsartverse.test',
      isDevelopment: false,
      createClients: () => ({
        userClient: deps.userClient,
        serviceClient: deps.serviceClient,
        requireAal2: true,
      }),
    });
    expect(edgeRes.status).toBe(501);
    const edgeJson = (await edgeRes.json()) as { code: string };
    expect(edgeJson.code).toBe('IMAGE_ENCODER_UNAVAILABLE');

    // Keep uploadArtworkMediaWorkflow referenced explicitly for type & partial rollback check
    await expect(
      uploadArtworkMediaWorkflow(
        {
          ...deps,
          imageProcessor: {
            processArtworkUpload: async () => {
              throw Object.assign(new Error('partial upload failed'), { status: 502 });
            },
          },
        },
        {
          artworkId: '33333333-3333-4333-8333-333333333333',
          originalBytes: new Uint8Array([0xff, 0xd8, 0xff]),
        }
      )
    ).rejects.toThrow(/partial upload failed/);
  });
});
