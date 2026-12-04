// Orb version B — Spatial Gesture Engine unit tests (simulated, Node only; no browser or device).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// src/ is an ES-module folder; the app loads this file with a plain <script>, so do the same here.
function loadEngine() {
    const scope = {};
    new Function('window', fs.readFileSync(path.join(__dirname, '../src/orb-b/spatial-gesture-engine.js'), 'utf8'))(scope);
    return scope.WordSpatial;
}
const S = loadEngine();

function memoryStorage() {
    const data = new Map();
    return {
        getItem: k => (data.has(k) ? data.get(k) : null),
        setItem: (k, v) => data.set(k, String(v)),
        removeItem: k => data.delete(k),
        data
    };
}
const phone = {width: 412, height: 892, unit: 330}; // Galaxy A17-like portrait viewport, CSS px
const landscape = {width: 892, height: 412, unit: 181};

function functionsWithLog(log, overrides = {}) {
    return S.DEFAULT_FUNCTIONS.map(f => ({
        ...f,
        available: () => !['search', 'experience-recall', 'connected-devices'].includes(f.id),
        run: ctx => log.push([f.id, ctx.region, ctx.depth, ctx.gesture]),
        ...(overrides[f.id] || {})
    }));
}
function makeEngine(extra = {}) {
    let t = 100000;
    const log = [];
    const storage = extra.storage || memoryStorage();
    const engine = S.createEngine({storage, functions: functionsWithLog(log, extra.overrides), now: () => t});
    return {engine, log, storage, advance: ms => { t += ms; }, at: () => t};
}

test('camera projection round-trips and matches the shader', () => {
    for (const z of [-6, -3.4, 0, 1.45, 2.2]) {
        for (const [sx, sy] of [[0, 0], [206, 446], [412, 892], [-100, 1000]]) {
            const w = S.unproject(phone, sx, sy, z);
            const s = S.project(phone, w.x, w.y, z);
            assert.ok(Math.abs(s.x - sx) < 1e-6 && Math.abs(s.y - sy) < 1e-6);
        }
    }
    // At rest (z = 0) the orb's radius is 0.32 of the home box, exactly as in the old square canvas.
    assert.ok(Math.abs(S.project(phone, 0, 0, 0).r - 0.32 * phone.unit) < 1e-9);
    // Closer is bigger, farther is smaller.
    assert.ok(S.project(phone, 0, 0, 1.45).r > S.project(phone, 0, 0, 0).r);
    assert.ok(S.project(phone, 0, 0, -3.4).r < S.project(phone, 0, 0, 0).r);
    // Near the orb can grow beyond its old square container.
    assert.ok(S.project(phone, 0, 0, 2.2).r * 2 > phone.unit);
});

test('nine regions cover the screen, including corners and edges', () => {
    const ids = S.regionIds(3, 3);
    assert.equal(ids.length, 9);
    const r = new S.RegionTracker();
    const cases = [
        [0.01, 0.01, 'upper-left'], [0.5, 0.02, 'upper-center'], [0.99, 0.01, 'upper-right'],
        [0.02, 0.5, 'middle-left'], [0.5, 0.5, 'center'], [0.98, 0.5, 'middle-right'],
        [0.01, 0.99, 'lower-left'], [0.5, 0.99, 'lower-center'], [0.99, 0.99, 'lower-right']
    ];
    for (const [x, y, id] of cases) { r.reset(); assert.equal(r.update(x, y), id, `${x},${y}`); }
});

test('region hysteresis ignores jitter at a boundary but follows a real move', () => {
    const r = new S.RegionTracker({margin: 0.035});
    assert.equal(r.update(0.32, 0.5), 'middle-left');
    assert.equal(r.update(0.345, 0.5), 'middle-left');   // just past 1/3: still left
    assert.equal(r.update(0.30, 0.5), 'middle-left');
    assert.equal(r.update(0.38, 0.5), 'center');          // clearly past the margin
    assert.equal(r.update(0.32, 0.5), 'center');          // back a little: stays center
});

