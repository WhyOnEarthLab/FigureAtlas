// Usage: node scripts/smoke.mjs [dist] [--bench=5]. Set CHROME_BIN to a Chrome/Chromium executable.
// No npm packages or browser downloads. Use Chrome's debugging pipe; do not expose a debug port.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { mkdtemp, readFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';

const root = await realpath(resolve(process.argv[2] || 'dist'));
const passes = Number((process.argv[3] || '--bench=0').match(/^--bench=(\d+)$/)?.[1]);
assert(Number.isSafeInteger(passes) && passes >= 0 && passes <= 30, 'Expected --bench=0..30');
const prefix = '/FigureAtlas/';
const types = {'.js':'application/javascript', '.css':'text/css', '.html':'text/html', '.svg':'image/svg+xml', '.jpg':'image/jpeg', '.png':'image/png', '.webp':'image/webp'};
const cache = new Map();
const errors = [];
const server = createServer(async (req, res) => {
  // Real project-subdirectory hosting: no SPA fallback and no external services.
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path === '/favicon.ico') { res.writeHead(204).end(); return; }
    if (!path.startsWith(prefix)) throw Error('outside site');
    const file = resolve(root, path.slice(prefix.length) || 'index.html');
    if (!file.startsWith(root + sep)) throw Error('outside root');
    if (!cache.has(file)) {
      if (!(await realpath(file)).startsWith(root + sep)) throw Error('outside root');
      const raw = await readFile(file);
      const type = types[extname(file)] || 'application/octet-stream';
      const compress = /text|javascript|svg/.test(type);
      cache.set(file, {body: compress ? gzipSync(raw) : raw, type, compress});
    }
    const {body,type,compress} = cache.get(file);
    res.writeHead(200, {'Content-Type':type, 'Content-Length':body.length, ...(compress && {'Content-Encoding':'gzip'})}).end(body);
  } catch {
    errors.push('Missing local resource: ' + req.url);
    res.writeHead(404).end();
  }
});

