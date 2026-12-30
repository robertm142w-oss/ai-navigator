const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function loadCommands(plugins = {}, storage = new Map(), reducedMotion = false, windowExtras = {}) {
    const html = readFileSync('index.html', 'utf8');
    const start = html.indexOf('        const commandInput');
    const helperStart = html.indexOf('        function checkIntegerDifference');
    const helperEnd = html.indexOf('        function checkMarkedExamples', helperStart);
    const prefsStart = html.indexOf('        const offlineReasoning');
    const prefsEnd = html.indexOf('        });', prefsStart) + '        });'.length;
    const checklistStart = html.indexOf('        function localChecklistRequest(');
    const checklistEnd = html.indexOf('        async function sendMessage(', checklistStart);
    assert.ok(checklistStart >= 0 && checklistEnd > checklistStart);
    const source = html.slice(checklistStart, checklistEnd) + html.slice(prefsStart, prefsEnd) + html.slice(helperStart, helperEnd) + html.slice(start, html.indexOf('</script>', start));
    const elements = new Map();
    const requests = [];
    const requestsText = [];
    let active = false;
    let shared;
    const context = vm.createContext({
        window: { Capacitor: { Plugins: plugins }, matchMedia: () => ({matches: reducedMotion}), ...windowExtras },
        navigator: { share: async payload => { shared = payload; } },
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value)
        },
        document: {
            body: { dataset: {} },
            getElementById(id) {
                if (!elements.has(id)) {
                    elements.set(id, {
                        checked: false, hidden: true, open: false, textContent: '', dataset: {},
                        addEventListener(event, handler) { this[event] = handler; },
                        scrollIntoView() {}, focus() {}, showModal() { this.open = true; }, setAttribute() {}
                    });
                }
                return elements.get(id);
            }
        },
        setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; },
        clearTimeout,
        lastAIRequestMs: 1250,
        watchId: null,
        parseDest: text => text === '45.52, -122.68',
        startTracking: async () => { active = true; },
        stopTracking: () => { active = false; },
        resetInference: () => {},
        cancelledMessage: 'AI stopped by owner.',
        sendMessage: async options => { requests.push(options.proposal); requestsText.push(options.request); }
    });
    vm.runInContext(source, context);
    const run = async command => {
        elements.get('aiPrompt').value = command;
        await vm.runInContext('runCommand()', context);
    };
    return { elements, requests, requestsText, run, theme: () => context.document.body.dataset.theme, body: () => context.document.body, active: () => active, shared: () => shared };
}

function emblemPointer(timeStamp, clientY = 100) {
    return { isPrimary: true, button: 0, pointerId: 1, clientX: 50, clientY, timeStamp };
}

test('the emblem tap starts and stops a speech session', async () => {
    const speech = Promise.withResolvers();
    const started = Promise.withResolvers();
    let listening = false;
    const { elements, requests } = loadCommands({WordVoice: {
        listen() {
            listening = true;
            started.resolve();
            return speech.promise;
        },
        async stop() {
            if (listening) speech.resolve({text: 'A cancelled command'});
        },
    }});
    const emblem = elements.get('word-emblem');
    emblem.pointerdown(emblemPointer(0));
    emblem.pointerup(emblemPointer(100));
    const initialTap = emblem.click({detail: 1});
    await started.promise;
    await emblem.click({detail: 1});
    await initialTap;
    assert.match(elements.get('aiStatus').textContent, /Listening stopped/);
    assert.deepEqual(requests, []);
});

test('holding the orb shows the task queue without starting the microphone', async () => {
    let listens = 0;
    const { elements } = loadCommands({WordVoice: {
        stop: async () => {},
        listen: async () => { listens++; return {text: 'Hello'}; },
    }});
    const emblem = elements.get('word-emblem');
    emblem.pointerdown(emblemPointer(0));
    emblem.pointerup(emblemPointer(650));
    await emblem.click({detail: 1});
    assert.equal(elements.get('queue-panel').open, true);
    assert.equal(elements.get('owner-settings').open, false);
    assert.equal(listens, 0);
});

