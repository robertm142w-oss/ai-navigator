/*
 * The Word – voice face: mouth, live waveform, live transcript and state label.
 *
 * Honesty rules (assignment §7):
 *  - The waveform only ever draws levels pushed in by pushLevel(), which callers
 *    feed from real sources: the Android recognizer's onRmsChanged, or a Web Audio
 *    AnalyserNode on a live getUserMedia stream. With no data it draws a flat line.
 *  - The transcript only shows text passed to setTranscript() by a real recognizer.
 *  - While speaking, the mouth opens on real word-boundary events from the speech
 *    engine (pulse()). Engines that report none get a plain open/close cadence,
 *    which is labelled as such by mouthSource().
 *
 * One requestAnimationFrame loop, running only while listening/speaking and the
 * page is visible. Everything is released by setState('idle') or destroy().
 */
(function (root) {
    'use strict';

    const STATES = ['idle', 'ready', 'listening', 'processing', 'speaking', 'success', 'error'];
    const LABELS = {
        idle: '', ready: 'Ready', listening: 'Listening…', processing: 'Thinking…',
        speaking: 'Speaking…', success: 'Done', error: 'Voice problem'
    };
    const HISTORY = 48;

    // Android RMS dB (≈ -2..10) → 0..1
    function normalizeRms(rms) {
        if (!Number.isFinite(rms)) return 0;
        return Math.min(1, Math.max(0, (rms + 2) / 12));
    }

    // Time-domain bytes (128 = silence) → 0..1 RMS level
    function levelFromTimeDomain(bytes) {
        if (!bytes || !bytes.length) return 0;
        let sum = 0;
        for (let i = 0; i < bytes.length; i++) {
            const v = (bytes[i] - 128) / 128;
            sum += v * v;
        }
        return Math.min(1, Math.sqrt(sum / bytes.length) * 3);
    }

    function createVoiceFace(options) {
        const doc = options.document;
        const win = options.window;
        const container = options.container;
        const reducedMotion = options.reducedMotion;
        const raf = win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : null;
        const caf = win.cancelAnimationFrame ? win.cancelAnimationFrame.bind(win) : function () {};

        const mouth = container.querySelector('[data-voice-mouth]');
        const canvas = container.querySelector('[data-voice-wave]');
        const transcript = container.querySelector('[data-voice-transcript]');
        const label = container.querySelector('[data-voice-label]');
        let ctx = null;
        try { ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null; } catch (e) { ctx = null; }
        if (!ctx) container.dataset.waveUnavailable = '';

        let state = 'idle';
        let levels = [];
        let lastLevelAt = 0;
        let openness = 0;
        let wordPulse = 0;
        let wordEvents = 0;
        let frame = 0;
        let settleTimer = 0;
        let analyser = null;   // {stream, audio, node, buffer}

        function animating() {
            return (state === 'listening' || state === 'speaking') && doc.visibilityState !== 'hidden';
        }

        function setMouth(value) {
            openness = value;
            if (mouth) mouth.style.setProperty('--mouth-open', value.toFixed(3));
        }

        function drawWave() {
            if (!ctx) return;
            const w = canvas.width, h = canvas.height, mid = h / 2;
            ctx.clearRect(0, 0, w, h);
            ctx.lineWidth = 2;
            ctx.lineCap = 'round';
            ctx.strokeStyle = win.getComputedStyle ? win.getComputedStyle(container).color : '#fff';
            const step = w / HISTORY;
            ctx.beginPath();
            for (let i = 0; i < HISTORY; i++) {
                const level = levels[levels.length - HISTORY + i] || 0;
                const half = Math.max(1, level * (h * 0.45));
                const x = i * step + step / 2;
                ctx.moveTo(x, mid - half);
                ctx.lineTo(x, mid + half);
            }
            ctx.stroke();
        }

        function tick(now) {
            frame = 0;
            if (analyser) {
                analyser.node.getByteTimeDomainData(analyser.buffer);
                record(levelFromTimeDomain(analyser.buffer), now);
            }
            if (state === 'listening') {
                const latest = levels.length ? levels[levels.length - 1] : 0;
                const fresh = now - lastLevelAt < 400 ? latest : 0;
                setMouth(openness + (fresh * 0.6 - openness) * 0.35);
            } else if (state === 'speaking') {
                if (wordEvents > 0) {
                    wordPulse *= 0.86;
                    setMouth(0.12 + wordPulse * 0.75);
                } else {
                    setMouth(0.15 + 0.35 * (0.5 + 0.5 * Math.sin(now / 110)));
                }
            }
            drawWave();
            schedule();
        }

        function schedule() {
            if (frame || !raf || !animating() || (reducedMotion && reducedMotion.matches)) return;
            frame = raf(tick);
        }

        function stopLoop() {
            if (frame) caf(frame);
            frame = 0;
        }

        function record(level, now) {
            levels.push(level);
            if (levels.length > HISTORY * 2) levels = levels.slice(-HISTORY);
            lastLevelAt = now;
        }

        function pushLevel(level) {
            if (state !== 'listening') return;
            record(Math.min(1, Math.max(0, level)), win.performance ? win.performance.now() : Date.now());
            if (reducedMotion && reducedMotion.matches) drawWave();
        }

        function pulse() {
            wordEvents++;
            wordPulse = 1;
        }

        function setTranscript(text, isFinal) {
            if (!transcript) return;
            transcript.textContent = text || '';
            transcript.dataset.final = isFinal ? 'true' : 'false';
        }

        function setState(next, message) {
            if (STATES.indexOf(next) < 0) throw new Error('Unknown voice state: ' + next);
            win.clearTimeout(settleTimer);
            state = next;
            container.dataset.state = next;
            container.hidden = next === 'idle';
            if (label) label.textContent = message || LABELS[next];
            if (next === 'listening') { levels = []; setTranscript('', false); }
            if (next === 'speaking') { wordEvents = 0; wordPulse = 0; }
            if (next !== 'listening') releaseAnalyser();
            if (!animating()) { stopLoop(); setMouth(next === 'success' ? 0.08 : 0); }
            drawWave();
            schedule();
            if (next === 'success' || next === 'error') {
                settleTimer = win.setTimeout(function () { if (state === next) setState('idle'); }, next === 'error' ? 4000 : 1500);
            }
        }

        // Web fallback only: real waveform from a live microphone stream.
        async function attachMicrophone() {
            const media = win.navigator && win.navigator.mediaDevices;
            const AudioCtx = win.AudioContext || win.webkitAudioContext;
            if (!media || !media.getUserMedia || !AudioCtx) return false;
            const stream = await media.getUserMedia({ audio: true });
            if (state !== 'listening') { stream.getTracks().forEach(function (t) { t.stop(); }); return false; }
            const audio = new AudioCtx();
            const node = audio.createAnalyser();
            node.fftSize = 512;
            audio.createMediaStreamSource(stream).connect(node);
            analyser = { stream: stream, audio: audio, node: node, buffer: new Uint8Array(node.fftSize) };
            schedule();
            return true;
        }

        function releaseAnalyser() {
            if (!analyser) return;
            const a = analyser;
            analyser = null;
            a.stream.getTracks().forEach(function (t) { t.stop(); });
            try { a.audio.close(); } catch (e) { /* already closed */ }
        }

        function onVisibility() {
            if (doc.visibilityState === 'hidden') stopLoop(); else schedule();
        }
        doc.addEventListener('visibilitychange', onVisibility);

        function destroy() {
            stopLoop();
            releaseAnalyser();
            win.clearTimeout(settleTimer);
            doc.removeEventListener('visibilitychange', onVisibility);
        }

        container.hidden = true;
        return {
            setState: setState,
            pushLevel: pushLevel,
            pushRms: function (rms) { pushLevel(normalizeRms(rms)); },
            pulse: pulse,
            setTranscript: setTranscript,
            attachMicrophone: attachMicrophone,
            releaseMicrophone: releaseAnalyser,
            destroy: destroy,
            get state() { return state; },
            get running() { return frame !== 0; },
            get microphoneAttached() { return analyser !== null; },
            get levels() { return levels.slice(); },
            mouthSource: function () { return wordEvents > 0 ? 'speech-engine word timing' : 'cadence (engine reports no word timing)'; },
            get mouthOpenness() { return openness; }
        };
    }

    const api = { createVoiceFace: createVoiceFace, normalizeRms: normalizeRms, levelFromTimeDomain: levelFromTimeDomain, STATES: STATES };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.WordVoiceFace = api;
})(typeof window !== 'undefined' ? window : globalThis);
