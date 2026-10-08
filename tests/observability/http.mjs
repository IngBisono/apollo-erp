import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { php, root, run } from '../../scripts/core/runtime.mjs';

export async function checkSafeProducers(env) {
  let stage = 'seed';
  const fixture = resolve(root, 'tests/observability/integration.php');
  const worker = resolve(root, 'tests/observability/worker.php');
  const sentinel = env.APOLLO_DIAGNOSTIC_SENTINEL;
  assert.match(run(php, [fixture, 'seed'], { env }), /Observation fixtures ready/);
  const listener = createServer();
  await new Promise(done => listener.listen(0, '127.0.0.1', done));
  const port = listener.address().port;
  await new Promise(done => listener.close(done));
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(php, ['-d', 'display_errors=0', '-S', `127.0.0.1:${port}`, resolve(root, 'tests/observability/router.php')], {
    cwd: root, env: { ...env, APP_URL: base }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = ''; let stderr = ''; let spawnFailed = false; let serverClosed = false;
  server.once('close', () => { serverClosed = true; });
  server.on('error', () => { spawnFailed = true; });
  server.stdout.on('data', data => { stdout += data.toString(); });
  server.stderr.on('data', data => { stderr += data.toString(); });
  async function stopServer() {
    if (serverClosed) return;
    await new Promise((done, reject) => {
      const timer = globalThis.setTimeout(() => reject(new Error('Owned observation server did not close')), 10000);
      // close, unlike exit, proves that both captured producer streams drained.
      server.once('close', () => { globalThis.clearTimeout(timer); done(); });
      if (server.exitCode === null && !spawnFailed) server.kill();
    });
  }
  try {
    stage = 'http-readiness';
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      assert.equal(spawnFailed, false, 'Owned fixture server must start');
      assert.equal(server.exitCode, null, 'Owned fixture server must remain live');
      try {
        const response = await fetch(`${base}/api/apollo/v1/absent`, { signal: AbortSignal.timeout(1000) });
        if (response.status === 404) { ready = true; break; }
      } catch { /* bounded loopback startup only */ }
      await setTimeout(200);
    }
    assert.ok(ready, 'Fixture server readiness requires actual HTTP response');
    stage = 'http-dispatch';
    const queued = await fetch(`${base}/api/apollo/v1/diagnostic-fixture`, { method: 'POST', signal: AbortSignal.timeout(5000) });
    assert.equal(queued.status, 202);
    assert.deepEqual(await queued.json(), { data: { queued: true } });
    stage = 'encrypted-queue';
    assert.match(run(php, [fixture, 'queued'], { env }), /Encrypted queued fixtures verified/);
    stage = 'http-failure';
    const failure = await fetch(`${base}/api/apollo/v1/diagnostic-fixture`, { signal: AbortSignal.timeout(5000) });
    assert.equal(failure.status, 500);
    const body = await failure.text();
    assert.equal(JSON.parse(body).error.code, 'server_error');
    assert.ok(!body.includes(sentinel), 'Public HTTP error must remain safe');

    function command(args) {
      const result = spawnSync(php, [worker, ...args], { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 });
      assert.equal(result.status, 0, 'Owned queue command must succeed');
      assert.ok(!`${result.stdout}${result.stderr}`.includes(sentinel), 'Actual worker streams must not leak synthetic exception');
      return `${result.stdout}\n${result.stderr}`;
    }
    stage = 'worker-json';
    const output = command(['queue:work', 'database', '--stop-when-empty', '--tries=1', '--sleep=0', '--max-time=10', '--no-interaction', '--json']);
    const records = output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.ok(records.some(record => record.event === 'queue.attempt' && record.outcome === 'failed' && record.failure_category === 'database'));
    assert.ok(records.some(record => record.event === 'queue.attempt' && record.outcome === 'success'));
    assert.ok(records.some(record => record.event === 'exception.reported' && record.failure_category === 'database'));
    stage = 'failed-job-storage';
    const { uuid } = JSON.parse(run(php, [fixture, 'inspect'], { env }));
    stage = 'retry';
    command(['queue:retry', uuid, '--no-interaction']);
    // Also prove CLI mode, without --json, cannot revert to raw job diagnostics.
    stage = 'worker-cli';
    const retried = command(['queue:work', 'database', '--stop-when-empty', '--tries=1', '--sleep=0', '--max-time=10', '--no-interaction']);
    assert.ok(retried.includes('"outcome":"failed"'));
    assert.equal(JSON.parse(run(php, [fixture, 'inspect'], { env })).uuid, uuid);
    stage = 'http-producer-diagnostics';
    await stopServer();
    assert.ok(!`${stdout}${stderr}`.includes(sentinel), 'Actual HTTP producer streams must not leak synthetic exception');
    const httpRecords = stderr.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.ok(httpRecords.some(record => record.event === 'exception.reported' && record.failure_category === 'database'));
  } catch (error) {
    error.observationStage = stage;
    throw error;
  } finally {
    await stopServer();
  }
}
