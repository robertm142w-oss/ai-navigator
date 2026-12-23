const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const importedUi = require('../src/walk-ui.js');
const {
    MAX_IMPORT_BYTES, parseCoordinates, validateMapShape, createController
} = typeof importedUi.createController === 'function' ? importedUi : globalThis.WordWalkUi;

const sample = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/portland-downtown-sample.walk.json'), 'utf8'));

function makeHarness(options = {}) {
    const records = options.records || new Map();
    const storage = {
        async put(record) { records.set(record.id, structuredClone(record)); },
        async get(id) { const value = records.get(id); return value ? structuredClone(value) : null; },
        async list() { return [...records.values()].map(({id,name,importedAt,bytes}) => ({id,name,importedAt,bytes})); },
        async remove(id) { records.delete(id); }
    };
    const calls = { loads: 0, routes: [], sessions: [], stopped: 0 };
    const WordWalk = {
        loadRegion(data) { calls.loads++; return { data, name: data.region.name, declination: data.region.declination || 0 }; },
        searchRegion(region, query, near, limit) {
            assert.equal(region.data.region.name, sample.region.name);
            calls.search = { query, near, limit };
            return [{ label: 'Pioneer Courthouse Square', latitude: 45.518, longitude: -122.679, kind: 'place' }];
        },
        validateDestination(destination) {
            if (!destination || !destination.label) throw new TypeError('destination missing');
        },
        validateLocation(location) {
            if (!Number.isFinite(location.latitude) || !Number.isFinite(location.longitude) ||
                !Number.isFinite(location.accuracy) || !Number.isFinite(location.timestamp)) throw new TypeError('location invalid');
        },
        route(region, start, destination, options) {
            calls.routes.push({ region, start, destination, options });
            return { distanceMeters: 123, maneuvers: [{instruction:'Head north'}, {instruction:'Arrive'}] };
        }
    };
    const WordWalkLocation = {
        createWalkSession(config) {
            const session = {
                config,
                start() { calls.started = true; return options.startResult !== false; },
                stop() { calls.stopped++; }
            };
            calls.sessions.push(session);
            return session;
        }
    };
    let id = 0;
    const controller = createController({
        WordWalk, WordWalkLocation, storage,
        now: () => 1700000000000,
        makeId: () => 'test-' + (++id)
    });
    return { controller, calls, records };
}

test('coordinate parser accepts valid decimal coordinates and rejects malformed/out-of-range values', () => {
    assert.deepEqual(parseCoordinates('45.52, -122.68'), {latitude:45.52, longitude:-122.68});
    assert.deepEqual(parseCoordinates('-90, 180'), {latitude:-90, longitude:180});
    assert.equal(parseCoordinates('91, 0'), null);
    assert.equal(parseCoordinates('45.5'), null);
    assert.equal(parseCoordinates('45.5, west'), null);
    assert.equal(parseCoordinates(''), null);
});

test('offline map validation rejects unsupported and structurally malformed data', () => {
    assert.equal(validateMapShape(sample), true);
    assert.throws(() => validateMapShape({format:'other'}), /not a supported offline walking map/);
    assert.throws(() => validateMapShape({...sample, nodes:[45.5]}), /invalid node/);
    assert.throws(() => validateMapShape({...sample, edges:[999999,1,0]}), /missing street node/);
    assert.equal(MAX_IMPORT_BYTES, 12 * 1024 * 1024);
});

test('imports a map into persistent storage and makes it selectable after controller reload', async () => {
    const h = makeHarness();
    const imported = await h.controller.importRegion('Portland sample', sample, 1463);
    assert.equal(imported.name, 'Portland sample');
    assert.equal(h.records.size, 1);
    assert.equal(h.controller.activeMapId, imported.id);
    const list = await h.controller.listRegions();
    assert.equal(list.length, 1);
    assert.equal(list[0].bytes, 1463);

    const h2 = makeHarness({records: h.records});
    const selected = await h2.controller.selectRegion(imported.id);
    assert.equal(selected.id, imported.id);
    assert.equal(h2.controller.activeRegion.name, sample.region.name);
    assert.equal(h2.calls.loads, 1);
});

test('search, manual route preview and live walk use the selected offline graph', async () => {
    const h = makeHarness();
    await h.controller.importRegion('Portland sample', sample, 1463);
    const results = h.controller.search('Pioneer Courthouse Square');
    assert.equal(results[0].label, 'Pioneer Courthouse Square');
    assert.equal(h.calls.search.limit, 8);

    const destination = results[0];
    const route = h.controller.preview(
        {latitude:45.5205, longitude:-122.6802, accuracy:10, timestamp:1700000000000, manual:true},
        destination
    );
    assert.equal(route.distanceMeters, 123);
    assert.equal(h.calls.routes.length, 1);

    assert.equal(h.controller.startLive(destination), true);
    assert.equal(h.controller.active, true);
    assert.equal(h.calls.sessions.length, 1);
    assert.equal(h.calls.sessions[0].config.destination, destination);
    h.controller.stop();
    assert.equal(h.controller.active, false);
    assert.equal(h.calls.stopped, 1);
});

test('failed live-session start is closed and leaves no active session', async () => {
    const h = makeHarness({startResult:false});
    await h.controller.importRegion('Portland sample', sample, 1463);
    const destination = {label:'Pioneer Courthouse Square',latitude:45.518,longitude:-122.679};
    assert.equal(h.controller.startLive(destination), false);
    assert.equal(h.controller.active, false);
    assert.equal(h.calls.stopped, 1);
});

test('removing the active map stops a live session and clears its selection', async () => {
    const h = makeHarness();
    const map = await h.controller.importRegion('Portland sample', sample, 1463);
    h.controller.startLive({label:'Pioneer Courthouse Square',latitude:45.518,longitude:-122.679});
    await h.controller.removeRegion(map.id);
    assert.equal(h.controller.activeMapId, null);
    assert.equal(h.controller.activeRegion, null);
    assert.equal(h.controller.active, false);
    assert.equal((await h.controller.listRegions()).length, 0);
});

test('map import stops an existing walk before switching the active region', async () => {
    const h = makeHarness();
    const first = await h.controller.importRegion('Portland sample A', sample, 1463);
    h.controller.startLive({label:'Pioneer Courthouse Square',latitude:45.518,longitude:-122.679});
    assert.equal(h.controller.active, true);
    const second = await h.controller.importRegion('Portland sample B', sample, 1463);
    assert.notEqual(first.id, second.id);
    assert.equal(h.controller.active, false);
    assert.equal(h.calls.stopped, 1);
    assert.equal(h.controller.activeMapId, second.id);
});

test('offline map validation rejects out-of-range nodes, invalid name indexes and malformed address rows', () => {
    const badCoordinate = {...sample, nodes: sample.nodes.slice()};
    badCoordinate.nodes[0] = 91;
    assert.throws(() => validateMapShape(badCoordinate), /invalid coordinates/);
    const badName = {...sample, edges: sample.edges.slice()};
    badName.edges[2] = 999999;
    assert.throws(() => validateMapShape(badName), /missing street node or street name/);
    const badAddress = {...sample, addresses: [['Not an address', 999, 0]]};
    assert.throws(() => validateMapShape(badAddress), /invalid addresses index/);
});
