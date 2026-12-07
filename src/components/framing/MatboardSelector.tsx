import { Info } from 'lucide-react';
import type { FrameMolding, MatboardColorId, MatboardWidthInches } from '../../types/framing';
import { MATBOARD_COLOR_OPTIONS, MATBOARD_WIDTH_OPTIONS } from '../../utils/pricing';

interface MatboardSelectorProps {
  selectedFrame: FrameMolding | null;
  matboardWidth: MatboardWidthInches;
  matboardColor: MatboardColorId;
  onWidthChange: (width: MatboardWidthInches) => void;
  onColorChange: (color: MatboardColorId) => void;
}

export function MatboardSelector({
  selectedFrame,
  matboardWidth,
  matboardColor,
  onWidthChange,
  onColorChange,
}: MatboardSelectorProps) {
  const isUnframed = selectedFrame === null;
  const isFloater = Boolean(selectedFrame?.isFloater);
  const disabled = isUnframed || isFloater;

  return (
    <section
      aria-labelledby="step-matboard-heading"
      className="space-y-3.5 border-t border-[#171717]/15 pt-5"
    >
      <div className="flex items-baseline justify-between">
        <h2
          id="step-matboard-heading"
          className="font-mono text-[10px] font-medium tracking-[0.22em] text-[#171717] uppercase"
        >
          02 · Acid-Free Matboard
        </h2>
        <span className="font-mono text-[10px] text-[#A7A19A]">₹120 / SQ.FT</span>
      </div>

      {disabled && (
        <div
          role="note"
          className="flex items-start gap-2.5 border-l-2 border-[#E9C943] bg-[#E8DFD0] px-3.5 py-2.5 text-xs leading-relaxed text-[#171717]/80"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#171717]" />
          <span>
            {isFloater
              ? 'Matboard is disabled for Canvas Floater frames—the stretched canvas floats inside a 0.25" shadow reveal.'
              : 'Select a traditional frame moulding above to configure an archival matboard border.'}
          </span>
        </div>
      )}

      <div className={`grid grid-cols-3 gap-2 ${disabled ? 'opacity-45' : ''}`}>
        {MATBOARD_WIDTH_OPTIONS.map((opt) => {
          const active = !disabled && matboardWidth === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              disabled={disabled}
              onClick={() => onWidthChange(opt.value)}
              aria-pressed={active}
              className={`min-h-[44px] border px-3 py-2.5 font-mono text-[11px] uppercase transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC] ${
                disabled
                  ? 'cursor-not-allowed border-[#171717]/15 bg-[#E8DFD0] text-[#77716A]'
                  : active
                    ? 'border-[#171717] bg-[#171717] font-medium text-[#F4EBDD]'
                    : 'border-[#171717]/20 bg-[#F4EBDD]/60 text-[#171717] hover:border-[#244FDC]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {!disabled && matboardWidth > 0 && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <span className="font-mono text-[10px] tracking-[0.18em] text-[#A7A19A] uppercase">
            Board Tone
          </span>
          {MATBOARD_COLOR_OPTIONS.map((color) => {
            const active = matboardColor === color.id;
            return (
              <button
                key={color.id}
                type="button"
                onClick={() => onColorChange(color.id)}
                aria-pressed={active}
                className={`inline-flex min-h-[44px] items-center gap-2 border px-3.5 py-2 text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC] ${
                  active
                    ? 'border-[#171717] bg-white font-medium text-[#171717] ring-1 ring-[#171717]'
                    : 'border-[#171717]/20 bg-[#F4EBDD]/60 text-[#171717]/80 hover:border-[#244FDC]'
                }`}
              >
                <span
                  className="h-3.5 w-3.5 border border-black/25"
                  style={{ backgroundColor: color.hex }}
                />
                {color.label}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
