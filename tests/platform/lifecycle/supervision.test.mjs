import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runSupervisedDeployment, superviseDeployment } from '../../../scripts/platform/lifecycle/supervision.mjs';
import { deployLocal } from '../../../scripts/platform/lifecycle/deploy.mjs';
import { launchDeploymentHttp } from '../../../scripts/platform/lifecycle/http.mjs';
import { launchDeploymentWorker } from '../../../scripts/platform/lifecycle/worker.mjs';
import { ownChild } from '../../../scripts/platform/lifecycle/owned-child.mjs';
import { startRuntimeChildren } from '../../../scripts/platform/lifecycle/runtime-children.mjs';

function fixture({ stopFails = false, observationStopFails = false, observationStartFails = false } = {}) {
  let httpExit; let workerExit; let stops = 0;
  let observationExit; let observationFailure; let observationStarts = 0; let observationStops = 0;
  const events = []; const runtime = join(tmpdir(), 'apollo-supervision-synthetic');
  const server = { descriptor: { runtime_root: runtime }, exited: new Promise(resolve => { httpExit = resolve; }) };
  const worker = { exited: new Promise(resolve => { workerExit = resolve; }) };
  const observer = { stopped: new Promise((resolve, reject) => { observationExit = resolve; observationFailure = reject; }),
    stop: async () => {
      observationStops++; events.push('observation-stop'); observationExit();
      if (observationStopFails) throw new Error('SYNTHETIC-PRIVATE-OBSERVATION');
    } };
  const options = { startObserver: descriptor => {
    observationStarts++; events.push('observation-start'); assert.equal(descriptor, join(runtime, 'deployment.json'));
    if (observationStartFails) throw new Error('SYNTHETIC-PRIVATE-OBSERVATION');
    return observer;
  }, startMaintenance: () => ({ stopped: new Promise(() => {}), stop: async () => {} }),
    verifyMaintenanceRelease: () => {}, verifyMaintenanceComposition: () => {} };
  const signals = new EventEmitter();
  const deployment = { server, worker, stop: async () => {
    stops++; events.push('deployment-stop'); httpExit({ code: 0 }); workerExit({ code: 0 });
    if (stopFails) throw new Error('SYNTHETIC-PRIVATE-TEARDOWN');
  } };
  return { deployment, signals, httpExit, workerExit, observationExit, observationFailure, options, events,
    stops: () => stops, observationStarts: () => observationStarts, observationStops: () => observationStops };
}

