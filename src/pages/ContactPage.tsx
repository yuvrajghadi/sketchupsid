import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { normalizeWhatsAppDigits } from '../services/leadService';

export function ContactPage() {
  const { settings } = useArtistSettings();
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
      </div>

      <div className="mt-14 divide-y divide-[#171717]/15 border-y border-[#171717]">
        <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
          <span className="font-mono text-[10px] tracking-[0.22em] text-[#E34832] uppercase sm:col-span-4">
            01 · WhatsApp Direct
          </span>
          <div className="text-base text-[#171717] sm:col-span-8">
            {waDigits.length >= 8 ? (
              <a
                href={`https://wa.me/${waDigits}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#E34832]"
              >
                Chat with {settings.artistName} (+{waDigits})
                <ArrowUpRight className="h-4 w-4 text-[#E34832]" />
              </a>
            ) : (
              <span className="text-sm text-[#171717]/70">
                WhatsApp number not yet configured — set it in{' '}
                <Link to="/admin" className="text-[#244FDC] underline underline-offset-4">
                  Studio Admin
                </Link>
                .
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
          <span className="font-mono text-[10px] tracking-[0.22em] text-[#244FDC] uppercase sm:col-span-4">
            02 · Studio Email
          </span>
          <div className="text-base text-[#171717] sm:col-span-8">
            {settings.email ? (
              <a
                href={`mailto:${settings.email}`}
                className="underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#244FDC]"
              >
                {settings.email}
              </a>
            ) : (
              <span className="text-sm text-[#171717]/70">
                Email not yet configured — set it in{' '}
                <Link to="/admin" className="text-[#244FDC] underline underline-offset-4">
                  Studio Admin
                </Link>
                .
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
          <span className="font-mono text-[10px] tracking-[0.22em] text-[#171717]/70 uppercase sm:col-span-4">
            03 · Studio Location
          </span>
          <div className="text-base text-[#171717] sm:col-span-8">{settings.location}</div>
        </div>

        <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
          <span className="font-mono text-[10px] tracking-[0.22em] text-[#171717]/70 uppercase sm:col-span-4">
            04 · Instagram Journal
          </span>
          <div className="text-base text-[#171717] sm:col-span-8">
            {settings.instagramUrl ? (
              <a
                href={settings.instagramUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#244FDC]"
              >
                Follow Works-in-Progress
                <ArrowUpRight className="h-4 w-4 text-[#244FDC]" />
              </a>
            ) : (
              <span className="text-sm text-[#171717]/70">
                Instagram URL not yet configured — set it in{' '}
                <Link to="/admin" className="text-[#244FDC] underline underline-offset-4">
                  Studio Admin
                </Link>
                .
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
