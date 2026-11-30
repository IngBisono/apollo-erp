import assert from 'node:assert/strict';
import childProcess, { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { php, pin, root } from '../../scripts/core/runtime.mjs';
import { startIdentityMaintenance, runIdentityMaintenance } from '../../scripts/platform/identity-maintenance.mjs';
import { superviseDeployment } from '../../scripts/platform/lifecycle/supervision.mjs';
import { awaitMaintenanceCycles } from './await-cycles.mjs';

const descriptor = join(tmpdir(), 'apollo-maintenance-synthetic', 'deployment.json');
const releaseSha = 'a'.repeat(40);
const releaseOptions = { verifiedReleaseSha: releaseSha };
test('two serial cycles never overlap and repeated stop cancels the delay', async () => {
  let active = 0; let count = 0; let twoCycles;
  const ready = new Promise(resolve => { twoCycles = resolve; });
  const maintenance = startIdentityMaintenance(descriptor, { ...releaseOptions, intervalMs: 1, runCycle: async (path, { signal }) => {
    assert.equal(path, descriptor); assert.equal(signal.aborted, false); assert.equal(active++, 0);
    await delay(5); active--; if (++count === 2) twoCycles();
  } });
  await awaitMaintenanceCycles(maintenance, ready);
  await Promise.all([maintenance.stop(), maintenance.stop()]);
  await maintenance.stopped; await delay(10); assert.equal(count, 2); assert.equal(active, 0);
});
test('stop waits for the running cycle to retire', async () => {
  let retire; let retired = false;
  const maintenance = startIdentityMaintenance(descriptor, { ...releaseOptions, runCycle: async (_, { signal }) => {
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
  const maintenance = startIdentityMaintenance(descriptor, { ...releaseOptions, intervalMs: 25, runCycle: async () => {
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
  const maintenance = startIdentityMaintenance(descriptor, { ...releaseOptions, intervalMs: 1,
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
  const maintenance = startIdentityMaintenance(descriptor, { ...releaseOptions, runCycle: async () => ready() });
  await awaitMaintenanceCycles(maintenance, cycles, 1000);
  await maintenance.stopped;
});
test('cancellation cannot turn a failed child retirement into success', async () => {
  const maintenance = startIdentityMaintenance(descriptor, { ...releaseOptions, runCycle: async (_, { signal }) => {
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    const error = new Error('PRIVATE'); error.code = 'maintenance_stop_failed'; throw error;
  } });
  await assert.rejects(maintenance.stop(), { code: 'maintenance_stop_failed' });
  await assert.rejects(maintenance.stopped, { code: 'maintenance_stop_failed' });
});
test('pre-aborted execution never opens a descriptor or launches PHP', async () => {
  const cancellation = new AbortController(); cancellation.abort();
  await assert.rejects(runIdentityMaintenance('not-an-absolute-path', { ...releaseOptions, signal: cancellation.signal }),
    { code: 'maintenance_unavailable' });
});
for (const intervalMs of [0, -1, NaN, 600001, 0.5]) test(`invalid interval ${intervalMs} is rejected`, () => {
  assert.throws(() => startIdentityMaintenance(descriptor, { ...releaseOptions, intervalMs }), { code: 'maintenance_invalid' });
});

function fixture(failure, descriptorFile = descriptor, start) {
  const events = []; const signals = new EventEmitter(); let finish; let reject;
  const maintenance = { stopped: new Promise((resolve, deny) => { finish = resolve; reject = deny; }),
    stop: async () => { events.push('maintenance-stop'); finish(); if (failure === 'stop') throw new Error('PRIVATE'); } };
  const options = { startObserver: () => ({ stopped: new Promise(() => {}), stop: async () => events.push('observer-stop') }),
    startMaintenance: (path, options) => {
      assert.equal(path, descriptorFile); assert.equal(options.verifiedReleaseSha, releaseSha);
      events.push('maintenance-start');
      if (failure === 'start') throw new Error('PRIVATE');
      return start ? start(path, options) : maintenance;
    } };
  const deployment = { server: { descriptor: { runtime_root: dirname(descriptorFile), release_sha: releaseSha },
    exited: new Promise(() => {}) },
    worker: { exited: new Promise(() => {}) }, stop: async () => { events.push('deployment-stop'); } };
  return { events, signals, finish, reject, waiting: superviseDeployment(deployment, signals, options) };
}
function maintenanceDescriptor(t) {
  const parent = realpathSync(tmpdir());
  const runtime = mkdtempSync(join(parent, 'apollo-maintenance-unit-'));
  const file = join(runtime, 'deployment.json');
  t.after(() => {
    const resolved = realpathSync(runtime);
    assert.equal(dirname(resolved), parent); assert.equal(resolved, runtime);
    rmSync(runtime, { recursive: true });
  });
  for (const part of ['cache', 'environment', 'storage']) mkdirSync(join(runtime, part));
  writeFileSync(join(runtime, 'environment', '.env.apollo'), 'SYNTHETIC');
  writeFileSync(file, JSON.stringify({
    schema_version: 1, operator_id: 'operator-a', installation_id: 'f765b0ed-95fb-4f50-a76a-431bd5a4a12e',
    environment: 'local', release_sha: releaseSha, core_revision: pin, runtime_root: runtime,
    database_name: 'apollo_a', trusted_origin: 'http://127.0.0.1:8080', cookie_name: 'apollo_a',
    key_reference: 'keyref:operator-a/app-v1',
  }));
  return file;
}

function executeSyntheticPhp(code, onChild = () => {}) {
  return (command, args, options, callback) => {
    assert.equal(command, php);
    assert.deepEqual(args, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'apps/apollo/identity-maintenance.php')]);
    assert.equal(options.maxBuffer, 1024);
    const child = execFile(command, [...args.slice(0, -1), '-r', code], options, callback);
    onChild(child);
    return child;
  };
}

test('verified passes skip synchronous checks and retire on descriptor SHA substitution', { timeout: 10000 }, async t => {
  const file = maintenanceDescriptor(t);
  const replacement = JSON.parse(readFileSync(file, 'utf8'));
  replacement.release_sha = 'b'.repeat(40);
  const unexpectedSyncCommand = () => { throw new Error('Unexpected synchronous child process'); };
  const execSpy = t.mock.method(childProcess, 'execFileSync', unexpectedSyncCommand);
  const spawnSpy = t.mock.method(childProcess, 'spawnSync', unexpectedSyncCommand);
  syncBuiltinESMExports();
  t.after(() => {
    execSpy.mock.restore(); spawnSpy.mock.restore();
    syncBuiltinESMExports();
  });

  let launches = 0;
  let passes = 0;
  const reports = [];
  const execute = executeSyntheticPhp('echo "Apollo identity maintenance completed.\\n";', () => { launches++; });
  const f = fixture(undefined, file, (path, options) => startIdentityMaintenance(path, {
    ...options, intervalMs: 20, onReport: report => reports.push(report),
    runCycle: async (descriptorPath, options) => {
      await runIdentityMaintenance(descriptorPath, { ...options, execute });
      if (++passes === 2) writeFileSync(file, JSON.stringify(replacement));
    },
  }));
  try {
    await Promise.race([assert.rejects(f.waiting, { code: 'maintenance_release_mismatch' }),
      delay(5000, undefined, { ref: false }).then(() => {
      throw new Error('Maintenance did not retire within the test deadline');
    })]);
    assert.equal(passes, 2);
    assert.equal(launches, 2);
    assert.equal(execSpy.mock.callCount() + spawnSpy.mock.callCount(), 0);
    assert.deepEqual(reports, []);
    assert.deepEqual(f.events, ['maintenance-start', 'observer-stop', 'deployment-stop']);
  } finally {
    f.signals.emit('SIGTERM');
    await f.waiting.catch(() => {});
  }
});

test('a mismatched release SHA is terminal even without the private environment file', async t => {
  const file = maintenanceDescriptor(t);
  const replacement = JSON.parse(readFileSync(file, 'utf8'));
  replacement.release_sha = 'b'.repeat(40);
  writeFileSync(file, JSON.stringify(replacement));
  unlinkSync(join(dirname(file), 'environment', '.env.apollo'));

  const execute = t.mock.fn(() => { throw new Error('Unexpected PHP launch'); });
  let reportUnavailable;
  const unavailable = new Promise(resolve => { reportUnavailable = resolve; });
  const maintenance = startIdentityMaintenance(file, {
    ...releaseOptions,
    onReport: report => reportUnavailable(report.status),
    runCycle: (path, options) => runIdentityMaintenance(path, { ...options, execute }),
  });
  try {
    assert.equal(await Promise.race([maintenance.stopped, unavailable]), 'maintenance_release_mismatch');
  } finally {
    await maintenance.stop();
    assert.equal(execute.mock.callCount(), 0);
  }
});

test('the supervisor retires a running PHP pass on SIGTERM', { timeout: 12000 }, async t => {
  let child;
  let phpReady;
  const ready = new Promise(resolve => { phpReady = resolve; });
  const execute = executeSyntheticPhp('echo "ready"; sleep(15);', launched => {
    child = launched;
    child.stdout.once('data', phpReady);
  });
  const f = fixture(undefined, maintenanceDescriptor(t), (path, options) => startIdentityMaintenance(path, {
    ...options, onReport: () => {},
    runCycle: (descriptorPath, options) => runIdentityMaintenance(descriptorPath, { ...options, execute }),
  }));
  let readyTimer;
  try {
    await Promise.race([ready, new Promise((_, reject) => {
      readyTimer = setTimeout(() => reject(new Error('PHP did not start within the test deadline')), 4000);
    })]);
    process.kill(child.pid, 0);
    const started = performance.now();
    f.signals.emit('SIGTERM');
    await f.waiting;
    assert.ok(performance.now() - started < 7500);
    assert.throws(() => process.kill(child.pid, 0), { code: 'ESRCH' });
    assert.deepEqual(f.events, ['maintenance-start', 'observer-stop', 'deployment-stop']);
  } finally {
    clearTimeout(readyTimer);
    f.signals.emit('SIGTERM');
    await f.waiting;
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
