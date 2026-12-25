// Assignment 011: local AI crash guard (WebView renderer killed while the model loads at 99-100%).
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');

const source = fs.readFileSync(process.argv[2] || __dirname + '/../index.html', 'utf8').match(/<script>([\s\S]*)<\/script>/)[1];
const script = new vm.Script(source);
const MARKER = 'the-word-local-ai-in-progress-v1';
const PAUSED = 'the-word-local-ai-paused-v1';

function element() {
  return {
    value: '', textContent: '', checked: false, hidden: false, disabled: false,
    dataset: {}, children: [], events: {},
    addEventListener(name, fn) { this.events[name] = fn; },
    append(value) { this.children.push(value); },
    replaceChildren() { this.children = []; },
    showModal() { this.open = true; },
  };
}

function launch(storage, navigator = {}, plugins = {}) {
  const elements = new Map();
  const workers = [];
  const get = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const env = vm.createContext({
    document: { getElementById: get, createElement: element, body: element() },
    window: { addEventListener() {}, Capacitor: { Plugins: plugins } },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, val) => storage.set(key, String(val)),
      removeItem: key => storage.delete(key),
    },
    navigator,
    Blob, URL,
    Worker: class { constructor() { this.posted = []; workers.push(this); } postMessage(m) { this.posted.push(m); } terminate() { this.terminated = true; } },
    setTimeout: () => 0,
    clearTimeout() {},
  });
  new vm.Script(fs.readFileSync(__dirname + "/../src/word-repair.js","utf8")).runInContext(env);
  new vm.Script(fs.readFileSync(__dirname + "/../src/word-cloud.js","utf8")).runInContext(env);
  script.runInContext(env);
  get('ownerEnable').checked = true;
  return {
    env, get, workers,
    ask: () => vm.runInContext("isolatedAsk('role', 'task', () => {})", env),
  };
}

test('successful reply clears the in-progress marker', async () => {
  const storage = new Map();
  const app = launch(storage);
  const pending = app.ask();
  assert.ok(storage.has(MARKER), 'marker set while model loads');
  app.workers[0].onmessage({data: {progress: 100}});
  app.workers[0].onmessage({data: {reply: 'Hello'}});
  assert.equal(await pending, 'Hello');
  assert.ok(!storage.has(MARKER));
  assert.ok(!storage.has(PAUSED));
});

test('a JavaScript-level model error clears the marker and does not pause', async () => {
  const storage = new Map();
  const app = launch(storage);
  const pending = app.ask();
  app.workers[0].onmessage({data: {error: 'Aborted(). Build with -sASSERTIONS for more info.'}});
  await assert.rejects(pending, /Aborted/);
  assert.ok(!storage.has(MARKER));
  assert.ok(!launch(storage).env.localAIPaused());
});

test('app killed at 99-100% pauses local AI on the next launch instead of crashing again', async () => {
  const storage = new Map();
  const first = launch(storage);
  first.ask();                                   // never settles: simulates renderer/process death
  first.workers[0].onmessage({data: {progress: 99}});
  first.workers[0].onmessage({data: {progress: 100}});
  assert.ok(storage.has(MARKER));

  const second = launch(storage);                // relaunch after the crash
  assert.ok(!storage.has(MARKER), 'marker consumed');
  assert.match(JSON.parse(storage.get(PAUSED)).dtype, /^q[48]$/);
  assert.match(second.get('aiStatus').textContent, /paused/);
  await assert.rejects(second.ask(), /paused/);
  assert.equal(second.workers.length, 0, 'no model load attempted while paused');
});

test('toggling AI on preserves the interrupted-launch guard until explicit retry', async () => {
  const storage = new Map([[PAUSED, '{"dtype":"q4"}']]);
  const app = launch(storage);
  app.get('ownerEnable').onchange({target: {checked: true}});
  assert.ok(storage.has(PAUSED));
  assert.equal(app.get('retryLocalAI').hidden, false);
  await assert.rejects(app.ask(), /paused/);
  assert.equal(app.workers.length, 0);
  app.get('aiPrompt').value = 'Explain gravity';
  app.get('retryLocalAI').events.click();
  assert.ok(!storage.has(PAUSED));
  assert.equal(app.workers.length, 1);
  app.workers[0].onmessage({data: {reply: 'Back'}});
  await Promise.resolve();
  await Promise.resolve();
});
test('storage failure prevents heavyweight worker creation and leaves lightweight tools usable', async () => {
  const storage = new Map();
  const set = storage.set.bind(storage);
  storage.set = (key, value) => { if (key === MARKER) throw Error('Quota exceeded'); return set(key,value); };
  const app = launch(storage);
  await assert.rejects(app.ask(), /Cannot save the AI crash guard/);
  assert.equal(app.workers.length, 0);
  app.get('aiPrompt').value = 'What is five times five?';
  await vm.runInContext('runCommand()', app.env);
  assert.equal(app.get('response').textContent, '25');
  assert.equal(app.workers.length, 0);
});
test('failed pause persistence retains the previous crash marker and in-memory pause', async () => {
  const storage = new Map([[MARKER, '{"dtype":"q4"}']]);
  const set = storage.set.bind(storage);
  storage.set = (key, value) => { if (key === PAUSED) throw Error('Quota exceeded'); return set(key,value); };
  const app = launch(storage);
  assert.ok(storage.has(MARKER));
  assert.ok(app.env.localAIPaused());
  assert.equal(app.get('retryLocalAI').hidden,false);
  await assert.rejects(app.ask(), /paused/);
  assert.equal(app.workers.length, 0);
});

