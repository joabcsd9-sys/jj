import { ExternalLink, FolderX, Instagram, LogOut, MessageCircle, RefreshCw, Settings } from 'lucide-react';
import { TARGET_DRIVE_FOLDER_NAME } from '../lib/driveLibrary';
import type { AppSettings } from '../lib/types';

interface MissingFolderScreenProps {
  userName: string;
  userEmail: string;
  isAdmin: boolean;
  settings: AppSettings;
  checking: boolean;
  errorMessage?: string | null;
  onRetry: () => void;
  onOpenAdminSettings: () => void;
  onSignOut: () => Promise<void>;
}

function buildWhatsappUrl(raw: string, folderName: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10) return null;
  const full = digits.length <= 11 ? `55${digits}` : digits;
  const msg = encodeURIComponent(
    `Olá! Gostaria de adquirir a pasta "${folderName}" para ouvir no Mscplay.`
  );
  return `https://wa.me/${full}?text=${msg}`;
}

function buildInstagramUrl(raw: string): string | null {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('https://')) return cleaned;
  return `https://instagram.com/${encodeURIComponent(cleaned)}`;
}

function safeHttps(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  try {
    const parsed = new URL(t);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function MissingFolderScreen({
  userName,
  userEmail,
  isAdmin,
  settings,
  checking,
  errorMessage,
  onRetry,
  onOpenAdminSettings,
  onSignOut,
}: MissingFolderScreenProps) {
  const folderName = (settings.driveFolderName || '').trim() || TARGET_DRIVE_FOLDER_NAME;
  const whatsappUrl = buildWhatsappUrl(settings.contactWhatsapp, folderName);
  const instagramUrl = buildInstagramUrl(settings.contactInstagram);
  const customLink = safeHttps(settings.contactLink);
  const hasAnyContact = Boolean(whatsappUrl || instagramUrl || customLink || settings.contactWhatsapp);

  const defaultMessage =
    `Não encontramos a pasta "${folderName}" no Google Drive desta conta. Entre em contato para adquirir a pasta e liberar todas as músicas no Mscplay.`;

  return (
    <div className="min-h-screen w-full bg-[#0A0A0C] flex items-center justify-center p-5 relative overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-36 left-1/2 -translate-x-1/2 w-[620px] h-[380px] rounded-full opacity-20 blur-3xl"
        style={{ background: 'radial-gradient(circle, #E50914 0%, transparent 70%)' }}
      />

      <div className="relative w-full max-w-lg rounded-2xl border border-white/10 bg-[#131317]/95 p-7 sm:p-9 shadow-2xl space-y-6">
        <div className="flex items-center justify-between gap-3">
          <span className="font-[family-name:var(--font-display)] text-xl font-bold tracking-tight text-white">
            Msc<span className="text-[#E50914]">play</span>
          </span>
          <span className="text-[11px] font-mono text-[#71717A] truncate max-w-[200px]">
            {userEmail}
          </span>
        </div>

        <div className="flex flex-col items-center text-center space-y-3 pt-1">
          <div className="w-14 h-14 rounded-2xl bg-[#E50914]/15 border border-[#E50914]/35 flex items-center justify-center">
            <FolderX className="w-7 h-7 text-[#FF4D58]" />
          </div>

          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            Pasta “{folderName}” não encontrada
          </h1>

          <p className="text-sm text-[#A1A1AA] leading-relaxed max-w-md">
            Olá, <span className="text-white font-medium">{userName}</span>.{' '}
            {settings.missingFolderMessage?.trim() || defaultMessage}
          </p>

          {errorMessage && (
            <p className="text-xs text-[#FF4D58] leading-relaxed" role="alert">
              {errorMessage}
            </p>
          )}
        </div>

        {/* Contact actions configured by the admin */}
        {hasAnyContact ? (
          <div className="rounded-xl border border-white/8 bg-[#0B0B0F] p-4 space-y-3">
            <div className="text-xs font-medium text-[#D4D4D8] text-center">
              {settings.contactName?.trim()
                ? `Adquirir com ${settings.contactName.trim()}`
                : 'Entre em contato para adquirir a pasta'}
            </div>

            <div className="flex flex-col gap-2.5">
              {whatsappUrl && (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-sm font-semibold transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  Chamar no WhatsApp
                  {settings.contactWhatsapp.trim() ? ` (${settings.contactWhatsapp.trim()})` : ''}
                </a>
              )}

              {instagramUrl && (
                <a
                  href={instagramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-white/8 hover:bg-white/14 text-white text-sm font-medium transition-colors"
                >
                  <Instagram className="w-4 h-4 text-[#FF4D58]" />
                  Instagram {settings.contactInstagram.trim().startsWith('@')
                    ? settings.contactInstagram.trim()
                    : `@${settings.contactInstagram.trim().replace(/^https?:\/\/[^/]+\//, '')}`}
                </a>
              )}

              {customLink && (
                <a
                  href={customLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full border border-white/15 hover:bg-white/8 text-white text-sm font-medium transition-colors"
                >
                  <ExternalLink className="w-4 h-4 text-[#FF4D58]" />
                  Adquirir pasta agora
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-white/12 bg-[#0B0B0F] p-4 text-center text-xs text-[#A1A1AA] leading-relaxed">
            {isAdmin
              ? 'Configure seu WhatsApp, Instagram ou link abaixo para exibir seu contato a quem ainda não tem a pasta.'
              : `Peça ao responsável pelo Mscplay para compartilhar a pasta "${folderName}" com o seu Google Drive.`}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={checking}
            onClick={onRetry}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-white/10 hover:bg-white/16 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Procurando pasta...' : 'Verificar novamente'}
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={onOpenAdminSettings}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-[#E50914]/50 bg-[#E50914]/15 hover:bg-[#E50914]/25 text-[#FF4D58] text-xs font-semibold transition-colors cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              Configurar meu contato
            </button>
          )}

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs text-[#A1A1AA] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Trocar conta
          </button>
        </div>
      </div>
    </div>
  );
}
