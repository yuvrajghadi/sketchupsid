import type { Artwork } from '../types/artwork';
import type {
  FrameMolding,
  MatboardColorId,
  MatboardWidthInches,
} from '../types/framing';
import { formatDimensions } from '../utils/formatCurrency';
import { getMatboardColor } from '../utils/pricing';
import { ArtworkImage } from '../components/common/ArtworkImage';

interface GalleryRoomProps {
  artwork: Artwork;
  artWidthInches: number;
  artHeightInches: number;
  frame: FrameMolding | null;
  matboardWidth: MatboardWidthInches;
  matboardColor: MatboardColorId;
  outerWidthInches: number;
  outerHeightInches: number;
  className?: string;
}

// Reference architectural interior: 144" (12 ft) wide wall, 84" (7 ft) wide minimalist sofa
const WALL_WIDTH_INCHES = 144;
const SOFA_WIDTH_INCHES = 84;
const FLOATER_GAP_INCHES = 0.25;

export function GalleryRoom({
  artwork,
  artWidthInches,
  artHeightInches,
  frame,
  matboardWidth,
  matboardColor,
  outerWidthInches,
  outerHeightInches,
  className = '',
}: GalleryRoomProps) {
  const isFloater = Boolean(frame?.isFloater);
  const effectiveMat = frame && !isFloater ? matboardWidth : 0;
  const floaterGap = frame && isFloater ? FLOATER_GAP_INCHES : 0;
  const borderW = frame ? frame.borderWidthInches : 0;

  const visualOuterWInches = artWidthInches + 2 * effectiveMat + 2 * floaterGap + 2 * borderW;
  const visualOuterHInches = artHeightInches + 2 * effectiveMat + 2 * floaterGap + 2 * borderW;

  const widthPercentOfWall = Math.min(72, (visualOuterWInches / WALL_WIDTH_INCHES) * 100);
  const frameInsetX = visualOuterWInches > 0 ? (borderW / visualOuterWInches) * 100 : 0;
  const frameInsetY = visualOuterHInches > 0 ? (borderW / visualOuterHInches) * 100 : 0;
  const innerFrameWInches = Math.max(0.1, visualOuterWInches - 2 * borderW);
  const innerFrameHInches = Math.max(0.1, visualOuterHInches - 2 * borderW);
  const matInsetX =
    frame && (effectiveMat > 0 || isFloater)
      ? ((effectiveMat + floaterGap) / innerFrameWInches) * 100
      : 0;
  const matInsetY =
    frame && (effectiveMat > 0 || isFloater)
      ? ((effectiveMat + floaterGap) / innerFrameHInches) * 100
      : 0;

  const matCfg = getMatboardColor(matboardColor);
  const sofaWidthPercent = (SOFA_WIDTH_INCHES / WALL_WIDTH_INCHES) * 100;

  return (
    <div
      className={`relative flex w-full flex-col justify-between overflow-hidden border border-[#E7E3DC] bg-[#EAE5DC] ${
        className || 'h-[220px] sm:h-[320px] lg:h-[540px]'
      }`}
    >
      {/* Subtle overhead museum wall-wash light */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 65% 55% at 50% 25%, rgba(255,253,248,0.85) 0%, rgba(234,229,220,0.45) 60%, rgba(212,204,191,0.55) 100%)',
        }}
      />

      {/* Wall + Framed Painting centered above sofa */}
      <div className="relative z-10 flex flex-1 flex-col items-center justify-end px-4 pt-8 pb-5 sm:pb-7">
        {/* Scaled Framed Artwork */}
        <div
          className="relative mb-5 transition-all duration-300 sm:mb-7"
          style={{
            width: `${widthPercentOfWall}%`,
            aspectRatio: `${visualOuterWInches} / ${visualOuterHInches}`,
            boxShadow: '0 16px 34px rgba(24, 24, 27, 0.22), 0 4px 10px rgba(24, 24, 27, 0.12)',
            backgroundColor: frame ? frame.primaryColorHex : '#FAF9F6',
          }}
        >
          {/* Inner matboard or floater channel */}
          <div
            className="absolute"
            style={{
              left: `${frameInsetX}%`,
              right: `${frameInsetX}%`,
              top: `${frameInsetY}%`,
              bottom: `${frameInsetY}%`,
              backgroundColor: isFloater
                ? '#0D0D10'
                : effectiveMat > 0
                  ? matCfg.hex
                  : 'transparent',
            }}
          >
            <div
              className="absolute flex items-center justify-center overflow-hidden bg-[#ECE7DD]"
              style={{
                left: `${matInsetX}%`,
                right: `${matInsetX}%`,
                top: `${matInsetY}%`,
                bottom: `${matInsetY}%`,
              }}
            >
              <ArtworkImage
                artwork={artwork}
                priority
                className="h-full w-full"
              />
            </div>
          </div>
        </div>

        {/* Minimalist Gallery Sofa (7 ft / 84" real-world scale reference) */}
        <div
          aria-hidden="true"
          className="relative flex flex-col items-center"
          style={{ width: `${sofaWidthPercent}%` }}
        >
          {/* Back cushions */}
          <div className="grid w-[92%] grid-cols-3 gap-1.5 px-2">
            <div className="h-7 rounded-t-sm border border-[#D4CEC3] bg-[#DFD9CE] sm:h-10" />
            <div className="h-7 rounded-t-sm border border-[#D4CEC3] bg-[#DFD9CE] sm:h-10" />
            <div className="h-7 rounded-t-sm border border-[#D4CEC3] bg-[#DFD9CE] sm:h-10" />
          </div>
          {/* Seat deck & armrests */}
          <div className="relative h-7 w-full border border-[#CCC5B8] bg-[#D6CFC3] shadow-sm sm:h-10">
            <div className="absolute -top-2 left-0 h-9 w-[6%] border border-[#CCC5B8] bg-[#CEC6B9] sm:-top-3 sm:h-13" />
            <div className="absolute -top-2 right-0 h-9 w-[6%] border border-[#CCC5B8] bg-[#CEC6B9] sm:-top-3 sm:h-13" />
          </div>
          {/* Walnut plinth legs */}
          <div className="flex w-[92%] justify-between px-3">
            <div className="h-2.5 w-2 bg-[#4A372B]" />
            <div className="h-2.5 w-2 bg-[#4A372B]" />
          </div>
        </div>
      </div>

      {/* Subtle architectural oak floor strip */}
      <div
        aria-hidden="true"
        className="relative z-10 h-6 w-full border-t border-[#D2C9BA] bg-gradient-to-b from-[#D9CFC0] to-[#C8BCA9] sm:h-8"
      />

      {/* Scale legend */}
      <div className="absolute bottom-2 left-2 z-20 max-w-[calc(100%-1rem)] truncate border border-[#E7E3DC] bg-[#FAF9F6]/92 px-2.5 py-1 text-[10px] text-[#77716A] sm:bottom-2.5 sm:left-3 sm:px-3 sm:text-[11px]">
        True Scale · Sofa: 7 ft wide · Framed Outer:{' '}
        <span className="font-medium text-[#18181B]">
          {formatDimensions(outerWidthInches, outerHeightInches)}
        </span>
      </div>
    </div>
  );
}
