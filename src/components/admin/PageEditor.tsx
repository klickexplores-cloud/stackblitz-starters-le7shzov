import { useEffect, useMemo, useState } from 'react';
import { Link, useBeforeUnload, useBlocker, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowUp, Eye, Image, Monitor, Plus, Smartphone, Trash2, Type } from 'lucide-react';
import InfoContent, { InfoBlockView } from '../common/InfoContent';
import { useContent } from '../../context/ContentContext';
import { httpsMediaUrl } from '../../lib/media';
import { informationPages, maxBlocks, type Alignment, type InfoBlock, type PageFields } from '../../lib/infoContent';
import { commitPage, hasUnpublishedDraft, loadCommittedPageWorkspace, loadPageWorkspace, PageConflictError, type PageAction, type PageWorkspace } from '../../services/infoPages';
import { adminButton, adminInput, adminPrimary, useAdmin } from './AdminShell';
import AdminConfirm from './AdminConfirm';
import RichTextEditor from './RichTextEditor';
import './editor.css';

const empty: PageFields = { title: '', slug: '', blocks: [] };
type Confirmation = 'publish' | 'unpublish' | 'discard' | { remove: string };

function mediaLabel(item: { id: string; name?: unknown }) {
  return typeof item.name === 'string' && item.name.trim() ? item.name : item.id;
}

function blankText(): InfoBlock {
  return { id: crypto.randomUUID(), type: 'text', content: { type: 'doc', content: [{ type: 'paragraph' }] } };
}

export default function PageEditor({ create = false }: { create?: boolean }) {
  const { id } = useParams();
  const [query] = useSearchParams();
  const templateSlug = query.get('template');
  const template = informationPages.find(([slug]) => slug === templateSlug);
  return <PageEditorSession key={create ? `create-${templateSlug ?? ''}` : id} pageId={id} create={create} template={template} />;
}

