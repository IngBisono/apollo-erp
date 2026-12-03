import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import test from 'node:test';
import { activateRestoredOperator, backupOperator, restoreOperator } from '../../../scripts/platform/backup/operator.mjs';
import { verifyBackup } from '../../../scripts/platform/backup/archive.mjs';
import { backupFailure, durability, readOwnedFile } from '../../../scripts/platform/backup/files.mjs';
import { backupFixture, opaqueFailure, replaceHistoricalEntry } from './fixture.mjs';

function context(t) {
  const f = backupFixture(t); const runtime = join(f.owned, 'runtime');
  const storageRoot = join(runtime, 'storage');
  for (const part of ['private', 'public']) mkdirSync(join(storageRoot, 'app', part), { recursive: true });
  let restored = false; let restores = 0;
  const control = { layout: { descriptor: { ...f.descriptor, runtime_root: runtime }, storageRoot },
    inspect: async kind => { if (kind === 'target' && restored) throw new Error('not empty'); return f.identity; },
    dump: async output => pipeline(readOwnedFile(f.files[0].source).stream, output),
    restore: async (path, restoreId, snapshotId) => {
      restores++;
      assert.match(restoreId, /^[0-9a-f-]{36}$/);
      assert.match(snapshotId, /^[0-9a-f-]{36}$/);
      assert.deepEqual(readFileSync(path), f.contents[0]); restored = restoreId;
    },
    verify: async id => { assert.equal(id, restored); },
  };
  const options = { control, key: f.key, directory: f.directory, workDirectory: join(f.owned, 'work') };
  return { ...f, control, options, storageRoot, restores: () => restores, setRestored: () => { restored = true; } };
}

test('offline orchestration copies authenticated files, cleans private scratch and reports offline recovery', async t => {
  const f = context(t); await f.seal();
  const result = await restoreOperator(f.options);
  assert.equal(result.status, 'restored-offline'); assert.equal(f.restores(), 1);
  assert.match(result.restore_id, /^[0-9a-f-]{36}$/);
  assert.equal(existsSync(f.options.workDirectory), false);
  assert.deepEqual(readFileSync(join(f.storageRoot, 'app/private/passenger-document.txt')), f.contents[1]);
  assert.equal(readFileSync(join(f.storageRoot, 'app/public/empty.txt')).length, 0);
  console.log('Apollo offline backup orchestration verified');
});

test('backup skips the reserved checkpoint subtree and keeps neighboring files', async t => {
  const f = context(t);
  const privateRoot = join(f.storageRoot, 'app/private');
  const historical = join(privateRoot, 'CheckPoints');
  mkdirSync(historical);
  writeFileSync(join(historical, 'historical.json'), 'synthetic checkpoint');
  writeFileSync(join(privateRoot, 'checkpoints-report.txt'), 'synthetic neighboring data');
  await backupOperator(f.options);
  const manifest = await verifyBackup(f);
  assert.deepEqual(manifest.files.map(entry => entry.path),
    ['database.dump', 'storage/app/private/checkpoints-report.txt']);
});

test('authenticated historical checkpoints block extraction and SQL; an equivalent neighbor restores', async t => {
  const f = context(t); await f.seal();
  for (const path of ['storage/app/private/checkpoints/old.json', 'storage/app/private/CHECKPOINTS/old.json',
    'storage/app/private/CHECKP~1/old.json']) {
    const reset = replaceHistoricalEntry(f, path);
    try {
      await assert.rejects(restoreOperator(f.options), opaqueFailure);
      assert.equal(f.restores(), 0);
      assert.equal(existsSync(f.options.workDirectory), false);
      assert.deepEqual(readdirSync(join(f.storageRoot, 'app/private')), []);
    } finally { reset(); }
  }
  const reset = replaceHistoricalEntry(f, 'storage/app/private/checkpoints-report.txt');
  try {
    const result = await restoreOperator(f.options);
    assert.equal(result.status, 'restored-offline');
    assert.equal(f.restores(), 1);
    assert.deepEqual(readFileSync(join(f.storageRoot, 'app/private/checkpoints-report.txt')), f.contents[1]);
  } finally { reset(); }
});

