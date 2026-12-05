import { Link } from 'react-router-dom';
import { useArtistSettings } from '../../hooks/useArtistSettings';

export function Footer() {
  const { settings } = useArtistSettings();

  return (
    <footer className="border-t border-[#E7E3DC] bg-[#FAF9F6] text-[#18181B]">
      <div className="mx-auto max-w-[1380px] px-5 py-16 sm:px-8 lg:px-12 lg:py-20">
        <div className="grid gap-12 md:grid-cols-12">
          <div className="md:col-span-5">
            <p className="font-display text-2xl tracking-[0.22em] uppercase">
              {settings.artistName}
            </p>
            <p className="mt-2 text-[11px] tracking-[0.2em] text-[#77716A] uppercase">
              {settings.studioTitle}
            </p>
            <p className="mt-5 max-w-sm text-sm leading-relaxed text-[#77716A]">
              {settings.tagline}
            </p>
          </div>

          <div className="space-y-3 md:col-span-3">
            <p className="text-[10px] tracking-[0.24em] text-[#77716A] uppercase">Index</p>
            <ul className="space-y-2.5 text-sm">
              <li>
                <Link to="/#collection" className="text-[#18181B] transition-colors hover:text-[#B08D57]">
                  Collection
                </Link>
              </li>
              <li>
                <Link to="/#about-artist" className="text-[#18181B] transition-colors hover:text-[#B08D57]">
                  About the Artist
                </Link>
              </li>
              <li>
                <Link to="/commission" className="text-[#18181B] transition-colors hover:text-[#B08D57]">
                  Commissions
                </Link>
              </li>
              <li>
                <Link to="/contact" className="text-[#18181B] transition-colors hover:text-[#B08D57]">
                  Contact
                </Link>
              </li>
              <li>
                <Link to="/admin" className="text-[#77716A] transition-colors hover:text-[#18181B]">
                  Studio Archive Admin
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-3 md:col-span-4">
            <p className="text-[10px] tracking-[0.24em] text-[#77716A] uppercase">Atelier</p>
            <div className="space-y-2 text-sm text-[#77716A]">
              <p>{settings.location}</p>
              <p>
                {settings.email ? (
                  <a
                    href={`mailto:${settings.email}`}
                    className="text-[#18181B] underline decoration-[#E7E3DC] underline-offset-4 hover:decoration-[#B08D57]"
                  >
                    {settings.email}
                  </a>
                ) : (
                  <span>Email configurable in Studio Admin</span>
                )}
              </p>
              <p>
                {settings.instagramUrl ? (
                  <a
                    href={settings.instagramUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#18181B] underline decoration-[#E7E3DC] underline-offset-4 hover:decoration-[#B08D57]"
                  >
                    Instagram Journal
                  </a>
                ) : (
                  <span>Instagram configurable in Studio Admin</span>
                )}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-14 flex flex-col items-start justify-between gap-3 border-t border-[#E7E3DC] pt-6 text-[11px] tracking-[0.06em] text-[#77716A] sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} {settings.artistName.toUpperCase()}. Original Works &amp; Studio Editions.</p>
          <p>Local Demo Persistence (localStorage)</p>
        </div>
      </div>
    </footer>
  );
}
