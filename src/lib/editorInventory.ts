import type { ProductFields } from './productContent';

const labelKey = (label: string) => label.trim().toLowerCase();

export function identifyInventory(fields: ProductFields, previous?: ProductFields): ProductFields {
  return {
    ...fields,
    sizes: fields.sizes.map((size) => ({ ...size, editorId: previous?.sizes.find((row) => row.label.trim() === size.label)?.editorId ?? crypto.randomUUID() })),
    colours: fields.colours.map((colour) => ({ ...colour, editorId: previous?.colours.find((row) => row.name.trim() === colour.name)?.editorId ?? crypto.randomUUID() })),
  };
}

/** Reject ambiguous labels before changing any inventory. Renames only change references. */
export function renameInventoryOption(fields: ProductFields, kind: 'size' | 'colour', id: string, label: string): Partial<ProductFields> {
  const rows = kind === 'size' ? fields.sizes : fields.colours;
  const nameOf = (row: typeof rows[number]) => 'label' in row ? row.label : row.name;
  const original = rows.find((row) => row.editorId === id);
  if (!original) return {};
  const oldLabel = nameOf(original);
  if (rows.some((row) => row !== original && [oldLabel, label].some((value) => labelKey(value) === labelKey(nameOf(row))))) {
    throw new Error(`Each ${kind} needs a unique label. Inventory was kept as it was.`);
  }

  const variantStock = fields.variantStock?.map((row) => row[kind] === oldLabel ? { ...row, [kind]: label } : row);
  return kind === 'size'
    ? { sizes: fields.sizes.map((row) => row === original ? { ...row, label } : row), variantStock }
    : { colours: fields.colours.map((row) => row === original ? { ...row, name: label } : row), variantStock };
}

export function inventoryPools({ sizes, variantStock = [] }: Pick<ProductFields, 'sizes' | 'variantStock'>) {
  return sizes.flatMap(({ label, stock }) => {
    const split = variantStock.filter((variant) => variant.size === label);
    return split.length
      ? split.map((variant) => ({ size: label, colour: variant.colour, stock: variant.stock }))
      : [{ size: label, colour: '', stock }];
  });
}
