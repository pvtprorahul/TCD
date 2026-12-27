import { ArrowLeft, Bookmark, Calendar, Check, Clock, Crown, Film, Loader2, Lock, Play, Star } from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { resolveMovieTier, useSubscription } from '../contexts/SubscriptionContext';
import { recordAuditEvent, toggleMovieWatchlist } from '../lib/analytics';
import { CROP_ZOOM_POSTERS, UI_COPY } from '../lib/constants';
import { buildCleanEmbedUrl, isDirectVideoPath } from '../lib/embed';
import { db } from '../lib/firebase';
import { extractMediaFileId, requestStreamToken, StreamUnavailableError } from '../lib/media';
import { EXCLUSIVE_MOVIE_PRICE_INR, formatInr } from '../lib/plans';
import type { MovieRecord, UILanguage } from '../lib/types';
import { MovieCard } from './MovieCard';
import { SmartPoster } from './SmartPoster';
import { TCDPlayer } from './TCDPlayer';

interface MovieDetailViewProps {
  movie: MovieRecord;
  relatedMovies: MovieRecord[];
  language: UILanguage;
  autoPlayAfterAuth?: boolean;
  onBack: () => void;
  onSelectMovie: (movie: MovieRecord) => void;
  onRequireAuth: () => void;
  onOpenPremium: () => void;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
}

const PROVIDER_LABELS: Record<MovieRecord['embedProvider'], string> = {
  youtube: 'YouTube Clean Player',
  drive: 'Google Drive Player',
  iframe: 'HD Embed Stream',
  upload: 'TCD HD Player',
};

