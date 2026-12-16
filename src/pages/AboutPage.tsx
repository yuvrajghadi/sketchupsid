import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, MapPin } from 'lucide-react';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { normalizeWhatsAppDigits } from '../services/leadService';

function getMonogram(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return (parts[0]?.slice(0, 2) || 'SG').toUpperCase();
}

export function AboutPage() {
  const { settings, loading, error, refresh } = useArtistSettings();
  const waDigits = normalizeWhatsAppDigits(settings.whatsappNumber);
  const monogram = getMonogram(settings.displayArtistName);
  const firstName = settings.displayArtistName.trim().split(/\s+/)[0] || settings.displayArtistName;

  useDocumentMeta({
    title: `About ${settings.displayArtistName} — ${settings.artistName}`,
    description: `The creative portfolio of artist ${settings.displayArtistName} (${settings.artistName}), showcasing original artwork, artistic expression, commissions, and optional custom framing.`,
    canonicalPath: '/about',
    siteName: settings.artistName,
    ogImage: settings.artistPortraitUrl || undefined,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: settings.displayArtistName,
      brand: {
        '@type': 'Brand',
        name: settings.artistName,
        slogan: settings.tagline,
      },
      description: settings.artistBiography,
      address: {
        '@type': 'PostalAddress',
        addressLocality: settings.location,
      },
    },
  });

  return (
    <div className="gallery-fade-in mx-auto max-w-[1400px] px-5 py-12 sm:px-8 sm:py-20 lg:px-12">
      {/* Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#171717]/20 pb-4 font-mono text-[10px] tracking-[0.24em] text-[#171717]/70 uppercase">
        <span>
          {settings.artistName} · Artist Profile
        </span>
        {loading && <span>Loading studio profile…</span>}
      </div>

      {error && (
        <div
          className="mt-6 flex flex-wrap items-center justify-between gap-3 border border-[#B94E35]/40 bg-white px-4 py-3 text-xs text-[#B94E35]"
          role="alert"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void refresh()}
            className="border border-[#171717] bg-[#171717] px-3 py-1 font-mono text-[10px] tracking-[0.14em] text-[#F4EBDD] uppercase"
          >
            Retry
          </button>
        </div>
      )}

      {/* Main Editorial Profile Grid */}
      <div className="mt-10 grid gap-12 lg:grid-cols-12 lg:items-start lg:gap-16">
        {/* Left Column: Portrait or Typographic SG Monogram + Studio Facts */}
        <div className="space-y-8 lg:col-span-5">
          <div className="border border-[#171717]/15 bg-white p-3.5 shadow-[0_24px_60px_rgba(23,23,23,0.06)]">
            {settings.artistPortraitUrl ? (
              <img
                src={settings.artistPortraitUrl}
                alt={settings.displayArtistName}
                className="aspect-[4/5] w-full object-cover"
                loading="eager"
              />
            ) : (
              <div className="relative flex aspect-[4/5] flex-col items-center justify-center border border-[#171717]/15 bg-[#F4EBDD] p-10 text-center">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-4 left-4 font-mono text-[10px] tracking-[0.2em] text-[#171717]/40"
                >
                  + ATELIER
                </span>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-4 bottom-4 font-mono text-[10px] text-[#171717]/35"
                >
                  +
                </span>
                <span className="font-serif text-7xl font-light tracking-[0.14em] text-[#171717] uppercase sm:text-8xl">
                  {monogram}
                </span>
                <div className="mt-6 h-px w-16 bg-[#B94E35]" />
                <p className="mt-5 font-mono text-[11px] tracking-[0.24em] text-[#171717] uppercase">
                  {settings.displayArtistName}
                </p>
                <p className="mt-1.5 font-mono text-[10px] tracking-[0.18em] text-[#77716A] uppercase">
                  {settings.artistName}
                </p>
              </div>
            )}
          </div>

          <div className="divide-y divide-[#171717]/15 border-y border-[#171717] text-sm">
            <div className="flex items-start justify-between gap-4 py-4">
              <span className="font-mono text-[10px] tracking-[0.2em] text-[#A7A19A] uppercase">
                Location
              </span>
              <span className="inline-flex items-center gap-1.5 text-right text-[#171717]">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-[#B94E35]" />
                {settings.location}
              </span>
            </div>

            {waDigits.length >= 8 && (
              <div className="flex items-start justify-between gap-4 py-4">
                <span className="font-mono text-[10px] tracking-[0.2em] text-[#A7A19A] uppercase">
                  WhatsApp
                </span>
                <a
                  href={`https://wa.me/${waDigits}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs text-[#171717] underline decoration-[#171717]/30 underline-offset-4 hover:text-[#B94E35] hover:decoration-[#B94E35]"
                >
                  {settings.whatsappNumber}
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#B94E35]" />
                </a>
              </div>
            )}

            {settings.email.trim() && (
              <div className="flex items-start justify-between gap-4 py-4">
                <span className="font-mono text-[10px] tracking-[0.2em] text-[#A7A19A] uppercase">
                  Email
                </span>
                <a
                  href={`mailto:${settings.email}`}
                  className="font-mono text-xs text-[#171717] underline decoration-[#171717]/30 underline-offset-4 hover:text-[#244FDC]"
                >
                  {settings.email}
                </a>
              </div>
            )}

            {settings.instagramUrl.trim() && (
              <div className="flex items-start justify-between gap-4 py-4">
                <span className="font-mono text-[10px] tracking-[0.2em] text-[#A7A19A] uppercase">
                  Instagram
                </span>
                <a
                  href={settings.instagramUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs text-[#171717] underline decoration-[#171717]/30 underline-offset-4 hover:text-[#244FDC]"
                >
                  Studio Profile
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#244FDC]" />
                </a>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Narrative Sections */}
        <div className="space-y-10 lg:col-span-7">
          <div>
            <p className="font-mono text-[10px] tracking-[0.26em] text-[#B94E35] uppercase">
              Artist · {settings.location}
            </p>
            <h1 className="font-serif mt-3 text-5xl leading-[1.04] font-light tracking-[-0.015em] text-[#171717] sm:text-6xl lg:text-7xl">
              {settings.displayArtistName}
            </h1>
            <p className="font-hand mt-3 text-2xl text-[#244FDC]">
              creating through {settings.artistName}
            </p>
          </div>

          <section aria-labelledby="about-intro-heading" className="border-t border-[#171717]/20 pt-8">
            <h2
              id="about-intro-heading"
              className="font-mono text-[10px] tracking-[0.24em] text-[#B94E35] uppercase"
            >
              01 · Introduction
            </h2>
            <p className="mt-4 font-serif text-2xl leading-[1.55] font-light text-[#171717] sm:text-[1.75rem]">
              {settings.artistBiography}
            </p>
          </section>

          <section aria-labelledby="about-artist-heading" className="border-t border-[#171717]/20 pt-8">
            <h2
              id="about-artist-heading"
              className="font-mono text-[10px] tracking-[0.24em] text-[#244FDC] uppercase"
            >
              02 · About {firstName}
            </h2>
            <p className="mt-4 text-base leading-[1.9] text-[#171717]/85">
              {settings.artistPhilosophy}
            </p>
          </section>

          {/* Navigation Actions */}
          <div className="flex flex-wrap items-center gap-4 border-t border-[#171717] pt-8">
            <Link
              to="/#collection"
              className="inline-flex items-center gap-2.5 bg-[#171717] px-6 py-3.5 font-mono text-[11px] tracking-[0.2em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#B94E35]"
            >
              Explore Gallery
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              to="/commission"
              className="inline-flex items-center gap-2 border border-[#171717] px-6 py-3.5 font-mono text-[11px] tracking-[0.2em] text-[#171717] uppercase transition-colors hover:border-[#244FDC] hover:text-[#244FDC]"
            >
              Request Commission
            </Link>
            {waDigits.length >= 8 ? (
              <a
                href={`https://wa.me/${waDigits}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 border-b border-[#171717]/35 pb-1 font-mono text-[11px] tracking-[0.18em] text-[#171717] uppercase transition-colors hover:border-[#B94E35] hover:text-[#B94E35]"
              >
                WhatsApp Contact
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            ) : (
              <Link
                to="/contact"
                className="inline-flex items-center gap-1.5 border-b border-[#171717]/35 pb-1 font-mono text-[11px] tracking-[0.18em] text-[#171717] uppercase transition-colors hover:border-[#B94E35] hover:text-[#B94E35]"
              >
                Contact
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
