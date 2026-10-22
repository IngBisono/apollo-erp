import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { startIdentityMaintenance, runIdentityMaintenance } from '../../scripts/platform/identity-maintenance.mjs';
import { superviseDeployment } from '../../scripts/platform/lifecycle/supervision.mjs';

const descriptor = join(tmpdir(), 'apollo-maintenance-synthetic', 'deployment.json');
test('two serial cycles never overlap and repeated stop cancels the delay', async () => {
  let active = 0; let count = 0; let twoCycles;
  const ready = new Promise(resolve => { twoCycles = resolve; });
  const maintenance = startIdentityMaintenance(descriptor, { intervalMs: 1, runCycle: async (path, { signal }) => {
    assert.equal(path, descriptor); assert.equal(signal.aborted, false); assert.equal(active++, 0);
    await delay(5); active--; if (++count === 2) twoCycles();
  } });
  await ready; await Promise.all([maintenance.stop(), maintenance.stop()]);
  await maintenance.stopped; await delay(10); assert.equal(count, 2); assert.equal(active, 0);
});
test('stop waits for the running cycle to retire', async () => {
  let retire; let retired = false;
  const maintenance = startIdentityMaintenance(descriptor, { runCycle: async (_, { signal }) => {
    await new Promise(resolve => { retire = resolve; signal.addEventListener('abort', () => { retired = true; }); });
  } });
  let settled = false; const stopping = maintenance.stop().then(() => { settled = true; });
  await Promise.resolve(); assert.equal(retired, true); assert.equal(settled, false);
  retire(); await stopping; assert.equal(settled, true);
});
test('cycle failure reports only finite metadata, stops, and cannot be declared a successful shutdown', async () => {
  const reports = []; let count = 0;
  const maintenance = startIdentityMaintenance(descriptor, { intervalMs: 1, runCycle: async () => {
    count++; throw new Error('SYNTHETIC-PRIVATE');
  }, onReport: report => reports.push(report) });
  await assert.rejects(maintenance.stopped, { code: 'maintenance_unavailable' });
  await assert.rejects(maintenance.stop(), error => {
    assert.equal(error.stack, undefined); assert.doesNotMatch(error.message, /SYNTHETIC/); return true;
  });
  assert.equal(count, 1); assert.deepEqual(reports, [{ event: 'identity.maintenance', status: 'unavailable' }]);
});
test('cancellation cannot turn a failed child retirement into success', async () => {
  const maintenance = startIdentityMaintenance(descriptor, { runCycle: async (_, { signal }) => {
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    const error = new Error('PRIVATE'); error.code = 'maintenance_stop_failed'; throw error;
  } });
  await assert.rejects(maintenance.stop(), { code: 'maintenance_stop_failed' });
  await assert.rejects(maintenance.stopped, { code: 'maintenance_stop_failed' });
});
test('pre-aborted execution never opens a descriptor or launches PHP', async () => {
  const cancellation = new AbortController(); cancellation.abort();
  await assert.rejects(runIdentityMaintenance('not-an-absolute-path', { signal: cancellation.signal }),
    { code: 'maintenance_unavailable' });
});
for (const intervalMs of [0, -1, NaN, 600001, 0.5]) test(`invalid interval ${intervalMs} is rejected`, () => {
  assert.throws(() => startIdentityMaintenance(descriptor, { intervalMs }), { code: 'maintenance_invalid' });
});

function fixture(failure) {
  const events = []; const signals = new EventEmitter(); let finish; let reject;
  const maintenance = { stopped: new Promise((resolve, deny) => { finish = resolve; reject = deny; }),
    stop: async () => { events.push('maintenance-stop'); finish(); if (failure === 'stop') throw new Error('PRIVATE'); } };
  const options = { startObserver: () => ({ stopped: new Promise(() => {}), stop: async () => events.push('observer-stop') }),
    startMaintenance: path => { assert.equal(path, descriptor); events.push('maintenance-start');
      if (failure === 'start') throw new Error('PRIVATE'); return maintenance; } };
  const deployment = { server: { descriptor: { runtime_root: join(tmpdir(), 'apollo-maintenance-synthetic') }, exited: new Promise(() => {}) },
    worker: { exited: new Promise(() => {}) }, stop: async () => { events.push('deployment-stop'); } };
  return { events, signals, finish, reject, waiting: superviseDeployment(deployment, signals, options) };
}
test('supervisor owns maintenance and stops it before retiring the runtime', async () => {
  const f = fixture(); f.signals.emit('SIGTERM'); await f.waiting;
  assert.deepEqual(f.events, ['maintenance-start', 'maintenance-stop', 'observer-stop', 'deployment-stop']);
  assert.equal(f.signals.listenerCount('SIGINT') + f.signals.listenerCount('SIGTERM'), 0);
});
test('maintenance startup failure retires the observer and deployment', async () => {
  const f = fixture('start'); await assert.rejects(f.waiting, { code: 'maintenance_start_failed' });
  assert.deepEqual(f.events, ['maintenance-start', 'observer-stop', 'deployment-stop']);
});
for (const event of ['finish', 'reject']) test(`unexpected maintenance ${event} retires the deployment`, async () => {
  const f = fixture(); f[event](new Error('PRIVATE')); await assert.rejects(f.waiting, { code: 'maintenance_exited' });
  assert.equal(f.events.at(-1), 'deployment-stop');
});
test('maintenance stop failure is retained while the rest of the deployment is retired', async () => {
  const f = fixture('stop'); f.signals.emit('SIGINT');
  await assert.rejects(f.waiting, { code: 'deployment_stop_failed' });
  assert.equal(f.events.at(-1), 'deployment-stop');
});
