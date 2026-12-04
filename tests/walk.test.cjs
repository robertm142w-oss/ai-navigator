'use strict';
// Offline walking: routing, progress, rerouting, heading and location handling.
// All inputs here are synthetic test data or simulated readings, not a physical phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { WordWalk: W, WordWalkLocation: L, sampleRegion } = require('./fixtures/load-walk.cjs');
const { walkAlong, offset } = require('./fixtures/simulate-walk.cjs');

const region = sampleRegion();
const START = { latitude: 45.5204, longitude: -122.6801 };            // SW Broadway near Washington
const DEST = { label: '820 SW 4th Ave', latitude: 45.51795, longitude: -122.6766 };
const example = JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/walk-contract-example.json'), 'utf8'));

function runWalk(readings, routeObj, extra = {}) {
    const events = [], states = [];
    const tracker = new W.WalkTracker(routeObj, {
        reroute: from => W.route(region, from, DEST, { destination: DEST }),
        onEvent: e => events.push(e), ...extra,
    });
    for (const r of readings) states.push(tracker.update(r));
    return { tracker, events, states };
}

test('builder keeps walkable ways and drops freeways and no-foot paths', () => {
    assert.ok(region.names.includes('SW Broadway'));
    assert.ok(region.names.includes('walkway'));
    assert.ok(!region.names.includes('I-405'));
    assert.ok(!region.names.includes('Closed Shortcut'));
    assert.match(region.attribution, /OpenStreetMap/);
});

test('builder output is reproducible from the OSM fixture', (t) => {
    try { execFileSync('python3', ['--version']); } catch { t.skip('python3 unavailable'); return; }
    const out = path.join(os.tmpdir(), `walk-${process.pid}.json`);
    execFileSync('python3', [path.join(__dirname, '../scripts/build-walk-region.py'),
        path.join(__dirname, 'fixtures/portland-downtown-sample.osm'), out,
        '--id', 'portland-sample', '--name', 'Portland sample (synthetic)',
        '--bbox', '45.510,-122.690,45.535,-122.655', '--declination', '14.6'], { stdio: 'pipe' });
    assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/portland-downtown-sample.walk.json'), 'utf8')));
    fs.unlinkSync(out);
});

test('route follows the contract: named coordinates, ordered maneuvers with indexes', () => {
    const r = W.route(region, START, DEST, { destination: DEST });
    assert.ok(r.coordinates.every(c => Object.keys(c).sort().join() === 'latitude,longitude'));
    assert.equal(r.maneuvers[0].type, 'depart');
    assert.equal(r.maneuvers.at(-1).type, 'arrive');
    assert.equal(r.maneuvers.at(-1).instruction, 'Arrive at 820 SW 4th Ave');
    let last = -1;
    for (const m of r.maneuvers) {
        assert.equal(typeof m.instruction, 'string');
        assert.ok(Number.isInteger(m.index) && m.index >= last && m.index < r.coordinates.length);
        last = m.index;
    }
    const access = W.nearestEdge(region, DEST, 250);
    assert.ok(W.distance(r.coordinates.at(-1), access.point) < 1, 'ends at the walkable access point nearest the destination');
    // Walking distance is longer than the straight line but not absurdly so.
    const straight = W.distance(START, DEST);
    assert.ok(r.distanceMeters >= straight && r.distanceMeters < straight * 1.6, `${r.distanceMeters} vs ${straight}`);
});

test('shared example destination and route stay in sync with the router', () => {
    W.validateDestination(example.destination);
    W.validateLocation(example.phoneLocation);
    const r = W.route(region, example.phoneLocation, example.destination, { destination: example.destination });
    assert.deepEqual(W.stripRoute(r), example.walkingRoute);
});

test('uses the walkway across the square instead of going around the block', () => {
    const r = W.route(region, { latitude: 45.5191, longitude: -122.6802 }, { label: 'Yamhill & 6th', latitude: 45.5184, longitude: -122.6789 });
    assert.ok(r.maneuvers.some(m => /walkway/.test(m.instruction)));
});

test('clear errors for missing coverage and unreachable places', () => {
    const code = (to, from = START) => { try { W.route(region, from, { label: 'x', ...to }); return 'ok'; } catch (e) { return e.code; } };
    assert.equal(code({ latitude: 45.60, longitude: -122.60 }), 'no-coverage');
    assert.equal(code({ latitude: 45.525, longitude: -122.67 }), 'destination-off-network');
    assert.equal(code({ latitude: 45.5300, longitude: -122.6595 }), 'no-path');
    assert.equal(code(DEST, { latitude: 45.40, longitude: -122.68 }), 'no-coverage');
});

