import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { api, fetchResponse, request, RequestError, ApiError } from '../lib/api.ts';

const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; });

test('project requests retain methods, bodies and response handling', async () => {
  const calls = [];
  globalThis.fetch = async (...args) => { calls.push(args); return new Response(null, { status: 204 }); };
  assert.equal(await request('/projects'), undefined);
  await request('/projects/1', undefined, 'DELETE');
  await request('/projects', { name: 'A' }, 'PATCH');
  const form = new FormData();
  form.append('name', 'A');
  await request('/upload', form);
  assert.deepEqual(calls[0], ['/projects', { cache: 'no-store' }]);
  assert.deepEqual(calls[1][1], { method: 'DELETE', cache: 'no-store' });
  assert.deepEqual(calls[2][1], { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"name":"A"}' });
  assert.equal(calls[3][1].body, form);
});

test('project errors preserve status and friendly messages', async () => {
  globalThis.fetch = async () => new Response('{"error":"Denied"}', { status: 401 });
  await assert.rejects(request('/projects'), (e) => e instanceof RequestError && e.status === 401 && e.message === 'Denied');
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  await assert.rejects(request('/projects'), (e) => e instanceof RequestError && e.status === 0);
});

test('raw responses preserve binary data and server session status', async () => {
  globalThis.fetch = async (_path, init) => {
    assert.equal(init.headers.cookie, 'session=abc');
    return new Response(new Uint8Array([1, 2, 3]), { status: 401 });
  };
  const response = await fetchResponse('http://server/api/auth/session', { headers: { cookie: 'session=abc' }, cache: 'no-store' });
  assert.equal(response.status, 401);
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3]);
});

test('mapping API retains server issues and aborts', async () => {
  globalThis.fetch = async () => new Response('{"error":"Invalid","issues":[]}', { status: 400 });
  await assert.rejects(api.defaultMapping(), (e) => e instanceof ApiError && e.status === 400 && e.message === 'Invalid');
  const aborted = new DOMException('Aborted', 'AbortError');
  globalThis.fetch = async () => { throw aborted; };
  await assert.rejects(api.defaultMapping(), (e) => e === aborted);
});
