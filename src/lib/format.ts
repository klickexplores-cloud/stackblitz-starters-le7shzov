import type { Product } from '../types';

const fmt = new Intl.NumberFormat('en-GH', { style: 'currency', currency: 'GHS', maximumFractionDigits: 2 });
export const money = (n: number) => fmt.format(n).replace('GHS', 'GH₵').replace(/\s/g, ' ');

export const effectivePrice = (p: Product) =>
  p.salePrice != null && p.salePrice > 0 && p.salePrice < p.price ? p.salePrice : p.price;
export const isOnSale = (p: Product) => effectivePrice(p) < p.price;
export const discountPct = (p: Product) => (isOnSale(p) ? Math.round((1 - effectivePrice(p) / p.price) * 100) : 0);
export const totalStock = (p: Product) => p.sizes.reduce((s, x) => s + Math.max(0, x.stock), 0);
export const inStock = (p: Product) => totalStock(p) > 0;

/** Strips tags/control chars from text before it is put into URLs or messages. */
export const sanitize = (s: string) => s.replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f]/g, '').trim();
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
