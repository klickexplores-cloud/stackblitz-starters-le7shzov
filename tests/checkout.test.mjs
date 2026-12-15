import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Orders } from '../checkout-worker/orders.mjs';
import { PaystackTest, verifySignature } from '../checkout-worker/paystack.mjs';
import { createCheckoutWorker } from '../checkout-worker/worker.mjs';
import { FakeCheckoutDatabase, FakePaystack, guestKey, purchase, stockProduct } from './checkout-fake.mjs';

const host = 'https://checkout.example.test';
const config = {
  CHECKOUT_MODE: 'test', PAYSTACK_TIMESTAMPED_SIGNATURE_CONFIRMED: 'true', CHECKOUT_STOREFRONT_ORIGIN: host, CHECKOUT_RECOVERY_ENABLED: 'true',
  CHECKOUT_RATE_SECRET: 'synthetic-rate-key-long-enough-for-testing',
  PAYSTACK_TEST_SECRET: 'sk_test_synthetic_not_real', PAYSTACK_WEBHOOK_SECRET: 'synthetic-webhook-test-secret',
};
function setup() {
  let now = Date.now();
  const store = new FakeCheckoutDatabase(), provider = new FakePaystack();
  const orders = new Orders(store, provider, () => now);
  const worker = createCheckoutWorker({ database: store, provider, now: () => now });
  const create = async (key = guestKey(), input = purchase) => {
    const quote = await orders.quote(input);
    return orders.create({ ...input, version: quote.version }, key, 'fixture');
  };
  return { store, provider, orders, worker, create, time: () => now, advance: (ms) => { now += ms; } };
}

test('quotes ignore customer totals, use pesewas and reject stale prices and malformed data', async () => {
  const { orders, store } = setup();
  const quote = await orders.quote({ ...purchase, fee: 0, amount: 1 });
  assert.equal(quote.subtotal, 10025);
  assert.equal(quote.total, 11525);
  await assert.rejects(orders.quote({ ...purchase, city: 'Tamale' }), { status:422 });
  await assert.rejects(orders.create({ ...purchase, version: quote.version,
    contact: { ...purchase.contact, city: 'Tamale' } }, guestKey(), 'fixture'), { status:422 });
  store.seed('products/checkout-jacket', { ...stockProduct, salePrice: 101.25 });
  await assert.rejects(orders.create({ ...purchase, version: quote.version }, guestKey(), 'fixture'), { status: 409 });
  store.seed('products/checkout-jacket', { ...stockProduct, colours: null });
  await assert.rejects(orders.quote(purchase), { status: 409 });
});

