// The Word reasoning engine bridge.
// Runs python/pattern_team.py (five perspectives, tree-of-thought decisions, spatial reasoning,
// training with the solo bonus) from inside the app, in one of two ways:
//   device: Pyodide (Python compiled for the browser) downloaded from a CDN with the owner's
//           permission; everything then runs on the phone and nothing leaves it.
//   server: a computer or cloud machine the owner runs tools/pattern_server.py on, protected by a token.
// The engine's three small files (experiences, memory, spatial facts) live in localStorage.
// Loaded as a classic script (window.PatternEngine); also usable from Node tests via module.exports.
(function (root) {
    'use strict';

    const STORAGE_KEY = 'the-word-reasoning-files-v1';
    const PYODIDE_INDEX = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
    const FILES = ['experiences.txt', 'memory.json', 'facts.txt'];
    const SPATIAL = /\b(left of|right of|north of|south of|east of|west of|north-?east of|north-?west of|south-?east of|south-?west of|above|below|behind|in front of|under|underneath|beneath|on top of|next to|beside)\b/i;

    class ReasoningUnavailable extends Error {}

    function clean(text) {
        return String(text || '').trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
    }

    // Plain language -> engine task. Returns null when the command is not for the reasoning engine.
    function commandToTask(command) {
        const text = clean(command);
        const low = text.toLowerCase().replace(/[.!?]+$/, '');
        let m;
        if (/^(?:reasoning|engine|python) status$/.test(low)) return {kind: 'status'};
        if (/^(?:train|retrain)(?: (?:your|the|my))?(?: perspectives| reasoning| engine)?$/.test(low)) return {kind: 'train'};
        if (/^(?:what have you learned|what did you learn|show guidance|give me guidance|guidance)$/.test(low)) return {kind: 'guide'};
        if ((m = low.match(/^(?:that|it) went (well|great|good|fine|badly|bad|poorly|terribly)$/))) {
            return {kind: 'record-last', outcome: /^(well|great|good|fine)$/.test(m[1]) ? '+' : '-'};
        }
        if ((m = text.match(/^(?:record|log)\s*:?\s*([+-]\s*.+)$/i))) return {kind: 'record', line: m[1].replace(/^([+-])\s*/, '$1 ')};
        if ((m = text.match(/^(?:record|remember|log|note)(?: that)?:?\s+(.+?)\s+went (well|great|good|fine|badly|bad|poorly|terribly)$/i))) {
            return {kind: 'record', line: (/^(well|great|good|fine)$/i.test(m[2]) ? '+ ' : '- ') + m[1]};
        }
        if ((m = text.match(/^(?:remember|note|fact)(?: that)?:?\s+(.+)$/i)) && SPATIAL.test(m[1]) && !/\?$/.test(m[1])) {
            return {kind: 'fact', text: m[1].replace(/[.]+$/, '')};
        }
        const question = text.replace(/\s*\?*$/, '?');
        if (/^(?:should (?:i|we)|would it be better|is it better|which is better|what comes (?:after|next)|where is|where's|how far)\b/i.test(low)) {
            return {kind: 'decide', question};
        }
        if (/^(?:is|are) .+/.test(low) && SPATIAL.test(low)) return {kind: 'decide', question};
        return null;
    }

    function summarize(output) {
        const lines = String(output || '').split('\n').map(l => l.trim());
        const decisions = lines.filter(l => l.startsWith('DECISION:')).map(l => l.slice(9).trim());
        const conf = lines.find(l => l.startsWith('Confidence:'));
        if (decisions.length) return decisions.join(' ') + (conf ? ' ' + conf + '.' : '');
        const firstReal = lines.find(l => l && !/^[=#─└├│]/.test(l));
        return firstReal || 'Done.';
    }

    function createPatternEngine(options = {}) {
        const storage = options.storage;
        const fetchImpl = options.fetch || (typeof fetch === 'function' ? fetch.bind(root) : null);
        const settings = options.settings || (() => ({}));
        const loadScript = options.loadScript;
        const pythonSource = options.pythonSourceUrl || 'python/pattern_team.py';
        const pyodideIndex = options.pyodideIndexUrl || PYODIDE_INDEX;
        async function boundedFetch(url,init,read,ms=20000) {
            const controller = typeof AbortController === 'function' ? new AbortController() : null;
            const work = async () => {
                const response = await fetchImpl(url,{...init,...(controller?{signal:controller.signal}:{})});
                return read(response);
            };
            if (root.WordSafety) return root.WordSafety.call('Network request',work,ms,{onTimeout:()=>controller?.abort()});
            return work();
        }
        let pyodide = null;
        let pyodideLoading = null;

        function readState() {
            try {
                const v = JSON.parse(storage?.getItem(STORAGE_KEY) || '{}');
                return {files: v.files && typeof v.files === 'object' ? v.files : {}, lastDecision: v.lastDecision || null};
            } catch { return {files: {}, lastDecision: null}; }
        }
        function writeState(state) {
            try { storage?.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage full or blocked */ }
        }

        async function loadDevicePython() {
            if (settings().deviceEnabled === false) throw new ReasoningUnavailable('Offline Reasoning is off');
            if (pyodide) return pyodide;
            if (settings().networkEnabled === false) throw new ReasoningUnavailable('Online Functions is off');
            if (!settings().allowDownload) throw new ReasoningUnavailable('Python download not allowed');
            if (!pyodideLoading) {
                pyodideLoading = (async () => {
                    if (typeof root.loadPyodide !== 'function') {
                        if (typeof loadScript !== 'function') throw new Error('This app cannot load scripts.');
                        await loadScript(pyodideIndex + 'pyodide.js');
                    }
                    const py = await root.loadPyodide({indexURL: pyodideIndex});
                    const source = await boundedFetch(pythonSource,{},async response=>{if (!response.ok) throw new Error('The reasoning engine file is missing from the app.');return response.text();});
                    py.FS.writeFile('/home/pyodide/pattern_team.py', source);
                    py.runPython("import sys\nsys.path.insert(0, '/home/pyodide')\nimport pattern_team");
                    pyodide = py;
                    return py;
                })();
                pyodideLoading.catch(() => { pyodideLoading = null; });
            }
            return pyodideLoading;
        }

        async function runOnDevice(args, files) {
            const py = await loadDevicePython();
            py.globals.set('word_args_json', JSON.stringify(args));
            py.globals.set('word_files_json', JSON.stringify(files));
            const result = py.runPython(
                'import json, pattern_team\n' +
                '_out, _files = pattern_team.run_for_app(json.loads(word_args_json), json.loads(word_files_json))\n' +
                'json.dumps({"output": _out, "files": _files})');
            return JSON.parse(result);
        }

        async function runOnServer(args, files) {
            const {serverUrl, token, networkEnabled} = settings();
            if (networkEnabled === false) throw new ReasoningUnavailable('Online Functions is off');
            if (!serverUrl) throw new ReasoningUnavailable('No server set');
            if (!fetchImpl) throw new Error('This app cannot reach a server.');
            const url = serverUrl.replace(/\/+$/, '') + '/run';
            let response, data;
            try {
                ({response,data}=await boundedFetch(url, {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json', 'X-Word-Token': token || ''},
                    body: JSON.stringify({args, files})
                },async response=>{let data={};try{data=await response.json();}catch{}return {response,data};}));
            } catch {
                throw new Error('The reasoning server could not be reached at ' + serverUrl + '.');
            }
            if (response.status === 401) throw new Error('The reasoning server rejected the token. Check it in Permissions & controls.');
            if (!response.ok) throw new Error(data.error || ('The reasoning server answered with an error (' + response.status + ').'));
            return data;
        }

        async function run(args) {
            const state = readState();
            const files = {};
            for (const name of FILES) if (typeof state.files[name] === 'string') files[name] = state.files[name];
            const s = settings();
            const serverConfigured = typeof s.serverUrl === 'string' && s.serverUrl.trim().length > 0;
            // On constrained Android devices, never initialize Pyodide as an automatic fallback
            // after a configured server fails: loading its runtime can exhaust WebView memory
            // and terminate the entire app. Server-first is also the least-surprise behavior
            // when the owner has explicitly entered a server URL. Device-first remains available
            // when explicitly selected, or when no server is configured.
            const order = serverConfigured && s.prefer !== 'device'
                ? [['server', runOnServer]]
                : s.prefer === 'server'
                    ? [['server', runOnServer], ['device', runOnDevice]]
                    : [['device', runOnDevice], ['server', runOnServer]];
            const problems = [];
            for (const [via, runner] of order) {
                try {
                    const result = await runner(args, files);
                    const next = readState();
                    for (const name of FILES) {
                        if (typeof result.files?.[name] === 'string') next.files[name] = result.files[name];
                    }
                    writeState(next);
                    return {output: String(result.output || ''), via};
                } catch (error) {
                    if (!(error instanceof ReasoningUnavailable)) problems.push(error.message || String(error));
                }
            }
            if (problems.length) throw new Error(problems.join(' '));
            if (s.networkEnabled === false || s.deviceEnabled === false) {
                throw new Error('No reasoning engine is available under the current Offline Reasoning and Online Functions settings.');
            }
            throw new Error('The reasoning engine needs Python. In Permissions & controls, allow the Python download ' +
                '(about 10 MB, from cdn.jsdelivr.net) or add a reasoning server you run.');
        }

        function filesArgs(state) {
            const args = [];
            if (state.files['experiences.txt']?.trim()) args.push('--experiences', 'experiences.txt');
            args.push('--memory', 'memory.json');
            if (state.files['facts.txt']?.trim()) args.push('--facts', 'facts.txt');
            return args;
        }

        function experienceCount(state) {
            return (state.files['experiences.txt'] || '').split('\n').filter(l => l.trim() && !l.startsWith('#')).length;
        }

        async function handle(task) {
            const state = readState();
            if (task.kind === 'status') {
                const s = settings();
                const routes = [s.allowDownload ? 'on this phone (Python download allowed)' : null,
                    s.serverUrl ? 'on your server at ' + s.serverUrl : null].filter(Boolean);
                const facts = (state.files['facts.txt'] || '').split('\n').filter(l => l.trim()).length;
                const text = 'Reasoning engine: ' + (routes.length ? 'runs ' + routes.join(', then ') : 'not set up yet — allow the Python download or add a server in Permissions & controls') +
                    '.\nExperiences recorded: ' + experienceCount(state) + '. Spatial facts: ' + facts + '.' +
                    (pyodide ? '\nPython is loaded on this phone.' : '');
                return {output: text, summary: text};
            }
            if (task.kind === 'fact') {
                const next = readState();
                const facts = (next.files['facts.txt'] || '');
                next.files['facts.txt'] = facts + (facts && !facts.endsWith('\n') ? '\n' : '') + task.text + '\n';
                writeState(next);
                const text = 'Noted: ' + task.text + '. Ask me where things are, or how far apart.';
                return {output: text, summary: text};
            }
            if (task.kind === 'record-last') {
                if (!state.lastDecision?.chosen) {
                    const text = 'Ask me a question first, then tell me how it went.';
                    return {output: text, summary: text};
                }
                return handle({kind: 'record', line: task.outcome + ' ' + state.lastDecision.chosen});
            }
            if (task.kind === 'record') {
                const {output} = await run(['record', 'experiences.txt', task.line, '--memory', 'memory.json']);
                const verdict = output.split('\n').find(l => l.startsWith('Verifier:'));
                const summary = 'Recorded.' + (verdict ? ' ' + verdict.replace(/^Verifier:\s*/, '') : '');
                return {output, summary};
            }
            if (task.kind === 'train' || task.kind === 'guide') {
                const n = experienceCount(state);
                const needed = task.kind === 'train' ? 6 : 3;
                if (n < needed) {
                    const text = 'I need at least ' + needed + ' recorded experiences for that; I have ' + n +
                        '. Say things like “Record: walked before work went well.”';
                    return {output: text, summary: text};
                }
                const args = task.kind === 'train'
                    ? ['train', 'experiences.txt', '--memory', 'memory.json']
                    : ['guide', 'experiences.txt', '--memory', 'memory.json'];
                const {output} = await run(args);
                const summary = task.kind === 'train'
                    ? (output.split('\n').find(l => l.includes('Panel accuracy')) || 'Training finished.').trim()
                    : (output.split('\n').find(l => l.trim().startsWith('When your experiences')) || 'Guidance ready.').trim();
                return {output, summary};
            }
            if (task.kind === 'decide') {
                const {output} = await run(['decide', task.question, ...filesArgs(state)]);
                const chosen = output.match(/DECISION: (?:YES — |NO — )?“(.+?)”/);
                const next = readState();
                next.lastDecision = chosen ? {question: task.question, chosen: chosen[1]} : next.lastDecision;
                writeState(next);
                return {output, summary: summarize(output)};
            }
            throw new Error('Unknown reasoning task.');
        }

        return {
            handle,
            run,
            status: () => handle({kind: 'status'}),
            files: () => readState().files,
            get loaded() { return !!pyodide; }
        };
    }

    const api = {createPatternEngine, commandToTask, summarize, STORAGE_KEY, PYODIDE_INDEX};
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && typeof root === 'object') root.PatternEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
