import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { Artwork } from '../../types/artwork';
import { formatDimensions, formatINR } from '../../utils/formatCurrency';
import { ArtworkImage } from '../common/ArtworkImage';

interface ArtworkCardProps {
  artwork: Artwork;
  plateNumber?: number;
  priority?: boolean;
}

const STATUS_LABEL: Record<Artwork['status'], string> = {
  available: 'Available',
  sold: 'Sold',
  print_edition: 'Archival Edition',
};

export function ArtworkCard({ artwork, plateNumber, priority = false }: ArtworkCardProps) {
  const displayPrice =
    artwork.status === 'print_edition' && artwork.printSizes && artwork.printSizes.length > 0
      ? `From ${formatINR(Math.min(...artwork.printSizes.map((s) => s.priceINR)))}`
      : formatINR(artwork.basePriceINR);

  const platePrefix =
    typeof plateNumber === 'number' ? String(plateNumber + 1).padStart(2, '0') : null;

  return (
    <article className="group flex flex-col">
      <Link
        to={`/artwork/${artwork.slug}`}
        className="relative block overflow-hidden bg-[#F3EFE7] p-6 transition-colors duration-500 group-hover:bg-[#EDE8DD] sm:p-9"
        aria-label={`View ${artwork.title}`}
      >
        <div className="flex items-center justify-center">
          <ArtworkImage
            artwork={artwork}
            priority={priority}
            className="w-full max-w-full shadow-[0_20px_44px_rgba(24,24,27,0.12)] transition-transform duration-700 ease-out group-hover:scale-[1.025]"
          />
        </div>

        {/* Subtle editorial hover reveal */}
        <div className="pointer-events-none absolute right-5 bottom-4 flex items-center gap-1.5 bg-[#FAF9F6]/92 px-3 py-1.5 text-[10px] tracking-[0.2em] text-[#18181B] uppercase opacity-0 backdrop-blur-sm transition-all duration-300 group-hover:opacity-100">
          <span>View Artwork</span>
          <ArrowRight className="h-3 w-3" />
        </div>
      </Link>

      {/* Museum Placard Metadata */}
      <div className="mt-4 flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
            {platePrefix ? `Plate ${platePrefix} · ` : ''}
            {artwork.medium} · {artwork.year}
          </p>
          <span
            className={`text-[10px] tracking-[0.18em] uppercase ${
              artwork.status === 'available'
                ? 'text-[#8C6D3F]'
                : artwork.status === 'print_edition'
                  ? 'text-[#18181B]'
                  : 'text-[#77716A]'
            }`}
          >
            {STATUS_LABEL[artwork.status]}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-4">
          <h3 className="font-serif text-xl leading-snug text-[#18181B] sm:text-2xl">
            <Link
              to={`/artwork/${artwork.slug}`}
              className="transition-colors duration-300 hover:text-[#8C6D3F]"
            >
              {artwork.title}
            </Link>
          </h3>

          <span className="shrink-0 text-sm text-[#18181B]">
            {artwork.status === 'sold' ? 'Private Collection' : displayPrice}
          </span>
        </div>

        <div className="flex items-center justify-between pt-0.5 text-xs text-[#77716A]">
          <span>{formatDimensions(artwork.widthInches, artwork.heightInches)}</span>
          <Link
            to={`/artwork/${artwork.slug}`}
            className="inline-flex items-center gap-1 text-[11px] tracking-[0.16em] text-[#18181B] uppercase underline decoration-[#E7E3DC] underline-offset-4 transition-colors hover:decoration-[#B08D57]"
          >
            View Artwork
          </Link>
        </div>
      </div>
    </article>
  );
}
