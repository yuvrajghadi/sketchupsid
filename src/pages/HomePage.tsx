import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { filterAndSortArtworks, type ArtworkSortOption } from '../services/artworkService';
import { getRepositoryProvider } from '../repositories';
import type { Artwork } from '../types/artwork';
import type { JournalEntry } from '../types/journal';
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

function getEditorialLayout(index: number): { span: string; variant: 'wide' | 'tall' | 'standard' } {
  const mod = index % 6;
  if (mod === 0) return { span: 'md:col-span-6 lg:col-span-8', variant: 'wide' };
  if (mod === 1) return { span: 'md:col-span-6 md:mt-14 lg:col-span-4 lg:mt-24', variant: 'tall' };
  if (mod === 2) return { span: 'md:col-span-6 md:mt-4 lg:col-span-5 lg:mt-6', variant: 'standard' };
  if (mod === 3) return { span: 'md:col-span-6 md:mt-16 lg:col-span-6 lg:col-start-7 lg:mt-16', variant: 'tall' };
  if (mod === 4) return { span: 'md:col-span-6 md:mt-4 lg:col-span-7 lg:mt-4', variant: 'wide' };
  return { span: 'md:col-span-6 md:mt-14 lg:col-span-5 lg:mt-20', variant: 'standard' };
}

const VALID_STATUSES = new Set<AvailabilityFilter>([
  'All',
  'available',
  'sold',
  'print_edition',
]);
const VALID_SORTS = new Set<ArtworkSortOption>([
  'curated',
  'price-asc',
  'price-desc',
  'newest',
  'available-first',
]);

