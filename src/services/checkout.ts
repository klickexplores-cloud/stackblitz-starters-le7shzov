const configured = import.meta.env.VITE_CHECKOUT_WORKER_URL?.trim();
export const checkoutUrl = (() => {
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (url.href !== url.origin + '/' || url.username || url.password) return null;
    if (url.protocol === 'https:' || import.meta.env.VITE_FIREBASE_USE_EMULATORS === 'true' && url.hostname === '127.0.0.1' && url.protocol === 'http:') {
      return url.origin;
    }
  } catch { /* Invalid configuration keeps checkout disabled. */ }
  return null;
})();

export interface CheckoutLine {
  productId: string;
  size: string;
  colour: string;
  quantity: number;
}
export interface Quote {
  lines: (CheckoutLine & { name: string; unit: number; imageId: string })[];
  subtotal: number;
  fee: number;
  total: number;
  zone: string;
  zoneLabel: string;
  version: string;
}
export interface GuestOrder {
  reference: string;
  payment: 'pending' | 'paid' | 'review' | 'cancelled' | 'expired' | 'failed';
  fulfillment: string;
  initialization: 'ready' | 'attempting' | 'uncertain';
  released: boolean;
  authorization: string | null;
  total: number;
  cancelRequested: boolean;
  expiresAt: number;
  purchased?: CheckoutLine[];
}
export interface DeliveryZone { id: string; label: string }

export const checkoutSessionKey = 'klick-checkout-guest';
export const newGuestToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');

export class CheckoutRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function checkoutRequest<T>(path: string, body?: object, token?: string): Promise<T> {
  if (!checkoutUrl) throw new Error('Secure checkout is currently unavailable.');
  const response = await fetch(checkoutUrl + path, {
    method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new CheckoutRequestError(typeof data?.error === 'string' ? data.error : 'Checkout could not be reached.', response.status);
  return data as T;
}

export function goToPaystack(value: string) {
  const url = new URL(value);
  if (url.origin !== 'https://checkout.paystack.com' || url.username || url.password) throw new Error('The secure payment link could not be verified.');
  window.location.assign(url.href);
}
