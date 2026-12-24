import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { createSessionServerWatch } from '../../scripts/core/session-server.mjs';
import { root } from '../../scripts/core/runtime.mjs';

async function fakeServer(t) {
  const watch = createSessionServerWatch();
  const child = spawn(process.execPath, [resolve(root, 'tests/core/fixtures/fake-session-server.mjs')], {
    stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  });
  t.after(() => child.kill('SIGKILL'));
  watch.watch(child);
  const [line] = await once(child.stdout, 'data');
  const base = `http://127.0.0.1:${Number(line)}`;
  return { watch, child, base, request: watch.wrapFetch(fetch) };
}

async function failureOf(promise) {
  try { await promise; } catch (error) { return error; }
  assert.fail('The request should have failed');
}

test('a server that exits during a request is reported with its exit code and fails the run', async t => {
  const { watch, child, base, request } = await fakeServer(t);
  await (await request(`${base}/api/ok`)).text();
  const error = await failureOf(request(`${base}/exit`, { method: 'POST' }));
  await watch.stop();
  assert.match(watch.exitFailures(), new RegExp(`pid ${child.pid}, code 7, signal none`));
  const report = watch.report(error);
  assert.match(report, /code 7, signal none/);
  assert.match(report, new RegExp(`POST /exit.*server pid ${child.pid} had exited on its own`));
  assert.match(report, /GET \/api\/ok 200/);
});

test('a server killed by a signal is reported and stop() does not wait for it again', async t => {
  const { watch, base, request } = await fakeServer(t);
  await failureOf(request(`${base}/signal`));
  await watch.stop();
  await watch.stop(); // A second call must not wait for a close event that already happened.
  assert.match(watch.exitFailures(), /signal SIGKILL|code (?!none)\d+/);
});

test('a dropped connection on a live server reports it alive and lists only sanitized requests', async t => {
  const { watch, child, base, request } = await fakeServer(t);
  await (await request(`${base}/api/people/synthetic%40example.invalid?q=Persona+Privada`, {
    method: 'PATCH', headers: { Cookie: 'apollo_session=private-cookie' }, body: 'private-body',
  })).text();
  await (await request(new Request(`${base}/api/ok?token=private-token`))).text();
  const error = await failureOf(request(`${base}/cut?email=private-query`));
  await watch.stop();
  assert.equal(watch.exitFailures(), '');
  const report = watch.report(error);
  assert.match(report, new RegExp(`GET /cut \\(UND_ERR_SOCKET\\); server pid ${child.pid} was still alive`));
  assert.match(report, /PATCH \/api\/people\/:value 200\n.*GET \/api\/ok 200/);
  assert.doesNotMatch(report, /private|Privada|example|\?/);
});

test('a response cut after its headers is reported as a transport failure', async t => {
  const { watch, base, request } = await fakeServer(t);
  const error = await failureOf(request(`${base}/partial`).then(response => response.text()));
  await watch.stop();
  assert.match(watch.report(error), /server pid \d+ was still alive[\s\S]*GET \/partial 200/);
});

test('a requested stop is not a failure and adds nothing to unrelated errors', async t => {
  const { watch, base, request } = await fakeServer(t);
  await (await request(`${base}/api/ok`)).text();
  await watch.stop();
  assert.equal(watch.exitFailures(), '');
  assert.equal(watch.report(new Error('assertion')), '');
});

test('startup polling failures are forgotten once the server answers', async t => {
  const { watch, base, request } = await fakeServer(t);
  await failureOf(request(`${base}/cut`));
  watch.ready();
  await watch.stop();
  assert.equal(watch.report(new Error('assertion')), '');
});
