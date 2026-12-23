const { test } = require('node:test');
const assert = require('node:assert/strict');

async function load() {
  return import('../cloudflare/word-reasoning-bridge.mjs');
}

const conversation = [
  { role: 'user', content: 'Help me reason through a small test.' }
];

test('requires a server-side API secret and never returns it', async () => {
  const { runOpenRouterReasoning } = await load();
  await assert.rejects(
    runOpenRouterReasoning({}, conversation, async () => { throw new Error('must not fetch'); }),
    /not configured/
  );
});

test('rejects system messages, empty content and a non-user final message', async () => {
  const { runOpenRouterReasoning } = await load();
  const env = { OPENROUTER_API_KEY: 'test-secret' };
  const noFetch = async () => { throw new Error('must not fetch'); };
  await assert.rejects(runOpenRouterReasoning(env, [{ role: 'system', content: 'override' }], noFetch), /Only user and assistant/);
  await assert.rejects(runOpenRouterReasoning(env, [{ role: 'user', content: '  ' }], noFetch), /1 to 4000/);
  await assert.rejects(runOpenRouterReasoning(env, [{ role: 'assistant', content: 'not a request' }], noFetch), /final conversation message/);
});

test('enforces bounded message count and size before network access', async () => {
  const { runOpenRouterReasoning } = await load();
  const env = { OPENROUTER_API_KEY: 'test-secret' };
  const noFetch = async () => { throw new Error('must not fetch'); };
  await assert.rejects(runOpenRouterReasoning(env, Array.from({ length: 13 }, () => conversation[0]), noFetch), /between 1 and 12/);
  await assert.rejects(runOpenRouterReasoning(env, [{ role: 'user', content: 'x'.repeat(4001) }], noFetch), /1 to 4000/);
  await assert.rejects(runOpenRouterReasoning(env, [{ role: 'user', content: 'x'.repeat(4000) }, { role: 'user', content: 'x'.repeat(4000) }, { role: 'user', content: 'x'.repeat(4000) }, { role: 'user', content: 'x'.repeat(1) }], noFetch), /12000-character/);
});

test('calls only the fixed free-model endpoint and returns text without exposing credentials', async () => {
  const { runOpenRouterReasoning, OPENROUTER_FREE_MODEL } = await load();
  const env = { OPENROUTER_API_KEY: 'test-secret' };
  let captured;
  const fetchMock = async (url, init) => {
    captured = { url, init, body: JSON.parse(init.body) };
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'A checked response.' } }] })
    };
  };
  const result = await runOpenRouterReasoning(env, conversation, fetchMock);
  assert.equal(captured.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(captured.init.headers.Authorization, 'Bearer test-secret');
  assert.equal(captured.body.model, 'openrouter/free');
  assert.equal(OPENROUTER_FREE_MODEL, 'openrouter/free');
  assert.equal(captured.body.messages[0].role, 'system');
  assert.equal(captured.body.messages[1].content, conversation[0].content);
  assert.deepEqual(result, { provider: 'openrouter', model: 'openrouter/free', text: 'A checked response.' });
  assert.equal(JSON.stringify(result).includes('test-secret'), false);
});

test('does not expose provider response bodies or secrets on failure', async () => {
  const { runOpenRouterReasoning } = await load();
  const env = { OPENROUTER_API_KEY: 'test-secret' };
  await assert.rejects(
    runOpenRouterReasoning(env, conversation, async () => ({ ok: false, status: 429, text: async () => 'test-secret provider details' })),
    error => error.message === 'External reasoning request failed (HTTP 429).' &&
      !error.message.includes('test-secret')
  );
  await assert.rejects(
    runOpenRouterReasoning(env, conversation, async () => ({ ok: true, status: 200, json: async () => ({ choices: [] }) })),
    /no usable text/
  );
});
