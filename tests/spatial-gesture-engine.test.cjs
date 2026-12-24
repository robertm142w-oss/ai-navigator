// Unit tests for src/spatial-gesture-engine.js (simulated input in Node: no browser, no device).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
// src/ is an ES-module folder; the app loads the engine as a classic script, so evaluate it the same way.
function loadEngine() {
    const sandbox = {console};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/spatial-gesture-engine.js'), 'utf8'), sandbox);
    return sandbox.SpatialGestureEngine;
}
const SGE = loadEngine();
const plain = v => JSON.parse(JSON.stringify(v));   // values from the vm realm, compared as plain data

// ---------- helpers: synthetic pointer streams (screen y points down) ----------
function feed(rec, events) {
    const out = [];
    for (const e of events) out.push(...rec.handle(e));
    return out;
}
function circle({cx = 200, cy = 400, r = 70, turns = 1, cw = true, ms = 900, id = 1, t0 = 0, trusted} = {}) {
    const steps = 48, ev = [];
    for (let i = 0; i <= steps; i++) {
        const a = (cw ? 1 : -1) * turns * 2 * Math.PI * i / steps;
        ev.push({type: i ? 'move' : 'down', id, x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), t: t0 + ms * i / steps, trusted});
    }
    const last = ev[ev.length - 1];
    ev.push({type: 'up', id, x: last.x, y: last.y, t: last.t + 10, trusted});
    return ev;
}
function line({x = 200, y = 400, dx = 0, dy = 0, ms = 300, id = 1, t0 = 0, steps = 12} = {}) {
    const ev = [{type: 'down', id, x, y, t: t0}];
    for (let i = 1; i <= steps; i++) ev.push({type: 'move', id, x: x + dx * i / steps, y: y + dy * i / steps, t: t0 + ms * i / steps});
    ev.push({type: 'up', id, x: x + dx, y: y + dy, t: t0 + ms + 5});
    return ev;
}
function types(gs) { return gs.map(g => g.type); }
function memory() { const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m}; }
function engineWith(opts = {}) {
    let now = opts.start || 10_000;
    const ran = [];
    const engine = SGE.createEngine({storage: opts.storage || memory(), now: () => now, ...opts.engine});
    for (const id of ['ai-conversation', 'general-assistant', 'experience-recall', 'device-functions', 'navigation-earth', 'teaching-learning'])
        engine.registerFunction(id, {run: ctx => ran.push({id, ...ctx})});
    return {engine, ran, advance: ms => { now += ms; }, setNow: v => { now = v; }};
}
const user = (type = 'spin', extra = {}) => ({id: Math.floor(Math.random() * 1e9), type, direction: 'cw', source: 'user', ...extra});

// ---------- regions and depth ----------
test('the screen is divided into nine named regions', () => {
    const {engine} = engineWith();
    const at = (nx, ny) => engine.regionAt(nx, ny).id;
    assert.deepEqual(
        [at(.1, .1), at(.5, .1), at(.9, .1), at(.1, .5), at(.5, .5), at(.9, .5), at(.1, .9), at(.5, .9), at(.9, .9)],
        ['upper-left', 'upper-center', 'upper-right', 'middle-left', 'center', 'middle-right', 'lower-left', 'lower-center', 'lower-right']);
    assert.equal(engine.regionIds().length, 9);
    assert.equal(engine.regionLabel('middle-left'), 'Left');
    // off-screen positions still resolve to the nearest edge region
    assert.equal(at(-0.4, 1.3), 'lower-left');
});

test('three depth levels: near, middle, far', () => {
    const {engine} = engineWith();
    assert.equal(engine.depthAt(1.6).id, 'near');
    assert.equal(engine.depthAt(0.2).id, 'middle');
    assert.equal(engine.depthAt(-4.5).id, 'far');
    assert.equal(engine.zoneKeys().length, 27, '9 regions x 3 depths');
    assert.equal(engine.zoneKeys().length * 2, 54, 'clockwise and counterclockwise give 54 spatial commands');
});

