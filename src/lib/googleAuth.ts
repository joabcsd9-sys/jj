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

// Keep Google Drive OAuth access token strictly in memory (never in localStorage/sessionStorage).
let cachedAccessToken: string | null = null;
let isSigningIn = false;
const tokenListeners = new Set<(token: string | null) => void>();

function setCachedToken(token: string | null): void {
  cachedAccessToken = token;
  for (const listener of tokenListeners) {
    listener(token);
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

function isEmbeddedWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const hasMedianBridge = 'median' in window || 'gonative' in window;
  const isMedianUa = /median|gonative/i.test(ua);
  const isAndroidWebView = /Android/i.test(ua) && /;\s*wv\)/i.test(ua);
  return hasMedianBridge || isMedianUa || isAndroidWebView;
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
      if (!isSigningIn && !cachedAccessToken) {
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
  if (isEmbeddedWebView()) {
    throw Object.assign(new Error('Embedded WebView OAuth is blocked by Google.'), {
      code: 'auth/webview-not-supported',
    });
  }

  isSigningIn = true;
  try {
    // Always use popup flow to avoid cross-origin sessionStorage loss ("missing initial state")
    // triggered by signInWithRedirect in modern mobile/incognito/partitioned browsers.
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    setCachedToken(credential?.accessToken || null);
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

export function mapGoogleAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Janela de login fechada antes de concluir.';
    case 'auth/cancelled-popup-request':
      return 'Outro pedido de login já está aberto.';
    case 'auth/popup-blocked':
      return isInsideIframe()
        ? 'A janela de login foi bloqueada dentro da visualização. Permita pop-ups para este site ou abra o app em uma nova aba.'
        : 'O navegador bloqueou a janela de login. Permita pop-ups para este site ou abra o link no Chrome/Safari fora da aba anônima e tente novamente.';
    case 'auth/webview-not-supported':
      return 'O Google bloqueia login dentro de apps embutidos como o Median. Para usar o Mscplay como app, abra o site no Chrome ou Safari e toque em "Adicionar à tela inicial". Se preferir continuar no Median, é necessário ativar o plugin nativo Social Login (Google).';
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