test('activation requires a receipt identifier, explicit commit acknowledgment and unchanged offline identity', async t => {
  const f = context(t);
  const restoreId = randomUUID();
  const options = { control: f.control, restoreId };
  f.control.activate = t.mock.fn(async id => id === restoreId);
  await assert.rejects(activateRestoredOperator({ ...options, restoreId: 'invalid' }), { code: 'backup_unavailable' });
  assert.equal(f.control.activate.mock.callCount(), 0);
  await assert.rejects(activateRestoredOperator({ ...options, restoreId: randomUUID() }), { code: 'backup_unavailable' });
  assert.deepEqual(await activateRestoredOperator(options), { restore_id: restoreId, status: 'activated-offline' });

  for (const failure of ['lost-acknowledgment', 'unrecognized-result', 'identity-drift']) {
    f.control.inspect = async () => f.identity;
    f.control.activate = async () => {
      if (failure === 'lost-acknowledgment') throw new Error('private detail');
      if (failure === 'unrecognized-result') return undefined;
      f.control.inspect = async () => ({ ...f.identity, runtime_role: 'changed' });
      return true;
    };
    await assert.rejects(activateRestoredOperator(options), error =>
      opaqueFailure(error) && error.code === 'backup_recovery_uncertain');
  }
});

test('pre-existing storage is preserved and no SQL restore is attempted', async t => {
  const f = context(t); await f.seal(); const path = join(f.storageRoot, 'app/private/existing.txt');
  writeFileSync(path, 'keep'); await assert.rejects(restoreOperator(f.options), opaqueFailure);
  assert.equal(readFileSync(path, 'utf8'), 'keep'); assert.equal(f.restores(), 0);
  assert.equal(existsSync(f.options.workDirectory), false);
});

test('postcommit identity drift or an unavailable offline inspection retains the candidate without a recovery receipt', async t => {
  for (const field of ['app_key_fingerprint', 'runtime_role', 'unavailable']) {
    const f = context(t); await f.seal(); const inspect = f.control.inspect;
    let inspectedAfterCommit = false;
    f.control.inspect = async kind => {
      if (kind === 'source') {
        inspectedAfterCommit = true;
        assert.equal(f.restores(), 1);
        if (field === 'unavailable') throw new Error('private control failure');
        return { ...f.identity, [field]: 'changed' };
      }
      return inspect(kind);
    };
    await assert.rejects(restoreOperator(f.options), error => opaqueFailure(error) && error.code === 'backup_recovery_uncertain');
    assert.equal(inspectedAfterCommit, true);
    assert.deepEqual(readFileSync(join(f.storageRoot, 'app/private/passenger-document.txt')), f.contents[1]);
    assert.equal(existsSync(f.options.workDirectory), false);
  }
});

test('a proven database rollback removes candidate files and preserves the original empty storage roots', async t => {
  const f = context(t); await f.seal(); f.control.restore = async () => { throw new Error('rollback'); };
  await assert.rejects(restoreOperator(f.options), error => opaqueFailure(error) && error.code === 'backup_unavailable');
  assert.deepEqual(readdirSync(join(f.storageRoot, 'app')).sort(), ['private', 'public']);
  assert.deepEqual(readdirSync(join(f.storageRoot, 'app/private')), []);
  assert.equal(existsSync(f.options.workDirectory), false);
});

test('uncertain SQL or postcommit verification retains offline candidate files without claiming successful recovery', async t => {
  for (const stage of ['sql', 'verification']) {
    const f = context(t); await f.seal();
    if (stage === 'sql') f.control.restore = async () => { f.setRestored(); throw new Error('unknown commit'); };
    else f.control.verify = async () => { throw new Error('unavailable'); };
    await assert.rejects(restoreOperator(f.options), error => opaqueFailure(error) && error.code === 'backup_recovery_uncertain');
    assert.deepEqual(readFileSync(join(f.storageRoot, 'app/private/passenger-document.txt')), f.contents[1]);
    assert.equal(existsSync(f.options.workDirectory), false);
  }
});

test('a changed offline context or storage inventory invalidates publication and removes the partial snapshot', async t => {
  for (const mutation of ['identity', 'file', 'inventory']) {
    const f = context(t); const path = join(f.storageRoot, 'app/private/document.txt'); writeFileSync(path, 'original');
    let inspections = 0; const inspect = f.control.inspect;
    f.control.inspect = async kind => {
      if (++inspections === 2) {
        if (mutation === 'identity') return { ...f.identity, app_key_fingerprint: createHash('sha256').update('changed').digest('hex') };
        if (mutation === 'file') writeFileSync(path, 'changed');
        if (mutation === 'inventory') writeFileSync(join(f.storageRoot, 'app/private/extra.txt'), 'new');
      }
      return inspect(kind);
    };
    await assert.rejects(backupOperator(f.options), opaqueFailure);
    assert.equal(existsSync(f.directory), false); assert.equal(existsSync(f.options.workDirectory), false);
  }
});