export function HomePage() {
  const { settings } = useArtistSettings();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    if (!location.hash) return;
    const id = location.hash.slice(1);
    const target = document.getElementById(id);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth' });
    }
  }, [location.hash]);

  const [allArtworks, setAllArtworks] = useState<Artwork[]>([]);
  const [publishedJournalEntries, setPublishedJournalEntries] = useState<JournalEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const loadHomeData = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const provider = getRepositoryProvider();
      const [artworksResult, journalResult] = await Promise.all([
        provider.artworks.getAll(),
        provider.journal.listPublished(),
      ]);
      if (requestId !== requestIdRef.current) return;
      setAllArtworks(artworksResult);
      setPublishedJournalEntries(journalResult.filter((e) => e.status === 'published'));
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      const msg =
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Unable to load studio exhibition catalog.';
      setError(msg);
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadHomeData();
    return () => {
      // Invalidate any in-flight load response on unmount
      requestIdRef.current += 1;
    };
  }, [loadHomeData]);

  const mediums = useMemo(() => {
    const set = new Set<string>();
    for (const a of allArtworks) {
      if (a.medium?.trim()) set.add(a.medium.trim());
    }
    return Array.from(set);
  }, [allArtworks]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const a of allArtworks) {
      if (a.category?.trim()) set.add(a.category.trim());
    }
    return Array.from(set);
  }, [allArtworks]);

  // Derive gallery filter/sort state cleanly from URL searchParams with safe fallback
  const urlQuery = searchParams.get('q') ?? '';
  const [searchInput, setSearchInput] = useState(urlQuery);
  const searchInputRef = useRef(searchInput);
  searchInputRef.current = searchInput;

  useEffect(() => {
    setSearchInput(urlQuery);
  }, [urlQuery]);

  const deferredSearch = useDeferredValue(searchInput);

  const selectedMedium: MediumFilter = useMemo(() => {
    const raw = searchParams.get('medium');
    return raw && mediums.includes(raw) ? raw : 'All';
  }, [searchParams, mediums]);

  const selectedAvailability: AvailabilityFilter = useMemo(() => {
    const raw = searchParams.get('status') as AvailabilityFilter | null;
    return raw && VALID_STATUSES.has(raw) ? raw : 'All';
  }, [searchParams]);

  const selectedCategory: string = useMemo(() => {
    const raw = searchParams.get('collection');
    return raw && categories.includes(raw) ? raw : 'All';
  }, [searchParams, categories]);

  const sortBy: ArtworkSortOption = useMemo(() => {
    const raw = searchParams.get('sort') as ArtworkSortOption | null;
    return raw && VALID_SORTS.has(raw) ? raw : 'curated';
  }, [searchParams]);

  const updateGalleryParams = (mutate: (next: URLSearchParams) => void) => {
    setSearchParams(
      (prev) => {
        const next =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search)
            : new URLSearchParams(prev);
        mutate(next);
        return next;
      },
      { replace: true }
    );
  };

  // Sync URL query param smoothly while typing (clear immediately when emptied)
  useEffect(() => {
    const trimmed = searchInput.trim();
    const currentUrlQ = searchParams.get('q') ?? '';
    if (trimmed === currentUrlQ) return;
    const timer = window.setTimeout(
      () => {
        const latestTrimmed = searchInputRef.current.trim();
        updateGalleryParams((next) => {
          if (!latestTrimmed) next.delete('q');
          else next.set('q', latestTrimmed);
        });
      },
      trimmed === '' ? 0 : 120
    );
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const handleMediumChange = (medium: MediumFilter) => {
    updateGalleryParams((next) => {
      if (medium === 'All') next.delete('medium');
      else next.set('medium', medium);
    });
  };

  const handleAvailabilityChange = (status: AvailabilityFilter) => {
    updateGalleryParams((next) => {
      if (status === 'All') next.delete('status');
      else next.set('status', status);
    });
  };

  const handleCategoryChange = (category: string) => {
    updateGalleryParams((next) => {
      if (category === 'All') next.delete('collection');
      else next.set('collection', category);
    });
  };

  const handleSortChange = (sort: ArtworkSortOption) => {
    updateGalleryParams((next) => {
      if (sort === 'curated') next.delete('sort');
      else next.set('sort', sort);
    });
  };

  const handleClearAllFilters = () => {
    setSearchInput('');
    updateGalleryParams((next) => {
      next.delete('q');
      next.delete('medium');
      next.delete('status');
      next.delete('collection');
      next.delete('sort');
    });
  };

  const hasActiveFilters =
    Boolean(searchInput.trim()) ||
    selectedMedium !== 'All' ||
    selectedAvailability !== 'All' ||
    selectedCategory !== 'All' ||
    sortBy !== 'curated';

  const heroArtwork = useMemo(
    () =>
      allArtworks.find((a) => a.featured && a.status === 'available') ??
      allArtworks[0] ??
      null,
    [allArtworks]
  );

  const filteredArtworks = useMemo(
    () =>
      filterAndSortArtworks(allArtworks, {
        search: deferredSearch,
        medium: selectedMedium,
        status: selectedAvailability,
        category: selectedCategory,
        sort: sortBy,
      }),
    [allArtworks, deferredSearch, selectedMedium, selectedAvailability, selectedCategory, sortBy]
  );

  const hasProvisionalInResults = useMemo(
    () => filteredArtworks.some((a) => Boolean(a.isProvisional)),
    [filteredArtworks]
  );

  const seoDescription = `The creative portfolio of artist ${settings.displayArtistName}, showcasing original artwork, artistic expression, commissions, and optional custom framing.`;

  const homeJsonLd = useMemo(
    () => ({
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: settings.displayArtistName,
      brand: {
        '@type': 'Brand',
        name: settings.artistName,
        slogan: settings.tagline,
      },
      description: seoDescription,
      address: {
        '@type': 'PostalAddress',
        addressLocality: settings.location,
      },
    }),
    [settings.displayArtistName, settings.artistName, settings.tagline, seoDescription, settings.location]
  );

  useDocumentMeta({
    title: `${settings.artistName} — ${settings.displayArtistName} | Where imagination becomes art.`,
    description: seoDescription,
    canonicalPath: '/',
    siteName: settings.artistName,
    ogImage: heroArtwork?.imageUrl,
    jsonLd: homeJsonLd,
  });

  if (loading && allArtworks.length === 0) {
    return (
      <div className="mx-auto max-w-[1400px] px-5 py-24 text-center sm:px-8 lg:px-12">
        <p className="font-mono text-xs tracking-[0.2em] text-[#171717]/70 uppercase">
          Loading Studio Exhibition…
        </p>
      </div>
    );
  }

  if (error && allArtworks.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-5 py-24 text-center sm:px-8" role="alert">
        <p className="font-mono text-[10px] tracking-[0.24em] text-[#B94E35] uppercase">
          Studio Catalog Unavailable
        </p>
        <h1 className="font-serif mt-3 text-3xl font-light text-[#171717]">
          Unable to load the gallery catalog right now.
        </h1>
        <p className="mt-3 text-sm text-[#171717]/75">{error}</p>
        <button
          type="button"
          onClick={() => void loadHomeData()}
          className="mt-6 border border-[#171717] bg-[#171717] px-6 py-3 font-mono text-[11px] tracking-[0.18em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#B94E35] hover:border-[#B94E35]"
        >
          Retry Loading Gallery
        </button>
      </div>
    );
  }

  return (
    <div className="gallery-fade-in">
      {/* ================================================================= */}
      {/* EXPERIMENTAL ART-JOURNAL HERO COMPOSITION                         */}
      {/* ================================================================= */}
      <section className="mx-auto max-w-[1400px] px-5 pt-6 pb-16 sm:px-8 sm:pt-10 sm:pb-24 lg:px-12 lg:pb-28">
        {/* Top Journal Issue Strip */}
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-[#171717]/15 pb-3 font-mono text-[10px] tracking-[0.22em] text-[#171717]/70 uppercase">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#244FDC]" />
            {settings.artistName} · Online Exhibition
          </span>
          <span className="font-hand text-lg tracking-normal text-[#B94E35] normal-case">
            original works &amp; studio editions
          </span>
          <span>
            {allArtworks.length} Catalogued Works
          </span>
        </div>

        <div className="grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
          {/* Left Typographic Statement */}
          <div className="flex flex-col justify-between lg:col-span-5 lg:pt-4">
            <div>
              <p className="font-mono text-[10px] tracking-[0.26em] text-[#244FDC] uppercase">
                {settings.artistName} · {settings.location}
              </p>

              <h1 className="font-serif mt-5 text-[2.85rem] leading-[1.02] font-light tracking-[-0.02em] text-[#171717] sm:text-6xl lg:text-[4.2rem]">
                {settings.heroHeadline}
              </h1>

              {/* Subtle hand-drawn Terracotta underline accent */}
              <svg
                aria-hidden="true"
                viewBox="0 0 220 14"
                className="mt-3 h-3 w-44 text-[#B94E35]"
                fill="none"
              >
                <path
                  d="M2 9.5C58 3.5 142 2.5 218 8.5"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>

              <p className="mt-7 max-w-md text-sm leading-[1.85] text-[#171717]/75 sm:text-base">
                Original artwork and creative studies shared directly from {settings.displayArtistName}&apos;s studio with optional custom framing.
              </p>

              <div className="mt-9 flex flex-wrap items-center gap-7">
                <a
                  href="#collection"
                  className="group inline-flex items-center gap-3 bg-[#171717] px-6 py-3.5 font-mono text-[11px] tracking-[0.2em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#B94E35]"
                >
                  Explore Collection
                  <ArrowDown className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-y-0.5" />
                </a>
                <Link
                  to="/about"
                  className="border-b border-[#171717]/35 pb-1 font-mono text-[11px] tracking-[0.2em] text-[#171717] uppercase transition-colors hover:border-[#244FDC] hover:text-[#244FDC]"
                >
                  About the Artist
                </Link>
              </div>
            </div>

            {heroArtwork && (
              <div className="mt-12 border-t border-[#171717]/15 pt-5 lg:mt-20">
                <div className="flex items-center justify-between gap-2 font-mono text-[10px] tracking-[0.2em] text-[#A7A19A] uppercase">
                  <span>Featured Specimen · Plate 01</span>
                  <span className="text-[#B94E35]">Available</span>
                </div>
                <p className="mt-2 font-serif text-2xl text-[#171717]">
                  <Link
                    to={`/artwork/${heroArtwork.slug}`}
                    className="transition-colors hover:text-[#244FDC]"
                  >
                    {heroArtwork.title}
                  </Link>
                </p>
                <p className="mt-1 font-mono text-xs text-[#171717]/70">
                  {heroArtwork.medium} ·{' '}
                  {formatDimensions(heroArtwork.widthInches, heroArtwork.heightInches)} ·{' '}
                  {heroArtwork.isProvisional
                    ? `Est. ${formatINR(heroArtwork.basePriceINR)} · Details confirmed on inquiry`
                    : formatINR(heroArtwork.basePriceINR)}
                </p>
              </div>
            )}
          </div>

          {/* Right Monumental Painting Presentation */}
          <div className="lg:col-span-7">
            {heroArtwork && (
              <Link
                to={`/artwork/${heroArtwork.slug}`}
                className="group block"
                aria-label={`Inspect featured painting ${heroArtwork.title}`}
              >
                <div className="relative overflow-hidden bg-[#E8DFD0] p-6 transition-colors duration-700 group-hover:bg-[#E1D6C4] sm:p-10 lg:p-14">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-3 left-4 font-mono text-[10px] tracking-[0.2em] text-[#171717]/45"
                  >
                    + PLATE 01 / {heroArtwork.year}
                  </span>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-4 bottom-3 font-mono text-[10px] text-[#171717]/40"
                  >
                    +
                  </span>

                  <div className="flex items-center justify-center">
                    <ArtworkImage
                      artwork={heroArtwork}
                      priority
                      className="max-h-[540px] w-auto max-w-full shadow-[0_28px_64px_rgba(23,23,23,0.2)] transition-transform duration-700 ease-out group-hover:scale-[1.02]"
                    />
                  </div>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
                  <span className="font-hand text-xl text-[#171717]/80">
                    “{heroArtwork.title}” — {formatDimensions(heroArtwork.widthInches, heroArtwork.heightInches)}
                  </span>
                  <span className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.2em] text-[#171717] uppercase transition-colors group-hover:text-[#B94E35]">
                    Enter Viewing Room
                    <ArrowRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-1" />
                  </span>
                </div>
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* EXHIBITION ARCHIVE — IRREGULAR PLATE COMPOSITION                  */}
      {/* ================================================================= */}
      <section
        id="collection"
        className="mx-auto max-w-[1400px] border-t border-[#171717] px-5 py-16 sm:px-8 sm:py-24 lg:px-12"
      >
        <div className="mb-10 grid gap-6 md:grid-cols-12 md:items-end">
          <div className="md:col-span-7">
            <p className="font-mono text-[10px] tracking-[0.26em] text-[#B94E35] uppercase">
              Folio I · Selected Works
            </p>
            <h2 className="font-serif mt-2 text-4xl font-light tracking-[-0.015em] text-[#171717] sm:text-6xl">
              Exhibition Archive
            </h2>
          </div>
          <div className="md:col-span-5">
            <p className="text-sm leading-relaxed text-[#171717]/75">
              Every painting is presented at its original uncropped proportions. Select any plate
              for its full story, direct acquisition inquiry, or optional conservation framing.
            </p>
          </div>
        </div>

        <ArtworkFilters
          searchQuery={searchInput}
          onSearchChange={setSearchInput}
          selectedMedium={selectedMedium}
          mediums={mediums}
          selectedAvailability={selectedAvailability}
          selectedCategory={selectedCategory}
          categories={categories}
          sortBy={sortBy}
          onSortChange={handleSortChange}
          onMediumChange={handleMediumChange}
          onAvailabilityChange={handleAvailabilityChange}
          onCategoryChange={handleCategoryChange}
          onClearAll={handleClearAllFilters}
          hasActiveFilters={hasActiveFilters}
          hasProvisionalPrices={hasProvisionalInResults}
          totalCount={filteredArtworks.length}
        />

        {filteredArtworks.length === 0 ? (
          <div className="py-20 text-center">
            <p className="font-serif text-3xl font-light text-[#171717]">
              No works match your current search or filter selection.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-6">
              {searchInput.trim() && (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  className="border-b-2 border-[#244FDC] pb-1 font-mono text-[11px] tracking-[0.2em] uppercase transition-colors hover:text-[#244FDC]"
                >
                  Clear Search
                </button>
              )}
              <button
                type="button"
                onClick={handleClearAllFilters}
                className="border-b-2 border-[#B94E35] pb-1 font-mono text-[11px] tracking-[0.2em] uppercase transition-colors hover:text-[#B94E35]"
              >
                Show All Works
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-14 space-y-16 md:grid md:grid-cols-12 md:items-start md:gap-x-10 md:gap-y-16 md:space-y-0">
            {filteredArtworks.map((artwork, index) => {
              const placement = getEditorialLayout(index);
              return (
                <div key={artwork.id} className={placement.span}>
                  {index === 2 && (
                    <div className="mb-8 border-l-2 border-[#E9C943] pl-4">
                      <p className="font-hand text-xl text-[#171717]/85">
                        studies in pigment, surface &amp; quiet geometry
                      </p>
                      <p className="font-mono text-[10px] tracking-[0.2em] text-[#A7A19A] uppercase">
                        Curated Group · Plates 03–{String(filteredArtworks.length).padStart(2, '0')}
                      </p>
                    </div>
                  )}
                  <ArtworkCard
                    artwork={artwork}
                    plateNumber={index}
                    priority={index < 3}
                    variant={placement.variant}
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ================================================================= */}
      {/* ARTIST JOURNAL / MONOGRAPH SECTION                                */}
      {/* ================================================================= */}
      <section
        id="about-artist"
        className="border-t border-[#171717] bg-[#E8DFD0]"
      >
        <div className="mx-auto max-w-[1400px] px-5 py-20 sm:px-8 sm:py-28 lg:px-12">
          <div className="grid gap-12 lg:grid-cols-12 lg:items-start lg:gap-16">
            <div className="mx-auto w-full max-w-xs sm:max-w-sm lg:col-span-4 lg:mx-0 lg:max-w-none">
              <p className="mb-3 font-mono text-[10px] tracking-[0.22em] text-[#244FDC] uppercase">
                Folio II · Inside the Atelier
              </p>
              <div className="relative bg-[#F4EBDD] p-3 shadow-[0_18px_40px_rgba(23,23,23,0.12)]">
                {settings.artistPortraitUrl ? (
                  <img
                    src={settings.artistPortraitUrl}
                    alt={`${settings.artistName} Studio Portrait`}
                    className="aspect-[4/5] w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex aspect-[4/5] flex-col items-center justify-center border border-dashed border-[#171717]/25 bg-[#F4EBDD] p-8 text-center">
                    <span className="font-sans text-4xl font-bold tracking-[0.2em] text-[#171717] uppercase">
                      SG
                    </span>
                    <p className="mt-4 font-mono text-[10px] tracking-[0.2em] text-[#171717]/70 uppercase">
                      {settings.displayArtistName}
                    </p>
                    <p className="mt-1 font-mono text-[10px] tracking-[0.14em] text-[#A7A19A] uppercase">
                      {settings.location}
                    </p>
                  </div>
                )}
              </div>
              <p className="font-hand mt-3 text-xl text-[#171717]/75">
                {settings.artistName} · {settings.location}
              </p>
            </div>

            <div className="space-y-8 lg:col-span-8">
              <div>
                <p className="font-mono text-[10px] tracking-[0.26em] text-[#B94E35] uppercase">
                  About the Artist · {settings.artistName}
                </p>
                <h2 className="font-serif mt-3 text-4xl font-light tracking-[-0.01em] text-[#171717] sm:text-6xl">
                  {settings.displayArtistName}
                </h2>
                <p className="mt-2 font-mono text-[11px] tracking-[0.16em] text-[#77716A] uppercase">
                  Artist · {settings.location}
                </p>
              </div>

              <p className="max-w-2xl font-serif text-xl leading-[1.6] text-[#171717] sm:text-2xl">
                {settings.artistBiography}
              </p>

              <div className="grid gap-8 border-t border-[#171717]/20 pt-8 sm:grid-cols-2">
                <div>
                  <span className="font-mono text-[10px] tracking-[0.2em] text-[#B94E35] uppercase">
                    01 · About {settings.displayArtistName.split(' ')[0] || settings.displayArtistName}
                  </span>
                  <p className="mt-3 text-sm leading-relaxed text-[#171717]/80">
                    {settings.artistPhilosophy}
                  </p>
                </div>
                <div>
                  <span className="font-mono text-[10px] tracking-[0.2em] text-[#244FDC] uppercase">
                    02 · Studio &amp; Location
                  </span>
                  <p className="mt-3 text-sm leading-relaxed text-[#171717]/80">
                    {settings.exhibitionInfo}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-8 border-t border-[#171717]/20 pt-6">
                <Link
                  to="/about"
                  className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.2em] text-[#171717] uppercase underline decoration-[#B94E35] decoration-2 underline-offset-4 transition-colors hover:text-[#B94E35]"
                >
                  Read Full Profile →
                </Link>
                <Link
                  to="/commission"
                  className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.2em] text-[#171717]/75 uppercase transition-colors hover:text-[#244FDC]"
                >
                  Commission Dialogue →
                </Link>
                <Link
                  to="/contact"
                  className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.2em] text-[#171717]/75 uppercase transition-colors hover:text-[#244FDC]"
                >
                  Contact →
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* STUDIO JOURNAL — RENDERED ONLY WHEN PUBLISHED ENTRIES EXIST       */}
      {/* ================================================================= */}
      {publishedJournalEntries.length > 0 && (
        <section
          aria-labelledby="home-journal-heading"
          className="border-t border-[#171717] bg-[#F4EBDD]"
        >
          <div className="mx-auto max-w-[1400px] px-5 py-16 sm:px-8 sm:py-24 lg:px-12">
            <div className="mb-10 flex flex-wrap items-end justify-between gap-4 border-b border-[#171717]/15 pb-6">
              <div>
                <p className="font-mono text-[10px] tracking-[0.26em] text-[#244FDC] uppercase">
                  Studio Journal
                </p>
                <h2
                  id="home-journal-heading"
                  className="font-serif mt-2 text-3xl font-light tracking-[-0.015em] text-[#171717] sm:text-5xl"
                >
                  Recent Notes
                </h2>
              </div>
              <Link
                to="/journal"
                className="font-mono text-[11px] tracking-[0.2em] text-[#171717] uppercase underline decoration-[#B94E35] decoration-2 underline-offset-4 hover:text-[#B94E35]"
              >
                All Journal Entries →
              </Link>
            </div>

            <div className="grid gap-10 md:grid-cols-3">
              {publishedJournalEntries.slice(0, 3).map((entry) => {
                const dateLabel = entry.publishedAt
                  ? new Date(entry.publishedAt).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })
                  : null;
                return (
                  <article
                    key={entry.id}
                    className="group flex flex-col justify-between border-b border-[#171717]/15 pb-6"
                  >
                    <div>
                      {entry.coverImageUrl && (
                        <Link
                          to={`/journal/${entry.slug}`}
                          className="mb-4 block overflow-hidden bg-[#E8DFD0] p-4 transition-colors group-hover:bg-[#E1D6C4]"
                        >
                          <div className="flex items-center justify-center">
                            <img
                              src={entry.coverImageUrl}
                              alt={entry.title}
                              loading="lazy"
                              className="h-auto max-h-56 w-auto max-w-full object-contain"
                            />
                          </div>
                        </Link>
                      )}
                      {dateLabel && (
                        <p className="font-mono text-[10px] tracking-[0.18em] text-[#A7A19A] uppercase">
                          {dateLabel}
                        </p>
                      )}
                      <h3 className="font-serif mt-2 text-2xl leading-snug font-light text-[#171717]">
                        <Link
                          to={`/journal/${entry.slug}`}
                          className="transition-colors hover:text-[#244FDC]"
                        >
                          {entry.title}
                        </Link>
                      </h3>
                      <p className="mt-2.5 text-sm leading-relaxed text-[#171717]/75">
                        {entry.excerpt}
                      </p>
                    </div>
                    <div className="mt-5">
                      <Link
                        to={`/journal/${entry.slug}`}
                        className="inline-flex items-center gap-1.5 font-mono text-[10px] tracking-[0.18em] text-[#171717] uppercase underline decoration-[#171717]/30 underline-offset-4 hover:text-[#B94E35] hover:decoration-[#B94E35]"
                      >
                        Read Entry →
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* CLOSING EXHIBITION INVITATION                                     */}
      {/* ================================================================= */}
      <section className="bg-[#171717] text-[#F4EBDD]">
        <div className="mx-auto flex max-w-[1400px] flex-col items-start justify-between gap-10 px-5 py-20 sm:px-8 lg:flex-row lg:items-end lg:px-12 lg:py-24">
          <div className="max-w-2xl">
            <p className="font-mono text-[10px] tracking-[0.26em] text-[#E9C943] uppercase">
              Folio III · Private Commissions
            </p>
            <h2 className="font-serif mt-3 text-4xl leading-[1.1] font-light sm:text-5xl">
              Commission an original study or arrange a private viewing with the artist.
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <Link
              to="/commission"
              className="bg-[#B94E35] px-7 py-4 font-mono text-[11px] font-medium tracking-[0.2em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#E9C943] hover:text-[#171717]"
            >
              Request Commission
            </Link>
            <Link
              to="/contact"
              className="border-b border-[#F4EBDD]/40 pb-1 font-mono text-[11px] tracking-[0.2em] text-[#F4EBDD] uppercase transition-colors hover:border-[#E9C943] hover:text-[#E9C943]"
            >
              Contact Studio
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
