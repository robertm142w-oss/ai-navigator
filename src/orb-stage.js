/*!
 * Orb Stage for The Word: lets The Mouth (src/the-mouth.js) live on the whole screen.
 * Connects pointer input to the Spatial Gesture Engine (src/spatial-gesture-engine.js), moves the orb
 * with simple spring physics (drag, throw, bounce, wrap through screen edges, depth, rotation), and adds
 * gentle "living" motion. No dependencies; runs inside The Mouth's own animation frame, so it pauses
 * whenever the app is in the background.
 *
 * Classic gestures (tap, hold, swipes, flick up to Earth, wiggle) still go to The Mouth unchanged.
 * New gestures: press-and-hold then drag to move, throw, draw a circle to spin (a command),
 * pinch/spread for depth, two-finger twist or drag to rotate, double tap (if assigned).
 *
 * Commands are resolved only from the orb's ANCHOR (where the owner put it), never from animation.
 */
(function (global) {
  'use strict';

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  var TAU = Math.PI * 2;
  var Z_MIN = -6, Z_MAX = 2.2;
  var SAFE = 0.04;              // anchor may rest with its center 4 % from an edge (partly off-screen)

  var DEFAULTS = {
    hitScale: 1.35, minHitPx: 44,
    throwSpeed: 350,            // px/s: faster drag releases become throws
    wrapSpeed: 1100,            // px/s: faster than this through an edge = travel behind the screen and wrap
    lifeEveryMs: [14000, 32000],
    roamAfterIdleMs: 25000,
    roamEveryMs: [30000, 70000],
    canRoam: function () { return true; },
    reducedMotion: function () { return false; },
    now: function () { return (global.performance && performance.now()) || Date.now(); }
  };

  function OrbStage(mouth, engine, options) {
    var SGE = (options && options.SGE) || global.SpatialGestureEngine;
    this.o = Object.assign({}, DEFAULTS, options || {});
    this.mouth = mouth;
    this.engine = engine;
    this.el = this.o.element || mouth.container;
    this.rec = SGE.createRecognizer(this.o.recognizer);
    this._listeners = {};
    var a = engine.anchor || { nx: 0.5, ny: 0.5, depth: 'middle' };
    var lvl = engine.depthLevel(a.depth) || engine.depthLevel('middle') || engine.depths[0];
    this.anchor = { nx: a.nx, ny: a.ny, z: lvl.z };
    this.pos = null; this.vel = { x: 0, y: 0 };
    this.z = this.anchor.z; this.zVel = 0; this.zTarget = this.anchor.z;
    this.rot = { yaw: 0, pitch: 0, roll: 0 }; this.rotVel = { yaw: 0, pitch: 0, roll: 0 };
    this.hop = { y: 0, v: 0 };
    this.mode = 'rest';          // rest | return | drag | flight | excursion | behind
    this.touch = null;           // active touch sequence
    this.rotating = false;
    this.lift = 1;
    var now = this.o.now();
    this.lastInteraction = now;
    this.nextLife = now + rand.apply(null, this.o.lifeEveryMs);
    this.nextRoam = now + this.o.roamAfterIdleMs + rand.apply(null, this.o.roamEveryMs) / 4;
    this._frames = []; this._autoSaver = false;
    this._pendingTap = null; this._confirmToken = null;
    this._lastZoneFeedback = 0;
    var self = this;
    this._frame = this._frame.bind(this);
    mouth.onFrame(this._frame);
    this._bind();
    engine.on('settings', function () { self._applyQuality(); });
    engine.on('reset', function () { self.moveTo(0.5, 0.5, 'middle'); });
    this._applyQuality();
  }

  // ---------------------------------------------------------------- events
  OrbStage.prototype.on = function (n, fn) { (this._listeners[n] = this._listeners[n] || []).push(fn); return this; };
  OrbStage.prototype._emit = function (n, d) {
    (this._listeners[n] || []).slice().forEach(function (f) { try { f(d); } catch (e) { console.error(e); } });
  };

  // ---------------------------------------------------------------- geometry
  OrbStage.prototype._size = function () { return { w: this.el.clientWidth || 1, h: this.el.clientHeight || 1 }; };
  OrbStage.prototype._anchorPx = function () { var s = this._size(); return { x: this.anchor.nx * s.w, y: this.anchor.ny * s.h }; };
  OrbStage.prototype.radius = function () { return this.mouth.project(0, 0, this.z).r; };
  OrbStage.prototype.screenPosition = function () {
    var p = this.pos || this._anchorPx();
    return { x: p.x, y: p.y + this.hop.y, r: this.radius() };
  };
  OrbStage.prototype.hit = function (x, y) {
    var c = this.screenPosition(), rect = this.el.getBoundingClientRect ? this.el.getBoundingClientRect() : { left: 0, top: 0 };
    return Math.hypot(x - rect.left - c.x, y - rect.top - c.y) <= Math.max(c.r * this.o.hitScale, this.o.minHitPx);
  };
  OrbStage.prototype.isSettled = function () {
    if (this.mode !== 'rest' || !this.pos) return false;
    var A = this._anchorPx();
    return Math.hypot(this.pos.x - A.x, this.pos.y - A.y) < Math.max(6, this.radius() * 0.5) && Math.abs(this.z - this.zTarget) < 0.35;
  };
  OrbStage.prototype._setAnchorFromPos = function () {
    var s = this._size(), p = this.pos;
    this.anchor.nx = clamp(p.x / s.w, SAFE, 1 - SAFE);
    this.anchor.ny = clamp(p.y / s.h, SAFE, 1 - SAFE);
    this._saveAnchor();
  };
  OrbStage.prototype._saveAnchor = function () {
    var d = this.engine.depthAt(this.anchor.z, this.engine.zone && this.engine.zone.depth);
    this.engine.setAnchor({ nx: this.anchor.nx, ny: this.anchor.ny, depth: d.id });
    this._trackZone(this.anchor.nx, this.anchor.ny, this.anchor.z);
  };
  OrbStage.prototype._trackZone = function (nx, ny, z, silent) {
    var r = this.engine.trackZone(nx, ny, z);
    if (r.changed) {
      var now = this.o.now();
      var quiet = silent || now - this._lastZoneFeedback < 250;
      this._lastZoneFeedback = now;
      this._emit('zone', { zone: r.zone, quiet: quiet });
    }
    return r.zone;
  };

  // ---------------------------------------------------------------- public control
  // Programmatic placement (demo, reset, "return to center" function). Never runs a command.
  OrbStage.prototype.moveTo = function (nx, ny, depthId) {
    this.anchor.nx = clamp(nx, SAFE, 1 - SAFE); this.anchor.ny = clamp(ny, SAFE, 1 - SAFE);
    var lvl = depthId && this.engine.depthLevel(depthId);
    if (lvl) { this.anchor.z = lvl.z; this.zTarget = lvl.z; }
    if (this.mode !== 'drag') this.mode = 'return';
    this._saveAnchor();
  };
  OrbStage.prototype.home = function () { this.moveTo(0.5, 0.5, 'middle'); };
  OrbStage.prototype.roam = function () { return this._startRoam(true); };
  OrbStage.prototype.getState = function () {
    var p = this.screenPosition();
    return { mode: this.mode, x: p.x, y: p.y, r: p.r, z: this.z, anchor: Object.assign({}, this.anchor),
      rotation: Object.assign({}, this.rot), angularVelocity: Object.assign({}, this.rotVel),
      zone: this.engine.zone && this.engine.zone.key, settled: this.isSettled(), quality: this._quality };
  };

  OrbStage.prototype._applyQuality = function () {
    var q = this.engine.settings.quality;
    var saver = q === 'saver' || (q === 'auto' && this._autoSaver);
    this._quality = saver ? 'saver' : 'full';
    this.mouth.setQuality(saver ? { maxPixelRatio: 0.85, maxFps: 30 } : { maxPixelRatio: 1.5, maxFps: 0 });
  };
  OrbStage.prototype._living = function () { return this.engine.settings.living && !this.o.reducedMotion(); };

  // ---------------------------------------------------------------- roaming
  OrbStage.prototype._startRoam = function (force) {
    if (!force && !(this._living() && this.engine.settings.roaming && this.o.canRoam())) return false;
    if (this.mode !== 'rest' || this.touch || this.mouth.state !== 'logo') return false;
    var edges = ['left', 'right', 'top', 'bottom'];
    var A = this._anchorPx(), s = this._size();
    var near = [['left', A.x], ['right', s.w - A.x], ['top', A.y], ['bottom', s.h - A.y]].sort(function (a, b) { return a[1] - b[1]; });
    var exit = Math.random() < 0.6 ? near[0][0] : edges[Math.floor(Math.random() * 4)];
    this._roam = { exit: exit, entry: null, until: 0 };
    this.mode = 'excursion';
    this.zTarget = this.anchor.z - 1.2;               // dips back a little, as if going behind the screen
    this.hop.v = -260;                                 // a little hop before setting off
    this._emit('roam', { phase: 'out', edge: exit });
    return true;
  };
  OrbStage.prototype._cancelRoam = function () {
    if (this.mode === 'excursion' || this.mode === 'behind' || this.mode === 'flight') {
      if (this.mode === 'behind') this._placeAtEdge(this._roam && this._roam.exit || 'left');
      this.mode = 'return'; this.zTarget = this.anchor.z;
      this._emit('roam', { phase: 'cancelled' });
    }
  };
  OrbStage.prototype._placeAtEdge = function (edge) {
    var s = this._size(), r = this.radius() * 1.4;
    var t = rand(0.2, 0.8);
    this.pos = edge === 'left' ? { x: -r, y: t * s.h } : edge === 'right' ? { x: s.w + r, y: t * s.h }
      : edge === 'top' ? { x: t * s.w, y: -r } : { x: t * s.w, y: s.h + r };
    this.vel = { x: 0, y: 0 };
  };

  // ---------------------------------------------------------------- frame (runs inside The Mouth's loop)
  OrbStage.prototype._frame = function (dt, now) {
    var s = this._size(); if (s.w < 2) return;
    if (!this.pos) { this.pos = this._anchorPx(); this._trackZone(this.anchor.nx, this.anchor.ny, this.anchor.z, true); }
    if (this.touch && !this.touch.ignore) this._process(this.rec.tick(now));
    var A = this._anchorPx(), r = this.radius(), steps = 4, h = dt / steps, i;
    for (i = 0; i < steps; i++) this._physics(h, A, r, s, now);

    // depth spring
    this.zVel += ((this.zTarget - this.z) * 45 - this.zVel * 12) * dt;
    this.z = clamp(this.z + this.zVel * dt, Z_MIN - 0.5, Z_MAX + 0.3);

    // rotation: user spin decays, then the face turns back toward the viewer
    var self = this;
    ['yaw', 'pitch', 'roll'].forEach(function (k) {
      if (!self.rotating) {
        self.rotVel[k] *= Math.exp(-1.6 * dt);
        if (Math.abs(self.rotVel[k]) < 0.6) {
          var home = Math.round(self.rot[k] / TAU) * TAU;
          self.rotVel[k] += ((home - self.rot[k]) * 7 - self.rotVel[k] * 3.5) * dt;
        }
      }
      self.rot[k] += self.rotVel[k] * dt;
    });

    // hop with gravity and a couple of bounces
    if (this.hop.v || this.hop.y) {
      this.hop.v += 2200 * dt; this.hop.y += this.hop.v * dt;
      if (this.hop.y >= 0) {
        this.hop.y = 0;
        this.hop.v = this.hop.v > 140 ? -this.hop.v * 0.42 : 0;
      }
    }
    this._life(now);
    this.lift += ((this.touch && this.touch.lifted ? 1.07 : 1) - this.lift) * Math.min(1, dt * 14);

    // pose to The Mouth (world units); the shadow floor follows the orb so hops read as height
    var px = this.pos.x, py = this.pos.y + this.hop.y;
    var w = this.mouth.unproject(px, py, this.z), base = this.mouth.unproject(px, this.pos.y, this.z);
    this.mouth.setPose({ x: w.x, y: w.y, z: this.z, yaw: this.rot.yaw, pitch: this.rot.pitch, roll: this.rot.roll,
      scale: this.lift, floor: base.y - 1.3 });
    this.engine.updateState({ x: px, y: py, z: this.z, nx: px / s.w, ny: py / s.h,
      yaw: this.rot.yaw, pitch: this.rot.pitch, roll: this.rot.roll,
      angular: { yaw: this.rotVel.yaw, pitch: this.rotVel.pitch, roll: this.rotVel.roll }, mode: this.mode });

    // automatic lower-resource fallback: sustained slow frames switch to battery saver
    if (this.engine.settings.quality === 'auto' && !this._autoSaver) {
      this._frames.push(dt); if (this._frames.length > 150) this._frames.shift();
      if (this._frames.length === 150) {
        var avg = this._frames.reduce(function (a, b) { return a + b; }, 0) / 150;
        if (avg > 1 / 30) { this._autoSaver = true; this._applyQuality(); this._emit('quality', { quality: 'saver', reason: 'slow-frames' }); }
      }
    }
  };

  OrbStage.prototype._physics = function (h, A, r, s, now) {
    var p = this.pos, v = this.vel, k, c, tx, ty;
    if (this.mode === 'rest' || this.mode === 'return') {
      k = 55; c = 11; tx = A.x; ty = A.y;
      v.x += ((tx - p.x) * k - v.x * c) * h; v.y += ((ty - p.y) * k - v.y * c) * h;
      if (this.mode === 'return' && Math.hypot(tx - p.x, ty - p.y) < 2 && Math.hypot(v.x, v.y) < 25) {
        this.mode = 'rest'; this.zTarget = this.anchor.z; this._emit('settled', this.getState());
      }
    } else if (this.mode === 'drag') {
      var d = this.touch && this.touch.drag;
      if (d) { v.x += ((d.tx - p.x) * 600 - v.x * 45) * h; v.y += ((d.ty - p.y) * 600 - v.y * 45) * h; }
    } else if (this.mode === 'flight') {
      var f = Math.exp(-1.5 * h); v.x *= f; v.y *= f;
      var lo = { x: SAFE * s.w, y: SAFE * s.h }, hi = { x: (1 - SAFE) * s.w, y: (1 - SAFE) * s.h };
      var esc = this._escape || (this._escape = { x: false, y: false, wraps: 0 });
      ['x', 'y'].forEach(function (ax) {
        var out = p[ax] < lo[ax] ? lo[ax] - p[ax] : p[ax] > hi[ax] ? hi[ax] - p[ax] : 0;
        if (!out) { esc[ax] = false; return; }
        if (!esc[ax] && Math.abs(v[ax]) >= this.o.wrapSpeed && esc.wraps < 2) esc[ax] = true;
        if (!esc[ax]) v[ax] += (out * 90 - v[ax] * 4) * h;      // soft wall: goes partly past the edge, bounces back
      }, this);
      var size = ax => ax === 'x' ? s.w : s.h;
      ['x', 'y'].forEach(function (ax) {
        if (!esc[ax]) return;
        if (p[ax] < -r * 1.2) { p[ax] = size(ax) + r * 1.2; esc[ax] = false; esc.wraps++; this._emit('wrap', { axis: ax }); }
        else if (p[ax] > size(ax) + r * 1.2) { p[ax] = -r * 1.2; esc[ax] = false; esc.wraps++; this._emit('wrap', { axis: ax }); }
      }, this);
      if (Math.hypot(v.x, v.y) < 70 && p.x >= lo.x - 1 && p.x <= hi.x + 1 && p.y >= lo.y - 1 && p.y <= hi.y + 1) {
        this._escape = null; this.mode = 'rest'; this._setAnchorFromPos(); this._emit('settled', this.getState());
      }
    } else if (this.mode === 'excursion') {
      var e = this._roam.exit, acc = 2600;
      if (e === 'left') v.x -= acc * h; else if (e === 'right') v.x += acc * h; else if (e === 'top') v.y -= acc * h; else v.y += acc * h;
      var sp = Math.hypot(v.x, v.y); if (sp > 1500) { v.x *= 1500 / sp; v.y *= 1500 / sp; }
      if (p.x < -r * 1.3 || p.x > s.w + r * 1.3 || p.y < -r * 1.3 || p.y > s.h + r * 1.3) {
        this.mode = 'behind'; this._roam.until = now + rand(450, 950); v.x = v.y = 0;
        this._emit('roam', { phase: 'behind' });
      }
    } else if (this.mode === 'behind') {
      if (now >= this._roam.until) {
        var choices = ['left', 'right', 'top', 'bottom'].filter(function (x) { return x !== this._roam.exit; }, this);
        var entry = choices[Math.floor(Math.random() * choices.length)];
        this._placeAtEdge(entry); this._roam.entry = entry;
        this.mode = 'return'; this.zTarget = this.anchor.z;
        this.nextRoam = now + rand.apply(null, this.o.roamEveryMs);
        this._emit('roam', { phase: 'in', edge: entry });
      }
      return;
    }
    p.x += v.x * h; p.y += v.y * h;
  };

  OrbStage.prototype._life = function (now) {
    if (!this._living() || this.touch || this.mode !== 'rest' || this.mouth.state !== 'logo') return;
    if (now >= this.nextLife) {
      this.nextLife = now + rand.apply(null, this.o.lifeEveryMs);
      if (Math.random() < 0.6) this.hop.v = -rand(260, 380);
      else this.rotVel.yaw += (Math.random() < 0.5 ? -1 : 1) * rand(0.55, 0.9);   // a curious glance (about 20-35 degrees)
    }
    if (this.engine.settings.roaming && now - this.lastInteraction > this.o.roamAfterIdleMs && now >= this.nextRoam) {
      this.nextRoam = now + rand.apply(null, this.o.roamEveryMs);
      this._startRoam(false);
    }
  };

  // ---------------------------------------------------------------- input
  OrbStage.prototype._bind = function () {
    var self = this, el = this.el, m = this.mouth;
    function ev(type, e) {
      var rect = el.getBoundingClientRect();
      return { type: type, id: e.pointerId, x: e.clientX - rect.left, y: e.clientY - rect.top, t: e.timeStamp || self.o.now(),
        trusted: e.isTrusted !== false };
    }
    function down(e) {
      if (e.button != null && e.button > 0 && e.pointerType === 'mouse') return;
      var t = self.touch;
      if (!t) {
        // Earth view and running animations keep The Mouth's original behavior.
        if (m.state !== 'logo') { self.touch = { classic: true, ids: new Set([e.pointerId]) }; m.pointer.down(e); return; }
        if (!self.hit(e.clientX, e.clientY)) return;               // touches away from the orb do nothing
        var roaming = self.mode !== 'rest' && self.mode !== 'return';
        if (roaming) self._cancelRoam();
        t = self.touch = { ids: new Set(), forward: !roaming, ignore: roaming, lifted: false, drag: null };
        self.lastInteraction = self.o.now();
        if (self._pendingTap) { /* second tap of a possible double tap */ }
      }
      t.ids.add(e.pointerId);
      try { el.setPointerCapture && el.setPointerCapture(e.pointerId); } catch (x) { /* already released */ }
      if (t.classic) { return; }
      var out = self.rec.handle(ev('down', e));
      if (t.forward) {
        if (t.ids.size === 1) m.pointer.down(e); else { m.abortGesture(); t.forward = false; }
      }
      if (!t.ignore) self._process(out);
    }
    function move(e) {
      var t = self.touch; if (!t || !t.ids.has(e.pointerId)) return;
      if (t.classic) { m.pointer.move(e); return; }
      var out = self.rec.handle(ev('move', e));
      if (t.forward) m.pointer.move(e);
      if (!t.ignore) self._process(out);
    }
    function up(e) {
      var t = self.touch; if (!t || !t.ids.has(e.pointerId)) return;
      t.ids.delete(e.pointerId);
      if (t.classic) { m.pointer.up(e); if (!t.ids.size) self.touch = null; return; }
      var out = self.rec.handle(ev(e.type === 'pointercancel' ? 'cancel' : 'up', e));
      var consumed = out.some(function (g) { return g.type === 'spin' || g.type === 'cancel'; });
      if (t.forward) { if (consumed) m.abortGesture(); else m.pointer.up(e); }
      if (!t.ignore) self._process(out);
      if (!t.ids.size) { self.touch = null; self.lastInteraction = self.o.now(); }
    }
    function wheel(e) {
      if (m.state !== 'logo' || !self.hit(e.clientX, e.clientY)) return;
      e.preventDefault();
      self.lastInteraction = self.o.now();
      self.zTarget = clamp(self.zTarget - e.deltaY * 0.004, Z_MIN, Z_MAX);
      self._trackZone(self.anchor.nx, self.anchor.ny, self.zTarget);
      clearTimeout(self._wheelTimer);
      self._wheelTimer = setTimeout(function () { self._snapDepth(); }, 350);
    }
    function hidden() {
      if (!global.document || !document.hidden) return;
      if (self.touch && !self.touch.classic) { self.rec.reset(); m.abortGesture(); }
      if (self.mode === 'drag') { self.mode = 'rest'; self._setAnchorFromPos(); }
      self.touch = null;
    }
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    if (global.document) document.addEventListener('visibilitychange', hidden);
    this.destroy = function () {
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
      if (global.document) document.removeEventListener('visibilitychange', hidden);
      clearTimeout(self._wheelTimer); clearTimeout(self._pendingTap && self._pendingTap.timer);
      self._listeners = {};
    };
  };

  OrbStage.prototype._snapDepth = function () {
    var lvl = this.engine.depthAt(this.zTarget, this.engine.zone && this.engine.zone.depth);
    this.zTarget = lvl.z; this.anchor.z = lvl.z;
    this._saveAnchor();
  };

  function summary(g) {
    return { type: g.type, direction: g.direction || null, duration: g.duration || 0,
      velocity: g.velocity || g.angularVelocity || 0, fingers: g.fingers || null, t: g.t };
  }

  OrbStage.prototype._process = function (list) {
    for (var i = 0; i < list.length; i++) this._gesture(list[i]);
  };

  OrbStage.prototype._gesture = function (g) {
    var t = this.touch || {}, m = this.mouth, s = this._size(), self = this;
    this.engine.updateState({ lastGesture: summary(g) });
    this._emit('gesture', g);
    switch (g.type) {
      case 'long-press':
        t.lifted = true; this._emit('lift', {}); break;
      case 'drag-start':
        m.abortGesture(); t.forward = false;
        this.mode = 'drag';
        t.drag = { gx: this.pos.x - g.x0, gy: this.pos.y - g.y0, tx: this.pos.x, ty: this.pos.y };
        break;
      case 'drag-move':
        if (!t.drag) break;
        t.drag.tx = g.x + t.drag.gx; t.drag.ty = g.y + t.drag.gy;
        this._trackZone(t.drag.tx / s.w, t.drag.ty / s.h, this.anchor.z);
        break;
      case 'drag-end':
        t.lifted = false;
        var vx = (g.vx || 0) * 1000, vy = (g.vy || 0) * 1000;
        if (!g.cancelled && Math.hypot(vx, vy) > this.o.throwSpeed) {
          this.mode = 'flight'; this.vel = { x: vx, y: vy }; this._escape = null;
          this._emit('throw', { vx: vx, vy: vy });
        } else { this.mode = 'rest'; this.vel = { x: 0, y: 0 }; this._setAnchorFromPos(); this._emit('settled', this.getState()); }
        break;
      case 'hold':
        t.lifted = false; this._emit('hold', g); break;
      case 'tap':
        if (this._confirmToken && this.engine.pendingConfirmation()) {
          var token = this._confirmToken; this._confirmToken = null;
          this._emit('command', this.engine.confirm(token, g));
          break;
        }
        var zone = this._anchorZone();
        if (zone && this.engine.hasMapping(zone.key, 'double-tap')) {
          // wait briefly: a second tap makes it a double tap instead
          if (this._pendingTap) clearTimeout(this._pendingTap.timer);
          this._pendingTap = { g: g, timer: setTimeout(function () { self._pendingTap = null; self._emit('tap', g); }, this.rec.o.doubleTapMs + 20) };
        } else this._emit('tap', g);
        break;
      case 'double-tap':
        if (this._pendingTap) { clearTimeout(this._pendingTap.timer); this._pendingTap = null; }
        this._dispatch(g); break;
      case 'spin':
        this.rotVel.roll += (g.direction === 'cw' ? -1 : 1) * 10;     // screen-clockwise is a negative roll
        this._dispatch(g); break;
      case 'pinch-start':
        m.abortGesture(); t.forward = false; t.z0 = this.zTarget; break;
      case 'pinch-move':
        this.zTarget = clamp((t.z0 != null ? t.z0 : this.zTarget) + Math.log2(Math.max(0.05, g.total)) * 3.2, Z_MIN, Z_MAX);
        this._trackZone(this.anchor.nx, this.anchor.ny, this.zTarget);
        break;
      case 'pinch': case 'spread':
        this._snapDepth(); break;
      case 'rotate-start':
        m.abortGesture(); t.forward = false; this.rotating = true; this.rotVel = { yaw: 0, pitch: 0, roll: 0 }; break;
      case 'rotate':
        if (g.axis === 'roll') { this.rot.roll -= g.delta; }
        else { this.rot.yaw += g.dx * 0.012; this.rot.pitch += g.dy * 0.012; }
        break;
      case 'rotate-end':
        this.rotating = false;
        if (g.axis === 'roll') this.rotVel.roll = -clamp(g.angularVelocity || 0, -20, 20);
        else { this.rotVel.yaw = clamp((g.vx || 0) * 12, -20, 20); this.rotVel.pitch = clamp((g.vy || 0) * 12, -20, 20); }
        break;
      case 'cancel':
        this.rotating = false; t.lifted = false;
        if (this.mode === 'drag') { this.mode = 'rest'; this._setAnchorFromPos(); }
        m.abortGesture();
        break;
    }
  };

  // Keyboard access (focused orb button): ] and [ spin, + and - change depth. Trusted key presses only.
  OrbStage.prototype.keyboard = function (action, trusted) {
    if (!trusted || this.mouth.state !== 'logo') return null;
    this.lastInteraction = this.o.now();
    if (action === 'closer' || action === 'farther') {
      var i = this.engine.depths.findIndex(function (l) { return l.z === this.anchor.z; }, this);
      var j = clamp((i < 0 ? 1 : i) + (action === 'closer' ? -1 : 1), 0, this.engine.depths.length - 1);
      this.zTarget = this.anchor.z = this.engine.depths[j].z; this._saveAnchor();
      return this.engine.zone;
    }
    var dir = action === 'spin-ccw' ? 'ccw' : 'cw';
    this.rotVel.roll += (dir === 'cw' ? -1 : 1) * 10;
    return this._dispatch({ id: 'key-' + (++this.rec.seq), type: 'spin', direction: dir, source: 'user', fingers: 0, t: this.o.now() });
  };

  OrbStage.prototype._anchorZone = function () {
    return this._trackZone(this.anchor.nx, this.anchor.ny, this.anchor.z);
  };

  OrbStage.prototype._dispatch = function (g) {
    var zone = this._anchorZone();
    var r = this.engine.dispatch(g, { zone: zone && zone.key, settled: this.isSettled() });
    if (r.status === 'needs-confirmation') this._confirmToken = r.token;
    this._emit('command', r);
    return r;
  };

  global.OrbStage = {
    create: function (mouth, engine, options) { return new OrbStage(mouth, engine, options); },
    DEFAULTS: DEFAULTS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.OrbStage;
})(typeof window !== 'undefined' ? window : globalThis);
