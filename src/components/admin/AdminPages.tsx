import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, FileText, Plus, Search } from 'lucide-react';
import { informationPages } from '../../lib/infoContent';
import { listInformationPages } from '../../services/infoPages';
import { adminButton, adminInput, adminPrimary, useAdmin } from './AdminShell';

export default function AdminPages() {
  const { database } = useAdmin();
  const [pages, setPages] = useState<Awaited<ReturnType<typeof listInformationPages>>>();
  const [failure, setFailure] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState('');
  useEffect(() => {
    let active = true;
    setFailure(false);
    setPages(undefined);
    void listInformationPages(database).then((data) => {
      if (active) setPages(data);
    }).catch(() => { if (active) setFailure(true); });
    return () => { active = false; };
  }, [attempt, database]);

  const search = filter.trim().toLowerCase();
  const visible = pages?.filter((page) => `${page.title} ${page.slug} ${page.liveSlug ?? ''}`.toLowerCase().includes(search));
  const templates = pages ? informationPages.filter(([slug]) => !pages.some((page) =>
    page.slug === slug || page.liveSlug === slug || page.aliases.includes(slug))) : [];

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-4xl font-semibold sm:text-5xl">Pages</h1>
          <p className="mt-2 text-sm text-ink/65">Create information pages, save drafts, and choose when changes go live.</p></div>
        <Link to="/admin/pages/create" className={adminPrimary}><Plus size={17} /> New page</Link>
      </div>
      <section className="mt-7 overflow-hidden rounded-xl border border-[#e9e2e1] bg-white" aria-label="Information pages">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
          <label className="relative w-full max-w-xs"><Search size={16} className="pointer-events-none absolute left-3 top-3 text-ink/45" />
            <input className={`${adminInput} mt-0 pl-9`} aria-label="Search pages" placeholder="Search pages" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
          {pages && <span className="text-sm text-ink/60">{pages.length} {pages.length === 1 ? 'page' : 'pages'}</span>}
        </div>
        {failure ? <div className="border-t border-ink/10 p-5"><p role="alert">Couldn’t load pages.</p><button type="button" className={`${adminButton} mt-3`} onClick={() => setAttempt((value) => value + 1)}>Try again</button></div>
          : !visible ? <p role="status" className="border-t border-ink/10 p-5 text-sm text-ink/60">Loading pages…</p>
          : visible.length === 0 ? <p className="border-t border-ink/10 p-5 text-sm text-ink/60">{search ? 'No pages match your search.' : 'Create a page to get started.'}</p>
          : <ul className="divide-y divide-[#eee7e6] border-t border-[#eee7e6]">
            {visible.map((page) => <li key={page.id}>
              <Link to={`/admin/pages/edit/${encodeURIComponent(page.id)}`} className="flex min-w-0 items-center gap-3 px-4 py-4 hover:bg-[#faf7f7] sm:gap-5 sm:px-5">
                <span className="hidden rounded-lg bg-[#f6ecee] p-2.5 text-burgundy sm:block"><FileText size={18} /></span>
                <div className="min-w-0 flex-1"><div className="break-words font-medium">{page.title || 'Untitled page'}</div>
                  <div className="break-all text-sm text-ink/60">/{page.liveSlug ?? page.slug}</div></div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${page.live ? 'bg-[#eaf3ec] text-[#245c39]' : 'bg-[#f3eeec] text-[#71545b]'}`}>{page.live ? (page.pending ? 'Draft changes' : 'Published') : 'Draft'}</span>
                <ArrowRight size={16} className="hidden shrink-0 text-ink/45 sm:block" />
              </Link>
            </li>)}
          </ul>}
      </section>
      {templates.length > 0 && <section className="mt-6 rounded-xl border border-[#e9e2e1] bg-white p-5">
        <h2 className="mb-3 text-xl font-semibold">Standard pages to create</h2>
        <div className="flex flex-wrap gap-2">{templates.map(([slug, title]) =>
          <Link key={slug} className={adminButton} to={`/admin/pages/create?template=${slug}`}><Plus size={14} />{title}</Link>)}</div>
      </section>}
    </>
  );
}
