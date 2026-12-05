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
      className="space-y-3.5 border-t border-[#E7E3DC] pt-5"
    >
      <div className="flex items-baseline justify-between">
        <h2
          id="step-glazing-heading"
          className="text-[10px] font-medium tracking-[0.22em] text-[#18181B] uppercase"
        >
          03 · Conservation Glazing
        </h2>
        <span className="text-[11px] text-[#77716A]">UV Shielding</span>
      </div>

      {isStretchedCanvas && (
        <div
          role="note"
          className="flex items-start gap-2.5 border-l-2 border-[#B08D57] bg-[#F3EFE7] px-3.5 py-2.5 text-xs leading-relaxed text-[#77716A]"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B08D57]" />
          <span>
            Stretched oil and acrylic canvases are varnished to breathe and preserve surface
            brushwork—<strong>Open Canvas / No Glass</strong> is typically preferred unless
            protecting against high humidity.
          </span>
        </div>
      )}

      {isUnframed && (
        <p className="text-xs text-[#77716A]">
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
              className={`flex w-full items-start justify-between gap-4 border px-4 py-3 text-left transition-colors ${
                disabled
                  ? 'cursor-not-allowed border-[#E7E3DC] bg-[#F4F0E8]'
                  : active
                    ? 'border-[#18181B] bg-white'
                    : 'border-[#E7E3DC] bg-[#FAF9F6] hover:border-[#B08D57]'
              }`}
            >
              <div>
                <p className="text-xs font-medium text-[#18181B]">{option.label}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[#77716A]">
                  {option.description}
                </p>
              </div>
              <span className="shrink-0 text-xs text-[#18181B]">
                {option.ratePerSqFtINR === 0 ? '₹0' : `${formatINR(option.ratePerSqFtINR)}/sq.ft`}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