function startChrome(exe, profile) {
  const proc = spawn(exe, ['--headless', '--remote-debugging-pipe', '--disable-background-networking',
    '--disable-dev-shm-usage', '--disable-extensions', '--disable-sync', '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + profile, 'about:blank'],
  {stdio:['ignore','ignore','pipe','pipe','pipe']});
  const pending = new Map(), listeners = new Map();
  let seq = 0, buffer = '', diagnostics = '';
  proc.stderr.on('data', b => { diagnostics = (diagnostics + b).slice(-2000); });
  proc.stdio[4].setEncoding('utf8').on('data', b => {
    buffer += b;
    for (let i; (i = buffer.indexOf('\0')) >= 0;) {
      const msg = JSON.parse(buffer.slice(0,i));
      buffer = buffer.slice(i+1);
      if (msg.id) pending.get(msg.id)?.(msg);
      else listeners.get(msg.sessionId)?.(msg);
    }
  });
  let closed = false;
  function onGone() {
    closed = true;
    for (const finish of [...pending.values()]) finish({error:{message:'Chrome exited: '+diagnostics}});
  }
  proc.on('error',e=>{diagnostics=e.message;onGone()});
  proc.on('exit',onGone);
  proc.stdio[3].on('error',e=>{diagnostics=e.message;onGone()});
  async function call(method, params={}, sessionId, timeoutMs=30000) {
    if (closed || proc.exitCode !== null || proc.signalCode) throw Error('Chrome exited: '+diagnostics);
    const id = ++seq;
    return new Promise((accept,reject) => {
      const done = ({result,error}) => { clearTimeout(timer); pending.delete(id); error ? reject(Error(method+': '+error.message)) : accept(result); };
      const timer = setTimeout(()=>done({error:{message:'timed out'}}),timeoutMs);
      pending.set(id, done);
      proc.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
    });
  }
  return {proc, call, listeners};
}

function isRunning(proc) {
  return Boolean(proc.pid && proc.exitCode===null && !proc.signalCode);
}

function waitForExit(proc, timeoutMs) {
  if (!isRunning(proc)) return Promise.resolve(true);
  return new Promise(resolveExit => {
    const finish = (exited) => {
      clearTimeout(timer);
      proc.off('exit', onExit);
      resolveExit(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(()=>finish(!isRunning(proc)), timeoutMs);
    proc.once('exit', onExit);
  });
}

async function stopChrome(browser) {
  const {proc}=browser;
  if (!isRunning(proc)) return;
  // First let Chromium close its child processes and flush the temporary profile.
  // The CDP pipe may close before the Browser.close response arrives.
  const closing=browser.call('Browser.close',{},undefined,5000).then(()=>null,err=>err);
  if (await waitForExit(proc,5000)) {
    const closeError=await closing;
    if (proc.exitCode!==0)
      throw new Error('Chrome exited abnormally during shutdown', {cause:closeError});
    return;
  }
  const closeError=await closing;
  console.warn('Chrome did not close in time; terminating:', closeError?.message || 'shutdown timed out');
  proc.kill('SIGTERM');
  if (await waitForExit(proc,3000)) return;
  proc.kill('SIGKILL');
  if (!await waitForExit(proc,3000)) {
    proc.unref();
    throw new Error('Could not terminate Chrome after shutdown timeout');
  }
}

const $ = (el) => JSON.stringify(el);
async function openTab(browser, mobile) {
  const {targetId} = await browser.call('Target.createTarget',{url:'about:blank'});
  const {sessionId} = await browser.call('Target.attachToTarget',{targetId,flatten:true});
  const call = (method,p={})=>browser.call(method,p,sessionId);
  const evalJS = async (expression) => {
    const {result,exceptionDetails} = await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  browser.listeners.set(sessionId, ({method,params:p})=>{
    if (method==='Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
    if (method==='Log.entryAdded' && p.entry.level==='error') errors.push(p.entry.text);
    if (method==='Network.requestWillBeSent' && /^https?:/.test(p.request.url) && !p.request.url.startsWith(origin+'/')) errors.push('External request '+p.request.url);
  });
  for (const d of ['Runtime','Page','Network','Log']) await call(d+'.enable');
  await call('Network.setCacheDisabled',{cacheDisabled:true});
  await call('Emulation.setDeviceMetricsOverride',{mobile,width:mobile?390:1280,height:mobile?844:800,deviceScaleFactor:1});
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  if (passes) {
    await call('Network.emulateNetworkConditions',{offline:false,latency:40,downloadThroughput:1500000,uploadThroughput:750000});
    await call('Emulation.setCPUThrottlingRate',{rate:2});
  }
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.atlasTest={}; document.addEventListener('securitypolicyviolation',e=>{window.atlasTest.violation=e.violatedDirective});
    const observer=new MutationObserver(()=>{if(document.querySelector('#gallery article')){window.atlasTest.gallery=performance.now();observer.disconnect()}});
    observer.observe(document,{childList:true,subtree:true});
    new PerformanceObserver(list=>{window.atlasTest.lcp=list.getEntries().at(-1).startTime}).observe({type:'largest-contentful-paint',buffered:true});
  `});
  const wait = async (expr) => {
    const until = Date.now()+25000;
    while (Date.now()<until) { if (await evalJS(expr)) return; await delay(50); }
    throw Error('Page did not satisfy '+expr);
  };
  const go = async (path) => {
    const url = origin+prefix+path;
    const {errorText}=await call('Page.navigate',{url}); assert(!errorText,errorText);
    await wait('location.href === '+$(url)+' && document.readyState === "complete"');
  };
  const input = async (selector,value) => {
    await evalJS(`(()=>{const q=document.querySelector(${$(selector)});q.focus();q.value=${$(value)};q.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  };
  const close=async()=>{browser.listeners.delete(sessionId);await browser.call('Target.closeTarget',{targetId});};
  return {call,go,evalJS,wait,input,close};
}

async function fallback(browser, base) {
  const tab=await openTab(browser,true);
  try {
    await tab.call('Emulation.setScriptExecutionDisabled',{value:true});
    await tab.go('');
    await tab.wait("!!document.querySelector('#starter img')?.naturalWidth && !document.querySelector('#gallery article')");
    // All three starter previews also work without JavaScript, including below the fold.
    const imgs=await tab.evalJS("document.querySelectorAll('#starter img').length");
    assert(imgs>=3);
    for(let i=0;i<imgs;i++) {
      await tab.evalJS(`document.querySelectorAll('#starter img')[${i}].scrollIntoView({block:'center'})`);
      await tab.wait(`document.querySelectorAll('#starter img')[${i}].naturalWidth>0`);
    }
    const lite=await tab.evalJS("Array.from(document.querySelectorAll('#starter a')).find(a=>a.href.endsWith('/lite/01.html')).href");
    assert.equal(lite,base+'lite/01.html');
    await tab.go('lite/01.html');
    await tab.wait("!!document.querySelector('article img')?.naturalWidth");
    assert(await tab.evalJS("document.querySelectorAll('article').length>1 && Array.from(document.links).some(a=>a.href.includes('/media/'))"));
  } finally { await tab.close(); }
}
async function timing(tab) {
  await delay(900); // Stable post-load observation window, before interaction ends LCP reporting.
  return tab.evalJS(`(()=>{
    const p=performance, n=p.getEntriesByType('navigation')[0], r=p.getEntriesByType('resource').filter(x=>x.name.startsWith(location.origin+'/'));
    return {fcpMs:p.getEntriesByName('first-contentful-paint')[0]?.startTime, lcpMs:atlasTest.lcp, domMs:n.domContentLoadedEventEnd,
      galleryMs:atlasTest.gallery, documentGzipBytes:n.encodedBodySize, resourceBytes:r.reduce((s,x)=>s+x.encodedBodySize,0),
      imageRequests:r.filter(x=>x.initiatorType==='img').length,
      imageBytes:r.filter(x=>x.initiatorType==='img').reduce((s,x)=>s+x.encodedBodySize,0)};
  })()`);
}

async function sitePass(browser, mobile, measure) {
  const tab=await openTab(browser,mobile);
  try {
    await tab.go('');
    await tab.wait("!!document.querySelector('#gallery article img')?.naturalWidth && !document.documentElement.hasAttribute('data-pending')");
    const home=measure ? await timing(tab) : {};
    assert(!await tab.evalJS('window.atlasTest.violation'),'CSP violation on home page');
    const catalog=await tab.evalJS("parseInt(document.querySelector('#result').textContent)");
    assert(catalog>0);
    // The same scientific plot must be discoverable through both languages, then by exact ID.
    const matches=[];
    for (const q of ['boxplot','箱线图','P545_F05']) {
      await tab.input('#query',q);
      await tab.wait(`decodeURIComponent(location.hash).includes(${$(q)}) && !!document.querySelector('#tile-P545_F05') && parseInt(document.querySelector('#result').textContent)<${catalog}`);
      matches.push(await tab.evalJS("document.querySelector('#result').textContent"));
    }
    assert.equal(matches[0],matches[1],'boxplot alias should return the same result count');
    await tab.wait("document.querySelectorAll('#gallery article').length === 1");
    await tab.evalJS("document.querySelector('#tile-P545_F05 a[data-show]').click()");
    await tab.wait("document.querySelector('#reader').open && document.querySelector('#plate').naturalWidth>0");
    await tab.evalJS("document.querySelector('#close').click()");
    await tab.wait("!document.querySelector('#reader').open");
    await tab.go('credits.html');
    const credits=measure ? await timing(tab) : {};
    const n=await tab.evalJS("document.querySelectorAll('article').length");
    assert(n>=catalog,'missing credit records');
    assert(!await tab.evalJS('window.atlasTest.violation'),'CSP violation on credits page');
    if (measure) {
      credits.firstFilterMs=await tab.evalJS(`(()=>{const q=document.querySelector('input'),start=performance.now();
        q.value='P545_F05';q.dispatchEvent(new Event('input',{bubbles:true}));void document.body.offsetHeight;return performance.now()-start})()`);
    } else await tab.input('input[type=search]','P545_F05');
    await tab.wait("document.querySelectorAll('article:not([hidden])').length===1 && !document.getElementById('P545_F05').hidden");
    if (measure) {
      credits.filterMs=await tab.evalJS(`(()=>{const q=document.querySelector('input'),t=[];
        for(const term of ['P545','P01','P54','P545_F05','']){const start=performance.now();q.value=term;q.dispatchEvent(new Event('input',{bubbles:true}));void document.body.offsetHeight;t.push(performance.now()-start)}
        return t.sort((a,b)=>a-b)[2]})()`);
    }
    // The credits search stays clickable above long scrolled lists; filtering and clearing
    // it must restore the full list. Keep this after timings so it doesn't warm the baseline.
    await tab.input('input[type=search]','');
    await tab.wait(`document.querySelectorAll('article:not([hidden])').length===${n}`);
    await tab.evalJS('window.scrollTo(0,4000)');
    await tab.wait(`(()=>{const q=document.querySelector('input[type=search]'),r=q.getBoundingClientRect();
      return scrollY>0 && document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===q})()`);
    await tab.input('input[type=search]','P545_F05');
    await tab.wait("document.querySelectorAll('article:not([hidden])').length===1 && !document.getElementById('P545_F05').hidden");
    await tab.input('input[type=search]','');
    await tab.wait(`document.querySelectorAll('article:not([hidden])').length===${n}`);
    await tab.go('lite/01.html');
    await tab.wait("!!document.querySelector('article img')?.naturalWidth");
    const lite=measure ? await timing(tab) : {};
    assert(await tab.evalJS("!!document.querySelector('nav a[href=\"02.html\"]')"));
    assert(!await tab.evalJS('window.atlasTest.violation'),'CSP violation on lite page');
    return {home,credits,lite};
  } finally { await tab.close(); }
}

const exe = (process.env.CHROME_BIN ? [process.env.CHROME_BIN] : ['google-chrome','chromium','chromium-browser']).find(p=>spawnSync(p,['--version'],{stdio:'ignore'}).status===0);
assert(exe,'Install Chrome/Chromium or set CHROME_BIN to its executable');
await readFile(join(root,'index.html')); // Fail clearly on a missing build.
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port, profile=await mkdtemp(join(tmpdir(),'figure-atlas-browser-'));
const browser=startChrome(exe,profile);
let testError;
try {
  const {product}=await browser.call('Browser.getVersion');
  for (const mobile of [false,true]) {
    const samples=[];
    for(let i=0;i<(passes||1);i++) samples.push(await sitePass(browser,mobile,passes>0));
    if(passes) console.log(JSON.stringify({product,viewport:mobile?'390x844':'1280x800',samples}));
  }
  await fallback(browser,origin+prefix);
  assert.deepEqual([...new Set(errors)],[],'Browser or static-host errors: '+[...new Set(errors)].join('; '));
} catch (err) {
  testError=err;
  throw err;
} finally {
  const cleanupErrors=[];
  try { await stopChrome(browser); }
  catch (err) { cleanupErrors.push(err); }
  finally {
    // Do not leave pipes inherited by Chrome helpers holding this process open.
    for (const stream of browser.proc.stdio) stream?.destroy();
    server.closeAllConnections();
    server.close();
  }
  try {
    // Chrome helpers can release their last profile handles slightly after the
    // parent exits. Retry transient recursive rmdir failures, but report
    // persistent failures instead of ignoring them.
    await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:150});
  } catch (err) { cleanupErrors.push(err); }
  if (cleanupErrors.length) {
    if (!testError && cleanupErrors.length===1) throw cleanupErrors[0];
    throw new AggregateError(testError ? [testError,...cleanupErrors] : cleanupErrors, 'Smoke test cleanup failed');
  }
}
console.log('Browser smoke passed (desktop and mobile).');
