import { useEffect, useRef, useState } from 'react';
import { useBeforeUnload, useBlocker } from 'react-router-dom';
import { GripVertical } from 'lucide-react';
import { useContent } from '../../context/ContentContext';
import { homepageLimit, homepageTypes } from '../../lib/homepageContent';
import { commitHomepage, HomepageConflict, loadHomepage, type HomepageWorkspace } from '../../services/homepage';
import type { HomepageSection, SectionType } from '../../types';
import AdminConfirm from './AdminConfirm';
import { adminButton, adminInput, adminPrimary, useAdmin } from './AdminShell';
import HomepagePreview from './HomepagePreview';
import HomepageSectionFields, { moveItem } from './HomepageSectionFields';

function newSection(type: SectionType, order: number): HomepageSection {
  const config: HomepageSection['config'] = type === 'hero_split' ? { panels: [{ mediaId: '', caption: '' }] }
    : type === 'editorial_tiles' ? { tiles: [{ mediaId: '', caption: '' }] }
      : type === 'brand_intro' ? { ctaLabel: 'Our story', ctaHref: '/about' } : {};
  return { id: crypto.randomUUID(), type, order, visible: true, status: 'published', config };
}

export default function HomepageBuilder() {
  const { database, setEditorLocked } = useAdmin();
  const { reads } = useContent();
  const [workspace, setWorkspace] = useState<HomepageWorkspace>();
  const [sections, setSections] = useState<HomepageSection[]>([]);
  const [active, setActive] = useState('');
  const [type, setType] = useState<SectionType>('hero_split');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [view, setView] = useState<'edit' | 'desktop' | 'mobile'>('edit');
  const [confirm, setConfirm] = useState<'publish' | 'discard' | 'published' | { remove: string }>();
  const [attempt, setAttempt] = useState(0);
  const dragId = useRef('');
  const fromPublished = useRef(false);
  const dirty = !!workspace && JSON.stringify(workspace.sections) !== JSON.stringify(sections);
  const locked = dirty || busy;
  const blocked = useBlocker(({ currentLocation, nextLocation }) => locked && currentLocation.pathname !== nextLocation.pathname);
  useBeforeUnload((event) => { if (locked) { event.preventDefault(); event.returnValue = ''; } });

  useEffect(() => {
    setEditorLocked(locked);
    return () => setEditorLocked(false);
  }, [locked, setEditorLocked]);

  useEffect(() => {
    let current = true;
    void loadHomepage(database, fromPublished.current).then((result) => {
      if (!current) return;
      setWorkspace(result);
      setSections(result.sections);
      setActive(result.sections[0]?.id ?? '');
      setConflict(result.stale);
      if (result.stale) setError('This saved draft is based on an older homepage. Start from the current published version before saving.');
    }, () => { if (current) setError('Unable to load the homepage. Check your connection and try again.'); });
    return () => { current = false; };
  }, [database, attempt]);

  function reload(published: boolean) {
    setConfirm(undefined);
    setWorkspace(undefined);
    setError('');
    setNotice('');
    fromPublished.current = published;
    setAttempt((value) => value + 1);
  }

  function update(id: string, fields: Partial<HomepageSection>) {
    setSections((current) => current.map((section) => section.id === id ? { ...section, ...fields } : section));
  }

  function move(id: string, to: number) {
    const from = sections.findIndex((section) => section.id === id);
    if (from === -1 || from === to || to < 0 || to >= sections.length) return;
    setSections(moveItem(sections, from, to));
    setNotice(`Moved ${homepageTypes[sections[from].type]} to position ${to + 1}.`);
  }

  function add(copy?: HomepageSection) {
    if (sections.length >= homepageLimit) return;
    const section = copy ? { ...structuredClone(copy), id: crypto.randomUUID() } : newSection(type, sections.length);
    setSections((current) => [...current, section]);
    setActive(section.id);
  }

  async function save(publish: boolean) {
    if (!workspace || busy || conflict) return;
    setConfirm(undefined);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const revision = await commitHomepage(database, workspace, sections, publish);
      try {
        const result = await loadHomepage(database, false, revision);
        setWorkspace(result);
        setSections(result.sections);
        setConflict(result.stale);
        if (result.stale) setError('The homepage changed after saving. Load the current published version before editing.');
        setNotice(publish ? 'Homepage published.' : 'Draft saved. The live homepage is unchanged.');
      } catch (failure) {
        setConflict(true);
        setError(failure instanceof HomepageConflict ? failure.message : 'The save may have completed. Reload to confirm before editing.');
      }
    } catch (failure) {
      if (failure instanceof HomepageConflict) setConflict(true);
      setError(failure instanceof Error ? failure.message : 'Unable to save the homepage.');
    } finally { setBusy(false); }
  }

  const selected = sections.find(({ id }) => id === active);
  return <div className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-4xl font-semibold sm:text-5xl">Homepage Builder</h1>
        {dirty && <p className="mt-2 text-sm text-ink/65">Unsaved changes</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={adminButton} disabled={!workspace || busy || conflict} onClick={() => void save(false)}>Save draft</button>
        <button type="button" className={adminPrimary} disabled={!workspace || busy || conflict} onClick={() => setConfirm('publish')}>Publish homepage</button>
      </div>
    </header>
    {notice && <p role="status" className="rounded border border-green-200 bg-green-50 p-3 text-sm">{notice}</p>}
    {error && <div className="rounded border border-burgundy/20 bg-white p-3 text-sm text-burgundy"><p role="alert">{error}</p>
      {!workspace && <button type="button" className={`${adminButton} mt-2`} onClick={() => reload(false)}>Try again</button>}
    </div>}
    {!workspace && !error && <p role="status">Loading homepage…</p>}
    {workspace && <>
      {!!workspace.unsupported.length && <p role="status" className="rounded border border-burgundy/20 bg-white p-3 text-sm">
        These legacy sections need review before publishing. Their records remain intact. {workspace.unsupported.join(', ')}
      </p>}
      <div className="flex flex-wrap gap-2 border-b border-ink/10 pb-3" role="group" aria-label="Homepage editor view">
        {([['edit', 'Edit sections'], ['desktop', 'Desktop preview'], ['mobile', 'Mobile preview']] as const).map(([mode, label]) =>
          <button key={mode} type="button" className={view === mode ? adminPrimary : adminButton} aria-pressed={view === mode} onClick={() => setView(mode)}>{label}</button>)}
        <button type="button" className={adminButton} disabled={busy} onClick={() => setConfirm('discard')}>Reload saved draft</button>
        <button type="button" className={adminButton} disabled={busy} onClick={() => setConfirm('published')}>Start from published version</button>
      </div>
      {view === 'edit' ? <fieldset disabled={busy} className="grid min-w-0 items-start gap-5 xl:grid-cols-[350px_minmax(0,1fr)]">
        <legend className="sr-only">Homepage sections</legend>
        <section className="min-w-0 space-y-3 rounded-xl border border-ink/10 bg-white p-4">
          <h2 className="text-2xl font-semibold">Sections</h2>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 text-sm">Section type
              <select className={adminInput} value={type} onChange={(event) => setType(event.target.value as SectionType)}>
                {Object.entries(homepageTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button type="button" className={adminButton} disabled={sections.length >= homepageLimit} onClick={() => add()}>Add section</button>
          </div>
          <p className="text-xs text-ink/65">{sections.length} of {homepageLimit} sections</p>
          <ol className="space-y-2">
            {sections.map((section, index) => {
              const name = homepageTypes[section.type];
              const label = section.config.heading || section.config.title || name;
              return <li key={section.id} className={`space-y-2 rounded-lg border p-2 ${active === section.id ? 'border-burgundy' : 'border-ink/10'}`}
                onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
                  event.preventDefault();
                  if (dragId.current) move(dragId.current, index);
                  dragId.current = '';
                }}>
                <div className="flex items-center gap-2">
                  <span draggable title="Drag to reorder" aria-hidden="true" className="cursor-grab p-1 text-ink/60"
                    onDragStart={(event) => { dragId.current = section.id; event.dataTransfer.setData('text/plain', section.id); event.dataTransfer.effectAllowed = 'move'; }}
                    onDragEnd={() => { dragId.current = ''; }}><GripVertical size={16} /></span>
                  <button type="button" className="min-w-0 flex-1 break-words text-left text-sm font-medium text-burgundy" aria-pressed={active === section.id}
                    onClick={() => setActive(section.id)}>{label}</button>
                </div>
                <p className="pl-2 text-xs text-ink/65">{name} · {section.status === 'draft' ? 'Unpublished' : section.visible ? 'Visible on publish' : 'Hidden on publish'}</p>
                <div className="flex flex-wrap gap-1">
                  <button type="button" className={adminButton} disabled={!index} aria-label={`Move section ${index + 1} up`} onClick={() => move(section.id, index - 1)}>↑</button>
                  <button type="button" className={adminButton} disabled={index === sections.length - 1} aria-label={`Move section ${index + 1} down`} onClick={() => move(section.id, index + 1)}>↓</button>
                  <button type="button" className={adminButton} disabled={sections.length >= homepageLimit} onClick={() => add(section)}>Duplicate</button>
                  <button type="button" className={adminButton} onClick={() => setConfirm({ remove: section.id })}>Remove</button>
                </div>
              </li>;
            })}
          </ol>
        </section>
        <section className="min-w-0 space-y-4 rounded-xl border border-ink/10 bg-white p-4">
          {selected ? <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-3">
              <h2 className="text-2xl font-semibold">{homepageTypes[selected.type]}</h2>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={adminButton} onClick={() => update(selected.id, { visible: !selected.visible })}>{selected.visible ? 'Hide section' : 'Show section'}</button>
                <button type="button" className={adminButton} onClick={() => update(selected.id, { status: selected.status === 'draft' ? 'published' : 'draft' })}>
                  {selected.status === 'draft' ? 'Include on publish' : 'Unpublish section'}
                </button>
              </div>
            </div>
            {(reads.media !== 'success' || reads.products !== 'success' || reads.categories !== 'success') && <p role="status" className="text-sm text-ink/65">Published media or catalogue selections may be temporarily unavailable.</p>}
            <HomepageSectionFields key={selected.id} section={selected} change={(config) => update(selected.id, { config })} />
          </> : <p className="text-sm text-ink/65">Add a section or select one to edit it.</p>}
        </section>
      </fieldset> : <HomepagePreview sections={sections} mobile={view === 'mobile'} />}
    </>}
    {blocked.state === 'blocked' ? <AdminConfirm title="Leave the homepage editor?" body="Unsaved edits may be lost." action="Leave editor" disabled={busy}
      confirm={() => blocked.proceed()} cancel={() => blocked.reset()} />
      : confirm === 'publish' ? <AdminConfirm title="Publish the homepage?" body="Visitors will see this section order and content. Removed or unpublished sections will be withdrawn from the storefront."
        action="Confirm publish" confirm={() => void save(true)} cancel={() => setConfirm(undefined)} />
      : confirm === 'discard' || confirm === 'published' ? <AdminConfirm title={confirm === 'published' ? 'Start from the published homepage?' : 'Reload the saved draft?'}
        body={confirm === 'published' ? 'This replaces the edits in this editor with the current storefront sections. The saved draft changes only when you save.' : 'Unsaved edits in this editor will be discarded.'}
        action={confirm === 'published' ? 'Load published version' : 'Discard unsaved changes'} confirm={() => reload(confirm === 'published')} cancel={() => setConfirm(undefined)} />
      : confirm && <AdminConfirm title="Remove this section?" body="The section will be removed from this draft. It will be withdrawn from the storefront when you publish."
        action="Remove section" confirm={() => {
          const remaining = sections.filter(({ id }) => id !== confirm.remove);
          setSections(remaining);
          if (active === confirm.remove) setActive(remaining[0]?.id ?? '');
          setConfirm(undefined);
        }} cancel={() => setConfirm(undefined)} />}
  </div>;
}