test('arithmetic and device clock work with the model disabled and paused', async () => {
  const app = launch(new Map([[PAUSED, '{"dtype":"q4"}']]));
  app.get('ownerEnable').checked = false;
  app.get('teamMode').checked = true;
  for (const [command, expected] of [
    ['What is five times five?', /^25$/],
    ['What time is it?', /\d/],
  ]) {
    app.get('aiPrompt').value = command;
    await vm.runInContext('runCommand()', app.env);
    assert.match(app.get('response').textContent, expected);
    assert.match(app.get('aiStatus').textContent, /AI model not loaded/);
  }
  assert.equal(app.workers.length, 0);
});

test('location requests use the device and handle denial without loading AI', async () => {
  for (const allow of [true, false]) {
    let attempts = 0;
    const app = launch(new Map(), {geolocation: {
      getCurrentPosition(resolve, reject) {
        attempts++;
        if (allow) resolve({coords: {latitude: 45.52, longitude: -122.68, accuracy: 27}});
        else reject({message: 'Permission denied'});
      },
    }});
    app.get('ownerEnable').checked = false;
    app.get('aiPrompt').value = 'Where am I?';
    await vm.runInContext('runCommand()', app.env);
    assert.equal(attempts, 1);
    assert.match(app.get('response').textContent, allow ? /45\.52000/ : /Permission denied/);
    assert.equal(app.get('aiSend').disabled, false);
    assert.equal(app.workers.length, 0);
  }
});

test('offline cold start never starts a download or proposal worker', async () => {
  const app = launch(new Map(), {onLine:false});
  for (const proposal of [false,true]) {
    await app.env.sendMessage({request:'Explain gravity',proposal});
    assert.match(app.get('response').textContent,/Offline tools/);
    assert.equal(app.workers.length,0);
  }
  await app.env.sendMessage({request:'10 - 7'});
  assert.match(app.get('response').textContent,/3/);
});
test('offline still allows the loaded model and respects owner cancellation', async () => {
  const net = {onLine:true};
  const app = launch(new Map(),net);
  const first = app.ask();
  app.workers[0].onmessage({data:{reply:'ready'}});
  await first;
  net.onLine = false;
  const next = app.ask();
  app.workers[0].onmessage({data:{reply:'local'}});
  assert.equal(await next,'local');
  app.get('ownerEnable').checked = false;
  await assert.rejects(app.ask());
  assert.equal(app.workers.length,1);
});

test('offline cold boot preserves the existing pause and stays local', async () => {
  const storage = new Map([[PAUSED,'startup']]);
  const app = launch(storage, {onLine:false});
  await assert.rejects(app.ask(), /interrupted launches/);
  assert.equal(storage.get(PAUSED),'startup');
  assert.equal(app.workers.length,0);
});
test('download failures leave local help and release the controls', async () => {
  const app = launch(new Map(),{onLine:true});
  const pending = app.env.sendMessage({request:'Explain gravity'});
  app.workers[0].onmessage({data:{error:'Failed to fetch'}});
  await pending;
  assert.match(app.get('response').textContent,/Offline tools/);
  assert.equal(app.get('aiSend').disabled,false);
});

test('4-bit is the default low-memory model and uses the smaller dtype', () => {
  const app = launch(new Map());
  assert.equal(app.get('compact-model').checked, true);
  assert.equal(vm.runInContext('selectedModelDtype()', app.env), 'q4');
});

test('the adaptive 4 GB device profile selects q4 instead of q8', async () => {
  const app = launch(new Map(), {}, {
    WordLocalAi: {
      deviceMemoryProfile: async () => ({
        lowRamDevice: true, totalMemMb: 4096, availableMemMb: 1100
      })
    }
  });
  await vm.runInContext('applyAdaptiveLocalAiProfile()', app.env);
  assert.equal(app.get('compact-model').checked, true);
  assert.equal(vm.runInContext('selectedModelDtype()', app.env), 'q4');
  assert.match(app.get('aiStatus').textContent, /4-bit local model/);
});

