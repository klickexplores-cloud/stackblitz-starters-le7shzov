import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore,
  query, setDoc, setLogLevel, updateDoc, where,
} from 'firebase/firestore';
import { createServer } from 'vite';

setLogLevel('silent');

const projectId = 'demo-klick-phase1-rules';
const host = '127.0.0.1';
const port = 8181;
const apps = [];
function client(uid) {
  const app = initializeApp({ projectId }, uid ?? 'guest');
  apps.push(app);
  const database = getFirestore(app);
  connectFirestoreEmulator(database, host, port, uid ? { mockUserToken: { sub: uid } } : {});
  return database;
}

const guest = client();
const admin = client('approved');
const customer = client('customer');
const stringRole = client('string-role');
const denied = (operation) => assert.rejects(operation, { code: 'permission-denied' });
const endpoint = `http://${host}:${port}/v1/projects/${projectId}/databases/(default)/documents`;

async function fixture(path, fields) {
  const response = await fetch(`${endpoint}/${path}`, {
    method: 'PATCH',
    headers: { authorization: 'Bearer owner', 'content-type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  assert.ok(response.ok, await response.text());
}

after(async () => {
  await Promise.all(apps.map(deleteApp));
});

test('Firestore rules and starter import in the isolated emulator', async (t) => {
  const clear = await fetch(`http://${host}:${port}/emulator/v1/projects/${projectId}/databases/(default)/documents`, { method: 'DELETE' });
  assert.ok(clear.ok, await clear.text());
  await fixture('administrators/approved', { role: { booleanValue: true } });
  await fixture('administrators/string-role', { role: { stringValue: 'true' } });
  await fixture('customers/customer', { email: { stringValue: 'private@example.test' } });
  await fixture('orders/private', { email: { stringValue: 'private@example.test' } });

  await t.test('UID roles cannot be enumerated, edited, or self-assigned', async () => {
    assert.equal((await getDoc(doc(admin, 'administrators/approved'))).data().role, true);
    assert.equal((await getDoc(doc(customer, 'administrators/customer'))).exists(), false);
    await denied(getDoc(doc(customer, 'administrators/approved')));
    await denied(getDoc(doc(guest, 'administrators/approved')));
    await denied(getDocs(collection(admin, 'administrators')));
    await denied(setDoc(doc(customer, 'administrators/customer'), { role: true }));
    await denied(updateDoc(doc(admin, 'administrators/string-role'), { role: true }));
    await denied(deleteDoc(doc(admin, 'administrators/approved')));
    await denied(setDoc(doc(stringRole, 'products/blocked'), { status: 'published' }));
  });

  await t.test('all storefront queries return only published data and only admins write', async () => {
    const paths = ['site_settings', 'categories', 'products', 'homepage_sections', 'media', 'pages'];
    for (const path of paths) {
      const publishedId = path === 'site_settings' ? 'main' : 'visible-fixture';
      const published = doc(admin, path, publishedId);
      const publicQuery = query(collection(guest, path), where('status', '==', 'published'));
      assert.equal((await getDocs(publicQuery)).size, 0);
      await setDoc(published, { status: 'published', marker: 'preserve' });
      await setDoc(doc(admin, path, 'draft-fixture'), { status: 'draft' });
      await denied(setDoc(doc(admin, path, 'no-status'), { marker: 'invalid' }));
      await denied(setDoc(doc(customer, path, 'rejected'), { status: 'published' }));
      await denied(updateDoc(doc(guest, path, publishedId), { marker: 'changed' }));
      await denied(deleteDoc(doc(customer, path, publishedId)));
      await denied(getDoc(doc(guest, path, 'draft-fixture')));
      await denied(getDocs(collection(guest, path)));
      assert.deepEqual((await getDocs(publicQuery)).docs.map((record) => record.id), [publishedId]);
      assert.ok((await getDoc(doc(admin, path, 'draft-fixture'))).exists());
      await updateDoc(doc(admin, path, 'draft-fixture'), { marker: 'updated' });
      if (path !== 'site_settings') await deleteDoc(published);
    }
  });

  await t.test('private information and unknown paths deny client access', async () => {
    for (const database of [guest, customer, admin]) {
      for (const path of ['customers/customer', 'orders/private', 'site_settings/main/private/notes', 'unknown/path']) {
        await denied(getDoc(doc(database, path)));
        await denied(setDoc(doc(database, path), { status: 'published' }));
      }
    }
  });

  await t.test('newsletter writes are validated and duplicate submissions are idempotent', async () => {
    const email = 'person@example.test';
    const subscriber = doc(guest, 'subscribers', email);
    await setDoc(subscriber, { email, source: 'website' }, { merge: true });
    await setDoc(subscriber, { email, source: 'website' }, { merge: true });
    await denied(updateDoc(subscriber, { source: 'tampered' }));
    await denied(deleteDoc(subscriber));
    await denied(setDoc(doc(guest, 'subscribers/wrong-id'), { email, source: 'website' }));
    await denied(setDoc(doc(guest, 'subscribers/UPPER@example.test'), { email: 'UPPER@example.test', source: 'website' }));
    await denied(setDoc(doc(guest, 'subscribers/a..b@example.test'), { email: 'a..b@example.test', source: 'website' }));
    await denied(setDoc(doc(guest, 'subscribers/new@example.test'), { email: 'new@example.test', source: 'website', role: true }));
    for (const database of [guest, customer, admin]) {
      await denied(getDoc(doc(database, 'subscribers', email)));
      await denied(getDocs(collection(database, 'subscribers')));
    }
  });

  await t.test('administrator import creates missing entries, preserves existing entries, and is repeatable', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null } });
    try {
      const { reviewStarterContent, initializeStarterContent } = await server.ssrLoadModule('/src/services/initializeContent.ts');
      await denied(reviewStarterContent(customer));
      const review = await reviewStarterContent(admin);
      assert.deepEqual(review.existing, ['site_settings/main']);
      assert.equal(review.missing.length, 118);
      // Write after the dry run to ensure the import uses a fresh read.
      await setDoc(doc(admin, 'homepage_sections/s1'), { status: 'draft', marker: 'concurrent' });
      assert.deepEqual(await initializeStarterContent(admin), { created: 117, skipped: 2 });
      assert.deepEqual(await initializeStarterContent(admin), { created: 0, skipped: 119 });
      assert.equal((await getDoc(doc(admin, 'site_settings/main'))).data().marker, 'preserve');
      assert.equal((await getDoc(doc(admin, 'homepage_sections/s1'))).data().marker, 'concurrent');
      assert.equal((await getDocs(query(collection(guest, 'products'), where('status', '==', 'published')))).size, 0);
      await denied(getDoc(doc(guest, 'media/ex-burgundy-2pc-1')));
      assert.ok((await getDoc(doc(guest, 'media/hero-1'))).exists());
    } finally {
      await server.close();
    }
  });
});
