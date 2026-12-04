const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'index.html');
const html = fs.readFileSync(source, 'utf8');
for (const marker of ['id="aiPrompt"','id="teamMode"','id="clearMemory"']) {
  if (!html.includes(marker)) throw new Error('Missing required AI control: '+marker);
}
const target = path.join(root, 'www');
fs.mkdirSync(target, {recursive:true});
fs.copyFileSync(source,path.join(target,'index.html'));
for (const page of ['orb-game.html', 'spatial-demo.html', 'orb-b-demo.html']) {
  const file = path.join(root, page);
  if (fs.existsSync(file)) fs.copyFileSync(file, path.join(target, page));
}
const assets = path.join(target, 'assets');
fs.mkdirSync(assets, {recursive:true});
fs.copyFileSync(path.join(root, 'assets', 'compass-emblem.webp'), path.join(assets, 'compass-emblem.webp'));
const modules = path.join(target, 'src');
fs.mkdirSync(modules, {recursive:true});
for (const file of ['commander-workflow.js', 'device-pairing.js', 'lesson-sharing.js', 'voice-face.js', 'the-mouth.js', 'pattern-engine.js', 'spatial-gesture-engine.js', 'orb-stage.js']) {
  fs.copyFileSync(path.join(root, 'src', file), path.join(modules, file));
}
// Orb version B (spatial orb with energy): its own renderer copy and engine, chosen in Permissions & controls.
fs.mkdirSync(path.join(modules, 'orb-b'), {recursive:true});
for (const file of ['the-mouth.js', 'spatial-gesture-engine.js', 'spatial-orb.js']) {
  fs.copyFileSync(path.join(root, 'src', 'orb-b', file), path.join(modules, 'orb-b', file));
}
// The reasoning engine's Python source, run in the app by Pyodide (src/pattern-engine.js).
const python = path.join(target, 'python');
fs.mkdirSync(python, {recursive:true});
fs.copyFileSync(path.join(root, 'python', 'pattern_team.py'), path.join(python, 'pattern_team.py'));
console.log('Prepared www/index.html for Android packaging');
