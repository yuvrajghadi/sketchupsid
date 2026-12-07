import { MessageCircle, Sparkles } from 'lucide-react';
import type { Artwork } from '../../types/artwork';
import type { FrameMolding, PriceBreakdown } from '../../types/framing';
import { formatDimensions, formatINR } from '../../utils/formatCurrency';

interface QuotationPanelProps {
  artwork: Artwork;
  selectedFrame: FrameMolding | null;
  matboardWidth: number;
  glazingLabel: string;
  selectedPrintLabel?: string;
  breakdown: PriceBreakdown;
  onInquire: () => void;
}

export function QuotationPanel({
  artwork,
  selectedFrame,
  matboardWidth,
  glazingLabel,
  selectedPrintLabel,
  breakdown,
  onInquire,
}: QuotationPanelProps) {
  const isSold = artwork.status === 'sold';
  const isFramed = selectedFrame !== null;
  const effectiveMat = selectedFrame && !selectedFrame.isFloater ? matboardWidth : 0;

  return (
    <section
      aria-labelledby="quotation-heading"
      className="space-y-4 border-t-2 border-[#171717] pt-5"
    >
      <div className="flex items-baseline justify-between">
        <h2
          id="quotation-heading"
          className="font-mono text-[10px] font-medium tracking-[0.22em] text-[#171717] uppercase"
        >
          Atelier Ledger
        </h2>
        <span className="font-mono text-[11px] text-[#171717]/70">
          {isFramed ? 'OUTER: ' : 'SIZE: '}
          {formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)}
        </span>
      </div>

      <dl className="space-y-2.5 text-sm">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-[#171717]/75">
            {isSold
              ? 'Artwork / Commission Quote'
              : selectedPrintLabel
                ? `Archival Print (${selectedPrintLabel})`
                : 'Original Artwork Price'}
          </dt>
          <dd className="font-mono text-xs font-medium text-[#171717]">
            {isSold ? 'Discussed with Artist' : formatINR(breakdown.artworkBasePriceINR)}
          </dd>
        </div>

        {isFramed ? (
          <>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-[#171717]/75">
                Optional Frame:{' '}
                <span className="text-[#171717]">
                  {selectedFrame.name} ({selectedFrame.sku})
                </span>
                {breakdown.billedPerimeterFeet > 0 && (
                  <span className="ml-1 font-mono text-[11px] text-[#A7A19A]">
                    · {breakdown.billedPerimeterFeet} ft
                  </span>
                )}
              </dt>
              <dd className="font-mono text-xs font-medium text-[#171717]">
                {formatINR(breakdown.frameCostINR)}
              </dd>
            </div>

            {effectiveMat > 0 && (
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-[#171717]/75">
                  Optional Matboard ({effectiveMat}&quot; archival)
                </dt>
                <dd className="font-mono text-xs font-medium text-[#171717]">
                  {formatINR(breakdown.matCostINR)}
                </dd>
              </div>
            )}

            {breakdown.glazingCostINR > 0 && (
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-[#171717]/75">Optional Glazing ({glazingLabel})</dt>
                <dd className="font-mono text-xs font-medium text-[#171717]">
                  {formatINR(breakdown.glazingCostINR)}
                </dd>
              </div>
            )}
          </>
        ) : (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-[#171717]/75">Framing Option</dt>
            <dd className="font-mono text-xs text-[#A7A19A]">No Frame (Unframed Artwork)</dd>
          </div>
        )}
      </dl>

      <div className="border-t border-[#171717]/15 pt-4">
        <div className="flex items-baseline justify-between">
          <span className="font-mono text-[10px] tracking-[0.2em] text-[#171717]/70 uppercase">
            {isSold ? 'Estimated Framing Reference' : 'Total Price'}
          </span>
          <span className="font-serif text-3xl font-normal text-[#171717]">
            {formatINR(breakdown.totalPriceINR)}
          </span>
        </div>
        {isSold && isFramed && (
          <p className="mt-1 font-mono text-[11px] text-[#A7A19A]">
            Framing reference only — artwork / commission quote discussed with artist.
          </p>
        )}
        {!isSold && isFramed && (
          <p className="mt-1 font-mono text-[11px] text-[#A7A19A]">
            Artwork {formatINR(breakdown.artworkBasePriceINR)} + Optional Framing{' '}
            {formatINR(breakdown.framingSubtotalINR)}
          </p>
        )}
        <p className="mt-2 font-mono text-[10px] leading-relaxed text-[#77716A]">
          Shipping, protective packaging, and delivery arrangements are confirmed directly during
          inquiry.
        </p>
      </div>

      <button
        type="button"
        onClick={onInquire}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 bg-[#171717] px-6 py-4 font-mono text-[11px] font-medium tracking-[0.2em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#E34832] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC]"
      >
        {isSold ? (
          <>
            <Sparkles className="h-4 w-4" />
            Inquire About Similar Commission or Print
          </>
        ) : (
          <>
            <MessageCircle className="h-4 w-4" />
            Inquire About Artwork
          </>
        )}
      </button>
    </section>
  );
}
