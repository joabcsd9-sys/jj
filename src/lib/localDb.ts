import type { LocalMember, MusicFolder, MusicTrack, Playlist } from './types';

const DB_NAME = 'mscplay_local_db';
const DB_VERSION = 2;

const STORES = {
  folders: 'folders',
  tracks: 'tracks',
  audioBlobs: 'audioBlobs',
  coverBlobs: 'coverBlobs',
  playlists: 'playlists',
  likes: 'likes',
  members: 'members',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.folders)) {
        db.createObjectStore(STORES.folders, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.tracks)) {
        const trackStore = db.createObjectStore(STORES.tracks, { keyPath: 'id' });
        trackStore.createIndex('folderId', 'folderId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.audioBlobs)) {
        db.createObjectStore(STORES.audioBlobs, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.coverBlobs)) {
        db.createObjectStore(STORES.coverBlobs, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.playlists)) {
        db.createObjectStore(STORES.playlists, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.likes)) {
        db.createObjectStore(STORES.likes, { keyPath: 'trackId' });
      }
      if (!db.objectStoreNames.contains(STORES.members)) {
        db.createObjectStore(STORES.members, { keyPath: 'id' });
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Não foi possível abrir o banco de dados do navegador.'));
    };
  });

  return dbPromise;
}

function runTx<T>(
  storeNames: string | string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => Promise<T> | T
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        let resultValue: T;
        let settled = false;

        tx.oncomplete = () => {
          if (!settled) resolve(resultValue);
        };
        tx.onerror = () => {
          settled = true;
          reject(tx.error || new Error('Falha ao acessar o banco local do navegador.'));
        };
        tx.onabort = () => {
          settled = true;
          reject(tx.error || new Error('Operação cancelada no banco local.'));
        };

        Promise.resolve(executor(tx))
          .then((val) => {
            resultValue = val;
          })
          .catch((err) => {
            settled = true;
            try {
              tx.abort();
            } catch {
              // ignore
            }
            reject(err);
          });
      })
  );
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erro de leitura/escrita no IndexedDB.'));
  });
}

export interface StoredAudioBlob {
  id: string;
  blob: Blob;
  mimeType: string;
  size: number;
}

export interface StoredCoverBlob {
  id: string;
  blob: Blob;
}

export interface LocalSnapshot {
  folders: MusicFolder[];
  tracks: MusicTrack[];
  playlists: Playlist[];
  likedIds: string[];
  members: LocalMember[];
}

// Lightweight in-memory object URL cache for original embedded covers
const coverUrlCache = new Map<string, string | null>();
const coverInflight = new Map<string, Promise<string | null>>();

export function invalidateCoverCache(id?: string): void {
  if (!id) {
    for (const url of coverUrlCache.values()) {
      if (url) URL.revokeObjectURL(url);
    }
    coverUrlCache.clear();
    return;
  }
  const existing = coverUrlCache.get(id);
  if (existing) URL.revokeObjectURL(existing);
  coverUrlCache.delete(id);
}

export function getCoverObjectUrl(id: string): Promise<string | null> {
  if (coverUrlCache.has(id)) {
    return Promise.resolve(coverUrlCache.get(id) ?? null);
  }
  const pending = coverInflight.get(id);
  if (pending) return pending;

  const task = openDb()
    .then(async (db) => {
      const tx = db.transaction(STORES.coverBlobs, 'readonly');
      const entry = await reqToPromise<StoredCoverBlob | undefined>(
        tx.objectStore(STORES.coverBlobs).get(id)
      );
      if (!entry?.blob) {
        coverUrlCache.set(id, null);
        return null;
      }
      const url = URL.createObjectURL(entry.blob);
      coverUrlCache.set(id, url);
      return url;
    })
    .catch(() => {
      coverUrlCache.set(id, null);
      return null;
    })
    .finally(() => {
      coverInflight.delete(id);
    });

  coverInflight.set(id, task);
  return task;
}

export async function saveCoverBlob(id: string, blob: Blob): Promise<void> {
  invalidateCoverCache(id);
  await runTx(STORES.coverBlobs, 'readwrite', (tx) =>
    reqToPromise(tx.objectStore(STORES.coverBlobs).put({ id, blob }))
  );
}

