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
  assert.equal((await orders.guest(key, 'status')).payment, 'pending');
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
  const first = await create(firstKey); advance(1);
  const second = await create(secondKey), third = await create(thirdKey);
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

const rows = (store, collection) => [...store.records.values()].filter(({path}) => path.startsWith(collection + '/'));
const notification = (reference) => ({event:'charge.success', data:{domain:'test', reference}});

test('eight days offline release stock exactly once without consuming the signed success obligation', async () => {
  const {store, orders, provider, create, advance} = setup();
  const {reference} = await create();
  provider.result(reference, {status:'success'});
  provider.failVerification = true;
  await orders.acceptEvent(notification(reference));
  advance(960000);
  for (const interval of [8 * 86400000, 3600000]) {
    assert.equal((await orders.recover()).healthy, false);
    assert.equal(rows(store,'checkout_events')[0].data.processedAt, undefined);
    assert.equal(rows(store,'checkout_orders')[0].data.payment,'pending');
    assert.equal(rows(store,'products')[0].data.sizes[0].stock,1);
    advance(interval);
  }
  await orders.acceptEvent(notification(reference));
  provider.failVerification = false;
  await orders.recover();
  await orders.acceptEvent(notification(reference));
  assert.equal(rows(store,'checkout_events').length,1);
  assert.equal(rows(store,'checkout_events')[0].data.outcome,'verified_late');
  assert.equal(rows(store,'checkout_orders')[0].data.payment,'review');
  assert.equal(rows(store,'checkout_orders')[0].data.fulfillment,'unfulfilled');
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,1);
});

test('verification survives interruption after evidence and after sale but before event completion', async () => {
  const {store, provider, orders, create, advance} = setup();
  const {reference} = await create();
  provider.result(reference, {status:'success'});
  await orders.acceptEvent(notification(reference));
  const commit = store.commit.bind(store);
  let interrupt = 'sold';
  store.commit = async (writes) => {
    if (writes.some(({data}) => interrupt === 'sold' ? data?.hold === 'sold' : interrupt === 'event' && data?.processedAt)) {
      interrupt = interrupt === 'sold' ? 'event' : '';
      throw Error('interrupted');
    }
    await commit(writes);
  };
  for (let i=0; i<3; i++) { await orders.recover(); advance(300000); }
  assert.equal(rows(store,'checkout_paid').length,1);
  assert.equal(rows(store,'checkout_events')[0].data.outcome,'verified_paid');
  assert.equal(rows(store,'checkout_audit').filter(({data}) => data.action === 'payment-verified').length,1);
  assert.equal(rows(store,'checkout_stock')[0].data.count,0);
});

test('reservation boundary uses paid_at, response time and a current reservation', async () => {
  for (const [elapsed,paid,expected] of [[899999,899999,'paid'],[900000,900000,'review'],[901000,901000,'review'],
    [901000,899000,'review'],[70000,null,'review'],[70000,'bad','review'],[70000,-1,'review'],[70000,71000,'review']]) {
    const {store, provider, orders, create, time, advance} = setup();
    const start = time(), {reference} = await create();
    const verify = provider.verify.bind(provider);
    provider.verify = async (ref) => {
      advance(2000);
      return {...await verify(ref), status:'success', paid_at: typeof paid === 'number' ? new Date(start+paid).toISOString() : paid};
    };
    advance(elapsed-2000);
    await orders.recover();
    assert.equal(rows(store,'checkout_orders')[0].data.payment,expected);
    assert.equal(rows(store,'products')[0].data.sizes[0].stock,expected === 'paid' ? 0 : 1);
  }
});

test('a concurrent cancellation invalidates in-flight approval and late release is idempotent', async () => {
  const {store, provider, orders, create, advance} = setup();
  const key = guestKey(), {reference} = await create(key);
  const row = rows(store,'checkout_orders')[0];
  provider.result(reference, {status:'success'});
  const verify = provider.verify.bind(provider);
  provider.verify = async (ref) => {
    provider.verify = verify;
    await orders.guest(key,'cancel');
    return verify(ref);
  };
  await assert.rejects(orders.reconcile(row.id,true), {status:409});
  advance(900000);
  await Promise.allSettled([orders.recover(),orders.recover()]);
  assert.equal(rows(store,'checkout_orders')[0].data.payment,'review');
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,1);
});

