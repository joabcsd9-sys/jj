import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytes,
  uploadBytesResumable,
} from 'firebase/storage';
import {
  auth,
  db,
  FIREBASE_PROJECT_ID,
  handleFirestoreError,
  OperationType,
  storage,
} from './firebase';
import { truncate } from './covers';
import type {
  AccessStatus,
  AppSettings,
  CoverKey,
  LocalMember,
  MusicFolder,
  MusicTrack,
  Playlist,
} from './types';

export type FirestoreCursor = QueryDocumentSnapshot<DocumentData> | null;

export interface PageResult<T> {
  items: T[];
  lastCursor: FirestoreCursor;
  hasMore: boolean;
}

export const PLAYLISTS_PAGE_SIZE = 50;
export const LIKES_PAGE_SIZE = 200;
export const ACCESS_LIST_PAGE_SIZE = 25;
export const FOLDERS_PAGE_SIZE = 50;
export const TRACKS_PAGE_SIZE = 100;

function clampPageSize(pageSize: number, maxSize: number): number {
  if (!Number.isFinite(pageSize)) return Math.min(25, maxSize);
  return Math.max(1, Math.min(Math.round(pageSize), maxSize));
}

function roundDuration(seconds: unknown): number {
  const numeric = typeof seconds === 'number' && Number.isFinite(seconds) ? seconds : 0;
  return Math.round(Math.max(0, numeric) * 100) / 100;
}

function toMillis(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Timestamp) return value.toMillis();
  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof (value as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return fallback;
}

function mapFolderDoc(data: DocumentData): MusicFolder {
  return {
    ...(data as MusicFolder),
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  };
}

function mapTrackDoc(data: DocumentData): MusicTrack {
  return {
    ...(data as MusicTrack),
    createdAt: toMillis(data.createdAt),
  };
}

function mapPlaylistDoc(data: DocumentData): Playlist {
  const now = Date.now();
  return {
    ...(data as Playlist),
    trackIds: Array.isArray(data.trackIds) ? data.trackIds : [],
    createdAt: toMillis(data.createdAt, now),
    updatedAt: toMillis(data.updatedAt, now),
  };
}

function mapMemberDoc(data: DocumentData): LocalMember {
  const now = Date.now();
  return {
    ...(data as LocalMember),
    createdAt: toMillis(data.createdAt, now),
    updatedAt: toMillis(data.updatedAt, now),
  };
}

function safeExtFromName(fileName: string, mimeType: string): string {
  const match = fileName.toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  if (match) return match[1];
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'mp3';
  if (mimeType.includes('flac')) return 'flac';
  if (mimeType.includes('mp4') || mimeType.includes('m4a')) return 'm4a';
  if (mimeType.includes('wav')) return 'wav';
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  return 'bin';
}

function safeImageExt(blob: Blob): string {
  if (blob.type === 'image/png') return 'png';
  if (blob.type === 'image/webp') return 'webp';
  return 'jpg';
}

export function mapStorageError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  switch (code) {
    case 'storage/unauthorized':
      return `Upload bloqueado pelas regras do Firebase Storage (projeto ${FIREBASE_PROJECT_ID}). Publique as regras do arquivo storage.rules no painel Storage → Rules.`;
    case 'storage/bucket-not-found':
    case 'storage/no-default-bucket':
      return `O Firebase Storage ainda não foi ativado no projeto ${FIREBASE_PROJECT_ID}. Ative em Build → Storage no Firebase Console.`;
    case 'storage/quota-exceeded':
      return 'Espaço do Firebase Storage esgotado.';
    case 'storage/canceled':
      return 'Envio cancelado.';
    case 'storage/retry-limit-exceeded':
      return 'Conexão instável durante o envio. Tente novamente.';
    default:
      if (err instanceof Error && err.message.includes('CORS')) {
        return `Configure o CORS/regras do Firebase Storage no projeto ${FIREBASE_PROJECT_ID} para enviar pelo navegador.`;
      }
      return code
        ? `Falha no armazenamento em nuvem (${code}).`
        : 'Falha ao enviar o arquivo para o app.';
  }
}

