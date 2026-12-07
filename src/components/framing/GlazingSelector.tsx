import { Info } from 'lucide-react';
import type { FrameMolding, GlazingOptionId } from '../../types/framing';
import { GLAZING_OPTIONS } from '../../utils/pricing';
import { formatINR } from '../../utils/formatCurrency';

interface GlazingSelectorProps {
  selectedFrame: FrameMolding | null;
  isStretchedCanvas: boolean;
  glazingId: GlazingOptionId;
  onSelect: (id: GlazingOptionId) => void;
}

export function GlazingSelector({
  selectedFrame,
  isStretchedCanvas,
  glazingId,
  onSelect,
}: GlazingSelectorProps) {
  const isUnframed = selectedFrame === null;

  return (
    <section
      aria-labelledby="step-glazing-heading"
      className="space-y-3.5 border-t border-[#171717]/15 pt-5"
    >
      <div className="flex items-baseline justify-between">
        <h2
          id="step-glazing-heading"
          className="font-mono text-[10px] font-medium tracking-[0.22em] text-[#171717] uppercase"
        >
          03 · Conservation Glazing
        </h2>
        <span className="font-mono text-[10px] text-[#A7A19A]">UV SHIELDING</span>
      </div>

      {isStretchedCanvas && (
        <div
          role="note"
          className="flex items-start gap-2.5 border-l-2 border-[#244FDC] bg-[#E8DFD0] px-3.5 py-2.5 text-xs leading-relaxed text-[#171717]/80"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#244FDC]" />
          <span>
            Stretched canvases are typically displayed unglazed (<strong>Open Canvas / No Glass</strong>)
            to preserve surface texture and minimize glare.
          </span>
        </div>
      )}

      {isUnframed && (
        <p className="text-xs text-[#171717]/65">
          Select a frame moulding to add optical acrylic or anti-reflective museum glass.
        </p>
      )}

      <div className={`space-y-2 ${isUnframed ? 'opacity-45' : ''}`}>
        {GLAZING_OPTIONS.map((option) => {
          const active = !isUnframed ? glazingId === option.id : option.id === 'none';
          const disabled = isUnframed && option.id !== 'none';

          return (
            <button
              key={option.id}
              type="button"
              disabled={disabled}
              onClick={() => onSelect(option.id)}
              aria-pressed={active}
              aria-label={`${option.label}, ${option.ratePerSqFtINR === 0 ? 'no additional charge' : `${formatINR(option.ratePerSqFtINR)} per square foot`}`}
              className={`flex min-h-[56px] w-full items-start justify-between gap-4 border px-4 py-3.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC] ${
                disabled
                  ? 'cursor-not-allowed border-[#171717]/15 bg-[#E8DFD0]'
                  : active
                    ? 'border-[#171717] bg-white ring-1 ring-[#171717]'
                    : 'border-[#171717]/15 bg-[#F4EBDD]/60 hover:border-[#244FDC]'
              }`}
            >
              <div>
                <p className="text-xs font-medium text-[#171717]">{option.label}</p>
                <p className="mt-1 text-xs leading-relaxed text-[#171717]/75">
                  {option.description}
                </p>
              </div>
              <span className="shrink-0 font-mono text-xs font-medium text-[#171717]">
                {option.ratePerSqFtINR === 0 ? '₹0' : `${formatINR(option.ratePerSqFtINR)}/sq.ft`}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
