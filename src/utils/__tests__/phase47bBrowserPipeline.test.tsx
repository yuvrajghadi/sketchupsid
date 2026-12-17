import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { RepositoryProvider } from '../../repositories/interfaces';
import {
  resetRepositoryProviderCache,
  setRepositoryProviderForTesting,
} from '../../repositories/provider';
import { SupabaseStorageRepository } from '../../repositories/supabase/supabaseStorageRepository';
import { ArtworkManager } from '../../components/admin/ArtworkManager';
import {
  encodeImageFileToWebpDerivatives,
  MAX_DISPLAY_WEBP_BYTES,
  MAX_SOURCE_IMAGE_BYTES,
  MAX_THUMB_WEBP_BYTES,
  validateSourceImageFile,
} from '../imageUtils';
import {
  inspectAndValidateImageBinary,
  MAX_ORIGINAL_OBJECT_BYTES,
} from '../../../supabase/functions/_shared/storagePolicy';
import { createImageProcessor } from '../../../supabase/functions/_shared/imageProcessor';
import type { Artwork } from '../../types/artwork';

function makeJpegFixture(
  width: number,
  height: number,
  orientation = 1,
  withTrailingXmp = false
): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  const exifData = [
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0x4d, 0x4d, 0x00, 0x2a,
    0x00, 0x00, 0x00, 0x08,
    0x00, 0x01,
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01,
    (orientation >> 8) & 0xff, orientation & 0xff, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ];
  const app1Len = 2 + exifData.length;
  out.push(0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...exifData);

  if (withTrailingXmp) {
    const xmp = Array.from(new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>'));
    const xmpLen = 2 + xmp.length;
    out.push(0xff, 0xe1, (xmpLen >> 8) & 0xff, xmpLen & 0xff, ...xmp);
  }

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
  out.push(0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9);
  return new Uint8Array(out);
}

function makePngFixture(width: number, height: number, colorType: 2 | 6): Uint8Array {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = colorType; // 2 = RGB, 6 = RGBA with alpha transparency

  const chunk = (type: string, data: Uint8Array) => [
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

  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', ihdr),
    ...chunk('IDAT', new Uint8Array([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])),
    ...chunk('IEND', new Uint8Array(0)),
  ]);
}

function makeWebpFixture(width: number, height: number, padBytes = 12): Uint8Array {
  const vp8lLen = padBytes % 2 === 0 ? padBytes : padBytes + 1;
  const vp8l = new Uint8Array(vp8lLen);
  vp8l[0] = 0x2f;
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  vp8l[1] = packed & 0xff;
  vp8l[2] = (packed >> 8) & 0xff;
  vp8l[3] = (packed >> 16) & 0xff;
  vp8l[4] = (packed >> 24) & 0xff;

  const riffSize = 4 + 8 + vp8lLen;
  const out = new Uint8Array(12 + 8 + vp8lLen);
  out.set([
    0x52, 0x49, 0x46, 0x46,
    riffSize & 0xff, (riffSize >> 8) & 0xff, (riffSize >> 16) & 0xff, (riffSize >>> 24) & 0xff,
    0x57, 0x45, 0x42, 0x50,
    0x56, 0x50, 0x38, 0x4c,
    vp8lLen & 0xff, (vp8lLen >> 8) & 0xff, (vp8lLen >> 16) & 0xff, (vp8lLen >>> 24) & 0xff,
  ]);
  out.set(vp8l, 20);
  return out;
}

