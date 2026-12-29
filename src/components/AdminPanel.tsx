import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderUp,
  ImagePlus,
  Loader2,
  LogOut,
  Music,
  Trash2,
  Upload,
  UserCheck,
  UserMinus,
  UserPlus,
  XCircle,
} from 'lucide-react';
import {
  COVER_OPTIONS,
  createSafeId,
  formatFileSize,
  formatTotalDuration,
  truncate,
} from '../lib/covers';
import { extractAudioMetadata, isSupportedAudioFile } from '../lib/audioMeta';
import {
  clearAllLocalData,
  deleteFolderWithTracks,
  deleteMemberById,
  getBrowserStorageStats,
  saveCoverBlob,
  saveFolder,
  saveMember,
  saveTrackWithBlob,
} from '../lib/localDb';
import type {
  AccessStatus,
  CoverKey,
  LocalMember,
  MusicFolder,
  MusicTrack,
} from '../lib/types';
import { CoverArt } from './CoverArt';

interface UploadQueueItem {
  id: string;
  file: File;
  title: string;
  artist: string;
  size: number;
  progress: number;
  status: 'pending' | 'saving' | 'done' | 'error';
  error?: string;
}

interface AdminPanelProps {
  tab: 'upload' | 'access';
  onTabChange: (tab: 'upload' | 'access') => void;
  folders: MusicFolder[];
  tracks: MusicTrack[];
  members: LocalMember[];
  onRefreshData: () => Promise<void>;
  onNotify: (message: string) => void;
  onOpenFolder: (folderId: string) => void;
  onClearPlayback: () => void;
  ownerEmail: string;
  onSignOut: () => Promise<void>;
}

async function readFilesFromDropEvent(e: DragEvent<HTMLDivElement>): Promise<File[]> {
  const items = Array.from(e.dataTransfer.items || []);
  const results: File[] = [];

  const traverseEntry = async (entry: FileSystemEntry, prefix = ''): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      await new Promise<void>((resolve) => {
        fileEntry.file(
          (file) => {
            if (!file.webkitRelativePath && prefix) {
              try {
                Object.defineProperty(file, 'webkitRelativePath', {
                  value: `${prefix}${file.name}`,
                  configurable: true,
                });
              } catch {
                // read-only property in some browsers
              }
            }
            results.push(file);
            resolve();
          },
          () => resolve()
        );
      });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const entries: FileSystemEntry[] = [];
      await new Promise<void>((resolve) => {
        const readBatch = () => {
          reader.readEntries(
            (batch) => {
              if (batch.length === 0) {
                resolve();
              } else {
                entries.push(...batch);
                readBatch();
              }
            },
            () => resolve()
          );
        };
        readBatch();
      });
      for (const child of entries) {
        await traverseEntry(child, `${prefix}${entry.name}/`);
      }
    }
  };

  let usedEntries = false;
  for (const item of items) {
    const entry = item.webkitGetAsEntry?.();
    if (entry) {
      usedEntries = true;
      await traverseEntry(entry);
    }
  }

  if (!usedEntries) {
    return Array.from(e.dataTransfer.files || []);
  }
  return results;
}

