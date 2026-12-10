import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useContent } from '../context/ContentContext';
import { applyFilters, emptyFilters, inCategory, sortProducts, type Filters, type SortKey } from '../lib/catalog';
import { effectivePrice } from '../lib/format';
import { Empty, GridSkeleton, Icon } from '../components/common/ui';
import ProductGrid from '../components/product/ProductGrid';
import type { Category } from '../types';

const PAGE = 12;
const SORTS: [SortKey, string][] = [['featured', 'Featured'], ['newest', 'Newest'], ['price-asc', 'Price: low to high'], ['price-desc', 'Price: high to low'], ['name', 'Name A–Z']];

/** Shared by /shop (all products) and /collections/:slug (a category, optionally smart). */
export default function ShopView({ category, title }: { category?: Category; title: string }) {
  const { products, categories, ready } = useContent();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const sort = (params.get('sort') as SortKey) || 'featured';
  const f: Filters = {
    ...emptyFilters,
    q: params.get('q') ?? '',
    categories: params.getAll('cat'),
    sizes: params.getAll('size'),
    availability: params.get('avail') === 'in' ? 'in' : 'all',
    sale: params.get('sale') === '1',
    min: params.get('min') ? Number(params.get('min')) : undefined,
    max: params.get('max') ? Number(params.get('max')) : undefined,
  };

  const base = useMemo(() => (category ? products.filter((p) => inCategory(p, category)) : products), [products, category]);
  const result = useMemo(() => sortProducts(applyFilters(base, f), sort), [base, params.toString()]); // eslint-disable-line react-hooks/exhaustive-deps
  const allSizes = useMemo(() => [...new Set(base.flatMap((p) => p.sizes.map((s) => s.label)))], [base]);
  const prices = base.map(effectivePrice);
  const hi = prices.length ? Math.ceil(Math.max(...prices)) : 0;
  const catOptions = categories.filter((c) => c.visible && !c.rule);

  const set = (mut: (p: URLSearchParams) => void) => {
    const n = new URLSearchParams(params); mut(n); setParams(n, { replace: true }); setShown(PAGE);
  };
  const toggle = (key: string, v: string) => set((p) => {
    const cur = p.getAll(key); p.delete(key);
    (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]).forEach((x) => p.append(key, x));
  });
  const activeCount = f.categories.length + f.sizes.length + (f.availability === 'in' ? 1 : 0) + (f.sale ? 1 : 0) + (f.min != null ? 1 : 0) + (f.max != null ? 1 : 0);
  const clear = () => set((p) => ['cat', 'size', 'avail', 'sale', 'min', 'max'].forEach((k) => p.delete(k)));

  const Filter = (
    <div className="space-y-8 text-sm">
      {!category && catOptions.length > 0 && (
        <fieldset><legend className="eyebrow mb-3">Category</legend>
          {catOptions.map((c) => (
            <label key={c.id} className="flex cursor-pointer items-center gap-2 py-1">
              <input type="checkbox" className="accent-[rgb(var(--c-burgundy))]" checked={f.categories.includes(c.id)} onChange={() => toggle('cat', c.id)} /> {c.name}
            </label>))}
        </fieldset>)}
      <fieldset><legend className="eyebrow mb-3">Availability</legend>
        <label className="flex cursor-pointer items-center gap-2 py-1"><input type="checkbox" className="accent-[rgb(var(--c-burgundy))]" checked={f.availability === 'in'} onChange={() => set((p) => (f.availability === 'in' ? p.delete('avail') : p.set('avail', 'in')))} /> In stock only</label>
        <label className="flex cursor-pointer items-center gap-2 py-1"><input type="checkbox" className="accent-[rgb(var(--c-burgundy))]" checked={f.sale} onChange={() => set((p) => (f.sale ? p.delete('sale') : p.set('sale', '1')))} /> On sale</label>
      </fieldset>
      {allSizes.length > 0 && (
        <fieldset><legend className="eyebrow mb-3">Size</legend>
          <div className="flex flex-wrap gap-2">
            {allSizes.map((s) => (
              <button key={s} type="button" onClick={() => toggle('size', s)} aria-pressed={f.sizes.includes(s)}
                className={`min-w-10 border px-2.5 py-1.5 text-xs ${f.sizes.includes(s) ? 'border-burgundy bg-burgundy text-white' : 'border-ink/25 hover:border-ink'}`}>{s}</button>))}
          </div>
        </fieldset>)}
      <fieldset><legend className="eyebrow mb-3">Price (GH₵)</legend>
        <div className="flex items-center gap-2">
          <input type="number" min={0} inputMode="numeric" placeholder="Min" aria-label="Minimum price" defaultValue={f.min ?? ''} key={`min${f.min}`} onBlur={(e) => set((p) => (e.target.value ? p.set('min', e.target.value) : p.delete('min')))} className="field" />
          <span>–</span>
          <input type="number" min={0} inputMode="numeric" placeholder={hi ? String(hi) : 'Max'} aria-label="Maximum price" defaultValue={f.max ?? ''} key={`max${f.max}`} onBlur={(e) => set((p) => (e.target.value ? p.set('max', e.target.value) : p.delete('max')))} className="field" />
        </div>
      </fieldset>
      {activeCount > 0 && <button onClick={clear} className="text-xs uppercase tracking-[0.14em] underline underline-offset-4">Clear filters</button>}
    </div>
  );

  return (
    <div className="container-x pb-8 pt-8 md:pt-12">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-ink/10 pb-6">
        <div>
          <h1 className="text-4xl md:text-5xl">{f.q ? `Results for “${f.q}”` : title}</h1>
          {category?.description && <p className="mt-2 max-w-xl text-sm text-ink/60">{category.description}</p>}
          <p className="mt-2 text-xs uppercase tracking-[0.16em] text-ink/50">{ready ? `${result.length} item${result.length === 1 ? '' : 's'}` : 'Loading…'}</p>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={() => setOpen(true)} className="btn-pill text-ink lg:hidden">Filters{activeCount ? ` (${activeCount})` : ''}</button>
          <label className="flex items-center gap-2 text-xs uppercase tracking-[0.14em]">
            <span className="hidden sm:inline">Sort</span>
            <select value={sort} onChange={(e) => set((p) => (e.target.value === 'featured' ? p.delete('sort') : p.set('sort', e.target.value)))} className="border border-ink/30 bg-white px-3 py-2 text-xs normal-case tracking-normal">
              {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
        </div>
      </div>

      <div className="grid gap-10 lg:grid-cols-[230px_1fr]">
        <aside className="hidden lg:block">{Filter}</aside>
        <div>
          {!ready ? <GridSkeleton /> : result.length === 0 ? (
            <Empty title="No pieces found" text="Try removing a filter or searching for something else." action={activeCount || f.q ? <button className="btn-pill text-ink" onClick={() => { clear(); set((p) => p.delete('q')); }}>Reset</button> : undefined} />
          ) : (<>
            <ProductGrid products={result.slice(0, shown)} />
            {shown < result.length && (
              <div className="mt-14 flex justify-center">
                <button onClick={() => setShown((n) => n + PAGE)} className="btn-pill text-ink hover:bg-ink hover:text-white">Load more ({result.length - shown})</button>
              </div>)}
          </>)}
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Filters">
          <div className="absolute inset-0 bg-ink/50" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[85%] max-w-sm flex-col bg-white">
            <div className="flex items-center justify-between border-b border-ink/10 px-5 py-4"><span className="font-serif text-2xl">Filters</span><button onClick={() => setOpen(false)} aria-label="Close filters">{Icon.close}</button></div>
            <div className="flex-1 overflow-y-auto p-5">{Filter}</div>
            <div className="border-t border-ink/10 p-4"><button className="btn-solid" onClick={() => setOpen(false)}>Show {result.length} items</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