test('backup scratch and archives may not overlap each other or the operator runtime', async t => {
  const f = context(t);
  for (const change of [{ directory: f.storageRoot }, { workDirectory: f.storageRoot }, { workDirectory: f.directory }]) {
    await assert.rejects(backupOperator({ ...f.options, ...change }), opaqueFailure);
  }
  assert.deepEqual(readdirSync(join(f.storageRoot, 'app')).sort(), ['private', 'public']);
});

test('a lower-level cleanup requirement is preserved for operator intervention', async t => {
  const f = context(t); f.control.inspect = async () => backupFailure('backup_cleanup_required');
  for (const operation of [backupOperator, restoreOperator]) {
    await assert.rejects(operation(f.options), error => opaqueFailure(error) && error.code === 'backup_cleanup_required');
  }
});

test('uncertain SQL retains the candidate and reports failed scratch cleanup without private details', async t => {
  const f = context(t); await f.seal();
  const residue = join(f.options.workDirectory, '.apollo-restore-sql-synthetic');
  f.control.restore = async () => {
    writeFileSync(residue, 'synthetic SQL residue', { mode: 0o600 });
    f.setRestored();
    throw new Error('unconfirmed SQL outcome');
  };
  await assert.rejects(restoreOperator(f.options), error => {
    assert.equal(error.code, 'backup_recovery_uncertain');
    assert.equal(error.cleanupRequired, true);
    assert.deepEqual(Object.keys(error).sort(), ['cleanupRequired', 'code', 'name']);
    assert.equal(error.stack, undefined);
    assert.equal(error.message, 'Apollo operator backup unavailable.');
    return true;
  });
  assert.equal(existsSync(residue), true);
  assert.equal(existsSync(join(f.options.workDirectory, 'database.dump')), false);
  assert.deepEqual(readFileSync(join(f.storageRoot, 'app/private/passenger-document.txt')), f.contents[1]);
});

test('a watchdog uncertainty is never downgraded by a later empty-target inspection', async t => {
  const f = context(t); await f.seal();
  f.control.restore = async () => backupFailure('backup_recovery_uncertain');
  await assert.rejects(restoreOperator(f.options), error => opaqueFailure(error) && error.code === 'backup_recovery_uncertain');
  assert.deepEqual(readFileSync(join(f.storageRoot, 'app/private/passenger-document.txt')), f.contents[1]);
  assert.equal(existsSync(f.options.workDirectory), false);
});

test('restore rejects a foreign runtime root owner before inspecting SQL or opening scratch', async t => {
  const f = context(t); await f.seal();
  const foreignUid = (process.geteuid?.() ?? 0) + 1;
  if (process.geteuid) t.mock.method(process, 'geteuid', () => foreignUid);
  else {
    Object.defineProperty(process, 'geteuid', { value: () => foreignUid, configurable: true });
    t.after(() => { delete process.geteuid; });
  }
  let inspected = false;
  f.control.inspect = async () => { inspected = true; return f.identity; };
  await assert.rejects(restoreOperator(f.options), error => opaqueFailure(error) && error.code === 'backup_unavailable');
  assert.equal(inspected, false);
  assert.equal(f.restores(), 0);
  assert.equal(existsSync(f.options.workDirectory), false);
  assert.deepEqual(readdirSync(join(f.storageRoot, 'app/private')), []);
});

test('restored files and directories are flushed before the restore receipt is registered', async t => {
  const f = context(t); await f.seal();
  const original = durability.fsync; const events = [];
  durability.fsync = handle => { events.push('fsync'); original(handle); };
  t.after(() => { durability.fsync = original; });
  const restore = f.control.restore;
  f.control.restore = async (...args) => { events.push('receipt'); return restore(...args); };
  await restoreOperator(f.options);
  const receipt = events.indexOf('receipt');
  // Two restored files precede the receipt; POSIX also flushes storage/app, private, public and its parent.
  assert.ok(receipt >= 2, 'every restored file is flushed first');
  if (process.platform !== 'win32') assert.equal(receipt, 6);
  assert.equal(events.slice(receipt).includes('fsync'), false);
});

test('a failed flush of restored files never registers a receipt and leaves the candidate inactive', async t => {
  const f = context(t); await f.seal();
  const original = durability.fsync;
  durability.fsync = () => { throw new Error('synthetic fsync failure'); };
  t.after(() => { durability.fsync = original; });
  await assert.rejects(restoreOperator(f.options), error => opaqueFailure(error) && error.code === 'backup_unavailable');
  assert.equal(f.restores(), 0);
  assert.deepEqual(readdirSync(join(f.storageRoot, 'app', 'private')), []);
  assert.deepEqual(readdirSync(join(f.storageRoot, 'app', 'public')), []);
});