for (const child of ['httpExit', 'workerExit']) {
  for (const code of [0, 1]) test(`unexpected ${child} code ${code} stops the deployment and rejects`, async () => {
    const f = fixture(); const waiting = superviseDeployment(f.deployment, f.signals, f.options);
    f[child]({ code });
    await assert.rejects(waiting, { code: 'child_exited' });
    assert.equal(f.stops(), 1);
    assert.equal(f.observationStops(), 1);
    assert.equal(f.signals.listenerCount('SIGINT') + f.signals.listenerCount('SIGTERM'), 0);
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) test(`owned ${signal} teardown succeeds without treating child exits as crashes`, async () => {
  const f = fixture(); const waiting = superviseDeployment(f.deployment, f.signals, f.options);
  assert.equal(f.observationStarts(), 1);
  f.signals.emit(signal); f.signals.emit(signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT');
  await waiting;
  assert.equal(f.stops(), 1);
  assert.deepEqual(f.events, ['observation-start', 'observation-stop', 'deployment-stop']);
  assert.equal(f.signals.listenerCount('SIGINT') + f.signals.listenerCount('SIGTERM'), 0);
});
test('teardown failure never prints a private error or becomes success', async () => {
  const f = fixture({ stopFails: true }); const waiting = superviseDeployment(f.deployment, f.signals, f.options);
  f.signals.emit('SIGTERM');
  await assert.rejects(waiting, error => {
    assert.equal(error.code, 'deployment_stop_failed');
    assert.equal(error.stack, undefined); assert.doesNotMatch(error.message, /SYNTHETIC/); return true;
  });
  assert.equal(f.stops(), 1);
});
test('observation cleanup failure still retires both children and remains a finite failure', async () => {
  const f = fixture({ observationStopFails: true });
  const waiting = superviseDeployment(f.deployment, f.signals, f.options);
  f.signals.emit('SIGTERM');
  await assert.rejects(waiting, error => {
    assert.equal(error.code, 'deployment_stop_failed'); assert.equal(error.stack, undefined);
    assert.doesNotMatch(error.message, /SYNTHETIC/); return true;
  });
  assert.equal(f.stops(), 1); assert.equal(f.observationStops(), 1);
});
test('observation startup failure retires an already-running deployment without leaking details', async () => {
  const f = fixture({ observationStartFails: true });
  await assert.rejects(superviseDeployment(f.deployment, f.signals, f.options), { code: 'observation_start_failed' });
  assert.equal(f.stops(), 1); assert.equal(f.observationStops(), 0);
  assert.equal(f.signals.listenerCount('SIGINT') + f.signals.listenerCount('SIGTERM'), 0);
});
for (const terminal of ['observationExit', 'observationFailure']) {
  test(`unexpected ${terminal} retires the deployment rather than disabling observation silently`, async () => {
    const f = fixture(); const waiting = superviseDeployment(f.deployment, f.signals, f.options);
    f[terminal](new Error('SYNTHETIC-PRIVATE-OBSERVATION'));
    await assert.rejects(waiting, { code: 'observation_exited' });
    assert.equal(f.stops(), 1); assert.equal(f.observationStops(), 1);
    assert.equal(f.signals.listenerCount('SIGINT') + f.signals.listenerCount('SIGTERM'), 0);
  });
}
for (const terminal of ['httpExit', 'workerExit', 'observationExit', 'observationFailure']) {
  for (const failure of ['stopFails', 'observationStopFails']) {
    test(`unexpected ${terminal} with ${failure} preserves unverified retirement`, async () => {
      const f = fixture({ [failure]: true });
      const waiting = superviseDeployment(f.deployment, f.signals, f.options);
      f[terminal](new Error('SYNTHETIC-PRIVATE-CRASH'));
      await assert.rejects(waiting, error => {
        assert.equal(error.code, 'deployment_stop_failed'); assert.equal(error.stack, undefined);
        assert.doesNotMatch(error.message, /SYNTHETIC/); return true;
      });
      assert.equal(f.stops(), 1); assert.equal(f.observationStops(), 1);
      assert.equal(f.signals.listenerCount('SIGINT') + f.signals.listenerCount('SIGTERM'), 0);
    });
  }
}
test('observer startup failure with failed deployment retirement preserves cleanup failure', async () => {
  const f = fixture({ observationStartFails: true, stopFails: true });
  await assert.rejects(superviseDeployment(f.deployment, f.signals, f.options), { code: 'deployment_stop_failed' });
  assert.equal(f.stops(), 1); assert.equal(f.observationStops(), 0);
  assert.equal(f.signals.listenerCount('SIGINT') + f.signals.listenerCount('SIGTERM'), 0);
});
test('startup handoff retains the owned observer and closes it on a steady-state signal', async () => {
  const f = fixture();
  const waiting = runSupervisedDeployment(async () => f.deployment, f.signals, f.options);
  await Promise.resolve();
  f.signals.emit('SIGTERM'); await waiting;
  assert.equal(f.observationStarts(), 1); assert.equal(f.observationStops(), 1); assert.equal(f.stops(), 1);
});
for (const signal of ['SIGINT', 'SIGTERM']) test(`startup ${signal} reaches the pending start before ready`, async () => {
  const signals = new EventEmitter(); let startupSignal; let stops = 0; let ready = false;
  const waiting = runSupervisedDeployment(async signal => {
    startupSignal = signal;
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    stops++;
    const error = new Error('Cancelled after owned cleanup'); error.code = 'deployment_cancelled';
    throw error;
  }, signals).then(() => { ready = !startupSignal.aborted; });
  signals.emit(signal);
  await waiting;
  assert.equal(startupSignal.aborted, true); assert.equal(stops, 1); assert.equal(ready, false);
  assert.equal(signals.listenerCount('SIGINT') + signals.listenerCount('SIGTERM'), 0);
});
test('cancelled startup with failed cleanup stays a failure', async () => {
  const signals = new EventEmitter();
  const waiting = runSupervisedDeployment(async signal => {
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    const error = new Error('Private cleanup failure'); error.code = 'deployment_stop_failed'; throw error;
  }, signals);
  signals.emit('SIGTERM');
  await assert.rejects(waiting, { code: 'deployment_stop_failed' });
});
test('pre-cancelled deployment and child launchers never open a descriptor or spawn', async () => {
  const cancellation = new AbortController(); cancellation.abort();
  await assert.rejects(deployLocal('SYNTHETIC-PRIVATE-NOT-A-PATH', '', {}, { signal: cancellation.signal }),
    { code: 'deployment_cancelled' });
  await assert.rejects(launchDeploymentHttp('SYNTHETIC-PRIVATE-NOT-A-PATH', { signal: cancellation.signal }),
    { code: 'http_start_failed' });
  await assert.rejects(launchDeploymentWorker('SYNTHETIC-PRIVATE-NOT-A-PATH', { signal: cancellation.signal }),
    { code: 'worker_start_failed' });
});
test('cancellation while worker readiness is pending closes both real owned children, without ready/checkpoint', async () => {
  const signals = new EventEmitter(); const children = []; let checkpoint = false; let ready = false;
  let workerStarted;
  const pending = new Promise(resolve => { workerStarted = resolve; });
  const child = () => {
    const process = spawn(globalThis.process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
    const owned = ownChild(process); children.push({ process, ...owned }); return owned;
  };
  const waiting = runSupervisedDeployment(async signal => {
    const runtime = await startRuntimeChildren(async () => child(), async () => {
      const worker = child(); workerStarted();
      // The real worker launcher owns cleanup before it has a ready handle.
      try { await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })); signal.throwIfAborted(); }
      finally { await worker.stop(); }
    }, signal);
    checkpoint = true; ready = true; return runtime;
  }, signals);
  await pending; signals.emit('SIGTERM');
  try {
    await waiting;
    assert.equal(ready, false); assert.equal(checkpoint, false); assert.equal(children.length, 2);
    for (const owned of children) {
      await owned.exited;
      assert.ok(owned.process.exitCode !== null || owned.process.signalCode !== null);
    }
  } finally { await Promise.all(children.map(owned => owned.stop())); }
});
