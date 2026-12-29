import { useEffect, useRef } from 'react';
import {
  AudioLines,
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

export const EQ_BANDS: ReadonlyArray<{
  key: string;
  freq: number;
  label: string;
  type: BiquadFilterType;
}> = [
  { key: '32', freq: 32, label: '32', type: 'lowshelf' },
  { key: '64', freq: 64, label: '64', type: 'peaking' },
  { key: '125', freq: 125, label: '125', type: 'peaking' },
  { key: '250', freq: 250, label: '250', type: 'peaking' },
  { key: '500', freq: 500, label: '500', type: 'peaking' },
  { key: '1k', freq: 1000, label: '1k', type: 'peaking' },
  { key: '2k', freq: 2000, label: '2k', type: 'peaking' },
  { key: '4k', freq: 4000, label: '4k', type: 'peaking' },
  { key: '8k', freq: 8000, label: '8k', type: 'peaking' },
  { key: '16k', freq: 16000, label: '16k', type: 'highshelf' },
];

export type EqBands = [number, number, number, number, number, number, number, number, number, number];

export interface EqSettings {
  bands: EqBands;   // 10 bands, -12 to +12 dB
  preamp: number;   // -6 to +6 dB
  bassBoost: number; // 0 to +9 dB sub-bass shelf (75 Hz)
  balance: number;  // -1 (L) to +1 (R)
  compressor: boolean;
  enabled: boolean;
  preset: string;
}

export interface EqPreset {
  id: string;
  label: string;
  bands: EqBands;
  preamp: number;
  bassBoost?: number;
  compressor?: boolean;
}

export const EQ_PRESETS: EqPreset[] = [
  { id: 'flat', label: 'Plano', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0, bassBoost: 0, compressor: false },
  { id: 'paredao', label: 'Paredão', bands: [7.5, 8.5, 6, 2, -1, 0, 2.5, 4.5, 5.5, 4], preamp: -2.5, bassBoost: 5.5, compressor: true },
  { id: 'bass', label: 'Graves+', bands: [6.5, 6, 4.5, 2, 0.5, 0, 0, 0.5, 1, 1], preamp: -2, bassBoost: 4 },
  { id: 'sertanejo', label: 'Sertanejo', bands: [3, 3.5, 2.5, 0.5, 1, 2.5, 3.5, 3, 2.5, 1.5], preamp: -1, bassBoost: 1.5 },
  { id: 'forro', label: 'Forró', bands: [4.5, 5, 3.5, 1, 0, 1.5, 3, 4, 4.5, 3.5], preamp: -1.5, bassBoost: 2.5 },
  { id: 'funk', label: 'Funk', bands: [8, 7, 4, 0, -1.5, -0.5, 1.5, 3.5, 4.5, 3], preamp: -2.5, bassBoost: 5, compressor: true },
  { id: 'pop', label: 'Pop', bands: [-1, 1.5, 3.5, 4, 2, -0.5, -1, 1.5, 3, 3], preamp: -1 },
  { id: 'rock', label: 'Rock', bands: [4.5, 3.5, 2, -1, -2, -0.5, 2.5, 4, 5, 4.5], preamp: -1.5 },
  { id: 'electronic', label: 'Eletrônica', bands: [6.5, 6, 3.5, 0, -2, 1, 2.5, 4.5, 6, 5.5], preamp: -2, bassBoost: 3 },
  { id: 'hiphop', label: 'Hip-Hop', bands: [6, 5.5, 3.5, 1.5, -1, -1, 1.5, 2.5, 3.5, 3], preamp: -2, bassBoost: 3.5 },
  { id: 'vocal', label: 'Vocal', bands: [-2, -2, -1, 1.5, 4, 5, 4, 2.5, 0.5, -1], preamp: -0.5 },
  { id: 'acoustic', label: 'Acústico', bands: [3, 2.5, 1.5, 0.5, 1.5, 2, 2.5, 3, 3.5, 2], preamp: -0.5 },
  { id: 'stage', label: 'Palco', bands: [4, 3, 1.5, 0, 1, 2, 3, 4.5, 5, 4.5], preamp: -1.5, compressor: true },
  { id: 'soft', label: 'Suave', bands: [-2, -1.5, -0.5, 0.5, 1, 1, 0, -1, -2, -3], preamp: 0 },
];

export const DEFAULT_EQ: EqSettings = {
  bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  preamp: 0,
  bassBoost: 0,
  balance: 0,
  compressor: false,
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
  crossfadeSec: number;
  fadeInSec: number;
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
  onCrossfadeChange: (seconds: number) => void;
  onFadeInChange: (seconds: number) => void;
  onUpdateEq: (partial: Partial<EqSettings>) => void;
  onUpdateBand: (index: number, value: number) => void;
  onApplyPreset: (presetId: string) => void;
  onResetEq: () => void;
}

function formatDb(value: number, showUnit = true): string {
  const rounded = Math.round(value * 10) / 10;
  if (Object.is(rounded, -0) || rounded === 0) return showUnit ? '0.0 dB' : '0';
  const sign = rounded > 0 ? '+' : '';
  const text = Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
  return showUnit ? `${sign}${text} dB` : `${sign}${text}`;
}

interface BandFaderProps {
  id: string;
  label: string;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  onReset: () => void;
}

function BandFader({ id, label, value, disabled = false, onChange, onReset }: BandFaderProps) {
  const min = -12;
  const max = 12;
  const range = max - min;
  const zeroPct = 50;
  const valPct = ((value - min) / range) * 100;
  const fillBottom = Math.min(zeroPct, valPct);
  const fillHeight = Math.abs(valPct - zeroPct);

  return (
    <div className={`flex flex-col items-center select-none shrink-0 w-10 sm:w-auto sm:flex-1 ${disabled ? 'opacity-45' : ''}`}>
      <button
        type="button"
        onDoubleClick={onReset}
        title="Duplo clique para zerar"
        className={`font-mono text-[10px] tabular-nums font-semibold px-1 py-0.5 rounded bg-[#070709] border min-w-[34px] text-center cursor-pointer transition-colors ${
          value !== 0 && !disabled
            ? 'text-[#FF4D58] border-[#E50914]/35'
            : 'text-[#A1A1AA] border-white/8'
        }`}
      >
        {formatDb(value, false)}
      </button>

      <div className="my-2.5 relative w-8 h-[164px] flex items-center justify-center">
        <div className="absolute top-2.5 bottom-2.5 w-1.5 rounded-full bg-[#050507] border border-white/10 shadow-inner overflow-hidden">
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

        <div
          aria-hidden="true"
          className="absolute left-0.5 right-0.5 h-px bg-white/25 pointer-events-none top-1/2 -translate-y-1/2"
        />

        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={0.5}
          value={value}
          disabled={disabled}
          aria-label={`Banda ${label} Hz`}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={onReset}
          className="msc-fader w-[164px] h-9 -rotate-90 origin-center m-0 relative z-10"
        />
      </div>

      <label
        htmlFor={id}
        onDoubleClick={onReset}
        className="text-[10px] font-mono tabular-nums font-medium text-[#D4D4D8] cursor-pointer"
      >
        {label}
      </label>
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
  crossfadeSec,
  fadeInSec,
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
  onCrossfadeChange,
  onFadeInChange,
  onUpdateEq,
  onUpdateBand,
  onApplyPreset,
  onResetEq,
}: SoundMixerModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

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
    const barCount = 44;
    const freqData = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    const peaks = new Float32Array(barCount);

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (
        canvas.width !== Math.round(rect.width * dpr) ||
        canvas.height !== Math.round(rect.height * dpr)
      ) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
      }

      const w = rect.width;
      const h = rect.height;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Subtle reference grid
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
          const idx = Math.min(
            freqData.length - 1,
            Math.floor(Math.pow(i / barCount, 1.35) * (freqData.length * 0.72))
          );
          level = Math.max(0.04, freqData[idx] / 255);
        } else if (isPlaying && !prefersReducedMotion) {
          level = 0.08 + Math.abs(Math.sin(performance.now() * 0.004 + i * 0.4)) * 0.14;
        }

        peaks[i] = level > peaks[i] ? level : Math.max(level, peaks[i] - 0.015);

        const x = i * (barW + gap);
        const barH = Math.max(3, level * (h - 6));
        const y = h - barH;

        const grad = ctx.createLinearGradient(0, h, 0, 0);
        if (eq.enabled) {
          grad.addColorStop(0, 'rgba(229, 9, 20, 0.45)');
          grad.addColorStop(0.65, 'rgba(229, 9, 20, 0.9)');
          grad.addColorStop(1, '#FF8A90');
        } else {
          grad.addColorStop(0, 'rgba(113, 113, 122, 0.3)');
          grad.addColorStop(1, '#A1A1AA');
        }

        ctx.fillStyle = grad;
        ctx.fillRect(x, y, barW, barH);

        const peakY = Math.max(1, h - peaks[i] * (h - 6) - 2);
        ctx.fillStyle = eq.enabled ? 'rgba(255, 255, 255, 0.72)' : 'rgba(212, 212, 216, 0.45)';
        ctx.fillRect(x, peakY, barW, 1.5);
      }

      // Overlay smooth EQ response curve
      ctx.save();
      ctx.beginPath();
      const padX = 12;
      const usableW = Math.max(1, w - padX * 2);
      eq.bands.forEach((gain, idx) => {
        const effectiveGain = eq.enabled ? gain : 0;
        const x = padX + (idx / (eq.bands.length - 1)) * usableW;
        const y = h / 2 - (effectiveGain / 12) * (h * 0.4);
        if (idx === 0) {
          ctx.moveTo(x, y);
        } else {
          const prevGain = eq.enabled ? eq.bands[idx - 1] : 0;
          const prevX = padX + ((idx - 1) / (eq.bands.length - 1)) * usableW;
          const prevY = h / 2 - (prevGain / 12) * (h * 0.4);
          const midX = (prevX + x) / 2;
          ctx.bezierCurveTo(midX, prevY, midX, y, x, y);
        }
      });
      ctx.strokeStyle = eq.enabled ? 'rgba(255, 255, 255, 0.9)' : 'rgba(161, 161, 170, 0.5)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [open, analyser, isPlaying, eq.enabled, eq.bands]);

  if (!open) return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const volPct = muted ? 0 : volume * 100;
  const balanceLabel =
    eq.balance === 0
      ? 'Centro'
      : eq.balance < 0
        ? `Esq ${Math.round(Math.abs(eq.balance) * 100)}%`
        : `Dir ${Math.round(eq.balance * 100)}%`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/82 backdrop-blur-md p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Mesa de som e equalizador"
    >
      <div
        className="w-full sm:max-w-3xl max-h-[94vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[#101014] border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Deck Header */}
        <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-white/8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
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
                className="w-11 h-11 sm:w-12 sm:h-12 rounded-lg shrink-0 shadow-lg"
              />
            ) : (
              <div className="w-11 h-11 rounded-lg bg-[#E50914]/15 text-[#FF4D58] flex items-center justify-center shrink-0">
                <SlidersHorizontal className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#FF4D58]">
                Mesa de som · Equalizador 10 bandas
              </div>
              <h2 className="text-sm sm:text-lg font-bold text-white truncate">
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

        {/* Live Spectrum Visualizer + EQ Curve */}
        <div className="px-4 sm:px-6 pt-3.5">
          <div className="rounded-xl bg-[#070709] border border-white/8 p-2.5 sm:p-3">
            <canvas
              ref={canvasRef}
              className="w-full h-16 sm:h-20 block"
              aria-label="Analisador de espectro de áudio e curva do equalizador"
            />
          </div>
        </div>

        {/* Status Switches */}
        <div className="px-4 sm:px-6 pt-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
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
              onClick={() => onUpdateEq({ compressor: !eq.compressor, preset: 'custom' })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                eq.compressor && eq.enabled
                  ? 'bg-[#E50914]/20 border-[#E50914]/50 text-[#FF4D58]'
                  : 'border-white/10 text-[#D4D4D8] hover:text-white hover:bg-white/8'
              }`}
            >
              <AudioLines className="w-3.5 h-3.5" />
              Potência {eq.compressor ? 'ON' : 'OFF'}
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
            Duplo clique em qualquer barra para zerar
          </span>
        </div>

        {/* Presets */}
        <div className="px-4 sm:px-6 pt-3 flex items-center gap-1.5 overflow-x-auto pb-1">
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

        {/* 10-Band Graphic EQ Fader Bank */}
        <div className="px-4 sm:px-6 pt-3.5 pb-2">
          <div className="rounded-xl bg-[#141419] border border-white/8 px-3 sm:px-4 py-4 overflow-x-auto">
            <div className="flex items-stretch justify-between gap-1.5 sm:gap-2 min-w-[440px] sm:min-w-0">
              {EQ_BANDS.map((band, index) => (
                <BandFader
                  key={band.key}
                  id={`eq-band-${band.key}`}
                  label={band.label}
                  value={eq.bands[index]}
                  disabled={!eq.enabled}
                  onChange={(v) => onUpdateBand(index, v)}
                  onReset={() => onUpdateBand(index, 0)}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Master Audio Controls: Sub-Bass Boost, Preamp & Stereo Balance */}
        <div className="px-4 sm:px-6 py-3 grid sm:grid-cols-3 gap-3">
          <div className={`rounded-xl bg-[#141419] border border-white/8 px-3.5 py-2.5 space-y-1.5 ${!eq.enabled ? 'opacity-45' : ''}`}>
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#D4D4D8]">Sub-Graves (75 Hz)</span>
              <span className="font-mono tabular-nums text-[#FF4D58]">{formatDb(eq.bassBoost)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={9}
              step={0.5}
              value={eq.bassBoost}
              disabled={!eq.enabled}
              aria-label="Reforço de sub-graves"
              onChange={(e) => onUpdateEq({ bassBoost: Number(e.target.value), preset: 'custom' })}
              className="w-full accent-[#E50914] cursor-pointer"
            />
          </div>

          <div className={`rounded-xl bg-[#141419] border border-white/8 px-3.5 py-2.5 space-y-1.5 ${!eq.enabled ? 'opacity-45' : ''}`}>
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#D4D4D8]">Pré-ganho</span>
              <span className="font-mono tabular-nums text-[#E4E4E7]">{formatDb(eq.preamp)}</span>
            </div>
            <input
              type="range"
              min={-6}
              max={6}
              step={0.5}
              value={eq.preamp}
              disabled={!eq.enabled}
              aria-label="Pré-ganho"
              onChange={(e) => onUpdateEq({ preamp: Number(e.target.value), preset: 'custom' })}
              className="w-full accent-[#E50914] cursor-pointer"
            />
          </div>

          <div className="rounded-xl bg-[#141419] border border-white/8 px-3.5 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#D4D4D8]">Balanço L/R</span>
              <button
                type="button"
                onClick={() => onUpdateEq({ balance: 0 })}
                title="Clique para centralizar"
                className="font-mono tabular-nums text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                {balanceLabel}
              </button>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.05}
              value={eq.balance}
              aria-label="Balanço estéreo esquerda direita"
              onChange={(e) => onUpdateEq({ balance: Number(e.target.value) })}
              className="w-full accent-[#E50914] cursor-pointer"
            />
          </div>
        </div>

        {/* Crossfade & Fade-in Controls */}
        <div className="px-4 sm:px-6 pb-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#141419] border border-white/8 px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs">
              <AudioLines className={`w-3.5 h-3.5 ${crossfadeSec > 0 ? 'text-[#E50914]' : 'text-[#71717A]'}`} />
              <span className="font-medium text-[#D4D4D8]">Crossfade</span>
            </div>
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#0B0B0F] border border-white/6">
              {([0, 2, 4, 6, 8] as const).map((sec) => {
                const active = crossfadeSec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => onCrossfadeChange(sec)}
                    className={`px-2 py-1 rounded-md text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#E50914] text-white font-semibold'
                        : 'text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    {sec === 0 ? 'Off' : `${sec}s`}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#141419] border border-white/8 px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs">
              <AudioLines className={`w-3.5 h-3.5 ${fadeInSec > 0 ? 'text-[#FF4D58]' : 'text-[#71717A]'}`} />
              <span className="font-medium text-[#D4D4D8]">Fade-in</span>
            </div>
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#0B0B0F] border border-white/6">
              {([0, 1, 2, 4, 6] as const).map((sec) => {
                const active = fadeInSec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => onFadeInChange(sec)}
                    className={`px-2 py-1 rounded-md text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#E50914] text-white font-semibold'
                        : 'text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    {sec === 0 ? 'Off' : `${sec}s`}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Integrated Deck Transport */}
        <div className="px-4 sm:px-6 pb-5 pt-1 space-y-3 border-t border-white/8 bg-[#0B0B0F] rounded-b-none sm:rounded-b-2xl">
          <div className="flex items-center gap-3 pt-3 msc-range-group">
            <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA] w-10 text-right">
              {formatDuration(currentTime)}
            </span>
            <div className="relative flex-1 h-5 flex items-center">
              <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full rounded-full transition-[width] duration-75"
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
                onChange={(e) => onSeek(Number(e.target.value))}
                className="msc-range msc-range-visible absolute inset-0 w-full h-full m-0"
              />
            </div>
            <span className="font-mono text-[11px] tabular-nums text-[#A1A1AA] w-10">
              {formatDuration(duration)}
            </span>
          </div>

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
