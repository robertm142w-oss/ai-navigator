/*!
 * The Word — Spatial Gesture Engine (SGE)
 *
 * Pure logic, no DOM: regions, depth levels, gesture classification, command mapping,
 * safety gates, persistence and the full-screen motion model for The Mouth (the blue horned orb).
 * Works offline. Loaded in the app by <script>, and by Node for tests (module.exports).
 *
 * Coordinates
 *   screen: CSS pixels, origin top-left, y down.
 *   world:  The Mouth's shader space. Camera at z = 5 looking down -z, focal length 1.6.
 *           A world point (x, y, z) appears at  uv = (x, y) * 1.6 / (5 - z)  in "orb units",
 *           where one orb unit = the CSS width of the orb's home box (the old square container).
 *
 * Public API (window.WordSpatial in the app):
 *   createEngine(options)            -> engine (see bottom of file)
 *   project / unproject / halfExtent -> camera maths
 *   RegionTracker, DepthTracker, GestureClassifier, CommandGate, MappingStore, SettingsStore, MotionModel
 */
(function (global) {
  'use strict';

  // ------------------------------------------------------------------ camera
  var CAMERA_Z = 5, FOCAL = 1.6, ORB_RADIUS = 1;

  /** World point -> screen point (CSS px) and apparent radius. */
  function project(view, x, y, z, scale) {
    var k = FOCAL / Math.max(0.05, CAMERA_Z - z);
    return {
      x: view.width / 2 + x * k * view.unit,
      y: view.height / 2 - y * k * view.unit,
      r: ORB_RADIUS * (scale || 1) * k * view.unit
    };
  }
  /** Screen point (CSS px) at depth z -> world x, y. */
  function unproject(view, sx, sy, z) {
    var k = FOCAL / Math.max(0.05, CAMERA_Z - z);
    return { x: (sx - view.width / 2) / (k * view.unit), y: -(sy - view.height / 2) / (k * view.unit) };
  }
  /** Half the visible width/height in world units at depth z. */
  function halfExtent(view, z) {
    var k = FOCAL / Math.max(0.05, CAMERA_Z - z);
    return { x: view.width / 2 / (k * view.unit), y: view.height / 2 / (k * view.unit) };
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // ------------------------------------------------------------------ layout
  var ROW_NAMES = ['upper', 'middle', 'lower'];
  var COL_NAMES = ['left', 'center', 'right'];
  var REGION_LABELS = {
    'upper-left': 'Upper left', 'upper-center': 'Upper center', 'upper-right': 'Upper right',
    'middle-left': 'Middle left', 'center': 'Center', 'middle-right': 'Middle right',
    'lower-left': 'Lower left', 'lower-center': 'Lower center', 'lower-right': 'Lower right'
  };
  function regionId(row, col, rows, cols) {
    if (rows === 3 && cols === 3) {
      var id = ROW_NAMES[row] + '-' + COL_NAMES[col];
      return id === 'middle-center' ? 'center' : id;
    }
    return 'r' + row + 'c' + col; // future layouts: generic ids
  }
  function regionIds(rows, cols) {
    var out = [];
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) out.push(regionId(r, c, rows, cols));
    return out;
  }

  var DEFAULT_DEPTHS = [
    // ordered near -> far. `center` is where the orb settles after a pinch; boundaries between levels sit halfway.
    { id: 'near', label: 'Near', center: 1.45 },
    { id: 'middle', label: 'Middle', center: 0 },
    { id: 'far', label: 'Far', center: -3.4 }
  ];

  var GESTURES = [
    { id: 'spin-cw', label: 'Spin clockwise' },
    { id: 'spin-ccw', label: 'Spin counterclockwise' },
    { id: 'double-tap', label: 'Double tap' }
  ];

  /**
   * Tracks which of the rows x cols regions a normalized point (0..1, 0..1) is in.
   * Hysteresis: to leave the current region the point must cross a boundary by `margin`.
   */
  function RegionTracker(opts) {
    opts = opts || {};
    this.rows = opts.rows || 3; this.cols = opts.cols || 3;
    this.margin = opts.margin != null ? opts.margin : 0.035;
    this.row = -1; this.col = -1;
  }
  RegionTracker.prototype._axis = function (v, n, cur) {
    var raw = clamp(Math.floor(clamp(v, 0, 0.999999) * n), 0, n - 1);
    if (cur < 0 || raw === cur) return raw;
    var lo = cur / n - this.margin, hi = (cur + 1) / n + this.margin;
    return v >= lo && v <= hi ? cur : raw;
  };
  RegionTracker.prototype.update = function (nx, ny) {
    this.col = this._axis(nx, this.cols, this.col);
    this.row = this._axis(ny, this.rows, this.row);
    return this.id();
  };
  RegionTracker.prototype.id = function () { return this.row < 0 ? null : regionId(this.row, this.col, this.rows, this.cols); };
  RegionTracker.prototype.reset = function () { this.row = this.col = -1; };

  /** Depth level from world z with hysteresis. */
  function DepthTracker(opts) {
    opts = opts || {};
    this.levels = (opts.levels || DEFAULT_DEPTHS).slice();
    this.margin = opts.margin != null ? opts.margin : 0.3;
    this.index = -1;
  }
  DepthTracker.prototype._bound = function (i) { // boundary between level i and i+1
    return (this.levels[i].center + this.levels[i + 1].center) / 2;
  };
  DepthTracker.prototype._raw = function (z) {
    for (var i = 0; i < this.levels.length - 1; i++) if (z >= this._bound(i)) return i;
    return this.levels.length - 1;
  };
  DepthTracker.prototype.update = function (z) {
    var raw = this._raw(z), cur = this.index;
    if (cur < 0 || raw === cur) { this.index = raw; return this.id(); }
    var upper = cur > 0 ? this._bound(cur - 1) + this.margin : Infinity;
    var lower = cur < this.levels.length - 1 ? this._bound(cur) - this.margin : -Infinity;
    if (!(z < upper && z > lower)) this.index = raw;
    return this.id();
  };
  DepthTracker.prototype.id = function () { return this.index < 0 ? null : this.levels[this.index].id; };
  DepthTracker.prototype.centerOf = function (id) {
    for (var i = 0; i < this.levels.length; i++) if (this.levels[i].id === id) return this.levels[i].center;
    return 0;
  };
  /** The level whose center is nearest z (for snapping after a pinch). */
  DepthTracker.prototype.nearest = function (z) {
    var best = this.levels[0];
    for (var i = 1; i < this.levels.length; i++) if (Math.abs(this.levels[i].center - z) < Math.abs(best.center - z)) best = this.levels[i];
    return best;
  };

  // ------------------------------------------------------------------ gestures
  /**
   * Classifies one-finger pointer streams on the orb into:
   *   'drag'  — touch, rest briefly (pickupDelay), then move: the orb is picked up and follows the finger.
   *             A stroke that starts moving at once keeps its original swipe meaning, never a drag.
   *   'spin'  — a curved path around the orb's center: rotates the orb; on release a
   *             deliberate full spin (>= spinThreshold degrees) becomes spin-cw / spin-ccw
   *   'pass'  — anything else is left to The Mouth's own tap / swipe / flick handling
   * Screen coordinates (y down), so a positive angle sweep is clockwise on screen.
   */
  var CLASSIFIER_DEFAULTS = {
    slop: 12,               // px before anything counts as movement
    swipeWindow: 260,       // ms: covering swipeDistance faster than this is a swipe
    swipeDistance: 45,
    pickupDelay: 220,       // ms the finger must rest before moving for the orb to be picked up (drag)
    spinCommitAngle: 60,    // degrees of travel around the orb before the stream is treated as a spin
    spinThreshold: 300,     // degrees needed on release for a spin command
    minSpinRadius: 0.35,    // fraction of orb radius the finger must stay away from the center
    circular: 2.0,          // travel around the center >= this x travel toward/away from it = turning
    radial: 1.3             // travel away from the center >= this x travel around it = moving (drag)
  };
  function GestureClassifier(opts) {
    this.o = Object.assign({}, CLASSIFIER_DEFAULTS, opts || {});
    this.g = null;
  }
  GestureClassifier.prototype.begin = function (p, t, orb) {
    // orb: {x, y, r} in screen px at gesture start
    // The angle is only meaningful once the finger is clearly away from the orb's center;
    // until then it is unknown (null) and no rotation is counted.
    var away = Math.hypot(p.x - orb.x, p.y - orb.y) >= this.o.minSpinRadius * orb.r * 0.5;
    var r0 = Math.hypot(p.x - orb.x, p.y - orb.y);
    this.g = { x0: p.x, y0: p.y, t0: t, last: p, lastT: t, path: 0, orb: orb, mode: 'pending',
      angle: away ? Math.atan2(p.y - orb.y, p.x - orb.x) : null, sweep: 0, swipeLike: false,
      lastR: r0, radialPath: 0, tangentPath: 0, pickedUp: null };
    return this.g.mode;
  };
  GestureClassifier.prototype.move = function (p, t) {
    var g = this.g; if (!g) return null;
    var o = this.o;
    var step = Math.hypot(p.x - g.last.x, p.y - g.last.y);
    g.path += step;
    var r = Math.hypot(p.x - g.orb.x, p.y - g.orb.y);
    if (r >= o.minSpinRadius * g.orb.r * 0.5) {
      var a = Math.atan2(p.y - g.orb.y, p.x - g.orb.x);
      if (g.angle !== null) {
        var d = a - g.angle;
        if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
        g.sweep += d; g.tangentPath += Math.abs(d) * r;
      }
      g.angle = a;
    } else g.angle = null; // crossing the center: restart the angle instead of counting a jump
    g.radialPath += Math.abs(r - g.lastR); g.lastR = r;
    var dist = Math.hypot(p.x - g.x0, p.y - g.y0), elapsed = t - g.t0;
    if (g.mode === 'pending') {
      var sweepDeg = Math.abs(g.sweep) * 180 / Math.PI;
      // A spin travels AROUND the orb's center; a drag or swipe travels AWAY from (or through) it.
      // A straight stroke passing near the center sweeps a large angle but mostly changes distance.
      var turning = g.tangentPath >= o.circular * Math.max(1, g.radialPath);
      var moving = g.radialPath >= o.radial * Math.max(1, g.tangentPath);
      // Decided once, when the finger first leaves the slop circle: did it rest there first?
      if (g.pickedUp === null && dist > o.slop) g.pickedUp = elapsed >= o.pickupDelay;
      if (dist >= o.swipeDistance && elapsed < o.swipeWindow) g.swipeLike = true;
      // Touch-pause-move is always a drag, in any direction and from any point on the orb (a sideways drag
      // started off-center also travels "around" the center, so it must not be read as a spin).
      if (g.pickedUp === true) g.mode = 'drag';
      // Circling that starts at once is a spin; a quick straight stroke is a swipe (The Mouth handles it).
      else if (sweepDeg >= o.spinCommitAngle && turning && r >= o.minSpinRadius * g.orb.r * 0.5) g.mode = 'spin';
      else if (g.pickedUp === false && moving && dist >= o.swipeDistance) g.mode = 'pass';
    }
    g.last = p; g.lastT = t;
    return g.mode;
  };
  /** Ends the stream. Returns {mode, gesture?: 'spin-cw'|'spin-ccw', sweepDeg}. */
  GestureClassifier.prototype.end = function (cancelled) {
    var g = this.g; this.g = null;
    if (!g) return { mode: 'none' };
    var deg = g.sweep * 180 / Math.PI;
    var out = { mode: g.mode, sweepDeg: deg };
    if (!cancelled && g.mode === 'spin' && Math.abs(deg) >= this.o.spinThreshold) out.gesture = deg > 0 ? 'spin-cw' : 'spin-ccw';
    if (cancelled) out.cancelled = true;
    return out;
  };
  GestureClassifier.prototype.active = function () { return this.g ? this.g.mode : null; };
  GestureClassifier.prototype.sweepDeg = function () { return this.g ? this.g.sweep * 180 / Math.PI : 0; };

  // ------------------------------------------------------------------ functions & mappings
  /**
   * Functions the app can bind to spatial commands. The app replaces `run` and `available`
   * with real handlers. Anything unavailable is shown as such and never pretends to run.
   */
  var DEFAULT_FUNCTIONS = [
    { id: 'conversation', label: 'AI conversation' },
    { id: 'assistant', label: 'General assistant' },
    { id: 'memory-search', label: 'Knowledge and memory search' },
    { id: 'search', label: 'Search' },
    { id: 'experience-recall', label: 'Experience recall' },
    { id: 'device', label: 'Device functions' },
    { id: 'connected-devices', label: 'Authorized connected-device controls', sensitive: true },
    { id: 'navigation', label: 'Navigation and Earth view' },
    { id: 'teaching', label: 'Teaching and learning' }
  ];

  function key(region, depth, gesture) { return region + '/' + depth + '/' + gesture; }
  function parseKey(k) { var p = String(k).split('/'); return { region: p[0], depth: p[1], gesture: p[2] }; }

  function defaultMappings() {
    var m = {}, all = ['near', 'middle', 'far'];
    m[key('center', 'near', 'spin-cw')] = 'conversation';
    m[key('center', 'middle', 'spin-cw')] = 'assistant';
    m[key('center', 'far', 'spin-cw')] = 'memory-search';
    m[key('middle-left', 'near', 'spin-cw')] = 'search';
    m[key('middle-left', 'far', 'spin-cw')] = 'experience-recall';
    m[key('middle-right', 'near', 'spin-cw')] = 'device';
    m[key('middle-right', 'far', 'spin-cw')] = 'connected-devices';
    all.forEach(function (d) {
      m[key('upper-center', d, 'spin-cw')] = 'navigation';
      m[key('lower-center', d, 'spin-cw')] = 'teaching';
    });
    return m;
  }

  var STORE_KEYS = {
    mappings: 'theword.spatial.mappings.v1',
    settings: 'theword.spatial.settings.v1',
    anchor: 'theword.spatial.anchor.v1',
    authorized: 'theword.spatial.authorized.v1'
  };

  function readJSON(storage, k, fallback) {
    try { var v = storage && storage.getItem(k); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }
  function writeJSON(storage, k, v) {
    try { if (storage) storage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; }
  }

  /**
   * Command mappings, persisted on the device. Also holds pending proposals from the
   * learning engine (never applied without the owner's approval) and the list of
   * sensitive functions the owner has authorized.
   */
  function MappingStore(opts) {
    opts = opts || {};
    this.storage = opts.storage || null;
    this.regions = opts.regions || regionIds(3, 3);
    this.depths = (opts.depths || DEFAULT_DEPTHS).map(function (d) { return d.id; });
    this.gestures = (opts.gestures || GESTURES).map(function (g) { return g.id; });
    this.functions = opts.functions || DEFAULT_FUNCTIONS;
    this.pending = [];
    this._seq = 0;
    var saved = readJSON(this.storage, STORE_KEYS.mappings, null);
    this.map = saved && saved.version === 1 && saved.map && typeof saved.map === 'object' ? this._clean(saved.map) : defaultMappings();
    var auth = readJSON(this.storage, STORE_KEYS.authorized, []);
    this.authorized = Array.isArray(auth) ? auth.filter(function (x) { return typeof x === 'string'; }) : [];
  }
  MappingStore.prototype._fn = function (id) {
    for (var i = 0; i < this.functions.length; i++) if (this.functions[i].id === id) return this.functions[i];
    return null;
  };
  MappingStore.prototype.validKey = function (k) {
    var p = parseKey(k);
    return this.regions.indexOf(p.region) >= 0 && this.depths.indexOf(p.depth) >= 0 && this.gestures.indexOf(p.gesture) >= 0;
  };
  MappingStore.prototype._clean = function (map) {
    var out = {};
    for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k) && this.validKey(k) && this._fn(map[k])) out[k] = map[k];
    return out;
  };
  MappingStore.prototype.save = function () { return writeJSON(this.storage, STORE_KEYS.mappings, { version: 1, map: this.map }); };
  MappingStore.prototype.get = function (region, depth, gesture) { return this.map[key(region, depth, gesture)] || null; };
  MappingStore.prototype.assign = function (region, depth, gesture, functionId) {
    var k = key(region, depth, gesture);
    if (!this.validKey(k)) throw new Error('Unknown spatial position or gesture: ' + k);
    if (!this._fn(functionId)) throw new Error('Unknown function: ' + functionId);
    this.map[k] = functionId; this.save(); return k;
  };
  MappingStore.prototype.remove = function (region, depth, gesture) { delete this.map[key(region, depth, gesture)]; this.save(); };
  MappingStore.prototype.reset = function () { this.map = defaultMappings(); this.pending = []; this.save(); };
  MappingStore.prototype.list = function () {
    var self = this;
    return Object.keys(this.map).sort().map(function (k) {
      var p = parseKey(k); p.key = k; p.functionId = self.map[k]; return p;
    });
  };
  MappingStore.prototype.isAuthorized = function (fnId) { return this.authorized.indexOf(fnId) >= 0; };
  MappingStore.prototype.authorize = function (fnId) {
    if (!this.isAuthorized(fnId)) { this.authorized.push(fnId); writeJSON(this.storage, STORE_KEYS.authorized, this.authorized); }
  };
  MappingStore.prototype.revoke = function (fnId) {
    this.authorized = this.authorized.filter(function (x) { return x !== fnId; });
    writeJSON(this.storage, STORE_KEYS.authorized, this.authorized);
  };
  /** Learning-engine API: proposals wait for the owner. Returns the proposal. */
  MappingStore.prototype.propose = function (p) {
    p = p || {};
    var k = key(p.region, p.depth, p.gesture);
    if (!this.validKey(k)) throw new Error('Unknown spatial position or gesture: ' + k);
    var fn = this._fn(p.functionId);
    if (!fn) throw new Error('Unknown function: ' + p.functionId);
    var proposal = { id: 'p' + (++this._seq), key: k, region: p.region, depth: p.depth, gesture: p.gesture,
      functionId: p.functionId, reason: String(p.reason || '').slice(0, 280), source: String(p.source || 'learning-engine').slice(0, 60),
      sensitive: !!fn.sensitive, replaces: this.map[k] || null };
    this.pending.push(proposal);
    return proposal;
  };
  MappingStore.prototype.approve = function (id, ownerConfirmed) {
    if (ownerConfirmed !== true) throw new Error('Owner confirmation is required to apply a proposal.');
    var i = this.pending.findIndex(function (x) { return x.id === id; });
    if (i < 0) return null;
    var p = this.pending.splice(i, 1)[0];
    if (p.sensitive) this.authorize(p.functionId);
    this.assign(p.region, p.depth, p.gesture, p.functionId);
    return p;
  };
  MappingStore.prototype.reject = function (id) {
    var i = this.pending.findIndex(function (x) { return x.id === id; });
    return i < 0 ? null : this.pending.splice(i, 1)[0];
  };

  var DEFAULT_SETTINGS = {
    gestures: true,       // spatial gestures (drag, spin, pinch-to-depth) on the orb
    autoSelect: true,     // run the function assigned to the orb's position after a deliberate gesture
    fullscreen: true,     // the orb lives on the whole screen
    lively: true,         // occasional autonomous excursions (never run commands)
    lowPower: false,      // lower resolution and frame rate
    haptics: true,
    evolved: true         // evolved surface and mouth energy
  };
  function SettingsStore(opts) {
    opts = opts || {};
    this.storage = opts.storage || null;
    var saved = readJSON(this.storage, STORE_KEYS.settings, {});
    this.values = Object.assign({}, DEFAULT_SETTINGS);
    for (var k in DEFAULT_SETTINGS) if (saved && typeof saved[k] === 'boolean') this.values[k] = saved[k];
  }
  SettingsStore.prototype.get = function (k) { return this.values[k]; };
  SettingsStore.prototype.set = function (k, v) {
    if (!(k in DEFAULT_SETTINGS)) throw new Error('Unknown setting: ' + k);
    this.values[k] = !!v; writeJSON(this.storage, STORE_KEYS.settings, this.values);
  };
  SettingsStore.prototype.reset = function () { this.values = Object.assign({}, DEFAULT_SETTINGS); writeJSON(this.storage, STORE_KEYS.settings, this.values); };

  // ------------------------------------------------------------------ command gate
  /**
   * Decides whether a recognized gesture may run a command. Only gestures that came from
   * the user's own touch (`trusted`) are considered, so automatic motion never runs anything.
   */
  var GATE_DEFAULTS = { cooldown: 700, repeatCooldown: 1500, burstWindow: 6000, burstLimit: 3, lockout: 4000 };
  function CommandGate(opts) {
    this.o = Object.assign({}, GATE_DEFAULTS, opts || {});
    this.history = []; this.lockedUntil = 0; this.lastKey = null; this.lastAt = -Infinity;
  }
  CommandGate.prototype.check = function (req) {
    // req: {trusted, key, now, enabled}
    var now = req.now;
    if (!req.trusted) return { ok: false, reason: 'not-user' };
    if (req.enabled === false) return { ok: false, reason: 'disabled' };
    if (now < this.lockedUntil) return { ok: false, reason: 'locked' };
    if (now - this.lastAt < this.o.cooldown) return { ok: false, reason: 'cooldown' };
    if (req.key === this.lastKey && now - this.lastAt < this.o.repeatCooldown) return { ok: false, reason: 'repeat' };
    var recent = this.history.filter(function (t) { return now - t < this.o.burstWindow; }, this);
    if (recent.length >= this.o.burstLimit) { this.lockedUntil = now + this.o.lockout; this.history = []; return { ok: false, reason: 'burst' }; }
    return { ok: true };
  };
  CommandGate.prototype.record = function (k, now) {
    this.history = this.history.filter(function (t) { return now - t < this.o.burstWindow; }, this).concat(now);
    this.lastKey = k; this.lastAt = now;
  };

  // ------------------------------------------------------------------ motion
  /**
   * Full-screen motion for the orb. The *anchor* (normalized screen point + depth) is where
   * the owner placed it and is the only position that selects commands. Autonomous
   * excursions are offsets that always return to the anchor.
   */
  var MOTION_DEFAULTS = {
    friction: 2.4,        // 1/s velocity decay while gliding
    restitution: 0.55,    // bounce energy kept at an edge
    wrapSpeed: 5.5,       // world units/s: faster throws leave the screen and come back from the other side
    settleSpeed: 0.25,
    keepInside: 0.06,     // anchors are kept at least this far (normalized) from the edges
    spring: 28, damping: 9
  };
  var EXCURSIONS = {
    // keyframes: [t (s), dx, dy, dz, yaw, pitch, roll] relative to the anchor; x/y in screen half-extents
    hop: [[0, 0, 0, 0, 0, 0, 0], [0.35, 0, 0.28, 0, 0, -0.2, 0], [0.7, 0, 0, 0, 0, 0.1, 0], [0.95, 0, 0.12, 0, 0, -0.1, 0], [1.2, 0, 0, 0, 0, 0, 0], [1.35, 0, 0.04, 0, 0, 0, 0], [1.5, 0, 0, 0, 0, 0, 0]],
    peekLeft: [[0, 0, 0, 0, 0, 0, 0], [1.1, -1.25, 0.1, 0, -0.9, 0, 0.25], [2.2, -1.25, 0.1, 0, -0.5, 0, 0.1], [3.2, 0, 0, 0, 0, 0, 0]],
    peekRight: [[0, 0, 0, 0, 0, 0, 0], [1.1, 1.25, -0.1, 0, 0.9, 0, -0.25], [2.2, 1.25, -0.1, 0, 0.5, 0, -0.1], [3.2, 0, 0, 0, 0, 0, 0]],
    peekTop: [[0, 0, 0, 0, 0, 0, 0], [1.0, 0.05, 1.3, 0, 0, -0.7, 0], [2.0, 0.05, 1.3, 0, 0, -0.4, 0], [3.0, 0, 0, 0, 0, 0, 0]],
    // exits right, travels "behind" the phone, re-enters from the left
    loopAround: [[0, 0, 0, 0, 0, 0, 0], [0.9, 2.6, 0.15, -1.5, 1.2, 0, -0.3], [0.9001, -2.6, 0.35, -1.5, -1.2, 0, 0.3], [2.1, 0, 0, 0, 0, 0, 0]],
    dive: [[0, 0, 0, 0, 0, 0, 0], [1.1, 0.25, 0.2, -7, 0, 0, 1.2], [2.0, -0.2, -0.1, 1.6, 0, 0, 2.4], [2.8, 0, 0, 0, 0, 0, 3.14159 * 2]],
    barrelRoll: [[0, 0, 0, 0, 0, 0, 0], [1.2, 0, 0.1, 0.4, 6.28318, 0.5, 6.28318], [1.6, 0, 0, 0, 6.28318, 0, 6.28318]]
  };
  function smooth(t) { return t * t * (3 - 2 * t); }
  function sampleKeys(keys, t) {
    if (t <= keys[0][0]) return keys[0].slice(1);
    for (var i = 1; i < keys.length; i++) {
      if (t <= keys[i][0]) {
        var a = keys[i - 1], b = keys[i], k = smooth((t - a[0]) / Math.max(1e-6, b[0] - a[0])), out = [];
        for (var j = 1; j < a.length; j++) out.push(a[j] + (b[j] - a[j]) * k);
        return out;
      }
    }
    return keys[keys.length - 1].slice(1);
  }

  function MotionModel(opts) {
    this.o = Object.assign({}, MOTION_DEFAULTS, opts || {});
    this.anchor = { nx: 0.5, ny: 0.5, z: 0 };
    this.pos = { x: 0, y: 0, z: 0 };     // current world position (before excursion offsets)
    this.vel = { x: 0, y: 0 };
    this.mode = 'rest';                 // rest | drag | glide
    this.offset = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
    this.excursion = null; this.wraps = 0; this.bounces = 0;
  }
  MotionModel.prototype.anchorWorld = function (view) {
    var w = unproject(view, this.anchor.nx * view.width, this.anchor.ny * view.height, this.anchor.z);
    return { x: w.x, y: w.y, z: this.anchor.z };
  };
  MotionModel.prototype.setAnchor = function (nx, ny, z) {
    var k = this.o.keepInside;
    this.anchor = { nx: clamp(nx, k, 1 - k), ny: clamp(ny, k, 1 - k), z: z != null ? z : this.anchor.z };
  };
  MotionModel.prototype.snapTo = function (view) { var a = this.anchorWorld(view); this.pos = a; this.vel = { x: 0, y: 0 }; this.mode = 'rest'; };
  MotionModel.prototype.dragTo = function (view, sx, sy) {
    this.cancelExcursion();
    var w = unproject(view, sx, sy, this.pos.z), dt = 1 / 60;
    this.vel = { x: (w.x - this.pos.x) / dt * 0.5 + this.vel.x * 0.5, y: (w.y - this.pos.y) / dt * 0.5 + this.vel.y * 0.5 };
    this.pos.x = w.x; this.pos.y = w.y; this.mode = 'drag';
  };
  MotionModel.prototype.release = function (view, vxScreen, vyScreen) {
    // velocities in px/ms -> world units/s at the current depth
    var k = FOCAL / Math.max(0.05, CAMERA_Z - this.pos.z) * view.unit;
    this.vel = { x: vxScreen * 1000 / k, y: -vyScreen * 1000 / k };
    this.mode = 'glide';
  };
  MotionModel.prototype.startExcursion = function (name) {
    if (!EXCURSIONS[name] || this.mode !== 'rest') return false;
    this.excursion = { name: name, t: 0, keys: EXCURSIONS[name] };
    return true;
  };
  MotionModel.prototype.cancelExcursion = function () {
    if (this.excursion) { this.excursion = null; this.offset = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 }; }
  };
  MotionModel.prototype.step = function (view, dt) {
    var o = this.o, ext = halfExtent(view, this.pos.z);
    if (this.mode === 'glide') {
      this.pos.x += this.vel.x * dt; this.pos.y += this.vel.y * dt;
      var decay = Math.exp(-o.friction * dt);
      this.vel.x *= decay; this.vel.y *= decay;
      var speed = Math.hypot(this.vel.x, this.vel.y), r = ORB_RADIUS * 1.3; // world radius incl. horns
      var axes = [['x', ext.x], ['y', ext.y]];
      for (var i = 0; i < axes.length; i++) {
        var ax = axes[i][0], lim = axes[i][1];
        if (Math.abs(this.pos[ax]) > lim + r) {
          // fully off-screen: travel behind the phone and come back in from the opposite side
          this.pos[ax] = -Math.sign(this.pos[ax]) * (lim + r * 0.98);
          this.wraps++;
        } else if (speed < o.wrapSpeed && Math.abs(this.pos[ax]) > lim - r * 0.6 && Math.sign(this.pos[ax]) === Math.sign(this.vel[ax])) {
          this.vel[ax] = -this.vel[ax] * o.restitution; // bounce off the glass
          this.bounces++;
        }
      }
      if (speed < o.settleSpeed) {
        var s = project(view, this.pos.x, this.pos.y, this.pos.z);
        this.setAnchor(s.x / view.width, s.y / view.height, this.pos.z);
        this.mode = 'rest';
      }
    } else if (this.mode === 'rest') {
      var a = this.anchorWorld(view);
      var fx = (a.x - this.pos.x) * o.spring - this.vel.x * o.damping;
      var fy = (a.y - this.pos.y) * o.spring - this.vel.y * o.damping;
      this.vel.x += fx * dt; this.vel.y += fy * dt;
      this.pos.x += this.vel.x * dt; this.pos.y += this.vel.y * dt;
      this.pos.z += (a.z - this.pos.z) * Math.min(1, dt * 6);
    }
    if (this.excursion) {
      var e = this.excursion; e.t += dt;
      var v = sampleKeys(e.keys, e.t);
      var ex = halfExtent(view, this.pos.z + v[2]);
      this.offset = { x: v[0] * ex.x, y: v[1] * ex.y, z: v[2], yaw: v[3], pitch: v[4], roll: v[5] };
      if (e.t >= e.keys[e.keys.length - 1][0]) this.cancelExcursion();
    }
    return {
      x: this.pos.x + this.offset.x, y: this.pos.y + this.offset.y, z: this.pos.z + this.offset.z,
      yaw: this.offset.yaw, pitch: this.offset.pitch, roll: this.offset.roll
    };
  };

  // ------------------------------------------------------------------ engine
  /**
   * Ties everything together. The app supplies:
   *   storage   — localStorage-like object (persisted on the device)
   *   functions — [{id, label, sensitive?, available(): bool, run(ctx)}]
   *   now()     — clock (ms)
   */
  function createEngine(opts) {
    opts = opts || {};
    var storage = opts.storage || null;
    var functions = (opts.functions || DEFAULT_FUNCTIONS).map(function (f) { return Object.assign({}, f); });
    var settings = new SettingsStore({ storage: storage });
    var mappings = new MappingStore({ storage: storage, functions: functions });
    var regions = new RegionTracker(opts.region);
    var depths = new DepthTracker(opts.depth);
    var gate = new CommandGate(opts.gate);
    var motion = new MotionModel(opts.motion);
    var now = opts.now || function () { return Date.now(); };
    var listeners = {};
    var savedAnchor = readJSON(storage, STORE_KEYS.anchor, null);
    if (savedAnchor && typeof savedAnchor.nx === 'number' && typeof savedAnchor.ny === 'number') {
      motion.setAnchor(savedAnchor.nx, savedAnchor.ny, typeof savedAnchor.z === 'number' ? clamp(savedAnchor.z, -6, 2.2) : 0);
    }

    function emit(name, detail) { (listeners[name] || []).slice().forEach(function (f) { try { f(detail); } catch (e) { if (global.console) console.error(e); } }); }
    function fn(id) { for (var i = 0; i < functions.length; i++) if (functions[i].id === id) return functions[i]; return null; }
    function isAvailable(f) { try { return !!(f && (typeof f.available === 'function' ? f.available() : f.available !== false && typeof f.run === 'function')); } catch (e) { return false; } }

    var engine = {
      settings: settings, mappings: mappings, motion: motion, gate: gate,
      regions: regions, depths: depths,
      on: function (n, f) { (listeners[n] = listeners[n] || []).push(f); return engine; },
      functions: function () { return functions.map(function (f) { return { id: f.id, label: f.label, sensitive: !!f.sensitive, available: isAvailable(f) }; }); },
      /** Current command position = the anchor (not the animated position). */
      position: function () {
        var region = regions.update(motion.anchor.nx, motion.anchor.ny);
        var depth = depths.update(motion.anchor.z);
        return { region: region, depth: depth, nx: motion.anchor.nx, ny: motion.anchor.ny, z: motion.anchor.z };
      },
      describe: function (region, depth, gesture) {
        var id = mappings.get(region, depth, gesture || 'spin-cw'), f = fn(id);
        return { region: region, regionLabel: REGION_LABELS[region] || region, depth: depth,
          depthLabel: depth ? depth.charAt(0).toUpperCase() + depth.slice(1) : '',
          functionId: id, functionLabel: f ? f.label : null, available: isAvailable(f) };
      },
      setAnchor: function (nx, ny, z) {
        var before = engine.position();
        motion.setAnchor(nx, ny, z);
        writeJSON(storage, STORE_KEYS.anchor, motion.anchor);
        var after = engine.position();
        if (before.region !== after.region || before.depth !== after.depth) emit('zone', after);
        return after;
      },
      saveAnchor: function () { writeJSON(storage, STORE_KEYS.anchor, motion.anchor); },
      /**
       * A recognized gesture. `trusted` must be true only for the user's own touch.
       * Returns {status: 'ran'|'unassigned'|'unavailable'|'needs-authorization'|'blocked'|'off', ...}
       */
      gesture: function (gesture, info) {
        info = info || {};
        var pos = info.position || engine.position();
        var k = key(pos.region, pos.depth, gesture);
        var base = { gesture: gesture, region: pos.region, depth: pos.depth, key: k };
        if (!settings.get('gestures') || !settings.get('autoSelect')) return Object.assign(base, { status: 'off' });
        var verdict = gate.check({ trusted: info.trusted === true, key: k, now: now() });
        if (!verdict.ok) { var b = Object.assign(base, { status: 'blocked', reason: verdict.reason }); emit('blocked', b); return b; }
        var id = mappings.get(pos.region, pos.depth, gesture);
        if (!id) return Object.assign(base, { status: 'unassigned' });
        var f = fn(id);
        base.functionId = id; base.functionLabel = f ? f.label : id;
        if (!isAvailable(f)) { gate.record(k, now()); var u = Object.assign(base, { status: 'unavailable' }); emit('unavailable', u); return u; }
        if (f.sensitive && !mappings.isAuthorized(id)) { var n = Object.assign(base, { status: 'needs-authorization' }); emit('authorize', n); return n; }
        gate.record(k, now());
        try { f.run(Object.assign({}, base)); } catch (e) { var er = Object.assign(base, { status: 'error', error: String(e && e.message || e) }); emit('error', er); return er; }
        var ok = Object.assign(base, { status: 'ran' });
        emit('ran', ok);
        return ok;
      },
      /** Learning-engine API. Proposals are queued; the owner must approve each one. */
      propose: function (p) { var prop = mappings.propose(p); emit('proposal', prop); return prop; },
      pending: function () { return mappings.pending.slice(); },
      approve: function (id) { var p = mappings.approve(id, true); if (p) emit('mappings', mappings.list()); return p; },
      reject: function (id) { return mappings.reject(id); },
      resetAll: function () {
        mappings.reset(); settings.reset(); motion.setAnchor(0.5, 0.5, 0);
        writeJSON(storage, STORE_KEYS.anchor, motion.anchor);
        mappings.authorized.slice().forEach(function (f) { mappings.revoke(f); });
        emit('mappings', mappings.list()); emit('zone', engine.position());
      }
    };
    return engine;
  }

  var api = {
    version: '1.0.0',
    CAMERA_Z: CAMERA_Z, FOCAL: FOCAL,
    project: project, unproject: unproject, halfExtent: halfExtent,
    regionIds: regionIds, REGION_LABELS: REGION_LABELS, DEPTHS: DEFAULT_DEPTHS, GESTURES: GESTURES,
    DEFAULT_FUNCTIONS: DEFAULT_FUNCTIONS, defaultMappings: defaultMappings, key: key, parseKey: parseKey,
    STORE_KEYS: STORE_KEYS, EXCURSIONS: Object.keys(EXCURSIONS),
    RegionTracker: RegionTracker, DepthTracker: DepthTracker, GestureClassifier: GestureClassifier,
    CommandGate: CommandGate, MappingStore: MappingStore, SettingsStore: SettingsStore, MotionModel: MotionModel,
    createEngine: createEngine
  };
  global.WordSpatial = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