test('persistent release failures close admission without starving independent orders or events', async () => {
  const {store, orders, worker, create, time, advance} = setup();
  store.seed('products/checkout-jacket',{...stockProduct,sizes:[{label:'M',stock:16}]});
  for (let i=0;i<16;i++) {
    const quote = await orders.quote(purchase);
    await orders.create({...purchase,version:quote.version}, guestKey(), 'source'+i);
  }
  const stuck = rows(store,'checkout_orders')[0].path, commit = store.commit.bind(store);
  store.commit = async (writes) => {
    if (writes.some(({path}) => path === stuck)) throw Error('persistent Firestore failure');
    await commit(writes);
  };
  store.seed('checkout_events/stuck',{orderId:'nonexistent',nextAt:time(),attempts:0,receivedAt:time()});
  advance(960000);
  for (let i=0;i<28;i++) {
    await worker.scheduled(null,config);
    const health = (await store.get('checkout_health/current')).data;
    assert.equal(health.healthy,false);
    assert.ok(health.hold <= time());
    advance(60000);
  }
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,15);
  assert.ok(rows(store,'checkout_events')[0].data.attempts > 1);
  store.commit = commit;
  await worker.scheduled(null,config);
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,16);
  assert.equal((await store.get('checkout_health/current')).data.healthy,false);
});

test('concurrent recovery leases and resumption after interrupted Cron', async () => {
  const {store, worker, create, advance} = setup();
  await create();
  advance(960000);
  const due = store.due.bind(store);
  store.due = async () => { throw Error('queue unavailable'); };
  await assert.rejects(worker.scheduled(null,config));
  assert.equal((await store.get('checkout_health/current')).data.healthy,false);
  advance(121000);
  store.due = due;
  await Promise.allSettled([worker.scheduled(null,config),worker.scheduled(null,config)]);
  assert.equal((await store.get('checkout_health/current')).data.healthy,true);
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,1);
});

test('initialization retries only URL persistence and resumes the original session', async () => {
  const {store, provider, orders} = setup();
  const key = guestKey(), input = {...purchase,version:(await orders.quote(purchase)).version};
  const commit = store.commit.bind(store);
  let failures = 2;
  store.commit = async (writes) => {
    if (writes[0].data?.authorization && failures-- > 0) throw Error('connection lost');
    await commit(writes);
  };
  const result = await orders.create(input,key,'fixture');
  assert.equal(result.initialization,'ready');
  assert.ok(result.authorization);
  assert.equal((await orders.create(input,key,'fixture')).authorization,result.authorization);
  assert.equal(provider.initializeCalls,1);
});

test('ambiguous timeout and permanent persistence failure surface for staff and release the hold', async () => {
  for (const timeout of [true,false]) {
    const {store, provider, orders, advance} = setup();
    const key = guestKey(), input = {...purchase,version:(await orders.quote(purchase)).version};
    provider.failInitialization = timeout;
    const commit = store.commit.bind(store);
    store.commit = async (writes) => {
      if (writes[0].data?.authorization) throw Error('unavailable');
      await commit(writes);
    };
    if (timeout) assert.equal((await orders.create(input,key,'fixture')).initialization,'uncertain');
    else await assert.rejects(orders.create(input,key,'fixture'), {status:503});
    advance(960000);
    await orders.recover();
    const result = await orders.create(input,key,'fixture');
    assert.equal(result.initialization,'uncertain');
    assert.equal(result.released,true);
    assert.equal(provider.initializeCalls,1);
  }
});

test('ambiguous normalized towns and concurrent delivery edits fail closed', async () => {
  const {orders,store,provider} = setup();
  const quote = await orders.quote(purchase);
  const zone = rows(store,'checkout_zones')[0].data;
  for (const city of [' ACCRA ','Ac-cra','Áccra','AC CRA']) {
    store.seed('checkout_zones/cheap',{...zone,fee:1,cities:[city]});
    for (const id of ['accra','cheap']) await assert.rejects(orders.quote({...purchase,zone:id}), {status:422});
  }
  store.seed('checkout_zones/cheap',{...zone,enabled:false});
  const attest = store.attest.bind(store);
  store.attest = async (...input) => {
    await attest(...input);
    store.seed('checkout_config/zones',{revision:2});
  };
  await assert.rejects(orders.create({...purchase,version:quote.version},guestKey(),'fixture'),{status:409});
  assert.equal(provider.initializeCalls,0);
});

