/*!
 * The Word — full-screen spatial orb (app integration for the Spatial Gesture Engine)
 *
 * 1. WordSpatialOrb.prepare(document)  — before The Mouth is created: makes the orb's stage full-screen
 *    and returns {home, hit}: `home` is the old square (one "orb unit"), `hit` is the touch target that
 *    follows the orb around the screen.
 * 2. WordSpatialOrb.attach({...})      — after The Mouth exists: motion, gestures, settings, editor.
 *
 * The engine (src/spatial-gesture-engine.js) holds all decisions; this file only wires the DOM.
 */
(function (global) {
  'use strict';
  var doc = global.document;

  var CSS = [
    'body[data-spatial="on"] #mouth{position:fixed;inset:0;width:auto;height:auto;margin:0;pointer-events:none;z-index:0;overflow:visible}',
    'body[data-spatial="on"] #mouth canvas{pointer-events:none}',
    '#orb-home{position:absolute;inset:0;margin:auto;width:var(--orb);height:var(--orb);visibility:hidden;pointer-events:none}',
    '#orb-hit{position:fixed;left:0;top:0;width:10px;height:10px;border-radius:50%;pointer-events:auto;touch-action:none;',
    '  -webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;will-change:transform;z-index:0}',
    '#orb-hit[data-off]{pointer-events:none}',
    '#spatial-settings{position:fixed;right:max(0px,env(safe-area-inset-right));bottom:max(0px,env(safe-area-inset-bottom));',
    '  z-index:6;width:48px;height:48px;padding:0;margin:0;border:0;background:transparent;color:var(--muted,#9ab);',
    '  display:grid;place-items:center;opacity:.55;cursor:pointer;-webkit-tap-highlight-color:transparent}',
    '#spatial-settings:focus-visible{outline:2px solid var(--mint,#6fe);outline-offset:-6px;border-radius:12px;opacity:1}',
    '#spatial-settings svg{width:14px;height:14px;display:block}',
    '#spatial-chip{position:fixed;left:50%;top:calc(max(1.25rem,env(safe-area-inset-top)) + clamp(4.2rem,15vw,5.6rem));',
    '  transform:translateX(-50%);z-index:5;max-width:calc(100% - 2rem);padding:.35rem .8rem;border-radius:999px;',
    '  background:var(--panel,#111c);border:1px solid var(--line,#fff2);font-size:.85rem;color:inherit;pointer-events:none;',
    '  opacity:0;transition:opacity .25s;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#spatial-chip[data-show]{opacity:1}',
    '#spatial-proposal{position:fixed;left:50%;bottom:calc(max(1rem,env(safe-area-inset-bottom)) + 52px);transform:translateX(-50%);',
    '  z-index:7;width:min(26rem,calc(100% - 2rem));background:var(--panel,#111);border:1px solid var(--line,#fff3);',
    '  border-radius:1rem;padding:.8rem 1rem;box-shadow:0 10px 40px #0009}',
    '#spatial-proposal p{margin:0 0 .6rem}',
    '#orbb-editor .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:.3rem;margin:.4rem 0}',
    '#orbb-editor .grid button{min-height:44px;font-size:.8rem;padding:.2rem}',
    '#orbb-editor .grid button[aria-pressed="true"]{outline:2px solid var(--mint,#6fe)}',
    '#orbb-editor ul{list-style:none;padding:0;margin:.4rem 0;max-height:30dvh;overflow:auto;font-size:.85rem}',
    '#orbb-editor li{display:flex;justify-content:space-between;align-items:center;gap:.5rem;padding:.2rem 0;border-bottom:1px solid var(--line,#fff2)}',
    '#orbb-editor li button{min-height:36px}',
    '#orbb-editor select{width:100%}'
  ].join('\n');

  function el(tag, attrs, text) {
    var e = doc.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'hidden') e.hidden = !!attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    if (text != null) e.textContent = text;
    return e;
  }

  function prepare() {
    if (!doc.getElementById('spatial-orb-style')) {
      var style = el('style', { id: 'spatial-orb-style' }); style.textContent = CSS; doc.head.appendChild(style);
    }
    var mouthBox = doc.getElementById('mouth');
    var home = doc.getElementById('orb-home') || el('div', { id: 'orb-home', 'aria-hidden': 'true' });
    mouthBox.parentNode.insertBefore(home, mouthBox);
    var hit = doc.getElementById('orb-hit') || el('div', { id: 'orb-hit', 'aria-hidden': 'true' });
    mouthBox.appendChild(hit);
    doc.body.dataset.spatial = 'on';
    return { home: home, hit: hit, stage: mouthBox };
  }

  /**
   * opts: {mouth, Spatial (WordSpatial lib), storage, functions, openPermissions, settingsDialog,
   *        reducedMotion (MediaQueryList), isBusy(): bool}
   */
  function attach(opts) {
    var mouth = opts.mouth, S = opts.Spatial, stage = doc.getElementById('mouth'), hit = doc.getElementById('orb-hit');
    var engine = S.createEngine({ storage: opts.storage, functions: opts.functions });
    var settings = engine.settings, motion = engine.motion, classifier = new S.GestureClassifier();
    var reduced = function () { return !!(opts.reducedMotion && opts.reducedMotion.matches); };

    // ---------------------------------------------------------------- feedback
    var chip = el('div', { id: 'spatial-chip', role: 'status', 'aria-live': 'polite' });
    doc.body.appendChild(chip);
    var chipTimer;
    function say(text, ms) {
      chip.textContent = text; chip.setAttribute('data-show', '');
      clearTimeout(chipTimer); chipTimer = setTimeout(function () { chip.removeAttribute('data-show'); }, ms || 2600);
    }
    function buzz(pattern) { if (settings.get('haptics') && global.navigator && navigator.vibrate) { try { navigator.vibrate(pattern); } catch (e) {} } }
    function zoneText(pos) {
      var d = engine.describe(pos.region, pos.depth, 'spin-cw');
      return d.regionLabel + ' · ' + d.depthLabel + (d.functionLabel ? ' — ' + d.functionLabel + (d.available ? '' : ' (not available yet)') : '');
    }
    engine.on('zone', function (pos) { say(zoneText(pos)); buzz(8); });

    // ---------------------------------------------------------------- placement each frame
    var mouthDepthInit = motion.anchor.z;
    mouth.depth.v = mouth.depth.t = mouthDepthInit;
    mouth.opts.depthReturn = false;
    var view = mouth.view();
    motion.snapTo(view);
    var lastMode = motion.mode, frameMs = [], quality = 'normal', nextExcursion = performance.now() + 12000;

    function applyQuality() {
      if (settings.get('lowPower')) mouth.setQuality(1.0, 30);
      else mouth.setQuality(quality === 'reduced' ? 1.0 : 1.5, 0);
    }
    function applySettings() {
      mouth.setLook(settings.get('evolved') ? 'evolved' : 'classic');
      mouth.opts.haptics = settings.get('haptics');
      applyQuality();
      if (!settings.get('fullscreen')) { motion.cancelExcursion(); engine.setAnchor(0.5, 0.5, motion.anchor.z); }
    }
    applySettings();

    var touching = false;
    // Excursions only after real idleness: 20 s with no touch or key anywhere in the app. Any touch
    // anywhere during an excursion brings the orb straight home, so it never dodges a reaching finger.
    var IDLE_BEFORE_EXCURSION = 20000, lastInput = performance.now();
    function userActive() {
      lastInput = performance.now();
      if (motion.excursion) { motion.cancelExcursion(); motion.snapTo(view); }
    }
    doc.addEventListener('pointerdown', userActive, true);
    doc.addEventListener('keydown', userActive, true);
    mouth.onFrame(function (dt, now) {
      view = mouth.view();
      var out = motion.step(view, dt);
      if (lastMode !== 'rest' && motion.mode === 'rest') { // a drag or throw just came to rest: save where
        engine.setAnchor(motion.anchor.nx, motion.anchor.ny, motion.anchor.z);
      }
      lastMode = motion.mode;
      mouth.setBase({ x: out.x, y: out.y, z: out.z - motion.pos.z, yaw: out.yaw, pitch: out.pitch, roll: out.roll });
      // keep the touch target on the orb wherever it is drawn
      var p = mouth.placement(), s = S.project(view, p.x, p.y, p.z, p.scale), d = Math.max(44, s.r * 2.3);
      hit.style.width = hit.style.height = d + 'px';
      hit.style.transform = 'translate(' + (s.x - d / 2) + 'px,' + (s.y - d / 2) + 'px)';
      hit.toggleAttribute('data-off', mouth.state === 'busy' && !!motion.excursion);
      // adaptive quality: drop resolution if frames are slow for two seconds
      frameMs.push(dt * 1000); if (frameMs.length > 120) frameMs.shift();
      if (quality === 'normal' && frameMs.length === 120) {
        var avg = frameMs.reduce(function (a, b) { return a + b; }, 0) / 120;
        if (avg > 26) { quality = 'reduced'; applyQuality(); }
      }
      // autonomous excursions: only when idle, never during a touch, never in reduced motion
      if (settings.get('lively') && settings.get('fullscreen') && !reduced() && !touching && motion.mode === 'rest' &&
          !motion.excursion && mouth.state === 'logo' && !(opts.isBusy && opts.isBusy()) && now > nextExcursion &&
          now - lastInput > IDLE_BEFORE_EXCURSION) {
        motion.startExcursion(S.EXCURSIONS[Math.floor(Math.random() * S.EXCURSIONS.length)]);
        nextExcursion = now + 25000 + Math.random() * 25000;
      }
    });

    // ---------------------------------------------------------------- gestures (capture phase: before The Mouth)
    var pointers = new Map(), active = null, teach = null, lastPointerTrusted = false;
    // Diagnostics for testers: localStorage 'theword.spatial.debug' = '1' logs gesture decisions.
    var debug = false; try { debug = opts.storage && opts.storage.getItem('theword.spatial.debug') === '1'; } catch (e) {}
    function log() { if (debug && global.console) console.log.apply(console, ['[spatial]'].concat([].slice.call(arguments))); }
    function orbScreen() { var p = mouth.placement(); return S.project(view, p.x, p.y, p.z, p.scale); }

    stage.addEventListener('pointerdown', function (e) {
      pointers.set(e.pointerId, true);
      lastPointerTrusted = e.isTrusted !== false;
      touching = true;
      if (motion.excursion) { motion.cancelExcursion(); motion.snapTo(view); }
      if (pointers.size > 1) { if (active) { classifier.end(true); active = null; } return; }
      if (!settings.get('gestures') || mouth.state !== 'logo') { log('not tracking', settings.get('gestures'), mouth.state); return; }
      var o = orbScreen();
      active = { id: e.pointerId, start: engine.position(), trusted: e.isTrusted !== false, samples: [], offset: null, armed: false, rollBase: mouth.roll.t };
      classifier.begin({ x: e.clientX, y: e.clientY }, e.timeStamp, o);
      if (motion.mode === 'glide') motion.mode = 'rest';
    }, true);

    stage.addEventListener('pointermove', function (e) {
      if (!active || active.id !== e.pointerId) return;
      var mode = classifier.move({ x: e.clientX, y: e.clientY }, e.timeStamp);
      active.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
      while (active.samples.length > 2 && e.timeStamp - active.samples[0].t > 90) active.samples.shift();
      if (mode === 'drag' && settings.get('fullscreen')) {
        if (!active.offset) { mouth.claimGesture(); buzz(10); var o = orbScreen(); active.offset = { x: e.clientX - o.x, y: e.clientY - o.y }; }
        motion.dragTo(view, e.clientX - active.offset.x, e.clientY - active.offset.y);
      } else if (mode === 'spin') {
        if (!active.spinning) { mouth.claimGesture(); active.spinning = true; }
        var sweep = classifier.sweepDeg();
        mouth.setRoll(active.rollBase - sweep * Math.PI / 180); // follows the finger (screen clockwise)
        if (!active.armed && Math.abs(sweep) >= classifier.o.spinThreshold) { active.armed = true; buzz(12); mouth.flash(0.35); }
      }
    }, true);

    function finish(e) {
      pointers.delete(e.pointerId);
      if (!pointers.size) touching = false;
      if (!active || active.id !== e.pointerId) return;
      var a = active; active = null;
      var res = classifier.end(e.type === 'pointercancel');
      log('gesture', res.mode, res.gesture || '-', Math.round(res.sweepDeg) + '°', e.type);
      if (res.mode === 'drag' && a.offset) {
        var s0 = a.samples[0], s1 = a.samples[a.samples.length - 1];
        var dt = s0 && s1 ? Math.max(1, s1.t - s0.t) : 1;
        // a finger that stopped before lifting places the orb; one still moving throws it
        var still = !s1 || e.timeStamp - s1.t > 80;
        motion.release(view, still ? 0 : (s1.x - s0.x) / dt, still ? 0 : (s1.y - s0.y) / dt);
      }
      if (res.mode === 'spin') {
        // unwind the visual spin smoothly back to upright
        var r = mouth.roll.v, TAU = Math.PI * 2;
        mouth.roll.v = r - Math.round(r / TAU) * TAU; mouth.setRoll(0);
      }
      if (res.gesture) runGesture(res.gesture, a.start, a.trusted && e.isTrusted !== false);
    }
    stage.addEventListener('pointerup', finish, true);
    stage.addEventListener('pointercancel', finish, true);

    // pinch / spread changes depth; settle on the nearest level
    mouth.on('pinchend', function (d) {
      var level = engine.depths.nearest(d.depth);
      mouth.setDepth(level.center);
      motion.anchor.z = level.center;
      engine.setAnchor(motion.anchor.nx, motion.anchor.ny, level.center);
    });

    function runGesture(gesture, position, trusted) {
      if (teach) { var t = teach; teach = null; t({ gesture: gesture, position: position }); return; }
      var r = engine.gesture(gesture, { trusted: trusted, position: position });
      log('command', r.status, r.reason || '', r.key);
      var label = S.GESTURES.filter(function (g) { return g.id === gesture; })[0].label;
      if (r.status === 'ran') { mouth.flash(0.8); buzz([10, 30, 18]); say((gesture === 'spin-ccw' ? '↺ ' : gesture === 'spin-cw' ? '↻ ' : '') + r.functionLabel); }
      else if (r.status === 'unavailable') say(r.functionLabel + ' is not available yet', 3200);
      else if (r.status === 'unassigned') say('Nothing assigned: ' + zoneText(position).split(' — ')[0] + ' · ' + label, 3200);
      else if (r.status === 'blocked' && (r.reason === 'burst' || r.reason === 'locked')) say('Paused for a moment to prevent accidental repeats', 3200);
      else if (r.status === 'error') say('That did not work: ' + r.error, 3600);
      return r;
    }
    engine.on('authorize', function (r) {
      var ok = global.confirm && global.confirm('Allow spatial commands to use “' + r.functionLabel + '”? This is a sensitive function. You can turn it off again in Permissions & controls.');
      if (ok) { engine.mappings.authorize(r.functionId); say('Allowed. Repeat the gesture to use it.', 3200); }
      else say('Not allowed', 2000);
    });

    // double tap: only waits for a second tap where a double-tap command is assigned
    var pendingTap = null;
    function handleTap(single) {
      var pos = engine.position();
      var mapped = settings.get('gestures') && engine.mappings.get(pos.region, pos.depth, 'double-tap');
      if (!mapped && !teach) return single();
      if (pendingTap) { clearTimeout(pendingTap.timer); pendingTap = null; return runGesture('double-tap', pos, lastPointerTrusted); }
      pendingTap = { timer: setTimeout(function () { pendingTap = null; if (!teach) single(); }, 280) };
    }

    // ---------------------------------------------------------------- settings icon (stationary, bottom-right)
    // The app may already have a corner icon (opts.settingsIcon === false): then reuse it instead of adding one.
    var gear = el('button', { type: 'button', id: 'spatial-settings', 'aria-label': 'Permissions and controls', hidden: opts.settingsIcon === false });
    gear.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>';
    gear.addEventListener('click', function () { opts.openPermissions(); });
    doc.body.appendChild(gear);

    // ---------------------------------------------------------------- Permissions & controls section
    var dialog = opts.settingsDialog;
    var section = el('details', { id: 'spatial-controls' });
    section.appendChild(el('summary', {}, 'Orb movement & spatial commands'));
    var toggles = [
      ['gestures', 'Gesture controls (drag, spin, pinch for depth)'],
      ['autoSelect', 'Automatic function selection by position and depth'],
      ['fullscreen', 'Let the orb move around the whole screen'],
      ['lively', 'Lively movement when idle (never runs commands)'],
      ['evolved', 'Evolved look (energy in the mouth)'],
      ['lowPower', 'Battery saver rendering'],
      ['haptics', 'Vibration feedback']
    ];
    toggles.forEach(function (t) {
      var label = el('label', { class: 'check-label' }), box = el('input', { type: 'checkbox', id: 'spatial-' + t[0] });
      box.checked = settings.get(t[0]);
      box.addEventListener('change', function () { settings.set(t[0], box.checked); applySettings(); });
      label.appendChild(box); label.appendChild(doc.createTextNode(' ' + t[1]));
      section.appendChild(label);
    });
    section.appendChild(el('p', { class: 'hint' }, 'Touch the orb, pause a moment, then drag it anywhere (or throw it). Pinch or spread to send it far or bring it near. Trace a full circle around it to run what is assigned there. Quick swipes keep their usual meaning.'));
    var authLine = el('p', { class: 'hint', id: 'spatial-authorized' });
    section.appendChild(authLine);
    var row = el('div', { class: 'actions' });
    var customize = el('button', { type: 'button', id: 'spatial-customize' }, 'Customize spatial commands');
    var revokeBtn = el('button', { type: 'button', id: 'spatial-revoke' }, 'Withdraw sensitive permissions');
    var resetBtn = el('button', { type: 'button', id: 'spatial-reset' }, 'Reset orb to defaults');
    var showBtn = el('button', { type: 'button', id: 'spatial-show-moves' }, 'Show how the orb moves');
    row.appendChild(customize); row.appendChild(showBtn); row.appendChild(revokeBtn); row.appendChild(resetBtn); section.appendChild(row);
    // Plays every movement routine once, on request. Like idle movement, it never runs a command.
    showBtn.addEventListener('click', function () {
      if (dialog && dialog.open) dialog.close();
      var names = S.EXCURSIONS.slice(), next = function () {
        if (!names.length || touching) return;
        motion.startExcursion(names.shift());
        var wait = function () { if (motion.excursion) setTimeout(wait, 200); else setTimeout(next, 400); };
        wait();
      };
      next();
    });
    function syncAuth() {
      var names = engine.mappings.authorized.map(function (id) { var f = engine.functions().filter(function (x) { return x.id === id; })[0]; return f ? f.label : id; });
      authLine.textContent = names.length ? 'Allowed sensitive functions: ' + names.join(', ') : 'No sensitive functions allowed.';
      revokeBtn.hidden = !names.length;
    }
    syncAuth();
    revokeBtn.addEventListener('click', function () { engine.mappings.authorized.slice().forEach(function (id) { engine.mappings.revoke(id); }); syncAuth(); });
    resetBtn.addEventListener('click', function () {
      if (global.confirm && !global.confirm('Reset the orb’s position, settings and all spatial command assignments to the defaults?')) return;
      engine.resetAll(); mouth.setDepth(0); motion.snapTo(view);
      toggles.forEach(function (t) { doc.getElementById('spatial-' + t[0]).checked = settings.get(t[0]); });
      applySettings(); syncAuth(); say('Orb reset to defaults');
    });
    if (dialog) {
      var anchorNode = opts.sectionBefore || dialog.querySelector('#reasoning-settings') || dialog.querySelector('.actions:last-of-type');
      anchorNode.parentNode.insertBefore(section, anchorNode);
      dialog.addEventListener('close', syncAuth);
    }

    // ---------------------------------------------------------------- customization editor
    var editor = el('dialog', { class: 'surface', id: 'orbb-editor', 'aria-labelledby': 'orbb-editor-title' });
    editor.innerHTML =
      '<h2 id="orbb-editor-title">Spatial commands</h2>' +
      '<p class="hint">Pick a position, depth and gesture, then the function to run there.</p>' +
      '<div class="grid" role="group" aria-label="Screen position"></div>' +
      '<label class="label" for="spatial-depth">Depth</label><select id="spatial-depth"></select>' +
      '<label class="label" for="spatial-gesture">Gesture</label><select id="spatial-gesture"></select>' +
      '<label class="label" for="spatial-function">Function</label><select id="spatial-function"></select>' +
      '<p class="hint" id="orbb-editor-status" aria-live="polite"></p>' +
      '<div class="actions"><button type="button" id="spatial-assign">Assign</button><button type="button" id="spatial-unassign">Remove</button>' +
      '<button type="button" id="spatial-here">Use the orb’s position</button><button type="button" id="spatial-demo">Demonstrate a gesture</button></div>' +
      '<ul id="spatial-list"></ul>' +
      '<form method="dialog"><button>Done</button></form>';
    doc.body.appendChild(editor);
    var grid = editor.querySelector('.grid'), depthSel = editor.querySelector('#spatial-depth'),
      gestureSel = editor.querySelector('#spatial-gesture'), fnSel = editor.querySelector('#spatial-function'),
      status = editor.querySelector('#orbb-editor-status'), list = editor.querySelector('#spatial-list');
    var chosen = 'center';
    S.regionIds(3, 3).forEach(function (id) {
      var b = el('button', { type: 'button', 'data-region': id, 'aria-pressed': String(id === chosen) }, S.REGION_LABELS[id]);
      b.addEventListener('click', function () { chosen = id; syncForm(); });
      grid.appendChild(b);
    });
    S.DEPTHS.forEach(function (d) { depthSel.appendChild(el('option', { value: d.id }, d.label)); });
    S.GESTURES.forEach(function (g) { gestureSel.appendChild(el('option', { value: g.id }, g.label)); });
    function fillFunctions() {
      fnSel.textContent = '';
      engine.functions().forEach(function (f) {
        var o = el('option', { value: f.id }, f.label + (f.available ? '' : ' (not available yet)') + (f.sensitive ? ' — needs permission' : ''));
        fnSel.appendChild(o);
      });
    }
    function syncForm() {
      grid.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-region') === chosen)); });
      var cur = engine.mappings.get(chosen, depthSel.value, gestureSel.value);
      if (cur) fnSel.value = cur;
      status.textContent = cur ? 'Currently: ' + engine.describe(chosen, depthSel.value, gestureSel.value).functionLabel : 'Nothing assigned here yet.';
    }
    function renderList() {
      list.textContent = '';
      engine.mappings.list().forEach(function (m) {
        var d = engine.describe(m.region, m.depth, m.gesture);
        var gl = S.GESTURES.filter(function (g) { return g.id === m.gesture; })[0].label;
        var li = el('li'), span = el('span', {}, d.regionLabel + ' · ' + d.depthLabel + ' · ' + gl + ' → ' + d.functionLabel + (d.available ? '' : ' (not available yet)'));
        var rm = el('button', { type: 'button', 'aria-label': 'Remove ' + span.textContent }, 'Remove');
        rm.addEventListener('click', function () { engine.mappings.remove(m.region, m.depth, m.gesture); renderList(); syncForm(); });
        li.appendChild(span); li.appendChild(rm); list.appendChild(li);
      });
    }
    depthSel.addEventListener('change', syncForm); gestureSel.addEventListener('change', syncForm);
    editor.querySelector('#spatial-assign').addEventListener('click', function () {
      var f = engine.functions().filter(function (x) { return x.id === fnSel.value; })[0];
      if (f && f.sensitive && !engine.mappings.isAuthorized(f.id)) {
        if (!(global.confirm && global.confirm('“' + f.label + '” is a sensitive function. Allow spatial commands to use it?'))) { status.textContent = 'Not assigned.'; return; }
        engine.mappings.authorize(f.id); syncAuth();
      }
      engine.mappings.assign(chosen, depthSel.value, gestureSel.value, fnSel.value);
      status.textContent = 'Assigned.' + (f && !f.available ? ' This function is not available yet, so the gesture will say so instead of running.' : '');
      renderList();
    });
    editor.querySelector('#spatial-unassign').addEventListener('click', function () {
      engine.mappings.remove(chosen, depthSel.value, gestureSel.value); renderList(); syncForm();
    });
    editor.querySelector('#spatial-here').addEventListener('click', function () {
      var p = engine.position(); chosen = p.region; depthSel.value = p.depth; syncForm();
    });
    editor.querySelector('#spatial-demo').addEventListener('click', function () {
      editor.close();
      say('Place the orb, then spin it or double-tap it. Nothing runs while you demonstrate.', 6000);
      var timer = setTimeout(function () { if (teach) { teach = null; say('Demonstration cancelled'); openEditor(); } }, 20000);
      teach = function (r) {
        clearTimeout(timer);
        chosen = r.position.region; depthSel.value = r.position.depth; gestureSel.value = r.gesture;
        openEditor(); syncForm();
      };
    });
    function openEditor() {
      fillFunctions(); renderList(); syncForm();
      if (dialog && dialog.open) dialog.close();
      if (editor.showModal) editor.showModal(); else editor.setAttribute('open', '');
    }
    customize.addEventListener('click', openEditor);

    // ---------------------------------------------------------------- learning-engine proposals
    var proposalBox = el('div', { id: 'spatial-proposal', role: 'alertdialog', 'aria-live': 'assertive', hidden: true });
    doc.body.appendChild(proposalBox);
    function showProposal() {
      var p = engine.pending()[0];
      if (!p) { proposalBox.hidden = true; return; }
      var d = engine.describe(p.region, p.depth, p.gesture);
      var gl = S.GESTURES.filter(function (g) { return g.id === p.gesture; })[0].label;
      var f = engine.functions().filter(function (x) { return x.id === p.functionId; })[0];
      proposalBox.innerHTML = '';
      proposalBox.appendChild(el('p', {}, 'The Word suggests: ' + gl + ' at ' + d.regionLabel + ' · ' + d.depthLabel + ' → ' + (f ? f.label : p.functionId) +
        (p.replaces ? ' (replaces the current assignment)' : '') + (p.sensitive ? '. This is a sensitive function.' : '.') + (p.reason ? ' Reason: ' + p.reason : '')));
      var acts = el('div', { class: 'actions' }), yes = el('button', { type: 'button' }, 'Allow'), no = el('button', { type: 'button' }, 'Dismiss');
      yes.addEventListener('click', function () { engine.approve(p.id); syncAuth(); showProposal(); say('Assignment saved'); });
      no.addEventListener('click', function () { engine.reject(p.id); showProposal(); });
      acts.appendChild(yes); acts.appendChild(no); proposalBox.appendChild(acts);
      proposalBox.hidden = false;
    }
    engine.on('proposal', showProposal);

    // ---------------------------------------------------------------- public API (documented in docs/spatial-gesture-engine.md)
    var api = {
      engine: engine,
      handleTap: handleTap,
      position: function () { return engine.position(); },
      mappings: function () { return engine.mappings.list(); },
      functions: function () { return engine.functions(); },
      /** For the learning engine: queue a suggestion. The owner must allow it on screen. */
      propose: function (p) { return engine.propose(p); },
      onCommand: function (fn) { engine.on('ran', fn); },
      openEditor: openEditor
    };
    return api;
  }

  global.WordSpatialOrb = { prepare: prepare, attach: attach };
})(typeof window !== 'undefined' ? window : this);
