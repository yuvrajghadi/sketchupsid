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
      className="relative h-14 w-14 shrink-0 overflow-hidden shadow-[inset_0_1px_3px_rgba(255,255,255,0.28),0_2px_6px_rgba(23,23,23,0.16)]"
      style={{
        background: `linear-gradient(135deg, ${frame.primaryColorHex} 0%, ${frame.secondaryColorHex} 100%)`,
      }}
    >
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
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(135deg, transparent 48.5%, rgba(0,0,0,0.3) 50%, transparent 51.5%)',
        }}
      />
      <div
        className={`absolute right-0 bottom-0 h-6 w-6 bg-[#F4EBDD] ${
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
  const totalOptions = frames.length + 1;
  const selectedIndex =
    selectedFrameId === null
      ? 0
      : frames.findIndex((f) => f.id === selectedFrameId) + 1;
  const displayIndex = selectedIndex >= 0 ? selectedIndex + 1 : 1;

  return (
    <section aria-labelledby="step-frame-heading" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#171717]/15 pb-2">
        <div className="flex items-baseline gap-2.5">
          <h2
            id="step-frame-heading"
            className="font-mono text-[10px] font-medium tracking-[0.22em] text-[#171717] uppercase"
          >
            01 · Moulding Profile
          </h2>
          <span
            aria-label={`Selected option ${displayIndex} of ${totalOptions}`}
            className="font-mono text-[10px] tracking-[0.14em] text-[#244FDC] uppercase"
          >
            {displayIndex} of {totalOptions}
          </span>
        </div>
        <span className="font-mono text-[10px] text-[#A7A19A] uppercase">
          <span className="sm:hidden">Swipe · </span>
          {isStretchedCanvas ? 'Canvas & Gallery' : 'Works on Paper'}
        </span>
      </div>

      <div className="swatch-scroll flex touch-pan-x snap-x snap-mandatory gap-3 overflow-x-auto pb-2.5 sm:grid sm:grid-cols-2 sm:gap-2.5 sm:overflow-visible sm:pb-0">
        {/* No Frame Option */}
        <button
          type="button"
          onClick={() => onSelect(null)}
          aria-pressed={selectedFrameId === null}
          className={`flex min-h-[76px] w-[220px] shrink-0 snap-start items-center gap-3.5 border px-3.5 py-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC] sm:w-auto sm:min-w-0 ${
            selectedFrameId === null
              ? 'border-[#171717] bg-[#F4EBDD] ring-1 ring-[#171717]'
              : 'border-[#171717]/15 bg-[#F4EBDD]/60 hover:border-[#244FDC]'
          }`}
        >
          <div className="flex h-14 w-14 shrink-0 items-center justify-center border border-dashed border-[#171717]/25 bg-[#E8DFD0] text-[#171717]/60">
            <Ban className="h-4 w-4 stroke-[1.5]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-xs font-medium text-[#171717]">
                No Frame (Unframed)
              </span>
              {selectedFrameId === null && <Check className="h-3.5 w-3.5 shrink-0 text-[#B94E35]" />}
            </div>
            <p className="mt-0.5 font-mono text-[10px] text-[#A7A19A] uppercase">Artwork only</p>
            <p className="mt-1 font-mono text-[11px] text-[#171717]">₹0 framing</p>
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
              className={`flex min-h-[76px] w-[236px] shrink-0 snap-start items-center gap-3.5 border px-3.5 py-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC] sm:w-auto sm:min-w-0 ${
                isIncompatibleFloater
                  ? 'cursor-not-allowed border-dashed border-[#171717]/20 bg-[#E8DFD0]/55 opacity-55'
                  : isSelected
                    ? 'border-[#171717] bg-white ring-1 ring-[#171717]'
                    : 'border-[#171717]/15 bg-[#F4EBDD]/60 hover:border-[#244FDC]'
              }`}
            >
              <FrameProfileSwatch frame={frame} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-xs font-medium text-[#171717]">
                    {frame.name}
                  </span>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[#244FDC]" />}
                </div>
                <p className="mt-0.5 truncate font-mono text-[10px] tracking-[0.1em] text-[#A7A19A] uppercase">
                  {frame.sku} · {frame.style}
                </p>
                <div className="mt-1 flex items-center justify-between font-mono text-[11px]">
                  <span className="text-[#171717]/65">{frame.borderWidthInches}&quot; face</span>
                  <span className="text-[#171717]">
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
