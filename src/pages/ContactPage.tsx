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
    <div className="gallery-fade-in mx-auto max-w-[1160px] px-5 py-14 sm:px-8 sm:py-20 lg:px-12">
      <div className="max-w-2xl">
        <p className="text-[10px] tracking-[0.26em] text-[#B08D57] uppercase">
          Studio Concierge
        </p>
        <h1 className="font-display mt-3 text-4xl font-light text-[#18181B] sm:text-5xl">
          Contact &amp; Private Viewings
        </h1>
        <p className="mt-5 text-sm leading-[1.85] text-[#77716A]">
          Arrange a private studio viewing, request high-resolution close-up photographs of
          surface brushwork, or inquire about domestic and international crated shipping.
        </p>
      </div>

      <div className="mt-14 divide-y divide-[#E7E3DC] border-y border-[#E7E3DC]">
        <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
          <span className="text-[10px] tracking-[0.22em] text-[#77716A] uppercase sm:col-span-4">
            WhatsApp Direct
          </span>
          <div className="text-base text-[#18181B] sm:col-span-8">
            {waDigits.length >= 8 ? (
              <a
                href={`https://wa.me/${waDigits}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 underline decoration-[#E7E3DC] underline-offset-4 hover:decoration-[#B08D57]"
              >
                Chat with {settings.artistName} (+{waDigits})
                <ArrowUpRight className="h-4 w-4 text-[#B08D57]" />
              </a>
            ) : (
              <span className="text-sm text-[#77716A]">
                WhatsApp number not yet configured — set it in{' '}
                <Link to="/admin" className="text-[#8C6D3F] underline underline-offset-4">
                  Studio Admin
                </Link>
                .
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
          <span className="text-[10px] tracking-[0.22em] text-[#77716A] uppercase sm:col-span-4">
            Studio Email
          </span>
          <div className="text-base text-[#18181B] sm:col-span-8">
            {settings.email ? (
              <a
                href={`mailto:${settings.email}`}
                className="underline decoration-[#E7E3DC] underline-offset-4 hover:decoration-[#B08D57]"
              >
                {settings.email}
              </a>
            ) : (
              <span className="text-sm text-[#77716A]">
                Email not yet configured — set it in{' '}
                <Link to="/admin" className="text-[#8C6D3F] underline underline-offset-4">
                  Studio Admin
                </Link>
                .
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
          <span className="text-[10px] tracking-[0.22em] text-[#77716A] uppercase sm:col-span-4">
            Studio Location
          </span>
          <div className="text-base text-[#18181B] sm:col-span-8">{settings.location}</div>
        </div>

        <div className="grid gap-3 py-7 sm:grid-cols-12 sm:items-baseline">
          <span className="text-[10px] tracking-[0.22em] text-[#77716A] uppercase sm:col-span-4">
            Instagram Journal
          </span>
          <div className="text-base text-[#18181B] sm:col-span-8">
            {settings.instagramUrl ? (
              <a
                href={settings.instagramUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 underline decoration-[#E7E3DC] underline-offset-4 hover:decoration-[#B08D57]"
              >
                Follow Works-in-Progress
                <ArrowUpRight className="h-4 w-4 text-[#B08D57]" />
              </a>
            ) : (
              <span className="text-sm text-[#77716A]">
                Instagram URL not yet configured — set it in{' '}
                <Link to="/admin" className="text-[#8C6D3F] underline underline-offset-4">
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