test('guest access expires, can be revoked, and cannot be restored by replay', async () => {
  for (const revoke of [true,false]) {
    const {orders,store,create,advance} = setup();
    const key = guestKey(), quote = await orders.quote(purchase), order = await create(key);
    const row = rows(store,'checkout_orders')[0];
    if (revoke) store.seed(row.path,{...row.data,revoked:true});
    else advance(86400000);
    for (const token of [key,guestKey(),order.reference]) await assert.rejects(orders.guest(token,'status'),{status:404});
    await assert.rejects(orders.create({...purchase,version:quote.version},key,'fixture'),{status:404});
  }
});

test('present empty or malformed modern signature never permits legacy downgrade', async () => {
  const data = Buffer.from('{}'), env = {...config,PAYSTACK_ALLOW_LEGACY_SIGNATURE:'true'};
  const digest = createHmac('sha512',config.PAYSTACK_TEST_SECRET).update(data).digest('hex');
  for (const modern of ['', 'bad', 't=1,v1='+digest]) {
    assert.equal(await verifySignature(new Headers({'paystack-signature':modern,'x-paystack-signature':digest}),data,env,Date.now()),false);
  }
});

test('unapproved staging, production and wrong Firebase credentials cannot open checkout', async () => {
  const {matchesStage, checkIdentity} = await import('../checkout-worker/isolation.mjs');
  const stage = {project:'isolated-fixture',origin:host,writer:'writer',verifier:'verifier',contract:'timestamped'};
  const env = {...config,FIREBASE_PROJECT_ID:stage.project,CHECKOUT_WRITER_UID:'writer',CHECKOUT_VERIFIER_UID:'verifier',
    FIREBASE_API_KEY:'demo',FIREBASE_CHECKOUT_WRITER_EMAIL:'a',FIREBASE_CHECKOUT_WRITER_PASSWORD:'fixture',
    FIREBASE_CHECKOUT_VERIFIER_EMAIL:'b',FIREBASE_CHECKOUT_VERIFIER_PASSWORD:'fixture',
    CHECKOUT_LIMIT:{limit:()=>{}},CHECKOUT_GLOBAL_LIMIT:{limit:()=>{}}};
  assert.equal(matchesStage(env,stage),true);
  assert.equal(matchesStage(env),false);
  assert.equal(matchesStage({...env,FIREBASE_PROJECT_ID:'klick-executive-collection'},stage),false);
  assert.equal(matchesStage({...env,CHECKOUT_WRITER_UID:'other'},stage),false);
  const token = 'x.'+btoa(JSON.stringify({sub:'writer',aud:stage.project,iss:'https://securetoken.google.com/'+stage.project}))+'.x';
  assert.throws(()=>checkIdentity(token,stage.project,'verifier'));
  assert.throws(()=>checkIdentity(token,'other','writer'));
  assert.equal((await createCheckoutWorker().fetch(new Request(host+'/zones'),env)).status,503);
});

test('catalogue admission is bounded before zone, quote or reservation fan-out', async () => {
  const {admitCatalogue} = await import('../checkout-worker/worker.mjs');
  const {store,time} = setup();
  for (let i=0;i<179;i++) await admitCatalogue(store,time());
  const last = await Promise.allSettled([admitCatalogue(store,time()),admitCatalogue(store,time())]);
  assert.equal(last.filter(({status}) => status==='fulfilled').length,1);
  await assert.rejects(admitCatalogue(store,time()),{status:429});
  await admitCatalogue(store,time()+86400000);
});

test('manual escalation never consumes a conflicting success event or permits later fulfillment', async () => {
  const {orders, provider, create, advance, store} = setup();
  const {reference} = await create();
  provider.result(reference,{status:'failed'});
  await orders.acceptEvent(notification(reference));
  await orders.recover();
  assert.equal(rows(store,'checkout_events')[0].data.processedAt,undefined);
  assert.equal(rows(store,'checkout_orders')[0].data.payment,'review');
  provider.result(reference,{status:'success'});
  advance(180000);
  await orders.recover();
  assert.equal(rows(store,'checkout_events')[0].data.outcome,'verified_late');
  assert.equal(rows(store,'checkout_orders')[0].data.hold,'released');
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,1);
});

