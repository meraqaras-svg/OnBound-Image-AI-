import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from 'firebase/firestore';
import { mapFirebaseErrorMessage } from '../utils/studioLogic';
import { readFirstEnv } from './env';

export const firebaseConfig = {
  apiKey: readFirstEnv(['VITE_FIREBASE_API_KEY', 'FIREBASE_API_KEY']),
  authDomain: readFirstEnv(['VITE_FIREBASE_AUTH_DOMAIN', 'FIREBASE_AUTH_DOMAIN']),
  projectId: readFirstEnv(['VITE_FIREBASE_PROJECT_ID', 'FIREBASE_PROJECT_ID']),
  storageBucket: readFirstEnv(['VITE_FIREBASE_STORAGE_BUCKET', 'FIREBASE_STORAGE_BUCKET']),
  messagingSenderId: readFirstEnv([
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
    'FIREBASE_MESSAGING_SENDER_ID',
  ]),
  appId: readFirstEnv(['VITE_FIREBASE_APP_ID', 'FIREBASE_APP_ID']),
};

export const firestoreDatabaseId = readFirstEnv([
  'VITE_FIREBASE_DATABASE_ID',
  'FIREBASE_DATABASE_ID',
]);

export function isFirebaseConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      firebaseConfig.projectId &&
      firebaseConfig.appId
  );
}

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

if (isFirebaseConfigured()) {
  try {
    appInstance = getApps().length ? getApp() : initializeApp(firebaseConfig);
    authInstance = getAuth(appInstance);
    try {
      // Force long-polling + ephemeral memory cache to avoid WebChannel & IndexedDB "client is offline" failures inside iframes
      const firestoreSettings = {
        experimentalForceLongPolling: true,
        experimentalLongPollingOptions: { timeoutSeconds: 15 },
        ignoreUndefinedProperties: true,
        localCache: memoryLocalCache(),
      };
      dbInstance = firestoreDatabaseId
        ? initializeFirestore(appInstance, firestoreSettings, firestoreDatabaseId)
        : initializeFirestore(appInstance, firestoreSettings);
    } catch {
      dbInstance = firestoreDatabaseId
        ? getFirestore(appInstance, firestoreDatabaseId)
        : getFirestore(appInstance);
    }
  } catch (initError) {
    console.warn('[ONBOUND Firebase] Initialization issue:', initError);
    appInstance = null;
    authInstance = null;
    dbInstance = null;
  }
}

export const firebaseApp = appInstance;
export const auth = authInstance;
export const db = dbInstance;

export interface AuthActionError {
  code: string;
  title: string;
  message: string;
  suggestNewTab?: boolean;
}

function toAuthActionError(error: unknown): AuthActionError {
  const errObj = error as { code?: string; message?: string } | null;
  const raw = errObj?.code || errObj?.message || String(error);
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const mapped = mapFirebaseErrorMessage(raw, host);
  return {
    code: errObj?.code || 'unknown',
    ...mapped,
  };
}

export async function consumePendingRedirectResult(): Promise<{
  user: User | null;
  error: AuthActionError | null;
}> {
  if (!auth) return { user: null, error: null };
  try {
    const result = await getRedirectResult(auth);
    return { user: result?.user ?? null, error: null };
  } catch (error) {
    return { user: null, error: toAuthActionError(error) };
  }
}

export function subscribeFirebaseAuth(callback: (user: User | null) => void): () => void {
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogleResilient(): Promise<{
  user: User | null;
  redirected?: boolean;
  error?: AuthActionError;
}> {
  if (!auth) {
    return {
      user: null,
      error: toAuthActionError({ code: 'firebase-not-configured' }),
    };
  }

  try {
    const result = await signInWithPopup(auth, googleProvider);
    return { user: result.user };
  } catch (popupError) {
    const errObj = popupError as { code?: string; message?: string } | null;
    const code = (errObj?.code || '').toLowerCase();
    const isPopupBlocked =
      code === 'auth/popup-blocked' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/operation-not-supported-in-this-environment';

    if (isPopupBlocked) {
      try {
        await signInWithRedirect(auth, googleProvider);
        return { user: null, redirected: true };
      } catch (redirectError) {
        return {
          user: null,
          error: {
            ...toAuthActionError(redirectError),
            suggestNewTab: true,
          },
        };
      }
    }

    return {
      user: null,
      error: toAuthActionError(popupError),
    };
  }
}

export async function signInWithEmailResilient(
  email: string,
  password: string
): Promise<{ user: User | null; error?: AuthActionError }> {
  if (!auth) {
    return {
      user: null,
      error: toAuthActionError({ code: 'firebase-not-configured' }),
    };
  }
  try {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    return { user: credential.user };
  } catch (error) {
    return { user: null, error: toAuthActionError(error) };
  }
}

export async function signUpWithEmailResilient(
  email: string,
  password: string
): Promise<{ user: User | null; error?: AuthActionError }> {
  if (!auth) {
    return {
      user: null,
      error: toAuthActionError({ code: 'firebase-not-configured' }),
    };
  }
  try {
    const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
    return { user: credential.user };
  } catch (error) {
    return { user: null, error: toAuthActionError(error) };
  }
}

export async function signOutFirebase(): Promise<void> {
  if (!auth) return;
  try {
    await signOut(auth);
  } catch (error) {
    console.warn('[ONBOUND Firebase] Sign-out issue:', error);
  }
}