test('three depth levels with hysteresis and snapping', () => {
    const d = new S.DepthTracker();
    assert.equal(d.update(0), 'middle');
    assert.equal(d.update(0.8), 'middle');   // boundary is 0.725, margin 0.3
    assert.equal(d.update(1.1), 'near');
    assert.equal(d.update(0.6), 'near');
    assert.equal(d.update(0.3), 'middle');
    assert.equal(d.update(-1.6), 'middle');
    assert.equal(d.update(-2.1), 'far');
    assert.equal(d.nearest(-2.5).id, 'far');
    assert.equal(d.nearest(1.0).id, 'near');
});

test('54 spatial commands: 9 regions x 3 depths x clockwise/counterclockwise, all independently assignable', () => {
    const {engine} = makeEngine();
    const seen = new Set();
    for (const region of S.regionIds(3, 3)) for (const depth of ['near', 'middle', 'far']) for (const g of ['spin-cw', 'spin-ccw']) {
        seen.add(engine.mappings.assign(region, depth, g, 'assistant'));
    }
    assert.equal(seen.size, 54);
    engine.mappings.assign('center', 'near', 'spin-ccw', 'teaching');
    assert.equal(engine.mappings.get('center', 'near', 'spin-cw'), 'assistant');
    assert.equal(engine.mappings.get('center', 'near', 'spin-ccw'), 'teaching');
    assert.throws(() => engine.mappings.assign('nowhere', 'near', 'spin-cw', 'assistant'));
    assert.throws(() => engine.mappings.assign('center', 'near', 'spin-cw', 'not-a-function'));
});

test('default assignments follow the assignment table', () => {
    const m = S.defaultMappings();
    const get = (r, d) => m[S.key(r, d, 'spin-cw')];
    assert.equal(get('center', 'near'), 'conversation');
    assert.equal(get('center', 'middle'), 'assistant');
    assert.equal(get('center', 'far'), 'memory-search');
    assert.equal(get('middle-left', 'near'), 'search');
    assert.equal(get('middle-left', 'far'), 'experience-recall');
    assert.equal(get('middle-right', 'near'), 'device');
    assert.equal(get('middle-right', 'far'), 'connected-devices');
    for (const d of ['near', 'middle', 'far']) {
        assert.equal(get('upper-center', d), 'navigation');
        assert.equal(get('lower-center', d), 'teaching');
    }
});

test('the same gesture runs different commands at different positions and depths', () => {
    const {engine, log, advance} = makeEngine();
    const runAt = (nx, ny, z) => { engine.setAnchor(nx, ny, z); advance(2000); return engine.gesture('spin-cw', {trusted: true}); };
    assert.equal(runAt(0.5, 0.5, 1.45).functionId, 'conversation');
    assert.equal(runAt(0.5, 0.5, 0).functionId, 'assistant');
    assert.equal(runAt(0.5, 0.5, -3.4).functionId, 'memory-search');
    assert.equal(runAt(0.85, 0.5, 1.45).functionId, 'device');
    assert.equal(runAt(0.5, 0.1, 0).functionId, 'navigation');
    assert.equal(runAt(0.5, 0.9, 0).functionId, 'teaching');
    assert.deepEqual(log.map(x => x[0]), ['conversation', 'assistant', 'memory-search', 'device', 'navigation', 'teaching']);
});

