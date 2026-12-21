import { UI_COPY } from '../lib/constants';
import type { NavSection, UILanguage } from '../lib/types';

interface FooterProps {
  language: UILanguage;
  onSelectNav: (nav: NavSection) => void;
}

export function Footer({ language, onSelectNav }: FooterProps) {
  const copy = UI_COPY[language];

  return (
    <footer className="border-t border-[#24282e] bg-[#0b0c0e]">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 px-3.5 py-8 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-6 sm:py-10 lg:px-8">
        <div>
          <img
            src="/tcd-logo-white.png"
            alt="TCD"
            width={600}
            height={209}
            decoding="async"
            className="h-6 w-auto select-none object-contain"
          />
          <p className="mt-1 text-xs text-[#9ca3af]">
            © {new Date().getFullYear()} TRENDCALLDOOM. All rights reserved.
          </p>
          <p className="mt-1 text-xs text-[#9ca3af]">
            made by <span className="font-semibold text-white">TECHTEAM</span>(Call Technoshiva)
          </p>
        </div>

        <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-xs font-semibold text-[#9ca3af] sm:gap-x-6">
          <button type="button" onClick={() => onSelectNav('home')} className="hover:text-[#c8f31d] transition-colors">
            {copy.navHome}
          </button>
          <button type="button" onClick={() => onSelectNav('movie')} className="hover:text-[#c8f31d] transition-colors">
            {copy.navMovie}
          </button>
          <button type="button" onClick={() => onSelectNav('tv_show')} className="hover:text-[#c8f31d] transition-colors">
            {copy.navTvShow}
          </button>
          <button type="button" onClick={() => onSelectNav('web_series')} className="hover:text-[#c8f31d] transition-colors">
            {copy.navWebSeries}
          </button>
          <button type="button" onClick={() => onSelectNav('premium')} className="hover:text-[#c8f31d] transition-colors">
            {copy.navPremium}
          </button>
        </nav>
      </div>
    </footer>
  );
}