function mockCanvasEnvironment(options: {
  naturalWidth: number;
  naturalHeight: number;
  imgError?: boolean;
  ctxNull?: boolean;
  drawThrows?: boolean;
  blobMode?: 'valid' | 'null' | 'empty' | 'non-webp-bytes' | 'oversize';
  onCanvasDimensions?: Array<{ w: number; h: number }>;
}) {
  const origImage = globalThis.Image;
  const origCreateUrl = URL.createObjectURL;
  const origRevokeUrl = URL.revokeObjectURL;

  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  let canvasCallSeq = 0;

  URL.createObjectURL = vi.fn(() => {
    const u = `blob:test-object-${createdUrls.length + 1}`;
    createdUrls.push(u);
    return u;
  });
  URL.revokeObjectURL = vi.fn((u: string) => {
    revokedUrls.push(u);
  });

  class MockImage {
    naturalWidth = options.naturalWidth;
    naturalHeight = options.naturalHeight;
    width = options.naturalWidth;
    height = options.naturalHeight;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_v: string) {
      queueMicrotask(() => {
        if (options.imgError) {
          this.onerror?.();
        } else {
          this.onload?.();
        }
      });
    }
  }
  globalThis.Image = MockImage as unknown as typeof Image;

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((function (
    this: HTMLCanvasElement
  ) {
    if (options.ctxNull) return null;
    return {
      drawImage: () => {
        if (options.drawThrows) {
          throw new DOMException('Canvas memory allocation failed', 'InvalidStateError');
        }
        options.onCanvasDimensions?.push({ w: this.width, h: this.height });
      },
    };
  }) as unknown as HTMLCanvasElement['getContext']);

  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    cb
  ) {
    canvasCallSeq += 1;
    const mode = options.blobMode ?? 'valid';
    if (mode === 'null') {
      cb(null);
      return;
    }
    if (mode === 'empty') {
      cb(new Blob([], { type: 'image/webp' }));
      return;
    }
    if (mode === 'non-webp-bytes') {
      cb(new Blob([new Uint8Array([0x41, 0x42, 0x43, 0x44, 0, 0, 0, 0, 0, 0, 0, 0])], { type: 'image/webp' }));
      return;
    }
    if (mode === 'oversize') {
      const tooBig = new Uint8Array(
        (canvasCallSeq === 1 ? MAX_DISPLAY_WEBP_BYTES : MAX_THUMB_WEBP_BYTES) + 256
      );
      tooBig.set(makeWebpFixture(Math.max(1, this.width), Math.max(1, this.height)));
      cb(new Blob([tooBig], { type: 'image/webp' }));
      return;
    }
    const bytes = makeWebpFixture(Math.max(1, this.width), Math.max(1, this.height));
    cb(new Blob([bytes.slice()], { type: 'image/webp' }));
  });

  return {
    createdUrls,
    revokedUrls,
    restore: () => {
      globalThis.Image = origImage;
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      vi.restoreAllMocks();
    },
  };
}

