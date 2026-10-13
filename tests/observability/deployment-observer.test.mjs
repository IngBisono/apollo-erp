import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { readObservationProcess, startDeploymentObserver } from '../../scripts/observability/deployment-observer.mjs';

const healthy = () => ({ schema_version: 1, event: 'observation.health',
  trace_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', entry_point: 'cli', status: 'healthy',
  metrics: { schema_version: 1, minutes: [], alert_active: false, alerts: [] }, transition: [] });
const transition = state => {
  const report = healthy(); report.metrics.alert_active = state === 'incident';
  report.transition = { event: 'observation.alert', state, severity: 'page', runbook: 'apollo-red' };
  report.metrics.alerts = [{ ...report.transition, timestamp: '2026-10-12T00:00:00Z' }];
  return report;
};

test('periodic observer evaluates repeatedly without overlapping its owned cycles', async () => {
  let running = 0; let maximum = 0; let calls = 0; let second;
  const observed = new Promise(resolve => { second = resolve; });
  const reports = [];
  const observer = startDeploymentObserver('owned-descriptor', { intervalMs: 10,
    runCycle: async (_descriptor, { signal }) => {
      calls++; running++; maximum = Math.max(maximum, running);
      assert.equal(signal.aborted, false); await delay(30); running--;
      return calls === 1 ? transition('incident') : transition('recovered');
    }, onReport: event => { reports.push(event); if (reports.length === 2) second(); },
  });
  try { await observed; } finally { await observer.stop(); }
  assert.equal(maximum, 1); assert.equal(calls, 2);
  assert.deepEqual(reports.map(report => report.transition.state), ['incident', 'recovered']);
  assert.ok(reports.every(Object.isFrozen));
  await delay(30); assert.equal(calls, 2);
});

test('failed, malformed and private cycle results emit bounded degradation, never raw data', async () => {
  const cases = [async () => { throw new Error('SYNTHETIC-PRIVATE-PASSWORD'); },
    async () => ({ ...healthy(), password: 'SYNTHETIC-PRIVATE-PASSWORD' })];
  for (const runCycle of cases) {
    let delivered;
    const observed = new Promise(resolve => { delivered = resolve; });
    const reports = [];
    const observer = startDeploymentObserver('owned-descriptor', { intervalMs: 10, runCycle,
      onReport: event => { reports.push(event); delivered(); } });
    try { await observed; } finally { await observer.stop(); }
    assert.deepEqual(reports, [{ event: 'observation.health', status: 'degraded', transition: [] }]);
    assert.ok(!JSON.stringify(reports).includes('SYNTHETIC'));
  }
});

test('stop aborts the in-flight owned cycle and waits before allowing teardown', async () => {
  let begun; let ended = false; let calls = 0; let publications = 0;
  const started = new Promise(resolve => { begun = resolve; });
  const observer = startDeploymentObserver('owned-descriptor', { intervalMs: 10,
    runCycle: async (_descriptor, { signal }) => {
      calls++; begun();
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      await delay(10); ended = true; signal.throwIfAborted();
    }, onReport: () => { publications++; },
  });
  await started; await observer.stop(); await observer.stopped;
  assert.equal(ended, true); assert.equal(calls, 1); assert.equal(publications, 0);
});

test('invalid period never starts an observation cycle', () => {
  for (const intervalMs of [0, -1, NaN, Infinity, 600001]) {
    assert.throws(() => startDeploymentObserver('owned-descriptor', { intervalMs }),
      error => error.code === 'observation_invalid' && error.stack === undefined);
  }
});

test('private report sink failure has one constant fallback and cannot leak or recurse', async () => {
  const original = process.stderr.write; let captured = ''; let notified;
  const observed = new Promise(resolve => { notified = resolve; });
  process.stderr.write = value => { captured += value; notified(); return true; };
  let observer;
  try {
    observer = startDeploymentObserver('owned-descriptor', { intervalMs: 100,
      runCycle: async () => healthy(), onReport: () => { throw new Error('SYNTHETIC-PRIVATE'); } });
    await Promise.race([observed, delay(500).then(() => { throw new Error('Private sink failure was silent'); })]);
    await observer.stop();
    assert.equal(captured, 'Apollo private observation sink unavailable.\n');
  } finally { if (observer) await observer.stop(); process.stderr.write = original; }
});

