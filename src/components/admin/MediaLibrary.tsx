import { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { useContent } from '../../context/ContentContext';
import { normalizeLegacyRecord } from '../../lib/mediaRecords';
import {
  changeManagedMedia, downloadMediaInventory, defaultFrames, imageRatios, imageTypes, listManagedMedia, mediaServiceConfigured,
  previewManagedMedia, uploadManagedMedia, MediaRequestError, type CropRatio, type LibraryItem, type MediaDetails,
} from '../../services/mediaLibrary';
import AdminConfirm from './AdminConfirm';
import { adminButton, adminInput, adminPrimary } from './AdminShell';
import CollectionImageEditor from './CollectionImageEditor';

const blank: MediaDetails = { name: '', alt: '', folder: '', crop: defaultFrames };
const labels = { draft: 'Draft', published: 'Published', replacement: 'Replacement draft', 'deletion-requested': 'Deletion requested', legacy: 'Existing', 'needs-review': 'Needs review' };
const frameRatios = { original: undefined, square: '1 / 1', portrait: '4 / 5', landscape: '3 / 2' };
type Filter = keyof typeof labels | 'all';
type Action = 'publish' | 'rollback' | 'delete-request' | 'cancel-deletion';
const confirmText: Record<Action, { title: string; body: string; action: string }> = {
  publish: { title: 'Publish this image?', body: 'The published image is public. A verified replacement updates every reference that uses this media ID.', action: 'Publish image' },
  rollback: { title: 'Restore the previous image?', body: 'Every existing reference will display the previous verified version.', action: 'Restore image' },
  'delete-request': { title: 'Request deletion review?', body: 'The media service checks for public, draft, and archived references. Approved requests remove the image from new selections and keep the file intact.', action: 'Request deletion' },
  'cancel-deletion': { title: 'Cancel deletion review?', body: 'The image will become selectable again if it was published.', action: 'Cancel request' },
};

function PrivateImage({ id, alt, onError }: { id: string; alt: string; onError?: () => void }) {
  const [source, setSource] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let url = '';
    previewManagedMedia(id).then((blob) => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setSource(url);
    }).catch(() => { if (active) { setFailed(true); onError?.(); } });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [id, onError]);
  return source ? <img src={source} alt={alt} className="h-full w-full object-cover" />
    : <p className="p-3 text-xs text-ink/60">{failed ? 'Preview unavailable' : 'Loading private preview…'}</p>;
}

