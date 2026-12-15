import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMediaHandler } from '../media-worker/worker.mjs';
import { CloudinaryImages, maxBytes } from '../media-worker/cloudinary.mjs';
import { MediaError, MediaFirestore } from '../media-worker/firebase.mjs';
import { readBody, inventoryReferences } from '../media-worker/library.mjs';
import { privateDeliveryVerified, verifyPrivateDelivery } from '../media-worker/private-proof.mjs';
import { FakeCloudinary, FakeMediaDatabase, png } from './media-fake.mjs';

const origin = 'https://admin.example.test';
const details = { name: 'Synthetic image', alt: 'Synthetic sample', folder: 'Test studio' };
const file = { ...details, mime: 'image/png', bytes: png.length };

function setup() {
  const database = new FakeMediaDatabase(), provider = new FakeCloudinary();
  let time = Date.now();
  let enabled = true;
  const env = { MEDIA_ALLOWED_ORIGINS: origin, FIREBASE_PROJECT_ID: 'demo-klick-media' };
  const worker = createMediaHandler({ database, provider, now: () => time, privateVerified: () => enabled });
  const call = (path, method = 'GET', body, token = 'administrator', requestOrigin = origin) => worker(new Request(origin + path, {
    method, headers: {
      Origin: requestOrigin, ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body && { 'Content-Type': method === 'PUT' ? 'image/png' : 'application/json' }),
    }, ...(body instanceof ReadableStream ? { duplex: 'half' } : {}), body: method === 'PUT' ? body : body === undefined ? undefined : JSON.stringify(body),
  }), env);
  const grant = async (input = file) => {
    const result = await call('/grant', 'POST', input);
    assert.equal(result.status, 201, await result.clone().text());
    return result.json();
  };
  const upload = async (input = file) => {
    const reservation = await grant(input);
    const response = await call('/upload/' + reservation.grant, 'PUT', png);
    assert.equal(response.status, 201, await response.clone().text());
    return response.json();
  };
  const publish = async (item) => {
    const response = await call('/publish/' + item.id, 'POST', { revision: item.revision });
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  return { database, provider, call, grant, upload, publish, setEnabled: (value) => { enabled = value; }, advance: (ms) => { time += ms; } };
}

test('media endpoints reject missing roles, revoked sessions and unapproved origins', async () => {
  const { call, grant, database, provider } = setup();
  assert.equal((await call('/library', 'GET', undefined, null)).status, 401);
  assert.equal((await call('/grant', 'POST', file, 'ordinary')).status, 403);
  assert.equal((await call('/grant', 'POST', file, 'administrator', 'https://unapproved.test')).status, 403);
  const reserved = await grant();
  database.roles.set('administrator', false);
  assert.equal((await call('/upload/' + reserved.grant, 'PUT', png)).status, 403);
  assert.equal(provider.uploads, 0);
});

test('private delivery gate blocks grant creation, previews and publication', async () => {
  const { call, setEnabled, upload, provider } = setup();
  const record = await upload();
  setEnabled(false);
  assert.equal((await call('/grant', 'POST', file)).status, 503);
  assert.equal((await call('/preview/' + record.id)).status, 503);
  assert.equal((await call('/publish/' + record.id, 'POST', { revision: record.revision })).status, 503);
  assert.equal(provider.uploads, 1);
});

test('expired, cross-user and replayed grants cannot reach the provider', async () => {
  const { call, grant, advance, provider } = setup();
  const expired = await grant();
  advance(301_000);
  assert.equal((await call('/upload/' + expired.grant, 'PUT', png)).status, 409);
  const issued = await grant();
  assert.equal((await call('/upload/' + issued.grant, 'PUT', png, 'other-admin')).status, 404);
  const attempts = await Promise.all([call('/upload/' + issued.grant, 'PUT', png), call('/upload/' + issued.grant, 'PUT', png)]);
  assert.deepEqual(attempts.map((response) => response.status).sort(), [201, 409]);
  assert.equal(provider.uploads, 1);
});

