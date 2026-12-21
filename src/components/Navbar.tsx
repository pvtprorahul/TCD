import { Globe, LogOut, Menu, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSubscription } from '../contexts/SubscriptionContext';
import { UI_COPY } from '../lib/constants';
import type { NavSection, UILanguage } from '../lib/types';

interface NavbarProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  language: UILanguage;
  onToggleLanguage: (lang: UILanguage) => void;
  onOpenAuth: () => void;
  onResetHome: () => void;
}

export function Navbar({
  activeNav,
  onSelectNav,
  searchQuery,
  onSearchChange,
  language,
  onToggleLanguage,
  onOpenAuth,
  onResetHome,
}: NavbarProps) {
  const { user, logOut } = useAuth();
  const { entitlements } = useSubscription();
  const copy = UI_COPY[language];
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    const focusTimer = window.setTimeout(() => searchInputRef.current?.focus(), 40);
    return () => window.clearTimeout(focusTimer);
  }, [searchOpen]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAccountMenuOpen(false);
        setSearchOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const navItems: { id: NavSection; label: string }[] = [
    { id: 'home', label: copy.navHome },
    { id: 'movie', label: copy.navMovie },
    { id: 'tv_show', label: copy.navTvShow },
    { id: 'web_series', label: copy.navWebSeries },
    { id: 'premium', label: copy.navPremium },
  ];

  const handleNavClick = (id: NavSection) => {
    onSelectNav(id);
    setMobileMenuOpen(false);
  };

  const userInitial = (user?.displayName || user?.email || 'V').slice(0, 1).toUpperCase();

  return (
    <header
      className={`fixed top-0 right-0 left-0 z-40 transition-colors duration-200 ${
        scrolled || mobileMenuOpen || searchOpen
          ? 'border-b border-[#24282e] bg-[#0b0c0e]/95 backdrop-blur-md'
          : 'bg-gradient-to-b from-[#0b0c0e]/92 via-[#0b0c0e]/55 to-transparent'
      }`}
    >
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-4 sm:px-6 lg:gap-8 lg:px-8">
        {/* Zone 1: Transparent TCD brand logo */}
        <button
          type="button"
          onClick={() => {
            onResetHome();
            setMobileMenuOpen(false);
          }}
          aria-label="TRENDCALLDOOM Home"
          className="flex shrink-0 items-center bg-transparent p-0 transition-opacity hover:opacity-85 focus:outline-none"
        >
          <img
            src="/tcd-logo-white.png"
            alt="TCD"
            width={600}
            height={209}
            decoding="async"
            className="h-6 w-auto select-none object-contain sm:h-7"
          />
        </button>

        {/* Zone 2: Clean single-line nav links separated by subtle hairlines */}
        <nav aria-label="Primary" className="hidden items-center lg:flex">
          {navItems.map((item, idx) => (
            <div key={item.id} className="flex items-center">
              {idx > 0 && (
                <span aria-hidden="true" className="mx-4 h-3 w-px bg-white/20" />
              )}
              <button
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`relative shrink-0 whitespace-nowrap py-2 text-xs font-semibold tracking-[0.1em] transition-colors ${
                  activeNav === item.id
                    ? 'text-[#c8f31d]'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                {item.label}
                {activeNav === item.id && (
                  <span className="absolute right-0 bottom-0 left-0 h-0.5 rounded-full bg-[#c8f31d]" />
                )}
              </button>
            </div>
          ))}
        </nav>

        {/* Zone 3: Compact utilities + Sign In / Account button */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2.5">
          <button
            type="button"
            onClick={() => setSearchOpen((prev) => !prev)}
            aria-label={searchOpen ? 'Close search' : 'Search titles'}
            className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/10 hover:text-[#c8f31d] sm:min-h-[40px] sm:min-w-[40px]"
          >
            {searchOpen ? <X className="h-4 w-4 sm:h-4.5 sm:w-4.5" /> : <Search className="h-4 w-4 sm:h-4.5 sm:w-4.5" />}
          </button>

          <button
            type="button"
            onClick={() => onToggleLanguage(language === 'EN' ? 'HI' : 'EN')}
            aria-label="Toggle language between English and Hindi"
            className="flex min-h-[38px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-1.5 text-[11px] font-semibold text-white/90 transition-colors hover:bg-white/10 sm:min-h-[40px] sm:gap-1.5 sm:px-2.5 sm:text-xs"
          >
            <Globe className="h-3.5 w-3.5 text-[#c8f31d] sm:h-4 sm:w-4" />
            <span>{language}</span>
          </button>

          {user ? (
            <div ref={accountRef} className="relative">
              <button
                type="button"
                onClick={() => setAccountMenuOpen((prev) => !prev)}
                aria-label="Account menu"
                className="flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#c8f31d]/70 bg-[#141619] px-1.5 text-xs font-semibold text-white transition-colors hover:border-[#c8f31d] sm:min-h-[40px] sm:gap-2 sm:px-3"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#c8f31d] font-display text-xs font-bold text-[#0b0c0e]">
                  {userInitial}
                </span>
                <span className="hidden max-w-[90px] truncate sm:inline">
                  {user.displayName || copy.viewerAccount}
                </span>
              </button>

              {accountMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-[#24282e] bg-[#141619] py-2 shadow-2xl">
                  <div className="border-b border-[#24282e] px-4 py-2.5">
                    <p className="truncate text-sm font-semibold text-white">
                      {user.displayName || copy.viewerAccount}
                    </p>
                    <p className="truncate text-xs text-[#9ca3af]">{user.email}</p>
                    <p className="mt-1.5 text-[11px] font-bold text-[#c8f31d]">
                      {entitlements.hasPremiumAccess
                        ? entitlements.activePlanName
                        : 'Free Account · Upgrade ₹99/mo'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onSelectNav('premium');
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 px-4 py-2 text-left text-xs font-semibold text-white/90 transition-colors hover:bg-white/5 hover:text-[#c8f31d]"
                  >
                    <span>{entitlements.hasPremiumAccess ? 'Manage Plan' : 'Upgrade to Premium'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setAccountMenuOpen(false);
                      await logOut();
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 px-4 py-2 text-left text-xs font-semibold text-white/90 transition-colors hover:bg-white/5 hover:text-[#c8f31d]"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>{copy.signOut}</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="min-h-[36px] shrink-0 whitespace-nowrap rounded-full border border-[#c8f31d] px-3 py-1 text-[11px] font-bold tracking-[0.04em] text-white transition-colors hover:bg-[#c8f31d] hover:text-[#0b0c0e] sm:min-h-[38px] sm:px-5 sm:py-1.5 sm:text-xs sm:tracking-[0.06em]"
            >
              {copy.signIn}
            </button>
          )}

          {/* Mobile menu trigger */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-white transition-colors hover:bg-white/10 lg:hidden"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Expandable Inline Search Bar */}
      {searchOpen && (
        <div className="tcd-slide-down border-t border-[#24282e] bg-[#0b0c0e]/98 px-4 py-3 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-3xl items-center gap-3 rounded-full border border-[#24282e] bg-[#141619] px-4 focus-within:border-[#c8f31d]">
            <Search className="h-4 w-4 shrink-0 text-[#9ca3af]" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={copy.searchPlaceholder}
              className="min-h-[44px] w-full bg-transparent text-sm text-white placeholder-[#9ca3af] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="shrink-0 text-xs font-semibold text-[#c8f31d] hover:underline"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <nav
          aria-label="Mobile navigation"
          className="tcd-slide-down border-t border-[#24282e] bg-[#0b0c0e]/98 px-4 py-3 backdrop-blur-md lg:hidden"
        >
          <div className="flex flex-col gap-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`flex min-h-[44px] items-center justify-between rounded-lg px-3 text-left text-sm font-semibold tracking-wide transition-colors ${
                  activeNav === item.id
                    ? 'bg-[#1b1e23] text-[#c8f31d]'
                    : 'text-white/85 hover:bg-[#141619]'
                }`}
              >
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
