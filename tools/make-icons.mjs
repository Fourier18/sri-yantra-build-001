// Renders the app icons into icons/ with headless Chrome. Run from the repo root: node tools/make-icons.mjs
// Needs @sparticuz/chromium and puppeteer-core installed somewhere on NODE_PATH (they are not app dependencies).
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import path from 'path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const code = fs.readFileSync(path.join(root, 'geom.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'tools/icon.js'), 'utf8');
const b = await puppeteer.launch({ executablePath: await chromium.executablePath(), args: chromium.args, headless: true });
const pg = await b.newPage();
await pg.setContent('<canvas id="c"></canvas><script>' + code + '</script>');
fs.mkdirSync(path.join(root, 'icons'), { recursive: true });
for (const [name, size, mask] of [['icon-192.png', 192, false], ['icon-512.png', 512, false], ['maskable-512.png', 512, true], ['apple-touch-icon.png', 180, true], ['favicon-32.png', 32, false]]) {
  const url = await pg.evaluate((s, m) => { const c = document.getElementById('c'); drawIcon(c, s, m); return c.toDataURL('image/png'); }, size, mask);
  fs.writeFileSync(path.join(root, 'icons', name), Buffer.from(url.split(',')[1], 'base64'));
  console.log('icons/' + name);
}
await b.close();
