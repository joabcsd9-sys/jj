import { blobToCompactDataUrl, extractAudioHeaderTags } from './audioMeta';
import type { CoverKey, MusicFolder, MusicTrack } from './types';

export const TARGET_DRIVE_FOLDER_NAME = 'atualizacao0101';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const AUDIO_EXT_RE = /\.(mp3|wav|flac|m4a|mp4|aac|ogg|oga|opus|webm)$/i;
const COVER_KEYS: CoverKey[] = ['vinyl', 'acoustic', 'night', 'synth'];

export class DriveAuthError extends Error {
  constructor(message = 'Sua conexão com o Google Drive expirou. Reconecte para continuar.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export interface DriveNode {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime?: string;
}

export interface DriveLibrarySnapshot {
  rootFolderId: string;
  rootFolderName: string;
  folders: MusicFolder[];
  tracks: MusicTrack[];
}

function escapeQuery(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function isAudioNode(node: DriveNode): boolean {
  if (node.mimeType === FOLDER_MIME) return false;
  if (node.mimeType.startsWith('audio/')) return true;
  return AUDIO_EXT_RE.test(node.name);
}

function pickCoverKey(index: number): CoverKey {
  return COVER_KEYS[index % COVER_KEYS.length];
}

function parseTrackFromFileName(fileName: string): {
  title: string;
  artist: string;
  trackNumber: number;
} {
  const base = fileName.replace(AUDIO_EXT_RE, '').replace(/_/g, ' ').trim();
  let trackNumber = 0;
  let rest = base;
  const numMatch = /^(\d{1,3})\s*[-.\s]\s*(.+)$/.exec(base);
  if (numMatch) {
    trackNumber = Number.parseInt(numMatch[1], 10) || 0;
    rest = numMatch[2].trim();
  }
  const dashParts = rest.split(' - ');
  if (dashParts.length >= 2) {
    return {
      artist: dashParts[0].trim(),
      title: dashParts.slice(1).join(' - ').trim(),
      trackNumber,
    };
  }
  return {
    title: rest || base || fileName,
    artist: 'Artista desconhecido',
    trackNumber,
  };
}

async function driveJson<T>(
  url: string,
  accessToken: string,
  signal?: AbortSignal
): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
  });
  if (res.status === 401) throw new DriveAuthError();
  if (res.status === 403) {
    throw new Error('O Google Drive recusou a leitura. Permita o acesso ao Google Drive e tente novamente.');
  }
  if (!res.ok) {
    throw new Error(`Falha ao consultar o Google Drive (${res.status}).`);
  }
  return (await res.json()) as T;
}

/**
 * Finds the configured music folder inside the signed-in user's Google Drive
 * (checks My Drive, Shared with Me, and Shared Drives).
 */
export async function findAtualizacaoFolder(
  accessToken: string,
  folderNameOrSignal?: string | AbortSignal,
  maybeSignal?: AbortSignal
): Promise<DriveNode | null> {
  const folderName =
    typeof folderNameOrSignal === 'string' && folderNameOrSignal.trim()
      ? folderNameOrSignal.trim()
      : TARGET_DRIVE_FOLDER_NAME;
  const signal =
    typeof folderNameOrSignal === 'string' ? maybeSignal : folderNameOrSignal;

  const params = new URLSearchParams({
    q: `mimeType = '${FOLDER_MIME}' and trashed = false and name = '${escapeQuery(folderName)}'`,
    fields: 'files(id,name,mimeType,size,modifiedTime)',
    pageSize: '20',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });

  const data = await driveJson<{ files?: Array<Record<string, unknown>> }>(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
    accessToken,
    signal
  );

  const exact = (data.files || []).find(
    (f) => String(f.name || '').trim().toLowerCase() === folderName.toLowerCase()
  );

  if (exact && exact.id) {
    return {
      id: String(exact.id),
      name: String(exact.name || folderName),
      mimeType: FOLDER_MIME,
      size: 0,
      modifiedTime: exact.modifiedTime ? String(exact.modifiedTime) : undefined,
    };
  }

  // Secondary check with contains in case of accent/spacing variance
  const fuzzyParams = new URLSearchParams({
    q: `mimeType = '${FOLDER_MIME}' and trashed = false and name contains '${escapeQuery(folderName)}'`,
    fields: 'files(id,name,mimeType,size,modifiedTime)',
    pageSize: '20',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });
  const fuzzy = await driveJson<{ files?: Array<Record<string, unknown>> }>(
    `${DRIVE_API_BASE}/files?${fuzzyParams.toString()}`,
    accessToken,
    signal
  );

  const first = (fuzzy.files || [])[0];
  if (!first || !first.id) return null;
  return {
    id: String(first.id),
    name: String(first.name || folderName),
    mimeType: FOLDER_MIME,
    size: 0,
    modifiedTime: first.modifiedTime ? String(first.modifiedTime) : undefined,
  };
}

