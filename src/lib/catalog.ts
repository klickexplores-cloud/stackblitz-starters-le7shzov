import type { Category, Product } from '../types';
import { effectivePrice, inStock, isOnSale } from './format';

export type SortKey = 'featured' | 'newest' | 'price-asc' | 'price-desc' | 'name';

export interface Filters {
  q: string;
  categories: string[];
  sizes: string[];
  availability: 'all' | 'in';
  min?: number;
  max?: number;
  sale: boolean;
}
export const emptyFilters: Filters = { q: '', categories: [], sizes: [], availability: 'all', sale: false };

/** Products belonging to a category — smart categories (new/sale/…) collect by rule. */
export function inCategory(p: Product, c: Category): boolean {
  switch (c.rule) {
    case 'new': return !!p.isNew;
    case 'sale': return isOnSale(p);
    case 'bestseller': return !!p.bestSeller;
    case 'featured': return !!p.featured;
    default: return p.categoryId === c.id;
  }
}

export function applyFilters(list: Product[], f: Filters): Product[] {
  const q = f.q.trim().toLowerCase();
  return list.filter((p) => {
    if (q && !`${p.name} ${p.description}`.toLowerCase().includes(q)) return false;
    if (f.categories.length && !f.categories.includes(p.categoryId)) return false;
    if (f.sizes.length && !p.sizes.some((s) => s.stock > 0 && f.sizes.includes(s.label))) return false;
    if (f.availability === 'in' && !inStock(p)) return false;
    if (f.sale && !isOnSale(p)) return false;
    const price = effectivePrice(p);
    if (f.min != null && price < f.min) return false;
    if (f.max != null && price > f.max) return false;
    return true;
  });
}

export function sortProducts(list: Product[], s: SortKey): Product[] {
  const a = [...list];
  switch (s) {
    case 'newest': return a.sort((x, y) => (y.createdAt ?? 0) - (x.createdAt ?? 0));
    case 'price-asc': return a.sort((x, y) => effectivePrice(x) - effectivePrice(y));
    case 'price-desc': return a.sort((x, y) => effectivePrice(y) - effectivePrice(x));
    case 'name': return a.sort((x, y) => x.name.localeCompare(y.name));
    default: return a.sort((x, y) => Number(!!y.featured) - Number(!!x.featured) || (y.createdAt ?? 0) - (x.createdAt ?? 0));
  }
}
