import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useContent } from './ContentContext';
import { effectivePrice } from '../lib/format';
import { cartStockFor, needsCartColour, remainingFor } from '../lib/productStock';
import type { CartLine, Product } from '../types';

const KEY = 'kec.cart.v1';
export interface DetailedLine extends CartLine { product?: Product; unit: number; maxQty: number; issue?: string; colourChoices: { name: string; available: number }[] }

interface Ctx {
  lines: DetailedLine[];
  count: number;
  subtotal: number;
  add: (p: Product, size: string, colour: string, qty: number) => void;
  setColour: (key: string, colour: string) => void;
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

  const lines = useMemo<DetailedLine[]>(() => raw.map((line) => {
    const product = products.find((entry) => entry.id === line.productId);
    const stock = product ? cartStockFor(product, line.size, line.colour) : 0;
    const maxQty = product ? remainingFor(raw, product, line.size, line.colour, line.key) : 0;
    let issue: string | undefined;
    if (reads.products !== 'success') issue = 'Waiting to verify availability.';
    else if (!product) issue = 'This product is currently unavailable.';
    else if (needsCartColour(product, line.size, line.colour)) issue = 'Choose an available colour for this size.';
    else if (stock <= 0) issue = 'This size or colour is currently unavailable.';
    else if (line.qty > maxQty) issue = 'Reduce the selected quantities to match available stock.';
    const colourChoices = product && issue && reads.products === 'success' && product.sizes.some(({ label }) => label === line.size)
      ? product.colours.map(({ name }) => ({ name, available: remainingFor(raw, product, line.size, name, line.key) })) : [];
    return { ...line, product, unit: product ? effectivePrice(product) : 0, maxQty, issue, colourChoices };
  }), [raw, products, reads.products]);

  const add = useCallback((p: Product, size: string, colour: string, qty: number) => {
    const key = `${p.id}|${size}|${colour}`;
    if (reads.products !== 'success' || !Number.isInteger(qty) || qty <= 0) return;
    setRaw((current) => {
      const existing = current.find((line) => line.productId === p.id && line.size === size && (line.colour ?? '') === colour);
      const requested = (existing?.qty ?? 0) + qty;
      if (remainingFor(current, p, size, colour, existing?.key) < requested) return current;
      if (existing) return current.map((line) => line.key === existing.key ? { ...line, qty: requested } : line);
      const newKey = current.some((line) => line.key === key) ? crypto.randomUUID() : key;
      return [...current, { key: newKey, productId: p.id, name: p.name, size, colour, qty }];
    });
  }, [reads.products]);
  const setQty = useCallback((key: string, qty: number) => {
    if (!Number.isInteger(qty) || qty < 0) return;
    setRaw((current) => current.flatMap((line) => {
      if (line.key !== key) return [line];
      if (qty === 0) return [];
      if (qty <= line.qty) return [{ ...line, qty }];
      const product = products.find((entry) => entry.id === line.productId);
      return reads.products === 'success' && product && remainingFor(current, product, line.size, line.colour, key) >= qty
        ? [{ ...line, qty }] : [line];
    }));
  }, [products, reads.products]);
  const setColour = useCallback((key: string, colour: string) => {
    if (reads.products !== 'success') return;
    setRaw((current) => current.map((line) => {
      if (line.key !== key) return line;
      const product = products.find((entry) => entry.id === line.productId);
      if (!product || !product.colours.some(({ name }) => name === colour)
        || remainingFor(current, product, line.size, colour, key) < line.qty) return line;
      return { ...line, colour };
    }));
  }, [products, reads.products]);
  const remove = useCallback((key: string) => setRaw((r) => r.filter((l) => l.key !== key)), []);
  const clear = useCallback(() => setRaw([]), []);

  const value = useMemo<Ctx>(() => ({
    lines, add, setQty, setColour, remove, clear,
    count: lines.reduce((n, l) => n + l.qty, 0),
    subtotal: lines.reduce((n, l) => n + (l.issue ? 0 : l.qty * l.unit), 0),
  }), [lines, add, setQty, setColour, remove, clear]);

  return <CartCtx.Provider value={value}>{children}</CartCtx.Provider>;
}

export function useCart() {
  const c = useContext(CartCtx);
  if (!c) throw new Error('useCart must be used inside <CartProvider>');
  return c;
}
