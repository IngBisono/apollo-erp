import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { acquirePostgres, assertRunner } from '../../scripts/ci/acquire-postgres.mjs';

const missing = () => Object.assign(new Error('image missing'), { status: 1 });
const failure = stderr => Object.assign(new Error('docker failed'), { stderr, status: 1 });

test('CLI image acquisition is restricted to Linux GitHub runners', () => {
  assert.doesNotThrow(() => assertRunner('linux', { GITHUB_ACTIONS: 'true', RUNNER_OS: 'Linux' }));
  for (const [platform, env] of [['win32', {}], ['linux', {}],
    ['linux', { GITHUB_ACTIONS: 'true', RUNNER_OS: 'Windows' }]]) {
    assert.throws(() => assertRunner(platform, env));
  }
});

test('cached image needs no pull or wait; commands are fixed and bounded', async () => {
  const calls = [];
  const result = await acquirePostgres((...args) => calls.push(args), () => assert.fail('Unexpected wait'));
  assert.deepEqual(result, { cached: true, attempts: 0 });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['docker', ['image', 'inspect', 'postgres:16']]);
  assert.equal(calls[0][2].timeout, 10_000);
  assert.equal(calls[0][2].killSignal, 'SIGKILL');
});

test('missing image gets one fixed pull without retrying any database operation', async () => {
  const calls = [];
  const result = await acquirePostgres((...args) => {
    calls.push(args);
    if (calls.length === 1) throw missing();
  }, () => assert.fail('Unexpected wait'));
  assert.deepEqual(result, { cached: false, attempts: 1 });
  assert.deepEqual(calls[1].slice(0, 2), ['docker', ['pull', 'postgres:16']]);
  assert.equal(calls[1][2].timeout, 60_000);
  assert.equal(calls[1][2].maxBuffer, 1024 * 1024);
});

test('transient Docker Hub auth timeout is retried finitely and can recover', async () => {
  const calls = [];
  const waits = [];
  const result = await acquirePostgres((...args) => {
    calls.push(args);
    if (calls.length === 1) throw missing();
    if (calls.length < 4) throw failure('Get https://auth.docker.io/token: context deadline exceeded (Client.Timeout exceeded while awaiting headers)');
  }, async ms => waits.push(ms));
  assert.deepEqual(result, { cached: false, attempts: 3 });
  assert.deepEqual(waits, [2000, 4000]);
  assert.ok(calls.slice(1).every(([command, args]) => command === 'docker' && args.join(' ') === 'pull postgres:16'));
});

test('exhausted retries fail closed with no raw registry output', async () => {
  let calls = 0;
  const waits = [];
  await assert.rejects(acquirePostgres(() => {
    calls += 1;
    if (calls === 1) throw missing();
    throw failure('account=PRIVATE_IDENTIFIER i/o timeout');
  }, async ms => waits.push(ms)), error => {
    assert.equal(error.message, 'PostgreSQL image acquisition failed; no database verification was skipped');
    assert.doesNotMatch(error.message, /PRIVATE_IDENTIFIER/);
    return true;
  });
  assert.equal(calls, 4);
  assert.deepEqual(waits, [2000, 4000]);
});

test('permanent, unknown and missing Docker failures are not retried', async () => {
  for (const error of [failure('unauthorized'), failure('denied: permission denied'),
    failure('manifest unknown'), failure('x509 certificate timeout'), failure('invalid reference'),
    failure('unknown failure'), Object.assign(new Error('missing executable'), { code: 'ENOENT' })]) {
    let calls = 0;
    await assert.rejects(acquirePostgres(() => {
      calls += 1;
      if (calls === 1) throw missing();
      throw error;
    }, () => assert.fail('Permanent error was retried')));
    assert.equal(calls, 2);
  }
});

test('process timeout is retryable but bounded', async () => {
  let calls = 0;
  const waits = [];
  await assert.rejects(acquirePostgres(() => {
    calls += 1;
    if (calls === 1) throw missing();
    throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
  }, async ms => waits.push(ms)));
  assert.equal(calls, 4);
  assert.deepEqual(waits, [2000, 4000]);
});

test('workflow prefetch precedes runtime PostgreSQL and preserves every verification', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/core.yml', import.meta.url), 'utf8');
  assert.ok(workflow.indexOf('acquire-postgres.mjs') > 0);
  assert.ok(workflow.indexOf('acquire-postgres.mjs') < workflow.indexOf('verify-runtime-bootstrap.mjs'));
  for (const check of ['verify-database-binding.mjs', 'verify-core.mjs integration',
    'verify-identity.mjs integration', 'verify-observability.mjs integration',
    'verify-session-auth.mjs integration ui', 'verify-lab.mjs integration',
    'node --test tests/observability/*.test.mjs', 'verify-deployment-lifecycle.mjs']) {
    assert.ok(workflow.includes(check), `Missing required verification: ${check}`);
  }
  assert.doesNotMatch(workflow, /continue-on-error|insecure-registry|docker login|registry-mirror/);
});
