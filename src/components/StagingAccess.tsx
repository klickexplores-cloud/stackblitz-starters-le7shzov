import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { browserSessionPersistence, onAuthStateChanged, setPersistence, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';

type Status = 'checking' | 'login' | 'denied' | 'error' | 'allowed';

export default function StagingAccess({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('checking');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const database = db;
    if (!auth || !database) {
      setStatus('error');
      return;
    }
    let stopRoles = () => {};
    const stopAuth = onAuthStateChanged(auth, user => {
      stopRoles();
      setMessage('');
      if (!user) return setStatus('login');
      setStatus('checking');
      const grants: (boolean | undefined)[] = [undefined, undefined];
      let failed = false;
      const stops = [['administrators', 'role'], ['staging_testers', 'enabled']].map(([path, field], index) =>
        onSnapshot(doc(database, path, user.uid), { includeMetadataChanges: true }, snapshot => {
          if (failed) return;
          grants[index] = snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites
            ? undefined : snapshot.data()?.[field] === true;
          setStatus(grants.includes(undefined) ? 'checking' : grants.includes(true) ? 'allowed' : 'denied');
        }, () => {
          failed = true;
          setStatus('error');
        }));
      stopRoles = () => {
        failed = true;
        stops.forEach(stop => stop());
      };
    }, () => {
      stopRoles();
      setStatus('error');
    });
    return () => { stopAuth(); stopRoles(); };
  }, []);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      await setPersistence(auth, browserSessionPersistence);
      await signInWithEmailAndPassword(auth, String(form.get('email')).trim(), String(form.get('password')));
    } catch {
      setMessage('Unable to sign in. Check your credentials and connection.');
    } finally {
      setBusy(false);
    }
  }

  const logout = <button className="underline" onClick={() => {
    setStatus('checking');
    if (auth) void signOut(auth).catch(() => setStatus('error'));
  }}>Sign out of staging</button>;

  if (status === 'allowed') return <>
    <div className="bg-black p-2 text-center text-sm text-white">Private staging · {logout}</div>
    {children}
  </>;

  return <main className="container-x max-w-md py-16">
    <h1 className="mb-6 text-3xl">Private staging</h1>
    {status === 'login' ? <form className="space-y-4" onSubmit={login}>
      <label className="block">Email<input className="field" type="email" name="email" autoComplete="username" required /></label>
      <label className="block">Password<input className="field" type="password" name="password" autoComplete="current-password" required /></label>
      <button disabled={busy} className="underline">Sign in to staging</button>
      {message && <p role="alert">{message}</p>}
    </form> : <>
      <p role="status">{status === 'checking' ? 'Checking staging access…' :
        status === 'denied' ? 'Staging access denied.' : 'Cannot verify staging access. Reload to retry.'}</p>
      {auth && logout}
    </>}
  </main>;
}
