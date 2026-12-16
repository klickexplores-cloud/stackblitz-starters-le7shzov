import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createMockUserToken } from '@firebase/util';
import { Orders } from '../checkout-worker/orders.mjs';
import { hash } from '../checkout-worker/catalogue.mjs';
import { checkoutEmulator, FakePaystack, guestKey, purchase, stockProduct, deliveryZone } from './checkout-fake.mjs';
import { MediaLibrary } from '../media-worker/library.mjs';
import { FakeCloudinary, png, stagingStore } from './media-fake.mjs';
import { SubscriberWriter } from '../newsletter/firebase.mjs';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore,
  onSnapshot, query, serverTimestamp, setDoc, setLogLevel, updateDoc, where, writeBatch,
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
const secondAdmin = client('second-admin');
const customer = client('customer');
const stringRole = client('string-role');
const newsletterWriter = client('newsletter-writer');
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
  const activeRules = await fetch(`http://${host}:${port}/emulator/v1/projects/${projectId}:securityRules`, {
    method: 'PUT',
    body: JSON.stringify({ rules: { files: [{ content: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') }] } }),
  });
  assert.ok(activeRules.ok, await activeRules.text());
  const clear = await fetch(`http://${host}:${port}/emulator/v1/projects/${projectId}/databases/(default)/documents`, { method: 'DELETE' });
  assert.ok(clear.ok, await clear.text());
  await fixture('administrators/approved', { role: { booleanValue: true } });
  await fixture('administrators/second-admin', { role: { booleanValue: true } });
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
    const paths = ['site_settings', 'categories', 'homepage_sections', 'media', 'pages'];
    for (const path of paths) {
      const publishedId = path === 'site_settings' ? 'main' : 'visible-fixture';
      const published = doc(admin, path, publishedId);
      const publicQuery = query(collection(guest, path), where('status', '==', 'published'));
      assert.equal((await getDocs(publicQuery)).size, 0);
      const value = path === 'pages' ? { status: 'published', title: 'Fixture', slug: publishedId }
        : path === 'homepage_sections' ? { id: publishedId, type: 'newsletter', config: { heading: 'Fixture' }, order: 0, visible: true, status: 'published' }
          : path === 'site_settings' ? { status: 'published', brandName: 'Preserved store' }
            : { status: 'published', marker: 'preserve' };
      await setDoc(published, value);
      await setDoc(doc(admin, path, 'draft-fixture'), { status: 'draft' });
      await denied(setDoc(doc(admin, path, 'no-status'), { marker: 'invalid' }));
      await denied(setDoc(doc(customer, path, 'rejected'), { status: 'published' }));
      await denied(updateDoc(doc(guest, path, publishedId), { marker: 'changed' }));
      await denied(deleteDoc(doc(customer, path, publishedId)));
      await denied(getDoc(doc(guest, path, 'draft-fixture')));
      await denied(getDocs(collection(guest, path)));
      assert.deepEqual((await getDocs(publicQuery)).docs.map((record) => record.id), [publishedId]);
      assert.ok((await getDoc(doc(admin, path, 'draft-fixture'))).exists());
      if (path === 'homepage_sections') {
        await denied(updateDoc(doc(admin, path, 'draft-fixture'), { marker: 'updated' }));
        await denied(deleteDoc(published));
        await updateDoc(published, { status: 'draft' });
      } else {
        await updateDoc(doc(admin, path, 'draft-fixture'), { marker: 'updated' });
        if (path === 'media') {
          await denied(deleteDoc(published));
          await updateDoc(published, { status: 'draft' });
        } else if (path !== 'site_settings') await deleteDoc(published);
      }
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

  await t.test('canonical subscriber records are private and the Worker identity can only create', async () => {
    const email = 'person@example.test';
    const payload = { email, source: 'website' };
    await fixture('newsletter_writers/newsletter-writer', { enabled: { booleanValue: true } });
    await fixture('subscribers/person@example.test', {
      email: { stringValue: email }, source: { stringValue: 'website' }, privateField: { stringValue: 'migration metadata' },
    });

    for (const database of [guest, customer, admin, newsletterWriter]) {
      await denied(getDocs(collection(database, 'subscribers')));
      await denied(getDoc(doc(database, 'subscribers', email)));
      await denied(setDoc(doc(database, 'subscribers', email), payload, { merge: true }));
      await denied(deleteDoc(doc(database, 'subscribers', email)));
      await denied(getDoc(doc(database, 'newsletter_writers/newsletter-writer')));
    }
    for (const database of [guest, customer, admin]) {
      await denied(setDoc(doc(database, 'subscribers/new@example.test'), { email: 'new@example.test', source: 'website' }));
      await denied(setDoc(doc(database, 'newsletter_writers/another'), { enabled: true }));
    }
    const sameAndMissing = ['person@example.test', 'missing@example.test'];
    for (const id of sameAndMissing) {
      const fields = { email: { stringValue: id }, source: { stringValue: 'website' } };
      for (const [method, target] of [
        ['GET', `${endpoint}/subscribers/${id}`],
        ['PATCH', `${endpoint}/subscribers/${id}?updateMask.fieldPaths=email&updateMask.fieldPaths=source`],
        ['POST', `${endpoint}/subscribers?documentId=${id}`],
      ]) {
        const response = await fetch(target, { method, body: method === 'GET' ? undefined : JSON.stringify({ fields }) });
        assert.equal(response.status, 403);
        const body = await response.json();
        assert.equal(body.error?.status, 'PERMISSION_DENIED');
        assert.equal(body.fields, undefined);
      }
    }

    const token = createMockUserToken({ sub: 'newsletter-writer' }, projectId);
    const writer = new SubscriberWriter({ FIREBASE_PROJECT_ID: projectId }, (url, init) => {
      const target = new URL(url);
      if (target.hostname === 'identitytoolkit.googleapis.com') {
        return Response.json({ idToken: token, expiresIn: '3600' });
      }
      return fetch(`http://${host}:${port}${target.pathname}${target.search}`, init);
    });
    await writer.create(email); // A duplicate must preserve the existing migrated record.
    await writer.create('new@example.test');
    await writer.create('new@example.test');
    const stored = await fetch(`${endpoint}/subscribers/${email}`, { headers: { authorization: 'Bearer owner' } });
    assert.equal((await stored.json()).fields.privateField.stringValue, 'migration metadata');
    await denied(setDoc(doc(newsletterWriter, 'subscribers/wrong-id'), payload));
    await denied(setDoc(doc(newsletterWriter, 'subscribers/newer@example.test'), {
      email: 'newer@example.test', source: 'website', privateField: 'extra',
    }));
    await denied(setDoc(doc(newsletterWriter, 'products/writer-cannot-edit'), { status: 'published' }));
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
      assert.equal((await getDoc(doc(admin, 'site_settings/main'))).data().brandName, 'Preserved store');
      assert.equal((await getDoc(doc(admin, 'homepage_sections/s1'))).data().marker, 'concurrent');
      assert.equal((await getDocs(query(collection(guest, 'products'), where('status', '==', 'published')))).size, 0);
      await denied(getDoc(doc(guest, 'media/ex-burgundy-2pc-1')));
      assert.ok((await getDoc(doc(guest, 'media/hero-1'))).exists());
    } finally {
      await server.close();
    }
  });

  await t.test('legacy cutover preserves settings, catalog, images, navigation and section links', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null } });
    try {
      const { findLegacyContent, migrateLegacyContent } = await server.ssrLoadModule('/src/services/migrateContent.ts');
      const { starterDocuments } = await server.ssrLoadModule('/src/data/starterContent.ts');
      const legacy = starterDocuments().filter(({ path }) =>
        ['site_settings/main', 'categories/suits', 'products/ex-burgundy-2pc', 'homepage_sections/s1', 'media/hero-1', 'media/ex-burgundy-2pc-1', 'pages/about'].includes(path));
      function toFirestore(value) {
        if (value === null) return { nullValue: null };
        if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestore) } };
        if (typeof value === 'object') return { mapValue: { fields: fieldsOf(value) } };
        if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
        return { [typeof value === 'boolean' ? 'booleanValue' : 'stringValue']: value };
      }
      function fieldsOf(value) {
        return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, toFirestore(entry)]));
      }
      const ours = new Map(legacy.map(({ path, data: { status: _status, ...data } }) => [path, data]));
      for (const [path, data] of ours) await fixture(path, fieldsOf(data));

      const privatePage = 'pages/legacy-editorial';
      await fixture(privatePage, fieldsOf({ title: 'Older page', slug: 'legacy-editorial', body: 'Public text', editorNotes: 'Private' }));
      const pageReview = (await findLegacyContent(admin)).find(({ ref }) => ref.path === privatePage);
      assert.deepEqual(await migrateLegacyContent(admin, [{ record: pageReview, status: 'published' }]), { updated: [], skipped: [privatePage] });
      await denied(getDoc(doc(guest, privatePage)));
      await migrateLegacyContent(admin, [{ record: pageReview, status: 'draft' }]);

      await denied(findLegacyContent(customer));
      const audited = await findLegacyContent(admin);
      assert.deepEqual(new Set(audited.map(({ ref }) => ref.path)), new Set(ours.keys()));
      const choices = audited.map((record) => ({ record, status: ['site_settings/main', 'pages/about', 'products/ex-burgundy-2pc'].includes(record.ref.path) ? 'draft' : 'published' }));
      const first = choices.find(({ record }) => record.ref.path === 'categories/suits');
      await assert.rejects(migrateLegacyContent(customer, choices), { code: 'invalid-argument' });
      await fixture(first.record.ref.path, fieldsOf({ ...ours.get(first.record.ref.path), note: 'edit after audit' }));
      const result = await migrateLegacyContent(admin, choices);
      assert.deepEqual(result.skipped, [first.record.ref.path]);
      assert.equal(result.updated.length, 6);

      const rereview = await findLegacyContent(admin);
      assert.equal(rereview.length, 1);
      await migrateLegacyContent(admin, [{ record: rereview[0], status: 'published' }]);
      for (const { record, status } of choices) {
        const path = record.ref.path;
        const edited = path === first.record.ref.path ? { note: 'edit after audit' } : {};
        assert.deepEqual((await getDoc(doc(admin, path))).data(), { ...ours.get(path), ...edited, status });
        if (status === 'published') assert.ok((await getDoc(doc(guest, path))).exists());
        else await denied(getDoc(doc(guest, path)));
      }
      assert.deepEqual(await findLegacyContent(admin), []);
      assert.equal((await migrateLegacyContent(admin, choices)).updated.length, 0);
      const removedPath = 'categories/removed-before-migration';
      await fixture(removedPath, { name: { stringValue: 'Removed' } });
      const [removed] = await findLegacyContent(admin);
      await deleteDoc(doc(admin, removedPath));
      assert.deepEqual(await migrateLegacyContent(admin, [{ record: removed, status: 'published' }]), {
        updated: [], skipped: [removedPath],
      });
      assert.equal((await getDoc(doc(admin, removedPath))).exists(), false);
    } finally {
      await server.close();
    }
  });

  await t.test('visual page editor keeps drafts private and publishes without overwriting stale work', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null } });
    try {
      const { listInformationPages, loadPageWorkspace, commitPage } = await server.ssrLoadModule('/src/services/infoPages.ts');
      const { legacyPageBlocks } = await server.ssrLoadModule('/src/lib/infoContent.ts');

      const id = 'cms-fixture';
      const original = { title: 'Existing page', slug: 'cms-original', status: 'published', body: 'Original public paragraph.' };
      await setDoc(doc(admin, 'pages', id), original);
      const originalWorkspace = await loadPageWorkspace(admin, id);
      const changed = {
        title: 'Updated page', slug: 'cms-updated',
        blocks: [
          ...legacyPageBlocks('Private updated paragraph.'),
          { id: 'image-2', type: 'image', mediaId: 'cms-hero', caption: 'New photograph', align: 'center' },
        ],
      };

      await denied(listInformationPages(guest));
      await denied(loadPageWorkspace(customer, id));
      await commitPage(admin, originalWorkspace, 'save', changed);
      await denied(getDoc(doc(guest, 'page_drafts', id)));
      await denied(setDoc(doc(customer, 'page_drafts', id), changed));
      await denied(setDoc(doc(customer, 'page_slug_claims', changed.slug), { pageId: id }));
      assert.deepEqual((await getDoc(doc(guest, 'pages', id))).data(), original);
      await assert.rejects(commitPage(admin, originalWorkspace, 'save', changed), /changed after/);

      const saved = await loadPageWorkspace(admin, id);
      assert.equal(saved.fields.slug, changed.slug);
      await assert.rejects(commitPage(admin, saved, 'publish', changed), /published media library/);
      for (const media of [
        { status: 'draft', url: 'https://cdn.example.test/photo.png' },
        { status: 'published' },
        { status: 'published', url: 123 },
        { status: 'published', url: 'javascript:alert(1)' },
        { status: 'published', url: 'http://cdn.example.test/photo.png' },
        { status: 'published', url: '//cdn.example.test/photo.png' },
      ]) {
        await setDoc(doc(admin, 'media/cms-hero'), media);
        await assert.rejects(commitPage(admin, saved, 'publish', changed), /valid HTTPS URL/);
        assert.deepEqual((await getDoc(doc(guest, 'pages', id))).data(), original);
      }
      await setDoc(doc(admin, 'media/cms-hero'), { status: 'published', url: 'https://cdn.example.test/photo.png' });
      function observedTitle(title, action) {
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => { stop(); reject(new Error('No publication change reached the storefront listener')); }, 5000);
          function done(callback, value) {
            clearTimeout(timer);
            stop();
            callback(value);
          }
          const stop = onSnapshot(query(collection(guest, 'pages'), where('status', '==', 'published')), (snapshot) => {
            const version = snapshot.docs.find((page) => page.id === id)?.data().title;
            if (!snapshot.metadata.fromCache && version === title) done(resolve);
          }, (error) => done(reject, error));
          void action().catch((error) => done(reject, error));
        });
      }
      await observedTitle(changed.title, () => commitPage(admin, saved, 'publish', changed));
      const live = (await getDoc(doc(guest, 'pages', id))).data();
      assert.equal(live.title, changed.title);
      assert.equal(live.slug, changed.slug);
      assert.deepEqual(Object.keys(live).sort(), ['aliases', 'blocks', 'body', 'id', 'slug', 'status', 'title']);
      assert.deepEqual(live.aliases, [original.slug]);
      assert.equal(JSON.parse(live.blocks)[1].mediaId, 'cms-hero');
      await denied(getDoc(doc(guest, 'page_slug_claims', original.slug)));
      assert.equal((await getDoc(doc(admin, 'page_slug_claims', original.slug))).data().pageId, id);
      await denied(getDoc(doc(guest, 'page_drafts', id)));

      const other = await loadPageWorkspace(admin, 'other-info-fixture');
      await assert.rejects(commitPage(admin, other, 'publish', { ...changed, slug: original.slug }), /already assigned/);
      const current = await loadPageWorkspace(admin, id);
      await observedTitle(undefined, () => commitPage(admin, current, 'unpublish', changed));
      await denied(getDoc(doc(guest, 'pages', id)));
      assert.equal((await loadPageWorkspace(admin, id)).fields.title, changed.title);

      const both = await Promise.all(['race-a', 'race-b'].map((key) => loadPageWorkspace(admin, key)));
      const attempts = await Promise.allSettled(both.map((workspace) => commitPage(admin, workspace, 'publish', {
        title: 'Same URL', slug: 'cms-test-concurrent-slug', blocks: legacyPageBlocks('Test body.'),
      })));
      assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 1);
      assert.match(attempts.find((attempt) => attempt.status === 'rejected').reason.message, /already assigned/);
    } finally {
      await server.close();
    }
  });
  await t.test('publishing legacy pages exposes only allowed fields and atomically preserves older data in a private archive', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null } });
    try {
      const { loadPageWorkspace, commitPage } = await server.ssrLoadModule('/src/services/infoPages.ts');
      for (const status of ['draft', 'published']) {
        const id = `archive-${status}`;
        const previous = {
          title: 'Legacy title', slug: id, body: 'Legacy body.',
          status, editorNotes: 'Private notes', updatedBy: 'internal-uid', revision: 'old-revision',
        };
        const path = `pages/${id}`;
        const published = doc(admin, path);
        // Include pages created before these rules, when published documents could have extra fields.
        await fixture(path, Object.fromEntries(Object.entries(previous).map(([key, value]) => [key, { stringValue: value }])));
        if (status === 'draft') await denied(getDoc(doc(guest, path)));
        await denied(updateDoc(published, { status: 'published' }));
        await denied(setDoc(published, { title: previous.title, slug: id, body: previous.body, status: 'published' }));
        const workspace = await loadPageWorkspace(admin, id);
        await commitPage(admin, workspace, 'publish', workspace.fields);
        const guestData = (await getDoc(doc(guest, path))).data();
        assert.deepEqual(Object.keys(guestData).sort(), ['aliases', 'blocks', 'body', 'id', 'slug', 'status', 'title']);
        assert.equal(guestData.body, previous.body);
        const storefront = await getDocs(query(collection(guest, 'pages'), where('status', '==', 'published')));
        assert.deepEqual(storefront.docs.find((page) => page.id === id).data(), guestData);
        await denied(updateDoc(published, { editorNotes: 'Direct write' }));
        const revision = (await getDoc(doc(admin, 'page_drafts', id))).data().revision;
        const archive = `page_publication_archives/${id}/versions/${revision}`;
        assert.deepEqual((await getDoc(doc(admin, archive))).data(), previous);
        await denied(getDoc(doc(guest, archive)));
        await denied(getDoc(doc(customer, archive)));
        await denied(setDoc(doc(customer, `page_publication_archives/${id}/versions/forged`), previous));
        await denied(getDocs(collection(guest, 'page_publication_archives', id, 'versions')));
        await denied(updateDoc(doc(admin, archive), { editorNotes: 'Changed' }));
        await denied(deleteDoc(doc(admin, archive)));
      }
      await denied(setDoc(doc(admin, 'pages/extras'), { title: 'No', slug: 'extras', status: 'published', editorial: 'Private' }));
      const id = 'older-blocks';
      const path = `pages/${id}`;
      const originalBlock = {
        mapValue: { fields: { id: { stringValue: 'old-block' }, type: { stringValue: 'image' }, mediaId: { stringValue: 'cms-hero' } } },
      };
      await fixture(path, {
        title: { stringValue: 'Older blocks' }, slug: { stringValue: id }, status: { stringValue: 'draft' },
        blocks: { arrayValue: { values: [originalBlock] } },
      });
      const workspace = await loadPageWorkspace(admin, id);
      await commitPage(admin, workspace, 'publish', workspace.fields);
      const revision = (await getDoc(doc(admin, 'page_drafts', id))).data().revision;
      const archive = await getDoc(doc(admin, `page_publication_archives/${id}/versions/${revision}`));
      assert.deepEqual(archive.data().blocks, [{ id: 'old-block', type: 'image', mediaId: 'cms-hero' }]);
      assert.equal(JSON.parse((await getDoc(doc(guest, path))).data().blocks)[0].mediaId, 'cms-hero');
    } finally {
      await server.close();
    }
  });

  await t.test('a second administrator cannot silently replace or be replaced after unpublication', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null } });
    try {
      const { loadPageWorkspace, loadCommittedPageWorkspace, commitPage, PageConflictError } =
        await server.ssrLoadModule('/src/services/infoPages.ts');
      const id = 'shared-page';
      const seed = await loadPageWorkspace(admin, id);
      const fields = { title: 'Original', slug: id, blocks: [] };
      await commitPage(admin, seed, 'publish', fields);
      const openA = await loadPageWorkspace(admin, id);
      const openB = await loadPageWorkspace(secondAdmin, id);
      const editsA = { ...fields, title: 'Unsaved edits from A' };
      const editsB = { ...fields, title: 'New revision from B' };

      const unpublished = await commitPage(admin, openA, 'unpublish', editsA);
      await denied(getDoc(doc(guest, 'pages', id)));
      const afterUnpublish = await loadCommittedPageWorkspace(admin, id, unpublished);
      assert.equal(afterUnpublish.fields.title, fields.title);
      await assert.rejects(commitPage(secondAdmin, openB, 'save', editsB), PageConflictError);
      await commitPage(secondAdmin, await loadPageWorkspace(secondAdmin, id), 'save', editsB);
      await assert.rejects(loadCommittedPageWorkspace(admin, id, unpublished), PageConflictError);

      for (const action of ['save', 'publish', 'unpublish']) {
        await assert.rejects(commitPage(admin, openA, action, editsA), PageConflictError);
        await assert.rejects(commitPage(admin, afterUnpublish, action, editsA), PageConflictError);
      }
      const resolved = await loadPageWorkspace(admin, id);
      assert.equal(resolved.fields.title, editsB.title);
      const merged = { ...resolved.fields, title: 'Manually reconciled' };
      const result = await commitPage(admin, resolved, 'publish', merged);
      assert.equal((await loadCommittedPageWorkspace(admin, id, result)).fields.title, merged.title);
      assert.equal((await getDoc(doc(guest, 'pages', id))).data().title, merged.title);
      const current = await loadCommittedPageWorkspace(admin, id, result);
      const unsaved = { ...current.fields, title: 'Kept through unpublish' };
      const unpublishWithoutRace = await commitPage(admin, current, 'unpublish', unsaved);
      const privateWorkspace = await loadCommittedPageWorkspace(admin, id, unpublishWithoutRace);
      await commitPage(admin, privateWorkspace, 'save', unsaved);
      assert.equal((await loadPageWorkspace(secondAdmin, id)).fields.title, unsaved.title);
      await denied(getDoc(doc(guest, 'pages', id)));
    } finally {
      await server.close();
    }
  });

  await t.test('product drafts, legacy archives, image order, lifecycle and stock adjustments are isolated and atomic', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null } });
    try {
      const { commitProduct, loadProduct, loadStockHistory, ProductConflict } = await server.ssrLoadModule('/src/services/products.ts');
      const published = (db, id) => doc(db, 'products', id);
      const id = 'product-admin-test';
      const legacy = { status: 'draft', internalCost: 'Private cost', slug: 'product-legacy' };
      await setDoc(published(admin, id), legacy);
      await setDoc(doc(admin, 'categories/product-category'), { status: 'published', name: 'Test category' });
      await setDoc(doc(admin, 'media/product-front'), { status: 'published', url: 'https://example.test/front.jpg' });
      await setDoc(doc(admin, 'media/product-rear'), { status: 'published', url: 'https://example.test/rear.jpg' });
      await setDoc(doc(admin, 'media/product-private'), { status: 'draft', url: 'https://example.test/private.jpg' });
      const initial = await loadProduct(admin, id);
      const fields = {
        name: 'Editor product', slug: legacy.slug, description: 'Jacket', categoryId: 'product-category', price: 60,
        salePrice: 50, imageIds: ['product-rear', 'product-front'], sizes: [{ label: 'M', stock: 5 }],
        colours: [{ name: 'Black', hex: '#000000' }, { name: 'White', hex: '#ffffff' }],
        variantStock: [{ size: 'M', colour: 'Black', stock: 5 }], specs: [{ label: 'Care', value: 'Dry clean' }],
      };
      await denied(getDoc(published(guest, id)));
      await denied(getDocs(collection(guest, 'products')));
      await denied(setDoc(published(customer, 'unauthorized'), { ...fields, status: 'draft' }));
      await denied(setDoc(doc(customer, 'product_drafts', id), { fields }));
      await denied(setDoc(doc(customer, 'product_slug_claims', fields.slug), { productId: id }));
      await denied(deleteDoc(published(admin, id)));
      await denied(updateDoc(published(admin, id), { name: 'Overwrite draft stock' }));
      await assert.rejects(commitProduct(admin, initial, 'save', { ...fields, sizes: [{ label: 'M', stock: -1 }] }), /whole stock counts/);

      const saved = await commitProduct(admin, initial, 'save', fields, { actor: 'approved', reason: 'Opening stock' });
      const draft = await loadProduct(admin, id, saved);
      await denied(getDoc(doc(guest, 'product_drafts', id)));
      await denied(getDoc(doc(guest, 'product_variant_drafts', id)));
      await denied(setDoc(doc(customer, 'product_variant_drafts', id), { rows: [] }));
      await denied(getDoc(doc(customer, 'product_drafts', id)));
      assert.equal(draft.draft.data().stockReason, 'Opening stock');
      await assert.rejects(commitProduct(admin, draft, 'publish', { ...fields, imageIds: ['product-private'] }, { actor: 'approved', reason: 'Opening stock' }), /valid published images/);
      await assert.rejects(commitProduct(admin, draft, 'publish', fields), /reason/);
      await denied(commitProduct(admin, draft, 'publish', fields, { actor: 'second-admin', reason: 'Forged actor' }));
      const opening = await commitProduct(admin, draft, 'publish', fields, { actor: 'approved', reason: 'Opening stock' });
      const live = (await getDoc(published(guest, id))).data();
      assert.equal(live.name, fields.name);
      assert.deepEqual(live.imageIds, fields.imageIds);
      assert.deepEqual(live.variantStock, fields.variantStock);
      assert.equal(live.internalCost, undefined);
      assert.equal((await getDoc(doc(admin, 'product_legacy', id))).data().internalCost, legacy.internalCost);
      await denied(getDoc(doc(guest, 'product_legacy', id)));
      await denied(getDoc(doc(customer, 'product_slug_claims', fields.slug)));
      const log = doc(admin, 'products', id, 'stock_adjustments', opening);
      await denied(getDoc(doc(guest, log.path)));
      await denied(getDocs(collection(customer, 'products', id, 'stock_adjustments')));
      await denied(deleteDoc(log));
      await denied(updateDoc(log, { reason: 'Forged' }));
      await denied(updateDoc(published(admin, id), { sizes: [{ label: 'M', stock: 99 }] }));
      await denied(updateDoc(published(admin, id), { internalCost: 'Leak' }));
      await denied(setDoc(doc(admin, 'products', id, 'stock_adjustments', crypto.randomUUID()), { reason: 'Unpaired' }));
      const { rows: history } = await loadStockHistory(admin, id);
      assert.equal(history[0].actor, 'approved');
      assert.equal(history[0].reason, 'Opening stock');
      assert.equal(history[0].after.sizes[0].stock, 5);
      assert.ok(history[0].at instanceof Date);

      const [current, other] = await Promise.all([loadProduct(admin, id), loadProduct(secondAdmin, id)]);
      const adjusted = { ...current.fields, sizes: [{ label: 'M', stock: 0 }],
        variantStock: [{ size: 'M', colour: 'Black', stock: 0 }] };
      await commitProduct(admin, current, 'publish', adjusted, { actor: 'approved', reason: 'Sold last units' });
      await assert.rejects(commitProduct(secondAdmin, other, 'publish', other.fields, { actor: 'second-admin', reason: 'Stale update' }), ProductConflict);
      assert.equal((await getDoc(published(guest, id))).data().sizes[0].stock, 0);
      assert.equal((await loadStockHistory(admin, id)).rows.length, 2);

      const unsafe = { ...adjusted, sizes: [{ label: 'M', stock: 0, privateCost: 'secret' }] };
      const revision = crypto.randomUUID();
      const direct = writeBatch(admin);
      direct.set(doc(admin, 'product_drafts', id), { fields: unsafe, revision, archived: false, updatedAt: serverTimestamp() });
      direct.set(published(admin, id), { ...unsafe, status: 'published', id });
      await denied(direct.commit());

      const latest = await loadProduct(admin, id);
      await commitProduct(admin, latest, 'unpublish', latest.fields);
      await denied(getDoc(published(guest, id)));
      await commitProduct(admin, await loadProduct(admin, id), 'archive', latest.fields);
      assert.equal((await getDoc(published(admin, id))).data().status, 'archived');
      await commitProduct(admin, await loadProduct(admin, id), 'restore', latest.fields);
      assert.equal((await getDoc(published(admin, id))).data().status, 'draft');
      await commitProduct(admin, await loadProduct(admin, id), 'publish', adjusted);
      assert.equal((await getDoc(published(guest, id))).data().slug, legacy.slug);
      assert.equal((await loadStockHistory(admin, id)).rows.length, 2);
      const duplicate = await loadProduct(admin, 'product-admin-duplicate');
      await assert.rejects(commitProduct(admin, duplicate, 'publish', fields), /assigned to another product/);
      const limit = await loadProduct(admin, 'product-limit-test');
      const sizes = Array.from({ length: 8 }, (_, i) => ({ label: `Size ${i}`, stock: i < 4 ? 2 : 1 }));
      const colours = Array.from({ length: 6 }, (_, i) => ({ name: `Colour ${i}`, hex: '#123456' }));
      const specs = Array.from({ length: 4 }, (_, i) => ({ label: `Spec ${i}`, value: 'Value' }));
      const imageIds = Array.from({ length: 6 }, (_, i) => `product-limit-image-${i}`);
      await Promise.all(imageIds.map((id) => setDoc(doc(admin, 'media', id), { status: 'published', url: 'https://example.test/limit.jpg' })));
      await commitProduct(admin, limit, 'publish', {
        ...fields, slug: 'product-limit-test', imageIds, specs, sizes, colours,
        variantStock: sizes.flatMap(({ label, stock }) => colours.slice(0, stock).map(({ name }) => ({ size: label, colour: name, stock: 1 }))),
      }, { actor: 'approved', reason: 'Test CMS limits' });
      assert.equal((await getDoc(published(guest, limit.id))).data().variantStock.length, 12);
      const [limitA, limitB] = await Promise.all([loadProduct(admin, limit.id), loadProduct(secondAdmin, limit.id)]);
      const requests = [
        commitProduct(admin, limitA, 'publish', { ...limitA.fields, description: 'First simultaneous edit' }),
        commitProduct(secondAdmin, limitB, 'publish', { ...limitB.fields, description: 'Second simultaneous edit' }),
      ];
      const results = await Promise.allSettled(requests);
      assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1, results.map((result) => String(result.reason)).join(' | '));
      assert.ok(results.find(({ status }) => status === 'rejected').reason instanceof ProductConflict);
      const latestLimit = await loadProduct(admin, limit.id);
      const changedSizes = latestLimit.fields.sizes.map((row, i) => i === 0 ? { ...row, stock: row.stock + 1 } : row);
      const changedVariants = latestLimit.fields.variantStock.map((row, i) => i === 0 ? { ...row, stock: row.stock + 1 } : row);
      await commitProduct(admin, latestLimit, 'publish', { ...latestLimit.fields, sizes: changedSizes, variantStock: changedVariants },
        { actor: 'approved', reason: 'Restock a fully populated product' });
      assert.equal((await getDoc(published(guest, limit.id))).data().sizes[0].stock, 3);

    } finally {
      await server.close();
    }
  });
  await t.test('legacy product withdrawal preserves over-limit content and any private draft', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false } });
    try {
      const { commitProduct, loadProduct, loadProductAfterAction, ProductConflict } = await server.ssrLoadModule('/src/services/products.ts');
      for (const [id, action, count] of [['legacy-five-specs', 'unpublish', 5], ['legacy-six-specs', 'archive', 6]]) {
        const path = `products/${id}`;
        const product = doc(admin, path);
        const draftRef = doc(admin, 'product_drafts', id);
        if (action === 'archive') {
          const empty = await loadProduct(admin, id);
          await commitProduct(admin, empty, 'save', { ...empty.fields, name: 'Private saved draft' });
        }
        const specs = Array.from({ length: count }, (_, index) => ({
          mapValue: { fields: { label: { stringValue: `Specification ${index}` }, value: { stringValue: 'Legacy detail' } } },
        }));
        await fixture(path, { status: { stringValue: 'published' }, title: { stringValue: 'Legacy product' },
          slug: { stringValue: id }, specs: { arrayValue: { values: specs } }, privateMemo: { stringValue: 'Original metadata' } });
        const previous = (await getDoc(product)).data();
        const draftBefore = (await getDoc(draftRef)).data();
        const publicQuery = query(collection(guest, 'products'), where('status', '==', 'published'), where('slug', '==', id));
        assert.equal((await getDocs(publicQuery)).size, 1);
        await denied(updateDoc(doc(customer, path), { status: 'archived' }));
        const workspace = await loadProduct(admin, id);
        const revision = await commitProduct(admin, workspace, action, workspace.fields);
        const updated = await loadProductAfterAction(admin, workspace, action, revision);
        assert.deepEqual(updated.product.data(), { ...previous, status: action === 'archive' ? 'archived' : 'draft' });
        assert.deepEqual(updated.draft.data(), draftBefore);
        await denied(getDoc(doc(guest, path)));
        assert.equal((await getDocs(publicQuery)).size, 0);
        if (action === 'archive') {
          const restore = await commitProduct(admin, updated, 'restore', updated.fields);
          const restored = await loadProductAfterAction(admin, updated, 'restore', restore);
          assert.deepEqual(restored.product.data(), { ...previous, status: 'draft' });
          assert.deepEqual(restored.draft.data(), draftBefore);
          await denied(getDoc(doc(guest, path)));
          await assert.rejects(loadProductAfterAction(admin, workspace, action, revision), ProductConflict);
        }
      }
    } finally {
      await server.close();
    }
  });

  await t.test('legacy uppercase and underscore URL remains unchanged when editing and publishing', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false } });
    try {
      const { commitProduct, loadProduct } = await server.ssrLoadModule('/src/services/products.ts');
      const id = 'legacy-url-product';
      const slug = 'Legacy_Suit-01';
      await fixture(`products/${id}`, { status: { stringValue: 'published' }, slug: { stringValue: slug },
        internalCost: { integerValue: '100' } });
      const opened = await loadProduct(admin, id);
      const fields = { ...opened.fields, name: 'Legacy suit', description: 'Edited description', categoryId: 'product-category',
        price: 160, salePrice: 150, imageIds: ['product-front'], sizes: [{ label: 'L', stock: 7 }] };
      const reason = { actor: 'approved', reason: 'Confirm legacy inventory' };
      const saved = await commitProduct(admin, opened, 'save', fields, reason);
      const draft = await loadProduct(admin, id, saved);
      await assert.rejects(commitProduct(admin, draft, 'publish', { ...fields, slug: 'different-url' }, reason), /Keep the existing URL/);
      await denied(setDoc(doc(admin, 'products', 'new-noncanonical-draft'), { status: 'draft', slug: 'New_Suit' }));
      const duplicate = await loadProduct(admin, 'new-url-product');
      await assert.rejects(commitProduct(admin, duplicate, 'publish', fields, reason), /lowercase/);
      const published = await commitProduct(admin, draft, 'publish', fields, reason);
      const live = (await getDoc(doc(guest, 'products', id))).data();
      assert.equal(live.slug, slug);
      assert.equal(live.id, id);
      assert.equal(live.description, fields.description);
      assert.equal(live.salePrice, 150);
      assert.deepEqual(live.sizes, fields.sizes);
      assert.equal(live.internalCost, undefined);
      assert.equal((await getDoc(doc(admin, 'product_legacy', id))).data().internalCost, 100);
      await denied(getDoc(doc(guest, 'products', id, 'stock_adjustments', published)));
      await denied(getDoc(doc(guest, 'product_slug_claims', `~${slug}`)));
      await denied(updateDoc(doc(admin, 'products', id), { slug: 'different-url' }));
      await fixture('products/conflicting-legacy-url', { slug: { stringValue: slug }, status: { stringValue: 'draft' } });
      await assert.rejects(commitProduct(admin, await loadProduct(admin, 'conflicting-legacy-url'), 'publish', fields, reason), /assigned to another product/);
    } finally {
      await server.close();
    }
  });

  await t.test('homepage draft privacy, atomic publication, conflicts, references and legacy preservation', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false } });
    try {
      const { loadHomepage, commitHomepage, HomepageConflict } = await server.ssrLoadModule('/src/services/homepage.ts');
      const sections = collection(guest, 'homepage_sections');
      const publicQuery = query(sections, where('status', '==', 'published'));
      const draftPath = 'homepage_drafts/main';
      await denied(getDoc(doc(customer, draftPath)));
      await denied(setDoc(doc(customer, draftPath), { sections: [] }));
      const previous = await getDocs(publicQuery);
      const starterIds = new Set(previous.docs.map(({ id }) => id));
      await fixture('homepage_sections/legacy.home-test', {
        id: { stringValue: 'legacy.home-test' }, type: { stringValue: 'newsletter' },
        order: { integerValue: '10' }, visible: { booleanValue: true }, status: { stringValue: 'published' },
        config: { mapValue: { fields: { heading: { stringValue: 'Old newsletter' }, editorNote: { stringValue: 'private note' } } } },
      });
      // The fixture represents a document created before the new publication allowlists.
      const workspace = await loadHomepage(admin);
      const other = await loadHomepage(secondAdmin);
      const legacy = workspace.sections.find(({ id }) => id === 'legacy.home-test');
      assert.ok(legacy);
      const use = (id, type, config) => ({ id, type, order: 0, visible: true, status: 'published', config });
      const next = [
        use('legacy.home-test', 'newsletter', { heading: 'New newsletter', text: 'Join us', privateNotes: 'private fields must be stripped' }),
        use('home-row', 'product_row', { title: 'Curated picks', source: 'manual', productIds: ['product-limit-test', 'product-admin-test'],
          limit: 4, ctaLabel: 'Shop', ctaHref: '/shop' }),
        ...workspace.sections.filter(({ id }) => starterIds.has(id)).reverse(),
      ].map((item) => item.id === 's1' ? { ...item, status: 'draft' } : item);
      const committed = await commitHomepage(admin, workspace, next, false);
      await denied(getDoc(doc(guest, draftPath)));
      await denied(getDocs(collection(customer, 'homepage_drafts')));
      assert.equal((await getDoc(doc(guest, 'homepage_sections/legacy.home-test'))).data().config.heading, 'Old newsletter');
      await assert.rejects(commitHomepage(secondAdmin, other, next, false), HomepageConflict);

      const draft = await loadHomepage(admin, false, committed);
      for (const [type, config, error] of [
        ['promo_banner', { mediaId: 'bad-home-media', ctaHref: 'javascript:alert(1)' }, /valid HTTPS/],
        ['promo_banner', { mediaId: 'bad-home-media' }, /Choose a published reference/],
        ['product_row', { source: 'manual', productIds: ['missing-product'] }, /Choose a published reference/],
        ['category_tiles', { categoryIds: ['missing-category'] }, /Choose a published reference/],
      ]) {
        await fixture('media/bad-home-media', { status: { stringValue: 'published' }, url: { integerValue: '42' } });
        await assert.rejects(commitHomepage(admin, draft, [...next, use('invalid-home-test', type, config)], true), error);
      }
      for (const [id, status, url] of [
        ['relative-home-media', 'published', '/logo-color.png'],
        ['http-home-media', 'published', 'http://example.test/banner.jpg'],
        ['data-home-media', 'published', 'data:image/svg+xml,unsafe'],
        ['js-home-media', 'published', 'javascript:alert(1)'],
        ['invalid-home-media', 'published', 'https:///example.test/banner.jpg'],
        ['unpublished-home-media', 'draft', 'https://example.test/banner.jpg'],
      ]) {
        await fixture(`media/${id}`, { status: { stringValue: status }, url: { stringValue: url } });
        await assert.rejects(commitHomepage(admin, draft, [...next, use('invalid-home-test', 'promo_banner', { mediaId: id })], true),
          /published reference with valid content/);
      }
      await assert.rejects(commitHomepage(admin, draft, next.map((row) => ({ ...row, visible: false })), true), /visible published/);
      await denied(setDoc(doc(admin, 'homepage_sections/unsafe-home-config'), use('unsafe-home-config', 'brand_intro',
        { mediaId: 'hero-1', heading: 'Fixture', ctaHref: 'javascript:alert(1)' })));
      await denied(setDoc(doc(admin, 'homepage_sections/private-home-config'), use('private-home-config', 'newsletter',
        { heading: 'Fixture', accessToken: 'private fixture' })));

      let snapshots = 0;
      const changed = new Promise((resolve, reject) => {
        let unlisten = () => {};
        const timer = setTimeout(() => { unlisten(); reject(new Error('Guest did not receive a new homepage snapshot')); }, 10000);
        unlisten = onSnapshot(publicQuery, { includeMetadataChanges: true }, (snapshot) => {
          if (snapshot.metadata.fromCache) return;
          ++snapshots;
          const heading = snapshot.docs.find(({ id }) => id === 'legacy.home-test')?.data().config.heading;
          if (heading === 'New newsletter') {
            clearTimeout(timer);
            unlisten();
            resolve(snapshot.docs.map((item) => item.data()));
          }
        }, reject);
      });
      const second = await loadHomepage(secondAdmin, false, committed);
      const outcomes = await Promise.allSettled([commitHomepage(admin, draft, next, true), commitHomepage(secondAdmin, second, next, true)]);
      assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 1, outcomes.map((item) => item.reason?.message).join(' | '));
      assert.ok(outcomes.find(({ status }) => status === 'rejected').reason instanceof HomepageConflict, outcomes.find(({ status }) => status === 'rejected').reason.message);
      const revision = outcomes.find(({ status }) => status === 'fulfilled').value;
      const live = await changed;
      assert.ok(snapshots > 0);
      assert.deepEqual(live.sort((a, b) => a.order - b.order).map(({ id }) => id), next.filter(({ status }) => status === 'published').map(({ id }) => id));
      assert.deepEqual(live.find(({ id }) => id === 'legacy.home-test').config, { heading: 'New newsletter', text: 'Join us' });
      assert.deepEqual(live.find(({ id }) => id === 'home-row').config.productIds, ['product-limit-test', 'product-admin-test']);
      await denied(getDoc(doc(guest, 'homepage_sections/s1')));
      assert.equal((await getDoc(doc(admin, 'homepage_sections/s1'))).data().type, 'hero_split');
      const archive = doc(admin, 'homepage_archives', revision);
      assert.equal((await getDoc(archive)).data().sections['legacy.home-test'].config.editorNote, 'private note');
      await denied(getDoc(doc(customer, 'homepage_archives', revision)));
      await denied(deleteDoc(archive));
      const reloaded = await loadHomepage(admin, false, revision);
      assert.equal(reloaded.stale, false);
      assert.equal(reloaded.sections.find(({ id }) => id === 's1').status, 'draft');
      const max = [
        use('maximum-editorial', 'editorial_tiles', { tiles: Array.from({ length: 4 }, (_, i) => ({
          mediaId: 'hero-1', caption: `Editorial ${i}`, ctaLabel: 'Browse', ctaHref: 'https://example.test/collection',
          cropMobile: 'top', cropDesktop: 'bottom', align: 'center', ratio: 'square',
        })) }),
        ...Array.from({ length: 11 }, (_, i) => use(`maximum-section-${i}`, 'newsletter', { heading: `Section ${i}` })),
      ];
      const largest = await commitHomepage(admin, reloaded, max, true);
      const maximumWorkspace = await loadHomepage(admin, false, largest);
      const reversed = [...max].reverse();
      const finalRevision = await commitHomepage(admin, maximumWorkspace, reversed, true);
      assert.equal((await getDocs(publicQuery)).size, 12);
      assert.equal(Object.keys((await getDoc(doc(admin, 'homepage_archives', finalRevision))).data().sections).length, 12);
      await assert.rejects(commitHomepage(admin, await loadHomepage(admin), [...max, use('too-many-sections', 'newsletter', {})], true), /up to 12/);

    } finally {
      await server.close();
    }
  });

  await t.test('homepage publication rejects an empty Featured Products layout and tracks real catalogue eligibility', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false } });
    try {
      const { loadHomepage, commitHomepage } = await server.ssrLoadModule('/src/services/homepage.ts');
      const { canRenderHomepageSection } = await server.ssrLoadModule('/src/lib/homepageContent.ts');
      const productPath = 'products/featured-home-proof';
      const proofId = 'featured-home-proof';
      const featured = { id: 'featured-empty-check', order: 0, type: 'product_row', visible: true, status: 'published',
        config: { source: 'featured', title: 'Featured Products', limit: 4 } };
      const current = await loadHomepage(admin);
      const draftRevision = await commitHomepage(admin, current, [featured], false);
      const draft = await loadHomepage(admin, false, draftRevision);
      const idsBefore = [...draft.records].filter(([, page]) => page.status === 'published').map(([id]) => id).sort();
      const active = query(collection(guest, 'homepage_sections'), where('status', '==', 'published'));
      const catalogue = query(collection(guest, 'products'), where('status', '==', 'published'));
      await assert.rejects(commitHomepage(admin, draft, [featured], true), /content visitors can see/);
      assert.deepEqual((await getDocs(active)).docs.map(({ id }) => id).sort(), idsBefore);
      assert.equal((await loadHomepage(admin)).draft.revision, draftRevision);
      await denied(getDoc(doc(guest, 'homepage_drafts/main')));
      for (const initialStatus of ['archived', 'published']) {
        await fixture(productPath, { status: { stringValue: initialStatus }, featured: { booleanValue: true },
          name: { stringValue: 'Featured test product' }, slug: { stringValue: proofId }, price: { integerValue: '100' },
          sizes: { arrayValue: { values: [] } }, imageIds: { arrayValue: { values: [] } } });
        if (initialStatus === 'archived') await assert.rejects(commitHomepage(admin, draft, [featured], true), /content visitors can see/);
      }
      await commitHomepage(admin, draft, [featured], true);
      const [live] = (await getDocs(active)).docs.map((item) => item.data());
      assert.equal(live.id, featured.id);
      const visibleProducts = async () => (await getDocs(catalogue)).docs.map((item) => ({ ...item.data(), id: item.id }));
      assert.equal(canRenderHomepageSection(live, await visibleProducts(), [], () => false), true);
      await updateDoc(doc(admin, productPath), { status: 'draft' });
      assert.equal(canRenderHomepageSection(live, await visibleProducts(), [], () => false), false);
      await updateDoc(doc(admin, productPath), { status: 'archived' });
      assert.equal(canRenderHomepageSection(live, await visibleProducts(), [], () => false), false);
    } finally {
      await server.close();
    }
  });

  await t.test('settings publication stays private until confirmed, retains history and rejects concurrent or unauthorized changes', async () => {
    const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false } });
    try {
      const { loadSettings, commitSettings, SettingsConflict } = await server.ssrLoadModule('/src/services/siteSettings.ts');
      const main = 'site_settings/main';
      const draft = 'site_settings_drafts/main';
      const revisionPath = 'site_settings_revisions';
      await fixture(main, { status: { stringValue: 'published' }, brandName: { stringValue: 'Previous brand' }, internal: { stringValue: 'Legacy private note' } });
      await denied(getDoc(doc(guest, draft)));
      await denied(getDoc(doc(customer, draft)));
      await denied(setDoc(doc(customer, main), { status: 'published', brandName: 'Unauthorized' }));
      await denied(updateDoc(doc(admin, main), { internal: 'More private data' }));
      const first = await loadSettings(admin);
      const stale = await loadSettings(secondAdmin);
      const value = { ...first.fields, brandName: 'New brand', navigation: [{ href: '/shop', label: 'Store' }] };
      const saved = await commitSettings(admin, first, { ...value, editorialNote: 'Private draft note' }, false);
      assert.equal((await getDoc(doc(guest, main))).data().brandName, 'Previous brand');
      await denied(getDoc(doc(guest, draft)));
      await assert.rejects(commitSettings(secondAdmin, stale, value, true), SettingsConflict);
      for (const [patch, expected] of [
        [{ navigation: [{ label: 'Unsafe', href: 'javascript:alert(1)' }] }, /approved destination/],
        [{ navigation: [{ label: 'Missing', href: '/missing-policy-page' }] }, /published page/],
        [{ theme: { burgundy: '#EEEEEE' } }, /contrast/],
        [{ brandMedia: { primary: 'unsafe-brand-media' } }, /published HTTPS images/],
        [{ brandMedia: { primary: 'missing-brand-media' } }, /published HTTPS images/],
      ]) {
        await fixture('media/unsafe-brand-media', { status: { stringValue: 'published' }, url: { stringValue: 'https://example.test/file.svg' } });
        await assert.rejects(commitSettings(admin, saved, { ...value, ...patch }, true), expected);
      }
      assert.equal((await getDoc(doc(guest, main))).data().brandName, 'Previous brand');
      await fixture('media/brand-image', { status: { stringValue: 'published' }, url: { stringValue: 'https://res.cloudinary.com/klick/image/upload/v1/brand.png' } });
      await fixture('media/brand-reversed', { status: { stringValue: 'published' }, url: { stringValue: 'https://example.test/reversed.jpg' } });
      await fixture('media/brand-favicon', { status: { stringValue: 'published' }, url: { stringValue: 'https://example.test/favicon.ico' } });
      await fixture('media/brand-private-image', { status: { stringValue: 'draft' }, url: { stringValue: 'https://example.test/brand.png' } });
      await assert.rejects(commitSettings(admin, saved, { ...value, brandMedia: { favicon: 'brand-private-image' } }, true), /published HTTPS images/);
      const links = (count) => Array.from({ length: count }, (_, index) => ({ label: 'Link ' + index, href: '/shop', hidden: true }));
      const valid = { ...value, brandMedia: { primary: 'brand-image', reversed: 'brand-reversed', favicon: 'brand-favicon' },
        navigation: links(6).map((link) => ({ ...link, desktop: false, mobile: false })),
        footer: { order: ['contact', 'shop', 'help'], shopLinks: links(6), helpLinks: links(6), newsletter: true },
        whatsapp: { visible: true, message: 'styling' },
        contact: { email: 'shop@example.test', phone: '+233 24 123 4567', whatsapp: '0241234567', address: 'Accra', hours: 'Mon–Sat' },
        announcement: ['One', 'Two', 'Three', 'Four'], mobileCollections: false, freeDeliveryThreshold: 1500,
        social: { instagram: 'https://www.instagram.com/shop', facebook: 'https://www.facebook.com/shop', tiktok: 'https://www.tiktok.com/@shop' },
        theme: { burgundy: '#64243A', cream: '#EFE4D3', gold: '#D8A965', heading: 'classic', body: 'system', buttons: 'soft' },
        editorialNote: 'Private draft note' };
      const current = await commitSettings(admin, saved, valid, true);
      const live = (await getDoc(doc(guest, main))).data();
      assert.equal(live.brandName, 'New brand');
      assert.equal(live.contact.whatsapp, '233241234567');
      assert.equal(live.contact.phone, '+233241234567');
      assert.equal(live.internal, undefined);
      assert.equal(live.editorialNote, undefined);
      assert.equal(live.revision, undefined);
      const archive = revisionPath + '/' + current.draft.data().revision;
      assert.equal((await getDoc(doc(admin, archive))).data().previous.internal, 'Legacy private note');
      await denied(getDoc(doc(guest, archive)));
      await denied(getDoc(doc(customer, archive)));
      await denied(getDocs(collection(guest, revisionPath)));
      await denied(updateDoc(doc(admin, archive), { previous: {} }));
      for (const key of ['shopLinks', 'helpLinks']) {
        const revision = crypto.randomUUID();
        const next = { ...current.fields, footer: { ...current.fields.footer,
          [key]: [{ label: 'Unsafe', href: '/shop', privateNote: 'Do not publish' }] } };
        const batch = writeBatch(admin);
        batch.set(doc(admin, draft), { settings: next, revision, publishing: true, updatedAt: serverTimestamp() });
        batch.set(doc(admin, revisionPath, revision), { previous: live, fields: next, createdAt: serverTimestamp() });
        batch.set(doc(admin, revisionPath, revision, 'footer', 'shop'), { links: next.footer.shopLinks, createdAt: serverTimestamp() });
        batch.set(doc(admin, main), { ...next, status: 'published' });
        await denied(batch.commit());
        assert.deepEqual((await getDoc(doc(guest, main))).data(), live);
      }
      for (const [field, bad] of [['phone', '-------'], ['phone', '+00442079460958'],
        ['phone', '+2330241234567'], ['phone', '+1234567'], ['whatsapp', '2330241234567']]) {
        const revision = crypto.randomUUID();
        const next = { ...current.fields, contact: { ...current.fields.contact, [field]: bad } };
        const batch = writeBatch(admin);
        batch.set(doc(admin, draft), { settings: next, revision, publishing: true, updatedAt: serverTimestamp() });
        batch.set(doc(admin, revisionPath, revision), { previous: live, fields: next, createdAt: serverTimestamp() });
        batch.set(doc(admin, revisionPath, revision, 'footer', 'shop'), { links: next.footer.shopLinks, createdAt: serverTimestamp() });
        batch.set(doc(admin, main), { ...next, status: 'published' });
        await denied(batch.commit());
        assert.deepEqual((await getDoc(doc(guest, main))).data(), live);
      }
      await commitSettings(admin, current, {
        ...current.fields, logoUrl: 'https://example.test/legacy-logo.png',
        brandMedia: { reversed: 'brand-reversed', favicon: 'brand-favicon' },
        contact: { ...current.fields.contact, phone: '0044 20 7946 0958', whatsapp: '+233 (24) 123-4567' },
      }, true);
      assert.equal((await getDoc(doc(guest, main))).data().contact.phone, '+442079460958');
      await fixture('administrators/second-admin', { role: { booleanValue: false } });
      await denied(loadSettings(secondAdmin));
      await denied(setDoc(doc(secondAdmin, draft), { settings: {}, revision: '00000000-0000-4000-a000-000000000000', updatedAt: serverTimestamp() }));
      await denied(deleteDoc(doc(admin, main)));
    } finally {
      await server.close();
    }
  });

  await t.test('managed media publication is worker-only and reference review retains the file', async () => {
    const writer = 'media-operator';
    await fixture('media_operators/' + writer, { enabled: { booleanValue: true } });
    await fixture('administrators/media-editor', { role: { booleanValue: true } });
    const store = stagingStore({ FIREBASE_PROJECT_ID: projectId, FIREBASE_API_KEY: 'demo-key' });
    store.session = { token: createMockUserToken({ sub: writer }, projectId), expiry: Date.now() + 60_000 };
    // Unit and browser suites exercise authorization. Use fixed emulator claims for
    // Rules tests without creating an Identity Toolkit account in this suite.
    const actor = 'media-editor';
    const token = createMockUserToken({ sub: actor }, projectId);
    store.administrator = async () => (await store.get('administrators/' + actor, token)).data.role === true
      ? actor : Promise.reject(new Error('revoked'));
    const provider = new FakeCloudinary();
    const library = new MediaLibrary(store, provider, true);
    const grant = await library.allocate(actor, { name: 'Rules fixture', alt: '', folder: '', bytes: png.length, mime: 'image/png' });
    const record = await library.accept(actor, token, grant.grant,
      new Request('http://127.0.0.1/upload', { method: 'PUT', body: png, headers: { 'Content-Type': 'image/png' } }));
    const published = doc(guest, 'media', record.id);
    await denied(getDoc(published));
    await denied(getDoc(doc(guest, 'media_library', record.id)));
    await denied(setDoc(doc(admin, 'media_library', record.id), { name: 'forged' }));
    await denied(setDoc(doc(admin, 'media', 'forged-media'), { managed: true, status: 'published' }));
    const restrictedWriter = client(writer);
    await denied(setDoc(doc(restrictedWriter, 'administrators', writer), { role: true }));
    await denied(getDoc(doc(guest, 'media_upload_grants', grant.grant)));
    await denied(getDoc(doc(admin, 'media_upload_slots', '0')));
    provider.fail = true;
    await assert.rejects(library.publish(actor, token, record.id, record.revision), /Synthetic provider failure/);
    const privateRecord = doc(admin, 'media_library', record.id);
    assert.ok((await getDoc(privateRecord)).data().approval);
    await denied(getDoc(doc(guest, 'media_library', record.id)));
    await denied(updateDoc(doc(restrictedWriter, 'media_library', record.id), { name: 'Changed during approval' }));
    await denied(getDoc(published));
    provider.fail = false;
    const live = await library.publish(actor, token, record.id, record.revision);
    assert.equal((await getDoc(published)).data().managed, true);
    assert.equal((await getDoc(published)).data().width, 1);
    await denied(updateDoc(doc(admin, 'media', record.id), { url: 'https://example.test/forged.png' }));
    await denied(deleteDoc(doc(admin, 'media', record.id)));
    await denied(setDoc(doc(admin, 'media_operators', 'approved'), { enabled: true }));

    await fixture('page_publication_archives/missing-parent/versions/older', {
      blocks: { stringValue: JSON.stringify([{ type: 'image', mediaId: record.id }]) },
    });
    await assert.rejects(library.requestDeletion(actor, token, record.id, live.revision), /still referenced/);
    assert.equal((await getDoc(published)).data().selectable, true);
    await fixture('page_publication_archives/missing-parent/versions/older', { blocks: { stringValue: '[]' } });
    const requested = await library.requestDeletion(actor, token, record.id, live.revision);
    assert.equal(requested.status, 'deletion-requested');
    assert.equal((await getDoc(published)).data().selectable, false);
    assert.equal(provider.assets.size, 2);
    await library.cancelDeletion(actor, record.id, requested.revision);
    assert.equal((await getDoc(published)).data().selectable, true);
    await denied(getDocs(collection(guest, 'media_history')));
    await fixture('administrators/media-editor', { role: { booleanValue: false } });
    await assert.rejects(library.allocate(actor, { name: 'After revocation', alt: '', folder: '', bytes: png.length, mime: 'image/png' }).then(async (next) =>
      library.accept(actor, token, next.grant, new Request('http://127.0.0.1/upload', { method: 'PUT', body: png, headers: { 'Content-Type': 'image/png' } }))), /revoked/);
    assert.equal(provider.assets.size, 2);
  });

  await t.test('checkout writer atomically reserves inventory and customer or revoked admin cannot read orders', async () => {
    const writerId = 'checkout-worker';
    await fixture('checkout_operators/' + writerId, { enabled: { booleanValue: true } });
    const adminDb = client('checkout-reviewer');
    await fixture('administrators/checkout-reviewer', { role: { booleanValue: true } });
    const store = checkoutEmulator({ FIREBASE_PROJECT_ID: projectId, FIREBASE_API_KEY: 'demo-key' });
    store.session = { token: createMockUserToken({ sub: writerId }, projectId), expiry: Date.now() + 60_000 };
    const provider = new FakePaystack();
    let now = Date.now();
    const orders = new Orders(store, provider, () => now);
    await fixture('checkout_verifiers/verifier', { enabled: { booleanValue: true } });
    store.verifier.session = { token: createMockUserToken({ sub: 'verifier' }, projectId), expiry: Date.now() + 60_000 };
    const zones = writeBatch(adminDb);
    zones.set(doc(adminDb, 'checkout_config/zones'), { updated:serverTimestamp() });
    zones.set(doc(adminDb, 'checkout_zones', 'accra'), deliveryZone);
    await zones.commit();
    await setDoc(doc(adminDb, 'products', 'checkout-jacket'), { ...stockProduct, status:'draft' });
    const productRef = doc(adminDb, 'products', 'checkout-jacket');
    const productFixture = {
      status: { stringValue: 'published' }, name: { stringValue: stockProduct.name }, price: { integerValue: '120' },
      createdAt: { timestampValue: '2024-01-01T00:00:00Z' },
      salePrice: { doubleValue: 100.25 }, slug: { stringValue: stockProduct.slug },
      imageIds: { arrayValue: { values: [{ stringValue: 'browser-front' }] } },
      sizes: { arrayValue: { values: [{ mapValue: { fields: { label: { stringValue:'M' }, stock: { integerValue:'1' } } } }] } },
      colours: { arrayValue: { values: [{ mapValue: { fields: { name: { stringValue:'Black' }, hex: { stringValue:'#000000' } } } }] } },
    };
    await fixture('products/checkout-jacket', productFixture);
    const quote = await orders.quote(purchase);
    const token = guestKey();
    const reserved = await orders.create({ ...purchase, version: quote.version }, token, 'rules-check');
    const id = await hash(token);
    const orderRef = doc(adminDb, 'checkout_orders', id);
    const reservedProduct = (await getDoc(productRef)).data();
    assert.equal(reservedProduct.sizes[0].stock, 0);
    assert.equal(reservedProduct.createdAt.toDate().toISOString(), '2024-01-01T00:00:00.000Z');
    assert.equal((await getDoc(orderRef)).data().hold, 'held');
    await denied(getDoc(doc(guest, 'checkout_orders', id)));
    await denied(getDoc(doc(customer, 'checkout_orders', id)));
    await denied(getDoc(doc(customer, 'checkout_refs', reserved.reference)));
    await denied(updateDoc(doc(customer, 'products', 'checkout-jacket'), { sizes: [{label:'M',stock:3}] }));
    await denied(updateDoc(doc(client(writerId), 'products', 'checkout-jacket'), { name: 'Checkout writer cannot change catalogue descriptions' }));
    await denied(updateDoc(orderRef, { payment: 'paid' }));
    await denied(setDoc(doc(customer, 'checkout_operators', 'customer'), { enabled: true }));
    const writerDb = client(writerId);
    const writerOrder = doc(writerDb, 'checkout_orders', id);
    await denied(setDoc(doc(writerDb, 'checkout_paid', '1'), {orderId:id, reference:reserved.reference}));
    await denied(setDoc(doc(writerDb, 'checkout_permits', 'invalid'), {phase:'held'}));
    await denied(updateDoc(writerOrder, { payment:'paid', hold:'sold', providerId:1, paidAt:now, holdUntil:Number.MAX_SAFE_INTEGER }));
    await denied(updateDoc(writerOrder, { hold:'released', holdUntil:Number.MAX_SAFE_INTEGER }));
    await denied(updateDoc(doc(writerDb, 'checkout_stock','checkout-jacket'), {count:0,phase:'released'}));
    await denied(setDoc(doc(client('verifier'), 'checkout_paid', '7'), {
      orderId:id, reference:reserved.reference, currency:'GHS', amount:1, paidAt:now, domain:'test',
    }));
    const realCommit = store.commit.bind(store);
    store.commit = async (writes) => {
      if (writes.some(({data}) => data?.hold === 'sold')) {
        await assert.rejects(realCommit(writes.filter(({path}) => !path.startsWith('checkout_stock/'))));
      }
      await realCommit(writes);
    };
    let ticking = Date.now();
    await new Orders(store,provider,()=>ticking++).acceptEvent({event:'charge.success',data:{reference:reserved.reference,domain:'test'}});
    const receipt = (await store.get('checkout_events/' + await hash('charge.success:' + reserved.reference))).data;
    assert.equal(receipt.nextAt,receipt.receivedAt);
    const eventKey = await hash('charge.success:' + reserved.reference);
    await denied(updateDoc(doc(writerDb, 'checkout_events', eventKey), {
      nextAt:Number.MAX_SAFE_INTEGER, processedAt:now, outcome:'verified_paid',
    }));
    provider.result(reserved.reference, {status:'success', channel:'card'});
    now += 60_000;
    await orders.recover();
    assert.equal((await getDoc(orderRef)).data().payment, 'paid');
    assert.equal((await store.get('checkout_events/' + eventKey)).data.outcome,'verified_paid');
    const staff = (target,action,changes,actor='checkout-reviewer',note) => {
      const task = writeBatch(adminDb), event = doc(collection(adminDb,'checkout_audit'));
      task.update(target,{staffEvent:event.id,...changes});
      task.set(event,{order:target.id,actor,action,at:serverTimestamp(),...(note?{note}:{})});
      return task.commit();
    };
    await denied(staff(orderRef,'delivered',{fulfillment:'processing'}));
    await denied(staff(orderRef,'processing',{fulfillment:'processing'},'other'));
    await denied(staff(orderRef,'processing',{fulfillment:'processing',refundReview:true}));
    await denied(staff(orderRef,'refund-review',{revoked:true}));
    await denied(staff(orderRef,'cancel-requested',{cancelRequested:true}));
    await denied(updateDoc(orderRef,{staffEvent:'missing',fulfillment:'processing'}));
    const event = doc(collection(adminDb, 'checkout_audit'));
    const batch = writeBatch(adminDb);
    batch.update(orderRef, { staffEvent: event.id, fulfillment:'processing' });
    batch.set(event, { order: id, actor:'checkout-reviewer', action:'processing', at:serverTimestamp() });
    await batch.commit();
    assert.equal((await getDoc(orderRef)).data().fulfillment, 'processing');
    await denied(staff(orderRef,'processing',{fulfillment:'processing'}));
    await denied(updateDoc(event,{action:'delivered'}));
    await denied(deleteDoc(event));
    const extraIds = ['bulk-checkout-one', 'bulk-checkout-two', 'bulk-checkout-three'];
    await Promise.all(extraIds.map((productId) => fixture('products/' + productId, productFixture)));
    const maximum = { ...purchase, lines: extraIds.map((productId) => ({ ...purchase.lines[0], productId })) };
    const maximumQuote = await orders.quote(maximum);
    const maxToken = guestKey();
    store.commit = async (writes) => {
      if (writes.some(({path}) => path.startsWith('products/'))) {
        const invalid = structuredClone(writes);
        invalid.find(({path}) => path.startsWith('products/')).data.sizes[0].stock = 42;
        await assert.rejects(realCommit(invalid));
        await assert.rejects(realCommit(writes.filter(({path}) => path !== 'products/' + extraIds[1])));
      }
      await realCommit(writes);
    };
    const maximumOrder = await orders.create({ ...maximum, version: maximumQuote.version }, maxToken, 'rules-check-max');
    assert.equal(maximumOrder.payment, 'pending');
    now += 900_000;
    await orders.recover();
    assert.equal((await orders.guest(maxToken, 'status')).payment, 'pending');
    for (const productId of extraIds) assert.equal((await store.get('products/' + productId)).data.sizes[0].stock, 1);
    provider.result(maximumOrder.reference,{status:'success'});
    await orders.acceptEvent({event:'charge.success',data:{reference:maximumOrder.reference,domain:'test'}});
    await orders.recover();
    assert.equal((await orders.guest(maxToken,'status')).payment,'review');
    const lateKey = await hash('charge.success:' + maximumOrder.reference);
    assert.equal((await store.get('checkout_events/' + lateKey)).data.outcome,'verified_late');
    for (const productId of extraIds) assert.equal((await store.get('products/' + productId)).data.sizes[0].stock, 1);
    const revoke = writeBatch(adminDb);
    const revokeEvent = doc(collection(adminDb,'checkout_audit'));
    revoke.set(revokeEvent,{order:id,actor:'checkout-reviewer',action:'revoke-session',at:serverTimestamp()});
    revoke.update(orderRef,{staffEvent:revokeEvent.id,revoked:true});
    await revoke.commit();
    await assert.rejects(orders.guest(token,'status'),{status:404});
    const lateRef=doc(adminDb,'checkout_orders',await hash(maxToken));
    await denied(staff(lateRef,'resolve-exception',{exceptionResolved:true,exceptionAt:Number.MAX_SAFE_INTEGER}));
    await staff(lateRef,'resolve-exception',{exceptionResolved:true,exceptionAt:Number.MAX_SAFE_INTEGER},undefined,'Checked with merchant');
    assert.equal((await getDoc(lateRef)).data().payment,'review');
    await staff(lateRef,'refund-review',{refundReview:true});
    await staff(lateRef,'close-refund-review',{refundReview:false},undefined,'Reviewed outside checkout');
    await fixture('administrators/checkout-reviewer', { role: { booleanValue: false } });
    await denied(staff(orderRef,'dispatched',{fulfillment:'dispatched'}));
    await denied(getDocs(collection(adminDb,'checkout_events')));
    await denied(getDoc(orderRef));
    await denied(updateDoc(orderRef, { refundReview: true }));
  });

  await t.test('Worker and staff use server timestamps and immutable mixed audit pages have stable ties', async () => {
    const server = await createServer({ configFile:false, server:{ middlewareMode:true,watch:null,ws:false } });
    try {
      const {auditQuery,mergeAudit} = await server.ssrLoadModule('/src/services/orderQueues.ts');
      const existing = (await getDocs(collection(admin,'checkout_audit'))).docs;
      assert.ok(existing.some(d=>d.data().actor === ''));
      assert.ok(existing.some(d=>d.data().actor === 'checkout-reviewer'));
      assert.ok(existing.every(d=>typeof d.data().at.toMillis === 'function'));
      const events = Array.from({length:85},(_,i)=>({
        id:'mixed-'+String(i).padStart(3,'0'), ms:Date.UTC(2026,0,1)+Math.floor(i/30)*86400000,
      }));
      for(const [i,{id,ms}] of events.entries()) {
        await fixture('checkout_audit/'+id,{
          order:{stringValue:'mixed'}, action:{stringValue:'historical'},
          at:i%2 ? {timestampValue:new Date(ms).toISOString()} : {integerValue:String(ms)},
        });
      }
      const readPages = async () => {
        let cursor;
        const ids = [];
        do {
          const [modern,legacy] = await Promise.all(['current','legacy'].map(kind=>
            getDocs(auditQuery(admin,'mixed',kind,cursor))));
          assert.ok(modern.size<=26 && legacy.size<=26);
          const page = mergeAudit(modern.docs,legacy.docs,cursor);
          ids.push(...page.entries.map(d=>d.id));
          assert.ok(ids.length<=events.length);
          cursor = page.next;
        } while(cursor);
        return ids;
      };
      const expected = events.map(e=>e.id).reverse();
      assert.deepEqual(await readPages(),expected);
      assert.deepEqual(await readPages(),expected);
      await denied(updateDoc(doc(admin,'checkout_audit/mixed-000'),{at:serverTimestamp()}));
      await denied(getDocs(auditQuery(guest,'mixed','legacy')));
    } finally { await server.close(); }
  });

  await t.test('provider retry telemetry preserves review decisions, financial evidence and private notifications',async()=>{
    const env = {FIREBASE_PROJECT_ID:projectId,FIREBASE_API_KEY:'demo-key'};
    const owner = checkoutEmulator(env), store = checkoutEmulator(env);
    owner.session = {token:'owner',expiry:Date.now()+60000};
    const session = sub => ({token:createMockUserToken({sub},projectId),expiry:Date.now()+60000});
    store.session = session('checkout-worker');
    store.verifier.session = session('verifier');
    await owner.commit([{path:'products/retry-jacket', data:{...stockProduct,slug:'retry-jacket'}}]);
    const input = {...purchase,lines:[{...purchase.lines[0],productId:'retry-jacket'}]};
    let now = Date.now();
    const provider = new FakePaystack(), orders = new Orders(store,provider,()=>now);
    const token = guestKey(), id = await hash(token);
    const {reference} = await orders.create({...input,version:(await orders.quote(input)).version},token,'recovery');
    const get = async () => (await store.get('checkout_orders/'+id)).data;
    provider.failVerification = true;
    now+=60000;
    await orders.reconcile(id);
    assert.equal((await get()).exception,'verification-retry');
    provider.failVerification = false;
    now=(await get()).nextAt;
    await orders.reconcile(id);
    assert.equal((await get()).exceptionAt,Number.MAX_SAFE_INTEGER);
    assert.equal((await get()).payment,'pending');
    await orders.acceptEvent({event:'charge.success',data:{reference,domain:'test'}});
    provider.result(reference,{status:'failed'});
    await orders.recover();
    const investigation = await get();
    assert.equal(investigation.payment,'review');
    const row = await store.get('checkout_orders/'+id);
    await assert.rejects(store.commit([{path:row.path,previous:row,data:{...row.data,exception:'',lastAttempt:now+1}}]));
    provider.failVerification = true;
    now+=120000;
    const health = await orders.recover();
    assert.equal(health.verificationFailures,1);
    assert.equal(health.healthy,false);
    assert.equal((await get()).exception,investigation.exception);
    assert.equal((await get()).faultAt,now);
    provider.failVerification = false;
    provider.result(reference,{status:'success',id:9001});
    now+=240000;
    const recovered = await orders.recover();
    assert.equal(recovered.verifiedLate,1);
    assert.equal(recovered.healthy,true);
    assert.equal((await get()).exception,'late-or-cancelled-payment');
    assert.equal((await get()).hold,'released');
    assert.equal((await store.get('products/retry-jacket')).data.sizes[0].stock,1);
  });

  await t.test('bounded CMS queues find old and multiple exceptions among 230 orders, including refunds and malformed records', async () => {
    const server = await createServer({ configFile:false, server:{ middlewareMode:true,watch:null,ws:false } });
    try {
      const { orderQuery,pageSize } = await server.ssrLoadModule('/src/services/orderQueues.ts');
      const owner = checkoutEmulator({ FIREBASE_PROJECT_ID:projectId, FIREBASE_API_KEY:'demo-key' });
      owner.session = {token:'owner',expiry:Date.now()+60000};
      await owner.commit(Array.from({length:230},(_,i)=>({path:'checkout_orders/cms-'+i,data:{
        createdAt:Date.now()+i,reference:'sample-'+i,payment:i<3?'review':'failed',fulfillment:'unfulfilled',
        exceptionAt:i<3?100+i:Number.MAX_SAFE_INTEGER,refundReview:i===0,
        contact:i===5?{name:['malformed']}:{},quote:i===5?null:{total:1234},
      }})));
      const reader = checkoutEmulator({ FIREBASE_PROJECT_ID:projectId, FIREBASE_API_KEY:'demo-key' });
      reader.session = {token:createMockUserToken({sub:'checkout-worker'},projectId),expiry:Date.now()+60000};
      const first = await reader.due('checkout_orders',500,2,'exceptionAt',null,true);
      assert.deepEqual(first.map(row=>row.id),['cms-0','cms-1']);
      assert.deepEqual(await reader.due('checkout_orders',500,2,'exceptionAt',first.at(-1),true),[{id:'cms-2',at:102}]);
      const find = (db,view,ref='',payment='',fulfillment='',cursor) => getDocs(orderQuery(db,view,ref,payment,fulfillment,cursor));
      const recent = await find(admin,'Orders');
      assert.equal(recent.size,26);
      assert.ok(!recent.docs.some(d=>d.id==='cms-0'));
      assert.equal((await find(admin,'Orders','sample-0')).docs[0].id,'cms-0');
      assert.equal((await find(admin,'Refund review')).docs[0].id,'cms-0');
      assert.equal((await find(admin,'Payment exceptions')).docs.filter(d=>d.id.startsWith('cms-')).length,3);
      const ids = new Set();
      let cursor;
      do {
        const list = await find(admin,'Orders','','failed','unfulfilled',cursor);
        for(const d of list.docs.slice(0,pageSize)) { assert.ok(!ids.has(d.id)); ids.add(d.id); }
        cursor = list.size>pageSize?list.docs[pageSize-1]:null;
      } while(cursor);
      assert.equal(ids.size,227);
      for(const db of [guest,customer]) for(const view of ['Payment exceptions','Notifications','Refund review','Orders'])
        await denied(find(db,view));
    } finally { await server.close(); }
  });

  for (const legacy of [false,true]) await t.test('Product CMS compatibility with '+(legacy?'exact 71c5bab rules':'reservation-aware rules'), async () => {
    const {execFileSync} = await import('node:child_process');
    const rules = legacy ? execFileSync('git',['show','71c5bab3a128ebe45fd8d6c46dfd814699542fe7:firestore.rules'],{encoding:'utf8'})
      : await readFile('firestore.rules','utf8');
    const load = async content => {
      const response = await fetch(`http://${host}:${port}/emulator/v1/projects/${projectId}:securityRules`,{
        method:'PUT',body:JSON.stringify({rules:{files:[{content}]}}),
      });
      assert.ok(response.ok,await response.text());
    };
    await load(rules);
    const server = await createServer({configFile:false,server:{middlewareMode:true,watch:null,ws:false}});
    try {
      const {commitProduct,loadProduct} = await server.ssrLoadModule('/src/services/products.ts');
      const id='versions-'+(legacy?'main':'proposed');
      const fields = { name:'Compatibility jacket',slug:id,description:'Jacket',categoryId:'product-category',price:90,
        salePrice:50,imageIds:['product-front'],sizes:[{label:'M',stock:3}],colours:[{name:'Black',hex:'#000000'}],variantStock:[],specs:[] };
      const apply=async (action,data=fields) => commitProduct(admin,await loadProduct(admin,id),action,data,{actor:'approved',reason:'Inventory check'});
      if (legacy) await denied(getDoc(doc(admin,'checkout_stock',id)));
      await apply('save');
      await apply('publish');
      await apply('publish',{...fields,price:100});
      const adjusted={...fields,sizes:[{label:'L',stock:4}],colours:[{name:'Blue',hex:'#0000ff'}]};
      await apply('publish',adjusted);
      if (!legacy) {
        await fixture('checkout_stock/'+id,{count:{integerValue:'1'},orderId:{stringValue:'test'},phase:{stringValue:'held'}});
        await apply('publish',{...adjusted,price:110});
        for (const invalid of [{...adjusted,colours:fields.colours},{...adjusted,sizes:fields.sizes}]) {
          await apply('save',invalid);
          await denied(apply('publish',invalid));
        }
        const live=(await getDoc(doc(admin,'products',id))).data();
        assert.deepEqual(live.sizes,adjusted.sizes);
        assert.deepEqual(live.colours,adjusted.colours);
      }
      await apply('archive');
      await denied(loadProduct(customer,id));
    } finally {
      await server.close();
      if(legacy) await load(await readFile('firestore.rules','utf8'));
    }
  });

});
