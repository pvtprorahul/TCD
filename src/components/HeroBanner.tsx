import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Pause,
  Play,
  Star,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { HERO_DEFAULT_BACKDROP, UI_COPY } from '../lib/constants';
import { buildHeroTrailerEmbedUrl, isDirectVideoPath } from '../lib/embed';
import type { MovieRecord, UILanguage } from '../lib/types';
import { SmartPoster } from './SmartPoster';

interface HeroBannerProps {
  featuredMovies: MovieRecord[];
  language: UILanguage;
  onPlayNow: (movie: MovieRecord) => void;
}

const CATEGORY_LABELS: Record<MovieRecord['category'], string> = {
  movie: 'Movie',
  tv_show: 'TV Show',
  web_series: 'Web Series',
  anime: 'Anime',
};

const BACKDROP_SLIDE_MS = 7000;
const TRAILER_SLIDE_MS = 16000;
const TRAILER_DELAY_MS = 900;

export function HeroBanner({ featuredMovies, language, onPlayNow }: HeroBannerProps) {
  const copy = UI_COPY[language];
  const slides = featuredMovies;
  const total = slides.length;

  const [activeIndex, setActiveIndex] = useState(0);
  const [slideTick, setSlideTick] = useState(0);
  const [userPaused, setUserPaused] = useState(false);
  const [hoverPaused, setHoverPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [trailerArmed, setTrailerArmed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);

  const [ytLoaded, setYtLoaded] = useState(false);
  const [heroVisible, setHeroVisible] = useState(true);
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === 'undefined' ? true : !document.hidden,
  );

  const heroSectionRef = useRef<HTMLElement | null>(null);
  const swipeStartXRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytReadyTimerRef = useRef<number | null>(null);

  const prefersReduced = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  }, []);

  // Track viewport & tab visibility so offscreen hero stops burning CPU/GPU
  useEffect(() => {
    const el = heroSectionRef.current;
    let observer: IntersectionObserver | null = null;
    if (el && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          setHeroVisible(Boolean(entries[0]?.isIntersecting));
        },
        { threshold: 0.1 },
      );
      observer.observe(el);
    }
    const onVisibility = () => setTabVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const safeIndex = total > 0 ? activeIndex % total : 0;
  const currentMovie = slides[safeIndex] ?? slides[0] ?? null;

  // Determine automatic hero trailer source (direct MP4/R2 trailer or YouTube trailer)
  const rawTrailerCandidate = useMemo(() => {
    if (!currentMovie) return '';
    if (currentMovie.trailerUrl?.trim()) return currentMovie.trailerUrl.trim();
    // If no dedicated trailer is saved, preview direct HTTPS/R2 movie URLs automatically
    const directFallback = currentMovie.videoUrl || currentMovie.embedUrl || '';
    if (
      directFallback &&
      isDirectVideoPath(directFallback) &&
      directFallback.startsWith('https://')
    ) {
      return directFallback;
    }
    return '';
  }, [currentMovie]);

  const isDirectTrailer = useMemo(
    () =>
      Boolean(
        rawTrailerCandidate &&
          isDirectVideoPath(rawTrailerCandidate) &&
          !rawTrailerCandidate.startsWith('/api/media/stream/'),
      ),
    [rawTrailerCandidate],
  );

  const youtubeTrailerUrl = useMemo(() => {
    if (!rawTrailerCandidate || isDirectTrailer) return null;
    return buildHeroTrailerEmbedUrl(rawTrailerCandidate, true);
  }, [rawTrailerCandidate, isDirectTrailer]);

  const hasAutoTrailer = Boolean(isDirectTrailer || youtubeTrailerUrl);
  const slideDurationMs = hasAutoTrailer && !videoFailed ? TRAILER_SLIDE_MS : BACKDROP_SLIDE_MS;
  const isOnScreen = heroVisible && tabVisible;
  const paused = userPaused || hoverPaused || !isOnScreen;

  // Reset trailer playback readiness on every slide change, then arm auto-trailer cleanly
  useEffect(() => {
    if (ytReadyTimerRef.current) {
      window.clearTimeout(ytReadyTimerRef.current);
      ytReadyTimerRef.current = null;
    }
    setVideoReady(false);
    setYtLoaded(false);
    setVideoFailed(false);
    setTrailerArmed(false);
    if (!hasAutoTrailer || prefersReduced || !isOnScreen) return;

    const armTimer = window.setTimeout(() => {
      setTrailerArmed(true);
    }, TRAILER_DELAY_MS);
    return () => {
      window.clearTimeout(armTimer);
      if (ytReadyTimerRef.current) {
        window.clearTimeout(ytReadyTimerRef.current);
        ytReadyTimerRef.current = null;
      }
    };
  }, [currentMovie?.id, hasAutoTrailer, prefersReduced, isOnScreen]);

  // Sync mute & play/pause for direct native <video> trailer
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = muted;
    if (userPaused || !isOnScreen) {
      vid.pause();
    } else {
      void vid.play().catch(() => {
        // Autoplay may be blocked on strict browsers — backdrop remains smoothly visible
      });
    }
  }, [muted, userPaused, isOnScreen, trailerArmed, currentMovie?.id]);

  // Sync mute/unmute & pause/play for YouTube iframe preview via postMessage API (gated on load)
  useEffect(() => {
    const frame = ytIframeRef.current;
    if (!frame?.contentWindow || !ytLoaded || !trailerArmed || !youtubeTrailerUrl) return;
    const send = (func: string) => {
      try {
        frame.contentWindow?.postMessage(
          JSON.stringify({ event: 'command', func, args: [] }),
          'https://www.youtube-nocookie.com',
        );
      } catch {
        // Ignore cross-origin postMessage restrictions
      }
    };
    send(muted ? 'mute' : 'unMute');
    if (userPaused || !isOnScreen) send('pauseVideo');
    else send('playVideo');
  }, [muted, userPaused, isOnScreen, ytLoaded, trailerArmed, youtubeTrailerUrl]);

  const goToSlide = useCallback((idx: number) => {
    setActiveIndex(idx);
    setSlideTick((t) => t + 1);
  }, []);

  const goNext = useCallback(() => {
    if (total <= 1) return;
    setActiveIndex((prev) => (prev + 1) % total);
    setSlideTick((t) => t + 1);
  }, [total]);

  const goPrev = useCallback(() => {
    if (total <= 1) return;
    setActiveIndex((prev) => (prev - 1 + total) % total);
    setSlideTick((t) => t + 1);
  }, [total]);

  // Auto-advance timer (longer while trailer previews so viewers can watch)
  useEffect(() => {
    if (total <= 1 || paused || prefersReduced) return;
    const timer = window.setTimeout(() => {
      setActiveIndex((prev) => (prev + 1) % total);
      setSlideTick((t) => t + 1);
    }, slideDurationMs);
    return () => window.clearTimeout(timer);
  }, [total, paused, prefersReduced, slideDurationMs, activeIndex, slideTick]);

  // Keyboard arrow navigation when focused inside Hero
  const handlePointerDown = (e: PointerEvent<HTMLElement>) => {
    if (total <= 1) return;
    swipeStartXRef.current = e.clientX;
  };

  const handlePointerUp = (e: PointerEvent<HTMLElement>) => {
    if (swipeStartXRef.current !== null && total > 1) {
      const delta = e.clientX - swipeStartXRef.current;
      if (Math.abs(delta) > 55) {
        if (delta < 0) goNext();
        else goPrev();
      }
    }
    swipeStartXRef.current = null;
  };

  const isPreviewLive = trailerArmed && isOnScreen && hasAutoTrailer && !videoFailed;

  return (
    <section
      ref={heroSectionRef}
      aria-label="Featured entertainment carousel"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') goNext();
        if (e.key === 'ArrowLeft') goPrev();
      }}
      onMouseEnter={() => setHoverPaused(true)}
      onMouseLeave={() => setHoverPaused(false)}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        swipeStartXRef.current = null;
      }}
      className="relative isolate flex min-h-[360px] w-full items-end overflow-hidden bg-[#000000] pt-20 pb-10 sm:min-h-[560px] sm:items-end sm:pt-24 sm:pb-16 lg:min-h-[82vh] lg:max-h-[820px]"
    >
      {/* Cross-fading 16:9 Backdrop Layer — only mounts active & adjacent slides */}
      <div className="absolute inset-0 -z-30">
        {total === 0 ? (
          <SmartPoster
            src={HERO_DEFAULT_BACKDROP}
            alt="TRENDCALLDOOM cinema showcase"
            title="TRENDCALLDOOM"
            variant="backdrop"
            loading="eager"
            className="h-full w-full object-cover object-center opacity-85"
          />
        ) : (
          slides.map((slide, idx) => {
            const isActive = idx === safeIndex;
            const isNext = total > 1 && idx === (safeIndex + 1) % total;
            const isPrev = total > 1 && idx === (safeIndex - 1 + total) % total;
            if (!isActive && !isNext && !isPrev) return null;
            return (
              <div
                key={slide.id}
                aria-hidden={!isActive}
                className={`absolute inset-0 transition-opacity duration-700 ease-out ${
                  isActive ? 'opacity-100' : 'pointer-events-none opacity-0'
                }`}
              >
                <SmartPoster
                  src={slide.backdropUrl || slide.posterUrl || HERO_DEFAULT_BACKDROP}
                  alt={`${slide.title} showcase backdrop`}
                  title={slide.title}
                  year={slide.releaseYear}
                  imdbId={slide.imdbId}
                  tmdbId={slide.tmdbId}
                  category={slide.category}
                  variant="backdrop"
                  loading={isActive ? 'eager' : 'lazy'}
                  className={`h-full w-full object-cover object-center opacity-90 ${
                    isActive && isOnScreen && !videoReady ? 'tcd-ken-burns' : ''
                  }`}
                />
              </div>
            );
          })
        )}
      </div>

      {/* Automatic Background Trailer Preview Layer (muted, looping, non-blocking) */}
      {isPreviewLive && currentMovie && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 -z-20 overflow-hidden transition-opacity duration-700 ${
            videoReady ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {isDirectTrailer ? (
            <video
              key={`vid_${currentMovie.id}`}
              ref={videoRef}
              src={rawTrailerCandidate}
              autoPlay
              muted={muted}
              loop
              playsInline
              preload="metadata"
              onCanPlay={() => setVideoReady(true)}
              onError={() => setVideoFailed(true)}
              className="h-full w-full scale-[1.03] object-cover object-center"
            />
          ) : youtubeTrailerUrl ? (
            <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
              <iframe
                key={`yt_${currentMovie.id}`}
                ref={ytIframeRef}
                src={youtubeTrailerUrl}
                title={`${currentMovie.title} auto trailer preview`}
                allow="autoplay; encrypted-media; picture-in-picture"
                referrerPolicy="strict-origin-when-cross-origin"
                onLoad={() => {
                  setYtLoaded(true);
                  if (ytReadyTimerRef.current) window.clearTimeout(ytReadyTimerRef.current);
                  ytReadyTimerRef.current = window.setTimeout(() => {
                    setVideoReady(true);
                    ytReadyTimerRef.current = null;
                  }, 450);
                }}
                className="h-[140%] w-[140%] min-h-[100%] min-w-[177.78vh] shrink-0 border-0 opacity-95 sm:h-[132%] sm:w-[132%]"
              />
            </div>
          ) : null}
        </div>
      )}

      {/* Measured contrast scrims ensuring >= 4.5:1 legibility */}
      <div className="tcd-diagonal-mask absolute inset-0 -z-10" />
      <div className="tcd-hero-bottom-fade absolute right-0 bottom-0 left-0 -z-10 h-32 sm:h-52" />

      {/* Left / Right Carousel Arrows */}
      {total > 1 && (
        <>
          <button
            type="button"
            data-spark="subtle"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            aria-label="Previous featured movie"
            className="hidden sm:flex absolute top-1/2 left-4 z-20 h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-[#6B0B0A]/75 bg-[#000000]/82 text-white transition-all duration-200 hover:scale-105 hover:border-[#C81D1A] hover:text-[#C81D1A]"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            data-spark="subtle"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            aria-label="Next featured movie"
            className="hidden sm:flex absolute top-1/2 right-4 z-20 h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-[#6B0B0A]/75 bg-[#000000]/82 text-white transition-all duration-200 hover:scale-105 hover:border-[#C81D1A] hover:text-[#C81D1A]"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </>
      )}

      {/* Main Content Container */}
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 sm:flex-row sm:items-end sm:justify-between sm:px-14 lg:px-16">
        <div
          key={currentMovie ? `hero_copy_${currentMovie.id}_${slideTick}` : 'hero_default'}
          className="tcd-fade-up max-w-2xl"
        >
          {/* Distressed TCD PRESENTS Eyebrow */}
          <div className="flex items-center gap-2.5">
            <img
              src="/tcd-presents-badge.png"
              alt="TCD PRESENTS"
              className="h-8 w-auto select-none object-contain sm:h-10"
            />
            <span className="tcd-display-label text-xs text-[#C81D1A] sm:text-sm">
              {isPreviewLive && videoReady ? 'NOW PREVIEWING TRAILER' : copy.heroBrand}
            </span>
          </div>

          {/* Main Display Headline */}
          <h1
            className="tcd-display-grunge mt-2 text-[clamp(2.2rem,6vw,4.75rem)] leading-[0.98] text-white sm:mt-3"
            style={{ textWrap: 'balance' }}
          >
            {currentMovie ? (
              currentMovie.title
            ) : (
              <>
                {copy.heroBefore}
                <span className="text-[#C81D1A]">{copy.heroAccent}</span>
                {copy.heroAfter}
              </>
            )}
          </h1>

          {/* Distressed Crimson Accent Slash */}
          <div aria-hidden="true" className="tcd-scratch-line mt-2.5 h-[3px] w-32 sm:w-44" />

          {/* Unboxed inline metadata row */}
          {currentMovie && (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-white/95 sm:mt-3.5 sm:gap-x-3 sm:text-sm">
              <span className="tcd-display-label text-sm text-white">
                {CATEGORY_LABELS[currentMovie.category]}
              </span>
              <span aria-hidden="true" className="text-[#C81D1A]">
                ·
              </span>
              <span className="tcd-display-label text-sm text-[#C81D1A]">{currentMovie.quality}</span>
              <span aria-hidden="true" className="text-[#C81D1A]">
                ·
              </span>
              <span className="inline-flex items-center gap-1 tabular-nums text-white/95">
                <Calendar className="h-3.5 w-3.5 text-[#C81D1A]" />
                {currentMovie.releaseYear}
              </span>
              <span aria-hidden="true" className="hidden text-[#C81D1A] sm:inline">
                ·
              </span>
              <span className="hidden items-center gap-1 tabular-nums text-white/95 sm:inline-flex">
                <Clock className="h-3.5 w-3.5 text-[#C81D1A]" />
                {currentMovie.duration}
              </span>
              <span aria-hidden="true" className="text-[#C81D1A]">
                ·
              </span>
              <span className="inline-flex items-center gap-1 tabular-nums text-white">
                <Star className="h-3.5 w-3.5 fill-[#C81D1A] text-[#C81D1A]" />
                {currentMovie.rating.toFixed(1)}
              </span>
            </div>
          )}

          {/* Concise Synopsis Snippet */}
          {currentMovie?.synopsis && (
            <p className="mt-2.5 line-clamp-2 max-w-xl text-xs leading-relaxed text-[#d4d4d8] sm:mt-3 sm:text-sm md:text-[15px]">
              {currentMovie.synopsis}
            </p>
          )}

          {/* Primary Play Action + Live Preview Controls */}
          {currentMovie && (
            <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:mt-6 sm:gap-3">
              <button
                type="button"
                data-spark="strong"
                onClick={(e) => {
                  e.stopPropagation();
                  onPlayNow(currentMovie);
                }}
                className="tcd-play-pulse tcd-display-label inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#C81D1A] px-6 py-2 text-sm text-white transition-all duration-200 hover:scale-[1.03] hover:bg-[#E02420] sm:min-h-[50px] sm:gap-2.5 sm:px-8 sm:text-base"
              >
                <Play className="h-4 w-4 fill-white text-white" />
                <span>{copy.playNow}</span>
              </button>

              {hasAutoTrailer && !videoFailed && (
                <>
                  <button
                    type="button"
                    data-spark="subtle"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMuted((m) => !m);
                    }}
                    aria-label={muted ? 'Unmute trailer preview' : 'Mute trailer preview'}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-[#6B0B0A] bg-[#000000]/85 text-white transition-colors hover:border-[#C81D1A] hover:text-[#C81D1A] sm:min-h-[50px] sm:min-w-[50px]"
                  >
                    {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    data-spark="subtle"
                    onClick={(e) => {
                      e.stopPropagation();
                      setUserPaused((p) => !p);
                    }}
                    aria-label={userPaused ? 'Resume preview' : 'Pause preview'}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-[#6B0B0A] bg-[#000000]/85 text-white transition-colors hover:border-[#C81D1A] hover:text-[#C81D1A] sm:min-h-[50px] sm:min-w-[50px]"
                  >
                    {userPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* Desktop Clickable Thumbnail Slide Selector */}
        {total > 1 && (
          <div className="hidden lg:flex shrink-0 items-center gap-2.5">
            {slides.slice(0, 5).map((slide, idx) => {
              const isActive = idx === safeIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  data-spark="subtle"
                  onClick={(e) => {
                    e.stopPropagation();
                    goToSlide(idx);
                  }}
                  aria-label={`Switch hero to ${slide.title}`}
                  className={`group relative aspect-video w-24 overflow-hidden rounded-lg transition-all duration-200 ${
                    isActive
                      ? 'scale-105 ring-2 ring-[#C81D1A] opacity-100'
                      : 'opacity-55 ring-1 ring-white/20 hover:opacity-95'
                  }`}
                >
                  <SmartPoster
                    src={slide.backdropUrl || slide.posterUrl || HERO_DEFAULT_BACKDROP}
                    alt={`${slide.title} (${slide.releaseYear}) poster`}
                    title={slide.title}
                    variant="backdrop"
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                  <span className="absolute right-1.5 bottom-1 left-1.5 truncate text-left text-[9px] font-semibold text-white">
                    {slide.title}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Indicator Dots (Mobile/Tablet) + Live Countdown Progress Bar */}
      {total > 1 && (
        <>
          <div
            role="tablist"
            aria-label="Choose hero slide"
            className="absolute right-0 bottom-3.5 left-0 z-20 flex items-center justify-center gap-1.5 lg:hidden"
          >
            {slides.map((slide, idx) => {
              const isActive = idx === safeIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`Show ${slide.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    goToSlide(idx);
                  }}
                  className="flex h-6 items-center px-0.5"
                >
                  <span
                    className={`block h-1.5 rounded-full transition-all duration-300 ${
                      isActive ? 'w-7 bg-[#C81D1A]' : 'w-1.5 bg-white/40 hover:bg-white/80'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <div
            aria-hidden="true"
            className="absolute right-0 bottom-0 left-0 z-20 h-[2.5px] bg-[#6B0B0A]/45"
          >
            <div
              key={`progress_${safeIndex}_${slideTick}_${slideDurationMs}`}
              className="tcd-progress-bar h-full bg-[#C81D1A]"
              style={{
                animationDuration: `${slideDurationMs}ms`,
                animationPlayState: paused || prefersReduced ? 'paused' : 'running',
              }}
            />
          </div>
        </>
      )}
    </section>
  );
}
