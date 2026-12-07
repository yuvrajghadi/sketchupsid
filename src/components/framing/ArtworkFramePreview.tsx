import { useEffect, useRef, useState } from 'react';
import type { Artwork } from '../../types/artwork';
import type {
  FrameMolding,
  GlazingOptionId,
  MatboardColorId,
  MatboardWidthInches,
} from '../../types/framing';
import { getMatboardColor } from '../../utils/pricing';

interface ArtworkFramePreviewProps {
  artwork: Artwork;
  artWidthInches: number;
  artHeightInches: number;
  frame: FrameMolding | null;
  matboardWidth: MatboardWidthInches;
  matboardColor: MatboardColorId;
  glazingId: GlazingOptionId;
  className?: string;
}

const FLOATER_GAP_INCHES = 0.25;

function adjustHex(hex: string, amount: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const num = parseInt(clean, 16);
  const r = Math.min(255, Math.max(0, ((num >> 16) & 255) + amount));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 255) + amount));
  const b = Math.min(255, Math.max(0, (num & 255) + amount));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function drawFrameRail(
  ctx: CanvasRenderingContext2D,
  pts: [number, number][],
  side: 'top' | 'right' | 'bottom' | 'left',
  frame: FrameMolding,
  borderPx: number
): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
  ctx.clip();

  // Base directional shading across the rail profile
  const isTopOrLeft = side === 'top' || side === 'left';
  const baseLight = isTopOrLeft ? 10 : -14;
  const x0 = Math.min(...pts.map((p) => p[0]));
  const y0 = Math.min(...pts.map((p) => p[1]));
  const x1 = Math.max(...pts.map((p) => p[0]));
  const y1 = Math.max(...pts.map((p) => p[1]));

  let grad: CanvasGradient;
  if (side === 'top') {
    grad = ctx.createLinearGradient(0, y0, 0, y1);
  } else if (side === 'bottom') {
    grad = ctx.createLinearGradient(0, y1, 0, y0);
  } else if (side === 'left') {
    grad = ctx.createLinearGradient(x0, 0, x1, 0);
  } else {
    grad = ctx.createLinearGradient(x1, 0, x0, 0);
  }

  if (frame.grainPattern === 'metallic-gold' || frame.grainPattern === 'ornate-carved') {
    grad.addColorStop(0, adjustHex(frame.secondaryColorHex, baseLight - 10));
    grad.addColorStop(0.22, adjustHex(frame.primaryColorHex, baseLight + 24));
    grad.addColorStop(0.5, adjustHex(frame.primaryColorHex, baseLight));
    grad.addColorStop(0.78, adjustHex(frame.primaryColorHex, baseLight + 18));
    grad.addColorStop(1, adjustHex(frame.secondaryColorHex, baseLight - 16));
  } else {
    grad.addColorStop(0, adjustHex(frame.secondaryColorHex, baseLight));
    grad.addColorStop(0.2, adjustHex(frame.primaryColorHex, baseLight + 10));
    grad.addColorStop(0.85, adjustHex(frame.primaryColorHex, baseLight - 4));
    grad.addColorStop(1, adjustHex(frame.secondaryColorHex, baseLight - 14));
  }

  ctx.fillStyle = grad;
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);

  // Grain / Texture lines aligned with rail direction
  const isHorizontal = side === 'top' || side === 'bottom';
  if (
    frame.grainPattern === 'wood-oak' ||
    frame.grainPattern === 'wood-walnut' ||
    frame.grainPattern === 'floater-timber'
  ) {
    ctx.strokeStyle = adjustHex(frame.secondaryColorHex, -18);
    ctx.globalAlpha = frame.grainPattern === 'wood-oak' ? 0.28 : 0.36;
    ctx.lineWidth = Math.max(0.75, borderPx * 0.04);
    const lines = Math.max(4, Math.floor(borderPx / 3));
    for (let i = 1; i < lines; i++) {
      const t = i / lines;
      ctx.beginPath();
      if (isHorizontal) {
        const ly = y0 + (y1 - y0) * t;
        ctx.moveTo(x0, ly);
        ctx.bezierCurveTo(
          x0 + (x1 - x0) * 0.33,
          ly + (i % 2 === 0 ? 1.5 : -1.5),
          x0 + (x1 - x0) * 0.66,
          ly + (i % 2 === 0 ? -1.2 : 1.2),
          x1,
          ly
        );
      } else {
        const lx = x0 + (x1 - x0) * t;
        ctx.moveTo(lx, y0);
        ctx.bezierCurveTo(
          lx + (i % 2 === 0 ? 1.5 : -1.5),
          y0 + (y1 - y0) * 0.33,
          lx + (i % 2 === 0 ? -1.2 : 1.2),
          y0 + (y1 - y0) * 0.66,
          lx,
          y1
        );
      }
      ctx.stroke();
    }
  } else if (frame.grainPattern === 'metallic-gold') {
    ctx.strokeStyle = '#FFF4D2';
    ctx.globalAlpha = 0.16;
    ctx.lineWidth = 1;
    const steps = 6;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      ctx.beginPath();
      if (isHorizontal) {
        const ly = y0 + (y1 - y0) * t;
        ctx.moveTo(x0, ly);
        ctx.lineTo(x1, ly);
      } else {
        const lx = x0 + (x1 - x0) * t;
        ctx.moveTo(lx, y0);
        ctx.lineTo(lx, y1);
      }
      ctx.stroke();
    }
  } else if (frame.grainPattern === 'ornate-carved') {
    // Inner & outer carved bead ridges
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = adjustHex(frame.primaryColorHex, 36);
    ctx.lineWidth = Math.max(1, borderPx * 0.08);
    const inset1 = borderPx * 0.24;
    const inset2 = borderPx * 0.72;
    for (const inset of [inset1, inset2]) {
      ctx.beginPath();
      if (side === 'top') {
        ctx.moveTo(x0, y0 + inset);
        ctx.lineTo(x1, y0 + inset);
      } else if (side === 'bottom') {
        ctx.moveTo(x0, y1 - inset);
        ctx.lineTo(x1, y1 - inset);
      } else if (side === 'left') {
        ctx.moveTo(x0 + inset, y0);
        ctx.lineTo(x0 + inset, y1);
      } else {
        ctx.moveTo(x1 - inset, y0);
        ctx.lineTo(x1 - inset, y1);
      }
      ctx.stroke();
    }

    // Subtle fluted scallop dots along the center bead
    ctx.fillStyle = adjustHex(frame.secondaryColorHex, -25);
    ctx.globalAlpha = 0.35;
    const spacing = Math.max(6, borderPx * 0.32);
    const len = isHorizontal ? x1 - x0 : y1 - y0;
    const count = Math.floor(len / spacing);
    const r = Math.max(1, borderPx * 0.07);
    for (let i = 1; i < count; i++) {
      const pos = (isHorizontal ? x0 : y0) + i * spacing;
      ctx.beginPath();
      if (isHorizontal) {
        ctx.arc(pos, (y0 + y1) / 2, r, 0, Math.PI * 2);
      } else {
        ctx.arc((x0 + x1) / 2, pos, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }

  ctx.restore();
}

export function ArtworkFramePreview({
  artwork,
  artWidthInches,
  artHeightInches,
  frame,
  matboardWidth,
  matboardColor,
  glazingId,
  className = '',
}: ArtworkFramePreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);
  const [imageStatus, setImageStatus] = useState<'loading' | 'loaded' | 'error'>(
    artwork.imageUrl ? 'loading' : 'error'
  );
  const [containerSize, setContainerSize] = useState({ width: 640, height: 520 });

  // Load image safely without forcing CORS headers (2D Canvas drawImage doesn't need CORS)
  useEffect(() => {
    let active = true;
    setLoadedImage(null);

    if (!artwork.imageUrl) {
      setImageStatus('error');
      return () => {
        active = false;
      };
    }

    setImageStatus('loading');
    const img = new Image();
    img.onload = () => {
      if (active) {
        setLoadedImage(img);
        setImageStatus('loaded');
      }
    };
    img.onerror = () => {
      if (active) {
        setLoadedImage(null);
        setImageStatus('error');
      }
    };
    img.src = artwork.imageUrl;

    return () => {
      active = false;
    };
  }, [artwork.imageUrl]);

  // Track responsive container width
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize({ width: rect.width, height: rect.height });
      }
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Draw framed artwork on HTML5 Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(240, Math.floor(containerSize.width));
    const height = Math.max(240, Math.floor(containerSize.height));

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Subtle gallery wall backdrop
    const bgGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.35,
      width * 0.08,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78
    );
    bgGrad.addColorStop(0, '#F8F6F0');
    bgGrad.addColorStop(1, '#ECE7DD');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const isFloater = Boolean(frame?.isFloater);
    const effectiveMat = frame && !isFloater ? matboardWidth : 0;
    const floaterGap = frame && isFloater ? FLOATER_GAP_INCHES : 0;
    const frameBorder = frame ? frame.borderWidthInches : 0;

    const totalPhysW = artWidthInches + 2 * effectiveMat + 2 * floaterGap + 2 * frameBorder;
    const totalPhysH = artHeightInches + 2 * effectiveMat + 2 * floaterGap + 2 * frameBorder;

    const stagePadding = Math.min(width, height) * 0.09;
    const availW = Math.max(80, width - stagePadding * 2);
    const availH = Math.max(80, height - stagePadding * 2);
    const pxPerInch = Math.min(availW / totalPhysW, availH / totalPhysH);

    const outerW = totalPhysW * pxPerInch;
    const outerH = totalPhysH * pxPerInch;
    const outerX = (width - outerW) / 2;
    const outerY = (height - outerH) / 2;

    const borderPx = frameBorder * pxPerInch;
    const gapPx = floaterGap * pxPerInch;
    const matPx = effectiveMat * pxPerInch;

    const artW = artWidthInches * pxPerInch;
    const artH = artHeightInches * pxPerInch;
    const artX = outerX + borderPx + gapPx + matPx;
    const artY = outerY + borderPx + gapPx + matPx;

    // Outer gallery wall drop shadow
    ctx.save();
    ctx.shadowColor = 'rgba(24, 24, 27, 0.24)';
    ctx.shadowBlur = Math.max(14, pxPerInch * 1.1);
    ctx.shadowOffsetX = Math.max(3, pxPerInch * 0.18);
    ctx.shadowOffsetY = Math.max(8, pxPerInch * 0.45);
    ctx.fillStyle = frame ? frame.secondaryColorHex : '#D8D2C7';
    ctx.fillRect(outerX, outerY, outerW, outerH);
    ctx.restore();

    if (frame) {
      // Draw 4 mitered trapezoidal frame rails
      const ix0 = outerX + borderPx;
      const iy0 = outerY + borderPx;
      const ix1 = outerX + outerW - borderPx;
      const iy1 = outerY + outerH - borderPx;
      const ox0 = outerX;
      const oy0 = outerY;
      const ox1 = outerX + outerW;
      const oy1 = outerY + outerH;

      drawFrameRail(
        ctx,
        [
          [ox0, oy0],
          [ox1, oy0],
          [ix1, iy0],
          [ix0, iy0],
        ],
        'top',
        frame,
        borderPx
      );
      drawFrameRail(
        ctx,
        [
          [ox1, oy0],
          [ox1, oy1],
          [ix1, iy1],
          [ix1, iy0],
        ],
        'right',
        frame,
        borderPx
      );
      drawFrameRail(
        ctx,
        [
          [ix0, iy1],
          [ix1, iy1],
          [ox1, oy1],
          [ox0, oy1],
        ],
        'bottom',
        frame,
        borderPx
      );
      drawFrameRail(
        ctx,
        [
          [ox0, oy0],
          [ix0, iy0],
          [ix0, iy1],
          [ox0, oy1],
        ],
        'left',
        frame,
        borderPx
      );

      // Subtle 45-degree miter corner hairlines
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.26)';
      ctx.lineWidth = 1;
      for (const [ax, ay, bx, by] of [
        [ox0, oy0, ix0, iy0],
        [ox1, oy0, ix1, iy0],
        [ox1, oy1, ix1, iy1],
        [ox0, oy1, ix0, iy1],
      ]) {
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      // Outer crisp rim highlight
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.strokeRect(ox0 + 0.5, oy0 + 0.5, outerW - 1, outerH - 1);
      // Inner rabbet shadow
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.strokeRect(ix0 + 0.5, iy0 + 0.5, ix1 - ix0 - 1, iy1 - iy0 - 1);
      ctx.restore();

      if (isFloater) {
        // Recessed 0.25-inch dark floater shadow channel
        ctx.fillStyle = '#0D0D10';
        ctx.fillRect(ix0, iy0, ix1 - ix0, iy1 - iy0);

        // Subtle inner rim catchlight on canvas edge
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.65)';
        ctx.shadowBlur = Math.max(4, gapPx * 1.4);
        ctx.fillStyle = '#EAE6DD';
        ctx.fillRect(artX, artY, artW, artH);
        ctx.restore();
      } else if (effectiveMat > 0) {
        const matCfg = getMatboardColor(matboardColor);
        ctx.fillStyle = matCfg.hex;
        ctx.fillRect(ix0, iy0, ix1 - ix0, iy1 - iy0);

        // Inner frame lip shadow cast onto matboard
        ctx.save();
        ctx.strokeStyle = 'rgba(24, 24, 27, 0.18)';
        ctx.lineWidth = Math.max(2, pxPerInch * 0.08);
        ctx.strokeRect(ix0 + 1, iy0 + 1, ix1 - ix0 - 2, iy1 - iy0 - 2);
        ctx.restore();

        // 45-degree archival matboard bevel cut around the artwork window
        const bevelPx = Math.max(2, Math.min(5, pxPerInch * 0.1));
        ctx.fillStyle = matCfg.bevelHex;
        ctx.fillRect(artX - bevelPx, artY - bevelPx, artW + bevelPx * 2, artH + bevelPx * 2);

        // Crisp inner white core line
        ctx.strokeStyle = '#FDFBF7';
        ctx.lineWidth = Math.max(1, bevelPx * 0.45);
        ctx.strokeRect(artX - 0.5, artY - 0.5, artW + 1, artH + 1);
      } else {
        // Fill neutral archival backing inside non-matted frame opening
        ctx.fillStyle = '#F2EEE6';
        ctx.fillRect(ix0, iy0, ix1 - ix0, iy1 - iy0);
      }
    }

    // Draw the artwork strictly preserving its physical aspect ratio without cropping/stretching
    ctx.save();
    ctx.beginPath();
    ctx.rect(artX, artY, artW, artH);
    ctx.clip();

    if (loadedImage) {
      // Fit proportionally without stretching or cropping
      const imgAspect = loadedImage.naturalWidth / Math.max(1, loadedImage.naturalHeight);
      const boxAspect = artW / Math.max(1, artH);
      let drawW = artW;
      let drawH = artH;
      let drawX = artX;
      let drawY = artY;

      if (Math.abs(imgAspect - boxAspect) > 0.02) {
        // Fill neutral archival backing first if source photo aspect differs slightly
        ctx.fillStyle = '#EAE5DC';
        ctx.fillRect(artX, artY, artW, artH);
        if (imgAspect > boxAspect) {
          drawW = artW;
          drawH = artW / imgAspect;
          drawY = artY + (artH - drawH) / 2;
        } else {
          drawH = artH;
          drawW = artH * imgAspect;
          drawX = artX + (artW - drawW) / 2;
        }
      }
      ctx.drawImage(loadedImage, drawX, drawY, drawW, drawH);
    } else {
      // Neutral archival backing while loading or if source artwork failed to load
      ctx.fillStyle = '#EAE5DC';
      ctx.fillRect(artX, artY, artW, artH);
      ctx.strokeStyle = 'rgba(23, 23, 23, 0.14)';
      ctx.lineWidth = 1;
      ctx.strokeRect(artX + 0.5, artY + 0.5, Math.max(0, artW - 1), Math.max(0, artH - 1));
    }

    // Subtle edge shadow under mat or unframed canvas edge
    if (!frame && artwork.isStretchedCanvas) {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(artX + 0.75, artY + 0.75, artW - 1.5, artH - 1.5);
    }

    // Subtle optical glazing reflection when glazing is selected
    if (frame && glazingId !== 'none') {
      const reflGrad = ctx.createLinearGradient(
        outerX + borderPx,
        outerY + borderPx,
        outerX + outerW - borderPx,
        outerY + outerH - borderPx
      );
      const peakAlpha = glazingId === 'clear-acrylic' ? 0.11 : 0.035;
      reflGrad.addColorStop(0, `rgba(255,255,255,${peakAlpha})`);
      reflGrad.addColorStop(0.35, `rgba(255,255,255,${peakAlpha * 0.25})`);
      reflGrad.addColorStop(0.55, 'rgba(255,255,255,0)');
      reflGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = reflGrad;
      ctx.fillRect(
        outerX + borderPx,
        outerY + borderPx,
        outerW - borderPx * 2,
        outerH - borderPx * 2
      );
    }

    ctx.restore();
  }, [
    artwork,
    artWidthInches,
    artHeightInches,
    frame,
    matboardWidth,
    matboardColor,
    glazingId,
    loadedImage,
    containerSize,
  ]);

  return (
    <div
      ref={containerRef}
      className={`relative w-full min-w-0 max-w-full overflow-hidden border border-[#E7E3DC] bg-[#F2EEE6] ${
        className || 'h-[220px] sm:h-[320px] lg:h-[540px]'
      }`}
    >
      <canvas
        ref={canvasRef}
        aria-label={`Custom framing preview of ${artwork.title}`}
        className="block h-full w-full"
      />
      {imageStatus !== 'loaded' && (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 flex items-center justify-center p-4"
        >
          <span className="border border-[#171717]/15 bg-[#FAF9F6]/92 px-3 py-1.5 font-mono text-[10px] tracking-[0.16em] text-[#77716A] uppercase">
            {imageStatus === 'error' ? 'Artwork preview unavailable' : 'Loading artwork preview...'}
          </span>
        </div>
      )}
    </div>
  );
}