export function AdminPanel({
  tab,
  onTabChange,
  folders,
  tracks,
  members,
  onRefreshData,
  onNotify,
  onOpenFolder,
  onClearPlayback,
  ownerEmail,
  onSignOut,
}: AdminPanelProps) {
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const customCoverInputRef = useRef<HTMLInputElement | null>(null);

  // Import state
  const [targetMode, setTargetMode] = useState<'new' | 'existing'>('new');
  const [selectedFolderId, setSelectedFolderId] = useState<string>(folders[0]?.id || '');
  const [folderName, setFolderName] = useState('');
  const [folderDesc, setFolderDesc] = useState('');
  const [coverKey, setCoverKey] = useState<CoverKey>('vinyl');
  const [customCoverFile, setCustomCoverFile] = useState<File | null>(null);
  const [customCoverPreview, setCustomCoverPreview] = useState<string | null>(null);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [storageStats, setStorageStats] = useState<{
    fileCount: number;
    totalBytes: number;
    quotaBytes: number | null;
  } | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);
  const [deletingFolderId, setDeletingFolderId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  // Local access list state
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberNote, setMemberNote] = useState('');
  const [memberError, setMemberError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedFolderId && folders.length > 0) {
      setSelectedFolderId(folders[0].id);
    }
  }, [folders, selectedFolderId]);

  useEffect(() => {
    if (tab === 'upload') {
      void getBrowserStorageStats().then(setStorageStats);
    }
  }, [tab, tracks.length]);

  useEffect(() => {
    return () => {
      if (customCoverPreview) URL.revokeObjectURL(customCoverPreview);
    };
  }, [customCoverPreview]);

  const handleCustomCoverPick = (file: File | null) => {
    if (customCoverPreview) URL.revokeObjectURL(customCoverPreview);
    if (!file || !file.type.startsWith('image/')) {
      setCustomCoverFile(null);
      setCustomCoverPreview(null);
      return;
    }
    setCustomCoverFile(file);
    setCustomCoverPreview(URL.createObjectURL(file));
  };

  const stageFiles = (rawFiles: File[]) => {
    const audioFiles = rawFiles.filter(isSupportedAudioFile);
    if (audioFiles.length === 0) {
      onNotify('Nenhum arquivo de áudio compatível foi encontrado.');
      return;
    }

    if (targetMode === 'new' && !folderName.trim()) {
      const firstPath =
        (audioFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const segs = firstPath.split('/').filter(Boolean);
      if (segs.length >= 2) {
        setFolderName(segs[0].slice(0, 120));
      }
    }

    if (targetMode === 'new' && queue.length === 0) {
      const nextCover = COVER_OPTIONS[folders.length % 4].key;
      setCoverKey(nextCover);
    }

    const sorted = [...audioFiles].sort((a, b) => a.name.localeCompare(b.name));
    const items: UploadQueueItem[] = sorted.map((file) => ({
      id: createSafeId('q'),
      file,
      title: file.name.replace(/\.[^.]+$/, ''),
      artist: 'Lendo metadados e capa original...',
      size: file.size,
      progress: 0,
      status: 'pending',
    }));

    setQueue((prev) => [...prev, ...items]);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const files = await readFilesFromDropEvent(e);
    stageFiles(files);
  };

  const startSaveToBrowserDb = async () => {
    const pendingItems = queue.filter((q) => q.status === 'pending' || q.status === 'error');
    if (pendingItems.length === 0) return;

    setSaving(true);

    try {
      let targetFolder: MusicFolder;
      const existingFolder = folders.find((f) => f.id === selectedFolderId);

      if (targetMode === 'existing' && existingFolder) {
        targetFolder = { ...existingFolder };
      } else {
        const cleanName = truncate(folderName.trim() || 'Nova Pasta de Músicas', 120);
        const now = Date.now();
        const folderId = createSafeId('fld');
        targetFolder = {
          id: folderId,
          name: cleanName,
          description: truncate(folderDesc.trim(), 300),
          coverKey,
          hasCover: Boolean(customCoverFile),
          trackCount: 0,
          totalDuration: 0,
          createdAt: now,
          updatedAt: now,
        };
        if (customCoverFile) {
          await saveCoverBlob(`folder:${folderId}`, customCoverFile);
        }
        await saveFolder(targetFolder);
      }

      let addedCount = 0;
      let addedDuration = 0;
      let extractedCovers = 0;
      let firstCoverTrackId = targetFolder.coverTrackId;

      for (const item of pendingItems) {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: 'saving', progress: 25, error: undefined } : q
          )
        );

        try {
          const meta = await extractAudioMetadata(
            item.file,
            targetFolder.name,
            targetFolder.trackCount + addedCount + 1
          );

          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, progress: 65 } : q))
          );

          const hasCover = Boolean(meta.coverBlob);
          const track: MusicTrack = {
            id: createSafeId('trk'),
            folderId: targetFolder.id,
            title: truncate(meta.title || item.file.name, 180),
            artist: truncate(meta.artist || 'Artista desconhecido', 140),
            album: truncate(meta.album || targetFolder.name, 140),
            fileName: truncate(item.file.name, 240),
            mimeType: truncate(item.file.type || 'audio/mpeg', 80),
            fileSize: item.file.size,
            duration: meta.duration,
            trackNumber: meta.trackNumber,
            relativePath: truncate(meta.relativePath, 300),
            hasCover,
            createdAt: Date.now(),
          };

          await saveTrackWithBlob(track, item.file, meta.coverBlob);

          if (hasCover) {
            extractedCovers += 1;
            if (!firstCoverTrackId) {
              firstCoverTrackId = track.id;
            }
          }

          addedCount += 1;
          addedDuration += meta.duration;

          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    title: meta.title,
                    artist: hasCover ? `${meta.artist} · Capa original` : meta.artist,
                    progress: 100,
                    status: 'done',
                  }
                : q
            )
          );
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Erro ao salvar no banco de dados do navegador.';
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: 'error', error: message } : q))
          );
        }
      }

      if (addedCount > 0) {
        await saveFolder({
          ...targetFolder,
          coverTrackId: firstCoverTrackId,
          trackCount: targetFolder.trackCount + addedCount,
          totalDuration: targetFolder.totalDuration + addedDuration,
          updatedAt: Date.now(),
        });

        await onRefreshData();
        onNotify(
          extractedCovers > 0
            ? `${addedCount} música${addedCount > 1 ? 's' : ''} salva${addedCount > 1 ? 's' : ''} (${extractedCovers} com capa original).`
            : `${addedCount} música${addedCount > 1 ? 's' : ''} salva${addedCount > 1 ? 's' : ''} em "${targetFolder.name}".`
        );
        setFolderName('');
        setFolderDesc('');
        handleCustomCoverPick(null);
        void getBrowserStorageStats().then(setStorageStats);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteFolder = async (folder: MusicFolder) => {
    setDeletingFolderId(folder.id);
    try {
      await deleteFolderWithTracks(folder.id);
      await onRefreshData();
      setConfirmDeleteFolderId(null);
      onNotify(`Pasta "${folder.name}" removida do navegador.`);
      void getBrowserStorageStats().then(setStorageStats);
    } finally {
      setDeletingFolderId(null);
    }
  };

  const handleClearAll = async () => {
    await clearAllLocalData();
    onClearPlayback();
    await onRefreshData();
    setConfirmClearAll(false);
    setQueue([]);
    void getBrowserStorageStats().then(setStorageStats);
    onNotify('Banco de dados do navegador limpo.');
  };

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = memberEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setMemberError('Informe um e-mail válido.');
      return;
    }

    const exists = members.some((m) => m.email.toLowerCase() === cleanEmail);
    if (exists) {
      setMemberError('Este e-mail já está na lista.');
      return;
    }

    setMemberError(null);
    const now = Date.now();
    await saveMember({
      id: createSafeId('mem'),
      email: truncate(cleanEmail, 200),
      displayName: truncate(memberName.trim() || cleanEmail.split('@')[0], 120),
      note: truncate(memberNote.trim(), 160),
      role: 'listener',
      status: 'approved',
      createdAt: now,
      updatedAt: now,
    });
    await onRefreshData();
    setMemberName('');
    setMemberEmail('');
    setMemberNote('');
    onNotify(`${cleanEmail} adicionado à lista local.`);
  };

  const handleMemberStatus = async (member: LocalMember, status: AccessStatus) => {
    await saveMember({
      ...member,
      status,
      updatedAt: Date.now(),
    });
    await onRefreshData();
    onNotify(
      status === 'approved'
        ? `Acesso liberado para ${member.displayName}.`
        : `Acesso revogado para ${member.displayName}.`
    );
  };

  const handleDeleteMember = async (member: LocalMember) => {
    await deleteMemberById(member.id);
    await onRefreshData();
    onNotify(`${member.displayName} removido da lista.`);
  };

  const approvedCount = members.filter((m) => m.status === 'approved').length;
  const revokedCount = members.filter((m) => m.status === 'revoked').length;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-8">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Área do Administrador</h1>
          <p className="mt-1.5 text-sm text-[#A1A1AA]">
            Conta autorizada: <span className="font-mono text-[#E4E4E7]">{ownerEmail}</span>. As músicas e capas originais ficam salvas no banco de dados deste navegador.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/8 hover:bg-white/14 text-xs text-white cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair da conta
          </button>
        </div>
      </header>

      <div className="flex items-center gap-1 p-1 bg-[#131317] rounded-lg border border-white/8 w-fit">
        <button
          type="button"
          onClick={() => onTabChange('upload')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            tab === 'upload'
              ? 'bg-[#E50914] text-white'
              : 'text-[#A1A1AA] hover:text-white'
          }`}
        >
          Pastas e arquivos
        </button>
        <button
          type="button"
          onClick={() => onTabChange('access')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            tab === 'access'
              ? 'bg-[#E50914] text-white'
              : 'text-[#A1A1AA] hover:text-white'
          }`}
        >
          Lista de acesso
        </button>
      </div>

      {tab === 'upload' ? (
        <div className="space-y-8">
          {/* Storage metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-white/8">
            <div>
              <div className="text-xs text-[#A1A1AA]">Pastas</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {folders.length}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#A1A1AA]">Músicas salvas</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {tracks.length}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#A1A1AA]">Espaço usado</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {storageStats ? formatFileSize(storageStats.totalBytes) : '—'}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#A1A1AA]">Limite estimado</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {storageStats?.quotaBytes ? formatFileSize(storageStats.quotaBytes) : 'Local'}
              </div>
            </div>
          </div>

          {/* Target folder mode */}
          <section className="space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setTargetMode('new')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  targetMode === 'new'
                    ? 'bg-white text-[#050505]'
                    : 'bg-[#131317] text-[#A1A1AA] hover:text-white border border-white/8'
                }`}
              >
                Criar nova pasta
              </button>
              <button
                type="button"
                disabled={folders.length === 0}
                onClick={() => setTargetMode('existing')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 ${
                  targetMode === 'existing'
                    ? 'bg-white text-[#050505]'
                    : 'bg-[#131317] text-[#A1A1AA] hover:text-white border border-white/8'
                }`}
              >
                Adicionar a pasta existente
              </button>
            </div>

            {targetMode === 'new' ? (
              <div className="grid sm:grid-cols-[1fr_auto] gap-5 items-start">
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="folder-name"
                      className="block text-xs font-medium text-[#A1A1AA] mb-1.5"
                    >
                      Nome da pasta
                    </label>
                    <input
                      id="folder-name"
                      type="text"
                      maxLength={120}
                      value={folderName}
                      onChange={(e) => setFolderName(e.target.value)}
                      placeholder="Ex: Clássicos MPB, Treino, Rock 90s..."
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#131317] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="folder-desc"
                      className="block text-xs font-medium text-[#A1A1AA] mb-1.5"
                    >
                      Descrição (opcional)
                    </label>
                    <input
                      id="folder-desc"
                      type="text"
                      maxLength={300}
                      value={folderDesc}
                      onChange={(e) => setFolderDesc(e.target.value)}
                      placeholder="Uma descrição curta sobre esta pasta"
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#131317] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
                    />
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
                    Capa padrão (ou automática da música)
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      ref={customCoverInputRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleCustomCoverPick(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => customCoverInputRef.current?.click()}
                      title="Enviar capa própria"
                      className={`w-12 h-12 rounded-md overflow-hidden border border-dashed flex items-center justify-center cursor-pointer transition-colors ${
                        customCoverPreview
                          ? 'border-[#E50914] ring-2 ring-[#E50914]'
                          : 'border-white/25 text-[#A1A1AA] hover:text-white hover:border-white/50'
                      }`}
                    >
                      {customCoverPreview ? (
                        <img
                          src={customCoverPreview}
                          alt="Capa selecionada"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ImagePlus className="w-4 h-4" />
                      )}
                    </button>
                    {COVER_OPTIONS.slice(0, 4).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          handleCustomCoverPick(null);
                          setCoverKey(opt.key);
                        }}
                        title={opt.label}
                        className={`w-12 h-12 rounded-md overflow-hidden cursor-pointer transition-all ${
                          !customCoverPreview && coverKey === opt.key
                            ? 'ring-2 ring-[#E50914] ring-offset-2 ring-offset-[#0A0A0C]'
                            : 'opacity-65 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={opt.src}
                          alt={opt.label}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="existing-folder"
                  className="block text-xs font-medium text-[#A1A1AA] mb-1.5"
                >
                  Escolha a pasta de destino
                </label>
                <select
                  id="existing-folder"
                  value={selectedFolderId}
                  onChange={(e) => setSelectedFolderId(e.target.value)}
                  className="w-full sm:max-w-md px-3.5 py-2.5 rounded-lg bg-[#131317] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E50914]"
                >
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.trackCount} faixa{f.trackCount === 1 ? '' : 's'})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Drag and drop zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`rounded-xl border border-dashed p-8 sm:p-10 text-center transition-colors ${
                dragActive
                  ? 'border-[#E50914] bg-[#E50914]/10'
                  : 'border-white/15 bg-[#131317]/60 hover:border-white/25'
              }`}
            >
              <FolderUp className="w-9 h-9 mx-auto text-[#E50914] mb-3" />
              <h2 className="text-base font-semibold text-white">
                Arraste uma pasta de músicas para cá
              </h2>
              <p className="mt-1 text-xs text-[#A1A1AA]">
                Lê título, artista, álbum e a capa original embutida em arquivos MP3, FLAC e M4A.
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  webkitdirectory=""
                  onChange={(e) => {
                    if (e.target.files) stageFiles(Array.from(e.target.files));
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <input
                  ref={filesInputRef}
                  type="file"
                  multiple
                  accept="audio/*,.mp3,.wav,.flac,.m4a,.mp4,.aac,.ogg,.oga,.opus,.webm"
                  onChange={(e) => {
                    if (e.target.files) stageFiles(Array.from(e.target.files));
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  <FolderUp className="w-4 h-4" />
                  Selecionar pasta
                </button>
                <button
                  type="button"
                  onClick={() => filesInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/8 hover:bg-white/14 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <Music className="w-4 h-4" />
                  Escolher arquivos
                </button>
              </div>
            </div>

            {/* Staged queue */}
            {queue.length > 0 && (
              <div className="bg-[#131317] border border-white/8 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/8 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm font-medium text-white">
                    Fila para salvar ·{' '}
                    <span className="font-mono tabular-nums text-[#A1A1AA]">
                      {queue.filter((q) => q.status === 'done').length}/{queue.length} salvas
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    {!saving && (
                      <button
                        type="button"
                        onClick={() => setQueue([])}
                        className="text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                      >
                        Limpar lista
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving || queue.every((q) => q.status === 'done')}
                      onClick={startSaveToBrowserDb}
                      className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {saving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {saving ? 'Salvando...' : 'Salvar no navegador'}
                    </button>
                  </div>
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.05]">
                  {queue.map((item) => (
                    <div key={item.id} className="px-5 py-3 flex items-center gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm text-white truncate">{item.title}</div>
                        <div className="text-xs text-[#A1A1AA] truncate">
                          {item.error ? (
                            <span className="text-red-400">{item.error}</span>
                          ) : (
                            `${item.artist} · ${formatFileSize(item.size)}`
                          )}
                        </div>
                        {item.status === 'saving' && (
                          <div className="mt-1.5 h-1 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-[#E50914] transition-all duration-150"
                              style={{ width: `${item.progress}%` }}
                            />
                          </div>
                        )}
                      </div>

                      <div className="shrink-0 text-xs font-mono tabular-nums">
                        {item.status === 'pending' && (
                          <span className="text-[#71717A]">Aguardando</span>
                        )}
                        {item.status === 'saving' && (
                          <span className="text-[#FF4D58]">{item.progress}%</span>
                        )}
                        {item.status === 'done' && (
                          <span className="inline-flex items-center gap-1 text-[#FF4D58]">
                            <CheckCircle2 className="w-4 h-4" />
                            OK
                          </span>
                        )}
                        {item.status === 'error' && (
                          <span className="inline-flex items-center gap-1 text-red-400">
                            <AlertCircle className="w-4 h-4" />
                            Erro
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Existing folders management */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-white">Pastas salvas neste navegador</h2>
              {folders.length > 0 && (
                <div>
                  {confirmClearAll ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleClearAll}
                        className="px-3 py-1 rounded-full bg-red-500/25 hover:bg-red-500/35 text-red-200 text-xs font-medium cursor-pointer"
                      >
                        Apagar tudo
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearAll(false)}
                        className="text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(true)}
                      className="text-xs text-[#71717A] hover:text-red-400 transition-colors cursor-pointer"
                    >
                      Limpar banco local
                    </button>
                  )}
                </div>
              )}
            </div>

            {folders.length === 0 ? (
              <p className="text-sm text-[#71717A]">
                Nenhuma pasta adicionada ainda. Selecione uma pasta do seu computador acima.
              </p>
            ) : (
              <div className="divide-y divide-white/8 border-y border-white/8">
                {folders.map((folder) => {
                  const isConfirming = confirmDeleteFolderId === folder.id;
                  const isDeleting = deletingFolderId === folder.id;
                  return (
                    <div
                      key={folder.id}
                      className="py-3 flex items-center justify-between gap-4"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenFolder(folder.id)}
                        className="flex items-center gap-3 min-w-0 text-left cursor-pointer group"
                      >
                        <CoverArt
                          coverId={folder.hasCover ? `folder:${folder.id}` : folder.coverTrackId}
                          fallbackCoverId={folder.coverTrackId}
                          coverKey={folder.coverKey}
                          alt={folder.name}
                          className="w-12 h-12 rounded-md"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white group-hover:text-[#FF4D58] transition-colors truncate">
                            {folder.name}
                          </div>
                          <div className="text-xs text-[#A1A1AA] font-mono tabular-nums">
                            {folder.trackCount} faixa{folder.trackCount === 1 ? '' : 's'} ·{' '}
                            {formatTotalDuration(folder.totalDuration)}
                          </div>
                        </div>
                      </button>

                      <div className="shrink-0 flex items-center gap-2">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => handleDeleteFolder(folder)}
                              className="px-3 py-1.5 rounded-full bg-red-500/25 hover:bg-red-500/35 text-red-200 text-xs font-medium cursor-pointer disabled:opacity-50"
                            >
                              {isDeleting ? 'Removendo...' : 'Confirmar exclusão'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFolderId(null)}
                              className="px-2.5 py-1.5 text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFolderId(folder.id)}
                            aria-label={`Excluir pasta ${folder.name}`}
                            className="p-2 rounded-full text-[#A1A1AA] hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="space-y-8">
          <div className="grid grid-cols-3 gap-4 py-4 border-y border-white/8">
            <div>
              <div className="text-xs text-[#A1A1AA]">Liberados</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {approvedCount}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#A1A1AA]">Revogados</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {revokedCount}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#A1A1AA]">Total cadastrado</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {members.length}
              </div>
            </div>
          </div>

          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-white">Lista local de ouvintes</h2>
              <p className="text-xs text-[#A1A1AA] mt-0.5">
                Registro local salvo neste navegador. Os ouvintes podem ouvir livremente; somente a conta {ownerEmail} pode enviar pastas.
              </p>
            </div>

            <form
              onSubmit={handleAddMember}
              className="grid sm:grid-cols-[1fr_1.3fr_1fr_auto] gap-3"
            >
              <input
                type="text"
                maxLength={120}
                value={memberName}
                onChange={(e) => setMemberName(e.target.value)}
                placeholder="Nome"
                className="px-3.5 py-2.5 rounded-lg bg-[#131317] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
              />
              <input
                type="email"
                required
                value={memberEmail}
                onChange={(e) => setMemberEmail(e.target.value)}
                placeholder="email@exemplo.com"
                className="px-3.5 py-2.5 rounded-lg bg-[#131317] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
              />
              <input
                type="text"
                maxLength={160}
                value={memberNote}
                onChange={(e) => setMemberNote(e.target.value)}
                placeholder="Observação (opcional)"
                className="px-3.5 py-2.5 rounded-lg bg-[#131317] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                Adicionar
              </button>
            </form>
            {memberError && <p className="text-xs text-red-400">{memberError}</p>}

            <div className="border-t border-white/8 divide-y divide-white/[0.06]">
              {members.length === 0 ? (
                <p className="py-8 text-sm text-[#71717A]">
                  Nenhuma pessoa cadastrada na lista local ainda.
                </p>
              ) : (
                members.map((m) => (
                  <div
                    key={m.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-white truncate">
                          {m.displayName}
                        </span>
                        {m.note && <span className="text-xs text-[#71717A]">· {m.note}</span>}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-[#A1A1AA]">{m.email}</span>
                        <span aria-hidden="true" className="text-[#52525B]">·</span>
                        {m.status === 'approved' ? (
                          <span className="inline-flex items-center gap-1 text-[#FF4D58]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Liberado
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#A1A1AA]">
                            <XCircle className="w-3.5 h-3.5" />
                            Revogado
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {m.status !== 'approved' ? (
                        <button
                          type="button"
                          onClick={() => handleMemberStatus(m, 'approved')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-xs font-semibold cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          Liberar
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleMemberStatus(m, 'revoked')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/8 hover:bg-red-500/20 text-[#E4E4E7] hover:text-red-300 text-xs font-medium cursor-pointer"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                          Revogar
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteMember(m)}
                        aria-label={`Remover ${m.displayName}`}
                        className="p-2 rounded-full text-[#A1A1AA] hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
