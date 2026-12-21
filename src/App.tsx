import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { CheckCircle2, ChevronLeft, ChevronRight, Clock, Crown, Loader2, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminConsole } from './components/AdminConsole';
import { AuthModal } from './components/AuthModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { HeroBanner } from './components/HeroBanner';
import { HumanVerifyGate } from './components/HumanVerifyGate';
import { MovieCard } from './components/MovieCard';
import { MovieDetailView } from './components/MovieDetailView';
import { Navbar } from './components/Navbar';
import { PremiumPlansView } from './components/PremiumPlansView';
import { ToastStack } from './components/Toast';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { SubscriptionProvider, useSubscription } from './contexts/SubscriptionContext';
import { STARTER_CATALOG_ITEMS, UI_COPY } from './lib/constants';
import { db, handleFirestoreError, OperationType } from './lib/firebase';
import type { MovieRecord, NavSection, StreamingFilter, ToastMessage, UILanguage } from './lib/types';

function readRoute(): { mode: 'public' | 'premium' | 'admin'; movieId: string | null } {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/admin') {
    return { mode: 'admin', movieId: null };
  }
  if (path === '/premium') {
    return { mode: 'premium', movieId: null };
  }
  const watchMatch = path.match(/^\/watch\/([a-zA-Z0-9_-]+)$/);
  if (watchMatch?.[1]) {
    return { mode: 'public', movieId: watchMatch[1] };
  }
  return { mode: 'public', movieId: null };
}

const LOCAL_PREVIEW_MOVIES: MovieRecord[] = STARTER_CATALOG_ITEMS.map((item, idx) => ({
  ...item,
  id: `preview_${idx + 1}`,
  createdByUid: 'local_preview',
  isLocalPreview: true,
}));

