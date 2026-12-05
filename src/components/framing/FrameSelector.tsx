import { Check, Ban } from 'lucide-react';
import type { FrameMolding } from '../../types/framing';
import { formatINR } from '../../utils/formatCurrency';

interface FrameSelectorProps {
  frames: FrameMolding[];
  selectedFrameId: string | null;
  isStretchedCanvas: boolean;
  onSelect: (frameId: string | null) => void;
}

function FrameProfileSwatch({ frame }: { frame: FrameMolding }) {
  const isWood =
    frame.grainPattern === 'wood-oak' ||
    frame.grainPattern === 'wood-walnut' ||
    frame.grainPattern === 'floater-timber';
  const isGold =
    frame.grainPattern === 'metallic-gold' || frame.grainPattern === 'ornate-carved';

  return (
    <div
      className="relative h-14 w-14 shrink-0 overflow-hidden shadow-[inset_0_1px_3px_rgba(255,255,255,0.28),0_2px_6px_rgba(24,24,27,0.12)]"
      style={{
        background: `linear-gradient(135deg, ${frame.primaryColorHex} 0%, ${frame.secondaryColorHex} 100%)`,
      }}
    >
      {/* Realistic grain / carved texture hint */}
      {isWood && (
        <div
          className="absolute inset-0 opacity-25"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, transparent, transparent 3px, rgba(0,0,0,0.28) 4px)',
          }}
        />
      )}
      {isGold && (
        <div
          className="absolute inset-0 opacity-45"
          style={{
            backgroundImage:
              'linear-gradient(45deg, transparent 36%, rgba(255,248,220,0.6) 50%, transparent 64%)',
          }}
        />
      )}
      {/* 45-degree miter corner joint & inner rabbet cutout */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(135deg, transparent 48.5%, rgba(0,0,0,0.3) 50%, transparent 51.5%)',
        }}
      />
      <div
        className={`absolute right-0 bottom-0 h-6 w-6 bg-[#FAF9F6] ${
          frame.isFloater
            ? 'border-t-[3px] border-l-[3px] border-[#0D0D10]'
            : 'border-t border-l border-black/25'
        }`}
      />
    </div>
  );
}

export function FrameSelector({
  frames,
  selectedFrameId,
  isStretchedCanvas,
  onSelect,
}: FrameSelectorProps) {
  return (
    <section aria-labelledby="step-frame-heading" className="space-y-4">
      <div className="flex items-baseline justify-between border-b border-[#E7E3DC] pb-2">
        <h2
          id="step-frame-heading"
          className="text-[10px] font-medium tracking-[0.22em] text-[#18181B] uppercase"
        >
          01 · Moulding Profile
        </h2>
        <span className="text-[11px] text-[#77716A]">
          {isStretchedCanvas ? 'Canvas & gallery mouldings' : 'Works-on-paper mouldings'}
        </span>
      </div>

      <div className="swatch-scroll flex gap-3 overflow-x-auto pb-2 sm:grid sm:grid-cols-2 sm:gap-2.5 sm:overflow-visible sm:pb-0">
        {/* No Frame Option */}
        <button
          type="button"
          onClick={() => onSelect(null)}
          aria-pressed={selectedFrameId === null}
          className={`flex min-w-[215px] shrink-0 items-center gap-3.5 border px-3.5 py-3 text-left transition-all sm:min-w-0 ${
            selectedFrameId === null
              ? 'border-[#18181B] bg-white'
              : 'border-[#E7E3DC] bg-[#FAF9F6] hover:border-[#B08D57]'
          }`}
        >
          <div className="flex h-14 w-14 shrink-0 items-center justify-center border border-dashed border-[#D5CEC2] bg-[#F3EFE7] text-[#77716A]">
            <Ban className="h-4 w-4 stroke-[1.5]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-xs font-medium text-[#18181B]">
                No Frame (Unframed)
              </span>
              {selectedFrameId === null && <Check className="h-3.5 w-3.5 shrink-0 text-[#B08D57]" />}
            </div>
            <p className="mt-0.5 text-[11px] text-[#77716A]">Artwork only</p>
            <p className="mt-1 text-[11px] text-[#18181B]">₹0 framing</p>
          </div>
        </button>

        {frames.map((frame) => {
          const isSelected = selectedFrameId === frame.id;
          const isIncompatibleFloater = frame.isFloater && !isStretchedCanvas;

          return (
            <button
              key={frame.id}
              type="button"
              disabled={isIncompatibleFloater}
              onClick={() => onSelect(frame.id)}
              aria-pressed={isSelected}
              title={
                isIncompatibleFloater
                  ? 'Canvas floater frames require a stretched canvas artwork'
                  : frame.description
              }
              className={`flex min-w-[235px] shrink-0 items-center gap-3.5 border px-3.5 py-3 text-left transition-all sm:min-w-0 ${
                isIncompatibleFloater
                  ? 'cursor-not-allowed border-[#E7E3DC] bg-[#F4F0E8] opacity-50'
                  : isSelected
                    ? 'border-[#18181B] bg-white'
                    : 'border-[#E7E3DC] bg-[#FAF9F6] hover:border-[#B08D57]'
              }`}
            >
              <FrameProfileSwatch frame={frame} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-xs font-medium text-[#18181B]">
                    {frame.name}
                  </span>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[#B08D57]" />}
                </div>
                <p className="mt-0.5 truncate text-[10px] tracking-[0.12em] text-[#77716A] uppercase">
                  {frame.sku} · {frame.style}
                </p>
                <div className="mt-1 flex items-center justify-between text-[11px]">
                  <span className="text-[#77716A]">{frame.borderWidthInches}&quot; face</span>
                  <span className="text-[#18181B]">
                    {isIncompatibleFloater
                      ? 'Canvas only'
                      : `${formatINR(frame.pricePerRunningFootINR)}/ft`}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
