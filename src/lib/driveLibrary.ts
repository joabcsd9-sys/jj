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
const INITIAL_COVER_RANGE_BYTES = 524288; // 512 KB initial slice
const MAX_COVER_RANGE_BYTES = 4 * 1024 * 1024; // Up to 4 MB for HD embedded covers

function getExpectedId3TagEnd(bytes: Uint8Array): number | null {
  if (bytes.length < 10) return null;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null;
  const tagSize =
    ((bytes[6] & 0x7f) << 21) |
    ((bytes[7] & 0x7f) << 14) |
    ((bytes[8] & 0x7f) << 7) |
    (bytes[9] & 0x7f);
  if (tagSize <= 0) return null;
  return 10 + tagSize;
}

export async function loadDriveAudioObjectUrl(
  accessToken: string,
  fileId: string,
  signal?: AbortSignal,
  onBlobLoaded?: (blob: Blob) => void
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
  if (onBlobLoaded) {
    onBlobLoaded(blob);
  }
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
 * Extracts original embedded album art directly from an already-downloaded audio Blob
 * (zero extra network calls, handles large HD covers & trailing MP4/M4A atoms).
 */
export async function extractDriveTrackCoverFromBlob(
  blob: Blob,
  track: MusicTrack
): Promise<{ coverDataUrl: string | null; title?: string; artist?: string; album?: string } | null> {
  if (!blob || blob.size === 0) return null;
  try {
    const fullFile = new File([blob], track.fileName, {
      type: track.mimeType || blob.type || 'audio/mpeg',
    });
    const tags = await extractAudioHeaderTags(fullFile);
    const compact = tags.coverBlob ? await blobToCompactDataUrl(tags.coverBlob, 260, 0.78) : null;
    if (track.driveFileId && compact) {
      coverDataCache.set(track.driveFileId, compact);
    }
    return {
      coverDataUrl: compact,
      title: tags.title,
      artist: tags.artist,
      album: tags.album,
    };
  } catch {
    return null;
  }
}

/**
 * Reads the embedded header of a Drive audio file (512 KB initial slice, automatically
 * expanding up to 4 MB when the ID3v2 header declares a larger HD album cover).
 * Does NOT cache null on AbortError or transient network errors.
 */
export async function fetchDriveTrackCoverLazy(
  accessToken: string,
  track: MusicTrack,
  signal?: AbortSignal
): Promise<{ coverDataUrl: string | null; title?: string; artist?: string; album?: string } | null> {
  if (!track.driveFileId) return null;
  const cached = coverDataCache.get(track.driveFileId);
  if (typeof cached === 'string' && cached.length > 0) {
    return { coverDataUrl: cached };
  }
  if (cached === null) {
    return { coverDataUrl: null };
  }

  try {
    const fileSize = track.fileSize && track.fileSize > 0 ? track.fileSize : 0;
    const firstEnd = Math.max(0, Math.min(INITIAL_COVER_RANGE_BYTES, fileSize || INITIAL_COVER_RANGE_BYTES) - 1);
    const firstRes = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(track.driveFileId)}?alt=media`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Range: `bytes=0-${firstEnd}`,
        },
        signal,
      }
    );
    if (firstRes.status === 401) throw new DriveAuthError();
    if (!firstRes.ok && firstRes.status !== 206) {
      if (firstRes.status === 404 || firstRes.status === 403) {
        coverDataCache.set(track.driveFileId, null);
      }
      return null;
    }

    const firstChunk = new Uint8Array(await firstRes.arrayBuffer());
    let headerBytes: Uint8Array<ArrayBuffer> = firstChunk;

    // If the ID3v2 tag declares a larger embedded cover than the first 512 KB, fetch the rest (up to 4 MB)
    const id3End = getExpectedId3TagEnd(firstChunk);
    const targetEnd = id3End
      ? Math.min(id3End, MAX_COVER_RANGE_BYTES, fileSize || MAX_COVER_RANGE_BYTES)
      : 0;
    if (targetEnd > firstChunk.length && firstRes.status === 206) {
      const restRes = await fetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(track.driveFileId)}?alt=media`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Range: `bytes=${firstChunk.length}-${targetEnd - 1}`,
          },
          signal,
        }
      );
      if (restRes.ok || restRes.status === 206) {
        const restChunk = new Uint8Array(await restRes.arrayBuffer());
        const combinedBuffer = new ArrayBuffer(firstChunk.length + restChunk.length);
        const combined = new Uint8Array(combinedBuffer);
        combined.set(firstChunk, 0);
        combined.set(restChunk, firstChunk.length);
        headerBytes = combined;
      }
    }

    const blob = new Blob([headerBytes], { type: track.mimeType || 'audio/mpeg' });
    const headerFile = new File([blob], track.fileName, {
      type: track.mimeType || 'audio/mpeg',
    });
    const tags = await extractAudioHeaderTags(headerFile);
    const compact = tags.coverBlob ? await blobToCompactDataUrl(tags.coverBlob, 260, 0.78) : null;

    // Only cache negative result if we actually read the full declared ID3 header
    const truncated = Boolean(id3End && headerBytes.length < id3End && (!fileSize || headerBytes.length < fileSize));
    if (compact || !truncated) {
      coverDataCache.set(track.driveFileId, compact);
    }

    return {
      coverDataUrl: compact,
      title: tags.title,
      artist: tags.artist,
      album: tags.album,
    };
  } catch (err) {
    // Do NOT poison cache on cancellation or transient failures
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    if (err instanceof DriveAuthError) return null;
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
