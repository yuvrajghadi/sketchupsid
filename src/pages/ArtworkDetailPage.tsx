import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Eye,
  Home,
  Maximize2,
  MessageCircle,
  Minimize2,
  Sparkles,
  X,
} from 'lucide-react';
import { getRepositoryProvider } from '../repositories';
import type { Artwork } from '../types/artwork';
import type { FrameMolding } from '../types/framing';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import type { GlazingOptionId, MatboardColorId, MatboardWidthInches } from '../types/framing';
import {
  calculateFramingQuotation,
  getGlazingOption,
  getMatboardColor,
} from '../utils/pricing';
import { formatDimensions, formatINR } from '../utils/formatCurrency';
import { ArtworkImage } from '../components/common/ArtworkImage';
import { ArtworkFramePreview } from '../components/framing/ArtworkFramePreview';
import { FrameSelector } from '../components/framing/FrameSelector';
import { MatboardSelector } from '../components/framing/MatboardSelector';
import { GlazingSelector } from '../components/framing/GlazingSelector';
import { QuotationPanel } from '../components/quotation/QuotationPanel';
import { InquiryModal } from '../components/quotation/InquiryModal';
import { GalleryRoom } from '../three/GalleryRoom';

const LazyFrame3DViewer = lazy(() =>
  import('../three/Frame3DViewer').then((m) => ({ default: m.Frame3DViewer }))
);

type PreviewMode = '2d' | '3d' | 'room';

const STATUS_META = {
  available: { label: 'Available Original', dot: 'bg-[#B94E35]', text: 'text-[#B94E35]' },
  sold: { label: 'Sold · Private Collection', dot: 'bg-[#A7A19A]', text: 'text-[#A7A19A]' },
  print_edition: { label: 'Signed Archival Edition', dot: 'bg-[#244FDC]', text: 'text-[#244FDC]' },
} as const;

const VALID_MAT_COLORS = new Set<MatboardColorId>(['museum-white', 'warm-cream', 'charcoal']);
const VALID_GLAZINGS = new Set<GlazingOptionId>(['none', 'clear-acrylic', 'museum-glass']);
const VALID_VIEWS = new Set<PreviewMode>(['2d', '3d', 'room']);