export default function MediaLibrary() {
  const { media } = useContent();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [cursor, setCursor] = useState('');
  const [uploads, setUploads] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [folder, setFolder] = useState('');
  const [selected, setSelected] = useState<string>();
  const [value, setValue] = useState<MediaDetails>(blank);
  const [file, setFile] = useState<File>();
  const [fileUrl, setFileUrl] = useState('');
  const [privateUrl, setPrivateUrl] = useState('');
  const [viewport, setViewport] = useState<'mobile' | 'desktop'>('desktop');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(mediaServiceConfigured);
  const [progress, setProgress] = useState<number | null>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Action>();
  const [opened, setOpened] = useState<LibraryItem>();
  const [serverConflict, setServerConflict] = useState(false);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const legacy = Object.entries(media).map(([id, asset]) => normalizeLegacyRecord(id, asset));
  const item = items.find((entry) => entry.id === selected);
  const visible = [
    ...items,
    ...legacy.filter(({ id }) => !items.some((entry) => entry.id === id)),
  ];
  const folders = Array.from(new Set(visible.map((entry) => entry.folder).filter(Boolean))).sort();
  const displayed = visible.filter((entry) => (filter === 'all' || entry.status === filter) && (!folder || entry.folder === folder)
    && `${entry.name} ${entry.alt} ${entry.folder}`.toLowerCase().includes(search.trim().toLowerCase()));
  const frame = value.crop[viewport];
  const selectedMedia = legacy.find(({ id }) => id === selected);
  const source = fileUrl || (opened?.pending ? privateUrl : selectedMedia?.url);
  const conflict = serverConflict || (!!opened && item?.revision !== opened.revision) || (!!selected && !opened && !!item);
  const approval = !!item?.approval;

  async function refresh(after = '') {
    if (!mediaServiceConfigured) return;
    setLoading(true);
    setError('');
    try {
      const page = await listManagedMedia(after);
      setItems((previous) => after ? [...new Map([...previous, ...page.items].map((entry) => [entry.id, entry])).values()] : page.items);
      setCursor(page.cursor);
      setUploads(page.privateUploads);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not load the media library.');
      setUploads(false);
    } finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    if (!file) { setFileUrl(''); return; }
    const url = URL.createObjectURL(file);
    setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    setPrivateUrl('');
    if (!opened?.pending || !uploads || conflict) return;
    let active = true;
    let url = '';
    previewManagedMedia(opened.id).then((blob) => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setPrivateUrl(url);
    }).catch((failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [opened, uploads, conflict]);

  function choose(id?: string) {
    setSelected(id);
    setFile(undefined);
    setMessage('');
    setError('');
    const record = items.find((entry) => entry.id === id);
    const existing = legacy.find((entry) => entry.id === id);
    setOpened(record);
    setServerConflict(false);
    setValue(record ?? existing ?? blank);
  }

  function apply(next: LibraryItem) {
    setItems((previous) => [next, ...previous.filter(({ id }) => id !== next.id)]);
    setSelected(next.id);
    setOpened(next);
    setServerConflict(false);
    setAdding(false);
    setValue(next);
  }

  async function upload() {
    if (!file || busy || !uploads || conflict || approval) return;
    setBusy(true);
    setError('');
    setMessage('');
    setProgress(0);
    try {
      const next = await uploadManagedMedia(file, value, setProgress, selected ? { id: selected, revision: opened?.revision ?? 0 } : undefined);
      apply(next);
      setFile(undefined);
      setMessage(next.status === 'replacement' ? 'Replacement saved privately. The current image remains published.' : 'Verified image saved as a private draft.');
    } catch (failure) {
      if (failure instanceof MediaRequestError && failure.status === 409) setServerConflict(true);
      setError(failure instanceof Error ? failure.message : 'The upload did not finish.');
    } finally { setProgress(undefined); setBusy(false); }
  }

  async function change(action: 'edit' | Action) {
    if (!opened || busy || conflict || (approval && action !== 'publish')) return;
    setConfirm(undefined);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      apply(await changeManagedMedia(action, opened, action === 'edit' ? value : undefined));
      setMessage({
        edit: 'Media details saved. Publish to update the storefront.',
        publish: 'Image published.',
        rollback: 'Previous image restored.',
        'delete-request': 'Deletion review queued. The file is intact.',
        'cancel-deletion': 'Deletion review cancelled.',
      }[action]);
    } catch (failure) {
      if (failure instanceof MediaRequestError && failure.status === 409) setServerConflict(true);
      if (action === 'publish') await refresh();
      setError(failure instanceof Error ? failure.message : 'The media change did not finish.');
    } finally { setBusy(false); }
  }

  const detailChanged = !!opened && (value.name !== opened.name || value.alt !== opened.alt || value.folder !== opened.folder
    || JSON.stringify(value.crop) !== JSON.stringify(opened.crop));
  const confirmDiscard = () => !file && !detailChanged || window.confirm('Discard your unsaved image changes?');
  const detailsDisabled = busy || conflict || approval || opened?.status === 'deletion-requested' || opened?.status === 'needs-review';
  return <div className="min-w-0 space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-4xl font-semibold">Media Library</h1>
      <div className="flex gap-2">
        {mediaServiceConfigured && <>
          <button className={adminButton} disabled={loading || busy} onClick={() => void refresh()}>Refresh library</button>
          <button className={adminButton} disabled={loading || busy} onClick={() => {
            setBusy(true);
            setError('');
            downloadMediaInventory().catch((failure: Error) => setError(failure.message)).finally(() => setBusy(false));
          }}>Export migration dry run</button>
        </>}
        <button ref={addButton} className={adminPrimary} disabled={!uploads || busy} onClick={() => {
          if (!confirmDiscard()) return;
          choose();
          setAdding(true);
          editorHeading.current?.focus();
        }}>
          <ImagePlus size={16} aria-hidden /> Add image
        </button>
      </div>
    </header>
    {!uploads && <p role="status" className="rounded-lg border border-ink/10 bg-white p-3 text-sm">
      Draft uploads are locked until private Cloudinary delivery is verified in staging. Existing published images remain available.
    </p>}
    {error && <p role="alert" className="rounded-lg border border-burgundy/30 bg-white p-3 text-sm text-burgundy">{error}</p>}
    {message && <p role="status" className="rounded-lg border border-ink/10 bg-white p-3 text-sm">{message}</p>}
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
      <section aria-label="Image gallery" className="min-w-0 space-y-4">
        <div className="grid gap-2 rounded-xl bg-white p-3 sm:grid-cols-3">
          <label className="text-sm">Search images<input className={adminInput} type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label className="text-sm">Status<select className={adminInput} value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
            <option value="all">All statuses</option>{Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <label className="text-sm">Folder<select className={adminInput} value={folder} onChange={(event) => setFolder(event.target.value)}>
            <option value="">All folders</option>{folders.map((name) => <option key={name}>{name}</option>)}
          </select></label>
        </div>
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {displayed.map((entry) => {
            const image = legacy.find(({ id }) => id === entry.id)?.thumbnail;
            return <li key={entry.id} className="min-w-0">
              <button type="button" onClick={() => { if (confirmDiscard()) { setAdding(false); choose(entry.id); } }} disabled={busy}
                aria-pressed={selected === entry.id} className="block w-full overflow-hidden rounded-lg border border-ink/15 bg-white text-left aria-pressed:border-burgundy">
                <div className="aspect-[4/3] overflow-hidden bg-cream/50">
                  {image ? <img src={image} alt="" loading="lazy" className="h-full w-full object-cover" />
                    : entry.pending && uploads && <PrivateImage key={entry.id} id={entry.id} alt="" />}
                </div>
                <span className="block break-words p-3 text-sm">
                  <span className="block font-semibold">{entry.name}</span>
                  <span className="text-xs text-ink/65">{labels[entry.status]}{entry.folder && ' · ' + entry.folder}</span>
                  {entry.needsReview && <span className="block text-xs text-burgundy">Metadata needs review</span>}
                </span>
              </button>
            </li>;
          })}
        </ul>
        {loading && <p role="status" className="text-sm">Loading images…</p>}
        {!displayed.length && !loading && <p className="text-sm text-ink/65">No matching images.</p>}
        {cursor && <button className={adminButton} disabled={loading} onClick={() => void refresh(cursor)}>Load more images</button>}
      </section>
      <section aria-labelledby="image-editor-title" className="min-w-0 space-y-4 rounded-xl border border-ink/10 bg-white p-4 sm:p-6">
        <h2 ref={editorHeading} id="image-editor-title" tabIndex={-1} className="text-2xl font-semibold">
          {selected ? 'Image details' : 'New image'}
        </h2>
        {adding && <button type="button" className={adminButton} disabled={busy} onClick={() => {
          if (!confirmDiscard()) return;
          choose();
          setAdding(false);
          addButton.current?.focus();
        }}>Close upload editor</button>}
        {conflict && <div role="alert" className="space-y-2 text-sm text-burgundy">
          <p>This image changed while you were editing. Your unsaved fields are still here. Refresh the library if needed, then load the latest version before making changes.</p>
          {item && item.revision !== opened?.revision && <button type="button" className={adminButton} disabled={busy || loading} onClick={() => {
            if (window.confirm('Load the latest image and discard your unsaved changes?')) choose(selected);
          }}>Load latest version</button>}
        </div>}
        {approval && <p role="status" className="text-sm">Publication was approved. Resume it to finish updating the storefront.</p>}
        {(opened?.needsReview || !opened && selectedMedia?.needsReview) && <p role="status" className="text-sm">
          This record contains missing or invalid metadata. Review the available fields before publishing.
        </p>}
        {source && <div className="w-full overflow-hidden rounded-lg bg-cream/50"
          style={{ aspectRatio: frameRatios[frame.ratio] }}>
          <img src={source} alt={value.alt} className="max-h-[440px] w-full object-cover" style={{
            height: frame.ratio === 'original' ? 'auto' : '100%', objectPosition: frame.x + '% ' + frame.y + '%',
          }} />
        </div>}
        {item && <p className="text-sm text-ink/65">{(item.pending ?? item.active)?.width} × {(item.pending ?? item.active)?.height} px
          {' · '}{(item.pending ?? item.active)?.format?.toUpperCase()} · {Math.round(((item.pending ?? item.active)?.bytes ?? 0) / 1000)} KB</p>}
        {!item && selectedMedia?.width && <p className="text-sm text-ink/65">{selectedMedia.width} × {selectedMedia.height} px</p>}
        <fieldset disabled={detailsDisabled || !uploads && !item} className="space-y-3">
          <legend className="sr-only">File details</legend>
          {uploads && <label className="block text-sm">{selected ? 'Replacement image' : 'Image file'}
            <input type="file" className={adminInput} accept={imageTypes.join(',')} key={selected ?? 'new'}
              onChange={(event) => {
                const next = event.target.files?.[0];
                if (next && (!imageTypes.includes(next.type) || next.size > 5_000_000)) {
                  setError('Choose a JPEG, PNG, or WebP image up to 5 MB.');
                  event.target.value = '';
                  setFile(undefined);
                  return;
                }
                setError('');
                setFile(next);
                if (next && !value.name) setValue({ ...value, name: next.name.slice(0, 100) });
              }} />
          </label>}
          {(['name', 'alt', 'folder'] as const).map((field) => <label key={field} className="block text-sm">
            {{ name: 'Image name', alt: 'Alt text', folder: 'Folder name' }[field]}
            <input className={adminInput} maxLength={{ name: 100, alt: 180, folder: 60 }[field]} value={value[field]}
              onChange={(event) => setValue({ ...value, [field]: event.target.value })} />
          </label>)}
          <div className="flex flex-wrap gap-2" aria-label="Crop preview">
            {(['desktop', 'mobile'] as const).map((view) => <button type="button" key={view} className={adminButton}
              aria-pressed={viewport === view} onClick={() => setViewport(view)}>{view === 'desktop' ? 'Desktop crop' : 'Mobile crop'}</button>)}
          </div>
          <label className="block text-sm">Aspect ratio<select className={adminInput} value={frame.ratio} onChange={(event) => setValue({
            ...value, crop: { ...value.crop, [viewport]: { ...frame, ratio: event.target.value as CropRatio } },
          })}>{Object.entries(imageRatios).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
          {(['x', 'y'] as const).map((axis) => <label key={axis} className="block text-sm">{axis === 'x' ? 'Horizontal focal point' : 'Vertical focal point'} · {frame[axis]}%
            <input className="block w-full accent-burgundy" type="range" min="0" max="100" value={frame[axis]} onChange={(event) => setValue({
              ...value, crop: { ...value.crop, [viewport]: { ...frame, [axis]: Number(event.target.value) } },
            })} />
          </label>)}
        </fieldset>
        {progress !== undefined && <div role="status" className="text-sm">
          {progress === null ? 'Verifying image…' : 'Uploading image…'}
          <progress className="mt-2 block w-full" max={1} value={progress ?? undefined} aria-label="Upload progress" />
        </div>}
        <div className="flex flex-wrap gap-2">
          {file && <button className={adminPrimary} type="button" disabled={detailsDisabled || !uploads} onClick={() => void upload()}>Upload {selected ? 'replacement' : 'draft'}</button>}
          {item && item.status !== 'deletion-requested' && <>
            <button className={adminButton} disabled={detailsDisabled || (!detailChanged && !opened?.needsReview)} onClick={() => void change('edit')}>Save details</button>
            <button className={adminPrimary} disabled={busy || conflict || !!file || detailChanged || !!opened?.needsReview || !uploads} onClick={() => setConfirm('publish')}>{approval ? 'Resume publication' : 'Publish image'}</button>
            {item.rollback && item.rollback.until > Date.now() && !item.pending &&
              <button className={adminButton} disabled={detailsDisabled} onClick={() => setConfirm('rollback')}>Restore previous image</button>}
            <button className={adminButton} disabled={detailsDisabled} onClick={() => setConfirm('delete-request')}>Request deletion</button>
          </>}
          {item?.status === 'deletion-requested' &&
            <button className={adminButton} disabled={busy || conflict} onClick={() => setConfirm('cancel-deletion')}>Cancel deletion review</button>}
        </div>
      </section>
    </div>
    <CollectionImageEditor />
    {confirm && <AdminConfirm {...confirmText[confirm]} confirm={() => void change(confirm)} cancel={() => setConfirm(undefined)} />}
  </div>;
}