test('spatial hysteresis: small wobbles at a boundary do not flip the region or depth', () => {
    const {engine} = engineWith();
    const zones = [];
    engine.on('zone', e => zones.push(e.zone.key));
    engine.trackZone(0.30, 0.5, 0);           // middle-left
    engine.trackZone(0.34, 0.5, 0);           // just over the 1/3 line: stays (inside margin)
    engine.trackZone(0.31, 0.5, 0);
    engine.trackZone(0.36, 0.5, 0);           // still within 0.333 + 0.06
    assert.deepEqual(zones, ['middle-left:middle']);
    engine.trackZone(0.42, 0.5, 0);           // clearly in the center column
    assert.deepEqual(zones, ['middle-left:middle', 'center:middle']);
    // depth boundary between middle (0) and near (1.5) is 0.75; margin 0.3
    engine.trackZone(0.5, 0.5, 0.9);
    assert.equal(engine.zone.depth.id, 'middle');
    engine.trackZone(0.5, 0.5, 1.2);
    assert.equal(engine.zone.depth.id, 'near');
    engine.trackZone(0.5, 0.5, 0.6);
    assert.equal(engine.zone.depth.id, 'near', 'falls back only past the margin');
});

test('regions, depth levels and gestures can be extended', () => {
    const engine = SGE.createEngine({cols: 4, rows: 4, depths: [
        {id: 'touching', label: 'Touching', z: 2}, {id: 'near', label: 'Near', z: 1}, {id: 'middle', label: 'Middle', z: 0},
        {id: 'far', label: 'Far', z: -3}], defaultMappings: []});
    assert.equal(engine.regionIds().length, 16);
    assert.equal(engine.zoneKeys().length, 64);
    assert.equal(engine.regionAt(0.9, 0.1).id, 'r0c3');
    engine.registerGesture('triple-tap', {label: 'Triple tap'});
    engine.registerFunction('demo', {label: 'Demo', run: () => {}});
    engine.assign('r0c3:touching', 'triple-tap', 'demo');
    assert.equal(engine.lookup('r0c3:touching', 'triple-tap'), 'demo');
});

// ---------- gesture recognition ----------
test('clockwise and counterclockwise one-finger circles are told apart', () => {
    const cw = feed(SGE.createRecognizer(), circle({cw: true})).find(g => g.type === 'spin');
    const ccw = feed(SGE.createRecognizer(), circle({cw: false})).find(g => g.type === 'spin');
    assert.equal(cw.direction, 'cw');
    assert.equal(ccw.direction, 'ccw');
    assert.ok(cw.angle >= 300 && cw.angularVelocity > 0 && cw.duration > 0);
    // starting point does not matter
    const shifted = feed(SGE.createRecognizer(), circle({cw: true, r: 40, ms: 600})).find(g => g.type === 'spin');
    assert.equal(shifted.direction, 'cw');
});

test('a partial arc, a tiny scribble, a slow loop or a wiggle is not a spin', () => {
    const arc = feed(SGE.createRecognizer(), circle({turns: 0.6}));
    assert.ok(!arc.some(g => g.type === 'spin'), 'arc');
    const tiny = feed(SGE.createRecognizer(), circle({r: 8}));
    assert.ok(!tiny.some(g => g.type === 'spin'), 'tiny');
    const slow = feed(SGE.createRecognizer(), circle({ms: 6000}));
    assert.ok(!slow.some(g => g.type === 'spin'), 'too slow');
    const wiggle = [{type: 'down', id: 1, x: 200, y: 400, t: 0}];
    [40, -40, 40, -40, 40, -40, 0].forEach((x, i) => wiggle.push({type: 'move', id: 1, x: 200 + x, y: 400 + (i % 2) * 3, t: 60 * (i + 1)}));
    wiggle.push({type: 'up', id: 1, x: 200, y: 400, t: 500});
    assert.ok(!feed(SGE.createRecognizer(), wiggle).some(g => g.type === 'spin'), 'wiggle');
});

