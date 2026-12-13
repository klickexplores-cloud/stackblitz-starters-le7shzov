import type { Product } from '../types';

export type ProductFields = Omit<Product, 'id' | 'status' | 'sizes' | 'colours'> & {
  sizes: (Product['sizes'][number] & { editorId?: string })[];
  colours: (Product['colours'][number] & { editorId?: string })[];
};
export const stockLimit = 999999;
export const productLimits = { sizes: 8, colours: 6, variantStock: 12, specs: 4, imageIds: 6 };
export const emptyProduct: ProductFields = {
  name: '', slug: '', description: '', categoryId: '', price: 0, salePrice: null, imageIds: [], sizes: [],
  colours: [], variantStock: [], specs: [], featured: false, bestSeller: false, isNew: false,
};

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const str = (value: unknown) => typeof value === 'string' ? value : '';
const number = (value: unknown) => typeof value === 'number' ? value : 0;
const list = (value: unknown) => Array.isArray(value) ? value : [];
export const validProductSlug = (value: string) => value.length <= 100 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
export const validLegacyProductSlug = (value: string) => value.length > 0 && value.length <= 1499
  && !/[^A-Za-z0-9._~!$&'()+,;=:@*-]/.test(value) && value !== '.' && value !== '..';

export const productSlugClaim = (slug: string) => validProductSlug(slug) ? slug : `~${slug}`;
export const variantLabel = (value: string) => value.trim().toLowerCase();
export const validReference = (value: string) => !!value && value.length <= 150 && !value.includes('/') && value !== '.' && value !== '..';

export function productFields(value: unknown): ProductFields {
  const p = object(value);
  const seo = object(p.seo);
  return {
    name: str(p.name), slug: str(p.slug), description: str(p.description), categoryId: str(p.categoryId),
    price: number(p.price), salePrice: typeof p.salePrice === 'number' ? p.salePrice : null,
    imageIds: list(p.imageIds).map(str),
    sizes: list(p.sizes).map((entry) => ({ label: str(object(entry).label), stock: number(object(entry).stock) })),
    colours: list(p.colours).map((entry) => ({ name: str(object(entry).name), hex: str(object(entry).hex) })),
    variantStock: list(p.variantStock).map((entry) => ({
      size: str(object(entry).size), colour: str(object(entry).colour), stock: number(object(entry).stock),
    })),
    specs: list(p.specs).map((entry) => ({ label: str(object(entry).label), value: str(object(entry).value) })),
    featured: p.featured === true, bestSeller: p.bestSeller === true, isNew: p.isNew === true,
    ...(typeof p.createdAt === 'number' ? { createdAt: p.createdAt } : {}),
    ...(p.seo ? { seo: { title: str(seo.title), description: str(seo.description), ogImageId: str(seo.ogImageId) } } : {}),
  };
}

export function validateProduct(input: ProductFields, publish: boolean, existingSlug?: string): ProductFields {
  const fields = productFields(input);
  const trim = (value: string) => value.trim();
  fields.name = trim(fields.name);
  if (existingSlug) {
    if (fields.slug !== existingSlug) throw new Error('Keep the existing URL slug to preserve storefront links.');
    if (!validLegacyProductSlug(existingSlug)) throw new Error('This existing URL needs review before the product can be edited.');
  } else {
    fields.slug = trim(fields.slug);
    if ((publish || fields.slug) && !validProductSlug(fields.slug)) {
      throw new Error('Enter a URL slug using lowercase letters, numbers and single hyphens.');
    }
  }
  fields.description = trim(fields.description);
  fields.sizes = fields.sizes.map(({ label, stock }) => ({ label: trim(label), stock }));
  fields.colours = fields.colours.map(({ name, hex }) => ({ name: trim(name), hex }));
  fields.specs = fields.specs.map(({ label, value }) => ({ label: trim(label), value: trim(value) }));
  const sizes = new Set(fields.sizes.map(({ label }) => label));
  const colours = new Set(fields.colours.map(({ name }) => name));
  const validStock = (qty: number) => Number.isInteger(qty) && qty >= 0 && qty <= stockLimit;
  const validMoney = (amount: number) => Number.isFinite(amount) && amount >= 0 && amount <= 1_000_000
    && Number(amount.toFixed(2)) === amount;

  if (!fields.name || fields.name.length > 150 || fields.description.length > 10000) throw new Error('Enter a product title and a description of up to 10,000 characters.');
  if (!validMoney(fields.price) || (publish && !fields.price)) throw new Error('Enter a valid regular price in Ghana cedis.');
  if (fields.salePrice != null && (!validMoney(fields.salePrice) || fields.salePrice <= 0 || fields.salePrice >= fields.price)) {
    throw new Error('Enter a promotional price below the regular price, or leave it blank.');
  }
  if (Object.entries(productLimits).some(([key, limit]) => (fields[key as keyof typeof productLimits]?.length ?? 0) > limit)) {
    throw new Error('This product exceeds the supported number of sizes, colours, stock rows, images or specifications.');
  }
  if (new Set(fields.sizes.map(({ label }) => variantLabel(label))).size !== fields.sizes.length || fields.sizes.some(({ label, stock }) => !label || label.length > 40 || label.includes('|') || !validStock(stock))) {
    throw new Error('Use unique size labels and whole stock counts from 0 to 999,999.');
  }
  if (new Set(fields.colours.map(({ name }) => variantLabel(name))).size !== fields.colours.length || fields.colours.some(({ name, hex }) => !name || name.length > 40 || name.includes('|') || !/^#[0-9a-f]{6}$/i.test(hex))) {
    throw new Error('Enter unique colour names and valid colour swatches.');
  }
  const variants = (fields.variantStock ?? []).map((row) => ({ ...row, size: trim(row.size), colour: trim(row.colour) }));
  fields.variantStock = variants;
  const variantKeys = new Set(variants.map(({ size, colour }) => JSON.stringify([size, colour])));
  if (variantKeys.size !== variants.length || variants.some(({ size, colour, stock }) => !sizes.has(size) || !colours.has(colour) || !validStock(stock))) {
    throw new Error('Enter each size and colour combination once, with a whole non-negative stock count.');
  }
  for (const size of fields.sizes) {
    const matching = variants.filter((option) => option.size === size.label);
    if (matching.length && (matching.reduce((sum, option) => sum + option.stock, 0) !== size.stock || !validStock(size.stock))) {
      throw new Error('Colour stock must add up to the total for its size. Review the split before saving.');
    }
  }
  if (fields.specs.some(({ label, value }) => !label || label.length > 100 || value.length > 1000)
    || new Set(fields.specs.map(({ label }) => label)).size !== fields.specs.length) {
    throw new Error('Specifications need unique labels and values up to 1,000 characters.');
  }
  if (fields.imageIds.some((id) => !validReference(id)) || new Set(fields.imageIds).size !== fields.imageIds.length) {
    throw new Error('Choose each image once from the media library.');
  }
  if (fields.seo?.ogImageId && !validReference(fields.seo.ogImageId)) throw new Error('The social image reference is invalid.');
  if (fields.categoryId && !validReference(fields.categoryId)) throw new Error('Choose a valid category.');
  if (publish && (!fields.sizes.length || !fields.imageIds.length || !fields.categoryId)) {
    throw new Error('Select a category, at least one size and a product image before publishing.');
  }
  return fields;
}

export function duplicateProduct(fields: ProductFields): ProductFields {
  return { ...fields, name: `${fields.name.slice(0, 140)} (copy)`, slug: '', createdAt: Date.now(),
    sizes: fields.sizes.map(({ label }) => ({ label, stock: 0 })),
    variantStock: fields.variantStock?.map((variant) => ({ ...variant, stock: 0 })) ?? [],
  };
}