/**
 * Lists immediate children (folders + audio files) of a Drive folder with pagination.
 */
async function listChildren(
  accessToken: string,
  folderId: string,
  signal?: AbortSignal
): Promise<{ folders: DriveNode[]; audioFiles: DriveNode[] }> {
  const folders: DriveNode[] = [];
  const audioFiles: DriveNode[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      q: `'${escapeQuery(folderId)}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime)',
      orderBy: 'folder,name_natural',
      pageSize: '200',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const data = await driveJson<{
      nextPageToken?: string;
      files?: Array<Record<string, unknown>>;
    }>(`${DRIVE_API_BASE}/files?${params.toString()}`, accessToken, signal);

    for (const raw of data.files || []) {
      const id = String(raw.id || '');
      if (!id) continue;
      const node: DriveNode = {
        id,
        name: String(raw.name || 'Sem nome'),
        mimeType: String(raw.mimeType || 'application/octet-stream'),
        size: raw.size ? Number(raw.size) || 0 : 0,
        modifiedTime: raw.modifiedTime ? String(raw.modifiedTime) : undefined,
      };
      if (node.mimeType === FOLDER_MIME) {
        folders.push(node);
      } else if (isAudioNode(node)) {
        audioFiles.push(node);
      }
    }

    pageToken = data.nextPageToken;
  } while (pageToken);

  return { folders, audioFiles };
}

/**
 * Scans "atualizacao0101" folder by folder (up to maxFolders subfolders) so the
 * player immediately populates folders, tracks, and instant search across the whole tree.
 */
export async function scanAtualizacaoLibrary(
  accessToken: string,
  root: DriveNode,
  options: {
    maxFolders?: number;
    signal?: AbortSignal;
    onProgress?: (folderCount: number, trackCount: number) => void;
  } = {}
): Promise<DriveLibrarySnapshot> {
  const maxFolders = options.maxFolders || 120;
  const folders: MusicFolder[] = [];
  const tracks: MusicTrack[] = [];
  const visited = new Set<string>();
  const now = Date.now();

  const queue: Array<{ id: string; name: string; parentPath: string; isRoot: boolean }> = [
    { id: root.id, name: root.name, parentPath: '', isRoot: true },
  ];

  while (queue.length > 0 && visited.size < maxFolders) {
    const current = queue.shift();
    if (!current || visited.has(current.id)) continue;
    visited.add(current.id);

    const { folders: childFolders, audioFiles } = await listChildren(
      accessToken,
      current.id,
      options.signal
    );

    const folderId = `drive_${current.id}`;
    const shouldAddFolder = !current.isRoot || audioFiles.length > 0 || childFolders.length === 0;

    if (shouldAddFolder && audioFiles.length > 0) {
      const folderName = current.isRoot ? 'Músicas principais' : current.name;
      folders.push({
        id: folderId,
        name: folderName,
        description: current.parentPath || root.name || TARGET_DRIVE_FOLDER_NAME,
        coverKey: pickCoverKey(folders.length),
        driveFolderId: current.id,
        trackCount: audioFiles.length,
        totalDuration: 0,
        visibility: 'shared',
        createdAt: now,
        updatedAt: now,
      });

      audioFiles.forEach((file, idx) => {
        const parsed = parseTrackFromFileName(file.name);
        tracks.push({
          id: `trk_${file.id}`,
          folderId,
          title: parsed.title,
          artist: parsed.artist,
          album: folderName,
          fileName: file.name,
          mimeType: file.mimeType || 'audio/mpeg',
          fileSize: file.size,
          duration: 0,
          trackNumber: parsed.trackNumber || idx + 1,
          relativePath: current.parentPath ? `${current.parentPath}/${file.name}` : file.name,
          source: 'drive',
          driveFileId: file.id,
          hasCover: false,
          visibility: 'shared',
          createdAt: now - idx,
        });
      });
    } else if (!current.isRoot && childFolders.length > 0 && audioFiles.length === 0) {
      // Container folder with subfolders — still enqueue children so each music folder appears cleanly
    }

    for (const sub of childFolders) {
      if (visited.has(sub.id)) continue;
      const nextPath = current.isRoot
        ? sub.name
        : current.parentPath
          ? `${current.parentPath} / ${sub.name}`
          : sub.name;
      queue.push({ id: sub.id, name: sub.name, parentPath: nextPath, isRoot: false });
    }

    if (options.onProgress) {
      options.onProgress(folders.length, tracks.length);
    }
  }

  return {
    rootFolderId: root.id,
    rootFolderName: root.name,
    folders: folders.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    tracks,
  };
}

/* ------------------ In-memory Audio & Cover Art Caches ------------------- */
const MAX_CACHED_AUDIO = 5;
const audioBlobCache = new Map<string, string>();
const coverDataCache = new Map<string, string | null>();

export async function loadDriveAudioObjectUrl(
  accessToken: string,
  fileId: string,
  signal?: AbortSignal
): Promise<string> {
  const existing = audioBlobCache.get(fileId);
  if (existing) {
    audioBlobCache.delete(fileId);
    audioBlobCache.set(fileId, existing);
    return existing;
  }

  const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal,
  });
  if (res.status === 401) throw new DriveAuthError();
  if (res.status === 403) {
    throw new Error('Sem permissão para reproduzir este arquivo do Google Drive.');
  }
  if (res.status === 404) {
    throw new Error('Arquivo não encontrado na pasta de músicas do Google Drive.');
  }
  if (!res.ok) {
    throw new Error(`Falha ao reproduzir áudio (${res.status}).`);
  }

  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);

  if (audioBlobCache.size >= MAX_CACHED_AUDIO) {
    const oldestKey = audioBlobCache.keys().next().value;
    if (oldestKey) {
      const oldestUrl = audioBlobCache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      audioBlobCache.delete(oldestKey);
    }
  }
  audioBlobCache.set(fileId, objectUrl);
  return objectUrl;
}

/**
 * Lazily reads the first 384 KB of a Drive audio file to extract original
 * embedded album art (MP3/FLAC/M4A) and accurate ID3 tags when playing.
 */
export async function fetchDriveTrackCoverLazy(
  accessToken: string,
  track: MusicTrack,
  signal?: AbortSignal
): Promise<{ coverDataUrl: string | null; title?: string; artist?: string; album?: string } | null> {
  if (!track.driveFileId) return null;
  if (coverDataCache.has(track.driveFileId)) {
    return { coverDataUrl: coverDataCache.get(track.driveFileId) ?? null };
  }

  try {
    const maxBytes = 524288;
    const end = Math.max(0, Math.min(maxBytes, track.fileSize || maxBytes) - 1);
    const res = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(track.driveFileId)}?alt=media`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Range: `bytes=0-${end}`,
        },
        signal,
      }
    );
    if (!res.ok && res.status !== 206) {
      coverDataCache.set(track.driveFileId, null);
      return null;
    }

    const blob = await res.blob();
    const headerFile = new File([blob], track.fileName, {
      type: track.mimeType || blob.type || 'audio/mpeg',
    });
    const tags = await extractAudioHeaderTags(headerFile);
    const compact = tags.coverBlob ? await blobToCompactDataUrl(tags.coverBlob, 220, 0.75) : null;
    coverDataCache.set(track.driveFileId, compact);
    return {
      coverDataUrl: compact,
      title: tags.title,
      artist: tags.artist,
      album: tags.album,
    };
  } catch {
    coverDataCache.set(track.driveFileId, null);
    return null;
  }
}

export function clearDriveLibraryCache(): void {
  for (const url of audioBlobCache.values()) {
    URL.revokeObjectURL(url);
  }
  audioBlobCache.clear();
  coverDataCache.clear();
}
