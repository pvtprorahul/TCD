import { collection, doc, limit, onSnapshot, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { CheckCircle2, ChevronLeft, ChevronRight, Clock, Crown, Loader2, RefreshCw, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthModal } from './components/AuthModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { HeroBanner } from './components/HeroBanner';
import { HumanVerifyGate } from './components/HumanVerifyGate';
import { MovieCard } from './components/MovieCard';
import { Navbar } from './components/Navbar';
import { SparkBurstOverlay } from './components/SparkBurstOverlay';
import { SubscriptionWelcomeModal } from './components/SubscriptionWelcomeModal';
import { ToastStack } from './components/Toast';
import { UpcomingRemindersRail } from './components/UpcomingRemindersRail';

const AdminConsole = lazy(() =>
  import('./components/AdminConsole').then((m) => ({ default: m.AdminConsole })),
);
const MovieDetailView = lazy(() =>
  import('./components/MovieDetailView').then((m) => ({ default: m.MovieDetailView })),
);
const PremiumPlansView = lazy(() =>
  import('./components/PremiumPlansView').then((m) => ({ default: m.PremiumPlansView })),
);

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-[#000000]">
      <Loader2 className="h-8 w-8 animate-spin text-[#C81D1A]" />
    </div>
  );
}
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { SubscriptionProvider, useSubscription } from './contexts/SubscriptionContext';
import { toggleUserReminderSubscription } from './lib/analytics';
import { STARTER_CATALOG_ITEMS, UI_COPY } from './lib/constants';
import { db, handleFirestoreError, OperationType } from './lib/firebase';
import type {
  MovieRecord,
  NavSection,
  StreamingFilter,
  ToastMessage,
  UILanguage,
  UpcomingReminder,
  UserNotificationEntry,
} from './lib/types';
import { applyDocumentSeo, getMovieSeo, getRouteSeo } from './lib/seo';

function readRoute(): {
  mode: 'public' | 'premium' | 'admin';
  movieId: string | null;
  section?: NavSection;
  filter?: StreamingFilter;
} {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/admin' || path.startsWith('/admin/')) {
    return { mode: 'admin', movieId: null };
  }
  if (path === '/premium') {
    return { mode: 'premium', movieId: null, section: 'premium' };
  }
  if (path === '/movies') {
    return { mode: 'public', movieId: null, section: 'movie' };
  }
  if (path === '/tv-shows') {
    return { mode: 'public', movieId: null, section: 'tv_show' };
  }
  if (path === '/web-series') {
    return { mode: 'public', movieId: null, section: 'web_series' };
  }
  if (path === '/anime') {
    return { mode: 'public', movieId: null, section: 'home', filter: 'anime' };
  }
  const watchMatch = path.match(/^\/watch\/([a-zA-Z0-9_-]+)$/);
  if (watchMatch?.[1]) {
    return { mode: 'public', movieId: watchMatch[1] };
  }
  return { mode: 'public', movieId: null, section: 'home' };
}

const LOCAL_PREVIEW_MOVIES: MovieRecord[] = STARTER_CATALOG_ITEMS.map((item, idx) => ({
  ...item,
  id: `preview_${idx + 1}`,
  createdByUid: 'local_preview',
  isLocalPreview: true,
}));

