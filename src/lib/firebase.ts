import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
];

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.addScope('https://www.googleapis.com/auth/spreadsheets.readonly');

// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage).
let cachedWorkspaceToken: string | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedWorkspaceToken = null;
  }
});

export const getWorkspaceAccessToken = (): string | null => cachedWorkspaceToken;

export const clearWorkspaceAccessToken = (): void => {
  cachedWorkspaceToken = null;
};

export const signInWithGoogle = async () => {
  const result = await signInWithPopup(auth, googleAuthProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    cachedWorkspaceToken = credential.accessToken;
  }
  return result;
};

export const connectGoogleSheets = async (): Promise<string> => {
  const sheetsProvider = new GoogleAuthProvider();
  sheetsProvider.addScope('https://www.googleapis.com/auth/spreadsheets.readonly');
  sheetsProvider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, sheetsProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Could not obtain Google Sheets access permission. Please try again.');
  }
  cachedWorkspaceToken = credential.accessToken;
  return credential.accessToken;
};

export const logOut = async () => {
  cachedWorkspaceToken = null;
  await signOut(auth);
};

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

export function resolveApiUrl(input: string): string {
  if (/^https?:\/\//i.test(input) || !API_BASE_URL) {
    return input;
  }
  return `${API_BASE_URL}${input.startsWith('/') ? input : `/${input}`}`;
}

export async function readApiJson<T = Record<string, any>>(res: Response): Promise<T> {
  const text = await res.text();
  const trimmed = text.trimStart();
  if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html') || trimmed.startsWith('<')) {
    throw new Error(
      'API server returned HTML instead of JSON. This static hosting site does not run the Express/PostgreSQL backend (/api/*). Set VITE_API_BASE_URL or proxy /api/* to your deployed backend server, or use the published Cloud Run app URL.',
    );
  }
  if (!trimmed) {
    return {} as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid server response (${res.status}): expected JSON.`);
  }
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(resolveApiUrl(input), { cache: 'no-store', ...init, headers });
}
