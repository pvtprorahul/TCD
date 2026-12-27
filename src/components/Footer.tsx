import { UI_COPY } from '../lib/constants';
import type { NavSection, UILanguage } from '../lib/types';

interface FooterProps {
  language: UILanguage;
  onSelectNav: (nav: NavSection) => void;
}

export function Footer({ language, onSelectNav }: FooterProps) {
  const copy = UI_COPY[language];

  return (
    <footer className="border-t border-[#6B0B0A]/50 bg-[#000000]">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 px-3.5 py-8 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-6 sm:py-10 lg:px-8">
        <div>
          <img
            src="/tcd-crimson-logo.png"
            alt="TRENDCALLDOOM (TCD) logo"
            width={760}
            height={372}
            decoding="async"
            className="h-10 w-auto select-none object-contain"
          />
          <p className="mt-2 text-xs text-[#a1a1aa]">
            © {new Date().getFullYear()} TRENDCALLDOOM. All rights reserved.
          </p>
          <p className="mt-1 text-xs text-[#a1a1aa]">
            made by <span className="font-semibold text-white">TECHTEAM</span>(Call Technoshiva)
          </p>
        </div>

        <nav aria-label="Footer navigation" className="tcd-display-label flex flex-wrap items-center gap-x-5 gap-y-2.5 text-sm text-[#d4d4d8] sm:gap-x-6">
          <button type="button" onClick={() => onSelectNav('home')} className="hover:text-[#C81D1A] transition-colors">
            {copy.navHome}
          </button>
          <button type="button" onClick={() => onSelectNav('movie')} className="hover:text-[#C81D1A] transition-colors">
            {copy.navMovie}
          </button>
          <button type="button" onClick={() => onSelectNav('tv_show')} className="hover:text-[#C81D1A] transition-colors">
            {copy.navTvShow}
          </button>
          <button type="button" onClick={() => onSelectNav('web_series')} className="hover:text-[#C81D1A] transition-colors">
            {copy.navWebSeries}
          </button>
          <button type="button" onClick={() => onSelectNav('premium')} className="hover:text-[#C81D1A] transition-colors">
            {copy.navPremium}
          </button>
        </nav>
      </div>
    </footer>
  );
}
