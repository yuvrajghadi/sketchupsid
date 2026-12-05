import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Box,
  Eye,
  Frame,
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

const STATUS_COPY = {
  available: 'Available Original',
  sold: 'Sold · Private Collection',
  print_edition: 'Signed Archival Edition',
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

  const selectedFrame = useMemo(
    () => frames.find((f) => f.id === selectedFrameId) ?? null,
    [frames, selectedFrameId]
  );

  const breakdown = useMemo(
    () =>
      calculateFramingQuotation({
        artworkBasePriceINR: activeBasePrice,
        artWidthInches: activeArtWidth,
        artHeightInches: activeArtHeight,
        frame: selectedFrame,
        matboardWidthInches: matboardWidth,
        glazingId,
      }),
    [activeBasePrice, activeArtWidth, activeArtHeight, selectedFrame, matboardWidth, glazingId]
  );

  const jsonLd = useMemo(() => {
    if (!artwork) return null;
    return {
      '@context': 'https://schema.org',
      '@type': 'VisualArtwork',
      name: artwork.title,
      artMedium: artwork.medium,
      artform: artwork.status === 'print_edition' ? 'Archival Fine Art Print' : 'Original Painting',
      dateCreated: String(artwork.year),
      width: `${activeArtWidth} in`,
      height: `${activeArtHeight} in`,
      description: artwork.description,
      image: artwork.imageUrl,
      creator: {
        '@type': 'Person',
        name: settings.artistName,
      },
      offers: {
        '@type': 'Offer',
        priceCurrency: 'INR',
        price: activeBasePrice,
        availability:
          artwork.status === 'sold'
            ? 'https://schema.org/SoldOut'
            : 'https://schema.org/InStock',
      },
    };
  }, [artwork, activeArtWidth, activeArtHeight, activeBasePrice, settings.artistName]);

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
        <h1 className="font-display text-4xl font-light text-[#18181B]">Artwork Not Found</h1>
        <p className="mt-3 text-sm text-[#77716A]">
          This work may have been moved or removed from the studio archive.
        </p>
        <Link
          to="/"
          className="mt-8 inline-flex items-center gap-2 border-b border-[#18181B] pb-1 text-[11px] tracking-[0.2em] uppercase hover:border-[#B08D57]"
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
    <div className="gallery-fade-in mx-auto max-w-[1380px] px-5 pt-6 pb-28 sm:px-8 lg:px-12 lg:py-10">
      {/* Minimalist Top Bar */}
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E3DC] pb-4">
        {isFramingStudioOpen ? (
          <button
            type="button"
            onClick={returnToArtworkDetails}
            className="inline-flex items-center gap-2 text-[11px] tracking-[0.2em] text-[#18181B] uppercase transition-colors hover:text-[#8C6D3F]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Artwork Details
          </button>
        ) : (
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-[11px] tracking-[0.2em] text-[#77716A] uppercase transition-colors hover:text-[#18181B]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Exhibition Archive
          </Link>
        )}

        <div className="flex items-center gap-4 text-[10px] tracking-[0.22em] uppercase">
          {isFramingStudioOpen && (
            <span className="text-[#B08D57]">Conservation &amp; Framing Atelier</span>
          )}
          <span
            className={
              artwork.status === 'available'
                ? 'text-[#8C6D3F]'
                : artwork.status === 'print_edition'
                  ? 'text-[#18181B]'
                  : 'text-[#77716A]'
            }
          >
            {STATUS_COPY[artwork.status]}
          </span>
        </div>
      </div>

      {/* =================================================================== */}
      {/* VIEW 1: PRIVATE VIEWING ROOM (ARTWORK DETAIL PAGE)                  */}
      {/* =================================================================== */}
      {!isFramingStudioOpen ? (
        <div className="grid gap-12 lg:grid-cols-12 lg:items-start lg:gap-16">
          {/* Monumental Unframed Painting Stage */}
          <div className="lg:col-span-7">
            <div className="bg-[#F2EDE4] p-6 sm:p-12 lg:p-16">
              <div className="flex items-center justify-center">
                <ArtworkImage
                  artwork={artwork}
                  priority
                  className="max-h-[580px] w-auto max-w-full shadow-[0_28px_64px_rgba(24,24,27,0.18)]"
                />
              </div>
            </div>
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#77716A]">
              <span>
                {artwork.isStretchedCanvas
                  ? `Stretched canvas · ${artwork.depthInches}" profile depth`
                  : `Archival cotton rag · ${artwork.depthInches}" thickness`}
              </span>
              <span>
                {formatDimensions(activeArtWidth, activeArtHeight, artwork.depthInches)}
              </span>
            </div>
          </div>

          {/* Curatorial Dossier & Actions */}
          <div className="space-y-7 lg:col-span-5 lg:pt-2">
            <div>
              <p className="text-[10px] tracking-[0.24em] text-[#B08D57] uppercase">
                {settings.artistName} · {artwork.year}
              </p>
              <h1 className="font-display mt-2.5 text-4xl leading-[1.1] font-light text-[#18181B] sm:text-5xl">
                {artwork.title}
              </h1>
              <p className="mt-2 text-sm text-[#77716A]">{artwork.medium}</p>
            </div>

            {/* Price Line */}
            <div className="border-y border-[#E7E3DC] py-5">
              <p className="text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
                {isSold
                  ? 'Status'
                  : artwork.status === 'print_edition'
                    ? 'Archival Edition Price'
                    : 'Original Artwork Price (Unframed)'}
              </p>
              <p className="font-display mt-1 text-3xl font-normal text-[#18181B]">
                {isSold ? 'Private Collection' : formatINR(activeBasePrice)}
              </p>
            </div>

            {/* Print Size Selector OR Locked Dimensions */}
            {artwork.status === 'print_edition' &&
            artwork.printSizes &&
            artwork.printSizes.length > 0 ? (
              <div className="space-y-2.5">
                <label className="block text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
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
                            ? 'border-[#18181B] bg-white font-medium text-[#18181B]'
                            : 'border-[#E7E3DC] bg-[#FAF9F6] text-[#77716A] hover:border-[#B08D57]'
                        }`}
                      >
                        <span>{size.label}</span>
                        <span className="text-[#18181B]">{formatINR(size.priceINR)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between text-xs">
                <span className="tracking-[0.16em] text-[#77716A] uppercase">Dimensions</span>
                <span className="text-[#18181B]">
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
              <h2 className="text-[10px] tracking-[0.22em] text-[#77716A] uppercase">
                Curatorial Note
              </h2>
              <p className="text-sm leading-[1.8] text-[#18181B]">{artwork.description}</p>
            </div>

            {/* Provenance */}
            <div className="border-t border-[#E7E3DC] pt-4 text-xs">
              <span className="tracking-[0.2em] text-[#77716A] uppercase">Provenance</span>
              <p className="mt-1.5 leading-relaxed text-[#77716A]">{artwork.provenance}</p>
            </div>

            {/* Preserved Optional Framing Summary (only when user selected a frame in the Atelier) */}
            {selectedFrame && (
              <div className="space-y-2 border-l-2 border-[#B08D57] bg-[#F3EFE7] p-4 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[10px] tracking-[0.18em] text-[#8C6D3F] uppercase">
                      Optional Framing Selected
                    </p>
                    <p className="mt-1 font-medium text-[#18181B]">
                      {selectedFrame.name} ({selectedFrame.sku})
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={clearFrameSelection}
                    className="inline-flex items-center gap-1 text-[11px] text-[#77716A] hover:text-[#18181B]"
                    aria-label="Remove optional frame"
                  >
                    <X className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
                <div className="flex justify-between text-[#77716A]">
                  <span>Original Artwork</span>
                  <span className="text-[#18181B]">{formatINR(breakdown.artworkBasePriceINR)}</span>
                </div>
                <div className="flex justify-between text-[#77716A]">
                  <span>
                    Optional Framing ({formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)})
                  </span>
                  <span className="text-[#18181B]">+{formatINR(breakdown.framingSubtotalINR)}</span>
                </div>
                <div className="flex justify-between border-t border-[#E7E3DC] pt-2 font-medium text-[#18181B]">
                  <span>Total Estimated Price</span>
                  <span>{formatINR(breakdown.totalPriceINR)}</span>
                </div>
              </div>
            )}

            {/* Two Clear Actions */}
            <div className="space-y-3 pt-2">
              <button
                type="button"
                onClick={() => setInquiryOpen(true)}
                className="flex w-full items-center justify-center gap-2.5 bg-[#18181B] px-6 py-4 text-[11px] font-medium tracking-[0.2em] text-[#FAF9F6] uppercase transition-colors hover:bg-[#B08D57]"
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

              <button
                type="button"
                onClick={openFramingStudio}
                className="flex w-full items-center justify-center gap-2.5 border border-[#18181B]/30 bg-transparent px-6 py-4 text-[11px] font-medium tracking-[0.2em] text-[#18181B] uppercase transition-colors hover:border-[#18181B] hover:bg-white"
              >
                <Frame className="h-4 w-4 text-[#B08D57]" />
                {selectedFrame ? 'Modify Frame Preview' : 'Customize Frame'}
              </button>

              <p className="pt-1 text-center text-[11px] text-[#77716A]">
                Framing is optional—acquire unframed directly or visit the conservation atelier.
              </p>
            </div>
          </div>
        </div>
      ) : (
        /* ================================================================= */
        /* VIEW 2: CONSERVATION & FRAMING ATELIER                            */
        /* ================================================================= */
        <div id="framing-studio" className="grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
          {/* LEFT STAGE: LARGE PREVIEW STAGE */}
          <div className="space-y-4 lg:sticky lg:top-24 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E3DC] pb-3">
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
                  className={`relative inline-flex items-center gap-1.5 py-1.5 text-[11px] tracking-[0.18em] uppercase transition-colors ${
                    previewMode === '2d'
                      ? 'font-medium text-[#18181B] after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-[#B08D57]'
                      : 'text-[#77716A] hover:text-[#18181B]'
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
                  className={`relative inline-flex items-center gap-1.5 py-1.5 text-[11px] tracking-[0.18em] uppercase transition-colors ${
                    previewMode === '3d'
                      ? 'font-medium text-[#18181B] after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-[#B08D57]'
                      : 'text-[#77716A] hover:text-[#18181B]'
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
                  className={`relative inline-flex items-center gap-1.5 py-1.5 text-[11px] tracking-[0.18em] uppercase transition-colors ${
                    previewMode === 'room'
                      ? 'font-medium text-[#18181B] after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-[#B08D57]'
                      : 'text-[#77716A] hover:text-[#18181B]'
                  }`}
                >
                  <Home className="h-3.5 w-3.5" />
                  Room Preview
                </button>
              </div>

              <span className="text-[11px] text-[#77716A]">
                Outer Framed:{' '}
                <strong className="font-medium text-[#18181B]">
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
                  <div className="flex h-[340px] items-center justify-center border border-[#E7E3DC] bg-[#EFECE5] text-[11px] tracking-[0.2em] text-[#77716A] uppercase sm:h-[480px] lg:h-[540px]">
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
          <div className="space-y-7 lg:col-span-5">
            <div>
              <p className="text-[10px] tracking-[0.24em] text-[#B08D57] uppercase">
                {settings.artistName} · {artwork.year}
              </p>
              <h1 className="font-display mt-2 text-3xl font-light text-[#18181B] sm:text-4xl">
                {artwork.title}
              </h1>
              <p className="mt-1 text-xs text-[#77716A]">
                {artwork.medium} ·{' '}
                {formatDimensions(activeArtWidth, activeArtHeight, artwork.depthInches)}
              </p>
            </div>

            {artwork.status === 'print_edition' &&
              artwork.printSizes &&
              artwork.printSizes.length > 0 && (
                <div className="space-y-2 border-t border-[#E7E3DC] pt-4">
                  <label className="block text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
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
                              ? 'border-[#18181B] bg-white font-medium text-[#18181B]'
                              : 'border-[#E7E3DC] bg-[#FAF9F6] text-[#77716A] hover:border-[#B08D57]'
                          }`}
                        >
                          <span>{size.label}</span>
                          <span className="text-[#18181B]">{formatINR(size.priceINR)}</span>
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

      {/* Mobile Sticky Bottom Bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E7E3DC] bg-[#FAF9F6]/95 px-5 py-3 backdrop-blur-sm lg:hidden">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
          <div>
            <p className="text-[10px] tracking-[0.16em] text-[#77716A] uppercase">
              {selectedFrame
                ? `Total · ${formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)}`
                : 'Unframed Artwork'}
            </p>
            <p className="font-display text-2xl font-normal text-[#18181B]">
              {isSold && !selectedFrame ? 'Private Collection' : formatINR(breakdown.totalPriceINR)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setInquiryOpen(true)}
            className="inline-flex items-center gap-1.5 bg-[#18181B] px-5 py-3 text-[11px] font-medium tracking-[0.18em] text-[#FAF9F6] uppercase hover:bg-[#B08D57]"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            {isSold ? 'Commission' : 'Inquire'}
          </button>
        </div>
      </div>

      <InquiryModal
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
