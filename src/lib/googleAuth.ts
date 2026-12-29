import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, FIREBASE_PROJECT_ID } from './firebase';

export const OWNER_EMAIL = 'joabcsd9@gmail.com';

export const SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/drive.readonly',
];

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

const DRIVE_TOKEN_KEY = 'mscplay_drive_token_v1';
const DEFAULT_TOKEN_TTL_MS = 55 * 60 * 1000; // Google OAuth access tokens typically expire in ~60 min

interface StoredDriveToken {
  token: string;
  uid: string;
  expiresAt: number;
}

function readStoredDriveToken(): StoredDriveToken | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(DRIVE_TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDriveToken>;
    if (
      typeof parsed.token !== 'string' ||
      !parsed.token ||
      typeof parsed.uid !== 'string' ||
      typeof parsed.expiresAt !== 'number'
    ) {
      localStorage.removeItem(DRIVE_TOKEN_KEY);
      return null;
    }
    if (Date.now() >= parsed.expiresAt) {
      localStorage.removeItem(DRIVE_TOKEN_KEY);
      return null;
    }
    return { token: parsed.token, uid: parsed.uid, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

function persistDriveToken(token: string | null, uid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!token || !uid) {
      localStorage.removeItem(DRIVE_TOKEN_KEY);
      return;
    }
    const payload: StoredDriveToken = {
      token,
      uid,
      expiresAt: Date.now() + DEFAULT_TOKEN_TTL_MS,
    };
    localStorage.setItem(DRIVE_TOKEN_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors in restricted environments
  }
}

const initialStored = readStoredDriveToken();
let cachedAccessToken: string | null = initialStored?.token ?? null;
let cachedTokenUid: string | null = initialStored?.uid ?? null;
let isSigningIn = false;
const tokenListeners = new Set<(token: string | null) => void>();

function setCachedToken(token: string | null, uid?: string | null): void {
  cachedAccessToken = token;
  cachedTokenUid = token ? uid ?? cachedTokenUid : null;
  persistDriveToken(cachedAccessToken, cachedTokenUid);
  for (const listener of tokenListeners) {
    listener(cachedAccessToken);
  }
}

export interface GoogleUserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  emailVerified: boolean;
  isOwner: boolean;
}

function isSafeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function isInsideIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isOwnerEmail(email: string | null | undefined, emailVerified: boolean): boolean {
  if (!email || !emailVerified) return false;
  return email.trim().toLowerCase() === OWNER_EMAIL.toLowerCase();
}

export function toGoogleProfile(user: User): GoogleUserProfile {
  const email = (user.email || '').trim().toLowerCase();
  const emailVerified = Boolean(user.emailVerified);
  return {
    uid: user.uid,
    email,
    displayName: user.displayName?.trim() || email.split('@')[0] || 'Usuário Google',
    photoURL: isSafeHttpsUrl(user.photoURL),
    emailVerified,
    isOwner: isOwnerEmail(email, emailVerified),
  };
}

export function subscribeDriveToken(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  listener(cachedAccessToken);
  return () => {
    tokenListeners.delete(listener);
  };
}

export function initGoogleAuth(
  onUserChange: (profile: GoogleUserProfile | null) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      const stored = readStoredDriveToken();
      if (stored && stored.uid === user.uid) {
        cachedAccessToken = stored.token;
        cachedTokenUid = stored.uid;
        for (const listener of tokenListeners) {
          listener(cachedAccessToken);
        }
      } else if (!isSigningIn && cachedTokenUid && cachedTokenUid !== user.uid) {
        setCachedToken(null);
      }
      onUserChange(toGoogleProfile(user));
    } else {
      setCachedToken(null);
      onUserChange(null);
    }
  });
}

export async function signInWithGoogleBrowser(): Promise<GoogleUserProfile | null> {
  isSigningIn = true;
  try {
    // Always use popup flow to avoid cross-origin sessionStorage loss ("missing initial state")
    // triggered by signInWithRedirect in modern mobile/incognito/partitioned browsers.
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    setCachedToken(credential?.accessToken || null, result.user.uid);
    return toGoogleProfile(result.user);
  } finally {
    isSigningIn = false;
  }
}

export function getInMemoryAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearInMemoryAccessToken(): void {
  setCachedToken(null);
}

export async function signOutGoogle(): Promise<void> {
  setCachedToken(null);
  await signOut(auth);
}

export function isUnauthorizedGoogleAuthError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code).toLowerCase()
      : '';
  const msg =
    err instanceof Error
      ? err.message.toLowerCase()
      : typeof err === 'string'
        ? err.toLowerCase()
        : '';
  return (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/user-disabled' ||
    code === 'auth/access-denied' ||
    code.includes('access_denied') ||
    msg.includes('access_denied') ||
    msg.includes('403')
  );
}

export function mapGoogleAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (
    code === 'auth/user-disabled' ||
    code === 'auth/access-denied' ||
    code.toLowerCase().includes('access_denied') ||
    msg.includes('access_denied') ||
    msg.includes('403')
  ) {
    return 'Seu e-mail não foi autorizado. Entre em contato para liberar o seu acesso.';
  }

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Se apareceu acesso bloqueado pelo Google (Erro 403), seu e-mail ainda não foi autorizado. Entre em contato para liberar o seu acesso.';
    case 'auth/cancelled-popup-request':
      return 'Outro pedido de login já está aberto.';
    case 'auth/popup-blocked':
      return isInsideIframe()
        ? 'A janela de login foi bloqueada dentro da visualização. Permita pop-ups para este site ou abra o app em uma nova aba.'
        : 'O navegador bloqueou a janela de login. Permita pop-ups para este site ou abra o link no Chrome/Safari fora da aba anônima e tente novamente.';
    case 'auth/web-storage-unsupported':
    case 'auth/missing-initial-state':
      return 'Este navegador bloqueou o armazenamento necessário para o login. Abra o Mscplay no Chrome ou Safari (fora do modo anônimo ou navegador interno do WhatsApp/Instagram) e tente novamente.';
    case 'auth/unauthorized-domain':
      return host
        ? `O domínio "${host}" ainda não está autorizado no Firebase (projeto ${FIREBASE_PROJECT_ID}). Adicione-o em Authentication → Configurações → Domínios autorizados.`
        : `Este domínio ainda não está autorizado no Firebase (projeto ${FIREBASE_PROJECT_ID}).`;
    case 'auth/operation-not-allowed':
      return 'O login com Google não está ativado neste projeto Firebase.';
    case 'auth/network-request-failed':
      return 'Falha de conexão ao entrar com o Google. Verifique sua internet.';
    case 'auth/invalid-api-key':
      return 'Chave de configuração inválida para login com o Google.';
    default:
      return code
        ? `Não foi possível entrar com o Google (${code}). Tente novamente.`
        : 'Não foi possível entrar com o Google agora. Tente novamente.';
  }
}