test('owned process accepts a coherent report and rejects private stderr, extra output and wrong status', async () => {
  const report = JSON.stringify(healthy());
  for (const [program, succeeds] of [
    [`process.stdout.write(${JSON.stringify(report)});`, true],
    [`process.stdout.write(${JSON.stringify(report)});process.stderr.write('SYNTHETIC-PRIVATE');`, false],
    [`process.stdout.write(${JSON.stringify(report + '\n' + report)});`, false],
    [`process.stdout.write(${JSON.stringify(report)});process.exitCode=1;`, false],
    [`process.stdout.write('x'.repeat(300001));`, false],
  ]) {
    const child = spawn(process.execPath, ['-e', program], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const result = readObservationProcess(child, { timeoutMs: 2000 });
    if (succeeds) assert.equal((await result).status, 'healthy');
    else await assert.rejects(result, error => error.code === 'observation_unavailable' &&
      error.stack === undefined && !error.message.includes('SYNTHETIC'));
    assert.ok(child.exitCode !== null || child.signalCode !== null);
  }
});

test('owned process timeout and cancellation terminate actual children and retire capture listeners', async () => {
  for (const cancelled of [false, true]) {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const cancellation = new AbortController();
    const result = readObservationProcess(child, { timeoutMs: cancelled ? 2000 : 30, signal: cancellation.signal });
    if (cancelled) cancellation.abort();
    await assert.rejects(result, { code: 'observation_unavailable' });
    assert.ok(child.exitCode !== null || child.signalCode !== null);
    assert.equal(child.stdout.listenerCount('data') + child.stderr.listenerCount('data'), 0);
  }
});

test('failed owned cleanup rejects read and observer stop finitely, never claims that the child died', async () => {
  const fake = () => Object.assign(new EventEmitter(), { pid: 1, exitCode: null, signalCode: null,
    stdout: new PassThrough(), stderr: new PassThrough(),
    kill: () => { throw new Error('SYNTHETIC-PRIVATE-CLEANUP'); },
  });
  const bounded = promise => Promise.race([promise,
    delay(500).then(() => { throw new Error('Failed cleanup did not settle'); })]);
  const child = fake();
  await assert.rejects(bounded(readObservationProcess(child, { timeoutMs: 10 })),
    error => error.code === 'observation_stop_failed' && error.stack === undefined && !error.message.includes('SYNTHETIC'));
  assert.equal(child.exitCode, null); assert.equal(child.signalCode, null);
  assert.equal(child.stdout.listenerCount('data') + child.stderr.listenerCount('data'), 0);

  const pendingChild = fake(); let started; let calls = 0; let publications = 0;
  const running = new Promise(resolve => { started = resolve; });
  const observer = startDeploymentObserver('owned-descriptor', { intervalMs: 10,
    runCycle: (_descriptor, { signal }) => { calls++; started(); return readObservationProcess(pendingChild, { signal }); },
    onReport: () => { publications++; },
  });
  const stopped = assert.rejects(observer.stopped, { code: 'observation_stop_failed' });
  await running;
  await assert.rejects(bounded(observer.stop()), { code: 'observation_stop_failed' }); await stopped;
  assert.equal(calls, 1); assert.equal(publications, 0);
  assert.equal(pendingChild.exitCode, null);
  assert.equal(pendingChild.stdout.listenerCount('data') + pendingChild.stderr.listenerCount('data'), 0);
});

test('an exited process with streams still open cannot leave observation waiting forever', async () => {
  let kills = 0;
  const child = Object.assign(new EventEmitter(), { pid: 1, exitCode: 0, signalCode: null,
    stdout: new PassThrough(), stderr: new PassThrough(), kill: () => { kills++; },
  });
  const reading = readObservationProcess(child, { timeoutMs: 10 });
  try {
    await assert.rejects(Promise.race([reading, delay(1800).then(() => {
      throw new Error('Close deadline did not settle');
    })]), { code: 'observation_stop_failed' });
    assert.equal(kills, 0, 'Never signal a process already known to have exited');
    assert.equal(child.stdout.destroyed, true); assert.equal(child.stderr.destroyed, true);
    assert.equal(child.stdout.listenerCount('data') + child.stderr.listenerCount('data'), 0);
  } finally {
    child.emit('close', 0, null); await reading.catch(() => {});
    child.stdout.destroy(); child.stderr.destroy();
  }
});

test('observer cancellation does not hide missing close after its console exited', async () => {
  const child = Object.assign(new EventEmitter(), { pid: 1, exitCode: 0, signalCode: null,
    stdout: new PassThrough(), stderr: new PassThrough(), kill: () => assert.fail('Exited PID must not be signalled'),
  });
  const observer = startDeploymentObserver('owned-descriptor', {
    runCycle: (_descriptor, { signal }) => readObservationProcess(child, { signal }),
    onReport: () => assert.fail('Cancellation must not publish'),
  });
  const stopped = assert.rejects(observer.stopped, { code: 'observation_stop_failed' });
  try { await assert.rejects(observer.stop(), { code: 'observation_stop_failed' }); await stopped; }
  finally { child.emit('close', 0, null); child.stdout.destroy(); child.stderr.destroy(); }
});
