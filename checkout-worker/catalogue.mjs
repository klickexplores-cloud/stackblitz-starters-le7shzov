import { MediaError as CheckoutError } from '../media-worker/firebase.mjs';

export const identifier = (value) => typeof value === 'string' && /^(?!\.{1,2}$|__)[A-Za-z0-9._~-]{1,150}$/.test(value);
export const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
export const maxTotal = 5_000_000;
const stockLimit = 999999;
const clean = (input, max) => typeof input === 'string' && input.length <= max && !/[\u0000-\u001f\u007f]/.test(input) ? input.trim() : '';
const unavailable = () => new CheckoutError(409, 'Some selections are no longer available. Review your cart and try again.');
export const hash = async (value) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))]
  .map((byte) => byte.toString(16).padStart(2, '0')).join('');

export function contact(input) {
  const name = clean(input?.name, 100), email = clean(input?.email, 254).toLowerCase();
  const address = clean(input?.address, 220), city = clean(input?.city, 80), notes = clean(input?.notes ?? '', 250);
  const rawPhone = clean(input?.phone, 32);
  const digits = rawPhone.replace(/[ .()-]/g, '');
  const phone = /^0[2-5]\d{8}$/.test(digits) ? '+233' + digits.slice(1) : digits;
  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\+[1-9]\d{7,14}$/.test(phone)
    || address.length < 5 || city.length < 2 || input?.notes && !notes) {
    throw new CheckoutError(422, 'Enter a valid name, email, phone number and Ghana delivery address.');
  }
  return { name, email, phone, address, city, notes };
}

function pesewas(value) {
  const rounded = Math.round(value * 100);
  if (typeof value !== 'number' || !integer(rounded, 1, maxTotal) || Math.abs(value * 100 - rounded) > 0.000001) throw unavailable();
  return rounded;
}

function stockRows(product) {
  const { sizes, colours, variantStock = [] } = product;
  if (!Array.isArray(sizes) || sizes.length > 8 || !Array.isArray(colours) || colours.length > 6
    || !Array.isArray(variantStock) || variantStock.length > 12
    || sizes.some((row) => !clean(row?.label, 50) || !integer(row?.stock, 0, stockLimit))
    || colours.some((row) => !clean(row?.name, 60))
    || variantStock.some((row) => !sizes.some(({ label }) => label === row?.size)
      || !colours.some(({ name }) => name === row?.colour) || !integer(row?.stock, 0, stockLimit))) throw unavailable();
  if (new Set(sizes.map(({ label }) => label)).size !== sizes.length
    || new Set(colours.map(({ name }) => name)).size !== colours.length
    || new Set(variantStock.map(({ size, colour }) => JSON.stringify([size, colour]))).size !== variantStock.length) throw unavailable();
  return { sizes, colours, variantStock };
}

function pool(rows, size, colour) {
  const shared = rows.sizes.find(({ label }) => label === size);
  if (!shared) throw unavailable();
  if (!rows.variantStock.some((row) => row.size === size)) return shared;
  const variant = rows.variantStock.find((row) => row.size === size && row.colour === colour);
  if (!variant) throw unavailable();
  return variant;
}

export function moveStock(record, lines, direction) {
  const next = structuredClone(record);
  const rows = stockRows(next);
  for (const line of lines) {
    const entry = pool(rows, line.size, line.colour);
    const stock = entry.stock + direction * line.quantity;
    if (!integer(stock, 0, stockLimit)) throw unavailable();
    entry.stock = stock;
  }
  return next;
}

export const town = (name) => clean(name, 80).normalize('NFKD').toLowerCase().replace(/[\p{M} .’'_-]/gu, '');

export async function priceCart(store, input) {
  if (!Array.isArray(input?.lines) || !integer(input.lines.length, 1, 10) || !identifier(input.zone)) {
    throw new CheckoutError(422, 'Choose a delivery zone and review your cart. Checkout supports up to ten item lines.');
  }
  const picks = input.lines.map((item) => {
    if (!identifier(item?.productId) || !clean(item?.size, 50) || !integer(item.quantity, 1, 10)
      || typeof item.colour !== 'string' || item.colour !== clean(item.colour, 60)) throw unavailable();
    return { productId: item.productId, size: item.size, colour: item.colour, quantity: item.quantity };
  });
  const ids = [...new Set(picks.map(({ productId }) => productId))];
  if (ids.length > 3 || sum(picks.map((item) => item.quantity)) > 20) {
    throw new CheckoutError(422, 'Test checkout supports up to three products and twenty pieces per order.');
  }
  // Read the global revision first. Every zone write advances it in the same batch.
  const revision = await store.get('checkout_config/zones');
  const page = await store.list('checkout_zones', undefined, { limit: 30 });
  const city = town(input.city);
  const matches = page.records.filter(({ data }) => data.enabled === true &&
    Array.isArray(data.cities) && data.cities.some((name) => town(name) === city));
  const zone = matches[0], delivery = zone?.data;
  if (!revision || page.cursor || !city || matches.length !== 1 || zone.id !== input.zone || delivery.cities.length > 12
    || delivery?.enabled !== true || !clean(delivery.label, 70) || !integer(delivery.fee, 0, maxTotal)
    || !integer(delivery.freeAbove, 0, maxTotal)) {
    throw new CheckoutError(422, 'Delivery to this location needs confirmation from our team.');
  }
  const products = await Promise.all(ids.map((id) => store.get('products/' + id)));
  const lines = picks.map((item) => {
    const product = products[ids.indexOf(item.productId)]?.data;
    if (product?.status !== 'published' || !clean(product.name, 150)) throw unavailable();
    const rows = stockRows(product);
    if (item.colour && !rows.colours.some(({ name }) => name === item.colour)) throw unavailable();
    pool(rows, item.size, item.colour);
    let unit = pesewas(product.price);
    if (product.salePrice != null && product.salePrice !== 0) {
      const sale = pesewas(product.salePrice);
      if (sale < unit) unit = sale;
    }
    return { ...item, name: product.name, imageId: identifier(product.imageIds?.[0]) ? product.imageIds[0] : '', unit };
  });
  for (const product of products) moveStock(product.data, lines.filter(({ productId }) => productId === product.id), -1);
  const subtotal = sum(lines.map(({ unit, quantity }) => unit * quantity));
  const fee = delivery.freeAbove && subtotal >= delivery.freeAbove ? 0 : delivery.fee;
  const total = subtotal + fee;
  if (!integer(total, 1, maxTotal)) throw new CheckoutError(422, 'Contact us to place an order of this value.');
  const quote = { lines, subtotal, fee, total, currency: 'GHS', zone: input.zone, zoneLabel: delivery.label };
  return { quote, version: await hash(JSON.stringify(quote)), products, zone, revision };
}

const sum = (values) => values.reduce((total, value) => total + value, 0);
