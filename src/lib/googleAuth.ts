import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const OWNER_EMAIL = 'joabcsd9@gmail.com';

export const SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
];

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = 'pt-BR';
void setPersistence(auth, browserLocalPersistence);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// Cache OAuth access token strictly in memory (never in localStorage/sessionStorage).
let cachedAccessToken: string | null = null;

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

export function initGoogleAuth(
  onUserChange: (profile: GoogleUserProfile | null) => void,
  onRedirectError?: (message: string) => void
): () => void {
  getRedirectResult(auth)
    .then((result) => {
      if (!result) return;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      cachedAccessToken = credential?.accessToken || null;
    })
    .catch((err) => {
      onRedirectError?.(mapGoogleAuthError(err));
    });

  return onAuthStateChanged(auth, (user) => {
    if (user) {
      onUserChange(toGoogleProfile(user));
    } else {
      cachedAccessToken = null;
      onUserChange(null);
    }
  });
}

const REDIRECT_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
]);

export class GoogleRedirectStartedError extends Error {
  constructor() {
    super('Redirecionando para o login do Google.');
    this.name = 'GoogleRedirectStartedError';
  }
}

function getErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code: unknown }).code)
    : '';
}

export async function signInWithGoogleBrowser(): Promise<GoogleUserProfile> {
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedAccessToken = credential?.accessToken || null;
    return toGoogleProfile(result.user);
  } catch (err) {
    if (REDIRECT_FALLBACK_CODES.has(getErrorCode(err))) {
      await signInWithRedirect(auth, provider);
      throw new GoogleRedirectStartedError();
    }
    throw err;
  }
}

export function getInMemoryAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogle(): Promise<void> {
  cachedAccessToken = null;
  await signOut(auth);
}

export function mapGoogleAuthError(err: unknown): string {
  if (err instanceof GoogleRedirectStartedError) return err.message;
  const code = getErrorCode(err);
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Janela de login fechada antes de concluir.';
    case 'auth/cancelled-popup-request':
      return 'Outro pedido de login já está aberto.';
    case 'auth/popup-blocked':
      return 'O navegador bloqueou a janela de login. Permita pop-ups e tente novamente.';
    case 'auth/unauthorized-domain':
      return `O domínio "${window.location.hostname}" não está autorizado no Firebase. Adicione-o em Authentication > Configurações > Domínios autorizados.`;
    case 'auth/operation-not-allowed':
      return 'O provedor Google não está ativado no Firebase. Ative-o em Authentication > Método de login.';
    case 'auth/network-request-failed':
      return 'Falha de conexão ao entrar com o Google. Verifique sua internet.';
    default:
      return 'Não foi possível entrar com o Google agora. Tente novamente.';
  }
}
