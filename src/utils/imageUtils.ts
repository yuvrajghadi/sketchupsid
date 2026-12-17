import type { ArtworkMedium } from '../types/artwork';

interface ProceduralArtSeed {
  id: string;
  title: string;
  medium: ArtworkMedium;
  widthInches: number;
  heightInches: number;
}

const PALETTES: Record<ArtworkMedium, string[][]> = {
  'Oil on Canvas': [
    ['#1F2E3D', '#3D5A6C', '#C49A6C', '#E6D5B8', '#8C4A32'],
    ['#2A231E', '#5B4636', '#A67B5B', '#D9C5A0', '#40534C'],
  ],
  'Acrylic on Canvas': [
    ['#1C3144', '#D06224', '#E9C46A', '#F4F1EA', '#2A9D8F'],
    ['#2E1F27', '#854D27', '#DD7230', '#F4C95D', '#E7E3DC'],
  ],
  Watercolor: [
    ['#EAE4DC', '#8FA9B5', '#C2A88D', '#5F7885', '#D6C7B8'],
    ['#F3EFE6', '#9DB4A0', '#C98A7B', '#6A7B8A', '#DFD3C3'],
  ],
  'Mixed Media': [
    ['#242423', '#333533', '#CFDBD5', '#B08D57', '#8A3E2A'],
    ['#1B2021', '#51513D', '#A6A867', '#E3DCC2', '#8B5E3C'],
  ],
  'Fine Art Print': [
    ['#18181B', '#4A4E5A', '#9A8C78', '#DED8CE', '#B08D57'],
    ['#262A2C', '#5C6468', '#A39B8B', '#ECE7DE', '#7A5C3E'],
  ],
};

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed: number): () => number {
  let s = seed || 123456789;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Draws a rich museum-grade procedural painting directly onto a target 2D canvas context.
 * Used both as a direct Canvas fallback and to build fallback data URLs/textures.
 */
export function paintProceduralArtwork(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  seedInput: ProceduralArtSeed
): void {
  const hash = hashString(`${seedInput.id}-${seedInput.title}-${seedInput.medium}`);
  const rng = createRng(hash);
  const mediumPalettes = PALETTES[seedInput.medium] ?? PALETTES['Oil on Canvas'];
  const palette = mediumPalettes[hash % mediumPalettes.length];

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Base atmospheric gradient
  const grad = ctx.createLinearGradient(x, y, x + w * 0.6, y + h);
  grad.addColorStop(0, palette[0]);
  grad.addColorStop(0.55, palette[1]);
  grad.addColorStop(1, palette[3]);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // Soft horizon / atmospheric wash
  const horizonY = y + h * (0.45 + rng() * 0.25);
  const washGrad = ctx.createRadialGradient(
    x + w * (0.3 + rng() * 0.4),
    horizonY,
    w * 0.05,
    x + w * 0.5,
    horizonY,
    Math.max(w, h) * 0.75
  );
  washGrad.addColorStop(0, palette[2]);
  washGrad.addColorStop(0.6, `${palette[3]}88`);
  washGrad.addColorStop(1, 'transparent');
  ctx.fillStyle = washGrad;
  ctx.fillRect(x, y, w, h);

  // Layered painterly forms
  const strokeCount = seedInput.medium === 'Watercolor' ? 28 : 42;
  for (let i = 0; i < strokeCount; i++) {
    const cx = x + rng() * w;
    const cy = y + rng() * h;
    const rx = (0.06 + rng() * 0.24) * w;
    const ry = (0.03 + rng() * 0.14) * h;
    const angle = (rng() - 0.5) * 0.8;
    const color = palette[Math.floor(rng() * palette.length)];

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.globalAlpha = seedInput.medium === 'Watercolor' ? 0.18 + rng() * 0.22 : 0.35 + rng() * 0.45;
    ctx.fillStyle = color;

    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Focal composition accent (impasto ridge or architectural line)
  ctx.globalAlpha = 0.7;
  ctx.strokeStyle = palette[4];
  ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.012);
  ctx.beginPath();
  ctx.moveTo(x + w * 0.12, horizonY + (rng() - 0.5) * h * 0.08);
  ctx.bezierCurveTo(
    x + w * 0.38,
    horizonY - h * 0.12,
    x + w * 0.65,
    horizonY + h * 0.1,
    x + w * 0.88,
    horizonY - h * 0.04
  );
  ctx.stroke();

  // Subtle canvas linen weave / paper grain
  ctx.globalAlpha = 0.05;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1;
  const step = Math.max(4, Math.floor(Math.min(w, h) / 60));
  for (let gx = x; gx < x + w; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx, y + h);
    ctx.stroke();
  }

  ctx.restore();
}

