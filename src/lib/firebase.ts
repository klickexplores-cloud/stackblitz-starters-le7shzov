import { initializeApp, getApps } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';

const cfg = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim(),
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim(),
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim(),
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim(),
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim(),
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim(),
};

const requested = Object.values(cfg).some(Boolean) || import.meta.env.VITE_FIREBASE_USE_EMULATORS === 'true';
const emulatorRequested = import.meta.env.VITE_FIREBASE_USE_EMULATORS === 'true';
const complete = Boolean(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);

function configureFirebase(): { db: Firestore | null; auth: Auth | null; error?: string } {
  const unavailable = { db: null, auth: null };
  if (!requested) return unavailable;
  if (!complete) return { ...unavailable, error: 'The Firebase web app configuration is incomplete.' };
  if (emulatorRequested && (!import.meta.env.DEV || !cfg.projectId?.startsWith('demo-'))) {
    return { ...unavailable, error: 'The Firebase emulators require a development build and a demo project ID.' };
  }

  try {
    const name = emulatorRequested ? 'klick-emulator' : 'klick';
    const existing = getApps().find((app) => app.name === name);
    const app = existing ?? initializeApp(cfg, name);
    const auth = getAuth(app);
    const db = getFirestore(app);
    if (emulatorRequested && !existing) {
      connectAuthEmulator(auth, 'http://127.0.0.1:9199');
      connectFirestoreEmulator(db, '127.0.0.1', 8181);
    }
    return { db, auth };
  } catch {
    return { ...unavailable, error: 'Firebase could not start. Check the web app configuration and restart the app.' };
  }
}

export const { db, auth, error: firebaseConfigError } = configureFirebase();
export const firebaseRequested = requested;
