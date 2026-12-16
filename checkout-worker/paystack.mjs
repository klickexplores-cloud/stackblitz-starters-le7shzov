import { MediaError } from '../media-worker/firebase.mjs';

const encoder = new TextEncoder();
export const referenceFormat = /^klick-[a-f0-9]{32}$/;
export function hostedUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://checkout.paystack.com' && !url.username && !url.password && url.pathname.length > 1 ? url.href : null;
  } catch { return null; }
}

export class PaystackTest {
  constructor(env, fetcher = fetch) {
    if (!env.PAYSTACK_TEST_SECRET?.startsWith('sk_test_')) throw new MediaError(503, 'Test checkout is unavailable.');
    this.secret = env.PAYSTACK_TEST_SECRET;
    this.callback = new URL('/checkout/return', env.CHECKOUT_STOREFRONT_ORIGIN).href;
    this.fetcher = fetcher;
  }

  async request(path, body) {
    let scope = 'outage';
    try {
      const response = await this.fetcher('https://api.paystack.co/transaction/' + path, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { Authorization: 'Bearer ' + this.secret, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      // A request-specific rejection is ambiguous. No HTTP code proves
      // absence of a payment, and there is no merchant-specific classifier.
      if ([400,404,422].includes(response.status)) scope = 'ambiguous';
      const result = await response.json();
      if (response.ok && result.status === true && result.data) return result.data;
    } catch { /* A provider timeout leaves the attempt pending for reconciliation. */ }
    throw Object.assign(new MediaError(503, 'Payment provider confirmation is temporarily unavailable.'), { scope });
  }

  async initialize(order) {
    const result = await this.request('initialize', {
      reference: order.reference, amount: order.quote.total, currency: 'GHS', email: order.contact.email,
      callback_url: this.callback, channels: ['card', 'mobile_money'],
    });
    const url = hostedUrl(result.authorization_url);
    if (!url || result.reference !== order.reference) throw new MediaError(503, 'The payment session could not be confirmed.');
    return url;
  }

  verify(reference) { return this.request('verify/' + encodeURIComponent(reference)); }
}

export async function verifySignature(headers, bytes, env, now) {
  const modern = headers.get('paystack-signature');
  let signatures, keys, message;
  if (modern !== null) {
    if (env.PAYSTACK_TIMESTAMPED_SIGNATURE_CONFIRMED !== 'true') return false;
    const fields = /^t=(\d{10}),(v1=[a-fA-F0-9]{128}(?:,v1=[a-fA-F0-9]{128}){0,2})$/.exec(modern);
    if (!fields || Math.abs(now - Number(fields[1]) * 1000) > 300_000) return false;
    signatures = fields[2].split(',').map((entry) => entry.slice(3));
    keys = [env.PAYSTACK_WEBHOOK_SECRET, env.PAYSTACK_PREVIOUS_WEBHOOK_SECRET];
    const prefix = encoder.encode(fields[1] + '.');
    message = new Uint8Array(prefix.length + bytes.length);
    message.set(prefix);
    message.set(bytes, prefix.length);
  } else {
    const legacy = headers.get('x-paystack-signature');
    if (env.PAYSTACK_ALLOW_LEGACY_SIGNATURE !== 'true' || !/^[a-fA-F0-9]{128}$/.test(legacy ?? '')) return false;
    signatures = [legacy];
    keys = [env.PAYSTACK_TEST_SECRET];
    message = bytes;
  }
  let matched = false;
  for (const secret of keys.filter((value) => typeof value === 'string' && value.length >= 16)) {
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['verify']);
    for (const signature of signatures) {
      const buffer = new Uint8Array(signature.match(/../g).map((pair) => Number.parseInt(pair, 16)));
      matched = await crypto.subtle.verify('HMAC', key, buffer, message) || matched;
    }
  }
  return matched;
}
