import { useState } from 'react';
import { LogOut, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import {
  OWNER_EMAIL,
  type GoogleUserProfile,
} from '../lib/googleAuth';
import { GoogleSignInButton } from './GoogleSignInButton';

interface AdminAuthModalProps {
  open: boolean;
  user: GoogleUserProfile | null;
  authLoading: boolean;
  authError: string | null;
  onClose: () => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function AdminAuthModal({
  open,
  user,
  authLoading,
  authError,
  onClose,
  onSignIn,
  onSignOut,
}: AdminAuthModalProps) {
  const [signingOut, setSigningOut] = useState(false);

  if (!open) return null;

  const isWrongAccount = Boolean(user && !user.isOwner);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
      <div className="w-full max-w-sm bg-[#16161B] border border-white/10 rounded-xl p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            {isWrongAccount ? (
              <ShieldAlert className="w-5 h-5 text-[#FF4D58]" />
            ) : (
              <ShieldCheck className="w-5 h-5 text-[#E50914]" />
            )}
            <h2 className="text-lg font-semibold text-white">
              {isWrongAccount ? 'Conta sem permissão' : 'Entrar com o Google'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/8 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isWrongAccount && user ? (
          <div className="space-y-4">
            <div className="flex items-center gap-3 p-3 rounded-lg bg-[#0A0A0C] border border-white/8">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-full object-cover shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-[#E50914]/20 text-[#FF4D58] flex items-center justify-center text-sm font-semibold shrink-0">
                  {user.displayName.charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-medium text-white truncate">{user.displayName}</div>
                <div className="text-xs text-[#A1A1AA] font-mono truncate">{user.email}</div>
              </div>
            </div>

            <p className="text-xs text-[#D4D4D8] leading-relaxed">
              Você está conectado como ouvinte. Somente a conta proprietária (
              <span className="font-mono text-white">{OWNER_EMAIL}</span>) pode enviar, editar ou
              excluir pastas de músicas.
            </p>

            {authError && (
              <p className="text-xs text-[#FF4D58]" role="alert">
                {authError}
              </p>
            )}

            <div className="space-y-2.5 pt-1">
              <GoogleSignInButton
                onClick={() => void onSignIn()}
                loading={authLoading}
                label="Trocar conta Google"
                fullWidth
              />
              <button
                type="button"
                disabled={signingOut}
                onClick={() => void handleSignOut()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full border border-white/12 text-xs text-[#D4D4D8] hover:text-white hover:bg-white/8 cursor-pointer disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                {signingOut ? 'Saindo...' : 'Sair desta conta'}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <p className="text-xs text-[#A1A1AA] leading-relaxed">
              Conecte sua conta Google pelo navegador. Qualquer visitante pode ouvir as músicas
              salvas localmente, mas apenas a conta{' '}
              <span className="font-mono text-[#E4E4E7]">{OWNER_EMAIL}</span> pode enviar e
              gerenciar arquivos.
            </p>

            {authError && (
              <p className="text-xs text-[#FF4D58]" role="alert">
                {authError}
              </p>
            )}

            <GoogleSignInButton
              onClick={() => void onSignIn()}
              loading={authLoading}
              fullWidth
            />

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                Continuar apenas ouvindo
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