const proceduralCache = new Map<string, string>();

/**
 * Generates and caches a crisp procedural painting Data URL for <img> / Three.js fallback.
 */
export function generateProceduralArtworkDataUrl(seedInput: ProceduralArtSeed): string {
  const key = `${seedInput.id}:${seedInput.medium}:${seedInput.widthInches}x${seedInput.heightInches}`;
  const cached = proceduralCache.get(key);
  if (cached) return cached;

  if (typeof document === 'undefined') {
    return '';
  }

  const aspect = seedInput.widthInches / Math.max(1, seedInput.heightInches);
  const maxDim = 900;
  const width = aspect >= 1 ? maxDim : Math.round(maxDim * aspect);
  const height = aspect >= 1 ? Math.round(maxDim / aspect) : maxDim;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(200, width);
  canvas.height = Math.max(200, height);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    paintProceduralArtwork(ctx, 0, 0, canvas.width, canvas.height, seedInput);
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  proceduralCache.set(key, dataUrl);
  return dataUrl;
}

export interface ProcessedUploadImage {
  dataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  estimatedBytes: number;
}

const MAX_STORAGE_DATA_URL_CHARS = 1_100_000;

/**
 * Processes an uploaded File into a browser-safe Data URL while preserving
 * the exact original aspect ratio (never cropped or stretched) and keeping
 * encoded size compact enough for localStorage persistence.
 */
