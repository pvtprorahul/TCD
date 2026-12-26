import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Gauge,
  Languages,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SlidersHorizontal,
  Subtitles,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

interface TCDPlayerProps {
  src: string;
  poster?: string;
  title: string;
  isTrailer?: boolean;
  onRetryStream?: () => void;
  onWatchTrailer?: () => void;
}

type StreamMode = 'auto' | '1080p' | '720p' | '480p';
type SettingsView = 'root' | 'quality' | 'speed' | 'audio' | 'subtitles';
type NetworkTier = 'fast' | 'good' | 'slow' | 'offline';

interface StreamModeOption {
  id: StreamMode;
  label: string;
  shortLabel: string;
  note: string;
  preload: 'auto' | 'metadata';
  targetBufferSec: number;
}

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  saveData?: boolean;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
}

interface AudioTrackLike {
  id?: string;
  kind?: string;
  label?: string;
  language?: string;
  enabled: boolean;
}

interface AudioTrackListLike {
  length: number;
  [index: number]: AudioTrackLike;
  addEventListener?: (type: 'addtrack' | 'removetrack' | 'change', listener: () => void) => void;
  removeEventListener?: (type: 'addtrack' | 'removetrack' | 'change', listener: () => void) => void;
}

interface DetectedAudioTrack {
  id: string;
  index: number;
  label: string;
  language: string;
  enabled: boolean;
}

interface DetectedSubtitleTrack {
  index: number;
  label: string;
  language: string;
  kind: string;
}

interface HlsLevelLike {
  height?: number;
}

interface HlsErrorDataLike {
  fatal?: boolean;
  type?: string;
}

interface HlsInstanceLike {
  levels?: HlsLevelLike[];
  currentLevel: number;
  nextLevel: number;
  loadSource: (url: string) => void;
  attachMedia: (media: HTMLVideoElement) => void;
  destroy: () => void;
  startLoad: (startPosition?: number) => void;
  recoverMediaError: () => void;
  on: (event: string, handler: (...args: unknown[]) => void) => void;
}

interface HlsConstructorLike {
  new (config?: Record<string, unknown>): HlsInstanceLike;
  isSupported: () => boolean;
  Events: {
    MANIFEST_PARSED: string;
    ERROR: string;
  };
  ErrorTypes: {
    NETWORK_ERROR: string;
    MEDIA_ERROR: string;
  };
}

declare global {
  interface Window {
    Hls?: HlsConstructorLike;
  }
}

const HLS_CDN_URL = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
let hlsScriptPromise: Promise<HlsConstructorLike | null> | null = null;

function loadHlsFromCdn(): Promise<HlsConstructorLike | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.Hls) return Promise.resolve(window.Hls);
  if (hlsScriptPromise) return hlsScriptPromise;

  hlsScriptPromise = new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${HLS_CDN_URL}"]`,
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(window.Hls ?? null), { once: true });
      existing.addEventListener('error', () => {
        hlsScriptPromise = null;
        resolve(null);
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = HLS_CDN_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve(window.Hls ?? null);
    script.onerror = () => {
      hlsScriptPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });

  return hlsScriptPromise;
}

/**
 * Normalizes Hugging Face /blob/ links to direct /resolve/ streaming URLs
 * and ensures playback targets are strictly safe https:// or internal stream paths.
 */
