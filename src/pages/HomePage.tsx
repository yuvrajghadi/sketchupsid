import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { artworkService } from '../services/artworkService';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { ArtworkImage } from '../components/common/ArtworkImage';
import { ArtworkCard } from '../components/gallery/ArtworkCard';
import {
  ArtworkFilters,
  type AvailabilityFilter,
  type MediumFilter,
} from '../components/gallery/ArtworkFilters';
import { formatDimensions, formatINR } from '../utils/formatCurrency';

function getEditorialPlacement(index: number): string {
  const mod = index % 4;
  if (mod === 0) return 'md:col-span-7';
  if (mod === 1) return 'md:col-span-5 md:mt-16';
  if (mod === 2) return 'md:col-span-5 md:mt-6';
  return 'md:col-span-7 md:mt-20';
}

export function HomePage() {
  const { settings } = useArtistSettings();
  const [selectedMedium, setSelectedMedium] = useState<MediumFilter>('All');
  const [selectedAvailability, setSelectedAvailability] = useState<AvailabilityFilter>('All');

  const allArtworks = useMemo(() => artworkService.list(), []);
  const heroArtwork = useMemo(
    () =>
      allArtworks.find((a) => a.featured && a.status === 'available') ??
      allArtworks[0] ??
      null,
    [allArtworks]
  );

  const filteredArtworks = useMemo(
    () =>
      artworkService.list({
        medium: selectedMedium,
        status: selectedAvailability,
      }),
    [selectedMedium, selectedAvailability]
  );

  useDocumentMeta({
    title: `${settings.artistName} — Contemporary Fine Art & Exhibition Archive`,
    description: settings.tagline,
    canonicalPath: '/',
    ogImage: heroArtwork?.imageUrl,
  });

  return (
    <div className="gallery-fade-in">
      {/* Asymmetric Museum Exhibition Hero */}
      <section className="mx-auto max-w-[1380px] px-5 pt-10 pb-16 sm:px-8 sm:pt-14 sm:pb-24 lg:px-12 lg:pt-16 lg:pb-28">
        <div className="grid gap-12 lg:grid-cols-12 lg:items-end lg:gap-14">
          {/* Left Column: Curatorial Statement & Exhibition Metadata */}
          <div className="flex flex-col justify-between lg:col-span-4 lg:pb-4">
            <div>
              <p className="text-[10px] tracking-[0.26em] text-[#B08D57] uppercase">
                {settings.artistName} · Online Exhibition
              </p>

              <h1 className="font-display mt-5 text-4xl leading-[1.06] font-light tracking-[-0.015em] text-[#18181B] sm:text-5xl lg:text-[3.45rem]">
                {settings.heroHeadline}
              </h1>

              <p className="mt-6 max-w-sm text-sm leading-[1.75] text-[#77716A]">
                Original paintings on linen, watercolor studies on cotton rag, and signed archival
                editions—presented directly from the artist&apos;s atelier.
              </p>

              <div className="mt-9 flex items-center gap-8">
                <a
                  href="#collection"
                  className="group inline-flex items-center gap-2.5 border-b border-[#18181B] pb-1.5 text-[11px] tracking-[0.22em] text-[#18181B] uppercase transition-colors hover:border-[#B08D57] hover:text-[#8C6D3F]"
                >
                  Explore Collection
                  <ArrowDown className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-y-0.5" />
                </a>
                <a
                  href="#about-artist"
                  className="text-[11px] tracking-[0.22em] text-[#77716A] uppercase transition-colors hover:text-[#18181B]"
                >
                  The Artist
                </a>
              </div>
            </div>

            {heroArtwork && (
              <div className="mt-12 border-t border-[#E7E3DC] pt-5 lg:mt-20">
                <p className="text-[10px] tracking-[0.22em] text-[#77716A] uppercase">
                  Exhibition Catalogue · {allArtworks.length} Works
                </p>
                <p className="mt-2 font-serif text-base text-[#18181B]">
                  <Link
                    to={`/artwork/${heroArtwork.slug}`}
                    className="transition-colors hover:text-[#8C6D3F]"
                  >
                    {heroArtwork.title}
                  </Link>
                </p>
                <p className="mt-1 text-xs text-[#77716A]">
                  {heroArtwork.medium} ·{' '}
                  {formatDimensions(heroArtwork.widthInches, heroArtwork.heightInches)} ·{' '}
                  {formatINR(heroArtwork.basePriceINR)}
                </p>
              </div>
            )}
          </div>

          {/* Right Column: Monumental Featured Painting */}
          <div className="lg:col-span-8">
            {heroArtwork && (
              <Link
                to={`/artwork/${heroArtwork.slug}`}
                className="group block"
                aria-label={`Inspect featured painting ${heroArtwork.title}`}
              >
                <div className="relative overflow-hidden bg-[#F2EDE4] p-6 transition-colors duration-700 group-hover:bg-[#ECE6DB] sm:p-12 lg:p-14">
                  <div className="flex items-center justify-center">
                    <ArtworkImage
                      artwork={heroArtwork}
                      priority
                      className="max-h-[540px] w-auto max-w-full shadow-[0_26px_60px_rgba(24,24,27,0.16)] transition-transform duration-700 ease-out group-hover:scale-[1.018]"
                    />
                  </div>
                </div>
                <div className="mt-3.5 flex flex-wrap items-baseline justify-between gap-2 text-xs text-[#77716A]">
                  <span>
                    Featured Plate — <em className="font-serif text-sm text-[#18181B]">{heroArtwork.title}</em>,{' '}
                    {heroArtwork.year}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] tracking-[0.18em] text-[#18181B] uppercase">
                    Enter Viewing Room
                    <ArrowRight className="h-3 w-3 transition-transform duration-300 group-hover:translate-x-0.5" />
                  </span>
                </div>
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Editorial Collection */}
      <section
        id="collection"
        className="mx-auto max-w-[1380px] border-t border-[#E7E3DC] px-5 py-16 sm:px-8 sm:py-24 lg:px-12"
      >
        <div className="mb-10 flex flex-col justify-between gap-5 md:flex-row md:items-end">
          <div>
            <p className="text-[10px] tracking-[0.26em] text-[#B08D57] uppercase">
              Selected Works
            </p>
            <h2 className="font-display mt-2 text-3xl font-light tracking-[-0.01em] text-[#18181B] sm:text-5xl">
              Exhibition Archive
            </h2>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-[#77716A]">
            Each painting is presented at its true physical proportions. Open any work for
            curatorial notes, provenance, direct inquiry, or optional conservation framing.
          </p>
        </div>

        <ArtworkFilters
          selectedMedium={selectedMedium}
          selectedAvailability={selectedAvailability}
          onMediumChange={setSelectedMedium}
          onAvailabilityChange={setSelectedAvailability}
          totalCount={filteredArtworks.length}
        />

        {filteredArtworks.length === 0 ? (
          <div className="py-20 text-center">
            <p className="font-display text-2xl font-light text-[#18181B]">
              No works match the current selection.
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedMedium('All');
                setSelectedAvailability('All');
              }}
              className="mt-5 border-b border-[#18181B] pb-1 text-[11px] tracking-[0.2em] uppercase transition-colors hover:border-[#B08D57] hover:text-[#8C6D3F]"
            >
              Show All Works
            </button>
          </div>
        ) : (
          <div className="mt-14 space-y-16 md:grid md:grid-cols-12 md:items-start md:gap-x-12 md:gap-y-16 md:space-y-0">
            {filteredArtworks.map((artwork, index) => (
              <div key={artwork.id} className={getEditorialPlacement(index)}>
                <ArtworkCard artwork={artwork} plateNumber={index} priority={index < 3} />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Artist Monograph & Practice */}
      <section
        id="about-artist"
        className="border-t border-[#E7E3DC] bg-[#FAF9F6]"
      >
        <div className="mx-auto max-w-[1380px] px-5 py-20 sm:px-8 sm:py-28 lg:px-12">
          <div className="grid gap-12 lg:grid-cols-12 lg:items-start lg:gap-16">
            <div className="lg:col-span-4">
              {settings.artistPortraitUrl ? (
                <img
                  src={settings.artistPortraitUrl}
                  alt={`${settings.artistName} Studio Portrait`}
                  className="aspect-[4/5] w-full object-cover shadow-[0_18px_40px_rgba(24,24,27,0.1)]"
                  loading="lazy"
                />
              ) : (
                <div className="flex aspect-[4/5] flex-col items-center justify-center bg-[#F2EDE4] p-8 text-center">
                  <span className="font-display text-4xl font-light tracking-[0.2em] text-[#18181B] uppercase">
                    {settings.artistName.slice(0, 2)}
                  </span>
                  <p className="mt-4 text-[10px] tracking-[0.22em] text-[#77716A] uppercase">
                    Studio Portrait Placeholder
                  </p>
                  <Link
                    to="/admin"
                    className="mt-2 text-[11px] text-[#8C6D3F] underline decoration-[#E7E3DC] underline-offset-4"
                  >
                    Configure in Admin Settings
                  </Link>
                </div>
              )}
            </div>

            <div className="space-y-8 lg:col-span-8">
              <div>
                <p className="text-[10px] tracking-[0.26em] text-[#B08D57] uppercase">
                  About the Artist
                </p>
                <h2 className="font-display mt-3 text-4xl font-light tracking-[0.04em] text-[#18181B] sm:text-5xl">
                  {settings.artistName}
                </h2>
              </div>

              <p className="max-w-2xl text-base leading-[1.85] text-[#18181B]">
                {settings.artistBiography}
              </p>

              <div className="grid gap-8 border-t border-[#E7E3DC] pt-8 sm:grid-cols-3">
                <div>
                  <h3 className="text-[10px] tracking-[0.22em] text-[#77716A] uppercase">
                    Philosophy
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-[#77716A]">
                    {settings.artistPhilosophy}
                  </p>
                </div>
                <div>
                  <h3 className="text-[10px] tracking-[0.22em] text-[#77716A] uppercase">
                    Material &amp; Technique
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-[#77716A]">
                    {settings.paintingTechniques}
                  </p>
                </div>
                <div>
                  <h3 className="text-[10px] tracking-[0.22em] text-[#77716A] uppercase">
                    Exhibitions
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-[#77716A]">
                    {settings.exhibitionInfo}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Studio Commissions Invitation */}
      <section className="bg-[#18181B] text-[#FAF9F6]">
        <div className="mx-auto flex max-w-[1380px] flex-col items-start justify-between gap-10 px-5 py-20 sm:px-8 lg:flex-row lg:items-end lg:px-12 lg:py-24">
          <div className="max-w-2xl">
            <p className="text-[10px] tracking-[0.26em] text-[#B08D57] uppercase">
              Private Commissions
            </p>
            <h2 className="font-display mt-3 text-3xl leading-[1.15] font-light sm:text-5xl">
              Acquire an original work or commission a bespoke study for your space.
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <Link
              to="/commission"
              className="bg-[#B08D57] px-7 py-3.5 text-[11px] font-medium tracking-[0.2em] text-[#18181B] uppercase transition-colors hover:bg-[#FAF9F6]"
            >
              Request Commission
            </Link>
            <Link
              to="/contact"
              className="border-b border-[#FAF9F6]/40 pb-1 text-[11px] tracking-[0.2em] text-[#FAF9F6] uppercase transition-colors hover:border-[#B08D57] hover:text-[#B08D57]"
            >
              Private Viewing
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
