import {
  collection,
  deleteDoc,
  doc,
  increment,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytes,
  uploadBytesResumable,
} from 'firebase/storage';
import { auth, db, FIREBASE_PROJECT_ID, handleFirestoreError, OperationType, storage } from './firebase';
import { truncate } from './covers';
import type { AppSettings, LocalMember, MusicFolder, MusicTrack, Playlist } from './types';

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
/*                               Subscriptions                                */
/* -------------------------------------------------------------------------- */

export function subscribeFolders(
  onData: (folders: MusicFolder[]) => void,
  onError?: (message: string) => void
): () => void {
  const path = 'folders';
  const q = query(collection(db, path), where('visibility', '==', 'shared'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as MusicFolder)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      onData(list);
    },
    (err) => {
      if (onError) onError('Erro ao carregar pastas do servidor.');
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeTracks(
  onData: (tracks: MusicTrack[]) => void,
  onError?: (message: string) => void
): () => void {
  const path = 'tracks';
  const q = query(collection(db, path), where('visibility', '==', 'shared'), limit(1000));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as MusicTrack)
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      onData(list);
    },
    (err) => {
      if (onError) onError('Erro ao carregar músicas do servidor.');
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeUserPlaylists(
  uid: string,
  onData: (playlists: Playlist[]) => void
): () => void {
  const path = `users/${uid}/playlists`;
  const q = query(collection(db, path), where('ownerUid', '==', uid), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as Playlist)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      onData(list);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeUserLikes(
  uid: string,
  onData: (likedIds: string[]) => void
): () => void {
  const path = `users/${uid}/likes`;
  const q = query(collection(db, path), where('ownerUid', '==', uid), limit(1000));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.id));
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeAccessList(onData: (members: LocalMember[]) => void): () => void {
  const path = 'accessList';
  const q = query(collection(db, path), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as LocalMember)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      onData(list);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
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
/*                             Folders & Tracks                               */
/* -------------------------------------------------------------------------- */

export async function createCloudFolder(folder: Omit<MusicFolder, 'visibility' | 'createdByUid'>): Promise<MusicFolder> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Faça login como administrador para criar pastas.');
  const payload: MusicFolder = {
    id: folder.id,
    name: truncate(folder.name, 120),
    description: truncate(folder.description, 300),
    coverKey: folder.coverKey,
    ...(folder.coverUrl ? { coverUrl: truncate(folder.coverUrl, 1200) } : {}),
    ...(folder.coverDataUrl ? { coverDataUrl: folder.coverDataUrl } : {}),
    ...(folder.coverPath ? { coverPath: truncate(folder.coverPath, 240) } : {}),
    ...(folder.coverTrackId ? { coverTrackId: truncate(folder.coverTrackId, 80) } : {}),
    ...(folder.driveFolderId ? { driveFolderId: truncate(folder.driveFolderId, 120) } : {}),
    trackCount: Math.max(0, Math.round(folder.trackCount)),
    totalDuration: Math.max(0, folder.totalDuration),
    visibility: 'shared',
    createdByUid: uid,
    createdAt: folder.createdAt,
    updatedAt: folder.updatedAt,
  };
  const path = `folders/${payload.id}`;
  try {
    await setDoc(doc(db, 'folders', payload.id), payload);
    return payload;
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
  const clean: Record<string, unknown> = { updatedAt: Date.now() };
  if (patch.name !== undefined) clean.name = truncate(patch.name, 120);
  if (patch.description !== undefined) clean.description = truncate(patch.description, 300);
  if (patch.coverKey !== undefined) clean.coverKey = patch.coverKey;
  if (patch.coverUrl !== undefined) clean.coverUrl = truncate(patch.coverUrl, 1200);
  if (patch.coverDataUrl !== undefined) clean.coverDataUrl = patch.coverDataUrl;
  if (patch.coverPath !== undefined) clean.coverPath = truncate(patch.coverPath, 240);
  if (patch.coverTrackId !== undefined) clean.coverTrackId = truncate(patch.coverTrackId, 80);
  if (patch.driveFolderId !== undefined) clean.driveFolderId = truncate(patch.driveFolderId, 120);
  if (patch.trackCount !== undefined) clean.trackCount = Math.max(0, Math.round(patch.trackCount));
  if (patch.totalDuration !== undefined) clean.totalDuration = Math.max(0, patch.totalDuration);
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

  const safeCover =
    params.coverDataUrl && params.coverDataUrl.length <= 120000
      ? params.coverDataUrl
      : '';

  const track: MusicTrack = {
    id: params.trackId,
    folderId: params.folderId,
    title: truncate(params.title || params.fileName, 180),
    artist: truncate(params.artist || 'Artista desconhecido', 140),
    album: truncate(params.album, 140),
    fileName: truncate(params.fileName, 240),
    mimeType: truncate(params.mimeType || 'audio/mpeg', 80),
    fileSize: Math.max(0, params.fileSize || 0),
    duration: Math.max(0, Number.isFinite(params.duration) ? Number(params.duration) : 0),
    trackNumber: Math.max(0, Math.round(params.trackNumber || 0)),
    relativePath: truncate(params.relativePath, 300),
    source: 'drive',
    driveFileId: truncate(params.driveFileId, 120),
    ...(safeCover ? { coverDataUrl: safeCover } : {}),
    hasCover: Boolean(safeCover),
    visibility: 'shared',
    uploadedByUid: uid,
    createdAt: Date.now(),
  };

  const path = `tracks/${track.id}`;
  try {
    await setDoc(doc(db, 'tracks', track.id), track);
    return track;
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

  const track: MusicTrack = {
    id: params.trackId,
    folderId: params.folderId,
    title: truncate(params.title || params.file.name, 180),
    artist: truncate(params.artist || 'Artista desconhecido', 140),
    album: truncate(params.album, 140),
    fileName: truncate(params.file.name, 240),
    mimeType: truncate(params.file.type || 'audio/mpeg', 80),
    fileSize: params.file.size,
    duration: Math.max(0, Number.isFinite(params.duration) ? params.duration : 0),
    trackNumber: Math.max(0, Math.round(params.trackNumber || 0)),
    relativePath: truncate(params.relativePath, 300),
    audioUrl: truncate(audioUrl, 1200),
    audioPath: truncate(audioPath, 240),
    ...(coverUrl ? { coverUrl: truncate(coverUrl, 1200), coverPath: truncate(coverPath, 240) } : {}),
    hasCover: Boolean(coverUrl),
    visibility: 'shared',
    uploadedByUid: uid,
    createdAt: Date.now(),
  };

  const path = `tracks/${track.id}`;
  try {
    await setDoc(doc(db, 'tracks', track.id), track);
    params.onProgress(100);
    return track;
  } catch (err) {
    // Cleanup uploaded files if Firestore write fails
    await safeDeleteStoragePath(audioPath);
    await safeDeleteStoragePath(coverPath);
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function incrementFolderStats(
  folderId: string,
  addedCount: number,
  addedDuration: number,
  coverUrl?: string,
  coverTrackId?: string,
  coverDataUrl?: string
): Promise<void> {
  const path = `folders/${folderId}`;
  const patch: Record<string, unknown> = {
    trackCount: increment(addedCount),
    totalDuration: increment(addedDuration),
    updatedAt: Date.now(),
  };
  if (coverUrl) patch.coverUrl = truncate(coverUrl, 1200);
  if (coverDataUrl && coverDataUrl.length <= 120000) patch.coverDataUrl = coverDataUrl;
  if (coverTrackId) patch.coverTrackId = truncate(coverTrackId, 80);
  try {
    await updateDoc(doc(db, 'folders', folderId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCloudTrack(track: MusicTrack): Promise<void> {
  const path = `tracks/${track.id}`;
  try {
    await deleteDoc(doc(db, 'tracks', track.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }

  await safeDeleteStoragePath(track.audioPath);
  await safeDeleteStoragePath(track.coverPath);

  try {
    await updateDoc(doc(db, 'folders', track.folderId), {
      trackCount: increment(-1),
      totalDuration: increment(-Math.max(0, track.duration || 0)),
      updatedAt: Date.now(),
    });
  } catch {
    // Folder might already be deleted
  }
}

export async function deleteCloudFolder(
  folder: MusicFolder,
  folderTracks: MusicTrack[]
): Promise<void> {
  // Delete track docs in chunks of 400
  for (let i = 0; i < folderTracks.length; i += 400) {
    const batch = writeBatch(db);
    for (const t of folderTracks.slice(i, i + 400)) {
      batch.delete(doc(db, 'tracks', t.id));
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `folders/${folder.id}`);
    }
  }

  try {
    await deleteDoc(doc(db, 'folders', folder.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `folders/${folder.id}`);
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

export async function saveCloudPlaylist(uid: string, playlist: Playlist): Promise<void> {
  const path = `users/${uid}/playlists/${playlist.id}`;
  const payload: Playlist = {
    id: playlist.id,
    ownerUid: uid,
    name: truncate(playlist.name, 120),
    description: truncate(playlist.description, 300),
    coverKey: playlist.coverKey,
    trackIds: playlist.trackIds.slice(0, 100),
    createdAt: playlist.createdAt,
    updatedAt: playlist.updatedAt,
  };
  try {
    await setDoc(doc(db, 'users', uid, 'playlists', playlist.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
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
        createdAt: Date.now(),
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

export async function saveCloudMember(member: LocalMember): Promise<void> {
  const path = `accessList/${member.id}`;
  const payload: LocalMember = {
    id: member.id,
    email: truncate(member.email.toLowerCase(), 200),
    displayName: truncate(member.displayName, 120),
    note: truncate(member.note, 160),
    role: member.role,
    status: member.status,
    createdAt: member.createdAt,
    updatedAt: member.updatedAt,
  };
  try {
    await setDoc(doc(db, 'accessList', member.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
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

export function subscribeAppSettings(onData: (settings: AppSettings) => void): () => void {
  return onSnapshot(
    doc(db, 'settings', 'app'),
    (snap) => {
      if (!snap.exists()) {
        onData(DEFAULT_APP_SETTINGS);
        return;
      }
      const d = snap.data() as Partial<AppSettings>;
      const folderName = (d.driveFolderName || '').trim() || 'atualizacao0101';
      onData({
        driveFolderName: folderName,
        contactName: d.contactName || '',
        contactWhatsapp: d.contactWhatsapp || '',
        contactInstagram: d.contactInstagram || '',
        contactLink: d.contactLink || '',
        missingFolderMessage:
          d.missingFolderMessage || DEFAULT_APP_SETTINGS.missingFolderMessage,
        updatedAt: d.updatedAt || 0,
      });
    },
    () => {
      onData(DEFAULT_APP_SETTINGS);
    }
  );
}

export async function saveAppSettings(settings: Omit<AppSettings, 'updatedAt'>): Promise<void> {
  const path = 'settings/app';
  const rawLink = settings.contactLink.trim();
  const safeLink = rawLink && rawLink.startsWith('https://') ? truncate(rawLink, 500) : '';
  const folderName = truncate((settings.driveFolderName || '').trim() || 'atualizacao0101', 120);
  const payload: AppSettings = {
    driveFolderName: folderName,
    contactName: truncate(settings.contactName.trim(), 120),
    contactWhatsapp: truncate(settings.contactWhatsapp.trim(), 40),
    contactInstagram: truncate(settings.contactInstagram.trim(), 80),
    contactLink: safeLink,
    missingFolderMessage: truncate(
      settings.missingFolderMessage.trim() || DEFAULT_APP_SETTINGS.missingFolderMessage,
      500
    ),
    updatedAt: Date.now(),
  };
  try {
    await setDoc(doc(db, 'settings', 'app'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
