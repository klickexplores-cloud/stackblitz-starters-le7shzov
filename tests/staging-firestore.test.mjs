import { privateRules } from '../scripts/staging-rules.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  collection, connectFirestoreEmulator, doc, getDocFromServer, getDocsFromServer,
  getFirestore, query, setDoc, setLogLevel, where, writeBatch,
} from 'firebase/firestore';
import { createServer } from 'vite';

// No environment overrides, live credentials, or shared browser-test namespace.
const projectId = 'demo-klick-rehearsal';
const host = '127.0.0.1';
const port = 8181;
const base = `http://${host}:${port}`;
const database = `projects/${projectId}/databases/(default)`;
const lock = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} { allow read, write: if false; }
  }
}`;
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const denied = promise => assert.rejects(promise, {code: 'permission-denied'});

async function emulator(path, options) {
  const result = await fetch(base + path, options);
  assert.ok(result.ok, await result.text());
}

function policy(content) {
  return emulator('/emulator/v1/projects/' + projectId + ':securityRules', {
    method: 'PUT', body: JSON.stringify({rules:{files:[{content}]}}),
  });
}

function setRole(active) {
  return emulator('/v1/' + database + '/documents/administrators/reviewer', {
    method: 'PATCH', headers: {authorization:'Bearer owner','content-type':'application/json'},
    body: JSON.stringify({fields:{role:{booleanValue:active}}}),
  });
}

test('staging index manifest covers order audit filtering and descending history', async () => {
  const {firestore} = JSON.parse(await read('firebase.json'));
  assert.equal(firestore.rules, 'firestore.rules');
  const {indexes} = JSON.parse(await read(firestore.indexes));
  assert.ok(indexes.some(index => index.collectionGroup === 'checkout_audit' &&
    index.queryScope === 'COLLECTION' && index.fields.length === 2 &&
    index.fields[0].fieldPath === 'order' && index.fields[0].order === 'ASCENDING' &&
    index.fields[1].fieldPath === 'at' && index.fields[1].order === 'DESCENDING'));
});

test('staging rehearsal from locked database through import, revocation and rollback', async t => {
  setLogLevel('silent');
  const apps = [];
  function client(uid) {
    const app = initializeApp({projectId}, uid ?? 'guest');
    apps.push(app);
    const db = getFirestore(app);
    connectFirestoreEmulator(db,host,port,uid ? {mockUserToken:{sub:uid}} : {});
    return db;
  }
  const admin = client('reviewer');
  const tester = client('tester');
  const user = client('ordinary');
  const guest = client();
  const get = (db,path) => getDocFromServer(doc(db,path));
  const list = (db,path) => getDocsFromServer(query(collection(db,path),where('status','==','published')));
  const server = await createServer({configFile:false,server:{middlewareMode:true,watch:null}});
  const clear = () => emulator('/emulator/v1/' + database + '/documents',{method:'DELETE'});
  t.after(async () => {
    await Promise.all(apps.map(deleteApp));
    await server.close();
    await policy(lock);
    await clear();
  });
  await policy(lock);
  await clear();
  await setRole(true);
  const role = 'administrators/reviewer';
  const sample = 'products/ex-burgundy-2pc';
  const draft = 'page_drafts/rehearsal';
  await denied(get(admin,role));
  await denied(setDoc(doc(admin,draft),{title:'Locked'}));
  await denied(list(guest,'products'));

  const baseRules = await read('firestore.rules');
  assert.throws(() => privateRules(baseRules + ' '), /Shared policy changed/);
  await policy(privateRules(baseRules));
  const membership = 'staging_testers/tester';
  const setTester = enabled => emulator('/v1/' + database + '/documents/' + membership, {
    method:'PATCH', headers:{authorization:'Bearer owner','content-type':'application/json'},
    body: JSON.stringify({fields:{enabled}}),
  });
  await setTester({booleanValue:true});
  assert.equal((await get(admin,role)).data().role,true);
  const {initializeStarterContent,reviewStarterContent} =
    await server.ssrLoadModule('/src/services/initializeContent.ts');
  const {starterDocuments} = await server.ssrLoadModule('/src/data/starterContent.ts');
  const expected = starterDocuments();
  const settings = expected.find(record => record.path === 'site_settings/main');
  const invalid = writeBatch(admin);
  for (const {path,data} of expected) {
    invalid.set(doc(admin,path),path === settings.path ? {...data,navExtra:true} : data);
  }
  await denied(invalid.commit());
  assert.equal((await reviewStarterContent(admin)).missing.length,119);
  for (const patch of [
    {theme:{body:'invalid'}}, {brandMedia:{extra:true}}, {whatsapp:{visible:'yes'}},
    {navigation:[...settings.data.navigation,{label:'Last',href:'/admin'}]},
    {navigation:settings.data.navigation.map((link,i) => i === 0 ? {...link,notes:'private'} : link)},
    {navigation:settings.data.navigation.map((link,i) => i === 0 ? {...link,href:'/admin'} : link)},
  ]) await denied(setDoc(doc(admin,settings.path),{...settings.data,...patch}));
  await denied(initializeStarterContent(user));
  assert.equal((await reviewStarterContent(admin)).missing.length,119);
  assert.deepEqual(await initializeStarterContent(admin),{created:119,skipped:0});
  assert.deepEqual(await initializeStarterContent(admin),{created:0,skipped:119});
  const paths = [...new Set(expected.map(record => record.path.split('/')[0]))];
  assert.equal(expected.filter(record => record.data.status === 'published').length,43);
  // Seed outside the starter import. A successful admin read guards against testing a nonexistent path.
  const orders = 'checkout_orders';
  const orderPath = orders + '/synthetic';
  const listOrders = db => getDocsFromServer(collection(db,orders));
  await emulator('/v1/' + database + '/documents/' + orderPath, {
    method:'PATCH', headers:{authorization:'Bearer owner','content-type':'application/json'},
    body:JSON.stringify({fields:{synthetic:{booleanValue:true}}}),
  });
  assert.deepEqual((await get(admin,orderPath)).data(),{synthetic:true});
  assert.deepEqual((await listOrders(admin)).docs.map(d => d.ref.path),[orderPath]);
  for (const db of [guest,user,tester,admin]) {
    await denied(setDoc(doc(db,membership),{enabled:true}));
    await denied(getDocsFromServer(collection(db,'staging_testers')));
    await denied(setDoc(doc(db,'administrators/tester'),{role:true}));
    if (db !== tester) await denied(get(db,membership));
    if (db !== admin) {
      await denied(get(db,sample));
      await denied(get(db,role));
      await denied(setDoc(doc(db,'categories/new'),{status:'published'}));
      await denied(get(db,orderPath));
      await denied(listOrders(db));
      await denied(get(db,'subscribers/private'));
    }
    if (db === guest || db === user) {
      await denied(get(db,'pages/about'));
      for (const path of paths) await denied(list(db,path));
      continue;
    }
    for (const path of paths) {
      const result = await list(db,path);
      assert.deepEqual(result.docs.map(d => d.ref.path).sort(),expected.filter(record =>
        record.path.startsWith(path+'/') && record.data.status === 'published').map(record => record.path).sort());
    }
  }
  assert.equal((await get(tester,membership)).data().enabled,true);
  assert.equal((await get(tester,'pages/about')).data().status,'published');
  await denied(getDocsFromServer(collection(tester,'products')));
  await denied(initializeStarterContent(tester));
  for (const value of [{booleanValue:false},{stringValue:'true'}]) {
    await setTester(value);
    await denied(get(tester,'pages/about'));
    await denied(list(tester,'pages'));
  }
  await setTester({booleanValue:true});
  assert.equal((await get(admin,sample)).data().status,'draft');
  await setDoc(doc(admin,draft),{title:'Before revocation'});
  await setRole(false);
  await denied(get(admin,orderPath));
  await denied(listOrders(admin));
  await denied(get(admin,sample));
  await denied(get(admin,draft));
  await denied(setDoc(doc(admin,draft),{title:'After revocation'}));
  await denied(get(admin,'pages/about'));
  await setRole(true);
  assert.equal((await get(admin,draft)).data().title,'Before revocation');

  await policy(lock);
  await denied(get(admin,role));
  await denied(get(admin,draft));
  await denied(get(tester,'pages/about'));
  await denied(get(guest,'pages/about'));
  await denied(list(user,'categories'));
});
