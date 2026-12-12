import { productLimits, stockLimit, type ProductFields } from '../../lib/productContent';
import { adminButton, adminInput } from './AdminShell';

export default function ProductInventory({ fields, change }: { fields: ProductFields; change: (fields: Partial<ProductFields>) => void }) {
  const variants = fields.variantStock ?? [];

  function applyInventory(sizes: ProductFields['sizes'], rows: typeof variants, colours = fields.colours) {
    change({ colours, variantStock: rows, sizes: sizes.map((size) => {
      const split = rows.filter((row) => row.size === size.label);
      return split.length ? { ...size, stock: split.reduce((sum, row) => sum + row.stock, 0) } : size;
    }) });
  }

  function renameSize(index: number, label: string) {
    const original = fields.sizes[index];
    applyInventory(fields.sizes.map((entry, i) => i === index ? { ...entry, label } : entry),
      variants.map((row) => row.size === original.label ? { ...row, size: label } : row));
  }

  function setColour(index: number, name: string, hex: string) {
    const original = fields.colours[index];
    applyInventory(fields.sizes, variants.map((row) => row.colour === original.name ? { ...row, colour: name } : row),
      fields.colours.map((row, i) => i === index ? { name, hex } : row));
  }

  function removeColour(index: number) {
    const colour = fields.colours[index].name;
    const lost = variants.filter((row) => row.colour === colour);
    const units = lost.reduce((sum, row) => sum + row.stock, 0);
    if (units && !window.confirm(`Remove this colour and its ${units} units from the draft inventory?`)) return;
    applyInventory(fields.sizes.map((entry) => ({ ...entry, stock: entry.stock - (lost.find((row) => row.size === entry.label)?.stock ?? 0) })),
      variants.filter((row) => row.colour !== colour), fields.colours.filter((_, i) => i !== index));
  }

  function removeSize(index: number) {
    const row = fields.sizes[index];
    if (row.stock > 0 && !window.confirm(`Remove size ${row.label} and its ${row.stock} units from the draft?`)) return;
    applyInventory(fields.sizes.filter((_, i) => i !== index), variants.filter((option) => option.size !== row.label));
  }

  return <section className="space-y-4 rounded-xl border border-ink/10 bg-white p-4">
    <h2 className="text-2xl font-semibold">Sizes, colours and inventory</h2>
    <p className="text-sm text-ink/70">Sizes share stock across colours by default. Split a size to track its colours separately. Stock stays private until you publish the product.</p>
    <div className="space-y-2">
      <h3 className="font-semibold">Colours</h3>
      {fields.colours.map((colour, index) => <div key={index} className="flex flex-wrap items-center gap-2">
        <input aria-label={`Colour ${index + 1} name`} className={`${adminInput} !mt-0 max-w-52`} value={colour.name} maxLength={40} onChange={(e) => setColour(index, e.target.value, colour.hex)} />
        <input type="color" aria-label={`Colour ${index + 1} swatch`} value={colour.hex} onChange={(e) => setColour(index, colour.name, e.target.value)} />
        <button type="button" className={adminButton} onClick={() => removeColour(index)}>Remove colour</button>
      </div>)}
      <button type="button" className={adminButton} disabled={fields.colours.length >= productLimits.colours} onClick={() => {
        const name = Array.from({ length: productLimits.colours + 1 }, (_, i) => `Colour ${i + 1}`).find((item) => fields.colours.every((colour) => colour.name !== item))!;
        change({ colours: [...fields.colours, { name, hex: '#762b45' }] });
      }}>Add colour</button>
    </div>
    <div className="space-y-3">
      <h3 className="font-semibold">Sizes and stock counts</h3>
      {fields.sizes.map((size, index) => {
        const split = variants.filter((row) => row.size === size.label);
        return <div key={index} className="space-y-3 rounded-lg border border-ink/10 p-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">Size {index + 1}<input className={`${adminInput} max-w-40`} value={size.label} maxLength={40} onChange={(e) => renameSize(index, e.target.value)} /></label>
            {!split.length && <label className="text-sm">Shared stock<input type="number" min="0" max={stockLimit} step="1" className={`${adminInput} max-w-32`} value={Number.isNaN(size.stock) ? '' : size.stock}
              onChange={(e) => change({ sizes: fields.sizes.map((entry, i) => i === index ? { ...entry, stock: e.target.valueAsNumber } : entry) })} /></label>}
            <span className="pb-2 text-xs text-ink/70">{size.stock === 0 ? 'Out of stock' : size.stock > 0 && size.stock <= 3 ? 'Low stock' : split.length ? `${size.stock} total` : ''}</span>
            <button type="button" className={adminButton} onClick={() => removeSize(index)}>Remove size</button>
          </div>
          {!!split.length && <div className="grid gap-3 sm:grid-cols-2">
            {fields.colours.map(({ name }) => {
              const current = split.find((row) => row.colour === name);
              const count = current?.stock ?? 0;
              return <label key={name} className="text-sm">{name} stock{count > 0 && count <= 3 ? ' · Low stock' : ''}
                <input type="number" min="0" max={stockLimit} step="1" className={adminInput} value={Number.isNaN(count) ? '' : count}
                  disabled={!current && variants.length >= productLimits.variantStock} onChange={(e) => {
                    const amount = e.target.valueAsNumber;
                    const existing = variants.filter((row) => row.size !== size.label || row.colour !== name);
                    const rows = amount === 0 && existing.some((row) => row.size === size.label)
                      ? existing : [...existing, { size: size.label, colour: name, stock: amount }];
                    applyInventory(fields.sizes, rows);
                  }} />
              </label>;
            })}
          </div>}
          {split.length
            ? <button type="button" className={adminButton} onClick={() => {
              if (window.confirm('Pool this size’s colour quantities into one shared stock count?')) applyInventory(fields.sizes, variants.filter((row) => row.size !== size.label));
            }}>Use shared stock</button>
            : <button type="button" className={adminButton} disabled={!fields.colours.length || variants.length >= productLimits.variantStock} onClick={() => {
              const colour = fields.colours[0].name;
              if (!size.stock || window.confirm(`Move the existing ${size.stock} units to ${colour}? You can redistribute them before publishing.`)) {
                applyInventory(fields.sizes, [...variants, { size: size.label, colour, stock: size.stock }]);
              }
            }}>Split by colour</button>}
        </div>;
      })}
      <button type="button" className={adminButton} disabled={fields.sizes.length >= productLimits.sizes} onClick={() => {
        const label = Array.from({ length: productLimits.sizes + 1 }, (_, i) => `Size ${i + 1}`).find((item) => fields.sizes.every((size) => size.label !== item))!;
        change({ sizes: [...fields.sizes, { label, stock: 0 }] });
      }}>Add size</button>
    </div>
  </section>;
}