test('browser declarations cannot bypass format, size or raster header limits', async () => {
  const { call, grant, provider } = setup();
  assert.equal((await call('/grant', 'POST', { ...file, mime: 'image/svg+xml' })).status, 422);
  assert.equal((await call('/grant', 'POST', { ...file, bytes: maxBytes + 1 })).status, 422);
  for (const payload of [Buffer.alloc(png.length, 7), png.subarray(0, 40), Buffer.from(png)]) {
    if (payload.length === png.length && payload[0] === 137) payload.writeUInt32BE(100_000, 16);
    const reserved = await grant({ ...file, bytes: payload.length });
    assert.equal((await call('/upload/' + reserved.grant, 'PUT', payload)).status, 422);
  }
  const reserved = await grant();
  assert.equal((await call('/upload/' + reserved.grant, 'PUT', Buffer.alloc(maxBytes + 1))).status, 413);
  assert.equal(provider.uploads, 0);
});

test('forged metadata and interrupted uploads never produce a published or draft record', async () => {
  const { call, grant, database, provider } = setup();
  for (const override of [{ public_id: 'forged' }, { type: 'upload' }, { width: 10000 }, { bytes: maxBytes + 1 }]) {
    provider.reshape = override;
    const reserved = await grant();
    assert.equal((await call('/upload/' + reserved.grant, 'PUT', png)).status, 422);
    assert.equal(await database.get('media_library/' + reserved.id), null);
    assert.equal(await database.get('media/' + reserved.id), null);
  }
  provider.reshape = undefined;
  provider.fail = true;
  const interrupted = await grant();
  assert.equal((await call('/upload/' + interrupted.grant, 'PUT', png)).status, 502);
  assert.equal((await call('/upload/' + interrupted.grant, 'PUT', png)).status, 409);
  assert.equal((await database.get('media_upload_grants/' + interrupted.grant)).data.state, 'failed');
});

test('publication preserves the Firestore ID while a replacement and rollback retain old provider files', async () => {
  const { database, upload, publish, call, provider } = setup();
  const first = await upload();
  assert.equal(await database.get('media/' + first.id), null);
  const thumbnail = await call('/preview/' + first.id);
  assert.equal(thumbnail.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await thumbnail.arrayBuffer()), png);
  const published = await publish(first);
  const original = (await database.get('media/' + first.id)).data;
  const replacement = await upload({ ...file, id: first.id, revision: published.revision });
  assert.equal(replacement.id, first.id);
  assert.deepEqual((await database.get('media/' + first.id)).data, original);
  assert.equal((await call('/publish/' + first.id, 'POST', { revision: published.revision })).status, 409);
  const next = await publish(replacement);
  assert.notEqual((await database.get('media/' + first.id)).data.url, original.url);
  const reset = await call('/rollback/' + first.id, 'POST', { revision: next.revision });
  assert.equal(reset.status, 200, await reset.clone().text());
  assert.equal((await database.get('media/' + first.id)).data.url, original.url);
  assert.equal(provider.assets.size, 4);
});

test('conflicting replacements keep the currently published reference unchanged', async () => {
  const { database, upload, publish, call, grant } = setup();
  const live = await publish(await upload());
  const original = (await database.get('media/' + live.id)).data.url;
  const input = { ...file, id: live.id, revision: live.revision };
  const first = await grant(input);
  const second = await grant(input);
  const results = await Promise.all([first, second].map(({ grant: key }) => call('/upload/' + key, 'PUT', png)));
  assert.deepEqual(results.map((response) => response.status).sort(), [201, 409]);
  assert.equal((await database.get('media/' + live.id)).data.url, original);
});

test('deletion review checks published, draft and archived references and never destroys the file', async () => {
  const { database, upload, publish, call, provider } = setup();
  const live = await publish(await upload());
  for (const [path, data] of [
    ['products/product', { imageIds: [live.id] }],
    ['page_drafts/info', { blocks: JSON.stringify([{ type: 'image', mediaId: live.id }]) }],
    ['homepage_archives/revision', { sections: { old: { config: { mediaId: live.id } } } }],
    ['site_settings_revisions/revision', { previous: { brandMedia: { favicon: live.id } } }],
  ]) {
    database.seed(path, data);
    const blocked = await call('/delete-request/' + live.id, 'POST', { revision: live.revision });
    assert.equal(blocked.status, 409);
    database.records.delete(path);
  }
  const requested = await call('/delete-request/' + live.id, 'POST', { revision: live.revision });
  assert.equal(requested.status, 200);
  assert.equal((await database.get('media/' + live.id)).data.selectable, false);
  assert.equal((await call('/grant', 'POST', { ...file, id: live.id, revision: live.revision + 1 })).status, 409);
  assert.equal((await call('/cancel-deletion/' + live.id, 'POST', { revision: live.revision + 1 })).status, 200);
  assert.equal((await database.get('media/' + live.id)).data.selectable, true);
  assert.equal(provider.assets.size, 2);
});