test('swiping up spins once, opens controls instead of the microphone, and honors reduced motion', async () => {
    for (const reducedMotion of [false, true]) {
        let listens = 0;
        const { elements } = loadCommands({WordVoice: {
            stop: async () => {},
            listen: async () => { listens++; return {text: 'Hello'}; },
        }}, new Map(), reducedMotion);
        const emblem = elements.get('word-emblem');
        emblem.pointerdown(emblemPointer(0));
        emblem.pointermove(emblemPointer(80, 62));
        emblem.pointerup(emblemPointer(120, 38));
        await emblem.click({detail: 1});
        assert.equal(Object.hasOwn(emblem.dataset, 'spinning'), !reducedMotion);
        assert.equal(elements.get('owner-settings').open, true);
        assert.equal(listens, 0);
        emblem.animationend({animationName: 'arrow-tribute'});
        assert.equal(Object.hasOwn(emblem.dataset, 'spinning'), false);
    }
});

function swipeEmblem(emblem, dx, dy) {
    emblem.pointerdown({isPrimary: true, button: 0, pointerId: 1, clientX: 100, clientY: 100, timeStamp: 0});
    emblem.pointermove({isPrimary: true, button: 0, pointerId: 1, clientX: 100 + dx, clientY: 100 + dy, timeStamp: 60});
    return emblem.pointerup({isPrimary: true, button: 0, pointerId: 1, clientX: 100 + dx, clientY: 100 + dy, timeStamp: 120});
}

test('orb gestures replace the map, navigation, text box, share and wake buttons', async () => {
    let listens = 0;
    const { elements, active, shared, body } = loadCommands({WordVoice: {
        stop: async () => {},
        listen: async () => { listens++; return {text: 'Hello'}; },
    }});
    const emblem = elements.get('word-emblem');
    let started = 0;
    elements.set('start-btn', {click() { started++; }});
    swipeEmblem(emblem, -90, 0);
    assert.equal(elements.get('nav-panel').hidden, false);
    assert.equal(started, 0);
    swipeEmblem(emblem, -90, 0);
    assert.equal(started, 1);
    swipeEmblem(emblem, 0, 90);
    assert.equal(body().dataset.command, 'open');
    elements.get('response').textContent = 'A finished reply';
    const finger = (pointerId, isPrimary, timeStamp) => ({isPrimary, button: 0, pointerId, clientX: 100, clientY: 100, timeStamp});
    emblem.pointerdown(finger(1, true, 0));
    emblem.pointerdown(finger(2, false, 30));
    emblem.pointerup({...finger(2, false, 120), type: 'pointerup'});
    await emblem.pointerup({...finger(1, true, 140), type: 'pointerup'});
    await emblem.click({detail: 1});
    assert.equal(shared().text, 'A finished reply');
    await new Promise(resolve => setTimeout(resolve, 750));
    await swipeEmblem(emblem, 90, 0);
    assert.equal(listens, 1);
    assert.equal(active(), false);
});

test('wiggling the orb reveals the instructions without acting', async () => {
    let listens = 0;
    const { elements } = loadCommands({WordVoice: {
        stop: async () => {},
        listen: async () => { listens++; return {text: 'Hello'}; },
    }});
    const emblem = elements.get('word-emblem');
    const at = (clientX, timeStamp) => ({isPrimary: true, button: 0, pointerId: 1, clientX, clientY: 100, timeStamp});
    emblem.pointerdown(at(100, 0));
    [140, 60, 140, 60, 140].forEach((x, i) => emblem.pointermove(at(x, 80 * (i + 1))));
    emblem.pointerup({...at(140, 500), type: 'pointerup'});
    await emblem.click({detail: 1});
    assert.equal(elements.get('orb-help').hidden, false);
    assert.equal(elements.has('nav-panel'), false);
    assert.equal(listens, 0);
});

