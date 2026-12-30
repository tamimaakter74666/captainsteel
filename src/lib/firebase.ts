import { deleteApp, initializeApp, getApps, getApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { PortalLang } from '../types/portal.ts';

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

export const signUpWithEmailPassword = async (
  email: string,
  password: string,
  displayName: string,
): Promise<User> => {
  const trimmedEmail = email.trim().toLowerCase();
  const trimmedName = displayName.trim().slice(0, 120);
  const result = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
  if (trimmedName) {
    await updateProfile(result.user, { displayName: trimmedName });
  }
  try {
    await sendEmailVerification(result.user);
  } catch (err) {
    console.warn('Could not send initial verification email:', err);
  }
  return result.user;
};

export const signInWithEmailPassword = async (
  email: string,
  password: string,
): Promise<User> => {
  const trimmedEmail = email.trim().toLowerCase();
  const result = await signInWithEmailAndPassword(auth, trimmedEmail, password);
  return result.user;
};

export const resetPasswordWithEmail = async (email: string): Promise<void> => {
  await sendPasswordResetEmail(auth, email.trim().toLowerCase());
};

export const resendVerificationEmail = async (user: User): Promise<void> => {
  await sendEmailVerification(user);
};

export interface CreatedStaffAuthResult {
  uid: string;
  email: string;
  displayName: string;
  verificationSent: boolean;
}

/**
 * Creates a Firebase Email/Password account using an isolated temporary app
 * with in-memory persistence so the signed-in admin's session is never disturbed.
 */
export const createAccountForStaff = async (
  email: string,
  password: string,
  displayName: string,
): Promise<CreatedStaffAuthResult> => {
  const trimmedEmail = email.trim().toLowerCase();
  const trimmedName = displayName.trim().slice(0, 120);
  const secondaryName = `staff_provisioner_${Date.now()}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = initializeAuth(secondaryApp, {
    persistence: inMemoryPersistence,
  });

  try {
    const credential = await createUserWithEmailAndPassword(
      secondaryAuth,
      trimmedEmail,
      password,
    );
    if (trimmedName) {
      await updateProfile(credential.user, { displayName: trimmedName });
    }
    let verificationSent = false;
    try {
      await sendEmailVerification(credential.user);
      verificationSent = true;
    } catch (err) {
      console.warn('Could not send verification email to new staff account:', err);
    }
    return {
      uid: credential.user.uid,
      email: trimmedEmail,
      displayName: trimmedName || trimmedEmail.split('@')[0],
      verificationSent,
    };
  } finally {
    try {
      await signOut(secondaryAuth);
    } catch {
      // ignore cleanup sign-out errors
    }
    try {
      await deleteApp(secondaryApp);
    } catch {
      // ignore cleanup delete errors
    }
  }
};

export function formatFirebaseAuthError(error: unknown, lang: PortalLang): string {
  const isBn = lang === 'bn';
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';

  switch (code) {
    case 'auth/operation-not-allowed':
      return isBn
        ? 'ইমেইল/পাসওয়ার্ড সাইন-ইন এখনো চালু করা হয়নি। Firebase Console > Authentication > Sign-in method থেকে Email/Password চালু করুন।'
        : 'Email/password sign-in is not enabled yet. Enable Email/Password under Firebase Console > Authentication > Sign-in method.';
    case 'auth/email-already-in-use':
      return isBn
        ? 'এই ইমেইল দিয়ে ইতিমধ্যেই একটি অ্যাকাউন্ট খোলা আছে। অনুগ্রহ করে সাইন-ইন করুন।'
        : 'An account with this email already exists. Please sign in instead.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return isBn
        ? 'ইমেইল অথবা পাসওয়ার্ড সঠিক নয়। আবার চেষ্টা করুন।'
        : 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/invalid-email':
      return isBn
        ? 'অনুগ্রহ করে একটি সঠিক ইমেইল ঠিকানা লিখুন।'
        : 'Please enter a valid email address.';
    case 'auth/weak-password':
      return isBn
        ? 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।'
        : 'Password must be at least 6 characters long.';
    case 'auth/too-many-requests':
      return isBn
        ? 'অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।'
        : 'Too many attempts. Please wait a moment and try again.';
    case 'auth/user-disabled':
      return isBn
        ? 'এই অ্যাকাউন্টটি সাময়িকভাবে বন্ধ করা হয়েছে।'
        : 'This account has been disabled. Please contact the administrator.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return isBn
        ? 'Google সাইন-ইন বাতিল করা হয়েছে।'
        : 'Google sign-in popup was closed before completing.';
    case 'auth/network-request-failed':
      return isBn
        ? 'ইন্টারনেট সংযোগে সমস্যা হচ্ছে। সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।'
        : 'Network error. Please check your internet connection and try again.';
    default:
      if (error instanceof Error && error.message) {
        return error.message;
      }
      return isBn
        ? 'সাইন-ইন সম্পন্ন করা যায়নি। আবার চেষ্টা করুন।'
        : 'Authentication failed. Please try again.';
  }
}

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