test('staging evidence requires successful signed delivery and denial of unsigned originals and derivatives', async () => {
  const { provider, upload } = setup();
  const record = await upload();
  const env = {
    CLOUDINARY_API_SECRET: 'synthetic', CLOUDINARY_CLOUD_NAME: provider.cloud, CLOUDINARY_MEDIA_PREFIX: 'fixtures',
    CLOUDINARY_API_KEY: '123456789', FIREBASE_API_KEY: 'fixture-key', FIREBASE_PROJECT_ID: 'demo-proof',
    FIREBASE_MEDIA_WRITER_EMAIL: 'writer@example.test', MEDIA_ALLOWED_ORIGINS: origin, MEDIA_ENVIRONMENT: 'staging',
    MEDIA_PROOF_SIGNING_KEY: 'local-synthetic-signing-material-only',
    MEDIA_WORKER_DEPLOYMENT: 'staging-release-example-001', MEDIA_DELIVERY_POLICY: 'authenticated-originals-and-derivatives-v2',
  };
  const now = Date.now();
  let probes = 0;
  const evidence = await verifyPrivateDelivery(env, provider, record.pending.publicId, async () => {
    probes++;
    return new Response(null, { status: 404 });
  }, now);
  assert.equal(probes, 16);
  assert.equal(await privateDeliveryVerified({ ...env, CLOUDINARY_PRIVATE_PROOF: evidence }, now), true);
  assert.equal(await privateDeliveryVerified({ ...env, CLOUDINARY_PRIVATE_PROOF: evidence, CLOUDINARY_MEDIA_PREFIX: 'other' }, now), false);
  assert.equal(await privateDeliveryVerified({ ...env, CLOUDINARY_PRIVATE_PROOF: evidence }, now + 7 * 86_400_000), false);
  assert.equal(await privateDeliveryVerified(env, now), false);
  for (const [key, value] of Object.entries({
    FIREBASE_PROJECT_ID: 'other-project', MEDIA_ENVIRONMENT: 'production', MEDIA_WORKER_DEPLOYMENT: 'other-release-example-002',
    MEDIA_ALLOWED_ORIGINS: 'https://other.example.test', CLOUDINARY_API_KEY: '98765', CLOUDINARY_API_SECRET: 'rotated-local-secret', MEDIA_DELIVERY_POLICY: 'other',
  })) assert.equal(await privateDeliveryVerified({ ...env, [key]: value, CLOUDINARY_PRIVATE_PROOF: evidence }, now), false, key);
  await assert.rejects(verifyPrivateDelivery(env, provider, record.pending.publicId,
    async () => new Response(png, { status: 200 }), now), /not conclusively denied/);
});

test('Firebase checks the signed token through the pinned project and reads the current role each time', async () => {
  const token = 'synthetic.token.bytes';
  let role = true;
  const auth = new MediaFirestore({ FIREBASE_PROJECT_ID: 'demo-klick-media', FIREBASE_API_KEY: 'test-key' }, async (url, request) => {
    const target = new URL(url);
    if (target.hostname === 'identitytoolkit.googleapis.com') {
      assert.equal(target.searchParams.get('key'), 'test-key');
      assert.equal(JSON.parse(request.body).idToken, token);
      return Response.json({ users: [{ localId: 'administrator' }] });
    }
    assert.equal(target.pathname, '/v1/projects/demo-klick-media/databases/(default)/documents/administrators/administrator');
    assert.equal(request.headers.Authorization, 'Bearer ' + token);
    return Response.json({ name: 'root/documents/administrators/administrator', fields: { role: { booleanValue: role } } });
  });
  assert.equal(await auth.administrator(token), 'administrator');
  role = false;
  await assert.rejects(auth.administrator(token), /active administrator/);
});

