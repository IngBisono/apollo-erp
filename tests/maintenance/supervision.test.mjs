import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { pin } from '../../scripts/core/runtime.mjs';
import { startIdentityMaintenance, runIdentityMaintenance } from '../../scripts/platform/identity-maintenance.mjs';
import { superviseDeployment } from '../../scripts/platform/lifecycle/supervision.mjs';
import { awaitMaintenanceCycles } from './await-cycles.mjs';

const descriptor = join(tmpdir(), 'apollo-maintenance-synthetic', 'deployment.json');
test('two serial cycles never overlap and repeated stop cancels the delay', async () => {
  let active = 0; let count = 0; let twoCycles;
  const ready = new Promise(resolve => { twoCycles = resolve; });
  const maintenance = startIdentityMaintenance(descriptor, { intervalMs: 1, runCycle: async (path, { signal }) => {
    assert.equal(path, descriptor); assert.equal(signal.aborted, false); assert.equal(active++, 0);
    await delay(5); active--; if (++count === 2) twoCycles();
  } });
  await awaitMaintenanceCycles(maintenance, ready);
  await Promise.all([maintenance.stop(), maintenance.stop()]);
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
test('transient cycle failure reports only finite metadata and retries after the fixed delay', async () => {
  const reports = []; let count = 0; let recovered;
  const ready = new Promise(resolve => { recovered = resolve; });
  const starts = [];
  const maintenance = startIdentityMaintenance(descriptor, { intervalMs: 25, runCycle: async () => {
    starts.push(performance.now());
    if (++count === 1) throw new Error('SYNTHETIC-PRIVATE');
    recovered();
  }, onReport: report => reports.push(report) });
  await awaitMaintenanceCycles(maintenance, ready);
  assert.ok(starts[1] - starts[0] >= 20); assert.equal(count, 2);
  assert.deepEqual(reports, [{ event: 'identity.maintenance', status: 'unavailable' }]);
});
test('persistent failure reaches the test deadline and retires the periodic runner', async () => {
  let attempts = 0;
  const maintenance = startIdentityMaintenance(descriptor, { intervalMs: 1,
    runCycle: async () => { attempts++; throw new Error('SYNTHETIC-PRIVATE'); }, onReport: () => {} });
  await assert.rejects(awaitMaintenanceCycles(maintenance, new Promise(() => {}), 40),
    /Maintenance cycles exceeded the test deadline/);
  assert.ok(attempts >= 1);
  const retiredAt = attempts; await delay(10); assert.equal(attempts, retiredAt);
  await maintenance.stopped;
});
test('bounded cycle wait retires successful work without waiting for its deadline', async () => {
  let ready;
  const cycles = new Promise(resolve => { ready = resolve; });
  const maintenance = startIdentityMaintenance(descriptor, { runCycle: async () => ready() });
  await awaitMaintenanceCycles(maintenance, cycles, 1000);
  await maintenance.stopped;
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

function fixture(failure, descriptorFile = descriptor, start) {
  const events = []; const signals = new EventEmitter(); let finish; let reject;
  const maintenance = { stopped: new Promise((resolve, deny) => { finish = resolve; reject = deny; }),
    stop: async () => { events.push('maintenance-stop'); finish(); if (failure === 'stop') throw new Error('PRIVATE'); } };
  const options = { startObserver: () => ({ stopped: new Promise(() => {}), stop: async () => events.push('observer-stop') }),
    startMaintenance: path => { assert.equal(path, descriptorFile); events.push('maintenance-start');
      if (failure === 'start') throw new Error('PRIVATE'); return start ? start(path) : maintenance; } };
  const deployment = { server: { descriptor: { runtime_root: dirname(descriptorFile) }, exited: new Promise(() => {}) },
    worker: { exited: new Promise(() => {}) }, stop: async () => { events.push('deployment-stop'); } };
  return { events, signals, finish, reject, waiting: superviseDeployment(deployment, signals, options) };
}
test('the supervisor retires a blocked release verifier tree on SIGTERM', { timeout: 10000 }, async t => {
  const parent = realpathSync(tmpdir());
  const runtime = mkdtempSync(join(parent, 'apollo-maintenance-unit-'));
  const file = join(runtime, 'deployment.json');
  const ready = join(runtime, 'verifier.pid');
  const descendantReady = join(runtime, 'descendant.pid');
  t.after(() => {
    const resolved = realpathSync(runtime);
    assert.equal(dirname(resolved), parent); assert.equal(resolved, runtime);
    rmSync(runtime, { recursive: true });
  });
  for (const part of ['cache', 'environment', 'storage']) mkdirSync(join(runtime, part));
  writeFileSync(join(runtime, 'environment', '.env.apollo'), 'SYNTHETIC');
  writeFileSync(file, JSON.stringify({
    schema_version: 1, operator_id: 'operator-a', installation_id: 'f765b0ed-95fb-4f50-a76a-431bd5a4a12e',
    environment: 'local', release_sha: 'a'.repeat(40), core_revision: pin, runtime_root: runtime,
    database_name: 'apollo_a', trusted_origin: 'http://127.0.0.1:8080', cookie_name: 'apollo_a',
    key_reference: 'keyref:operator-a/app-v1',
  }));
  const writePid = "const fs = require('node:fs'); const ready = process.argv[1]; " +
    "fs.writeFileSync(ready + '.tmp', String(process.pid)); fs.renameSync(ready + '.tmp', ready); ";
  const descendant = writePid + 'setTimeout(() => {}, 12000)';
  const blocked = writePid + "require('node:child_process').spawn(process.execPath, " +
    "['-e', process.argv[2], process.argv[3]], { stdio: 'ignore', detached: process.platform === 'win32', windowsHide: true }); " +
    'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 13000);';
  const f = fixture(undefined, file, path => startIdentityMaintenance(path, {
    runCycle: (descriptorPath, options) => runIdentityMaintenance(descriptorPath, {
      ...options, verificationArgs: () => ['-e', blocked, ready, descendant, descendantReady],
    }),
  }));
  let descendantPid;
  try {
    const until = performance.now() + 4000;
    while (!existsSync(descendantReady) && performance.now() < until) await delay(20);
    const pid = Number(readFileSync(ready, 'utf8'));
    descendantPid = Number(readFileSync(descendantReady, 'utf8'));
    assert.ok(Number.isSafeInteger(pid) && pid > 0);
    assert.ok(Number.isSafeInteger(descendantPid) && descendantPid > 0 && descendantPid !== pid);
    process.kill(pid, 0);
    process.kill(descendantPid, 0);
    const started = performance.now();
    f.signals.emit('SIGTERM');
    await f.waiting;
    assert.ok(performance.now() - started < 4000);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    assert.throws(() => process.kill(descendantPid, 0), { code: 'ESRCH' });
    descendantPid = undefined;
    assert.deepEqual(f.events, ['maintenance-start', 'observer-stop', 'deployment-stop']);
  } finally {
    f.signals.emit('SIGTERM');
    try { await f.waiting; } finally {
      if (Number.isSafeInteger(descendantPid) && descendantPid > 0) {
        try { process.kill(descendantPid, 'SIGKILL'); }
        catch (error) { if (error.code !== 'ESRCH') throw error; }
      }
    }
  }
});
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
