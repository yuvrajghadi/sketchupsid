import { Link } from 'react-router-dom';
import { useArtistSettings } from '../../hooks/useArtistSettings';
import { normalizeWhatsAppDigits } from '../../services/leadService';

export function Footer() {
  const { settings } = useArtistSettings();
  const waDigits = normalizeWhatsAppDigits(settings.whatsappNumber);

  return (
    <footer className="border-t border-[#171717] bg-[#F4EBDD] text-[#171717]">
      <div className="mx-auto max-w-[1400px] px-5 py-16 sm:px-8 lg:px-12 lg:py-20">
        <div className="grid gap-12 md:grid-cols-12">
          <div className="md:col-span-5">
            <p className="font-mono text-[10px] tracking-[0.26em] text-[#B94E35] uppercase">
              Studio Portfolio · {settings.displayArtistName}
            </p>
            <p className="mt-2 font-serif text-3xl font-light tracking-[-0.01em] text-[#171717] sm:text-4xl">
              {settings.artistName}
            </p>
            <p className="mt-1.5 font-mono text-[11px] tracking-[0.14em] text-[#171717]/75 uppercase">
              {settings.tagline}
            </p>
          </div>

          <div className="space-y-3 md:col-span-3">
            <p className="font-mono text-[10px] tracking-[0.24em] text-[#A7A19A] uppercase">
              Exhibition Index
            </p>
            <ul className="space-y-2.5 text-sm">
              <li>
                <Link
                  to="/#collection"
                  className="text-[#171717] transition-colors hover:text-[#B94E35]"
                >
                  Gallery
                </Link>
              </li>
              <li>
                <Link
                  to="/about"
                  className="text-[#171717] transition-colors hover:text-[#244FDC]"
                >
                  About
                </Link>
              </li>
              <li>
                <Link
                  to="/journal"
                  className="text-[#171717] transition-colors hover:text-[#B94E35]"
                >
                  Journal
                </Link>
              </li>
              <li>
                <Link
                  to="/commission"
                  className="text-[#171717] transition-colors hover:text-[#B94E35]"
                >
                  Commissions
                </Link>
              </li>
              <li>
                <Link
                  to="/contact"
                  className="text-[#171717] transition-colors hover:text-[#244FDC]"
                >
                  Contact
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-3 md:col-span-4">
            <p className="font-mono text-[10px] tracking-[0.24em] text-[#A7A19A] uppercase">
              Studio Correspondence
            </p>
            <div className="space-y-2 text-sm text-[#171717]/75">
              <p className="font-medium text-[#171717]">{settings.displayArtistName}</p>
              <p>{settings.location}</p>
              {waDigits.length >= 8 && (
                <p>
                  <a
                    href={`https://wa.me/${waDigits}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#171717] underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#B94E35]"
                  >
                    WhatsApp: {settings.whatsappNumber}
                  </a>
                </p>
              )}
              {settings.email.trim() && (
                <p>
                  <a
                    href={`mailto:${settings.email}`}
                    className="text-[#171717] underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#B94E35]"
                  >
                    {settings.email}
                  </a>
                </p>
              )}
              {settings.instagramUrl.trim() && (
                <p>
                  <a
                    href={settings.instagramUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#171717] underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#244FDC]"
                  >
                    Instagram Studio Feed
                  </a>
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="mt-14 flex flex-col items-start justify-between gap-3 border-t border-[#171717]/15 pt-6 font-mono text-[11px] text-[#A7A19A] sm:flex-row sm:items-center">
          <p>
            © {new Date().getFullYear()} {settings.artistName} · {settings.displayArtistName}
          </p>
          <p>{settings.location}</p>
        </div>
      </div>
    </footer>
  );
}
