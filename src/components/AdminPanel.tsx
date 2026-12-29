import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Folder,
  FolderDown,
  HardDrive,
  ImagePlus,
  Loader2,
  LogOut,
  Music,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {
  COVER_OPTIONS,
  createSafeId,
  formatFileSize,
  formatTotalDuration,
  truncate,
} from '../lib/covers';
import { blobToCompactDataUrl } from '../lib/audioMeta';
import {
  createCloudFolder,
  createDriveTrack,
  deleteCloudFolder,
  deleteCloudMember,
  incrementFolderStats,
  saveCloudMember,
} from '../lib/cloudDb';
import {
  DriveAccessError,
  DriveAuthError,
  fetchDriveAudioHeader,
  listAllAudioInDriveFolder,
  listDriveFolderContents,
  type DriveItem,
} from '../lib/googleDrive';
import type {
  AccessStatus,
  CoverKey,
  LocalMember,
  MusicFolder,
  MusicTrack,
} from '../lib/types';
import { CoverArt } from './CoverArt';

interface ImportQueueItem {
  id: string;
  driveFileId: string;
  title: string;
  artist: string;
  size: number;
  status: 'pending' | 'reading' | 'done' | 'skipped' | 'error';
  error?: string;
}

interface Breadcrumb {
  id: string;
  name: string;
}

interface AdminPanelProps {
  tab: 'upload' | 'access';
  onTabChange: (tab: 'upload' | 'access') => void;
  driveToken: string | null;
  onReconnectDrive: () => Promise<void>;
  onDriveTokenExpired: () => void;
  folders: MusicFolder[];
  tracks: MusicTrack[];
  members: LocalMember[];
  onNotify: (message: string) => void;
  onOpenFolder: (folderId: string) => void;
  onClearPlayback: () => void;
  onSignOut: () => Promise<void>;
}

