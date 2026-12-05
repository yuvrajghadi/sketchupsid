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
      className="space-y-4 border-t border-[#18181B]/20 pt-5"
    >
      <div className="flex items-baseline justify-between">
        <h2
          id="quotation-heading"
          className="text-[10px] font-medium tracking-[0.22em] text-[#18181B] uppercase"
        >
          Atelier Quotation
        </h2>
        <span className="text-[11px] text-[#77716A]">
          {isFramed ? 'Outer: ' : 'Size: '}
          {formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)}
        </span>
      </div>

      <dl className="space-y-2.5 text-sm">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-[#77716A]">
            {selectedPrintLabel
              ? `Archival Print (${selectedPrintLabel})`
              : 'Original Artwork Price'}
          </dt>
          <dd className="text-[#18181B]">
            {isSold ? 'Private Collection' : formatINR(breakdown.artworkBasePriceINR)}
          </dd>
        </div>

        {isFramed ? (
          <>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-[#77716A]">
                Optional Frame:{' '}
                <span className="text-[#18181B]">
                  {selectedFrame.name} ({selectedFrame.sku})
                </span>
                {breakdown.billedPerimeterFeet > 0 && (
                  <span className="ml-1 text-xs text-[#77716A]">
                    · {breakdown.billedPerimeterFeet} ft
                  </span>
                )}
              </dt>
              <dd className="text-[#18181B]">{formatINR(breakdown.frameCostINR)}</dd>
            </div>

            {effectiveMat > 0 && (
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-[#77716A]">
                  Optional Matboard ({effectiveMat}&quot; archival)
                </dt>
                <dd className="text-[#18181B]">{formatINR(breakdown.matCostINR)}</dd>
              </div>
            )}

            {breakdown.glazingCostINR > 0 && (
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-[#77716A]">Optional Glazing ({glazingLabel})</dt>
                <dd className="text-[#18181B]">{formatINR(breakdown.glazingCostINR)}</dd>
              </div>
            )}
          </>
        ) : (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-[#77716A]">Framing Option</dt>
            <dd className="text-xs text-[#77716A]">No Frame (Unframed Artwork)</dd>
          </div>
        )}
      </dl>

      <div className="border-t border-[#E7E3DC] pt-4">
        <div className="flex items-baseline justify-between">
          <span className="text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
            {isSold ? 'Estimated Framing Reference' : 'Total Price'}
          </span>
          <span className="font-display text-3xl font-normal text-[#18181B]">
            {formatINR(breakdown.totalPriceINR)}
          </span>
        </div>
        {!isSold && isFramed && (
          <p className="mt-1 text-[11px] text-[#77716A]">
            Artwork {formatINR(breakdown.artworkBasePriceINR)} + Optional Framing{' '}
            {formatINR(breakdown.framingSubtotalINR)}
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={onInquire}
        className="flex w-full items-center justify-center gap-2 bg-[#18181B] px-6 py-4 text-[11px] font-medium tracking-[0.2em] text-[#FAF9F6] uppercase transition-colors hover:bg-[#B08D57]"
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