test('two-finger twist: rotation, direction and a spin command past 90 degrees', () => {
    const r = SGE.createRecognizer(), out = [];
    const at = (a, t) => [{type: 'move', id: 1, x: 200 - 60 * Math.cos(a), y: 400 - 60 * Math.sin(a), t},
        {type: 'move', id: 2, x: 200 + 60 * Math.cos(a), y: 400 + 60 * Math.sin(a), t}];
    out.push(...feed(r, [{type: 'down', id: 1, x: 140, y: 400, t: 0}, {type: 'down', id: 2, x: 260, y: 400, t: 5}]));
    for (let i = 1; i <= 20; i++) out.push(...feed(r, at(i * Math.PI / 30, 10 + i * 20)));   // 120 degrees clockwise
    out.push(...feed(r, [{type: 'up', id: 1, t: 500}, {type: 'up', id: 2, t: 505}]));
    assert.ok(out.some(g => g.type === 'rotate' && g.axis === 'roll'));
    const spin = out.find(g => g.type === 'spin');
    assert.equal(spin.direction, 'cw');
    assert.equal(spin.fingers, 2);
});

test('pinch moves the orb farther away and spread brings it closer', () => {
    const run = scale => {
        const r = SGE.createRecognizer(), out = [];
        out.push(...feed(r, [{type: 'down', id: 1, x: 150, y: 400, t: 0}, {type: 'down', id: 2, x: 250, y: 400, t: 5}]));
        for (let i = 1; i <= 10; i++) {
            const half = 50 * (1 + (scale - 1) * i / 10);
            out.push(...feed(r, [{type: 'move', id: 1, x: 200 - half, y: 400, t: 10 + i * 20}, {type: 'move', id: 2, x: 200 + half, y: 400, t: 12 + i * 20}]));
        }
        out.push(...feed(r, [{type: 'up', id: 1, t: 300}, {type: 'up', id: 2, t: 301}]));
        return out;
    };
    const pinch = run(0.5), spread = run(1.8);
    assert.ok(pinch.some(g => g.type === 'pinch-move' && g.total < 1));
    assert.equal(pinch.at(-1).type, 'pinch');
    assert.equal(spread.at(-1).type, 'spread');
    assert.ok(!pinch.some(g => g.type === 'spin') && !pinch.some(g => g.type === 'rotate'), 'a pinch is not also a twist');
});

test('two fingers moving together rotate the orb in 3D', () => {
    const r = SGE.createRecognizer(), out = [];
    out.push(...feed(r, [{type: 'down', id: 1, x: 150, y: 400, t: 0}, {type: 'down', id: 2, x: 250, y: 400, t: 5}]));
    for (let i = 1; i <= 10; i++) out.push(...feed(r, [{type: 'move', id: 1, x: 150 + i * 8, y: 400 - i * 3, t: i * 20}, {type: 'move', id: 2, x: 250 + i * 8, y: 400 - i * 3, t: i * 20 + 2}]));
    out.push(...feed(r, [{type: 'up', id: 1, t: 260}, {type: 'up', id: 2, t: 262}]));
    assert.ok(out.some(g => g.type === 'rotate-start' && g.axis === 'yaw-pitch'));
    assert.ok(out.some(g => g.type === 'rotate' && g.dx > 0));
    assert.ok(out.some(g => g.type === 'rotate-end'));
});

test('tap, double tap, long press (hold) and drag to reposition', () => {
    const r = SGE.createRecognizer();
    const tap1 = feed(r, [{type: 'down', id: 1, x: 100, y: 100, t: 0}, {type: 'up', id: 1, x: 101, y: 100, t: 80}]);
    assert.deepEqual(types(tap1), ['tap']);
    const tap2 = feed(r, [{type: 'down', id: 1, x: 104, y: 102, t: 200}, {type: 'up', id: 1, x: 104, y: 102, t: 260}]);
    assert.deepEqual(types(tap2), ['tap', 'double-tap']);
    const late = feed(r, [{type: 'down', id: 1, x: 100, y: 100, t: 2000}, {type: 'up', id: 1, x: 100, y: 100, t: 2050}]);
    const later = feed(r, [{type: 'down', id: 1, x: 100, y: 100, t: 2600}, {type: 'up', id: 1, x: 100, y: 100, t: 2650}]);
    assert.deepEqual(types(late).concat(types(later)), ['tap', 'tap'], 'taps 550 ms apart are not a double tap');

    const h = SGE.createRecognizer();
    feed(h, [{type: 'down', id: 1, x: 100, y: 100, t: 0}]);
    assert.deepEqual(plain(h.tick(300)), []);
    assert.equal(h.tick(520)[0].type, 'long-press');
    assert.deepEqual(types(feed(h, [{type: 'up', id: 1, x: 100, y: 100, t: 800}])), ['hold']);

    const d = SGE.createRecognizer();
    feed(d, [{type: 'down', id: 1, x: 100, y: 100, t: 0}]);
    d.tick(600);
    const drag = feed(d, [{type: 'move', id: 1, x: 130, y: 110, t: 650}, {type: 'move', id: 1, x: 220, y: 160, t: 700}, {type: 'up', id: 1, x: 220, y: 160, t: 720}]);
    assert.deepEqual(types(drag), ['drag-start', 'drag-move', 'drag-move', 'drag-end']);
    assert.ok(drag.at(-1).vx > 0, 'drag end carries throw velocity');
});

