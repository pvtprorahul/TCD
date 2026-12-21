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

  const swipeStartXRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytReadyTimerRef = useRef<number | null>(null);

  const prefersReduced = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  }, []);

  // Keep activeIndex in bounds whenever featured list updates live
  useEffect(() => {
    if (total === 0) {
      setActiveIndex(0);
    } else if (activeIndex >= total) {
      setActiveIndex(0);
    }
  }, [total, activeIndex]);

  const currentMovie = slides[activeIndex] ?? slides[0] ?? null;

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
  const paused = userPaused || hoverPaused;

  // Reset trailer playback readiness on every slide change, then arm auto-trailer cleanly
  useEffect(() => {
    if (ytReadyTimerRef.current) {
      window.clearTimeout(ytReadyTimerRef.current);
      ytReadyTimerRef.current = null;
    }
    setVideoReady(false);
    setVideoFailed(false);
    setTrailerArmed(false);
    if (!hasAutoTrailer || prefersReduced) return;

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
  }, [currentMovie?.id, hasAutoTrailer, prefersReduced]);

  // Sync mute & play/pause for direct native <video> trailer
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = muted;
    if (userPaused) {
      vid.pause();
    } else {
      void vid.play().catch(() => {
        // Autoplay may be blocked on strict browsers — backdrop remains smoothly visible
      });
    }
  }, [muted, userPaused, trailerArmed, currentMovie?.id]);

  // Sync mute/unmute & pause/play for YouTube iframe preview via postMessage API
  useEffect(() => {
    const frame = ytIframeRef.current;
    if (!frame?.contentWindow || !trailerArmed || !youtubeTrailerUrl) return;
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
    if (userPaused) send('pauseVideo');
    else send('playVideo');
  }, [muted, userPaused, trailerArmed, youtubeTrailerUrl]);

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

  const isPreviewLive = trailerArmed && hasAutoTrailer && !videoFailed;

  return (
    <section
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
      className="relative isolate flex min-h-[360px] w-full items-end overflow-hidden bg-[#0b0c0e] pt-20 pb-10 sm:min-h-[560px] sm:items-end sm:pt-24 sm:pb-16 lg:min-h-[82vh] lg:max-h-[820px]"
    >
      {/* Cross-fading 16:9 Backdrop Layer with Ken Burns zoom */}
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
            const isActive = idx === activeIndex;
            return (
              <div
                key={slide.id}
                aria-hidden={!isActive}
                className={`absolute inset-0 transition-opacity duration-700 ease-out ${
                  isActive ? 'opacity-100' : 'pointer-events-none opacity-0'
                }`}
              >
                <SmartPoster
                  key={isActive ? `${slide.id}_${slideTick}` : slide.id}
                  src={slide.backdropUrl || slide.posterUrl || HERO_DEFAULT_BACKDROP}
                  alt={`${slide.title} showcase backdrop`}
                  title={slide.title}
                  year={slide.releaseYear}
                  imdbId={slide.imdbId}
                  tmdbId={slide.tmdbId}
                  category={slide.category}
                  variant="backdrop"
                  loading={idx === 0 ? 'eager' : 'lazy'}
                  className={`h-full w-full object-cover object-center opacity-90 ${
                    isActive && !videoReady ? 'tcd-ken-burns' : ''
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
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            aria-label="Previous featured movie"
            className="hidden sm:flex absolute top-1/2 left-4 z-20 h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-[#0b0c0e]/55 text-white backdrop-blur-md transition-all duration-200 hover:scale-105 hover:border-[#c8f31d] hover:text-[#c8f31d]"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            aria-label="Next featured movie"
            className="hidden sm:flex absolute top-1/2 right-4 z-20 h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-[#0b0c0e]/55 text-white backdrop-blur-md transition-all duration-200 hover:scale-105 hover:border-[#c8f31d] hover:text-[#c8f31d]"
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
          {/* Quiet Eyebrow */}
          <p className="font-display text-[11px] font-semibold tracking-[0.22em] text-[#c8f31d] sm:text-xs sm:tracking-[0.26em]">
            {isPreviewLive && videoReady ? 'NOW PREVIEWING TRAILER' : copy.heroBrand}
          </p>

          {/* Main Display Headline */}
          <h1
            className="mt-1.5 font-display text-[clamp(1.75rem,5.4vw,4rem)] leading-[1.06] font-bold tracking-tight text-white sm:mt-2.5"
            style={{ textWrap: 'balance' }}
          >
            {currentMovie ? (
              currentMovie.title
            ) : (
              <>
                {copy.heroBefore}
                <span className="text-[#c8f31d]">{copy.heroAccent}</span>
                {copy.heroAfter}
              </>
            )}
          </h1>

          {/* Unboxed inline metadata row */}
          {currentMovie && (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-white/90 sm:mt-3.5 sm:gap-x-3 sm:text-sm">
              <span className="font-semibold text-white">
                {CATEGORY_LABELS[currentMovie.category]}
              </span>
              <span aria-hidden="true" className="text-white/40">
                ·
              </span>
              <span className="font-semibold text-[#c8f31d]">{currentMovie.quality}</span>
              <span aria-hidden="true" className="text-white/40">
                ·
              </span>
              <span className="inline-flex items-center gap-1 tabular-nums text-white/90">
                <Calendar className="h-3.5 w-3.5 text-[#c8f31d]" />
                {currentMovie.releaseYear}
              </span>
              <span aria-hidden="true" className="hidden text-white/40 sm:inline">
                ·
              </span>
              <span className="hidden items-center gap-1 tabular-nums text-white/90 sm:inline-flex">
                <Clock className="h-3.5 w-3.5 text-[#c8f31d]" />
                {currentMovie.duration}
              </span>
              <span aria-hidden="true" className="text-white/40">
                ·
              </span>
              <span className="inline-flex items-center gap-1 tabular-nums text-white">
                <Star className="h-3.5 w-3.5 fill-[#c8f31d] text-[#c8f31d]" />
                {currentMovie.rating.toFixed(1)}
              </span>
            </div>
          )}

          {/* Concise Synopsis Snippet */}
          {currentMovie?.synopsis && (
            <p className="mt-2.5 line-clamp-2 max-w-xl text-xs leading-relaxed text-[#d1d5db] sm:mt-3 sm:text-sm md:text-[15px]">
              {currentMovie.synopsis}
            </p>
          )}

          {/* Primary Play Action + Live Preview Controls */}
          {currentMovie && (
            <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:mt-6 sm:gap-3">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPlayNow(currentMovie);
                }}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#c8f31d] px-5 py-2 text-xs font-bold tracking-[0.06em] text-[#0b0c0e] transition-all duration-200 hover:scale-[1.03] hover:bg-[#d7ff36] sm:min-h-[48px] sm:gap-2.5 sm:px-7 sm:text-sm"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>{copy.playNow}</span>
              </button>

              {hasAutoTrailer && !videoFailed && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMuted((m) => !m);
                    }}
                    aria-label={muted ? 'Unmute trailer preview' : 'Mute trailer preview'}
                    className="inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-full border border-white/25 bg-[#0b0c0e]/60 text-white backdrop-blur-md transition-colors hover:border-[#c8f31d] hover:text-[#c8f31d] sm:min-h-[48px] sm:min-w-[48px]"
                  >
                    {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setUserPaused((p) => !p);
                    }}
                    aria-label={userPaused ? 'Resume preview' : 'Pause preview'}
                    className="inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-full border border-white/25 bg-[#0b0c0e]/60 text-white backdrop-blur-md transition-colors hover:border-[#c8f31d] hover:text-[#c8f31d] sm:min-h-[48px] sm:min-w-[48px]"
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
              const isActive = idx === activeIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    goToSlide(idx);
                  }}
                  aria-label={`Switch hero to ${slide.title}`}
                  className={`group relative aspect-video w-24 overflow-hidden rounded-lg transition-all duration-200 ${
                    isActive
                      ? 'scale-105 ring-2 ring-[#c8f31d] opacity-100'
                      : 'opacity-55 ring-1 ring-white/20 hover:opacity-95'
                  }`}
                >
                  <SmartPoster
                    src={slide.backdropUrl || slide.posterUrl || HERO_DEFAULT_BACKDROP}
                    alt={slide.title}
                    title={slide.title}
                    variant="backdrop"
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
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
              const isActive = idx === activeIndex;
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
                      isActive ? 'w-7 bg-[#c8f31d]' : 'w-1.5 bg-white/45 hover:bg-white/80'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <div
            aria-hidden="true"
            className="absolute right-0 bottom-0 left-0 z-20 h-[2px] bg-white/10"
          >
            <div
              key={`progress_${activeIndex}_${slideTick}_${slideDurationMs}`}
              className="tcd-progress-bar h-full bg-[#c8f31d]"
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
