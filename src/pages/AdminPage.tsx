import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { browserSessionPersistence, onAuthStateChanged, setPersistence, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { doc, onSnapshot, type Unsubscribe } from 'firebase/firestore';
import { auth, db, firebaseConfigError } from '../lib/firebase';
import { initializeStarterContent, reviewStarterContent } from '../services/initializeContent';
import Logo from '../components/layout/Logo';
import LegacyContentMigration from '../components/admin/LegacyContentMigration';

type Access = 'checking' | 'signed-out' | 'allowed' | 'denied' | 'error';
const loginPath = '/admin/login';

export default function AdminPage() {
  const { pathname } = useLocation();
  const onLogin = pathname === loginPath || pathname === loginPath + '/';
  const [access, setAccess] = useState<Access>('checking');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!auth || !db) return;
    const database = db;
    let unsubscribeRole: Unsubscribe | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function checkAccess() {
      setAccess('checking');
      clearTimeout(timer);
      timer = setTimeout(() => setAccess('error'), 12_000);
    }
    checkAccess();
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      unsubscribeRole?.();
      clearTimeout(timer);
      setMessage('');
      if (!user) {
        setAccess('signed-out');
        return;
      }

      checkAccess();
      unsubscribeRole = onSnapshot(doc(database, 'administrators', user.uid), { includeMetadataChanges: true }, (role) => {
        if (role.metadata.fromCache || role.metadata.hasPendingWrites) {
          checkAccess();
          return;
        }
        clearTimeout(timer);
        setAccess(role.data()?.role === true ? 'allowed' : 'denied');
      }, () => {
        clearTimeout(timer);
        setAccess('error');
      });
    }, () => {
      clearTimeout(timer);
      setAccess('error');
    });
    return () => {
      clearTimeout(timer);
      unsubscribeRole?.();
      unsubscribeAuth();
    };
  }, [attempt]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      await setPersistence(auth, browserSessionPersistence);
      await signInWithEmailAndPassword(auth, String(form.get('email')).trim(), String(form.get('password')));
    } catch {
      setMessage('Sign-in failed. Check your credentials and connection, then try again.');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    if (!auth) return;
    setBusy(true);
    setMessage('');
    try {
      await signOut(auth);
    } catch {
      setMessage('Sign-out failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (access === 'signed-out' && !onLogin) return <Navigate to={loginPath} replace />;
  if (access === 'allowed' && onLogin) return <Navigate to="/admin" replace />;

  return (
    <main className="container-x max-w-3xl py-12 md:py-20">
      <Logo />
      <h1 className="mt-10 text-4xl">{access === 'allowed' ? 'Store administration' : 'Administrator sign-in'}</h1>
      {!auth || !db ? <p className="mt-5">{firebaseConfigError ?? 'Configure Firebase to enable administrator sign-in.'}</p>
        : access === 'checking' ? <p className="mt-5" role="status">Checking administrator access…</p>
        : access === 'signed-out' ? (
          <form onSubmit={login} className="mt-8 max-w-md space-y-5">
            <label className="block">Email<input className="field mt-1" name="email" type="email" autoComplete="username" required /></label>
            <label className="block">Password<input className="field mt-1" name="password" type="password" autoComplete="current-password" required /></label>
            <button className="btn-solid" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </form>
        ) : (
          <>
            {access === 'allowed' ? <><LegacyContentMigration database={db} /><ContentInitialization database={db} /></>
              : access === 'denied' ? <p className="mt-5" role="alert">This account does not have administrator access.</p>
              : (
                <div className="mt-5">
                  <p role="alert">We couldn’t verify administrator access. Check your connection and try again.</p>
                  <button className="btn-pill mt-3" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
                </div>
              )}
            <button className="btn-pill mt-8" disabled={busy} onClick={logout}>Sign out</button>
          </>
        )}
      {message && <p role="alert" className="mt-4 text-burgundy">{message}</p>}
    </main>
  );
}

function ContentInitialization({ database }: { database: NonNullable<typeof db> }) {
  const [review, setReview] = useState<Awaited<ReturnType<typeof reviewStarterContent>>>();
  const [result, setResult] = useState<Awaited<ReturnType<typeof initializeStarterContent>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(apply: boolean) {
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      if (apply) {
        setResult(await initializeStarterContent(database));
        setReview(undefined);
      } else {
        setReview(undefined);
        setReview(await reviewStarterContent(database));
      }
    } catch {
      setError('We couldn’t reach the database or complete the request. Check the connection and administrator permissions, then try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 border-y border-ink/15 py-6">
      <h2 className="text-2xl">Initialize storefront content</h2>
      <p className="mt-2 text-sm">Firebase project <strong>{database.app.options.projectId}</strong></p>
      <p className="mt-3 text-sm">Create missing homepage sections, navigation, settings, categories, editorial artwork and the About page. Sample products, their images, FAQs and policies are saved as drafts.</p>
      <button disabled={busy} className="btn-pill mt-5 disabled:opacity-40" onClick={() => run(false)}>Review proposed import</button>
      {busy && <p className="mt-4" role="status">Working with Firestore…</p>}
      {review && (
        <div className="mt-4 text-sm">
          <p role="status">{review.missing.length} documents to create. {review.existing.length} existing documents to keep.</p>
          {review.missing.length > 0 && (
            <>
              <details className="my-3">
                <summary className="cursor-pointer">Show document paths</summary>
                <ul className="mt-2 max-h-52 overflow-y-auto">{review.missing.map((path) => <li key={path}>{path}</li>)}</ul>
              </details>
              <button disabled={busy} className="btn-pill disabled:opacity-40" onClick={() => run(true)}>Create missing content</button>
            </>
          )}
        </div>
      )}
      {result && <p className="mt-4" role="status">{result.created} documents created. {result.skipped} existing documents kept.</p>}
      {error && <p className="mt-4 text-burgundy" role="alert">{error}</p>}
    </section>
  );
}
