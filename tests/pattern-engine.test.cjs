'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

// src/ is an ES-module folder; the app loads pattern-engine.js as a classic script.
function loadEngine() {
    const mod = { exports: {} };
    const code = fs.readFileSync(path.join(__dirname, '../src/pattern-engine.js'), 'utf8');
    new Function('module', code)(mod);
    return mod.exports;
}
const { createPatternEngine, commandToTask, summarize } = loadEngine();
const ENGINE_PY = path.join(__dirname, '../python/pattern_team.py');
const SAMPLE = [
    '+ walk before work, smooth meeting', '+ walk in the morning, productive', '+ short walk after lunch',
    '- skipped my walk, stressed', '- stayed up late, tired', '- stayed up late again, missed alarm',
    '+ walk with the dog', '- no walk, rushed all day', '+ early walk then coffee', '- coffee only, rushed'
].join('\n') + '\n';

function memoryStorage() {
    const map = new Map();
    return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) };
}

// Runs the real Python engine the same way Pyodide would: through pattern_team.run_for_app.
function realPython(argsJson, filesJson) {
    const script = 'import json, sys, importlib.util\n' +
        'spec = importlib.util.spec_from_file_location("pattern_team", sys.argv[1])\n' +
        'pt = importlib.util.module_from_spec(spec); spec.loader.exec_module(pt)\n' +
        'out, files = pt.run_for_app(json.loads(sys.argv[2]), json.loads(sys.argv[3]))\n' +
        'print(json.dumps({"output": out, "files": files}))';
    return execFileSync('python3', ['-c', script, ENGINE_PY, argsJson, filesJson], {encoding: 'utf8'}).trim();
}

function fakePyodideRoot() {
    const globals = new Map();
    const root = globalThis;
    root.loadPyodide = async () => ({
        FS: { writeFile: () => {} },
        globals: { set: (k, v) => globals.set(k, v) },
        runPython: code => code.includes('run_for_app')
            ? realPython(globals.get('word_args_json'), globals.get('word_files_json')) : undefined
    });
    return () => { delete root.loadPyodide; };
}

const okFetch = async url => ({ ok: true, text: async () => 'source', url });

test('plain language becomes reasoning tasks, and other commands are left alone', () => {
    assert.deepEqual(commandToTask('Should I walk or drive to work'), {kind: 'decide', question: 'Should I walk or drive to work?'});
    assert.deepEqual(commandToTask('What comes after 2, 4, 8?'), {kind: 'decide', question: 'What comes after 2, 4, 8?'});
    assert.deepEqual(commandToTask('Is the lamp left of the door?'), {kind: 'decide', question: 'Is the lamp left of the door?'});
    assert.deepEqual(commandToTask('Remember the desk is 2 m left of the door.'), {kind: 'fact', text: 'the desk is 2 m left of the door'});
    assert.deepEqual(commandToTask('Record: walked before work went well'), {kind: 'record', line: '+ walked before work'});
    assert.deepEqual(commandToTask('record - stayed up late'), {kind: 'record', line: '- stayed up late'});
    assert.deepEqual(commandToTask('That went badly'), {kind: 'record-last', outcome: '-'});
    assert.deepEqual(commandToTask('Train perspectives'), {kind: 'train'});
    assert.deepEqual(commandToTask('What have you learned?'), {kind: 'guide'});
    for (const other of ['Open camera', 'Hello', 'Show diagnostics', 'Flashlight on', 'Remember to buy milk', 'Is it raining?']) {
        assert.equal(commandToTask(other), null, other);
    }
});

test('nothing is downloaded without permission, and the owner is told how to turn it on', async () => {
    let scripts = 0;
    const engine = createPatternEngine({storage: memoryStorage(), fetch: okFetch, settings: () => ({}),
        loadScript: async () => { scripts++; }});
    await assert.rejects(engine.handle({kind: 'decide', question: 'Should I walk?'}), /allow the Python download/);
    assert.equal(scripts, 0);
});

test('on the phone: Pyodide runs the real engine, and files persist between commands', async () => {
    const restore = fakePyodideRoot();
    try {
        const storage = memoryStorage();
        let scripts = 0;
        const engine = createPatternEngine({storage, fetch: okFetch, settings: () => ({allowDownload: true}),
            loadScript: async () => { scripts++; }});
        for (const line of SAMPLE.trim().split('\n')) await engine.handle({kind: 'record', line});
        assert.equal(engine.files()['experiences.txt'].trim().split('\n').length, 10);
        const answer = await engine.handle({kind: 'decide', question: 'Should I skip my walk?'});
        assert.match(answer.summary, /^NO/);
        assert.match(answer.output, /REASONING TREE/);
        const verified = await engine.handle({kind: 'record-last', outcome: '-'});
        assert.match(verified.summary, /RIGHT/);
        const fact = await engine.handle({kind: 'fact', text: 'The desk is 2 m left of the door'});
        assert.match(fact.summary, /Noted/);
        const spatial = await engine.handle({kind: 'decide', question: 'Is the desk left of the door?'});
        assert.match(spatial.summary, /^YES/);
        const trained = await engine.handle({kind: 'train'});
        assert.match(trained.summary, /Panel accuracy/);
        assert.equal(scripts, 0, 'loadPyodide was already present, so no script download was needed');
        assert.ok(JSON.parse(engine.files()['memory.json']).policy, 'trained policy saved');
    } finally { restore(); }
});