test('tapping the orb sends typed text instead of listening', async () => {
    let listens = 0;
    const { elements, requestsText } = loadCommands({WordVoice: {
        stop: async () => {},
        listen: async () => { listens++; return {text: 'Hello'}; },
    }});
    elements.get('aiPrompt').value = 'Hello';
    elements.get('word-emblem').pointerdown(emblemPointer(0));
    elements.get('word-emblem').pointerup(emblemPointer(100));
    await elements.get('word-emblem').click({detail: 1});
    assert.equal(listens, 0);
    assert.notEqual(elements.get('response').textContent, '');
});

test('appearance can be changed and restored without enabling AI', () => {
    const storage = new Map([['the-word-appearance-v1', 'unknown']]);
    const app = loadCommands({}, storage);
    assert.equal(app.theme(), 'forest');
    const appearance = app.elements.get('appearance-theme');
    appearance.value = 'midnight';
    appearance.change();
    assert.equal(app.theme(), 'midnight');
    assert.equal(loadCommands({}, storage).theme(), 'midnight');
    assert.deepEqual(app.requests, []);
});

test('local commands and coordinate navigation route ahead of the model', async () => {
    const { elements, requests, run, active } = loadCommands();
    await run('Open settings');
    assert.equal(elements.get('owner-settings').open, true);
    await run('Show task queue');
    assert.equal(elements.get('queue-panel').open, true);
    await run('Reflect on a conversation');
    assert.match(elements.get('response').textContent, /someone else/);
    await run('Navigate to 45.52 comma minus 122.68');
    assert.equal(active(), true);
    assert.equal(elements.get('nav-panel').hidden, false);
    assert.equal(elements.get('userInput').value, '45.52, -122.68');
    await run('Stop navigation');
    assert.equal(active(), false);
    assert.deepEqual(requests, []);
    await run('Propose an improvement: shorten the task summaries');
    await run('Tell me a story');
    assert.deepEqual(requests, [true, false]);
});

test('sharing requires a separate tap on the system share button', async () => {
    const { elements, run, shared } = loadCommands();
    await run('Reflect on a conversation');
    await run('Share reply');
    assert.equal(shared(), undefined);
    await elements.get('share-reply').click();
    assert.equal(shared().title, 'The Word');
    assert.match(shared().text, /conversation/);
    assert.equal(elements.get('share-reply').hidden, true);
});

test('a successful spoken command submits directly and can read the reply aloud', async () => {
    let spoken;
    const { elements, requests } = loadCommands({
        WordVoice: {
            stop: async () => {},
            listen: async () => ({ text: 'Hello' }),
            speak: async ({ text }) => { spoken = text; }
        }
    });
    elements.get('speech-enable').checked = true;
    await elements.get('mic-btn').click();
    assert.equal(elements.get('aiPrompt').value, 'Hello');
    assert.match(elements.get('response').textContent, /^Hello/);
    assert.match(spoken, /^Hello/);
    assert.deepEqual(requests, []);
});

test('camera and flashlight commands route directly to the device bridge', async () => {
    const actions = [];
    const { run, requests } = loadCommands({
        WordDevice: {
            openCamera: async () => { actions.push('camera'); },
            setTorch: async ({ enabled }) => { actions.push(enabled); }
        }
    });
    await run('Open camera');
    await run('Turn on flashlight');
    await run('Flashlight off');
    await run('Open my flashlight');
    await run('Can you turn my flashlight off, please?');
    assert.deepEqual(actions, ['camera', true, false, true, false]);
    assert.deepEqual(requests, []);
});

test('a missing flashlight bridge returns a local reply without starting Commander', async () => {
    const { elements, requests, run } = loadCommands();
    await run('Open my flashlight');
    assert.match(elements.get('response').textContent, /Flashlight control is unavailable/);
    assert.deepEqual(requests, []);
});

