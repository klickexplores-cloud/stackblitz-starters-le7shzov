import { inCategory } from './catalog';
import type { Category, HomepageSection, Product, SectionType } from '../types';
import { sanitizeHref } from './infoContent';

export const homepageTypes: Record<SectionType, string> = {
  hero_split: 'Hero banner', product_row: 'Product row', editorial_tiles: 'Editorial tiles',
  category_tiles: 'Category tiles', promo_banner: 'Promotional banner', brand_intro: 'Brand introduction',
  newsletter: 'Newsletter',
};
export const homepageLimit = 12;
export const maxEditorialPanels = 4;
export const positions = ['center', 'top', 'bottom', 'left', 'right'] as const;
export const alignments = ['left', 'center', 'right'] as const;
export const ratios = ['portrait', 'square', 'landscape'] as const;
export const productSources = ['all', 'new', 'bestseller', 'featured', 'sale', 'category', 'manual'] as const;

export function safeHomepageLink(value: unknown) {
  if (typeof value !== 'string') return;
  const text = value.trim();
  if (!text.startsWith('/') && !/^https:\/\/[^/?#]/.test(text)) return;
  return sanitizeHref(text);
}

const asMap = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

function validSectionId(value: unknown): value is string {
  return typeof value === 'string' && !!value && !value.includes('/') && value !== '.' && value !== '..'
    && !/^__[\s\S]*__$/.test(value) && new TextEncoder().encode(value).length <= 1500;
}

export function readHomepageSection(value: unknown, strict = false): HomepageSection | undefined {
  const section = asMap(value);
  if (!validSectionId(section.id)
    || typeof section.type !== 'string' || !Object.hasOwn(homepageTypes, section.type)) {
    if (strict) throw new Error('An unsupported section or section ID needs review before publication.');
    return;
  }
  const type = section.type as SectionType;
  const input = asMap(section.config);
  function invalid(message: string) {
    if (strict) throw new Error(`${homepageTypes[type]} · ${message}`);
  }
  function text(v: unknown, limit = 2000) {
    if (v === undefined) return '';
    if (typeof v !== 'string' || v.length > limit) invalid('Check the text length and format.');
    return typeof v === 'string' ? v.slice(0, limit) : '';
  }
  function id(v: unknown) {
    if (typeof v === 'string' && /^[A-Za-z0-9_.~:@+ -]{1,150}$/.test(v) && v !== '.' && v !== '..' && !/[\u0000-\u001f\u007f\\]/.test(v)) return v;
    invalid('Choose an available published record.');
    return '';
  }
  function list(v: unknown, limit: number) {
    if (!Array.isArray(v) || v.length > limit) invalid(`Choose up to ${limit} entries.`);
    return Array.isArray(v) ? v : [];
  }
  function optional<T extends string>(v: unknown, choices: readonly T[], key: string) {
    if (v === undefined || v === '') return {};
    if (!choices.includes(v as T)) { invalid('Choose a supported layout setting.'); return {}; }
    return { [key]: v };
  }
  function cta(v: Record<string, unknown>) {
    const href = safeHomepageLink(v.ctaHref);
    if (v.ctaHref && !href) invalid('Use a site path or a valid HTTPS link.');
    return { ctaLabel: text(v.ctaLabel, 100), ctaHref: href ?? '' };
  }
  function image(v: Record<string, unknown>, aspect = false) {
    return { mediaId: id(v.mediaId), ...optional(v.cropMobile, positions, 'cropMobile'),
      ...optional(v.cropDesktop, positions, 'cropDesktop'), ...optional(v.align, alignments, 'align'),
      ...(aspect ? optional(v.ratio, ratios, 'ratio') : {}) };
  }
  function ids(v: unknown, limit: number) {
    const selected = list(v, limit).map(id).filter(Boolean);
    if (!selected.length || new Set(selected).size !== selected.length) invalid('Select at least one record and keep each selection unique.');
    return [...new Set(selected)];
  }

  let config: HomepageSection['config'];
  switch (type) {
    case 'hero_split':
    case 'editorial_tiles': {
      const key = type === 'hero_split' ? 'panels' : 'tiles';
      const entries = list(input[key], type === 'hero_split' ? 2 : maxEditorialPanels);
      if (!entries.length) invalid('Keep at least one image panel.');
      config = { [key]: entries.map((entry) => {
        const row = asMap(entry);
        return { ...image(row, type === 'editorial_tiles'), caption: text(row.caption), ...cta(row) };
      }) };
      break;
    }
    case 'product_row': {
      const source = productSources.find((option) => option === input.source) ?? 'all';
      const limit = input.limit ?? 4;
      if (input.source !== undefined && source !== input.source) invalid('Choose a supported product source.');
      if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 8) invalid('Choose between 1 and 8 products.');
      config = { source, title: text(input.title, 150), limit: typeof limit === 'number' && Number.isInteger(limit) ? Math.max(1, Math.min(8, limit)) : 4,
        ...cta(input),
        ...(source === 'manual' ? { productIds: ids(input.productIds, 8) } : {}),
        ...(source === 'category' ? { categoryId: id(input.categoryId) } : {}),
      };
      break;
    }
    case 'category_tiles':
      config = { title: text(input.title, 150), categoryIds: ids(input.categoryIds, 8) };
      break;
    case 'promo_banner':
      config = { eyebrow: text(input.eyebrow ?? 'Limited time', 150), heading: text(input.heading, 150), text: text(input.text), ...image(input), ...cta(input) };
      break;
    case 'brand_intro':
      config = { eyebrow: text(input.eyebrow, 150), heading: text(input.heading, 150), body: text(input.body),
        ...image(input, true), ...cta({ ctaLabel: input.ctaLabel ?? 'Our story', ctaHref: input.ctaHref ?? '/about' }) };
      break;
    case 'newsletter':
      config = { heading: text(input.heading, 150), text: text(input.text) };
      break;
  }
  return { id: section.id, type, order: typeof section.order === 'number' ? section.order : 0,
    visible: section.visible === true, status: section.status === 'published' ? 'published' : 'draft', config };
}

export function homepageReferences(section: HomepageSection) {
  const c = section.config;
  switch (section.type) {
    case 'hero_split': return { media: c.panels.map(({ mediaId }: { mediaId: string }) => mediaId) as string[] };
    case 'editorial_tiles': return { media: c.tiles.map(({ mediaId }: { mediaId: string }) => mediaId) as string[] };
    case 'brand_intro':
    case 'promo_banner': return { media: [c.mediaId as string] };
    case 'category_tiles': return { categories: c.categoryIds as string[] };
    case 'product_row': return c.source === 'manual' ? { products: c.productIds as string[] }
      : c.source === 'category' ? { categories: [c.categoryId as string] } : {};
    default: return {};
  }
}

export function homepageCategories(config: HomepageSection['config'], categories: Category[]) {
  return (config.categoryIds as string[]).flatMap((id) => categories.find((category) =>
    category.id === id && category.visible && typeof category.name === 'string' && !!category.name.trim()
    && typeof category.slug === 'string' && !!category.slug) ?? []);
}

export function homepageProducts(config: HomepageSection['config'], products: Product[], categories: Category[]) {
  const source = config.source;
  const category = categories.find((item) => item.id === config.categoryId && item.visible);
  const available = products.filter((item) => item.status === 'published'
    && typeof item.name === 'string' && !!item.name.trim() && typeof item.slug === 'string' && !!item.slug
    && Number.isFinite(item.price) && Array.isArray(item.imageIds)
    && Array.isArray(item.sizes) && item.sizes.every((size) => size && typeof size.label === 'string'));
  const matches = (product: Product) => {
    switch (source) {
      case 'new': return product.isNew;
      case 'bestseller': return product.bestSeller;
      case 'featured': return product.featured;
      case 'sale': return product.salePrice != null;
      case 'category': return category && inCategory(product, category);
      default: return true;
    }
  };
  return (source === 'manual'
    ? (config.productIds as string[]).flatMap((id) => available.find((product) => product.id === id) ?? [])
    : available.filter(matches).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))).slice(0, config.limit ?? 4);
}

export function canRenderHomepageSection(section: HomepageSection, products: Product[], categories: Category[], hasImage: (id: string) => boolean) {
  const value = readHomepageSection(section);
  if (!value?.visible || value.status !== 'published') return false;
  const config = value.config;
  const text = (...fields: unknown[]) => fields.some((field) => typeof field === 'string' && !!field.trim());
  switch (value.type) {
    case 'product_row': return homepageProducts(config, products, categories).length > 0;
    case 'category_tiles': return homepageCategories(config, categories).length > 0;
    case 'hero_split':
    case 'editorial_tiles': {
      const panels: HomepageSection['config'][] = value.type === 'hero_split' ? config.panels : config.tiles;
      return panels.some((panel) => text(panel.caption, panel.ctaLabel) || hasImage(panel.mediaId));
    }
    case 'promo_banner':
    case 'brand_intro':
      return text(config.heading, config.text, config.body, config.ctaLabel) || hasImage(config.mediaId);
    case 'newsletter': return text(config.heading, config.text);
  }
}
