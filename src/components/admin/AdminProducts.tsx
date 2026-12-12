import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useContent } from '../../context/ContentContext';
import { duplicateProduct } from '../../lib/productContent';
import { money, totalStock } from '../../lib/format';
import { commitListedProduct, commitProduct, listProducts, loadProduct } from '../../services/products';
import AdminConfirm from './AdminConfirm';
import { adminButton, adminInput, adminPrimary, useAdmin } from './AdminShell';

type Entry = Awaited<ReturnType<typeof listProducts>>[number];

export default function AdminProducts() {
  const { database } = useAdmin();
  const { categories } = useContent();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Entry[]>();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('All');
  const [category, setCategory] = useState('');
  const [availability, setAvailability] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [confirmation, setConfirmation] = useState<{ label: string; work: () => Promise<void> }>();

  useEffect(() => {
    let active = true;
    setError('');
    void listProducts(database).then((items) => { if (active) setRows(items); }, () => {
      if (active) setError('Unable to load products. Check your connection and try again.');
    });
    return () => { active = false; };
  }, [attempt, database]);

  const stock = (row: Entry) => totalStock(row.liveFields ?? row.fields);
  const lowStock = (row: Entry) => {
    const product = row.liveFields ?? row.fields;
    const variants = product.variantStock ?? [];
    const pools = [...variants, ...product.sizes.filter(({ label }) => !variants.some(({ size }) => size === label))];
    return pools.some(({ stock }) => stock > 0 && stock <= 3);
  };
  const visible = rows?.filter((row) => {
    const units = stock(row);
    return (status === 'All' || row.status === status) && (!category || row.fields.categoryId === category)
      && (!availability || (availability === 'out' ? units === 0 : availability === 'low' ? lowStock(row) : units > 0))
      && `${row.fields.name} ${row.fields.slug} ${row.fields.description}`.toLowerCase().includes(search.trim().toLowerCase());
  });
  const selectedRows = visible?.filter((row) => selected.includes(row.id)) ?? [];
  const setFilter = (setter: (value: string) => void, value: string) => { setter(value); setSelected([]); };

  async function perform(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    setConfirmation(undefined);
    try { await work(); } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to complete this action. Please try again.');
    } finally { setBusy(false); }
  }

  async function bulk(action: 'archive' | 'restore' | 'unpublish') {
    const matching = selectedRows.filter((row) => action === 'restore' ? row.status === 'Archived'
      : action === 'unpublish' ? row.status === 'Published' : row.status !== 'Archived');
    if (matching.length > 20) throw new Error('Select up to 20 products per bulk action.');
    const updated = await Promise.allSettled(matching.map((row) => commitListedProduct(database, row, action)));
    const successes = updated.filter((result) => result.status === 'fulfilled').length;
    setNotice(`${successes} products updated.`);
    if (successes !== matching.length) setError(`${matching.length - successes} changes could not be completed. Review the refreshed products and try again.`);
    setRows(await listProducts(database));
    setSelected([]);
  }

  async function duplicate(row: Entry) {
    const target = await loadProduct(database, crypto.randomUUID());
    await commitProduct(database, target, 'save', duplicateProduct(row.fields));
    void navigate(`/admin/products/edit/${target.id}`, { state: { productNotice: 'Draft copy created with zero stock.' } });
  }

  return <div className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div><h1 className="text-4xl font-semibold sm:text-5xl">Products</h1><p className="mt-2 text-sm text-ink/65">Manage catalogue listings and stock.</p></div>
      <Link className={adminPrimary} to="/admin/products/create">Add product</Link>
    </header>
    <div className="grid gap-3 rounded-xl border border-ink/10 bg-white p-4 sm:grid-cols-2 xl:grid-cols-4">
      <label className="text-sm">Search products<input className={adminInput} value={search} onChange={(e) => setFilter(setSearch, e.target.value)} /></label>
      <label className="text-sm">Publication status<select className={adminInput} value={status} onChange={(e) => setFilter(setStatus, e.target.value)}>
        {['All', 'Published', 'Draft', 'Archived'].map((value) => <option key={value}>{value}</option>)}
      </select></label>
      <label className="text-sm">Category<select className={adminInput} value={category} onChange={(e) => setFilter(setCategory, e.target.value)}>
        <option value="">All categories</option>{categories.filter((entry) => !entry.rule).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select></label>
      <label className="text-sm">Availability<select className={adminInput} value={availability} onChange={(e) => setFilter(setAvailability, e.target.value)}>
        <option value="">All stock levels</option><option value="in">In stock</option><option value="low">Low stock (1–3)</option><option value="out">Out of stock</option>
      </select></label>
    </div>
    {notice && <p role="status" className="rounded border border-green-200 bg-green-50 p-3 text-sm">{notice}</p>}
    {error && <p role="alert" className="rounded border border-burgundy/20 p-3 text-sm text-burgundy">{error} <button className="underline" onClick={() => setAttempt((value) => value + 1)}>Refresh</button></p>}
    {selectedRows.length > 0 && <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>{selectedRows.length} selected</span>
      {(['unpublish', 'archive', 'restore'] as const).map((action) => <button type="button" key={action} disabled={busy} className={adminButton} onClick={() => setConfirmation({
        label: action, work: () => bulk(action),
      })}>{action[0].toUpperCase() + action.slice(1)} selected</button>)}
    </div>}
    {!visible && !error && <p role="status">Loading products…</p>}
    {visible && <section aria-label="Product results" className="divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
      <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-ink/65">
        <span>{visible.length} products</span>
        {!!visible.length && <label><input type="checkbox" checked={visible.every(({ id }) => selected.includes(id))}
          onChange={(e) => setSelected(e.target.checked ? visible.map(({ id }) => id) : [])} /> Select results</label>}
      </div>
      {!visible.length && <p className="p-4 text-sm">No products match these filters.</p>}
      {visible.map((row) => <div key={row.id} className="grid gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-center">
        <div className="flex min-w-0 items-start gap-3">
          <input type="checkbox" className="mt-1" aria-label={`Select ${row.fields.name}`} checked={selected.includes(row.id)}
            onChange={(e) => setSelected((current) => e.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id))} />
          <div className="min-w-0">
            <Link className="break-words font-medium text-burgundy" to={`/admin/products/edit/${encodeURIComponent(row.id)}`}>{row.fields.name || 'Untitled product'}</Link>
            <p className="mt-1 text-xs text-ink/70">{row.status} · {money((row.liveFields ?? row.fields).price)} · {stock(row) ? `${stock(row)} in stock` : 'Out of stock'}{lowStock(row) ? ' · Low stock' : ''}</p>
          </div>
        </div>
        <button className={adminButton} type="button" disabled={busy} onClick={() => setConfirmation({ label: 'duplicate', work: () => duplicate(row) })}>Duplicate</button>
      </div>)}
    </section>}
    {confirmation && <AdminConfirm title={confirmation.label === 'duplicate' ? 'Duplicate this product?' : `${confirmation.label[0].toUpperCase() + confirmation.label.slice(1)} selected products?`}
      body={confirmation.label === 'duplicate' ? 'This creates a private draft with a new ID and zero stock.' : 'This changes eligible products only. Existing product data and stock counts are preserved. Restored products return as drafts.'}
      action="Confirm" confirm={() => void perform(confirmation.work)} cancel={() => setConfirmation(undefined)} />}
  </div>;
}
