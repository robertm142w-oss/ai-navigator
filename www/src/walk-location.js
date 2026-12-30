/*
 * The Word walking: browser glue for location, compass and walk sessions.
 * Depends on walk-core.js (window.WordWalk). Works with the Capacitor WebView's
 * built-in geolocation, which asks Android for location permission on first use.
 *
 *   const loc = WordWalkLocation.createLocationSession({ onReading, onError });
 *   loc.start('open-earth');   // shows a recent reading right away, then a fresh one
 *   loc.setManualStart({ latitude, longitude });
 *   loc.stop();                // when the map or the walk ends
 *
 *   const walk = WordWalkLocation.createWalkSession({ region, destination, onUpdate, onSpeak });
 *   walk.start(); ... walk.stop();
 */
(function (root, factory) {
    const api = factory(root.WordWalk);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.WordWalkLocation = api;
})(typeof self !== 'undefined' ? self : this, function (W) {
    'use strict';

    function createLocationSession({ geolocation = globalThis.navigator?.geolocation, onReading = () => {}, onError = () => {}, now = () => Date.now() } = {}) {
        let watchId = null, latest = null, active = false, reason = null;
        const emit = (reading, fresh) => {
            latest = reading;
            onReading({ location: reading, fresh, reason, ...W.describeLocation(reading, now()) });
        };
        return {
            get latest() { return latest; },
            get active() { return active; },
            start(why = 'directions') {
                reason = why;
                if (active) { if (latest) emit(latest, false); return true; }
                if (!geolocation) { onError({ code: 'unavailable', message: 'Location is unavailable on this device. Choose a starting point on the map.' }); return false; }
                active = true;
                // A recent cached reading shows something immediately; it is labelled by age and accuracy.
                geolocation.getCurrentPosition(
                    p => { if (active && !latest) emit(W.fromGeolocationPosition(p), false); },
                    () => {}, { maximumAge: 10 * 60 * 1000, timeout: 2000, enableHighAccuracy: false });
                watchId = geolocation.watchPosition(
                    p => { if (active) emit(W.fromGeolocationPosition(p), true); },
                    e => {
                        if (!active) return;
                        const denied = e && e.code === 1;
                        onError({ code: denied ? 'denied' : e && e.code === 3 ? 'timeout' : 'unavailable',
                            message: denied ? 'Location permission is off. Allow it in Android settings, or choose a starting point.' : 'Still looking for your location…' });
                        if (denied) this.stop();
                    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
                return true;
            },
            setManualStart(point) {
                if (!(Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude))) throw new TypeError('Manual start needs latitude and longitude.');
                emit({ latitude: point.latitude, longitude: point.longitude, accuracy: 10, timestamp: now(), manual: true }, true);
            },
            stop() {
                active = false;
                if (watchId !== null && geolocation) geolocation.clearWatch(watchId);
                watchId = null;
            },
        };
    }

    function screenAngle() {
        const s = globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0;
        return Number(s) || 0;
    }

    function createCompass({ target = globalThis.window, onHeading = () => {} } = {}) {
        let hasAbsolute = false;
        const handler = e => {
            if (e.type === 'deviceorientationabsolute') hasAbsolute = true;
            else if (hasAbsolute || !e.absolute) return; // relative readings are not tied to north
            const h = Number.isFinite(e.webkitCompassHeading) ? e.webkitCompassHeading : W.compassFromOrientation(e.alpha, e.beta, e.gamma, screenAngle());
            if (h !== null) onHeading(h);
        };
        return {
            start() { target?.addEventListener('deviceorientationabsolute', handler, true); target?.addEventListener('deviceorientation', handler, true); },
            stop() { target?.removeEventListener('deviceorientationabsolute', handler, true); target?.removeEventListener('deviceorientation', handler, true); },
        };
    }

    /**
     * Runs a walk on the phone: location + compass -> tracker -> display/speech callbacks.
     * onUpdate receives { status, instruction, distanceToManeuver, remainingMeters, arrowAngle,
     *   orientation, locationLabel, route }. arrowAngle is null when heading is unreliable;
     *   keep the written instruction visible in that case.
     */
    function createWalkSession({ region, destination, onUpdate = () => {}, onSpeak = () => {}, onError = () => {}, geolocation, compassTarget, now = () => Date.now() }) {
        W.validateDestination(destination);
        const fusion = new W.HeadingFusion({ declination: region.declination });
        let tracker = null, lastState = null;
        const render = () => {
            if (!lastState) return;
            const orientation = fusion.read(now());
            onUpdate({ ...lastState, orientation, arrowAngle: W.arrowAngle(lastState.targetBearing, orientation.preferred) });
        };
        const location = createLocationSession({
            geolocation, now, onError,
            onReading: ({ location: loc }) => {
                fusion.updateLocation(loc);
                if (!tracker) {
                    try {
                        const r = W.route(region, loc, destination, { destination });
                        tracker = new W.WalkTracker(r, {
                            reroute: from => W.route(region, from, destination, { destination }),
                            onEvent: ev => { if (ev.speak) onSpeak(ev.speak); if (ev.type === 'arrived') onSpeak(ev.instruction); if (ev.type === 'arrived') stop(); },
                        });
                    } catch (error) { onError({ code: error.code || 'route-failed', message: error.message }); return; }
                }
                lastState = tracker.update(loc, now());
                render();
            },
        });
        const compass = createCompass({ target: compassTarget, onHeading: h => { fusion.updateCompass(h, now()); render(); } });
        function stop() { location.stop(); compass.stop(); }
        return {
            start() { compass.start(); return location.start('walk'); },
            // Manual start keeps compass guidance available without requesting GPS permission.
            // The user supplies the starting coordinates explicitly.
            startManual() { compass.start(); location.stop(); return true; },
            stop,
            setManualStart: p => location.setManualStart(p),
            get tracker() { return tracker; },
        };
    }

    /**
     * Loads a walking package shipped inside the app (www/regions/<id>.walk.json).
     * The file is served from the APK, so this works in airplane mode.
     */
    async function loadBundledRegion(id, fetcher = globalThis.fetch) {
        if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Invalid region id.');
        const res = await fetcher(`regions/${id}.walk.json`);
        if (!res.ok) throw new Error(`The ${id} walking map is not installed in this build.`);
        return W.loadRegion(await res.json());
    }

    return { createLocationSession, createCompass, createWalkSession, loadBundledRegion };
});