async function startCheckout(worker,orders,key=guestKey()) {
  const {version}=await orders.quote(purchase);
  return worker.fetch(new Request(host+'/checkout',{method:'POST',headers:{
    Origin:host,Authorization:'Bearer '+key,'Content-Type':'application/json',
  },body:JSON.stringify({...purchase,version})}),{...config,CHECKOUT_ACCEPT_NEW:'true'});
}

test('nine days of missing initialization preserve the reference, reopen admission and detect later payment',async()=>{
  const {store,provider,orders,worker,advance,create,time}=setup();
  store.seed('products/checkout-jacket',{...stockProduct,sizes:[{label:'M',stock:4}]});
  provider.failInitialization=true;
  const first=await create();
  provider.failInitialization=false;
  const created=time();
  for(let i=0;i<9*1440;i++){
    advance(60000);
    await worker.scheduled(null,config);
    if(i===14) {
      const health=rows(store,'checkout_health')[0].data;
      assert.equal(health.released,1);
      assert.equal(health.initializationExceptions,1);
      assert.equal(health.verifiedPayments,0);
    }
  }
  assert.equal(rows(store,'checkout_orders')[0].data.hold,'released');
  assert.equal(rows(store,'checkout_orders')[0].data.exception,'reference-unconfirmed');
  assert.equal(rows(store,'checkout_health')[0].data.healthy,true);
  for(let i=0;i<2;i++) assert.equal((await startCheckout(worker,orders)).status,201);
  assert.equal(provider.initializeCalls,3);
  provider.attempts.set(first.reference,{domain:'test',status:'success',id:9900,amount:first.total,currency:'GHS',
    reference:first.reference,paid_at:new Date(created+60000).toISOString()});
  await orders.acceptEvent(notification(first.reference));
  await worker.scheduled(null,config);
  assert.equal(rows(store,'checkout_events')[0].data.outcome,'verified_late');
  assert.equal(rows(store,'checkout_health')[0].data.verifiedLate,1);
  assert.equal(rows(store,'checkout_orders')[0].data.payment,'review');
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,2);
});

test('guest verification closes admission before I/O and stale generation cannot reserve',async()=>{
  const {store,provider,orders,worker,advance,create}=setup();
  store.seed('products/checkout-jacket',{...stockProduct,sizes:[{label:'M',stock:4}]});
  const key=guestKey();
  await create(key);
  await worker.scheduled(null,config);
  const previous=await store.get('checkout_health/current');
  const quote=await orders.quote(purchase);
  advance(61000);
  let finish;
  const pending=new Promise(resolve=>{finish=resolve;});
  let entered;
  const ready=new Promise(resolve=>{entered=resolve;});
  provider.verify=async()=>{entered();await pending;throw Error('transport offline');};
  const attempt=orders.guest(key,'refresh');
  await ready;
  await worker.scheduled(null,config);
  assert.equal((await startCheckout(worker,orders)).status,503);
  await assert.rejects(orders.create({...purchase,version:quote.version},guestKey(),'x',previous),{status:409});
  finish(); await attempt;
  assert.equal((await startCheckout(worker,orders)).status,503);
  assert.equal(provider.initializeCalls,1);
  advance(121000);
  await worker.scheduled(null,config);
  const health=rows(store,'checkout_health')[0].data;
  assert.equal(health.deferred,1);
  assert.equal(health.verificationFailures,1);
  assert.equal(health.verifiedPayments,0);
  assert.equal(health.healthy,false);
});

