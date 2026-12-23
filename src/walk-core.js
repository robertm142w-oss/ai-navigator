/*
 * The Word walking core: offline pedestrian routing, progress tracking,
 * rerouting, heading fusion and location labelling.
 *
 * Runs unchanged in the Android WebView (window.WordWalk) and in Node tests
 * (require). It never touches the network: region graphs are passed in as
 * already-loaded objects, and every calculation happens on the device.
 *
 * Shared data contract (decimal degrees, named fields):
 *   Destination   { label, latitude, longitude, accuracyLabel? }
 *   PhoneLocation { latitude, longitude, accuracy, timestamp }   accuracy in metres
 *   Orientation   { deviceHeading?, travelHeading? }   degrees clockwise from true north
 *   WalkingRoute  { coordinates: [{latitude, longitude}], maneuvers: [{instruction, index, ...}] }
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.WordWalk = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const EARTH_RADIUS = 6371008.8;
    const RAD = Math.PI / 180;
    const GRAPH_FORMAT = 'word-walk-graph/1';

    const LIMITS = Object.freeze({
        maxSnapMeters: 250,          // farther than this from a walkable way = no coverage
        lowAccuracyMeters: 50,       // readings worse than this never advance or reroute
        staleSeconds: 30,            // older readings are labelled and not used for progress
        offRouteMinMeters: 25,
        offRouteConfirmFixes: 3,     // consecutive off-route readings before rerouting
        rerouteCooldownMs: 8000,
        arriveMeters: 15,
        announceMeters: 30,
        lookaheadMeters: 15,
        turnDegrees: 40,
    });

    // ---------- geometry ----------

    function distance(a, b) {
        const p1 = a.latitude * RAD, p2 = b.latitude * RAD;
        const dp = p2 - p1, dl = (b.longitude - a.longitude) * RAD;
        const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
        return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
    }

    function bearing(a, b) {
        const p1 = a.latitude * RAD, p2 = b.latitude * RAD, dl = (b.longitude - a.longitude) * RAD;
        const y = Math.sin(dl) * Math.cos(p2);
        const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
        return normalize(Math.atan2(y, x) / RAD);
    }

    function normalize(deg) { return ((deg % 360) + 360) % 360; }
    function signedDelta(from, to) { return ((to - from + 540) % 360) - 180; }

    // Local equirectangular projection; accurate to centimetres over a city block.
    function project(point, a, b) {
        const k = Math.cos(a.latitude * RAD);
        const ax = 0, ay = 0;
        const bx = (b.longitude - a.longitude) * k, by = b.latitude - a.latitude;
        const px = (point.longitude - a.longitude) * k, py = point.latitude - a.latitude;
        const len2 = bx * bx + by * by;
        let t = len2 === 0 ? 0 : ((px - ax) * bx + (py - ay) * by) / len2;
        t = Math.max(0, Math.min(1, t));
        const snapped = { latitude: a.latitude + by * t, longitude: a.longitude + (bx * t) / (k || 1) };
        return { t, point: snapped, distance: distance(point, snapped) };
    }

    function interpolate(a, b, t) {
        return { latitude: a.latitude + (b.latitude - a.latitude) * t, longitude: a.longitude + (b.longitude - a.longitude) * t };
    }

    // ---------- contract validation ----------

    function isLatLon(v) {
        return !!v && Number.isFinite(v.latitude) && Number.isFinite(v.longitude) &&
            Math.abs(v.latitude) <= 90 && Math.abs(v.longitude) <= 180;
    }

    function validateDestination(d) {
        if (!isLatLon(d)) throw new TypeError('Destination needs latitude and longitude in decimal degrees.');
        if (typeof d.label !== 'string' || !d.label.trim()) throw new TypeError('Destination needs a display label.');
        return d;
    }

    function validateLocation(l) {
        if (!isLatLon(l)) throw new TypeError('Location needs latitude and longitude in decimal degrees.');
        if (!(Number.isFinite(l.accuracy) && l.accuracy >= 0)) throw new TypeError('Location needs accuracy in metres.');
        if (!Number.isFinite(l.timestamp)) throw new TypeError('Location needs a timestamp.');
        return l;
    }

    function fromGeolocationPosition(position) {
        const c = position.coords;
        return {
            latitude: c.latitude, longitude: c.longitude,
            accuracy: Number.isFinite(c.accuracy) ? c.accuracy : 9999,
            timestamp: position.timestamp,
            speed: Number.isFinite(c.speed) ? c.speed : null,
            course: Number.isFinite(c.heading) ? c.heading : null,
        };
    }

    function describeLocation(loc, now) {
        const ageSeconds = Math.max(0, Math.round((now - loc.timestamp) / 1000));
        const stale = ageSeconds > LIMITS.staleSeconds;
        const approximate = loc.accuracy > LIMITS.lowAccuracyMeters;
        const parts = [];
        if (loc.manual) parts.push('Manual start');
        if (stale) parts.push(ageSeconds < 120 ? `From ${ageSeconds} s ago` : `From ${Math.round(ageSeconds / 60)} min ago`);
        if (approximate) parts.push(`Approximate (±${Math.round(loc.accuracy)} m)`);
        return { ageSeconds, stale, approximate, usable: !stale && !approximate, label: parts.join(' • ') || `±${Math.round(loc.accuracy)} m` };
    }

    // ---------- region graph ----------

    function loadRegion(data) {
        if (!data || data.format !== GRAPH_FORMAT) throw new Error('Unsupported walking map format.');
        const nodeCount = data.nodes.length / 2;
        const lat = new Float64Array(nodeCount), lon = new Float64Array(nodeCount);
        for (let i = 0; i < nodeCount; i++) { lat[i] = data.nodes[2 * i]; lon[i] = data.nodes[2 * i + 1]; }
        const edgeCount = data.edges.length / 3;
        const degree = new Uint32Array(nodeCount);
        for (let e = 0; e < edgeCount; e++) { degree[data.edges[3 * e]]++; degree[data.edges[3 * e + 1]]++; }
        const offsets = new Uint32Array(nodeCount + 1);
        for (let i = 0; i < nodeCount; i++) offsets[i + 1] = offsets[i] + degree[i];
        const fill = offsets.slice(0, nodeCount);
        const adjNode = new Uint32Array(edgeCount * 2), adjEdge = new Uint32Array(edgeCount * 2);
        const length = new Float64Array(edgeCount);
        const pt = i => ({ latitude: lat[i], longitude: lon[i] });
        for (let e = 0; e < edgeCount; e++) {
            const a = data.edges[3 * e], b = data.edges[3 * e + 1];
            length[e] = distance(pt(a), pt(b));
            adjNode[fill[a]] = b; adjEdge[fill[a]++] = e;
            adjNode[fill[b]] = a; adjEdge[fill[b]++] = e;
        }
        // Grid index over edges for nearest-way lookups.
        const cell = 0.002;
        const grid = new Map();
        const key = (y, x) => y * 1e6 + x;
        for (let e = 0; e < edgeCount; e++) {
            const a = data.edges[3 * e], b = data.edges[3 * e + 1];
            const y0 = Math.floor(Math.min(lat[a], lat[b]) / cell), y1 = Math.floor(Math.max(lat[a], lat[b]) / cell);
            const x0 = Math.floor(Math.min(lon[a], lon[b]) / cell), x1 = Math.floor(Math.max(lon[a], lon[b]) / cell);
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
                const k = key(y, x);
                if (!grid.has(k)) grid.set(k, []);
                grid.get(k).push(e);
            }
        }
        return {
            id: data.region?.id, name: data.region?.name, bbox: data.region?.bbox,
            attribution: data.attribution || '', declination: Number(data.region?.declination) || 0,
            names: data.names || [''], addresses: data.addresses || [], places: data.places || [],
            // Retain only the arrays used by the router. The parsed nodes list is large and
            // is not needed after conversion to typed arrays; do not keep the whole JSON tree alive.
            lat, lon, edges: data.edges, length, offsets, adjNode, adjEdge, grid, cell, key, nodeCount, edgeCount, pt,
        };
    }

    function covers(region, p) {
        const b = region.bbox;
        return !b || (p.latitude >= b[0] && p.longitude >= b[1] && p.latitude <= b[2] && p.longitude <= b[3]);
    }

    function nearestEdge(region, p, maxMeters) {
        const rings = Math.ceil(maxMeters / 111000 / region.cell) + 1;
        const cy = Math.floor(p.latitude / region.cell), cx = Math.floor(p.longitude / region.cell);
        let best = null;
        const seen = new Set();
        for (let y = cy - rings; y <= cy + rings; y++) for (let x = cx - rings; x <= cx + rings; x++) {
            const list = region.grid.get(region.key(y, x));
            if (!list) continue;
            for (const e of list) {
                if (seen.has(e)) continue;
                seen.add(e);
                const a = region.edges[3 * e], b = region.edges[3 * e + 1];
                const pr = project(p, region.pt(a), region.pt(b));
                if (pr.distance <= maxMeters && (!best || pr.distance < best.distance)) best = { edge: e, a, b, ...pr };
            }
        }
        return best;
    }

    // ---------- routing ----------

    class MinHeap {
        constructor() { this.k = []; this.v = []; }
        get size() { return this.k.length; }
        push(key, value) {
            const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(value);
            while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
            k[i] = key; v[i] = value;
        }
        pop() {
            const k = this.k, v = this.v, top = v[0], lk = k.pop(), lv = v.pop();
            if (k.length) {
                let i = 0; const n = k.length;
                for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; }
                k[i] = lk; v[i] = lv;
            }
            return top;
        }
    }

    class RouteError extends Error {
        constructor(code, message) { super(message); this.code = code; }
    }

    function streetName(region, e) { return region.names[region.edges[3 * e + 2]] || ''; }

    /**
     * Walking route from a phone location to a destination, entirely from the region graph.
     * Throws RouteError with code 'no-coverage' | 'start-off-network' | 'destination-off-network' | 'no-path'.
     */
    function route(region, from, to, options = {}) {
        if (!covers(region, from) || !covers(region, to)) throw new RouteError('no-coverage', `This walk is outside the downloaded ${region.name || 'map'} area.`);
        const max = options.maxSnapMeters ?? LIMITS.maxSnapMeters;
        const s = nearestEdge(region, from, max);
        if (!s) throw new RouteError('start-off-network', 'No walkable street or path near your location.');
        const d = nearestEdge(region, to, max);
        if (!d) throw new RouteError('destination-off-network', 'No walkable street or path near the destination.');

        // Virtual nodes: START = nodeCount, END = nodeCount + 1.
        const N = region.nodeCount, START = N, END = N + 1;
        const lenS = region.length[s.edge], lenD = region.length[d.edge];
        const startLinks = [[s.a, lenS * s.t], [s.b, lenS * (1 - s.t)]];
        const endLinks = new Map([[d.a, lenD * d.t], [d.b, lenD * (1 - d.t)]]);
        const target = d.point;
        const h = i => distance(i === END ? target : i === START ? s.point : region.pt(i), target);

        const g = new Map(), prev = new Map(), done = new Set();
        const heap = new MinHeap();
        g.set(START, 0); heap.push(h(START), START);
        if (s.edge === d.edge) { // same way: walk straight along it
            g.set(END, lenS * Math.abs(s.t - d.t)); prev.set(END, START); heap.push(g.get(END), END);
        }
        let settled = 0;
        while (heap.size) {
            const u = heap.pop();
            if (done.has(u)) continue;
            done.add(u); settled++;
            if (u === END) break;
            const gu = g.get(u);
            const relax = (v, w) => {
                const nv = gu + w;
                if (nv < (g.get(v) ?? Infinity)) { g.set(v, nv); prev.set(v, u); heap.push(nv + h(v), v); }
            };
            if (u === START) { for (const [v, w] of startLinks) relax(v, w); continue; }
            for (let i = region.offsets[u]; i < region.offsets[u + 1]; i++) relax(region.adjNode[i], region.length[region.adjEdge[i]]);
            if (endLinks.has(u)) relax(END, endLinks.get(u));
        }
        if (!done.has(END)) throw new RouteError('no-path', 'No walking connection to that destination in the downloaded map.');

        const path = [];
        for (let v = END; v !== undefined; v = prev.get(v)) path.push(v);
        path.reverse();
        const coordinates = path.map(v => v === START ? s.point : v === END ? d.point : region.pt(v));
        const names = [];
        for (let i = 0; i < path.length - 1; i++) {
            const u = path[i], v = path[i + 1];
            if (u === START) names.push(streetName(region, s.edge));
            else if (v === END) names.push(streetName(region, d.edge));
            else names.push(edgeNameBetween(region, u, v));
        }
        const dedup = dedupe(coordinates, names);
        return buildRoute(dedup.coordinates, dedup.names, options.destination, { settledNodes: settled, region: region.id });
    }

    function edgeNameBetween(region, u, v) {
        let best = null;
        for (let i = region.offsets[u]; i < region.offsets[u + 1]; i++) {
            if (region.adjNode[i] === v) { const e = region.adjEdge[i]; if (best === null || region.length[e] < region.length[best]) best = e; }
        }
        return best === null ? '' : streetName(region, best);
    }

    function dedupe(coordinates, names) {
        const c = [coordinates[0]], n = [];
        for (let i = 1; i < coordinates.length; i++) {
            if (distance(c[c.length - 1], coordinates[i]) < 0.5) continue;
            c.push(coordinates[i]); n.push(names[i - 1]);
        }
        if (c.length === 1) { c.push(coordinates[coordinates.length - 1]); n.push(names[names.length - 1] || ''); }
        return { coordinates: c, names: n };
    }

    const GENERIC = new Set(['', 'footway', 'path', 'sidewalk', 'crossing', 'stairs', 'pedestrian way', 'service road', 'walkway']);

    function wayPhrase(name) {
        if (!name || name === 'footway' || name === 'walkway') return 'the walkway';
        if (GENERIC.has(name)) return `the ${name}`;
        return name;
    }

    function turnWord(delta) {
        const a = Math.abs(delta), side = delta < 0 ? 'left' : 'right';
        if (a < 20) return { type: 'continue', word: 'Continue' };
        if (a < 50) return { type: `slight-${side}`, word: `Bear ${side}` };
        if (a < 135) return { type: side, word: `Turn ${side}` };
        return { type: `sharp-${side}`, word: `Turn sharply ${side}` };
    }

    const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

    function buildRoute(coordinates, names, destination, meta) {
        const segLen = [], cum = [0];
        for (let i = 0; i < coordinates.length - 1; i++) { segLen.push(distance(coordinates[i], coordinates[i + 1])); cum.push(cum[i] + segLen[i]); }
        const maneuvers = [];
        const headDir = COMPASS[Math.round(bearing(coordinates[0], coordinates[1]) / 45) % 8];
        maneuvers.push({ type: 'depart', index: 0, instruction: `Head ${headDir} on ${wayPhrase(names[0])}` });
        let current = names[0];
        for (let i = 1; i < coordinates.length - 1; i++) {
            const inB = bearing(coordinates[i - 1], coordinates[i]), outB = bearing(coordinates[i], coordinates[i + 1]);
            const delta = signedDelta(inB, outB);
            const next = names[i];
            const nameChange = next !== current && !(GENERIC.has(next) && GENERIC.has(current));
            if (!nameChange && Math.abs(delta) < LIMITS.turnDegrees) continue;
            if (segLen[i - 1] < 3 && maneuvers.length > 1 && maneuvers[maneuvers.length - 1].index === i - 1) maneuvers.pop();
            const t = turnWord(delta);
            const instruction = t.type === 'continue' ? `Continue onto ${wayPhrase(next)}` : `${t.word} onto ${wayPhrase(next)}`;
            maneuvers.push({ type: t.type, index: i, instruction, street: next });
            current = next;
        }
        const last = coordinates.length - 1;
        maneuvers.push({ type: 'arrive', index: last, instruction: destination?.label ? `Arrive at ${destination.label}` : 'Arrive at your destination' });
        for (const m of maneuvers) m.distanceFromStart = Math.round(cum[m.index]);
        return {
            coordinates, maneuvers,
            distanceMeters: Math.round(cum[last]),
            destination: destination || null,
            _cum: cum, meta,
        };
    }

    // ---------- destination helpers ----------

    function normalizeText(s) {
        return String(s).toLowerCase().replace(/[.,#]/g, ' ')
            .replace(/\b(street)\b/g, 'st').replace(/\b(avenue)\b/g, 'ave').replace(/\b(southwest)\b/g, 'sw')
            .replace(/\b(northwest)\b/g, 'nw').replace(/\b(southeast)\b/g, 'se').replace(/\b(northeast)\b/g, 'ne')
            .replace(/\b(north)\b/g, 'n').replace(/\b(boulevard)\b/g, 'blvd').replace(/\b(drive)\b/g, 'dr')
            .replace(/\s+/g, ' ').trim();
    }

    /** Offline lookup in the region's address and place index. Returns up to `limit` Destination candidates. */
    function searchRegion(region, query, near, limit = 5) {
        const q = normalizeText(query);
        if (!q) return [];
        const out = [];
        for (const [label, latitude, longitude] of region.addresses) {
            const n = normalizeText(label);
            if (n === q || n.startsWith(q + ' ') || n.startsWith(q)) out.push({ label, latitude, longitude, kind: 'address', score: n === q ? 0 : 1 });
        }
        for (const [label, latitude, longitude] of region.places) {
            const n = normalizeText(label);
            if (n === q) out.push({ label, latitude, longitude, kind: 'place', score: 0 });
            else if (n.includes(q)) out.push({ label, latitude, longitude, kind: 'place', score: 2 });
        }
        const street = streetAccessPoint(region, query, near);
        if (street) out.push({ ...street, score: 3 });
        const rank = c => c.score * 1e7 + (near ? distance(near, c) : 0);
        return out.sort((a, b) => rank(a) - rank(b)).slice(0, limit).map(({ score, ...c }) => c);
    }

    /** For a street-only request: the closest walkable point on that street to the user. */
    function streetAccessPoint(region, query, near) {
        const q = normalizeText(query);
        const ids = [];
        region.names.forEach((n, i) => { if (n && normalizeText(n) === q) ids.push(i); });
        if (!ids.length) return null;
        const want = new Set(ids);
        let best = null;
        for (let e = 0; e < region.edgeCount; e++) {
            if (!want.has(region.edges[3 * e + 2])) continue;
            const a = region.pt(region.edges[3 * e]), b = region.pt(region.edges[3 * e + 1]);
            const pr = near ? project(near, a, b) : { point: a, distance: 0 };
            if (!best || pr.distance < best.d) best = { d: pr.distance, p: pr.point };
            if (!near) break;
        }
        return { label: region.names[ids[0]], latitude: best.p.latitude, longitude: best.p.longitude, kind: 'street', accuracyLabel: near ? 'Nearest point on this street' : 'A point on this street' };
    }

    // ---------- heading ----------

    /**
     * Tilt-compensated heading (degrees from magnetic north) from DeviceOrientation angles.
     * Uses the direction the top of the phone points when it is held flat, and the direction
     * the back camera points when it is held upright, whichever is more horizontal.
     * Landscape is handled with the screen angle.
     */
    function compassFromOrientation(alpha, beta, gamma, screenAngle = 0) {
        if (![alpha, beta, gamma].every(Number.isFinite)) return null;
        const b = beta * RAD, g = gamma * RAD, a = alpha * RAD;
        const sA = Math.sin(a), cA = Math.cos(a), sB = Math.sin(b), cB = Math.cos(b), sG = Math.sin(g), cG = Math.cos(g);
        const topX = -sA * cB, topY = cA * cB;                       // device +y axis in east/north
        const backX = -cA * sG - sA * sB * cG, backY = -sA * sG + cA * sB * cG; // device -z axis
        const useTop = Math.hypot(topX, topY) >= Math.hypot(backX, backY);
        const x = useTop ? topX : backX, y = useTop ? topY : backY;
        if (Math.hypot(x, y) < 1e-6) return null;
        return normalize(Math.atan2(x, y) / RAD + screenAngle);
    }

    class HeadingFusion {
        constructor({ declination = 0, smoothing = 0.25, deadband = 2 } = {}) {
            this.declination = declination; this.smoothing = smoothing; this.deadband = deadband;
            this.deviceHeading = null; this.travelHeading = null; this.lastFix = null; this.travelAt = 0; this.compassAt = 0;
        }
        /** magnetic: degrees from magnetic north. Converted to true north with the region declination. */
        updateCompass(magnetic, now = Date.now()) {
            if (!Number.isFinite(magnetic)) return;
            const trueHeading = normalize(magnetic + this.declination);
            if (this.deviceHeading === null) this.deviceHeading = trueHeading;
            else {
                const d = signedDelta(this.deviceHeading, trueHeading);
                if (Math.abs(d) > this.deadband) this.deviceHeading = normalize(this.deviceHeading + this.smoothing * d);
            }
            this.compassAt = now;
        }
        updateLocation(loc) {
            const prev = this.lastFix;
            if (loc.accuracy > LIMITS.lowAccuracyMeters) return;
            if (Number.isFinite(loc.course) && Number.isFinite(loc.speed) && loc.speed >= 1) {
                this.travelHeading = normalize(loc.course); this.travelAt = loc.timestamp; this.lastFix = loc; return;
            }
            if (!prev) { this.lastFix = loc; return; }
            const moved = distance(prev, loc), dt = (loc.timestamp - prev.timestamp) / 1000;
            if (moved >= Math.max(8, loc.accuracy + prev.accuracy) / 1.5 && dt > 0 && moved / dt >= 0.6) {
                this.travelHeading = bearing(prev, loc); this.travelAt = loc.timestamp; this.lastFix = loc;
            } else if (dt > 20) {
                this.lastFix = loc; // standing still: re-anchor so stale motion doesn't count
            }
        }
        /** Orientation in contract form, plus which one the arrow should use now. */
        read(now = Date.now()) {
            const travelFresh = this.travelHeading !== null && now - this.travelAt < 6000;
            const compassFresh = this.deviceHeading !== null && now - this.compassAt < 3000;
            return {
                deviceHeading: compassFresh ? this.deviceHeading : null,
                travelHeading: travelFresh ? this.travelHeading : null,
                preferred: travelFresh ? this.travelHeading : compassFresh ? this.deviceHeading : null,
                source: travelFresh ? 'travel' : compassFresh ? 'compass' : 'none',
            };
        }
    }

    // ---------- progress along a route ----------

    function locateOnRoute(routeObj, p, fromSegment = 0) {
        const c = routeObj.coordinates;
        let best = null;
        for (let i = Math.max(0, fromSegment - 2); i < c.length - 1; i++) {
            const pr = project(p, c[i], c[i + 1]);
            const along = routeObj._cum[i] + pr.t * (routeObj._cum[i + 1] - routeObj._cum[i]);
            // Prefer forward progress: small penalty for going backwards.
            const score = pr.distance + (i < fromSegment ? 10 : 0);
            if (!best || score < best.score) best = { score, segment: i, along, offRoute: pr.distance, point: pr.point };
        }
        return best;
    }

    function pointAlong(routeObj, meters) {
        const c = routeObj.coordinates, cum = routeObj._cum;
        if (meters >= cum[cum.length - 1]) return c[c.length - 1];
        let i = 0; while (cum[i + 1] < meters) i++;
        const span = cum[i + 1] - cum[i];
        return interpolate(c[i], c[i + 1], span ? (meters - cum[i]) / span : 0);
    }

    /**
     * Follows a walk. Feed it PhoneLocation readings; it reports the current instruction,
     * the bearing the arrow should point to, and asks for a reroute after a confirmed missed turn.
     * `reroute(from)` must return a new route (computed on the phone) or throw.
     */
    class WalkTracker {
        constructor(routeObj, { reroute, onEvent = () => {} } = {}) {
            this.route = routeObj; this.reroute = reroute; this.onEvent = onEvent;
            this.segment = 0; this.along = 0; this.offCount = 0; this.lastReroute = -Infinity;
            this.announced = new Set(); this.arrived = false; this.rerouteCount = 0;
        }
        nextManeuver() {
            return this.route.maneuvers.find(m => m.type !== 'depart' && this.route._cum[m.index] > this.along + 1) || this.route.maneuvers[this.route.maneuvers.length - 1];
        }
        update(loc, now = loc.timestamp) {
            if (this.arrived) return this.state('arrived', loc);
            const info = describeLocation(loc, now);
            if (info.stale) return this.state('stale', loc, info);
            if (info.approximate) return this.state('low-accuracy', loc, info);

            const hit = locateOnRoute(this.route, loc, this.segment);
            const threshold = Math.max(LIMITS.offRouteMinMeters, loc.accuracy * 1.5);
            if (hit.offRoute > threshold) {
                this.offCount++;
                if (this.offCount >= LIMITS.offRouteConfirmFixes && now - this.lastReroute > LIMITS.rerouteCooldownMs && this.reroute) {
                    this.lastReroute = now;
                    let fresh;
                    try { fresh = this.reroute(loc); } catch (error) { return this.state('reroute-failed', loc, info, { error }); }
                    this.route = fresh; this.segment = 0; this.along = 0; this.offCount = 0; this.announced.clear(); this.rerouteCount++;
                    this.onEvent({ type: 'rerouted', route: fresh });
                    const st = this.state('rerouted', loc, info);
                    this.emitManeuver(st);
                    return st;
                }
                return this.state('off-route', loc, info, { offRouteMeters: Math.round(hit.offRoute) });
            }
            this.offCount = 0;
            if (hit.along >= this.along) { this.along = hit.along; this.segment = hit.segment; }
            const remaining = this.route.distanceMeters - this.along;
            if (remaining <= LIMITS.arriveMeters || distance(loc, this.route.coordinates[this.route.coordinates.length - 1]) <= LIMITS.arriveMeters) {
                this.arrived = true;
                const st = this.state('arrived', loc, info);
                this.onEvent({ type: 'arrived', instruction: st.instruction });
                return st;
            }
            const st = this.state('on-route', loc, info);
            this.emitManeuver(st);
            return st;
        }
        emitManeuver(st) {
            const m = st.maneuver;
            if (!m) return;
            const key = `${this.rerouteCount}:${m.index}`;
            if (st.distanceToManeuver <= LIMITS.announceMeters && !this.announced.has(key + ':near')) {
                this.announced.add(key + ':near'); this.announced.add(key + ':far');
                this.onEvent({ type: 'instruction', speak: m.type === 'arrive' ? m.instruction : `In ${st.distanceToManeuver} meters, ${lowerFirst(m.instruction)}`, maneuver: m });
            } else if (!this.announced.has(key + ':far')) {
                this.announced.add(key + ':far');
                this.onEvent({ type: 'instruction', speak: `${m.instruction} in ${st.distanceToManeuver} meters`, maneuver: m });
            }
        }
        state(status, loc, info = describeLocation(loc, loc.timestamp), extra = {}) {
            const m = status === 'arrived' ? this.route.maneuvers[this.route.maneuvers.length - 1] : this.nextManeuver();
            const toM = Math.max(0, Math.round(this.route._cum[m.index] - this.along));
            const ahead = pointAlong(this.route, this.along + LIMITS.lookaheadMeters);
            const usable = status === 'on-route' || status === 'rerouted';
            return {
                status, maneuver: m, instruction: m.instruction, distanceToManeuver: toM,
                remainingMeters: Math.max(0, Math.round(this.route.distanceMeters - this.along)),
                // Bearing from true north toward the next walkable segment; the display subtracts the heading.
                targetBearing: usable && distance(loc, ahead) > 1 ? bearing(loc, ahead) : null,
                locationLabel: info.label, route: this.route, ...extra,
            };
        }
    }

    function lowerFirst(s) { return s.charAt(0).toLowerCase() + s.slice(1); }

    /** Angle to rotate the on-screen arrow (0 = straight ahead), or null when heading is unreliable. */
    function arrowAngle(targetBearing, heading) {
        if (!Number.isFinite(targetBearing) || !Number.isFinite(heading)) return null;
        return signedDelta(heading, targetBearing);
    }

    function stripRoute(r) { // contract form, without private fields
        return { coordinates: r.coordinates, maneuvers: r.maneuvers.map(({ instruction, index, type, distanceFromStart, street }) => ({ instruction, index, type, distanceFromStart, ...(street ? { street } : {}) })), distanceMeters: r.distanceMeters };
    }

    return {
        GRAPH_FORMAT, LIMITS, RouteError,
        distance, bearing, normalize, signedDelta,
        validateDestination, validateLocation, fromGeolocationPosition, describeLocation,
        loadRegion, covers, nearestEdge, route, searchRegion, streetAccessPoint,
        compassFromOrientation, HeadingFusion, WalkTracker, arrowAngle, pointAlong, stripRoute,
    };
});