export function processUploadedArtworkImage(
  file: File,
  maxDimension = 1400
): Promise<ProcessedUploadImage> {
  return new Promise((resolve, reject) => {
    if (file.type && !file.type.startsWith('image/')) {
      reject(new Error('Unsupported file type. Please choose a JPEG, PNG, or WebP image.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image format.'));
      img.onload = () => {
        const naturalWidth = Math.max(1, img.naturalWidth || img.width);
        const naturalHeight = Math.max(1, img.naturalHeight || img.height);
        const scale = Math.min(1, maxDimension / Math.max(naturalWidth, naturalHeight));
        let targetW = Math.max(1, Math.round(naturalWidth * scale));
        let targetH = Math.max(1, Math.round(naturalHeight * scale));

        const renderCandidate = (w: number, h: number, quality: number): string | null => {
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return null;
          ctx.drawImage(img, 0, 0, w, h);
          return canvas.toDataURL('image/jpeg', quality);
        };

        let dataUrl = renderCandidate(targetW, targetH, 0.86);
        if (!dataUrl) {
          const rawResult = String(reader.result);
          resolve({
            dataUrl: rawResult,
            naturalWidth,
            naturalHeight,
            estimatedBytes: rawResult.length,
          });
          return;
        }

        // If a dense texture exceeds ~1.1M chars, step down quality or max dimension
        // while locking the exact width:height ratio.
        const qualities = [0.78, 0.68, 0.58];
        for (const q of qualities) {
          if (dataUrl.length <= MAX_STORAGE_DATA_URL_CHARS) break;
          const retry = renderCandidate(targetW, targetH, q);
          if (retry) dataUrl = retry;
        }

        if (dataUrl.length > MAX_STORAGE_DATA_URL_CHARS) {
          const smallerScale = Math.min(1, 960 / Math.max(naturalWidth, naturalHeight));
          targetW = Math.max(1, Math.round(naturalWidth * smallerScale));
          targetH = Math.max(1, Math.round(naturalHeight * smallerScale));
          const compact = renderCandidate(targetW, targetH, 0.72);
          if (compact) dataUrl = compact;
        }

        resolve({
          dataUrl,
          naturalWidth,
          naturalHeight,
          estimatedBytes: dataUrl.length,
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Reads an uploaded File as a compressed Data URL suitable for localStorage persistence.
 */
export async function readImageFileAsDataUrl(file: File, maxDimension = 1400): Promise<string> {
  const processed = await processUploadedArtworkImage(file, maxDimension);
  return processed.dataUrl;
}

export interface WebpDerivativesResult {
  displayWebp: Blob;
  thumbnailWebp: Blob;
  naturalWidth: number;
  naturalHeight: number;
}

export const MAX_SOURCE_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MiB (matches artwork-originals ceiling)
export const MAX_DISPLAY_WEBP_BYTES = 2 * 1024 * 1024; // 2 MiB (matches server display limit)
export const MAX_THUMB_WEBP_BYTES = 300 * 1024; // 300 KB (matches server thumb limit)
export const MAX_EDITORIAL_WEBP_BYTES = 2 * 1024 * 1024; // 2 MiB (within 5 MiB artwork-public bucket)
export const MAX_SOURCE_DIMENSION = 12000;
export const MAX_SOURCE_PIXELS = 100_000_000;

async function readLeadingBytes(source: Blob, byteCount = 16): Promise<Uint8Array> {
  if (typeof source.slice === 'function') {
    const slice = source.slice(0, byteCount);
    if (typeof slice.arrayBuffer === 'function') {
      return new Uint8Array(await slice.arrayBuffer());
    }
  }
  if (typeof source.arrayBuffer === 'function') {
    return new Uint8Array(await source.arrayBuffer()).slice(0, byteCount);
  }
  return new Uint8Array(0);
}

function detectMagicImageMime(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function normalizeDeclaredImageMime(declaredMime?: string): string {
  const raw = (declaredMime ?? '').trim().toLowerCase().split(';')[0] ?? '';
  if (raw === 'image/jpg') return 'image/jpeg';
  return raw;
}

function validateFileExtensionMatchesMime(
  filename: string | undefined,
  detectedMime: 'image/jpeg' | 'image/png' | 'image/webp'
): void {
  const cleanName = (filename ?? '').trim();
  if (!cleanName) return;
  if (cleanName.includes('..') || cleanName.includes('/') || cleanName.includes('\\') || cleanName.includes('\0')) {
    throw new Error('Filename contains forbidden path characters.');
  }
  const dotIdx = cleanName.lastIndexOf('.');
  if (dotIdx === -1) return;
  const ext = cleanName.slice(dotIdx + 1).toLowerCase();
  const validExts: Record<'image/jpeg' | 'image/png' | 'image/webp', string[]> = {
    'image/jpeg': ['jpg', 'jpeg'],
    'image/png': ['png'],
    'image/webp': ['webp'],
  };
  if (!validExts[detectedMime].includes(ext)) {
    throw new Error(`File extension .${ext} does not match detected image type (${detectedMime}).`);
  }
}

export async function validateSourceImageFile(file: File): Promise<'image/jpeg' | 'image/png' | 'image/webp'> {
  if (!file || file.size <= 0) {
    throw new Error('Image file is empty.');
  }
  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error('Image file exceeds the 15 MiB maximum limit.');
  }

  const declared = normalizeDeclaredImageMime(file.type);
  if (declared && !['image/jpeg', 'image/png', 'image/webp'].includes(declared)) {
    throw new Error('Unsupported file type. Only JPEG, PNG, and WebP images are permitted.');
  }

  const head = await readLeadingBytes(file, 16);
  const detected = detectMagicImageMime(head);
  if (!detected) {
    throw new Error('Invalid or spoofed image binary. File magic bytes must match JPEG, PNG, or WebP.');
  }
  if (declared && declared !== detected) {
    throw new Error(`Image file signature (${detected}) does not match declared type (${declared}).`);
  }
  validateFileExtensionMatchesMime(file.name, detected);
  return detected;
}

function assertValidImageDimensions(naturalWidth: number, naturalHeight: number): void {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    naturalWidth > MAX_SOURCE_DIMENSION ||
    naturalHeight > MAX_SOURCE_DIMENSION ||
    naturalWidth * naturalHeight > MAX_SOURCE_PIXELS
  ) {
    throw new Error(
      `Image dimensions (${naturalWidth}x${naturalHeight}) exceed maximum allowed ${MAX_SOURCE_DIMENSION}px / ${MAX_SOURCE_PIXELS} pixels.`
    );
  }
}

async function decodeImageFileWithDimensions<T>(
  file: File,
  onDecoded: (params: {
    img: HTMLImageElement;
    naturalWidth: number;
    naturalHeight: number;
  }) => Promise<T>
): Promise<T> {
  const canUseObjectUrl =
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof URL.revokeObjectURL === 'function';

  let objectUrlToRevoke: string | null = null;
  let imageSrc: string;

  if (canUseObjectUrl) {
    objectUrlToRevoke = URL.createObjectURL(file);
    imageSrc = objectUrlToRevoke;
  } else {
    imageSrc = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onerror = () => reject(new Error('Invalid image binary.'));
      el.onload = () => resolve(el);
      el.src = imageSrc;
    });

    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;
    assertValidImageDimensions(naturalWidth, naturalHeight);
    return await onDecoded({ img, naturalWidth, naturalHeight });
  } finally {
    if (objectUrlToRevoke && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrlToRevoke);
    }
  }
}

async function canvasToWebpBlob(
  img: HTMLImageElement,
  width: number,
  height: number,
  quality: number,
  maxBytes?: number
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser Canvas 2D context is unavailable for WebP encoding.');
    }
    // Drawing onto HTML5 Canvas preserves alpha transparency and strips EXIF/XMP/comment metadata on WebP re-encode.
    try {
      ctx.drawImage(img, 0, 0, width, height);
    } catch {
      throw new Error('Browser failed rendering image to canvas for WebP optimization.');
    }

    const encodeAtQuality = (q: number) =>
      new Promise<Blob | null>((resolve) => {
        if (typeof canvas.toBlob !== 'function') {
          resolve(null);
          return;
        }
        try {
          canvas.toBlob((result) => resolve(result), 'image/webp', q);
        } catch {
          resolve(null);
        }
      });

    const qualitySteps = maxBytes
      ? Array.from(new Set([quality, Math.min(quality, 0.72), Math.min(quality, 0.58), Math.min(quality, 0.45)]))
      : [quality];

    let lastBlob: Blob | null = null;
    for (const stepQ of qualitySteps) {
      const blob = await encodeAtQuality(stepQ);
      if (!blob || blob.type !== 'image/webp') {
        throw new Error(
          'WebP encoding is not supported in this browser runtime and the server encoder is not yet active.'
        );
      }
      if (blob.size <= 0) {
        throw new Error('Browser canvas produced an empty zero-byte WebP image output.');
      }
      lastBlob = blob;
      if (!maxBytes || blob.size <= maxBytes) {
        const head = await readLeadingBytes(blob, 12);
        if (head.byteLength < 12 || detectMagicImageMime(head) !== 'image/webp') {
          throw new Error('Browser canvas produced malformed non-WebP binary bytes.');
        }
        return blob;
      }
    }

    if (maxBytes && lastBlob && lastBlob.size > maxBytes) {
      throw new Error(`Encoded WebP derivative (${lastBlob.size} bytes) exceeds the ${maxBytes}-byte ceiling.`);
    }
    return lastBlob!;
  } finally {
    // Release backing store immediately so large artwork canvases do not accumulate in browser RAM
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Encodes a single aspect-preserving WebP derivative (maxDimension px) for editorial
 * journal/studio uploads without bypassing server WebP validation or storing inline Base64.
 */
export async function encodeImageFileToSingleWebp(
  file: File,
  maxDimension = 1400,
  quality = 0.85,
  maxBytes = MAX_EDITORIAL_WEBP_BYTES
): Promise<{ webpBlob: Blob; naturalWidth: number; naturalHeight: number }> {
  await validateSourceImageFile(file);

  return decodeImageFileWithDimensions(file, async ({ img, naturalWidth, naturalHeight }) => {
    const maxSide = Math.max(naturalWidth, naturalHeight);
    const scale = Math.min(1, maxDimension / maxSide);
    const targetW = Math.max(1, Math.round(naturalWidth * scale));
    const targetH = Math.max(1, Math.round(naturalHeight * scale));

    const webpBlob = await canvasToWebpBlob(img, targetW, targetH, quality, maxBytes);
    return { webpBlob, naturalWidth, naturalHeight };
  });
}

/**
 * Encodes aspect-preserving WebP display (<=1800px) and thumbnail (<=720px) derivatives
 * sequentially in browser Canvas to bound peak GPU/bitmap RAM without copying raw originals publicly.
 */
export async function encodeImageFileToWebpDerivatives(
  file: File,
  displayMaxDimension = 1800,
  thumbnailMaxDimension = 720
): Promise<WebpDerivativesResult> {
  await validateSourceImageFile(file);

  return decodeImageFileWithDimensions(file, async ({ img, naturalWidth, naturalHeight }) => {
    const maxSide = Math.max(naturalWidth, naturalHeight);

    const displayScale = Math.min(1, displayMaxDimension / maxSide);
    const displayW = Math.max(1, Math.round(naturalWidth * displayScale));
    const displayH = Math.max(1, Math.round(naturalHeight * displayScale));

    const thumbScale = Math.min(1, thumbnailMaxDimension / maxSide);
    const thumbW = Math.max(1, Math.round(naturalWidth * thumbScale));
    const thumbH = Math.max(1, Math.round(naturalHeight * thumbScale));

    const displayWebp = await canvasToWebpBlob(img, displayW, displayH, 0.85, MAX_DISPLAY_WEBP_BYTES);
    const thumbnailWebp = await canvasToWebpBlob(img, thumbW, thumbH, 0.8, MAX_THUMB_WEBP_BYTES);

    return {
      displayWebp,
      thumbnailWebp,
      naturalWidth,
      naturalHeight,
    };
  });
}