test('failed health write prevents verification and interruption leaves admission closed',async()=>{
  const {store,provider,orders,worker,advance,create}=setup();
  const key=guestKey();
  await create(key);await worker.scheduled(null,config);advance(61000);
  const commit=store.commit.bind(store);
  let hits=0;
  provider.verify=async()=>{hits++;throw Error('connection lost');};
  store.commit=async()=>{throw Error('cannot fence');};
  await assert.rejects(orders.guest(key,'refresh'));
  assert.equal(hits,0);
  store.commit=async writes=>{
    if(writes.some(w=>w.path.startsWith('checkout_orders/')))throw Error('cannot record fault');
    return commit(writes);
  };
  await assert.rejects(orders.guest(key,'refresh'));
  assert.equal(rows(store,'checkout_health')[0].data.healthy,false);
});

test('48 recovery cycles reach reservation thirteen past twelve permanently unwritable anchors',async()=>{
  const {store,orders,advance,worker}=setup();
  store.seed('products/checkout-jacket',{...stockProduct,sizes:[{label:'M',stock:13}]});
  for(let i=0;i<13;i++){
    await orders.create({...purchase,version:(await orders.quote(purchase)).version},guestKey(),'shopper'+i);
    advance(1);
  }
  const blocked=new Set(rows(store,'checkout_orders').slice(0,12).map(r=>r.path));
  const commit=store.commit.bind(store);
  store.commit=async writes=>{
    if(writes.some(w=>blocked.has(w.path)))throw Error('row locked');
    return commit(writes);
  };
  advance(900000);
  let reached=0;
  for(let i=1;i<=48;i++){
    await worker.scheduled(null,config);
    if(!reached && rows(store,'checkout_orders')[12].data.hold==='released')reached=i;
    assert.equal(rows(store,'checkout_health')[0].data.healthy,false);
    advance(60000);
  }
  assert.ok(reached>0 && reached<=13);
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,1);
  assert.equal(rows(store,'checkout_stock')[0].data.count,12);
  console.log('Thirteenth release cycle',reached);
});

test('notification cursor passes poison records and retries after failed checkpoint, wrap and deletion',async()=>{
  const {store,orders,provider,advance,time,worker,create}=setup();
  for(let i=0;i<18;i++){
    store.seed('checkout_events/poison-'+i,{orderId:'missing',receivedAt:time(),watchAt:time(),nextAt:time(),attempts:0});
    advance(1);
  }
  const {reference}=await create();
  await orders.acceptEvent(notification(reference));
  provider.result(reference,{status:'success'});
  const commit=store.commit.bind(store);
  let interrupt=true;
  store.commit=async writes=>{
    if(interrupt && writes[0].data?.cursors){interrupt=false;throw Error('cursor write failed');}
    if(writes[0].path.startsWith('checkout_events/poison'))throw Error('quarantined event');
    await commit(writes);
  };
  await assert.rejects(worker.scheduled(null,config));
  assert.equal(rows(store,'checkout_health')[0].data.healthy,false);
  advance(121000);
  await worker.scheduled(null,config);
  const cursor=rows(store,'checkout_health')[0].data.cursors.events;
  store.records.delete('checkout_events/'+cursor.id);
  store.seed('checkout_events/newer',{orderId:'missing',receivedAt:time(),watchAt:time(),nextAt:time(),attempts:0});
  for(let i=0;i<24;i++){advance(60000);await worker.scheduled(null,config);}
  assert.equal(rows(store,'checkout_events').filter(r=>r.data.processedAt).length,1);
  assert.ok((await store.get('checkout_events/newer')).data.attempts>0);
});

test('stale Cron completion cannot overwrite a newer closed generation',async()=>{
  const {store,worker,advance,orders,create,provider}=setup();
  const key=guestKey();await create(key);advance(60000);
  const due=store.due.bind(store);
  let release,signal;
  const stop=new Promise(r=>{release=r;}),started=new Promise(r=>{signal=r;});
  store.due=async(...args)=>{store.due=due;signal();await stop;return due(...args);};
  const cron=worker.scheduled(null,config);
  await started;advance(121000);provider.failVerification=true;
  await orders.guest(key,'refresh');
  release();await assert.rejects(cron,{status:409});
  assert.equal(rows(store,'checkout_health')[0].data.healthy,false);
});

test('all exported routes and Cron remain disabled regardless of environment flags',async()=>{
  const {default:locked}=await import('../checkout-worker/worker.mjs');
  const env={...config,CHECKOUT_ACCEPT_NEW:'true',FIREBASE_PROJECT_ID:'klick-executive-collection'};
  for(const path of ['zones','quote','checkout','status','cancel','refresh','webhook']){
    for(const method of ['GET','POST','OPTIONS'])assert.equal((await locked.fetch(new Request(host+'/'+path,{method}),env)).status,503);
  }
  await locked.scheduled(null,env);
});