test('clockwise and counterclockwise spins are told apart', () => {
    const orb = {x: 200, y: 400, r: 105};
    const spin = (dir, degrees, radius = 70, steps = 40, ms = 900) => {
        const c = new S.GestureClassifier();
        const start = -Math.PI / 2;
        c.begin({x: orb.x + radius * Math.cos(start), y: orb.y + radius * Math.sin(start)}, 0, orb);
        for (let i = 1; i <= steps; i++) {
            const a = start + dir * (degrees * Math.PI / 180) * i / steps;
            c.move({x: orb.x + radius * Math.cos(a), y: orb.y + radius * Math.sin(a)}, ms * i / steps);
        }
        return c.end();
    };
    assert.equal(spin(+1, 360).gesture, 'spin-cw');     // screen y points down: +angle is clockwise
    assert.equal(spin(-1, 360).gesture, 'spin-ccw');
    assert.equal(spin(+1, 340).gesture, 'spin-cw');
    const partial = spin(+1, 180);
    assert.equal(partial.mode, 'spin');                 // the orb turns with the finger...
    assert.equal(partial.gesture, undefined);           // ...but half a turn is not a command
});

test('slow straight movement is a drag, a quick stroke is left as a swipe', () => {
    const orb = {x: 200, y: 400, r: 105};
    const c = new S.GestureClassifier();
    c.begin({x: 200, y: 400}, 0, orb);
    let mode;
    for (let i = 1; i <= 30; i++) mode = c.move({x: 200 + i * 4, y: 400 + i * 1}, i * 16 + 200);
    assert.equal(mode, 'drag');
    assert.equal(c.end().gesture, undefined);

    const s = new S.GestureClassifier();
    s.begin({x: 200, y: 400}, 0, orb);
    for (let i = 1; i <= 6; i++) mode = s.move({x: 200, y: 400 - i * 15}, i * 20);
    assert.notEqual(mode, 'drag');                       // The Mouth's own swipe handling takes it
    assert.notEqual(mode, 'spin');
    assert.equal(s.end().gesture, undefined);
});

test('automatic movement never runs a command', () => {
    const {engine, log, advance} = makeEngine();
    // Excursions animate the orb all over the screen and beyond, but the command position stays the anchor.
    engine.setAnchor(0.5, 0.5, 0);
    const before = engine.position();
    for (const name of S.EXCURSIONS) {
        engine.motion.startExcursion(name);
        for (let i = 0; i < 400; i++) engine.motion.step(phone, 1 / 60);
    }
    assert.deepEqual(engine.position(), before);
    advance(5000);
    // A gesture that did not come from the user's touch is refused.
    const r = engine.gesture('spin-cw', {trusted: false});
    assert.equal(r.status, 'blocked');
    assert.equal(r.reason, 'not-user');
    assert.equal(engine.gesture('spin-cw', {}).status, 'blocked');
    assert.equal(log.length, 0);
});

test('debounce, repeat protection and burst lockout', () => {
    const {engine, log, advance} = makeEngine();
    engine.setAnchor(0.5, 0.5, 0);
    advance(5000);
    assert.equal(engine.gesture('spin-cw', {trusted: true}).status, 'ran');
    advance(300);
    assert.equal(engine.gesture('spin-ccw', {trusted: true}).reason, 'cooldown');
    advance(600);
    assert.equal(engine.gesture('spin-cw', {trusted: true}).reason, 'repeat');
    engine.mappings.assign('center', 'middle', 'spin-ccw', 'teaching');
    assert.equal(engine.gesture('spin-ccw', {trusted: true}).status, 'ran');
    advance(1600);
    assert.equal(engine.gesture('spin-cw', {trusted: true}).status, 'ran');
    advance(1600);
    const burst = engine.gesture('spin-ccw', {trusted: true});
    assert.equal(burst.reason, 'burst');                  // 4th command within 6 s: locked
    advance(1000);
    assert.equal(engine.gesture('spin-ccw', {trusted: true}).reason, 'locked');
    advance(4000);
    assert.equal(engine.gesture('spin-ccw', {trusted: true}).status, 'ran');
    assert.equal(log.length, 4);
});

test('unsupported functions are reported unavailable, never simulated', () => {
    const {engine, log, advance} = makeEngine();
    engine.setAnchor(0.1, 0.5, 1.45);                     // middle-left, near: Search (not built)
    advance(5000);
    const r = engine.gesture('spin-cw', {trusted: true});
    assert.equal(r.status, 'unavailable');
    assert.equal(r.functionId, 'search');
    assert.equal(log.length, 0);
    assert.equal(engine.functions().find(f => f.id === 'search').available, false);
});

