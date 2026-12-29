import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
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
  onUserChange: (profile: GoogleUserProfile | null) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      onUserChange(toGoogleProfile(user));
    } else {
      cachedAccessToken = null;
      onUserChange(null);
    }
  });
}

export async function signInWithGoogleBrowser(): Promise<GoogleUserProfile> {
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  cachedAccessToken = credential?.accessToken || null;
  return toGoogleProfile(result.user);
}

export function getInMemoryAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogle(): Promise<void> {
  cachedAccessToken = null;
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
      return 'O navegador bloqueou a janela de login. Permita pop-ups para este site e tente novamente.';
    case 'auth/unauthorized-domain':
      return host
        ? `O domínio "${host}" ainda não está autorizado no Firebase (projeto ${firebaseConfig.projectId}). Adicione-o em Authentication → Configurações → Domínios autorizados.`
        : `Este domínio ainda não está autorizado no Firebase (projeto ${firebaseConfig.projectId}).`;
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