test('measure idle work and draining a simultaneous 24-order reservation backlog',async()=>{
  const {store,worker,advance,orders,time}=setup();
  let reads=0,writes=0,queries=0;
  for(const name of ['get','due','commit']) {
    const original=store[name].bind(store);
    store[name]=async(...args)=>{
      const value=await original(...args);
      if(name==='get')reads++;
      if(name==='due'){queries++;reads+=Math.max(1,value.length);}
      if(name==='commit')writes+=args[0].filter(w=>!w.verify).length;
      return value;
    };
  }
  await worker.scheduled(null,config);
  console.log('Idle simulated reads including empty queries, writes, queries',reads,writes,queries);
  store.seed('products/checkout-jacket',{...stockProduct,sizes:[{label:'M',stock:24}]});
  const first=time();
  for(let i=0;i<24;i++){
    await orders.create({...purchase,version:(await orders.quote(purchase)).version},guestKey(),'buyer-'+i);
    advance(1);
  }
  advance(900000);reads=0;writes=0;queries=0;
  let runs=0,maxReads=0,maxWrites=0,closed=false;
  while(runs<48){
    const before=reads,start=writes;
    await worker.scheduled(null,config);runs++;
    maxReads=Math.max(maxReads,reads-before);maxWrites=Math.max(maxWrites,writes-start);
    const health=rows(store,'checkout_health')[0].data;
    if(health.healthy)break;
    closed=true;
    advance(60000);
  }
  assert.ok(closed && runs<=24);
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,24);
  assert.equal(rows(store,'checkout_stock')[0].data.count,0);
  console.log('Simulated 24-order drain',JSON.stringify({runs,reads,writes,queries,maxReads,maxWrites,
    maxOverdueMs:time()-first-900000,maxQueueAgeMs:time()-first-60000}));
});

test('recovery resumes after interruption immediately after a durable page checkpoint',async()=>{
  const {store,worker,advance,orders}=setup();
  store.seed('products/checkout-jacket',{...stockProduct,sizes:[{label:'M',stock:5}]});
  for(let i=0;i<4;i++){
    await orders.create({...purchase,version:(await orders.quote(purchase)).version},guestKey(),'buyer-'+i);
    advance(1);
  }
  advance(910000);
  const commit=store.commit.bind(store);
  store.commit=async writes=>{
    await commit(writes);
    if(writes[0].data?.cursors)throw Error('interrupted after checkpoint');
  };
  await assert.rejects(worker.scheduled(null,config));
  store.commit=commit;
  advance(121000);
  await worker.scheduled(null,config);
  assert.equal(rows(store,'checkout_orders')[1].data.hold,'released');
  for(let i=0;i<6;i++){advance(60000);await worker.scheduled(null,config);}
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,5);
});

test('a scheduled transaction investigation remains discoverable without permanently blocking other buyers',async()=>{
  const {store,worker,advance,provider,orders,create}=setup();
  provider.failInitialization=true;
  const {reference}=await create();
  await orders.acceptEvent(notification(reference));
  for(let i=0;i<60;i++){advance(60000);await worker.scheduled(null,config);}
  assert.equal(rows(store,'checkout_health')[0].data.healthy,true);
  assert.ok(rows(store,'checkout_events')[0].data.nextAt<Number.MAX_SAFE_INTEGER);
  assert.equal(rows(store,'checkout_events')[0].data.processedAt,undefined);
  assert.equal(rows(store,'checkout_orders')[0].data.payment,'pending');
});

