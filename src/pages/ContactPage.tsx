import { ArrowUpRight } from 'lucide-react';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { normalizeWhatsAppDigits } from '../services/leadService';

export function ContactPage() {
  const { settings, loading, error, refresh } = useArtistSettings();
  useDocumentMeta({
    title: `Contact — ${settings.artistName}`,
    description: 'Studio inquiries, private viewing appointments, and acquisition consultations.',
    canonicalPath: '/contact',
  });

  const waDigits = normalizeWhatsAppDigits(settings.whatsappNumber);

  return (
    <div className="gallery-fade-in mx-auto max-w-[1200px] px-5 py-14 sm:px-8 sm:py-20 lg:px-12">
      <div className="max-w-2xl">
        <p className="font-mono text-[10px] tracking-[0.26em] text-[#244FDC] uppercase">
          Studio Concierge
        </p>
        <h1 className="font-serif mt-3 text-4xl font-light text-[#171717] sm:text-6xl">
          Contact &amp; Private Viewings
        </h1>
        <p className="mt-5 text-sm leading-[1.85] text-[#171717]/75">
          Arrange a private studio viewing, request high-resolution close-up photographs of
          surface brushwork, or inquire about domestic and international crated shipping.
        </p>
        {loading && (
          <p className="mt-3 font-mono text-[10px] tracking-[0.18em] text-[#171717]/60 uppercase">
            Loading studio contact details…
          </p>
        )}
        {error && (
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-[#B94E35]/40 bg-white px-4 py-3 text-xs text-[#B94E35]"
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
      </div>

      <div className="mt-14 divide-y divide-[#171717]/15 border-y border-[#171717]">
        {waDigits.length >= 8 && (
          <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
            <span className="font-mono text-[10px] tracking-[0.22em] text-[#B94E35] uppercase sm:col-span-4">
              WhatsApp Direct
            </span>
            <div className="text-base text-[#171717] sm:col-span-8">
              <a
                href={`https://wa.me/${waDigits}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#B94E35]"
              >
                Chat with {settings.displayArtistName} on WhatsApp ({settings.whatsappNumber})
                <ArrowUpRight className="h-4 w-4 text-[#B94E35]" />
              </a>
            </div>
          </div>
        )}

        {settings.email.trim() && (
          <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
            <span className="font-mono text-[10px] tracking-[0.22em] text-[#244FDC] uppercase sm:col-span-4">
              Studio Email
            </span>
            <div className="text-base text-[#171717] sm:col-span-8">
              <a
                href={`mailto:${settings.email}`}
                className="underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#244FDC]"
              >
                {settings.email}
              </a>
            </div>
          </div>
        )}

        <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
          <span className="font-mono text-[10px] tracking-[0.22em] text-[#171717]/70 uppercase sm:col-span-4">
            Studio Location
          </span>
          <div className="text-base text-[#171717] sm:col-span-8">{settings.location}</div>
        </div>

        {settings.instagramUrl.trim() && (
          <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
            <span className="font-mono text-[10px] tracking-[0.22em] text-[#171717]/70 uppercase sm:col-span-4">
              Instagram
            </span>
            <div className="text-base text-[#171717] sm:col-span-8">
              <a
                href={settings.instagramUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#244FDC]"
              >
                Follow Works-in-Progress
                <ArrowUpRight className="h-4 w-4 text-[#244FDC]" />
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