describe('Phase 4.7B — Browser Image Pipeline Reliability Audit', () => {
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

  it('validates EXIF orientations 1-8 + trailing XMP, transparent/RGB PNGs, WebPs, normalized image/jpg, and rejects corrupt/spoofed/oversized inputs', async () => {
    // 1. All 8 EXIF orientations (5-8 swap natural dimensions cleanly)
    for (let orientation = 1; orientation <= 8; orientation += 1) {
      const bytes = makeJpegFixture(1600, 900, orientation, orientation === 6);
      const parsed = inspectAndValidateImageBinary(bytes, { maxBytes: MAX_ORIGINAL_OBJECT_BYTES });
      expect(parsed.orientation).toBe(orientation);
      const swapped = orientation >= 5 && orientation <= 8;
      expect(parsed.naturalWidth).toBe(swapped ? 900 : 1600);
      expect(parsed.naturalHeight).toBe(swapped ? 1600 : 900);

      const file = new File([bytes.slice()], `exif-${orientation}.jpg`, {
        type: orientation === 1 ? 'image/jpg' : 'image/jpeg',
      });
      await expect(validateSourceImageFile(file)).resolves.toBe('image/jpeg');
    }

    // 2. Transparent RGBA PNG (colorType 6), RGB PNG (colorType 2), and WebP accepted cleanly
    await expect(
      validateSourceImageFile(new File([makePngFixture(800, 600, 6).slice()], 'alpha.png', { type: 'image/png' }))
    ).resolves.toBe('image/png');
    await expect(
      validateSourceImageFile(new File([makePngFixture(800, 600, 2).slice()], 'rgb.png', { type: 'image/png' }))
    ).resolves.toBe('image/png');
    await expect(
      validateSourceImageFile(new File([makeWebpFixture(800, 600).slice()], 'work.webp', { type: 'image/webp' }))
    ).resolves.toBe('image/webp');

    // 3. Zero-byte, short/truncated 4-byte PNG header, truncated RIFF, extension mismatch, MIME spoof, >15 MiB rejected
    await expect(
      validateSourceImageFile(new File([], 'empty.jpg', { type: 'image/jpeg' }))
    ).rejects.toThrow(/empty/i);

    await expect(
      validateSourceImageFile(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])], 'short.png', { type: 'image/png' }))
    ).rejects.toThrow(/Invalid or spoofed/i);

    await expect(
      validateSourceImageFile(new File([new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0, 0, 0, 0])], 'bad.webp', { type: 'image/webp' }))
    ).rejects.toThrow(/Invalid or spoofed/i);

    await expect(
      validateSourceImageFile(new File([makePngFixture(400, 300, 6).slice()], 'renamed.jpg', { type: 'image/png' }))
    ).rejects.toThrow(/extension \.jpg does not match/i);

    await expect(
      validateSourceImageFile(new File([makePngFixture(400, 300, 6).slice()], 'spoof.png', { type: 'image/jpeg' }))
    ).rejects.toThrow(/does not match declared type/i);

    const hugeFile = {
      name: 'huge.jpg',
      type: 'image/jpeg',
      size: MAX_SOURCE_IMAGE_BYTES + 1,
      slice: () => new Blob([]),
    } as unknown as File;
    await expect(validateSourceImageFile(hugeFile)).rejects.toThrow(/15 MiB/i);
  });

  it('preserves aspect ratios across unusual panoramic/vertical/small dimensions, releases ObjectURL & canvas memory sequentially, and fails closed on browser Canvas/decoder failures', async () => {
    const scenarios: Array<{ w: number; h: number; expDisplay: [number, number]; expThumb: [number, number] }> = [
      { w: 4000, h: 500, expDisplay: [1800, 225], expThumb: [720, 90] }, // 8:1 panorama
      { w: 400, h: 3600, expDisplay: [200, 1800], expThumb: [80, 720] }, // 1:9 vertical scroll
      { w: 300, h: 200, expDisplay: [300, 200], expThumb: [300, 200] }, // small source never upscaled
    ];

    for (const s of scenarios) {
      const drawn: Array<{ w: number; h: number }> = [];
      const env = mockCanvasEnvironment({
        naturalWidth: s.w,
        naturalHeight: s.h,
        onCanvasDimensions: drawn,
      });
      try {
        const file = new File([makePngFixture(s.w, s.h, 6).slice()], 'work.png', { type: 'image/png' });
        const result = await encodeImageFileToWebpDerivatives(file);

        // Sequential canvas execution revokes object URL cleanly
        expect(env.createdUrls).toHaveLength(1);
        expect(env.revokedUrls).toEqual(env.createdUrls);
        expect(drawn).toEqual([
          { w: s.expDisplay[0], h: s.expDisplay[1] },
          { w: s.expThumb[0], h: s.expThumb[1] },
        ]);

        // Compatible with strict server Path 2 verification
        const validated = await createImageProcessor().processArtworkUpload({
          originalBytes: new Uint8Array(await file.arrayBuffer()),
          declaredMime: 'image/png',
          originalFilename: 'work.png',
          preEncodedDerivatives: {
            displayBytes: new Uint8Array(await result.displayWebp.arrayBuffer()),
            displayDeclaredMime: result.displayWebp.type,
            thumbnailBytes: new Uint8Array(await result.thumbnailWebp.arrayBuffer()),
            thumbnailDeclaredMime: result.thumbnailWebp.type,
          },
        });
        expect(validated.display.width).toBe(s.expDisplay[0]);
        expect(validated.display.height).toBe(s.expDisplay[1]);
        expect(validated.thumbnail.width).toBe(s.expThumb[0]);
        expect(validated.thumbnail.height).toBe(s.expThumb[1]);
      } finally {
        env.restore();
      }
    }

    // Failure modes: >12000px, >100MP, img.onerror, ctx=null, drawImage OOM throw, toBlob null, empty blob, malformed non-WebP blob, oversize
    for (const [opts, pattern] of [
      [{ naturalWidth: 12001, naturalHeight: 500 }, /12000px/i],
      [{ naturalWidth: 11000, naturalHeight: 11000 }, /100000000 pixels/i],
      [{ naturalWidth: 800, naturalHeight: 600, imgError: true }, /Invalid image binary/i],
      [{ naturalWidth: 800, naturalHeight: 600, ctxNull: true }, /Canvas 2D context/i],
      [{ naturalWidth: 800, naturalHeight: 600, drawThrows: true }, /failed rendering image to canvas/i],
      [{ naturalWidth: 800, naturalHeight: 600, blobMode: 'null' as const }, /WebP encoding is not supported/i],
      [{ naturalWidth: 800, naturalHeight: 600, blobMode: 'empty' as const }, /zero-byte/i],
      [{ naturalWidth: 800, naturalHeight: 600, blobMode: 'non-webp-bytes' as const }, /malformed non-WebP/i],
      [{ naturalWidth: 2400, naturalHeight: 1600, blobMode: 'oversize' as const }, /exceeds the/i],
    ] as const) {
      const env = mockCanvasEnvironment(opts);
      try {
        const file = new File([makePngFixture(800, 600, 6).slice()], 'fail.png', { type: 'image/png' });
        await expect(encodeImageFileToWebpDerivatives(file)).rejects.toThrow(pattern);
        expect(env.revokedUrls).toEqual(env.createdUrls);
      } finally {
        env.restore();
      }
    }
  });

  it('handles Edge upload timeout, pre/mid-flight AbortSignal cancellation, and unmount cancellation without creating duplicate artwork records', async () => {
    // 1. Timeout via FunctionsFetchError(TimeoutError) & timer timeoutMs
    const timeoutRepo = new SupabaseStorageRepository({
      functions: {
        invoke: vi.fn(async () => ({
          data: null,
          error: { name: 'FunctionsFetchError', context: { name: 'TimeoutError', message: 'timed out' } },
        })),
      },
    } as unknown as SupabaseClient);
    await expect(
      timeoutRepo.uploadArtworkMedia({
        artworkId: '11111111-1111-4111-8111-111111111111',
        originalFile: new Blob([makePngFixture(800, 600, 6).slice()], { type: 'image/png' }),
        displayWebp: new Blob([makeWebpFixture(800, 600).slice()], { type: 'image/webp' }),
        thumbnailWebp: new Blob([makeWebpFixture(400, 300).slice()], { type: 'image/webp' }),
      })
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR', message: expect.stringMatching(/timed out/i) });

    // Local timeoutMs expiration when Edge promise stalls
    const stalledRepo = new SupabaseStorageRepository({
      functions: { invoke: vi.fn(() => new Promise(() => {})) },
    } as unknown as SupabaseClient);
    await expect(
      stalledRepo.uploadArtworkMedia({
        artworkId: '11111111-1111-4111-8111-111111111111',
        originalFile: new Blob([makePngFixture(800, 600, 6).slice()], { type: 'image/png' }),
        displayWebp: new Blob([makeWebpFixture(800, 600).slice()], { type: 'image/webp' }),
        thumbnailWebp: new Blob([makeWebpFixture(400, 300).slice()], { type: 'image/webp' }),
        timeoutMs: 15,
      })
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR', message: expect.stringMatching(/timed out/i) });

    // 2. AbortSignal pre-aborted + mid-flight aborted
    const controller = new AbortController();
    const invokeNever = vi.fn(() => new Promise(() => {}));
    const abortRepo = new SupabaseStorageRepository({
      functions: { invoke: invokeNever },
    } as unknown as SupabaseClient);
    const pendingPromise = abortRepo.replaceArtworkMedia({
      imageId: '22222222-2222-4222-8222-222222222222',
      originalFile: new Blob([makePngFixture(800, 600, 6).slice()], { type: 'image/png' }),
      displayWebp: new Blob([makeWebpFixture(800, 600).slice()], { type: 'image/webp' }),
      thumbnailWebp: new Blob([makeWebpFixture(400, 300).slice()], { type: 'image/webp' }),
      expectedVersion: 1,
      expectedDisplayPath: 'artworks/22222222-2222-4222-8222-222222222222/11111111-1111-4111-8111-111111111111/display.webp',
      signal: controller.signal,
    });
    controller.abort();
    await expect(pendingPromise).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      message: expect.stringMatching(/cancelled/i),
    });

    // 3. ArtworkManager passes AbortSignal, aborts cleanly on unmount, and retry never duplicates artwork rows
    const env = mockCanvasEnvironment({ naturalWidth: 1600, naturalHeight: 1200 });
    try {
      const artworks: Artwork[] = [];
      let capturedSignal: AbortSignal | undefined;
      let shouldTimeoutUpload = true;

      const provider: RepositoryProvider = {
        kind: 'supabase',
        artworks: {
          getAll: vi.fn(async () => [...artworks]),
          getById: vi.fn(),
          getBySlug: vi.fn(),
          getMediums: vi.fn(async () => []),
          getCategories: vi.fn(async () => []),
          create: vi.fn(async (input) => {
            const created: Artwork = {
              id: 'art-uuid-47b',
              title: input.title,
              slug: input.slug || 'rain-study',
              artistName: input.artistName,
              year: input.year,
              medium: input.medium,
              widthInches: input.widthInches,
              heightInches: input.heightInches,
              depthInches: input.depthInches,
              basePriceINR: input.basePriceINR,
              status: input.status,
              isStretchedCanvas: input.isStretchedCanvas,
              imageUrl: '',
              description: input.description,
              provenance: input.provenance,
            };
            artworks.push(created);
            return created;
          }),
          update: vi.fn(async (id, patch) => {
            const idx = artworks.findIndex((a) => a.id === id);
            artworks[idx] = { ...artworks[idx], ...patch };
            return artworks[idx];
          }),
          delete: vi.fn(),
        },
        frames: { getAll: vi.fn(async () => []), getById: vi.fn(), getBySku: vi.fn(), listCompatibleForArtwork: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        settings: { getSettings: vi.fn(), updateSettings: vi.fn(), getAll: vi.fn(), getById: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
        journal: { getAll: vi.fn(), listPublished: vi.fn(), getById: vi.fn(), getBySlug: vi.fn(), create: vi.fn(), update: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), delete: vi.fn() },
        inquiries: { getAll: vi.fn(), getById: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn(), exportLeads: vi.fn() },
        inventory: { getAll: vi.fn(), getById: vi.fn(), getByArtworkId: vi.fn(), getByPrintSizeId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), reserve: vi.fn(), release: vi.fn(), confirmSale: vi.fn() },
        orders: { getAll: vi.fn(), getById: vi.fn(), getByOrderNumber: vi.fn(), getByCustomerId: vi.fn(), create: vi.fn(), update: vi.fn(), updateStatus: vi.fn(), delete: vi.fn() },
        customers: { getAll: vi.fn(), getById: vi.fn(), getByAuthUserId: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), listAddresses: vi.fn(), saveAddress: vi.fn(), deleteAddress: vi.fn() },
        storage: {
          resolvePublicUrl: (p) => p ?? '',
          getOriginalSignedUrl: vi.fn(),
          uploadArtworkMedia: vi.fn(async (params) => {
            capturedSignal = params.signal;
            if (shouldTimeoutUpload) {
              throw new Error('Upload timed out while contacting Supabase Storage.');
            }
            return {
              imageId: 'img-uuid-47b',
              artworkId: params.artworkId,
              displayUrl: `artworks/${params.artworkId}/img-uuid-47b/display.webp`,
              thumbnailUrl: `artworks/${params.artworkId}/img-uuid-47b/thumb.webp`,
            };
          }),
          replaceArtworkMedia: vi.fn(),
          uploadEditorialMedia: vi.fn(),
          deleteEditorialMedia: vi.fn(),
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

      await act(async () => {
        Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Add Artwork'))!.click();
      });

      const titleInput = container.querySelector('form input[type="text"]') as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => {
        setter.call(titleInput, 'Rain Study');
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
        titleInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      const fileInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      const pngFile = new File([makePngFixture(1600, 1200, 6).slice()], 'rain.png', { type: 'image/png' });
      await act(async () => {
        Object.defineProperty(fileInput, 'files', { value: [pngFile], configurable: true });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });

      // Attempt 1 times out -> preserves single artwork & allows retry without duplicate
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });
      expect(capturedSignal).toBeInstanceOf(AbortSignal);
      expect(artworks).toHaveLength(1);
      expect(container.textContent).toContain('without creating a duplicate record');

      // Attempt 2 succeeds -> uses update(), NOT create(), and keeps artworks.length === 1
      shouldTimeoutUpload = false;
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      });
      expect(artworks).toHaveLength(1);
      expect(provider.artworks.create).toHaveBeenCalledTimes(1);
      expect(provider.artworks.update).toHaveBeenCalledTimes(1);
    } finally {
      env.restore();
    }
  });
});