test('offline search: address, landmark, and street access point', () => {
    const near = START;
    assert.equal(W.searchRegion(region, '820 SW 4th Avenue', near)[0].label, '820 SW 4th Ave');
    assert.equal(W.searchRegion(region, 'pioneer courthouse', near)[0].label, 'Pioneer Courthouse Square');
    const street = W.searchRegion(region, 'SW Taylor Street', near)[0];
    assert.equal(street.kind, 'street');
    assert.match(street.accuracyLabel, /Nearest point/);
    assert.ok(W.nearestEdge(region, street, 1), 'street access point lies on a walkable way');
    assert.deepEqual(W.searchRegion(region, 'zzz no such place', near), []);
});

test('simulated normal walk advances every turn in order and arrives without rerouting', () => {
    const r = W.route(region, START, DEST, { destination: DEST });
    const { events, states, tracker } = runWalk(walkAlong(r.coordinates), r);
    assert.equal(tracker.rerouteCount, 0);
    assert.equal(states.at(-1).status, 'arrived');
    const spoken = events.filter(e => e.type === 'instruction').map(e => e.maneuver.index);
    const expected = r.maneuvers.filter(m => m.type !== 'depart').map(m => m.index);
    assert.deepEqual([...new Set(spoken)], expected, 'each maneuver announced, in order');
    assert.ok(events.some(e => e.type === 'arrived'));
    assert.ok(states.filter(s => s.status === 'on-route').every(s => s.targetBearing !== null));
});

test('missed turn: confirmed after several readings, rerouted on the phone, still arrives', () => {
    const r = W.route(region, START, DEST, { destination: DEST });
    const turn = r.maneuvers[1];
    const turnPoint = r.coordinates[turn.index];
    // Walk to the turn, then keep going straight south down Broadway for ~110 m.
    const overshoot = offset(turnPoint, -110, 0);
    const before = walkAlong([...r.coordinates.slice(0, turn.index + 1), overshoot], { seed: 3 });
    const { events, states, tracker } = runWalk(before, r);
    assert.ok(states.some(s => s.status === 'off-route'), 'flags off-route before rerouting');
    assert.equal(tracker.rerouteCount, 1, 'reroutes exactly once');
    const firstOff = states.findIndex(s => s.status === 'off-route');
    assert.equal(states[firstOff + 2].status, 'rerouted', 'waits for confirmation readings');
    assert.ok(events.some(e => e.type === 'rerouted'));
    // Finish the walk on the new route.
    const rest = walkAlong(tracker.route.coordinates, { t0: before.at(-1).timestamp + 2000, seed: 9 });
    const finish = rest.map(x => tracker.update(x));
    assert.equal(finish.at(-1).status, 'arrived');
    assert.equal(tracker.rerouteCount, 1);
});

test('low accuracy and stale readings never advance or reroute; instruction stays visible', () => {
    const r = W.route(region, START, DEST, { destination: DEST });
    const t0 = 1_700_000_000_000;
    const tracker = new W.WalkTracker(r, { reroute: () => { throw new Error('must not reroute'); } });
    const far = offset(START, -200, 150);
    const s1 = tracker.update({ ...far, accuracy: 120, timestamp: t0 }, t0);
    assert.equal(s1.status, 'low-accuracy');
    assert.equal(s1.targetBearing, null);
    assert.ok(s1.instruction.length > 0);
    assert.match(s1.locationLabel, /Approximate \(±120 m\)/);
    const s2 = tracker.update({ ...far, accuracy: 5, timestamp: t0 }, t0 + 90_000);
    assert.equal(s2.status, 'stale');
    assert.match(s2.locationLabel, /From 90 s ago/);
    assert.equal(tracker.along, 0);
});

test('heading: flat and upright phones, declination to true north, jitter limit', () => {
    assert.equal(Math.round(W.compassFromOrientation(0, 0, 0)), 0);
    assert.equal(Math.round(W.compassFromOrientation(90, 0, 0)), 270);
    assert.equal(Math.round(W.compassFromOrientation(90, 90, 0)), 270, 'upright uses the back camera direction');
    assert.equal(Math.round(W.compassFromOrientation(90, 45, 0)), 270, 'tilted in hand agrees');
    assert.equal(W.compassFromOrientation(null, 0, 0), null);

    const f = new W.HeadingFusion({ declination: 14.6 });
    assert.equal(f.read(0).preferred, null, 'no readings yet');
    f.updateCompass(0, 0);
    assert.ok(Math.abs(f.read(0).deviceHeading - 14.6) < 1e-9, 'magnetic north corrected to true north');
    f.updateCompass(1.5, 10);
    assert.ok(Math.abs(f.read(10).deviceHeading - 14.6) < 1e-9, 'small jitter ignored');
    for (let i = 0; i < 30; i++) f.updateCompass(90, 20 + i);
    assert.ok(Math.abs(f.read(50).deviceHeading - 104.6) <= 2, 'follows real turns to within the jitter deadband');
    assert.equal(f.read(10_000).deviceHeading, null, 'old compass reading dropped');

    const t = new W.HeadingFusion();
    t.updateLocation({ latitude: 45.52, longitude: -122.68, accuracy: 5, timestamp: 0 });
    t.updateLocation({ ...offset({ latitude: 45.52, longitude: -122.68 }, 0, 12), accuracy: 5, timestamp: 8000 });
    const o = t.read(8000);
    assert.equal(o.source, 'travel');
    assert.ok(Math.abs(o.travelHeading - 90) < 2);
    t.updateCompass(200, 8000);
    assert.equal(t.read(8000).preferred, o.travelHeading, 'direction of travel wins while moving');
    assert.equal(t.read(20_000).source, 'none');
});

