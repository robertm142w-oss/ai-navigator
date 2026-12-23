'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { WordWalk: W } = require('./fixtures/load-walk.cjs');
const uiModule = { exports: {} };
new Function('module', 'self', fs.readFileSync(path.join(__dirname, '../src/walk-ui.js'), 'utf8'))(uiModule, { WordWalk: W });
const UI = uiModule.exports;

const samplePath = path.join(__dirname, 'fixtures/portland-downtown-sample.walk.json');
const sampleText = fs.readFileSync(samplePath, 'utf8');
function fileFrom(text, name = 'portland-sample.walk.json') {
    const bytes = Buffer.byteLength(text);
    return { name, size: bytes, text: async () => text };
}

test('imports a valid offline map, keeps attribution, and drops the raw JSON tree', async () => {
    const loaded = await UI.loadRegionFile(fileFrom(sampleText), W);
    assert.equal(loaded.metadata.id, 'portland-sample');
    assert.equal(loaded.metadata.name, 'Portland sample (synthetic)');
    assert.ok(loaded.metadata.nodeCount > 2);
    assert.ok(loaded.metadata.edgeCount > 2);
    assert.match(loaded.metadata.attribution, /OpenStreetMap/);
    assert.equal(Object.hasOwn(loaded.region, 'raw'), false);
});

test('offline destination search finds addresses, places, and named streets', async () => {
    const { region } = await UI.loadRegionFile(fileFrom(sampleText), W);
    const near = { latitude: 45.5204, longitude: -122.6801 };
    assert.equal(UI.searchDestinations(region, '820 SW 4th Avenue', W, near)[0].label, '820 SW 4th Ave');
    assert.equal(UI.searchDestinations(region, 'pioneer courthouse', W, near)[0].label, 'Pioneer Courthouse Square');
    assert.equal(UI.searchDestinations(region, 'SW Taylor Street', W, near)[0].kind, 'street');
    assert.deepEqual(UI.searchDestinations(region, 'no such place', W, near), []);
});

test('a selected offline result is validated and can be routed to', async () => {
    const { region } = await UI.loadRegionFile(fileFrom(sampleText), W);
    const near = { latitude: 45.5204, longitude: -122.6801 };
    const destination = UI.searchDestinations(region, '820 SW 4th Ave', W, near)[0];
    assert.equal(UI.isDestination(destination), true);
    const route = W.route(region, near, destination, { destination });
    assert.ok(route.distanceMeters > 0);
    assert.equal(route.maneuvers.at(-1).type, 'arrive');
    assert.equal(UI.isDestination({ label: 'bad', latitude: 500, longitude: 0 }), false);
});

test('map import rejects empty, oversized, malformed, and unsupported files', async () => {
    await assert.rejects(UI.loadRegionFile(fileFrom('')), /non-empty/);
    await assert.rejects(UI.loadRegionFile({ size: UI.MAX_FILE_BYTES + 1, text: async () => '{}' }), /55 MB import limit/);
    await assert.rejects(UI.loadRegionFile(fileFrom('{bad json')), /valid JSON/);
    await assert.rejects(UI.loadRegionFile(fileFrom(JSON.stringify({ format: 'other' }))), /not a supported Word walking map/);
});

test('search needs a loaded map and at least two query characters', async () => {
    assert.throws(() => UI.searchDestinations(null, 'Pioneer', W), /Load an offline map/);
    const { region } = await UI.loadRegionFile(fileFrom(sampleText), W);
    assert.throws(() => UI.searchDestinations(region, 'x', W), /at least two letters/);
});
