import { useState } from 'react';
import { useContent } from '../../context/ContentContext';
import { mediaSelectable, mediaSrc } from '../../lib/media';
import { productLimits } from '../../lib/productContent';
import Img from '../common/Img';
import { adminButton, adminInput } from './AdminShell';

export default function ProductImages({ ids, change }: { ids: string[]; change: (ids: string[]) => void }) {
  const { media, reads } = useContent();
  const [selected, setSelected] = useState('');
  const options = Object.values(media).filter((record) => !ids.includes(record.id) && mediaSelectable(record));
  function move(from: number, to: number) {
    const next = [...ids];
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id);
    change(next);
  }
  return <section className="space-y-3 rounded-xl border border-ink/10 bg-white p-4">
    <h2 className="text-2xl font-semibold">Product images</h2>
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 text-sm">Published media<select value={selected} onChange={(e) => setSelected(e.target.value)} className={adminInput}>
        <option value="">Choose a photo</option>{options.map((item) => <option key={item.id} value={item.id}>{typeof item.name === 'string' && item.name.trim() ? item.name : item.id}</option>)}
      </select></label>
      <button type="button" className={adminButton} disabled={!options.some(({ id }) => id === selected) || ids.length >= productLimits.imageIds}
        onClick={() => { change([...ids, selected]); setSelected(''); }}>Attach image</button>
    </div>
    {reads.media !== 'success' && <p role="status" className="text-sm">The media library is temporarily unavailable.</p>}
    <ol className="divide-y divide-ink/10">
      {ids.map((id, index) => <li key={id} className="flex flex-wrap items-center gap-3 py-3">
        <Img mediaId={id} width={140} className="aspect-[4/5] w-12 object-cover" />
        <div className="min-w-0 flex-1 break-all text-sm">{media[id]?.name || id}{index === 0 && <p className="text-burgundy">Main image</p>}
          {!mediaSrc(media[id]) && <p className="text-burgundy">Image unavailable</p>}
        </div>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={adminButton} disabled={!index} onClick={() => move(index, 0)}>Make main</button>
          <button type="button" aria-label={`Move image ${index + 1} up`} className={adminButton} disabled={!index} onClick={() => move(index, index - 1)}>↑</button>
          <button type="button" aria-label={`Move image ${index + 1} down`} className={adminButton} disabled={index + 1 === ids.length} onClick={() => move(index, index + 1)}>↓</button>
          <button type="button" className={adminButton} onClick={() => {
            if (window.confirm('Remove this image from the product draft?')) change(ids.filter((item) => item !== id));
          }}>Remove</button>
        </div>
      </li>)}
    </ol>
  </section>;
}
