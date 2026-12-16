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

async function canvasToWebpBlob(
  img: HTMLImageElement,
  width: number,
  height: number,
  quality: number
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser Canvas 2D context is unavailable for WebP encoding.');
  }
  ctx.drawImage(img, 0, 0, width, height);

  const blob = await new Promise<Blob | null>((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    canvas.toBlob((result) => resolve(result), 'image/webp', quality);
  });

  if (!blob || blob.type !== 'image/webp') {
    throw new Error(
      'WebP encoding is not supported in this browser runtime and the server encoder is not yet active.'
    );
  }
  return blob;
}

/**
 * Encodes a single aspect-preserving WebP derivative (maxDimension px) for editorial
 * journal/studio uploads without bypassing server WebP validation or storing inline Base64.
 */
export async function encodeImageFileToSingleWebp(
  file: File,
  maxDimension = 1400,
  quality = 0.85
): Promise<{ webpBlob: Blob; naturalWidth: number; naturalHeight: number }> {
  if (file.type && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())) {
    throw new Error('Unsupported file type. Only JPEG, PNG, and WebP images are permitted.');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image binary.'));
      img.onload = async () => {
        try {
          const naturalWidth = Math.max(1, img.naturalWidth || img.width);
          const naturalHeight = Math.max(1, img.naturalHeight || img.height);
          const maxSide = Math.max(naturalWidth, naturalHeight);
          const scale = Math.min(1, maxDimension / maxSide);
          const targetW = Math.max(1, Math.round(naturalWidth * scale));
          const targetH = Math.max(1, Math.round(naturalHeight * scale));

          const webpBlob = await canvasToWebpBlob(img, targetW, targetH, quality);
          resolve({ webpBlob, naturalWidth, naturalHeight });
        } catch (err) {
          reject(err);
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Encodes aspect-preserving WebP display (<=1800px) and thumbnail (<=720px) derivatives
 * in browser Canvas for authenticated Storage uploads without copying raw originals publicly.
 */
export async function encodeImageFileToWebpDerivatives(
  file: File,
  displayMaxDimension = 1800,
  thumbnailMaxDimension = 720
): Promise<WebpDerivativesResult> {
  if (file.type && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())) {
    throw new Error('Unsupported file type. Only JPEG, PNG, and WebP images are permitted.');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read artwork file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image binary.'));
      img.onload = async () => {
        try {
          const naturalWidth = Math.max(1, img.naturalWidth || img.width);
          const naturalHeight = Math.max(1, img.naturalHeight || img.height);
          const maxSide = Math.max(naturalWidth, naturalHeight);

          const displayScale = Math.min(1, displayMaxDimension / maxSide);
          const displayW = Math.max(1, Math.round(naturalWidth * displayScale));
          const displayH = Math.max(1, Math.round(naturalHeight * displayScale));

          const thumbScale = Math.min(1, thumbnailMaxDimension / maxSide);
          const thumbW = Math.max(1, Math.round(naturalWidth * thumbScale));
          const thumbH = Math.max(1, Math.round(naturalHeight * thumbScale));

          const [displayWebp, thumbnailWebp] = await Promise.all([
            canvasToWebpBlob(img, displayW, displayH, 0.85),
            canvasToWebpBlob(img, thumbW, thumbH, 0.8),
          ]);

          resolve({
            displayWebp,
            thumbnailWebp,
            naturalWidth,
            naturalHeight,
          });
        } catch (err) {
          reject(err);
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