export function ArtworkDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { settings } = useArtistSettings();

  const [artwork, setArtwork] = useState<Artwork | null>(null);
  const [allArtworks, setAllArtworks] = useState<Artwork[]>([]);
  const [frames, setFrames] = useState<FrameMolding[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const loadArtworkData = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const provider = getRepositoryProvider();
      const [fetchedArtwork, fetchedArtworks, fetchedFrames] = await Promise.all([
        slug ? provider.artworks.getBySlug(slug) : Promise.resolve(null),
        provider.artworks.getAll(),
        provider.frames.getAll(),
      ]);
      if (requestId !== requestIdRef.current) return;
      setArtwork(fetchedArtwork ?? null);
      setAllArtworks(fetchedArtworks);
      setFrames(fetchedFrames);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      const msg =
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Unable to load artwork details.';
      setError(msg);
      setArtwork(null);
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [slug]);

  useEffect(() => {
    void loadArtworkData();
    return () => {
      requestIdRef.current += 1;
    };
  }, [loadArtworkData]);

  const { prevArtwork, nextArtwork, currentPosition, relatedArtworks } = useMemo(() => {
    if (!artwork) {
      return { prevArtwork: null, nextArtwork: null, currentPosition: -1, relatedArtworks: [] };
    }
    const idx = allArtworks.findIndex((item) => item.id === artwork.id);
    const prev = idx > 0 ? allArtworks[idx - 1] : null;
    const next = idx >= 0 && idx < allArtworks.length - 1 ? allArtworks[idx + 1] : null;

    const candidates = allArtworks.filter((item) => item.id !== artwork.id);
    const sameCategoryOrMedium = candidates.filter(
      (item) =>
        (artwork.category && item.category === artwork.category) ||
        item.medium === artwork.medium
    );
    const others = candidates.filter((item) => !sameCategoryOrMedium.includes(item));
    const related = [...sameCategoryOrMedium, ...others].slice(0, 3);

    return {
      prevArtwork: prev,
      nextArtwork: next,
      currentPosition: idx,
      relatedArtworks: related,
    };
  }, [artwork, allArtworks]);

  const isFramingStudioOpen = searchParams.get('customize') === 'frame';
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [mobilePreviewExpanded, setMobilePreviewExpanded] = useState(false);
  const [quotationInView, setQuotationInView] = useState(false);
  const quotationRef = useRef<HTMLDivElement | null>(null);
  const lightboxTriggerRef = useRef<HTMLButtonElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setInquiryOpen(false);
    setLightboxOpen(false);
    setMobilePreviewExpanded(false);
  }, [artwork?.id]);

  // Hide mobile fixed bottom valuation bar when the full QuotationPanel CTA is already in view
  useEffect(() => {
    if (!isFramingStudioOpen) {
      setQuotationInView(false);
      return;
    }
    const target = quotationRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') {
      setQuotationInView(false);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setQuotationInView(entries.some((entry) => entry.isIntersecting));
      },
      { threshold: 0.1 }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [isFramingStudioOpen, artwork?.id]);

  // Accessible Escape key, scroll-lock, and focus restoration for Fullscreen Lightbox
  useEffect(() => {
    if (!lightboxOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => {
      lightboxCloseRef.current?.focus();
    }, 0);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      lightboxTriggerRef.current?.focus();
    };
  }, [lightboxOpen]);

  // Derive framing & viewing state directly from URL searchParams with strict validation
  const previewMode: PreviewMode = useMemo(() => {
    const raw = searchParams.get('view') as PreviewMode | null;
    return raw && VALID_VIEWS.has(raw) ? raw : '2d';
  }, [searchParams]);

  const selectedFrame = useMemo(() => {
    const rawFrame = searchParams.get('frame');
    if (!rawFrame || !artwork) return null;
    const match = frames.find((f) => f.id === rawFrame) ?? null;
    if (!match) return null;
    if (match.isFloater && !artwork.isStretchedCanvas) return null;
    return match;
  }, [searchParams, frames, artwork]);

  const selectedFrameId = selectedFrame?.id ?? null;

  const matboardWidth: MatboardWidthInches = useMemo(() => {
    if (!selectedFrame || selectedFrame.isFloater) return 0;
    const rawMat = searchParams.get('mat');
    if (rawMat === '1.5') return 1.5;
    if (rawMat === '2.5') return 2.5;
    return 0;
  }, [searchParams, selectedFrame]);

  const matboardColor: MatboardColorId = useMemo(() => {
    const rawColor = searchParams.get('matColor') as MatboardColorId | null;
    return rawColor && VALID_MAT_COLORS.has(rawColor) ? rawColor : 'museum-white';
  }, [searchParams]);

  const glazingId: GlazingOptionId = useMemo(() => {
    if (!selectedFrame) return 'none';
    const rawGlazing = searchParams.get('glazing') as GlazingOptionId | null;
    return rawGlazing && VALID_GLAZINGS.has(rawGlazing) ? rawGlazing : 'none';
  }, [searchParams, selectedFrame]);

  const selectedPrintOption = useMemo(() => {
    if (!artwork || artwork.status !== 'print_edition' || !artwork.printSizes?.length) {
      return null;
    }
    const rawPrint = searchParams.get('print');
    if (rawPrint) {
      const matched = artwork.printSizes.find((p) => p.id === rawPrint);
      if (matched) return matched;
    }
    return artwork.printSizes[1] ?? artwork.printSizes[0];
  }, [artwork, searchParams]);

  const activeArtWidth = selectedPrintOption?.widthInches ?? artwork?.widthInches ?? 24;
  const activeArtHeight = selectedPrintOption?.heightInches ?? artwork?.heightInches ?? 24;
  const activeBasePrice = selectedPrintOption?.priceINR ?? artwork?.basePriceINR ?? 0;
  const isSoldArtwork = artwork?.status === 'sold';
  const quotableBasePrice = isSoldArtwork ? 0 : activeBasePrice;

  const breakdown = useMemo(
    () =>
      calculateFramingQuotation({
        artworkBasePriceINR: quotableBasePrice,
        artWidthInches: activeArtWidth,
        artHeightInches: activeArtHeight,
        frame: selectedFrame,
        matboardWidthInches: matboardWidth,
        glazingId,
      }),
    [quotableBasePrice, activeArtWidth, activeArtHeight, selectedFrame, matboardWidth, glazingId]
  );

  const jsonLd = useMemo(() => {
    if (!artwork) return null;
    const creatorName = settings.displayArtistName || settings.artistName;
    const baseSchema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'VisualArtwork',
      name: artwork.title,
      artMedium: artwork.medium,
      artform: artwork.status === 'print_edition' ? 'Archival Fine Art Print' : 'Original Painting',
      dateCreated: String(artwork.year),
      description: artwork.description,
      image: artwork.imageUrl,
      creator: {
        '@type': 'Person',
        name: creatorName,
      },
    };

    if (!artwork.isProvisional) {
      baseSchema.width = `${activeArtWidth} in`;
      baseSchema.height = `${activeArtHeight} in`;
      baseSchema.offers = {
        '@type': 'Offer',
        priceCurrency: 'INR',
        price: activeBasePrice,
        availability:
          artwork.status === 'sold'
            ? 'https://schema.org/SoldOut'
            : 'https://schema.org/InStock',
      };
    }

    return baseSchema;
  }, [
    artwork,
    activeArtWidth,
    activeArtHeight,
    activeBasePrice,
    settings.displayArtistName,
    settings.artistName,
  ]);

  useDocumentMeta({
    title: artwork
      ? isFramingStudioOpen
        ? `Framing Atelier — ${artwork.title} | ${settings.artistName}`
        : `${artwork.title} — ${settings.artistName}`
      : `Artwork Not Found — ${settings.artistName}`,
    description: artwork?.description ?? settings.tagline,
    canonicalPath: slug ? `/artwork/${slug}` : '/',
    ogImage: artwork?.imageUrl,
    jsonLd,
  });

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-24 text-center">
        <p className="font-mono text-xs tracking-[0.2em] text-[#171717]/70 uppercase">
          Loading Artwork…
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-24 text-center" role="alert">
        <p className="font-mono text-[10px] tracking-[0.24em] text-[#B94E35] uppercase">
          Unable to Load Work
        </p>
        <h1 className="font-serif mt-2 text-3xl font-light text-[#171717]">
          Studio Archive Temporarily Unavailable
        </h1>
        <p className="mt-3 text-sm text-[#171717]/75">{error}</p>
        <div className="mt-8 flex flex-wrap justify-center gap-4">
          <button
            type="button"
            onClick={() => void loadArtworkData()}
            className="border border-[#171717] bg-[#171717] px-6 py-3 font-mono text-[11px] tracking-[0.2em] text-[#F4EBDD] uppercase hover:bg-[#B94E35] hover:border-[#B94E35]"
          >
            Retry
          </button>
          <Link
            to="/"
            className="inline-flex items-center gap-2 border-b-2 border-[#B94E35] px-2 py-2 font-mono text-[11px] tracking-[0.2em] uppercase"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Gallery
          </Link>
        </div>
      </div>
    );
  }

  if (!artwork) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-24 text-center">
        <h1 className="font-serif text-4xl font-light text-[#171717]">Artwork Not Found</h1>
        <p className="mt-3 text-sm text-[#171717]/70">
          This work may have been moved or removed from the studio archive.
        </p>
        <Link
          to="/"
          className="mt-8 inline-flex items-center gap-2 border-b-2 border-[#B94E35] pb-1 font-mono text-[11px] tracking-[0.2em] uppercase"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Return to Gallery
        </Link>
      </div>
    );
  }

  const glazingOption = getGlazingOption(glazingId);
  const matColorOption = getMatboardColor(matboardColor);
  const isSold = artwork.status === 'sold';
  const statusInfo = STATUS_META[artwork.status];

  const updateParams = (
    mutate: (next: URLSearchParams) => void,
    options?: { replace?: boolean }
  ) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        mutate(next);
        return next;
      },
      { replace: options?.replace ?? true }
    );
  };

  const openFramingStudio = () => {
    updateParams((next) => next.set('customize', 'frame'), { replace: false });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const returnToArtworkDetails = () => {
    updateParams((next) => next.delete('customize'), { replace: false });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectFrame = (frameId: string | null) => {
    const nextFrame = frames.find((f) => f.id === frameId) ?? null;
    updateParams((next) => {
      if (!nextFrame || (nextFrame.isFloater && !artwork.isStretchedCanvas)) {
        next.delete('frame');
        next.delete('mat');
        next.delete('matColor');
        next.delete('glazing');
        return;
      }
      next.set('frame', nextFrame.id);
      if (nextFrame.isFloater) {
        next.delete('mat');
        next.delete('matColor');
      } else if (!next.get('mat') && !artwork.isStretchedCanvas) {
        next.set('mat', '1.5');
      }
    });
  };

  const clearFrameSelection = () => {
    updateParams((next) => {
      next.delete('frame');
      next.delete('mat');
      next.delete('matColor');
      next.delete('glazing');
    });
  };

  const handlePreviewModeChange = (mode: PreviewMode) => {
    updateParams((next) => {
      if (mode === '2d') next.delete('view');
      else next.set('view', mode);
    });
  };

  const handleMatboardWidthChange = (width: MatboardWidthInches) => {
    updateParams((next) => {
      if (width === 0) {
        next.delete('mat');
      } else {
        next.set('mat', String(width));
      }
    });
  };

  const handleMatboardColorChange = (color: MatboardColorId) => {
    updateParams((next) => {
      if (color === 'museum-white') next.delete('matColor');
      else next.set('matColor', color);
    });
  };

  const handleGlazingChange = (id: GlazingOptionId) => {
    updateParams((next) => {
      if (id === 'none') next.delete('glazing');
      else next.set('glazing', id);
    });
  };

  const handlePrintSizeChange = (sizeId: string) => {
    updateParams((next) => next.set('print', sizeId));
  };

  return (
    <>
      <div className="gallery-fade-in mx-auto max-w-[1400px] overflow-x-clip px-5 pt-6 pb-28 sm:px-8 lg:px-12 lg:py-10">
      {/* Top Exhibition Index Bar */}
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-[#171717]/15 pb-4">
        {isFramingStudioOpen ? (
          <button
            type="button"
            onClick={returnToArtworkDetails}
            className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.2em] text-[#171717] uppercase transition-colors hover:text-[#B94E35]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Artwork Details
          </button>
        ) : (
          <Link
            to="/"
            className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.2em] text-[#171717]/75 uppercase transition-colors hover:text-[#B94E35]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Exhibition Archive
          </Link>
        )}

        <div className="flex items-center gap-4 font-mono text-[10px] tracking-[0.2em] uppercase">
          {isFramingStudioOpen && (
            <span className="text-[#244FDC]">Atelier · Conservation &amp; Framing</span>
          )}
          <span className={`inline-flex items-center gap-1.5 ${statusInfo.text}`}>
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${statusInfo.dot}`} />
            {statusInfo.label}
          </span>
        </div>
      </div>

      {/* =================================================================== */}
      {/* VIEW 1: CURATED EXHIBITION ROOM (ARTWORK DETAIL)                    */}
      {/* =================================================================== */}
      {!isFramingStudioOpen ? (
        <>
          <div className="grid gap-12 lg:grid-cols-12 lg:items-start lg:gap-16">
          {/* Monumental Unframed Painting Presentation */}
          <div className="min-w-0 lg:col-span-7">
            <div className="relative bg-[#E8DFD0] pt-10 px-6 pb-7 sm:p-12 lg:p-16">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-3 left-4 font-mono text-[10px] tracking-[0.2em] text-[#171717]/45"
              >
                + WORK STUDY / {artwork.year}
              </span>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-4 bottom-3 font-mono text-[10px] text-[#171717]/35"
              >
                +
              </span>

              <div className="flex items-center justify-center">
                <button
                  ref={lightboxTriggerRef}
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label={`Inspect ${artwork.title} in fullscreen`}
                  className="group relative flex cursor-zoom-in items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC]"
                >
                  <ArtworkImage
                    artwork={artwork}
                    priority
                    className="max-h-[580px] w-auto max-w-full shadow-[0_28px_64px_rgba(23,23,23,0.2)] transition-transform duration-300 group-hover:scale-[1.01]"
                  />
                  <span className="pointer-events-none absolute right-3 bottom-3 inline-flex items-center gap-1.5 border border-[#171717]/20 bg-[#F4EBDD]/92 px-2.5 py-1 font-mono text-[10px] tracking-[0.16em] text-[#171717] uppercase opacity-80 transition-opacity group-hover:opacity-100">
                    <Maximize2 className="h-3 w-3 text-[#244FDC]" />
                    Inspect
                  </span>
                </button>
              </div>
            </div>

            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#171717]/65">
              <span>
                {artwork.isStretchedCanvas
                  ? `Stretched canvas · ${artwork.depthInches}" depth`
                  : `Archival paper · ${artwork.depthInches}" thickness`}
              </span>
              <span>
                {formatDimensions(activeArtWidth, activeArtHeight, artwork.depthInches)}
              </span>
            </div>
          </div>

          {/* Editorial Artwork Dossier */}
          <div className="min-w-0 space-y-7 lg:col-span-5 lg:pt-1">
            <div>
              <p className="font-mono text-[10px] tracking-[0.24em] text-[#244FDC] uppercase">
                {settings.artistName} · {artwork.year}
              </p>
              <h1 className="font-serif mt-2.5 text-4xl leading-[1.06] font-light text-[#171717] sm:text-5xl">
                {artwork.title}
              </h1>
              <p className="mt-2 font-sans text-sm text-[#171717]/70">
                {artwork.medium}
                {artwork.category ? ` · ${artwork.category}` : ''}
              </p>
            </div>

            {/* Price Line */}
            <div className="border-y border-[#171717]/20 py-5">
              <p className="font-mono text-[10px] tracking-[0.2em] text-[#A7A19A] uppercase">
                {isSold
                  ? 'Availability'
                  : artwork.isProvisional
                    ? artwork.status === 'print_edition'
                      ? 'Estimated Archival Edition Price'
                      : 'Estimated Studio Price (Unframed)'
                    : artwork.status === 'print_edition'
                      ? 'Archival Edition Price'
                      : 'Original Artwork Price (Unframed)'}
              </p>
              <p className="font-serif mt-1 text-4xl font-normal text-[#171717]">
                {isSold
                  ? 'Private Collection'
                  : artwork.isProvisional
                    ? `Est. ${formatINR(activeBasePrice)}`
                    : formatINR(activeBasePrice)}
              </p>
              {artwork.isProvisional && (
                <p className="mt-1.5 font-mono text-[10px] tracking-[0.12em] text-[#77716A] uppercase">
                  Estimated price &amp; dimensions — details confirmed on inquiry
                </p>
              )}
            </div>

            {/* Print Size Selector OR Locked Original Dimensions */}
            {artwork.status === 'print_edition' &&
            artwork.printSizes &&
            artwork.printSizes.length > 0 ? (
              <div className="space-y-2.5">
                <label className="block font-mono text-[10px] tracking-[0.2em] text-[#171717]/70 uppercase">
                  Select Edition Size
                </label>
                <div className="space-y-2">
                  {artwork.printSizes.map((size) => {
                    const active = selectedPrintOption?.id === size.id;
                    return (
                      <button
                        key={size.id}
                        type="button"
                        onClick={() => handlePrintSizeChange(size.id)}
                        aria-pressed={active}
                        className={`flex w-full items-center justify-between border px-4 py-3 text-xs transition-colors ${
                          active
                            ? 'border-[#171717] bg-white font-medium text-[#171717] ring-1 ring-[#171717]'
                            : 'border-[#171717]/20 bg-[#F4EBDD]/60 text-[#171717]/75 hover:border-[#244FDC]'
                        }`}
                      >
                        <span>{size.label}</span>
                        <span className="font-mono text-[#171717]">
                          {formatINR(size.priceINR)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between font-mono text-xs">
                <span className="tracking-[0.16em] text-[#A7A19A] uppercase">Dimensions</span>
                <span className="text-[#171717]">
                  {formatDimensions(
                    artwork.widthInches,
                    artwork.heightInches,
                    artwork.depthInches
                  )}
                </span>
              </div>
            )}

            {/* Artistic Story */}
            <div className="space-y-2.5">
              <h2 className="font-mono text-[10px] tracking-[0.22em] text-[#A7A19A] uppercase">
                Studio Note
              </h2>
              <p className="text-sm leading-[1.85] text-[#171717]">{artwork.description}</p>
            </div>

            {/* Provenance */}
            <div className="border-t border-[#171717]/15 pt-4 text-xs">
              <span className="font-mono tracking-[0.2em] text-[#A7A19A] uppercase">
                Provenance
              </span>
              <p className="mt-1.5 leading-relaxed text-[#171717]/75">{artwork.provenance}</p>
              {artwork.isProvisional && (
                <p className="mt-2 font-mono text-[10px] tracking-[0.12em] text-[#77716A] uppercase">
                  Dimensions &amp; pricing note: provisional studio details confirmed on direct inquiry.
                </p>
              )}
            </div>

            {/* Preserved Optional Framing Summary */}
            {selectedFrame && (
              <div className="space-y-2 border-l-2 border-[#244FDC] bg-[#E8DFD0] p-4 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-[10px] tracking-[0.18em] text-[#244FDC] uppercase">
                      Optional Framing Selected
                    </p>
                    <p className="mt-1 font-medium text-[#171717]">
                      {selectedFrame.name} ({selectedFrame.sku})
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={clearFrameSelection}
                    className="inline-flex items-center gap-1 font-mono text-[10px] text-[#171717]/70 uppercase hover:text-[#B94E35]"
                    aria-label="Remove optional frame"
                  >
                    <X className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
                <div className="flex justify-between text-[#171717]/70">
                  <span>
                    {isSold
                      ? 'Artwork / Commission Quote'
                      : selectedPrintOption
                        ? 'Archival Print'
                        : 'Original Artwork'}
                  </span>
                  <span className="font-mono text-[#171717]">
                    {isSold ? 'Discussed with Artist' : formatINR(breakdown.artworkBasePriceINR)}
                  </span>
                </div>
                <div className="flex justify-between text-[#171717]/70">
                  <span>
                    Optional Framing ({formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)})
                  </span>
                  <span className="font-mono text-[#171717]">
                    +{formatINR(breakdown.framingSubtotalINR)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-[#171717]/15 pt-2 font-medium text-[#171717]">
                  <span>{isSold ? 'Estimated Framing Reference' : 'Total Estimated Price'}</span>
                  <span className="font-mono">{formatINR(breakdown.totalPriceINR)}</span>
                </div>
              </div>
            )}

            {/* Primary & Secondary Actions */}
            <div className="space-y-3 pt-2">
              <button
                type="button"
                onClick={() => setInquiryOpen(true)}
                className="flex w-full items-center justify-center gap-2.5 bg-[#171717] px-6 py-4 font-mono text-[11px] font-medium tracking-[0.2em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#B94E35]"
              >
                {isSold ? (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Inquire About Similar Commission or Print
                  </>
                ) : (
                  'Inquire About Artwork'
                )}
              </button>

              <button
                type="button"
                onClick={openFramingStudio}
                className="flex w-full items-center justify-center gap-2.5 border border-[#244FDC]/45 bg-transparent px-6 py-4 font-mono text-[11px] font-medium tracking-[0.2em] text-[#244FDC] uppercase transition-colors hover:border-[#244FDC] hover:bg-[#244FDC] hover:text-[#F4EBDD]"
              >
                {selectedFrame ? 'Modify Frame Preview' : 'Customize Frame'}
              </button>

              <p className="font-hand pt-1 text-center text-lg text-[#171717]/70">
                available unframed directly from the studio, or custom framed in our atelier
              </p>
            </div>
          </div>
        </div>

        {/* Previous / Next Artwork Navigation */}
        {(prevArtwork || nextArtwork) && (
          <nav
            aria-label="Artwork archive navigation"
            className="mt-16 grid gap-4 border-y border-[#171717]/20 py-5 sm:grid-cols-3 sm:items-center"
          >
            <div className="min-w-0">
              {prevArtwork ? (
                <Link
                  to={`/artwork/${prevArtwork.slug}`}
                  className="group inline-flex max-w-full items-center gap-2 font-mono text-[11px] tracking-[0.14em] text-[#171717] uppercase transition-colors hover:text-[#B94E35]"
                >
                  <ArrowLeft className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:-translate-x-0.5" />
                  <span className="truncate">Previous: {prevArtwork.title}</span>
                </Link>
              ) : (
                <span className="font-mono text-[10px] tracking-[0.16em] text-[#A7A19A] uppercase">
                  First Exhibition Plate
                </span>
              )}
            </div>

            <div className="text-left font-mono text-[10px] tracking-[0.2em] text-[#A7A19A] uppercase sm:text-center">
              Plate {String(Math.max(1, currentPosition + 1)).padStart(2, '0')} of{' '}
              {String(allArtworks.length).padStart(2, '0')}
            </div>

            <div className="min-w-0 sm:text-right">
              {nextArtwork ? (
                <Link
                  to={`/artwork/${nextArtwork.slug}`}
                  className="group inline-flex max-w-full items-center gap-2 font-mono text-[11px] tracking-[0.14em] text-[#171717] uppercase transition-colors hover:text-[#244FDC]"
                >
                  <span className="truncate">Next: {nextArtwork.title}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
                </Link>
              ) : (
                <span className="font-mono text-[10px] tracking-[0.16em] text-[#A7A19A] uppercase">
                  Final Exhibition Plate
                </span>
              )}
            </div>
          </nav>
        )}

        {/* More from the Exhibition */}
        {relatedArtworks.length > 0 && (
          <section
            aria-labelledby="more-exhibition-heading"
            className="mt-16"
          >
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="font-mono text-[10px] tracking-[0.24em] text-[#244FDC] uppercase">
                  Exhibition Archive
                </p>
                <h2
                  id="more-exhibition-heading"
                  className="font-serif mt-1 text-3xl font-light text-[#171717] sm:text-4xl"
                >
                  More from the Exhibition
                </h2>
              </div>
              <Link
                to="/#collection"
                className="font-mono text-[11px] tracking-[0.18em] text-[#171717] uppercase underline decoration-[#B94E35] decoration-2 underline-offset-4 hover:text-[#B94E35]"
              >
                Full Collection →
              </Link>
            </div>

            <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-3">
              {relatedArtworks.map((rel) => (
                <article key={rel.id} className="group flex flex-col">
                  <Link
                    to={`/artwork/${rel.slug}`}
                    className="flex aspect-[4/5] items-center justify-center overflow-hidden bg-[#E8DFD0] p-6 transition-colors duration-300 group-hover:bg-[#E1D6C4]"
                  >
                    <ArtworkImage
                      artwork={rel}
                      className="max-h-full w-auto max-w-full shadow-[0_18px_40px_rgba(23,23,23,0.14)] transition-transform duration-500 group-hover:scale-[1.02]"
                    />
                  </Link>
                  <div className="mt-3.5 border-t border-[#171717]/15 pt-3">
                    <p className="font-mono text-[10px] tracking-[0.16em] text-[#A7A19A] uppercase">
                      {rel.medium} · {rel.year}
                    </p>
                    <h3 className="font-serif mt-1 text-2xl font-light text-[#171717]">
                      <Link
                        to={`/artwork/${rel.slug}`}
                        className="transition-colors hover:text-[#244FDC]"
                      >
                        {rel.title}
                      </Link>
                    </h3>
                    <Link
                      to={`/artwork/${rel.slug}`}
                      className="mt-2 inline-flex items-center gap-1 font-mono text-[10px] tracking-[0.16em] text-[#171717] uppercase underline decoration-[#171717]/30 underline-offset-4 hover:text-[#B94E35]"
                    >
                      View Artwork →
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}
        </>
      ) : (
        /* ================================================================= */
        /* VIEW 2: SPECIALIST CONSERVATION & FRAMING ATELIER                 */
        /* ================================================================= */
        <div id="framing-studio" className="grid gap-8 lg:grid-cols-12 lg:items-start lg:gap-12">
          {/* LEFT STAGE: PREVIEW (compact & sticky on mobile, full tall sticky on desktop) */}
          <div className="sticky top-20 z-20 -mx-5 min-w-0 space-y-2.5 border-b border-[#171717]/15 bg-[#F4EBDD]/96 px-5 pt-2 pb-3 backdrop-blur-sm sm:-mx-8 sm:space-y-3 sm:px-8 lg:sticky lg:top-24 lg:z-auto lg:mx-0 lg:col-span-7 lg:space-y-4 lg:border-b-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#171717]/15 pb-2.5 sm:gap-3 sm:pb-3">
              <div
                className="flex items-center gap-4 sm:gap-6"
                role="tablist"
                aria-label="Preview viewing mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === '2d'}
                  onClick={() => handlePreviewModeChange('2d')}
                  className={`relative inline-flex min-h-[36px] items-center gap-1.5 py-1.5 font-mono text-[10px] tracking-[0.15em] uppercase transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC] sm:text-[11px] sm:tracking-[0.18em] ${
                    previewMode === '2d'
                      ? 'font-medium text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[#244FDC]'
                      : 'text-[#171717]/60 hover:text-[#171717]'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  2D Studio
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === '3d'}
                  onClick={() => handlePreviewModeChange('3d')}
                  className={`relative inline-flex min-h-[36px] items-center gap-1.5 py-1.5 font-mono text-[10px] tracking-[0.15em] uppercase transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC] sm:text-[11px] sm:tracking-[0.18em] ${
                    previewMode === '3d'
                      ? 'font-medium text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[#244FDC]'
                      : 'text-[#171717]/60 hover:text-[#171717]'
                  }`}
                >
                  <Box className="h-3.5 w-3.5" />
                  3D Depth
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === 'room'}
                  onClick={() => handlePreviewModeChange('room')}
                  className={`relative inline-flex min-h-[36px] items-center gap-1.5 py-1.5 font-mono text-[10px] tracking-[0.15em] uppercase transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC] sm:text-[11px] sm:tracking-[0.18em] ${
                    previewMode === 'room'
                      ? 'font-medium text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[#244FDC]'
                      : 'text-[#171717]/60 hover:text-[#171717]'
                  }`}
                >
                  <Home className="h-3.5 w-3.5" />
                  Room Preview
                </button>
              </div>

              <div className="flex items-center gap-3">
                <span className="font-mono text-[10px] text-[#171717]/70 sm:text-[11px]">
                  OUTER:{' '}
                  <strong className="font-medium text-[#171717]">
                    {formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => setMobilePreviewExpanded((prev) => !prev)}
                  aria-label={mobilePreviewExpanded ? 'Compact preview' : 'Expand preview'}
                  aria-pressed={mobilePreviewExpanded}
                  className="inline-flex min-h-[32px] items-center gap-1 border border-[#171717]/20 bg-white/80 px-2 py-1 font-mono text-[10px] tracking-[0.1em] text-[#171717] uppercase focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC] lg:hidden"
                >
                  {mobilePreviewExpanded ? (
                    <>
                      <Minimize2 className="h-3 w-3" />
                      Compact
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3 w-3" />
                      Expand
                    </>
                  )}
                </button>
              </div>
            </div>

            {previewMode === '2d' && (
              <ArtworkFramePreview
                artwork={artwork}
                artWidthInches={activeArtWidth}
                artHeightInches={activeArtHeight}
                frame={selectedFrame}
                matboardWidth={matboardWidth}
                matboardColor={matboardColor}
                glazingId={glazingId}
                className={
                  mobilePreviewExpanded
                    ? 'h-[340px] sm:h-[420px] lg:h-[540px]'
                    : 'h-[205px] sm:h-[290px] lg:h-[540px]'
                }
              />
            )}

            {previewMode === '3d' && (
              <Suspense
                fallback={
                  <div
                    className={`flex items-center justify-center border border-[#171717]/15 bg-[#E8DFD0] font-mono text-[11px] tracking-[0.2em] text-[#171717]/60 uppercase ${
                      mobilePreviewExpanded
                        ? 'h-[340px] sm:h-[420px] lg:h-[540px]'
                        : 'h-[205px] sm:h-[290px] lg:h-[540px]'
                    }`}
                  >
                    Preparing 3D Profile Inspection...
                  </div>
                }
              >
                <LazyFrame3DViewer
                  artwork={artwork}
                  artWidthInches={activeArtWidth}
                  artHeightInches={activeArtHeight}
                  frame={selectedFrame}
                  matboardWidth={matboardWidth}
                  matboardColor={matboardColor}
                  glazingId={glazingId}
                  className={
                    mobilePreviewExpanded
                      ? 'h-[340px] sm:h-[420px] lg:h-[540px]'
                      : 'h-[205px] sm:h-[290px] lg:h-[540px]'
                  }
                />
              </Suspense>
            )}

            {previewMode === 'room' && (
              <GalleryRoom
                artwork={artwork}
                artWidthInches={activeArtWidth}
                artHeightInches={activeArtHeight}
                frame={selectedFrame}
                matboardWidth={matboardWidth}
                matboardColor={matboardColor}
                outerWidthInches={breakdown.outerWidthInches}
                outerHeightInches={breakdown.outerHeightInches}
                className={
                  mobilePreviewExpanded
                    ? 'h-[340px] sm:h-[420px] lg:h-[540px]'
                    : 'h-[205px] sm:h-[290px] lg:h-[540px]'
                }
              />
            )}
          </div>

          {/* RIGHT ATELIER CONTROLS */}
          <div className="min-w-0 space-y-7 lg:col-span-5">
            <div>
              <p className="font-mono text-[10px] tracking-[0.24em] text-[#B94E35] uppercase">
                {settings.artistName} · {artwork.year}
              </p>
              <h1 className="font-serif mt-2 text-3xl font-light text-[#171717] sm:text-4xl">
                {artwork.title}
              </h1>
              <p className="mt-1 font-mono text-xs text-[#171717]/65">
                {artwork.medium} ·{' '}
                {formatDimensions(activeArtWidth, activeArtHeight, artwork.depthInches)}
              </p>
            </div>

            {artwork.status === 'print_edition' &&
              artwork.printSizes &&
              artwork.printSizes.length > 0 && (
                <div className="space-y-2 border-t border-[#171717]/15 pt-4">
                  <label className="block font-mono text-[10px] tracking-[0.2em] text-[#A7A19A] uppercase">
                    Edition Size
                  </label>
                  <div className="grid gap-2">
                    {artwork.printSizes.map((size) => {
                      const active = selectedPrintOption?.id === size.id;
                      return (
                        <button
                          key={size.id}
                          type="button"
                          onClick={() => handlePrintSizeChange(size.id)}
                          aria-pressed={active}
                          className={`flex items-center justify-between border px-3.5 py-2.5 text-xs transition-colors ${
                            active
                              ? 'border-[#171717] bg-white font-medium text-[#171717]'
                              : 'border-[#171717]/20 bg-[#F4EBDD]/60 text-[#171717]/75 hover:border-[#244FDC]'
                          }`}
                        >
                          <span>{size.label}</span>
                          <span className="font-mono text-[#171717]">
                            {formatINR(size.priceINR)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

            <FrameSelector
              frames={frames}
              selectedFrameId={selectedFrameId}
              isStretchedCanvas={artwork.isStretchedCanvas}
              onSelect={handleSelectFrame}
            />

            <MatboardSelector
              selectedFrame={selectedFrame}
              matboardWidth={matboardWidth}
              matboardColor={matboardColor}
              onWidthChange={handleMatboardWidthChange}
              onColorChange={handleMatboardColorChange}
            />

            <GlazingSelector
              selectedFrame={selectedFrame}
              isStretchedCanvas={artwork.isStretchedCanvas}
              glazingId={glazingId}
              onSelect={handleGlazingChange}
            />

            <div ref={quotationRef}>
              <QuotationPanel
                artwork={artwork}
                selectedFrame={selectedFrame}
                matboardWidth={matboardWidth}
                glazingLabel={glazingOption.label}
                selectedPrintLabel={selectedPrintOption?.label}
                breakdown={breakdown}
                onInquire={() => setInquiryOpen(true)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Mobile Sticky Bottom Bar inside Framing Atelier (hidden automatically when QuotationPanel is in view) */}
      {isFramingStudioOpen && !quotationInView && !inquiryOpen && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#171717]/20 bg-[#F4EBDD]/96 px-5 py-3 shadow-[0_-8px_24px_rgba(23,23,23,0.08)] backdrop-blur-sm lg:hidden">
          <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] tracking-[0.16em] text-[#171717]/70 uppercase">
                {selectedFrame
                  ? isSold
                    ? `Framing · ${formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)}`
                    : `Total · ${formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)}`
                  : isSold
                    ? 'Private Collection'
                    : 'Unframed Artwork'}
              </p>
              <p className="font-serif text-2xl font-normal text-[#171717]">
                {isSold && !selectedFrame ? 'Private Collection' : formatINR(breakdown.totalPriceINR)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setInquiryOpen(true)}
              className="inline-flex items-center gap-1.5 bg-[#171717] px-5 py-3 font-mono text-[11px] font-medium tracking-[0.18em] text-[#F4EBDD] uppercase hover:bg-[#B94E35]"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              {isSold ? 'Commission' : 'Inquire'}
            </button>
          </div>
        </div>
      )}
    </div>

    {/* Fullscreen Museum Artwork Lightbox */}
    {lightboxOpen && (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${artwork.title} — Fullscreen Artwork View`}
        onClick={() => setLightboxOpen(false)}
        className="fixed inset-0 z-50 flex flex-col justify-between bg-[#171717]/95 p-4 text-[#F4EBDD] sm:p-8"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="mx-auto flex w-full max-w-[1400px] items-center justify-between gap-4 border-b border-[#F4EBDD]/15 pb-3"
        >
          <div className="min-w-0">
            <p className="truncate font-serif text-xl font-light text-[#F4EBDD] sm:text-2xl">
              {artwork.title}
            </p>
            <p className="font-mono text-[10px] tracking-[0.18em] text-[#F4EBDD]/65 uppercase">
              {artwork.medium} · {formatDimensions(activeArtWidth, activeArtHeight)}
            </p>
          </div>
          <button
            ref={lightboxCloseRef}
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label="Close fullscreen artwork view"
            className="inline-flex shrink-0 items-center gap-2 border border-[#F4EBDD]/30 px-3.5 py-2 font-mono text-[11px] tracking-[0.18em] text-[#F4EBDD] uppercase hover:border-[#B94E35] hover:bg-[#B94E35]"
          >
            <X className="h-4 w-4" />
            Close
          </button>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-hidden py-4">
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-full max-w-full items-center justify-center"
          >
            <ArtworkImage
              artwork={artwork}
              priority
              className="max-h-[78vh] max-w-[92vw]"
              imgClassName="max-h-[78vh] max-w-[92vw] w-auto h-auto object-contain"
            />
          </div>
        </div>

        <p
          onClick={(e) => e.stopPropagation()}
          className="text-center font-mono text-[10px] tracking-[0.2em] text-[#F4EBDD]/55 uppercase"
        >
          Press Escape or tap backdrop to return
        </p>
      </div>
    )}

    <InquiryModal
      key={artwork.id}
      isOpen={inquiryOpen}
      onClose={() => setInquiryOpen(false)}
      artwork={artwork}
      artWidthInches={activeArtWidth}
      artHeightInches={activeArtHeight}
      selectedPrintLabel={selectedPrintOption?.label}
      selectedFrame={selectedFrame}
      matboardWidth={matboardWidth}
      matboardColorLabel={matColorOption.label}
      glazingLabel={glazingOption.label}
      breakdown={breakdown}
      whatsappNumber={settings.whatsappNumber}
    />
  </>
  );
}
