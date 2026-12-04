// Builds dist/spatial-demo.html: the spatial demo with its three scripts inlined (one file, works offline).
// Usage: node scripts/build-spatial-demo.cjs
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
let html = fs.readFileSync(path.join(root, 'spatial-demo.html'), 'utf8');
html = html.replace(/<script src="(src\/[\w.-]+\.js)"><\/script>/g, (_, file) =>
    '<script>\n' + fs.readFileSync(path.join(root, file), 'utf8').replace(/<\/script/gi, '<\\/script') + '\n</script>');
if (/<script src=/.test(html)) throw new Error('An external script was not inlined');
fs.mkdirSync(path.join(root, 'dist'), {recursive: true});
fs.writeFileSync(path.join(root, 'dist', 'spatial-demo.html'), html);
console.log(`dist/spatial-demo.html (${Math.round(html.length / 1024)} KB)`);