/* -------------------------------------------------------------------------- */
/*                   Shared Catalog Queries (legacy/optional)                 */
/* -------------------------------------------------------------------------- */

export async function fetchFoldersPage(
  pageSize = FOLDERS_PAGE_SIZE,
  cursor: FirestoreCursor = null
): Promise<PageResult<MusicFolder>> {
  const safeSize = clampPageSize(pageSize, FOLDERS_PAGE_SIZE);
  const path = 'folders';
  const baseConstraints = [
    where('visibility', '==', 'shared'),
    orderBy('updatedAt', 'desc'),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(safeSize + 1),
  ];
  try {
    const snap = await getDocs(query(collection(db, path), ...baseConstraints));
    const hasMore = snap.docs.length > safeSize;
    const pageDocs = hasMore ? snap.docs.slice(0, safeSize) : snap.docs;
    return {
      items: pageDocs.map((d) => mapFolderDoc(d.data())),
      lastCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : cursor,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchTracksPage(
  pageSize = TRACKS_PAGE_SIZE,
  cursor: FirestoreCursor = null
): Promise<PageResult<MusicTrack>> {
  const safeSize = clampPageSize(pageSize, TRACKS_PAGE_SIZE);
  const path = 'tracks';
  const baseConstraints = [
    where('visibility', '==', 'shared'),
    orderBy('createdAt', 'desc'),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(safeSize + 1),
  ];
  try {
    const snap = await getDocs(query(collection(db, path), ...baseConstraints));
    const hasMore = snap.docs.length > safeSize;
    const pageDocs = hasMore ? snap.docs.slice(0, safeSize) : snap.docs;
    return {
      items: pageDocs.map((d) => mapTrackDoc(d.data())),
      lastCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : cursor,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/* -------------------------------------------------------------------------- */
/*                  Personal Playlists & Likes (per-user)                     */
/* -------------------------------------------------------------------------- */

/**
 * Live subscription to the most recent page of a user's personal playlists.
 * Uses the automatic single-field index on `updatedAt` (path-bound owner rule).
 */
export function subscribeUserPlaylists(
  uid: string,
  onData: (playlists: Playlist[], meta: { lastCursor: FirestoreCursor; hasMore: boolean }) => void,
  pageSize = PLAYLISTS_PAGE_SIZE
): () => void {
  const safeSize = clampPageSize(pageSize, PLAYLISTS_PAGE_SIZE);
  const path = `users/${uid}/playlists`;
  const q = query(
    collection(db, path),
    orderBy('updatedAt', 'desc'),
    limit(safeSize + 1)
  );
  return onSnapshot(
    q,
    (snap) => {
      const hasMore = snap.docs.length > safeSize;
      const pageDocs = hasMore ? snap.docs.slice(0, safeSize) : snap.docs;
      onData(
        pageDocs.map((d) => mapPlaylistDoc(d.data())),
        {
          lastCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
          hasMore,
        }
      );
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

/**
 * Loads older playlist pages on demand using a Firestore document cursor.
 */
export async function fetchUserPlaylistsPage(
  uid: string,
  cursor: FirestoreCursor,
  pageSize = PLAYLISTS_PAGE_SIZE
): Promise<PageResult<Playlist>> {
  const safeSize = clampPageSize(pageSize, PLAYLISTS_PAGE_SIZE);
  const path = `users/${uid}/playlists`;
  try {
    const q = query(
      collection(db, path),
      orderBy('updatedAt', 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(safeSize + 1)
    );
    const snap = await getDocs(q);
    const hasMore = snap.docs.length > safeSize;
    const pageDocs = hasMore ? snap.docs.slice(0, safeSize) : snap.docs;
    return {
      items: pageDocs.map((d) => mapPlaylistDoc(d.data())),
      lastCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : cursor,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/**
 * Paginated one-time read of a user's liked track IDs (replaces a 1,000-doc live listener).
 * Uses the automatic single-field index on `createdAt` (path-bound owner rule).
 */
export async function fetchUserLikesPage(
  uid: string,
  cursor: FirestoreCursor = null,
  pageSize = LIKES_PAGE_SIZE
): Promise<PageResult<string>> {
  const safeSize = clampPageSize(pageSize, LIKES_PAGE_SIZE);
  const path = `users/${uid}/likes`;
  try {
    const q = query(
      collection(db, path),
      orderBy('createdAt', 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(safeSize + 1)
    );
    const snap = await getDocs(q);
    const hasMore = snap.docs.length > safeSize;
    const pageDocs = hasMore ? snap.docs.slice(0, safeSize) : snap.docs;
    return {
      items: pageDocs.map((d) => d.id),
      lastCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : cursor,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/* -------------------------------------------------------------------------- */
/*                     Admin-Only Access List (paginated)                     */
/* -------------------------------------------------------------------------- */

export async function fetchAccessListPage(
  cursor: FirestoreCursor = null,
  pageSize = ACCESS_LIST_PAGE_SIZE,
  statusFilter?: AccessStatus
): Promise<PageResult<LocalMember>> {
  const safeSize = clampPageSize(pageSize, 100);
  const path = 'accessList';
  try {
    const q = query(
      collection(db, path),
      ...(statusFilter ? [where('status', '==', statusFilter)] : []),
      orderBy('updatedAt', 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(safeSize + 1)
    );
    const snap = await getDocs(q);
    const hasMore = snap.docs.length > safeSize;
    const pageDocs = hasMore ? snap.docs.slice(0, safeSize) : snap.docs;
    return {
      items: pageDocs.map((d) => mapMemberDoc(d.data())),
      lastCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : cursor,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/* -------------------------------------------------------------------------- */
/*                                  Storage                                   */
/* -------------------------------------------------------------------------- */

export async function uploadFolderCover(
  folderId: string,
  blob: Blob
): Promise<{ coverUrl: string; coverPath: string }> {
  const ext = safeImageExt(blob);
  const coverPath = `covers/folder_${folderId}.${ext}`;
  const fileRef = storageRef(storage, coverPath);
  await uploadBytes(fileRef, blob, {
    contentType: blob.type || 'image/jpeg',
    cacheControl: 'public,max-age=31536000',
  });
  const coverUrl = await getDownloadURL(fileRef);
  return { coverUrl, coverPath };
}

async function safeDeleteStoragePath(path: string | undefined): Promise<void> {
  if (!path) return;
  try {
    await deleteObject(storageRef(storage, path));
  } catch {
    // Ignore missing/already-deleted objects
  }
}

/* -------------------------------------------------------------------------- */
/*                       Folders & Tracks (atomic writes)                     */
/* -------------------------------------------------------------------------- */

export async function createCloudFolder(
  folder: Omit<MusicFolder, 'visibility' | 'createdByUid'>
): Promise<MusicFolder> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Faça login como administrador para criar pastas.');
  const payload = {
    id: folder.id,
    name: truncate(folder.name, 120),
    description: truncate(folder.description, 300),
    coverKey: folder.coverKey,
    ...(folder.coverUrl ? { coverUrl: truncate(folder.coverUrl, 1200) } : {}),
    ...(folder.coverDataUrl ? { coverDataUrl: folder.coverDataUrl } : {}),
    ...(folder.coverPath ? { coverPath: truncate(folder.coverPath, 240) } : {}),
    ...(folder.coverTrackId ? { coverTrackId: truncate(folder.coverTrackId, 128) } : {}),
    ...(folder.driveFolderId ? { driveFolderId: truncate(folder.driveFolderId, 120) } : {}),
    trackCount: Math.max(0, Math.round(folder.trackCount)),
    totalDuration: Math.max(0, folder.totalDuration),
    visibility: 'shared' as const,
    createdByUid: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const path = `folders/${payload.id}`;
  try {
    await setDoc(doc(db, 'folders', payload.id), payload);
    const now = Date.now();
    return { ...payload, createdAt: now, updatedAt: now };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCloudFolder(
  folderId: string,
  patch: Partial<
    Pick<
      MusicFolder,
      | 'name'
      | 'description'
      | 'coverKey'
      | 'coverUrl'
      | 'coverDataUrl'
      | 'coverPath'
      | 'coverTrackId'
      | 'driveFolderId'
      | 'trackCount'
      | 'totalDuration'
    >
  >
): Promise<void> {
  const path = `folders/${folderId}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.name !== undefined) clean.name = truncate(patch.name, 120);
  if (patch.description !== undefined) clean.description = truncate(patch.description, 300);
  if (patch.coverKey !== undefined) clean.coverKey = patch.coverKey;
  if (patch.coverUrl !== undefined) clean.coverUrl = truncate(patch.coverUrl, 1200);
  if (patch.coverDataUrl !== undefined) clean.coverDataUrl = patch.coverDataUrl;
  if (patch.coverPath !== undefined) clean.coverPath = truncate(patch.coverPath, 240);
  if (patch.coverTrackId !== undefined) clean.coverTrackId = truncate(patch.coverTrackId, 128);
  if (patch.driveFolderId !== undefined) clean.driveFolderId = truncate(patch.driveFolderId, 120);
  if (patch.trackCount !== undefined) clean.trackCount = Math.max(0, Math.round(patch.trackCount));
  if (patch.totalDuration !== undefined) clean.totalDuration = roundDuration(patch.totalDuration);
  if (Object.keys(clean).length <= 1) return;
  try {
    await updateDoc(doc(db, 'folders', folderId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createDriveTrack(params: {
  trackId: string;
  folderId: string;
  driveFileId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  title: string;
  artist: string;
  album: string;
  duration?: number;
  trackNumber: number;
  relativePath: string;
  coverDataUrl?: string | null;
}): Promise<MusicTrack> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Faça login como administrador para adicionar músicas.');

  const safeDuration = roundDuration(params.duration);

  const trackPayload = {
    id: params.trackId,
    folderId: params.folderId,
    title: truncate(params.title || params.fileName, 180),
    artist: truncate(params.artist || 'Artista desconhecido', 140),
    album: truncate(params.album, 140),
    fileName: truncate(params.fileName, 240),
    mimeType: truncate(params.mimeType || 'audio/mpeg', 80),
    fileSize: Math.max(0, params.fileSize || 0),
    duration: safeDuration,
    trackNumber: Math.max(0, Math.round(params.trackNumber || 0)),
    relativePath: truncate(params.relativePath, 300),
    source: 'drive' as const,
    driveFileId: truncate(params.driveFileId, 120),
    hasCover: Boolean(params.coverDataUrl),
    visibility: 'shared' as const,
    uploadedByUid: uid,
    createdAt: serverTimestamp(),
  };

  const path = `tracks/${trackPayload.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'tracks', trackPayload.id), trackPayload);
    batch.update(doc(db, 'folders', params.folderId), {
      trackCount: increment(1),
      totalDuration: increment(safeDuration),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { ...trackPayload, createdAt: Date.now() };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function uploadTrackToCloud(params: {
  trackId: string;
  folderId: string;
  file: File;
  title: string;
  artist: string;
  album: string;
  duration: number;
  trackNumber: number;
  relativePath: string;
  coverBlob?: Blob | null;
  onProgress: (pct: number) => void;
}): Promise<MusicTrack> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Faça login como administrador para enviar músicas.');

  const audioExt = safeExtFromName(params.file.name, params.file.type || '');
  const audioPath = `audio/${params.trackId}.${audioExt}`;
  const audioFileRef = storageRef(storage, audioPath);

  const audioUrl = await new Promise<string>((resolve, reject) => {
    const task = uploadBytesResumable(audioFileRef, params.file, {
      contentType: params.file.type || 'audio/mpeg',
      cacheControl: 'public,max-age=31536000',
    });
    task.on(
      'state_changed',
      (snap) => {
        if (snap.totalBytes > 0) {
          const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 85);
          params.onProgress(Math.max(5, Math.min(85, pct)));
        }
      },
      (err) => reject(err),
      async () => {
        try {
          resolve(await getDownloadURL(task.snapshot.ref));
        } catch (err) {
          reject(err);
        }
      }
    );
  });

  let coverUrl = '';
  let coverPath = '';
  if (params.coverBlob) {
    try {
      const cExt = safeImageExt(params.coverBlob);
      coverPath = `covers/${params.trackId}.${cExt}`;
      const cRef = storageRef(storage, coverPath);
      await uploadBytes(cRef, params.coverBlob, {
        contentType: params.coverBlob.type || 'image/jpeg',
        cacheControl: 'public,max-age=31536000',
      });
      coverUrl = await getDownloadURL(cRef);
    } catch {
      coverUrl = '';
      coverPath = '';
    }
  }

  params.onProgress(94);

  const safeDuration = roundDuration(params.duration);
  const trackPayload = {
    id: params.trackId,
    folderId: params.folderId,
    title: truncate(params.title || params.file.name, 180),
    artist: truncate(params.artist || 'Artista desconhecido', 140),
    album: truncate(params.album, 140),
    fileName: truncate(params.file.name, 240),
    mimeType: truncate(params.file.type || 'audio/mpeg', 80),
    fileSize: params.file.size,
    duration: safeDuration,
    trackNumber: Math.max(0, Math.round(params.trackNumber || 0)),
    relativePath: truncate(params.relativePath, 300),
    source: 'cloud' as const,
    audioUrl: truncate(audioUrl, 1200),
    audioPath: truncate(audioPath, 240),
    ...(coverUrl ? { coverUrl: truncate(coverUrl, 1200), coverPath: truncate(coverPath, 240) } : {}),
    hasCover: Boolean(coverUrl),
    visibility: 'shared' as const,
    uploadedByUid: uid,
    createdAt: serverTimestamp(),
  };

  const path = `tracks/${trackPayload.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'tracks', trackPayload.id), trackPayload);
    batch.update(doc(db, 'folders', params.folderId), {
      trackCount: increment(1),
      totalDuration: increment(safeDuration),
      ...(coverUrl ? { coverUrl: truncate(coverUrl, 1200), coverTrackId: trackPayload.id } : {}),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    params.onProgress(100);
    return { ...trackPayload, createdAt: Date.now() };
  } catch (err) {
    await safeDeleteStoragePath(audioPath);
    await safeDeleteStoragePath(coverPath);
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteCloudTrack(track: MusicTrack): Promise<void> {
  const path = `tracks/${track.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'tracks', track.id));
    batch.update(doc(db, 'folders', track.folderId), {
      trackCount: increment(-1),
      totalDuration: increment(-roundDuration(track.duration)),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }

  await safeDeleteStoragePath(track.audioPath);
  await safeDeleteStoragePath(track.coverPath);
}

export async function deleteCloudFolder(
  folder: MusicFolder,
  folderTracks: MusicTrack[]
): Promise<void> {
  if (folderTracks.length === 0) {
    try {
      await deleteDoc(doc(db, 'folders', folder.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `folders/${folder.id}`);
    }
  } else {
    // Delete tracks in chunks of 400 and delete the folder doc atomically in the last chunk
    for (let i = 0; i < folderTracks.length; i += 400) {
      const chunk = folderTracks.slice(i, i + 400);
      const isLastChunk = i + 400 >= folderTracks.length;
      const batch = writeBatch(db);
      for (const t of chunk) {
        batch.delete(doc(db, 'tracks', t.id));
      }
      if (isLastChunk) {
        batch.delete(doc(db, 'folders', folder.id));
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `folders/${folder.id}`);
      }
    }
  }

  await safeDeleteStoragePath(folder.coverPath);
  await Promise.all(
    folderTracks.flatMap((t) => [
      safeDeleteStoragePath(t.audioPath),
      safeDeleteStoragePath(t.coverPath),
    ])
  );
}

/* -------------------------------------------------------------------------- */
/*                       Personal Playlists & Likes                           */
/* -------------------------------------------------------------------------- */

export async function createCloudPlaylist(
  uid: string,
  playlist: Pick<Playlist, 'id' | 'name' | 'description' | 'coverKey'>
): Promise<Playlist> {
  const path = `users/${uid}/playlists/${playlist.id}`;
  const payload = {
    id: playlist.id,
    ownerUid: uid,
    name: truncate(playlist.name, 120),
    description: truncate(playlist.description, 300),
    coverKey: playlist.coverKey,
    trackIds: [] as string[],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'users', uid, 'playlists', playlist.id), payload);
    const now = Date.now();
    return { ...payload, createdAt: now, updatedAt: now };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCloudPlaylistMetadata(
  uid: string,
  playlistId: string,
  patch: { name: string; description: string; coverKey: CoverKey }
): Promise<void> {
  const path = `users/${uid}/playlists/${playlistId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'playlists', playlistId), {
      name: truncate(patch.name, 120),
      description: truncate(patch.description, 300),
      coverKey: patch.coverKey,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function addTrackToCloudPlaylist(
  uid: string,
  playlistId: string,
  trackId: string
): Promise<void> {
  const path = `users/${uid}/playlists/${playlistId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'playlists', playlistId), {
      trackIds: arrayUnion(trackId),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeTrackFromCloudPlaylist(
  uid: string,
  playlistId: string,
  trackId: string
): Promise<void> {
  const path = `users/${uid}/playlists/${playlistId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'playlists', playlistId), {
      trackIds: arrayRemove(trackId),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCloudPlaylist(uid: string, playlistId: string): Promise<void> {
  const path = `users/${uid}/playlists/${playlistId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'playlists', playlistId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function setCloudTrackLiked(
  uid: string,
  trackId: string,
  liked: boolean
): Promise<void> {
  const path = `users/${uid}/likes/${trackId}`;
  try {
    if (liked) {
      await setDoc(doc(db, 'users', uid, 'likes', trackId), {
        trackId,
        ownerUid: uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(doc(db, 'users', uid, 'likes', trackId));
    }
  } catch (err) {
    handleFirestoreError(err, liked ? OperationType.CREATE : OperationType.DELETE, path);
  }
}

/* -------------------------------------------------------------------------- */
/*                          Admin-Only Access List                            */
/* -------------------------------------------------------------------------- */

export async function createCloudMember(
  member: Omit<LocalMember, 'createdAt' | 'updatedAt'>
): Promise<LocalMember> {
  const path = `accessList/${member.id}`;
  const payload = {
    id: member.id,
    email: truncate(member.email.toLowerCase(), 200),
    displayName: truncate(member.displayName, 120),
    note: truncate(member.note, 160),
    role: member.role,
    status: member.status,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'accessList', member.id), payload);
    const now = Date.now();
    return { ...payload, createdAt: now, updatedAt: now };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCloudMember(
  memberId: string,
  patch: { displayName?: string; note?: string; status: AccessStatus }
): Promise<void> {
  const path = `accessList/${memberId}`;
  const clean: Record<string, unknown> = {
    status: patch.status,
    updatedAt: serverTimestamp(),
  };
  if (patch.displayName !== undefined) clean.displayName = truncate(patch.displayName, 120);
  if (patch.note !== undefined) clean.note = truncate(patch.note, 160);
  try {
    await updateDoc(doc(db, 'accessList', memberId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCloudMember(memberId: string): Promise<void> {
  const path = `accessList/${memberId}`;
  try {
    await deleteDoc(doc(db, 'accessList', memberId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/* -------------------------------------------------------------------------- */
/*                     App Contact Settings (settings/app)                    */
/* -------------------------------------------------------------------------- */

export const DEFAULT_APP_SETTINGS: AppSettings = {
  driveFolderName: 'atualizacao0101',
  contactName: '',
  contactWhatsapp: '',
  contactInstagram: '',
  contactLink: '',
  missingFolderMessage:
    'Não encontramos a pasta de músicas no Google Drive desta conta. Entre em contato para adquirir a pasta e liberar todas as músicas no Mscplay.',
  updatedAt: 0,
};

function mapAppSettings(d: DocumentData | undefined): AppSettings {
  if (!d) return DEFAULT_APP_SETTINGS;
  const folderName =
    typeof d.driveFolderName === 'string' && d.driveFolderName.trim()
      ? d.driveFolderName.trim()
      : 'atualizacao0101';
  return {
    driveFolderName: folderName,
    contactName: typeof d.contactName === 'string' ? d.contactName : '',
    contactWhatsapp: typeof d.contactWhatsapp === 'string' ? d.contactWhatsapp : '',
    contactInstagram: typeof d.contactInstagram === 'string' ? d.contactInstagram : '',
    contactLink: typeof d.contactLink === 'string' ? d.contactLink : '',
    missingFolderMessage:
      typeof d.missingFolderMessage === 'string' && d.missingFolderMessage.trim()
        ? d.missingFolderMessage
        : DEFAULT_APP_SETTINGS.missingFolderMessage,
    updatedAt: toMillis(d.updatedAt),
  };
}

const APP_SETTINGS_CACHE_KEY = 'mscplay_contact_cache_v1';

function writeCachedAppSettings(settings: AppSettings): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(APP_SETTINGS_CACHE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function readCachedAppSettings(): AppSettings {
  if (typeof window === 'undefined') return DEFAULT_APP_SETTINGS;
  try {
    const raw = localStorage.getItem(APP_SETTINGS_CACHE_KEY);
    if (!raw) return DEFAULT_APP_SETTINGS;
    return mapAppSettings(JSON.parse(raw) as DocumentData);
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

/**
 * One-time read of `settings/app` (replaces a permanent real-time listener).
 */
export async function fetchAppSettings(): Promise<AppSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'app'));
    const mapped = snap.exists() ? mapAppSettings(snap.data()) : DEFAULT_APP_SETTINGS;
    if (snap.exists()) writeCachedAppSettings(mapped);
    return mapped;
  } catch (err) {
    console.warn('Could not load settings/app; using defaults.', err);
    return readCachedAppSettings();
  }
}

export async function saveAppSettings(
  settings: Omit<AppSettings, 'updatedAt'>
): Promise<AppSettings> {
  const path = 'settings/app';
  const rawLink = settings.contactLink.trim();
  const safeLink = rawLink && rawLink.startsWith('https://') ? truncate(rawLink, 500) : '';
  const folderName = truncate((settings.driveFolderName || '').trim() || 'atualizacao0101', 120);
  const safeWhatsapp = truncate(
    settings.contactWhatsapp.replace(/[^0-9+\-()\s]/g, '').trim(),
    40
  );
  const payload = {
    driveFolderName: folderName,
    contactName: truncate(settings.contactName.trim(), 120),
    contactWhatsapp: safeWhatsapp,
    contactInstagram: truncate(settings.contactInstagram.trim(), 80),
    contactLink: safeLink,
    missingFolderMessage: truncate(
      settings.missingFolderMessage.trim() || DEFAULT_APP_SETTINGS.missingFolderMessage,
      500
    ),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'settings', 'app'), payload);
    const saved = { ...payload, updatedAt: Date.now() };
    writeCachedAppSettings(saved);
    return saved;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
