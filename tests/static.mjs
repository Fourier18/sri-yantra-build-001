// Static security checks on the source and the built site. Run: node tests/static.mjs (after node build.js)
// No browser needed. Exits non-zero if any check fails.
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
let fails = 0, passes = 0;
const check = (name, ok, detail) => { if (ok) { passes++; console.log('  pass  ' + name); } else { fails++; console.log('  FAIL  ' + name + (detail ? '\n        ' + detail : '')); } };

const GAME = ['audio.js', 'geom.js', 'lore.js', 'game.js'];
const SITE_JS = ['site/install.js', 'site/pwa.js', 'site/sw.js'];
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');   // drop comments
const code = f => strip(rd(f));

console.log('Unsafe DOM writes and dynamic code');
for (const f of [...GAME, ...SITE_JS]) {
  const s = code(f);
  check(f + ': no innerHTML / outerHTML / insertAdjacentHTML / document.write', !/\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write(ln)?)\b/.test(s));
  check(f + ': no eval, new Function or string timers', !/\beval\s*\(|new\s+Function\s*\(|set(Timeout|Interval)\s*\(\s*['"`]/.test(s));
  check(f + ': no setAttribute on event handlers or style text', !/setAttribute\s*\(\s*['"](on\w+|style|src|href)['"]/.test(s) && !/\.cssText\b/.test(s));
}

console.log('Network access');
for (const f of [...GAME, 'site/install.js', 'site/pwa.js']) {
  const s = code(f);
  check(f + ': no fetch, XHR, WebSocket, EventSource, beacon or dynamic import', !/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\bimport\s*\(|importScripts/.test(s));
  check(f + ': no cookies, IndexedDB or sessionStorage', !/document\.cookie|indexedDB|sessionStorage/.test(s));
}
{
  const s = code('site/sw.js');
  const fetchCalls = s.match(/\bfetch\s*\(/g) || [];
  check('sw.js: one fetch call, used only as a fallback for its own listed files', fetchCalls.length === 1 && /if \(url\.origin !== self\.location\.origin\) return;/.test(s) && /if \(!FILES\.includes\(file\)\) return;/.test(s));
  check('sw.js: only deletes caches with its own prefix', /k\.startsWith\(PREFIX\) && k !== CACHE/.test(s));
  check('sw.js: handles GET only', /req\.method !== 'GET'/.test(s));
}

console.log('Saved data handling');
{
  const s = code('game.js');
  check('game.js: saved settings are checked key by key (cleanSettings)', /function cleanSettings/.test(s) && /cleanSettings\(readJSON\(SKEY\)\)/.test(s));
  check('game.js: saved progress is checked key by key (cleanProg)', /function cleanProg/.test(s) && /cleanProg\(readJSON\(PKEY\)\)/.test(s));
  check('game.js: no Object.assign of parsed saves', !/Object\.assign\([^)]*readJSON/.test(s));
  check('game.js: JSON.parse only inside the guarded readJSON', (s.match(/JSON\.parse/g) || []).length === 1 && /function readJSON\(k\) \{ try \{/.test(s));
}

console.log('Built site (docs/)');
const docs = path.join(root, 'docs');
check('docs/ exists (run node build.js first)', fs.existsSync(docs));
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const docFiles = fs.existsSync(docs) ? walk(docs) : [];
const lore = rd('lore.js');
const sourceUrls = [...lore.matchAll(/'(https:\/\/[^']+)'/g)].map(m => m[1]);
const ALLOWED_LINKS = new Set([...sourceUrls, 'https://github.com/fourier18/sri-yantra-build-001', 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement', 'https://texample.net/sri-yantra/']);
for (const f of docFiles.filter(f => /\.(html|css|js|webmanifest)$/.test(f))) {
  const rel = path.relative(root, f), s = fs.readFileSync(f, 'utf8');
  const urls = [...s.matchAll(/(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'<>)]*/gi)].map(m => m[0]).filter(u => !u.startsWith('//') || /^\/\/[a-z0-9-]+\./i.test(u));
  const bad = urls.filter(u => !ALLOWED_LINKS.has(u.replace(/&amp;/g, '&')));
  check(rel + ': every outside address is a known link (sources, GitHub, credits)', bad.length === 0, bad.join(' '));
  if (f.endsWith('.html')) {
    const loaders = [...s.matchAll(/<(script|link|img|iframe|object|embed|source|audio|video)\b[^>]*\b(src|href)\s*=\s*"([^"]+)"/gi)].map(m => m[3]).filter(u => /^(https?:)?\/\//i.test(u));
    check(rel + ': loads nothing from another site (scripts, styles, images, frames)', loaders.length === 0, loaders.join(' '));
    const csp = (s.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
    check(rel + ': has a Content-Security-Policy', !!csp);
    check(rel + ": CSP starts from default-src 'none' and allows only this site", /default-src 'none'/.test(csp) && /script-src 'self'/.test(csp) && !/unsafe-inline|unsafe-eval|\*|data:|blob:|https?:/.test(csp), csp);
    check(rel + ": CSP blocks network calls, plugins, base and form hijacks", /connect-src 'none'/.test(csp) && /object-src 'none'/.test(csp) && /base-uri 'none'/.test(csp) && /form-action 'none'/.test(csp));
    check(rel + ': no inline scripts, inline styles or event-handler attributes', !/<script(?![^>]*\bsrc=)[^>]*>/i.test(s) && !/<style\b/i.test(s) && !/\sstyle\s*=/i.test(s) && !/\son[a-z]+\s*=/i.test(s));
    const blank = [...s.matchAll(/<a\b[^>]*target="_blank"[^>]*>/gi)].filter(m => !/rel="noopener noreferrer"/.test(m[0]));
    check(rel + ': new-tab links carry rel="noopener noreferrer"', blank.length === 0);
    check(rel + ': sends no referrer to other sites', /<meta name="referrer" content="no-referrer">/.test(s));
  }
}
check('game.js: source links open with rel="noopener noreferrer"', /a\.rel = 'noopener noreferrer'/.test(rd('game.js')));

console.log('Manifest, icons and offline files');
try {
  const m = JSON.parse(fs.readFileSync(path.join(docs, 'manifest.webmanifest'), 'utf8'));
  check('manifest: name, start_url, scope, display standalone', m.name && m.short_name && m.start_url && m.scope === './' && m.display === 'standalone');
  const png = f => { const b = fs.readFileSync(path.join(docs, f)); return b.slice(1, 4).toString() === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };
  for (const ic of m.icons) { const wh = png(ic.src); check('manifest icon ' + ic.src + ' is a ' + ic.sizes + ' PNG', wh && wh.join('x') === ic.sizes); }
  check('manifest: has a 192 and a 512 icon and a maskable icon', m.icons.some(i => i.sizes === '192x192') && m.icons.some(i => i.sizes === '512x512') && m.icons.some(i => i.purpose === 'maskable'));
} catch (e) { check('manifest is valid JSON', false, e.message); }
try {
  const sw = fs.readFileSync(path.join(docs, 'sw.js'), 'utf8');
  const list = JSON.parse(sw.match(/const FILES = (\[[\s\S]*?\]);/)[1]);
  const missing = list.filter(f => !fs.existsSync(path.join(docs, f)));
  check('sw.js: every cached file exists', missing.length === 0, missing.join(' '));
  check('sw.js: caches the app, the install page and the font', ['index.html', 'app.html', 'app.js', 'app.css', 'fonts/fredoka-latin-wght.woff2'].every(f => list.includes(f)));
  check('sw.js: cache name carries the build version', /const VERSION = '[0-9a-f]{10}'/.test(sw));
} catch (e) { check('sw.js file list readable', false, e.message); }

console.log('Secrets and dependencies');
{
  let tracked = [];
  try { tracked = execSync('git ls-files -co --exclude-standard', { cwd: root }).toString().split('\n').filter(Boolean); } catch (e) { /* not a git checkout */ }
  const SECRET = [/ghp_[A-Za-z0-9]{30,}/, /github_pat_[A-Za-z0-9_]{30,}/, /sk-[A-Za-z0-9_-]{20,}/, /AKIA[0-9A-Z]{16}/, /AIza[0-9A-Za-z_-]{30,}/, /xox[baprs]-[A-Za-z0-9-]{10,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /(api[_-]?key|secret|password|token)\s*[:=]\s*['"][^'"\s]{8,}['"]/i];
  const hits = [];
  for (const f of tracked) {
    if (/\.(png|woff2)$/.test(f) || f === 'package-lock.json' || f === 'tests/static.mjs') continue;
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    SECRET.forEach(r => { if (r.test(s)) hits.push(f + ' ~ ' + r); });
  }
  check('no keys, tokens, passwords or private keys in the repo (' + tracked.length + ' files scanned)', tracked.length > 0 && hits.length === 0, hits.join('\n        '));
  check('no .env or key files in the repo', !tracked.some(f => /(^|\/)\.env|\.(pem|key|p12|pfx)$/.test(f)));
  const pkg = fs.existsSync(path.join(root, 'package.json')) ? JSON.parse(rd('package.json')) : {};
  check('the game has no runtime dependencies (test tools only, never shipped)', !pkg.dependencies || Object.keys(pkg.dependencies).length === 0);
  check('the built site ships only its own files', docFiles.every(f => !/node_modules/.test(f)));
}

console.log('\n' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
