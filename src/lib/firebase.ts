import { initializeApp, getApps, deleteApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { connections } from './connections';

function configureFirebase(): { db: Firestore | null; auth: Auth | null; error?: string } {
  const unavailable = { db: null, auth: null };
  const cfg = connections.firebase;
  if (connections.profile === 'demo') return unavailable;
  if (!cfg) return { ...unavailable, error: 'Store connections are disabled for this environment.' };

  const name = 'klick-' + connections.profile + '-' + cfg.projectId;
  try {
    const existing = getApps().find(app => app.name === name);
    if (existing && Object.entries(cfg).some(([key,value]) =>
      existing.options[key as keyof typeof cfg] !== value)) throw new Error();
    const app = existing ?? initializeApp(cfg, name);
    const auth = getAuth(app);
    const db = getFirestore(app);
    if (connections.profile === 'emulator') {
      if (!existing) {
        connectAuthEmulator(auth, 'http://127.0.0.1:9199');
        connectFirestoreEmulator(db, '127.0.0.1', 8181);
      } else if (auth.emulatorConfig?.port !== 9199 || auth.emulatorConfig.host !== '127.0.0.1') {
        throw new Error();
      }
    }
    return { db, auth };
  } catch {
    const app = getApps().find(item => item.name === name);
    if (app) void deleteApp(app);
    return { ...unavailable, error: 'Firebase could not start. Check the web app configuration and restart the app.' };
  }
}

export const { db, auth, error: firebaseConfigError } = configureFirebase();
export const firebaseRequested = connections.profile !== 'demo';
