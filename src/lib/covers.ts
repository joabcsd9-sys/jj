import type { CoverKey } from './types';

export const COVER_OPTIONS: { key: CoverKey; label: string; src: string; tint: string }[] = [
  {
    key: 'vinyl',
    label: 'Vinil',
    src: '/src/assets/images/cover_default_vinyl_1798496948483.jpg',
    tint: '#321216',
  },
  {
    key: 'acoustic',
    label: 'Analógico',
    src: '/src/assets/images/cover_acoustic_warm_1798496948736.jpg',
    tint: '#3a1a14',
  },
  {
    key: 'night',
    label: 'Noturno',
    src: '/src/assets/images/cover_night_drive_1798496949208.jpg',
    tint: '#29151c',
  },
  {
    key: 'synth',
    label: 'Sintetizador',
    src: '/src/assets/images/cover_electronic_synth_1798496948685.jpg',
    tint: '#2e1114',
  },
  {
    key: 'liked',
    label: 'Rubi',
    src: '/src/assets/images/cover_liked_mosaic_1798496948496.jpg',
    tint: '#450a12',
  },
];

export function getCoverSrc(key?: CoverKey): string {
  return COVER_OPTIONS.find((c) => c.key === key)?.src || COVER_OPTIONS[0].src;
}

export function getCoverTint(key?: CoverKey): string {
  return COVER_OPTIONS.find((c) => c.key === key)?.tint || '#321216';
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatTotalDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 min';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (hours > 0) {
    return `${hours} h ${mins} min`;
  }
  return `${Math.max(1, mins)} min`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function createSafeId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 18);
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function getGreetingPtBr(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Bom dia';
  if (hour >= 12 && hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

export function truncate(str: string, max: number): string {
  return str.length > max ? str.slice(0, max) : str;
}

export function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}
