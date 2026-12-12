import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useContent } from './ContentContext';
import { effectivePrice } from '../lib/format';
import type { CartLine, Product } from '../types';

const KEY = 'kec.cart.v1';
export interface DetailedLine extends CartLine { product: Product; unit: number; maxQty: number }

interface Ctx {
  lines: DetailedLine[];
  count: number;
  subtotal: number;
  add: (p: Product, size: string, colour: string, qty: number) => void;
  setQty: (key: string, qty: number) => void;
  remove: (key: string) => void;
  clear: () => void;
}
const CartCtx = createContext<Ctx | null>(null);

const load = (): CartLine[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((l) => l && typeof l.key === 'string' && l.qty > 0) : [];
  } catch { return []; }
};

export function CartProvider({ children }: { children: ReactNode }) {
  const { products, reads } = useContent();
  const [raw, setRaw] = useState<CartLine[]>(load);

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(raw)); } catch { /* storage unavailable */ } }, [raw]);

  // Always price from live product data — a cart line never keeps a stale price, and
  // lines whose product was unpublished/deleted are dropped once content has loaded.
  const lines = useMemo<DetailedLine[]>(() => {
    const out: DetailedLine[] = [];
    for (const l of raw) {
      const product = products.find((p) => p.id === l.productId);
      if (!product) continue;
      const maxQty = product.sizes.find((s) => s.label === l.size)?.stock ?? 0;
      out.push({ ...l, product, unit: effectivePrice(product), maxQty });
    }
    return out;
  }, [raw, products]);

  useEffect(() => {
    if (reads.products !== 'success') return;
    setRaw((r) => (r.some((l) => !products.find((p) => p.id === l.productId)) ? r.filter((l) => products.find((p) => p.id === l.productId)) : r));
  }, [reads.products, products]);

  const add = useCallback((p: Product, size: string, colour: string, qty: number) => {
    const key = `${p.id}|${size}|${colour}`;
    const max = p.sizes.find((s) => s.label === size)?.stock ?? 0;
    setRaw((r) => {
      const ex = r.find((l) => l.key === key);
      if (ex) return r.map((l) => (l.key === key ? { ...l, qty: Math.min(max, l.qty + qty) } : l));
      return [...r, { key, productId: p.id, size, colour, qty: Math.min(max, qty) }];
    });
  }, []);
  const setQty = useCallback((key: string, qty: number) =>
    setRaw((r) => r.flatMap((l) => (l.key !== key ? [l] : qty <= 0 ? [] : [{ ...l, qty }]))), []);
  const remove = useCallback((key: string) => setRaw((r) => r.filter((l) => l.key !== key)), []);
  const clear = useCallback(() => setRaw([]), []);

  const value = useMemo<Ctx>(() => ({
    lines, add, setQty, remove, clear,
    count: lines.reduce((n, l) => n + l.qty, 0),
    subtotal: lines.reduce((n, l) => n + l.qty * l.unit, 0),
  }), [lines, add, setQty, remove, clear]);

  return <CartCtx.Provider value={value}>{children}</CartCtx.Provider>;
}

export function useCart() {
  const c = useContext(CartCtx);
  if (!c) throw new Error('useCart must be used inside <CartProvider>');
  return c;
}
