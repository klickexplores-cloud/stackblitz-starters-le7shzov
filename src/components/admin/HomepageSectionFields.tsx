import { useState } from 'react';
import { useContent } from '../../context/ContentContext';
import { alignments, maxEditorialPanels, positions, productSources, ratios } from '../../lib/homepageContent';
import { canUseHomepageMedia } from '../../lib/homepageMedia';
import type { HomepageSection } from '../../types';
import Img from '../common/Img';
import { adminButton, adminInput } from './AdminShell';

type Config = HomepageSection['config'];
type Change = (value: Config) => void;

export function moveItem<T>(rows: T[], from: number, to: number) {
  if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return rows;
  const next = [...rows];
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row);
  return next;
}

function Field({ label, value = '', change, multiline = false, max = 150 }: {
  label: string; value?: string; change: (value: string) => void; multiline?: boolean; max?: number;
}) {
  return <label className="block text-sm font-medium">{label}
    {multiline
      ? <textarea className={adminInput} rows={3} maxLength={max} value={value} onChange={(event) => change(event.target.value)} />
      : <input className={adminInput} maxLength={max} value={value} onChange={(event) => change(event.target.value)} />}
  </label>;
}

function Setting({ label, value, options, change }: {
  label: string; value?: string; options: readonly string[]; change: (value: string) => void;
}) {
  return <label className="block text-sm font-medium">{label}
    <select className={adminInput} value={value ?? ''} onChange={(event) => change(event.target.value)}>
      <option value="">Storefront default</option>
      {options.map((option) => <option key={option}>{option}</option>)}
    </select>
  </label>;
}

function ImageFields({ config, change, aspect }: { config: Config; change: Change; aspect?: boolean }) {
  const { media } = useContent();
  const options = Object.values(media).filter(({ id, url, selectable }) => selectable !== false && canUseHomepageMedia(id, url));
  return <div className="space-y-3">
    <div className="flex items-end gap-3">
      {config.mediaId && <Img mediaId={config.mediaId} width={160} className="h-16 w-16 shrink-0 rounded object-cover" />}
      <label className="min-w-0 flex-1 text-sm font-medium">Published image
        <select className={adminInput} value={config.mediaId ?? ''} onChange={(event) => change({ mediaId: event.target.value })}>
          <option value="">Select media</option>
          {config.mediaId && !options.some(({ id }) => id === config.mediaId) && <option value={config.mediaId}>Unavailable image</option>}
          {options.map((item) => <option key={item.id} value={item.id}>{typeof item.name === 'string' && item.name ? item.name : item.id}</option>)}
        </select>
      </label>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <Setting label="Mobile image crop" value={config.cropMobile} options={positions} change={(cropMobile) => change({ cropMobile })} />
      <Setting label="Desktop image crop" value={config.cropDesktop} options={positions} change={(cropDesktop) => change({ cropDesktop })} />
      <Setting label="Text alignment" value={config.align} options={alignments} change={(align) => change({ align })} />
      {aspect && <Setting label="Image aspect ratio" value={config.ratio} options={ratios} change={(ratio) => change({ ratio })} />}
    </div>
    {!aspect && <p className="text-xs text-ink/60">This section uses its existing responsive image height.</p>}
  </div>;
}

function ButtonFields({ config, change }: { config: Config; change: Change }) {
  return <div className="grid gap-3 sm:grid-cols-2">
    <Field label="Button label" value={config.ctaLabel} max={100} change={(ctaLabel) => change({ ctaLabel })} />
    <Field label="Button destination" value={config.ctaHref} max={2048} change={(ctaHref) => change({ ctaHref })} />
  </div>;
}

function OrderButtons({ index, length, label, move }: { index: number; length: number; label: string; move: (offset: number) => void }) {
  return <>
    <button type="button" className={adminButton} disabled={!index} aria-label={`Move ${label} up`} onClick={() => move(-1)}>↑</button>
    <button type="button" className={adminButton} disabled={index === length - 1} aria-label={`Move ${label} down`} onClick={() => move(1)}>↓</button>
  </>;
}