test('improve yourself sends a bounded core-improvement request to proposal mode', async () => {
    const { requests, requestsText, run } = loadCommands();
    await run('Improve yourself');
    assert.deepEqual(requests, [true]);
    assert.match(requestsText[0], /one small improvement/);
    assert.match(requestsText[0], /keep approval controls intact/);
});

test('integer difference checks give exact results without starting AI', async () => {
    const { elements, requests, run } = loadCommands();
    const examples = [
        ['Check the difference between 10 and 7 is 9', /^Incorrect.*= 3/],
        ['Difference between -5 and 2 equals 7', /^Correct.*= 7/],
        ['Calculate the difference between 2 and -5', /= 7/],
        ['What is the difference between -4 and -4?', /= 0/],
        ['Difference between 9007199254740993 and 0', /= 9007199254740993/],
        ['Difference between 1.5 and 0', /Use two integers/]
    ];
    for (const [command, response] of examples) {
        await run(command);
        assert.match(elements.get('response').textContent, response);
    }
    assert.deepEqual(requests, []);
});

test('calendar commands open an editor with just the user-supplied title', async () => {
    const drafts = [];
    const { elements, requests, run } = loadCommands({
        WordDevice: { draftCalendarEvent: async ({title}) => { drafts.push(title); } }
    });
    await run('Draft calendar event: Call Robert');
    assert.deepEqual(drafts, ['Call Robert']);
    assert.match(elements.get('response').textContent, /Choose the date and time/);
    await run('Draft calendar event for ' + 'x'.repeat(121));
    assert.deepEqual(drafts, ['Call Robert']);
    assert.match(elements.get('response').textContent, /up to 120 characters/);
    assert.deepEqual(requests, []);
});

test('diagnostics show native memory pressure separately from elapsed AI request time', async () => {
    const { elements, requests, run } = loadCommands({
        WordDevice: { memoryStatus: async () => ({
            lowMemory: true,
            lastExitReason: 'Android recorded an app crash',
            lastExitTime: 1795835857000
        }) }
    });
    await run('Show diagnostics');
    assert.match(elements.get('response').textContent, /Android reports memory pressure/);
    assert.match(elements.get('response').textContent, /Last AI request time: 1.3 s/);
    assert.match(elements.get('response').textContent, /Most recent recorded app process exit: Android recorded an app crash at/);
    assert.deepEqual(requests, []);
});

test('wake phrase test only dispatches commands addressed to The Word', async () => {
    const speech = ['Open camera', 'Hey The Word, open camera', 'Hey The Word', 'Open camera'];
    let opens = 0;
    const { elements } = loadCommands({
        WordVoice: { stop: async () => {}, listen: async () => ({text: speech.shift()}) },
        WordDevice: { openCamera: async () => { opens++; } }
    });
    await elements.get('wake-test').click();
    assert.equal(opens, 0);
    assert.match(elements.get('aiStatus').textContent, /at the start/);
    await elements.get('wake-test').click();
    await elements.get('wake-test').click();
    assert.equal(opens, 2);
    assert.equal(elements.get('wake-stop').hidden, true);
});


test('low-light requests offer the flashlight and require a matching confirmation', async () => {
    const actions = [];
    const {run, elements, requests} = loadCommands({
        WordDevice: {setTorch: async ({enabled}) => actions.push(enabled)}
    });

    await run('It’s too dark in here');
    assert.match(elements.get('response').textContent, /Want me to turn on the flashlight/);
    assert.deepEqual(actions, []);
    assert.deepEqual(requests, []);
    await run('Yes, please');
    assert.deepEqual(actions, [true]);

    await run("I can't see where I'm going");
    await run('No thanks');
    await run('Yes');
    await run('This photo is too dark');
    await run('Yes');
    assert.deepEqual(actions, [true]);
});