test('sensitive functions need the owner\'s authorization first', () => {
    const {engine, log, advance} = makeEngine({overrides: {'connected-devices': {available: () => true}}});
    engine.setAnchor(0.9, 0.5, -3.4);                     // middle-right, far
    advance(5000);
    assert.equal(engine.gesture('spin-cw', {trusted: true}).status, 'needs-authorization');
    assert.equal(log.length, 0);
    engine.mappings.authorize('connected-devices');
    advance(5000);
    assert.equal(engine.gesture('spin-cw', {trusted: true}).status, 'ran');
    assert.equal(log[0][0], 'connected-devices');
});

test('mappings, settings, authorizations and the orb position persist across restarts', () => {
    const storage = memoryStorage();
    const a = makeEngine({storage}).engine;
    a.mappings.assign('upper-left', 'far', 'spin-ccw', 'navigation');
    a.mappings.remove('center', 'near', 'spin-cw');
    a.settings.set('lively', false);
    a.mappings.authorize('connected-devices');
    a.setAnchor(0.2, 0.8, 1.45);

    const b = makeEngine({storage}).engine;                // "restart"
    assert.equal(b.mappings.get('upper-left', 'far', 'spin-ccw'), 'navigation');
    assert.equal(b.mappings.get('center', 'near', 'spin-cw'), null);
    assert.equal(b.settings.get('lively'), false);
    assert.equal(b.mappings.isAuthorized('connected-devices'), true);
    assert.deepEqual([b.position().region, b.position().depth], ['lower-left', 'near']);

    b.resetAll();
    const c = makeEngine({storage}).engine;
    assert.equal(c.mappings.get('center', 'near', 'spin-cw'), 'conversation');
    assert.equal(c.mappings.get('upper-left', 'far', 'spin-ccw'), null);
    assert.equal(c.settings.get('lively'), true);
    assert.equal(c.mappings.isAuthorized('connected-devices'), false);
    assert.equal(c.position().region, 'center');
});

test('corrupted storage falls back to defaults', () => {
    const storage = memoryStorage();
    storage.setItem(S.STORE_KEYS.mappings, '{not json');
    storage.setItem(S.STORE_KEYS.settings, JSON.stringify({lively: 'yes', gestures: false}));
    storage.setItem(S.STORE_KEYS.anchor, JSON.stringify({nx: 'x'}));
    const {engine} = makeEngine({storage});
    assert.equal(engine.mappings.get('center', 'near', 'spin-cw'), 'conversation');
    assert.equal(engine.settings.get('lively'), true);     // wrong type ignored
    assert.equal(engine.settings.get('gestures'), false);  // valid value kept
    assert.equal(engine.position().region, 'center');
});

test('learning-engine proposals wait for the owner and can be rejected', () => {
    const {engine} = makeEngine();
    const p = engine.propose({region: 'upper-right', depth: 'near', gesture: 'spin-cw', functionId: 'teaching', reason: 'Used often here'});
    assert.equal(engine.mappings.get('upper-right', 'near', 'spin-cw'), null);
    assert.equal(engine.pending().length, 1);
    assert.throws(() => engine.mappings.approve(p.id));     // no silent approval
    engine.approve(p.id);
    assert.equal(engine.mappings.get('upper-right', 'near', 'spin-cw'), 'teaching');
    const q = engine.propose({region: 'center', depth: 'far', gesture: 'spin-ccw', functionId: 'connected-devices'});
    assert.equal(q.sensitive, true);
    engine.reject(q.id);
    assert.equal(engine.mappings.get('center', 'far', 'spin-ccw'), null);
    assert.throws(() => engine.propose({region: 'moon', depth: 'near', gesture: 'spin-cw', functionId: 'teaching'}));
});

