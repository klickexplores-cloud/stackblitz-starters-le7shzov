import type { CartLine, Product } from '../types';

type StockProduct = Pick<Product, 'sizes' | 'colours' | 'variantStock'>;

export function stockFor(product: StockProduct, size: string, colour?: string): number {
  const shared = product.sizes.find((option) => option.label === size)?.stock ?? 0;
  if (colour !== undefined && !product.colours.some(({ name }) => name === colour) && (product.colours.length || colour)) return 0;
  const variants = product.variantStock?.filter((option) => option.size === size);
  if (!variants?.length) return shared;
  if (colour === undefined) return variants.reduce((total, option) => total + option.stock, 0);
  return variants.find((option) => option.colour === colour)?.stock ?? 0;
}

export function sharesStock(product: StockProduct, size: string) {
  return !product.variantStock?.some((option) => option.size === size);
}

export function needsCartColour(product: StockProduct, size: string, colour?: string) {
  return !sharesStock(product, size) && !product.colours.some(({ name }) => name === colour);
}

export function cartStockFor(product: StockProduct, size: string, colour?: string) {
  if (needsCartColour(product, size, colour)) return 0;
  return stockFor(product, size, colour || undefined);
}

export function remainingFor(lines: CartLine[], product: Product, size: string, colour?: string, exclude?: string) {
  const used = lines.reduce((count, line) => count + (line.key !== exclude && line.productId === product.id
    && line.size === size && (sharesStock(product, size) || line.colour === colour)
    && cartStockFor(product, size, line.colour) > 0 ? line.qty : 0), 0);
  return Math.max(0, cartStockFor(product, size, colour) - used);
}
