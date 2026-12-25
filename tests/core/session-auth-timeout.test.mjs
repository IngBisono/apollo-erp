import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import {
  createIntegrationDeadline,
  IntegrationTimeoutError,
  parseIntegrationTimeout,
} from '../../scripts/core/integration-deadline.mjs';
import { root } from '../../scripts/core/runtime.mjs';

test('integration timeout leaves CI default unset and accepts CLI or env overrides', () => {
  assert.deepEqual(parseIntegrationTimeout(['integration', 'contracts'], {}), {
    args: ['integration', 'contracts'],
    timeoutMs: null,
  });
  assert.deepEqual(parseIntegrationTimeout(['integration', 'operations', '--timeout-ms=1800000'], {}), {
    args: ['integration', 'operations'],
    timeoutMs: 1_800_000,
  });
  assert.deepEqual(parseIntegrationTimeout(['integration', 'reservations'], { APOLLO_SESSION_TIMEOUT_MS: '1800000' }), {
    args: ['integration', 'reservations'],
    timeoutMs: 1_800_000,
  });
  assert.deepEqual(
    parseIntegrationTimeout(['integration', 'operations', '--timeout-ms=5000'], { APOLLO_SESSION_TIMEOUT_MS: '5000' }),
    { args: ['integration', 'operations'], timeoutMs: 5000 },
  );

  for (const [argv, env] of [
    [['integration', '--timeout-ms=0'], {}],
    [['integration', '--timeout-ms=-1'], {}],
    [['integration', '--timeout-ms=abc'], {}],
    [['integration'], { APOLLO_SESSION_TIMEOUT_MS: '0' }],
    [['integration', '--timeout-ms=10', '--timeout-ms=20'], {}],
    [['integration', '--timeout-ms=10'], { APOLLO_SESSION_TIMEOUT_MS: '20' }],
  ]) {
    assert.throws(() => parseIntegrationTimeout(argv, env));
  }
});

test('null deadline preserves default behavior; explicit deadline aborts in-flight HTTP fetches and rejects once expired', async () => {
  const noop = createIntegrationDeadline(null);
  assert.equal(noop.signal, undefined);
  assert.equal(noop.remainingMs(300_000), 300_000);
  assert.equal(noop.wrapFetch(fetch), fetch);
  await assert.doesNotReject(noop.race(Promise.resolve('ok')));

  const sockets = new Set();
  const server = createServer((_request, response) => {
    // Deliberately hold the response open until the deadline aborts the client fetch.
    response.writeHead(200);
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;

  const deadline = createIntegrationDeadline(80);
  const guardedFetch = deadline.wrapFetch(fetch);
  try {
    await assert.rejects(
      deadline.race(
        (async () => {
          await guardedFetch(`http://127.0.0.1:${port}/slow`, { signal: AbortSignal.timeout(5000) });
        })(),
      ),
      error => error instanceof IntegrationTimeoutError && /Session integration timed out after 80 ms/.test(error.message),
    );
    await setTimeout(20);
    assert.throws(() => deadline.throwIfAborted(), IntegrationTimeoutError);
    assert.throws(() => deadline.remainingMs(1000), IntegrationTimeoutError);
    await assert.rejects(() => guardedFetch(`http://127.0.0.1:${port}/after`), IntegrationTimeoutError);
  } finally {
    deadline.dispose();
    for (const socket of sockets) socket.destroy();
    await new Promise(done => server.close(done));
  }
});

test('verify-session-auth rejects invalid explicit timeout before touching Docker or .env.testing', () => {
  assert.throws(
    () => execFileSync(process.execPath, [resolve(root, 'scripts/verify-session-auth.mjs'), 'integration', 'operations', '--timeout-ms=0'], {
      cwd: root,
      encoding: 'utf8',
      stdio: 'pipe',
    }),
    error => error.status !== 0 && /positive integer/.test(error.stderr ?? ''),
  );
});

test('finance, operations and reservations launchers give verify-session-auth 30 minutes internally with a higher parent guard', () => {
  for (const script of ['scripts/verify-finance.mjs', 'scripts/verify-operations.mjs', 'scripts/verify-reservations.mjs']) {
    const source = readFileSync(resolve(root, script), 'utf8');
    assert.match(source, /1_800_000/);
    assert.match(source, /APOLLO_SESSION_TIMEOUT_MS:\s*String\(timeoutMs\)/);
    assert.match(source, /timeout:\s*timeoutMs \+ 60_000/);
    assert.doesNotMatch(source, /timeout:\s*600_000/);
  }
});
