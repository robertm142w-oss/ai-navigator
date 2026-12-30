/*!
 * Spatial Gesture Engine (SGE) for The Word
 * Plain JavaScript, no dependencies, no DOM, works offline. Runs in the app, in a browser and in Node tests.
 *
 * Two parts:
 *   1. GestureRecognizer: turns pointer samples into gestures (tap, double tap, long press, drag,
 *      swipe/flick, one-finger circle spin, two-finger pinch/spread, twist and 3D rotate).
 *   2. SpatialEngine: knows where the orb is (9 screen regions x 3 depth levels by default), keeps the
 *      owner's command map on the device, and decides whether a gesture may run a function.
 *
 * Safety rules (see docs/spatial-engine/README.md):
 *   - Only gestures made by a real user (source 'user') can run a command. Animations never can.
 *   - The orb must be at rest at its anchor (not flying, roaming or being dragged).
 *   - Cooldowns stop repeats; each gesture can run at most one command.
 *   - Unavailable functions report "unavailable" and never pretend to run.
 *   - Sensitive functions need explicit owner authorization; AI proposals need owner approval.
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'the-word-spatial-v1';
  var SCHEMA = 1;
  var TAU = Math.PI * 2;

  // ------------------------------------------------------------------ regions and depth
  var REGION_NAMES_3x3 = [
    ['upper-left', 'upper-center', 'upper-right'],
    ['middle-left', 'center', 'middle-right'],
    ['lower-left', 'lower-center', 'lower-right']
  ];
  var REGION_LABELS = {
    'upper-left': 'Upper left', 'upper-center': 'Upper center', 'upper-right': 'Upper right',
    'middle-left': 'Left', 'center': 'Center', 'middle-right': 'Right',
    'lower-left': 'Lower left', 'lower-center': 'Lower center', 'lower-right': 'Lower right'
  };
  var DEFAULT_DEPTHS = [
    { id: 'near', label: 'Near', z: 1.5 },
    { id: 'middle', label: 'Middle', z: 0 },
    { id: 'far', label: 'Far', z: -4 }
  ];
  var DEFAULT_GESTURES = [
    { id: 'spin-cw', label: 'Clockwise spin' },
    { id: 'spin-ccw', label: 'Counterclockwise spin' },
    { id: 'double-tap', label: 'Double tap' }
  ];

  // The functions named in the assignment. Handlers are registered by the app; a function
  // without a handler (or marked unavailable) is listed but can never run.
  var CATALOG = [
    { id: 'ai-conversation', label: 'AI conversation' },
    { id: 'general-assistant', label: 'General assistant' },
    { id: 'knowledge-search', label: 'Knowledge and memory search' },
    { id: 'search', label: 'Search' },
    { id: 'experience-recall', label: 'Experience recall' },
    { id: 'device-functions', label: 'Device functions' },
    { id: 'connected-device-controls', label: 'Authorized connected-device controls', sensitive: true },
    { id: 'navigation-earth', label: 'Navigation and Earth view' },
    { id: 'teaching-learning', label: 'Teaching and learning' }
  ];

  // Starting assignments from the assignment brief (clockwise spin). All configurable.
  var DEFAULT_MAPPINGS = [
    ['center:near', 'spin-cw', 'ai-conversation'],
    ['center:middle', 'spin-cw', 'general-assistant'],
    ['center:far', 'spin-cw', 'knowledge-search'],
    ['middle-left:near', 'spin-cw', 'search'],
    ['middle-left:far', 'spin-cw', 'experience-recall'],
    ['middle-right:near', 'spin-cw', 'device-functions'],
    ['middle-right:far', 'spin-cw', 'connected-device-controls'],
    ['upper-center:near', 'spin-cw', 'navigation-earth'],
    ['upper-center:middle', 'spin-cw', 'navigation-earth'],
    ['upper-center:far', 'spin-cw', 'navigation-earth'],
    ['lower-center:near', 'spin-cw', 'teaching-learning'],
    ['lower-center:middle', 'spin-cw', 'teaching-learning'],
    ['lower-center:far', 'spin-cw', 'teaching-learning']
  ];

  var DEFAULT_SETTINGS = {
    gestures: true,      // spatial gestures (spin, pinch, move) on
    haptics: true,       // short vibration when a zone or command is recognized
    zoneLabels: true,    // small caption naming the zone
    autoRun: true,       // run a recognized command at once; off = ask for a confirming tap
    living: true,        // floating, hops, rotation drift
    roaming: true,       // occasional trips off-screen and back
    quality: 'auto'      // 'auto' | 'full' | 'saver'
  };

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function wrapAngle(a) { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; }
  function deg(r) { return r * 180 / Math.PI; }
  function titleCase(id) { var s = String(id).replace(/-/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); }

  // ------------------------------------------------------------------ gesture recognizer
  var RECOGNIZER_DEFAULTS = {
    tapSlop: 12,            // px a tap may wander
    tapMaxMs: 350,          // matches The Mouth's own tap
    doubleTapMs: 300,
    doubleTapSlop: 32,
    longPressMs: 500,
    swipeMin: 45,           // matches The Mouth's swipe threshold
    flickVelocity: 0.5,     // px/ms
    sampleSpacing: 6,       // px between path samples for turning
    spinMinTurnDeg: 300,    // a circle must turn at least this far
    spinMaxZigzag: 1.6,     // total |turn| / net turn: rejects wiggles
    spinMinRadius: 20,      // px
    spinMinMs: 150,
    spinMaxMs: 4000,
    pinchThreshold: 0.12,   // 12 % change in finger distance before a pinch counts
    twistThresholdDeg: 20,
    twistCommandDeg: 90,    // a two-finger twist this far is a spin command
    rotateThreshold: 24,    // px both fingers move together before 3D rotation counts
    velocityWindowMs: 100
  };

  function GestureRecognizer(options) {
    this.o = Object.assign({}, RECOGNIZER_DEFAULTS, options || {});
    this.reset();
    this.lastTap = null;
    this.seq = 0;
  }

  GestureRecognizer.prototype.reset = function () {
    this.pointers = new Map();
    this.one = null;
    this.two = null;
    this.state = 'idle';   // idle | one | two | done | cancelled
    this.trusted = true;
  };

  GestureRecognizer.prototype._g = function (type, t, extra) {
    var g = { id: ++this.seq, type: type, t: t, source: this.trusted ? 'user' : 'synthetic' };
    if (extra) for (var k in extra) g[k] = extra[k];
    return g;
  };

  // Velocity over the last windowMs. If the finger has been still since then (at time `now`), velocity is zero.
  function velocityOf(samples, windowMs, now) {
    if (samples.length < 2) return { vx: 0, vy: 0, speed: 0 };
    var last = samples[samples.length - 1], first = samples[0];
    if (now != null && now - last.t > windowMs * 0.8) return { vx: 0, vy: 0, speed: 0 };
    for (var i = samples.length - 1; i >= 0; i--) { if (last.t - samples[i].t <= windowMs) first = samples[i]; else break; }
    var dt = Math.max(1, last.t - first.t);
    var vx = (last.x - first.x) / dt, vy = (last.y - first.y) / dt;
    return { vx: vx, vy: vy, speed: Math.hypot(vx, vy) };
  }

  // ev: { type: 'down'|'move'|'up'|'cancel', id, x, y, t, trusted? }
  GestureRecognizer.prototype.handle = function (ev) {
    var out = [];
    if (ev.trusted === false) this.trusted = false;
    if (ev.type === 'down') this._down(ev, out);
    else if (ev.type === 'move') this._move(ev, out);
    else if (ev.type === 'up') this._up(ev, out, false);
    else if (ev.type === 'cancel') this._up(ev, out, true);
    return out;
  };

  // Long press is time based: call tick() every frame while a finger is down.
  GestureRecognizer.prototype.tick = function (t) {
    var f = this.one;
    if (this.state !== 'one' || !f || f.moved || f.longPress) return [];
    if (t - f.t0 < this.o.longPressMs) return [];
    f.longPress = true;
    return [this._g('long-press', t, { x: f.x, y: f.y, duration: t - f.t0, phase: 'armed' })];
  };

  GestureRecognizer.prototype._down = function (ev, out) {
    if (this.state === 'idle') { this.trusted = ev.trusted !== false; }
    this.pointers.set(ev.id, { x: ev.x, y: ev.y, x0: ev.x, y0: ev.y });
    if (this.state === 'idle') {
      this.state = 'one';
      this.one = { id: ev.id, x0: ev.x, y0: ev.y, x: ev.x, y: ev.y, t0: ev.t, moved: false, longPress: false,
        dragging: false, samples: [{ x: ev.x, y: ev.y, t: ev.t }], path: [{ x: ev.x, y: ev.y }],
        heading: null, turn: 0, absTurn: 0, length: 0 };
      return;
    }
    if (this.state === 'one' && this.pointers.size === 2) {
      var f = this.one;
      if (f.dragging) out.push(this._g('drag-end', ev.t, { x: f.x, y: f.y, vx: 0, vy: 0, cancelled: true }));
      this.one = null;
      this.state = 'two';
      var pts = Array.from(this.pointers.values());
      var d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      var a = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
      this.two = { t0: ev.t, d0: Math.max(1, d), d: d, a: a, twist: 0, m0: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
        mode: null, samples: [], pinchStartD: d };
      this.two.m = { x: this.two.m0.x, y: this.two.m0.y };
      out.push(this._g('two-start', ev.t, { x: this.two.m0.x, y: this.two.m0.y }));
      return;
    }
    if (this.pointers.size >= 3 && this.state !== 'cancelled') {
      out.push(this._g('cancel', ev.t, { reason: 'too-many-fingers' }));
      this.state = 'cancelled'; this.one = null; this.two = null;
    }
  };

  GestureRecognizer.prototype._move = function (ev, out) {
    var p = this.pointers.get(ev.id);
    if (!p) return;
    p.x = ev.x; p.y = ev.y;
    var o = this.o;
    if (this.state === 'one' && this.one && this.one.id === ev.id) {
      var f = this.one;
      f.x = ev.x; f.y = ev.y;
      f.samples.push({ x: ev.x, y: ev.y, t: ev.t });
      while (f.samples.length > 2 && ev.t - f.samples[0].t > o.velocityWindowMs * 2) f.samples.shift();
      if (!f.moved && Math.hypot(ev.x - f.x0, ev.y - f.y0) > o.tapSlop) {
        f.moved = true;
        if (f.longPress) {
          f.dragging = true;
          out.push(this._g('drag-start', ev.t, { x: ev.x, y: ev.y, x0: f.x0, y0: f.y0 }));
        }
      }
      if (f.dragging) {
        var v = velocityOf(f.samples, o.velocityWindowMs);
        out.push(this._g('drag-move', ev.t, { x: ev.x, y: ev.y, dx: ev.x - f.x0, dy: ev.y - f.y0, vx: v.vx, vy: v.vy }));
        return;
      }
      // Path turning for circle spins (screen y points down, so a positive turn is clockwise).
      var last = f.path[f.path.length - 1];
      var seg = Math.hypot(ev.x - last.x, ev.y - last.y);
      if (seg >= o.sampleSpacing) {
        var h = Math.atan2(ev.y - last.y, ev.x - last.x);
        if (f.heading !== null) { var dh = wrapAngle(h - f.heading); f.turn += dh; f.absTurn += Math.abs(dh); }
        f.heading = h; f.length += seg;
        f.path.push({ x: ev.x, y: ev.y });
      }
      return;
    }
    if (this.state === 'two' && this.two && this.pointers.size === 2) {
      var tw = this.two, pts = Array.from(this.pointers.values());
      var d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      var a = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
      var da = wrapAngle(a - tw.a);
      var m = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      var dmx = m.x - tw.m.x, dmy = m.y - tw.m.y, prevD = tw.d;
      tw.twist += da; tw.a = a; tw.d = d; tw.m = m;
      tw.samples.push({ x: m.x, y: m.y, t: ev.t, a: tw.twist });
      while (tw.samples.length > 2 && ev.t - tw.samples[0].t > o.velocityWindowMs * 2) tw.samples.shift();
      if (!tw.mode) {
        var ratio = d / tw.d0;
        var bothMoved = Array.from(this.pointers.values()).every(function (q) { return Math.hypot(q.x - q.x0, q.y - q.y0) > o.rotateThreshold * 0.6; });
        if (Math.abs(ratio - 1) > o.pinchThreshold) tw.mode = 'pinch';
        else if (Math.abs(deg(tw.twist)) > o.twistThresholdDeg) tw.mode = 'twist';
        else if (bothMoved && Math.hypot(m.x - tw.m0.x, m.y - tw.m0.y) > o.rotateThreshold) tw.mode = 'rotate';
        if (!tw.mode) return;
        tw.pinchStartD = d;
        out.push(this._g(tw.mode === 'pinch' ? 'pinch-start' : 'rotate-start', ev.t, { axis: tw.mode === 'twist' ? 'roll' : 'yaw-pitch', x: m.x, y: m.y }));
        return;
      }
      if (tw.mode === 'pinch') out.push(this._g('pinch-move', ev.t, { ratio: d / Math.max(1, prevD), total: d / tw.d0, x: m.x, y: m.y }));
      else if (tw.mode === 'twist') out.push(this._g('rotate', ev.t, { axis: 'roll', delta: da, total: tw.twist }));
      else out.push(this._g('rotate', ev.t, { axis: 'yaw-pitch', dx: dmx, dy: dmy }));
    }
  };

  GestureRecognizer.prototype._up = function (ev, out, cancelled) {
    var o = this.o;
    if (!this.pointers.has(ev.id)) return;
    this.pointers.delete(ev.id);
    if (this.state === 'one' && this.one && this.one.id === ev.id) {
      var f = this.one; this.one = null;
      var x = ev.x != null ? ev.x : f.x, y = ev.y != null ? ev.y : f.y;
      var duration = ev.t - f.t0, dx = x - f.x0, dy = y - f.y0, dist = Math.hypot(dx, dy);
      var v = velocityOf(f.samples, o.velocityWindowMs, ev.t);
      this.state = this.pointers.size ? 'done' : 'idle';
      if (cancelled) {
        out.push(this._g('cancel', ev.t, { reason: 'pointer-cancel' }));
        if (f.dragging) out.push(this._g('drag-end', ev.t, { x: x, y: y, vx: 0, vy: 0, cancelled: true }));
        return;
      }
      if (f.dragging) { out.push(this._g('drag-end', ev.t, { x: x, y: y, vx: v.vx, vy: v.vy, duration: duration })); return; }
      if (f.longPress && !f.moved) { out.push(this._g('hold', ev.t, { x: x, y: y, duration: duration })); return; }
      if (!f.moved && duration <= o.tapMaxMs) {
        out.push(this._g('tap', ev.t, { x: x, y: y, duration: duration }));
        var lt = this.lastTap;
        if (lt && ev.t - lt.t <= o.doubleTapMs && Math.hypot(x - lt.x, y - lt.y) <= o.doubleTapSlop && lt.source === this.trusted) {
          out.push(this._g('double-tap', ev.t, { x: x, y: y, duration: ev.t - lt.t0 }));
          this.lastTap = null;
        } else this.lastTap = { x: x, y: y, t: ev.t, t0: f.t0, source: this.trusted };
        return;
      }
      this.lastTap = null;
      var spin = this._spin(f, duration);
      if (spin) { out.push(this._g('spin', ev.t, spin)); return; }
      if (dist >= o.swipeMin) {
        var dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
        var speed = dist / Math.max(1, duration);
        out.push(this._g(v.speed >= o.flickVelocity ? 'flick' : 'swipe', ev.t,
          { direction: dir, distance: dist, duration: duration, velocity: Math.max(v.speed, speed), vx: v.vx, vy: v.vy }));
      }
      return;
    }
    if (this.state === 'two' && this.two) {
      var tw = this.two; this.two = null;
      this.state = this.pointers.size ? 'done' : 'idle';
      var dur = ev.t - tw.t0;
      if (cancelled) { out.push(this._g('cancel', ev.t, { reason: 'pointer-cancel' })); return; }
      if (!tw.mode) { if (dur < 450) out.push(this._g('two-finger-tap', ev.t, { duration: dur })); return; }
      if (tw.mode === 'pinch') {
        var total = tw.d / tw.d0;
        out.push(this._g(total < 1 ? 'pinch' : 'spread', ev.t, { total: total, duration: dur }));
        return;
      }
      var s0 = tw.samples[0], s1 = tw.samples[tw.samples.length - 1], sdt = s0 && s1 ? Math.max(1, s1.t - s0.t) : 1;
      if (tw.mode === 'twist') {
        var angVel = s0 && s1 ? (s1.a - s0.a) / sdt * 1000 : 0; // rad/s
        out.push(this._g('rotate-end', ev.t, { axis: 'roll', total: tw.twist, angularVelocity: angVel }));
        if (Math.abs(deg(tw.twist)) >= o.twistCommandDeg) {
          out.push(this._g('spin', ev.t, { direction: tw.twist > 0 ? 'cw' : 'ccw', angle: Math.abs(deg(tw.twist)),
            duration: dur, angularVelocity: Math.abs(deg(tw.twist)) / Math.max(1, dur) * 1000, fingers: 2 }));
        }
        return;
      }
      out.push(this._g('rotate-end', ev.t, { axis: 'yaw-pitch',
        vx: s0 && s1 ? (s1.x - s0.x) / sdt : 0, vy: s0 && s1 ? (s1.y - s0.y) / sdt : 0 }));
      return;
    }
    if (!this.pointers.size) this.state = 'idle';
  };

  GestureRecognizer.prototype._spin = function (f, duration) {
    var o = this.o, net = Math.abs(deg(f.turn));
    if (net < o.spinMinTurnDeg) return null;
    if (f.absTurn / Math.max(1e-6, Math.abs(f.turn)) > o.spinMaxZigzag) return null;
    if (duration < o.spinMinMs || duration > o.spinMaxMs) return null;
    var cx = 0, cy = 0;
    f.path.forEach(function (p) { cx += p.x; cy += p.y; });
    cx /= f.path.length; cy /= f.path.length;
    var r = 0;
    f.path.forEach(function (p) { r += Math.hypot(p.x - cx, p.y - cy); });
    r /= f.path.length;
    if (r < o.spinMinRadius) return null;
    return { direction: f.turn > 0 ? 'cw' : 'ccw', angle: net, duration: duration, radius: r,
      angularVelocity: net / Math.max(1, duration) * 1000, fingers: 1, x: cx, y: cy };
  };

  // ------------------------------------------------------------------ spatial engine
  function memoryStorage() {
    var m = new Map();
    return { getItem: function (k) { return m.has(k) ? m.get(k) : null; }, setItem: function (k, v) { m.set(k, String(v)); },
      removeItem: function (k) { m.delete(k); } };
  }

  function SpatialEngine(options) {
    options = options || {};
    this.storage = options.storage || memoryStorage();
    this.now = options.now || function () { return Date.now(); };
    this.cols = options.cols || 3;
    this.rows = options.rows || 3;
    this.hysteresis = options.hysteresis != null ? options.hysteresis : 0.06;
    this.depthHysteresis = options.depthHysteresis != null ? options.depthHysteresis : 0.3;
    this.depths = (options.depths || DEFAULT_DEPTHS).slice().sort(function (a, b) { return b.z - a.z; });
    this.gestures = (options.gestures || DEFAULT_GESTURES).slice();
    this.defaultMappings = options.defaultMappings || DEFAULT_MAPPINGS;
    this.cooldownMs = options.cooldownMs || 700;
    this.repeatCooldownMs = options.repeatCooldownMs || 1500;
    this.confirmMs = options.confirmMs || 4000;
    this.functions = new Map();
    this._listeners = {};
    this._lastRun = 0;
    this._lastByKey = {};
    this._usedGestures = new Set();
    this._pending = null;
    this.zone = null;
    this.state = { x: 0, y: 0, z: 0, nx: 0.5, ny: 0.5, yaw: 0, pitch: 0, roll: 0,
      angular: { yaw: 0, pitch: 0, roll: 0 }, mode: 'rest', touch: null, lastGesture: null };
    var self = this;
    CATALOG.forEach(function (f) { self.registerFunction(f.id, { label: f.label, sensitive: !!f.sensitive }); });
    (options.functions || []).forEach(function (f) { self.registerFunction(f.id, f); });
    this._load();
  }

  // ---- events
  SpatialEngine.prototype.on = function (name, fn) { (this._listeners[name] = this._listeners[name] || []).push(fn); return this; };
  SpatialEngine.prototype.off = function (name, fn) {
    var l = this._listeners[name]; if (l) this._listeners[name] = fn ? l.filter(function (f) { return f !== fn; }) : []; return this;
  };
  SpatialEngine.prototype._emit = function (name, detail) {
    (this._listeners[name] || []).slice().forEach(function (f) { try { f(detail); } catch (e) { if (global.console) console.error(e); } });
  };

  // ---- regions
  SpatialEngine.prototype.regionId = function (col, row) {
    if (this.cols === 3 && this.rows === 3) return REGION_NAMES_3x3[row][col];
    return 'r' + row + 'c' + col;
  };
  SpatialEngine.prototype.regionIds = function () {
    var ids = [];
    for (var r = 0; r < this.rows; r++) for (var c = 0; c < this.cols; c++) ids.push(this.regionId(c, r));
    return ids;
  };
  SpatialEngine.prototype.regionLabel = function (id) {
    return REGION_LABELS[id] || titleCase(id);
  };
  // nx, ny: orb center as a fraction of the screen (0..1, may be outside while off-screen).
  // prev: previous region object for hysteresis.
  SpatialEngine.prototype.regionAt = function (nx, ny, prev) {
    var cols = this.cols, rows = this.rows, m = this.hysteresis;
    function pick(n, count, prevIndex) {
      var raw = clamp(Math.floor(clamp(n, 0, 0.999999) * count), 0, count - 1);
      if (prevIndex == null || raw === prevIndex) return raw;
      var lo = prevIndex / count - m, hi = (prevIndex + 1) / count + m;
      return n >= lo && n <= hi ? prevIndex : raw;
    }
    var col = pick(nx, cols, prev ? prev.col : null), row = pick(ny, rows, prev ? prev.row : null);
    var id = this.regionId(col, row);
    return { id: id, col: col, row: row, label: this.regionLabel(id) };
  };
  SpatialEngine.prototype.depthAt = function (z, prev) {
    var levels = this.depths, m = this.depthHysteresis;
    function boundsOf(i) {
      var hi = i === 0 ? Infinity : (levels[i - 1].z + levels[i].z) / 2;
      var lo = i === levels.length - 1 ? -Infinity : (levels[i].z + levels[i + 1].z) / 2;
      return { lo: lo, hi: hi };
    }
    if (prev) {
      var pi = levels.findIndex(function (l) { return l.id === prev.id; });
      if (pi >= 0) { var b = boundsOf(pi); if (z >= b.lo - m && z <= b.hi + m) return levels[pi]; }
    }
    for (var i = 0; i < levels.length; i++) { var bb = boundsOf(i); if (z > bb.lo && z <= bb.hi) return levels[i]; }
    return levels[levels.length - 1];
  };
  SpatialEngine.prototype.depthLevel = function (id) { return this.depths.find(function (l) { return l.id === id; }) || null; };
  SpatialEngine.prototype.zoneKey = function (regionId, depthId) { return regionId + ':' + depthId; };
  SpatialEngine.prototype.zoneKeys = function () {
    var self = this, keys = [];
    this.regionIds().forEach(function (r) { self.depths.forEach(function (d) { keys.push(self.zoneKey(r, d.id)); }); });
    return keys;
  };
  SpatialEngine.prototype.zoneLabel = function (key) {
    var parts = String(key).split(':'), d = this.depthLevel(parts[1]);
    return this.regionLabel(parts[0]) + ' · ' + (d ? d.label : parts[1]);
  };
  // Stateful zone tracking with hysteresis. Returns { zone, changed }.
  SpatialEngine.prototype.trackZone = function (nx, ny, z) {
    var prev = this.zone;
    var region = this.regionAt(nx, ny, prev && prev.region);
    var depth = this.depthAt(z, prev && prev.depth);
    var key = this.zoneKey(region.id, depth.id);
    var changed = !prev || prev.key !== key;
    if (changed) {
      this.zone = { key: key, region: region, depth: depth, label: region.label + ' · ' + depth.label };
      this._emit('zone', { zone: this.zone, previous: prev });
    }
    return { zone: this.zone, changed: changed };
  };
  // Pose/touch tracking (x, y, z, rotation, angular speed, mode). Information only: never runs anything.
  SpatialEngine.prototype.updateState = function (patch) {
    for (var k in patch) this.state[k] = patch[k];
    return this.state;
  };
  SpatialEngine.prototype.getState = function () {
    return JSON.parse(JSON.stringify({ state: this.state, zone: this.zone && this.zone.key, settings: this.settings }));
  };

  // ---- gestures and functions registry (extensible)
  SpatialEngine.prototype.registerGesture = function (id, info) {
    if (!this.gestures.some(function (g) { return g.id === id; })) this.gestures.push({ id: id, label: (info && info.label) || titleCase(id) });
  };
  SpatialEngine.prototype.gestureKeyOf = function (g) {
    if (!g) return null;
    if (g.type === 'spin') return g.direction === 'ccw' ? 'spin-ccw' : 'spin-cw';
    return g.type;
  };
  SpatialEngine.prototype.registerFunction = function (id, def) {
    var prev = this.functions.get(id) || {};
    this.functions.set(id, Object.assign({ id: id, label: titleCase(id), sensitive: false }, prev, def || {}, { id: id }));
    return this.functions.get(id);
  };
  SpatialEngine.prototype.isAvailable = function (id) {
    var f = this.functions.get(id);
    if (!f || typeof f.run !== 'function') return false;
    if (typeof f.available === 'function') { try { return !!f.available(); } catch (e) { return false; } }
    return f.available !== false;
  };
  SpatialEngine.prototype.listFunctions = function () {
    var self = this;
    return Array.from(this.functions.values()).map(function (f) {
      return { id: f.id, label: f.label, sensitive: !!f.sensitive, available: self.isAvailable(f.id),
        authorized: !f.sensitive || self.authorized.has(f.id) };
    });
  };

  // ---- mappings
  SpatialEngine.prototype._defaults = function () {
    var m = {};
    this.defaultMappings.forEach(function (row) { m[row[0] + '|' + row[1]] = { fn: row[2], origin: 'default' }; });
    return m;
  };
  SpatialEngine.prototype._validKey = function (zone, gesture) {
    return this.zoneKeys().indexOf(zone) >= 0 && this.gestures.some(function (g) { return g.id === gesture; });
  };
  SpatialEngine.prototype.lookup = function (zone, gesture) {
    var m = this.mappings[zone + '|' + gesture];
    return m ? m.fn : null;
  };
  SpatialEngine.prototype.assign = function (zone, gesture, fnId, origin) {
    if (!this._validKey(zone, gesture)) throw new Error('Unknown position or gesture: ' + zone + ' / ' + gesture);
    if (!this.functions.has(fnId)) throw new Error('Unknown function: ' + fnId);
    this.mappings[zone + '|' + gesture] = { fn: fnId, origin: origin || 'owner' };
    this._save(); this._emit('mappings', this.listMappings());
  };
  SpatialEngine.prototype.remove = function (zone, gesture) {
    delete this.mappings[zone + '|' + gesture];
    this._save(); this._emit('mappings', this.listMappings());
  };
  SpatialEngine.prototype.listMappings = function () {
    var self = this;
    return Object.keys(this.mappings).sort().map(function (k) {
      var parts = k.split('|'), m = self.mappings[k], f = self.functions.get(m.fn);
      return { zone: parts[0], gesture: parts[1], fn: m.fn, label: f ? f.label : m.fn, origin: m.origin,
        available: self.isAvailable(m.fn) };
    });
  };
  SpatialEngine.prototype.hasMapping = function (zone, gesture) { return !!this.lookup(zone, gesture); };

  // ---- AI learning engine interface: proposals never take effect until the owner approves.
  SpatialEngine.prototype.proposeMapping = function (p, meta) {
    if (!p || !this._validKey(p.zone, p.gesture)) throw new Error('Unknown position or gesture');
    if (!this.functions.has(p.fn)) throw new Error('Unknown function: ' + p.fn);
    var id = 'p' + this.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
    var item = { id: id, zone: p.zone, gesture: p.gesture, fn: p.fn, reason: String(p.reason || '').slice(0, 300),
      source: (meta && meta.source) || 'ai', createdAt: this.now(),
      sensitive: !!this.functions.get(p.fn).sensitive };
    this.proposals = this.proposals.filter(function (q) { return !(q.zone === item.zone && q.gesture === item.gesture); }).concat(item).slice(-20);
    this._save(); this._emit('proposals', this.proposals.slice());
    return item;
  };
  SpatialEngine.prototype.listProposals = function () { return this.proposals.slice(); };
  // approval must come from the owner's own action in the app (confirmedByUser)
  SpatialEngine.prototype.approveProposal = function (id, how) {
    if (!how || how.confirmedByUser !== true) return { ok: false, reason: 'owner-approval-required' };
    var p = this.proposals.find(function (q) { return q.id === id; });
    if (!p) return { ok: false, reason: 'not-found' };
    if (p.sensitive && !this.authorized.has(p.fn) && how.authorizeSensitive !== true) return { ok: false, reason: 'needs-authorization' };
    if (p.sensitive && how.authorizeSensitive === true) this.authorize(p.fn, how);
    this.proposals = this.proposals.filter(function (q) { return q.id !== id; });
    this.assign(p.zone, p.gesture, p.fn, 'ai-approved');
    this._emit('proposals', this.proposals.slice());
    return { ok: true };
  };
  SpatialEngine.prototype.rejectProposal = function (id) {
    this.proposals = this.proposals.filter(function (q) { return q.id !== id; });
    this._save(); this._emit('proposals', this.proposals.slice());
  };

  // ---- sensitive-function authorization
  SpatialEngine.prototype.authorize = function (fnId, how) {
    if (!how || how.confirmedByUser !== true) return false;
    this.authorized.add(fnId); this._save(); return true;
  };
  SpatialEngine.prototype.revoke = function (fnId) { this.authorized.delete(fnId); this._save(); };

  // ---- settings
  SpatialEngine.prototype.setSetting = function (key, value) {
    if (!(key in DEFAULT_SETTINGS)) throw new Error('Unknown setting: ' + key);
    this.settings[key] = typeof DEFAULT_SETTINGS[key] === 'boolean' ? !!value : String(value);
    this._save(); this._emit('settings', Object.assign({}, this.settings));
  };
  SpatialEngine.prototype.setAnchor = function (anchor) {
    this.anchor = { nx: clamp(+anchor.nx || 0.5, 0, 1), ny: clamp(+anchor.ny || 0.5, 0, 1), depth: anchor.depth || 'middle' };
    this._save();
  };
  SpatialEngine.prototype.resetToDefaults = function () {
    this.mappings = this._defaults();
    this.settings = Object.assign({}, DEFAULT_SETTINGS);
    this.authorized = new Set();
    this.proposals = [];
    this.anchor = { nx: 0.5, ny: 0.5, depth: 'middle' };
    this._pending = null;
    this._save();
    this._emit('mappings', this.listMappings());
    this._emit('settings', Object.assign({}, this.settings));
    this._emit('reset', {});
  };

  // ---- dispatch: the one place a gesture can become a command
  // ctx: { zone: key, settled: bool, confirmed?: bool }
  SpatialEngine.prototype.dispatch = function (gesture, ctx) {
    ctx = ctx || {};
    var gkey = this.gestureKeyOf(gesture);
    var zone = ctx.zone || (this.zone && this.zone.key);
    var base = { gesture: gkey, zone: zone }, self = this;
    // every outcome is reported once on 'command' (executed, unassigned, unavailable, blocked, ...)
    function res(status, extra) {
      var r = Object.assign({ status: status }, base); if (extra) for (var k in extra) r[k] = extra[k];
      self._emit('command', r); return r;
    }
    if (!this.settings.gestures) return res('disabled');
    if (!gesture || gesture.source !== 'user') return res('blocked', { reason: 'not-a-user-gesture' });
    if (this._usedGestures.has(gesture.id)) return res('blocked', { reason: 'already-used' });
    if (!ctx.settled) return res('blocked', { reason: 'orb-moving' });
    if (!zone) return res('blocked', { reason: 'no-zone' });
    var fnId = this.lookup(zone, gkey);
    if (!fnId) return res('unassigned');
    var f = this.functions.get(fnId);
    base.fn = fnId; base.label = f ? f.label : fnId;
    if (!this.isAvailable(fnId)) return res('unavailable');
    var now = this.now(), key = zone + '|' + gkey;
    if (now - this._lastRun < this.cooldownMs) return res('blocked', { reason: 'cooldown' });
    if (this._lastByKey[key] && now - this._lastByKey[key] < this.repeatCooldownMs) return res('blocked', { reason: 'repeat' });
    if (f.sensitive && !this.authorized.has(fnId)) return res('needs-authorization');
    this._usedGestures.add(gesture.id);
    if (this._usedGestures.size > 200) this._usedGestures = new Set(Array.from(this._usedGestures).slice(-100));
    if (!this.settings.autoRun && !ctx.confirmed) {
      this._pending = { token: 'c' + gesture.id + '-' + now, zone: zone, gesture: gkey, fn: fnId, expires: now + this.confirmMs };
      return res('needs-confirmation', { token: this._pending.token });
    }
    var done = this._run(f, zone, gkey, now);
    this._emit('command', done);
    return done;
  };
  // The owner confirms a pending command (autoRun off) with a fresh, real tap.
  SpatialEngine.prototype.confirm = function (token, gesture) {
    var p = this._pending, now = this.now();
    if (!p || p.token !== token) return { status: 'blocked', reason: 'nothing-to-confirm' };
    this._pending = null;
    if (now > p.expires) return { status: 'blocked', reason: 'expired' };
    if (!gesture || gesture.source !== 'user') return { status: 'blocked', reason: 'not-a-user-gesture' };
    var f = this.functions.get(p.fn);
    var out = this.isAvailable(p.fn) ? this._run(f, p.zone, p.gesture, now) : { status: 'unavailable', fn: p.fn, zone: p.zone, gesture: p.gesture };
    this._emit('command', out);
    return out;
  };
  SpatialEngine.prototype.pendingConfirmation = function () {
    return this._pending && this.now() <= this._pending.expires ? Object.assign({}, this._pending) : null;
  };
  SpatialEngine.prototype.cancelPending = function () { this._pending = null; };
  SpatialEngine.prototype._run = function (f, zone, gkey, now) {
    this._lastRun = now; this._lastByKey[zone + '|' + gkey] = now;
    var result = { status: 'executed', zone: zone, gesture: gkey, fn: f.id, label: f.label };
    var self = this;
    try {
      var r = f.run({ zone: zone, gesture: gkey });
      if (r && typeof r.then === 'function') r.then(null, function (e) { self._emit('error', { fn: f.id, error: e }); });
    } catch (e) {
      result = { status: 'failed', zone: zone, gesture: gkey, fn: f.id, label: f.label, error: String(e && e.message || e) };
    }
    return result;
  };

  // ---- persistence
  SpatialEngine.prototype._load = function () {
    var data = null;
    try { data = JSON.parse(this.storage.getItem(STORAGE_KEY) || 'null'); } catch (e) { data = null; }
    var ok = data && data.schema === SCHEMA;
    this.mappings = this._defaults();
    this.settings = Object.assign({}, DEFAULT_SETTINGS);
    this.authorized = new Set();
    this.proposals = [];
    this.anchor = { nx: 0.5, ny: 0.5, depth: 'middle' };
    if (!ok) return;
    var self = this;
    if (data.mappings && typeof data.mappings === 'object') {
      var m = {};
      Object.keys(data.mappings).forEach(function (k) {
        var parts = k.split('|'), v = data.mappings[k];
        if (parts.length === 2 && v && typeof v.fn === 'string' && self._validKey(parts[0], parts[1])) m[k] = { fn: v.fn, origin: String(v.origin || 'owner') };
      });
      this.mappings = m;
    }
    if (data.settings) Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
      if (typeof data.settings[k] === typeof DEFAULT_SETTINGS[k]) self.settings[k] = data.settings[k];
    });
    if (Array.isArray(data.authorized)) this.authorized = new Set(data.authorized.filter(function (x) { return typeof x === 'string'; }));
    if (Array.isArray(data.proposals)) this.proposals = data.proposals.filter(function (p) { return p && self._validKey(p.zone, p.gesture); }).slice(-20);
    if (data.anchor) this.anchor = { nx: clamp(+data.anchor.nx || 0.5, 0, 1), ny: clamp(+data.anchor.ny || 0.5, 0, 1),
      depth: this.depthLevel(data.anchor.depth) ? data.anchor.depth : 'middle' };
  };
  SpatialEngine.prototype._save = function () {
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify({ schema: SCHEMA, mappings: this.mappings, settings: this.settings,
        authorized: Array.from(this.authorized), proposals: this.proposals, anchor: this.anchor }));
      return true;
    } catch (e) { return false; }
  };

  var api = {
    STORAGE_KEY: STORAGE_KEY,
    DEFAULT_DEPTHS: DEFAULT_DEPTHS,
    DEFAULT_GESTURES: DEFAULT_GESTURES,
    DEFAULT_MAPPINGS: DEFAULT_MAPPINGS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    CATALOG: CATALOG,
    RECOGNIZER_DEFAULTS: RECOGNIZER_DEFAULTS,
    GestureRecognizer: GestureRecognizer,
    SpatialEngine: SpatialEngine,
    createEngine: function (o) { return new SpatialEngine(o); },
    createRecognizer: function (o) { return new GestureRecognizer(o); }
  };
  global.SpatialGestureEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
