import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { php, root, run } from '../../scripts/core/runtime.mjs';
import { validateMetrics, summarizeMetrics, parseObservationReport } from '../../scripts/observability/report.mjs';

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
    const hostileTrace = 'private-caller-trace@example.invalid';
    const queued = await fetch(`${base}/api/apollo/v1/diagnostic-fixture`, { method: 'POST',
      headers: { 'X-Apollo-Trace': hostileTrace, 'X-Request-ID': hostileTrace }, signal: AbortSignal.timeout(5000) });
    assert.equal(queued.status, 202);
    assert.deepEqual(await queued.json(), { data: { queued: true } });
    const trace = queued.headers.get('X-Apollo-Trace');
    assert.match(trace, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(trace, hostileTrace);
    stage = 'encrypted-queue';
    assert.match(run(php, [fixture, 'queued'], { env }), /Encrypted queued fixtures verified/);
    stage = 'http-failure';
    const failure = await fetch(`${base}/api/apollo/v1/diagnostic-fixture`, { signal: AbortSignal.timeout(5000) });
    assert.equal(failure.status, 500);
    const body = await failure.text();
    assert.equal(JSON.parse(body).error.code, 'server_error');
    assert.ok(!body.includes(sentinel), 'Public HTTP error must remain safe');
    const failureTrace = failure.headers.get('X-Apollo-Trace');
    assert.match(failureTrace, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(failureTrace, trace);

    function command(args, expectedStatus = 0) {
      const result = spawnSync(php, [worker, ...args], { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 });
      assert.equal(result.status, expectedStatus, 'Owned console command must return its expected safe status');
      assert.ok(!`${result.stdout}${result.stderr}`.includes(sentinel), 'Actual worker streams must not leak synthetic exception');
      return `${result.stdout}\n${result.stderr}`;
    }
    stage = 'worker-json';
    const output = command(['queue:work', 'database', '--stop-when-empty', '--tries=2', '--sleep=0', '--max-time=10', '--no-interaction', '--json']);
    const records = output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.ok(records.some(record => record.event === 'queue.attempt' && record.outcome === 'failed' && record.failure_category === 'database'));
    assert.ok(records.some(record => record.event === 'queue.attempt' && record.outcome === 'success'));
    assert.ok(records.some(record => record.event === 'exception.reported' && record.failure_category === 'database'));
    assert.ok(records.some(record => record.event === 'queue.attempt' && record.outcome === 'failed' && record.trace_id === trace && record.entry_point === 'api'));
    assert.ok(records.some(record => record.event === 'queue.attempt' && record.outcome === 'success' && record.trace_id === trace));
    assert.ok(records.some(record => record.event === 'queue.attempt' && record.outcome === 'released_after_exception' && record.trace_id === trace));
    stage = 'failed-job-storage';
    const { uuid, trace_id: persistedTrace } = JSON.parse(run(php, [fixture, 'inspect'], { env }));
    assert.equal(persistedTrace, trace);
    stage = 'retry';
    command(['queue:retry', uuid, '--no-interaction']);
    // Also prove CLI mode, without --json, cannot revert to raw job diagnostics.
    stage = 'worker-cli';
    const retried = command(['queue:work', 'database', '--stop-when-empty', '--tries=1', '--sleep=0', '--max-time=10', '--no-interaction']);
    assert.ok(retried.includes('"outcome":"failed"'));
    assert.ok(retried.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line))
      .some(record => record.event === 'queue.attempt' && record.outcome === 'failed' && record.trace_id === trace));
    assert.equal(JSON.parse(run(php, [fixture, 'inspect'], { env })).uuid, uuid);
    stage = 'http-producer-diagnostics';
    assert.ok(!`${stdout}${stderr}`.includes(sentinel), 'Actual HTTP producer streams must not leak synthetic exception');
    const httpRecords = stderr.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.ok(httpRecords.some(record => record.event === 'exception.reported' && record.failure_category === 'database'));
    assert.ok(httpRecords.some(record => record.event === 'api.completed' && record.trace_id === trace));
    assert.ok(httpRecords.some(record => record.event === 'api.completed' && record.outcome === 'failed' && record.trace_id === failureTrace));
    assert.ok(httpRecords.some(record => record.event === 'exception.reported' && record.failure_category === 'database' && record.trace_id === failureTrace));
    assert.ok(!`${stdout}${stderr}${output}${retried}`.includes(hostileTrace));
    const metrics = validateMetrics(JSON.parse(run(php, [fixture, 'metrics'], { env })));
    assert.ok(summarizeMetrics(metrics).requests >= 5);
    assert.ok(Object.values(metrics.minutes).some(routes => routes.queue?.errors >= 2));
    const health = parseObservationReport(command(['apollo:observe', '--evaluate', '--no-interaction']));
    assert.equal(health.status, 'healthy');
    validateMetrics(health.metrics);
    stage = 'invalid-queue-trace';
    assert.match(run(php, [fixture, 'tamper'], { env }), /Tampered context fixture queued/);
    const tamperedOutput = command(['queue:work', 'database', '--stop-when-empty', '--tries=1', '--sleep=0', '--max-time=10', '--no-interaction']);
    assert.ok(!tamperedOutput.includes(hostileTrace));
    const tamperedRecords = tamperedOutput.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.ok(tamperedRecords.some(record => record.event === 'observation.degraded' && record.entry_point === 'cli' && record.trace_id !== trace));
    assert.ok(tamperedRecords.some(record => record.event === 'queue.attempt' && record.outcome === 'success' && record.entry_point === 'cli' && record.trace_id !== trace));
    stage = 'queue-storage-failure';
    const controlsBefore = JSON.parse(run(php, [fixture, 'controls'], { env }));
    assert.match(run(php, [fixture, 'failstore'], { env }), /Failed observation storage fixture queued/);
    const failedStoreOutput = command(['queue:work', 'database', '--stop-when-empty', '--tries=1', '--sleep=0', '--max-time=10', '--no-interaction']);
    assert.ok(!failedStoreOutput.includes(hostileTrace));
    const failedStoreRecords = failedStoreOutput.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    const degraded = failedStoreRecords.filter(record => record.event === 'observation.degraded');
    assert.equal(degraded.length, 1, 'A lost queue RED sample must emit one bounded degradation signal');
    const storageAttempt = failedStoreRecords.find(record => record.event === 'queue.attempt' && record.outcome === 'success');
    assert.ok(storageAttempt && degraded[0].trace_id === storageAttempt.trace_id);
    assert.deepEqual(JSON.parse(run(php, [fixture, 'controls'], { env })),
      { completed: controlsBefore.completed + 1, queued: 0, failed: controlsBefore.failed });
    assert.match(run(php, [fixture, 'failstore-recover'], { env }), /Observation storage fixture restored/);
    stage = 'queue-diagnostic-sink-failure';
    assert.match(run(php, [fixture, 'failsinks'], { env }), /Failed observation storage fixture queued/);
    const failedSinksOutput = command(['queue:work', 'database', '--stop-when-empty', '--tries=1', '--sleep=0', '--max-time=10', '--no-interaction', '--quiet']);
    assert.ok(!failedSinksOutput.includes(hostileTrace));
    // starting, degraded and success each try retention once. The fallback is
    // constant and never recursively reports its own failed sink.
    assert.equal(failedSinksOutput.split('\n').filter(line => line === 'Apollo diagnostic sink unavailable').length, 3);
    const failedSinksRecords = failedSinksOutput.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.equal(failedSinksRecords.length, 1, 'Quiet worker must not render attempt records');
    assert.equal(failedSinksRecords[0].event, 'observation.degraded');
    assert.deepEqual(JSON.parse(run(php, [fixture, 'controls'], { env })),
      { completed: controlsBefore.completed + 2, queued: 0, failed: controlsBefore.failed });
    assert.match(run(php, [fixture, 'failsinks-recover'], { env }), /Observation storage fixture restored/);
    stage = 'future-metric-health';
    assert.match(run(php, [fixture, 'future-metric'], { env }), /Future observation metric fixture ready/);
    const futureHealth = parseObservationReport(command(['apollo:observe', '--evaluate', '--no-interaction'], 1));
    assert.equal(futureHealth.status, 'degraded');
    assert.equal(futureHealth.metrics, null);
    assert.deepEqual(futureHealth.transition, []);
    assert.match(run(php, [fixture, 'failstore-recover'], { env }), /Observation storage fixture restored/);
    function retainedRecords() {
      const segments = ['events.previous.jsonl', 'events.jsonl'].map(name =>
        resolve(env.APOLLO_OBSERVATION_STORAGE, 'app/private/observability', name)).filter(existsSync);
      assert.ok(segments.length >= 1, 'At least one retained producer segment must exist');
      return segments.flatMap(path => {
        const raw = readFileSync(path, 'utf8');
        assert.ok(Buffer.byteLength(raw) <= 65536, 'Each retained segment must obey its size limit');
        assert.ok(!raw.includes(sentinel) && !raw.includes(hostileTrace));
        return raw.trim().split('\n').map(line => JSON.parse(line));
      });
    }
    // Check the early trace before recovery traffic can legitimately evict it.
    // Retention is bounded; the oracle must not require unlimited history.
    stage = 'retained-attempt-traces';
    const early = retainedRecords();
    assert.ok(early.some(record => record.event === 'api.completed' && record.outcome === 'success' && record.level === 'info' && record.trace_id === trace));
    assert.ok(early.some(record => record.event === 'queue.attempt' && record.outcome === 'released_after_exception' && record.trace_id === trace));
    assert.equal(early.filter(record => record.event === 'queue.attempt' && record.outcome === 'failed' && record.trace_id === trace).length, 2);
    assert.equal(early.filter(record => record.event === 'observation.degraded' && record.trace_id === storageAttempt.trace_id).length, 1);
    assert.equal(early.filter(record => record.event === 'queue.attempt' && record.outcome === 'success' && record.trace_id === storageAttempt.trace_id).length, 1);
    stage = 'coherent-health-incident';
    // Real HTTP/database failures must feed the middleware and alert evaluator.
    // Never inject samples or clear the observation window to manufacture proof.
    let incidentTrace;
    for (let request = 0; request < 20; request++) {
      const response = await fetch(`${base}/api/apollo/v1/diagnostic-fixture`, { signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 500);
      assert.equal((await response.json()).error.code, 'server_error');
      incidentTrace = response.headers.get('X-Apollo-Trace');
    }
    assert.ok(retainedRecords().some(record => record.event === 'api.completed' &&
      record.outcome === 'failed' && record.trace_id === incidentTrace));
    const incident = parseObservationReport(command(['apollo:observe', '--evaluate', '--no-interaction']));
    assert.equal(incident.transition.state, 'incident');
    assert.equal(incident.metrics.alert_active, true);
    stage = 'empty-metric-health';
    assert.match(run(php, [fixture, 'empty-metric'], { env }), /Empty observation metric fixture ready/);
    const emptyHealth = parseObservationReport(command(['apollo:observe', '--evaluate', '--no-interaction'], 1));
    assert.equal(emptyHealth.status, 'degraded');
    assert.equal(emptyHealth.metrics, null);
    assert.deepEqual(emptyHealth.transition, []);
    assert.match(run(php, [fixture, 'empty-metric-intact'], { env }), /Empty observation metric remained intact/);
    assert.match(run(php, [fixture, 'failstore-recover'], { env }), /Observation storage fixture restored/);
    const restoredIncident = parseObservationReport(command(['apollo:observe', '--evaluate', '--no-interaction']));
    assert.equal(restoredIncident.metrics.alert_active, true);
    assert.deepEqual(restoredIncident.transition, []);
    stage = 'coherent-health-recovery';
    assert.match(run(php, [fixture, 'restore-http'], { env }), /HTTP dependency fixture restored/);
    const summary = summarizeMetrics(incident.metrics);
    const slow = Object.values(incident.metrics.minutes).reduce((total, routes) => total +
      Object.values(routes).reduce((subtotal, sample) => subtotal + sample.requests - sample.histogram['1000'], 0), 0);
    const recoveryRequests = Math.max(20, summary.errors * 20 + 20, slow * 20 + 20);
    assert.ok(recoveryRequests <= 1000, 'Synthetic recovery traffic must remain bounded');
    let recoveryTrace;
    for (let request = 0; request < recoveryRequests; request++) {
      const response = await fetch(`${base}/api/apollo/v1/diagnostic-fixture`, { signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { data: { ok: true } });
      recoveryTrace = response.headers.get('X-Apollo-Trace');
    }
    const recovered = parseObservationReport(command(['apollo:observe', '--evaluate', '--no-interaction']));
    assert.equal(recovered.transition.state, 'recovered');
    assert.equal(recovered.metrics.alert_active, false);
    assert.ok(summarizeMetrics(recovered.metrics).requests > summary.requests,
      'Recovery must come from new successful observations, not counter replacement');
    await stopServer();
    assert.ok(!`${stdout}${stderr}`.includes(sentinel), 'Incident and recovery streams must not expose private synthetic data');
    stage = 'retained-recovery-trace';
    assert.match(recoveryTrace, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(retainedRecords().some(record => record.event === 'api.completed' &&
      record.outcome === 'success' && record.level === 'info' && record.trace_id === recoveryTrace));
  } catch (error) {
    error.observationStage = stage;
    throw error;
  } finally {
    await stopServer();
  }
}
