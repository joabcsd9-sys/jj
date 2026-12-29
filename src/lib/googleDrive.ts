import { extractAudioHeaderTags } from './audioMeta';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const AUDIO_EXT_RE = /\.(mp3|wav|flac|m4a|mp4|aac|ogg|oga|opus|webm)$/i;
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime?: string;
  parents?: string[];
  shared?: boolean;
  isFolder: boolean;
}

export class DriveAuthError extends Error {
  constructor(message = 'Sua conexão com o Google Drive expirou. Reconecte para continuar.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export class DriveAccessError extends Error {
  constructor(
    message = 'Sem permissão para ler este arquivo no Google Drive. Peça ao administrador para compartilhar a pasta como Leitor.'
  ) {
    super(message);
    this.name = 'DriveAccessError';
  }
}

function escapeDriveQuery(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function isDriveAudioItem(item: { name: string; mimeType: string }): boolean {
  if (item.mimeType === FOLDER_MIME) return false;
  if (item.mimeType.startsWith('audio/')) return true;
  if (item.mimeType === 'application/ogg' || item.mimeType === 'video/mp4') {
    return AUDIO_EXT_RE.test(item.name);
  }
  return AUDIO_EXT_RE.test(item.name);
}

function mapRawItem(raw: {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string;
  modifiedTime?: string;
  parents?: string[];
  shared?: boolean;
}): DriveItem {
  const mimeType = raw.mimeType || 'application/octet-stream';
  return {
    id: raw.id || '',
    name: raw.name || 'Sem nome',
    mimeType,
    size: raw.size ? Number(raw.size) || 0 : 0,
    modifiedTime: raw.modifiedTime,
    parents: raw.parents,
    shared: raw.shared,
    isFolder: mimeType === FOLDER_MIME,
  };
}

async function driveJsonFetch<T>(
  url: string,
  accessToken: string,
  signal?: AbortSignal
): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
  });
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  if (res.status === 403) {
    throw new DriveAccessError('O Google Drive recusou o acesso a este item. Verifique se o app tem permissão ou se a pasta está compartilhada.');
  }
  if (!res.ok) {
    throw new Error(`Não foi possível consultar o Google Drive (${res.status}).`);
  }
  return (await res.json()) as T;
}

export async function listDriveFolderContents(
  accessToken: string,
  options: {
    parentId?: string;
    sharedWithMe?: boolean;
    search?: string;
    pageSize?: number;
    signal?: AbortSignal;
  } = {}
): Promise<{ folders: DriveItem[]; audioFiles: DriveItem[] }> {
  const pageSize = Math.min(Math.max(options.pageSize || 150, 20), 200);
  const parts: string[] = ['trashed = false'];

  if (options.search && options.search.trim()) {
    const safe = escapeDriveQuery(options.search.trim());
    parts.push(`name contains '${safe}'`);
    parts.push(
      `(mimeType = '${FOLDER_MIME}' or mimeType contains 'audio/' or name contains '.mp3' or name contains '.flac' or name contains '.m4a' or name contains '.wav' or name contains '.ogg' or name contains '.opus' or name contains '.aac')`
    );
  } else if (options.sharedWithMe) {
    parts.push('sharedWithMe = true');
    parts.push(
      `(mimeType = '${FOLDER_MIME}' or mimeType contains 'audio/' or name contains '.mp3' or name contains '.flac' or name contains '.m4a' or name contains '.wav' or name contains '.ogg' or name contains '.opus' or name contains '.aac')`
    );
  } else {
    const parent = options.parentId || 'root';
    parts.push(`'${escapeDriveQuery(parent)}' in parents`);
    parts.push(
      `(mimeType = '${FOLDER_MIME}' or mimeType contains 'audio/' or name contains '.mp3' or name contains '.flac' or name contains '.m4a' or name contains '.wav' or name contains '.ogg' or name contains '.opus' or name contains '.aac')`
    );
  }

  const params = new URLSearchParams({
    q: parts.join(' and '),
    fields: 'files(id,name,mimeType,size,modifiedTime,parents,shared)',
    orderBy: 'folder,name_natural',
    pageSize: String(pageSize),
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });

  const data = await driveJsonFetch<{ files?: Array<Record<string, unknown>> }>(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
    accessToken,
    options.signal
  );

  const folders: DriveItem[] = [];
  const audioFiles: DriveItem[] = [];
  for (const raw of data.files || []) {
    const item = mapRawItem(raw as Parameters<typeof mapRawItem>[0]);
    if (!item.id) continue;
    if (item.isFolder) {
      folders.push(item);
    } else if (isDriveAudioItem(item)) {
      audioFiles.push(item);
    }
  }
  return { folders, audioFiles };
}

