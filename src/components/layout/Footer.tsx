import { Link } from 'react-router-dom';
import { useArtistSettings } from '../../hooks/useArtistSettings';

export function Footer() {
  const { settings } = useArtistSettings();

  return (
    <footer className="border-t border-[#171717] bg-[#F4EBDD] text-[#171717]">
      <div className="mx-auto max-w-[1400px] px-5 py-16 sm:px-8 lg:px-12 lg:py-20">
        <div className="grid gap-12 md:grid-cols-12">
          <div className="md:col-span-5">
            <p className="font-mono text-[10px] tracking-[0.26em] text-[#E34832] uppercase">
              Colophon · Studio Journal
            </p>
            <p className="mt-3 font-sans text-3xl font-bold tracking-[0.18em] uppercase">
              {settings.artistName}
            </p>
            <p className="font-hand mt-2 text-2xl text-[#171717]/80">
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
                  className="text-[#171717] transition-colors hover:text-[#E34832]"
                >
                  Selected Works
                </Link>
              </li>
              <li>
                <Link
                  to="/#about-artist"
                  className="text-[#171717] transition-colors hover:text-[#244FDC]"
                >
                  Artist Journal
                </Link>
              </li>
              <li>
                <Link
                  to="/commission"
                  className="text-[#171717] transition-colors hover:text-[#E34832]"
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
              <li className="pt-1">
                <Link
                  to="/admin"
                  className="font-mono text-xs text-[#A7A19A] transition-colors hover:text-[#171717]"
                >
                  Studio Archive Admin →
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-3 md:col-span-4">
            <p className="font-mono text-[10px] tracking-[0.24em] text-[#A7A19A] uppercase">
              Studio Correspondence
            </p>
            <div className="space-y-2 text-sm text-[#171717]/75">
              <p>{settings.location}</p>
              <p>
                {settings.email ? (
                  <a
                    href={`mailto:${settings.email}`}
                    className="text-[#171717] underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#E34832]"
                  >
                    {settings.email}
                  </a>
                ) : (
                  <span className="font-mono text-xs text-[#A7A19A]">
                    Email configurable in Studio Admin
                  </span>
                )}
              </p>
              <p>
                {settings.instagramUrl ? (
                  <a
                    href={settings.instagramUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#171717] underline decoration-[#171717]/30 underline-offset-4 hover:decoration-[#244FDC]"
                  >
                    Instagram Studio Feed
                  </a>
                ) : (
                  <span className="font-mono text-xs text-[#A7A19A]">
                    Instagram configurable in Studio Admin
                  </span>
                )}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-14 flex flex-col items-start justify-between gap-3 border-t border-[#171717]/15 pt-6 font-mono text-[11px] text-[#A7A19A] sm:flex-row sm:items-center">
          <p>
            © {new Date().getFullYear()} {settings.artistName.toUpperCase()} · Original Paintings
            &amp; Editions.
          </p>
          <p>Local Demo Persistence (localStorage)</p>
        </div>
      </div>
    </footer>
  );
}
