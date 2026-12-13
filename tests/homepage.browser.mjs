import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { build, preview } from 'vite';
import { setTimeout as sleep } from 'node:timers/promises';
test('Homepage Builder and storefront publication regression in Chromium', { timeout: 120_000 }, async (t) => {
  const fixture = Date.now();
  const project = 'demo-klick-homepage-browser-' + fixture;
  const root='http://127.0.0.1:8181';
  const endpoint=root+'/v1/projects/'+project+'/databases/(default)/documents/';
  Object.assign(process.env, {
    NODE_ENV: 'development',
    VITE_FIREBASE_USE_EMULATORS: 'true',
    VITE_FIREBASE_PROJECT_ID: project,
    VITE_FIREBASE_AUTH_DOMAIN: project + '.firebaseapp.com',
    VITE_FIREBASE_API_KEY: 'demo-key',
    VITE_FIREBASE_APP_ID: 'demo-app',
    VITE_NEWSLETTER_URL: '',
    VITE_TURNSTILE_SITE_KEY: '',
  });
  const directory = await fs.mkdtemp(join(tmpdir(), 'klick-homepage-browser-'));
  const buildOptions = { outDir: join(directory, 'dist'), emptyOutDir: true };
  await build({ build: buildOptions, logLevel: 'error' });
  const vite = await preview({ build: buildOptions, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => vite.close());
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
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
  async function connect(activePort){
    const [port]=(await fs.readFile(activePort,'utf8')).split('\n');
    const [tab]=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    const ws=new WebSocket(tab.webSocketDebuggerUrl); await new Promise(resolve=>ws.addEventListener('open',resolve,{once:true}));
    const callbacks=new Map();let key=0;
    ws.addEventListener('message',({data})=>{const e=JSON.parse(data);if(e.id){callbacks.get(e.id)?.(e);callbacks.delete(e.id);}});
    const cmd=(method,params={})=>new Promise((resolve,reject)=>{const id=++key;callbacks.set(id,({result,error})=>error?reject(error):resolve(result));ws.send(JSON.stringify({id,method,params}));});
    async function evaluate(expression){
      const reply=await cmd('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      if(reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description||reply.exceptionDetails.text);
      return reply.result?.value;
    }
    async function wait(expression,label){
      for(let i=0;i<135;i++){try{if(await evaluate(expression)) return;}catch(e){if(!String(e).includes('context'))throw e;}await sleep(100);}
      throw Error(label+' | '+await evaluate("location.href+' | '+document.body?.innerText.slice(0,240)"));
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
    return {cmd,field, metrics:width=>cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false}), nav:path=>cmd('Page.navigate',{url:origin+path}),evaluate,wait,text,click,input,close:()=>ws.close()};
  }
  const browsers = [];
  t.after(async () => {
    await Promise.all(browsers.map(async ({ child, exited }) => {
      child.kill();
      await exited;
    }));
    await fs.rm(directory, { recursive: true, force: true });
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
  const clickSelector=(browser,selector)=>browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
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
});
