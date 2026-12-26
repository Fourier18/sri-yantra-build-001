// Browser security and install tests in real headless Chrome. Run: node tests/browser.mjs (after node build.js)
// Needs the dev tools from package.json (npm install). Serves docs/ on localhost under /sri-yantra-build-001/, like GitHub Pages.
// Checks: every request stays on this site, the Content-Security-Policy blocks injected code, tampered saves can't inject
// or break the game, the service worker installs and the game plays offline, Chrome finds the app installable,
// and the install page fits phone widths. Screenshots go to tests/shots/.
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import http from 'http';
import fs from 'fs';
import path from 'path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const docs = path.join(root, 'docs'), shots = path.join(root, 'tests', 'shots');
fs.mkdirSync(shots, { recursive: true });
const BASE = '/sri-yantra-build-001/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (!u.pathname.startsWith(BASE)) { res.writeHead(404); return res.end(); }
  let f = path.normalize(path.join(docs, decodeURIComponent(u.pathname.slice(BASE.length)) || 'index.html'));
  if (!f.startsWith(docs) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = 'http://localhost:' + server.address().port;
const SITE = ORIGIN + BASE;

let fails = 0, passes = 0;
const check = (name, ok, detail) => { if (ok) { passes++; console.log('  pass  ' + name); } else { fails++; console.log('  FAIL  ' + name + (detail ? '\n        ' + detail : '')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: await chromium.executablePath(), args: chromium.args, headless: true, protocolTimeout: 120000 });
const phone = (w, h) => ({ viewport: { width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' });

async function openPage(ctx, w, h) {
  const pg = await ctx.newPage();
  await pg.emulate(phone(w, h));
  const log = { requests: [], errors: [], csp: [], dialogs: [] };
  const blocked = new Set();
  pg.on('requestfailed', r => { if (/BLOCKED_BY_CSP|BLOCKED_BY_CLIENT|csp/i.test((r.failure() || {}).errorText || '')) blocked.add(r.url()); });
  pg.on('request', r => log.requests.push(r.url()));
  log.blocked = blocked;
  pg.on('pageerror', e => log.errors.push(String(e.message || e)));
  pg.on('console', m => { if (m.type() === 'error') log.errors.push(m.text()); });
  pg.on('dialog', d => { log.dialogs.push(d.message()); d.dismiss(); });
  await pg.evaluateOnNewDocument(() => { document.addEventListener('securitypolicyviolation', e => { (window.__csp = window.__csp || []).push(e.violatedDirective + ' ' + e.blockedURI); }); });
  return { pg, log };
}
// a request the security policy stopped never leaves the browser; anything else off-site counts

const offSite = (urls, blocked) => urls.filter(u => !u.startsWith(ORIGIN) && !u.startsWith('data:') && !(blocked || new Set()).has(u));

// ---------- 1. Install page and game: requests, errors, layout ----------
console.log('Install page and game at phone widths');
for (const [w, h] of [[320, 568], [360, 740], [412, 915]]) {
  const ctx = await browser.createBrowserContext();
  const { pg, log } = await openPage(ctx, w, h);
  await pg.goto(SITE, { waitUntil: 'networkidle0' });
  await pg.evaluate(() => document.fonts.ready);
  const ov = await pg.evaluate(() => {
    const over = [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 0.5 || r.left < -0.5); }).map(e => e.tagName + '.' + e.className);
    const clipped = [...document.querySelectorAll('.btn, h1, h2, p, li')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.slice(0, 30));
    return { scroll: document.documentElement.scrollWidth, over, clipped, font: document.fonts.check('600 16px Fredoka') };
  });
  check(`install page ${w}px: no sideways scroll or text spilling out`, ov.scroll <= w && ov.over.length === 0 && ov.clipped.length === 0, JSON.stringify(ov));
  check(`install page ${w}px: bundled Fredoka font loaded`, ov.font);
  const fullH = await pg.evaluate(() => document.documentElement.scrollHeight);
  await pg.setViewport({ width: w, height: fullH, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await pg.screenshot({ path: path.join(shots, `install-${w}.png`) });
  await pg.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const labels = await pg.$$eval('a.btn, button.btn', bs => bs.filter(b => !b.hidden).map(b => b.textContent.trim()));
  check(`install page ${w}px: every button has a visible label`, labels.length >= 4 && labels.every(Boolean), labels.join(' | '));
  await pg.goto(SITE + 'app.html', { waitUntil: 'networkidle0' });
  await sleep(600);
  const home = await pg.evaluate(() => ({ h1: (document.querySelector('.home-panel h1') || {}).textContent, scroll: document.documentElement.scrollWidth }));
  check(`game ${w}px: boots to its home screen`, home.h1 === 'Sri Yantra' && home.scroll <= w, JSON.stringify(home));
  await pg.screenshot({ path: path.join(shots, `game-${w}.png`) });
  const csp = await pg.evaluate(() => window.__csp || []);
  check(`${w}px: every request stayed on this site`, offSite(log.requests).length === 0, offSite(log.requests).join(' '));
  check(`${w}px: no console errors and no security-policy violations`, log.errors.length === 0 && csp.length === 0, [...log.errors, ...csp].join(' | '));
  await ctx.close();
}

// ---------- 2. Content-Security-Policy really blocks injected code ----------
console.log('Content-Security-Policy');
for (const pageName of ['index.html', 'app.html']) {
  const ctx = await browser.createBrowserContext();
  const { pg, log } = await openPage(ctx, 360, 740);
  await pg.goto(SITE + pageName, { waitUntil: 'networkidle0' });
  const r = await pg.evaluate(async () => {
    window.__ran = [];
    const s1 = document.createElement('script'); s1.textContent = 'window.__ran.push("inline")'; document.body.appendChild(s1);
    const s2 = document.createElement('script'); s2.src = 'https://example.com/x.js'; document.body.appendChild(s2);
    const img = document.createElement('img'); img.src = 'https://example.com/pixel.png'; document.body.appendChild(img);
    const d = document.createElement('div'); d.innerHTML = '<img src="x" onerror="window.__ran.push(\'onerror\')">'; document.body.appendChild(d);
    setTimeout("window.__ran.push('string timer')", 0);   // a string timer is compiled like eval
    let fetchOk = false; try { await fetch('https://example.com/'); fetchOk = true; } catch (e) { /* blocked */ }
    await new Promise(res => setTimeout(res, 400));
    return { ran: window.__ran, fetchOk, csp: window.__csp || [] };
  });
  check(`${pageName}: injected inline script, event handler and string-eval do not run`, r.ran.length === 0, JSON.stringify(r.ran));
  check(`${pageName}: outside script, image and fetch are blocked before they leave the browser`, !r.fetchOk && offSite(log.requests, log.blocked).length === 0 && log.blocked.size >= 2, offSite(log.requests, log.blocked).join(' ') + ' blocked: ' + [...log.blocked].join(' '));
  check(`${pageName}: the browser reported the blocked attempts`, r.csp.length >= 4, r.csp.join(' | '));
  await ctx.close();
}

// ---------- 3. Tampered saves can't inject code or break the game ----------
console.log('Tampered saved data');
const XSS = '<img src=x onerror="window.__pwned=1">';
const tampered = {
  'script in the step number': JSON.stringify({ step: 1, sub: XSS }),
  'script as the step': JSON.stringify({ step: XSS, sub: 0 }),
  'prototype pollution': '{"__proto__":{"polluted":1,"step":3},"constructor":{"prototype":{"polluted":1}},"step":1}',
  'out-of-range numbers': JSON.stringify({ step: 1, sub: 99, exact: -5, tries: 1e300 }),
  'fractional and NaN-like values': JSON.stringify({ step: 2.5, sub: '1', drawn: 'true' }),
  'an array': JSON.stringify([1, 2, 3]),
  'a bare string': JSON.stringify('<script>window.__pwned=1</script>'),
  'not JSON at all': '<script>window.__pwned=1</script>{',
  'drawn without finishing': JSON.stringify({ step: 0, drawn: true, journeyDone: true }),
  'deeply nested junk': '{"step":1,"sub":0,"x":' + '['.repeat(2000) + ']'.repeat(2000) + '}'
};
for (const [name, value] of Object.entries(tampered)) {
  const ctx = await browser.createBrowserContext();
  const { pg, log } = await openPage(ctx, 360, 740);
  await pg.goto(SITE + 'app.html', { waitUntil: 'networkidle0' });
  await pg.evaluate(v => { localStorage.setItem('sriyantra.progress.v1', v); localStorage.setItem('sriyantra.settings.v1', '{"music":"<img src=x onerror=window.__pwned=1>","sound":1,"__proto__":{"reduced":true}}'); }, value);
  await pg.reload({ waitUntil: 'networkidle0' });
  await sleep(300);
  // start (or continue) drawing so the instruction card is rendered from the saved state
  await pg.evaluate(() => { const b = [...document.querySelectorAll('.home-panel .btn')].find(x => /drawing|Draw it again/.test(x.textContent)); if (b) b.click(); });
  await sleep(500);
  const r = await pg.evaluate(() => ({
    pwned: !!window.__pwned, polluted: ({}).polluted !== undefined, injectedImg: !!document.querySelector('#ui img'),
    prog: SY._test.prog, mode: SY._test.mode, card: (document.querySelector('.card') || {}).textContent || ''
  }));
  const p = r.prog;
  const sane = Number.isInteger(p.step) && Number.isInteger(p.sub) && Number.isInteger(p.exact) && Number.isInteger(p.tries) && typeof p.drawn === 'boolean' && Object.getPrototypeOf(p) === Object.prototype;
  check(`save with ${name}: no code ran, nothing injected, progress cleaned`, !r.pwned && !r.polluted && !r.injectedImg && sane && log.errors.length === 0 && log.dialogs.length === 0,
    JSON.stringify({ ...r, errors: log.errors, dialogs: log.dialogs }).slice(0, 400));
  await ctx.close();
}
{ // the bold words in instructions still show as bold, from plain text pieces
  const ctx = await browser.createBrowserContext();
  const { pg } = await openPage(ctx, 360, 740);
  await pg.goto(SITE + 'app.html', { waitUntil: 'networkidle0' });
  await pg.evaluate(() => [...document.querySelectorAll('.home-panel .btn')].find(x => /Begin drawing/.test(x.textContent)).click());
  await sleep(400);
  const b = await pg.evaluate(() => ({ bold: [...document.querySelectorAll('.card b')].map(x => x.textContent), text: document.querySelector('.card').textContent }));
  check('instruction card: emphasis renders as bold, tags never show as text', b.bold.includes('centre') && !/[<>]/.test(b.text), JSON.stringify(b));
  await ctx.close();
}

// ---------- 4. Installable, offline, and the service worker stays in its lane ----------
console.log('Install and offline play');
{
  const ctx = await browser.createBrowserContext();
  const { pg, log } = await openPage(ctx, 360, 740);
  await pg.goto(SITE, { waitUntil: 'networkidle0' });
  const sw = await pg.evaluate(async () => { const r = await navigator.serviceWorker.ready; return { scope: r.scope, state: r.active && r.active.state }; });
  check('service worker registers from the install page with this game\'s scope only', sw.scope === SITE && sw.state === 'activated', JSON.stringify(sw));
  const cdp = await pg.target().createCDPSession();
  const inst = await cdp.send('Page.getInstallabilityErrors');
  check('Chrome finds the app installable (no installability errors)', inst.installabilityErrors.length === 0, JSON.stringify(inst.installabilityErrors));
  const man = await cdp.send('Page.getAppManifest');
  check('Chrome parses the manifest without errors', man.errors.length === 0 && !!man.data, JSON.stringify(man.errors));
  const caches = await pg.evaluate(async () => { const ks = await caches.keys(); const c = await caches.open(ks[0]); return { keys: ks, files: (await c.keys()).map(r => new URL(r.url).pathname) }; });
  check('one cache, named for this game and build', caches.keys.length === 1 && /^sri-yantra-[0-9a-f]{10}$/.test(caches.keys[0]), JSON.stringify(caches.keys));
  check('the cache holds only this site\'s own files', caches.files.every(f => f.startsWith(BASE)) && caches.files.some(f => f.endsWith('app.js')));
  // a foreign cache on the same site (another app) must survive this game's clean-up
  await pg.evaluate(async () => { await (await caches.open('other-app-v1')).put('/other/x', new Response('x')); });
  await pg.setOfflineMode(true);
  await pg.goto(SITE + 'app.html', { waitUntil: 'load' });
  await sleep(800);
  const off = await pg.evaluate(() => ({ h1: (document.querySelector('.home-panel h1') || {}).textContent, font: document.fonts.check('600 16px Fredoka'), ctrl: !!navigator.serviceWorker.controller }));
  check('offline: the game opens and plays from the device, with its font', off.h1 === 'Sri Yantra' && off.ctrl && off.font, JSON.stringify(off));
  await pg.evaluate(() => [...document.querySelectorAll('.home-panel .btn')].find(x => /drawing/.test(x.textContent)).click());
  await sleep(300);
  check('offline: drawing starts', await pg.evaluate(() => SY._test.mode === 'draw'));
  await pg.goto(SITE, { waitUntil: 'load' });
  check('offline: the install page opens too', await pg.evaluate(() => !!document.querySelector('.hero h1')));
  await pg.screenshot({ path: path.join(shots, 'offline-install.png') });
  await pg.setOfflineMode(false);
  check('another app\'s cache on the same site is left alone', await pg.evaluate(async () => (await caches.keys()).includes('other-app-v1')));
  check('install and offline run: every request stayed on this site', offSite(log.requests).length === 0, offSite(log.requests).join(' '));
  await ctx.close();
}

// ---------- 5. A short real play: the first steps work with the new safety code ----------
console.log('Play check');
{
  const ctx = await browser.createBrowserContext();
  const { pg, log } = await openPage(ctx, 320, 568);
  await pg.goto(SITE + 'app.html', { waitUntil: 'networkidle0' });
  await pg.evaluate(() => [...document.querySelectorAll('.home-panel .btn')].find(x => /Begin drawing/.test(x.textContent)).click());
  await sleep(300);
  const r = await pg.evaluate(async () => {
    const t = SY._test, w = t.world();
    t.tap(w.CX, w.CY); await new Promise(r => setTimeout(r, 400));   // reference centre
    for (let i = 0; i < 9 && t.prog.step === 1; i++) { t.snap(); t.sliderSet && t.sliderSet(); await new Promise(r => setTimeout(r, 80)); }
    const saved = JSON.parse(localStorage.getItem('sriyantra.progress.v1'));
    return { step: t.prog.step, sub: t.prog.sub, saved };
  });
  check('first steps play and progress saves on the device', r.step >= 1 && r.saved && r.saved.step === r.step, JSON.stringify(r));
  await pg.reload({ waitUntil: 'networkidle0' });
  const again = await pg.evaluate(() => SY._test.prog.step);
  check('progress survives a reload', again === r.step, String(again));
  check('play check: no errors, nothing off-site', log.errors.length === 0 && offSite(log.requests).length === 0, [...log.errors, ...offSite(log.requests)].join(' | '));
  await ctx.close();
}

await browser.close();
server.close();
console.log('\n' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
