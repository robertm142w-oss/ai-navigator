'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// src/ is an ES-module folder; the browser loads voice-face.js as a classic script.
function loadVoiceFace() {
    const mod = { exports: {} };
    const code = fs.readFileSync(path.join(__dirname, '../src/voice-face.js'), 'utf8');
    new Function('module', code)(mod);
    return mod.exports;
}
const { createVoiceFace, normalizeRms, levelFromTimeDomain, STATES } = loadVoiceFace();

function harness({ canvas = true } = {}) {
    const listeners = {};
    const frames = new Map();
    let nextFrame = 1;
    const timers = [];
    const drawn = [];
    const doc = {
        visibilityState: 'visible',
        addEventListener: (type, fn) => { listeners[type] = fn; },
        removeEventListener: type => { delete listeners[type]; }
    };
    const ctx = {
        clearRect() {}, beginPath() {}, moveTo(x, y) { drawn.push(y); }, lineTo() {}, stroke() {},
        set lineWidth(v) {}, set lineCap(v) {}, set strokeStyle(v) {}
    };
    const elements = {
        '[data-voice-mouth]': { style: { setProperty(name, v) { this.value = Number(v); } } },
        '[data-voice-wave]': canvas ? { width: 320, height: 48, getContext: () => ctx } : { getContext: () => null },
        '[data-voice-transcript]': { textContent: '', dataset: {} },
        '[data-voice-label]': { textContent: '' }
    };
    const container = { dataset: {}, hidden: false, querySelector: q => elements[q] };
    const win = {
        requestAnimationFrame: fn => { const id = nextFrame++; frames.set(id, fn); return id; },
        cancelAnimationFrame: id => frames.delete(id),
        setTimeout: (fn, ms) => { timers.push(fn); return timers.length; },
        clearTimeout() {},
        getComputedStyle: () => ({ color: '#fff' }),
        performance: { now: () => 1000 }
    };
    const face = createVoiceFace({ document: doc, window: win, container });
    const step = now => { const pending = [...frames.entries()]; frames.clear(); pending.forEach(([, fn]) => fn(now)); };
    return { face, doc, listeners, frames, container, elements, step, drawn, timers };
}

test('exposes exactly the seven required interface states', () => {
    assert.deepEqual(STATES, ['idle', 'ready', 'listening', 'processing', 'speaking', 'success', 'error']);
    const { face, container } = harness();
    for (const s of STATES) { face.setState(s); assert.equal(container.dataset.state, s); }
    assert.throws(() => face.setState('dancing'));
});

test('hidden while idle, visible otherwise', () => {
    const { face, container } = harness();
    assert.equal(container.hidden, true);
    face.setState('listening');
    assert.equal(container.hidden, false);
    face.setState('idle');
    assert.equal(container.hidden, true);
});

test('waveform is flat with no real level data (no simulation)', () => {
    const { face, step, drawn } = harness();
    face.setState('listening');
    drawn.length = 0;
    step(1000);
    // all bars at the 1px minimum around the midline (24): y = 23
    assert.ok(drawn.length > 0 && drawn.every(y => y === 23));
    assert.deepEqual(face.levels, []);
});

test('waveform and mouth follow pushed microphone levels', () => {
    const { face, step, elements } = harness();
    face.setState('listening');
    face.pushRms(10);
    assert.deepEqual(face.levels, [1]);
    for (let i = 0; i < 10; i++) step(1000 + i);
    assert.ok(elements['[data-voice-mouth]'].style.value > 0.4);
});

test('levels are ignored outside listening', () => {
    const { face } = harness();
    face.setState('speaking');
    face.pushRms(10);
    assert.deepEqual(face.levels, []);
});

test('normalisers map real ranges into 0..1', () => {
    assert.equal(normalizeRms(-2), 0);
    assert.equal(normalizeRms(10), 1);
    assert.equal(normalizeRms(NaN), 0);
    assert.equal(levelFromTimeDomain(new Uint8Array(64).fill(128)), 0);
    assert.ok(levelFromTimeDomain(Uint8Array.from({ length: 64 }, (_, i) => i % 2 ? 200 : 56)) > 0.9);
});

