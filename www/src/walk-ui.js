/* The Word offline walking: local map import, validation, search and on-device storage. */
(function (root, factory) {
    const core = root.WordWalk || (typeof module === 'object' && module.exports ? require('./walk-core.js') : null);
    const api = factory(core);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.WordWalkUI = api;
})(typeof self !== 'undefined' ? self : this, function (W) {
    'use strict';

    const MAX_FILE_BYTES = 55 * 1024 * 1024;
    const DB_NAME = 'the-word-offline-walking-v1';
    const DB_VERSION = 1;
    const STORE_NAME = 'regions';
    const ACTIVE_KEY = 'active';

    function validateFile(file, maxBytes = MAX_FILE_BYTES) {
        if (!file || typeof file.size !== 'number' || !Number.isFinite(file.size) || file.size <= 0) {
            throw new TypeError('Choose a non-empty .walk.json map file.');
        }
        if (file.size > maxBytes) {
            throw new RangeError('This map is larger than the 55 MB import limit. Choose a smaller region.');
        }
        if (typeof file.text !== 'function') {
            throw new TypeError('This browser cannot read the selected map file.');
        }
    }

    async function parseRegionBlob(blob, wordWalk = W, options = {}) {
        const maxBytes = options.maxBytes ?? MAX_FILE_BYTES;
        validateFile(blob, maxBytes);
        if (!wordWalk || typeof wordWalk.loadRegion !== 'function') {
            throw new Error('Offline walking is not available in this build.');
        }
        let text;
        try {
            text = await blob.text();
        } catch {
            throw new Error('The selected map file could not be read.');
        }
        let data;
        try {
            data = JSON.parse(text);
        } catch {
            throw new Error('The selected map is not valid JSON.');
        }
        if (!data || data.format !== wordWalk.GRAPH_FORMAT) {
            throw new Error('This file is not a supported Word walking map.');
        }
        let region;
        try {
            region = wordWalk.loadRegion(data);
        } catch (error) {
            throw new Error('The walking map is incomplete or invalid: ' + String(error?.message || error));
        }
        if (!region || !Number.isInteger(region.nodeCount) || region.nodeCount < 2 ||
            !Number.isInteger(region.edgeCount) || region.edgeCount < 1) {
            throw new Error('The walking map does not contain a usable path network.');
        }
        return {
            region,
            metadata: {
                id: String(region.id || 'local-region').slice(0, 80),
                name: String(region.name || region.id || 'Offline map').slice(0, 120),
                nodeCount: region.nodeCount,
                edgeCount: region.edgeCount,
                addressCount: region.addresses.length,
                placeCount: region.places.length,
                attribution: String(region.attribution || ''),
                fileBytes: blob.size,
            },
        };
    }

    async function loadRegionFile(file, wordWalk = W, options = {}) {
        validateFile(file, options.maxBytes ?? MAX_FILE_BYTES);
        return parseRegionBlob(file, wordWalk, options);
    }

    function openDatabase(indexedDBApi = globalThis.indexedDB) {
        if (!indexedDBApi || typeof indexedDBApi.open !== 'function') {
            return Promise.reject(new Error('On-device map storage is unavailable. You can still use the map until The Word closes.'));
        }
        return new Promise((resolve, reject) => {
            const request = indexedDBApi.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(new Error('The on-device map store could not be opened.'));
            request.onblocked = () => reject(new Error('The on-device map store is busy. Close another The Word window and try again.'));
        });
    }

    function transactionDone(transaction) {
        return new Promise((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(new Error('The on-device map change could not be saved.'));
            transaction.onabort = () => reject(new Error('The on-device map change was cancelled.'));
        });
    }

    function createRegionStore(indexedDBApi = globalThis.indexedDB) {
        async function save(file, metadata) {
            validateFile(file);
            const db = await openDatabase(indexedDBApi);
            try {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                const done = transactionDone(tx);
                const blob = file.slice ? file.slice(0, file.size, 'application/json') : file;
                tx.objectStore(STORE_NAME).put({
                    blob,
                    metadata: {
                        ...metadata,
                        savedAt: new Date().toISOString(),
                        fileName: String(file.name || 'offline-map.walk.json').slice(0, 160),
                    },
                }, ACTIVE_KEY);
                await done;
            } finally {
                db.close();
            }
        }

        async function get() {
            const db = await openDatabase(indexedDBApi);
            try {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const done = transactionDone(tx);
                const request = tx.objectStore(STORE_NAME).get(ACTIVE_KEY);
                const record = await new Promise((resolve, reject) => {
                    request.onsuccess = () => resolve(request.result || null);
                    request.onerror = () => reject(new Error('The saved offline map could not be read.'));
                });
                await done;
                return record;
            } finally {
                db.close();
            }
        }

        async function clear() {
            const db = await openDatabase(indexedDBApi);
            try {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                const done = transactionDone(tx);
                tx.objectStore(STORE_NAME).delete(ACTIVE_KEY);
                await done;
            } finally {
                db.close();
            }
        }

        return Object.freeze({ save, get, clear });
    }

    function searchDestinations(region, query, wordWalk = W, near = null, limit = 6) {
        if (!region) throw new Error('Load an offline map first.');
        const q = String(query || '').trim();
        if (q.length < 2) throw new Error('Enter at least two letters for an offline search.');
        const count = Number.isInteger(limit) ? Math.max(1, Math.min(10, limit)) : 6;
        return wordWalk.searchRegion(region, q, near, count);
    }

    function isDestination(value) {
        return !!value && typeof value.label === 'string' &&
            Number.isFinite(value.latitude) && Number.isFinite(value.longitude) &&
            Math.abs(value.latitude) <= 90 && Math.abs(value.longitude) <= 180;
    }

    return Object.freeze({
        MAX_FILE_BYTES, DB_NAME, STORE_NAME,
        validateFile, parseRegionBlob, loadRegionFile, createRegionStore,
        searchDestinations, isDestination,
    });
});