function ReferenceList({ ids, options, kind, change }: {
  ids: string[]; options: { id: string; name: string }[]; kind: 'Product' | 'Category'; change: (ids: string[]) => void;
}) {
  const [selected, setSelected] = useState('');
  return <div className="space-y-2">
    <label className="block text-sm font-medium">{`Add ${kind.toLowerCase()}`}
      <select className={adminInput} value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Choose a published {kind.toLowerCase()}</option>
        {options.filter(({ id }) => !ids.includes(id)).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    <button type="button" className={adminButton} disabled={ids.length >= 8 || !selected}
      onClick={() => { change([...ids, selected]); setSelected(''); }}>Add selection</button>
    <ol className="space-y-1">
      {ids.map((id, index) => <li key={id} className="flex flex-wrap items-center gap-2 rounded border border-ink/10 p-2 text-sm">
        <span className="min-w-0 flex-1 break-words">{options.find((item) => item.id === id)?.name ?? `Unavailable ${kind.toLowerCase()} (${id})`}</span>
        <OrderButtons index={index} length={ids.length} label={`${kind.toLowerCase()} ${index + 1}`} move={(offset) => change(moveItem(ids, index, index + offset))} />
        <button type="button" className={adminButton} onClick={() => change(ids.filter((item) => item !== id))}>Remove</button>
      </li>)}
    </ol>
  </div>;
}

export default function HomepageSectionFields({ section, change }: { section: HomepageSection; change: Change }) {
  const { products, categories } = useContent();
  const { config, type } = section;
  const update = (next: Config) => change({ ...config, ...next });
  const visibleCategories = categories.filter(({ visible }) => visible);
  if (type === 'hero_split' || type === 'editorial_tiles') {
    const key = type === 'hero_split' ? 'panels' : 'tiles';
    const rows: Config[] = config[key] ?? [];
    return <div className="space-y-3">
      {rows.map((row, index) => {
        const [headline, ...subtitle] = (row.caption ?? '').split('\n');
        const updatePanel = (next: Config) => update({ [key]: rows.map((item, i) => i === index ? { ...item, ...next } : item) });
        return <fieldset key={index} className="space-y-3 rounded-lg border border-ink/10 p-3">
          <legend className="px-1 text-sm font-semibold">Image panel {index + 1}</legend>
          <ImageFields config={row} change={updatePanel} aspect={type === 'editorial_tiles'} />
          <Field label="Headline" value={headline} change={(next) => updatePanel({ caption: [next, ...subtitle].join('\n') })} />
          <Field label="Subtitle" value={subtitle.join('\n')} max={1500} multiline change={(next) => updatePanel({ caption: next ? `${headline}\n${next}` : headline })} />
          <ButtonFields config={row} change={updatePanel} />
          <div className="flex flex-wrap gap-2">
            <OrderButtons index={index} length={rows.length} label={`panel ${index + 1}`} move={(offset) => update({ [key]: moveItem(rows, index, index + offset) })} />
            <button type="button" className={adminButton} onClick={() => {
              if (window.confirm('Remove this image panel from the draft?')) update({ [key]: rows.filter((_, i) => i !== index) });
            }}>Remove panel</button>
          </div>
        </fieldset>;
      })}
      <button type="button" className={adminButton} disabled={rows.length >= (type === 'hero_split' ? 2 : maxEditorialPanels)}
        onClick={() => update({ [key]: [...rows, { mediaId: '', caption: '' }] })}>Add image panel</button>
    </div>;
  }

  if (type === 'product_row' || type === 'category_tiles') {
    return <div className="space-y-3">
      <Field label="Heading" value={config.title} change={(title) => update({ title })} />
      {type === 'product_row' ? <>
        <label className="block text-sm font-medium">Product source
          <select className={adminInput} value={config.source ?? 'all'} onChange={(event) => update({ source: event.target.value })}>
            {productSources.map((source) => <option key={source} value={source}>
              {{ all: 'All products', new: 'New arrivals', bestseller: 'Best sellers', featured: 'Featured', sale: 'On sale', category: 'Collection', manual: 'Manual selection' }[source]}
            </option>)}
          </select>
        </label>
        {config.source === 'category' && <label className="block text-sm font-medium">Published collection
          <select className={adminInput} value={config.categoryId ?? ''} onChange={(event) => update({ categoryId: event.target.value })}>
            <option value="">Choose a collection</option>
            {config.categoryId && !visibleCategories.some(({ id }) => id === config.categoryId) && <option value={config.categoryId}>Unavailable collection</option>}
            {visibleCategories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>}
        {config.source === 'manual' && <ReferenceList key="products" ids={config.productIds ?? []} options={products} kind="Product" change={(productIds) => update({ productIds })} />}
        <label className="block max-w-48 text-sm font-medium">Products to show
          <select className={adminInput} value={config.limit ?? 4} onChange={(event) => update({ limit: Number(event.target.value) })}>
            {Array.from({ length: 8 }, (_, i) => <option key={i}>{i + 1}</option>)}
          </select>
        </label>
        <ButtonFields config={config} change={update} />
      </> : <ReferenceList key="categories" ids={config.categoryIds ?? []} options={visibleCategories} kind="Category" change={(categoryIds) => update({ categoryIds })} />}
    </div>;
  }

  return <div className="space-y-3">
    {type !== 'newsletter' && <Field label="Eyebrow" value={config.eyebrow ?? (type === 'promo_banner' ? 'Limited time' : '')} change={(eyebrow) => update({ eyebrow })} />}
    <Field label="Heading" value={config.heading} change={(heading) => update({ heading })} />
    {type === 'brand_intro' ? <Field label="Description" value={config.body} multiline max={2000} change={(body) => update({ body })} />
      : <Field label="Description" value={config.text} multiline max={2000} change={(text) => update({ text })} />}
    {type !== 'newsletter' && <>
      <ImageFields config={config} change={update} aspect={type === 'brand_intro'} />
      <ButtonFields config={config} change={update} />
    </>}
  </div>;
}