test('partial then final transcript', () => {
    const { face, elements } = harness();
    face.setState('listening');
    face.setTranscript('turn on', false);
    assert.equal(elements['[data-voice-transcript]'].dataset.final, 'false');
    face.setTranscript('turn on the flashlight', true);
    assert.equal(elements['[data-voice-transcript]'].textContent, 'turn on the flashlight');
    assert.equal(elements['[data-voice-transcript]'].dataset.final, 'true');
});

test('single animation loop, only while listening or speaking', () => {
    const { face, frames, step } = harness();
    face.setState('ready');
    assert.equal(frames.size, 0);
    face.setState('listening');
    face.setState('listening');
    assert.equal(frames.size, 1);
    step(1);
    assert.equal(frames.size, 1);
    face.setState('processing');
    assert.equal(frames.size, 0);
    assert.equal(face.running, false);
});

test('loop pauses when the app is hidden and resumes when visible', () => {
    const { face, frames, doc, listeners } = harness();
    face.setState('speaking');
    assert.equal(frames.size, 1);
    doc.visibilityState = 'hidden';
    listeners.visibilitychange();
    assert.equal(frames.size, 0);
    doc.visibilityState = 'visible';
    listeners.visibilitychange();
    assert.equal(frames.size, 1);
});

test('mouth uses engine word timing when reported', () => {
    const { face, step, elements } = harness();
    face.setState('speaking');
    assert.match(face.mouthSource(), /cadence/);
    face.pulse();
    step(1);
    assert.ok(elements['[data-voice-mouth]'].style.value > 0.7);
    assert.match(face.mouthSource(), /word timing/);
    for (let i = 0; i < 40; i++) step(2 + i);
    assert.ok(elements['[data-voice-mouth]'].style.value < 0.2);
});

test('success and error settle back to idle', () => {
    const { face, timers, container } = harness();
    face.setState('error', 'Didn’t catch that');
    timers.pop()();
    assert.equal(container.dataset.state, 'idle');
});

test('microphone stream and audio context are released', async () => {
    const stopped = [];
    let closed = false;
    const h = harness();
    // attach a fake analyser directly through the public API
    const win = {
        navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => stopped.push(1) }] }) } },
        AudioContext: class { createAnalyser() { return { fftSize: 0, getByteTimeDomainData() {} }; }
            createMediaStreamSource() { return { connect() {} }; } close() { closed = true; } }
    };
    // rebuild with media-capable window
    const make = createVoiceFace;
    const face = make({ document: h.doc, window: Object.assign({
        requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 0, clearTimeout() {},
        getComputedStyle: () => ({ color: '#fff' }) }, win), container: h.container });
    face.setState('listening');
    assert.equal(await face.attachMicrophone(), true);
    assert.equal(face.microphoneAttached, true);
    face.setState('processing');
    assert.equal(face.microphoneAttached, false);
    assert.deepEqual(stopped, [1]);
    assert.equal(closed, true);
});

test('stream obtained after listening ended is stopped immediately', async () => {
    const stopped = [];
    const h = harness();
    const make = createVoiceFace;
    const face = make({ document: h.doc, container: h.container, window: {
        requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 0, clearTimeout() {},
        getComputedStyle: () => ({ color: '#fff' }), AudioContext: class {},
        navigator: { mediaDevices: { getUserMedia: async () => { face.setState('idle'); return { getTracks: () => [{ stop: () => stopped.push(1) }] }; } } }
    } });
    face.setState('listening');
    assert.equal(await face.attachMicrophone(), false);
    assert.deepEqual(stopped, [1]);
});

test('graceful fallback without canvas graphics', () => {
    const { face, container } = harness({ canvas: false });
    assert.ok('waveUnavailable' in container.dataset);
    face.setState('listening');
    face.pushRms(5);
    face.setState('idle');
});

test('destroy removes listeners and loops', () => {
    const { face, frames, listeners } = harness();
    face.setState('listening');
    face.destroy();
    assert.equal(frames.size, 0);
    assert.equal(listeners.visibilitychange, undefined);
});
