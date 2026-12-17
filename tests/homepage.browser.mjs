import { privateRules } from '../scripts/staging-rules.mjs';
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { Readable } from 'node:stream';
import { createCheckoutWorker } from '../checkout-worker/worker.mjs';
import { checkoutEmulator, FakePaystack, deliveryZone, stockProduct } from './checkout-fake.mjs';
import { createMediaHandler } from '../media-worker/worker.mjs';
import { FakeCloudinary, png as mediaFixture, stagingStore } from './media-fake.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { build, preview } from 'vite';
import { setTimeout as sleep } from 'node:timers/promises';
test('Homepage Builder, Website Settings and storefront regressions in Chromium', { timeout: 120_000 }, async (t) => {
  const fixture = Date.now();
  const project = 'demo-klick-homepage-browser-' + fixture;
  const root='http://127.0.0.1:8181';
  const endpoint=root+'/v1/projects/'+project+'/databases/(default)/documents/';
  const workerEnv = {
    FIREBASE_PROJECT_ID: project, FIREBASE_API_KEY: 'demo-key',
    FIREBASE_MEDIA_WRITER_EMAIL: 'media-browser-' + fixture + '@example.test',
    FIREBASE_MEDIA_WRITER_PASSWORD: 'isolated-media-fixture-password',
  };
  const provider = new FakeCloudinary();
  const handler = createMediaHandler({ database: stagingStore(workerEnv), provider, privateVerified: () => true });
  const worker = createHttpServer(async (request, response) => {
    try {
      const incoming = new Request('http://127.0.0.1' + request.url, {
        method: request.method, headers: request.headers,
        ...(request.method === 'PUT' || request.method === 'POST' ? { body: Readable.toWeb(request), duplex: 'half' } : {}),
      });
      const result = await handler(incoming, workerEnv);
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(Buffer.from(await result.arrayBuffer()));
    } catch { response.writeHead(500).end(); }
  });
  await new Promise((resolve) => worker.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    worker.close(resolve);
    worker.closeAllConnections();
  }));
  const checkoutOrigin = 'https://checkout-fixture.example.test';
  let actualOrigin = '';
  let checkoutTime = fixture;
  const checkoutEnv = {
    ...workerEnv, FIREBASE_CHECKOUT_VERIFIER_EMAIL:'verifier-' + fixture + '@example.test',
    FIREBASE_CHECKOUT_VERIFIER_PASSWORD:'isolated-fake-verifier', FIREBASE_CHECKOUT_WRITER_EMAIL: 'checkout-browser-' + fixture + '@example.test',
    FIREBASE_CHECKOUT_WRITER_PASSWORD: 'isolated-checkout-writer-password', CHECKOUT_MODE: 'test',
    CHECKOUT_STOREFRONT_ORIGIN: checkoutOrigin, CHECKOUT_RECOVERY_ENABLED: 'true',
    CHECKOUT_RATE_SECRET: 'synthetic-checkout-rate-key-in-chromium', PAYSTACK_TEST_SECRET: 'sk_test_synthetic_browser_fixture',
    PAYSTACK_ALLOW_LEGACY_SIGNATURE: 'true', CHECKOUT_ACCEPT_NEW: 'true',
  };
  const fakePayments = new FakePaystack();
  const testCheckout = createCheckoutWorker({ database: checkoutEmulator(checkoutEnv), provider: fakePayments, now: () => checkoutTime });
  const checkoutServer = createHttpServer(async (request, response) => {
    try {
      const headers = new Headers(request.headers);
      if (headers.get('Origin') === actualOrigin) headers.set('Origin', checkoutOrigin);
      const input = new Request(checkoutOrigin + request.url, { method: request.method, headers,
        ...(request.method === 'POST' ? { body: Readable.toWeb(request), duplex: 'half' } : {}) });
      const result = await testCheckout.fetch(input, checkoutEnv);
      const outgoing = Object.fromEntries(result.headers);
      if (outgoing['access-control-allow-origin'] === checkoutOrigin) outgoing['access-control-allow-origin'] = actualOrigin;
      response.writeHead(result.status, outgoing);
      response.end(Buffer.from(await result.arrayBuffer()));
    } catch { response.writeHead(500).end(); }
  });
  await new Promise((resolve) => checkoutServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    checkoutServer.close(resolve);
    checkoutServer.closeAllConnections();
  }));
  Object.assign(process.env, {
    NODE_ENV: 'development',
    VITE_KLICK_ENV: 'emulator',
    VITE_FIREBASE_USE_EMULATORS: 'true',
    VITE_FIREBASE_PROJECT_ID: project,
    VITE_FIREBASE_AUTH_DOMAIN: project + '.firebaseapp.com',
    VITE_FIREBASE_API_KEY: 'demo-key',
    VITE_FIREBASE_APP_ID: 'demo-app',
    VITE_NEWSLETTER_URL: '',
    VITE_TURNSTILE_SITE_KEY: '',
    VITE_CHECKOUT_WORKER_URL: 'http://127.0.0.1:' + checkoutServer.address().port,
    VITE_MEDIA_WORKER_URL: 'http://127.0.0.1:' + worker.address().port,
  });
  const directory = await fs.mkdtemp(join(tmpdir(), 'klick-homepage-browser-'));
  const buildOptions = { outDir: join(directory, 'dist'), emptyOutDir: true };
  await build({ build: buildOptions, logLevel: 'error' });
  const vite = await preview({ build: buildOptions, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => {
    const closing = vite.close();
    vite.httpServer.closeAllConnections?.();
    return closing;
  });
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  workerEnv.MEDIA_ALLOWED_ORIGINS = origin;
  actualOrigin = origin;
  const rules=await fs.readFile('firestore.rules','utf8');
  assert.ok((await fetch(root+'/emulator/v1/projects/'+project+':securityRules',{method:'PUT',body:JSON.stringify({rules:{files:[{content:rules}]}})})).ok);
  t.after(() => fetch(root+'/emulator/v1/projects/'+project+'/databases/(default)/documents',{method:'DELETE'}));
  async function put(path,fields){
    const r=await fetch(endpoint+path,{method:'PATCH',headers:{authorization:'Bearer owner','content-type':'application/json'},body:JSON.stringify({fields})});
    assert.ok(r.ok,await r.clone().text());
  }
  function f(fields){return Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,typeof v==='number'?{integerValue:String(v)}:{stringValue:v}]));}
  await put('categories/browser-category', f({ status:'published', name:'Browser category', slug:'browser-category', order:0 }));
  await put('media/browser-front', f({ status:'published', url:'https://example.test/home-fixture.png', name:'Browser front', alt:'Front artwork', version:1 }));
  await put('media/browser-rear', f({ status:'published', url:'https://example.test/home-fixture.png', name:'Browser rear', alt:'Rear artwork', version:1 }));
  const email='review-separate-'+fixture+'@example.test', password='isolated-browser-fixture-password';
  async function addEditor(email) {
    const request=await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
    assert.ok(request.ok,await request.clone().text());
    const {localId}=await request.json();
    await put('administrators/'+localId,{role:{booleanValue:true}});
    return localId;
  }
  await addEditor(email);
  const mediaWriter = await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      email: workerEnv.FIREBASE_MEDIA_WRITER_EMAIL, password: workerEnv.FIREBASE_MEDIA_WRITER_PASSWORD, returnSecureToken: true,
    }),
  });
  assert.ok(mediaWriter.ok);
  await put('media_operators/' + (await mediaWriter.json()).localId, { enabled: { booleanValue: true } });
  async function connect(activePort){
    const [port]=(await fs.readFile(activePort,'utf8')).split('\n');
    let tab;
    for (let attempt = 0; attempt < 40 && !tab; attempt++) {
      const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      tab = targets.find(({ type }) => type === 'page');
      if (!tab) await sleep(100);
    }
    assert.ok(tab, 'Chromium page target did not load');
    const ws=new WebSocket(tab.webSocketDebuggerUrl); await new Promise(resolve=>ws.addEventListener('open',resolve,{once:true}));
    const callbacks=new Map();
    const listeners=new Map();
    let key=0;
    ws.addEventListener('message',({data})=>{
      const e=JSON.parse(data);
      if(e.id){callbacks.get(e.id)?.(e);callbacks.delete(e.id);}
      else listeners.get(e.method)?.(e.params);
    });
    const cmd=(method,params={})=>new Promise((resolve,reject)=>{const id=++key;callbacks.set(id,({result,error})=>error?reject(error):resolve(result));ws.send(JSON.stringify({id,method,params}));});
    async function evaluate(expression){
      const reply=await cmd('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      if(reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description||reply.exceptionDetails.text);
      return reply.result?.value;
    }
    async function wait(expression,label){
      for(let i=0;i<135;i++){try{if(await evaluate(expression)) return;}catch(e){if(!String(e).includes('context'))throw e;}await sleep(100);}
      throw Error(label+' | '+await evaluate(`location.href+' | '+document.querySelector('main')?.innerText.slice(0,500)`));
    }
    function text(value){return wait('document.body?.textContent.includes('+JSON.stringify(value)+')',value);}
    async function click(label){assert.ok(await evaluate(`(() => {const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(label)}); if(!b||b.disabled)return false;b.click();return true;})()`),label);}
    async function input(selector,value){await evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);}
    async function field(label, value, selector = 'input,select,textarea') {
      assert.ok(await evaluate(`(() => {
        const label = [...document.querySelectorAll('label')].find(e => e.firstChild?.textContent.trim() === ${JSON.stringify(label)} || e.innerText.trim() === ${JSON.stringify(label)});
        const el = label?.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        const proto = Object.getPrototypeOf(el);
        Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});
        el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true})); return true;
      })()`), label);
    }
    await cmd('Page.enable');
    return {cmd,field,on:(method, handler)=>listeners.set(method,handler),metrics:width=>cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false}), nav:path=>cmd('Page.navigate',{url:origin+path}),evaluate,wait,text,click,input,close:()=>ws.close()};
  }
  const browsers = [];
  t.after(async () => {
    await Promise.all(browsers.map(async ({ child, exited }) => {
      child.kill();
      await exited;
    }));
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 });
  });
  async function openBrowser(name) {
    const profile = join(directory, name);
    const activePort = join(profile, 'DevToolsActivePort');
    const child = spawn(process.env.KLICK_CHROMIUM || 'chromium', [
      '--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking',
      '--no-first-run', '--no-proxy-server', '--remote-debugging-port=0', '--user-data-dir='+profile, 'about:blank',
    ], { stdio: 'ignore' });
    const exited = new Promise(resolve => {
      child.once('exit', () => resolve());
      child.once('error', resolve);
    });
    browsers.push({ child, exited });
    for (let attempt = 0; attempt < 60; attempt++) {
      if (await fs.stat(activePort).catch(() => null)) {
        const session = await connect(activePort);
        t.after(() => session.close());
        return session;
      }
      const failure = await Promise.race([exited.then(error => error || new Error('Chromium closed.')), sleep(100)]);
      if (failure) throw failure;
    }
    throw new Error('Chromium did not open its local debugging port.');
  }
  const [editor, guest] = await Promise.all([openBrowser('editor'), openBrowser('guest')]);


  function asValue(value) {
    if (Array.isArray(value)) return {arrayValue:{values:value.map(asValue)}};
    if (typeof value === 'object') return {mapValue:{fields:asFields(value)}};
    if (typeof value === 'number') return Number.isInteger(value) ? {integerValue:String(value)} : {doubleValue:value};
    if (typeof value === 'boolean') return {booleanValue:value};
    return {stringValue:value};
  }
  function asFields(value) {
    return Object.fromEntries(Object.entries(value).map(([key, data])=>[key,asValue(data)]));
  }



  const now=Date.now();
  const dottedId='legacy.news-'+now;
  const visibleArticle={id:dottedId,type:'newsletter',order:0,visible:true,status:'published',config:{heading:'Existing dotted record',text:'A valid legacy section ID.'}};
  await put('homepage_sections/'+dottedId,asFields(visibleArticle));
  await put('homepage_sections/main-news',asFields({id:'main-news',type:'newsletter',order:1,visible:true,status:'published',
    config:{heading:'Existing homepage newsletter',text:'Editorial test'}}));
  await put('homepage_sections/editorial-fixture',asFields({id:'editorial-fixture',type:'editorial_tiles',order:2,visible:true,status:'published',
    config:{tiles:[
      {caption:'Editorial review heading',mediaId:'browser-front',ratio:'square',align:'left',cropDesktop:'bottom',cropMobile:'top',ctaHref:'/shop'},
      {caption:'Second tile',mediaId:'browser-rear'},
    ]}}));
  await put('media/disallowed-relative',asFields({status:'published',name:'Relative fixture',url:'/logo-color.png'}));
  const press = async (browser, label) => {
    await browser.wait(`[...document.querySelectorAll('main button,dialog button')].some(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled)`,label);
    await browser.click(label);
  };
  const clickSelector = async (browser, selector) => {
    await browser.wait(`!!document.querySelector(${JSON.stringify(selector)})`, selector);
    return browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  };
  async function verifyPreview(width, label, crop) {
    await press(editor,label);
    await editor.wait(`(()=>{const f=document.querySelector('iframe');const image=f?.contentDocument?.querySelector('img');
      return !!image && f.contentWindow.innerWidth===${width} && f.contentWindow.getComputedStyle(image).objectPosition===${JSON.stringify(crop)};})()`,'preview crop '+width);
    assert.ok(await editor.evaluate(`(()=>{const f=document.querySelector('iframe');const d=f.contentDocument;const p=d.querySelector('section[aria-label="Editorial"] p');
      return d.querySelector('form input').disabled && d.querySelector('form button').disabled
        && !d.querySelector('a[href],script') && f.contentWindow.getComputedStyle(p).textAlign==='left';})()`));
    const frames=await editor.cmd('Page.getFrameTree');
    const child=frames.frameTree.childFrames[0].frame.id;
    const ax=await editor.cmd('Accessibility.getFullAXTree',{frameId:child});
    assert.ok(ax.nodes.some(n=>n.role?.value==='heading'&&n.name?.value?.toLowerCase()==='existing homepage newsletter'));
    assert.ok(ax.nodes.some(n=>n.name?.value?.toLowerCase().includes('editorial review heading')));
    await editor.cmd('Page.bringToFront');
    await editor.evaluate(`document.querySelector('iframe').contentDocument.querySelector('main').focus()`);
    assert.ok(await editor.evaluate(`document.querySelector('iframe').contentDocument.activeElement.matches('main[tabindex="0"]')`));
    await editor.cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'PageDown',code:'PageDown',windowsVirtualKeyCode:34});
    await editor.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'PageDown',code:'PageDown',windowsVirtualKeyCode:34});
    await editor.wait("document.querySelector('iframe').contentDocument.querySelector('main').scrollTop > 0",'keyboard scrolled preview '+width);
    await editor.evaluate(`(()=>{const d=document.querySelector('iframe').contentDocument; d.querySelector('form').requestSubmit(); d.querySelector('section[aria-label="Editorial"] .group').click();})()`);
    assert.ok(await editor.evaluate("location.pathname === '/admin/homepage' && document.querySelector('iframe').contentDocument.URL==='about:srcdoc'"));
  }

  await guest.metrics(390);
  await guest.nav('/');
  await guest.text('Existing dotted record');
  await editor.nav('/admin/homepage');
  await editor.wait("location.pathname === '/admin/login' && !!document.querySelector('main form')",'admin gate');
  await editor.evaluate(`(() => {const form=document.querySelector('main form'); form.elements.email.value=${JSON.stringify(email)}; form.elements.password.value=${JSON.stringify(password)}; form.requestSubmit();})()`);
  await editor.text('Dashboard');
  await clickSelector(editor,'nav a[href="/admin/homepage"]');
  await editor.text('Existing dotted record');
  await verifyPreview(390,'Mobile preview','50% 0%');
  await verifyPreview(1440,'Desktop preview','50% 100%');
  console.log('PASS preview text and headings exposed to accessibility tree, Page Down scrolls both widths, and navigation and newsletter controls are inactive.');

  await press(editor,'Edit sections');
  await press(editor,'Editorial tiles');
  assert.ok(await editor.evaluate(`!Array.from(document.querySelectorAll('select option')).some(o=>o.value==='disallowed-relative')`));
  await editor.cmd('Page.bringToFront');
  await editor.evaluate(`document.querySelector('button[aria-label="Move section 3 up"]').focus()`);
  await editor.cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});
  await editor.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
  await editor.text('Moved Editorial tiles to position 2.');
  await press(editor,'Existing dotted record');
  await editor.field('Heading','Preserved dotted newsletter');
  await press(editor,'Save draft');
  await editor.text('Draft saved. The live homepage is unchanged.');
  await guest.text('Existing dotted record');
  await press(editor,'Publish homepage');
  await press(editor,'Confirm publish');
  await editor.text('Homepage published.');
  await guest.text('Preserved dotted newsletter');
  const publication = await (await fetch(endpoint+'homepage_sections/'+dottedId)).json();
  assert.equal(publication.fields.id.stringValue,dottedId);
  assert.equal((await fetch(endpoint+'homepage_drafts/main')).status,403);
  for (const url of ['/logo-color.png', 'http://example.test/image.png', 42]) {
    const selector = 'section[aria-label=Editorial] img[alt="' + url + '"]';
    await put('media/browser-front', asFields({ status: 'published', url, alt: String(url) }));
    await guest.wait(
      `document.querySelector(${JSON.stringify(selector)})?.src.startsWith('data:image/svg+xml')`,
      'unsafe legacy homepage media uses the fallback',
    );
  }
  await put('media/browser-front', asFields({ status: 'published', url: 'https://example.test/home-fixture.png', alt: 'Front artwork' }));
  console.log('PASS legacy dotted ID retained and edited in place. Relative media hidden from picker, and unsafe legacy media renders the image fallback.');

  for (let i=0;i<3;i++) {
    await editor.evaluate(`[...document.querySelector('main fieldset ol li').querySelectorAll('button')].find(b=>b.textContent==='Remove').click()`);
    await press(editor,'Remove section');
  }
  await editor.field('Section type','product_row');
  await press(editor,'Add section');
  await editor.field('Heading','Only featured products');
  await editor.field('Product source','featured');
  await press(editor,'Publish homepage');
  await press(editor,'Confirm publish');
  await editor.text('content visitors can see');
  await guest.text('Preserved dotted newsletter');
  console.log('PASS exact empty Featured Products publication blocked and old guest homepage retained.');

  const product={id:'featured-proof',slug:'featured-proof',name:'Featured product fixture',description:'Local fixture',
    categoryId:'browser-category',price:190,imageIds:['browser-front'],sizes:[{label:'M',stock:1}],colours:[],specs:[],
    featured:true,status:'published'};
  await put('products/featured-proof',asFields(product));
  await press(editor,'Publish homepage');
  await press(editor,'Confirm publish');
  await editor.text('Homepage published.');
  await guest.text('Featured product fixture');
  await editor.field('Heading','Private draft copy');
  await press(editor,'Save draft');
  await editor.text('Draft saved. The live homepage is unchanged.');
  for (const state of ['draft','archived']) {
    await put('products/featured-proof',asFields({...product,status:state}));
    await guest.text('Explore the shop');
    assert.ok(await guest.evaluate("!document.querySelector('main').textContent.includes('Private draft copy')"));
    await put('products/featured-proof',asFields(product));
    await guest.text('Featured product fixture');
  }
  console.log('PASS guest sees branded fallback after unpublication or archival, with no draft text, and product row returns when restored.');
  async function escape(browser) {
    await browser.cmd('Page.bringToFront');
    const key = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
    await browser.cmd('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
    await browser.cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  }

  await t.test('legacy navigation stays published until the administrator reviews it', async () => {
    const legacy = [
      { label: 'Filtered shop', href: '/shop?q=burgundy' },
      ...Array.from({ length: 6 }, (_, index) => ({ label: 'Legacy link ' + index, href: '/shop' })),
    ];
    await put('site_settings/main', asFields({ status: 'published', brandName: 'Legacy store', navigation: legacy }));
    await guest.metrics(1440);
    await guest.wait("document.querySelector('header nav a[href=\"/shop?q=burgundy\"]')?.textContent === 'Filtered shop'", 'legacy guest links loaded');
    const actual = await guest.evaluate("[...document.querySelectorAll('header nav[aria-label=Main] a')].map(a => ({ label: a.textContent, href: a.getAttribute('href') }))");
    assert.deepEqual(actual, legacy);
    await clickSelector(editor, 'nav a[href="/admin/settings"]');
    await editor.text('Published navigation contains legacy links.');
    await press(editor, 'Navigation');
    await editor.wait("[...document.querySelectorAll('fieldset input')].some(input => input.value === 'Legacy link 5')", 'seventh legacy link remains editable');
    await press(editor, 'Publish settings');
    await press(editor, 'Confirm publish');
    await editor.text('Use up to six links in each group.');
    const live = await fetch(endpoint + 'site_settings/main').then((response) => response.json());
    assert.equal(live.fields.navigation.arrayValue.values.length, legacy.length);
  });

  await t.test('settings are private until published and previews are responsive and read-only', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJ1cAAAAASUVORK5CYII=';
    const assetUrl = 'https://example.test/branding-image.png';
    for (const profile of [editor, guest]) {
      profile.on('Fetch.requestPaused', ({ requestId }) => void profile.cmd('Fetch.fulfillRequest', {
        requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'image/png' }], body: png,
      }));
      await profile.cmd('Fetch.enable', { patterns: [{ urlPattern: assetUrl + '*' }] });
    }
    await put('media/settings-brand', asFields({ status: 'published', url: assetUrl, name: 'Brand fixture' }));
    await put('pages/settings-policy', asFields({ status: 'published', title: 'Terms fixture', slug: 'terms', body: 'Public policy' }));
    await put('site_settings/main', asFields({ status: 'published', brandName: 'Original store', tagline: 'Original tagline',
      navigation: [{ label: 'Shop all', href: '/shop' }], currency: 'GHS' }));

    await editor.nav('/admin/settings');
    await editor.wait("location.pathname === '/admin/settings' && !!document.querySelector('main label input[value=\"Original store\"]')", 'settings loaded');
    await editor.field('Brand name', 'Reviewed store');
    await editor.field('Primary logo', 'settings-brand');
    await editor.field('Reversed logo', 'settings-brand');
    await editor.field('Favicon', 'settings-brand');
    await editor.field('Burgundy', '#EEEEEE');
    await press(editor, 'Publish settings');
    await press(editor, 'Confirm publish');
    await editor.text('4.5:1 contrast');
    await press(editor, 'Merlot');
    await editor.field('Burgundy', '#000000');
    await editor.field('Cream', '#818181');
    await editor.field('Heading typography', 'classic');
    await editor.field('Global button shape', 'soft');
    await press(editor, 'Navigation');
    await editor.field('Navigation link 1 label', 'Browse menswear');
    await press(editor, 'Add link');
    await editor.field('Navigation link 2 label', 'Published terms');
    await editor.field('Navigation link 2 destination', '/terms');
    await editor.evaluate("Array.from(document.querySelectorAll('fieldset input[type=checkbox]')).find(e=>e.parentNode.textContent.trim()==='Show collections in the mobile menu').click()");
    await press(editor, 'Footer');
    await editor.field('Help heading', 'Client services');
    await editor.evaluate("Array.from(document.querySelectorAll('fieldset input[type=checkbox]')).find(e=>e.parentNode.textContent.trim()==='Show newsletter signup above the footer').click()");
    await press(editor, 'Business details');
    await editor.field('WhatsApp Business number', '0241234567');
    await editor.field('WhatsApp preset message', 'styling');
    await editor.field('Announcement 1', 'New season preview notice');
    await press(editor, 'Save draft');
    await editor.text('Draft saved. The storefront is unchanged.');
    assert.equal((await fetch(endpoint + 'site_settings_drafts/main')).status, 403);
    assert.equal((await fetch(endpoint + 'site_settings/main').then((response) => response.json())).fields.brandName.stringValue, 'Original store');

    for (const [width, label] of [[390, 'Mobile preview'], [1440, 'Desktop preview']]) {
      await editor.metrics(width);
      await press(editor, label);
      await editor.wait(`(() => {
        const frame = document.querySelector('iframe');
        const page = frame?.contentDocument;
        return frame?.contentWindow.innerWidth === ${width} && page?.body?.textContent.includes('New season preview notice')
          && page.documentElement.dataset.buttons === 'soft' && page.querySelector('form input')?.disabled
          && page.querySelector('form button')?.disabled && !page.querySelector('a[href], script')
          && document.documentElement.scrollWidth <= innerWidth;
      })()`, 'read-only settings preview at ' + width);
      if (width === 390) {
        await editor.evaluate("document.querySelector('iframe').contentDocument.querySelector('button[aria-label=\"Open menu\"]').click()");
        await editor.wait(`(() => {const d = document.querySelector('iframe').contentDocument.querySelector('[role=dialog]');
          return d?.textContent.includes('Published terms') && !d.textContent.includes('Collections');})()`, 'custom mobile navigation');
        await editor.wait("document.querySelector('iframe').contentDocument.activeElement?.getAttribute('aria-label') === 'Close menu'", 'focus enters preview menu');
        await escape(editor);
        await editor.wait(`(() => {
          const page = document.querySelector('iframe').contentDocument;
          return !page.querySelector('[role=dialog]') && page.activeElement?.getAttribute('aria-label') === 'Open menu';
        })()`, 'Escape closes preview menu and restores focus');
      }
      await editor.evaluate("document.querySelector('iframe').contentDocument.querySelector('form').requestSubmit()");
      assert.equal(await editor.evaluate("location.pathname"), '/admin/settings');
    }

    await press(editor, 'Publish settings');
    await press(editor, 'Confirm publish');
    await editor.text('Website settings published.');
    await guest.text('New season preview notice');
    await guest.wait(`document.querySelector('link[rel=icon]').href.startsWith(${JSON.stringify(assetUrl)})`, 'guest favicon updated');
    const guestSettings = await guest.evaluate(`(() => {
      return {
        logo: document.querySelector('header img').src.startsWith(${JSON.stringify(assetUrl)}),
        footer: document.querySelector('footer').textContent.includes('Client services'),
        whatsapp: document.querySelector('a[aria-label="Chat with us on WhatsApp"]')?.href,
      };
    })()`);
    assert.equal(guestSettings.logo, true);
    assert.equal(guestSettings.footer, true);
    assert.match(guestSettings.whatsapp, /^https:\/\/wa[.]me\/233241234567[?].*styling/);

    const renderedContrast = await guest.evaluate(`(() => {
      const footer = document.querySelector('footer');
      const samples = [
        footer.querySelector('.border-t span'),
        footer.querySelector('p.text-sm'),
        [...footer.querySelectorAll('a')].find(link => link.textContent === 'WhatsApp us'),
      ];
      const luminance = rgb => rgb.match(/[0-9]+/g).slice(0, 3).map(channel => Number(channel) / 255)
        .map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
        .reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0);
      const background = luminance(getComputedStyle(footer).backgroundColor);
      return samples.map(element => (luminance(getComputedStyle(element).color) + .05) / (background + .05));
    })()`);
    assert.ok(renderedContrast.every(value => value >= 4.5), JSON.stringify(renderedContrast));

    await press(editor, 'Edit settings');
    await press(editor, 'Navigation');
    const longLabels = Array.from({ length: 6 }, (_, index) => 'W'.repeat(47) + index);
    for (const [index, label] of longLabels.entries()) {
      if (index >= 2) await press(editor, 'Add link');
      await editor.field('Navigation link ' + (index + 1) + ' label', label);
    }
    await press(editor, 'Publish settings');
    await press(editor, 'Confirm publish');
    await editor.text('Website settings published.');
    await guest.metrics(1440);
    await guest.wait("document.querySelector('header nav')?.textContent.includes('WWWWWWWW')", 'guest long navigation loaded');
    const desktopLabels = await guest.evaluate("[...document.querySelectorAll('header nav[aria-label=Main] a')].map(link => link.textContent)");
    assert.deepEqual(desktopLabels, longLabels);
    assert.ok(await guest.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'long desktop links fit the viewport');

    await guest.metrics(390);
    await clickSelector(guest, 'header button[aria-label="Open menu"]');
    await guest.wait("document.activeElement?.getAttribute('aria-label') === 'Close menu'", 'public mobile focus enters the menu');
    assert.ok(await guest.evaluate(`(() => {
      const content = document.querySelector('[role=dialog] nav');
      return content.scrollWidth <= content.clientWidth && content.textContent.includes(${JSON.stringify(longLabels[5])});
    })()`), 'long mobile links fit the menu without truncation');
    await escape(guest);
    await guest.wait("!document.querySelector('[role=dialog]') && document.activeElement?.getAttribute('aria-label') === 'Open menu'", 'Escape closes the public mobile menu and restores focus');

    await put('pages/settings-policy', asFields({ status: 'draft', title: 'Terms fixture', slug: 'terms', body: 'Now private' }));
    await guest.wait("!document.querySelector('header a[href=\"/terms\"],footer a[href=\"/terms\"]')", 'unpublished terms hidden');
    await put('media/settings-brand', asFields({ status: 'draft', url: assetUrl, name: 'Brand fixture' }));
    await guest.wait("document.querySelector('link[rel=icon]').getAttribute('href') === '/favicon.png' && document.querySelector('header img').getAttribute('src') === '/logo-color.png' && document.querySelector('footer img').getAttribute('src') === '/logo-reversed.png'", 'bundled image and favicon fallbacks');

    await press(editor, 'Reset brand defaults');
    await press(editor, 'Reset branding');
    await editor.text('reset in the editor');
    const live = await fetch(endpoint + 'site_settings/main').then((response) => response.json());
    assert.equal(live.fields.theme.mapValue.fields.burgundy.stringValue, '#000000');
    await press(editor, 'Discard changes');
    await press(editor, 'Discard draft');
    await editor.text('Draft reset to the last published settings.');
  });

  await t.test('media dashboard uploads, previews, publishes and fences selections on both viewports', async () => {
    const fixtureFile = join(directory, 'synthetic.png');
    await fs.writeFile(fixtureFile, mediaFixture);
    for (const browser of [editor, guest]) {
      browser.on('Fetch.requestPaused', ({ requestId }) => void browser.cmd('Fetch.fulfillRequest', {
        requestId, responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'image/png' }], body: mediaFixture.toString('base64'),
      }));
      await browser.cmd('Fetch.enable', { patterns: [{ urlPattern: 'https://res.cloudinary.com/klick-review/*' }] });
    }
    await guest.nav('/admin/media');
    await guest.wait("location.pathname === '/admin/login'", 'media route requires sign-in');
    await editor.nav('/admin/media');
    await editor.text('Media Library');
    await editor.wait("!Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Add image'))?.disabled", 'fake media Worker ready');
    for (const width of [390, 1440]) {
      await editor.metrics(width);
      await editor.evaluate("Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()==='Add image').focus()");
      const space = async () => {
        await editor.cmd('Input.dispatchKeyEvent', {type:'keyDown', key:' ', code:'Space', windowsVirtualKeyCode:32, text:' '});
        await editor.cmd('Input.dispatchKeyEvent', {type:'keyUp', key:' ', code:'Space', windowsVirtualKeyCode:32});
      };
      await space();
      await editor.wait("document.activeElement?.id === 'image-editor-title'", 'focus moves to the editor heading');
      let namedRegion = false;
      for (let attempt = 0; attempt < 10 && !namedRegion; attempt++) {
        const nodes = (await editor.cmd('Accessibility.getFullAXTree')).nodes;
        namedRegion = nodes.some((node) => node.role?.value === 'region' && node.name?.value === 'New image');
        if (!namedRegion) await sleep(50);
      }
      assert.ok(namedRegion, 'upload editor has an accessible name at ' + width);
      await editor.cmd('Input.dispatchKeyEvent', {type:'keyDown', key:'Tab', code:'Tab', windowsVirtualKeyCode:9});
      await editor.cmd('Input.dispatchKeyEvent', {type:'keyUp', key:'Tab', code:'Tab', windowsVirtualKeyCode:9});
      await editor.wait("document.activeElement?.textContent.trim() === 'Close upload editor'", 'close action follows heading');
      await space();
      await editor.wait("document.activeElement?.textContent.trim() === 'Add image'", 'focus returns to Add image');
    }
    await editor.metrics(390);
    await editor.field('Image name', 'Browser managed photograph');
    await editor.field('Alt text', 'Synthetic fixture preview');
    await editor.field('Folder name', 'Studio');
    const rootNode = (await editor.cmd('DOM.getDocument')).root.nodeId;
    const fieldNode = (await editor.cmd('DOM.querySelector', { nodeId: rootNode, selector: 'input[type=file]' })).nodeId;
    await editor.cmd('DOM.setFileInputFiles', { nodeId: fieldNode, files: [fixtureFile] });
    await press(editor, 'Upload draft');
    await editor.text('Verified image saved as a private draft.');
    await editor.wait("!!document.querySelector('[aria-labelledby=\"image-editor-title\"] img[src^=\"blob:\"]')", 'authenticated private thumbnail');
    await press(editor, 'Mobile crop');
    await editor.field('Aspect ratio', 'portrait');
    await press(editor, 'Save details');
    await editor.text('Media details saved.');
    await press(editor, 'Publish image');
    await clickSelector(editor, 'dialog button:last-child');
    await editor.text('Image published.');
    const query = await fetch(endpoint.slice(0, -1) + ':runQuery', {
      method: 'POST', body: JSON.stringify({ structuredQuery: {
        from: [{ collectionId: 'media' }], where: { fieldFilter: {
          field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'published' },
        } },
      } }),
    });
    assert.ok(query.ok, await query.clone().text());
    const published = (await query.json()).find(({ document }) => document?.fields?.name?.stringValue === 'Browser managed photograph')?.document;
    assert.ok(published);
    assert.equal(published.fields.crop.mapValue.fields.mobile.mapValue.fields.ratio.stringValue, 'portrait');
    assert.equal(published.fields.pending, undefined);
    assert.ok(await editor.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'media admin fits 390px');
    await editor.metrics(1440);
    assert.ok(await editor.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'media admin fits 1440px');
    await press(editor, 'Request deletion');
    await clickSelector(editor, 'dialog button:last-child');
    await editor.text('Deletion review queued. The file is intact.');
    const retained = await fetch(endpoint + 'media/' + published.name.split('/').at(-1)).then((response) => response.json());
    assert.equal(retained.fields.selectable.booleanValue, false);
    assert.equal(retained.fields.status.stringValue, 'published');
    assert.equal(provider.assets.size, 2);
    await press(editor, 'Cancel deletion review');
    await editor.click('Cancel request');
    await editor.text('Deletion review cancelled.');
  });

  await t.test('media editor keeps the original revision across refreshes and isolates malformed records', async () => {
    const second = 'media-other-'+fixture+'@example.test';
    await addEditor(second);
    await guest.nav('/admin/media');
    await guest.wait("location.pathname === '/admin/login' && !!document.querySelector('main form')", 'second admin login');
    await guest.evaluate(`(() => {const f=document.querySelector('main form'); f.elements.email.value=${JSON.stringify(second)}; f.elements.password.value=${JSON.stringify(password)}; f.requestSubmit();})()`);
    await guest.wait("location.pathname === '/admin'", 'second admin dashboard');
    await guest.nav('/admin/media');
    const photo = 'Browser managed photograph';
    const card = `Array.from(document.querySelectorAll('[aria-label="Image gallery"] button')).find(e=>e.textContent.includes(${JSON.stringify(photo)}))`;
    const select = async (browser) => {
      await browser.wait(`location.pathname === '/admin/media' && (${card})?.textContent.includes('Published')`, 'image gallery card ready');
      await browser.evaluate(`(${card}).click()`);
    };
    await select(editor);
    await select(guest);
    await editor.field('Alt text', 'First admin unsaved text');
    await guest.field('Alt text', 'Second admin saved text');
    await press(guest, 'Save details');
    await guest.text('Media details saved.');
    await press(editor, 'Save details');
    await editor.text('This image changed while you were editing.');
    await press(editor, 'Refresh library');
    await editor.wait("!!Array.from(document.querySelectorAll('button')).find(e=>e.textContent === 'Load latest version' && !e.disabled)", 'new revision loaded without editing it');
    assert.ok(await editor.evaluate("Array.from(document.querySelectorAll('input')).some(e=>e.value==='First admin unsaved text')"));
    assert.ok(await editor.evaluate("Array.from(document.querySelectorAll('button')).find(e=>e.textContent === 'Save details').disabled"));
    await editor.cmd('Page.enable');
    editor.on('Page.javascriptDialogOpening', () => void editor.cmd('Page.handleJavaScriptDialog', {accept:true}));
    await press(editor, 'Load latest version');
    await editor.wait("Array.from(document.querySelectorAll('input')).some(e=>e.value==='Second admin saved text')", 'explicit reload adopts the saved version');
    for (const [id, fields] of [
      ['imported-object', asFields({ status:'published', name:{title:'Imported photo'}, url:'https://example.test/synthetic.png' })],
      ['imported-array', asFields({ status:'published', name:['Imported photo'], url:['invalid'], alt:{text:'invalid'} })],
      ['imported-null', { ...asFields({ status:'published', url:'javascript:disallowed' }), name:{nullValue:null}, crop:{nullValue:null} }],
      ['imported-missing', asFields({ status:'published', folder:'Archive' })],
    ]) {
      await put('media/' + id, fields);
      await editor.text(id);
    }
    assert.ok(await editor.evaluate("Array.from(document.querySelectorAll('button')).some(button=>button.textContent.includes('imported-object') && button.textContent.includes('Metadata needs review'))"));
    assert.ok(await editor.evaluate("document.querySelector('main')?.innerText.includes('Media Library')"));
  });

  await t.test('guest checkout confirms test payment and the private Orders dashboard updates fulfillment', async () => {
    const writer = await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email:checkoutEnv.FIREBASE_CHECKOUT_WRITER_EMAIL, password:checkoutEnv.FIREBASE_CHECKOUT_WRITER_PASSWORD, returnSecureToken:true }),
    });
    assert.ok(writer.ok, await writer.clone().text());
    await put('checkout_operators/' + (await writer.json()).localId, asFields({enabled:true}));
    const verifier = await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', {
      method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({
        email:checkoutEnv.FIREBASE_CHECKOUT_VERIFIER_EMAIL, password:checkoutEnv.FIREBASE_CHECKOUT_VERIFIER_PASSWORD, returnSecureToken:true }),
    });
    await put('checkout_verifiers/' + (await verifier.json()).localId, asFields({enabled:true}));
    await put('checkout_config/zones', asFields({revision:1}));
    await put('checkout_zones/accra', asFields(deliveryZone));
    await put('products/checkout-jacket', asFields({ ...stockProduct, categoryId:'browser-category', description:'Synthetic checkout jacket',
      specs:[], featured:false, bestSeller:false, isNew:false }));
    await testCheckout.scheduled(null, checkoutEnv);
    const customer = await openBrowser('checkout-guest');
    await customer.nav('/');
    await customer.wait("!!document.querySelector('main')", 'storefront ready');
    await customer.evaluate("localStorage.setItem('kec.cart.v1', JSON.stringify([{key:'checkout-jacket|M|Black',productId:'checkout-jacket',size:'M',colour:'Black',qty:1}]))");
    await customer.nav('/checkout');
    await customer.text('Contact and delivery');
    for (const width of [390,1440]) {
      await customer.metrics(width);
      assert.ok(await customer.evaluate('document.documentElement.scrollWidth <= innerWidth'));
    }
    await customer.field('Full name','Synthetic Customer');
    await customer.field('Email address','customer@example.test');
    await customer.field('Telephone','0240000000');
    await customer.field('Street address and landmark','Test Lane 1');
    await customer.field('Town or city','Accra');
    await customer.wait("!!document.querySelector('select[name=zone] option[value=accra]')", 'delivery zones loaded');
    await customer.field('Ghana delivery zone','accra');
    await press(customer,'Review final total');
    await customer.text('115.25');
    customer.on('Fetch.requestPaused', ({ requestId }) => void customer.cmd('Fetch.fulfillRequest', {
      requestId, responseCode:200, responseHeaders:[{name:'Content-Type',value:'text/html'}],
      body:Buffer.from('<h1>Synthetic hosted Paystack</h1>').toString('base64'),
    }));
    await customer.cmd('Fetch.enable', { patterns:[{urlPattern:'https://checkout.paystack.com/*'}] });
    await press(customer,'Continue to Paystack');
    await customer.text('Synthetic hosted Paystack');
    const reference = [...fakePayments.attempts.keys()][0];
    await customer.nav('/checkout/return?status=success');
    await customer.text('Payment pending');
    assert.equal(fakePayments.initializeCalls,1);
    fakePayments.result(reference,{ status:'success', channel:'mobile_money' });
    checkoutTime += 60_000;
    await testCheckout.scheduled(null, checkoutEnv);
    await customer.nav('/checkout/return');
    await customer.text('Payment confirmed');
    await customer.nav('/admin/orders');
    await customer.wait("location.pathname === '/admin/login'", 'Orders access denied to guest');
    await editor.nav('/admin/orders');
    await editor.text(reference);
    await editor.evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes(${JSON.stringify(reference)})).click()`);
    await editor.text('Synthetic Customer');
    await press(editor,'Mark processing');
    await editor.text('Fulfillment updated.');
    await editor.metrics(390);
    assert.ok(await editor.evaluate('document.documentElement.scrollWidth <= innerWidth'));
    await put('checkout_orders/old-review',asFields({createdAt:1,reference:'old-review',payment:'review',hold:'released',
      fulfillment:'unfulfilled',exceptionAt:2,exception:'late-or-cancelled-payment',refundReview:true,
      contact:{name:'Earlier investigation'},quote:{total:1234,lines:[{name:{},quantity:[]}]}}));
    for (let start=0;start<60;start+=10) await Promise.all(Array.from({length:10},(_,i)=>
      put('checkout_orders/recent-'+(start+i),asFields({createdAt:Date.now()+start+i,reference:'recent-'+(start+i),payment:'failed'}))));
    await editor.text('recent-59');
    await press(editor,'Next page');
    await editor.text('Page 2');
    await press(editor,'Payment exceptions');
    await editor.text('old-review');
    await editor.evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('old-review')).click()");
    await editor.text('Earlier investigation');
    for (let i=0;i<27;i++) {
      const at = Date.UTC(2026,0,1)+i*1000;
      await put('checkout_audit/mixed-'+i,{
        ...asFields({order:'old-review',action:'History marker '+String(i).padStart(2,'0')}),
        at:i%2 ? {timestampValue:new Date(at).toISOString()} : {integerValue:String(at)},
      });
    }
    await editor.text('History marker 26');
    await editor.wait(`document.querySelector('[aria-label="Order details"] ul:last-of-type li')?.innerText.startsWith('History marker 26')`, 'latest numeric event first');
    await press(editor,'Older events');
    await editor.text('History marker 00');
    await press(editor,'Newer events');
    await editor.text('History marker 26');
    await editor.text('First detected');
    await editor.text('Resolve investigation');
    for(const width of [390,1440]) {
      await editor.metrics(width);
      assert.ok(await editor.evaluate('document.documentElement.scrollWidth <= innerWidth'));
    }
    await press(editor,'Refund review');
    await editor.text('old-review');
    await editor.field('Exact order reference',reference);
    await press(editor,'Find order');
    await editor.text(reference);
    await press(editor,'Count unresolved payments');
    await editor.text('unresolved notifications');

  });

  await t.test('private staging gates the storefront, isolates the CMS and follows live role changes', async () => {
    // Insert the real gate only in this test build. Keep both SDKs on loopback.
    const gated = { ...buildOptions, outDir: join(directory, 'private') };
    await build({ build: gated, logLevel:'error', plugins:[{
      name:'test-private-gate', enforce:'pre',
      transform(code,id) {
        if (id.endsWith('/src/main.tsx')) return code.replace("connections.profile === 'staging'", "connections.profile === 'emulator'");
      },
    }] });
    const privateSite = await preview({ build:gated, preview:{host:'127.0.0.1', port:0} });
    try {
      const response = await fetch(root+'/emulator/v1/projects/'+project+':securityRules',{
        method:'PUT',body:JSON.stringify({rules:{files:[{content:privateRules(rules)}]}}),
      });
      assert.ok(response.ok);
      const testerEmail = 'tester-'+fixture+'@example.test';
      const signup = await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key',{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({email:testerEmail,password,returnSecureToken:true}),
      });
      assert.ok(signup.ok);
      const membership = 'staging_testers/'+(await signup.json()).localId;
      const browser = await openBrowser('private');
      const url = 'http://127.0.0.1:'+privateSite.httpServer.address().port;
      async function login(address) {
        await browser.text('Sign in to staging');
        await browser.input('[name=email]',address);
        await browser.input('[name=password]',password);
        await browser.click('Sign in to staging');
      }
      await browser.cmd('Page.navigate',{url:url+'/shop'});
      await login(testerEmail);
      await browser.text('Staging access denied.');
      assert.equal(await browser.evaluate("!!document.querySelector('footer')"),false);
      await put(membership,asFields({enabled:true}));
      await browser.wait("!!document.querySelector('footer')",'tester storefront');
      await browser.cmd('Page.navigate',{url:url+'/admin'});
      await browser.text('This account does not have administrator access.');
      await put(membership,asFields({enabled:false}));
      await browser.text('Staging access denied.');
      await browser.click('Sign out of staging');
      await login(email);
      await browser.text('Dashboard');
      await browser.click('Sign out of staging');
      await browser.text('Sign in to staging');
    } finally {
      const closing = privateSite.close();
      privateSite.httpServer.closeAllConnections?.();
      await closing;
    }
  });
});