export function AdminPanel({
  tab,
  onTabChange,
  driveToken,
  onReconnectDrive,
  onDriveTokenExpired,
  folders,
  tracks,
  members,
  onNotify,
  onOpenFolder,
  onClearPlayback,
  onSignOut,
}: AdminPanelProps) {
  const customCoverInputRef = useRef<HTMLInputElement | null>(null);

  // Target folder state
  const [targetMode, setTargetMode] = useState<'new' | 'existing'>('new');
  const [selectedFolderId, setSelectedFolderId] = useState<string>(folders[0]?.id || '');
  const [folderName, setFolderName] = useState('');
  const [folderDesc, setFolderDesc] = useState('');
  const [coverKey, setCoverKey] = useState<CoverKey>('vinyl');
  const [customCoverFile, setCustomCoverFile] = useState<File | null>(null);
  const [customCoverPreview, setCustomCoverPreview] = useState<string | null>(null);

  // Drive browser state
  const [driveSource, setDriveSource] = useState<'my' | 'shared'>('my');
  const [breadcrumbs, setBreadcrumbs] = useState<Breadcrumb[]>([
    { id: 'root', name: 'Meu Drive' },
  ]);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [driveFolders, setDriveFolders] = useState<DriveItem[]>([]);
  const [driveFiles, setDriveFiles] = useState<DriveItem[]>([]);
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [selectedDriveIds, setSelectedDriveIds] = useState<Set<string>>(new Set());

  // Import queue state
  const [queue, setQueue] = useState<ImportQueueItem[]>([]);
  const [importing, setImporting] = useState(false);
  const [importErrorBanner, setImportErrorBanner] = useState<string | null>(null);

  // Manage folders state
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);
  const [deletingFolderId, setDeletingFolderId] = useState<string | null>(null);

  // Access list state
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
    return () => {
      if (customCoverPreview) URL.revokeObjectURL(customCoverPreview);
    };
  }, [customCoverPreview]);

  const currentParentId = breadcrumbs[breadcrumbs.length - 1]?.id || 'root';

  const existingDriveIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of tracks) {
      if (t.driveFileId) set.add(t.driveFileId);
    }
    return set;
  }, [tracks]);

  const loadDriveDirectory = useCallback(
    async (opts?: { parentId?: string; source?: 'my' | 'shared'; search?: string }) => {
      if (!driveToken) return;
      const source = opts?.source ?? driveSource;
      const parentId = opts?.parentId ?? currentParentId;
      const search = opts?.search ?? appliedSearch;

      setLoadingDrive(true);
      setDriveError(null);
      try {
        const result = await listDriveFolderContents(driveToken, {
          parentId: source === 'my' ? parentId : undefined,
          sharedWithMe: source === 'shared' && parentId === 'root' && !search,
          search: search || undefined,
        });
        setDriveFolders(result.folders);
        setDriveFiles(result.audioFiles);
        setSelectedDriveIds(new Set());
      } catch (err) {
        if (err instanceof DriveAuthError) {
          onDriveTokenExpired();
          setDriveError('Sua conexão com o Google Drive expirou. Reconecte para navegar.');
        } else if (err instanceof DriveAccessError) {
          setDriveError(err.message);
        } else {
          setDriveError(
            err instanceof Error ? err.message : 'Não foi possível carregar arquivos do Google Drive.'
          );
        }
      } finally {
        setLoadingDrive(false);
      }
    },
    [driveToken, driveSource, currentParentId, appliedSearch, onDriveTokenExpired]
  );

  useEffect(() => {
    if (tab === 'upload' && driveToken) {
      void loadDriveDirectory();
    }
  }, [tab, driveToken, driveSource, currentParentId, appliedSearch, loadDriveDirectory]);

  const totalCloudBytes = tracks.reduce((sum, t) => sum + (t.fileSize || 0), 0);
  const totalCloudDuration = tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
  const approvedCount = members.filter((m) => m.status === 'approved').length;
  const revokedCount = members.filter((m) => m.status === 'revoked').length;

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

  const openDriveFolder = (folder: DriveItem) => {
    setAppliedSearch('');
    setSearchInput('');
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const switchDriveSource = (next: 'my' | 'shared') => {
    setDriveSource(next);
    setAppliedSearch('');
    setSearchInput('');
    setBreadcrumbs([
      { id: 'root', name: next === 'my' ? 'Meu Drive' : 'Compartilhados comigo' },
    ]);
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setAppliedSearch(searchInput.trim());
  };

  const toggleDriveFile = (fileId: string) => {
    setSelectedDriveIds((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
  };

  const toggleSelectAllFiles = () => {
    if (selectedDriveIds.size === driveFiles.length) {
      setSelectedDriveIds(new Set());
    } else {
      setSelectedDriveIds(new Set(driveFiles.map((f) => f.id)));
    }
  };

  const ensureTargetFolder = async (
    fallbackName: string,
    driveFolderId?: string
  ): Promise<MusicFolder | null> => {
    if (targetMode === 'existing') {
      const existing = folders.find((f) => f.id === selectedFolderId);
      if (!existing) {
        onNotify('Selecione uma pasta existente válida.');
        return null;
      }
      return existing;
    }

    const name = truncate(folderName.trim() || fallbackName || 'Pasta do Drive', 120);
    const id = createSafeId('fld');
    let coverDataUrl: string | undefined;

    if (customCoverFile) {
      const compact = await blobToCompactDataUrl(customCoverFile, 240, 0.75);
      if (compact) coverDataUrl = compact;
    }

    const now = Date.now();
    return await createCloudFolder({
      id,
      name,
      description: truncate(folderDesc.trim(), 300),
      coverKey,
      ...(coverDataUrl ? { coverDataUrl } : {}),
      ...(driveFolderId ? { driveFolderId } : {}),
      trackCount: 0,
      totalDuration: 0,
      createdAt: now,
      updatedAt: now,
    });
  };

  const runDriveImport = async (
    itemsToImport: Array<{ file: DriveItem; relativePath: string }>,
    fallbackFolderName: string,
    driveFolderId?: string
  ) => {
    if (!driveToken) {
      setImportErrorBanner('Conecte seu Google Drive antes de adicionar músicas.');
      return;
    }
    if (itemsToImport.length === 0) {
      onNotify('Nenhum arquivo de áudio compatível encontrado.');
      return;
    }

    setImporting(true);
    setImportErrorBanner(null);

    const staged: ImportQueueItem[] = itemsToImport.map((entry) => ({
      id: createSafeId('trk'),
      driveFileId: entry.file.id,
      title: entry.file.name.replace(/\.(mp3|wav|flac|m4a|mp4|aac|ogg|oga|opus|webm)$/i, ''),
      artist: 'Google Drive',
      size: entry.file.size,
      status: existingDriveIds.has(entry.file.id) && targetMode === 'existing' ? 'skipped' : 'pending',
    }));
    setQueue(staged);

    try {
      const targetFolder = await ensureTargetFolder(fallbackFolderName, driveFolderId);
      if (!targetFolder) {
        setImporting(false);
        return;
      }

      let addedCount = 0;
      let extractedCovers = 0;
      let firstCoverDataUrl: string | undefined;
      let firstCoverTrackId: string | undefined;

      for (let i = 0; i < itemsToImport.length; i += 1) {
        const entry = itemsToImport[i];
        const qItem = staged[i];

        if (qItem.status === 'skipped') {
          continue;
        }

        setQueue((prev) =>
          prev.map((q) => (q.id === qItem.id ? { ...q, status: 'reading' } : q))
        );

        try {
          const meta = await fetchDriveAudioHeader(driveToken, entry.file);
          let coverDataUrl: string | null = null;
          if (meta.coverBlob) {
            coverDataUrl = await blobToCompactDataUrl(meta.coverBlob, 200, 0.72);
          }

          await createDriveTrack({
            trackId: qItem.id,
            folderId: targetFolder.id,
            driveFileId: entry.file.id,
            fileName: entry.file.name,
            mimeType: entry.file.mimeType || 'audio/mpeg',
            fileSize: entry.file.size,
            title: meta.title,
            artist: meta.artist,
            album: meta.album || targetFolder.name,
            trackNumber: meta.trackNumber || i + 1,
            relativePath: entry.relativePath,
            coverDataUrl,
          });

          if (coverDataUrl) {
            extractedCovers += 1;
            if (!firstCoverDataUrl) {
              firstCoverDataUrl = coverDataUrl;
              firstCoverTrackId = qItem.id;
            }
          }

          addedCount += 1;
          setQueue((prev) =>
            prev.map((q) =>
              q.id === qItem.id
                ? { ...q, title: meta.title, artist: meta.artist, status: 'done' }
                : q
            )
          );
        } catch (err) {
          if (err instanceof DriveAuthError) {
            onDriveTokenExpired();
            setImportErrorBanner('Conexão com o Google Drive expirou. Reconecte para continuar.');
            setQueue((prev) =>
              prev.map((q) =>
                q.id === qItem.id
                  ? { ...q, status: 'error', error: 'Sessão do Drive expirada' }
                  : q
              )
            );
            break;
          }
          const message =
            err instanceof Error ? err.message : 'Falha ao salvar referência da música.';
          setQueue((prev) =>
            prev.map((q) => (q.id === qItem.id ? { ...q, status: 'error', error: message } : q))
          );
        }
      }

      if (addedCount > 0) {
        await incrementFolderStats(
          targetFolder.id,
          addedCount,
          0,
          undefined,
          !targetFolder.coverTrackId ? firstCoverTrackId : undefined,
          !targetFolder.coverDataUrl && !targetFolder.coverUrl ? firstCoverDataUrl : undefined
        );

        onNotify(
          extractedCovers > 0
            ? `${addedCount} música${addedCount > 1 ? 's' : ''} adicionada${addedCount > 1 ? 's' : ''} do Drive (${extractedCovers} com capa original).`
            : `${addedCount} música${addedCount > 1 ? 's' : ''} adicionada${addedCount > 1 ? 's' : ''} em "${targetFolder.name}".`
        );
        setFolderName('');
        setFolderDesc('');
        handleCustomCoverPick(null);
        setSelectedDriveIds(new Set());
      }
    } catch (err) {
      setImportErrorBanner(
        err instanceof Error ? err.message : 'Não foi possível criar a pasta no app.'
      );
    } finally {
      setImporting(false);
    }
  };

  const handleImportWholeFolder = async (folder: DriveItem) => {
    if (!driveToken) return;
    setImporting(true);
    setImportErrorBanner(null);
    try {
      const allAudio = await listAllAudioInDriveFolder(driveToken, folder.id, {
        maxFiles: 300,
      });
      if (allAudio.length === 0) {
        onNotify(`A pasta "${folder.name}" não contém arquivos de áudio.`);
        setImporting(false);
        return;
      }
      await runDriveImport(allAudio, folder.name, folder.id);
    } catch (err) {
      setImporting(false);
      if (err instanceof DriveAuthError) {
        onDriveTokenExpired();
        setImportErrorBanner('Conexão com o Google Drive expirou. Reconecte e tente novamente.');
      } else {
        setImportErrorBanner(
          err instanceof Error ? err.message : 'Erro ao ler a pasta do Google Drive.'
        );
      }
    }
  };

  const handleImportSelectedFiles = async () => {
    const picked = driveFiles.filter((f) => selectedDriveIds.has(f.id));
    if (picked.length === 0) return;
    const currentFolderLabel = breadcrumbs[breadcrumbs.length - 1]?.name || 'Músicas do Drive';
    await runDriveImport(
      picked.map((file) => ({ file, relativePath: file.name })),
      currentFolderLabel === 'Meu Drive' ? 'Músicas do Drive' : currentFolderLabel
    );
  };

  const handleDeleteFolder = async (folder: MusicFolder) => {
    setDeletingFolderId(folder.id);
    try {
      const fTracks = tracks.filter((t) => t.folderId === folder.id);
      await deleteCloudFolder(folder, fTracks);
      onClearPlayback();
      setConfirmDeleteFolderId(null);
      onNotify(`Pasta "${folder.name}" removida do app (arquivos no Google Drive foram mantidos).`);
    } finally {
      setDeletingFolderId(null);
    }
  };

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    setMemberError(null);
    const email = memberEmail.trim().toLowerCase();
    const displayName = memberName.trim() || email.split('@')[0] || 'Ouvinte';
    if (!email || !email.includes('@')) {
      setMemberError('Informe um e-mail válido.');
      return;
    }

    const now = Date.now();
    const existing = members.find((m) => m.email.toLowerCase() === email);
    const record: LocalMember = existing
      ? {
          ...existing,
          displayName: truncate(displayName, 120),
          note: truncate(memberNote.trim(), 160),
          updatedAt: now,
        }
      : {
          id: createSafeId('mem'),
          email: truncate(email, 200),
          displayName: truncate(displayName, 120),
          note: truncate(memberNote.trim(), 160),
          role: 'listener',
          status: 'approved',
          createdAt: now,
          updatedAt: now,
        };

    try {
      await saveCloudMember(record);
      setMemberName('');
      setMemberEmail('');
      setMemberNote('');
      onNotify(`${record.displayName} salvo na lista de ouvintes.`);
    } catch {
      setMemberError('Não foi possível salvar este e-mail agora.');
    }
  };

  const handleMemberStatus = async (member: LocalMember, status: AccessStatus) => {
    try {
      await saveCloudMember({ ...member, status, updatedAt: Date.now() });
      onNotify(
        status === 'approved'
          ? `Acesso liberado para ${member.displayName}.`
          : `Acesso revogado para ${member.displayName}.`
      );
    } catch {
      onNotify('Falha ao atualizar status.');
    }
  };

  const handleDeleteMember = async (member: LocalMember) => {
    try {
      await deleteCloudMember(member.id);
      onNotify(`${member.displayName} removido da lista.`);
    } catch {
      onNotify('Falha ao remover da lista.');
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-8 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-white/8 pb-6">
        <div>
          <p className="text-xs font-medium tracking-wider uppercase text-[#FF4D58]">
            Painel do Administrador
          </p>
          <h1 className="mt-1 font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Gerenciar catálogo
          </h1>
          <p className="mt-1.5 text-sm text-[#A1A1AA]">
            Escolha pastas e músicas do seu Google Drive. O Firebase guarda apenas o login e os dados leves.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-full bg-[#131317] border border-white/8">
            <button
              type="button"
              onClick={() => onTabChange('upload')}
              className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'upload'
                  ? 'bg-[#E50914] text-white'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              Google Drive
            </button>
            <button
              type="button"
              onClick={() => onTabChange('access')}
              className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'access'
                  ? 'bg-[#E50914] text-white'
                  : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Acesso
            </button>
          </div>

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-white/12 text-xs text-[#D4D4D8] hover:text-white hover:bg-white/8 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair
          </button>
        </div>
      </header>

      {tab === 'upload' ? (
        <div className="space-y-8">
          {/* Summary KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-white/8">
            <div>
              <div className="text-xs text-[#A1A1AA]">Pastas no app</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {folders.length}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#A1A1AA]">Músicas vinculadas</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {tracks.length}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#A1A1AA]">Tamanho no Drive</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {formatFileSize(totalCloudBytes)}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#A1A1AA]">Duração indexada</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {totalCloudDuration > 0 ? formatTotalDuration(totalCloudDuration) : 'Drive'}
              </div>
            </div>
          </div>

          <section className="space-y-5">
            {importErrorBanner && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200 leading-relaxed"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                <span>{importErrorBanner}</span>
              </div>
            )}

            {/* Target folder options */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setTargetMode('new')}
                className={`px-4 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                  targetMode === 'new'
                    ? 'bg-white text-black'
                    : 'bg-[#131317] text-[#A1A1AA] hover:text-white border border-white/10'
                }`}
              >
                Criar nova pasta
              </button>
              <button
                type="button"
                disabled={folders.length === 0}
                onClick={() => setTargetMode('existing')}
                className={`px-4 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
                  targetMode === 'existing'
                    ? 'bg-white text-black'
                    : 'bg-[#131317] text-[#A1A1AA] hover:text-white border border-white/10'
                }`}
              >
                Adicionar em pasta existente
              </button>
            </div>

            {targetMode === 'new' ? (
              <div className="grid md:grid-cols-[1fr_220px] gap-6 bg-[#131317] border border-white/8 rounded-xl p-5">
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                      Nome da pasta (opcional — usa o nome da pasta do Drive se vazio)
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={folderName}
                      onChange={(e) => setFolderName(e.target.value)}
                      placeholder="Ex.: Sertanejo, Louvores, Eletrônica..."
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                      Descrição (opcional)
                    </label>
                    <input
                      type="text"
                      maxLength={300}
                      value={folderDesc}
                      onChange={(e) => setFolderDesc(e.target.value)}
                      placeholder="Breve descrição da seleção"
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
                    />
                  </div>
                  <div>
                    <span className="block text-xs font-medium text-[#D4D4D8] mb-2">
                      Capa padrão (se as músicas não tiverem capa original)
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {COVER_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setCoverKey(opt.key)}
                          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs cursor-pointer transition-colors ${
                            coverKey === opt.key
                              ? 'bg-[#E50914]/20 text-white border border-[#E50914]'
                              : 'bg-[#0A0A0C] text-[#A1A1AA] border border-white/10 hover:text-white'
                          }`}
                        >
                          <img
                            src={opt.src}
                            alt=""
                            className="w-4 h-4 rounded-sm object-cover"
                          />
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <span className="block text-xs font-medium text-[#D4D4D8]">
                    Capa personalizada (opcional)
                  </span>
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
                    className="w-full aspect-square rounded-xl border border-dashed border-white/15 bg-[#0A0A0C] hover:border-[#E50914] transition-colors flex flex-col items-center justify-center overflow-hidden cursor-pointer"
                  >
                    {customCoverPreview ? (
                      <img
                        src={customCoverPreview}
                        alt="Prévia da capa"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <>
                        <ImagePlus className="w-6 h-6 text-[#A1A1AA] mb-2" />
                        <span className="text-xs text-[#A1A1AA] px-3 text-center">
                          Escolher imagem leve
                        </span>
                      </>
                    )}
                  </button>
                  {customCoverPreview && (
                    <button
                      type="button"
                      onClick={() => handleCustomCoverPick(null)}
                      className="text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                    >
                      Remover imagem
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-[#131317] border border-white/8 rounded-xl p-5">
                <label className="block text-xs font-medium text-[#D4D4D8] mb-2">
                  Pasta de destino no app
                </label>
                <select
                  value={selectedFolderId}
                  onChange={(e) => setSelectedFolderId(e.target.value)}
                  className="w-full sm:max-w-md px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#E50914]"
                >
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.trackCount} músicas)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Google Drive Browser */}
            <div className="rounded-xl border border-white/10 bg-[#131317] overflow-hidden">
              <div className="px-5 py-4 border-b border-white/8 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-[#E50914]" />
                  <h2 className="text-sm font-semibold text-white">
                    Selecionar arquivos no Google Drive
                  </h2>
                </div>

                {driveToken && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center rounded-full bg-[#0A0A0C] p-0.5 border border-white/10">
                      <button
                        type="button"
                        onClick={() => switchDriveSource('my')}
                        className={`px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                          driveSource === 'my'
                            ? 'bg-[#E50914] text-white'
                            : 'text-[#A1A1AA] hover:text-white'
                        }`}
                      >
                        Meu Drive
                      </button>
                      <button
                        type="button"
                        onClick={() => switchDriveSource('shared')}
                        className={`px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                          driveSource === 'shared'
                            ? 'bg-[#E50914] text-white'
                            : 'text-[#A1A1AA] hover:text-white'
                        }`}
                      >
                        Compartilhados
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={loadingDrive}
                      onClick={() => void loadDriveDirectory()}
                      aria-label="Atualizar Google Drive"
                      className="p-2 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/8 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-4 h-4 ${loadingDrive ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                )}
              </div>

              {!driveToken ? (
                <div className="p-10 text-center space-y-4">
                  <HardDrive className="w-10 h-10 mx-auto text-[#E50914]" />
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-white">
                      Conecte seu Google Drive
                    </h3>
                    <p className="text-xs text-[#A1A1AA] max-w-sm mx-auto leading-relaxed">
                      Para navegar pelas suas pastas de músicas e vincular faixas ao app, confirme o acesso de leitura ao Google Drive.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onReconnectDrive()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-sm font-semibold transition-colors cursor-pointer"
                  >
                    <HardDrive className="w-4 h-4" />
                    Conectar Google Drive
                  </button>
                </div>
              ) : (
                <div>
                  {/* Search + Breadcrumbs */}
                  <div className="px-5 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3 bg-[#0D0D11]">
                    <div className="flex flex-wrap items-center gap-1 text-xs min-w-0">
                      {breadcrumbs.map((crumb, idx) => {
                        const isLast = idx === breadcrumbs.length - 1;
                        return (
                          <div key={`${crumb.id}-${idx}`} className="flex items-center gap-1">
                            {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-[#52525B]" />}
                            <button
                              type="button"
                              onClick={() => {
                                setAppliedSearch('');
                                setSearchInput('');
                                setBreadcrumbs((prev) => prev.slice(0, idx + 1));
                              }}
                              className={`truncate max-w-[160px] cursor-pointer ${
                                isLast
                                  ? 'text-white font-medium'
                                  : 'text-[#A1A1AA] hover:text-white'
                              }`}
                            >
                              {crumb.name}
                            </button>
                          </div>
                        );
                      })}
                      {appliedSearch && (
                        <span className="ml-2 text-[#FF4D58]">
                          · Busca: “{appliedSearch}”
                        </span>
                      )}
                    </div>

                    <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="search"
                          value={searchInput}
                          onChange={(e) => setSearchInput(e.target.value)}
                          placeholder="Buscar no Drive..."
                          className="pl-8 pr-3 py-1.5 w-48 sm:w-56 rounded-full bg-[#16161B] border border-white/10 text-xs text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
                        />
                      </div>
                      {appliedSearch && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchInput('');
                            setAppliedSearch('');
                          }}
                          className="text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                        >
                          Limpar
                        </button>
                      )}
                    </form>
                  </div>

                  {/* Action bar for selected files */}
                  {driveFiles.length > 0 && (
                    <div className="px-5 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 bg-[#131317]">
                      <button
                        type="button"
                        onClick={toggleSelectAllFiles}
                        className="text-xs text-[#D4D4D8] hover:text-white cursor-pointer"
                      >
                        {selectedDriveIds.size === driveFiles.length
                          ? 'Desmarcar todas as músicas'
                          : `Selecionar todas (${driveFiles.length})`}
                      </button>
                      {selectedDriveIds.size > 0 && (
                        <button
                          type="button"
                          disabled={importing}
                          onClick={() => void handleImportSelectedFiles()}
                          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {importing ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                          Adicionar {selectedDriveIds.size} selecionada
                          {selectedDriveIds.size === 1 ? '' : 's'}
                        </button>
                      )}
                    </div>
                  )}

                  {driveError && (
                    <div className="px-5 py-4 flex items-center justify-between gap-3 bg-red-500/10 border-b border-red-500/20 text-xs text-red-200">
                      <span>{driveError}</span>
                      <button
                        type="button"
                        onClick={() => void onReconnectDrive()}
                        className="shrink-0 px-3 py-1 rounded-full bg-[#E50914] text-white font-semibold cursor-pointer"
                      >
                        Reconectar
                      </button>
                    </div>
                  )}

                  {loadingDrive ? (
                    <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[#A1A1AA]">
                      <Loader2 className="w-5 h-5 animate-spin text-[#E50914]" />
                      <span>Carregando arquivos do Google Drive...</span>
                    </div>
                  ) : driveFolders.length === 0 && driveFiles.length === 0 ? (
                    <div className="py-12 text-center text-sm text-[#71717A] px-4">
                      Nenhuma pasta ou arquivo de áudio encontrado aqui.
                    </div>
                  ) : (
                    <div className="max-h-96 overflow-y-auto divide-y divide-white/[0.05]">
                      {driveFolders.map((folder) => (
                        <div
                          key={folder.id}
                          className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => openDriveFolder(folder)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer group"
                          >
                            <Folder className="w-5 h-5 text-[#FF4D58] shrink-0" />
                            <span className="text-sm font-medium text-white group-hover:text-[#FF4D58] truncate transition-colors">
                              {folder.name}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={importing}
                            onClick={() => void handleImportWholeFolder(folder)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#E50914]/15 hover:bg-[#E50914] border border-[#E50914]/40 text-[#FF4D58] hover:text-white text-xs font-semibold transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                          >
                            <FolderDown className="w-3.5 h-3.5" />
                            Importar pasta
                          </button>
                        </div>
                      ))}

                      {driveFiles.map((file) => {
                        const checked = selectedDriveIds.has(file.id);
                        const alreadyLinked = existingDriveIds.has(file.id);
                        return (
                          <div
                            key={file.id}
                            onClick={() => toggleDriveFile(file.id)}
                            className={`px-5 py-3 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                              checked ? 'bg-[#E50914]/10' : 'hover:bg-white/[0.03]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <div
                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                  checked
                                    ? 'bg-[#E50914] border-[#E50914] text-white'
                                    : 'border-white/25'
                                }`}
                              >
                                {checked && <Check className="w-3 h-3" />}
                              </div>
                              <Music className="w-4 h-4 text-[#A1A1AA] shrink-0" />
                              <div className="min-w-0">
                                <div className="text-sm text-white truncate">{file.name}</div>
                                <div className="text-[11px] text-[#71717A] font-mono tabular-nums">
                                  {formatFileSize(file.size)}
                                  {alreadyLinked ? ' · Já vinculada' : ''}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="px-5 py-2.5 border-t border-white/[0.06] bg-[#0D0D11] text-[11px] text-[#71717A]">
                    Dica: para que outras contas Google ouçam em outros dispositivos, compartilhe a pasta no Google Drive como <span className="text-[#D4D4D8]">Leitor</span>.
                  </div>
                </div>
              )}
            </div>

            {/* Import progress queue */}
            {queue.length > 0 && (
              <div className="bg-[#131317] border border-white/8 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/8 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm font-medium text-white">
                    Importação do Google Drive ·{' '}
                    <span className="font-mono tabular-nums text-[#A1A1AA]">
                      {queue.filter((q) => q.status === 'done' || q.status === 'skipped').length}/
                      {queue.length} concluídas
                    </span>
                  </div>
                  {!importing && (
                    <button
                      type="button"
                      onClick={() => setQueue([])}
                      className="text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                    >
                      Limpar lista
                    </button>
                  )}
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
                      </div>

                      <div className="shrink-0 text-xs font-mono tabular-nums">
                        {item.status === 'pending' && (
                          <span className="text-[#71717A]">Aguardando</span>
                        )}
                        {item.status === 'reading' && (
                          <span className="inline-flex items-center gap-1.5 text-[#FF4D58]">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Lendo capa...
                          </span>
                        )}
                        {item.status === 'done' && (
                          <span className="inline-flex items-center gap-1 text-[#FF4D58]">
                            <CheckCircle2 className="w-4 h-4" />
                            OK
                          </span>
                        )}
                        {item.status === 'skipped' && (
                          <span className="text-[#A1A1AA]">Já adicionada</span>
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
              <h2 className="text-base font-semibold text-white">Pastas salvas no app</h2>
            </div>

            {folders.length === 0 ? (
              <p className="text-sm text-[#71717A]">
                Nenhuma pasta adicionada ainda. Escolha uma pasta ou músicas do seu Google Drive acima.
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
                          coverUrl={folder.coverDataUrl || folder.coverUrl}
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
                            {folder.trackCount} faixa{folder.trackCount === 1 ? '' : 's'}
                            {folder.totalDuration > 0
                              ? ` · ${formatTotalDuration(folder.totalDuration)}`
                              : ' · Google Drive'}
                          </div>
                        </div>
                      </button>

                      <div className="shrink-0 flex items-center gap-2">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleDeleteFolder(folder)}
                              className="px-3 py-1.5 rounded-full bg-red-500/25 hover:bg-red-500/35 text-red-200 text-xs font-medium cursor-pointer disabled:opacity-50"
                            >
                              {isDeleting ? 'Removendo...' : 'Remover do app'}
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
                            aria-label={`Remover pasta ${folder.name} do app`}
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
              <h2 className="text-base font-semibold text-white">Lista de ouvintes</h2>
              <p className="text-xs text-[#A1A1AA] mt-0.5">
                Registro salvo no Firebase. Compartilhe também a pasta no Google Drive com os e-mails abaixo para que consigam ouvir de qualquer dispositivo.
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
                  Nenhuma pessoa cadastrada ainda.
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
                          onClick={() => void handleMemberStatus(m, 'approved')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-xs font-semibold cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          Liberar
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleMemberStatus(m, 'revoked')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/8 hover:bg-red-500/20 text-[#E4E4E7] hover:text-red-300 text-xs font-medium cursor-pointer"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                          Revogar
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDeleteMember(m)}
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