test('provider requests use signed fixed parameters and trust only an authenticated lookup', async () => {
  const cloud = 'klick-example';
  const secret = 'synthetic-provider-secret';
  const key = '123456789';
  const id = 'fixture/drafts/' + crypto.randomUUID();
  const seen = [];
  const provider = new CloudinaryImages({
    CLOUDINARY_CLOUD_NAME: cloud, CLOUDINARY_MEDIA_PREFIX: 'fixture', CLOUDINARY_API_KEY: key, CLOUDINARY_API_SECRET: secret,
  }, async (url, request) => {
    seen.push(url);
    if (request.method === 'POST') {
      assert.equal(request.body.get('type'), 'authenticated');
      assert.equal(request.body.get('overwrite'), 'false');
      assert.equal(request.body.get('allowed_formats'), 'jpg,jpeg,png,webp');
      assert.equal(request.body.get('public_id'), id);
      assert.match(request.body.get('signature'), /^[0-9a-f]{64}$/);
      assert.equal(request.body.get('api_secret'), null);
      return Response.json({ public_id: 'forged-upload-response' });
    }
    assert.equal(request.headers.Authorization, 'Basic ' + btoa(key + ':' + secret));
    return Response.json({
      public_id: id, asset_id: crypto.randomUUID(), type: 'authenticated', resource_type: 'image',
      format: 'png', version: 1, width: 1, height: 1, bytes: png.length,
    });
  });
  const asset = await provider.upload(id, 'authenticated', png, 'png');
  assert.equal(asset.publicId, id);
  assert.equal(seen.length, 2);
  assert.throws(() => provider.publicUrl(asset), /Draft images/);
});

test('migration dry run exports stable IDs and original URLs without changing storage', async () => {
  const { database, call, provider } = setup();
  database.seed('media/legacy-photo', { status: 'published', name: 'Legacy', url: 'https://example.test/original.png' });
  database.seed('media/bundled-photo', { status: 'published', name: 'Bundled', url: 'data:image/png;base64,eA==' });
  database.seed('media_upload_grants/abandoned', { state: 'failed', id: 'legacy-photo', issuedAt: 1 });
  const before = structuredClone(database.records);
  const response = await call('/inventory');
  assert.equal(response.status, 200);
  const preview = await response.json();
  assert.equal(preview.writes, 0);
  assert.equal(preview.items[0].originalUrl, 'https://example.test/original.png');
  assert.equal(preview.items[1].action, 'keep-bundled');
  assert.equal(preview.orphanCandidates[0].grant, 'abandoned');
  assert.deepEqual(database.records, before);
  assert.equal(provider.assets.size, 0);
});

test('publication commits approval before delivery and recovers after provider and final commit failures', async () => {
  const { database, provider, upload, call, publish } = setup();
  const record = await upload();
  const path = '/publish/' + record.id;
  const revision = { revision: record.revision };
  const commit = database.commit.bind(database);
  database.commit = async (writes) => {
    if (writes.some(({ data }) => data.action === 'publication-approved')) throw new Error('Approval storage interrupted.');
    return commit(writes);
  };
  assert.equal((await call(path, 'POST', revision)).status, 503);
  assert.equal(provider.uploads, 1);
  assert.equal(await database.get('media/' + record.id), null);
  database.commit = commit;
  provider.fail = true;
  assert.equal((await call(path, 'POST', revision)).status, 502);
  const approved = await database.get('media_library/' + record.id);
  assert.ok(approved.data.approval);
  assert.equal(await database.get('media/' + record.id), null);
  assert.equal((await call('/edit/' + record.id, 'POST', { ...details, ...revision })).status, 409);
  provider.fail = false;
  const confirmPublic = provider.confirmPublic.bind(provider);
  provider.confirmPublic = async () => { throw new MediaError(502, 'Delivery is not yet available.'); };
  assert.equal((await call(path, 'POST', revision)).status, 502);
  assert.equal(await database.get('media/' + record.id), null);
  provider.confirmPublic = confirmPublic;
  database.commit = async (writes) => {
    if (writes.some(({ data }) => data.action === 'published')) throw new Error('Final storage interrupted.');
    return commit(writes);
  };
  assert.equal((await call(path, 'POST', revision)).status, 503);
  assert.equal(await database.get('media/' + record.id), null);
  assert.equal([...provider.assets.values()].filter((asset) => asset.type === 'upload').length, 1);
  database.commit = commit;
  const published = await publish(record);
  assert.equal((await publish(record)).revision, published.revision);
  assert.equal(provider.assets.size, 2);
  assert.equal([...database.records.values()].filter(({ data }) => data.action === 'publication-approved').length, 1);
});

