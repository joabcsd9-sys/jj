import type { MusicFolder, MusicTrack } from './types';

const DB_NAME = 'mscplay_drive_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'libraries';

export interface CachedDriveLibrary {
  cacheKey: string; // `${uid}::${folderName.toLowerCase()}`
  uid: string;
  targetFolderName: string;
  rootFolderId: string;
  rootFolderName: string;
  folders: MusicFolder[];
  tracks: MusicTrack[];
  scannedAt: number;
}

function makeCacheKey(uid: string, targetFolderName: string): string {
  return `${uid}::${targetFolderName.trim().toLowerCase()}`;
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'cacheKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open drive cache DB'));
  });
}

export async function loadCachedDriveLibrary(
  uid: string,
  targetFolderName: string
): Promise<CachedDriveLibrary | null> {
  if (!uid || !targetFolderName.trim()) return null;
  try {
    const db = await openCacheDb();
    return await new Promise<CachedDriveLibrary | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(makeCacheKey(uid, targetFolderName));
      req.onsuccess = () => resolve((req.result as CachedDriveLibrary | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function saveCachedDriveLibrary(payload: {
  uid: string;
  targetFolderName: string;
  rootFolderId: string;
  rootFolderName: string;
  folders: MusicFolder[];
  tracks: MusicTrack[];
}): Promise<void> {
  if (!payload.uid || !payload.targetFolderName.trim()) return;
  try {
    const db = await openCacheDb();
    const record: CachedDriveLibrary = {
      cacheKey: makeCacheKey(payload.uid, payload.targetFolderName),
      uid: payload.uid,
      targetFolderName: payload.targetFolderName.trim(),
      rootFolderId: payload.rootFolderId,
      rootFolderName: payload.rootFolderName,
      folders: payload.folders,
      tracks: payload.tracks,
      scannedAt: Date.now(),
    };
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore storage quota/unavailable errors
  }
}

export async function clearCachedDriveLibrary(uid?: string): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (!uid) {
        store.clear();
      } else {
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          const record = cursor.value as CachedDriveLibrary | undefined;
          if (!record || record.uid === uid) {
            cursor.delete();
          }
          cursor.continue();
        };
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore cache cleanup errors
  }
}