test('directional swipes and flicks keep their direction and speed', () => {
    const slow = feed(SGE.createRecognizer(), line({dx: -160, ms: 600}));
    assert.equal(slow.at(-1).type, 'swipe');
    assert.equal(slow.at(-1).direction, 'left');
    const flick = feed(SGE.createRecognizer(), line({dy: -220, ms: 60, steps: 2}));
    assert.equal(flick.at(-1).type, 'flick');
    assert.equal(flick.at(-1).direction, 'up');
    assert.ok(flick.at(-1).velocity > 1);
});

test('cancel: pointer cancel and a third finger abort the gesture', () => {
    const r = SGE.createRecognizer();
    const c = feed(r, [{type: 'down', id: 1, x: 0, y: 0, t: 0}, {type: 'move', id: 1, x: 60, y: 0, t: 50}, {type: 'cancel', id: 1, t: 60}]);
    assert.deepEqual(types(c), ['cancel']);
    const three = SGE.createRecognizer();
    const out = feed(three, [{type: 'down', id: 1, x: 0, y: 0, t: 0}, {type: 'down', id: 2, x: 100, y: 0, t: 5}, {type: 'down', id: 3, x: 50, y: 50, t: 9},
        {type: 'move', id: 1, x: -50, y: 0, t: 40}, {type: 'up', id: 1, t: 50}, {type: 'up', id: 2, t: 51}, {type: 'up', id: 3, t: 52}]);
    assert.ok(out.some(g => g.type === 'cancel'));
    assert.ok(!out.some(g => ['pinch', 'spread', 'spin', 'two-finger-tap'].includes(g.type)));
});

test('scripted (untrusted) input is marked synthetic and can never run a command', () => {
    const spin = feed(SGE.createRecognizer(), circle({trusted: false})).find(g => g.type === 'spin');
    assert.equal(spin.source, 'synthetic');
    const {engine, ran} = engineWith();
    const r = engine.dispatch(spin, {zone: 'center:near', settled: true});
    assert.equal(r.status, 'blocked');
    assert.equal(ran.length, 0);
});

// ---------- commands ----------
test('the same gesture runs different commands at different positions and depths', () => {
    const {engine, ran, advance} = engineWith();
    const run = zone => { advance(2000); return engine.dispatch(user(), {zone, settled: true}); };
    assert.equal(run('center:near').fn, 'ai-conversation');
    assert.equal(run('center:middle').fn, 'general-assistant');
    assert.equal(run('middle-left:far').fn, 'experience-recall');
    assert.equal(run('upper-center:far').fn, 'navigation-earth');
    assert.equal(run('lower-center:near').fn, 'teaching-learning');
    assert.deepEqual(ran.map(r => r.id), ['ai-conversation', 'general-assistant', 'experience-recall', 'navigation-earth', 'teaching-learning']);
    // counterclockwise is independent and unassigned by default
    advance(2000);
    assert.equal(engine.dispatch(user('spin', {direction: 'ccw'}), {zone: 'center:near', settled: true}).status, 'unassigned');
});