function TrendCallDoomApp() {
  const { user, syncPreferredLanguage } = useAuth();
  const { returnNotice, retryReturnCheck, dismissReturnNotice, refreshEntitlements } = useSubscription();
  const [route, setRoute] = useState(readRoute);
  const [catalog, setCatalog] = useState<MovieRecord[]>(LOCAL_PREVIEW_MOVIES);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [reminders, setReminders] = useState<UpcomingReminder[]>([]);
  const [subscribedReminderIds, setSubscribedReminderIds] = useState<Set<string>>(new Set());
  const [notifications, setNotifications] = useState<UserNotificationEntry[]>([]);
  const [activeNotification, setActiveNotification] = useState<UserNotificationEntry | null>(null);
  const shownNotifIdsRef = useRef<Set<string>>(new Set());
  const [activeNav, setActiveNav] = useState<NavSection>(
    () => readRoute().section ?? 'home',
  );
  const [streamingFilter, setStreamingFilter] = useState<StreamingFilter>(
    () => readRoute().filter ?? 'movie',
  );
  const [searchQuery, setSearchQuery] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('q') ?? '';
    } catch {
      return '';
    }
  });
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
  const toastTimersRef = useRef<Set<number>>(new Set());
  const navScrollTimerRef = useRef<number | null>(null);
  const activeNavRef = useRef<NavSection>(activeNav);
  const refreshEntitlementsRef = useRef(refreshEntitlements);

  activeNavRef.current = activeNav;
  refreshEntitlementsRef.current = refreshEntitlements;

  const copy = UI_COPY[language];

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
      if (navScrollTimerRef.current) {
        window.clearTimeout(navScrollTimerRef.current);
        navScrollTimerRef.current = null;
      }
    };
  }, []);

  const notify = useCallback((tone: ToastMessage['tone'], text: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    const tid = window.setTimeout(() => {
      toastTimersRef.current.delete(tid);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
    toastTimersRef.current.add(tid);
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    const next = readRoute();
    setRoute(next);
    if (next.section) {
      setActiveNav(next.section);
    }
    if (next.filter) {
      setStreamingFilter(next.filter);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = readRoute();
      setRoute(next);
      if (next.section) {
        setActiveNav(next.section);
      } else if (next.mode === 'public' && activeNavRef.current === 'premium') {
        setActiveNav('home');
      }
      if (next.filter) {
        setStreamingFilter(next.filter);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Real-time live sync listener for published movies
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

  // Real-time listener for published upcoming movie reminders
  useEffect(() => {
    const remQuery = query(
      collection(db, 'reminders'),
      where('isPublished', '==', true),
      limit(24),
    );
    const unsubscribe = onSnapshot(
      remQuery,
      (snap) => {
        const list: UpcomingReminder[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<UpcomingReminder, 'id'>),
        }));
        list.sort((a, b) => {
          const ta = new Date(a.releaseDate).getTime() || 0;
          const tb = new Date(b.releaseDate).getTime() || 0;
          return ta - tb;
        });
        setReminders(list);
      },
      () => {
        setReminders([]);
      },
    );
    return unsubscribe;
  }, []);

  // Sync current authenticated user's subscribed reminders
  useEffect(() => {
    if (!user) {
      setSubscribedReminderIds(new Set());
      return;
    }
    const subQuery = query(
      collection(db, 'user_reminders'),
      where('uid', '==', user.uid),
      limit(60),
    );
    const unsubscribe = onSnapshot(
      subQuery,
      (snap) => {
        const next = new Set<string>();
        snap.docs.forEach((d) => {
          const remId = d.data()?.reminderId as string | undefined;
          if (remId) next.add(remId);
        });
        setSubscribedReminderIds(next);
      },
      () => {
        setSubscribedReminderIds(new Set());
      },
    );
    return unsubscribe;
  }, [user]);

  // Real-time listener for user plan gift & welcome notifications
  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setActiveNotification(null);
      shownNotifIdsRef.current.clear();
      return;
    }
    const notifQuery = query(
      collection(db, 'user_notifications'),
      where('uid', '==', user.uid),
      limit(25),
    );
    const unsubscribe = onSnapshot(
      notifQuery,
      (snap) => {
        const list: UserNotificationEntry[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<UserNotificationEntry, 'id'>),
        }));
        list.sort((a, b) => {
          const ta = (a.createdAt as { seconds?: number })?.seconds || 0;
          const tb = (b.createdAt as { seconds?: number })?.seconds || 0;
          return tb - ta;
        });
        setNotifications(list);

        const nextUnread = list.find((n) => !n.isRead && !shownNotifIdsRef.current.has(n.id));
        if (nextUnread) {
          shownNotifIdsRef.current.add(nextUnread.id);
          setActiveNotification(nextUnread);
          void refreshEntitlementsRef.current();
        }
      },
      () => {
        setNotifications([]);
      },
    );
    return unsubscribe;
  }, [user]);

  const markNotificationRead = useCallback(async (notif: UserNotificationEntry) => {
    if (notif.isRead) return;
    try {
      await updateDoc(doc(db, 'user_notifications', notif.id), {
        isRead: true,
        readAt: serverTimestamp(),
      });
    } catch {
      // ignore if already removed
    }
  }, []);

  const handleToggleReminder = useCallback(
    async (reminder: UpcomingReminder) => {
      if (!user) {
        setPendingPlayMovieId(null);
        setAuthModalOpen(true);
        notify('info', 'Sign in to get notified when this movie drops.');
        return;
      }
      if (!user.emailVerified) {
        notify('error', 'Please verify your email address before setting reminders.');
        return;
      }
      const isCurrentlySet = subscribedReminderIds.has(reminder.id);
      try {
        const nowSet = await toggleUserReminderSubscription(reminder, isCurrentlySet);
        notify(
          'success',
          nowSet
            ? `Reminder set for "${reminder.title}".`
            : `Removed reminder for "${reminder.title}".`,
        );
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Unable to update reminder.');
      }
    },
    [notify, subscribedReminderIds, user],
  );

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

  useEffect(() => {
    if (selectedMovie) {
      applyDocumentSeo(getMovieSeo(selectedMovie));
      return;
    }
    applyDocumentSeo(getRouteSeo(route.mode, activeNav, streamingFilter, searchQuery));
  }, [activeNav, route.mode, searchQuery, selectedMovie, streamingFilter]);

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
    if (navScrollTimerRef.current) window.clearTimeout(navScrollTimerRef.current);
    navScrollTimerRef.current = window.setTimeout(() => {
      navScrollTimerRef.current = null;
      if (nav === 'home') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        document.getElementById('catalog-section')?.scrollIntoView({ behavior: 'smooth' });
      }
    }, 30);
  };

  const handleOpenMovie = useCallback(
    (movie: MovieRecord) => {
      setPendingPlayMovieId(null);
      navigate(`/watch/${movie.id}`);
    },
    [navigate],
  );

  // Secret /admin route — never linked anywhere publicly
  if (route.mode === 'admin') {
    return (
      <>
        <Suspense fallback={<RouteLoadingFallback />}>
          <AdminConsole
            onExit={() => navigate('/')}
            onCatalogMutated={() => {
              // Live Firestore onSnapshot keeps public catalog synced automatically
            }}
            onNotify={notify}
          />
        </Suspense>
        <ToastStack
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
        <SparkBurstOverlay />
      </>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#000000] text-[#FFFFFF]">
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
        reminders={reminders}
        subscribedReminderIds={subscribedReminderIds}
        onToggleReminder={(rem) => void handleToggleReminder(rem)}
        notifications={notifications}
        onOpenNotification={(notif) => {
          setActiveNotification(notif);
          void markNotificationRead(notif);
        }}
      />

      <main className="flex-1">
        {returnNotice && (
          <div className="fixed top-[68px] right-3 left-3 z-40 mx-auto max-w-2xl sm:top-[76px]">
            <div
              className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs shadow-xl sm:text-sm ${
                returnNotice.status === 'paid'
                  ? 'border-[#C81D1A]/75 bg-[#120404] text-white'
                  : 'border-[#6B0B0A]/70 bg-[#0a0404] text-[#e4e4e7]'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {returnNotice.status === 'verifying' ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#C81D1A]" />
                ) : returnNotice.status === 'paid' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#C81D1A]" />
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
                    className="tcd-display-label inline-flex min-h-[32px] items-center gap-1 rounded-full border border-[#C81D1A] px-3 text-[11px] text-white hover:bg-[#C81D1A]"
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
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[#a1a1aa] hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {route.mode === 'premium' ? (
          <Suspense fallback={<RouteLoadingFallback />}>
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
          </Suspense>
        ) : selectedMovie ? (
          <Suspense fallback={<RouteLoadingFallback />}>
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
          </Suspense>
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
                    <p className="tcd-display-label text-xs text-[#C81D1A]">
                      {language === 'HI' ? 'टॉप पिक्स' : 'TOP PICKS'}
                    </p>
                    <h2 className="tcd-display-grunge mt-0.5 text-2xl text-white sm:text-4xl">
                      {language === 'HI' ? 'ट्रेंडिंग अभी' : 'Trending Now'}
                    </h2>
                  </div>
                  <div className="hidden items-center gap-2 sm:flex">
                    <button
                      type="button"
                      data-spark="subtle"
                      onClick={() => scrollTrending(-1)}
                      aria-label="Scroll trending left"
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[#291212] bg-[#0a0404] text-[#d4d4d8] transition-colors hover:border-[#C81D1A] hover:text-[#C81D1A]"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      data-spark="subtle"
                      onClick={() => scrollTrending(1)}
                      aria-label="Scroll trending right"
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[#291212] bg-[#0a0404] text-[#d4d4d8] transition-colors hover:border-[#C81D1A] hover:text-[#C81D1A]"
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

            {/* Upcoming Movie Reminders Rail on Homepage */}
            {!searchQuery.trim() && activeNav === 'home' && (
              <UpcomingRemindersRail
                reminders={reminders}
                subscribedIds={subscribedReminderIds}
                language={language}
                onToggleReminder={(rem) => void handleToggleReminder(rem)}
              />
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
                  <p className="tcd-display-label text-xs text-[#C81D1A]">
                    {copy.onlineStreaming}
                  </p>
                  <h2 className="tcd-display-grunge mt-0.5 text-3xl text-white sm:text-5xl">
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
                          data-spark="subtle"
                          onClick={() => setStreamingFilter(tab.id)}
                          className={`tcd-display-label min-h-[38px] shrink-0 whitespace-nowrap rounded-full px-5 text-sm transition-all duration-200 ${
                            active
                              ? 'border border-[#C81D1A] bg-[#C81D1A] text-white'
                              : 'border border-[#291212] bg-[#0a0404] text-[#d4d4d8] hover:border-[#C81D1A]/80 hover:text-white'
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
                <div className="tcd-fade-up mt-8 rounded-xl border border-[#291212] bg-[#080303] px-5 py-12 text-center sm:mt-10 sm:px-6 sm:py-16">
                  <p className="text-sm text-[#d4d4d8]">{copy.noResults}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNav('home');
                      setStreamingFilter('movie');
                      setSearchQuery('');
                    }}
                    className="tcd-display-label mt-4 min-h-[40px] rounded-full border border-[#C81D1A] px-5 text-sm text-[#C81D1A] transition-colors hover:bg-[#C81D1A] hover:text-white"
                  >
                    {copy.resetFilters}
                  </button>
                </div>
              ) : (
                <div className="mt-6 grid grid-cols-2 gap-3 sm:mt-8 sm:gap-6 md:grid-cols-3 lg:grid-cols-4">
                  {filteredCatalog.map((movie, idx) => (
                    <MovieCard key={movie.id} movie={movie} onSelect={handleOpenMovie} index={idx} />
                  ))}
                </div>
              )}
            </section>

            {/* Clean Membership CTA Banner */}
            {activeNav === 'home' && !searchQuery.trim() && (
              <section className="mx-auto max-w-7xl px-3 pb-16 sm:px-6 sm:pb-20 lg:px-8">
                <div className="flex flex-col items-start justify-between gap-5 rounded-2xl border border-[#6B0B0A]/65 bg-gradient-to-r from-[#0d0303] via-[#060202] to-[#000000] px-5 py-7 sm:flex-row sm:items-center sm:px-8 sm:py-9">
                  <div className="max-w-xl">
                    <p className="tcd-display-label inline-flex items-center gap-1.5 text-xs text-[#C81D1A]">
                      <Crown className="h-3.5 w-3.5" />
                      <span>{language === 'HI' ? 'प्रीमियम एक्सेस' : 'MEMBERSHIP'}</span>
                    </p>
                    <h2 className="tcd-display-grunge mt-1 text-2xl text-white sm:text-3xl">
                      {language === 'HI'
                        ? 'सभी फिल्में और एक्सक्लूसिव टाइटल बिना रुकावट देखें'
                        : 'Unlock full HD streaming and exclusive premieres'}
                    </h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#a1a1aa] sm:text-sm">
                      {language === 'HI'
                        ? 'UPI से तुरंत पेमेंट करें और सभी डिवाइस पर कभी भी देखें।'
                        : 'Instant activation with UPI across mobile, tablet, and desktop.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-spark="strong"
                    onClick={() => handleSelectNav('premium')}
                    className="tcd-play-pulse tcd-display-label min-h-[44px] w-full shrink-0 rounded-full bg-[#C81D1A] px-7 text-sm text-white transition-all duration-200 hover:scale-[1.03] hover:bg-[#E02420] sm:w-auto sm:px-8 sm:text-base"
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

      <SubscriptionWelcomeModal
        notification={activeNotification}
        language={language}
        onDismiss={(notif) => {
          setActiveNotification(null);
          void markNotificationRead(notif);
        }}
        onViewPlan={(notif) => {
          setActiveNotification(null);
          void markNotificationRead(notif);
          handleSelectNav('premium');
        }}
      />

      <HumanVerifyGate language={language} />
      <SparkBurstOverlay />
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
