// Builds dist-web/decal-studio.html: the whole editor in one file that runs in
// any modern browser by double-clicking it, no install needed.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, 'app', f), 'utf8');
const safeScript = js => js.replace(/<\/script/gi, '<\\/script');

let html = read('index.html')
  // the CSP meta only allows separate script files, which this build inlines
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, '')
  .replace('<link rel="stylesheet" href="styles.css">', () => `<style>\n${read('styles.css')}</style>`)
  .replace('<script src="vendor/opentype.min.js"></script>', () => `<script>${safeScript(read('vendor/opentype.min.js'))}</script>`)
  .replace('<script src="editor.js"></script>', () => `<script>\n${safeScript(read('editor.js'))}</script>`);

if (/<(script|link)[^>]+(src|href)=/.test(html)) throw new Error('An external file was not inlined');
const out = path.join(root, 'dist-web', 'decal-studio.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`Wrote ${path.relative(root, out)} (${Math.round(html.length / 1024)} KB)`);
