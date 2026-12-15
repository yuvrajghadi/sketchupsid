import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { Artwork } from '../../types/artwork';
import { formatDimensions, formatINR } from '../../utils/formatCurrency';
import { ArtworkImage } from '../common/ArtworkImage';

interface ArtworkCardProps {
  artwork: Artwork;
  plateNumber?: number;
  priority?: boolean;
  variant?: 'wide' | 'tall' | 'standard';
}

const STATUS_META: Record<Artwork['status'], { label: string; dotClass: string; textClass: string }> = {
  available: {
    label: 'Available',
    dotClass: 'bg-[#B94E35]',
    textClass: 'text-[#B94E35]',
  },
  sold: {
    label: 'Private Collection',
    dotClass: 'bg-[#A7A19A]',
    textClass: 'text-[#A7A19A]',
  },
  print_edition: {
    label: 'Archival Edition',
    dotClass: 'bg-[#244FDC]',
    textClass: 'text-[#244FDC]',
  },
};

export function ArtworkCard({
  artwork,
  plateNumber,
  priority = false,
  variant = 'standard',
}: ArtworkCardProps) {
  const displayPrice =
    artwork.status === 'print_edition' && artwork.printSizes && artwork.printSizes.length > 0
      ? `From ${formatINR(Math.min(...artwork.printSizes.map((s) => s.priceINR)))}`
      : formatINR(artwork.basePriceINR);

  const plateCode =
    typeof plateNumber === 'number' ? String(plateNumber + 1).padStart(2, '0') : '00';
  const statusInfo = STATUS_META[artwork.status];

  const paddingClass =
    variant === 'wide'
      ? 'pt-9 px-6 pb-7 sm:p-10 lg:p-14'
      : variant === 'tall'
        ? 'pt-9 px-5 pb-6 sm:p-8 lg:p-10'
        : 'pt-9 px-6 pb-6 sm:p-8';

  return (
    <article className="group flex flex-col">
      <Link
        to={`/artwork/${artwork.slug}`}
        className={`relative block overflow-hidden bg-[#E8DFD0] transition-colors duration-500 group-hover:bg-[#E1D6C4] ${paddingClass}`}
        aria-label={`View ${artwork.title}`}
      >
        {/* Subtle hand-inked architectural crop marks */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-2.5 left-3 font-mono text-[10px] tracking-[0.2em] text-[#171717]/45"
        >
          + FIG. {plateCode}
        </span>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-3 bottom-2.5 font-mono text-[10px] text-[#171717]/35"
        >
          +
        </span>

        <div className="flex items-center justify-center">
          <ArtworkImage
            artwork={{ ...artwork, imageUrl: artwork.thumbnailUrl || artwork.imageUrl }}
            priority={priority}
            className="w-full max-w-full shadow-[0_22px_48px_rgba(23,23,23,0.16)] transition-transform duration-700 ease-out group-hover:scale-[1.028]"
          />
        </div>

        {/* Expressive Hover Reveal Stamp */}
        <div className="pointer-events-none absolute right-4 bottom-4 flex items-center gap-2 border border-[#171717] bg-[#F4EBDD] px-3.5 py-1.5 font-mono text-[10px] tracking-[0.2em] text-[#171717] uppercase opacity-0 transition-all duration-300 group-hover:opacity-100">
          <span>View Artwork</span>
          <ArrowRight className="h-3 w-3 text-[#B94E35]" />
        </div>
      </Link>

      {/* Exhibition Plate Placard */}
      <div className="mt-4 border-t border-[#171717]/15 pt-3.5">
        <div className="flex items-center justify-between gap-3">
          <p className="font-mono text-[10px] tracking-[0.18em] text-[#A7A19A] uppercase">
            Plate {plateCode} / {artwork.medium} · {artwork.year}
          </p>
          <span
            className={`inline-flex items-center gap-1.5 font-mono text-[10px] tracking-[0.16em] uppercase ${statusInfo.textClass}`}
          >
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${statusInfo.dotClass}`} />
            {statusInfo.label}
          </span>
        </div>

        <div className="mt-1.5 flex items-baseline justify-between gap-4">
          <h3 className="font-serif text-2xl leading-snug text-[#171717] sm:text-[1.7rem]">
            <Link
              to={`/artwork/${artwork.slug}`}
              className="transition-colors duration-300 hover:text-[#244FDC]"
            >
              {artwork.title}
            </Link>
          </h3>

          <span className="shrink-0 font-mono text-xs text-[#171717]">
            {artwork.status === 'sold'
              ? '—'
              : artwork.isProvisional
                ? `Est. ${displayPrice}`
                : displayPrice}
          </span>
        </div>

        <div className="mt-2 flex items-center justify-between gap-2 text-xs">
          <span className="font-mono text-[11px] text-[#171717]/65">
            {formatDimensions(artwork.widthInches, artwork.heightInches)}
            {artwork.isProvisional ? ' · Confirmed on inquiry' : ''}
          </span>
          <Link
            to={`/artwork/${artwork.slug}`}
            className="inline-flex items-center gap-1.5 font-mono text-[10px] tracking-[0.18em] text-[#171717] uppercase underline decoration-[#171717]/30 underline-offset-4 transition-colors hover:text-[#B94E35] hover:decoration-[#B94E35]"
          >
            View Artwork →
          </Link>
        </div>
      </div>
    </article>
  );
}