test('falls back to the server when Python cannot load on the phone', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({url, init});
        return { ok: true, status: 200, json: async () => ({output: 'DECISION: YES — “walk” fits.\n   Confidence: high', files: {'memory.json': '{}'}}) };
    };
    const engine = createPatternEngine({storage: memoryStorage(), fetch: fetchImpl,
        settings: () => ({allowDownload: true, serverUrl: 'http://pc.local:8765/', token: 'secret-token-123'}),
        loadScript: async () => { throw new Error('offline'); }});
    const answer = await engine.handle({kind: 'decide', question: 'Should I walk?'});
    assert.equal(answer.summary, 'YES — “walk” fits. Confidence: high.');
    const post = calls.find(c => c.url.endsWith('/run'));
    assert.equal(post.url, 'http://pc.local:8765/run');
    assert.equal(post.init.headers['X-Word-Token'], 'secret-token-123');
    assert.deepEqual(JSON.parse(post.init.body).args.slice(0, 2), ['decide', 'Should I walk?']);
});

test('a wrong server token gives a clear message', async () => {
    const engine = createPatternEngine({storage: memoryStorage(),
        fetch: async () => ({ok: false, status: 401, json: async () => ({error: 'Wrong or missing token.'})}),
        settings: () => ({serverUrl: 'http://pc.local:8765', token: 'nope'})});
    await assert.rejects(engine.handle({kind: 'decide', question: 'Should I walk?'}), /rejected the token/);
});

test('the real reasoning server answers the app end to end', async t => {
    const port = 18765 + Math.floor(Math.random() * 1000);
    const server = spawn('python3', [path.join(__dirname, '../tools/pattern_server.py'), '--token', 'test-token-123456', '--port', String(port)],
        {stdio: ['ignore', 'pipe', 'pipe']});
    t.after(() => server.kill());
    await new Promise((resolve, reject) => {
        server.stdout.on('data', d => { if (String(d).includes('reasoning server')) resolve(); });
        server.on('exit', code => reject(new Error('server exited ' + code)));
        setTimeout(() => reject(new Error('server did not start')), 8000).unref();
    });
    const storage = memoryStorage();
    const engine = createPatternEngine({storage, fetch,
        settings: () => ({serverUrl: 'http://127.0.0.1:' + port, token: 'test-token-123456', prefer: 'server'})});
    for (const line of SAMPLE.trim().split('\n').slice(0, 6)) await engine.handle({kind: 'record', line});
    const answer = await engine.handle({kind: 'decide', question: 'What comes after 3, 6, 9?'});
    assert.match(answer.summary, /next number is 12/);
    const walk = await engine.handle({kind: 'decide', question: 'Should I walk before work?'});
    assert.match(walk.summary, /^YES/);
    const bad = createPatternEngine({storage: memoryStorage(), fetch,
        settings: () => ({serverUrl: 'http://127.0.0.1:' + port, token: 'wrong-token-000000'})});
    await assert.rejects(bad.handle({kind: 'decide', question: 'Should I walk?'}), /rejected the token/);
});

test('summaries lead with the decision', () => {
    assert.equal(summarize('QUESTION: x\n\nDECISION: NO — “late nights” fits what has gone badly.\n   Confidence: medium (x)'),
        'NO — “late nights” fits what has gone badly. Confidence: medium (x).');
});

test('turning Online Functions off blocks both Python download and reasoning server', async () => {
    let contacted = 0;
    const engine = createPatternEngine({
        storage: memoryStorage(),
        fetch: async () => { contacted++; throw new Error('network attempted'); },
        loadScript: async () => { contacted++; throw new Error('download attempted'); },
        settings: () => ({allowDownload: true, serverUrl: 'https://example.invalid', networkEnabled: false})
    });
    await assert.rejects(engine.handle({kind: 'decide', question: 'Should I walk?'}), /current Offline Reasoning and Online Functions settings/);
    assert.equal(contacted, 0);
    assert.match((await engine.handle({kind: 'fact', text: 'Desk is left of the door'})).output, /Noted/);
});


// Regression guard for low-memory Android devices with an explicitly configured reasoning server.
test('a configured reasoning server is used without starting the heavy on-device Python runtime', async () => {
    let pythonLoads = 0;
    const engine = createPatternEngine({
        storage: memoryStorage(),
        fetch: async () => { throw new Error('server unavailable'); },
        settings: () => ({
            allowDownload: true,
            serverUrl: 'https://reasoning.example.test',
            token: 'test-token-123456',
            deviceEnabled: true,
            networkEnabled: true
        }),
        loadScript: async () => { pythonLoads++; }
    });
    await assert.rejects(
        engine.handle({kind: 'decide', question: 'Should I walk?'}),
        /reasoning server could not be reached/
    );
    assert.equal(pythonLoads, 0, 'must not load Pyodide as a crash-prone fallback on the phone');
});