function TrendCallDoomApp() {
  const { syncPreferredLanguage } = useAuth();
  const { returnNotice, retryReturnCheck, dismissReturnNotice } = useSubscription();
  const [route, setRoute] = useState(readRoute);
  const [catalog, setCatalog] = useState<MovieRecord[]>(LOCAL_PREVIEW_MOVIES);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [activeNav, setActiveNav] = useState<NavSection>(
    () => (readRoute().mode === 'premium' ? 'premium' : 'home'),
  );
  const [streamingFilter, setStreamingFilter] = useState<StreamingFilter>('movie');
  const [searchQuery, setSearchQuery] = useState('');
  const [language, setLanguage] = useState<UILanguage>(() => {
    try {
      const saved = window.localStorage.getItem('tcd_lang');
      return saved === 'HI' ? 'HI' : 'EN';
    } catch {
      return 'EN';
    }
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingPlayMovieId, setPendingPlayMovieId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const trendingRailRef = useRef<HTMLDivElement>(null);

  const copy = UI_COPY[language];

  const notify = useCallback((tone: ToastMessage['tone'], text: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    const next = readRoute();
    setRoute(next);
    if (next.mode === 'premium') {
      setActiveNav('premium');
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = readRoute();
      setRoute(next);
      if (next.mode === 'premium') setActiveNav('premium');
      else if (next.mode === 'public' && activeNav === 'premium') setActiveNav('home');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [activeNav]);

  // Real-time live sync listener across all viewers & devices (bounded with limit(60))
  useEffect(() => {
    const liveQuery = query(
      collection(db, 'movies'),
      where('isPublished', '==', true),
      limit(60),
    );
    const unsubscribe = onSnapshot(
      liveQuery,
      (snap) => {
        if (snap.empty) {
          setCatalog(LOCAL_PREVIEW_MOVIES);
        } else {
          const docs: MovieRecord[] = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<MovieRecord, 'id'>),
          }));
          docs.sort((a, b) => {
            if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
            return b.releaseYear - a.releaseYear || a.title.localeCompare(b.title);
          });
          setCatalog(docs);
        }
        setLoadingCatalog(false);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'movies');
        } catch {
          setCatalog(LOCAL_PREVIEW_MOVIES);
        }
        setLoadingCatalog(false);
      },
    );
    return unsubscribe;
  }, []);

  const handleToggleLanguage = useCallback(
    (nextLang: UILanguage) => {
      setLanguage(nextLang);
      try {
        window.localStorage.setItem('tcd_lang', nextLang);
      } catch {
        // Ignore storage restrictions
      }
      void syncPreferredLanguage(nextLang);
    },
    [syncPreferredLanguage],
  );

  const featuredMovies = useMemo(() => {
    const starred = catalog.filter((m) => m.isFeatured);
    return starred.length > 0 ? starred : catalog.slice(0, 1);
  }, [catalog]);

  const selectedMovie = useMemo(() => {
    if (!route.movieId) return null;
    return catalog.find((m) => m.id === route.movieId) ?? null;
  }, [catalog, route.movieId]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = catalog;

    if (q) {
      list = list.filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          m.genres.some((g) => g.toLowerCase().includes(q)) ||
          m.synopsis.toLowerCase().includes(q) ||
          String(m.releaseYear).includes(q),
      );
      return list;
    }

    if (activeNav === 'movie') {
      list = list.filter((m) => m.category === 'movie');
    } else if (activeNav === 'tv_show') {
      list = list.filter((m) => m.category === 'tv_show');
    } else if (activeNav === 'web_series') {
      list = list.filter((m) => m.category === 'web_series');
    } else if (activeNav === 'premium') {
      list = list.filter((m) => m.isPremium);
    } else {
      if (streamingFilter === 'anime') {
        list = list.filter((m) => m.category === 'anime');
      } else if (streamingFilter === 'tv_show') {
        list = list.filter((m) => m.category === 'tv_show' || m.category === 'web_series');
      } else {
        const moviesOnly = list.filter((m) => m.category === 'movie');
        list = moviesOnly.length >= 4 ? moviesOnly : list;
      }
    }

    return list;
  }, [activeNav, catalog, searchQuery, streamingFilter]);

  const sectionHeading = useMemo(() => {
    if (searchQuery.trim()) return copy.searchHeading;
    if (activeNav === 'tv_show') return copy.tvShowsHeading;
    if (activeNav === 'web_series') return copy.webSeriesHeading;
    if (activeNav === 'premium') return copy.premiumHeading;
    if (activeNav === 'home' && streamingFilter === 'anime') return copy.animeHeading;
    if (activeNav === 'home' && streamingFilter === 'tv_show') return copy.tvShowsHeading;
    return copy.upcomingMovies;
  }, [activeNav, copy, searchQuery, streamingFilter]);

  const relatedMovies = useMemo(() => {
    if (!selectedMovie) return [];
    return catalog.filter((m) => m.id !== selectedMovie.id).slice(0, 4);
  }, [catalog, selectedMovie]);

  const trendingMovies = useMemo(() => {
    return [...catalog]
      .sort((a, b) => b.rating - a.rating || b.releaseYear - a.releaseYear)
      .slice(0, 10);
  }, [catalog]);

  const scrollTrending = (dir: -1 | 1) => {
    const rail = trendingRailRef.current;
    if (!rail) return;
    rail.scrollBy({ left: dir * Math.max(260, rail.clientWidth * 0.72), behavior: 'smooth' });
  };

  const handleSelectNav = (nav: NavSection) => {
    setActiveNav(nav);
    setSearchQuery('');
    if (nav === 'premium') {
      navigate('/premium');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (route.movieId || route.mode === 'premium') {
      navigate('/');
    }
    window.setTimeout(() => {
      if (nav === 'home') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        document.getElementById('catalog-section')?.scrollIntoView({ behavior: 'smooth' });
      }
    }, 30);
  };

  const handleOpenMovie = (movie: MovieRecord) => {
    setPendingPlayMovieId(null);
    navigate(`/watch/${movie.id}`);
  };

  // Secret /admin route — never linked anywhere publicly
  if (route.mode === 'admin') {
    return (
      <>
        <AdminConsole
          onExit={() => navigate('/')}
          onCatalogMutated={() => {
            // Live Firestore onSnapshot keeps public catalog synced automatically
          }}
          onNotify={notify}
        />
        <ToastStack
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#0b0c0e] text-[#f8fafc]">
      <Navbar
        activeNav={activeNav}
        onSelectNav={handleSelectNav}
        searchQuery={searchQuery}
        onSearchChange={(q) => {
          setSearchQuery(q);
          if ((route.movieId || route.mode === 'premium') && q.trim()) {
            setActiveNav('home');
            navigate('/');
          }
        }}
        language={language}
        onToggleLanguage={handleToggleLanguage}
        onOpenAuth={() => {
          setPendingPlayMovieId(null);
          setAuthModalOpen(true);
        }}
        onResetHome={() => {
          setActiveNav('home');
          setStreamingFilter('movie');
          setSearchQuery('');
          navigate('/');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      <main className="flex-1">
        {returnNotice && (
          <div className="fixed top-[68px] right-3 left-3 z-40 mx-auto max-w-2xl sm:top-[76px]">
            <div
              className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs shadow-xl backdrop-blur-md sm:text-sm ${
                returnNotice.status === 'paid'
                  ? 'border-[#c8f31d]/60 bg-[#141910]/95 text-white'
                  : 'border-[#2f353d] bg-[#141619]/95 text-[#e5e7eb]'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {returnNotice.status === 'verifying' ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#c8f31d]" />
                ) : returnNotice.status === 'paid' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#c8f31d]" />
                ) : (
                  <Clock className="h-4 w-4 shrink-0 text-[#f59e0b]" />
                )}
                <span className="truncate">{returnNotice.message}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {(returnNotice.status === 'pending' ||
                  returnNotice.status === 'expired' ||
                  returnNotice.status === 'error') && (
                  <button
                    type="button"
                    onClick={retryReturnCheck}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-[#c8f31d]/70 px-3 text-[11px] font-bold text-[#c8f31d] hover:bg-[#c8f31d] hover:text-[#0b0c0e]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Check Again</span>
                  </button>
                )}
                {returnNotice.status !== 'verifying' && (
                  <button
                    type="button"
                    onClick={dismissReturnNotice}
                    aria-label="Dismiss payment status"
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[#9ca3af] hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {route.mode === 'premium' ? (
          <PremiumPlansView
            language={language}
            catalog={catalog}
            onBack={() => {
              setActiveNav('home');
              navigate('/');
            }}
            onSelectMovie={handleOpenMovie}
            onRequireAuth={() => setAuthModalOpen(true)}
            onNotify={notify}
          />
        ) : selectedMovie ? (
          <MovieDetailView
            movie={selectedMovie}
            relatedMovies={relatedMovies}
            language={language}
            autoPlayAfterAuth={pendingPlayMovieId === selectedMovie.id}
            onBack={() => navigate('/')}
            onSelectMovie={handleOpenMovie}
            onRequireAuth={() => {
              setPendingPlayMovieId(selectedMovie.id);
              setAuthModalOpen(true);
            }}
            onOpenPremium={() => handleSelectNav('premium')}
            onNotify={notify}
          />
        ) : (
          <>
            {!searchQuery.trim() && activeNav === 'home' && (
              <HeroBanner
                featuredMovies={featuredMovies}
                language={language}
                onPlayNow={handleOpenMovie}
              />
            )}

            {!searchQuery.trim() && activeNav === 'home' && trendingMovies.length >= 2 && (
              <section
                aria-label="Trending now"
                className="mx-auto max-w-7xl px-3 pt-7 sm:px-6 sm:pt-11 lg:px-8"
              >
                <div className="flex items-end justify-between gap-4">
                  <div>
                    <p className="font-display text-[11px] font-semibold tracking-[0.2em] text-[#c8f31d] sm:text-xs sm:tracking-[0.22em]">
                      {language === 'HI' ? 'टॉप पिक्स' : 'TOP PICKS'}
                    </p>
                    <h2 className="mt-1 font-display text-xl font-bold tracking-tight text-white sm:text-3xl">
                      {language === 'HI' ? 'ट्रेंडिंग अभी' : 'Trending Now'}
                    </h2>
                  </div>
                  <div className="hidden items-center gap-2 sm:flex">
                    <button
                      type="button"
                      onClick={() => scrollTrending(-1)}
                      aria-label="Scroll trending left"
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[#24282e] bg-[#141619] text-[#d1d5db] transition-colors hover:border-[#c8f31d] hover:text-[#c8f31d]"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => scrollTrending(1)}
                      aria-label="Scroll trending right"
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[#24282e] bg-[#141619] text-[#d1d5db] transition-colors hover:border-[#c8f31d] hover:text-[#c8f31d]"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div
                  ref={trendingRailRef}
                  className="no-scrollbar -mx-3 mt-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-3 pb-2 sm:mx-0 sm:mt-5 sm:gap-5 sm:px-0"
                >
                  {trendingMovies.map((movie, idx) => (
                    <div
                      key={`trend_${movie.id}`}
                      className="w-[44vw] max-w-[210px] shrink-0 snap-start sm:w-[200px] lg:w-[216px]"
                    >
                      <MovieCard movie={movie} onSelect={handleOpenMovie} index={idx} />
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section
              id="catalog-section"
              className={`mx-auto max-w-7xl px-3 pb-14 sm:px-6 sm:pb-16 lg:px-8 ${
                !searchQuery.trim() && activeNav === 'home' ? 'pt-7 sm:pt-12' : 'pt-20 sm:pt-28'
              }`}
            >
              {/* Section Heading + Filter Segmented Buttons */}
              <div className="flex flex-col gap-3.5 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
                <div>
                  <p className="font-display text-[11px] font-semibold tracking-[0.2em] text-[#c8f31d] sm:text-xs sm:tracking-[0.22em]">
                    {copy.onlineStreaming}
                  </p>
                  <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-white sm:mt-1.5 sm:text-4xl">
                    {sectionHeading}
                  </h2>
                </div>

                {activeNav === 'home' && !searchQuery.trim() && (
                  <div
                    role="tablist"
                    aria-label="Filter catalog"
                    className="no-scrollbar -mx-3 flex flex-nowrap items-center gap-2 overflow-x-auto px-3 pb-0.5 sm:mx-0 sm:px-0 sm:pb-0"
                  >
                    {(
                      [
                        { id: 'movie', label: copy.tabMovies },
                        { id: 'tv_show', label: copy.tabTvShows },
                        { id: 'anime', label: copy.tabAnime },
                      ] as const
                    ).map((tab) => {
                      const active = streamingFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          role="tab"
                          aria-selected={active}
                          type="button"
                          onClick={() => setStreamingFilter(tab.id)}
                          className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-full px-4 text-xs font-semibold transition-all duration-200 sm:px-5 ${
                            active
                              ? 'border border-[#c8f31d] bg-[#c8f31d] text-[#0b0c0e]'
                              : 'border border-[#24282e] bg-[#141619] text-[#d1d5db] hover:border-[#c8f31d]/60 hover:text-white'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Poster Grid */}
              {loadingCatalog ? (
                <div className="mt-6 grid grid-cols-2 gap-3 sm:mt-8 sm:gap-6 md:grid-cols-3 lg:grid-cols-4">
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((slot) => (
                    <div key={slot}>
                      <div className="tcd-skeleton aspect-[3/4] w-full rounded-xl" />
                      <div className="tcd-skeleton mt-2.5 h-3.5 w-3/4 rounded sm:mt-3 sm:h-4" />
                      <div className="tcd-skeleton mt-2 h-3 w-1/2 rounded" />
                    </div>
                  ))}
                </div>
              ) : filteredCatalog.length === 0 ? (
                <div className="tcd-fade-up mt-8 rounded-xl border border-[#24282e] bg-[#141619] px-5 py-12 text-center sm:mt-10 sm:px-6 sm:py-16">
                  <p className="text-sm text-[#d1d5db]">{copy.noResults}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNav('home');
                      setStreamingFilter('movie');
                      setSearchQuery('');
                    }}
                    className="mt-4 min-h-[40px] rounded-full border border-[#c8f31d] px-5 text-xs font-bold text-[#c8f31d] transition-colors hover:bg-[#c8f31d] hover:text-[#0b0c0e]"
                  >
                    {copy.resetFilters}
                  </button>
                </div>
              ) : (
                <div
                  key={`${activeNav}_${streamingFilter}_${searchQuery.trim()}`}
                  className="mt-6 grid grid-cols-2 gap-3 sm:mt-8 sm:gap-6 md:grid-cols-3 lg:grid-cols-4"
                >
                  {filteredCatalog.map((movie, idx) => (
                    <MovieCard key={movie.id} movie={movie} onSelect={handleOpenMovie} index={idx} />
                  ))}
                </div>
              )}
            </section>

            {/* Clean Single-Elevation Membership CTA Banner */}
            {activeNav === 'home' && !searchQuery.trim() && (
              <section className="mx-auto max-w-7xl px-3 pb-16 sm:px-6 sm:pb-20 lg:px-8">
                <div className="flex flex-col items-start justify-between gap-5 rounded-2xl border border-[#24282e] bg-[#141619] px-5 py-7 sm:flex-row sm:items-center sm:px-8 sm:py-9">
                  <div className="max-w-xl">
                    <p className="inline-flex items-center gap-1.5 font-display text-[11px] font-semibold tracking-[0.2em] text-[#c8f31d]">
                      <Crown className="h-3.5 w-3.5" />
                      <span>{language === 'HI' ? 'प्रीमियम एक्सेस' : 'MEMBERSHIP'}</span>
                    </p>
                    <h2 className="mt-1.5 font-display text-xl font-bold tracking-tight text-white sm:text-2xl">
                      {language === 'HI'
                        ? 'सभी फिल्में और एक्सक्लूसिव टाइटल बिना रुकावट देखें'
                        : 'Unlock full HD streaming and exclusive premieres'}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#9ca3af] sm:text-sm">
                      {language === 'HI'
                        ? 'UPI से तुरंत पेमेंट करें और सभी डिवाइस पर कभी भी देखें।'
                        : 'Instant activation with UPI across mobile, tablet, and desktop.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectNav('premium')}
                    className="min-h-[44px] w-full shrink-0 rounded-full bg-[#c8f31d] px-6 text-xs font-bold tracking-wide text-[#0b0c0e] transition-all duration-200 hover:scale-[1.03] hover:bg-[#d7ff36] sm:w-auto sm:px-7 sm:text-sm"
                  >
                    {language === 'HI' ? 'प्लान देखें' : 'View Plans'}
                  </button>
                </div>
              </section>
            )}
          </>
        )}
      </main>

      <Footer language={language} onSelectNav={handleSelectNav} />

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={() => {
          notify('success', 'Signed in! Enjoy streaming on TRENDCALLDOOM.');
        }}
      />

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />

      <HumanVerifyGate language={language} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <SubscriptionProvider>
          <TrendCallDoomApp />
        </SubscriptionProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
