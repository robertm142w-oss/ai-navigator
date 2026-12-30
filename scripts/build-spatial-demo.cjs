// Builds a single self-contained HTML file of the Spatial Gesture Engine demo (no other files needed).
// Usage: node scripts/build-spatial-demo.cjs [output.html]
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = path.resolve(process.argv[2] || path.join(root, 'www', 'spatial-demo-standalone.html'));
let html = fs.readFileSync(path.join(root, 'spatial-demo.html'), 'utf8');
for (const file of ['the-mouth.js', 'spatial-gesture-engine.js', 'orb-stage.js']) {
  const tag = `<script src="src/${file}"></script>`;
  if (!html.includes(tag)) throw new Error('Missing script tag for ' + file);
  const code = fs.readFileSync(path.join(root, 'src', file), 'utf8').replace(/<\/script/gi, '<\\/script');
  html = html.replace(tag, () => `<script>/* src/${file} */\n${code}\n</script>`);
}
fs.mkdirSync(path.dirname(out), {recursive: true});
fs.writeFileSync(out, html);
console.log('Wrote ' + path.relative(process.cwd(), out) + ' (' + Math.round(html.length / 1024) + ' KB)');