export async function loadAllLocalData(): Promise<LocalSnapshot> {
  const db = await openDb();
  const tx = db.transaction(
    [STORES.folders, STORES.tracks, STORES.playlists, STORES.likes, STORES.members],
    'readonly'
  );

  const [folders, tracks, playlists, likes, members] = await Promise.all([
    reqToPromise<MusicFolder[]>(tx.objectStore(STORES.folders).getAll()),
    reqToPromise<MusicTrack[]>(tx.objectStore(STORES.tracks).getAll()),
    reqToPromise<Playlist[]>(tx.objectStore(STORES.playlists).getAll()),
    reqToPromise<{ trackId: string }[]>(tx.objectStore(STORES.likes).getAll()),
    reqToPromise<LocalMember[]>(tx.objectStore(STORES.members).getAll()),
  ]);

  folders.sort((a, b) => b.createdAt - a.createdAt);
  tracks.sort((a, b) => b.createdAt - a.createdAt);
  playlists.sort((a, b) => b.createdAt - a.createdAt);
  members.sort((a, b) => b.createdAt - a.createdAt);

  return {
    folders,
    tracks,
    playlists,
    likedIds: likes.map((l) => l.trackId),
    members,
  };
}

export async function saveFolder(folder: MusicFolder): Promise<void> {
  await runTx(STORES.folders, 'readwrite', (tx) =>
    reqToPromise(tx.objectStore(STORES.folders).put(folder))
  );
}

export async function deleteFolderWithTracks(folderId: string): Promise<string[]> {
  const removed = await runTx(
    [STORES.folders, STORES.tracks, STORES.audioBlobs, STORES.coverBlobs, STORES.likes, STORES.playlists],
    'readwrite',
    async (tx) => {
      const trackStore = tx.objectStore(STORES.tracks);
      const blobStore = tx.objectStore(STORES.audioBlobs);
      const coverStore = tx.objectStore(STORES.coverBlobs);
      const likeStore = tx.objectStore(STORES.likes);
      const playlistStore = tx.objectStore(STORES.playlists);

      const allTracks = await reqToPromise<MusicTrack[]>(trackStore.getAll());
      const toRemove = allTracks.filter((t) => t.folderId === folderId);
      const removedIds = new Set(toRemove.map((t) => t.id));

      for (const track of toRemove) {
        trackStore.delete(track.id);
        blobStore.delete(track.id);
        coverStore.delete(track.id);
        likeStore.delete(track.id);
      }

      coverStore.delete(`folder:${folderId}`);

      const playlists = await reqToPromise<Playlist[]>(playlistStore.getAll());
      for (const pl of playlists) {
        if (pl.trackIds.some((id) => removedIds.has(id))) {
          playlistStore.put({
            ...pl,
            trackIds: pl.trackIds.filter((id) => !removedIds.has(id)),
            updatedAt: Date.now(),
          });
        }
      }

      tx.objectStore(STORES.folders).delete(folderId);
      return Array.from(removedIds);
    }
  );

  for (const id of removed) invalidateCoverCache(id);
  invalidateCoverCache(`folder:${folderId}`);
  return removed;
}

export async function saveTrackWithBlob(
  track: MusicTrack,
  file: Blob,
  coverBlob?: Blob
): Promise<void> {
  const entry: StoredAudioBlob = {
    id: track.id,
    blob: file,
    mimeType: track.mimeType || file.type || 'audio/mpeg',
    size: file.size,
  };
  await runTx([STORES.tracks, STORES.audioBlobs, STORES.coverBlobs], 'readwrite', (tx) => {
    tx.objectStore(STORES.tracks).put(track);
    tx.objectStore(STORES.audioBlobs).put(entry);
    if (coverBlob) {
      tx.objectStore(STORES.coverBlobs).put({ id: track.id, blob: coverBlob });
    }
  });
  if (coverBlob) {
    invalidateCoverCache(track.id);
  }
}

export async function getAudioBlob(trackId: string): Promise<Blob | null> {
  const db = await openDb();
  const tx = db.transaction(STORES.audioBlobs, 'readonly');
  const entry = await reqToPromise<StoredAudioBlob | undefined>(
    tx.objectStore(STORES.audioBlobs).get(trackId)
  );
  return entry?.blob || null;
}

