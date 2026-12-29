import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  AudioLines,
  Heart,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MusicFolder, MusicTrack, RepeatMode } from '../lib/types';
import { formatDuration } from '../lib/covers';
import { CoverArt } from './CoverArt';
import {
  DEFAULT_EQ,
  EQ_BANDS,
  EQ_PRESETS,
  SoundMixerModal,
  type EqBands,
  type EqSettings,
} from './SoundMixerModal';

const EQ_STORAGE_KEY = 'mscplay_eq_v2';
const VOLUME_STORAGE_KEY = 'mscplay_volume_v2';
const CROSSFADE_STORAGE_KEY = 'mscplay_crossfade_v1';
const FADE_IN_STORAGE_KEY = 'mscplay_fadein_v1';
const CROSSFADE_STEPS = [0, 2, 4, 6, 8] as const;
const FADE_IN_STEPS = [0, 1, 2, 4, 6] as const;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function loadEqSettings(): EqSettings {
  try {
    const raw = localStorage.getItem(EQ_STORAGE_KEY);
    if (!raw) return DEFAULT_EQ;
    const parsed = JSON.parse(raw) as Partial<EqSettings>;
    const rawBands = Array.isArray(parsed.bands) ? parsed.bands : [];
    const bands = Array.from({ length: EQ_BANDS.length }, (_, i) => {
      const v = rawBands[i];
      return typeof v === 'number' && Number.isFinite(v) ? clamp(v, -12, 12) : 0;
    }) as EqBands;
    return {
      bands,
      preamp: typeof parsed.preamp === 'number' && Number.isFinite(parsed.preamp) ? clamp(parsed.preamp, -6, 6) : 0,
      bassBoost: typeof parsed.bassBoost === 'number' && Number.isFinite(parsed.bassBoost) ? clamp(parsed.bassBoost, 0, 9) : 0,
      balance: typeof parsed.balance === 'number' && Number.isFinite(parsed.balance) ? clamp(parsed.balance, -1, 1) : 0,
      compressor: typeof parsed.compressor === 'boolean' ? parsed.compressor : false,
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      preset: typeof parsed.preset === 'string' ? parsed.preset : 'custom',
    };
  } catch {
    return DEFAULT_EQ;
  }
}

function loadCrossfadeSec(): number {
  try {
    const raw = localStorage.getItem(CROSSFADE_STORAGE_KEY);
    if (raw === null || raw.trim() === '') return 4;
    const parsed = Number(raw);
    if (CROSSFADE_STEPS.includes(parsed as (typeof CROSSFADE_STEPS)[number])) return parsed;
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 12 ? parsed : 4;
  } catch {
    return 4;
  }
}

function loadFadeInSec(): number {
  try {
    const raw = localStorage.getItem(FADE_IN_STORAGE_KEY);
    if (raw === null || raw.trim() === '') return 2;
    const parsed = Number(raw);
    if (FADE_IN_STEPS.includes(parsed as (typeof FADE_IN_STEPS)[number])) return parsed;
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 10 ? parsed : 2;
  } catch {
    return 2;
  }
}

interface PlayerBarProps {
  currentTrack: MusicTrack | null;
  currentFolder: MusicFolder | undefined;
  streamUrl: string | null;
  loadingStream: boolean;
  streamError: string | null;
  isPlaying: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  liked: boolean;
  queueOpen: boolean;
  onSetPlaying: (playing: boolean) => void;
  onNext: (options?: { autoCrossfade?: boolean }) => void;
  onPrev: () => void;
  onPrefetchNext?: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: () => void;
  onToggleQueue: () => void;
  onStreamError: (message: string) => boolean | void;
}