test('arrow angle is relative to where the phone faces', () => {
    assert.equal(W.arrowAngle(90, 90), 0);
    assert.equal(W.arrowAngle(0, 350), 10);
    assert.equal(W.arrowAngle(180, 90), 90);
    assert.equal(W.arrowAngle(90, null), null);
});

function fakeGeolocation({ cached, deny = false } = {}) {
    const g = { watchers: new Map(), next: 1, cleared: [], options: [] };
    g.getCurrentPosition = (ok, _err, opts) => { g.options.push(opts); if (cached) ok(cached); };
    g.watchPosition = (ok, err, opts) => { g.options.push(opts); const id = g.next++; g.watchers.set(id, { ok, err }); if (deny) err({ code: 1 }); return id; };
    g.clearWatch = id => { g.cleared.push(id); g.watchers.delete(id); };
    g.emit = (lat, lon, accuracy, timestamp, extra = {}) => { for (const w of g.watchers.values()) w.ok({ coords: { latitude: lat, longitude: lon, accuracy, speed: null, heading: null, ...extra }, timestamp }); };
    return g;
}

test('location session: labelled recent reading first, then fresh; stop ends tracking', () => {
    const now = 1_700_000_100_000;
    const g = fakeGeolocation({ cached: { coords: { latitude: 45.52, longitude: -122.68, accuracy: 300 }, timestamp: now - 180_000 } });
    const seen = [];
    const s = L.createLocationSession({ geolocation: g, now: () => now, onReading: r => seen.push(r) });
    s.start('open-earth');
    assert.equal(seen[0].fresh, false);
    assert.match(seen[0].label, /From 3 min ago/);
    assert.match(seen[0].label, /Approximate/);
    assert.equal(g.options[1].enableHighAccuracy, true);
    g.emit(45.5201, -122.6801, 6, now);
    assert.equal(seen[1].fresh, true);
    assert.equal(seen[1].usable, true);
    s.stop();
    assert.equal(g.watchers.size, 0);
    g.emit(45.5, -122.6, 5, now);
    assert.equal(seen.length, 2, 'no readings after stop');
});

test('location session: denied permission reports and stops; manual start works', () => {
    const g = fakeGeolocation({ deny: true });
    const errors = [], seen = [];
    const s = L.createLocationSession({ geolocation: g, onError: e => errors.push(e), onReading: r => seen.push(r) });
    s.start('directions');
    assert.equal(errors[0].code, 'denied');
    assert.equal(s.active, false);
    s.setManualStart({ latitude: 45.52, longitude: -122.68 });
    assert.match(seen[0].label, /Manual start/);
    const none = L.createLocationSession({ geolocation: null, onError: e => errors.push(e) });
    assert.equal(none.start(), false);
    assert.equal(errors.at(-1).code, 'unavailable');
});

test('airplane mode harness: full walk session from local data with no network', () => {
    const realFetch = globalThis.fetch;
    let networkCalls = 0;
    globalThis.fetch = () => { networkCalls++; throw new Error('offline'); };
    try {
        let clock = 1_700_000_000_000;
        const g = fakeGeolocation();
        const listeners = {};
        const compassTarget = { addEventListener: (t, fn) => { listeners[t] = fn; }, removeEventListener: t => { delete listeners[t]; } };
        const updates = [], spoken = [], errors = [];
        const session = L.createWalkSession({
            region, destination: DEST, geolocation: g, compassTarget, now: () => clock,
            onUpdate: u => updates.push(u), onSpeak: s => spoken.push(s), onError: e => errors.push(e),
        });
        session.start();
        const plan = W.route(region, START, DEST, { destination: DEST });
        for (const r of walkAlong(plan.coordinates, { t0: clock })) {
            clock = r.timestamp;
            listeners.deviceorientationabsolute?.({ type: 'deviceorientationabsolute', alpha: 0, beta: 45, gamma: 0, absolute: true });
            g.emit(r.latitude, r.longitude, r.accuracy, r.timestamp, { speed: r.speed, heading: r.course });
        }
        assert.deepEqual(errors, []);
        assert.equal(networkCalls, 0);
        assert.equal(updates.at(-1).status, 'arrived');
        assert.ok(updates.some(u => Number.isFinite(u.arrowAngle)), 'arrow driven by heading');
        assert.equal(spoken.at(-1), 'Arrive at 820 SW 4th Ave');
        assert.equal(g.watchers.size, 0, 'tracking stopped on arrival');
        assert.equal(Object.keys(listeners).length, 0, 'compass released on arrival');
    } finally { globalThis.fetch = realFetch; }
});