function normalizePlaybackSource(rawSrc: string): string {
  const trimmed = rawSrc.trim();
  if (!trimmed) return '';
  if (/^\/api\/media\/stream\/[a-zA-Z0-9_-]+/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return trimmed;
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (
      (host === 'huggingface.co' || host.endsWith('.huggingface.co')) &&
      parsed.pathname.includes('/blob/')
    ) {
      parsed.pathname = parsed.pathname.replace('/blob/', '/resolve/');
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

function isSafeExternalStreamUrl(url: string): boolean {
  if (!url) return false;
  return /^https:\/\/\S+$/i.test(url);
}

function applyHlsQualityLevel(hls: HlsInstanceLike, mode: StreamMode): void {
  const levels = hls.levels ?? [];
  if (levels.length === 0) return;
  if (mode === 'auto') {
    hls.nextLevel = -1;
    return;
  }
  const targetHeight = mode === '1080p' ? 1080 : mode === '720p' ? 720 : 480;
  let bestIdx = -1;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < levels.length; i += 1) {
    const h = levels[i]?.height ?? 0;
    if (!h) continue;
    const diff = Math.abs(h - targetHeight);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  if (bestIdx >= 0) {
    hls.nextLevel = bestIdx;
  }
}

const STREAM_MODE_OPTIONS: readonly StreamModeOption[] = [
  {
    id: 'auto',
    label: 'Auto (Smart Network)',
    shortLabel: 'Auto',
    note: 'Adapts buffering live to your speed',
    preload: 'auto',
    targetBufferSec: 18,
  },
  {
    id: '1080p',
    label: '1080p HD',
    shortLabel: '1080p',
    note: 'Full buffer ahead for smooth HD',
    preload: 'auto',
    targetBufferSec: 30,
  },
  {
    id: '720p',
    label: '720p',
    shortLabel: '720p',
    note: 'Balanced buffer for mobile data',
    preload: 'metadata',
    targetBufferSec: 12,
  },
  {
    id: '480p',
    label: '480p',
    shortLabel: '480p',
    note: 'Conservative preload, low data',
    preload: 'metadata',
    targetBufferSec: 6,
  },
] as const;

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const STREAM_MODE_STORAGE_KEY = 'tcd_player_stream_mode';
const SKIP_SECONDS = 10;

const COMMON_LANG_NAMES: Record<string, string> = {
  hi: 'Hindi',
  hin: 'Hindi',
  en: 'English',
  eng: 'English',
  ta: 'Tamil',
  tam: 'Tamil',
  te: 'Telugu',
  tel: 'Telugu',
  ml: 'Malayalam',
  mal: 'Malayalam',
  kn: 'Kannada',
  kan: 'Kannada',
  bn: 'Bengali',
  ben: 'Bengali',
  pa: 'Punjabi',
  pan: 'Punjabi',
  mr: 'Marathi',
  mar: 'Marathi',
  ja: 'Japanese',
  jpn: 'Japanese',
  ko: 'Korean',
  kor: 'Korean',
  es: 'Spanish',
  spa: 'Spanish',
  fr: 'French',
  fra: 'French',
  de: 'German',
  deu: 'German',
};

function formatTrackLanguage(rawLang: string | undefined, rawLabel: string | undefined, fallback: string): string {
  const label = (rawLabel ?? '').trim();
  if (label) return label;
  const code = (rawLang ?? '').trim().toLowerCase().split(/[-_]/)[0];
  if (!code) return fallback;
  if (COMMON_LANG_NAMES[code]) return COMMON_LANG_NAMES[code];
  try {
    const names = new Intl.DisplayNames(['en'], { type: 'language' });
    const resolved = names.of(code);
    if (resolved) return resolved;
  } catch {
    // Ignore unsupported Intl.DisplayNames environments
  }
  return code.toUpperCase();
}

function sanitizeCueText(raw: string): string {
  // Strip inline WebVTT cue markup tags cleanly so captions render strictly as plain React text
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function getAudioTrackList(video: HTMLVideoElement | null): AudioTrackListLike | null {
  if (!video) return null;
  const candidate = (video as HTMLVideoElement & { audioTracks?: AudioTrackListLike }).audioTracks;
  if (!candidate || typeof candidate.length !== 'number') return null;
  return candidate;
}

function readInitialStreamMode(): StreamMode {
  try {
    const saved = window.localStorage.getItem(STREAM_MODE_STORAGE_KEY);
    if (saved === 'auto' || saved === '1080p' || saved === '720p' || saved === '480p') {
      return saved;
    }
  } catch {
    // Ignore storage restrictions
  }
  return 'auto';
}

function getNetworkConnection(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection ?? null;
}

function evaluateNetworkState(): { tier: NetworkTier; downlinkMbps: number | null; saveData: boolean } {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { tier: 'offline', downlinkMbps: null, saveData: false };
  }
  const conn = getNetworkConnection();
  const saveData = Boolean(conn?.saveData);
  const downlink =
    typeof conn?.downlink === 'number' && Number.isFinite(conn.downlink) && conn.downlink > 0
      ? conn.downlink
      : null;
  const eff = conn?.effectiveType;

  if (eff === 'slow-2g' || eff === '2g' || (downlink !== null && downlink < 1.5)) {
    return { tier: 'slow', downlinkMbps: downlink, saveData };
  }
  if (eff === '3g' || (downlink !== null && downlink < 5)) {
    return { tier: 'good', downlinkMbps: downlink, saveData };
  }
  return { tier: 'fast', downlinkMbps: downlink, saveData };
}

function computeBufferedRangeEnd(buffered: TimeRanges, currentTime: number): number {
  if (buffered.length === 0) return 0;
  for (let i = 0; i < buffered.length; i += 1) {
    const start = buffered.start(i);
    const end = buffered.end(i);
    if (currentTime >= start - 0.25 && currentTime <= end + 0.25) {
      return end;
    }
  }
  return buffered.end(buffered.length - 1);
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function TCDPlayer({
  src,
  poster,
  title,
  isTrailer = false,
  onRetryStream,
  onWatchTrailer,
}: TCDPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const autoRecoverTimerRef = useRef<number | null>(null);
  const skipFlashTimerRef = useRef<number | null>(null);
  const cueCleanupRef = useRef<(() => void) | null>(null);
  const lastSubtitleIndexRef = useRef<number>(0);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({
    time: 0,
    side: 'center',
  });
  const lockedOrientationRef = useRef(false);
  const playingRef = useRef(false);
  const lastTimeEmitRef = useRef(0);
  const lastBufferedEmitRef = useRef(0);

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [stalledNotice, setStalledNotice] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [streamMode, setStreamMode] = useState<StreamMode>(readInitialStreamMode);
  const [networkInfo, setNetworkInfo] = useState(() => evaluateNetworkState());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<SettingsView>('root');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [codecFallbackToast, setCodecFallbackToast] = useState<string | null>(null);
  const [isCodecError, setIsCodecError] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [skipFlash, setSkipFlash] = useState<{
    side: 'back' | 'forward';
    seconds: number;
    pulse: number;
  } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  const hlsRef = useRef<HlsInstanceLike | null>(null);
  const normalizedSrc = useMemo(() => normalizePlaybackSource(src), [src]);
  const isHlsStream = useMemo(() => /\.m3u8(\?.*)?$/i.test(normalizedSrc), [normalizedSrc]);
  const isMkvStream = useMemo(() => /\.mkv(\?.*)?$/i.test(normalizedSrc), [normalizedSrc]);
  const safeExternalUrl = isSafeExternalStreamUrl(normalizedSrc) ? normalizedSrc : null;

  // Embedded Dual Audio & Captions / Subtitles state
  const [audioApiSupported, setAudioApiSupported] = useState(false);
  const [audioTracks, setAudioTracks] = useState<DetectedAudioTrack[]>([]);
  const [subtitleTracks, setSubtitleTracks] = useState<DetectedSubtitleTrack[]>([]);
  const [activeSubtitleIndex, setActiveSubtitleIndex] = useState<number | null>(null);
  const [activeCueText, setActiveCueText] = useState<string>('');

  const activeModeMeta = useMemo(
    () => STREAM_MODE_OPTIONS.find((opt) => opt.id === streamMode) ?? STREAM_MODE_OPTIONS[0],
    [streamMode],
  );

  const effectivePreload: 'auto' | 'metadata' = useMemo(() => {
    if (streamMode === 'auto') {
      return networkInfo.tier === 'slow' || networkInfo.saveData ? 'metadata' : 'auto';
    }
    return activeModeMeta.preload;
  }, [streamMode, activeModeMeta.preload, networkInfo.tier, networkInfo.saveData]);

  const bufferedAheadSec = Math.max(0, Math.round(bufferedEnd - currentTime));

  const activeAudioLabel = useMemo(() => {
    if (!audioApiSupported || audioTracks.length === 0) return 'Default';
    const enabled = audioTracks.find((t) => t.enabled) ?? audioTracks[0];
    return enabled?.label || 'Default';
  }, [audioApiSupported, audioTracks]);

  const activeSubtitleLabel = useMemo(() => {
    if (activeSubtitleIndex === null) return 'Off';
    const match = subtitleTracks.find((t) => t.index === activeSubtitleIndex);
    return match?.label || 'On';
  }, [activeSubtitleIndex, subtitleTracks]);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const clearStallTimers = useCallback(() => {
    if (stallTimerRef.current) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
    if (autoRecoverTimerRef.current) {
      window.clearTimeout(autoRecoverTimerRef.current);
      autoRecoverTimerRef.current = null;
    }
    setStalledNotice(null);
  }, []);

  const clearCueListener = useCallback(() => {
    cueCleanupRef.current?.();
    cueCleanupRef.current = null;
  }, []);

  const revealControls = useCallback(
    (autoHide = true) => {
      setControlsVisible(true);
      clearHideTimer();
      if (autoHide) {
        hideTimerRef.current = window.setTimeout(() => {
          const v = videoRef.current;
          if (v && !v.paused && !v.ended) {
            setControlsVisible(false);
            setSettingsOpen(false);
            setSettingsView('root');
          }
        }, 3000);
      }
    },
    [clearHideTimer],
  );

  // Sync embedded audio tracks (video.audioTracks) and text tracks (video.textTracks) safely
  const syncMediaTracks = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;

    // 1. Audio tracks (feature-detected safely — Chrome/Android often omits audioTracks)
    const audioList = getAudioTrackList(v);
    if (audioList) {
      setAudioApiSupported(true);
      const nextAudio: DetectedAudioTrack[] = [];
      for (let i = 0; i < audioList.length; i += 1) {
        const track = audioList[i];
        if (!track) continue;
        const id = track.id || `audio_${i}`;
        nextAudio.push({
          id,
          index: i,
          language: track.language ?? '',
          label: formatTrackLanguage(track.language, track.label, `Audio ${i + 1}`),
          enabled: Boolean(track.enabled),
        });
      }
      setAudioTracks(nextAudio);
    } else {
      setAudioApiSupported(false);
      setAudioTracks([]);
    }

    // 2. Embedded subtitle / caption text tracks
    const textList = v.textTracks;
    if (textList && typeof textList.length === 'number') {
      const nextSubs: DetectedSubtitleTrack[] = [];
      for (let i = 0; i < textList.length; i += 1) {
        const track = textList[i];
        if (!track) continue;
        const kind = (track.kind || '').toLowerCase();
        if (kind && kind !== 'subtitles' && kind !== 'captions') continue;
        nextSubs.push({
          index: i,
          language: track.language ?? '',
          kind: kind || 'subtitles',
          label: formatTrackLanguage(track.language, track.label, `Track ${nextSubs.length + 1}`),
        });
      }
      setSubtitleTracks(nextSubs);
      if (nextSubs.length > 0 && !nextSubs.some((s) => s.index === lastSubtitleIndexRef.current)) {
        lastSubtitleIndexRef.current = nextSubs[0].index;
      }
    } else {
      setSubtitleTracks([]);
    }
  }, []);

  // Activate selected embedded subtitle track in 'hidden' mode and render sanitized cue text
  const applySubtitleTrack = useCallback(
    (targetIndex: number | null) => {
      const v = videoRef.current;
      clearCueListener();
      setActiveCueText('');

      if (!v || !v.textTracks) {
        setActiveSubtitleIndex(null);
        return;
      }

      for (let i = 0; i < v.textTracks.length; i += 1) {
        const track = v.textTracks[i];
        if (track) {
          track.mode = i === targetIndex ? 'hidden' : 'disabled';
        }
      }

      if (targetIndex === null || !v.textTracks[targetIndex]) {
        setActiveSubtitleIndex(null);
        return;
      }

      lastSubtitleIndexRef.current = targetIndex;
      setActiveSubtitleIndex(targetIndex);
      const selectedTrack = v.textTracks[targetIndex];

      const readActiveCues = () => {
        try {
          const cues = selectedTrack.activeCues;
          if (!cues || cues.length === 0) {
            setActiveCueText('');
            return;
          }
          const lines: string[] = [];
          for (let i = 0; i < cues.length; i += 1) {
            const cue = cues[i] as TextTrackCue & { text?: string };
            if (cue?.text) {
              const cleaned = sanitizeCueText(cue.text);
              if (cleaned) lines.push(cleaned);
            }
          }
          setActiveCueText(lines.join('\n'));
        } catch {
          setActiveCueText('');
        }
      };

      readActiveCues();
      selectedTrack.addEventListener?.('cuechange', readActiveCues);
      cueCleanupRef.current = () => {
        selectedTrack.removeEventListener?.('cuechange', readActiveCues);
      };
    },
    [clearCueListener],
  );

  // Switch embedded Dual Audio track cleanly (no console errors on restricted browsers)
  const handleSelectAudioTrack = useCallback(
    (trackId: string) => {
      const v = videoRef.current;
      const audioList = getAudioTrackList(v);
      if (!audioList) return;

      try {
        for (let i = 0; i < audioList.length; i += 1) {
          const track = audioList[i];
          if (!track) continue;
          const id = track.id || `audio_${i}`;
          track.enabled = id === trackId;
        }
        syncMediaTracks();
      } catch {
        // Ignore restricted audio track switching errors
      }
      setSettingsView('root');
      setSettingsOpen(false);
      revealControls(true);
    },
    [revealControls, syncMediaTracks],
  );

  const handleSelectSubtitle = useCallback(
    (trackIndex: number | null) => {
      applySubtitleTrack(trackIndex);
      setSettingsView('root');
      setSettingsOpen(false);
      revealControls(true);
    },
    [applySubtitleTrack, revealControls],
  );

  const handleToggleCC = useCallback(() => {
    if (subtitleTracks.length === 0) {
      // Guide viewer cleanly to the Subtitles status inside Settings
      setSettingsView('subtitles');
      setSettingsOpen(true);
      revealControls(false);
      return;
    }
    if (activeSubtitleIndex !== null) {
      applySubtitleTrack(null);
    } else {
      const fallback = subtitleTracks[0].index;
      const target = subtitleTracks.some((s) => s.index === lastSubtitleIndexRef.current)
        ? lastSubtitleIndexRef.current
        : fallback;
      applySubtitleTrack(target);
    }
    revealControls(true);
  }, [activeSubtitleIndex, applySubtitleTrack, revealControls, subtitleTracks]);

  // Persist user's chosen stream mode preference
  useEffect(() => {
    try {
      window.localStorage.setItem(STREAM_MODE_STORAGE_KEY, streamMode);
    } catch {
      // Ignore storage restrictions
    }
  }, [streamMode]);

  // Monitor real-time browser network changes & online/offline events
  useEffect(() => {
    const syncNetwork = () => setNetworkInfo(evaluateNetworkState());
    const conn = getNetworkConnection();
    window.addEventListener('online', syncNetwork);
    window.addEventListener('offline', syncNetwork);
    conn?.addEventListener?.('change', syncNetwork);
    return () => {
      window.removeEventListener('online', syncNetwork);
      window.removeEventListener('offline', syncNetwork);
      conn?.removeEventListener?.('change', syncNetwork);
    };
  }, []);

  // Attach track change listeners to audioTracks and textTracks whenever video src changes
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const audioList = getAudioTrackList(v);
    const textList = v.textTracks;
    const onTrackChange = () => syncMediaTracks();

    audioList?.addEventListener?.('addtrack', onTrackChange);
    audioList?.addEventListener?.('removetrack', onTrackChange);
    audioList?.addEventListener?.('change', onTrackChange);
    textList?.addEventListener?.('addtrack', onTrackChange);
    textList?.addEventListener?.('removetrack', onTrackChange);
    textList?.addEventListener?.('change', onTrackChange);

    return () => {
      audioList?.removeEventListener?.('addtrack', onTrackChange);
      audioList?.removeEventListener?.('removetrack', onTrackChange);
      audioList?.removeEventListener?.('change', onTrackChange);
      textList?.removeEventListener?.('addtrack', onTrackChange);
      textList?.removeEventListener?.('removetrack', onTrackChange);
      textList?.removeEventListener?.('change', onTrackChange);
    };
  }, [src, syncMediaTracks]);

  // Close settings popover on outside pointer interaction
  useEffect(() => {
    if (!settingsOpen) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(event.target as Node)) {
        setSettingsOpen(false);
        setSettingsView('root');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [settingsOpen]);

  // Multi-format playback engine (.mp4, .mkv, .webm, .mov, .m4v, .m3u8 HLS via CDN)
  useEffect(() => {
    let cancelled = false;
    setErrorText(null);
    setCodecFallbackToast(null);
    setIsCodecError(false);
    setBuffering(true);
    clearStallTimers();
    clearCueListener();
    setActiveSubtitleIndex(null);
    setActiveCueText('');
    setAudioTracks([]);
    setSubtitleTracks([]);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setSettingsOpen(false);
    setSettingsView('root');
    setSkipFlash(null);
    revealControls(true);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const v = videoRef.current;
    if (!v || !normalizedSrc) return () => {
      cancelled = true;
    };

    const startPlayback = () => {
      v.playbackRate = playbackRate;
      const playPromise = v.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (cancelled) return;
          setBuffering(false);
          setPlaying(false);
          setControlsVisible(true);
        });
      }
    };

    if (isHlsStream) {
      // Native Safari / iOS HLS support
      if (v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = normalizedSrc;
        startPlayback();
      } else {
        // Load hls.js cleanly from CDN only when playing an .m3u8 stream
        void loadHlsFromCdn().then((Hls) => {
          if (cancelled) return;
          if (!Hls || !Hls.isSupported()) {
            setBuffering(false);
            setIsCodecError(true);
            setCodecFallbackToast(
              'Your browser does not support HLS (.m3u8) streaming natively — try opening in Chrome Desktop or Safari.',
            );
            setErrorText(
              'Your browser does not support HLS (.m3u8) streaming natively — try opening the direct stream or use Chrome Desktop / Safari.',
            );
            setControlsVisible(true);
            return;
          }

          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            maxBufferLength: activeModeMeta.targetBufferSec,
            maxMaxBufferLength: activeModeMeta.targetBufferSec * 2,
          });
          hlsRef.current = hls;

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (cancelled) return;
            applyHlsQualityLevel(hls, streamMode);
            syncMediaTracks();
            startPlayback();
          });

          hls.on(Hls.Events.ERROR, (_event, rawData) => {
            if (cancelled) return;
            const data = rawData as HlsErrorDataLike | undefined;
            if (!data?.fatal) return;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              hls.startLoad();
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
            } else {
              hls.destroy();
              hlsRef.current = null;
              setBuffering(false);
              setPlaying(false);
              setErrorText(
                'Unable to decode this HLS stream right now. Try retrying or open the direct stream.',
              );
              setControlsVisible(true);
            }
          });

          hls.loadSource(normalizedSrc);
          hls.attachMedia(v);
        });
      }
    } else {
      // Direct HTML5 auto-detection for .mp4, .mkv, .webm, .mov, .m4v (no forced type="video/mp4")
      v.src = normalizedSrc;
      startPlayback();
    }

    return () => {
      cancelled = true;
      clearHideTimer();
      clearStallTimers();
      clearCueListener();
      if (skipFlashTimerRef.current) window.clearTimeout(skipFlashTimerRef.current);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      // Release active network buffering immediately when switching or leaving the player
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {
        // Ignore cleanup errors on detached media elements
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalizedSrc, isHlsStream, reloadNonce]);

  // Handle fullscreen state & mobile orientation lock release
  useEffect(() => {
    const onFsChange = () => {
      const fsActive = Boolean(
        document.fullscreenElement ||
          (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement,
      );
      setIsFullscreen(fsActive);
      if (!fsActive && lockedOrientationRef.current) {
        lockedOrientationRef.current = false;
        try {
          const orientation = screen.orientation as ScreenOrientation & { unlock?: () => void };
          orientation?.unlock?.();
        } catch {
          // Ignore unsupported browsers
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      if (lockedOrientationRef.current) {
        lockedOrientationRef.current = false;
        try {
          const orientation = screen.orientation as ScreenOrientation & { unlock?: () => void };
          orientation?.unlock?.();
        } catch {
          // Ignore unsupported browsers
        }
      }
    };
  }, []);

  // Gentle stall watchdog: informs viewer smoothly & attempts non-destructive resume
  const beginStallWatch = useCallback(() => {
    if (stallTimerRef.current) return;
    stallTimerRef.current = window.setTimeout(() => {
      const isSlow = networkInfo.tier === 'slow' || networkInfo.tier === 'offline';
      setStalledNotice(
        networkInfo.tier === 'offline'
          ? 'Connection lost — waiting to resume'
          : isSlow
            ? 'Slow connection — smoothing buffer'
            : 'Buffering video stream...',
      );
    }, 1800);

    autoRecoverTimerRef.current = window.setTimeout(() => {
      const v = videoRef.current;
      if (v && !v.paused && !v.ended && v.readyState < 3 && navigator.onLine !== false) {
        v.play().catch(() => {
          // Browser may wait for additional network chunks automatically
        });
      }
    }, 6500);
  }, [networkInfo.tier]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      setErrorText(null);
      v.play().catch(() => {
        setErrorText('Tap Play again to start playback.');
      });
      revealControls(true);
    } else {
      v.pause();
      revealControls(false);
    }
  }, [revealControls]);

  const skipBy = useCallback(
    (deltaSeconds: number) => {
      const v = videoRef.current;
      if (!v) return;
      const max =
        Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Number.MAX_SAFE_INTEGER;
      const nextTime = Math.max(0, Math.min(max, v.currentTime + deltaSeconds));
      v.currentTime = nextTime;
      setCurrentTime(nextTime);

      const side: 'back' | 'forward' = deltaSeconds < 0 ? 'back' : 'forward';
      const stepAbs = Math.abs(deltaSeconds);
      setSkipFlash((prev) => ({
        side,
        seconds: prev && prev.side === side ? prev.seconds + stepAbs : stepAbs,
        pulse: (prev?.pulse ?? 0) + 1,
      }));
      if (skipFlashTimerRef.current) window.clearTimeout(skipFlashTimerRef.current);
      skipFlashTimerRef.current = window.setTimeout(() => setSkipFlash(null), 700);
      revealControls(true);
    },
    [revealControls],
  );

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const nextMuted = !v.muted;
    v.muted = nextMuted;
    setMuted(nextMuted);
    if (!nextMuted && v.volume === 0) {
      v.volume = 0.7;
      setVolume(0.7);
    }
    revealControls(true);
  }, [revealControls]);

  const handleVolumeChange = (next: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = next;
    v.muted = next === 0;
    setVolume(next);
    setMuted(next === 0);
    revealControls(true);
  };

  const handleRateChange = (rate: number) => {
    const v = videoRef.current;
    if (v) v.playbackRate = rate;
    setPlaybackRate(rate);
    setSettingsView('root');
    setSettingsOpen(false);
    revealControls(true);
  };

  const handleStreamModeChange = (mode: StreamMode) => {
    setStreamMode(mode);
    setSettingsView('root');
    setSettingsOpen(false);
    if (hlsRef.current) {
      applyHlsQualityLevel(hlsRef.current, mode);
    }
    const v = videoRef.current;
    if (v) {
      const targetMeta = STREAM_MODE_OPTIONS.find((opt) => opt.id === mode);
      if (targetMeta) {
        v.preload =
          mode === 'auto'
            ? networkInfo.tier === 'slow' || networkInfo.saveData
              ? 'metadata'
              : 'auto'
            : targetMeta.preload;
      }
      if (playing && v.paused && !v.ended) {
        v.play().catch(() => {});
      }
    }
    revealControls(true);
  };

  const toggleFullscreen = useCallback(async () => {
    const container = containerRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    const video = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    const doc = document as Document & {
      webkitFullscreenElement?: Element;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (!container) return;

    const currentlyFs = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
    try {
      if (currentlyFs) {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } else {
        if (container.requestFullscreen) {
          await container.requestFullscreen();
        } else if (container.webkitRequestFullscreen) {
          await container.webkitRequestFullscreen();
        } else if (video?.webkitEnterFullscreen) {
          video.webkitEnterFullscreen();
        }

        const orientation = screen.orientation as ScreenOrientation & {
          lock?: (mode: 'landscape') => Promise<void>;
        };
        if (orientation?.lock) {
          await orientation
            .lock('landscape')
            .then(() => {
              lockedOrientationRef.current = true;
            })
            .catch(() => {
              // Desktop browsers or restricted webviews may ignore orientation lock
            });
        }
      }
    } catch {
      // Ignore fullscreen denial on restricted browsers
    }
    revealControls(true);
  }, [revealControls]);

  const handleSeekBarChange = (nextTime: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(nextTime)) return;
    v.currentTime = nextTime;
    setCurrentTime(nextTime);
    if (v.buffered.length > 0) {
      setBufferedEnd(computeBufferedRangeEnd(v.buffered, nextTime));
    }
    revealControls(true);
  };

  const handleStagePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, [data-tcd-control="true"]')) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const side: 'left' | 'right' | 'center' = relX < 0.32 ? 'left' : relX > 0.68 ? 'right' : 'center';
    const now = Date.now();

    if (e.pointerType === 'touch') {
      const withinDoubleTapWindow = now - lastTapRef.current.time < 340;
      const sameSkipZone = lastTapRef.current.side === side && side !== 'center';
      if (withinDoubleTapWindow && sameSkipZone) {
        skipBy(side === 'left' ? -SKIP_SECONDS : SKIP_SECONDS);
        lastTapRef.current = { time: now, side };
        return;
      }

      lastTapRef.current = { time: now, side };
      if (settingsOpen) {
        setSettingsOpen(false);
        setSettingsView('root');
        revealControls(true);
        return;
      }
      if (controlsVisible && playing) {
        clearHideTimer();
        setControlsVisible(false);
      } else {
        revealControls(true);
      }
      return;
    }

    if (settingsOpen) {
      setSettingsOpen(false);
      setSettingsView('root');
      revealControls(true);
      return;
    }
    togglePlay();
  };

  const handleStageDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, [data-tcd-control="true"]')) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (relX < 0.25) skipBy(-SKIP_SECONDS);
    else if (relX > 0.75) skipBy(SKIP_SECONDS);
    else void toggleFullscreen();
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
  const showControls = controlsVisible || !playing || settingsOpen || scrubbing;

  const networkBadge = useMemo(() => {
    if (networkInfo.tier === 'offline') {
      return { label: 'Offline', color: 'text-red-400', offline: true };
    }
    if (networkInfo.tier === 'slow') {
      return {
        label: networkInfo.downlinkMbps
          ? `Slow · ${networkInfo.downlinkMbps.toFixed(1)} Mbps`
          : 'Slow Net',
        color: 'text-amber-300',
        offline: false,
      };
    }
    if (networkInfo.tier === 'good') {
      return {
        label: networkInfo.downlinkMbps
          ? `Good · ${networkInfo.downlinkMbps.toFixed(1)} Mbps`
          : 'Good Net',
        color: 'text-white/85',
        offline: false,
      };
    }
    return {
      label: networkInfo.downlinkMbps
        ? `Fast · ${networkInfo.downlinkMbps.toFixed(0)} Mbps`
        : 'Fast HD',
      color: 'text-[#C81D1A]',
      offline: false,
    };
  }, [networkInfo]);

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onMouseMove={() => revealControls(true)}
      onMouseLeave={() => {
        if (playing && !settingsOpen && !scrubbing) {
          clearHideTimer();
          setControlsVisible(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && settingsOpen) {
          e.preventDefault();
          setSettingsOpen(false);
          setSettingsView('root');
        } else if (e.key === ' ' || e.key.toLowerCase() === 'k') {
          e.preventDefault();
          togglePlay();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          skipBy(-SKIP_SECONDS);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          skipBy(SKIP_SECONDS);
        } else if (e.key.toLowerCase() === 'm') {
          toggleMute();
        } else if (e.key.toLowerCase() === 'c') {
          handleToggleCC();
        } else if (e.key.toLowerCase() === 'f') {
          void toggleFullscreen();
        }
      }}
      onPointerUp={handleStagePointerUp}
      onDoubleClick={handleStageDoubleClick}
      className={`group relative w-full select-none overflow-hidden bg-black focus:outline-none ${
        isFullscreen ? 'h-screen w-screen' : 'aspect-video h-full'
      }`}
      aria-label={`${title} custom video player`}
    >
      <video
        ref={videoRef}
        poster={poster}
        crossOrigin="anonymous"
        playsInline
        preload={effectivePreload}
        controlsList="nodownload"
        onContextMenu={(e) => e.preventDefault()}
        onPlay={() => {
          playingRef.current = true;
          setPlaying(true);
          setBuffering(false);
          clearStallTimers();
          revealControls(true);
        }}
        onPause={() => {
          playingRef.current = false;
          setPlaying(false);
          clearStallTimers();
          setControlsVisible(true);
          clearHideTimer();
        }}
        onWaiting={() => {
          setBuffering(true);
          beginStallWatch();
        }}
        onStalled={() => {
          if (playingRef.current) {
            setBuffering(true);
            beginStallWatch();
          }
        }}
        onPlaying={() => {
          playingRef.current = true;
          setBuffering(false);
          setPlaying(true);
          clearStallTimers();
          syncMediaTracks();
        }}
        onCanPlay={() => {
          setBuffering(false);
          clearStallTimers();
          syncMediaTracks();
        }}
        onCanPlayThrough={() => {
          setBuffering(false);
          clearStallTimers();
        }}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (Number.isFinite(v.duration)) setDuration(v.duration);
          v.playbackRate = playbackRate;
          if (v.buffered.length > 0) {
            const end = computeBufferedRangeEnd(v.buffered, v.currentTime);
            lastBufferedEmitRef.current = end;
            setBufferedEnd(end);
          }
          syncMediaTracks();
          setBuffering(false);
        }}
        onTimeUpdate={(e) => {
          if (scrubbing) return;
          const now = performance.now();
          if (now - lastTimeEmitRef.current < 240) return;
          lastTimeEmitRef.current = now;
          const v = e.currentTarget;
          setCurrentTime(v.currentTime);
          if (v.buffered.length > 0) {
            const end = computeBufferedRangeEnd(v.buffered, v.currentTime);
            if (Math.abs(end - lastBufferedEmitRef.current) >= 0.5) {
              lastBufferedEmitRef.current = end;
              setBufferedEnd(end);
            }
          }
        }}
        onProgress={(e) => {
          const v = e.currentTarget;
          if (v.buffered.length > 0) {
            const end = computeBufferedRangeEnd(v.buffered, v.currentTime);
            if (Math.abs(end - lastBufferedEmitRef.current) >= 0.5) {
              lastBufferedEmitRef.current = end;
              setBufferedEnd(end);
            }
          }
        }}
        onEnded={() => {
          playingRef.current = false;
          setPlaying(false);
          clearStallTimers();
          setControlsVisible(true);
          clearHideTimer();
        }}
        onError={(e) => {
          const mediaErr = e.currentTarget.error;
          const code = mediaErr?.code ?? 0;
          setBuffering(false);
          setPlaying(false);
          clearStallTimers();
          setControlsVisible(true);

          if ((code === 3 || code === 4) && isMkvStream) {
            const msg =
              "Your browser doesn't support this MKV audio/video codec natively — try opening in Chrome Desktop or upload an H.264 .mp4 file.";
            setIsCodecError(true);
            setCodecFallbackToast(msg);
            setErrorText(msg);
          } else if (code === 3) {
            const msg =
              "Your browser couldn't decode this video codec natively — try opening in Chrome Desktop or use an H.264 .mp4 file.";
            setIsCodecError(true);
            setCodecFallbackToast(msg);
            setErrorText(msg);
          } else {
            setIsCodecError(false);
            setCodecFallbackToast(null);
            setErrorText('This video is temporarily unavailable. Please try again in a moment.');
          }
        }}
        className="h-full w-full bg-black object-contain"
      />

      {/* Double-tap / Keyboard 10s Skip Visual Ripple */}
      {skipFlash?.side === 'back' && (
        <div
          key={`skip_back_${skipFlash.pulse}`}
          className="tcd-fade-in pointer-events-none absolute inset-y-0 left-0 flex w-[36%] items-center justify-center rounded-r-full bg-white/12"
        >
          <div className="flex flex-col items-center gap-1 text-white drop-shadow">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#000000]/75 ring-1 ring-[#C81D1A]/70">
              <RotateCcw className="h-6 w-6 text-[#C81D1A]" />
            </div>
            <span className="font-display text-xs font-bold tabular-nums sm:text-sm">
              -{skipFlash.seconds}s
            </span>
          </div>
        </div>
      )}
      {skipFlash?.side === 'forward' && (
        <div
          key={`skip_fwd_${skipFlash.pulse}`}
          className="tcd-fade-in pointer-events-none absolute inset-y-0 right-0 flex w-[36%] items-center justify-center rounded-l-full bg-white/12"
        >
          <div className="flex flex-col items-center gap-1 text-white drop-shadow">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#000000]/75 ring-1 ring-[#C81D1A]/70">
              <RotateCw className="h-6 w-6 text-[#C81D1A]" />
            </div>
            <span className="font-display text-xs font-bold tabular-nums sm:text-sm">
              +{skipFlash.seconds}s
            </span>
          </div>
        </div>
      )}

      {/* Custom Responsive Captions / Subtitles Pill Overlay */}
      {!errorText && activeSubtitleIndex !== null && activeCueText && (
        <div
          aria-live="polite"
          className={`pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center px-4 transition-transform duration-300 ease-out sm:bottom-6 ${
            showControls
              ? isFullscreen
                ? '-translate-y-[84px] sm:-translate-y-[82px]'
                : '-translate-y-[74px] sm:-translate-y-[76px]'
              : 'translate-y-0'
          }`}
        >
          <p
            className={`max-w-[88%] whitespace-pre-line rounded-lg bg-[#000000]/88 px-3 py-1 text-center font-sans leading-snug font-medium text-white shadow-lg ${
              isFullscreen
                ? 'text-sm sm:text-base md:text-lg'
                : 'text-[11px] sm:text-sm md:text-[15px]'
            }`}
          >
            {activeCueText}
          </p>
        </div>
      )}

      {/* Smart Buffering Spinner & Stall Status */}
      {buffering && !errorText && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-4 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#000000]/88 ring-1 ring-white/15 sm:h-14 sm:w-14">
            <Loader2 className="h-6 w-6 animate-spin text-[#C81D1A] sm:h-7 sm:w-7" />
          </div>
          {stalledNotice && (
            <p className="rounded-full bg-[#000000]/88 px-3 py-1 text-[11px] font-medium text-white/95 sm:text-xs">
              {stalledNotice}
            </p>
          )}
        </div>
      )}

      {/* Persistent Subtle "TCD" Watermark — bottom-right above controls bar in normal & fullscreen */}
      {!errorText && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute right-3 bottom-3 z-10 flex items-center gap-1.5 rounded bg-[#000000]/60 px-2 py-0.5 transition-transform duration-300 ease-out sm:right-4 sm:bottom-4 ${
            showControls
              ? isFullscreen
                ? '-translate-y-[76px] sm:-translate-y-[72px]'
                : '-translate-y-[66px] sm:-translate-y-[68px]'
              : 'translate-y-0 opacity-65'
          }`}
        >
          <span className="font-display text-[11px] font-extrabold tracking-[0.14em] text-white/80 sm:text-xs">
            T<span className="text-[#C81D1A]/90">C</span>D
          </span>
        </div>
      )}

      {/* TCD-Styled Codec Fallback Toast */}
      {codecFallbackToast && (
        <div
          role="alert"
          data-tcd-control="true"
          className="tcd-slide-down absolute top-3 right-3 left-3 z-40 mx-auto max-w-lg rounded-xl border border-[#C81D1A]/45 bg-[#0a0404]/98 px-3.5 py-2.5 text-left shadow-2xl sm:top-4"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#C81D1A]" />
            <div className="min-w-0 flex-1">
              <p className="font-display text-[11px] font-bold tracking-wide text-[#C81D1A]">
                TCD Codec Helper
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-[#e5e7eb] sm:text-xs">
                {codecFallbackToast}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCodecFallbackToast(null)}
              aria-label="Dismiss codec notice"
              className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#9ca3af] hover:text-white"
            >
              OK
            </button>
          </div>
        </div>
      )}

      {/* Friendly Error & Codec Recovery Overlay */}
      {errorText && (
        <div
          data-tcd-control="true"
          className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-[#000000]/92 px-4 text-center"
        >
          <AlertCircle className="h-8 w-8 text-[#C81D1A]" />
          <p className="font-display text-sm font-bold text-white sm:text-base">
            {isCodecError ? 'Codec Not Supported in This Browser' : 'Video temporarily unavailable'}
          </p>
          <p className="max-w-md text-xs leading-relaxed text-[#d1d5db]">{errorText}</p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2.5">
            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[#C81D1A] px-5 text-xs font-bold text-white transition-colors hover:bg-[#E02420]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Open Direct Stream</span>
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                setErrorText(null);
                setCodecFallbackToast(null);
                setIsCodecError(false);
                setBuffering(true);
                if (onRetryStream) {
                  onRetryStream();
                } else {
                  setReloadNonce((n) => n + 1);
                }
              }}
              className={`min-h-[44px] rounded-full px-6 text-xs font-bold transition-colors ${
                safeExternalUrl
                  ? 'border border-white/35 text-white hover:border-[#C81D1A] hover:text-[#C81D1A]'
                  : 'bg-[#C81D1A] text-white hover:bg-[#E02420]'
              }`}
            >
              Retry
            </button>
            {!isTrailer && onWatchTrailer && (
              <button
                type="button"
                onClick={onWatchTrailer}
                className="min-h-[44px] rounded-full border border-white/35 px-5 text-xs font-semibold text-white transition-colors hover:border-[#C81D1A] hover:text-[#C81D1A]"
              >
                Watch Trailer
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top Subtle Title + Live Network/Buffer Readout */}
      {!errorText && (
        <div
          className={`pointer-events-none absolute top-0 right-0 left-0 z-10 bg-gradient-to-b from-black/82 via-black/35 to-transparent px-3 pt-2.5 pb-8 transition-opacity duration-200 sm:px-5 sm:pt-3.5 ${
            showControls ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-display text-sm font-extrabold uppercase tracking-[0.04em] text-white sm:text-base">
                {title}
                {isTrailer ? ' (Trailer)' : ''}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2 text-[10px] font-medium tabular-nums text-white/85 sm:text-[11px]">
              <span className={`inline-flex items-center gap-1 ${networkBadge.color}`}>
                {networkBadge.offline ? (
                  <WifiOff className="h-3 w-3 shrink-0" />
                ) : (
                  <Wifi className="h-3 w-3 shrink-0" />
                )}
                <span className="hidden sm:inline">{networkBadge.label}</span>
              </span>
              <span aria-hidden="true" className="hidden text-[#6B0B0A] sm:inline">
                ·
              </span>
              <span className="tcd-display-label hidden text-xs text-[#C81D1A] sm:inline">
                {activeModeMeta.shortLabel}
                {bufferedAheadSec > 0 ? ` · +${bufferedAheadSec}s` : ''}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Center Play / Pause / ±10s Row */}
      {!errorText && !buffering && (
        <div
          className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-4 transition-opacity duration-200 sm:gap-8 ${
            showControls && !settingsOpen ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <button
            type="button"
            data-tcd-control="true"
            onClick={() => skipBy(-SKIP_SECONDS)}
            aria-label="Back 10 seconds"
            className={`flex h-11 w-11 items-center justify-center rounded-full bg-[#000000]/78 text-white transition-all duration-200 hover:scale-105 hover:bg-[#000000]/95 hover:text-[#C81D1A] sm:h-12 sm:w-12 ${
              showControls && !settingsOpen ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <RotateCcw className="h-5 w-5" />
          </button>

          <button
            type="button"
            data-tcd-control="true"
            data-spark="strong"
            onClick={togglePlay}
            aria-label={playing ? 'Pause' : 'Play'}
            className={`tcd-play-pulse flex h-14 w-14 items-center justify-center rounded-full border-2 border-[#C81D1A] bg-[#000000]/88 text-white transition-all duration-200 hover:scale-105 hover:bg-[#C81D1A] hover:text-white sm:h-16 sm:w-16 ${
              showControls && !settingsOpen ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            {playing ? (
              <Pause className="h-6 w-6 fill-current sm:h-7 sm:w-7" />
            ) : (
              <Play className="ml-0.5 h-6 w-6 fill-current sm:h-7 sm:w-7" />
            )}
          </button>

          <button
            type="button"
            data-tcd-control="true"
            onClick={() => skipBy(SKIP_SECONDS)}
            aria-label="Forward 10 seconds"
            className={`flex h-11 w-11 items-center justify-center rounded-full bg-[#000000]/78 text-white transition-all duration-200 hover:scale-105 hover:bg-[#000000]/95 hover:text-[#C81D1A] sm:h-12 sm:w-12 ${
              showControls && !settingsOpen ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <RotateCw className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* Bottom Controls Bar */}
      {!errorText && (
        <div
          data-tcd-control="true"
          className={`absolute right-0 bottom-0 left-0 z-20 bg-gradient-to-t from-black/94 via-black/68 to-transparent px-2 pt-8 pb-2 transition-opacity duration-200 sm:px-4 sm:pb-2.5 ${
            isFullscreen ? 'pb-[max(0.75rem,env(safe-area-inset-bottom))]' : ''
          } ${showControls ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        >
          {/* Responsive Scrubber Track with Buffered Progress */}
          <div className="relative flex h-6 items-center">
            <div className="h-1 w-full overflow-hidden rounded-full bg-white/20 transition-all sm:h-1.5">
              <div
                className="h-full bg-[#6B0B0A] transition-[width] duration-200"
                style={{ width: `${bufferedPct}%` }}
              />
            </div>
            <div
              className="pointer-events-none absolute left-0 h-1 rounded-full bg-[#C81D1A] sm:h-1.5"
              style={{ width: `${progressPct}%` }}
            />
            <div
              className={`pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-[#C81D1A] ring-2 ring-white/80 shadow transition-transform duration-150 ${
                scrubbing ? 'scale-125' : 'scale-100'
              }`}
              style={{ left: `${progressPct}%` }}
            />
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 1}
              step={0.5}
              value={Math.min(currentTime, duration > 0 ? duration : 1)}
              aria-label="Seek video position"
              onPointerDown={() => setScrubbing(true)}
              onPointerUp={() => setScrubbing(false)}
              onPointerCancel={() => setScrubbing(false)}
              onChange={(e) => handleSeekBarChange(Number.parseFloat(e.target.value))}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>

          {/* Controls Row — comfortable touch targets, zero overflow at 320px */}
          <div className="flex items-center justify-between gap-1 text-white sm:gap-2">
            <div className="flex min-w-0 items-center gap-0.5 sm:gap-1.5">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? 'Pause' : 'Play'}
                className="flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10 hover:text-[#C81D1A] sm:min-h-[42px] sm:min-w-[42px]"
              >
                {playing ? (
                  <Pause className="h-4.5 w-4.5 fill-current" />
                ) : (
                  <Play className="h-4.5 w-4.5 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Unmute' : 'Mute'}
                className="flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10 hover:text-[#C81D1A] sm:min-h-[42px] sm:min-w-[42px]"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="h-4.5 w-4.5" />
                ) : (
                  <Volume2 className="h-4.5 w-4.5" />
                )}
              </button>

              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                aria-label="Volume"
                onChange={(e) => handleVolumeChange(Number.parseFloat(e.target.value))}
                className="hidden h-1 w-16 cursor-pointer accent-[#C81D1A] md:block lg:w-20"
              />

              <span className="ml-0.5 truncate text-[11px] font-medium tabular-nums text-white/90 sm:ml-1.5 sm:text-xs">
                {formatTime(currentTime)} <span className="text-white/45">/</span>{' '}
                {formatTime(duration)}
              </span>
            </div>

            <div ref={settingsRef} className="relative flex shrink-0 items-center gap-0.5 sm:gap-1">
              {/* Compact Active Quality / Mode Trigger (Tablet/Desktop) */}
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen((prev) => {
                    if (prev && settingsView === 'quality') {
                      setSettingsView('root');
                      return false;
                    }
                    setSettingsView('quality');
                    return true;
                  });
                  revealControls(false);
                }}
                aria-label="Stream quality mode"
                className="hidden min-h-[34px] items-center gap-1 rounded-md border border-white/20 bg-[#000000]/70 px-2 text-[11px] font-bold tabular-nums text-white/95 transition-colors hover:border-[#C81D1A] hover:text-[#C81D1A] sm:inline-flex"
              >
                <span>{activeModeMeta.shortLabel}</span>
              </button>

              {/* Dedicated One-Tap CC / Subtitles Button */}
              <button
                type="button"
                onClick={handleToggleCC}
                aria-label={activeSubtitleIndex !== null ? 'Turn off subtitles' : 'Subtitles and captions'}
                aria-pressed={activeSubtitleIndex !== null}
                className={`relative flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10 sm:min-h-[42px] sm:min-w-[42px] ${
                  activeSubtitleIndex !== null
                    ? 'text-[#C81D1A]'
                    : 'text-white/85 hover:text-[#C81D1A]'
                }`}
              >
                <Subtitles className="h-4.5 w-4.5" />
                {activeSubtitleIndex !== null && (
                  <span
                    aria-hidden="true"
                    className="absolute right-2.5 bottom-1.5 left-2.5 h-[2px] rounded-full bg-[#C81D1A]"
                  />
                )}
              </button>

              {/* Settings Gear Button */}
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen((prev) => {
                    if (prev) {
                      setSettingsView('root');
                      return false;
                    }
                    setSettingsView('root');
                    return true;
                  });
                  revealControls(false);
                }}
                aria-label="Player settings"
                aria-expanded={settingsOpen}
                className={`flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-full transition-all duration-200 hover:bg-white/10 hover:text-[#C81D1A] sm:min-h-[42px] sm:min-w-[42px] ${
                  settingsOpen ? 'rotate-45 text-[#C81D1A]' : 'text-white'
                }`}
              >
                <Settings className="h-4.5 w-4.5" />
              </button>

              {/* Unified Settings Popover Menu */}
              {settingsOpen && (
                <div
                  role="menu"
                  aria-label="Player settings menu"
                  className="tcd-slide-down absolute right-0 bottom-12 z-30 w-68 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-[#2a1111] bg-[#0a0404] text-xs text-white shadow-2xl"
                >
                  {settingsView === 'root' && (
                    <div className="py-1.5">
                      <button
                        type="button"
                        onClick={() => setSettingsView('audio')}
                        className="flex min-h-[42px] w-full items-center justify-between px-3.5 text-left transition-colors hover:bg-white/5"
                      >
                        <span className="inline-flex items-center gap-2 font-semibold text-white/95">
                          <Languages className="h-3.5 w-3.5 text-[#C81D1A]" />
                          Audio Track
                        </span>
                        <span className="inline-flex max-w-[110px] items-center gap-1 font-medium text-[#9ca3af]">
                          <span className="truncate">{activeAudioLabel}</span>
                          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSettingsView('subtitles')}
                        className="flex min-h-[42px] w-full items-center justify-between px-3.5 text-left transition-colors hover:bg-white/5"
                      >
                        <span className="inline-flex items-center gap-2 font-semibold text-white/95">
                          <Subtitles className="h-3.5 w-3.5 text-[#C81D1A]" />
                          Subtitles / CC
                        </span>
                        <span className="inline-flex max-w-[110px] items-center gap-1 font-medium text-[#9ca3af]">
                          <span className="truncate">{activeSubtitleLabel}</span>
                          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSettingsView('quality')}
                        className="flex min-h-[42px] w-full items-center justify-between px-3.5 text-left transition-colors hover:bg-white/5"
                      >
                        <span className="inline-flex items-center gap-2 font-semibold text-white/95">
                          <SlidersHorizontal className="h-3.5 w-3.5 text-[#C81D1A]" />
                          Quality / Mode
                        </span>
                        <span className="inline-flex items-center gap-1 font-medium text-[#9ca3af]">
                          <span>{activeModeMeta.shortLabel}</span>
                          <ChevronRight className="h-3.5 w-3.5" />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSettingsView('speed')}
                        className="flex min-h-[42px] w-full items-center justify-between px-3.5 text-left transition-colors hover:bg-white/5"
                      >
                        <span className="inline-flex items-center gap-2 font-semibold text-white/95">
                          <Gauge className="h-3.5 w-3.5 text-[#C81D1A]" />
                          Playback Speed
                        </span>
                        <span className="inline-flex items-center gap-1 font-medium tabular-nums text-[#9ca3af]">
                          <span>{playbackRate === 1 ? 'Normal' : `${playbackRate}x`}</span>
                          <ChevronRight className="h-3.5 w-3.5" />
                        </span>
                      </button>

                      <div className="mt-1 border-t border-[#2a1111] px-3.5 pt-2.5 pb-1.5 text-[11px] text-[#9ca3af]">
                        <div className="flex items-center justify-between gap-2 tabular-nums">
                          <span>Network</span>
                          <span className={`font-semibold ${networkBadge.color}`}>
                            {networkBadge.label}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 tabular-nums">
                          <span>Buffered Ahead</span>
                          <span className="font-semibold text-white/90">+{bufferedAheadSec}s</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {settingsView === 'audio' && (
                    <div className="py-1.5">
                      <button
                        type="button"
                        onClick={() => setSettingsView('root')}
                        className="flex min-h-[38px] w-full items-center gap-1.5 border-b border-[#2a1111] px-3 text-left font-bold text-white/90 transition-colors hover:bg-white/5"
                      >
                        <ChevronLeft className="h-4 w-4 text-[#C81D1A]" />
                        <span>Audio Track (Dual Audio)</span>
                      </button>

                      {audioApiSupported && audioTracks.length > 0 ? (
                        <>
                          {audioTracks.map((track) => (
                            <button
                              key={track.id}
                              type="button"
                              onClick={() => handleSelectAudioTrack(track.id)}
                              className={`flex min-h-[42px] w-full items-center justify-between gap-2 px-3.5 text-left font-semibold transition-colors ${
                                track.enabled
                                  ? 'bg-[#C81D1A]/12 text-[#C81D1A]'
                                  : 'text-white/90 hover:bg-white/5'
                              }`}
                            >
                              <span className="truncate">{track.label}</span>
                              {track.enabled && <Check className="h-4 w-4 shrink-0 text-[#C81D1A]" />}
                            </button>
                          ))}
                          {audioTracks.length === 1 && (
                            <p className="border-t border-[#2a1111] px-3.5 pt-2 pb-1 text-[10px] leading-snug text-[#9ca3af]">
                              Only one audio track was exposed by this file or browser.
                            </p>
                          )}
                        </>
                      ) : (
                        <div className="px-3.5 py-3">
                          <p className="font-semibold text-[#C81D1A]">
                            Default Dual Audio Track Active
                          </p>
                          <p className="mt-1 text-[10px] leading-relaxed text-[#9ca3af]">
                            Your current browser restricts embedded MP4 audio-track switching. Safari / iOS or browsers with native audio-track support show Hindi &amp; English options automatically.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {settingsView === 'subtitles' && (
                    <div className="py-1.5">
                      <button
                        type="button"
                        onClick={() => setSettingsView('root')}
                        className="flex min-h-[38px] w-full items-center gap-1.5 border-b border-[#2a1111] px-3 text-left font-bold text-white/90 transition-colors hover:bg-white/5"
                      >
                        <ChevronLeft className="h-4 w-4 text-[#C81D1A]" />
                        <span>Subtitles / CC</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectSubtitle(null)}
                        className={`flex min-h-[40px] w-full items-center justify-between px-3.5 text-left font-semibold transition-colors ${
                          activeSubtitleIndex === null
                            ? 'bg-[#C81D1A]/12 text-[#C81D1A]'
                            : 'text-white/90 hover:bg-white/5'
                        }`}
                      >
                        <span>Off</span>
                        {activeSubtitleIndex === null && (
                          <Check className="h-4 w-4 shrink-0 text-[#C81D1A]" />
                        )}
                      </button>

                      {subtitleTracks.length > 0 ? (
                        subtitleTracks.map((sub) => {
                          const active = activeSubtitleIndex === sub.index;
                          return (
                            <button
                              key={`sub_${sub.index}`}
                              type="button"
                              onClick={() => handleSelectSubtitle(sub.index)}
                              className={`flex min-h-[40px] w-full items-center justify-between gap-2 px-3.5 text-left font-semibold transition-colors ${
                                active
                                  ? 'bg-[#C81D1A]/12 text-[#C81D1A]'
                                  : 'text-white/90 hover:bg-white/5'
                              }`}
                            >
                              <span className="truncate">{sub.label}</span>
                              {active && <Check className="h-4 w-4 shrink-0 text-[#C81D1A]" />}
                            </button>
                          );
                        })
                      ) : (
                        <p className="border-t border-[#2a1111] px-3.5 pt-2.5 pb-1.5 text-[10px] leading-relaxed text-[#9ca3af]">
                          No embedded subtitle or caption tracks were detected in this video stream.
                        </p>
                      )}
                    </div>
                  )}

                  {settingsView === 'quality' && (
                    <div className="py-1.5">
                      <button
                        type="button"
                        onClick={() => setSettingsView('root')}
                        className="flex min-h-[38px] w-full items-center gap-1.5 border-b border-[#2a1111] px-3 text-left font-bold text-white/90 transition-colors hover:bg-white/5"
                      >
                        <ChevronLeft className="h-4 w-4 text-[#C81D1A]" />
                        <span>Quality / Stream Mode</span>
                      </button>
                      {STREAM_MODE_OPTIONS.map((opt) => {
                        const active = streamMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleStreamModeChange(opt.id)}
                            className={`flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left transition-colors ${
                              active ? 'bg-[#C81D1A]/12 text-[#C81D1A]' : 'hover:bg-white/5'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="truncate font-semibold">{opt.label}</p>
                              <p className="truncate text-[10px] text-[#9ca3af]">{opt.note}</p>
                            </div>
                            {active && <Check className="h-4 w-4 shrink-0 text-[#C81D1A]" />}
                          </button>
                        );
                      })}
                      <p className="border-t border-[#2a1111] px-3.5 pt-2 pb-1 text-[10px] leading-snug text-[#9ca3af]">
                        Tunes buffering &amp; preload live for direct Full HD MP4 streams without interrupting playback.
                      </p>
                    </div>
                  )}

                  {settingsView === 'speed' && (
                    <div className="py-1.5">
                      <button
                        type="button"
                        onClick={() => setSettingsView('root')}
                        className="flex min-h-[38px] w-full items-center gap-1.5 border-b border-[#2a1111] px-3 text-left font-bold text-white/90 transition-colors hover:bg-white/5"
                      >
                        <ChevronLeft className="h-4 w-4 text-[#C81D1A]" />
                        <span>Playback Speed</span>
                      </button>
                      {SPEED_OPTIONS.map((rate) => {
                        const active = playbackRate === rate;
                        return (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => handleRateChange(rate)}
                            className={`flex min-h-[40px] w-full items-center justify-between px-3.5 text-left font-semibold tabular-nums transition-colors ${
                              active
                                ? 'bg-[#C81D1A]/12 text-[#C81D1A]'
                                : 'text-white/90 hover:bg-white/5'
                            }`}
                          >
                            <span>{rate === 1 ? 'Normal (1x)' : `${rate}x`}</span>
                            {active && <Check className="h-4 w-4 text-[#C81D1A]" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10 hover:text-[#C81D1A] sm:min-h-[42px] sm:min-w-[42px]"
              >
                {isFullscreen ? (
                  <Minimize className="h-4.5 w-4.5" />
                ) : (
                  <Maximize className="h-4.5 w-4.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