export function PlayerBar({
  currentTrack,
  currentFolder,
  streamUrl,
  loadingStream,
  streamError,
  isPlaying,
  shuffle,
  repeat,
  liked,
  queueOpen,
  onSetPlaying,
  onNext,
  onPrev,
  onPrefetchNext,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onToggleQueue,
  onStreamError,
}: PlayerBarProps) {
  // Dual audio decks for seamless equal-power crossfade transitions (native HTMLAudio compatible)
  const deckARef = useRef<HTMLAudioElement | null>(null);
  const deckBRef = useRef<HTMLAudioElement | null>(null);
  const activeDeckIdxRef = useRef<0 | 1>(0);
  const lastLoadedUrlRef = useRef<string | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const autoCrossfadeFiredRef = useRef<string | null>(null);
  const prefetchFiredRef = useRef<string | null>(null);
  const isPlayingRef = useRef<boolean>(isPlaying);
  isPlayingRef.current = isPlaying;

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState(0);
  const [fadeStatus, setFadeStatus] = useState<'crossfade' | 'fadein' | null>(null);
  const [crossfadeSec, setCrossfadeSec] = useState<number>(() => loadCrossfadeSec());
  const crossfadeSecRef = useRef(crossfadeSec);
  crossfadeSecRef.current = crossfadeSec;
  const [fadeInSec, setFadeInSec] = useState<number>(() => loadFadeInSec());
  const fadeInSecRef = useRef(fadeInSec);
  fadeInSecRef.current = fadeInSec;
  const streamEffectHandledPlayRef = useRef<string | null>(null);

  const [volume, setVolume] = useState(() => {
    try {
      const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
      if (raw === null || raw.trim() === '') return 0.9;
      const saved = Number(raw);
      return Number.isFinite(saved) && saved >= 0 && saved <= 1 ? saved : 0.9;
    } catch {
      return 0.9;
    }
  });
  const [muted, setMuted] = useState(false);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const [mixerOpen, setMixerOpen] = useState(false);
  const [eq, setEq] = useState<EqSettings>(() => loadEqSettings());
  const eqRef = useRef<EqSettings>(eq);
  eqRef.current = eq;
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);

  // Web Audio API graph refs (shared across both decks when running)
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceARef = useRef<MediaElementAudioSourceNode | null>(null);
  const sourceBRef = useRef<MediaElementAudioSourceNode | null>(null);
  const deckAGainRef = useRef<GainNode | null>(null);
  const deckBGainRef = useRef<GainNode | null>(null);
  const preampGainRef = useRef<GainNode | null>(null);
  const bassBoostFilterRef = useRef<BiquadFilterNode | null>(null);
  const bandFiltersRef = useRef<BiquadFilterNode[]>([]);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const pannerRef = useRef<StereoPannerNode | null>(null);

  const getDeck = (idx: 0 | 1): HTMLAudioElement | null =>
    idx === 0 ? deckARef.current : deckBRef.current;

  const getActiveAudio = (): HTMLAudioElement | null => getDeck(activeDeckIdxRef.current);

  const setDeckLevel = useCallback((idx: 0 | 1, level: number) => {
    const audio = idx === 0 ? deckARef.current : deckBRef.current;
    const gainNode = idx === 0 ? deckAGainRef.current : deckBGainRef.current;
    const ctx = audioCtxRef.current;
    const clamped = clamp(level, 0, 1);

    if (gainNode && ctx && ctx.state === 'running') {
      // Control gain exclusively through Web Audio when active (avoids double attenuation
      // on Android/Desktop and enables true volume fades on iOS Safari where audio.volume is read-only).
      if (audio) {
        audio.muted = mutedRef.current;
        audio.volume = 1;
      }
      gainNode.gain.setTargetAtTime(mutedRef.current ? 0 : clamped, ctx.currentTime, 0.025);
    } else if (audio) {
      audio.muted = mutedRef.current;
      audio.volume = mutedRef.current ? 0 : clamped;
    }
  }, []);

  const stopFadeLoop = useCallback(() => {
    if (fadeTimerRef.current !== null) {
      window.clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    setFadeStatus(null);
  }, []);

  // Perceptual curve: starts unmistakably low (~4%), holds soft, then swells up to 100%
  const perceptualFadeIn = (progress: number): number => {
    if (progress <= 0) return 0.04;
    if (progress >= 1) return 1;
    return 0.04 + 0.96 * Math.pow(progress, 2.3);
  };

  const startFadeIn = useCallback(
    (deckIdx: 0 | 1, audio: HTMLAudioElement, durationSec: number) => {
      stopFadeLoop();
      const targetVol = mutedRef.current ? 0 : volumeRef.current;
      if (durationSec <= 0 || targetVol <= 0) {
        setDeckLevel(deckIdx, targetVol);
        return;
      }

      const fadeDurationMs = Math.max(400, durationSec * 1000);
      setDeckLevel(deckIdx, targetVol * 0.04);
      setFadeStatus('fadein');
      const startedAt = performance.now();

      fadeTimerRef.current = window.setInterval(() => {
        if (audio.paused || !isPlayingRef.current) {
          stopFadeLoop();
          return;
        }
        const progress = Math.min(1, (performance.now() - startedAt) / fadeDurationMs);
        const curTarget = mutedRef.current ? 0 : volumeRef.current;
        const level = curTarget * perceptualFadeIn(progress);
        setDeckLevel(deckIdx, level);

        if (progress >= 1) {
          stopFadeLoop();
          setDeckLevel(deckIdx, curTarget);
        }
      }, 40);
    },
    [setDeckLevel, stopFadeLoop]
  );

  const applyEqToGraph = useCallback((nextEq: EqSettings) => {
    const ctx = audioCtxRef.current;
    const preamp = preampGainRef.current;
    const bassBoost = bassBoostFilterRef.current;
    const filters = bandFiltersRef.current;
    const comp = compressorRef.current;
    const panner = pannerRef.current;
    if (!ctx || !preamp || !bassBoost || filters.length === 0) return;

    const t = ctx.currentTime;
    if (nextEq.enabled) {
      preamp.gain.setTargetAtTime(Math.pow(10, nextEq.preamp / 20), t, 0.02);
      bassBoost.gain.setTargetAtTime(nextEq.bassBoost, t, 0.02);
      filters.forEach((filter, idx) => {
        filter.gain.setTargetAtTime(nextEq.bands[idx] ?? 0, t, 0.02);
      });
      if (comp) {
        if (nextEq.compressor) {
          comp.threshold.setTargetAtTime(-20, t, 0.02);
          comp.knee.setTargetAtTime(24, t, 0.02);
          comp.ratio.setTargetAtTime(4, t, 0.02);
          comp.attack.setTargetAtTime(0.008, t, 0.02);
          comp.release.setTargetAtTime(0.18, t, 0.02);
        } else {
          comp.threshold.setTargetAtTime(0, t, 0.02);
          comp.ratio.setTargetAtTime(1, t, 0.02);
        }
      }
    } else {
      preamp.gain.setTargetAtTime(1, t, 0.02);
      bassBoost.gain.setTargetAtTime(0, t, 0.02);
      filters.forEach((filter) => {
        filter.gain.setTargetAtTime(0, t, 0.02);
      });
      if (comp) {
        comp.threshold.setTargetAtTime(0, t, 0.02);
        comp.ratio.setTargetAtTime(1, t, 0.02);
      }
    }

    if (panner) {
      panner.pan.setTargetAtTime(nextEq.balance, t, 0.02);
    }
  }, []);

  const isEqCustomized =
    eq.enabled &&
    (eq.bands.some((v) => v !== 0) ||
      eq.preamp !== 0 ||
      eq.bassBoost !== 0 ||
      eq.compressor ||
      eq.balance !== 0);

  const connectMediaSources = useCallback(
    (ctx: AudioContext) => {
      if (audioCtxRef.current !== ctx) return;
      const deckA = deckARef.current;
      const deckB = deckBRef.current;
      if (!deckA && !deckB) return;

      try {
        if (!preampGainRef.current) {
          const preamp = ctx.createGain();
          preamp.gain.value = 1;

          const bassBoost = ctx.createBiquadFilter();
          bassBoost.type = 'lowshelf';
          bassBoost.frequency.value = 75;
          bassBoost.gain.value = 0;

          const filters = EQ_BANDS.map((band) => {
            const f = ctx.createBiquadFilter();
            f.type = band.type;
            f.frequency.value = band.freq;
            if (band.type === 'peaking') f.Q.value = 1.4;
            f.gain.value = 0;
            return f;
          });

          const comp = ctx.createDynamicsCompressor();
          comp.threshold.value = 0;
          comp.ratio.value = 1;

          const panner =
            typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

          const analyser = ctx.createAnalyser();
          analyser.fftSize = 128;
          analyser.smoothingTimeConstant = 0.78;

          let node: AudioNode = preamp;
          node.connect(bassBoost);
          node = bassBoost;
          for (const f of filters) {
            node.connect(f);
            node = f;
          }
          node.connect(comp);
          node = comp;
          if (panner) {
            node.connect(panner);
            node = panner;
          }
          node.connect(analyser);
          analyser.connect(ctx.destination);

          preampGainRef.current = preamp;
          bassBoostFilterRef.current = bassBoost;
          bandFiltersRef.current = filters;
          compressorRef.current = comp;
          pannerRef.current = panner;
          setAnalyserNode(analyser);
        }

        if (deckA && !sourceARef.current && preampGainRef.current) {
          const srcA = ctx.createMediaElementSource(deckA);
          const gainA = ctx.createGain();
          gainA.gain.value = activeDeckIdxRef.current === 0 ? (mutedRef.current ? 0 : volumeRef.current) : 0;
          srcA.connect(gainA);
          gainA.connect(preampGainRef.current);
          sourceARef.current = srcA;
          deckAGainRef.current = gainA;
          deckA.volume = 1;
        }
        if (deckB && !sourceBRef.current && preampGainRef.current) {
          const srcB = ctx.createMediaElementSource(deckB);
          const gainB = ctx.createGain();
          gainB.gain.value = activeDeckIdxRef.current === 1 ? (mutedRef.current ? 0 : volumeRef.current) : 0;
          srcB.connect(gainB);
          gainB.connect(preampGainRef.current);
          sourceBRef.current = srcB;
          deckBGainRef.current = gainB;
          deckB.volume = 1;
        }

        applyEqToGraph(eqRef.current);
      } catch {
        // Keep native HTMLAudioElement playback working if Web Audio fails
      }
    },
    [applyEqToGraph]
  );

  const ensureAudioGraph = useCallback(
    (force = false) => {
      // Only attach Web Audio source when playing a local blob URL (or already attached),
      // preventing CORS from silencing remote cloud audio streams without CORS headers.
      const isLocalBlob = Boolean(streamUrl && streamUrl.startsWith('blob:'));
      const alreadyAttached = Boolean(sourceARef.current || sourceBRef.current);
      if (!alreadyAttached && !isLocalBlob) {
        return;
      }
      // Keep native <audio> playback untouched in WebViews (e.g. AppsGeyser) until the user
      // actually opens the mixer or has a customized EQ enabled.
      if (!alreadyAttached && !force && !mixerOpen && !isEqCustomized) {
        return;
      }

      try {
        let ctx = audioCtxRef.current;
        if (!ctx) {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (!AudioCtx) return;
          ctx = new AudioCtx();
          audioCtxRef.current = ctx;
        }

        // Only capture <audio> with createMediaElementSource once the AudioContext is actually
        // running; attaching it while suspended mutes playback completely on mobile WebViews.
        if (ctx.state === 'running') {
          connectMediaSources(ctx);
        } else if (ctx.state === 'suspended') {
          void ctx
            .resume()
            .then(() => {
              if (ctx && ctx.state === 'running') {
                connectMediaSources(ctx);
              }
            })
            .catch(() => {
              // Keep native audio playing if resume is blocked
            });
        }
      } catch {
        // Fallback: continue native HTMLAudioElement playback without EQ
      }
    },
    [connectMediaSources, isEqCustomized, mixerOpen, streamUrl]
  );

  // Persist & apply EQ changes
  useEffect(() => {
    try {
      localStorage.setItem(EQ_STORAGE_KEY, JSON.stringify(eq));
    } catch {
      // ignore storage errors
    }
    applyEqToGraph(eq);
  }, [eq, applyEqToGraph]);

  // Cleanup audio context & timer loop on unmount
  useEffect(() => {
    return () => {
      stopFadeLoop();
      sourceARef.current = null;
      sourceBRef.current = null;
      deckAGainRef.current = null;
      deckBGainRef.current = null;
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [stopFadeLoop]);

  // Sync volume & mute directly to the active deck (if not mid-crossfade/fade-in)
  useEffect(() => {
    const activeIdx = activeDeckIdxRef.current;
    const otherIdx: 0 | 1 = activeIdx === 0 ? 1 : 0;
    if (fadeTimerRef.current === null) {
      setDeckLevel(activeIdx, muted ? 0 : volume);
      setDeckLevel(otherIdx, 0);
    } else {
      const active = getDeck(activeIdx);
      const other = getDeck(otherIdx);
      if (active) active.muted = muted;
      if (other) other.muted = muted;
    }
  }, [volume, muted, setDeckLevel]);

  // Load new stream URL with smooth equal-power crossfade transition when enabled
  useEffect(() => {
    const prevIdx = activeDeckIdxRef.current;
    const prevAudio = getDeck(prevIdx);
    const nextIdx: 0 | 1 = prevIdx === 0 ? 1 : 0;
    const nextAudio = getDeck(nextIdx);

    if (!streamUrl) {
      stopFadeLoop();
      lastLoadedUrlRef.current = null;
      autoCrossfadeFiredRef.current = null;
      prefetchFiredRef.current = null;
      [deckARef.current, deckBRef.current].forEach((el) => {
        if (!el) return;
        el.pause();
        el.removeAttribute('src');
        el.load();
      });
      setCurrentTime(0);
      setDuration(currentTrack?.duration || 0);
      return;
    }

    if (lastLoadedUrlRef.current === streamUrl) return;

    const shouldCrossfade =
      Boolean(lastLoadedUrlRef.current) &&
      crossfadeSecRef.current > 0 &&
      isPlayingRef.current &&
      Boolean(prevAudio && !prevAudio.paused && prevAudio.src && nextAudio);

    lastLoadedUrlRef.current = streamUrl;
    autoCrossfadeFiredRef.current = null;
    prefetchFiredRef.current = null;
    setCurrentTime(0);
    if (currentTrack?.duration) setDuration(currentTrack.duration);

    if (shouldCrossfade && prevAudio && nextAudio) {
      stopFadeLoop();
      const targetVol = mutedRef.current ? 0 : volumeRef.current;
      const fadeDurationMs =
        Math.max(crossfadeSecRef.current, fadeInSecRef.current, 1) * 1000;

      activeDeckIdxRef.current = nextIdx;
      nextAudio.src = streamUrl;
      nextAudio.currentTime = 0;
      // Start incoming track unmistakably low (~4% volume) before swelling upward
      setDeckLevel(nextIdx, targetVol * 0.04);
      ensureAudioGraph();

      setFadeStatus('crossfade');
      streamEffectHandledPlayRef.current = streamUrl;
      void nextAudio
        .play()
        .then(() => {
          const startedAt = performance.now();
          fadeTimerRef.current = window.setInterval(() => {
            const progress = Math.min(1, (performance.now() - startedAt) / fadeDurationMs);
            const curTarget = mutedRef.current ? 0 : volumeRef.current;
            // Incoming track enters low and builds up gradually (perceptual exponent);
            // outgoing track stays warm briefly then gently ducks away.
            const inGain = perceptualFadeIn(progress);
            const outGain = Math.pow(1 - progress, 1.5);

            setDeckLevel(nextIdx, curTarget * inGain);
            setDeckLevel(prevIdx, curTarget * outGain);

            if (progress >= 1) {
              stopFadeLoop();
              prevAudio.pause();
              prevAudio.removeAttribute('src');
              prevAudio.load();
              setDeckLevel(prevIdx, 0);
              setDeckLevel(nextIdx, curTarget);
            }
          }, 40);
        })
        .catch(() => {
          stopFadeLoop();
          setDeckLevel(nextIdx, targetVol);
          prevAudio.pause();
          onSetPlaying(false);
        });
      return;
    }

    // Immediate switch (first track or crossfade disabled) with low-to-high fade-in
    stopFadeLoop();
    const targetIdx: 0 | 1 = prevAudio ? prevIdx : nextIdx;
    const targetDeck = getDeck(targetIdx);
    if (!targetDeck) return;
    if (nextAudio && nextAudio !== targetDeck) {
      nextAudio.pause();
      setDeckLevel(nextIdx, 0);
    }
    targetDeck.src = streamUrl;
    targetDeck.currentTime = 0;
    const useFadeIn = fadeInSecRef.current > 0 && isPlayingRef.current;
    const initialTarget = mutedRef.current ? 0 : volumeRef.current;
    setDeckLevel(targetIdx, useFadeIn ? initialTarget * 0.04 : initialTarget);

    if (isPlayingRef.current) {
      streamEffectHandledPlayRef.current = streamUrl;
      ensureAudioGraph();
      void targetDeck
        .play()
        .then(() => {
          if (useFadeIn) {
            startFadeIn(targetIdx, targetDeck, fadeInSecRef.current);
          }
        })
        .catch(() => {
          stopFadeLoop();
          onSetPlaying(false);
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamUrl]);

  // Play/Pause sync (with low-to-high fade-in on resume)
  useEffect(() => {
    const activeIdx = activeDeckIdxRef.current;
    const active = getDeck(activeIdx);
    const other = getDeck(activeIdx === 0 ? 1 : 0);
    if (!active || !streamUrl) return;
    if (isPlaying) {
      if (streamEffectHandledPlayRef.current === streamUrl) {
        streamEffectHandledPlayRef.current = null;
        return;
      }
      ensureAudioGraph();
      const useFadeIn = fadeInSecRef.current > 0 && active.paused;
      const curTarget = mutedRef.current ? 0 : volumeRef.current;
      if (useFadeIn) {
        setDeckLevel(activeIdx, curTarget * 0.04);
      }
      void active
        .play()
        .then(() => {
          if (useFadeIn) {
            startFadeIn(activeIdx, active, fadeInSecRef.current);
          }
        })
        .catch(() => {
          stopFadeLoop();
          onSetPlaying(false);
        });
    } else {
      streamEffectHandledPlayRef.current = null;
      stopFadeLoop();
      active.pause();
      if (other) other.pause();
      setDeckLevel(activeIdx, mutedRef.current ? 0 : volumeRef.current);
    }
  }, [isPlaying, streamUrl, onSetPlaying, ensureAudioGraph, stopFadeLoop, startFadeIn, setDeckLevel]);

  // MediaSession metadata for OS controls
  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentTrack) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album || currentFolder?.name || 'Mscplay',
      });
      navigator.mediaSession.setActionHandler('play', () => onSetPlaying(true));
      navigator.mediaSession.setActionHandler('pause', () => onSetPlaying(false));
      navigator.mediaSession.setActionHandler('previoustrack', onPrev);
      navigator.mediaSession.setActionHandler('nexttrack', () => onNext());
    } catch {
      // Ignore unsupported media session actions
    }
  }, [currentTrack, currentFolder, onSetPlaying, onPrev, onNext]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (!currentTrack) return;
      const active = getActiveAudio();
      if (e.code === 'Space') {
        e.preventDefault();
        onSetPlaying(!isPlaying);
      } else if (e.key === 'm' || e.key === 'M') {
        setMuted((prev) => !prev);
      } else if (e.code === 'ArrowRight' && e.shiftKey && active) {
        active.currentTime = Math.min(duration, active.currentTime + 10);
      } else if (e.code === 'ArrowLeft' && e.shiftKey && active) {
        active.currentTime = Math.max(0, active.currentTime - 10);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [currentTrack, isPlaying, duration, onSetPlaying]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const volPct = muted ? 0 : volume * 100;

  const openMixer = () => {
    ensureAudioGraph(true);
    setMixerOpen(true);
  };

  const handleFooterClick = (e: MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, a, label, [data-no-mixer]')) return;
    openMixer();
  };

  const handleSeek = (next: number) => {
    setCurrentTime(next);
    const active = getActiveAudio();
    if (active) active.currentTime = next;
  };

  const handleVolumeChange = (v: number) => {
    const next = clamp(v, 0, 1);
    setVolume(next);
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
    if (next > 0 && muted) setMuted(false);
  };

  const handleCrossfadeChange = (sec: number) => {
    const next = clamp(sec, 0, 12);
    setCrossfadeSec(next);
    try {
      localStorage.setItem(CROSSFADE_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleFadeInChange = (sec: number) => {
    const next = clamp(sec, 0, 10);
    setFadeInSec(next);
    try {
      localStorage.setItem(FADE_IN_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleCycleCrossfade = () => {
    const idx = CROSSFADE_STEPS.indexOf(crossfadeSec as (typeof CROSSFADE_STEPS)[number]);
    const next = CROSSFADE_STEPS[(idx + 1) % CROSSFADE_STEPS.length];
    handleCrossfadeChange(next);
  };

  const handleUpdateEq = (partial: Partial<EqSettings>) => {
    ensureAudioGraph(true);
    setEq((prev) => ({
      ...prev,
      ...partial,
      bands: partial.bands
        ? (partial.bands.map((v) => clamp(v, -12, 12)) as EqBands)
        : prev.bands,
      preamp: partial.preamp !== undefined ? clamp(partial.preamp, -6, 6) : prev.preamp,
      bassBoost: partial.bassBoost !== undefined ? clamp(partial.bassBoost, 0, 9) : prev.bassBoost,
      balance: partial.balance !== undefined ? clamp(partial.balance, -1, 1) : prev.balance,
    }));
  };

  const handleUpdateBand = (index: number, value: number) => {
    ensureAudioGraph(true);
    setEq((prev) => {
      const nextBands = [...prev.bands] as EqBands;
      nextBands[index] = clamp(value, -12, 12);
      return { ...prev, bands: nextBands, preset: 'custom' };
    });
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = EQ_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    ensureAudioGraph(true);
    setEq((prev) => ({
      bands: [...preset.bands] as EqBands,
      preamp: preset.preamp,
      bassBoost: preset.bassBoost ?? 0,
      balance: prev.balance,
      compressor: preset.compressor ?? false,
      enabled: true,
      preset: preset.id,
    }));
  };

  const handleResetEq = () => {
    ensureAudioGraph();
    setEq(DEFAULT_EQ);
  };

  const handleDeckTimeUpdate = (deckIdx: 0 | 1, el: HTMLAudioElement) => {
    if (deckIdx !== activeDeckIdxRef.current) return;
    const t = el.currentTime;
    const d = el.duration;
    if (!isScrubbing) {
      setCurrentTime(t);
    }
    if (Number.isFinite(d) && d > 0) {
      setDuration(d);
      const remaining = d - t;
      const urlKey = el.src;

      // Prefetch upcoming track shortly before end so crossfade starts instantaneously
      if (
        onPrefetchNext &&
        repeat !== 'one' &&
        remaining <= crossfadeSecRef.current + 12 &&
        remaining > 1 &&
        prefetchFiredRef.current !== urlKey
      ) {
        prefetchFiredRef.current = urlKey;
        onPrefetchNext();
      }

      // Auto-trigger crossfade before the outgoing track ends
      if (
        crossfadeSecRef.current > 0 &&
        repeat !== 'one' &&
        d > crossfadeSecRef.current + 4 &&
        remaining <= crossfadeSecRef.current &&
        remaining > 0.2 &&
        fadeTimerRef.current === null &&
        autoCrossfadeFiredRef.current !== urlKey
      ) {
        autoCrossfadeFiredRef.current = urlKey;
        onNext({ autoCrossfade: true });
      }
    }
  };

  const handleDeckLoadedMetadata = (deckIdx: 0 | 1, el: HTMLAudioElement) => {
    if (deckIdx !== activeDeckIdxRef.current) return;
    const d = el.duration;
    if (Number.isFinite(d) && d > 0) setDuration(d);
  };

  const handleDeckEnded = (deckIdx: 0 | 1, el: HTMLAudioElement) => {
    if (deckIdx !== activeDeckIdxRef.current) return;
    if (repeat === 'one') {
      el.currentTime = 0;
      void el.play().catch(() => {});
    } else if (autoCrossfadeFiredRef.current !== el.src) {
      onNext();
    }
  };

  const handleDeckError = (deckIdx: 0 | 1) => {
    if (deckIdx !== activeDeckIdxRef.current) return;
    if (streamUrl) {
      const retrying = onStreamError('Não foi possível reproduzir este arquivo de áudio.');
      if (!retrying) {
        onSetPlaying(false);
      }
    }
  };

  const handleSeekHover = (e: MouseEvent<HTMLDivElement>) => {
    if (!duration || duration <= 0) {
      setHoverTime(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    setHoverPct(pct * 100);
    setHoverTime(pct * duration);
  };

  return (
    <>
    <footer
      onClick={handleFooterClick}
      title="Clique para abrir a mesa de som e equalizador"
      className="relative shrink-0 bg-[#060608]/98 backdrop-blur-md hover:bg-[#0B0B0F] border-t border-white/10 z-30 transition-colors cursor-pointer"
    >
      {/* Dual HTML5 Audio Decks (true overlapping equal-power crossfade) */}
      <audio
        ref={deckARef}
        preload="auto"
        onTimeUpdate={(e) => handleDeckTimeUpdate(0, e.currentTarget)}
        onLoadedMetadata={(e) => handleDeckLoadedMetadata(0, e.currentTarget)}
        onEnded={(e) => handleDeckEnded(0, e.currentTarget)}
        onError={() => handleDeckError(0)}
      />
      <audio
        ref={deckBRef}
        preload="auto"
        onTimeUpdate={(e) => handleDeckTimeUpdate(1, e.currentTarget)}
        onLoadedMetadata={(e) => handleDeckLoadedMetadata(1, e.currentTarget)}
        onEnded={(e) => handleDeckEnded(1, e.currentTarget)}
        onError={() => handleDeckError(1)}
      />

      {/* Mobile full-width tactile progress/seek bar across top edge of the player */}
      <div
        data-no-mixer
        className="sm:hidden relative -mt-2 h-4 flex items-center px-0 msc-range-group"
      >
        <div className="w-full h-[3px] bg-white/12 overflow-hidden">
          <div
            className="h-full transition-[width] duration-100"
            style={{
              width: `${progressPct}%`,
              background: 'linear-gradient(90deg, #E50914 0%, #FF4D58 100%)',
            }}
          />
        </div>
        <input
          type="range"
          min={0}
          max={duration || 100}
          step={0.25}
          value={Math.min(currentTime, duration || 100)}
          disabled={!currentTrack || duration <= 0}
          aria-label="Posição da música"
          onPointerDown={() => setIsScrubbing(true)}
          onPointerUp={() => setIsScrubbing(false)}
          onPointerCancel={() => setIsScrubbing(false)}
          onChange={(e) => handleSeek(Number(e.target.value))}
          className="msc-range msc-range-visible absolute inset-0 w-full h-full m-0"
        />
      </div>

      <div className="px-3 sm:px-5 pb-2.5 pt-1 sm:py-0 sm:h-[92px] flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Active track */}
        <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1 sm:flex-none sm:w-[30%] sm:max-w-[340px]">
          {currentTrack ? (
            <>
              <div className="relative shrink-0">
                <CoverArt
                  coverUrl={currentTrack.coverDataUrl || currentTrack.coverUrl}
                  fallbackCoverUrl={currentFolder?.coverDataUrl || currentFolder?.coverUrl}
                  coverId={currentTrack.hasCover ? currentTrack.id : undefined}
                  fallbackCoverId={
                    currentFolder?.hasCover
                      ? `folder:${currentFolder.id}`
                      : currentFolder?.coverTrackId
                  }
                  coverKey={currentFolder?.coverKey}
                  alt={currentTrack.title}
                  className="w-11 h-11 sm:w-14 sm:h-14 rounded-md shadow-lg"
                />
                {fadeStatus !== null && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-md ring-2 ring-[#E50914]/75 animate-pulse pointer-events-none"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-white truncate leading-tight">
                  {currentTrack.title}
                </div>
                <div className="text-xs text-[#A1A1AA] truncate flex items-center gap-1.5 mt-0.5">
                  {streamError ? (
                    <span className="text-red-400 truncate">{streamError}</span>
                  ) : fadeStatus === 'crossfade' ? (
                    <span className="text-[#FF4D58] font-medium inline-flex items-center gap-1">
                      <AudioLines className="w-3 h-3 animate-pulse shrink-0" />
                      Transição suave...
                    </span>
                  ) : fadeStatus === 'fadein' ? (
                    <span className="text-[#FF4D58] font-medium inline-flex items-center gap-1">
                      <AudioLines className="w-3 h-3 animate-pulse shrink-0" />
                      Fade-in...
                    </span>
                  ) : (
                    <span className="truncate">{currentTrack.artist}</span>
                  )}
                </div>
                {/* Mobile live timestamps under track info */}
                <div className="sm:hidden mt-0.5 font-mono text-[10px] tabular-nums text-[#71717A] flex items-center gap-1">
                  <span className="text-[#D4D4D8]">{formatDuration(currentTime)}</span>
                  <span>/</span>
                  <span>{formatDuration(duration)}</span>
                  {crossfadeSec > 0 && (
                    <span className="ml-1.5 text-[#FF4D58]/80">· {crossfadeSec}s</span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleLike}
                aria-label={liked ? 'Remover das curtidas' : 'Curtir música'}
                className={`hidden sm:flex p-2 rounded-full transition-colors cursor-pointer ${
                  liked ? 'text-[#E50914]' : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                <Heart className={`w-4 h-4 ${liked ? 'fill-[#E50914]' : ''}`} />
              </button>
            </>
          ) : (
            <div className="text-xs text-[#71717A] truncate">Escolha uma música</div>
          )}
        </div>

        {/* Center: Playback controls + Upgraded Desktop Seek Bar */}
        <div className="flex flex-col items-center justify-center shrink-0 sm:flex-1 sm:max-w-[620px] min-w-0">
          <div className="flex items-center gap-1 sm:gap-5">
            <button
              type="button"
              onClick={onToggleShuffle}
              disabled={!currentTrack}
              aria-label="Ordem aleatória"
              className={`hidden sm:flex p-1.5 rounded-full transition-colors cursor-pointer disabled:opacity-35 ${
                shuffle ? 'text-[#E50914]' : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              <Shuffle className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onPrev}
              disabled={!currentTrack}
              aria-label="Música anterior"
              className="p-2 sm:p-1.5 rounded-full text-[#D4D4D8] hover:text-white transition-colors cursor-pointer disabled:opacity-35"
            >
              <SkipBack className="w-5 h-5 fill-current" />
            </button>

            <button
              type="button"
              onClick={() => onSetPlaying(!isPlaying)}
              disabled={!currentTrack || loadingStream}
              aria-label={isPlaying ? 'Pausar' : 'Tocar'}
              className="w-11 h-11 sm:w-10 sm:h-10 rounded-full bg-white hover:scale-105 active:scale-95 text-[#050505] flex items-center justify-center shadow-lg transition-transform cursor-pointer disabled:opacity-40 disabled:hover:scale-100"
            >
              {loadingStream ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onNext()}
              disabled={!currentTrack}
              aria-label="Próxima música"
              className="p-2 sm:p-1.5 rounded-full text-[#D4D4D8] hover:text-white transition-colors cursor-pointer disabled:opacity-35"
            >
              <SkipForward className="w-5 h-5 fill-current" />
            </button>

            <button
              type="button"
              onClick={onCycleRepeat}
              disabled={!currentTrack}
              aria-label={
                repeat === 'one'
                  ? 'Repetir uma'
                  : repeat === 'all'
                    ? 'Repetir tudo'
                    : 'Repetição desligada'
              }
              className={`hidden sm:flex p-1.5 rounded-full transition-colors cursor-pointer disabled:opacity-35 ${
                repeat !== 'off' ? 'text-[#E50914]' : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              {repeat === 'one' ? <Repeat1 className="w-4 h-4" /> : <Repeat className="w-4 h-4" />}
            </button>
          </div>

          <div className="w-full hidden sm:flex items-center gap-3 mt-1.5 msc-range-group">
            <span className="font-mono text-[11px] tabular-nums text-[#D4D4D8] w-10 text-right">
              {formatDuration(currentTime)}
            </span>
            <div
              data-no-mixer
              onMouseMove={handleSeekHover}
              onMouseLeave={() => setHoverTime(null)}
              className="relative flex-1 h-5 flex items-center"
            >
              {hoverTime !== null && duration > 0 && (
                <div
                  className="pointer-events-none absolute -top-7 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#1C1C22] border border-white/15 font-mono text-[10px] tabular-nums text-white shadow-lg"
                  style={{ left: `${hoverPct}%` }}
                >
                  {formatDuration(hoverTime)}
                </div>
              )}
              <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden group-hover:h-2 transition-all">
                <div
                  className="h-full rounded-full transition-[width] duration-100"
                  style={{
                    width: `${progressPct}%`,
                    background: 'linear-gradient(90deg, #E50914 0%, #FF4D58 100%)',
                  }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={duration || 100}
                step={0.25}
                value={Math.min(currentTime, duration || 100)}
                disabled={!currentTrack || duration <= 0}
                aria-label="Posição da música"
                onPointerDown={() => setIsScrubbing(true)}
                onPointerUp={() => setIsScrubbing(false)}
                onPointerCancel={() => setIsScrubbing(false)}
                onChange={(e) => handleSeek(Number(e.target.value))}
                className="msc-range msc-range-visible absolute inset-0 w-full h-full m-0"
              />
            </div>
            <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA] w-10">
              {formatDuration(duration)}
            </span>
          </div>
        </div>

        {/* Right: Transition toggle, Mixer EQ, Queue & Volume */}
        <div className="flex items-center justify-end gap-0.5 sm:gap-2 shrink-0 sm:w-[30%] sm:max-w-[300px]">
          <button
            type="button"
            onClick={handleCycleCrossfade}
            aria-label={
              crossfadeSec > 0
                ? `Transição suave de ${crossfadeSec} segundos (clique para alterar)`
                : 'Ativar transição suave entre músicas'
            }
            title={
              crossfadeSec > 0
                ? `Transição suave: ${crossfadeSec}s`
                : 'Transição entre músicas desligada'
            }
            className={`hidden sm:inline-flex items-center gap-1 px-2 py-1.5 rounded-full text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
              crossfadeSec > 0
                ? 'text-[#FF4D58] bg-[#E50914]/12 hover:bg-[#E50914]/20'
                : 'text-[#A1A1AA] hover:text-white hover:bg-white/6'
            }`}
          >
            <AudioLines className="w-3.5 h-3.5 shrink-0" />
            <span>{crossfadeSec > 0 ? `${crossfadeSec}s` : 'Off'}</span>
          </button>

          <button
            type="button"
            onClick={openMixer}
            aria-label="Abrir mesa de som e equalizador"
            title="Mesa de som / Equalizador"
            className={`p-2 rounded-full transition-colors cursor-pointer ${
              mixerOpen || isEqCustomized ? 'text-[#E50914]' : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleQueue}
            aria-label="Abrir fila de reprodução"
            className={`hidden sm:inline-flex p-2 rounded-full transition-colors cursor-pointer ${
              queueOpen ? 'text-[#E50914]' : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            <ListMusic className="w-4 h-4" />
          </button>

          <div className="hidden md:flex items-center gap-2 w-28 msc-range-group">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted || volume === 0 ? 'Ativar som' : 'Silenciar'}
              className="text-[#A1A1AA] hover:text-white cursor-pointer"
            >
              {muted || volume === 0 ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            <div className="relative flex-1 h-4 flex items-center">
              <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
                <div className="h-full bg-[#F4F4F5]" style={{ width: `${volPct}%` }} />
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={muted ? 0 : volume}
                aria-label="Volume"
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                className="msc-range msc-range-visible absolute inset-0 w-full h-full m-0"
              />
            </div>
          </div>
        </div>
      </div>
    </footer>

    <SoundMixerModal
      open={mixerOpen}
      currentTrack={currentTrack}
      currentFolder={currentFolder}
      isPlaying={isPlaying}
      loadingStream={loadingStream}
      currentTime={currentTime}
      duration={duration}
      shuffle={shuffle}
      repeat={repeat}
      liked={liked}
      volume={volume}
      muted={muted}
      crossfadeSec={crossfadeSec}
      fadeInSec={fadeInSec}
      eq={eq}
      analyser={analyserNode}
      onClose={() => setMixerOpen(false)}
      onSetPlaying={(playing) => {
        if (playing) ensureAudioGraph(true);
        onSetPlaying(playing);
      }}
      onSeek={handleSeek}
      onNext={() => onNext()}
      onPrev={onPrev}
      onToggleShuffle={onToggleShuffle}
      onCycleRepeat={onCycleRepeat}
      onToggleLike={onToggleLike}
      onVolumeChange={handleVolumeChange}
      onToggleMute={() => setMuted((m) => !m)}
      onCrossfadeChange={handleCrossfadeChange}
      onFadeInChange={handleFadeInChange}
      onUpdateEq={handleUpdateEq}
      onUpdateBand={handleUpdateBand}
      onApplyPreset={handleApplyPreset}
      onResetEq={handleResetEq}
    />
    </>
  );
}
