import { useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { useArtistSettings } from '../../hooks/useArtistSettings';

export function Header() {
  const { settings } = useArtistSettings();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `relative py-1 text-[11px] tracking-[0.22em] uppercase transition-colors ${
      isActive
        ? 'text-[#18181B] after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-[#B08D57]'
        : 'text-[#77716A] hover:text-[#18181B]'
    }`;

  const handleAboutClick = () => {
    setMobileOpen(false);
    if (location.pathname === '/') {
      const el = document.getElementById('about-artist');
      el?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleGalleryClick = () => {
    setMobileOpen(false);
    if (location.pathname === '/') {
      const el = document.getElementById('collection');
      el?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[#E7E3DC]/80 bg-[#FAF9F6]/92 backdrop-blur-md">
      <div className="mx-auto flex h-20 max-w-[1380px] items-center justify-between px-5 sm:px-8 lg:px-12">
        <Link
          to="/"
          className="font-display text-xl font-normal tracking-[0.26em] text-[#18181B] uppercase transition-opacity hover:opacity-75 sm:text-2xl"
          aria-label={`${settings.artistName} Home`}
        >
          {settings.artistName}
        </Link>

        <nav className="hidden items-center gap-10 md:flex" aria-label="Primary Navigation">
          <Link
            to="/#collection"
            onClick={handleGalleryClick}
            className="py-1 text-[11px] tracking-[0.22em] text-[#77716A] uppercase transition-colors hover:text-[#18181B]"
          >
            Gallery
          </Link>
          <Link
            to="/#about-artist"
            onClick={handleAboutClick}
            className="py-1 text-[11px] tracking-[0.22em] text-[#77716A] uppercase transition-colors hover:text-[#18181B]"
          >
            About
          </Link>
          <NavLink to="/commission" className={navLinkClass}>
            Commissions
          </NavLink>
          <NavLink to="/contact" className={navLinkClass}>
            Contact
          </NavLink>
        </nav>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          className="inline-flex items-center justify-center p-2 text-[#18181B] md:hidden"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X className="h-5 w-5 stroke-[1.5]" /> : <Menu className="h-5 w-5 stroke-[1.5]" />}
        </button>
      </div>

      {mobileOpen && (
        <nav
          className="border-t border-[#E7E3DC] bg-[#FAF9F6] px-6 py-8 md:hidden"
          aria-label="Mobile Navigation"
        >
          <div className="flex flex-col gap-5">
            <Link
              to="/#collection"
              onClick={handleGalleryClick}
              className="font-display text-2xl font-light tracking-wide text-[#18181B]"
            >
              Gallery
            </Link>
            <Link
              to="/#about-artist"
              onClick={handleAboutClick}
              className="font-display text-2xl font-light tracking-wide text-[#18181B]"
            >
              About
            </Link>
            <Link
              to="/commission"
              onClick={() => setMobileOpen(false)}
              className="font-display text-2xl font-light tracking-wide text-[#18181B]"
            >
              Commissions
            </Link>
            <Link
              to="/contact"
              onClick={() => setMobileOpen(false)}
              className="font-display text-2xl font-light tracking-wide text-[#18181B]"
            >
              Contact
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
