import { Bell, BellRing, Calendar, Check, Crown, ExternalLink, Gift, Globe, LogOut, Menu, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSubscription } from '../contexts/SubscriptionContext';
import { formatCountdownLabel } from '../lib/analytics';
import { UI_COPY } from '../lib/constants';
import type { NavSection, UILanguage, UpcomingReminder, UserNotificationEntry } from '../lib/types';

interface NavbarProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  language: UILanguage;
  onToggleLanguage: (lang: UILanguage) => void;
  onOpenAuth: () => void;
  onResetHome: () => void;
  reminders: UpcomingReminder[];
  subscribedReminderIds: Set<string>;
  onToggleReminder: (reminder: UpcomingReminder) => void;
  notifications: UserNotificationEntry[];
  onOpenNotification: (notif: UserNotificationEntry) => void;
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
  reminders,
  subscribedReminderIds,
  onToggleReminder,
  notifications,
  onOpenNotification,
}: NavbarProps) {
  const { user, logOut } = useAuth();
  const { entitlements } = useSubscription();
  const copy = UI_COPY[language];
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [bellTab, setBellTab] = useState<'drops' | 'inbox'>('drops');
  const [scrolled, setScrolled] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLDivElement>(null);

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
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAccountMenuOpen(false);
        setBellOpen(false);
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
  const activeReminderCount = reminders.length;
  const unreadInboxCount = notifications.filter((n) => !n.isRead).length;
  const totalBellBadge = unreadInboxCount > 0 ? unreadInboxCount : activeReminderCount;

  return (
    <header
      className={`fixed top-0 right-0 left-0 z-40 transition-colors duration-200 ${
        scrolled || mobileMenuOpen || searchOpen
          ? 'border-b border-[#6B0B0A]/55 bg-[#000000]/96 backdrop-blur-md'
          : 'bg-gradient-to-b from-[#000000]/95 via-[#000000]/65 to-transparent'
      }`}
    >
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-4 sm:px-6 lg:gap-8 lg:px-8">
        {/* Zone 1: Blood-red TCD brand logo mark */}
        <button
          type="button"
          data-spark="subtle"
          onClick={() => {
            onResetHome();
            setMobileMenuOpen(false);
          }}
          aria-label="TRENDCALLDOOM Home"
          className="flex shrink-0 items-center bg-transparent p-0 transition-transform duration-150 hover:scale-[1.03] focus:outline-none"
        >
          <img
            src="/tcd-crimson-logo.png"
            alt="TCD"
            width={760}
            height={372}
            decoding="async"
            className="h-9 w-auto select-none object-contain sm:h-11"
          />
        </button>

        {/* Zone 2: Condensed italic single-line nav links */}
        <nav aria-label="Primary" className="hidden items-center lg:flex">
          {navItems.map((item, idx) => (
            <div key={item.id} className="flex items-center">
              {idx > 0 && (
                <span aria-hidden="true" className="mx-4 h-3 w-px bg-[#6B0B0A]/70" />
              )}
              <button
                type="button"
                data-spark="subtle"
                onClick={() => handleNavClick(item.id)}
                className={`tcd-display-label relative shrink-0 whitespace-nowrap py-2 text-[15px] transition-colors ${
                  activeNav === item.id
                    ? 'text-[#C81D1A]'
                    : 'text-white/90 hover:text-white'
                }`}
              >
                {item.label}
                {activeNav === item.id && (
                  <span className="absolute right-0 bottom-0 left-0 h-[2.5px] bg-[#C81D1A]" />
                )}
              </button>
            </div>
          ))}
        </nav>

        {/* Zone 3: Search, Notification Bell, Language, Account */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            data-spark="subtle"
            onClick={() => {
              setSearchOpen((prev) => !prev);
              setBellOpen(false);
            }}
            aria-label={searchOpen ? 'Close search' : 'Search titles'}
            className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-full text-white/90 transition-colors hover:bg-[#6B0B0A]/30 hover:text-[#C81D1A] sm:min-h-[40px] sm:min-w-[40px]"
          >
            {searchOpen ? <X className="h-4 w-4 sm:h-4.5 sm:w-4.5" /> : <Search className="h-4 w-4 sm:h-4.5 sm:w-4.5" />}
          </button>

          {/* Upcoming Movie Reminders Notification Bell */}
          <div ref={bellRef} className="relative">
            <button
              type="button"
              data-spark="subtle"
              onClick={() => {
                setBellOpen((prev) => !prev);
                setAccountMenuOpen(false);
              }}
              aria-label="Upcoming movie reminders"
              className="relative flex min-h-[38px] min-w-[38px] items-center justify-center rounded-full text-white/90 transition-colors hover:bg-[#6B0B0A]/30 hover:text-[#C81D1A] sm:min-h-[40px] sm:min-w-[40px]"
            >
              <Bell className="h-4 w-4 sm:h-4.5 sm:w-4.5" />
              {totalBellBadge > 0 && (
                <span className="absolute top-1 right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#C81D1A] px-1 text-[9px] font-extrabold text-white">
                  {totalBellBadge > 9 ? '9+' : totalBellBadge}
                </span>
              )}
            </button>

            {bellOpen && (
              <div className="tcd-slide-down absolute right-0 mt-2 w-80 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-[#6B0B0A]/75 bg-[#050202]/98 shadow-[0_24px_60px_-15px_rgba(200,29,26,0.45)] backdrop-blur-md">
                <div className="flex items-center gap-1 border-b border-[#291212] p-2">
                  <button
                    type="button"
                    onClick={() => setBellTab('drops')}
                    className={`tcd-display-label flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-lg text-xs transition-colors ${
                      bellTab === 'drops'
                        ? 'bg-[#C81D1A] text-white'
                        : 'text-[#a1a1aa] hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    <BellRing className="h-3.5 w-3.5" />
                    <span>{language === 'HI' ? 'आने वाली' : 'Drops'} ({activeReminderCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBellTab('inbox')}
                    className={`tcd-display-label flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-lg text-xs transition-colors ${
                      bellTab === 'inbox'
                        ? 'bg-[#C81D1A] text-white'
                        : 'text-[#a1a1aa] hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    <Gift className="h-3.5 w-3.5" />
                    <span>{language === 'HI' ? 'मैसेज' : 'Inbox'} ({unreadInboxCount || notifications.length})</span>
                  </button>
                </div>

                {bellTab === 'inbox' ? (
                  notifications.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-[#a1a1aa]">
                      {language === 'HI'
                        ? 'अभी कोई नया मैसेज या प्लान अपडेट नहीं है।'
                        : 'No plan messages or notifications yet.'}
                    </div>
                  ) : (
                    <div className="max-h-80 divide-y divide-[#1f0d0d] overflow-y-auto">
                      {notifications.map((notif) => (
                        <button
                          key={notif.id}
                          type="button"
                          onClick={() => {
                            setBellOpen(false);
                            onOpenNotification(notif);
                          }}
                          className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-[#140606]/80"
                        >
                          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#C81D1A]/60 bg-[#6B0B0A]/35 text-[#fbbf24]">
                            {notif.kind === 'plan_revoked' ? (
                              <Gift className="h-4 w-4 text-[#fca5a5]" />
                            ) : (
                              <Crown className="h-4 w-4" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate font-display text-sm font-bold text-white">
                                {notif.title}
                              </p>
                              {!notif.isRead && (
                                <span className="h-2 w-2 shrink-0 rounded-full bg-[#C81D1A]" />
                              )}
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-[#a1a1aa]">
                              {notif.message}
                            </p>
                            {notif.planName && (
                              <span className="mt-1 inline-block rounded bg-[#C81D1A]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#fca5a5]">
                                {notif.planName}
                              </span>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  )
                ) : reminders.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-[#a1a1aa]">
                    {language === 'HI'
                      ? 'अभी कोई आगामी रिलीज़ निर्धारित नहीं है।'
                      : 'No upcoming movie reminders scheduled yet.'}
                  </div>
                ) : (
                  <div className="max-h-80 divide-y divide-[#1f0d0d] overflow-y-auto">
                    {reminders.map((rem) => {
                      const info = formatCountdownLabel(rem.releaseDate);
                      const isSet = subscribedReminderIds.has(rem.id);
                      return (
                        <div key={rem.id} className="flex items-start gap-3 px-4 py-3 hover:bg-[#140606]/70">
                          <img
                            src={rem.posterUrl}
                            alt={rem.title}
                            referrerPolicy="no-referrer"
                            className="h-14 w-10 shrink-0 rounded object-cover ring-1 ring-[#291212]"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-display text-sm font-extrabold uppercase text-white">
                              {rem.title}
                            </p>
                            <p className="mt-0.5 flex items-center gap-1 text-[10px] font-semibold text-[#C81D1A]">
                              <Calendar className="h-3 w-3" />
                              <span>{rem.countdownBadge || info.label}</span>
                            </p>
                            <p className="text-[10px] text-[#a1a1aa]">{info.formattedDate}</p>
                            <div className="mt-2 flex items-center gap-2">
                              <button
                                type="button"
                                data-spark="normal"
                                onClick={() => onToggleReminder(rem)}
                                className={`tcd-display-label inline-flex min-h-[28px] items-center gap-1 rounded-full px-3 text-[11px] transition-colors ${
                                  isSet
                                    ? 'border border-[#C81D1A] bg-[#6B0B0A]/50 text-white hover:bg-[#6B0B0A]'
                                    : 'bg-[#C81D1A] text-white hover:bg-[#E02420]'
                                }`}
                              >
                                {isSet ? <Check className="h-3 w-3" /> : <Bell className="h-3 w-3" />}
                                <span>{isSet ? 'Reminded' : 'Remind Me'}</span>
                              </button>
                              {rem.trailerUrl && (
                                <a
                                  href={rem.trailerUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#d4d4d8] hover:text-[#C81D1A]"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>Trailer</span>
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onToggleLanguage(language === 'EN' ? 'HI' : 'EN')}
            aria-label="Toggle language between English and Hindi"
            className="flex min-h-[38px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-1.5 text-[11px] font-semibold text-white/90 transition-colors hover:bg-[#6B0B0A]/30 sm:min-h-[40px] sm:gap-1.5 sm:px-2.5 sm:text-xs"
          >
            <Globe className="h-3.5 w-3.5 text-[#C81D1A] sm:h-4 sm:w-4" />
            <span>{language}</span>
          </button>

          {user ? (
            <div ref={accountRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setAccountMenuOpen((prev) => !prev);
                  setBellOpen(false);
                }}
                aria-label="Account menu"
                className="flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#C81D1A]/75 bg-[#0a0404] px-1.5 text-xs font-semibold text-white transition-colors hover:border-[#C81D1A] sm:min-h-[40px] sm:gap-2 sm:px-3"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#C81D1A] font-display text-xs font-bold text-white">
                  {userInitial}
                </span>
                <span className="hidden max-w-[90px] truncate sm:inline">
                  {user.displayName || copy.viewerAccount}
                </span>
              </button>

              {accountMenuOpen && (
                <div className="tcd-slide-down absolute right-0 mt-2 w-56 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-[#6B0B0A]/70 bg-[#050202] py-2 shadow-2xl">
                  <div className="border-b border-[#291212] px-4 py-2.5">
                    <p className="truncate text-sm font-semibold text-white">
                      {user.displayName || copy.viewerAccount}
                    </p>
                    <p className="truncate text-xs text-[#a1a1aa]">{user.email}</p>
                    <p className="mt-1.5 text-[11px] font-bold text-[#C81D1A]">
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
                    className="flex min-h-[40px] w-full items-center gap-2.5 px-4 py-2 text-left text-xs font-semibold text-white/90 transition-colors hover:bg-[#6B0B0A]/25 hover:text-[#C81D1A]"
                  >
                    <span>{entitlements.hasPremiumAccess ? 'Manage Plan' : 'Upgrade to Premium'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setAccountMenuOpen(false);
                      await logOut();
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 px-4 py-2 text-left text-xs font-semibold text-white/90 transition-colors hover:bg-[#6B0B0A]/25 hover:text-[#C81D1A]"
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
              data-spark="normal"
              onClick={onOpenAuth}
              className="tcd-display-label min-h-[36px] shrink-0 whitespace-nowrap rounded-full border border-[#C81D1A] bg-[#C81D1A] px-3.5 py-1 text-xs text-white transition-colors hover:bg-[#E02420] sm:min-h-[38px] sm:px-5 sm:py-1.5 sm:text-sm"
            >
              {copy.signIn}
            </button>
          )}

          {/* Mobile menu trigger */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-white transition-colors hover:bg-[#6B0B0A]/30 lg:hidden"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Expandable Inline Search Bar */}
      {searchOpen && (
        <div className="tcd-slide-down border-t border-[#291212] bg-[#000000]/98 px-4 py-3 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-3xl items-center gap-3 rounded-full border border-[#6B0B0A]/60 bg-[#0a0404] px-4 focus-within:border-[#C81D1A]">
            <Search className="h-4 w-4 shrink-0 text-[#C81D1A]" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={copy.searchPlaceholder}
              className="min-h-[44px] w-full bg-transparent text-sm text-white placeholder-[#71717a] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="shrink-0 text-xs font-semibold text-[#C81D1A] hover:underline"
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
          className="tcd-slide-down border-t border-[#291212] bg-[#000000]/98 px-4 py-3 backdrop-blur-md lg:hidden"
        >
          <div className="flex flex-col gap-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`tcd-display-label flex min-h-[44px] items-center justify-between rounded-lg px-3 text-left text-base transition-colors ${
                  activeNav === item.id
                    ? 'bg-[#6B0B0A]/45 text-white border-l-2 border-[#C81D1A]'
                    : 'text-white/85 hover:bg-[#140606]'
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
