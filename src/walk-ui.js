(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module && module.exports) module.exports = api;
    if (root && typeof root === 'object') root.WordWalkUi = api;
    if (root.document) {
        const mount = () => {
            if (!root.WordWalk || !root.WordWalkLocation) return;
            try { api.mount(root.document, root.WordWalk, root.WordWalkLocation, root); }
            catch (error) {
                const status = root.document.getElementById('walking-status');
                if (status) status.textContent = error && error.message ? error.message : 'Offline walking could not start.';
            }
        };
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', mount, { once: true });
        else mount();
    }
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';
    const MAX_IMPORT_BYTES = 12 * 1024 * 1024;
    const DB_NAME = 'the-word-offline-walking';
    const DB_VERSION = 2;
    const STORE_META = 'region-meta';
    const STORE_DATA = 'region-data';

    function parseCoordinates(value) {
        const parts = String(value || '').split(',').map(part => part.trim());
        if (parts.length !== 2 || !parts.every(part => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(part))) return null;
        const latitude = Number(parts[0]), longitude = Number(parts[1]);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
            Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
        return { latitude, longitude };
    }

    function validateMapShape(data) {
        if (!data || typeof data !== 'object' || Array.isArray(data) ||
            data.format !== 'word-walk-graph/1') throw new Error('This is not a supported offline walking map.');
        if (!Array.isArray(data.nodes) || data.nodes.length < 4 || data.nodes.length % 2 !== 0 ||
            !Array.isArray(data.edges) || data.edges.length < 3 || data.edges.length % 3 !== 0) {
            throw new Error('The walking map has an invalid node or street-connection table.');
        }
        for (let i = 0; i < data.nodes.length; i += 2) {
            const latitude = data.nodes[i], longitude = data.nodes[i + 1];
            if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
                Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
                throw new Error('The walking map contains invalid coordinates.');
            }
        }
        if (!Array.isArray(data.names) || data.names.length < 1 ||
            data.edges.some(value => !Number.isSafeInteger(value) || value < 0)) {
            throw new Error('The walking map contains invalid street connections or names.');
        }
        const nodeCount = data.nodes.length / 2;
        if (data.edges.some((value, index) =>
            index % 3 === 2 ? value >= data.names.length : value >= nodeCount)) {
            throw new Error('The walking map references a missing street node or street name.');
        }
        for (const field of ['addresses', 'places']) {
            if (data[field] !== undefined && (!Array.isArray(data[field]) ||
                data[field].some(row => !Array.isArray(row) || row.length < 3 ||
                    typeof row[0] !== 'string' || !Number.isFinite(row[1]) ||
                    !Number.isFinite(row[2]) || Math.abs(row[1]) > 90 || Math.abs(row[2]) > 180))) {
                throw new Error('The walking map contains an invalid ' + field + ' index.');
            }
        }
        if (!data.region || typeof data.region.name !== 'string' || !data.region.name.trim()) {
            throw new Error('The walking map is missing its region name.');
        }
        return true;
    }

    function slug(value) {
        return String(value || 'offline-map').toLowerCase().replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '').slice(0, 48) || 'offline-map';
    }

    function createIndexedDbStore(indexedDB = globalThis.indexedDB) {
        if (!indexedDB || typeof indexedDB.open !== 'function') {
            throw new Error('Persistent offline map storage is unavailable in this browser.');
        }
        let dbPromise;
        function database() {
            if (!dbPromise) {
                dbPromise = new Promise((resolve, reject) => {
                    const request = indexedDB.open(DB_NAME, DB_VERSION);
                    request.onupgradeneeded = () => {
                        const db = request.result;
                        if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META, { keyPath: 'id' });
                        if (!db.objectStoreNames.contains(STORE_DATA)) db.createObjectStore(STORE_DATA, { keyPath: 'id' });
                    };
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error || new Error('Could not open offline map storage.'));
                    request.onblocked = () => reject(new Error('Offline map storage is busy in another app tab. Close the other tab and try again.'));
                });
            }
            return dbPromise;
        }
        function requestResult(request) {
            return new Promise((resolve, reject) => {
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error || new Error('Offline map storage request failed.'));
            });
        }
        return {
            async put(record) {
                const db = await database();
                const tx = db.transaction([STORE_META, STORE_DATA], 'readwrite');
                const done = new Promise((resolve, reject) => {
                    tx.oncomplete = resolve;
                    tx.onerror = () => reject(tx.error || new Error('Could not save this offline map.'));
                    tx.onabort = () => reject(tx.error || new Error('Offline map save was cancelled.'));
                });
                tx.objectStore(STORE_META).put({
                    id: record.id, name: record.name, importedAt: record.importedAt, bytes: record.bytes
                });
                tx.objectStore(STORE_DATA).put({ id: record.id, data: record.data });
                await done;
            },
            async get(id) {
                const db = await database();
                const tx = db.transaction([STORE_META, STORE_DATA], 'readonly');
                const metaRequest = tx.objectStore(STORE_META).get(id);
                const dataRequest = tx.objectStore(STORE_DATA).get(id);
                const results = await Promise.all([requestResult(metaRequest), requestResult(dataRequest)]);
                return results[0] && results[1] ? { ...results[0], data: results[1].data } : null;
            },
            async list() {
                const db = await database();
                const records = await requestResult(db.transaction(STORE_META, 'readonly').objectStore(STORE_META).getAll());
                return records.sort((a, b) => b.importedAt - a.importedAt);
            },
            async remove(id) {
                const db = await database();
                const tx = db.transaction([STORE_META, STORE_DATA], 'readwrite');
                const done = new Promise((resolve, reject) => {
                    tx.oncomplete = resolve;
                    tx.onerror = () => reject(tx.error || new Error('Could not remove this offline map.'));
                    tx.onabort = () => reject(tx.error || new Error('Offline map removal was cancelled.'));
                });
                tx.objectStore(STORE_META).delete(id);
                tx.objectStore(STORE_DATA).delete(id);
                await done;
            }
        };
    }

    function createController(options) {
        const WordWalk = options && options.WordWalk;
        const WordWalkLocation = options && options.WordWalkLocation;
        const storage = options && options.storage;
        const now = options && options.now || (() => Date.now());
        if (!WordWalk || !WordWalkLocation || !storage ||
            !['put', 'get', 'list', 'remove'].every(name => typeof storage[name] === 'function')) {
            throw new TypeError('Offline walking dependencies are incomplete.');
        }
        let activeRegion = null, activeMapId = null, walkSession = null, sequence = 0;
        const idFactory = options.makeId || (() => now().toString(36) + '-' + (++sequence).toString(36));

        async function importRegion(name, data, bytes = 0) {
            validateMapShape(data);
            const region = WordWalk.loadRegion(data);
            stop();
            const regionName = String(name || data.region.name).trim().slice(0, 100) || data.region.name;
            const id = slug(data.region.id || regionName) + '-' + idFactory();
            const record = { id, name: regionName, importedAt: now(), bytes, data };
            await storage.put(record);
            activeRegion = region;
            activeMapId = id;
            return { id, name: regionName, importedAt: record.importedAt, bytes };
        }

        async function listRegions() { return storage.list(); }

        async function selectRegion(id) {
            const record = await storage.get(id);
            if (!record) throw new Error('That offline map is no longer saved on this device.');
            validateMapShape(record.data);
            const region = WordWalk.loadRegion(record.data);
            stop();
            activeRegion = region;
            activeMapId = id;
            return { id: record.id, name: record.name, importedAt: record.importedAt, bytes: record.bytes };
        }

        function requireRegion() {
            if (!activeRegion) throw new Error('Import or select an offline walking map first.');
            return activeRegion;
        }

        function search(query, near) {
            const region = requireRegion();
            const term = String(query || '').trim();
            if (!term) return [];
            return WordWalk.searchRegion(region, term, near || null, 8);
        }

        function preview(start, destination) {
            const region = requireRegion();
            WordWalk.validateLocation({
                latitude: start.latitude, longitude: start.longitude,
                accuracy: Number.isFinite(start.accuracy) ? start.accuracy : 10,
                timestamp: Number.isFinite(start.timestamp) ? start.timestamp : now()
            });
            WordWalk.validateDestination(destination);
            return WordWalk.route(region, start, destination, { destination: destination });
        }

        function startLive(destination, handlers = {}) {
            const region = requireRegion();
            WordWalk.validateDestination(destination);
            stop();
            walkSession = WordWalkLocation.createWalkSession({
                region: region,
                destination: destination,
                onUpdate: state => { if (handlers.onUpdate) handlers.onUpdate(state); },
                onSpeak: message => { if (handlers.onSpeak) handlers.onSpeak(message); },
                onError: error => { if (handlers.onError) handlers.onError(error); }
            });
            const started = walkSession.start();
            if (!started) {
                walkSession.stop();
                walkSession = null;
            }
            return started;
        }

        function stop() {
            if (walkSession) {
                try { walkSession.stop(); } finally { walkSession = null; }
            }
        }

        async function removeRegion(id) {
            if (id === activeMapId) {
                stop();
                activeRegion = null;
                activeMapId = null;
            }
            await storage.remove(id);
            return storage.list();
        }

        return {
            importRegion, listRegions, selectRegion, search, preview, startLive, stop, removeRegion,
            get activeMapId() { return activeMapId; },
            get activeRegion() { return activeRegion; },
            get active() { return walkSession !== null; }
        };
    }

    function mount(doc, WordWalk, WordWalkLocation, host = globalThis) {
        const get = id => doc.getElementById(id);
        const ids = ['walking-map-file', 'walking-map-select', 'walking-map-status', 'walking-search-input',
            'walking-search-button', 'walking-results', 'walking-start-coordinates', 'walking-preview-button',
            'walking-live-button', 'walking-stop-button', 'walking-status', 'walking-instruction',
            'walking-distance', 'walking-directions', 'walking-remove-map', 'walking-map-attribution'];
        if (ids.some(id => !get(id))) return false;

        let controller, selectedDestination = null, lastRoute = null;
        const status = message => { get('walking-status').textContent = message; };
        const mapStatus = message => { get('walking-map-status').textContent = message; };
        function renderAttribution() {
            const attribution = controller.activeRegion && controller.activeRegion.attribution
                ? controller.activeRegion.attribution : '';
            get('walking-map-attribution').textContent = attribution;
        }
        try {
            const storage = createIndexedDbStore(host.indexedDB);
            controller = createController({ WordWalk: WordWalk, WordWalkLocation: WordWalkLocation, storage: storage });
        } catch (error) {
            mapStatus(error.message);
            return false;
        }

        function renderRoute(route) {
            lastRoute = route;
            const list = get('walking-directions');
            list.replaceChildren();
            for (const maneuver of route.maneuvers || []) {
                const item = doc.createElement('li');
                item.textContent = maneuver.instruction;
                list.appendChild(item);
            }
            get('walking-distance').textContent = route.distanceMeters + ' metres by walking paths';
        }

        function renderResults(results) {
            const holder = get('walking-results');
            holder.replaceChildren();
            if (!results.length) {
                const empty = doc.createElement('p');
                empty.className = 'hint';
                empty.textContent = 'No matching address, place, or street found in this offline map.';
                holder.appendChild(empty);
                return;
            }
            for (const destination of results) {
                const button = doc.createElement('button');
                button.type = 'button';
                button.className = 'walking-result';
                button.textContent = destination.label + ' · ' + (destination.kind || 'place');
                button.addEventListener('click', () => {
                    selectedDestination = destination;
                    get('walking-search-input').value = destination.label;
                    get('walking-start-coordinates').focus();
                    status('Destination selected: ' + destination.label + '. Choose a live walk or a manual route preview.');
                });
                holder.appendChild(button);
            }
        }

        async function refreshMaps(selectedId) {
            const maps = await controller.listRegions();
            const select = get('walking-map-select');
            select.replaceChildren();
            const placeholder = doc.createElement('option');
            placeholder.value = '';
            placeholder.textContent = maps.length ? 'Choose a saved offline map' : 'No offline maps saved';
            select.appendChild(placeholder);
            for (const map of maps) {
                const option = doc.createElement('option');
                option.value = map.id;
                option.textContent = map.name + ' (' + (map.bytes / 1024 / 1024).toFixed(1) + ' MB)';
                select.appendChild(option);
            }
            if (selectedId) {
                select.value = selectedId;
                await controller.selectRegion(selectedId);
                const map = maps.find(item => item.id === selectedId);
                mapStatus(map ? 'Loaded ' + map.name + '. Map data stays on this device and works offline.' : 'Offline map loaded.');
                renderAttribution();
            } else if (maps.length) {
                select.value = maps[0].id;
                await controller.selectRegion(maps[0].id);
                mapStatus('Loaded ' + maps[0].name + '. Map data stays on this device and works offline.');
                renderAttribution();
            } else {
                mapStatus('Choose a .walk.json map file to enable offline place search and walking routes.');
                renderAttribution();
            }
        }

        get('walking-map-file').addEventListener('change', async event => {
            const file = event.target.files && event.target.files[0];
            event.target.value = '';
            if (!file) return;
            if (file.size > MAX_IMPORT_BYTES) {
                mapStatus('This map is ' + (file.size / 1024 / 1024).toFixed(1) +
                    ' MB. This build limits imported maps to 12 MB until Galaxy A17 memory testing is complete.');
                return;
            }
            if (file.size === 0) { mapStatus('The selected map file is empty.'); return; }
            try {
                mapStatus('Checking the offline map…');
                const data = JSON.parse(await file.text());
                validateMapShape(data);
                const saved = await controller.importRegion(file.name.replace(/\.walk\.json$/i, ''), data, file.size);
                await refreshMaps(saved.id);
                mapStatus('Saved ' + saved.name + ' on this device. It is available without internet.');
            } catch (error) {
                mapStatus(error && error.message ? error.message : 'Could not import this offline walking map.');
            }
        });

        get('walking-map-select').addEventListener('change', async event => {
            const id = event.target.value;
            if (!id) return;
            try {
                const map = await controller.selectRegion(id);
                mapStatus('Loaded ' + map.name + '. Map data stays on this device and works offline.');
                renderAttribution();
                selectedDestination = null;
                renderResults([]);
                get('walking-directions').replaceChildren();
                get('walking-distance').textContent = '';
            } catch (error) { mapStatus(error.message); }
        });

        get('walking-remove-map').addEventListener('click', async () => {
            const id = get('walking-map-select').value;
            if (!id) { mapStatus('Choose a saved map to remove.'); return; }
            if (host.confirm && !host.confirm('Remove this offline walking map from this device?')) return;
            try {
                await controller.removeRegion(id);
                selectedDestination = null;
                lastRoute = null;
                await refreshMaps();
                get('walking-directions').replaceChildren();
                get('walking-distance').textContent = '';
                status('Saved offline map removed from this device.');
            } catch (error) { mapStatus(error.message); }
        });

        function findDestination() {
            try {
                const results = controller.search(get('walking-search-input').value);
                renderResults(results);
                status(results.length ? results.length + ' offline destination matches. Select one to continue.' : 'No offline destination matches.');
            } catch (error) { status(error.message); }
        }
        get('walking-search-button').addEventListener('click', findDestination);
        get('walking-search-input').addEventListener('keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); findDestination(); }
        });

        get('walking-preview-button').addEventListener('click', () => {
            if (!selectedDestination) { status('Search for and select a destination first.'); return; }
            const start = parseCoordinates(get('walking-start-coordinates').value);
            if (!start) { status('Enter a starting point as latitude, longitude for a manual preview.'); return; }
            try {
                controller.stop();
                const route = controller.preview({
                    latitude: start.latitude, longitude: start.longitude, accuracy: 10, timestamp: Date.now(), manual: true
                }, selectedDestination);
                renderRoute(route);
                status('Manual route preview only. It does not track your movement or replace live navigation.');
                get('walking-live-button').hidden = false;
                get('walking-stop-button').hidden = true;
            } catch (error) { status(error.message); }
        });

        get('walking-live-button').addEventListener('click', () => {
            if (!selectedDestination) { status('Search for and select a destination first.'); return; }
            try {
                const started = controller.startLive(selectedDestination, {
                    onUpdate(state) {
                        status(state.status.replace(/-/g, ' ') + ' · ' + (state.locationLabel || ''));
                        get('walking-instruction').textContent = state.instruction || 'Finding your walking route…';
                        get('walking-distance').textContent = state.remainingMeters + ' metres remaining · ' +
                            state.distanceToManeuver + ' metres to next instruction';
                        if (state.route && state.route !== lastRoute) renderRoute(state.route);
                    },
                    onSpeak(message) {
                        if (host.CustomEvent) host.dispatchEvent(new host.CustomEvent('theword:walk-instruction', { detail: { text: message } }));
                    },
                    onError(error) {
                        status(error && error.message ? error.message : 'Live walking navigation could not continue.');
                    }
                });
                if (!started) {
                    get('walking-stop-button').hidden = true;
                    status('Live location is unavailable. Allow location access or use the manual route preview.');
                    return;
                }
                get('walking-live-button').hidden = true;
                get('walking-stop-button').hidden = false;
                status('Waiting for a reliable live location fix…');
            } catch (error) { status(error.message); }
        });

        get('walking-stop-button').addEventListener('click', () => {
            controller.stop();
            get('walking-live-button').hidden = false;
            get('walking-stop-button').hidden = true;
            status('Walking session stopped.');
        });

        host.addEventListener && host.addEventListener('pagehide', () => controller.stop());
        refreshMaps().catch(error => mapStatus(error.message));
        return { controller: controller, refreshMaps: refreshMaps, dispose: () => controller.stop() };
    }

    return {
        MAX_IMPORT_BYTES: MAX_IMPORT_BYTES, parseCoordinates: parseCoordinates,
        validateMapShape: validateMapShape, createIndexedDbStore: createIndexedDbStore,
        createController: createController, mount: mount
    };
});
