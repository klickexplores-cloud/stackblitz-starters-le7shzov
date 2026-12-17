import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { stagingPin, validateEnvironment, approvedStorefront } from '../src/lib/environment.ts';
import media from '../media-worker/worker.mjs';
import newsletter, { NewsletterIntake } from '../newsletter/worker.mjs';
import checkout from '../checkout-worker/worker.mjs';
import { approvedStaging } from '../checkout-worker/isolation.mjs';
import { privateDeliveryVerified } from '../media-worker/private-proof.mjs';

const local = 'http://127.0.0.1:5173';
const emulator = {
  VITE_FIREBASE_USE_EMULATORS:'true', VITE_FIREBASE_PROJECT_ID:'demo-klick',
  VITE_FIREBASE_AUTH_DOMAIN:'demo-klick.firebaseapp.com', VITE_FIREBASE_API_KEY:'demo-key',
  VITE_FIREBASE_APP_ID:'demo-app',
};
const syntheticKey = 'AIza' + 'x'.repeat(35);
const stage = { origin:'https://store.synthetic.workers.dev', projectId:'klick-stage-fixture',
  apiKeySha256:createHash('sha256').update(syntheticKey).digest('hex'), appId:'1:123456:web:abcdef' };
const staging = {
  VITE_KLICK_ENV:'staging', VITE_SITE_URL:stage.origin,
  VITE_FIREBASE_PROJECT_ID:stage.projectId, VITE_FIREBASE_AUTH_DOMAIN:stage.projectId+'.firebaseapp.com',
  VITE_FIREBASE_API_KEY:syntheticKey, VITE_FIREBASE_APP_ID:stage.appId,
};

test('unconfigured storefront and blank legacy example remain offline',async()=>{
  for (const env of [{},{VITE_KLICK_ENV:'demo'},{VITE_SITE_URL:local,VITE_FIREBASE_API_KEY:'',VITE_NEWSLETTER_URL:''}]) {
    assert.deepEqual(await validateEnvironment(env,false,stage.origin),
      {profile:'demo',firebase:null,media:null,checkout:null,turnstile:null,newsletter:null});
  }
});

test('only development loopback accepts explicit and legacy synthetic emulator settings',async()=>{
  for(const env of [emulator,{...emulator,VITE_KLICK_ENV:'emulator'}]) {
    const resolved=await validateEnvironment({...env,VITE_MEDIA_WORKER_URL:local,VITE_CHECKOUT_WORKER_URL:local},true,local);
    assert.equal(resolved.firebase.projectId,'demo-klick');
    assert.equal(resolved.media,local);
    assert.equal(resolved.checkout,local);
    await assert.rejects(()=>validateEnvironment(env,false,local));
    await assert.rejects(()=>validateEnvironment(env,true,stage.origin));
  }
  for(const key of Object.keys(emulator)) await assert.rejects(()=>validateEnvironment({...emulator,[key]:''},true,local));
});

test('reject mixed profiles, nonlocal adapters, production data and unexpected public settings',async()=>{
  for (const patch of [
    {VITE_KLICK_ENV:'demo'},{VITE_KLICK_ENV:'production'},{VITE_KLICK_ENV:'typo'},
    {VITE_FIREBASE_PROJECT_ID:'klick-executive-collection'}, {VITE_FIREBASE_USE_EMULATORS:'TRUE'},
    {VITE_FIREBASE_AUTH_DOMAIN:'other.firebaseapp.com'}, {VITE_FIREBASE_API_KEY:'other'},
    {VITE_CHECKOUT_WORKER_URL:stage.origin},{VITE_MEDIA_WORKER_URL:'http://127.0.0.1:8080/path'},
    {VITE_TURNSTILE_SITE_KEY:'fixture'},{VITE_NEWSLETTER_URL:stage.origin},
    {VITE_PAYSTACK_SECRET:'fixture'},{VITE_CLOUDINARY_API_SECRET:'fixture'},
  ]) await assert.rejects(()=>validateEnvironment({...emulator,...patch},true,local),/connections disabled/);
  await assert.rejects(()=>validateEnvironment({VITE_FIREBASE_PROJECT_ID:stage.projectId},true,local));
});

test('staging requires reviewed values and exact runtime origin, independent of checkout approval',async()=>{
  assert.equal(approvedStorefront,null);
  assert.equal(approvedStaging,null);
  await assert.rejects(()=>validateEnvironment(staging,false,stage.origin));
  const result=await validateEnvironment(staging,false,stage.origin,stage);
  assert.equal(result.firebase.projectId,stage.projectId);
  assert.equal(result.checkout,null);
  assert.equal(result.media,null);
  await assert.rejects(()=>validateEnvironment(staging,false,local,stage));
  await assert.rejects(()=>validateEnvironment(staging,true,stage.origin,stage));
  for(const key of Object.keys(staging)) await assert.rejects(()=>validateEnvironment({...staging,[key]:'other'},false,stage.origin,stage));
  const project='klick-executive-collection';
  await assert.rejects(()=>validateEnvironment({...staging,VITE_FIREBASE_PROJECT_ID:project,
    VITE_FIREBASE_AUTH_DOMAIN:project+'.firebaseapp.com'},false,stage.origin,{...stage,projectId:project}));
});

