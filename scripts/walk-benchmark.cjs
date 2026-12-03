'use strict';
// Measures a walking package: file size, load time and route time on random walks.
// Usage: node scripts/walk-benchmark.cjs path/to/region.walk.json [routes=200]
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const mod = { exports: {} };
new Function('module', 'self', fs.readFileSync(path.join(__dirname, '../src/walk-core.js'), 'utf8'))(mod, {});
const W = mod.exports;

const file = process.argv[2];
const count = Number(process.argv[3] || 200);
const raw = fs.readFileSync(file);
let t = process.hrtime.bigint();
const data = JSON.parse(raw.toString('utf8'));
const region = W.loadRegion(data);
const loadMs = Number(process.hrtime.bigint() - t) / 1e6;

let seed = 12345;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const times = [], codes = {};
let ok = 0, totalMeters = 0;
for (let i = 0; i < count; i++) {
    const a = Math.floor(rand() * region.nodeCount), b = Math.floor(rand() * region.nodeCount);
    const from = region.pt(a), to = { label: 'benchmark', ...region.pt(b) };
    if (W.distance(from, to) > 5000) { i--; continue; } // walking-scale trips only
    t = process.hrtime.bigint();
    try { const r = W.route(region, from, to); ok++; totalMeters += r.distanceMeters; }
    catch (e) { codes[e.code || e.message] = (codes[e.code || e.message] || 0) + 1; }
    times.push(Number(process.hrtime.bigint() - t) / 1e6);
}
times.sort((x, y) => x - y);
const pct = p => times[Math.min(times.length - 1, Math.floor(p * times.length))].toFixed(1);
const report = {
    region: region.id, nodes: region.nodeCount, edges: region.edgeCount,
    addresses: region.addresses.length, places: region.places.length,
    fileMB: +(raw.length / 1e6).toFixed(1), gzipMB: +(zlib.gzipSync(raw).length / 1e6).toFixed(1),
    loadMs: Math.round(loadMs), heapMB: Math.round(process.memoryUsage().heapUsed / 1e6),
    routes: count, routed: ok, failures: codes, avgRouteMeters: ok ? Math.round(totalMeters / ok) : 0,
    routeMsP50: pct(0.5), routeMsP95: pct(0.95), routeMsMax: pct(1),
    note: 'Measured on the build machine (Node), not on the Galaxy A17. Expect the phone to be several times slower.',
};
console.log(JSON.stringify(report, null, 2));