test('revocation prevents provider work, competing publication finishes once and a failed replacement keeps live media', async () => {
  const { database, provider, upload, call, publish } = setup();
  const record = await upload();
  const path = '/publish/' + record.id;
  const revision = { revision: record.revision };
  const privateImage = provider.privateImage.bind(provider);
  provider.privateImage = async (...args) => {
    const image = await privateImage(...args);
    database.roles.set('administrator', false);
    return image;
  };
  assert.equal((await call(path, 'POST', revision)).status, 403);
  assert.equal(provider.assets.size, 1);
  assert.equal(await database.get('media/' + record.id), null);
  provider.privateImage = privateImage;
  database.roles.set('administrator', true);
  const concurrent = await Promise.all([call(path, 'POST', revision), call(path, 'POST', revision, 'other-admin')]);
  assert.ok(concurrent.some(({ status }) => status === 200));
  const live = await publish(record);
  assert.equal(live.revision, record.revision + 1);
  assert.equal(provider.assets.size, 2);
  assert.equal([...database.records.values()].filter(({ data }) => data.action === 'published').length, 1);
  const old = await database.get('media/' + record.id);
  const replacement = await upload({ ...file, id: record.id, revision: live.revision });
  provider.fail = true;
  assert.equal((await call(path, 'POST', { revision: replacement.revision })).status, 502);
  assert.deepEqual(await database.get('media/' + record.id), old);
});

test('upload deadlines, interrupted bodies and concurrent reservations prevent extra provider transfers', async () => {
  const { provider, database, call, grant, advance } = setup();
  const waitForClaim = async (key) => {
    for (let n = 0; n < 40; n++) {
      if ((await database.get('media_upload_grants/' + key)).data.state === 'processing') return;
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.fail('The transfer did not reserve a slot.');
  };
  const transfer = async () => {
    const { grant: key } = await grant();
    let controller;
    const body = new ReadableStream({ start(stream) { controller = stream; } });
    const result = call('/upload/' + key, 'PUT', body);
    await waitForClaim(key);
    return { controller, result };
  };
  const first = await transfer(), second = await transfer();
  const third = await grant();
  assert.equal((await call('/upload/' + third.grant, 'PUT', png)).status, 429);
  advance(301_000);
  first.controller.enqueue(png);
  first.controller.close();
  second.controller.error(new Error('Synthetic network disconnect.'));
  assert.equal((await first.result).status, 408);
  assert.equal((await second.result).status, 400);
  assert.equal(provider.uploads, 0);
  await transfer().then(async ({ controller, result }) => {
    controller.enqueue(png);
    controller.close();
    assert.equal((await result).status, 201);
  });
  let cancelled = false;
  const stalled = new ReadableStream({ pull() {}, cancel() { cancelled = true; } });
  await assert.rejects(readBody({ headers: new Headers(), body: stalled }, 32, { deadline: Date.now() + 25 }), { status: 408 });
  assert.equal(cancelled, true);
});

test('revision checks reject both an outdated edit and replacement directly at the Worker', async () => {
  const { upload, call } = setup();
  const original = await upload();
  const url = '/edit/' + original.id;
  const current = await call(url, 'POST', { ...details, revision: original.revision }, 'other-admin');
  assert.equal(current.status, 200);
  assert.equal((await call(url, 'POST', { ...details, revision: original.revision })).status, 409);
  assert.equal((await call('/grant', 'POST', { ...file, id: original.id, revision: original.revision })).status, 409);
});

test('legacy HTML and Cloudinary derivatives count as references and oversized scans fail closed', async () => {
  const { database } = setup();
  const url = 'https://res.cloudinary.com/klick-review/image/upload/v12/studio/photo.jpg';
  database.seed('pages/legacy', { body: '<img src="' + url + '?source=legacy&amp;width=180">' });
  database.seed('page_publication_archives/old/versions/1', {
    body: '<picture><source srcset="https://res.cloudinary.com/klick-review/image/upload/c_fill,w_320/v12/studio/photo.webp 320w"></picture>',
  });
  assert.deepEqual(await inventoryReferences(database, 'administrator', 'legacy-photo', url), [
    'pages/legacy', 'page_publication_archives/old/versions/1',
  ]);
  for (let i = 0; i < 650; i++) database.seed('products/fixture-' + i, {});
  await assert.rejects(inventoryReferences(database, 'administrator', 'legacy-photo', url), { status: 409 });
});