test('transcript review lets the user correct speech before sending', async () => {
    const { elements, requests } = loadCommands({
        WordVoice: { stop: async () => {}, listen: async () => ({ text: 'Open camera' }) }
    });
    elements.get('review-speech').checked = true;
    await elements.get('mic-btn').click();
    assert.equal(elements.get('aiPrompt').value, 'Open camera');
    assert.equal(elements.get('response').textContent, '');
    elements.get('aiPrompt').value = 'Hello';
    await elements.get('aiSend').click();
    assert.match(elements.get('response').textContent, /^Hello/);
    assert.deepEqual(requests, []);
});

test('bare flying statement requests clarification before using the model', async () => {
    const { run, elements, requests } = loadCommands();
    await run("I'm flyin'");
    assert.match(elements.get('response').textContent, /traveling by plane/);
    assert.deepEqual(requests, []);
});

test('reasoning questions go to the reasoning engine with the owner\'s settings, and other commands do not', async () => {
    const fs = require('node:fs');
    const mod = { exports: {} };
    new Function('module', fs.readFileSync('src/pattern-engine.js', 'utf8'))(mod);
    const handled = [];
    let seenSettings;
    const PatternEngine = {
        commandToTask: mod.exports.commandToTask,
        createPatternEngine: options => ({
            async handle(task) {
                handled.push(task);
                seenSettings = options.settings();
                return { output: 'DECISION: YES — “walk” fits.', summary: 'YES — “walk” fits.' };
            }
        })
    };
    const storage = new Map([['the-word-reasoning-settings-v1', JSON.stringify({allowDownload: true, serverUrl: 'javascript:alert(1)', token: 'k'})]]);
    const { run, elements, requests } = loadCommands({}, storage, false, { PatternEngine });
    await run('Should I walk or drive?');
    assert.deepEqual(handled, [{kind: 'decide', question: 'Should I walk or drive?'}]);
    assert.equal(elements.get('response').textContent, 'DECISION: YES — “walk” fits.');
    assert.equal(seenSettings.allowDownload, true);
    assert.equal(seenSettings.serverUrl, '', 'only http(s) server addresses are used');
    await run('Remember the desk is left of the door');
    assert.equal(handled[1].kind, 'fact');
    await run('Hello');
    assert.equal(handled.length, 2);
    assert.deepEqual(requests, []);
});

test('without the reasoning engine loaded, questions still reach the AI as before', async () => {
    const { run, requestsText } = loadCommands();
    await run('Should I walk or drive?');
    assert.deepEqual(requestsText, ['Should I walk or drive?']);
});

test('unwired command does not start the AI, and the next command works',async()=>{
    const guardCode=readFileSync('src/word-safety.js','utf8');
    const root={};vm.runInNewContext(guardCode,{window:root,setTimeout,clearTimeout});
    const {elements,requests,run}=loadCommands({},new Map(),false,{WordSafety:root.WordSafety});
    await run('Open hologram generator');
    assert.match(elements.get('response').textContent,/Not wired in this build yet/);
    assert.equal(requests.length,0);
    await run('Hello');
    assert.match(elements.get('response').textContent,/Hello/);
});
test('a rejected native camera call leaves the command router usable',async()=>{
    const plugins={WordDevice:{openCamera:async()=>{throw Error('Camera unavailable');}}};
    const root={Capacitor:{Plugins:plugins}};vm.runInNewContext(readFileSync('src/word-safety.js','utf8'),{window:root,setTimeout,clearTimeout});
    const {elements,run}=loadCommands(plugins,new Map(),false,{WordSafety:root.WordSafety});
    await run('Open camera');
    assert.match(elements.get('response').textContent,/Camera unavailable/);
    await run('Hello');
    assert.match(elements.get('response').textContent,/Hello/);
});

test('explicit checklist via command router stays local without a renderer', async () => {
    const {run, requests, elements} = loadCommands();
    await run('checklist: verify; reopen');
    assert.equal(requests.length, 0);
    assert.equal(elements.get('response').textContent, '☐ verify\n☐ reopen');
});
