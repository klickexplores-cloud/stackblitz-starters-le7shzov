import { useEffect, useState } from 'react';
import { Link, useBeforeUnload, useBlocker, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useContent } from '../../context/ContentContext';
import { effectivePrice, money, totalStock } from '../../lib/format';
import { auth } from '../../lib/firebase';
import { identifyInventory, inventoryPools } from '../../lib/editorInventory';
import { emptyProduct, productFields, productLimits, type ProductFields } from '../../lib/productContent';
import { stockFor } from '../../lib/productStock';
import {
  commitProduct, hasInventoryChange, loadProduct, loadProductAfterAction, loadStockHistory, ProductConflict, ProductPublicationPending, workspaceStatus,
  type ProductAction, type ProductWorkspace,
} from '../../services/products';
import type { Product } from '../../types';
import Gallery from '../product/Gallery';
import AdminConfirm from './AdminConfirm';
import { adminButton, adminInput, adminPrimary, useAdmin } from './AdminShell';
import ProductImages from './ProductImages';
import ProductInventory from './ProductInventory';

function ProductPreview({ fields, mobile }: { fields: ProductFields; mobile: boolean }) {
  const product: Product = { ...fields, id: 'preview', status: 'draft' };
  const [colour, setColour] = useState(fields.colours[0]?.name ?? '');
  return <section aria-label="Product preview" className={`mx-auto grid w-full gap-6 rounded-xl border border-ink/10 bg-white p-4 ${mobile ? 'max-w-[390px]' : 'lg:grid-cols-2'}`}>
    <Gallery ids={fields.imageIds} name={fields.name || 'Product'} />
    <div className="min-w-0 space-y-4">
      <h2 className="break-words text-4xl">{fields.name || 'Product title'}</h2>
      <p className="text-lg">{money(effectivePrice(product))}</p>
      <p className="whitespace-pre-wrap break-words text-sm">{fields.description}</p>
      {!!fields.colours.length && <label className="block text-sm">Colour<select className={adminInput} value={colour} onChange={(e) => setColour(e.target.value)}>
        {fields.colours.map(({ name }, i) => <option key={i}>{name}</option>)}
      </select></label>}
      <ul className="flex flex-wrap gap-2">{fields.sizes.map(({ label }, i) => <li key={i} className="border border-ink/25 p-2 text-sm">
        {label} · {stockFor(product, label, colour) > 0 ? 'In stock' : 'Unavailable'}
      </li>)}</ul>
      <dl>{fields.specs.map(({ label, value }, i) => <div key={i} className="flex gap-4 border-t border-ink/10 py-2 text-sm"><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </div>
  </section>;
}

const labels: Record<ProductAction, string> = { save: 'Save draft', publish: 'Publish', unpublish: 'Unpublish', archive: 'Archive', restore: 'Restore' };

export default function ProductEditor({ create = false }: { create?: boolean }) {
  const { id } = useParams();
  return <ProductEditorSession key={id ?? 'new'} id={id} create={create} />;
}

function ProductEditorSession({ id: routeId, create }: { id?: string; create: boolean }) {
  const { database, setEditorLocked } = useAdmin();
  const { categories } = useContent();
  const location = useLocation();
  const navigate = useNavigate();
  const [generatedId] = useState(() => crypto.randomUUID());
  const id = routeId ?? generatedId;
  const [workspace, setWorkspace] = useState<ProductWorkspace>();
  const [fields, setFields] = useState<ProductFields>(emptyProduct);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string>(location.state?.productNotice ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [selected, setSelected] = useState<ProductAction>();
  const [view, setView] = useState<'edit' | 'desktop' | 'mobile'>('edit');
  const [attempt, setAttempt] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof loadStockHistory>>>();
  const [historyError, setHistoryError] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [redirect, setRedirect] = useState(false);

  const dirty = !!workspace && (JSON.stringify(workspace.fields) !== JSON.stringify(productFields(fields)) || (workspace.draft.data()?.stockReason ?? '') !== reason.trim());
  const locked = dirty || busy;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => locked && currentLocation.pathname !== nextLocation.pathname);
  useBeforeUnload((event) => { if (locked) { event.preventDefault(); event.returnValue = ''; } });

  useEffect(() => {
    setEditorLocked(locked);
    return () => setEditorLocked(false);
  }, [locked, setEditorLocked]);

  useEffect(() => {
    let active = true;
    void loadProduct(database, id).then((loaded) => {
      if (!active) return;
      if (!create && !loaded.product.exists() && !loaded.draft.exists()) {
        setError('This product could not be found.');
        return;
      }
      setFields(identifyInventory(loaded.fields));
      setWorkspace(loaded);
      setConflict(false);
      setReason(loaded.draft.data()?.stockReason ?? '');
    }, () => { if (active) setError('Could not load this product. Check your connection and try again.'); });
    return () => { active = false; };
  }, [attempt, create, database, id]);

  useEffect(() => {
    if (redirect && !locked) void navigate(`/admin/products/edit/${id}`, { replace: true, state: { productNotice: notice } });
  }, [id, locked, navigate, notice, redirect]);

  useEffect(() => {
    if (!historyOpen) return;
    let active = true;
    setHistoryError(false);
    void loadStockHistory(database, id).then((rows) => { if (active) setHistory(rows); },
      () => { if (active) setHistoryError(true); });
    return () => { active = false; };
  }, [database, historyOpen, id, workspace]);

  async function loadOlderHistory() {
    if (!history?.next || historyBusy) return;
    setHistoryBusy(true);
    setHistoryError(false);
    try {
      const next = await loadStockHistory(database, id, history.next);
      setHistory((current) => current === history ? { rows: [...current.rows, ...next.rows], next: next.next } : current);
    } catch {
      setHistoryError(true);
    } finally {
      setHistoryBusy(false);
    }
  }

  function change(values: Partial<ProductFields>) {
    setFields((previous) => ({ ...previous, ...values }));
  }

  function reload() {
    if (dirty && !window.confirm('Reload and discard your unsaved changes?')) return;
    setError('');
    setNotice('');
    setWorkspace(undefined);
    setAttempt((value) => value + 1);
  }

  async function perform(action: ProductAction) {
    if (!workspace || busy || conflict) return;
    setBusy(true);
    setError('');
    setNotice('');
    setSelected(undefined);
    try {
      const actor = auth?.currentUser?.uid;
      const revision = await commitProduct(database, workspace, action, fields, actor ? { actor, reason } : undefined);
      const message = { save: 'Draft saved.', publish: 'Product published.', unpublish: 'Product unpublished.',
        archive: 'Product archived.', restore: 'Product restored as a draft.' }[action];
      setNotice(message);
      try {
        const latest = await loadProductAfterAction(database, workspace, action, revision);
        setWorkspace(latest);
        if (action === 'publish' || action === 'save') {
          setFields((current) => identifyInventory(latest.fields, current));
          setReason(latest.draft.data()?.stockReason ?? '');
        }
        if (create) setRedirect(true);
      } catch (failure) {
        setConflict(true);
        setError(failure instanceof ProductConflict ? failure.message : 'The change was saved. Reload before making another change.');
      }
    } catch (failure) {
      if (failure instanceof ProductConflict || failure instanceof ProductPublicationPending) setConflict(true);
      setError(failure instanceof Error ? failure.message : 'Unable to save this product.');
    } finally { setBusy(false); }
  }

  const spec = (index: number, values: Partial<ProductFields['specs'][number]>) =>
    change({ specs: fields.specs.map((item, i) => i === index ? { ...item, ...values } : item) });

  if (!workspace) return <div className="space-y-4">
    <Link className={adminButton} to="/admin/products">All products</Link>
    {error ? <><p role="alert">{error}</p><button className={adminButton} onClick={reload}>Try again</button></> : <p role="status">Loading product…</p>}
  </div>;

  const status = workspaceStatus(workspace);
  const exists = workspace.product.exists() || workspace.draft.exists();
  const before = productFields(workspace.product.data());
  const changesStock = hasInventoryChange(workspace.product.data(), fields);
  const changesMapping = JSON.stringify(before.colours.map(({ name }) => name).sort())
    !== JSON.stringify(fields.colours.map(({ name }) => name.trim()).sort());
  const confirmInventory = changesStock || changesMapping;
  const archived = status === 'Archived';
  return <div className="space-y-5">
    <Link className="text-sm font-medium text-burgundy" to="/admin/products">← All products</Link>
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="break-words text-4xl font-semibold sm:text-5xl">{fields.name || 'New product'}</h1>
        <p className="mt-2 text-sm text-ink/65">{status}{dirty && ' · Unsaved changes'}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {status === 'Published' && <button className={adminButton} disabled={busy || conflict} onClick={() => setSelected('unpublish')}>Unpublish</button>}
        {exists && <button className={adminButton} disabled={busy || conflict} onClick={() => setSelected(archived ? 'restore' : 'archive')}>{archived ? 'Restore' : 'Archive'}</button>}
        {!archived && <>
          <button className={adminButton} disabled={busy || conflict} onClick={() => void perform('save')}>{busy ? 'Saving…' : 'Save draft'}</button>
          <button className={adminPrimary} disabled={busy || conflict} onClick={() => setSelected('publish')}>Publish</button>
        </>}
      </div>
    </header>
    {notice && <p role="status" className="rounded border border-green-200 bg-green-50 p-3 text-sm">{notice}</p>}
    {error && <div className="rounded border border-burgundy/20 p-3 text-sm text-burgundy"><p role="alert">{error}</p>
      {conflict && <button className={`${adminButton} mt-2`} onClick={reload}>Reload product</button>}
    </div>}
    <div className="flex flex-wrap gap-2 border-b border-ink/10 pb-4" role="group" aria-label="Editor view">
      {([['edit', 'Edit product'], ['desktop', 'Desktop preview'], ['mobile', 'Mobile preview']] as const).map(([mode, label]) =>
        <button key={mode} className={view === mode ? adminPrimary : adminButton} aria-pressed={view === mode} onClick={() => setView(mode)}>{label}</button>)}
    </div>
    {view === 'edit' ? <fieldset disabled={busy || archived} className="min-w-0 space-y-5">
      <legend className="sr-only">Product details</legend>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0 space-y-4 rounded-xl border border-ink/10 bg-white p-4">
          <h2 className="text-2xl font-semibold">Catalogue details</h2>
          <label className="block text-sm">Product title<input className={adminInput} value={fields.name} maxLength={150} onChange={(e) => change({ name: e.target.value })} /></label>
          <label className="block text-sm">Description<textarea className={adminInput} rows={5} maxLength={10000} value={fields.description} onChange={(e) => change({ description: e.target.value })} /></label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm">Regular price (GH₵)<input type="number" className={adminInput} min={0} step="0.01"
              value={Number.isNaN(fields.price) ? '' : fields.price} onChange={(e) => change({ price: e.target.valueAsNumber })} /></label>
            <label className="text-sm">Promotional price (GH₵)<input type="number" className={adminInput} min={0} step="0.01"
              value={fields.salePrice ?? ''} onChange={(e) => change({ salePrice: e.target.value ? e.target.valueAsNumber : null })} /></label>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold">Specifications</h3>
            {fields.specs.map(({ label, value }, index) => <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <input aria-label={`Specification ${index + 1} label`} className={adminInput} value={label} onChange={(e) => spec(index, { label: e.target.value })} />
              <input aria-label={`Specification ${index + 1} value`} className={adminInput} value={value} onChange={(e) => spec(index, { value: e.target.value })} />
              <button className={adminButton} type="button" onClick={() => {
                if (window.confirm('Remove this specification from the draft?')) change({ specs: fields.specs.filter((_, i) => i !== index) });
              }}>Remove</button>
            </div>)}
            <button type="button" className={adminButton} disabled={fields.specs.length >= productLimits.specs}
              onClick={() => change({ specs: [...fields.specs, { label: '', value: '' }] })}>Add specification</button>
          </div>
        </section>
        <section className="space-y-4 rounded-xl border border-ink/10 bg-white p-4">
          <h2 className="text-2xl font-semibold">Storefront placement</h2>
          <label className="block text-sm">URL slug<input className={adminInput} maxLength={100} readOnly={!!workspace.product.data()?.slug} value={fields.slug}
            onChange={(e) => change({ slug: e.target.value.toLowerCase() })} /></label>
          {!!workspace.product.data()?.slug && <p className="text-xs text-ink/65">The existing storefront URL is protected.</p>}
          <label className="block text-sm">Category<select className={adminInput} value={fields.categoryId} onChange={(e) => change({ categoryId: e.target.value })}>
            <option value="">Choose a category</option>
            {fields.categoryId && !categories.some(({ id }) => id === fields.categoryId) && <option value={fields.categoryId}>Current category · unavailable</option>}
            {categories.filter((entry) => !entry.rule).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <div className="space-y-2 text-sm">
            <p className="font-medium">Smart collections</p>
            {([['featured', 'Featured'], ['bestSeller', 'Best sellers'], ['isNew', 'New arrivals']] as const).map(([key, label]) =>
              <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={fields[key] === true} onChange={(e) => change({ [key]: e.target.checked })} /> {label}</label>)}
            <p className="text-xs text-ink/65">An active promotional price also places the product in the Sale collection.</p>
          </div>
        </section>
      </div>
      <ProductImages ids={fields.imageIds} change={(imageIds) => change({ imageIds })} />
      <ProductInventory fields={fields} change={change} />
      {changesStock && <label className="block rounded-xl border border-ink/10 bg-white p-4 text-sm">Inventory adjustment reason
        <textarea className={adminInput} rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        <span className="mt-2 block text-xs text-ink/65">Required when publishing stock changes. This reason is recorded with your administrator ID and a timestamp.</span>
      </label>}
    </fieldset> : <ProductPreview fields={fields} mobile={view === 'mobile'} />}
    {exists && <section className="space-y-3 rounded-xl border border-ink/10 bg-white p-4">
      <button className={adminButton} aria-expanded={historyOpen} onClick={() => setHistoryOpen((open) => !open)}>Stock adjustment history</button>
      {historyOpen && historyError && <p role="alert">Unable to load stock history. Close and reopen to retry.</p>}
      {historyOpen && (!history ? !historyError && <p role="status">Loading adjustment history…</p>
        : !history.rows.length ? <p>No recorded adjustments.</p>
          : <ul className="divide-y divide-ink/10">{history.rows.map((entry) => <li key={entry.id} className="space-y-1 break-words py-3 text-sm">
            <p className="font-medium">{entry.reason}</p>
            <p>{entry.at.toLocaleString(undefined, { timeZone: 'Africa/Accra' })} GMT · Administrator {entry.actor}</p>
            <p>{totalStock(entry.before)} → {totalStock(entry.after)} units</p>
            <details><summary>Variant counts</summary>
              {[entry.before, entry.after].map((snapshot, i) => <div key={i} className="mt-2">
                <p className="font-medium">{i === 0 ? 'Before' : 'After'}</p>
                {snapshot.sizes.map(({ label, stock }) => <p key={label}>{label}: {stock}</p>)}
                {snapshot.variantStock?.map(({ size, colour, stock }) => <p key={JSON.stringify([size, colour])}>{size} / {colour}: {stock}</p>)}
              </div>)}
            </details>
          </li>)}</ul>)}
      {historyOpen && history?.next && <button type="button" className={adminButton} disabled={historyBusy} onClick={() => void loadOlderHistory()}>
        {historyBusy ? 'Loading…' : 'Load older adjustments'}
      </button>}
    </section>}
    {blocker.state === 'blocked' ? <AdminConfirm title="Leave the product editor?" body="Unsaved product or stock changes will be lost."
      action="Leave editor" disabled={busy} confirm={() => blocker.proceed()} cancel={() => blocker.reset()} />
      : selected && <AdminConfirm title={`${labels[selected]} this product?`}
        body={selected === 'publish' ? confirmInventory
          ? 'Confirm the inventory and variant changes below before publishing.'
          : 'The saved product details and images will become visible on the storefront.'
          : selected === 'restore' ? 'The product will return as a private draft. Publish it separately when it is ready.'
            : 'The product will be hidden from the storefront. Its data and inventory remain available to administrators.'}
        action={`Confirm ${labels[selected].toLowerCase()}`} confirm={() => void perform(selected)} cancel={() => setSelected(undefined)}>
          {selected === 'publish' && confirmInventory && <div className="mt-3 grid max-h-[42vh] grid-cols-2 gap-3 overflow-y-auto rounded-lg border border-ink/10 p-3 text-sm" aria-label="Before and after inventory">
            {[before, fields].map((snapshot, index) => <div key={index} className="min-w-0 break-words">
              <h3 className="font-semibold">{index ? 'After' : 'Before'} · {totalStock(snapshot)} units</h3>
              <p className="my-1 text-xs">Colours: {snapshot.colours.map(({ name }) => name).join(', ') || 'None'}</p>
              <ul className="space-y-1">{inventoryPools(snapshot).map(({ size, colour, stock }, i) => <li key={i}>
                {size || 'Unnamed size'} · {colour || 'Shared'}: {Number.isFinite(stock) ? stock : 'Invalid quantity'}
              </li>)}</ul>
            </div>)}
          </div>}
        </AdminConfirm>
    }
  </div>;
}
