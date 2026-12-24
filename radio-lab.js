"use strict";

const RadioLab = (() => {
    const maxCharacters = 256 * 1024;
    const maxReadings = 500;
    const sample = [
        {time: "2026-01-01T12:00:00Z", model: "Demo weather sensor", id: 7, channel: 1, temperature_C: 20.5},
        {time: "2026-01-01T12:00:00Z", model: "Demo weather sensor", id: 7, channel: 1, temperature_C: 20.5},
        {time: "2026-01-01T12:01:00Z", model: "Demo weather sensor", id: 7, channel: 1, temperature_C: 21}
    ];

    function parse(text) {
        if (!text.trim() || text.length > maxCharacters) {
            throw new Error("Enter readings under 256 KB.");
        }
        let input;
        try {
            input = JSON.parse(text);
        } catch {
            input = text.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
                try {
                    return JSON.parse(line);
                } catch {
                    throw new Error("Invalid JSON reading " + (index + 1) + ".");
                }
            });
        }
        const readings = Array.isArray(input) ? input : [input];
        if (readings.length < 1 || readings.length > maxReadings) {
            throw new Error("Enter between 1 and 500 readings.");
        }
        return readings.map((reading, index) => {
            if (!reading || typeof reading.model !== "string" || !reading.model.trim()
                || !Object.values(reading).every(value =>
                    value === null || ["string", "boolean"].includes(typeof value) || Number.isFinite(value))) {
                throw new Error("Reading " + (index + 1) + " needs a model name and plain JSON fields.");
            }
            return reading;
        });
    }

    function analyze(text) {
        const readings = parse(text);
        const events = [];
        const seen = new Map();
        readings.forEach((reading, index) => {
            // Without both source identity and time, identical values may be separate events.
            const identified = (typeof reading.id === "string" && reading.id.trim()) || Number.isFinite(reading.id);
            const timed = (typeof reading.time === "string" && reading.time.trim()) || Number.isFinite(reading.time);
            const fingerprint = identified && timed
                ? JSON.stringify(Object.keys(reading).sort().map(key => [key, reading[key]]))
                : null;
            if (fingerprint !== null && seen.has(fingerprint)) {
                seen.get(fingerprint).sourceRows.push(index + 1);
                return;
            }
            const event = {reading, sourceRows: [index + 1]};
            events.push(event);
            if (fingerprint !== null) seen.set(fingerprint, event);
        });

        const nodes = readings.map((_, index) => ({id: "reading-" + (index + 1), kind: "capture"}));
        const edges = [];
        events.forEach((event, index) => {
            const id = "event-" + (index + 1);
            nodes.push({id, kind: "persist"});
            for (const row of event.sourceRows) {
                edges.push({src: "reading-" + row, dst: id, reach: "local"});
            }
        });
        return {readings, events, shape: {id: "radio-import", nodes, edges, blobs: []}};
    }

    return {analyze, sample};
})();

if (typeof module !== "undefined") module.exports = RadioLab;

if (typeof document !== "undefined") {
    const input = document.getElementById("radio-input");
    const status = document.getElementById("radio-status");
    const output = document.getElementById("radio-result");
    const download = document.getElementById("radio-download");
    let result = null;

    function reset() {
        result = null;
        download.disabled = true;
        output.textContent = "";
        status.textContent = "";
    }

    input.addEventListener("input", reset);
    document.getElementById("radio-sample").onclick = () => {
        reset();
        input.value = RadioLab.sample.map(reading => JSON.stringify(reading)).join("\n");
    };
    document.getElementById("radio-analyze").onclick = () => {
        reset();
        try {
            result = RadioLab.analyze(input.value);
            const repeats = result.readings.length - result.events.length;
            status.textContent = result.readings.length + " readings, " + result.events.length
                + " event entries, " + repeats + " exact repeats grouped.";
            output.textContent = result.events.map(({reading, sourceRows}) =>
                (reading.time ?? "Time unavailable") + " · " + reading.model + " · source rows " + sourceRows.join(", ")
            ).join("\n");
            download.disabled = false;
        } catch (error) {
            status.textContent = error.message;
        }
    };
    download.onclick = () => {
        if (!result) return;
        const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], {type: "application/json"}));
        const link = document.createElement("a");
        link.href = url;
        link.download = "the-word-radio-analysis.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
}
