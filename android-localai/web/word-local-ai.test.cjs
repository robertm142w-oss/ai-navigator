const assert = require('node:assert/strict');
const {test} = require('node:test');
const {askNativeLocalAi} = require('./word-local-ai.js');
const plugin = result => ({
  removed: 0,
  async addListener(name, fn) { this.fn = fn; return {remove: () => { this.removed++; }}; },
  async process() { this.fn?.({progress: 100}); if (result instanceof Error) throw result; return result; },
});
const run = async p => {
  global.window = p ? {Capacitor: {Plugins: {WordLocalAi: p}}} : {};
  const reasons = [], progress = [];
  const reply = await askNativeLocalAi('q', x => progress.push(x), r => reasons.push(r));
  return {reply, reasons, progress};
};
test('success returns the reply and reports progress', async () => {
  const p = plugin({status: 'success', output: 'hi'});
  const r = await run(p);
  assert.equal(r.reply, 'hi'); assert.deepEqual(r.progress, [100]); assert.equal(p.removed, 1);
});
for (const status of ['unavailable', 'crashed', 'failure', 'busy']) {
  test(`${status} falls back with null`, async () => {
    const r = await run(plugin({status, reason: 'why'}));
    assert.equal(r.reply, null); assert.deepEqual(r.reasons, ['why']);
  });
}
test('missing plugin falls back', async () => assert.equal((await run(null)).reply, null));
test('bridge error falls back and removes listener', async () => {
  const p = plugin(new Error('bridge gone'));
  const r = await run(p);
  assert.equal(r.reply, null); assert.match(r.reasons[0], /bridge gone/); assert.equal(p.removed, 1);
});
test('success with empty output falls back', async () => assert.equal((await run(plugin({status: 'success', output: ''}))).reply, null));
