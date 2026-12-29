import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  FolderUp,
  Heart,
  Home,
  Instagram,
  Library,
  LogOut,
  Menu,
  MessageCircle,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { testFirestoreConnection } from './lib/firebase';
import {
  addTrackToCloudPlaylist,
  createCloudPlaylist,
  DEFAULT_APP_SETTINGS,
  deleteCloudPlaylist,
  deleteCloudTrack,
  fetchAppSettings,
  fetchUserLikesPage,
  fetchUserPlaylistsPage,
  readCachedAppSettings,
  setCloudTrackLiked,
  subscribeUserPlaylists,
  updateCloudFolder,
  updateCloudPlaylistMetadata,
  type FirestoreCursor,
} from './lib/cloudDb';
import {
  clearInMemoryAccessToken,
  getInMemoryAccessToken,
  initGoogleAuth,
  isUnauthorizedGoogleAuthError,
  mapGoogleAuthError,
  signInWithGoogleBrowser,
  signOutGoogle,
  subscribeDriveToken,
  type GoogleUserProfile,
} from './lib/googleAuth';
import {
  clearDriveLibraryCache,
  DriveAuthError,
  extractDriveTrackCoverFromBlob,
  fetchDriveTrackCoverLazy,
  findAtualizacaoFolder,
  loadDriveAudioObjectUrl,
  scanAtualizacaoLibrary,
  TARGET_DRIVE_FOLDER_NAME,
} from './lib/driveLibrary';
import {
  clearCachedDriveLibrary,
  loadCachedDriveLibrary,
  saveCachedDriveLibrary,
} from './lib/driveCache';
import {
  createSafeId,
  formatTotalDuration,
  getCoverTint,
  getGreetingPtBr,
} from './lib/covers';
import type {
  AppSettings,
  CoverKey,
  LocalMember,
  MusicFolder,
  MusicTrack,
  NavView,
  Playlist,
  RepeatMode,
} from './lib/types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CoverArt } from './components/CoverArt';
import { TrackTable } from './components/TrackTable';
import { PlayerBar } from './components/PlayerBar';
import { QueueDrawer } from './components/QueueDrawer';
import { PlaylistModal } from './components/PlaylistModal';
import { AdminPanel } from './components/AdminPanel';
import { SearchView, type ArtistSummary } from './components/SearchView';
import { AdminAuthModal } from './components/AdminAuthModal';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { MissingFolderScreen } from './components/MissingFolderScreen';

const MAX_PLAYLIST_TRACKS = 100;