export async function listAllAudioInDriveFolder(
  accessToken: string,
  rootFolderId: string,
  options: { maxFiles?: number; signal?: AbortSignal } = {}
): Promise<Array<{ file: DriveItem; relativePath: string }>> {
  const maxFiles = options.maxFiles || 300;
  const collected: Array<{ file: DriveItem; relativePath: string }> = [];
  const visited = new Set<string>();
  const queue: Array<{ id: string; prefix: string }> = [{ id: rootFolderId, prefix: '' }];

  while (queue.length > 0 && collected.length < maxFiles) {
    const current = queue.shift();
    if (!current || visited.has(current.id)) continue;
    visited.add(current.id);

    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `'${escapeDriveQuery(current.id)}' in parents and trashed = false`,
        fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,parents,shared)',
        orderBy: 'folder,name_natural',
        pageSize: '200',
        includeItemsFromAllDrives: 'true',
        supportsAllDrives: 'true',
      });
      if (pageToken) params.set('pageToken', pageToken);

      const data = await driveJsonFetch<{
        nextPageToken?: string;
        files?: Array<Record<string, unknown>>;
      }>(`${DRIVE_API_BASE}/files?${params.toString()}`, accessToken, options.signal);

      for (const raw of data.files || []) {
        const item = mapRawItem(raw as Parameters<typeof mapRawItem>[0]);
        if (!item.id) continue;
        const path = current.prefix ? `${current.prefix}/${item.name}` : item.name;
        if (item.isFolder) {
          queue.push({ id: item.id, prefix: path });
        } else if (isDriveAudioItem(item) && collected.length < maxFiles) {
          collected.push({ file: item, relativePath: path });
        }
      }
      pageToken = data.nextPageToken;
    } while (pageToken && collected.length < maxFiles);
  }

  return collected;
}

/**
 * Fetches only the leading bytes of a Drive audio file (default 512 KB) to read
 * ID3/FLAC/MP4 tags and embedded original album art without downloading the full song.
 */
export async function fetchDriveAudioHeader(
  accessToken: string,
  file: DriveItem,
  maxBytes = 524288
): Promise<{
  title: string;
  artist: string;
  album: string;
  trackNumber: number;
  coverBlob: Blob | null;
}> {
  const cleanName = file.name.replace(AUDIO_EXT_RE, '').trim();
  const fallback = {
    title: cleanName || file.name,
    artist: 'Artista desconhecido',
    album: '',
    trackNumber: 0,
    coverBlob: null as Blob | null,
  };

  try {
    const end = Math.max(0, Math.min(maxBytes, file.size || maxBytes) - 1);
    const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?alt=media`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Range: `bytes=0-${end}`,
      },
    });
    if (res.status === 401) throw new DriveAuthError();
    if (!res.ok && res.status !== 206) return fallback;

    const blob = await res.blob();
    const headerFile = new File([blob], file.name, {
      type: file.mimeType || blob.type || 'audio/mpeg',
    });
    const meta = await extractAudioHeaderTags(headerFile);
    return {
      title: meta.title || fallback.title,
      artist: meta.artist || fallback.artist,
      album: meta.album || '',
      trackNumber: meta.trackNumber || 0,
      coverBlob: meta.coverBlob || null,
    };
  } catch (err) {
    if (err instanceof DriveAuthError) throw err;
    return fallback;
  }
}

export async function downloadDriveAudioBlob(
  accessToken: string,
  fileId: string,
  signal?: AbortSignal
): Promise<Blob> {
  const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
  });
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  if (res.status === 403) {
    throw new DriveAccessError(
      'Esta música não está compartilhada com a sua conta Google. Peça ao administrador para compartilhar a pasta no Google Drive.'
    );
  }
  if (res.status === 404) {
    throw new Error('Arquivo não encontrado no Google Drive. Ele pode ter sido movido ou excluído.');
  }
  if (!res.ok) {
    throw new Error(`Falha ao carregar áudio do Google Drive (${res.status}).`);
  }
  return await res.blob();
}

/* --------------------- Small In-Memory Audio Blob Cache -------------------- */
const MAX_CACHED_TRACKS = 3;
const audioUrlCache = new Map<string, string>();

export function getCachedDriveAudioUrl(fileId: string): string | null {
  const existing = audioUrlCache.get(fileId);
  if (!existing) return null;
  // Refresh LRU order
  audioUrlCache.delete(fileId);
  audioUrlCache.set(fileId, existing);
  return existing;
}

export async function loadDriveAudioObjectUrl(
  accessToken: string,
  fileId: string,
  signal?: AbortSignal
): Promise<string> {
  const cached = getCachedDriveAudioUrl(fileId);
  if (cached) return cached;

  const blob = await downloadDriveAudioBlob(accessToken, fileId, signal);
  const objectUrl = URL.createObjectURL(blob);

  if (audioUrlCache.size >= MAX_CACHED_TRACKS) {
    const oldestKey = audioUrlCache.keys().next().value;
    if (oldestKey) {
      const oldestUrl = audioUrlCache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      audioUrlCache.delete(oldestKey);
    }
  }
  audioUrlCache.set(fileId, objectUrl);
  return objectUrl;
}

export function clearDriveAudioCache(): void {
  for (const url of audioUrlCache.values()) {
    URL.revokeObjectURL(url);
  }
  audioUrlCache.clear();
}
