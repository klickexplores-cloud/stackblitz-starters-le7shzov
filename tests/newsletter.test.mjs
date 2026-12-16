import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleSignup, NewsletterIntake } from '../newsletter/worker.mjs';
import { SubscriberWriter } from '../newsletter/firebase.mjs';

const origin = 'https://storefront.example.test';
const email = 'newsletter@example.test';
const secret = 'synthetic IP hashing secret for the test suite';

class MemoryStorage {
  records = new Map();
  alarm = null;
  async get(key) { return this.records.get(key); }
  async put(key, value) {
    if (typeof key === 'string') this.records.set(key, value);
    else for (const [entry, data] of Object.entries(key)) this.records.set(entry, data);
  }
  async delete(key) { this.records.delete(key); }
  async list({ prefix, limit }) {
    return new Map([...this.records].filter(([key]) => key.startsWith(prefix)).slice(0, limit));
  }
  async getAlarm() { return this.alarm; }
  async setAlarm(time) { this.alarm = time; }
  async deleteAlarm() { this.alarm = null; }
  async transaction(callback) { return callback(this); }
}

function setup() {
  const storage = new MemoryStorage();
  const delivery = new NewsletterIntake({ storage }, {});
  delivery.writer = { create: async () => { throw new Error('No synthetic writer installed'); } };
  const env = {
    STOREFRONT_ORIGIN: origin, TURNSTILE_SECRET: 'fixture', IP_HASH_SECRET: secret,
    INTAKE: {
      idFromName: (name) => name,
      get: () => ({ fetch: (url, options) => delivery.fetch(new Request(url, options)) }),
    },
  };
  const verifiedTokens = new Set();
  const verify = async (_url, { body }) => {
    const token = body.get('response');
    const success = !verifiedTokens.has(token) && token.startsWith('pass');
    verifiedTokens.add(token);
    return Response.json({
      success,
      action: token === 'pass-wrong-action' ? 'another-form' : 'newsletter',
      hostname: token === 'pass-wrong-host' ? 'another.example.test' : 'storefront.example.test',
    });
  };
  function submit(token, { address = email, ip = '192.0.2.1', from = origin } = {}) {
    return handleSignup(new Request('https://worker.example.test/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: from, ...(ip ? { 'CF-Connecting-IP': ip } : {}) },
      body: JSON.stringify({ email: address, token }),
    }), env, verify);
  }
  return { storage, delivery, env, submit };
}

test('signup requires a valid origin, verified challenge for this form and an unused token', async () => {
  const { storage, submit } = setup();
  assert.equal((await submit('pass-a', { from: 'https://another.example.test' })).status, 403);
  assert.equal((await submit('pass-a', { ip: null })).status, 403);
  assert.equal((await submit('pass-a', { address: 'missing-address' })).status, 400);
  assert.equal((await submit('pass-a', { address: 'x'.repeat(9000) })).status, 400);
  assert.equal((await submit('invalid')).status, 403);
  assert.equal((await submit('pass-wrong-action')).status, 403);
  assert.equal((await submit('pass-wrong-host')).status, 403);
  assert.equal(await storage.get('pending'), undefined);
  assert.equal((await submit('pass-a')).status, 202);
  assert.equal((await submit('pass-a')).status, 403);
  assert.equal(await storage.get('pending'), 1);
  assert.equal(JSON.stringify(await storage.get('hour')).includes('192.0.2.1'), false);
});

test('duplicate and new submissions receive indistinguishable receipts before delivery', async () => {
  const { storage, delivery, submit } = setup();
  const canonical = new Set();
  let writes = 0;
  delivery.writer = { create: async (address) => { writes++; canonical.add(address); } };
  const first = await submit('pass-1', { address: '  NEWSLETTER@example.test  ' });
  const duplicate = await submit('pass-2');
  assert.deepEqual(
    [duplicate.status, [...duplicate.headers], await duplicate.text()],
    [first.status, [...first.headers], await first.text()],
  );
  assert.equal(writes, 0);
  assert.equal(await storage.get('pending'), 2);
  await delivery.alarm();
  assert.deepEqual([...canonical], [email]);
  assert.equal(await storage.get('pending'), 0);
  assert.equal(await storage.getAlarm(), null);
});

test('delivery retries without exposing backend errors or dropping accepted requests', async () => {
  const { storage, delivery, submit } = setup();
  delivery.writer = { create: async () => { throw new Error('private backend detail'); } };
  assert.equal((await submit('pass-1')).status, 202);
  await delivery.alarm();
  assert.equal(await storage.get('pending'), 1);
  assert.ok(await storage.getAlarm());
  const sent = [];
  delivery.writer = { create: async (address) => { sent.push(address); } };
  await delivery.alarm();
  assert.deepEqual(sent, [email]);
  assert.equal(await storage.get('pending'), 0);
});

test('per-IP and global admission caps apply equally to new and repeated addresses', async () => {
  const { submit, storage } = setup();
  for (let count = 0; count < 5; count++) {
    assert.equal((await submit('pass-' + count)).status, 202);
  }
  assert.equal((await submit('pass-over')).status, 429);
  for (let count = 5; count < 250; count++) {
    assert.equal((await submit('pass-' + count, { ip: '198.51.100.' + count })).status, 202);
  }
  assert.equal((await submit('pass-global-over', { ip: '203.0.113.1' })).status, 429);
  assert.equal(await storage.get('pending'), 250);
  const day = await storage.get('day');
  await storage.put('day', { window: day.window - 1, accepted: day.accepted });
  await storage.put('pending', 750);
  assert.equal((await submit('pass-queue-full', { ip: '203.0.113.1' })).status, 503);
});

test('subscriber delivery uses create-only requests and treats only already-existing records as duplicates', async () => {
  const requests = [];
  const writer = new SubscriberWriter({ FIREBASE_PROJECT_ID: 'demo-newsletter-test' }, async (url, options) => {
    const parsed = new URL(url);
    requests.push([parsed, options]);
    if (parsed.hostname === 'identitytoolkit.googleapis.com') return Response.json({ idToken: 'fixture', expiresIn: '3600' });
    if (requests.length === 2) return Response.json({});
    if (requests.length === 3) return Response.json({ error: { status: 'ALREADY_EXISTS' } }, { status: 409 });
    return Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 });
  });
  await writer.create(email);
  await writer.create(email);
  await assert.rejects(writer.create(email), /subscriber write failed/);
  const [url, options] = requests[1];
  assert.equal(url.searchParams.get('documentId'), email);
  assert.equal(url.pathname, '/v1/projects/demo-newsletter-test/databases/(default)/documents/subscribers');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.authorization, 'Bearer fixture');
});
