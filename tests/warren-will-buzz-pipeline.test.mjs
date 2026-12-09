import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const source = stripTypeScriptTypes(
  fs.readFileSync(new URL('../supabase/functions/warren-will-buzz-pipeline/index.ts', import.meta.url), 'utf8')
    .replace(/^import .*\n/gm, ''),
);
const key = 'a'.repeat(64);

function pipeline() {
  let handler;
  const forwarded = [];
  const calls = [];
  const context = {
    Request, Response, URL, TextEncoder, crypto: webcrypto,
    Deno: { serve: fn => { handler = fn; }, env: { get: () => 'https://project.example.test' } },
    createClient: () => ({
      rpc: async (name, args) => {
        calls.push([name, args]);
        return { data: name.endsWith('_authorized') ? true : { status: 200, leads: [] } };
      },
    }),
    readMailbox: async () => ({ status: 200, folders: [] }),
    fetch: async (url, options) => {
      forwarded.push([url, options]);
      return Response.json({ ok: false, error: 'Buzz booking send is not configured.' }, { status: 503 });
    },
  };
  vm.runInNewContext(source, context);
  return {
    calls, forwarded,
    request: (body, credential = key) => handler(new Request('https://project.example.test/pipeline', {
      method: 'POST',
      headers: { 'x-warren-pipeline-key': credential },
      body: JSON.stringify(body),
    })),
  };
}

test('existing lead and mailbox reads stay on their original paths', async () => {
  const agent = pipeline();
  assert.deepEqual(await (await agent.request({ action: 'list' })).json(), { leads: [] });
  assert.deepEqual(await (await agent.request({ action: 'mail_folders' })).json(), { folders: [] });
  assert.deepEqual(agent.calls.map(([name]) => name), [
    'warren_will_buzz_pipeline', 'warren_will_buzz_mailbox_authorized',
  ]);
  assert.equal(agent.forwarded.length, 0);
});

test('send requests stay in the project, refuse redirects and preserve backend status', async () => {
  const agent = pipeline();
  assert.equal((await agent.request({ action: 'mail_send' }, 'invalid')).status, 401);
  assert.equal(agent.forwarded.length, 0);
  const response = await agent.request({ action: 'mail_send', id: 'dispatch' });
  assert.equal(response.status, 503);
  const [[url, options]] = agent.forwarded;
  assert.equal(url.href, 'https://project.example.test/functions/v1/booking-mail');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers['x-warren-pipeline-key'], key);
  assert.deepEqual(JSON.parse(options.body), { action: 'send', id: 'dispatch' });
});
