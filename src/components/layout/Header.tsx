import { useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { useArtistSettings } from '../../hooks/useArtistSettings';

export function Header() {
  const { settings } = useArtistSettings();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `relative py-1 font-mono text-[11px] tracking-[0.2em] uppercase transition-colors ${
      isActive
        ? 'text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[#E34832]'
        : 'text-[#171717]/70 hover:text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-px after:origin-left after:scale-x-0 after:bg-[#244FDC] after:transition-transform after:duration-300 hover:after:scale-x-100'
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
    <header className="sticky top-0 z-40 border-b border-[#171717]/15 bg-[#F4EBDD]/92 backdrop-blur-md">
      <div className="mx-auto flex h-20 max-w-[1400px] items-center justify-between px-5 sm:px-8 lg:px-12">
        <Link
          to="/"
          className="group flex items-center gap-3 focus:outline-none"
          aria-label={`${settings.artistName} Home`}
        >
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full bg-[#E34832] transition-transform duration-300 group-hover:scale-125"
          />
          <span className="font-sans text-base font-bold tracking-[0.18em] text-[#171717] uppercase sm:text-xl sm:tracking-[0.24em]">
            {settings.artistName}
          </span>
          <span className="hidden border-l border-[#171717]/20 pl-3 font-mono text-[10px] tracking-[0.22em] text-[#A7A19A] uppercase sm:inline">
            Atelier Archive
          </span>
        </Link>

        <nav className="hidden items-center gap-9 md:flex" aria-label="Primary Navigation">
          <Link
            to="/#collection"
            onClick={handleGalleryClick}
            className="relative py-1 font-mono text-[11px] tracking-[0.2em] text-[#171717]/75 uppercase transition-colors hover:text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-px after:origin-left after:scale-x-0 after:bg-[#244FDC] after:transition-transform after:duration-300 hover:after:scale-x-100"
          >
            Gallery
          </Link>
          <Link
            to="/#about-artist"
            onClick={handleAboutClick}
            className="relative py-1 font-mono text-[11px] tracking-[0.2em] text-[#171717]/75 uppercase transition-colors hover:text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-px after:origin-left after:scale-x-0 after:bg-[#244FDC] after:transition-transform after:duration-300 hover:after:scale-x-100"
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
          className="inline-flex items-center justify-center border border-[#171717]/25 p-2 text-[#171717] md:hidden"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <nav
          className="border-t border-[#171717]/15 bg-[#F4EBDD] px-6 py-8 md:hidden"
          aria-label="Mobile Navigation"
        >
          <div className="flex flex-col gap-5">
            <Link
              to="/#collection"
              onClick={handleGalleryClick}
              className="flex items-baseline gap-4 border-b border-[#171717]/10 pb-3 text-[#171717]"
            >
              <span className="font-mono text-[11px] text-[#E34832]">01</span>
              <span className="font-serif text-3xl">Gallery</span>
            </Link>
            <Link
              to="/#about-artist"
              onClick={handleAboutClick}
              className="flex items-baseline gap-4 border-b border-[#171717]/10 pb-3 text-[#171717]"
            >
              <span className="font-mono text-[11px] text-[#244FDC]">02</span>
              <span className="font-serif text-3xl">About</span>
            </Link>
            <Link
              to="/commission"
              onClick={() => setMobileOpen(false)}
              className="flex items-baseline gap-4 border-b border-[#171717]/10 pb-3 text-[#171717]"
            >
              <span className="font-mono text-[11px] text-[#E34832]">03</span>
              <span className="font-serif text-3xl">Commissions</span>
            </Link>
            <Link
              to="/contact"
              onClick={() => setMobileOpen(false)}
              className="flex items-baseline gap-4 pb-1 text-[#171717]"
            >
              <span className="font-mono text-[11px] text-[#244FDC]">04</span>
              <span className="font-serif text-3xl">Contact</span>
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