test('duplicate checkout and concurrent last-unit requests only initialize one payment', async () => {
  const { orders, store, provider } = setup();
  const quote = await orders.quote(purchase), key = guestKey();
  const body = { ...purchase, version: quote.version };
  const results = await Promise.allSettled([orders.create(body, key, 'fixture'), orders.create(body, guestKey(), 'fixture')]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal((await store.get('products/checkout-jacket')).data.sizes[0].stock, 0);
  assert.equal(provider.initializeCalls, 1);
  if (results[0].status === 'fulfilled') assert.equal((await orders.create(body, key, 'fixture')).reference, results[0].value.reference);
  await assert.rejects(orders.guest(guestKey(), 'status'), { status: 404 });
});

test('colour-specific and shared variants reserve the correct inventory pool', async () => {
  const { orders, store, create } = setup();
  store.seed('products/checkout-jacket', { ...stockProduct, variantStock: [{ size: 'M', colour: 'Black', stock: 1 }] });
  await assert.rejects(orders.quote({ ...purchase, lines: [{ ...purchase.lines[0], colour: '' }] }), { status: 409 });
  await create();
  const product = (await store.get('products/checkout-jacket')).data;
  assert.equal(product.variantStock[0].stock, 0);
  assert.equal(product.sizes[0].stock, 1);
});

test('expiry runs independently of the browser and late success stays out of fulfillment', async () => {
  const { orders, store, provider, advance, create } = setup();
  const key = guestKey(), order = await create(key);
  advance(15 * 60_000);
  provider.failVerification = true;
  await orders.recover();
  assert.equal((await orders.guest(key, 'status')).payment, 'expired');
  assert.equal((await store.get('products/checkout-jacket')).data.sizes[0].stock, 1);
  provider.failVerification = false;
  provider.result(order.reference, { status: 'success' });
  await orders.acceptEvent({ event: 'charge.success', data: { domain:'test', reference: order.reference } });
  await orders.recover();
  const late = await orders.guest(key, 'status');
  assert.equal(late.payment, 'review');
  assert.equal(late.fulfillment, 'unfulfilled');
  assert.equal((await store.get('products/checkout-jacket')).data.sizes[0].stock, 1);
});

test('duplicate signed webhooks are durably queued, retried and verify payment only once', async () => {
  const { worker, provider, store, time, advance, create, orders } = setup();
  const key = guestKey(), order = await create(key);
  const body = JSON.stringify({ event: 'charge.success', data: { reference: order.reference, domain: 'test' } });
  const send = (signature) => worker.fetch(new Request(host + '/webhook', {
    method: 'POST', headers: { 'Paystack-Signature': signature }, body,
  }), config);
  assert.equal((await send('invalid')).status, 401);
  const timestamp = Math.floor(time() / 1000);
  const signature = createHmac('sha512', config.PAYSTACK_WEBHOOK_SECRET).update(timestamp + '.' + body).digest('hex');
  for (let i = 0; i < 2; i++) assert.equal((await send('t=' + timestamp + ',v1=' + signature)).status, 204);
  assert.equal([...store.records.keys()].filter((path) => path.startsWith('checkout_events/')).length, 1);
  provider.failVerification = true;
  await worker.scheduled(null, config);
  assert.equal((await orders.guest(key, 'status')).payment, 'pending');
  provider.failVerification = false;
  provider.result(order.reference, { status: 'success', channel: 'mobile_money' });
  advance(5 * 60_000);
  await worker.scheduled(null, config);
  assert.equal((await orders.guest(key, 'status')).payment, 'paid');
  assert.equal((await store.get('products/checkout-jacket')).data.sizes[0].stock, 0);
  assert.equal((await store.get('checkout_stock/checkout-jacket')).data.count, 0);
  assert.equal((await send('t=' + (timestamp - 601) + ',v1=' + signature)).status, 401);
});

test('a forged callback, invalid currency, mismatched amount or environment cannot confirm an order', async () => {
  for (const mismatched of [{ currency:'USD' }, { amount:1 }, { domain:'live' }]) {
    const { worker, orders, provider, advance, create } = setup();
    const key = guestKey(), order = await create(key);
    const response = await worker.fetch(new Request(host + '/refresh?status=success', {
      method: 'POST', headers: { Origin: host, Authorization: 'Bearer ' + key },
    }), config);
    assert.equal((await response.json()).payment, 'pending');
    advance(60_000);
    provider.result(order.reference, { status: 'success', ...mismatched });
    await orders.recover();
    assert.equal((await orders.guest(key, 'status')).payment, 'review');
  }
});

test('interrupted initialization never starts a second provider payment and the hold expires', async () => {
  const { orders, provider, advance, store, create } = setup();
  const key = guestKey(), quote = await orders.quote(purchase);
  provider.failInitialization = true;
  const result = await create(key);
  assert.equal(result.authorization, null);
  await orders.create({ ...purchase, version: quote.version }, key, 'fixture');
  assert.equal(provider.initializeCalls, 1);
  advance(900_000);
  await orders.recover();
  assert.equal((await store.get('products/checkout-jacket')).data.sizes[0].stock, 1);
});

test('webhook rotation covers exact bytes, explicit legacy compatibility and test-only provider', async () => {
  const data = Buffer.from('{"event":"fixture"}');
  const now = Date.now(), stamp = Math.floor(now / 1000), previous = 'synthetic-rotation-old-secret';
  const digest = createHmac('sha512', previous).update(stamp + '.').update(data).digest('hex');
  const headers = new Headers({ 'Paystack-Signature': 't=' + stamp + ',v1=' + digest });
  assert.equal(await verifySignature(headers, data, { ...config, PAYSTACK_PREVIOUS_WEBHOOK_SECRET: previous }, now), true);
  assert.equal(await verifySignature(headers, Buffer.concat([data, Buffer.from(' ')]), { ...config, PAYSTACK_PREVIOUS_WEBHOOK_SECRET: previous }, now), false);
  const legacy = new Headers({ 'X-Paystack-Signature': createHmac('sha512', config.PAYSTACK_TEST_SECRET).update(data).digest('hex') });
  assert.equal(await verifySignature(legacy, data, config, now), false);
  assert.equal(await verifySignature(legacy, data, { ...config, PAYSTACK_ALLOW_LEGACY_SIGNATURE: 'true' }, now), true);
  assert.throws(() => new PaystackTest({ ...config, PAYSTACK_TEST_SECRET: 'sk_live_synthetic' }), { status: 503 });
  const { worker } = setup();
  assert.equal((await worker.fetch(new Request(host + '/zones', { headers: { Origin: host } }), { ...config, CHECKOUT_MODE: 'live' })).status, 503);
});

test('Paystack REST adapter initializes the frozen cedi amount and pins outbound hosts', async () => {
  const reference = 'klick-' + 'a'.repeat(32);
  const seen = [];
  const adapter = new PaystackTest(config, async (url, options) => {
    seen.push([url, options]);
    return Response.json({ status: true, data: options.method === 'POST'
      ? { reference, authorization_url: 'https://checkout.paystack.com/test' }
      : { reference, currency: 'GHS', status: 'success' } });
  });
  assert.equal(await adapter.initialize({ reference, quote: { total: 11525 }, contact: { email: 'buyer@example.test' } }),
    'https://checkout.paystack.com/test');
  assert.equal((await adapter.verify(reference)).reference, reference);
  assert.deepEqual(seen.map(([url]) => url), [
    'https://api.paystack.co/transaction/initialize', 'https://api.paystack.co/transaction/verify/' + reference,
  ]);
  assert.deepEqual(JSON.parse(seen[0][1].body), {
    reference, amount: 11525, currency: 'GHS', email: 'buyer@example.test',
    callback_url: host + '/checkout/return', channels: ['card', 'mobile_money'],
  });
  assert.ok(seen.every(([, options]) => options.redirect === 'error' && options.headers.Authorization.startsWith('Bearer sk_test_')));
});

test('one Paystack transaction cannot fulfill two orders, and cancellation releases confirmed failures', async () => {
  const { store, provider, orders, advance, create } = setup();
  store.seed('products/checkout-jacket', { ...stockProduct, sizes: [{label:'M',stock:3}] });
  const firstKey = guestKey(), secondKey = guestKey(), thirdKey = guestKey();
  const first = await create(firstKey), second = await create(secondKey), third = await create(thirdKey);
  provider.result(first.reference, { status: 'success', id: 100 });
  provider.result(second.reference, { status: 'success', id: 100 });
  provider.result(third.reference, { status: 'failed' });
  await orders.guest(thirdKey, 'cancel');
  advance(60_000);
  for (let i = 0; i < 3; i++) await orders.recover();
  assert.equal((await orders.guest(firstKey, 'status')).payment, 'paid');
  assert.equal((await orders.guest(secondKey, 'status')).payment, 'review');
  assert.equal((await orders.guest(thirdKey, 'status')).payment, 'cancelled');
  assert.equal((await store.get('products/checkout-jacket')).data.sizes[0].stock, 2);
});

test('new checkouts fail closed when the recovery heartbeat is missing or stale', async () => {
  const { worker, provider, orders, time, advance } = setup();
  const quote = await orders.quote(purchase), env = { ...config, CHECKOUT_ACCEPT_NEW: 'true' };
  const send = () => worker.fetch(new Request(host + '/checkout', { method:'POST', headers: {
    Origin:host, Authorization:'Bearer ' + guestKey(), 'Content-Type':'application/json',
  }, body:JSON.stringify({ ...purchase, version:quote.version }) }), env);
  assert.equal((await send()).status, 503);
  await worker.scheduled(null, env);
  assert.ok(time() > 0);
  advance(180_001);
  assert.equal((await send()).status, 503);
  assert.equal(provider.initializeCalls, 0);
});