function MscplayApp() {
  const [authReady, setAuthReady] = useState(false);

  // Google Sign-In & Drive OAuth token state (strictly in memory)
  const [googleUser, setGoogleUser] = useState<GoogleUserProfile | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(() => getInMemoryAccessToken());
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authUnauthorized, setAuthUnauthorized] = useState(false);
  const [adminAuthOpen, setAdminAuthOpen] = useState(false);
  const pendingAdminViewRef = useRef<NavView | null>(null);
  const driveAbortRef = useRef<AbortController | null>(null);
  const isAdmin = Boolean(googleUser?.isOwner);

  // Per-account Google Drive "atualizacao0101" state
  const [driveStatus, setDriveStatus] = useState<'idle' | 'checking' | 'ready' | 'missing'>('idle');
  const [driveScanError, setDriveScanError] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<{ folders: number; tracks: number }>({
    folders: 0,
    tracks: 0,
  });
  const [scanNonce, setScanNonce] = useState(0);
  const [cacheHydrated, setCacheHydrated] = useState(false);
  const [hasCachedLibrary, setHasCachedLibrary] = useState(false);
  const [lastScannedAt, setLastScannedAt] = useState<number | null>(null);
  const driveRootRef = useRef<{ id: string; name: string }>({
    id: '',
    name: TARGET_DRIVE_FOLDER_NAME,
  });
  const cacheSaveTimerRef = useRef<number | null>(null);
  const prefetchedNextRef = useRef<MusicTrack | null>(null);
  const coverCheckedRef = useRef<Set<string>>(new Set());

  // App state (Drive library + Firestore personal playlists/likes/contact)
  const [folders, setFolders] = useState<MusicFolder[]>([]);
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [playlistsCursor, setPlaylistsCursor] = useState<FirestoreCursor>(null);
  const [playlistsHasMore, setPlaylistsHasMore] = useState(false);
  const [loadingMorePlaylists, setLoadingMorePlaylists] = useState(false);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [likesCursor, setLikesCursor] = useState<FirestoreCursor>(null);
  const [likesHasMore, setLikesHasMore] = useState(false);
  const [loadingMoreLikes, setLoadingMoreLikes] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const targetFolderName =
    (appSettings.driveFolderName || '').trim() || TARGET_DRIVE_FOLDER_NAME;

  // Navigation & UI state
  const [view, setView] = useState<NavView>({ type: 'home' });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState(() => {
    try {
      return localStorage.getItem('mscplay_search_query_v1') || '';
    } catch {
      return '';
    }
  });
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'folders' | 'playlists'>('all');
  const [queueOpen, setQueueOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [createPlaylistOpen, setCreatePlaylistOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<MusicFolder | null>(null);
  const [editingPlaylist, setEditingPlaylist] = useState<Playlist | null>(null);

  // Player state
  const [queue, setQueue] = useState<MusicTrack[]>([]);
  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [loadingStream, setLoadingStream] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    const unsubscribe = initGoogleAuth((profile) => {
      setGoogleUser(profile);
      setAuthReady(true);
      if (!profile || !profile.isOwner) {
        setView((prev) => (prev.type === 'admin' ? { type: 'home' } : prev));
      }
    });
    const unsubToken = subscribeDriveToken((tok) => setDriveToken(tok));
    return () => {
      unsubscribe();
      unsubToken();
    };
  }, []);

  // Load Firestore personal playlists (paginated live head), likes (paginated one-time), & settings (one-time)
  const activeUid = googleUser?.uid || null;
  useEffect(() => {
    if (!authReady || !activeUid) {
      setPlaylists([]);
      setPlaylistsCursor(null);
      setPlaylistsHasMore(false);
      setLikedIds(new Set());
      setLikesCursor(null);
      setLikesHasMore(false);
      setAppSettings(DEFAULT_APP_SETTINGS);
      return;
    }

    let cancelled = false;
    void testFirestoreConnection();

    const unsubPlaylists = subscribeUserPlaylists(activeUid, (firstPage, meta) => {
      setPlaylists((prev) => {
        const firstIds = new Set(firstPage.map((p) => p.id));
        const older = prev.filter((p) => !firstIds.has(p.id));
        return [...firstPage, ...older];
      });
      setPlaylistsCursor((prev) => prev || meta.lastCursor);
      setPlaylistsHasMore((prev) => (prev ? true : meta.hasMore));
    });

    void fetchUserLikesPage(activeUid).then((page) => {
      if (cancelled) return;
      setLikedIds(new Set(page.items));
      setLikesCursor(page.lastCursor);
      setLikesHasMore(page.hasMore);
    }).catch(() => {});

    void fetchAppSettings().then((settings) => {
      if (!cancelled) setAppSettings(settings);
    });

    return () => {
      cancelled = true;
      unsubPlaylists();
    };
  }, [authReady, activeUid]);

  // Persist search query across app opens
  useEffect(() => {
    try {
      if (searchQuery) localStorage.setItem('mscplay_search_query_v1', searchQuery);
      else localStorage.removeItem('mscplay_search_query_v1');
    } catch {
      // ignore storage errors
    }
  }, [searchQuery]);

  // Immediately hydrate saved Google Drive folder/track index from IndexedDB
  useEffect(() => {
    if (!authReady || !activeUid) {
      setCacheHydrated(false);
      setHasCachedLibrary(false);
      setLastScannedAt(null);
      return;
    }

    let cancelled = false;
    setCacheHydrated(false);
    void loadCachedDriveLibrary(activeUid, targetFolderName).then((cached) => {
      if (cancelled) return;
      if (cached && (cached.folders.length > 0 || cached.tracks.length > 0)) {
        driveRootRef.current = { id: cached.rootFolderId, name: cached.rootFolderName };
        setFolders(cached.folders);
        setTracks(cached.tracks);
        setHasCachedLibrary(true);
        setLastScannedAt(cached.scannedAt);
        setDriveStatus('ready');
      } else {
        setHasCachedLibrary(false);
      }
      setCacheHydrated(true);
    });

    return () => {
      cancelled = true;
    };
  }, [authReady, activeUid, targetFolderName]);

  // Search the signed-in user's Google Drive for the configured folder (skip if already cached unless manually refreshed)
  useEffect(() => {
    if (!authReady || !activeUid || !cacheHydrated) return;

    if (!driveToken) {
      if (!hasCachedLibrary) {
        setFolders([]);
        setTracks([]);
        setDriveStatus('idle');
      }
      setDriveScanError(null);
      setLoadingLibrary(false);
      return;
    }

    // Reuse saved IndexedDB library immediately on reopen; only re-scan when empty or user taps "Atualizar"
    if (hasCachedLibrary && scanNonce === 0) {
      setDriveStatus('ready');
      setLoadingLibrary(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    const runScan = async () => {
      const keepVisible = hasCachedLibrary;
      if (!keepVisible) {
        setDriveStatus('checking');
      }
      setLoadingLibrary(true);
      setDriveScanError(null);
      setScanProgress({ folders: 0, tracks: 0 });
      try {
        const root = await findAtualizacaoFolder(driveToken, targetFolderName, controller.signal);
        if (cancelled) return;
        if (!root) {
          if (!keepVisible) {
            setFolders([]);
            setTracks([]);
            setDriveStatus('missing');
          } else {
            notify(`Pasta "${targetFolderName}" não foi encontrada no Drive agora.`);
          }
          return;
        }

        const snapshot = await scanAtualizacaoLibrary(driveToken, root, {
          maxFolders: 120,
          signal: controller.signal,
          onProgress: (folderCount, trackCount) => {
            if (!cancelled) setScanProgress({ folders: folderCount, tracks: trackCount });
          },
        });
        if (cancelled) return;
        driveRootRef.current = { id: snapshot.rootFolderId, name: snapshot.rootFolderName };
        // Preserve already-extracted original covers across rescans
        const prevCoverByFile = new Map<string, string>();
        const prevCoverByFolder = new Map<string, { url: string; trackId?: string }>();
        setTracks((prevTracks) => {
          for (const pt of prevTracks) {
            if (pt.driveFileId && pt.coverDataUrl) {
              prevCoverByFile.set(pt.driveFileId, pt.coverDataUrl);
            }
          }
          return snapshot.tracks.map((t) => {
            const savedCover = t.driveFileId ? prevCoverByFile.get(t.driveFileId) : undefined;
            return savedCover && !t.coverDataUrl
              ? { ...t, coverDataUrl: savedCover, hasCover: true }
              : t;
          });
        });
        setFolders((prevFolders) => {
          for (const pf of prevFolders) {
            if (pf.driveFolderId && pf.coverDataUrl) {
              prevCoverByFolder.set(pf.driveFolderId, {
                url: pf.coverDataUrl,
                trackId: pf.coverTrackId,
              });
            }
          }
          return snapshot.folders.map((f) => {
            const saved = f.driveFolderId ? prevCoverByFolder.get(f.driveFolderId) : undefined;
            return saved && !f.coverDataUrl
              ? { ...f, coverDataUrl: saved.url, hasCover: true, coverTrackId: saved.trackId }
              : f;
          });
        });
        setHasCachedLibrary(true);
        setLastScannedAt(Date.now());
        setDriveStatus('ready');
        // Note: debounced save effect below persists the merged folders/tracks (with preserved covers) to IndexedDB
        if (keepVisible) {
          notify(`Pastas atualizadas: ${snapshot.folders.length} pastas · ${snapshot.tracks.length} músicas.`);
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) return;
        if (err instanceof DriveAuthError) {
          clearInMemoryAccessToken();
          setDriveScanError('Sua conexão com o Google Drive expirou. Reconecte para continuar.');
          if (!keepVisible) setDriveStatus('idle');
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Não foi possível verificar seu Google Drive agora.';
        setDriveScanError(msg);
        if (!keepVisible) {
          setDriveStatus('missing');
        } else {
          notify(msg);
        }
      } finally {
        if (!cancelled) setLoadingLibrary(false);
      }
    };

    void runScan();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [authReady, activeUid, cacheHydrated, driveToken, targetFolderName, hasCachedLibrary, scanNonce, notify]);

  // Debounced save of lazily fetched album art updates back to IndexedDB cache
  useEffect(() => {
    if (!activeUid || !hasCachedLibrary || !driveRootRef.current.id || folders.length === 0) return;
    if (cacheSaveTimerRef.current) window.clearTimeout(cacheSaveTimerRef.current);
    cacheSaveTimerRef.current = window.setTimeout(() => {
      void saveCachedDriveLibrary({
        uid: activeUid,
        targetFolderName,
        rootFolderId: driveRootRef.current.id,
        rootFolderName: driveRootRef.current.name || targetFolderName,
        folders,
        tracks,
      });
    }, 1500);
    return () => {
      if (cacheSaveTimerRef.current) window.clearTimeout(cacheSaveTimerRef.current);
    };
  }, [activeUid, hasCachedLibrary, targetFolderName, folders, tracks]);

  // Automatically extract original embedded cover art from Drive audio files so
  // every playlist, folder, artist, and track displays its real cover art without needing to play first.
  const openFolderId = view.type === 'folder' ? view.folderId : null;
  useEffect(() => {
    if (!authReady || !activeUid || !driveToken || tracks.length === 0) return;

    const tracksNeedingCover = tracks.filter(
      (t) =>
        t.driveFileId &&
        !t.coverDataUrl &&
        !t.coverUrl &&
        !coverCheckedRef.current.has(t.driveFileId)
    );
    if (tracksNeedingCover.length === 0) return;

    // 1. Tracks inside the currently opened folder load immediately first
    // 2. First 2 tracks of each folder without a cover load next so cards populate fast
    // 3. Remaining tracks load afterwards
    const folderHasCover = new Set(
      folders.filter((f) => Boolean(f.coverDataUrl || f.coverUrl)).map((f) => f.id)
    );
    const seenPerFolder = new Map<string, number>();
    const activeFolderTracks: MusicTrack[] = [];
    const priorityTracks: MusicTrack[] = [];
    const restTracks: MusicTrack[] = [];

    for (const track of tracksNeedingCover) {
      if (openFolderId && track.folderId === openFolderId) {
        activeFolderTracks.push(track);
        continue;
      }
      const count = seenPerFolder.get(track.folderId) || 0;
      if (!folderHasCover.has(track.folderId) && count < 2) {
        priorityTracks.push(track);
        seenPerFolder.set(track.folderId, count + 1);
      } else {
        restTracks.push(track);
      }
    }

    const ordered = [...activeFolderTracks, ...priorityTracks, ...restTracks];
    const controller = new AbortController();
    let cancelled = false;

    const run = async () => {
      const concurrency = 4;
      let cursor = 0;

      const worker = async () => {
        while (!cancelled && cursor < ordered.length) {
          const track = ordered[cursor++];
          if (!track?.driveFileId || coverCheckedRef.current.has(track.driveFileId)) continue;

          const meta = await fetchDriveTrackCoverLazy(driveToken, track, controller.signal);
          if (cancelled || controller.signal.aborted) break;
          if (meta) {
            coverCheckedRef.current.add(track.driveFileId);
          }
          if (!meta?.coverDataUrl) continue;

          const dataUrl = meta.coverDataUrl;
          setTracks((prev) =>
            prev.map((t) =>
              t.id === track.id ? { ...t, coverDataUrl: dataUrl, hasCover: true } : t
            )
          );
          setFolders((prev) =>
            prev.map((f) =>
              f.id === track.folderId && !f.coverDataUrl && !f.coverUrl
                ? { ...f, coverDataUrl: dataUrl, hasCover: true, coverTrackId: track.id }
                : f
            )
          );
          setCurrentTrack((prev) =>
            prev && prev.id === track.id && !prev.coverDataUrl
              ? { ...prev, coverDataUrl: dataUrl, hasCover: true }
              : prev
          );
        }
      };

      await Promise.all(Array.from({ length: Math.min(concurrency, ordered.length) }, worker));
    };

    void run();
    return () => {
      cancelled = true;
      controller.abort();
    };
    // Intentionally keyed on library identity/count & open folder so individual cover updates don't cancel in-flight workers
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, activeUid, driveToken, folders.length, tracks.length, openFolderId, scanNonce]);

  // Refresh appSettings when retrying a missing Drive folder
  useEffect(() => {
    if (!authReady || !activeUid || scanNonce === 0) return;
    let cancelled = false;
    void fetchAppSettings().then((settings) => {
      if (!cancelled) setAppSettings(settings);
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, activeUid, scanNonce]);

  // Shortcut '/' opens Search view
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        setView({ type: 'search' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const foldersById = useMemo(() => {
    const map = new Map<string, MusicFolder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const tracksById = useMemo(() => {
    const map = new Map<string, MusicTrack>();
    for (const t of tracks) map.set(t.id, t);
    return map;
  }, [tracks]);

  // Organize folder-based playlists automatically matching Google Drive folder hierarchy
  const folderPlaylistGroups = useMemo(() => {
    const groups = new Map<string, MusicFolder[]>();
    for (const folder of folders) {
      const desc = (folder.description || '').trim();
      let groupName = 'Playlists das pastas';
      if (desc && desc.includes('/')) {
        groupName = desc.split('/')[0].trim() || groupName;
      } else if (desc && desc.toLowerCase() !== targetFolderName.toLowerCase() && desc !== folder.name) {
        groupName = desc;
      }
      const list = groups.get(groupName) || [];
      list.push(folder);
      groups.set(groupName, list);
    }
    return Array.from(groups.entries())
      .map(([name, items]) => ({
        name,
        folders: items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [folders, targetFolderName]);

  // Group artists with their original cover art
  const artists = useMemo<ArtistSummary[]>(() => {
    const map = new Map<string, ArtistSummary>();
    for (const track of tracks) {
      const rawName = (track.artist || 'Artista desconhecido').trim();
      const key = rawName.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.trackCount += 1;
        existing.tracks.push(track);
        const trackCover = track.coverDataUrl || track.coverUrl;
        if (!existing.coverUrl && trackCover) {
          existing.coverUrl = trackCover;
          existing.coverTrackId = track.id;
        } else if (!existing.coverTrackId && track.hasCover) {
          existing.coverTrackId = track.id;
        }
      } else {
        const folder = foldersById.get(track.folderId);
        map.set(key, {
          name: rawName,
          trackCount: 1,
          coverUrl: track.coverDataUrl || track.coverUrl || folder?.coverDataUrl || folder?.coverUrl,
          coverTrackId: track.hasCover ? track.id : folder?.coverTrackId,
          coverKey: folder?.coverKey,
          tracks: [track],
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.trackCount - a.trackCount || a.name.localeCompare(b.name)
    );
  }, [tracks, foldersById]);

  const requestAdminAccess = useCallback((destination?: NavView) => {
    if (isAdmin) {
      if (destination) setView(destination);
      return;
    }
    pendingAdminViewRef.current = destination || { type: 'admin', tab: 'upload' };
    setAuthError(null);
    setAdminAuthOpen(true);
    setMobileMenuOpen(false);
  }, [isAdmin]);

  const handleGoogleSignIn = useCallback(async () => {
    setAuthLoading(true);
    setAuthError(null);
    setAuthUnauthorized(false);
    try {
      const profile = await signInWithGoogleBrowser();
      if (!profile) {
        return;
      }
      setGoogleUser(profile);
      if (profile.isOwner) {
        const next = pendingAdminViewRef.current;
        pendingAdminViewRef.current = null;
        setAdminAuthOpen(false);
        if (next) {
          setView(next);
        }
        notify(`Bem-vindo, ${profile.displayName}.`);
      } else {
        pendingAdminViewRef.current = null;
        setAdminAuthOpen(false);
        notify(`Bem-vindo, ${profile.displayName}!`);
      }
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request'
      ) {
        console.warn('[Mscplay Google Auth]', code);
      } else {
        console.error('[Mscplay Google Auth]', err);
      }
      setAuthUnauthorized(isUnauthorizedGoogleAuthError(err));
      const msg = mapGoogleAuthError(err);
      setAuthError(msg);
    } finally {
      setAuthLoading(false);
    }
  }, [notify]);

  const clearPlayback = useCallback(() => {
    driveAbortRef.current?.abort();
    driveAbortRef.current = null;
    setStreamUrl(null);
    setCurrentTrack(null);
    setQueue([]);
    setIsPlaying(false);
    setStreamError(null);
  }, []);

  const handleGoogleSignOut = useCallback(async () => {
    const signingOutUid = googleUser?.uid;
    clearPlayback();
    clearDriveLibraryCache();
    coverCheckedRef.current.clear();
    await clearCachedDriveLibrary(signingOutUid);
    await signOutGoogle();
    setGoogleUser(null);
    setFolders([]);
    setTracks([]);
    setHasCachedLibrary(false);
    setLastScannedAt(null);
    setDriveStatus('idle');
    pendingAdminViewRef.current = null;
    setAuthError(null);
    setAdminAuthOpen(false);
    setView((prev) => (prev.type === 'admin' ? { type: 'home' } : prev));
    notify('Você saiu da sua conta Google.');
  }, [googleUser?.uid, clearPlayback, notify]);

  const loadLocalAudioForTrack = useCallback(async (track: MusicTrack) => {
    driveAbortRef.current?.abort();
    setLoadingStream(true);
    setStreamError(null);
    try {
      if (!track.driveFileId) {
        if (!track.audioUrl || !track.audioUrl.startsWith('https://')) {
          throw new Error('Link de áudio indisponível para esta faixa.');
        }
        setStreamUrl(track.audioUrl);
        return;
      }

      const token = getInMemoryAccessToken();
      if (!token) {
        setIsPlaying(false);
        setStreamError('Reconecte ao Google Drive para reproduzir esta música.');
        return;
      }

      const controller = new AbortController();
      driveAbortRef.current = controller;
      const applyExtractedCover = (coverDataUrl: string) => {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === track.id ? { ...t, coverDataUrl, hasCover: true } : t
          )
        );
        setCurrentTrack((prev) =>
          prev && prev.id === track.id ? { ...prev, coverDataUrl, hasCover: true } : prev
        );
        setFolders((prev) =>
          prev.map((f) =>
            f.id === track.folderId && !f.coverDataUrl
              ? { ...f, coverDataUrl, hasCover: true, coverTrackId: track.id }
              : f
          )
        );
      };

      let extractedFromBlob = false;
      const objectUrl = await loadDriveAudioObjectUrl(
        token,
        track.driveFileId,
        controller.signal,
        (blob) => {
          if (track.coverDataUrl) return;
          extractedFromBlob = true;
          void extractDriveTrackCoverFromBlob(blob, track).then((meta) => {
            if (meta?.coverDataUrl) {
              if (track.driveFileId) coverCheckedRef.current.add(track.driveFileId);
              applyExtractedCover(meta.coverDataUrl);
            }
          });
        }
      );
      if (controller.signal.aborted) return;
      setStreamUrl(objectUrl);

      // If audio came from cache (blob callback didn't fire) and track still lacks a cover, fetch header
      if (!extractedFromBlob && !track.coverDataUrl) {
        void fetchDriveTrackCoverLazy(token, track).then((meta) => {
          if (meta?.coverDataUrl) {
            if (track.driveFileId) coverCheckedRef.current.add(track.driveFileId);
            applyExtractedCover(meta.coverDataUrl);
          }
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof DriveAuthError) {
        clearInMemoryAccessToken();
        setStreamError('Conexão com o Google Drive expirou. Reconecte para continuar.');
      } else {
        setStreamError(err instanceof Error ? err.message : 'Erro ao carregar áudio.');
      }
      setIsPlaying(false);
    } finally {
      setLoadingStream(false);
    }
  }, []);

  const handlePlayerStreamError = useCallback((msg: string): boolean => {
    setStreamError(msg);
    return false;
  }, []);

  const handlePlayTrack = useCallback(
    (track: MusicTrack, contextTracks: MusicTrack[]) => {
      setQueue(contextTracks.length > 0 ? contextTracks : [track]);
      setCurrentTrack(track);
      setIsPlaying(true);
      void loadLocalAudioForTrack(track);
    },
    [loadLocalAudioForTrack]
  );

  const pickNextTrack = useCallback(
    (preferPrefetched = false): MusicTrack | null => {
      if (!currentTrack || queue.length === 0) return null;
      if (preferPrefetched && prefetchedNextRef.current) {
        const match = queue.find((t) => t.id === prefetchedNextRef.current?.id);
        if (match && match.id !== currentTrack.id) return match;
      }
      if (shuffle && queue.length > 1) {
        const candidates = queue.filter((t) => t.id !== currentTrack.id);
        return candidates[Math.floor(Math.random() * candidates.length)] || null;
      }
      const idx = queue.findIndex((t) => t.id === currentTrack.id);
      if (idx < 0 || idx === queue.length - 1) {
        return repeat === 'all' ? queue[0] : null;
      }
      return queue[idx + 1] || null;
    },
    [currentTrack, queue, shuffle, repeat]
  );

  const handlePrefetchNext = useCallback(() => {
    const token = getInMemoryAccessToken();
    const upcoming = pickNextTrack(false);
    prefetchedNextRef.current = upcoming;
    if (!token || !upcoming?.driveFileId) return;
    void loadDriveAudioObjectUrl(token, upcoming.driveFileId).catch(() => {
      // ignore prefetch errors; normal playback loader handles retry/errors
    });
  }, [pickNextTrack]);

  const handleNext = useCallback(
    (options?: { autoCrossfade?: boolean }) => {
      if (!currentTrack || queue.length === 0) return;
      const next = pickNextTrack(Boolean(options?.autoCrossfade));
      prefetchedNextRef.current = null;
      if (!next) {
        setIsPlaying(false);
        return;
      }
      setCurrentTrack(next);
      setIsPlaying(true);
      void loadLocalAudioForTrack(next);
    },
    [currentTrack, queue.length, pickNextTrack, loadLocalAudioForTrack]
  );

  const handlePrev = useCallback(() => {
    if (!currentTrack || queue.length === 0) return;
    prefetchedNextRef.current = null;
    const idx = queue.findIndex((t) => t.id === currentTrack.id);
    const prevIdx = idx <= 0 ? queue.length - 1 : idx - 1;
    const prev = queue[prevIdx];
    setCurrentTrack(prev);
    setIsPlaying(true);
    void loadLocalAudioForTrack(prev);
  }, [currentTrack, queue, loadLocalAudioForTrack]);

  const handleLoadMoreLikes = useCallback(async () => {
    if (!activeUid || !likesHasMore || loadingMoreLikes) return;
    setLoadingMoreLikes(true);
    try {
      const page = await fetchUserLikesPage(activeUid, likesCursor);
      setLikedIds((prev) => {
        const next = new Set(prev);
        for (const id of page.items) next.add(id);
        return next;
      });
      setLikesCursor(page.lastCursor);
      setLikesHasMore(page.hasMore);
    } finally {
      setLoadingMoreLikes(false);
    }
  }, [activeUid, likesCursor, likesHasMore, loadingMoreLikes]);

  const handleLoadMorePlaylists = useCallback(async () => {
    if (!activeUid || !playlistsHasMore || loadingMorePlaylists) return;
    setLoadingMorePlaylists(true);
    try {
      const page = await fetchUserPlaylistsPage(activeUid, playlistsCursor);
      setPlaylists((prev) => {
        const existing = new Set(prev.map((p) => p.id));
        return [...prev, ...page.items.filter((p) => !existing.has(p.id))];
      });
      setPlaylistsCursor(page.lastCursor);
      setPlaylistsHasMore(page.hasMore);
    } finally {
      setLoadingMorePlaylists(false);
    }
  }, [activeUid, playlistsCursor, playlistsHasMore, loadingMorePlaylists]);

  const handleToggleLike = useCallback(
    async (trackId: string) => {
      if (!activeUid) return;
      const nextLiked = !likedIds.has(trackId);
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (nextLiked) next.add(trackId);
        else next.delete(trackId);
        return next;
      });
      try {
        await setCloudTrackLiked(activeUid, trackId, nextLiked);
      } catch {
        setLikedIds((prev) => {
          const reverted = new Set(prev);
          if (nextLiked) reverted.delete(trackId);
          else reverted.add(trackId);
          return reverted;
        });
        notify('Não foi possível atualizar suas curtidas agora.');
      }
    },
    [activeUid, likedIds, notify]
  );

  const handleAddToQueue = useCallback(
    (track: MusicTrack) => {
      setQueue((prev) => {
        if (prev.some((t) => t.id === track.id)) return prev;
        return [...prev, track];
      });
      notify(`"${track.title}" adicionada à fila.`);
    },
    [notify]
  );

  const handleAddToPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      if (!activeUid) return;
      const pl = playlists.find((p) => p.id === playlistId);
      if (!pl) return;
      if (pl.trackIds.includes(trackId)) {
        notify('Esta música já está na playlist.');
        return;
      }
      if (pl.trackIds.length >= MAX_PLAYLIST_TRACKS) {
        notify(`Limite de ${MAX_PLAYLIST_TRACKS} músicas por playlist atingido.`);
        return;
      }
      await addTrackToCloudPlaylist(activeUid, playlistId, trackId);
      notify(`Adicionada à playlist "${pl.name}".`);
    },
    [activeUid, playlists, notify]
  );

  const handleDeleteTrack = useCallback(
    async (track: MusicTrack) => {
      if (!isAdmin) return;
      if (track.source === 'drive') {
        notify('Músicas do Google Drive devem ser removidas diretamente na pasta do Drive.');
        return;
      }
      await deleteCloudTrack(track);
      if (currentTrack?.id === track.id) {
        clearPlayback();
      }
      notify(`"${track.title}" removida.`);
    },
    [isAdmin, currentTrack, clearPlayback, notify]
  );

  const handleCreatePlaylist = async (data: {
    name: string;
    description: string;
    coverKey: CoverKey;
  }) => {
    if (!activeUid) return;
    const created = await createCloudPlaylist(activeUid, {
      id: createSafeId('pls'),
      name: data.name,
      description: data.description,
      coverKey: data.coverKey,
    });
    setView({ type: 'playlist', playlistId: created.id });
    notify(`Playlist "${data.name}" criada.`);
  };

  const handleUpdateFolder = async (data: {
    name: string;
    description: string;
    coverKey: CoverKey;
  }) => {
    if (!isAdmin || !editingFolder) return;
    if (editingFolder.driveFolderId) {
      notify('Pastas do Google Drive devem ser renomeadas diretamente no Google Drive.');
      return;
    }
    await updateCloudFolder(editingFolder.id, {
      name: data.name,
      description: data.description,
      coverKey: data.coverKey,
    });
    notify('Pasta atualizada.');
  };

  const handleUpdatePlaylist = async (data: {
    name: string;
    description: string;
    coverKey: CoverKey;
  }) => {
    if (!activeUid || !editingPlaylist) return;
    if (
      data.name === editingPlaylist.name &&
      data.description === editingPlaylist.description &&
      data.coverKey === editingPlaylist.coverKey
    ) {
      return;
    }
    await updateCloudPlaylistMetadata(activeUid, editingPlaylist.id, {
      name: data.name,
      description: data.description,
      coverKey: data.coverKey,
    });
    notify('Playlist atualizada.');
  };

  const handleDeletePlaylist = async (pl: Playlist) => {
    if (!activeUid) return;
    await deleteCloudPlaylist(activeUid, pl.id);
    setPlaylists((prev) => prev.filter((item) => item.id !== pl.id));
    setView({ type: 'library' });
    notify(`Playlist "${pl.name}" excluída.`);
  };

  const navigate = (next: NavView) => {
    if (next.type === 'admin' && !isAdmin) {
      requestAdminAccess(next);
      return;
    }
    setView(next);
    setMobileMenuOpen(false);
  };

  const likedTracks = useMemo(
    () => tracks.filter((t) => likedIds.has(t.id)),
    [tracks, likedIds]
  );

  if (!authReady) {
    return (
      <div className="h-screen w-full bg-[#0A0A0C] flex items-center justify-center">
        <span className="font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-white">
          Msc<span className="text-[#E50914]">play</span>
        </span>
      </div>
    );
  }

  // Signed-out gate: sign in with Google to locate "atualizacao0101" in Drive
  if (!googleUser) {
    return (
      <div className="min-h-screen w-full bg-[#0A0A0C] flex items-center justify-center p-6 relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[640px] h-[420px] rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #E50914 0%, transparent 70%)' }}
        />
        <div className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[#131317]/95 p-8 sm:p-10 shadow-2xl text-center space-y-6">
          <div className="font-[family-name:var(--font-display)] text-3xl font-bold tracking-tight text-white">
            Msc<span className="text-[#E50914]">play</span>
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold text-white">Ouça suas músicas em qualquer lugar</h1>
            <p className="text-sm text-[#A1A1AA] leading-relaxed">
              Entre com sua conta Google para o app localizar a pasta de músicas no seu Drive e abrir todas as suas músicas.
            </p>
          </div>
          {authError && authUnauthorized ? (() => {
            const contact = readCachedAppSettings();
            const digits = (contact.contactWhatsapp || '').replace(/\D/g, '');
            const fullWa = digits.length >= 10 ? (digits.length <= 11 ? `55${digits}` : digits) : '';
            const waUrl = fullWa
              ? `https://wa.me/${fullWa}?text=${encodeURIComponent('Olá! Meu e-mail não foi autorizado ao tentar entrar no Mscplay. Pode liberar o meu acesso?')}`
              : null;
            const igRaw = (contact.contactInstagram || '').trim().replace(/^@+/, '');
            const igUrl = igRaw
              ? igRaw.startsWith('https://')
                ? igRaw
                : `https://instagram.com/${encodeURIComponent(igRaw)}`
              : null;
            const customLink =
              contact.contactLink && contact.contactLink.trim().startsWith('https://')
                ? contact.contactLink.trim()
                : null;
            return (
              <div
                role="alert"
                className="rounded-xl border border-[#E50914]/35 bg-[#E50914]/10 p-4 text-left space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-[#FF4D58] shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-white">
                      Seu e-mail não foi autorizado
                    </p>
                    <p className="text-xs text-[#D4D4D8] leading-relaxed">
                      Se apareceu a tela de acesso bloqueado do Google (Erro 403), este e-mail ainda não está liberado para entrar. Entre em contato para liberar o seu acesso.
                    </p>
                  </div>
                </div>
                {(waUrl || igUrl || customLink) && (
                  <div className="flex flex-col gap-2 pt-1">
                    {waUrl && (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-xs font-semibold transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        Pedir liberação no WhatsApp
                      </a>
                    )}
                    {igUrl && (
                      <a
                        href={igUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/16 text-white text-xs font-medium transition-colors"
                      >
                        <Instagram className="w-3.5 h-3.5 text-[#FF4D58]" />
                        Chamar no Instagram
                      </a>
                    )}
                    {customLink && (
                      <a
                        href={customLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-white/15 hover:bg-white/10 text-white text-xs font-medium transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-[#FF4D58]" />
                        Solicitar acesso
                      </a>
                    )}
                  </div>
                )}
              </div>
            );
          })() : authError ? (
            <p className="text-xs text-[#FF4D58] leading-relaxed" role="alert">
              {authError}
            </p>
          ) : null}
          <div className="flex justify-center pt-1">
            <GoogleSignInButton
              onClick={() => void handleGoogleSignIn()}
              loading={authLoading}
              fullWidth
            />
          </div>
        </div>
      </div>
    );
  }

  if (!cacheHydrated) {
    return (
      <div className="h-screen w-full bg-[#0A0A0C] flex items-center justify-center">
        <span className="font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-white">
          Msc<span className="text-[#E50914]">play</span>
        </span>
      </div>
    );
  }

  // Signed in with no saved library yet and Google Drive token expired/absent
  if (!driveToken && !hasCachedLibrary && view.type !== 'admin') {
    return (
      <div className="min-h-screen w-full bg-[#0A0A0C] flex items-center justify-center p-6 relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[640px] h-[420px] rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #E50914 0%, transparent 70%)' }}
        />
        <div className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[#131317]/95 p-8 sm:p-10 shadow-2xl text-center space-y-6">
          <div className="font-[family-name:var(--font-display)] text-3xl font-bold tracking-tight text-white">
            Msc<span className="text-[#E50914]">play</span>
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold text-white">Conectar Google Drive</h1>
            <p className="text-sm text-[#A1A1AA] leading-relaxed">
              Confirme o acesso ao Google Drive da conta{' '}
              <span className="text-white font-medium">{googleUser.displayName}</span> para abrir a pasta{' '}
              <span className="text-white font-mono">{targetFolderName}</span>.
            </p>
          </div>
          {authError && authUnauthorized ? (
            <div
              role="alert"
              className="rounded-xl border border-[#E50914]/35 bg-[#E50914]/10 p-4 text-left space-y-1.5"
            >
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 text-[#FF4D58] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-white">
                    Seu e-mail não foi autorizado
                  </p>
                  <p className="text-xs text-[#D4D4D8] leading-relaxed">
                    Se apareceu a tela de acesso bloqueado do Google (Erro 403), entre em contato para liberar o seu acesso.
                  </p>
                </div>
              </div>
            </div>
          ) : (authError || driveScanError) ? (
            <p className="text-xs text-[#FF4D58] leading-relaxed" role="alert">
              {authError || driveScanError}
            </p>
          ) : null}
          <div className="space-y-3">
            <GoogleSignInButton
              onClick={() => void handleGoogleSignIn()}
              loading={authLoading}
              label="Conectar Google Drive"
              fullWidth
            />
            <button
              type="button"
              onClick={() => void handleGoogleSignOut()}
              className="text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
            >
              Trocar conta Google
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Searching Google Drive for "atualizacao0101"
  if (driveStatus === 'checking' && view.type !== 'admin') {
    return (
      <div className="min-h-screen w-full bg-[#0A0A0C] flex items-center justify-center p-6">
        <div className="text-center space-y-4">
          <div className="font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-white">
            Msc<span className="text-[#E50914]">play</span>
          </div>
          <div className="w-8 h-8 mx-auto rounded-full border-2 border-[#E50914]/30 border-t-[#E50914] animate-spin" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-white">
              Buscando pasta “{targetFolderName}” no seu Google Drive...
            </p>
            {(scanProgress.folders > 0 || scanProgress.tracks > 0) && (
              <p className="text-xs font-mono tabular-nums text-[#A1A1AA]">
                {scanProgress.folders} pasta{scanProgress.folders === 1 ? '' : 's'} ·{' '}
                {scanProgress.tracks} música{scanProgress.tracks === 1 ? '' : 's'} encontrada
                {scanProgress.tracks === 1 ? '' : 's'}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Folder "atualizacao0101" not found in this Google account's Drive
  if (driveStatus === 'missing' && view.type !== 'admin') {
    return (
      <MissingFolderScreen
        userName={googleUser.displayName}
        userEmail={googleUser.email}
        isAdmin={isAdmin}
        settings={appSettings}
        checking={loadingLibrary}
        errorMessage={driveScanError}
        onRetry={() => setScanNonce((n) => n + 1)}
        onOpenAdminSettings={() => setView({ type: 'admin', tab: 'upload' })}
        onSignOut={handleGoogleSignOut}
      />
    );
  }

  const activeFolder = view.type === 'folder' ? foldersById.get(view.folderId) : undefined;
  const activeFolderTracks = activeFolder
    ? tracks
        .filter((t) => t.folderId === activeFolder.id)
        .sort(
          (a, b) =>
            (a.trackNumber || 9999) - (b.trackNumber || 9999) ||
            a.title.localeCompare(b.title)
        )
    : [];

  const activePlaylist =
    view.type === 'playlist' ? playlists.find((p) => p.id === view.playlistId) : undefined;
  const activePlaylistTracks = activePlaylist
    ? activePlaylist.trackIds
        .map((id) => tracksById.get(id))
        .filter((t): t is MusicTrack => Boolean(t))
    : [];

  const activeArtist =
    view.type === 'artist'
      ? artists.find((a) => a.name.toLowerCase() === view.artistName.toLowerCase())
      : undefined;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#060608] text-[#D4D4D8]">
      <div className="px-5 pt-6 pb-5 flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate({ type: 'home' })}
          className="font-[family-name:var(--font-display)] text-xl font-bold tracking-tight text-white cursor-pointer"
        >
          Msc<span className="text-[#E50914]">play</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Fechar menu"
          className="lg:hidden p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="px-3 space-y-0.5 text-sm font-medium">
        <button
          type="button"
          onClick={() => navigate({ type: 'home' })}
          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
            view.type === 'home'
              ? 'bg-[#E50914]/15 text-white'
              : 'text-[#A1A1AA] hover:text-white hover:bg-white/[0.05]'
          }`}
        >
          <Home className={`w-4 h-4 shrink-0 ${view.type === 'home' ? 'text-[#E50914]' : ''}`} />
          <span className="whitespace-nowrap">Início</span>
        </button>
        <button
          type="button"
          onClick={() => navigate({ type: 'search' })}
          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
            view.type === 'search'
              ? 'bg-[#E50914]/15 text-white'
              : 'text-[#A1A1AA] hover:text-white hover:bg-white/[0.05]'
          }`}
        >
          <Search className={`w-4 h-4 shrink-0 ${view.type === 'search' ? 'text-[#E50914]' : ''}`} />
          <span className="whitespace-nowrap">Buscar</span>
        </button>
        <button
          type="button"
          onClick={() => navigate({ type: 'library' })}
          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
            view.type === 'library'
              ? 'bg-[#E50914]/15 text-white'
              : 'text-[#A1A1AA] hover:text-white hover:bg-white/[0.05]'
          }`}
        >
          <Library className={`w-4 h-4 shrink-0 ${view.type === 'library' ? 'text-[#E50914]' : ''}`} />
          <span className="whitespace-nowrap">Biblioteca</span>
        </button>
        <button
          type="button"
          onClick={() => navigate({ type: 'liked' })}
          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
            view.type === 'liked'
              ? 'bg-[#E50914]/15 text-white'
              : 'text-[#A1A1AA] hover:text-white hover:bg-white/[0.05]'
          }`}
        >
          <Heart className={`w-4 h-4 shrink-0 ${view.type === 'liked' ? 'text-[#E50914]' : ''}`} />
          <span className="whitespace-nowrap">Curtidas</span>
          {likedIds.size > 0 && (
            <span className="ml-auto font-mono text-xs tabular-nums text-[#71717A]">
              {likedIds.size}
            </span>
          )}
        </button>
      </nav>

      {/* Admin section — only Admin can upload */}
      {isAdmin && (
        <div className="px-3 mt-5 pt-4 border-t border-white/8 space-y-0.5 text-sm font-medium">
          <div className="px-3 pb-1.5 text-xs text-[#71717A]">Administração</div>
          <button
            type="button"
            onClick={() => navigate({ type: 'admin', tab: 'upload' })}
            className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg transition-colors cursor-pointer ${
              view.type === 'admin' && view.tab === 'upload'
                ? 'bg-[#E50914]/15 text-white'
                : 'text-[#A1A1AA] hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            <FolderUp className="w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">Adicionar pastas</span>
          </button>
          <button
            type="button"
            onClick={() => navigate({ type: 'admin', tab: 'access' })}
            className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg transition-colors cursor-pointer ${
              view.type === 'admin' && view.tab === 'access'
                ? 'bg-[#E50914]/15 text-white'
                : 'text-[#A1A1AA] hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            <Users className="w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">Lista de acesso</span>
          </button>
        </div>
      )}

      {/* Scrollable folders & playlists organized by Drive folder structure */}
      <div className="flex-1 overflow-y-auto px-3 mt-5 pt-4 border-t border-white/8 space-y-4 pb-4">
        <div className="px-3 flex items-center justify-between">
          <span className="text-xs font-medium text-[#71717A]">Playlists das pastas</span>
          <button
            type="button"
            disabled={loadingLibrary}
            onClick={() => {
              if (!driveToken) {
                void handleGoogleSignIn();
                return;
              }
              setScanNonce((n) => n + 1);
            }}
            aria-label="Atualizar pastas do Google Drive"
            title={driveToken ? 'Atualizar pastas do Google Drive' : 'Reconectar Drive'}
            className="p-1 rounded text-[#A1A1AA] hover:text-white hover:bg-white/8 cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingLibrary ? 'animate-spin text-[#E50914]' : ''}`} />
          </button>
        </div>

        <div className="space-y-3">
          {folderPlaylistGroups.map((group) => (
            <div key={group.name} className="space-y-0.5">
              {folderPlaylistGroups.length > 1 && (
                <div className="px-3 pt-1 pb-0.5 text-[11px] font-medium text-[#71717A] truncate">
                  {group.name}
                </div>
              )}
              {group.folders.map((folder) => {
                const active = view.type === 'folder' && view.folderId === folder.id;
                return (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => navigate({ type: 'folder', folderId: folder.id })}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-left transition-colors cursor-pointer ${
                      active ? 'bg-white/10 text-white' : 'text-[#D4D4D8] hover:bg-white/[0.05]'
                    }`}
                  >
                    <CoverArt
                      coverUrl={folder.coverDataUrl || folder.coverUrl}
                      coverId={folder.hasCover ? `folder:${folder.id}` : folder.coverTrackId}
                      fallbackCoverId={folder.coverTrackId}
                      coverKey={folder.coverKey}
                      alt={folder.name}
                      className="w-9 h-9 rounded"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{folder.name}</div>
                      <div className="text-xs text-[#71717A] truncate">
                        {folder.trackCount} música{folder.trackCount === 1 ? '' : 's'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ))}

          {folders.length === 0 && (
            <p className="px-3 py-1 text-xs text-[#52525B]">Nenhuma pasta ainda.</p>
          )}
        </div>

        <div className="pt-3 border-t border-white/[0.06]">
          <div className="px-3 pb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-[#71717A]">Minhas playlists</span>
            <button
              type="button"
              onClick={() => setCreatePlaylistOpen(true)}
              aria-label="Criar playlist"
              className="p-1 rounded text-[#A1A1AA] hover:text-white hover:bg-white/8 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-0.5">
            {playlists.map((pl) => {
              const active = view.type === 'playlist' && view.playlistId === pl.id;
              const plTracks = pl.trackIds
                .map((id) => tracksById.get(id))
                .filter((t): t is MusicTrack => Boolean(t));
              const coverTrack = plTracks.find((t) => Boolean(t.coverDataUrl || t.coverUrl || t.hasCover));
              const fallbackFolder = plTracks[0] ? foldersById.get(plTracks[0].folderId) : undefined;
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => navigate({ type: 'playlist', playlistId: pl.id })}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-left transition-colors cursor-pointer ${
                    active ? 'bg-white/10 text-white' : 'text-[#D4D4D8] hover:bg-white/[0.05]'
                  }`}
                >
                  <CoverArt
                    coverUrl={
                      coverTrack?.coverDataUrl ||
                      coverTrack?.coverUrl ||
                      fallbackFolder?.coverDataUrl ||
                      fallbackFolder?.coverUrl
                    }
                    coverId={coverTrack?.id || fallbackFolder?.coverTrackId}
                    coverKey={pl.coverKey}
                    alt={pl.name}
                    className="w-9 h-9 rounded"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{pl.name}</div>
                    <div className="text-xs text-[#71717A] truncate">
                      Playlist · {pl.trackIds.length}
                    </div>
                  </div>
                </button>
              );
            })}
            {playlists.length === 0 && (
              <p className="px-3 py-1 text-xs text-[#52525B]">Nenhuma playlist criada.</p>
            )}
          </div>
        </div>
      </div>

      {/* Google Account footer */}
      <div className="px-4 py-3 border-t border-white/8">
        {googleUser ? (
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              {googleUser.photoURL ? (
                <img
                  src={googleUser.photoURL}
                  alt={googleUser.displayName}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover shrink-0"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-[#E50914]/20 text-[#FF4D58] flex items-center justify-center text-xs font-semibold shrink-0">
                  {googleUser.displayName.charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-medium text-white truncate">
                  {googleUser.displayName}
                </div>
                <div
                  className={`text-[11px] truncate inline-flex items-center gap-1 ${
                    googleUser.isOwner ? 'text-[#FF4D58]' : 'text-[#71717A]'
                  }`}
                >
                  {googleUser.isOwner && <ShieldCheck className="w-3 h-3 shrink-0" />}
                  {googleUser.isOwner ? 'Admin' : 'Ouvinte'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleGoogleSignOut()}
              aria-label="Sair da conta Google"
              title="Sair"
              className="p-1.5 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/8 shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <GoogleSignInButton
            onClick={() => void handleGoogleSignIn()}
            loading={authLoading}
            compact
            fullWidth
          />
        )}
      </div>
    </div>
  );

  return (
    <div className="h-screen w-full flex flex-col bg-[#0A0A0C] text-[#F4F4F5] overflow-hidden">
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-[256px] shrink-0 border-r border-white/8">
          {sidebarContent}
        </aside>

        {/* Mobile Drawer Sidebar */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/70"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative w-72 max-w-[82vw] h-full border-r border-white/10 z-50">
              {sidebarContent}
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#0A0A0C]">
          {/* Compact Top Bar */}
          <header className="shrink-0 h-14 px-4 sm:px-8 border-b border-white/[0.06] flex items-center justify-between gap-4 bg-[#0A0A0C]/90 backdrop-blur-sm">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Abrir menu"
                className="lg:hidden p-2 -ml-2 rounded-full text-[#D4D4D8] hover:bg-white/8 cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
              <span className="lg:hidden font-[family-name:var(--font-display)] font-bold text-white whitespace-nowrap">
                Msc<span className="text-[#E50914]">play</span>
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!driveToken && hasCachedLibrary && (
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  disabled={authLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${authLoading ? 'animate-spin' : ''}`} />
                  <span>Reconectar Drive</span>
                </button>
              )}
              {isAdmin && view.type !== 'admin' ? (
                <button
                  type="button"
                  onClick={() => navigate({ type: 'admin', tab: 'upload' })}
                  className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FolderUp className="w-3.5 h-3.5" />
                  <span>Adicionar pasta</span>
                </button>
              ) : !googleUser ? (
                <GoogleSignInButton
                  onClick={() => void handleGoogleSignIn()}
                  loading={authLoading}
                  compact
                />
              ) : !isAdmin ? (
                <button
                  type="button"
                  onClick={() => requestAdminAccess({ type: 'admin', tab: 'upload' })}
                  className="inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full border border-white/12 hover:bg-white/8 text-xs text-[#E4E4E7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {googleUser.photoURL ? (
                    <img
                      src={googleUser.photoURL}
                      alt={googleUser.displayName}
                      referrerPolicy="no-referrer"
                      className="w-5 h-5 rounded-full object-cover"
                    />
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-[#E50914]/25 text-[#FF4D58] flex items-center justify-center text-[10px] font-semibold">
                      {googleUser.displayName.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="max-w-[120px] truncate">{googleUser.displayName}</span>
                </button>
              ) : null}
            </div>
          </header>

          {/* Scrollable View Content */}
          <div className="flex-1 overflow-y-auto">
            {view.type === 'home' && (
              <div className="max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-10">
                <section>
                  <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
                    {getGreetingPtBr()}
                  </h1>

                  {loadingLibrary ? (
                    <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {[1, 2, 3].map((n) => (
                        <div
                          key={n}
                          className="h-16 rounded-md bg-[#16161B] animate-pulse"
                        />
                      ))}
                    </div>
                  ) : folders.length === 0 ? (
                    <div className="mt-8 rounded-xl border border-white/8 bg-[#131317] p-8 sm:p-12 text-center max-w-2xl">
                      <h2 className="text-xl font-semibold text-white">
                        A biblioteca ainda está vazia
                      </h2>
                      <p className="mt-2 text-sm text-[#A1A1AA] leading-relaxed">
                        {isAdmin
                          ? 'Envie sua primeira pasta de músicas. Elas ficarão salvas na nuvem do app para qualquer conta conectada ouvir em outros dispositivos.'
                          : 'Nenhuma pasta foi enviada ainda. Assim que o administrador adicionar músicas, elas aparecerão aqui automaticamente.'}
                      </p>
                      <div className="mt-6 flex justify-center">
                        {isAdmin ? (
                          <button
                            type="button"
                            onClick={() => navigate({ type: 'admin', tab: 'upload' })}
                            className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-sm font-semibold transition-colors cursor-pointer"
                          >
                            <FolderUp className="w-4 h-4" />
                            Adicionar pasta de músicas
                          </button>
                        ) : (
                          <GoogleSignInButton
                            onClick={() => void handleGoogleSignIn()}
                            loading={authLoading}
                            label={googleUser ? 'Trocar conta Google' : 'Entrar com o Google'}
                          />
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {folders.slice(0, 6).map((folder) => {
                        const fTracks = tracks.filter((t) => t.folderId === folder.id);
                        return (
                          <div
                            key={folder.id}
                            onClick={() => navigate({ type: 'folder', folderId: folder.id })}
                            className="group relative flex items-center gap-4 bg-[#16161B] hover:bg-[#222229] rounded-md overflow-hidden transition-colors cursor-pointer pr-4"
                          >
                            <CoverArt
                              coverUrl={folder.coverDataUrl || folder.coverUrl}
                              coverId={folder.hasCover ? `folder:${folder.id}` : folder.coverTrackId}
                              fallbackCoverId={folder.coverTrackId}
                              coverKey={folder.coverKey}
                              alt={folder.name}
                              className="w-16 h-16 shrink-0"
                            />
                            <span className="font-semibold text-sm text-white truncate flex-1">
                              {folder.name}
                            </span>
                            {fTracks.length > 0 && (
                              <button
                                type="button"
                                aria-label={`Tocar ${folder.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handlePlayTrack(fTracks[0], fTracks);
                                }}
                                className="w-10 h-10 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 shadow-lg transition-opacity cursor-pointer"
                              >
                                <Play className="w-4 h-4 fill-current ml-0.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {folders.length > 0 && (
                  <section className="space-y-4">
                    <div className="flex items-end justify-between">
                      <h2 className="text-xl font-bold text-white">Pastas adicionadas</h2>
                      <button
                        type="button"
                        onClick={() => navigate({ type: 'library' })}
                        className="text-xs font-medium text-[#A1A1AA] hover:text-white cursor-pointer"
                      >
                        Ver tudo
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
                      {folders.map((folder) => {
                        const fTracks = tracks.filter((t) => t.folderId === folder.id);
                        return (
                          <div
                            key={folder.id}
                            onClick={() => navigate({ type: 'folder', folderId: folder.id })}
                            className="group p-3.5 rounded-lg bg-[#131317] hover:bg-[#1C1C22] transition-colors cursor-pointer"
                          >
                            <div className="relative mb-3">
                              <CoverArt
                                coverUrl={folder.coverDataUrl || folder.coverUrl}
                                coverId={folder.hasCover ? `folder:${folder.id}` : folder.coverTrackId}
                                fallbackCoverId={folder.coverTrackId}
                                coverKey={folder.coverKey}
                                alt={folder.name}
                                className="w-full aspect-square rounded-md"
                              />
                              {fTracks.length > 0 && (
                                <button
                                  type="button"
                                  aria-label={`Tocar pasta ${folder.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handlePlayTrack(fTracks[0], fTracks);
                                  }}
                                  className="absolute right-2 bottom-2 w-11 h-11 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white flex items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all cursor-pointer"
                                >
                                  <Play className="w-5 h-5 fill-current ml-0.5" />
                                </button>
                              )}
                            </div>
                            <div className="text-sm font-semibold text-white truncate">
                              {folder.name}
                            </div>
                            <div className="mt-0.5 text-xs text-[#A1A1AA] truncate">
                              {folder.trackCount} faixa{folder.trackCount === 1 ? '' : 's'} ·{' '}
                              {formatTotalDuration(folder.totalDuration)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {artists.length > 0 && (
                  <section className="space-y-4">
                    <h2 className="text-xl font-bold text-white">Artistas</h2>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
                      {artists.slice(0, 5).map((artist) => (
                        <button
                          key={artist.name}
                          type="button"
                          onClick={() => navigate({ type: 'artist', artistName: artist.name })}
                          className="group p-3.5 rounded-lg bg-[#131317] hover:bg-[#1C1C22] transition-colors text-left cursor-pointer"
                        >
                          <CoverArt
                            coverUrl={artist.coverUrl}
                            coverId={artist.coverTrackId}
                            coverKey={artist.coverKey}
                            alt={artist.name}
                            className="w-full aspect-square rounded-full mb-3"
                          />
                          <div className="text-sm font-semibold text-white truncate">
                            {artist.name}
                          </div>
                          <div className="text-xs text-[#A1A1AA]">
                            {artist.trackCount} faixa{artist.trackCount === 1 ? '' : 's'}
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {tracks.length > 0 && (
                  <section className="space-y-4 pb-6">
                    <h2 className="text-xl font-bold text-white">Adicionadas recentemente</h2>
                    <TrackTable
                      tracks={tracks.slice(0, 12)}
                      foldersById={foldersById}
                      currentTrackId={currentTrack?.id}
                      isPlaying={isPlaying}
                      likedIds={likedIds}
                      playlists={playlists}
                      isAdmin={isAdmin}
                      onPlayTrack={handlePlayTrack}
                      onTogglePause={() => setIsPlaying((p) => !p)}
                      onToggleLike={handleToggleLike}
                      onAddToQueue={handleAddToQueue}
                      onAddToPlaylist={handleAddToPlaylist}
                      onDeleteTrack={isAdmin ? handleDeleteTrack : undefined}
                    />
                  </section>
                )}
              </div>
            )}

            {view.type === 'search' && (
              <SearchView
                query={searchQuery}
                onQueryChange={setSearchQuery}
                folders={folders}
                tracks={tracks}
                artists={artists}
                foldersById={foldersById}
                currentTrackId={currentTrack?.id}
                isPlaying={isPlaying}
                likedIds={likedIds}
                playlists={playlists}
                isAdmin={isAdmin}
                onOpenFolder={(folderId) => navigate({ type: 'folder', folderId })}
                onOpenArtist={(artistName) => navigate({ type: 'artist', artistName })}
                onPlayTrack={handlePlayTrack}
                onTogglePause={() => setIsPlaying((p) => !p)}
                onToggleLike={handleToggleLike}
                onAddToQueue={handleAddToQueue}
                onAddToPlaylist={handleAddToPlaylist}
                onDeleteTrack={isAdmin ? handleDeleteTrack : undefined}
              />
            )}

            {view.type === 'artist' && activeArtist && (
              <div>
                <div
                  className="px-4 sm:px-8 pt-10 pb-8 flex flex-col sm:flex-row sm:items-end gap-6"
                  style={{
                    background: 'linear-gradient(180deg, #421016 0%, #0A0A0C 100%)',
                  }}
                >
                  <CoverArt
                    coverUrl={activeArtist.coverUrl}
                    coverId={activeArtist.coverTrackId}
                    coverKey={activeArtist.coverKey}
                    alt={activeArtist.name}
                    className="w-40 h-40 sm:w-48 sm:h-48 rounded-full shadow-2xl"
                  />
                  <div className="min-w-0">
                    <div className="text-xs text-[#D4D4D8] mb-1">Artista</div>
                    <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white [text-wrap:balance]">
                      {activeArtist.name}
                    </h1>
                    <div className="mt-3 text-xs text-[#D4D4D8] font-mono tabular-nums">
                      {activeArtist.trackCount} faixa{activeArtist.trackCount === 1 ? '' : 's'} ·{' '}
                      {formatTotalDuration(
                        activeArtist.tracks.reduce((sum, t) => sum + (t.duration || 0), 0)
                      )}
                    </div>
                  </div>
                </div>

                <div className="max-w-6xl mx-auto px-4 sm:px-8 py-6 space-y-6">
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => handlePlayTrack(activeArtist.tracks[0], activeArtist.tracks)}
                      className="w-12 h-12 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white flex items-center justify-center cursor-pointer transition-transform hover:scale-105"
                      aria-label={`Tocar ${activeArtist.name}`}
                    >
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShuffle(true);
                        const pick =
                          activeArtist.tracks[
                            Math.floor(Math.random() * activeArtist.tracks.length)
                          ];
                        handlePlayTrack(pick, activeArtist.tracks);
                      }}
                      className="inline-flex items-center gap-2 text-sm text-[#A1A1AA] hover:text-white cursor-pointer"
                    >
                      <Shuffle className="w-4 h-4" />
                      Aleatório
                    </button>
                  </div>

                  <TrackTable
                    tracks={activeArtist.tracks}
                    foldersById={foldersById}
                    currentTrackId={currentTrack?.id}
                    isPlaying={isPlaying}
                    likedIds={likedIds}
                    playlists={playlists}
                    isAdmin={isAdmin}
                    onPlayTrack={handlePlayTrack}
                    onTogglePause={() => setIsPlaying((p) => !p)}
                    onToggleLike={handleToggleLike}
                    onAddToQueue={handleAddToQueue}
                    onAddToPlaylist={handleAddToPlaylist}
                    onDeleteTrack={isAdmin ? handleDeleteTrack : undefined}
                  />
                </div>
              </div>
            )}

            {view.type === 'library' && (
              <div className="max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <h1 className="text-3xl font-bold tracking-tight text-white">Sua biblioteca</h1>
                    {lastScannedAt && (
                      <p className="mt-1 text-xs text-[#71717A]">
                        Pastas salvas neste aparelho para abrir mais rápido.
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={loadingLibrary}
                      onClick={() => {
                        if (!driveToken) {
                          void handleGoogleSignIn();
                          return;
                        }
                        setScanNonce((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-white/12 hover:bg-white/8 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingLibrary ? 'animate-spin' : ''}`} />
                      Atualizar pastas
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreatePlaylistOpen(true)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/8 hover:bg-white/14 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Nova playlist
                    </button>
                  </div>
                </div>

                <div className="inline-flex items-center gap-1 p-1 bg-[#131317] border border-white/8 rounded-lg">
                  {(
                    [
                      ['all', 'Todas'],
                      ['folders', 'Das pastas'],
                      ['playlists', 'Minhas playlists'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setLibraryFilter(val)}
                      className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        libraryFilter === val
                          ? 'bg-[#E50914] text-white'
                          : 'text-[#A1A1AA] hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {(libraryFilter === 'all' || libraryFilter === 'folders') &&
                  folderPlaylistGroups.map((group) => (
                    <section key={group.name} className="space-y-3">
                      <h2 className="text-lg font-semibold text-white">{group.name}</h2>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
                        {group.folders.map((folder) => {
                          const fTracks = tracks.filter((t) => t.folderId === folder.id);
                          return (
                            <div
                              key={folder.id}
                              onClick={() => navigate({ type: 'folder', folderId: folder.id })}
                              className="group p-3.5 rounded-lg bg-[#131317] hover:bg-[#1C1C22] transition-colors cursor-pointer"
                            >
                              <div className="relative mb-3">
                                <CoverArt
                                  coverUrl={folder.coverDataUrl || folder.coverUrl}
                                  coverId={folder.hasCover ? `folder:${folder.id}` : folder.coverTrackId}
                                  fallbackCoverId={folder.coverTrackId}
                                  coverKey={folder.coverKey}
                                  alt={folder.name}
                                  className="w-full aspect-square rounded-md"
                                />
                                {fTracks.length > 0 && (
                                  <button
                                    type="button"
                                    aria-label={`Tocar playlist ${folder.name}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handlePlayTrack(fTracks[0], fTracks);
                                    }}
                                    className="absolute right-2 bottom-2 w-10 h-10 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white flex items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all cursor-pointer"
                                  >
                                    <Play className="w-4 h-4 fill-current ml-0.5" />
                                  </button>
                                )}
                              </div>
                              <div className="text-sm font-semibold text-white truncate">
                                {folder.name}
                              </div>
                              <div className="text-xs text-[#A1A1AA]">
                                {folder.trackCount} música{folder.trackCount === 1 ? '' : 's'}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))}

                {(libraryFilter === 'all' || libraryFilter === 'playlists') && (
                  <section className="space-y-3">
                    {libraryFilter === 'all' && playlists.length > 0 && (
                      <h2 className="text-lg font-semibold text-white">Minhas playlists</h2>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
                      {playlists.map((pl) => {
                        const plTracks = pl.trackIds
                          .map((id) => tracksById.get(id))
                          .filter((t): t is MusicTrack => Boolean(t));
                        const firstCover = plTracks.find((t) =>
                          Boolean(t.coverDataUrl || t.coverUrl || t.hasCover)
                        );
                        const fallbackFolder = plTracks[0]
                          ? foldersById.get(plTracks[0].folderId)
                          : undefined;
                        return (
                          <div
                            key={pl.id}
                            onClick={() => navigate({ type: 'playlist', playlistId: pl.id })}
                            className="p-3.5 rounded-lg bg-[#131317] hover:bg-[#1C1C22] transition-colors cursor-pointer"
                          >
                            <CoverArt
                              coverUrl={
                                firstCover?.coverDataUrl ||
                                firstCover?.coverUrl ||
                                fallbackFolder?.coverDataUrl ||
                                fallbackFolder?.coverUrl
                              }
                              coverId={firstCover?.id || fallbackFolder?.coverTrackId}
                              coverKey={pl.coverKey}
                              alt={pl.name}
                              className="w-full aspect-square rounded-md mb-3"
                            />
                            <div className="text-sm font-semibold text-white truncate">{pl.name}</div>
                            <div className="text-xs text-[#A1A1AA]">
                              Playlist · {pl.trackIds.length}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {playlistsHasMore && libraryFilter !== 'folders' && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      disabled={loadingMorePlaylists}
                      onClick={() => void handleLoadMorePlaylists()}
                      className="px-5 py-2 rounded-full bg-white/8 hover:bg-white/14 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
                    >
                      {loadingMorePlaylists ? 'Carregando...' : 'Carregar mais playlists'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {view.type === 'liked' && (
              <div>
                <div
                  className="px-4 sm:px-8 pt-10 pb-8 flex flex-col sm:flex-row sm:items-end gap-6"
                  style={{
                    background: 'linear-gradient(180deg, #4F0A12 0%, #0A0A0C 100%)',
                  }}
                >
                  <CoverArt
                    coverKey="liked"
                    alt="Músicas curtidas"
                    className="w-40 h-40 sm:w-48 sm:h-48 rounded-lg shadow-2xl"
                  />
                  <div>
                    <div className="text-xs text-[#D4D4D8] mb-1">Coleção</div>
                    <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-white">
                      Músicas curtidas
                    </h1>
                    <div className="mt-3 text-sm text-[#D4D4D8]">
                      {likedTracks.length} faixa{likedTracks.length === 1 ? '' : 's'}
                    </div>
                  </div>
                </div>

                <div className="max-w-6xl mx-auto px-4 sm:px-8 py-6 space-y-6">
                  {likedTracks.length > 0 && (
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => handlePlayTrack(likedTracks[0], likedTracks)}
                        className="w-12 h-12 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white flex items-center justify-center cursor-pointer transition-transform hover:scale-105"
                        aria-label="Tocar músicas curtidas"
                      >
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShuffle(true);
                          const random =
                            likedTracks[Math.floor(Math.random() * likedTracks.length)];
                          handlePlayTrack(random, likedTracks);
                        }}
                        className="inline-flex items-center gap-2 text-sm text-[#A1A1AA] hover:text-white cursor-pointer"
                      >
                        <Shuffle className="w-4 h-4" />
                        Aleatório
                      </button>
                    </div>
                  )}

                  <TrackTable
                    tracks={likedTracks}
                    foldersById={foldersById}
                    currentTrackId={currentTrack?.id}
                    isPlaying={isPlaying}
                    likedIds={likedIds}
                    playlists={playlists}
                    isAdmin={isAdmin}
                    onPlayTrack={handlePlayTrack}
                    onTogglePause={() => setIsPlaying((p) => !p)}
                    onToggleLike={handleToggleLike}
                    onAddToQueue={handleAddToQueue}
                    onAddToPlaylist={handleAddToPlaylist}
                    onDeleteTrack={isAdmin ? handleDeleteTrack : undefined}
                    emptyMessage="Clique no coração ao lado de qualquer música para salvá-la aqui."
                  />

                  {likesHasMore && (
                    <div className="flex justify-center pt-2">
                      <button
                        type="button"
                        disabled={loadingMoreLikes}
                        onClick={() => void handleLoadMoreLikes()}
                        className="px-5 py-2 rounded-full bg-white/8 hover:bg-white/14 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
                      >
                        {loadingMoreLikes ? 'Carregando...' : 'Carregar mais curtidas'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {view.type === 'folder' && activeFolder && (
              <div>
                <div
                  className="px-4 sm:px-8 pt-10 pb-8 flex flex-col sm:flex-row sm:items-end gap-6"
                  style={{
                    background: `linear-gradient(180deg, ${getCoverTint(activeFolder.coverKey)} 0%, #0A0A0C 100%)`,
                  }}
                >
                  <CoverArt
                    coverUrl={activeFolder.coverDataUrl || activeFolder.coverUrl}
                    coverId={
                      activeFolder.hasCover
                        ? `folder:${activeFolder.id}`
                        : activeFolder.coverTrackId
                    }
                    fallbackCoverId={activeFolder.coverTrackId}
                    coverKey={activeFolder.coverKey}
                    alt={activeFolder.name}
                    className="w-40 h-40 sm:w-48 sm:h-48 rounded-lg shadow-2xl"
                  />
                  <div className="min-w-0">
                    <div className="text-xs text-[#D4D4D8] mb-1">Pasta</div>
                    <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white [text-wrap:balance]">
                      {activeFolder.name}
                    </h1>
                    {activeFolder.description && (
                      <p className="mt-2 text-sm text-[#D4D4D8]/85 max-w-2xl">
                        {activeFolder.description}
                      </p>
                    )}
                    <div className="mt-3 text-xs text-[#D4D4D8] font-mono tabular-nums">
                      {activeFolderTracks.length} faixa{activeFolderTracks.length === 1 ? '' : 's'} ·{' '}
                      {formatTotalDuration(
                        activeFolderTracks.reduce((sum, t) => sum + (t.duration || 0), 0)
                      )}
                    </div>
                  </div>
                </div>

                <div className="max-w-6xl mx-auto px-4 sm:px-8 py-6 space-y-6">
                  <div className="flex flex-wrap items-center gap-4">
                    {activeFolderTracks.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const playingThisFolder =
                              currentTrack &&
                              activeFolderTracks.some((t) => t.id === currentTrack.id);
                            if (playingThisFolder) {
                              setIsPlaying((p) => !p);
                            } else {
                              handlePlayTrack(activeFolderTracks[0], activeFolderTracks);
                            }
                          }}
                          className="w-12 h-12 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white flex items-center justify-center cursor-pointer transition-transform hover:scale-105"
                          aria-label="Tocar pasta"
                        >
                          {isPlaying &&
                          currentTrack &&
                          activeFolderTracks.some((t) => t.id === currentTrack.id) ? (
                            <Pause className="w-5 h-5 fill-current" />
                          ) : (
                            <Play className="w-5 h-5 fill-current ml-0.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShuffle(true);
                            const pick =
                              activeFolderTracks[
                                Math.floor(Math.random() * activeFolderTracks.length)
                              ];
                            handlePlayTrack(pick, activeFolderTracks);
                          }}
                          className="inline-flex items-center gap-2 text-sm text-[#A1A1AA] hover:text-white cursor-pointer"
                        >
                          <Shuffle className="w-4 h-4" />
                          Aleatório
                        </button>
                      </>
                    )}

                    {isAdmin && (
                      <div className="ml-auto flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingFolder(activeFolder)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-white/12 text-xs text-[#E4E4E7] hover:bg-white/8 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Editar pasta
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate({ type: 'admin', tab: 'upload' })}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-white/12 text-xs text-[#E4E4E7] hover:bg-white/8 cursor-pointer"
                        >
                          <FolderUp className="w-3.5 h-3.5" />
                          Adicionar faixas
                        </button>
                      </div>
                    )}
                  </div>

                  <TrackTable
                    tracks={activeFolderTracks}
                    foldersById={foldersById}
                    currentTrackId={currentTrack?.id}
                    isPlaying={isPlaying}
                    likedIds={likedIds}
                    playlists={playlists}
                    isAdmin={isAdmin}
                    onPlayTrack={handlePlayTrack}
                    onTogglePause={() => setIsPlaying((p) => !p)}
                    onToggleLike={handleToggleLike}
                    onAddToQueue={handleAddToQueue}
                    onAddToPlaylist={handleAddToPlaylist}
                    onDeleteTrack={isAdmin ? handleDeleteTrack : undefined}
                    emptyMessage="Nenhuma faixa encontrada nesta pasta."
                  />
                </div>
              </div>
            )}

            {view.type === 'folder' && !activeFolder && (
              <div className="max-w-xl mx-auto px-6 py-20 text-center space-y-4">
                <h1 className="text-xl font-semibold text-white">Pasta não encontrada</h1>
                <p className="text-sm text-[#A1A1AA]">
                  Esta pasta foi removida do app.
                </p>
                <button
                  type="button"
                  onClick={() => navigate({ type: 'home' })}
                  className="px-5 py-2 rounded-full bg-white/10 hover:bg-white/16 text-sm text-white cursor-pointer"
                >
                  Voltar ao início
                </button>
              </div>
            )}

            {view.type === 'playlist' && activePlaylist && (
              <div>
                <div
                  className="px-4 sm:px-8 pt-10 pb-8 flex flex-col sm:flex-row sm:items-end gap-6"
                  style={{
                    background: `linear-gradient(180deg, ${getCoverTint(activePlaylist.coverKey)} 0%, #0A0A0C 100%)`,
                  }}
                >
                  <CoverArt
                    coverUrl={
                      activePlaylistTracks.find((t) => t.coverDataUrl || t.coverUrl)?.coverDataUrl ||
                      activePlaylistTracks.find((t) => t.coverDataUrl || t.coverUrl)?.coverUrl ||
                      (activePlaylistTracks[0]
                        ? foldersById.get(activePlaylistTracks[0].folderId)?.coverDataUrl ||
                          foldersById.get(activePlaylistTracks[0].folderId)?.coverUrl
                        : undefined)
                    }
                    coverId={
                      activePlaylistTracks.find((t) => t.hasCover)?.id ||
                      (activePlaylistTracks[0]
                        ? foldersById.get(activePlaylistTracks[0].folderId)?.coverTrackId
                        : undefined)
                    }
                    coverKey={activePlaylist.coverKey}
                    alt={activePlaylist.name}
                    className="w-40 h-40 sm:w-48 sm:h-48 rounded-lg shadow-2xl"
                  />
                  <div className="min-w-0">
                    <div className="text-xs text-[#D4D4D8] mb-1">Playlist</div>
                    <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">
                      {activePlaylist.name}
                    </h1>
                    {activePlaylist.description && (
                      <p className="mt-2 text-sm text-[#D4D4D8]/85 max-w-2xl">
                        {activePlaylist.description}
                      </p>
                    )}
                    <div className="mt-3 text-xs text-[#D4D4D8] font-mono tabular-nums">
                      {activePlaylistTracks.length} faixa
                      {activePlaylistTracks.length === 1 ? '' : 's'}
                    </div>
                  </div>
                </div>

                <div className="max-w-6xl mx-auto px-4 sm:px-8 py-6 space-y-6">
                  <div className="flex flex-wrap items-center gap-4">
                    {activePlaylistTracks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handlePlayTrack(activePlaylistTracks[0], activePlaylistTracks)}
                        className="w-12 h-12 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white flex items-center justify-center cursor-pointer transition-transform hover:scale-105"
                        aria-label="Tocar playlist"
                      >
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      </button>
                    )}
                    <div className="ml-auto flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingPlaylist(activePlaylist)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-white/12 text-xs text-[#E4E4E7] hover:bg-white/8 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePlaylist(activePlaylist)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-white/12 text-xs text-red-400 hover:bg-red-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Excluir
                      </button>
                    </div>
                  </div>

                  <TrackTable
                    tracks={activePlaylistTracks}
                    foldersById={foldersById}
                    currentTrackId={currentTrack?.id}
                    isPlaying={isPlaying}
                    likedIds={likedIds}
                    playlists={playlists}
                    isAdmin={isAdmin}
                    onPlayTrack={handlePlayTrack}
                    onTogglePause={() => setIsPlaying((p) => !p)}
                    onToggleLike={handleToggleLike}
                    onAddToQueue={handleAddToQueue}
                    onAddToPlaylist={handleAddToPlaylist}
                    onDeleteTrack={isAdmin ? handleDeleteTrack : undefined}
                    emptyMessage="Adicione músicas a esta playlist pelo menu de opções de qualquer faixa."
                  />
                </div>
              </div>
            )}

            {view.type === 'admin' && isAdmin && (
              <AdminPanel
                tab={view.tab}
                onTabChange={(nextTab) => setView({ type: 'admin', tab: nextTab })}
                settings={appSettings}
                onSettingsSaved={setAppSettings}
                folders={folders}
                tracks={tracks}
                scanningDrive={driveStatus === 'checking'}
                onRescanDrive={() => setScanNonce((n) => n + 1)}
                onNotify={notify}
                onOpenFolder={(folderId) => navigate({ type: 'folder', folderId })}
                onSignOut={handleGoogleSignOut}
              />
            )}
          </div>
        </main>

        {/* Queue Drawer */}
        <QueueDrawer
          open={queueOpen}
          currentTrack={currentTrack}
          queue={queue}
          foldersById={foldersById}
          onClose={() => setQueueOpen(false)}
          onPlayFromQueue={(track) => {
            setCurrentTrack(track);
            setIsPlaying(true);
            void loadLocalAudioForTrack(track);
          }}
          onRemoveFromQueue={(trackId) => setQueue((prev) => prev.filter((t) => t.id !== trackId))}
        />
      </div>

      {/* Bottom Audio Player */}
      <PlayerBar
        currentTrack={currentTrack}
        currentFolder={currentTrack ? foldersById.get(currentTrack.folderId) : undefined}
        streamUrl={streamUrl}
        loadingStream={loadingStream}
        streamError={streamError}
        isPlaying={isPlaying}
        shuffle={shuffle}
        repeat={repeat}
        liked={currentTrack ? likedIds.has(currentTrack.id) : false}
        queueOpen={queueOpen}
        onSetPlaying={setIsPlaying}
        onNext={handleNext}
        onPrev={handlePrev}
        onPrefetchNext={handlePrefetchNext}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onCycleRepeat={() =>
          setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
        }
        onToggleLike={() => {
          if (currentTrack) void handleToggleLike(currentTrack.id);
        }}
        onToggleQueue={() => setQueueOpen((q) => !q)}
        onStreamError={handlePlayerStreamError}
      />

      {/* Modals */}
      <AdminAuthModal
        open={adminAuthOpen}
        user={googleUser}
        authLoading={authLoading}
        authError={authError}
        onClose={() => {
          setAdminAuthOpen(false);
          setAuthError(null);
          pendingAdminViewRef.current = null;
        }}
        onSignIn={handleGoogleSignIn}
        onSignOut={handleGoogleSignOut}
      />
      <PlaylistModal
        open={createPlaylistOpen}
        titleLabel="Criar playlist"
        submitLabel="Criar"
        onClose={() => setCreatePlaylistOpen(false)}
        onSubmit={handleCreatePlaylist}
      />
      <PlaylistModal
        key={editingFolder?.id || 'edit-folder'}
        open={Boolean(editingFolder)}
        initialName={editingFolder?.name}
        initialDescription={editingFolder?.description}
        initialCover={editingFolder?.coverKey}
        titleLabel="Editar pasta"
        submitLabel="Salvar alterações"
        onClose={() => setEditingFolder(null)}
        onSubmit={handleUpdateFolder}
      />
      <PlaylistModal
        key={editingPlaylist?.id || 'edit-playlist'}
        open={Boolean(editingPlaylist)}
        initialName={editingPlaylist?.name}
        initialDescription={editingPlaylist?.description}
        initialCover={editingPlaylist?.coverKey}
        titleLabel="Editar playlist"
        submitLabel="Salvar alterações"
        onClose={() => setEditingPlaylist(null)}
        onSubmit={handleUpdatePlaylist}
      />

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] text-center px-5 py-2.5 rounded-2xl bg-[#1C1C22] border border-white/12 text-sm text-white shadow-2xl"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MscplayApp />
    </ErrorBoundary>
  );
}