test('unsupported functions report unavailable and never pretend to run', () => {
    const {engine, ran} = engineWith();
    for (const zone of ['center:far', 'middle-left:near', 'middle-right:far']) {
        const r = engine.dispatch(user(), {zone, settled: true});
        assert.equal(r.status, 'unavailable', zone);
    }
    assert.equal(ran.length, 0);
    const listed = plain(engine.listFunctions()).filter(f => !f.available).map(f => f.id).sort();
    assert.deepEqual(listed, ['connected-device-controls', 'knowledge-search', 'search']);
});

test('accidental execution guards: animation, moving orb, cooldown, repeats, reuse', () => {
    const {engine, ran, advance} = engineWith();
    assert.equal(engine.dispatch({id: 1, type: 'spin', direction: 'cw', source: 'animation'}, {zone: 'center:near', settled: true}).reason, 'not-a-user-gesture');
    assert.equal(engine.dispatch(user(), {zone: 'center:near', settled: false}).reason, 'orb-moving');
    const g = user();
    assert.equal(engine.dispatch(g, {zone: 'center:near', settled: true}).status, 'executed');
    assert.equal(engine.dispatch(g, {zone: 'center:near', settled: true}).reason, 'already-used');
    advance(100);
    assert.equal(engine.dispatch(user(), {zone: 'center:middle', settled: true}).reason, 'cooldown');
    advance(800);
    assert.equal(engine.dispatch(user(), {zone: 'center:near', settled: true}).reason, 'repeat');
    advance(1000);
    assert.equal(engine.dispatch(user(), {zone: 'center:near', settled: true}).status, 'executed');
    assert.equal(ran.length, 2);
    engine.setSetting('gestures', false);
    advance(5000);
    assert.equal(engine.dispatch(user(), {zone: 'center:near', settled: true}).status, 'disabled');
});

test('with automatic selection off, a command waits for a confirming tap', () => {
    const {engine, ran, advance} = engineWith();
    engine.setSetting('autoRun', false);
    const r = engine.dispatch(user(), {zone: 'center:middle', settled: true});
    assert.equal(r.status, 'needs-confirmation');
    assert.equal(ran.length, 0);
    assert.equal(engine.confirm(r.token, user('tap')).status, 'executed');
    assert.equal(ran.length, 1);
    advance(3000);
    const r2 = engine.dispatch(user(), {zone: 'center:middle', settled: true});
    advance(5000);
    assert.equal(engine.confirm(r2.token, user('tap')).reason, 'expired');
    assert.equal(ran.length, 1);
});

test('sensitive functions need explicit owner authorization', () => {
    const {engine, ran, advance} = engineWith();
    engine.registerFunction('connected-device-controls', {run: () => ran.push('device')});
    assert.equal(engine.dispatch(user(), {zone: 'middle-right:far', settled: true}).status, 'needs-authorization');
    assert.equal(engine.authorize('connected-device-controls'), false, 'not without the owner');
    assert.equal(engine.authorize('connected-device-controls', {confirmedByUser: true}), true);
    advance(2000);
    assert.equal(engine.dispatch(user(), {zone: 'middle-right:far', settled: true}).status, 'executed');
});

test('owner can assign, replace, remove and reset commands; they persist', () => {
    const storage = memory();
    const a = engineWith({storage}).engine;
    a.assign('upper-left:near', 'spin-ccw', 'teaching-learning');
    a.assign('center:near', 'spin-cw', 'general-assistant');   // replace
    a.remove('lower-center:far', 'spin-cw');
    a.setSetting('haptics', false);
    a.setAnchor({nx: 0.2, ny: 0.8, depth: 'far'});
    const b = engineWith({storage}).engine;                       // "restart"
    assert.equal(b.lookup('upper-left:near', 'spin-ccw'), 'teaching-learning');
    assert.equal(b.lookup('center:near', 'spin-cw'), 'general-assistant');
    assert.equal(b.lookup('lower-center:far', 'spin-cw'), null);
    assert.equal(b.settings.haptics, false);
    assert.deepEqual(plain(b.anchor), {nx: 0.2, ny: 0.8, depth: 'far'});
    b.resetToDefaults();
    const c = engineWith({storage}).engine;
    assert.equal(c.lookup('center:near', 'spin-cw'), 'ai-conversation');
    assert.equal(c.lookup('upper-left:near', 'spin-ccw'), null);
    assert.equal(c.settings.haptics, true);
    assert.throws(() => c.assign('nowhere:near', 'spin-cw', 'search'));
    assert.throws(() => c.assign('center:near', 'spin-cw', 'no-such-function'));
});