export async function deleteTrackWithBlob(track: MusicTrack): Promise<void> {
  await runTx(
    [STORES.tracks, STORES.audioBlobs, STORES.coverBlobs, STORES.likes, STORES.folders, STORES.playlists],
    'readwrite',
    async (tx) => {
      tx.objectStore(STORES.tracks).delete(track.id);
      tx.objectStore(STORES.audioBlobs).delete(track.id);
      tx.objectStore(STORES.coverBlobs).delete(track.id);
      tx.objectStore(STORES.likes).delete(track.id);

      const folderStore = tx.objectStore(STORES.folders);
      const folder = await reqToPromise<MusicFolder | undefined>(folderStore.get(track.folderId));
      if (folder) {
        folderStore.put({
          ...folder,
          trackCount: Math.max(0, folder.trackCount - 1),
          totalDuration: Math.max(0, folder.totalDuration - (track.duration || 0)),
          updatedAt: Date.now(),
        });
      }

      const playlistStore = tx.objectStore(STORES.playlists);
      const playlists = await reqToPromise<Playlist[]>(playlistStore.getAll());
      for (const pl of playlists) {
        if (pl.trackIds.includes(track.id)) {
          playlistStore.put({
            ...pl,
            trackIds: pl.trackIds.filter((id) => id !== track.id),
            updatedAt: Date.now(),
          });
        }
      }
    }
  );
  invalidateCoverCache(track.id);
}

export async function savePlaylist(playlist: Playlist): Promise<void> {
  await runTx(STORES.playlists, 'readwrite', (tx) =>
    reqToPromise(tx.objectStore(STORES.playlists).put(playlist))
  );
}

export async function deletePlaylistById(playlistId: string): Promise<void> {
  await runTx(STORES.playlists, 'readwrite', (tx) =>
    reqToPromise(tx.objectStore(STORES.playlists).delete(playlistId))
  );
}

export async function setTrackLiked(trackId: string, liked: boolean): Promise<void> {
  await runTx(STORES.likes, 'readwrite', (tx) => {
    const store = tx.objectStore(STORES.likes);
    if (liked) {
      store.put({ trackId, createdAt: Date.now() });
    } else {
      store.delete(trackId);
    }
  });
}

export async function saveMember(member: LocalMember): Promise<void> {
  await runTx(STORES.members, 'readwrite', (tx) =>
    reqToPromise(tx.objectStore(STORES.members).put(member))
  );
}

export async function deleteMemberById(memberId: string): Promise<void> {
  await runTx(STORES.members, 'readwrite', (tx) =>
    reqToPromise(tx.objectStore(STORES.members).delete(memberId))
  );
}

export async function clearAllLocalData(): Promise<void> {
  await runTx(
    [
      STORES.folders,
      STORES.tracks,
      STORES.audioBlobs,
      STORES.coverBlobs,
      STORES.playlists,
      STORES.likes,
      STORES.members,
    ],
    'readwrite',
    (tx) => {
      tx.objectStore(STORES.folders).clear();
      tx.objectStore(STORES.tracks).clear();
      tx.objectStore(STORES.audioBlobs).clear();
      tx.objectStore(STORES.coverBlobs).clear();
      tx.objectStore(STORES.playlists).clear();
      tx.objectStore(STORES.likes).clear();
      tx.objectStore(STORES.members).clear();
    }
  );
  invalidateCoverCache();
}

export async function getBrowserStorageStats(): Promise<{
  fileCount: number;
  totalBytes: number;
  quotaBytes: number | null;
}> {
  const db = await openDb();
  const tx = db.transaction(STORES.tracks, 'readonly');
  const tracks = await reqToPromise<MusicTrack[]>(tx.objectStore(STORES.tracks).getAll());
  const totalBytes = tracks.reduce((sum, t) => sum + (t.fileSize || 0), 0);

  let quotaBytes: number | null = null;
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.quota === 'number') quotaBytes = est.quota;
    } catch {
      quotaBytes = null;
    }
  }

  return {
    fileCount: tracks.length,
    totalBytes,
    quotaBytes,
  };
}