export function MovieDetailView({
  movie,
  relatedMovies,
  language,
  autoPlayAfterAuth = false,
  onBack,
  onSelectMovie,
  onRequireAuth,
  onOpenPremium,
  onNotify,
}: MovieDetailViewProps) {
  const { user } = useAuth();
  const { canWatchMovie, checkingOutId, startCheckout } = useSubscription();
  const copy = UI_COPY[language];
  const isHi = language === 'HI';

  const [playMode, setPlayMode] = useState<'none' | 'movie' | 'trailer'>('none');
  const [resolvedStreamUrl, setResolvedStreamUrl] = useState<string | null>(null);
  const [loadingStream, setLoadingStream] = useState(false);
  const [streamUnavailableMode, setStreamUnavailableMode] = useState<'movie' | 'trailer' | null>(null);
  const [inWatchlist, setInWatchlist] = useState(false);
  const [watchlistBusy, setWatchlistBusy] = useState(false);

  const access = canWatchMovie(movie);
  const tier = resolveMovieTier(movie);
  const primaryMediaUrl = movie.videoUrl || movie.embedUrl;
  const hasTrailer = Boolean(movie.trailerUrl);

  useEffect(() => {
    setPlayMode('none');
    setResolvedStreamUrl(null);
    setLoadingStream(false);
    setStreamUnavailableMode(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (user && user.emailVerified && !movie.isLocalPreview) {
      void recordAuditEvent('movie_open', { targetId: movie.id, targetTitle: movie.title });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movie.id]);

  useEffect(() => {
    if (!user || movie.isLocalPreview) {
      setInWatchlist(false);
      return;
    }
    const itemRef = doc(db, 'watchlist', `${user.uid}_${movie.id}`);
    return onSnapshot(
      itemRef,
      (snap) => setInWatchlist(snap.exists()),
      () => setInWatchlist(false),
    );
  }, [movie.id, movie.isLocalPreview, user]);

  const handleToggleWatchlist = async () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!user.emailVerified) {
      onNotify('error', 'Please verify your email to save titles to your Watchlist.');
      return;
    }
    setWatchlistBusy(true);
    try {
      const saved = await toggleMovieWatchlist(movie, inWatchlist);
      onNotify('success', saved ? `Saved "${movie.title}" to Watchlist.` : `Removed "${movie.title}" from Watchlist.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to update Watchlist.');
    } finally {
      setWatchlistBusy(false);
    }
  };

  const launchMedia = async (mode: 'movie' | 'trailer') => {
    const rawTarget = mode === 'trailer' ? movie.trailerUrl || '' : primaryMediaUrl;
    if (!rawTarget) return;

    setStreamUnavailableMode(null);
    const internalFileId = extractMediaFileId(rawTarget);
    if (internalFileId) {
      setLoadingStream(true);
      try {
        const tokenResp = await requestStreamToken(user, internalFileId);
        setResolvedStreamUrl(tokenResp.streamUrl);
        setPlayMode(mode);
      } catch (err) {
        if (err instanceof StreamUnavailableError) {
          setPlayMode('none');
          setResolvedStreamUrl(null);
          setStreamUnavailableMode(mode);
        } else {
          onNotify('error', err instanceof Error ? err.message : 'Unable to start playback right now.');
        }
      } finally {
        setLoadingStream(false);
      }
      return;
    }

    setResolvedStreamUrl(buildCleanEmbedUrl(rawTarget, true));
    setPlayMode(mode);
  };

  useEffect(() => {
    if (autoPlayAfterAuth && user && access.allowed && playMode === 'none') {
      void launchMedia('movie');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlayAfterAuth, user, access.allowed]);

  const handleStartPlayback = () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!access.allowed) {
      onOpenPremium();
      return;
    }
    if (!movie.isLocalPreview) {
      void recordAuditEvent('movie_watch', { targetId: movie.id, targetTitle: movie.title });
    }
    void launchMedia('movie');
  };

  const handleWatchTrailer = () => {
    void launchMedia('trailer');
  };

  const handleUnlockMovie = () => {
    void startCheckout({
      itemId: 'movie_999',
      movieId: movie.id,
      movieTitle: movie.title,
      onRequireAuth,
      onSuccess: () => {
        onNotify('success', `"${movie.title}" unlocked! Enjoy watching.`);
        void launchMedia('movie');
      },
      onError: (msg) => {
        onNotify('error', msg);
      },
    });
  };

  const handleBuyVip = () => {
    void startCheckout({
      itemId: 'vip_999',
      onRequireAuth,
      onSuccess: () => {
        onNotify('success', 'Ultimate VIP active! All ₹999 Exclusive movies unlocked.');
        void launchMedia('movie');
      },
      onError: (msg) => {
        onNotify('error', msg);
      },
    });
  };

  const previewImage = movie.backdropUrl || movie.posterUrl;
  const needsCropZoom = CROP_ZOOM_POSTERS.has(previewImage);
  const unlockKey = `movie_999:${movie.id}`;

  const activeRawUrl = playMode === 'trailer' ? movie.trailerUrl || '' : primaryMediaUrl;
  const renderNativeVideo =
    playMode !== 'none' &&
    Boolean(resolvedStreamUrl) &&
    (isDirectVideoPath(activeRawUrl) || activeRawUrl.startsWith('/api/media/stream/'));

  const showPaywallBox =
    playMode === 'none' &&
    (access.reason === 'exclusive_999_required' || access.reason === 'premium_required');

  return (
    <div className="tcd-fade-in min-h-screen bg-[#000000] pt-16 pb-16 sm:pt-20">
      <div className="mx-auto max-w-6xl px-3 sm:px-6 lg:px-8">
        {/* Back button */}
        <button
          type="button"
          onClick={onBack}
          className="mb-3 inline-flex min-h-[40px] items-center gap-2 rounded-full px-2.5 text-xs font-semibold text-white/85 transition-colors hover:bg-white/10 hover:text-[#C81D1A] sm:mb-5 sm:px-3 sm:text-sm"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{copy.back}</span>
        </button>

        {/* 16:9 Player Stage */}
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-[#2a1111] bg-[#0a0404]">
          {loadingStream ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#000000]">
              <Loader2 className="h-8 w-8 animate-spin text-[#C81D1A]" />
              <p className="text-xs font-medium text-[#9ca3af]">
                {isHi ? 'वीडियो तैयार हो रहा है...' : 'Preparing video stream...'}
              </p>
            </div>
          ) : streamUnavailableMode ? (
            <div className="flex h-full w-full flex-col items-center justify-center bg-[#000000] px-5 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#C81D1A]/40 bg-[#C81D1A]/10 text-[#C81D1A]">
                <Film className="h-6 w-6" />
              </div>
              <p className="mt-3 font-display text-base font-bold text-white sm:text-xl">
                {isHi ? 'यह वीडियो अभी उपलब्ध नहीं है' : 'This video is temporarily unavailable'}
              </p>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#9ca3af] sm:text-sm">
                {isHi
                  ? 'कृपया थोड़ी देर बाद दोबारा कोशिश करें, या तब तक ट्रेलर देखें।'
                  : 'Please try again in a moment, or watch the trailer while this title finishes syncing.'}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void launchMedia(streamUnavailableMode)}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-full bg-[#C81D1A] px-6 text-xs font-bold text-white transition-colors hover:bg-[#E02420]"
                >
                  {isHi ? 'दोबारा कोशिश करें' : 'Retry'}
                </button>
                {hasTrailer && streamUnavailableMode !== 'trailer' && (
                  <button
                    type="button"
                    onClick={() => void launchMedia('trailer')}
                    className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full border border-white/40 px-5 text-xs font-semibold text-white transition-colors hover:border-[#C81D1A] hover:text-[#C81D1A]"
                  >
                    <Film className="h-3.5 w-3.5" />
                    <span>{isHi ? 'ट्रेलर देखें' : 'Watch Trailer'}</span>
                  </button>
                )}
              </div>
            </div>
          ) : playMode !== 'none' && resolvedStreamUrl ? (
            renderNativeVideo ? (
              <TCDPlayer
                key={`${playMode}-${resolvedStreamUrl}`}
                src={resolvedStreamUrl}
                poster={previewImage}
                title={movie.title}
                isTrailer={playMode === 'trailer'}
                onRetryStream={() => void launchMedia(playMode)}
                onWatchTrailer={hasTrailer && playMode !== 'trailer' ? () => void launchMedia('trailer') : undefined}
              />
            ) : (
              <iframe
                key={`${playMode}-${resolvedStreamUrl}`}
                src={resolvedStreamUrl}
                title={playMode === 'trailer' ? `${movie.title} Trailer` : movie.title}
                className="h-full w-full border-0 bg-black"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
                sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-forms"
              />
            )
          ) : (
            <div className="relative h-full w-full">
              <SmartPoster
                src={previewImage}
                alt={`${movie.title} (${movie.releaseYear}) backdrop`}
                title={movie.title}
                year={movie.releaseYear}
                imdbId={movie.imdbId}
                tmdbId={movie.tmdbId}
                category={movie.category}
                variant="backdrop"
                loading="eager"
                className={`h-full w-full object-cover object-center ${
                  needsCropZoom ? 'scale-110' : ''
                }`}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#000000]/95 via-[#000000]/55 to-[#000000]/30" />

              {/* Mobile-compact center indicator (prevents clipping inside short 16:9 box) */}
              <div className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center sm:hidden">
                {access.reason === 'exclusive_999_required' ? (
                  <>
                    <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-[#C81D1A] bg-[#000000]/80 text-[#C81D1A]">
                      <Crown className="h-6 w-6" />
                    </div>
                    <p className="mt-2.5 font-display text-sm font-bold text-white">
                      {isHi ? '₹999 एक्सक्लूसिव रिलीज़' : '₹999 Exclusive Release'}
                    </p>
                  </>
                ) : access.reason === 'premium_required' ? (
                  <>
                    <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-[#C81D1A] bg-[#000000]/80 text-[#C81D1A]">
                      <Lock className="h-6 w-6" />
                    </div>
                    <p className="mt-2.5 font-display text-sm font-bold text-white">
                      {isHi ? 'प्रीमियम प्लान आवश्यक' : 'Premium Plan Required'}
                    </p>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleStartPlayback}
                      aria-label={user ? `Play ${movie.title}` : copy.signInToWatch}
                      className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-[#C81D1A] bg-[#000000]/70 text-white active:scale-95"
                    >
                      {user ? (
                        <Play className="ml-0.5 h-7 w-7 fill-current text-[#C81D1A]" />
                      ) : (
                        <Lock className="h-6 w-6 text-[#C81D1A]" />
                      )}
                    </button>
                    <p className="mt-2.5 font-display text-xs font-semibold text-white">
                      {user ? copy.playNow : copy.signInToWatch}
                    </p>
                  </>
                )}
              </div>

              {/* Tablet / Desktop Centered Play / Paywall Gate */}
              <div className="absolute inset-0 hidden flex-col items-center justify-center px-6 text-center sm:flex">
                {access.reason === 'exclusive_999_required' ? (
                  <>
                    <div className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-[#C81D1A] bg-[#000000]/75 text-[#C81D1A]">
                      <Crown className="h-8 w-8" />
                    </div>
                    <p className="mt-4 font-display text-2xl font-bold text-white">
                      {isHi ? '₹999 एक्सक्लूसिव रिलीज़' : '₹999 Exclusive Release'}
                    </p>
                    <p className="mt-1.5 max-w-md text-sm text-[#d1d5db]">
                      {isHi
                        ? 'केवल यह फ़िल्म ₹999 में अनलॉक करें, या ₹999 में अल्टीमेट VIP लेकर सभी एक्सक्लूसिव फ़िल्में देखें।'
                        : 'Unlock this movie permanently for ₹999, or grab Ultimate VIP for ₹999 to unlock every exclusive & premium title.'}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        disabled={Boolean(checkingOutId)}
                        onClick={handleBuyVip}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#C81D1A] px-6 text-xs font-bold text-white transition-colors hover:bg-[#E02420] disabled:opacity-60"
                      >
                        {checkingOutId === 'vip_999' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Crown className="h-4 w-4" />
                        )}
                        <span>
                          {isHi ? 'अल्टीमेट VIP · ₹999' : `Get Ultimate VIP · ${formatInr(999)}`}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(checkingOutId)}
                        onClick={handleUnlockMovie}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[#C81D1A] bg-[#000000]/70 px-6 text-xs font-bold text-white transition-colors hover:bg-[#C81D1A] hover:text-white disabled:opacity-60"
                      >
                        {checkingOutId === unlockKey && <Loader2 className="h-4 w-4 animate-spin" />}
                        <span>
                          {isHi
                            ? `यह फ़िल्म अनलॉक · ₹${EXCLUSIVE_MOVIE_PRICE_INR}`
                            : `Unlock Movie · ${formatInr(EXCLUSIVE_MOVIE_PRICE_INR)}`}
                        </span>
                      </button>
                      {hasTrailer && (
                        <button
                          type="button"
                          onClick={handleWatchTrailer}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/50 bg-[#000000]/60 px-5 text-xs font-semibold text-white hover:border-[#C81D1A] hover:text-[#C81D1A]"
                        >
                          <Film className="h-3.5 w-3.5" />
                          <span>{isHi ? 'मुफ़्त ट्रेलर' : 'Free Trailer'}</span>
                        </button>
                      )}
                    </div>
                  </>
                ) : access.reason === 'premium_required' ? (
                  <>
                    <div className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-[#C81D1A] bg-[#000000]/75 text-[#C81D1A]">
                      <Lock className="h-8 w-8" />
                    </div>
                    <p className="mt-4 font-display text-2xl font-bold text-white">
                      {isHi ? 'प्रीमियम सदस्यता आवश्यक' : 'Premium Plan Required'}
                    </p>
                    <p className="mt-1.5 max-w-md text-sm text-[#d1d5db]">
                      {isHi
                        ? '₹99/माह से शुरू होने वाले प्रीमियम प्लान के साथ इस टाइटल को अनलॉक करें।'
                        : 'Unlock this title with any TRENDCALLDOOM plan starting at ₹99/month.'}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={onOpenPremium}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#C81D1A] px-7 text-xs font-bold text-white transition-colors hover:bg-[#E02420]"
                      >
                        <Crown className="h-4 w-4" />
                        <span>{isHi ? 'प्लान देखें (₹99 से)' : 'View Plans · From ₹99/mo'}</span>
                      </button>
                      {hasTrailer && (
                        <button
                          type="button"
                          onClick={handleWatchTrailer}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/50 bg-[#000000]/60 px-5 text-xs font-semibold text-white hover:border-[#C81D1A] hover:text-[#C81D1A]"
                        >
                          <Film className="h-3.5 w-3.5" />
                          <span>{isHi ? 'मुफ़्त ट्रेलर' : 'Free Trailer'}</span>
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleStartPlayback}
                      aria-label={user ? `Play ${movie.title}` : copy.signInToWatch}
                      className="group flex h-24 w-24 items-center justify-center rounded-full border-2 border-white/90 bg-[#000000]/55 text-white transition-transform duration-150 hover:scale-105 hover:border-[#C81D1A] hover:bg-[#C81D1A] hover:text-white"
                    >
                      {user ? (
                        <Play className="ml-1 h-9 w-9 fill-current" />
                      ) : (
                        <Lock className="h-8 w-8" />
                      )}
                    </button>
                    <p className="mt-4 font-display text-lg font-semibold text-white">
                      {user
                        ? `${copy.playNow} · ${PROVIDER_LABELS[movie.mediaSource ?? movie.embedProvider]}`
                        : copy.signInToWatch}
                    </p>
                    {!user && (
                      <p className="mt-1.5 max-w-md text-sm text-[#d1d5db]">
                        {copy.watchPrompt}
                      </p>
                    )}
                    {hasTrailer && (
                      <button
                        type="button"
                        onClick={handleWatchTrailer}
                        className="mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/50 bg-[#000000]/60 px-5 text-xs font-semibold text-white hover:border-[#C81D1A] hover:text-[#C81D1A]"
                      >
                        <Film className="h-3.5 w-3.5" />
                        <span>{isHi ? 'मुफ़्त ट्रेलर देखें' : 'Watch Free Trailer'}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Mobile-only clean paywall actions card directly BELOW the 16:9 stage */}
        {showPaywallBox && (
          <div className="mt-3 rounded-xl border border-[#C81D1A]/40 bg-[#0a0404] p-4 sm:hidden">
            {access.reason === 'exclusive_999_required' ? (
              <>
                <p className="text-xs leading-relaxed text-[#d1d5db]">
                  {isHi
                    ? 'यह फ़िल्म ₹999 में हमेशा के लिए अनलॉक करें, या ₹999 अल्टीमेट VIP लेकर सभी एक्सक्लूसिव फ़िल्में देखें।'
                    : 'Unlock this movie permanently for ₹999, or get Ultimate VIP for ₹999 for every exclusive title.'}
                </p>
                <div className="mt-3 flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={Boolean(checkingOutId)}
                    onClick={handleBuyVip}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[#C81D1A] px-4 text-xs font-bold text-white disabled:opacity-60"
                  >
                    {checkingOutId === 'vip_999' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Crown className="h-4 w-4" />
                    )}
                    <span>{isHi ? 'अल्टीमेट VIP · ₹999' : `Get Ultimate VIP · ${formatInr(999)}`}</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(checkingOutId)}
                    onClick={handleUnlockMovie}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-[#C81D1A] px-4 text-xs font-bold text-white disabled:opacity-60"
                  >
                    {checkingOutId === unlockKey && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>
                      {isHi
                        ? `यह फ़िल्म अनलॉक · ₹${EXCLUSIVE_MOVIE_PRICE_INR}`
                        : `Unlock Movie · ${formatInr(EXCLUSIVE_MOVIE_PRICE_INR)}`}
                    </span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs leading-relaxed text-[#d1d5db]">
                  {isHi
                    ? '₹99/माह से शुरू होने वाले प्रीमियम प्लान के साथ यह फ़िल्म देखें।'
                    : 'Unlock this title with any TRENDCALLDOOM plan starting at ₹99/month.'}
                </p>
                <button
                  type="button"
                  onClick={onOpenPremium}
                  className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[#C81D1A] px-4 text-xs font-bold text-white"
                >
                  <Crown className="h-4 w-4" />
                  <span>{isHi ? 'प्लान देखें (₹99 से)' : 'View Plans · From ₹99/mo'}</span>
                </button>
              </>
            )}
          </div>
        )}

        {/* Mode switch pill strip when playing trailer or movie */}
        {playMode !== 'none' && hasTrailer && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleWatchTrailer}
              className={`min-h-[38px] rounded-full px-4 text-xs font-semibold transition-colors ${
                playMode === 'trailer'
                  ? 'bg-[#C81D1A] text-white'
                  : 'border border-[#2a1111] text-[#d1d5db] hover:border-[#C81D1A]'
              }`}
            >
              {isHi ? 'ट्रेलर' : 'Trailer'}
            </button>
            <button
              type="button"
              onClick={handleStartPlayback}
              className={`min-h-[38px] rounded-full px-4 text-xs font-semibold transition-colors ${
                playMode === 'movie'
                  ? 'bg-[#C81D1A] text-white'
                  : 'border border-[#2a1111] text-[#d1d5db] hover:border-[#C81D1A]'
              }`}
            >
              {access.allowed
                ? isHi
                  ? 'पूरी फ़िल्म चलाएं'
                  : 'Watch Full Movie'
                : isHi
                  ? 'फ़ुल मूवी अनलॉक करें'
                  : 'Unlock Full Movie'}
            </button>
          </div>
        )}

        {/* Title & Metadata Details */}
        <div className="mt-6 grid gap-8 sm:mt-8 lg:grid-cols-[1fr_280px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <span className="rounded-[2px] border border-[#C81D1A]/70 px-1.5 py-0.5 text-[10px] font-bold text-[#C81D1A] sm:px-2 sm:text-[11px]">
                {movie.quality}
              </span>
              {tier === 'exclusive_999' && (
                <span className="text-[11px] font-bold text-[#C81D1A] sm:text-xs">₹999 Exclusive</span>
              )}
              {tier === 'premium' && (
                <span className="text-[11px] font-bold text-white sm:text-xs">Premium · ₹99+</span>
              )}
              <span className="text-[11px] font-semibold text-[#9ca3af] sm:text-xs">
                {movie.language === 'BOTH' ? 'EN / HI' : movie.language}
              </span>
              <span aria-hidden="true" className="text-[#4b5563]">·</span>
              <span className="inline-flex items-center gap-1 text-[11px] tabular-nums text-[#d1d5db] sm:text-xs">
                <Calendar className="h-3 w-3 text-[#C81D1A] sm:h-3.5 sm:w-3.5" />
                {movie.releaseYear}
              </span>
              <span aria-hidden="true" className="text-[#4b5563]">·</span>
              <span className="inline-flex items-center gap-1 text-[11px] tabular-nums text-[#d1d5db] sm:text-xs">
                <Clock className="h-3 w-3 text-[#C81D1A] sm:h-3.5 sm:w-3.5" />
                {movie.duration}
              </span>
              <span aria-hidden="true" className="text-[#4b5563]">·</span>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums text-white sm:text-xs">
                <Star className="h-3 w-3 fill-[#C81D1A] text-[#C81D1A] sm:h-3.5 sm:w-3.5" />
                {movie.rating.toFixed(1)}
              </span>
            </div>

            <h1 className="tcd-display-grunge mt-3 text-3xl text-white sm:text-5xl">
              {movie.title}
            </h1>

            <p className="mt-1.5 text-xs font-semibold text-[#C81D1A]">
              {movie.genres.join(' · ')}
            </p>

            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#d4d4d8] sm:mt-4 sm:text-base">
              {movie.synopsis}
            </p>

            {movie.cast && (
              <p className="mt-3.5 text-xs text-[#a1a1aa] sm:mt-4 sm:text-sm">
                <span className="font-semibold text-white/90">Cast: </span>
                {movie.cast}
              </p>
            )}

            <div className="mt-5 flex flex-col gap-2.5 sm:mt-6 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
              {playMode !== 'movie' && access.allowed && (
                <button
                  type="button"
                  data-spark="strong"
                  onClick={handleStartPlayback}
                  className="tcd-play-pulse tcd-display-label inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-[#C81D1A] bg-[#C81D1A] px-7 py-2.5 text-sm text-white transition-colors hover:bg-[#E02420] sm:min-h-[46px] sm:w-auto"
                >
                  <Play className="h-4 w-4 fill-white text-white" />
                  <span>{copy.playNow}</span>
                </button>
              )}
              {!user && (
                <button
                  type="button"
                  data-spark="strong"
                  onClick={onRequireAuth}
                  className="tcd-play-pulse tcd-display-label inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-[#C81D1A] bg-[#C81D1A] px-7 py-2.5 text-sm text-white transition-colors hover:bg-[#E02420] sm:min-h-[46px] sm:w-auto"
                >
                  <Lock className="h-4 w-4" />
                  <span>{copy.signInToWatch}</span>
                </button>
              )}
              <button
                type="button"
                data-spark="normal"
                disabled={watchlistBusy || movie.isLocalPreview}
                onClick={() => void handleToggleWatchlist()}
                className={`tcd-display-label inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border px-5 py-2.5 text-sm transition-colors disabled:opacity-50 sm:min-h-[46px] sm:w-auto ${
                  inWatchlist
                    ? 'border-[#C81D1A] bg-[#6B0B0A]/55 text-white hover:bg-[#6B0B0A]'
                    : 'border-[#2a1111] bg-[#0a0404] text-white hover:border-[#C81D1A]'
                }`}
              >
                {inWatchlist ? <Check className="h-4 w-4 text-[#C81D1A]" /> : <Bookmark className="h-4 w-4" />}
                <span>{inWatchlist ? (isHi ? 'वॉचलिस्ट में' : 'In Watchlist') : isHi ? 'वॉचलिस्ट में जोड़ें' : 'Save'}</span>
              </button>
              {hasTrailer && playMode === 'none' && (
                <button
                  type="button"
                  onClick={handleWatchTrailer}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-[#2a1111] bg-[#0a0404] px-6 py-2.5 text-xs font-semibold text-white hover:border-[#C81D1A] hover:text-[#C81D1A] sm:min-h-[46px] sm:w-auto"
                >
                  <Film className="h-4 w-4" />
                  <span>{isHi ? 'मुफ़्त ट्रेलर' : 'Watch Free Trailer'}</span>
                </button>
              )}
              {user && !access.allowed && (
                <button
                  type="button"
                  onClick={onOpenPremium}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-[#C81D1A] px-6 py-2.5 text-xs font-bold text-[#C81D1A] transition-colors hover:bg-[#C81D1A] hover:text-white sm:min-h-[46px] sm:w-auto"
                >
                  <Crown className="h-4 w-4" />
                  <span>{isHi ? 'सभी प्लान देखें' : 'Compare All 4 Plans'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Crisp Side Poster Thumbnail (Desktop) */}
          <div className="hidden lg:block">
            <div className="aspect-[3/4] w-full overflow-hidden rounded-xl border border-[#2a1111] bg-[#0a0404]">
              <SmartPoster
                src={movie.posterUrl}
                alt={`${movie.title} poster`}
                title={movie.title}
                year={movie.releaseYear}
                imdbId={movie.imdbId}
                tmdbId={movie.tmdbId}
                category={movie.category}
                variant="poster"
                loading="lazy"
                className={`h-full w-full object-cover object-center ${
                  CROP_ZOOM_POSTERS.has(movie.posterUrl) ? 'scale-110' : ''
                }`}
              />
            </div>
          </div>
        </div>

        {/* Related Titles */}
        {relatedMovies.length > 0 && (
          <section className="mt-12 border-t border-[#2a1111] pt-8 sm:mt-16 sm:pt-10">
            <p className="font-display text-xs font-semibold tracking-[0.2em] text-[#C81D1A]">
              {copy.onlineStreaming}
            </p>
            <h2 className="mt-1.5 font-display text-xl font-bold text-white sm:text-2xl">
              {copy.relatedTitles}
            </h2>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:mt-6 sm:gap-6 md:grid-cols-4">
              {relatedMovies.map((item) => (
                <MovieCard key={item.id} movie={item} onSelect={onSelectMovie} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

