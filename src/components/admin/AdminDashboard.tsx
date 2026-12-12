import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, FileText, PanelsTopLeft, Settings2 } from 'lucide-react';
import type { Firestore } from 'firebase/firestore';
import { initializeStarterContent, reviewStarterContent } from '../../services/initializeContent';
import { listInformationPages } from '../../services/infoPages';
import LegacyContentMigration from './LegacyContentMigration';
import { adminPrimary, useAdmin } from './AdminShell';

export default function AdminDashboard() {
  const { database } = useAdmin();
  const [counts, setCounts] = useState<{ pages: number; published: number; drafts: number }>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void listInformationPages(database).then((pages) => {
      if (active) setCounts({
        pages: pages.length,
        published: pages.filter((page) => page.live).length,
        drafts: pages.filter((page) => page.pending || !page.live).length,
      });
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [database]);

  const stats = [
    { label: 'Information pages', value: counts?.pages },
    { label: 'Published pages', value: counts?.published },
    { label: 'Pages with drafts', value: counts?.drafts },
  ];
  return (
    <>
      <h1 className="text-4xl font-semibold sm:text-5xl">Dashboard</h1>
      <p className="mt-2 text-sm text-ink/65">Manage storefront content and review what customers can see.</p>
      {error && <p role="status" className="mt-4 text-sm text-burgundy">Page counts are unavailable. Open Pages to retry.</p>}
      <div className="mt-7 grid gap-4 sm:grid-cols-3">
        {stats.map(({ label, value }) => <div key={label} className="rounded-xl border border-[#e9e2e1] bg-white p-5">
          <p className="text-sm text-ink/65">{label}</p><p className="mt-2 font-serif text-4xl text-burgundy">{value ?? '—'}</p>
        </div>)}
      </div>
      <section className="mt-6 flex flex-wrap items-center gap-4 rounded-xl border border-[#e9e2e1] bg-white p-5 sm:p-6">
        <div className="rounded-xl bg-[#f6ecee] p-3 text-burgundy"><FileText size={24} /></div>
        <div className="min-w-[180px] flex-1">
          <h2 className="text-2xl font-semibold">Information pages</h2>
          <p className="mt-1 text-sm text-ink/65">Edit your About page, FAQs and policies, or create a custom page.</p>
        </div>
        <Link to="/admin/pages" className={adminPrimary}>Manage pages <ArrowRight size={16} /></Link>
      </section>
      <section className="mt-6 rounded-xl border border-[#e9e2e1] bg-white p-5 sm:p-6">
        <h2 className="text-2xl font-semibold">Storefront setup tools</h2>
        <details className="mt-4"><summary className="flex cursor-pointer items-center gap-2 py-2 text-sm font-medium"><Settings2 size={16} /> Review legacy content</summary>
          <LegacyContentMigration database={database} /></details>
        <details className="mt-2 border-t border-ink/10 pt-2"><summary className="flex cursor-pointer items-center gap-2 py-2 text-sm font-medium"><PanelsTopLeft size={16} /> Import starter content</summary>
          <ContentInitialization database={database} /></details>
      </section>
    </>
  );
}

function ContentInitialization({ database }: { database: Firestore }) {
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