test('review notification outages pause admission through backoff without consuming the investigation', async () => {
  const {store,worker,advance,provider,orders,create,time} = setup();
  const {reference} = await create();
  provider.result(reference,{status:'failed'});
  await orders.acceptEvent(notification(reference));
  const tick = async ms => { advance(ms); await worker.scheduled(null,config); };
  await tick(0);
  const current = () => rows(store,'checkout_orders')[0].data;
  const health = () => rows(store,'checkout_health')[0].data;
  const event = () => rows(store,'checkout_events')[0].data;
  const original = current();
  assert.equal(original.exception,'success-event-conflicts-with-verification');
  provider.failVerification = true;
  for (const delay of [120000,240000,480000]) {
    await tick(delay);
    assert.equal(health().healthy,false);
    assert.equal(health().verificationFailures,1);
    assert.equal(health().deferred,1);
    assert.equal(health().verifiedPayments,0);
    assert.equal(current().lastAttempt,time());
    assert.equal(current().payment,'review');
    assert.equal(current().exceptionAt,original.exceptionAt);
    assert.equal(current().exception,original.exception);
    assert.equal(event().processedAt,undefined);
    assert.equal((await startCheckout(worker,orders)).status,503);
  }
  await tick(60000);
  assert.equal(health().healthy,false);
  assert.equal(provider.initializeCalls,1);
  provider.failVerification = false;
  provider.result(reference,{status:'pending'});
  await tick(event().nextAt-time());
  assert.equal(health().healthy,true);
  assert.equal(current().exception,original.exception);
  assert.equal(event().processedAt,undefined);
  provider.result(reference,{status:'success'});
  await tick(event().nextAt-time());
  assert.equal(event().outcome,'verified_late');
  assert.equal(current().hold,'released');
  assert.equal(rows(store,'products')[0].data.sizes[0].stock,1);
});

test('a recovered routine poll clears only the temporary retry marker and preserves stock and audit',async()=>{
  const {store,worker,advance,provider,create,orders,time} = setup();
  const {reference} = await create();
  const order = () => rows(store,'checkout_orders')[0].data;
  const history = rows(store,'checkout_audit');
  provider.failVerification = true;
  advance(60000);
  await worker.scheduled(null,config);
  assert.equal(order().exception,'verification-retry');
  provider.failVerification = false;
  advance(order().nextAt-time());
  await worker.scheduled(null,config);
  assert.equal(order().exception,'');
  assert.equal(order().exceptionAt,Number.MAX_SAFE_INTEGER);
  assert.equal(order().faultAt,Number.MAX_SAFE_INTEGER);
  assert.equal(order().payment,'pending');
  assert.equal(order().hold,'held');
  assert.deepEqual(rows(store,'checkout_audit'),history);
  await orders.acceptEvent(notification(reference));
  await worker.scheduled(null,config);
  assert.equal(order().exception,'notification-pending');
  provider.failVerification = true;
  advance(60000);
  await worker.scheduled(null,config);
  assert.equal(order().exception,'notification-pending');
  provider.failVerification = false;
  advance(order().expiresAt-time());
  await worker.scheduled(null,config);
  assert.equal(order().hold,'released');
  assert.equal(order().exception,'notification-pending');
  assert.equal(rows(store,'checkout_events')[0].data.processedAt,undefined);
});

test('success notifications after failure or cancellation block admission during outages and never resell stock',async()=>{
  for (const cancel of [false,true]) {
    const {store,worker,advance,provider,orders,create} = setup();
    const key = guestKey();
    const {reference} = await create(key);
    if (cancel) await orders.guest(key,'cancel');
    provider.result(reference,{status:'failed'});
    advance(60000);
    await worker.scheduled(null,config);
    const current = () => rows(store,'checkout_orders')[0].data;
    assert.equal(current().payment,cancel ? 'cancelled' : 'failed');
    await orders.acceptEvent(notification(reference));
    provider.failVerification = true;
    await worker.scheduled(null,config);
    assert.equal(rows(store,'checkout_health')[0].data.verificationFailures,1);
    assert.equal((await startCheckout(worker,orders)).status,503);
    assert.equal(current().nextAt,Number.MAX_SAFE_INTEGER);
    provider.failVerification = false;
    provider.result(reference,{status:'success'});
    advance(120000);
    await worker.scheduled(null,config);
    assert.equal(current().payment,'review');
    assert.equal(current().hold,'released');
    assert.equal(rows(store,'products')[0].data.sizes[0].stock,1);
    assert.equal(rows(store,'checkout_events')[0].data.outcome,'verified_late');
    assert.equal(rows(store,'checkout_health')[0].data.healthy,true);
  }
});
