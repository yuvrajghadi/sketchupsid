import { useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { useArtistSettings } from '../../hooks/useArtistSettings';

export function Header() {
  const { settings } = useArtistSettings();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `relative shrink-0 py-1 font-mono text-[11px] tracking-[0.14em] uppercase transition-colors lg:tracking-[0.2em] ${
      isActive
        ? 'text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[#B94E35]'
        : 'text-[#171717]/70 hover:text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-px after:origin-left after:scale-x-0 after:bg-[#244FDC] after:transition-transform after:duration-300 hover:after:scale-x-100'
    }`;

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
          className="group flex shrink-0 items-center gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC]"
          aria-label={`${settings.artistName} Home`}
        >
          <span
            aria-hidden="true"
            className="relative flex h-8 w-8 shrink-0 items-center justify-center border border-[#171717]/30 bg-[#E8DFD0] font-serif text-base italic text-[#171717] transition-colors duration-300 group-hover:border-[#B94E35]"
          >
            S
            <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-[#B94E35]" />
          </span>
          <span className="flex flex-col">
            <span className="font-serif text-[1.35rem] leading-none font-normal tracking-[-0.01em] text-[#171717] sm:text-2xl">
              {settings.artistName}
            </span>
            <span className="mt-1 hidden font-mono text-[9px] tracking-[0.18em] text-[#171717]/60 uppercase sm:block">
              {settings.tagline}
            </span>
          </span>
        </Link>

        <nav className="hidden items-center gap-5 md:flex lg:gap-8" aria-label="Primary Navigation">
          <Link
            to="/#collection"
            onClick={handleGalleryClick}
            className="relative shrink-0 py-1 font-mono text-[11px] tracking-[0.14em] text-[#171717]/75 uppercase transition-colors hover:text-[#171717] lg:tracking-[0.2em] after:absolute after:inset-x-0 after:bottom-0 after:h-px after:origin-left after:scale-x-0 after:bg-[#244FDC] after:transition-transform after:duration-300 hover:after:scale-x-100"
          >
            Gallery
          </Link>
          <NavLink to="/about" className={navLinkClass}>
            About
          </NavLink>
          <NavLink to="/journal" className={navLinkClass}>
            Journal
          </NavLink>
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
              <span className="font-mono text-[11px] text-[#B94E35]">01</span>
              <span className="font-serif text-3xl">Gallery</span>
            </Link>
            <Link
              to="/about"
              onClick={() => setMobileOpen(false)}
              className="flex items-baseline gap-4 border-b border-[#171717]/10 pb-3 text-[#171717]"
            >
              <span className="font-mono text-[11px] text-[#244FDC]">02</span>
              <span className="font-serif text-3xl">About</span>
            </Link>
            <Link
              to="/journal"
              onClick={() => setMobileOpen(false)}
              className="flex items-baseline gap-4 border-b border-[#171717]/10 pb-3 text-[#171717]"
            >
              <span className="font-mono text-[11px] text-[#B94E35]">03</span>
              <span className="font-serif text-3xl">Journal</span>
            </Link>
            <Link
              to="/commission"
              onClick={() => setMobileOpen(false)}
              className="flex items-baseline gap-4 border-b border-[#171717]/10 pb-3 text-[#171717]"
            >
              <span className="font-mono text-[11px] text-[#244FDC]">04</span>
              <span className="font-serif text-3xl">Commissions</span>
            </Link>
            <Link
              to="/contact"
              onClick={() => setMobileOpen(false)}
              className="flex items-baseline gap-4 pb-1 text-[#171717]"
            >
              <span className="font-mono text-[11px] text-[#B94E35]">05</span>
              <span className="font-serif text-3xl">Contact</span>
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
