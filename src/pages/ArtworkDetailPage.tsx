import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Box,
  Eye,
  Home,
  MessageCircle,
  Sparkles,
  X,
} from 'lucide-react';
import { artworkService } from '../services/artworkService';
import { frameService } from '../services/frameService';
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
  available: { label: 'Available Original', dot: 'bg-[#E34832]', text: 'text-[#E34832]' },
  sold: { label: 'Sold · Private Collection', dot: 'bg-[#A7A19A]', text: 'text-[#A7A19A]' },
  print_edition: { label: 'Signed Archival Edition', dot: 'bg-[#244FDC]', text: 'text-[#244FDC]' },
} as const;

export function ArtworkDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { settings } = useArtistSettings();

  const artwork = useMemo(() => (slug ? artworkService.getBySlug(slug) : null), [slug]);
  const frames = useMemo(() => frameService.list(), []);

  const isFramingStudioOpen = searchParams.get('customize') === 'frame';

  const [previewMode, setPreviewMode] = useState<PreviewMode>('2d');
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const [matboardWidth, setMatboardWidth] = useState<MatboardWidthInches>(0);
  const [matboardColor, setMatboardColor] = useState<MatboardColorId>('museum-white');
  const [glazingId, setGlazingId] = useState<GlazingOptionId>('none');
  const [selectedPrintSizeId, setSelectedPrintSizeId] = useState<string | undefined>(undefined);
  const [inquiryOpen, setInquiryOpen] = useState(false);

  useEffect(() => {
    if (!artwork) return;
    setPreviewMode('2d');
    setSelectedFrameId(null);
    setMatboardWidth(0);
    setGlazingId('none');
    setInquiryOpen(false);

    if (artwork.status === 'print_edition' && artwork.printSizes && artwork.printSizes.length > 0) {
      setSelectedPrintSizeId(artwork.printSizes[1]?.id ?? artwork.printSizes[0].id);
    } else {
      setSelectedPrintSizeId(undefined);
    }
  }, [artwork?.id]);

  const selectedPrintOption = useMemo(() => {
    if (!artwork || artwork.status !== 'print_edition' || !artwork.printSizes?.length) {
      return null;
    }
    return (
      artwork.printSizes.find((p) => p.id === selectedPrintSizeId) ?? artwork.printSizes[0]
    );
  }, [artwork, selectedPrintSizeId]);

  const activeArtWidth = selectedPrintOption?.widthInches ?? artwork?.widthInches ?? 24;
  const activeArtHeight = selectedPrintOption?.heightInches ?? artwork?.heightInches ?? 24;
  const activeBasePrice = selectedPrintOption?.priceINR ?? artwork?.basePriceINR ?? 0;
  const isSoldArtwork = artwork?.status === 'sold';
  const quotableBasePrice = isSoldArtwork ? 0 : activeBasePrice;

  const selectedFrame = useMemo(
    () => frames.find((f) => f.id === selectedFrameId) ?? null,
    [frames, selectedFrameId]
  );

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

  if (!artwork) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-24 text-center">
        <h1 className="font-serif text-4xl font-light text-[#171717]">Artwork Not Found</h1>
        <p className="mt-3 text-sm text-[#171717]/70">
          This work may have been moved or removed from the studio archive.
        </p>
        <Link
          to="/"
          className="mt-8 inline-flex items-center gap-2 border-b-2 border-[#E34832] pb-1 font-mono text-[11px] tracking-[0.2em] uppercase"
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

  const openFramingStudio = () => {
    const next = new URLSearchParams(searchParams);
    next.set('customize', 'frame');
    setSearchParams(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const returnToArtworkDetails = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('customize');
    setSearchParams(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectFrame = (frameId: string | null) => {
    setSelectedFrameId(frameId);
    const nextFrame = frames.find((f) => f.id === frameId) ?? null;
    if (!nextFrame || nextFrame.isFloater) {
      setMatboardWidth(0);
    } else if (matboardWidth === 0 && !artwork.isStretchedCanvas) {
      setMatboardWidth(1.5);
    }
    if (!nextFrame) {
      setGlazingId('none');
    }
  };

  const clearFrameSelection = () => {
    setSelectedFrameId(null);
    setMatboardWidth(0);
    setGlazingId('none');
  };

  return (
    <div className="gallery-fade-in mx-auto max-w-[1400px] overflow-x-hidden px-5 pt-6 pb-24 sm:px-8 lg:px-12 lg:py-10">
      {/* Top Exhibition Index Bar */}
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-[#171717]/15 pb-4">
        {isFramingStudioOpen ? (
          <button
            type="button"
            onClick={returnToArtworkDetails}
            className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.2em] text-[#171717] uppercase transition-colors hover:text-[#E34832]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Artwork Details
          </button>
        ) : (
          <Link
            to="/"
            className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.2em] text-[#171717]/75 uppercase transition-colors hover:text-[#E34832]"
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
                <ArtworkImage
                  artwork={artwork}
                  priority
                  className="max-h-[580px] w-auto max-w-full shadow-[0_28px_64px_rgba(23,23,23,0.2)]"
                />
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
                        onClick={() => setSelectedPrintSizeId(size.id)}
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
                    className="inline-flex items-center gap-1 font-mono text-[10px] text-[#171717]/70 uppercase hover:text-[#E34832]"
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
                className="flex w-full items-center justify-center gap-2.5 bg-[#171717] px-6 py-4 font-mono text-[11px] font-medium tracking-[0.2em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#E34832]"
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
      ) : (
        /* ================================================================= */
        /* VIEW 2: SPECIALIST CONSERVATION & FRAMING ATELIER                 */
        /* ================================================================= */
        <div id="framing-studio" className="grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
          {/* LEFT STAGE: PREVIEW */}
          <div className="min-w-0 space-y-4 lg:sticky lg:top-24 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#171717]/15 pb-3">
              <div
                className="flex items-center gap-6"
                role="tablist"
                aria-label="Preview viewing mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={previewMode === '2d'}
                  onClick={() => setPreviewMode('2d')}
                  className={`relative inline-flex items-center gap-1.5 py-1.5 font-mono text-[11px] tracking-[0.18em] uppercase transition-colors ${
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
                  onClick={() => setPreviewMode('3d')}
                  className={`relative inline-flex items-center gap-1.5 py-1.5 font-mono text-[11px] tracking-[0.18em] uppercase transition-colors ${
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
                  onClick={() => setPreviewMode('room')}
                  className={`relative inline-flex items-center gap-1.5 py-1.5 font-mono text-[11px] tracking-[0.18em] uppercase transition-colors ${
                    previewMode === 'room'
                      ? 'font-medium text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[#244FDC]'
                      : 'text-[#171717]/60 hover:text-[#171717]'
                  }`}
                >
                  <Home className="h-3.5 w-3.5" />
                  Room Preview
                </button>
              </div>

              <span className="font-mono text-[11px] text-[#171717]/70">
                OUTER:{' '}
                <strong className="font-medium text-[#171717]">
                  {formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)}
                </strong>
              </span>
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
              />
            )}

            {previewMode === '3d' && (
              <Suspense
                fallback={
                  <div className="flex h-[340px] items-center justify-center border border-[#171717]/15 bg-[#E8DFD0] font-mono text-[11px] tracking-[0.2em] text-[#171717]/60 uppercase sm:h-[460px] lg:h-[540px]">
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
              />
            )}
          </div>

          {/* RIGHT ATELIER CONTROLS */}
          <div className="min-w-0 space-y-7 lg:col-span-5">
            <div>
              <p className="font-mono text-[10px] tracking-[0.24em] text-[#E34832] uppercase">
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
                          onClick={() => setSelectedPrintSizeId(size.id)}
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
              onWidthChange={setMatboardWidth}
              onColorChange={setMatboardColor}
            />

            <GlazingSelector
              selectedFrame={selectedFrame}
              isStretchedCanvas={artwork.isStretchedCanvas}
              glazingId={glazingId}
              onSelect={setGlazingId}
            />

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
      )}

      {/* Mobile Sticky Bottom Bar inside Framing Atelier */}
      {isFramingStudioOpen && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#171717]/20 bg-[#F4EBDD]/95 px-5 py-3 backdrop-blur-sm lg:hidden">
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
              className="inline-flex items-center gap-1.5 bg-[#171717] px-5 py-3 font-mono text-[11px] font-medium tracking-[0.18em] text-[#F4EBDD] uppercase hover:bg-[#E34832]"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              {isSold ? 'Commission' : 'Inquire'}
            </button>
          </div>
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
    </div>
  );
}