test('unchecking the 4-bit preference selects q8 only by explicit choice', () => {
  const app = launch(new Map());
  app.get('compact-model').checked = false;
  assert.equal(vm.runInContext('selectedModelDtype()', app.env), 'q8');
});

test('adaptive profile selects q4 when free RAM is low even on a larger device', async () => {
  const app = launch(new Map(), {}, {
    WordLocalAi: {
      deviceMemoryProfile: async () => ({
        lowRamDevice: false, lowMemory: false, totalMemMb: 8192, availableMemMb: 900
      })
    }
  });
  await vm.runInContext('applyAdaptiveLocalAiProfile()', app.env);
  assert.equal(vm.runInContext('selectedModelDtype()', app.env), 'q4');
});

test('last AI request and reply survive a renderer restart and can be cleared', async () => {
  const storage = new Map();
  const first = launch(storage);
  first.get('aiPrompt').value = 'Explain gravity';
  const pending = first.env.sendMessage();
  assert.equal(JSON.parse(storage.get('the-word-chat-recovery-v1')).status, 'working');
  first.workers[0].onmessage({data:{reply:'Gravity attracts mass.'}});
  await pending;
  const saved = JSON.parse(storage.get('the-word-chat-recovery-v1'));
  assert.equal(saved.prompt, 'Explain gravity');
  assert.equal(saved.response, 'Gravity attracts mass.');
  assert.equal(saved.status, 'complete');

  const restarted = launch(storage);
  assert.equal(restarted.get('aiPrompt').value, 'Explain gravity');
  assert.equal(restarted.get('response').textContent, 'Gravity attracts mass.');
  assert.match(restarted.get('aiStatus').textContent, /restored/);

  restarted.get('clearChatRecovery').events.click();
  assert.ok(!storage.has('the-word-chat-recovery-v1'));
  assert.equal(restarted.get('aiPrompt').value, '');
  assert.equal(restarted.get('response').textContent, '');
});
test('interrupted AI prompt is restored with the retry action visible', () => {
  const storage = new Map([
    [PAUSED, '{"dtype":"q4"}'],
    ['the-word-chat-recovery-v1', JSON.stringify({version:1,prompt:'Continue my request',response:'',status:'working',updatedAt:Date.now()})]
  ]);
  const app = launch(storage);
  assert.equal(app.get('aiPrompt').value, 'Continue my request');
  assert.equal(app.get('retryLocalAI').hidden, false);
  assert.match(app.get('aiStatus').textContent, /prompt was restored/);
});

test('owner-approved repair holds heavy inference at the actual app entry point and allows deterministic offline tools', async () => {
  const storage = new Map();
  const app = launch(storage);
  const r = vm.runInContext("WordRepairForTest = window.WordRepair; WordRepairForTest.apply(localStorage,{interrupted:true},true)",app.env);
  assert.equal(r.ok,true);
  await assert.rejects(app.ask(), /low-memory repair/);
  assert.equal(app.workers.length,0);
  app.get('aiPrompt').value='What is five times five?';
  await vm.runInContext('runCommand()',app.env);
  assert.equal(app.get('response').textContent,'25');
  assert.equal(app.workers.length,0);
  const reopened=launch(storage);
  await assert.rejects(reopened.ask(), /low-memory repair/);
  assert.equal(reopened.workers.length,0);
  assert.equal(vm.runInContext("window.WordRepair.rollback(localStorage,true).ok",reopened.env),true);
  const pending=reopened.ask();
  assert.equal(reopened.workers.length,1);
  reopened.workers[0].onmessage({data:{reply:'restored'}});
  assert.equal(await pending,'restored');
});

test('explicit cloud action remains usable when local AI is paused and never creates a heavyweight worker', async () => {
 const calls=[];const app=launch(new Map([[PAUSED,'{"dtype":"q4"}']]),{}, {CapacitorHttp:{request:async req=>{calls.push(req);return {status:req.url.endsWith('/session')?201:200,url:req.url,data:req.url.endsWith('/session')?{ok:true,token:'a'.repeat(64)}:{ok:true,answer:'Cloud answer'}}}}});
 app.env.window.Capacitor.isNativePlatform=()=>true;
 app.get('online-functions').checked=true;
 app.get('aiPrompt').value='Explain gravity';
 await app.env.sendMessage({request:'Explain gravity',cloud:true});
 assert.equal(calls.length,2);assert.equal(app.get('response').textContent,'Cloud answer');assert.equal(app.workers.length,0);
 assert.equal(calls[1].data.remoteConsent,true);
 assert.equal(Object.keys(calls[1].data).sort().join(','),'question,remoteConsent');
});
