import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import {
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
  EQ_PRESETS,
  SoundMixerModal,
  type EqSettings,
} from './SoundMixerModal';

const EQ_STORAGE_KEY = 'mscplay_eq_v1';

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function loadEqSettings(): EqSettings {
  try {
    const raw = localStorage.getItem(EQ_STORAGE_KEY);
    if (!raw) return DEFAULT_EQ;
    const parsed = JSON.parse(raw) as Partial<EqSettings>;
    return {
      bass: typeof parsed.bass === 'number' && Number.isFinite(parsed.bass) ? clamp(parsed.bass, -12, 12) : 0,
      mid: typeof parsed.mid === 'number' && Number.isFinite(parsed.mid) ? clamp(parsed.mid, -12, 12) : 0,
      treble: typeof parsed.treble === 'number' && Number.isFinite(parsed.treble) ? clamp(parsed.treble, -12, 12) : 0,
      preamp: typeof parsed.preamp === 'number' && Number.isFinite(parsed.preamp) ? clamp(parsed.preamp, -6, 6) : 0,
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      preset: typeof parsed.preset === 'string' ? parsed.preset : 'custom',
    };
  } catch {
    return DEFAULT_EQ;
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
  onNext: () => void;
  onPrev: () => void;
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
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onToggleQueue,
  onStreamError,
}: PlayerBarProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(() => {
    const saved = Number(localStorage.getItem('mscplay_volume'));
    return Number.isFinite(saved) && saved >= 0 && saved <= 1 ? saved : 0.85;
  });
  const [muted, setMuted] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(false);
  const [eq, setEq] = useState<EqSettings>(() => loadEqSettings());
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);

  // Web Audio API graph refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const bassFilterRef = useRef<BiquadFilterNode | null>(null);
  const midFilterRef = useRef<BiquadFilterNode | null>(null);
  const trebleFilterRef = useRef<BiquadFilterNode | null>(null);
  const preampGainRef = useRef<GainNode | null>(null);

  const applyEqToGraph = useCallback((nextEq: EqSettings) => {
    const ctx = audioCtxRef.current;
    const bass = bassFilterRef.current;
    const mid = midFilterRef.current;
    const treble = trebleFilterRef.current;
    const preamp = preampGainRef.current;
    if (!ctx || !bass || !mid || !treble || !preamp) return;

    const t = ctx.currentTime;
    if (nextEq.enabled) {
      bass.gain.setTargetAtTime(nextEq.bass, t, 0.02);
      mid.gain.setTargetAtTime(nextEq.mid, t, 0.02);
      treble.gain.setTargetAtTime(nextEq.treble, t, 0.02);
      preamp.gain.setTargetAtTime(Math.pow(10, nextEq.preamp / 20), t, 0.02);
    } else {
      bass.gain.setTargetAtTime(0, t, 0.02);
      mid.gain.setTargetAtTime(0, t, 0.02);
      treble.gain.setTargetAtTime(0, t, 0.02);
      preamp.gain.setTargetAtTime(1, t, 0.02);
    }
  }, []);

  const ensureAudioGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    // Only attach Web Audio source when playing a local blob URL (or already attached),
    // preventing CORS from silencing remote cloud audio streams without CORS headers.
    const isLocalBlob = Boolean(streamUrl && streamUrl.startsWith('blob:'));
    if (!audioCtxRef.current && !isLocalBlob) {
      return;
    }

    try {
      if (!audioCtxRef.current) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(audio);

        const bass = ctx.createBiquadFilter();
        bass.type = 'lowshelf';
        bass.frequency.value = 120;

        const mid = ctx.createBiquadFilter();
        mid.type = 'peaking';
        mid.frequency.value = 1000;
        mid.Q.value = 1.0;

        const treble = ctx.createBiquadFilter();
        treble.type = 'highshelf';
        treble.frequency.value = 8000;

        const preamp = ctx.createGain();
        preamp.gain.value = 1;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.78;

        source.connect(bass);
        bass.connect(mid);
        mid.connect(treble);
        treble.connect(preamp);
        preamp.connect(analyser);
        analyser.connect(ctx.destination);

        audioCtxRef.current = ctx;
        sourceNodeRef.current = source;
        bassFilterRef.current = bass;
        midFilterRef.current = mid;
        trebleFilterRef.current = treble;
        preampGainRef.current = preamp;
        setAnalyserNode(analyser);
        applyEqToGraph(eq);
      }

      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
    } catch {
      // Fallback: continue native HTMLAudioElement playback without EQ
    }
  }, [applyEqToGraph, eq, streamUrl]);

  // Persist & apply EQ changes
  useEffect(() => {
    try {
      localStorage.setItem(EQ_STORAGE_KEY, JSON.stringify(eq));
    } catch {
      // ignore storage errors
    }
    applyEqToGraph(eq);
  }, [eq, applyEqToGraph]);

  // Cleanup audio context on unmount
  useEffect(() => {
    return () => {
      sourceNodeRef.current = null;
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  // Sync volume
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = muted ? 0 : volume;
    localStorage.setItem('mscplay_volume', String(volume));
  }, [volume, muted]);

  // Load new local blob URL
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!streamUrl) {
      audio.removeAttribute('src');
      audio.load();
      setCurrentTime(0);
      setDuration(currentTrack?.duration || 0);
      return;
    }
    audio.src = streamUrl;
    setCurrentTime(0);
    if (currentTrack?.duration) setDuration(currentTrack.duration);
    if (isPlaying) {
      ensureAudioGraph();
      void audio.play().catch(() => {
        onSetPlaying(false);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamUrl]);

  // Play/Pause sync
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !streamUrl) return;
    if (isPlaying) {
      ensureAudioGraph();
      void audio.play().catch(() => {
        onSetPlaying(false);
      });
    } else {
      audio.pause();
    }
  }, [isPlaying, streamUrl, onSetPlaying, ensureAudioGraph]);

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
      navigator.mediaSession.setActionHandler('nexttrack', onNext);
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
      if (e.code === 'Space') {
        e.preventDefault();
        onSetPlaying(!isPlaying);
      } else if (e.key === 'm' || e.key === 'M') {
        setMuted((prev) => !prev);
      } else if (e.code === 'ArrowRight' && e.shiftKey && audioRef.current) {
        audioRef.current.currentTime = Math.min(duration, audioRef.current.currentTime + 10);
      } else if (e.code === 'ArrowLeft' && e.shiftKey && audioRef.current) {
        audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 10);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [currentTrack, isPlaying, duration, onSetPlaying]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const volPct = muted ? 0 : volume * 100;
  const isEqCustomized =
    eq.enabled && (eq.bass !== 0 || eq.mid !== 0 || eq.treble !== 0 || eq.preamp !== 0);

  const openMixer = () => {
    ensureAudioGraph();
    setMixerOpen(true);
  };

  const handleFooterClick = (e: MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, a, label')) return;
    openMixer();
  };

  const handleSeek = (next: number) => {
    setCurrentTime(next);
    if (audioRef.current) audioRef.current.currentTime = next;
  };

  const handleVolumeChange = (v: number) => {
    setVolume(v);
    if (v > 0 && muted) setMuted(false);
  };

  const handleUpdateEq = (partial: Partial<EqSettings>) => {
    ensureAudioGraph();
    setEq((prev) => ({
      ...prev,
      ...partial,
      bass: partial.bass !== undefined ? clamp(partial.bass, -12, 12) : prev.bass,
      mid: partial.mid !== undefined ? clamp(partial.mid, -12, 12) : prev.mid,
      treble: partial.treble !== undefined ? clamp(partial.treble, -12, 12) : prev.treble,
      preamp: partial.preamp !== undefined ? clamp(partial.preamp, -6, 6) : prev.preamp,
    }));
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = EQ_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    ensureAudioGraph();
    setEq({
      bass: preset.bass,
      mid: preset.mid,
      treble: preset.treble,
      preamp: preset.preamp,
      enabled: true,
      preset: preset.id,
    });
  };

  const handleResetEq = () => {
    ensureAudioGraph();
    setEq(DEFAULT_EQ);
  };

  return (
    <>
    <footer
      onClick={handleFooterClick}
      title="Clique para abrir a mesa de som e equalizador"
      className="shrink-0 h-[84px] sm:h-[88px] bg-[#060608] hover:bg-[#0B0B0F] border-t border-white/8 px-3 sm:px-5 flex items-center justify-between gap-4 z-30 transition-colors cursor-pointer"
    >
      <audio
        ref={audioRef}
        preload="metadata"
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onEnded={() => {
          if (repeat === 'one' && audioRef.current) {
            audioRef.current.currentTime = 0;
            void audioRef.current.play();
          } else {
            onNext();
          }
        }}
        onError={() => {
          if (streamUrl) {
            const retrying = onStreamError('Não foi possível reproduzir este arquivo de áudio.');
            if (!retrying) {
              onSetPlaying(false);
            }
          }
        }}
      />

      {/* Left: Active track */}
      <div className="flex items-center gap-3 min-w-0 w-[40%] sm:w-[30%] max-w-[340px]">
        {currentTrack ? (
          <>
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
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-md"
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-white truncate">{currentTrack.title}</div>
              <div className="text-xs text-[#A1A1AA] truncate">
                {streamError ? (
                  <span className="text-red-400">{streamError}</span>
                ) : (
                  currentTrack.artist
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
          <div className="text-xs text-[#71717A]">Escolha uma música para começar</div>
        )}
      </div>

      {/* Center: Playback controls + Seek */}
      <div className="flex flex-col items-center justify-center flex-1 max-w-[600px] min-w-0">
        <div className="flex items-center gap-3 sm:gap-5">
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
            className="p-1.5 rounded-full text-[#D4D4D8] hover:text-white transition-colors cursor-pointer disabled:opacity-35"
          >
            <SkipBack className="w-5 h-5 fill-current" />
          </button>

          <button
            type="button"
            onClick={() => onSetPlaying(!isPlaying)}
            disabled={!currentTrack || loadingStream}
            aria-label={isPlaying ? 'Pausar' : 'Tocar'}
            className="w-10 h-10 rounded-full bg-white hover:scale-105 active:scale-95 text-[#050505] flex items-center justify-center transition-transform cursor-pointer disabled:opacity-40 disabled:hover:scale-100"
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
            onClick={onNext}
            disabled={!currentTrack}
            aria-label="Próxima música"
            className="p-1.5 rounded-full text-[#D4D4D8] hover:text-white transition-colors cursor-pointer disabled:opacity-35"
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

        <div className="w-full hidden sm:flex items-center gap-2.5 mt-1.5 msc-range-group">
          <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA] w-10 text-right">
            {formatDuration(currentTime)}
          </span>
          <div className="relative flex-1 h-4 flex items-center">
            <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-[#F4F4F5] group-hover:bg-[#E50914] transition-colors"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.5}
              value={Math.min(currentTime, duration || 100)}
              disabled={!currentTrack || duration <= 0}
              aria-label="Posição da música"
              onChange={(e) => {
                const next = Number(e.target.value);
                setCurrentTime(next);
                if (audioRef.current) audioRef.current.currentTime = next;
              }}
              className="msc-range absolute inset-0 w-full h-full m-0"
            />
          </div>
          <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA] w-10">
            {formatDuration(duration)}
          </span>
        </div>
      </div>

      {/* Right: Mixer EQ, Queue & Volume */}
      <div className="flex items-center justify-end gap-1.5 sm:gap-2.5 w-[22%] sm:w-[30%] max-w-[280px]">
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
          className={`p-2 rounded-full transition-colors cursor-pointer ${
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
              className="msc-range absolute inset-0 w-full h-full m-0"
            />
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
      eq={eq}
      analyser={analyserNode}
      onClose={() => setMixerOpen(false)}
      onSetPlaying={(playing) => {
        if (playing) ensureAudioGraph();
        onSetPlaying(playing);
      }}
      onSeek={handleSeek}
      onNext={onNext}
      onPrev={onPrev}
      onToggleShuffle={onToggleShuffle}
      onCycleRepeat={onCycleRepeat}
      onToggleLike={onToggleLike}
      onVolumeChange={handleVolumeChange}
      onToggleMute={() => setMuted((m) => !m)}
      onUpdateEq={handleUpdateEq}
      onApplyPreset={handleApplyPreset}
      onResetEq={handleResetEq}
    />
    </>
  );
}
