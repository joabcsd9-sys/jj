import { useEffect, useRef } from 'react';
import {
  Heart,
  Loader2,
  Pause,
  Play,
  Power,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { MusicFolder, MusicTrack, RepeatMode } from '../lib/types';
import { formatDuration } from '../lib/covers';
import { CoverArt } from './CoverArt';

export interface EqSettings {
  bass: number;   // -12 to +12 dB (120 Hz lowshelf)
  mid: number;    // -12 to +12 dB (1 kHz peaking)
  treble: number; // -12 to +12 dB (8 kHz highshelf)
  preamp: number; // -6 to +6 dB
  enabled: boolean;
  preset: string;
}

export const EQ_PRESETS: Array<{
  id: string;
  label: string;
  bass: number;
  mid: number;
  treble: number;
  preamp: number;
}> = [
  { id: 'flat', label: 'Plano', bass: 0, mid: 0, treble: 0, preamp: 0 },
  { id: 'bass', label: 'Graves+', bass: 6, mid: 0.5, treble: 1, preamp: -1.5 },
  { id: 'vocal', label: 'Vocal', bass: -1.5, mid: 4.5, treble: 2, preamp: -0.5 },
  { id: 'rock', label: 'Rock', bass: 4, mid: -1, treble: 4.5, preamp: -1 },
  { id: 'electronic', label: 'Eletrônica', bass: 6.5, mid: 0, treble: 5, preamp: -2 },
  { id: 'acoustic', label: 'Acústico', bass: 2.5, mid: 2, treble: 3, preamp: -0.5 },
  { id: 'soft', label: 'Suave', bass: -2, mid: 1, treble: -2.5, preamp: 0 },
];

export const DEFAULT_EQ: EqSettings = {
  bass: 0,
  mid: 0,
  treble: 0,
  preamp: 0,
  enabled: true,
  preset: 'flat',
};

interface SoundMixerModalProps {
  open: boolean;
  currentTrack: MusicTrack | null;
  currentFolder: MusicFolder | undefined;
  isPlaying: boolean;
  loadingStream: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  liked: boolean;
  volume: number;
  muted: boolean;
  eq: EqSettings;
  analyser: AnalyserNode | null;
  onClose: () => void;
  onSetPlaying: (playing: boolean) => void;
  onSeek: (time: number) => void;
  onNext: () => void;
  onPrev: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: () => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onUpdateEq: (partial: Partial<EqSettings>) => void;
  onApplyPreset: (presetId: string) => void;
  onResetEq: () => void;
}

function formatDb(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  if (Object.is(rounded, -0) || rounded === 0) return '0.0 dB';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} dB`;
}

interface ChannelFaderProps {
  id: string;
  label: string;
  freqLabel: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  onReset: () => void;
}

function ChannelFader({
  id,
  label,
  freqLabel,
  value,
  min,
  max,
  step = 0.5,
  disabled = false,
  onChange,
  onReset,
}: ChannelFaderProps) {
  const range = max - min;
  const zeroPct = ((0 - min) / range) * 100;
  const valPct = ((value - min) / range) * 100;
  const fillBottom = Math.min(zeroPct, valPct);
  const fillHeight = Math.abs(valPct - zeroPct);
  const ticks = max === 12 ? ['+12', '+6', '0', '-6', '-12'] : ['+6', '+3', '0', '-3', '-6'];

  return (
    <div className={`flex flex-col items-center select-none ${disabled ? 'opacity-45' : ''}`}>
      {/* Numeric dB readout */}
      <button
        type="button"
        onDoubleClick={onReset}
        title="Duplo clique para zerar"
        className={`font-mono text-xs tabular-nums font-semibold px-2.5 py-1 rounded bg-[#070709] border border-white/8 min-w-[72px] text-center cursor-pointer transition-colors ${
          value !== 0 && !disabled ? 'text-[#FF4D58] border-[#E50914]/35' : 'text-[#D4D4D8]'
        }`}
      >
        {formatDb(value)}
      </button>

      {/* Track + scale */}
      <div className="mt-4 mb-3 flex items-center justify-center gap-2.5 h-[196px]">
        <div className="h-[172px] flex flex-col justify-between items-end text-[9px] font-mono tabular-nums text-[#71717A] leading-none">
          {ticks.map((t) => (
            <span key={t} className={t === '0' ? 'text-[#E4E4E7] font-semibold' : ''}>
              {t}
            </span>
          ))}
        </div>

        <div className="relative w-12 h-[196px] flex items-center justify-center">
          {/* Recessed slot */}
          <div className="absolute top-3 bottom-3 w-2 rounded-full bg-[#050507] border border-white/10 shadow-inner overflow-hidden">
            {/* Active bipolar bar extending from 0 dB */}
            <div
              className="absolute left-0 right-0 transition-[bottom,height] duration-75"
              style={{
                bottom: `${fillBottom}%`,
                height: `${fillHeight}%`,
                background: disabled
                  ? '#52525B'
                  : value >= 0
                    ? 'linear-gradient(180deg, #FF4D58 0%, #E50914 100%)'
                    : '#A1A1AA',
              }}
            />
          </div>

          {/* Center 0 dB detent mark */}
          <div
            aria-hidden="true"
            className="absolute left-1 right-1 h-px bg-white/30 pointer-events-none"
            style={{ bottom: `calc(12px + ${(172 * zeroPct) / 100}px)` }}
          />

          {/* Side tick marks */}
          <div
            aria-hidden="true"
            className="absolute top-3 bottom-3 left-1.5 w-1.5 flex flex-col justify-between pointer-events-none"
          >
            {ticks.map((t) => (
              <span key={t} className="block h-px w-full bg-white/15" />
            ))}
          </div>
          <div
            aria-hidden="true"
            className="absolute top-3 bottom-3 right-1.5 w-1.5 flex flex-col justify-between pointer-events-none"
          >
            {ticks.map((t) => (
              <span key={t} className="block h-px w-full bg-white/15" />
            ))}
          </div>

          {/* Rotated accessible range input */}
          <input
            id={id}
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            disabled={disabled}
            aria-label={`${label} (${freqLabel})`}
            onChange={(e) => onChange(Number(e.target.value))}
            onDoubleClick={onReset}
            className="msc-fader w-[196px] h-12 -rotate-90 origin-center m-0 relative z-10"
          />
        </div>
      </div>

      {/* Channel label */}
      <label
        htmlFor={id}
        onDoubleClick={onReset}
        className="text-xs font-bold tracking-[0.12em] uppercase text-white cursor-pointer"
      >
        {label}
      </label>
      <span className="mt-0.5 text-[10px] font-mono tabular-nums text-[#71717A]">{freqLabel}</span>
    </div>
  );
}

export function SoundMixerModal({
  open,
  currentTrack,
  currentFolder,
  isPlaying,
  loadingStream,
  currentTime,
  duration,
  shuffle,
  repeat,
  liked,
  volume,
  muted,
  eq,
  analyser,
  onClose,
  onSetPlaying,
  onSeek,
  onNext,
  onPrev,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onVolumeChange,
  onToggleMute,
  onUpdateEq,
  onApplyPreset,
  onResetEq,
}: SoundMixerModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Real-time spectrum visualizer driven by AnalyserNode
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    const barCount = 40;
    const freqData = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    const peaks = new Float32Array(barCount);

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
      }

      const w = rect.width;
      const h = rect.height;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Subtle reference grid lines
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (let i = 1; i <= 3; i += 1) {
        const y = (h / 4) * i;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      if (analyser && freqData && isPlaying) {
        analyser.getByteFrequencyData(freqData);
      }

      const gap = 3;
      const barW = Math.max(2, (w - gap * (barCount - 1)) / barCount);

      for (let i = 0; i < barCount; i += 1) {
        let level = 0.04;
        if (analyser && freqData && isPlaying && !prefersReducedMotion) {
          // Logarithmic-ish mapping so bass/mid/treble all look balanced
          const idx = Math.min(
            freqData.length - 1,
            Math.floor(Math.pow(i / barCount, 1.35) * (freqData.length * 0.72))
          );
          level = Math.max(0.04, freqData[idx] / 255);
        } else if (isPlaying && !prefersReducedMotion) {
          level = 0.08 + Math.abs(Math.sin(performance.now() * 0.004 + i * 0.4)) * 0.14;
        }

        if (level > peaks[i]) {
          peaks[i] = level;
        } else {
          peaks[i] = Math.max(level, peaks[i] - 0.015);
        }

        const x = i * (barW + gap);
        const barH = Math.max(3, level * (h - 6));
        const y = h - barH;

        const grad = ctx.createLinearGradient(0, h, 0, 0);
        if (eq.enabled) {
          grad.addColorStop(0, 'rgba(229, 9, 20, 0.55)');
          grad.addColorStop(0.65, '#E50914');
          grad.addColorStop(1, '#FF8A90');
        } else {
          grad.addColorStop(0, 'rgba(113, 113, 122, 0.35)');
          grad.addColorStop(1, '#A1A1AA');
        }

        ctx.fillStyle = grad;
        ctx.fillRect(x, y, barW, barH);

        // Peak hold cap
        const peakY = Math.max(1, h - peaks[i] * (h - 6) - 2);
        ctx.fillStyle = eq.enabled ? 'rgba(255, 255, 255, 0.8)' : 'rgba(212, 212, 216, 0.5)';
        ctx.fillRect(x, peakY, barW, 1.5);
      }

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [open, analyser, isPlaying, eq.enabled]);

  if (!open) return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const volPct = muted ? 0 : volume * 100;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-md p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Mesa de som e equalizador"
    >
      <div
        className="w-full sm:max-w-2xl max-h-[94vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[#101014] border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Deck Header */}
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-white/8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {currentTrack ? (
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
                className="w-12 h-12 rounded-lg shrink-0 shadow-lg"
              />
            ) : (
              <div className="w-12 h-12 rounded-lg bg-[#E50914]/15 text-[#FF4D58] flex items-center justify-center shrink-0">
                <SlidersHorizontal className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#FF4D58]">
                Mesa de som · Equalizador 3 bandas
              </div>
              <h2 className="text-base sm:text-lg font-bold text-white truncate">
                {currentTrack ? currentTrack.title : 'Nenhuma faixa selecionada'}
              </h2>
              <p className="text-xs text-[#A1A1AA] truncate">
                {currentTrack
                  ? `${currentTrack.artist}${currentTrack.album ? ` · ${currentTrack.album}` : ''}`
                  : 'Escolha uma música para ouvir e ajustar o som'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar mesa de som"
            className="p-2 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Live Spectrum Visualizer */}
        <div className="px-5 sm:px-6 pt-4">
          <div className="rounded-xl bg-[#070709] border border-white/8 p-3">
            <canvas
              ref={canvasRef}
              className="w-full h-16 sm:h-20 block"
              aria-label="Analisador de espectro de áudio"
            />
          </div>
        </div>

        {/* EQ Status & Preset Row */}
        <div className="px-5 sm:px-6 pt-4 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onUpdateEq({ enabled: !eq.enabled })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                eq.enabled
                  ? 'bg-[#E50914] text-white'
                  : 'bg-white/8 text-[#A1A1AA] hover:text-white'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {eq.enabled ? 'EQ ativo' : 'EQ desligado'}
            </button>

            <button
              type="button"
              onClick={onResetEq}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/10 text-xs text-[#D4D4D8] hover:text-white hover:bg-white/8 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Zerar
            </button>
          </div>

          <span className="text-[11px] text-[#71717A] hidden sm:inline">
            Duplo clique em qualquer canal para zerar
          </span>
        </div>

        {/* Presets */}
        <div className="px-5 sm:px-6 pt-3 flex items-center gap-1.5 overflow-x-auto pb-1">
          {EQ_PRESETS.map((preset) => {
            const active = eq.preset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyPreset(preset.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-[#050505]'
                    : 'bg-[#17171D] text-[#A1A1AA] hover:text-white border border-white/6'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {/* Console Fader Bank */}
        <div className="px-4 sm:px-6 py-5">
          <div className="rounded-xl bg-[#141419] border border-white/8 px-3 sm:px-6 py-5 grid grid-cols-4 gap-2 sm:gap-6">
            <ChannelFader
              id="eq-bass"
              label="Graves"
              freqLabel="120 Hz"
              value={eq.bass}
              min={-12}
              max={12}
              disabled={!eq.enabled}
              onChange={(v) => onUpdateEq({ bass: v, preset: 'custom' })}
              onReset={() => onUpdateEq({ bass: 0, preset: 'custom' })}
            />
            <ChannelFader
              id="eq-mid"
              label="Médios"
              freqLabel="1.0 kHz"
              value={eq.mid}
              min={-12}
              max={12}
              disabled={!eq.enabled}
              onChange={(v) => onUpdateEq({ mid: v, preset: 'custom' })}
              onReset={() => onUpdateEq({ mid: 0, preset: 'custom' })}
            />
            <ChannelFader
              id="eq-treble"
              label="Agudos"
              freqLabel="8.0 kHz"
              value={eq.treble}
              min={-12}
              max={12}
              disabled={!eq.enabled}
              onChange={(v) => onUpdateEq({ treble: v, preset: 'custom' })}
              onReset={() => onUpdateEq({ treble: 0, preset: 'custom' })}
            />
            <div className="border-l border-white/8 pl-2 sm:pl-6 flex justify-center">
              <ChannelFader
                id="eq-preamp"
                label="Pré"
                freqLabel="Ganho"
                value={eq.preamp}
                min={-6}
                max={6}
                disabled={!eq.enabled}
                onChange={(v) => onUpdateEq({ preamp: v, preset: 'custom' })}
                onReset={() => onUpdateEq({ preamp: 0, preset: 'custom' })}
              />
            </div>
          </div>
        </div>

        {/* Integrated Deck Transport */}
        <div className="px-5 sm:px-6 pb-6 pt-1 space-y-4 border-t border-white/8 bg-[#0B0B0F] rounded-b-none sm:rounded-b-2xl">
          {/* Seek bar */}
          <div className="flex items-center gap-3 pt-4 msc-range-group">
            <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA] w-10 text-right">
              {formatDuration(currentTime)}
            </span>
            <div className="relative flex-1 h-4 flex items-center">
              <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full bg-[#E50914] transition-[width] duration-100"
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
                onChange={(e) => onSeek(Number(e.target.value))}
                className="msc-range absolute inset-0 w-full h-full m-0"
              />
            </div>
            <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA] w-10">
              {formatDuration(duration)}
            </span>
          </div>

          {/* Transport buttons */}
          <div className="flex items-center justify-between gap-4">
            <button
              type="button"
              disabled={!currentTrack}
              onClick={onToggleLike}
              aria-label={liked ? 'Remover das curtidas' : 'Curtir música'}
              className={`p-2 rounded-full transition-colors cursor-pointer disabled:opacity-35 ${
                liked ? 'text-[#E50914]' : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              <Heart className={`w-5 h-5 ${liked ? 'fill-[#E50914]' : ''}`} />
            </button>

            <div className="flex items-center gap-3 sm:gap-5">
              <button
                type="button"
                disabled={!currentTrack}
                onClick={onToggleShuffle}
                aria-label="Ordem aleatória"
                className={`p-2 rounded-full transition-colors cursor-pointer disabled:opacity-35 ${
                  shuffle ? 'text-[#E50914]' : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                <Shuffle className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!currentTrack}
                onClick={onPrev}
                aria-label="Música anterior"
                className="p-2 rounded-full text-[#E4E4E7] hover:text-white cursor-pointer disabled:opacity-35"
              >
                <SkipBack className="w-5 h-5 fill-current" />
              </button>
              <button
                type="button"
                disabled={!currentTrack || loadingStream}
                onClick={() => onSetPlaying(!isPlaying)}
                aria-label={isPlaying ? 'Pausar' : 'Tocar'}
                className="w-12 h-12 rounded-full bg-[#E50914] hover:bg-[#F4212C] active:scale-95 text-white flex items-center justify-center shadow-lg transition-transform cursor-pointer disabled:opacity-40"
              >
                {loadingStream ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="w-6 h-6 fill-current" />
                ) : (
                  <Play className="w-6 h-6 fill-current ml-0.5" />
                )}
              </button>
              <button
                type="button"
                disabled={!currentTrack}
                onClick={onNext}
                aria-label="Próxima música"
                className="p-2 rounded-full text-[#E4E4E7] hover:text-white cursor-pointer disabled:opacity-35"
              >
                <SkipForward className="w-5 h-5 fill-current" />
              </button>
              <button
                type="button"
                disabled={!currentTrack}
                onClick={onCycleRepeat}
                aria-label="Alternar repetição"
                className={`p-2 rounded-full transition-colors cursor-pointer disabled:opacity-35 ${
                  repeat !== 'off' ? 'text-[#E50914]' : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                {repeat === 'one' ? <Repeat1 className="w-4 h-4" /> : <Repeat className="w-4 h-4" />}
              </button>
            </div>

            {/* Volume */}
            <div className="hidden sm:flex items-center gap-2 w-28 msc-range-group">
              <button
                type="button"
                onClick={onToggleMute}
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
                  onChange={(e) => onVolumeChange(Number(e.target.value))}
                  className="msc-range absolute inset-0 w-full h-full m-0"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