test('gestures and automatic selection can be switched off', () => {
    const {engine, log, advance} = makeEngine();
    advance(5000);
    engine.settings.set('autoSelect', false);
    assert.equal(engine.gesture('spin-cw', {trusted: true}).status, 'off');
    engine.settings.set('autoSelect', true);
    engine.settings.set('gestures', false);
    assert.equal(engine.gesture('spin-cw', {trusted: true}).status, 'off');
    assert.equal(log.length, 0);
});

test('a thrown orb glides, bounces, can leave one edge and re-enter from the other, then settles on screen', () => {
    const m = new S.MotionModel();
    m.snapTo(phone);
    m.release(phone, 0.4, 0);                               // gentle throw right: bounces
    for (let i = 0; i < 600 && m.mode !== 'rest'; i++) m.step(phone, 1 / 60);
    assert.ok(m.bounces >= 1);
    assert.equal(m.wraps, 0);

    const f = new S.MotionModel();
    f.snapTo(phone);
    f.release(phone, 6, -1.5);                              // hard flick: leaves the screen, comes back
    let sawOffscreen = false;
    for (let i = 0; i < 900 && f.mode !== 'rest'; i++) {
        f.step(phone, 1 / 60);
        const s = S.project(phone, f.pos.x, f.pos.y, f.pos.z);
        if (s.x - s.r > phone.width || s.x + s.r < 0 || s.y + s.r < 0 || s.y - s.r > phone.height) sawOffscreen = true;
    }
    assert.ok(f.wraps >= 1, 'wrapped around');
    assert.ok(sawOffscreen, 'was completely off screen at some point');
    assert.equal(f.mode, 'rest');
    assert.ok(f.anchor.nx >= 0.06 && f.anchor.nx <= 0.94 && f.anchor.ny >= 0.06 && f.anchor.ny <= 0.94);
});

test('the orb can be placed in every corner and moved diagonally', () => {
    const m = new S.MotionModel();
    for (const [x, y] of [[0, 0], [412, 0], [0, 892], [412, 892], [100, 200], [300, 700]]) {
        m.dragTo(phone, x, y);
        const s = S.project(phone, m.pos.x, m.pos.y, m.pos.z);
        assert.ok(Math.abs(s.x - x) < 1e-6 && Math.abs(s.y - y) < 1e-6);
    }
});

test('excursions travel beyond every screen edge and through depth, then return home', () => {
    const m = new S.MotionModel();
    m.snapTo(phone);
    const home = S.project(phone, m.pos.x, m.pos.y, m.pos.z);
    const beyond = {left: false, right: false, top: false};
    let minZ = 0, maxZ = 0;
    for (const name of S.EXCURSIONS) {
        assert.ok(m.startExcursion(name), name);
        for (let i = 0; i < 300 && m.excursion; i++) {
            const p = m.step(phone, 1 / 60);
            const s = S.project(phone, p.x, p.y, p.z);
            if (s.x - s.r * 0.5 < 0) beyond.left = true;
            if (s.x + s.r * 0.5 > phone.width) beyond.right = true;
            if (s.y - s.r * 0.5 < 0) beyond.top = true;
            minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
        }
        assert.equal(m.excursion, null);
    }
    assert.deepEqual(beyond, {left: true, right: true, top: true});
    assert.ok(minZ < -5 && maxZ > 1.2, `depth range ${minZ}..${maxZ}`);
    const end = m.step(phone, 1 / 60);
    const s = S.project(phone, end.x, end.y, end.z);
    assert.ok(Math.abs(s.x - home.x) < 1 && Math.abs(s.y - home.y) < 1);
});

