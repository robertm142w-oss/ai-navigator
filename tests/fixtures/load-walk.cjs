'use strict';
// src/ is an ES-module folder; the app loads the walking files as classic scripts.
const fs = require('node:fs');
const path = require('node:path');
function run(file, self) {
    const mod = { exports: {} };
    new Function('module', 'self', fs.readFileSync(path.join(__dirname, '../../src', file), 'utf8'))(mod, self);
    return mod.exports;
}
const WordWalk = run('walk-core.js', {});
const WordWalkLocation = run('walk-location.js', { WordWalk });
const sampleRegion = () => WordWalk.loadRegion(JSON.parse(fs.readFileSync(path.join(__dirname, 'portland-downtown-sample.walk.json'), 'utf8')));
module.exports = { WordWalk, WordWalkLocation, sampleRegion };
