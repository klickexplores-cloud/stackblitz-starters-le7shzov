import { MediaError } from '../media-worker/firebase.mjs';
import { CheckoutFirestore } from '../checkout-worker/firebase.mjs';
import { FakeMediaDatabase } from './media-fake.mjs';

export const stockProduct = {
  slug: 'checkout-jacket', name: 'Checkout jacket', status: 'published', price: 120, salePrice: 100.25,
  imageIds: ['browser-front'], sizes: [{ label: 'M', stock: 1 }], colours: [{ name: 'Black', hex: '#000000' }],
};
export const deliveryZone = { label: 'Accra', cities: ['accra'], fee: 1500, freeAbove: 0, enabled: true };
export const deliveryContact = { name: 'Synthetic Shopper', email: 'synthetic@example.test', phone: '0240000000', address: 'Test Lane 1', city: 'Accra' };
export const purchase = {
  lines: [{ productId: 'checkout-jacket', size: 'M', colour: 'Black', quantity: 1 }], zone: 'accra', city: 'Accra', contact: deliveryContact,
};
export const guestKey = () => crypto.randomUUID().replaceAll('-', '').repeat(2);

export class FakePaystack {
  attempts = new Map();
  initializeCalls = 0;
  failVerification = false;
  failInitialization = false;
  async initialize(order) {
    this.initializeCalls++;
    if (this.failInitialization) throw new MediaError(503, 'Simulated initialization outage.');
    this.attempts.set(order.reference, {
      paid_at: new Date(order.createdAt).toISOString(), domain: 'test', reference: order.reference, amount: order.quote.total, currency: 'GHS', status: 'pending', id: this.initializeCalls,
    });
    return 'https://checkout.paystack.com/' + order.reference;
  }
  async verify(reference) {
    if (!this.attempts.has(reference) && !this.failVerification) throw Object.assign(new Error('Synthetic missing reference'), { scope:'unknown-reference' });
    if (this.failVerification) throw new MediaError(503, 'Simulated verification outage.');
    return this.attempts.get(reference);
  }
  result(reference, fields) { Object.assign(this.attempts.get(reference), fields); }
}

export class FakeCheckoutDatabase extends FakeMediaDatabase {
  constructor() {
    super();
    this.seed('products/checkout-jacket', stockProduct);
    this.seed('checkout_config/zones', { revision: 1 });
    this.seed('checkout_zones/accra', deliveryZone);
  }
  async commit(writes) {
    for (const { path, previous } of writes) {
      if (previous?.updateTime !== this.records.get(path)?.updateTime) throw new MediaError(409, 'Concurrent change.');
    }
    for (const { path, data, verify, mask } of writes) {
      if (!verify) this.seed(path, mask ? { ...this.records.get(path).data, ...data } : data);
    }
  }
  async list(path, token, options) {
    this.roles.set('fixture', true);
    return super.list(path, 'fixture', options);
  }
  async attest(path, data) { await this.commit([{ path, data }]); }
  async due(collection, now, limit, field = 'nextAt', cursor, details = false) {
    return [...this.records.values()].filter((row) => row.path.startsWith(collection + '/') && row.data[field] <= now)
      .map(({id,data}) => ({id,at:data[field]}))
      .filter(r => !cursor || r.at > cursor.at || r.at === cursor.at && r.id > cursor.id)
      .sort((a,b) => a.at-b.at || (a.id < b.id ? -1 : 1)).slice(0,limit).map(r => details ? r : r.id);
  }
}

export function checkoutEmulator(env) {
  if (!env.FIREBASE_PROJECT_ID.startsWith('demo-')) throw new Error('Synthetic checkout requires a demo project.');
  return new CheckoutFirestore(env, (input, init) => {
    const url = new URL(input);
    if (url.hostname === 'firestore.googleapis.com') return fetch('http://127.0.0.1:8181' + url.pathname + url.search, init);
    if (url.hostname === 'identitytoolkit.googleapis.com') {
      return fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com' + url.pathname + url.search, init);
    }
    throw new Error('Unexpected checkout endpoint.');
  });
}