test('hosted entry points and background delivery stay off without separate review',async()=>{
  const env={KLICK_ENV:'staging',FIREBASE_PROJECT_ID:stage.projectId,STOREFRONT_ORIGIN:stage.origin,
    MEDIA_ENVIRONMENT:'staging',MEDIA_ALLOWED_ORIGINS:stage.origin,CHECKOUT_MODE:'test',CHECKOUT_RECOVERY_ENABLED:'true'};
  assert.equal(await privateDeliveryVerified(env),false);
  const request=new Request(stage.origin,{headers:{Origin:stage.origin}});
  for(const handler of [checkout,media,newsletter]) assert.equal((await handler.fetch(request,env)).status,503);
  await checkout.scheduled(null,env);
  const queue=new NewsletterIntake({storage:{}},env);
  assert.equal((await queue.fetch(request)).status,503);
  await assert.rejects(queue.alarm(),/disabled/);
});

test('Vite rejects an unapproved staging build and unsupported public values before bundling',async()=>{
  const {resolveConfig} = await import('vite');
  const config = {logLevel:'silent',envFile:false};
  await assert.rejects(resolveConfig({...config,mode:'staging'},'build','production','production'),/Staging requires|connections disabled/);
  const key = 'VITE_UNSUPPORTED_TEST_SETTING';
  const previous = process.env[key];
  try {
    process.env[key] = 'synthetic-value';
    await assert.rejects(resolveConfig(config,'build','production','production'),error=>
      error.message.includes('connections disabled') && !error.message.includes(process.env[key]));
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
});

test('offline pin tool emits only public identifiers and the expected SHA-256 digest', async () => {
  assert.deepEqual(await stagingPin(staging),stage);
  const run = env => spawnSync(process.execPath,['config/firebase-pin.mjs'],{env,encoding:'utf8'});
  const good = run(staging);
  assert.equal(good.status,0);
  assert.deepEqual(JSON.parse(good.stdout),stage);
  const bad = run({...staging,VITE_FIREBASE_API_KEY:'synthetic-private-marker'});
  assert.equal(bad.status,1);
  assert.equal(bad.stdout,'');
  assert.doesNotMatch(bad.stderr,/synthetic-private-marker/);
  await assert.rejects(validateEnvironment(staging,false,stage.origin));
});

test('even complete staging pins require a dedicated Worker, staging namespace and Web SDK values', async () => {
  for (const patch of [
    {VITE_SITE_URL:'https://store.synthetic.workers.dev/'},
    {VITE_SITE_URL:'https://alias.store.synthetic.workers.dev'},
    {VITE_SITE_URL:'https://store.example.test'},
    {VITE_FIREBASE_PROJECT_ID:'klick-executive-collection',VITE_FIREBASE_AUTH_DOMAIN:'klick-executive-collection.firebaseapp.com'},
    {VITE_FIREBASE_AUTH_DOMAIN:'other.firebaseapp.com'},
    {VITE_FIREBASE_APP_ID:'1:123:android:abcd'},
    {VITE_FIREBASE_USE_EMULATORS:'false'},
    {VITE_MEDIA_WORKER_URL:local},{VITE_CHECKOUT_WORKER_URL:local},
  ]) {
    const env = {...staging,...patch};
    await assert.rejects(async()=>stagingPin(env));
    await assert.rejects(validateEnvironment(env,false,env.VITE_SITE_URL,{
      ...stage,origin:env.VITE_SITE_URL,projectId:env.VITE_FIREBASE_PROJECT_ID,appId:env.VITE_FIREBASE_APP_ID,
    }));
  }
  await assert.rejects(validateEnvironment({...staging,VITE_FIREBASE_API_KEY:'AIza'+'y'.repeat(35)},false,stage.origin,stage));
  await assert.rejects(validateEnvironment(staging,false,stage.origin,{...stage,apiKeySha256:''}));
});

test('staging template lists exactly the reviewed fields and cannot itself activate Firebase', async () => {
  const { readFileSync } = await import('node:fs');
  const { parseEnv } = await import('node:util');
  const fields = parseEnv(readFileSync('config/firebase-staging.env.example','utf8'));
  assert.deepEqual(Object.keys(fields).sort(),Object.keys(staging).sort());
  await assert.rejects(stagingPin(fields));
  await assert.rejects(validateEnvironment(fields,false,fields.VITE_SITE_URL));
});
