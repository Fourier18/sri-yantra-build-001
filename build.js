// Builds the game. Usage: node build.js (from the repo folder)
//  - dist/index.html : the whole game in one file (for the Claude artifact and for opening locally)
//  - docs/           : the GitHub Pages site: install page, installable offline app, service worker
// Nothing is loaded from other sites: the font is bundled, and the site pages carry a strict Content-Security-Policy.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), vm = require('vm');
const src = __dirname;
const read = f => fs.readFileSync(path.join(src, f));
const readText = f => fs.readFileSync(path.join(src, f), 'utf8');
const order = ['audio.js', 'geom.js', 'lore.js', 'game.js'];
const css = readText('styles.css');
const js = order.map(f => '/* ---- ' + f + ' ---- */\n' + readText(f)).join('\n');
if (js.includes('</script')) throw new Error('a source file contains </script');
const FONT = 'fonts/fredoka-latin-wght.woff2';
const fontFace = url => `@font-face { font-family: "Fredoka"; font-style: normal; font-weight: 300 700; font-display: swap; src: url("${url}") format("woff2"); }\n`;
const SEARCH = 'Sri Yantra is a phone game that teaches how the Sri Yantra (Sri Chakra) is drawn in the traditional order: reference centre and axis, nine lines on a 48-part diameter joined into four Shiva and five Shakti triangles, the 43 triangles, eight and sixteen petal lotuses, three circles, the bhupura with four gates and finally the bindu. Then the player walks the nine enclosures (navavarana) from the outside in, with their names and presiding Chakreshvaris. Original raga Bhupali music made in code.';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------- dist/index.html: one self-contained file ----------
const fontData = 'data:font/woff2;base64,' + read(FONT).toString('base64');
const single = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">
<meta name="theme-color" content="#120a2a">
<title>Sri Yantra</title>
<meta name="claude:search" content="${SEARCH}">
<style>
${fontFace(fontData)}${css}
</style>
</head>
<body>
<canvas id="scene" aria-label="Sri Yantra drawing area"></canvas>
<div id="ui"></div>
<script>
${js}
</script>
</body>
</html>
`;
fs.mkdirSync(path.join(src, 'dist'), { recursive: true });
fs.writeFileSync(path.join(src, 'dist', 'index.html'), single);
console.log('dist/index.html', single.length, 'bytes,', require('zlib').gzipSync(single).length, 'gzipped');

// ---------- docs/: the GitHub Pages site ----------
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; manifest-src 'self'; worker-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
const site = f => readText(path.join('site', f));
const appCss = fontFace(FONT) + css;
const icons = fs.readdirSync(path.join(src, 'icons')).filter(f => f.endsWith('.png')).sort();
const version = crypto.createHash('sha256')
  .update(js).update(appCss).update(read(FONT))
  .update(['index.html', 'install.css', 'install.js', 'pwa.js', 'sw.js', 'manifest.webmanifest'].map(site).join('\n'))
  .update(icons.map(f => read(path.join('icons', f))).reduce((a, b) => Buffer.concat([a, b]), Buffer.alloc(0)))
  .digest('hex').slice(0, 10);

const box = { globalThis: {} }; box.globalThis.SY = {};
vm.runInNewContext(readText('lore.js'), box);
const sources = box.globalThis.SY.SOURCES.map(([t, u]) => {
  if (!/^https:\/\//.test(u)) throw new Error('source link is not https: ' + u);
  return `      <li><a href="${esc(u)}" rel="noopener noreferrer">${esc(t)}</a></li>`;
}).join('\n');

const app = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#120a2a">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Sri Yantra">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="description" content="${esc(SEARCH)}">
<title>Sri Yantra</title>
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" type="image/png" sizes="32x32" href="icons/favicon-32.png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<link rel="stylesheet" href="app.css?v=${version}">
</head>
<body>
<canvas id="scene" aria-label="Sri Yantra drawing area"></canvas>
<div id="ui"></div>
<script src="app.js?v=${version}"></script>
<script src="pwa.js?v=${version}"></script>
</body>
</html>
`;

const out = path.join(src, 'docs');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'icons'), { recursive: true });
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
const files = {};
const put = (name, data) => { fs.writeFileSync(path.join(out, name), data); files[name] = true; };
put('index.html', site('index.html').replace(/__CSP__/g, CSP).replace(/__VERSION__/g, version).replace('__SOURCES__', sources));
put('install.css', site('install.css'));
put('install.js', site('install.js'));
put('pwa.js', site('pwa.js'));
put('manifest.webmanifest', site('manifest.webmanifest'));
put('app.html', app);
put('app.js', js);
put('app.css', appCss);
icons.forEach(f => put('icons/' + f, read(path.join('icons', f))));
put(FONT, read(FONT));
put('fonts/OFL.txt', read('fonts/OFL.txt'));
const cached = Object.keys(files).filter(f => f !== 'fonts/OFL.txt');
fs.writeFileSync(path.join(out, 'sw.js'), site('sw.js').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(cached, null, 2)));
fs.writeFileSync(path.join(out, '.nojekyll'), '');
for (const f of Object.keys(files)) if (/\.(html|js|css)$/.test(f) && /__[A-Z]+__/.test(fs.readFileSync(path.join(out, f), 'utf8'))) throw new Error('unfilled placeholder in ' + f);
console.log('docs/ version', version, '-', cached.length + 1, 'files');
