import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMediaHandler } from '../media-worker/worker.mjs';
import { CloudinaryImages, maxBytes } from '../media-worker/cloudinary.mjs';
import { MediaFirestore } from '../media-worker/firebase.mjs';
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
    }, body: method === 'PUT' ? body : body === undefined ? undefined : JSON.stringify(body),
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
  const env = { CLOUDINARY_API_SECRET: 'synthetic', CLOUDINARY_CLOUD_NAME: provider.cloud, CLOUDINARY_MEDIA_PREFIX: 'fixtures' };
  const now = Date.now();
  let probes = 0;
  const evidence = await verifyPrivateDelivery(env, provider, record.pending.publicId, async () => {
    probes++;
    return new Response(null, { status: 404 });
  }, now);
  assert.equal(probes, 12);
  assert.equal(await privateDeliveryVerified({ ...env, CLOUDINARY_PRIVATE_PROOF: evidence }, now), true);
  assert.equal(await privateDeliveryVerified({ ...env, CLOUDINARY_PRIVATE_PROOF: evidence, CLOUDINARY_MEDIA_PREFIX: 'other' }, now), false);
  assert.equal(await privateDeliveryVerified({ ...env, CLOUDINARY_PRIVATE_PROOF: evidence }, now + 31 * 86_400_000), false);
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
