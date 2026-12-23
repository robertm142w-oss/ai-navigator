'use strict';
// Simulated walking readings (test data, not a physical phone).
const { WordWalk: W } = require('./load-walk.cjs');

// Deterministic pseudo-random noise so runs are repeatable.
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

function offset(p, northMeters, eastMeters) {
    return {
        latitude: p.latitude + northMeters / 111320,
        longitude: p.longitude + eastMeters / (111320 * Math.cos(p.latitude * Math.PI / 180)),
    };
}

/** Readings every `stepSeconds` walking along `points` at `speed` m/s, with GPS-like noise. */
function walkAlong(points, { speed = 1.4, stepSeconds = 2, accuracy = 8, noise = 3, seed = 7, t0 = 1_700_000_000_000 } = {}) {
    const rand = rng(seed), out = [];
    let t = t0, carry = 0;
    for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1], len = W.distance(a, b);
        let d = carry;
        for (; d < len; d += speed * stepSeconds) {
            const f = d / len;
            const p = { latitude: a.latitude + (b.latitude - a.latitude) * f, longitude: a.longitude + (b.longitude - a.longitude) * f };
            const n = offset(p, (rand() - 0.5) * 2 * noise, (rand() - 0.5) * 2 * noise);
            out.push({ ...n, accuracy, timestamp: t, speed, course: W.bearing(a, b) });
            t += stepSeconds * 1000;
        }
        carry = d - len;
    }
    const end = points[points.length - 1];
    out.push({ ...end, accuracy, timestamp: t, speed: 0, course: null });
    return out;
}

module.exports = { walkAlong, offset, rng };