test('orientation change keeps the same normalized position and region', () => {
    const {engine} = makeEngine();
    engine.setAnchor(0.15, 0.85, 0);
    const p = engine.motion.anchorWorld(phone), l = engine.motion.anchorWorld(landscape);
    const sp = S.project(phone, p.x, p.y, p.z), sl = S.project(landscape, l.x, l.y, l.z);
    assert.ok(Math.abs(sp.x / phone.width - 0.15) < 1e-9 && Math.abs(sl.x / landscape.width - 0.15) < 1e-9);
    assert.ok(Math.abs(sl.y / landscape.height - 0.85) < 1e-9);
    assert.equal(engine.position().region, 'lower-left');
});

test('a dragged-off anchor is kept on screen so the orb can always be reached', () => {
    const {engine} = makeEngine();
    engine.setAnchor(-0.5, 1.7, 0);
    const a = engine.motion.anchor;
    assert.ok(a.nx > 0 && a.nx < 1 && a.ny > 0 && a.ny < 1);
    assert.equal(engine.position().region, 'lower-left');
});

test('a drag that starts on the orb\'s exact center is never mistaken for a turn', () => {
    const orb = {x: 200, y: 400, r: 105};
    for (const [dx, dy] of [[-1, -2], [1, 2], [-1, 2], [1, -2], [0.001, 0], [-0.001, 0.0001]]) {
        const c = new S.GestureClassifier();
        c.begin({x: 200 + dx * 1e-3, y: 400 + dy * 1e-3}, 0, orb);
        let mode;
        const n = Math.hypot(dx, dy), ux = dx / n, uy = dy / n;   // 8 px per 16 ms in that direction
        for (let i = 1; i <= 40; i++) mode = c.move({x: 200 + ux * i * 8, y: 400 + uy * i * 8}, 300 + i * 16);
        assert.equal(mode, 'drag', `${dx},${dy}`);
        assert.ok(Math.abs(c.sweepDeg()) < 5);
    }
});

test('a straight fast stroke through the center is never a spin', () => {
    const orb = {x: 200, y: 400, r: 105};
    const c = new S.GestureClassifier();
    c.begin({x: 120, y: 402}, 0, orb);
    let mode;
    for (let i = 1; i <= 10; i++) mode = c.move({x: 120 + i * 16, y: 402}, i * 18);
    assert.notEqual(mode, 'spin');
    assert.equal(c.end().gesture, undefined);
});

test('a stroke that starts moving at once is a swipe, never a drag, even when slow (original swipes keep working)', () => {
    const orb = {x: 200, y: 400, r: 105};
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) {
        const c = new S.GestureClassifier();
        c.begin({x: 200, y: 400}, 0, orb);
        let mode;
        for (let i = 1; i <= 12; i++) mode = c.move({x: 200 + dx * 160 * i / 12, y: 400 + dy * 160 * i / 12}, i * 40); // 480 ms
        assert.notEqual(mode, 'drag', `${dx},${dy}`);
        assert.equal(c.end().gesture, undefined);
    }
});

test('resting briefly before moving picks the orb up', () => {
    const orb = {x: 200, y: 400, r: 105};
    const c = new S.GestureClassifier();
    c.begin({x: 200, y: 400}, 0, orb);
    c.move({x: 203, y: 401}, 120);                    // jitter inside the slop circle
    let mode;
    for (let i = 1; i <= 10; i++) mode = c.move({x: 200 + i * 20, y: 400}, 240 + i * 16);
    assert.equal(mode, 'drag');
});

test('a picked-up orb dragged sideways from an off-center grip is a drag, not a spin', () => {
    const orb = {x: 200, y: 400, r: 105};
    for (const [gx, gy, dx, dy] of [[240, 440, 1, 0], [160, 360, 1, 0], [240, 360, 0, 1], [160, 440, -1, 0]]) {
        const c = new S.GestureClassifier();
        c.begin({x: gx, y: gy}, 0, orb);
        let mode;
        for (let i = 1; i <= 30; i++) mode = c.move({x: gx + dx * i * 8, y: gy + dy * i * 8}, 300 + i * 16);
        assert.equal(mode, 'drag', `${gx},${gy} → ${dx},${dy}`);
        assert.equal(c.end().gesture, undefined);
    }
});
