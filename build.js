// Builds dist/index.html. Usage: node build.js (from src/)
const fs = require('fs'), path = require('path');
const src = __dirname;
const order = ['audio.js', 'geom.js', 'lore.js', 'game.js'];
const css = fs.readFileSync(path.join(src, 'styles.css'), 'utf8');
const js = order.map(f => '/* ---- ' + f + ' ---- */\n' + fs.readFileSync(path.join(src, f), 'utf8')).join('\n');
if (js.includes('</script')) throw new Error('a source file contains </script');
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">
<meta name="theme-color" content="#120a2a">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fredoka:wght@400;500;600;700&display=swap">
<title>Sri Yantra</title>
<meta name="claude:search" content="Sri Yantra is a phone game that teaches how the Sri Yantra (Sri Chakra) is drawn in the traditional order: reference centre and axis, nine lines on a 48-part diameter joined into four Shiva and five Shakti triangles, the 43 triangles, eight and sixteen petal lotuses, three circles, the bhupura with four gates and finally the bindu. Then the player walks the nine enclosures (navavarana) from the outside in, with their names and presiding Chakreshvaris. Original raga Bhupali music made in code.">
<style>
${css}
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
fs.writeFileSync(path.join(src, 'dist', 'index.html'), html);
console.log('dist/index.html', html.length, 'bytes,', require('zlib').gzipSync(html).length, 'gzipped');