test('corrupted storage falls back to defaults instead of crashing', () => {
    const storage = memory();
    storage.setItem(SGE.STORAGE_KEY, '{not json');
    assert.equal(engineWith({storage}).engine.lookup('center:near', 'spin-cw'), 'ai-conversation');
    storage.setItem(SGE.STORAGE_KEY, JSON.stringify({schema: 1, mappings: {'bad|key': {fn: 'x'}, 'center:near|spin-ccw': {fn: 'search'}}, settings: {haptics: 'yes'}}));
    const e = engineWith({storage}).engine;
    assert.equal(e.lookup('center:near', 'spin-ccw'), 'search');
    assert.equal(e.settings.haptics, true, 'wrong types are ignored');
});

test('AI proposals wait for owner approval', () => {
    const {engine} = engineWith();
    const p = engine.proposeMapping({zone: 'upper-right:near', gesture: 'double-tap', fn: 'experience-recall', reason: 'You often recall after walks'});
    assert.equal(engine.lookup('upper-right:near', 'double-tap'), null, 'not active yet');
    assert.equal(engine.approveProposal(p.id).reason, 'owner-approval-required');
    assert.equal(engine.approveProposal(p.id, {confirmedByUser: true}).ok, true);
    assert.equal(engine.lookup('upper-right:near', 'double-tap'), 'experience-recall');
    assert.equal(engine.listMappings().find(m => m.zone === 'upper-right:near').origin, 'ai-approved');
    const s = engine.proposeMapping({zone: 'upper-right:far', gesture: 'spin-cw', fn: 'connected-device-controls'});
    assert.equal(engine.approveProposal(s.id, {confirmedByUser: true}).reason, 'needs-authorization');
    engine.rejectProposal(s.id);
    assert.equal(engine.listProposals().length, 0);
    assert.throws(() => engine.proposeMapping({zone: 'center:near', gesture: 'spin-cw', fn: 'rm -rf'}));
});

test('state tracking records position, depth, rotation and the last gesture', () => {
    const {engine} = engineWith();
    engine.updateState({x: 12, y: 34, z: -4, yaw: 0.5, pitch: 0.1, roll: 2, angular: {yaw: 1, pitch: 0, roll: 3}, lastGesture: {type: 'spin', direction: 'cw', duration: 800, velocity: 400}});
    const s = engine.getState().state;
    assert.equal(s.z, -4);
    assert.equal(s.angular.roll, 3);
    assert.equal(s.lastGesture.direction, 'cw');
});

test('pausing before letting go of a drag places the orb instead of throwing it', () => {
    const r = SGE.createRecognizer();
    feed(r, [{type: 'down', id: 1, x: 100, y: 100, t: 0}]);
    r.tick(600);
    const out = feed(r, [{type: 'move', id: 1, x: 200, y: 100, t: 650}, {type: 'move', id: 1, x: 400, y: 100, t: 700},
        {type: 'up', id: 1, x: 400, y: 100, t: 950}]);
    assert.equal(out.at(-1).type, 'drag-end');
    assert.equal(out.at(-1).vx, 0, 'finger was still for 250 ms');
});

test('every dispatch outcome is reported once on the command event', () => {
    const {engine, advance} = engineWith();
    const seen = [];
    engine.on('command', r => seen.push(r.status));
    engine.dispatch(user(), {zone: 'center:near', settled: true});
    advance(2000);
    engine.dispatch(user(), {zone: 'center:far', settled: true});
    engine.dispatch(user('spin', {direction: 'ccw'}), {zone: 'center:near', settled: true});
    engine.dispatch({id: 5, type: 'spin', direction: 'cw', source: 'animation'}, {zone: 'center:near', settled: true});
    assert.deepEqual(plain(seen), ['executed', 'unavailable', 'unassigned', 'blocked']);
});