function PageEditorSession({ pageId, create, template }: {
  pageId?: string; create: boolean; template?: readonly [string, string];
}) {
  const { database, setEditorLocked } = useAdmin();
  const navigate = useNavigate();
  const location = useLocation();
  const { media, reads } = useContent();
  const [generatedId] = useState(() => crypto.randomUUID());
  const id = create ? generatedId : pageId;
  const [workspace, setWorkspace] = useState<PageWorkspace>();
  const [fields, setFields] = useState<PageFields>(empty);
  const [active, setActive] = useState<string>();
  const [preview, setPreview] = useState(false);
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState(() => typeof location.state?.pageNotice === 'string' ? location.state.pageNotice : '');
  const [redirect, setRedirect] = useState<string>();

  const dirty = Boolean(workspace && JSON.stringify(fields) !== JSON.stringify(workspace.fields));
  const locked = dirty || busy;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => locked
    && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  useBeforeUnload((event) => {
    if (locked) { event.preventDefault(); event.returnValue = ''; }
  });
  useEffect(() => {
    setEditorLocked(locked);
    return () => setEditorLocked(false);
  }, [locked, setEditorLocked]);

  const library = useMemo(() => Object.values(media)
    .filter((item) => item.selectable !== false && httpsMediaUrl(item.url))
    .sort((a, b) => mediaLabel(a).localeCompare(mediaLabel(b))), [media]);

  useEffect(() => {
    if (!id) return;
    let current = true;
    void loadPageWorkspace(database, id).then((result) => {
      if (!current) return;
      if (!create && !result.draft.exists() && !result.published.exists()) {
        setFailure('This information page no longer exists.');
        return;
      }
      if (create && !result.draft.exists() && !result.published.exists()) {
        const starter = { title: template?.[1] ?? '', slug: template?.[0] ?? '', blocks: [blankText()] };
        result.fields = starter;
      }
      setFields(result.fields);
      setWorkspace(result);
      setActive(result.fields.blocks[0]?.id);
      setNeedsReload(false);
    }).catch(() => { if (current) setFailure('Couldn’t load this page. Check your connection and try again.'); });
    return () => { current = false; };
  }, [attempt, create, database, id, template]);

  useEffect(() => {
    if (redirect && !locked) void navigate(redirect, { replace: true, state: { pageNotice: notice } });
  }, [locked, navigate, notice, redirect]);

  const isLive = workspace?.published.data()?.status === 'published';
  const hasDraft = hasUnpublishedDraft(workspace?.published.data(), workspace?.draft.data());

  function reload() {
    if (dirty && !window.confirm('Reload this page and discard its unsaved changes?')) return;
    setFields(empty);
    setWorkspace(undefined);
    setFailure('');
    setNotice('');
    setAttempt((value) => value + 1);
  }

  function updateBlock(updated: InfoBlock) {
    setFields((current) => ({ ...current, blocks: current.blocks.map((block) => block.id === updated.id ? updated : block) }));
  }

  function addBlock(type: InfoBlock['type']) {
    if (fields.blocks.length >= maxBlocks) return;
    const block: InfoBlock = type === 'text' ? blankText() : { id: crypto.randomUUID(), type: 'image', mediaId: '', caption: '', align: 'center' };
    setFields((current) => ({ ...current, blocks: [...current.blocks, block] }));
    setActive(block.id);
  }

  function move(index: number, direction: number) {
    setFields((current) => {
      const blocks = [...current.blocks];
      const destination = index + direction;
      if (destination < 0 || destination >= blocks.length) return current;
      [blocks[index], blocks[destination]] = [blocks[destination], blocks[index]];
      return { ...current, blocks };
    });
  }

  async function perform(action: PageAction) {
    if (!workspace || busy || needsReload) return;
    setConfirmation(undefined);
    setFailure('');
    setNotice('');
    setBusy(true);
    try {
      const committed = await commitPage(database, workspace, action, fields);
      const message = action === 'publish' ? 'Page published. The storefront updates automatically.'
        : action === 'unpublish' ? 'Page unpublished. Its content remains available in the editor.'
        : 'Draft saved.';
      setNotice(message);
      try {
        const updated = await loadCommittedPageWorkspace(database, workspace.id, committed);
        setWorkspace(updated);
        if (action !== 'unpublish') setFields(updated.fields);
        if (create) setRedirect(`/admin/pages/edit/${encodeURIComponent(workspace.id)}`);
      } catch (error) {
        setNeedsReload(true);
        setFailure(error instanceof PageConflictError ? error.message
          : 'The change was saved, but the updated page couldn’t be loaded. Reload before making another change.');
      }
    } catch (error) {
      if (error instanceof PageConflictError) setNeedsReload(true);
      setFailure(error instanceof Error ? error.message : 'Couldn’t save the page. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!workspace) return (
    <div><Link className={adminButton} to="/admin/pages"><ArrowLeft size={16} /> Pages</Link>
      {failure ? <div className="mt-5"><p role="alert">{failure}</p><button type="button" onClick={reload} className={`${adminButton} mt-3`}>Try again</button></div>
        : <p role="status" className="mt-5 text-sm text-ink/60">Loading editor…</p>}
    </div>
  );

  const removeId = typeof confirmation === 'object' ? confirmation.remove : undefined;
  return (
    <>
      <Link to="/admin/pages" className="inline-flex items-center gap-2 text-sm font-medium text-burgundy"><ArrowLeft size={16} /> All pages</Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-4xl font-semibold sm:text-5xl">{fields.title || 'New page'}</h1>
          <p className="mt-2 text-sm text-ink/65">{isLive ? (hasDraft ? 'Published · Draft changes saved' : 'Published') : 'Draft'}{dirty && ' · Unsaved changes'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isLive && <button type="button" className={adminButton} disabled={busy || needsReload} onClick={() => setConfirmation('unpublish')}>Unpublish</button>}
          <button type="button" className={adminButton} disabled={busy || needsReload} onClick={() => void perform('save')}>{busy ? 'Saving…' : 'Save draft'}</button>
          <button type="button" className={adminPrimary} disabled={busy || needsReload}
            onClick={() => setConfirmation('publish')}>Publish</button>
        </div>
      </div>

      {(notice || failure) && <div className="mt-4 space-y-2">
        {notice && <p role="status" className="rounded-lg border border-[#cce2d2] bg-[#eef7f0] p-3 text-sm text-[#245c39]">{notice}</p>}
        {failure && <div className="rounded-lg border border-burgundy/20 bg-white p-3 text-sm text-burgundy"><p role="alert">{failure}</p>
          {needsReload && <button type="button" onClick={reload} className={`${adminButton} mt-2`}>Reload page</button>}</div>}
      </div>}

      <div className="my-5 flex flex-wrap gap-2 border-b border-[#e9e2e1] pb-3" role="group" aria-label="Editor view">
        <button type="button" className={preview ? adminButton : adminPrimary} aria-pressed={!preview} onClick={() => setPreview(false)}><Type size={16} /> Edit content</button>
        <button type="button" className={preview ? adminPrimary : adminButton} aria-pressed={preview} onClick={() => setPreview(true)}><Eye size={16} /> Preview</button>
      </div>

      {preview ? (
        <section className="min-w-0 rounded-xl border border-[#e9e2e1] bg-[#f0ebeb] p-3 sm:p-5" aria-label="Page preview">
          <div className="mb-4 flex flex-wrap justify-center gap-2" role="group" aria-label="Preview device">
            <button type="button" className={device === 'desktop' ? adminPrimary : adminButton} aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')}><Monitor size={16} /> Desktop</button>
            <button type="button" className={device === 'mobile' ? adminPrimary : adminButton} aria-pressed={device === 'mobile'} onClick={() => setDevice('mobile')}><Smartphone size={16} /> Mobile</button>
          </div>
          <div className={`mx-auto w-full overflow-hidden border border-[#e9e2e1] bg-white shadow-sm ${device === 'mobile' ? 'max-w-[390px] rounded-[1.75rem]' : 'max-w-[1050px] rounded-xl'}`}>
            <div className="flex items-center justify-center gap-4 border-b border-ink/10 px-4 py-3 text-sm">
              <img src="/logo-color.png" alt="Klick" className="h-8 w-auto" /><span className="break-all text-ink/65">/{fields.slug}</span>
            </div>
            <article className={`mx-auto max-w-3xl px-5 ${device === 'mobile' ? 'cms-mobile-preview py-10' : 'py-16 sm:px-8'}`}
              onClickCapture={(event) => { if ((event.target as Element).closest('a')) event.preventDefault(); }}>
              <InfoContent title={fields.title.trim() || 'Untitled page'} blocks={fields.blocks} />
            </article>
          </div>
        </section>
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_290px]">
          <section aria-label="Content blocks" className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-2xl font-semibold">Content blocks</h2>
              <div className="flex gap-2">
                <button type="button" className={adminButton} disabled={busy || fields.blocks.length >= maxBlocks} onClick={() => addBlock('text')}><Plus size={15} /> Text</button>
                <button type="button" className={adminButton} disabled={busy || fields.blocks.length >= maxBlocks} onClick={() => addBlock('image')}><Plus size={15} /> Image</button>
              </div></div>
            {!fields.blocks.length && <p className="rounded-xl border border-dashed border-ink/20 bg-white p-5 text-sm text-ink/65">Add a text or image block to start composing your page.</p>}
            <fieldset disabled={busy} className="min-w-0 space-y-4">
              <legend className="sr-only">Page content</legend>
              {fields.blocks.map((block, index) => <section key={block.id} aria-label={`Block ${index + 1}`}
                  className={`min-w-0 overflow-hidden rounded-xl border bg-white ${active === block.id ? 'border-burgundy/40' : 'border-[#e9e2e1]'}`}>
                <header className="flex flex-wrap items-center justify-between gap-1 border-b border-ink/10 px-3 py-2">
                  <button type="button" className="inline-flex items-center gap-2 rounded p-1.5 text-sm font-semibold text-burgundy" aria-expanded={active === block.id} onClick={() => setActive((current) => current === block.id ? undefined : block.id)}>
                    {block.type === 'text' ? <Type size={16} /> : <Image size={16} />} {block.type === 'text' ? 'Text' : 'Image'} block
                  </button>
                  <div className="flex gap-1">
                    <button type="button" aria-label={`Move block ${index + 1} up`} className="rounded p-2 hover:bg-soft disabled:opacity-30" disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
                    <button type="button" aria-label={`Move block ${index + 1} down`} className="rounded p-2 hover:bg-soft disabled:opacity-30" disabled={index === fields.blocks.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
                    <button type="button" aria-label={`Remove block ${index + 1}`} className="rounded p-2 text-burgundy hover:bg-soft" onClick={() => setConfirmation({ remove: block.id })}><Trash2 size={16} /></button>
                  </div>
                </header>
                {active !== block.id
                  ? <div className="max-h-40 overflow-hidden p-4 text-sm leading-relaxed" onClickCapture={(event) => { if ((event.target as Element).closest('a')) event.preventDefault(); }}>
                      <InfoBlockView block={block} />
                    </div>
                  : block.type === 'text'
                    ? <RichTextEditor key={`${block.id}-${workspace.draft.data()?.revision ?? 'legacy'}`} disabled={busy} label={`Rich text for block ${index + 1}`} content={block.content}
                        onChange={(content) => updateBlock({ ...block, content })} />
                    : <div className="space-y-4 p-4">
                        <label className="block text-sm font-medium">Published media
                          <select className={adminInput} value={block.mediaId} onChange={(event) => updateBlock({ ...block, mediaId: event.target.value })}>
                            <option value="">Choose an image</option>
                            {block.mediaId && !library.some((item) => item.id === block.mediaId) && <option value={block.mediaId}>Image unavailable</option>}
                            {library.map((item) => <option key={item.id} value={item.id}>{mediaLabel(item)}</option>)}
                          </select>
                        </label>
                        {reads.media !== 'success' && <p role="status" className="text-sm text-ink/65">Published media is unavailable.</p>}
                        {reads.media === 'success' && library.length === 0 && <p className="text-sm text-ink/65">Add published media records in staging to place images.</p>}
                        <label className="block text-sm font-medium">Caption
                          <input className={adminInput} maxLength={500} value={block.caption} onChange={(event) => updateBlock({ ...block, caption: event.target.value })} />
                        </label>
                        <label className="block text-sm font-medium">Image alignment
                          <select className={adminInput} value={block.align} onChange={(event) => updateBlock({ ...block, align: event.target.value as Alignment })}>
                            <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                          </select>
                        </label>
                        {block.mediaId && <InfoBlockView block={block} />}
                      </div>}
              </section>)}
            </fieldset>
          </section>
          <aside className="rounded-xl border border-[#e9e2e1] bg-white p-4">
            <h2 className="text-2xl font-semibold">Page settings</h2>
            <label className="mt-4 block text-sm font-medium">Page title
              <input className={adminInput} value={fields.title} maxLength={150} disabled={busy} onChange={(event) => setFields({ ...fields, title: event.target.value })} />
            </label>
            <label className="mt-4 block text-sm font-medium">URL slug
              <input className={adminInput} value={fields.slug} maxLength={80} disabled={busy} onChange={(event) => setFields({ ...fields, slug: event.target.value.toLowerCase() })} />
            </label>
            <p className="mt-2 break-all text-sm text-ink/60">/{fields.slug}</p>
            <div className="mt-5 flex flex-wrap gap-2 border-t border-[#e9e2e1] pt-4">
              {dirty && <button type="button" className={adminButton} disabled={busy} onClick={() => setConfirmation('discard')}>Discard unsaved edits</button>}
              {!create && <button type="button" className={adminButton} disabled={busy} onClick={reload}>Reload page</button>}
            </div>
          </aside>
        </div>
      )}

      {blocker.state === 'blocked' ? <AdminConfirm title="Leave the editor?" body="Unsaved changes will be lost."
        action="Leave editor" disabled={busy} confirm={() => blocker.proceed()} cancel={() => blocker.reset()} />
        : confirmation === 'publish' ? <AdminConfirm title="Publish this page?" body="The title, URL and content in the editor will be visible on the storefront."
          action="Publish page" confirm={() => void perform('publish')} cancel={() => setConfirmation(undefined)} />
        : confirmation === 'unpublish' ? <AdminConfirm title="Unpublish this page?" body="The page and its Help link, if applicable, will be hidden from customers. Your content remains in the editor."
          action="Unpublish page" confirm={() => void perform('unpublish')} cancel={() => setConfirmation(undefined)} />
        : confirmation === 'discard' ? <AdminConfirm title="Discard unsaved edits?" body="The editor will return to the last saved version."
          action="Discard edits" confirm={() => { setFields(workspace.fields); setActive(undefined); setConfirmation(undefined); }} cancel={() => setConfirmation(undefined)} />
        : removeId ? <AdminConfirm title="Remove this block?" body="The block will be removed from the editor. Save or publish to keep the change."
          action="Remove block" confirm={() => {
            setFields((current) => ({ ...current, blocks: current.blocks.filter((block) => block.id !== removeId) }));
            setConfirmation(undefined);
          }} cancel={() => setConfirmation(undefined)} />
        : null}
    </>
  );
}
