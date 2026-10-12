import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { php, root, run } from '../../scripts/core/runtime.mjs';
import { validateMetrics } from '../../scripts/observability/report.mjs';

export function checkQueueTimeoutWorker(env) {
  const fixture = resolve(root, 'tests/observability/timeout-worker.php');
  const worker = resolve(root, 'tests/observability/worker.php');
  const call = action => run(php, [fixture, action], { env });
  const records = () => readFileSync(resolve(env.APOLLO_OBSERVATION_STORAGE, 'app/private/observability/events.jsonl'), 'utf8')
    .trim().split('\n').map(line => JSON.parse(line));
  function totals(expectedRequests, expectedErrors) {
    const metrics = JSON.parse(call('metrics'));
    validateMetrics(metrics);
    const samples = Object.values(metrics.minutes).map(routes => routes.queue).filter(Boolean);
    assert.equal(samples.reduce((sum, sample) => sum + sample.requests, 0), expectedRequests);
    assert.equal(samples.reduce((sum, sample) => sum + sample.errors, 0), expectedErrors);
  }
  function attempt(trace, outcome, count) {
    const matching = records().filter(record => record.event === 'queue.attempt' && record.trace_id === trace && record.outcome === outcome);
    assert.equal(matching.length, count);
    assert.ok(matching.every(record => record.entry_point === 'api'));
    assert.ok(!JSON.stringify(records()).includes(env.APOLLO_DIAGNOSTIC_SENTINEL));
  }
  function command(deadline, quiet = false) {
    const result = spawnSync(php, [worker, 'queue:work', 'database', '--queue=deadline', '--stop-when-empty',
      '--max-jobs=1', '--timeout=1', '--tries=3', '--sleep=0', '--max-time=10', '--no-interaction', ...(quiet ? ['--quiet'] : [])],
    { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 });
    assert.equal(result.error, undefined, 'The owned worker must not be killed by the test harness deadline');
    if (deadline) {
      assert.ok((result.status === null && result.signal === 'SIGKILL') || (result.status === 1 && result.signal === null),
        'A real Laravel deadline must terminate the daemon, not just throw a job exception');
    } else assert.equal(result.status, 0);
    assert.ok(!`${result.stdout}${result.stderr}`.includes(env.APOLLO_DIAGNOSTIC_SENTINEL));
  }
  // No --once: only the real daemon arms Laravel's PCNTL alarm.
  const queued = JSON.parse(call('seed'));
  command(true);
  assert.equal(JSON.parse(call('retryable')).hash, queued.hash);
  totals(1, 1);
  attempt(queued.trace_id, 'starting', 1);
  attempt(queued.trace_id, 'failed', 1);
  assert.match(call('release-fixture'), /Owned deadline reservation aged/);
  command(false);
  assert.match(call('after-retry'), /Deadline retry completed/);
  totals(2, 1);
  attempt(queued.trace_id, 'starting', 2);
  attempt(queued.trace_id, 'failed', 1);
  attempt(queued.trace_id, 'success', 1);

  const terminal = JSON.parse(call('terminal'));
  assert.notEqual(terminal.trace_id, queued.trace_id);
  command(true);
  assert.match(call('after-terminal'), /Terminal deadline retained safely/);
  totals(3, 2);
  attempt(terminal.trace_id, 'starting', 1);
  attempt(terminal.trace_id, 'failed', 1);

  const next = JSON.parse(call('next'));
  assert.notEqual(next.trace_id, queued.trace_id);
  assert.notEqual(next.trace_id, terminal.trace_id);
  command(false, true);
  assert.match(call('after-next'), /Following deadline job completed/);
  totals(4, 2);
  attempt(next.trace_id, 'success', 1);
  console.log('Apollo real PCNTL queue timeout integration verified');
}
