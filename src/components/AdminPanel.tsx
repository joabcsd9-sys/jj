import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  HardDrive,
  Loader2,
  LogOut,
  MessageCircle,
  RefreshCw,
  Save,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { createSafeId, truncate } from '../lib/covers';
import {
  createCloudMember,
  deleteCloudMember,
  fetchAccessListPage,
  saveAppSettings,
  updateCloudMember,
  type FirestoreCursor,
} from '../lib/cloudDb';
import { TARGET_DRIVE_FOLDER_NAME } from '../lib/driveLibrary';
import type {
  AccessStatus,
  AppSettings,
  LocalMember,
  MusicFolder,
  MusicTrack,
} from '../lib/types';

interface AdminPanelProps {
  tab: 'upload' | 'access';
  onTabChange: (tab: 'upload' | 'access') => void;
  settings: AppSettings;
  onSettingsSaved: (next: AppSettings) => void;
  folders: MusicFolder[];
  tracks: MusicTrack[];
  scanningDrive: boolean;
  onRescanDrive: () => void;
  onNotify: (message: string) => void;
  onOpenFolder: (folderId: string) => void;
  onSignOut: () => Promise<void>;
}

export function AdminPanel({
  tab,
  onTabChange,
  settings,
  onSettingsSaved,
  folders,
  tracks,
  scanningDrive,
  onRescanDrive,
  onNotify,
  onOpenFolder,
  onSignOut,
}: AdminPanelProps) {
  // Contact & Drive folder settings state
  const [driveFolderName, setDriveFolderName] = useState(
    settings.driveFolderName || TARGET_DRIVE_FOLDER_NAME
  );
  const [contactName, setContactName] = useState(settings.contactName);
  const [contactWhatsapp, setContactWhatsapp] = useState(settings.contactWhatsapp);
  const [contactInstagram, setContactInstagram] = useState(settings.contactInstagram);
  const [contactLink, setContactLink] = useState(settings.contactLink);
  const [missingFolderMessage, setMissingFolderMessage] = useState(settings.missingFolderMessage);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  // Access list state (loaded lazily & paginated only when opening "Acesso")
  const [members, setMembers] = useState<LocalMember[]>([]);
  const [membersCursor, setMembersCursor] = useState<FirestoreCursor>(null);
  const [membersHasMore, setMembersHasMore] = useState(false);
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [membersLoading, setMembersLoading] = useState(false);
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberNote, setMemberNote] = useState('');
  const [memberError, setMemberError] = useState<string | null>(null);

  useEffect(() => {
    setDriveFolderName(settings.driveFolderName || TARGET_DRIVE_FOLDER_NAME);
    setContactName(settings.contactName);
    setContactWhatsapp(settings.contactWhatsapp);
    setContactInstagram(settings.contactInstagram);
    setContactLink(settings.contactLink);
    setMissingFolderMessage(settings.missingFolderMessage);
  }, [settings]);

  const loadMembersPage = async (reset = false) => {
    setMembersLoading(true);
    setMemberError(null);
    try {
      const page = await fetchAccessListPage(reset ? null : membersCursor);
      setMembers((prev) => (reset ? page.items : [...prev, ...page.items]));
      setMembersCursor(page.lastCursor);
      setMembersHasMore(page.hasMore);
      setMembersLoaded(true);
    } catch {
      setMemberError('Não foi possível carregar a lista de clientes agora.');
    } finally {
      setMembersLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'access' && !membersLoaded && !membersLoading) {
      void loadMembersPage(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, membersLoaded]);

  const activeFolderName = (settings.driveFolderName || '').trim() || TARGET_DRIVE_FOLDER_NAME;
  const approvedCount = members.filter((m) => m.status === 'approved').length;
  const revokedCount = members.filter((m) => m.status === 'revoked').length;

  const handleSaveContactSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSettingsError(null);
    const trimmedLink = contactLink.trim();
    if (trimmedLink && !trimmedLink.startsWith('https://')) {
      setSettingsError('O link externo deve começar com https://');
      return;
    }
    const cleanFolder = driveFolderName.trim() || TARGET_DRIVE_FOLDER_NAME;
    const isUnchanged =
      cleanFolder === activeFolderName &&
      contactName.trim() === settings.contactName.trim() &&
      contactWhatsapp.replace(/[^0-9+\-()\s]/g, '').trim() === settings.contactWhatsapp.trim() &&
      contactInstagram.trim() === settings.contactInstagram.trim() &&
      trimmedLink === settings.contactLink.trim() &&
      missingFolderMessage.trim() === settings.missingFolderMessage.trim();
    if (isUnchanged) {
      onNotify('Nenhuma alteração para salvar.');
      return;
    }

    setSavingSettings(true);
    try {
      const saved = await saveAppSettings({
        driveFolderName: cleanFolder,
        contactName,
        contactWhatsapp,
        contactInstagram,
        contactLink: trimmedLink,
        missingFolderMessage,
      });
      onSettingsSaved(saved);
      setDriveFolderName(cleanFolder);
      onNotify(
        cleanFolder !== activeFolderName
          ? `Salvo! Buscando pasta "${cleanFolder}" no Google Drive.`
          : 'Configurações salvas com sucesso.'
      );
      if (cleanFolder !== activeFolderName) {
        onRescanDrive();
      }
    } catch {
      setSettingsError('Não foi possível salvar as configurações agora.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    setMemberError(null);
    const email = memberEmail.trim().toLowerCase();
    const displayName = memberName.trim() || email.split('@')[0] || 'Ouvinte';
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      setMemberError('Informe um e-mail válido.');
      return;
    }

    const existing = members.find((m) => m.email.toLowerCase() === email);
    try {
      if (existing) {
        const nextDisplay = truncate(displayName, 120);
        const nextNote = truncate(memberNote.trim(), 160);
        await updateCloudMember(existing.id, {
          displayName: nextDisplay,
          note: nextNote,
          status: existing.status,
        });
        setMembers((prev) =>
          prev.map((m) =>
            m.id === existing.id
              ? { ...m, displayName: nextDisplay, note: nextNote, updatedAt: Date.now() }
              : m
          )
        );
        onNotify(`${nextDisplay} atualizado na lista de ouvintes.`);
      } else {
        const created = await createCloudMember({
          id: createSafeId('mem'),
          email: truncate(email, 200),
          displayName: truncate(displayName, 120),
          note: truncate(memberNote.trim(), 160),
          role: 'listener',
          status: 'approved',
        });
        setMembers((prev) => [created, ...prev]);
        onNotify(`${created.displayName} salvo na lista de ouvintes.`);
      }
      setMemberName('');
      setMemberEmail('');
      setMemberNote('');
    } catch {
      setMemberError('Não foi possível salvar este e-mail agora.');
    }
  };

  const handleMemberStatus = async (member: LocalMember, status: AccessStatus) => {
    try {
      await updateCloudMember(member.id, { status });
      setMembers((prev) =>
        prev.map((m) => (m.id === member.id ? { ...m, status, updatedAt: Date.now() } : m))
      );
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
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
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
            Configurações do Mscplay
          </h1>
          <p className="mt-1.5 text-sm text-[#A1A1AA]">
            O app busca automaticamente a pasta <span className="text-white font-mono">{activeFolderName}</span> no Google Drive de cada conta conectada.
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
              <MessageCircle className="w-3.5 h-3.5" />
              Meu contato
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
          {/* Drive sync status */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 py-4 border-y border-white/8">
            <div>
              <div className="text-xs text-[#A1A1AA]">Pasta no Drive</div>
              <div className="mt-1 text-lg font-bold font-mono text-[#FF4D58] truncate">
                {activeFolderName}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#A1A1AA]">Subpastas lidas</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                {folders.length}
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 col-span-2 sm:col-span-1">
              <div>
                <div className="text-xs text-[#A1A1AA]">Músicas indexadas</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-white">
                  {tracks.length}
                </div>
              </div>
              <button
                type="button"
                disabled={scanningDrive}
                onClick={onRescanDrive}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/8 hover:bg-white/14 text-xs text-white font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanningDrive ? 'animate-spin' : ''}`} />
                Atualizar
              </button>
            </div>
          </div>

          {/* Contact form for missing folder */}
          <form
            onSubmit={handleSaveContactSettings}
            className="rounded-xl border border-white/10 bg-[#131317] p-6 space-y-5"
          >
            <div>
              <h2 className="text-base font-semibold text-white">
                Pasta do Drive e contato
              </h2>
              <p className="mt-1 text-xs text-[#A1A1AA] leading-relaxed">
                Você pode alterar o nome da pasta que o app procura no Google Drive e definir o contato exibido quando ela não for encontrada.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                Nome da pasta no Google Drive
              </label>
              <input
                type="text"
                maxLength={120}
                value={driveFolderName}
                onChange={(e) => setDriveFolderName(e.target.value)}
                placeholder={TARGET_DRIVE_FOLDER_NAME}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm font-mono text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
              />
              <p className="mt-1 text-[11px] text-[#71717A]">
                Se você renomear a pasta no Google Drive, basta atualizar aqui e salvar.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Seu nome / loja
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Ex.: Mscplay Oficial"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  WhatsApp (com DDD)
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={contactWhatsapp}
                  onChange={(e) => setContactWhatsapp(e.target.value)}
                  placeholder="Ex.: 11999999999"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Instagram (opcional)
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={contactInstagram}
                  onChange={(e) => setContactInstagram(e.target.value)}
                  placeholder="Ex.: @seuperfil"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                  Link de compra / contato (opcional, https://)
                </label>
                <input
                  type="url"
                  maxLength={500}
                  value={contactLink}
                  onChange={(e) => setContactLink(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
                Mensagem exibida quando a pasta não for encontrada
              </label>
              <textarea
                rows={3}
                maxLength={500}
                value={missingFolderMessage}
                onChange={(e) => setMissingFolderMessage(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914] resize-y"
              />
            </div>

            {settingsError && (
              <p className="text-xs text-red-400" role="alert">
                {settingsError}
              </p>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                {savingSettings ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                {savingSettings ? 'Salvando...' : 'Salvar contato'}
              </button>
            </div>
          </form>

          {/* Detected folders inside atualizacao0101 */}
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#E50914]" />
              Pastas encontradas em “{activeFolderName}”
            </h2>
            {folders.length === 0 ? (
              <p className="text-sm text-[#71717A]">
                Nenhuma subpasta de música encontrada ainda no seu Google Drive.
              </p>
            ) : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {folders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => onOpenFolder(folder.id)}
                    className="p-3.5 rounded-lg bg-[#131317] hover:bg-[#1C1C22] border border-white/8 text-left transition-colors cursor-pointer"
                  >
                    <div className="text-sm font-medium text-white truncate">{folder.name}</div>
                    <div className="mt-0.5 text-xs text-[#A1A1AA] font-mono tabular-nums">
                      {folder.trackCount} música{folder.trackCount === 1 ? '' : 's'}
                    </div>
                  </button>
                ))}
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
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">Lista de clientes</h2>
                <p className="text-xs text-[#A1A1AA] mt-0.5">
                  Controle pessoal dos e-mails que já adquiriram a pasta “{activeFolderName}”.
                </p>
              </div>
              <button
                type="button"
                disabled={membersLoading}
                onClick={() => void loadMembersPage(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/8 hover:bg-white/14 text-xs text-[#E4E4E7] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${membersLoading ? 'animate-spin' : ''}`} />
                Atualizar
              </button>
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
              {membersLoading && members.length === 0 ? (
                <p className="py-8 text-sm text-[#71717A]">Carregando clientes...</p>
              ) : members.length === 0 ? (
                <p className="py-8 text-sm text-[#71717A]">
                  Nenhum cliente cadastrado ainda.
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

            {membersHasMore && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  disabled={membersLoading}
                  onClick={() => void loadMembersPage(false)}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-white/8 hover:bg-white/14 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
                >
                  {membersLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {membersLoading ? 'Carregando...' : 'Carregar mais clientes'}
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
