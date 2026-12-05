import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ADAPTER_LIMITS } from '../../scripts/platform/backup/custody-session.mjs';
import { RESTORE_DEPTH_EXTRA, RESTORE_PATH_EXTRA, RESTORE_TREE_DIRECTORIES, restoreFits } from '../../scripts/platform/backup/custody-journal.mjs';
import { MAX_ABSOLUTE_PATH } from '../../scripts/platform/deployment-descriptor.mjs';
import { FILE_LIMIT, manifestBudget } from '../../scripts/platform/backup/archive.mjs';
import { STAGING_RECORD_LIMIT, parseStagingName, parseStagingRecord } from '../../scripts/platform/installation-principals.mjs';
import { restoreTreeBudget } from '../../scripts/platform/adoption/import-storage.mjs';

// The serialized manifest of `sealBackup()` is bounded (4 MiB). The estimate never falls
// below the real size, and it is close to it, so valid trees are not refused needlessly.
test('the manifest budget bounds the serialized manifest of the backup', () => {
  const descriptor = { operator_id: 'operator', installation_id: '12345678-0000-4000-8000-000000000000', environment: 'local',
    database_name: 'apollo_operator', key_reference: 'keyref:operator/app-v1', release_sha: 'a'.repeat(40), core_revision: 'b'.repeat(40) };
  const path = index => `storage/app/private/${'a'.repeat(200)}/${'b'.repeat(200)}/${String(index).padStart(60, 'x')}`;
  const budget = manifestBudget(descriptor);
  let admitted = 0;
  while (budget.admit(path(admitted))) admitted++;
  assert.ok(admitted > 4000 && admitted < FILE_LIMIT, String(admitted));
  // The real manifest, serialized as sealBackup() does, for the same tree plus the dump.
  const entry = name => ({ bytes: 1234567, file: '00000.enc', iv: '0'.repeat(24), path: name, sha256: 'f'.repeat(64), tag: '1'.repeat(32) });
  const manifest = count => Buffer.byteLength(JSON.stringify({
    created_at: new Date().toISOString(),
    files: [entry('database.dump'), ...Array.from({ length: count }, (_, index) => entry(path(index)))],
    identity: { app_key_fingerprint: '0'.repeat(64), core_revision: descriptor.core_revision, database_name: descriptor.database_name,
      environment: 'local', installation_id: descriptor.installation_id, key_reference: descriptor.key_reference,
      operator_id: 'operator', release_sha: descriptor.release_sha, runtime_role: 'apollo_runtime', schema_version: 1 },
    schema_version: 1, snapshot_id: '12345678-0000-4000-8000-000000000000',
  }));
  const limit = 4 * 1024 * 1024;
  assert.ok(manifest(admitted) <= limit, 'every admitted tree seals');
  assert.ok(manifest(admitted + Math.ceil(admitted * 0.02)) > limit, 'the estimate is within 2% of the limit');
});

// The audit and the retry of the import share one definition of a valid ownership record.
test('the staging record is validated for name, installation, attempt and size', () => {
  const id = '12345678-0000-4000-8000-000000000001';
  const installationId = '00000000-0000-4000-8000-0000000000aa';
  assert.deepEqual(parseStagingName(`adoption-storage-${id}`), { id, kind: 'directory' });
  assert.deepEqual(parseStagingName(`adoption-storage-${id}.record`), { id, kind: 'record' });
  assert.deepEqual(parseStagingName(`adoption-storage-${id}.published-stage`), { id, kind: 'published-stage' });
  assert.deepEqual(parseStagingName(`adoption-storage-${id}.imported`), { id, kind: 'imported' });
  assert.deepEqual(parseStagingName(`adoption-storage-${id}.imported-stage`), { id, kind: 'imported-stage' });
  for (const name of ['adoption-storage-1', `adoption-storage-${id}x`, `adoption-storage-${id}.other`, `${id}`, `adoption-storage-${id}.record-stage-stage`]) {
    assert.equal(parseStagingName(name), undefined, name);
  }
  const staging = { schema_version: 1, state: 'staging', operation_id: id, installation_id: installationId };
  const published = { ...staging, state: 'published', device: '64769', inode: '295403' };
  const parse = (value, state = 'staging', options = {}) => parseStagingRecord(Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)),
    { installationId, id, state, ...options });
  assert.deepEqual(parse(staging), staging);
  assert.deepEqual(parse(published, 'published'), published);
  const imported = { ...published, state: 'imported' };
  assert.deepEqual(parse(imported, 'imported'), imported);
  assert.equal(parse(imported, 'published'), undefined);
  assert.equal(parse(published, 'imported'), undefined);
  assert.equal(parse({ ...imported, inode: '0' }, 'imported'), undefined);
  // Numbers, arrays and objects are not coerced by the patterns.
  for (const [field, value] of [['device', 64769], ['inode', 295403], ['inode', ['295403']], ['device', { toString: () => '1' }], ['inode', null]]) {
    assert.equal(parse({ ...imported, [field]: value }, 'imported'), undefined, field);
    assert.equal(parse({ ...published, [field]: value }, 'published'), undefined, field);
  }
  for (const bad of ['', '{}', '[]', 'null', '{', { ...staging, extra: 1 }, { ...staging, installation_id: id }, { ...staging, operation_id: installationId },
    { ...staging, state: 'published' }, { ...staging, schema_version: 2 }, { ...staging, device: '1', inode: '2' }]) {
    assert.equal(parse(bad), undefined, JSON.stringify(bad));
  }
  assert.equal(parse({ ...published, inode: '0' }, 'published'), undefined);
  assert.equal(parse({ ...published, device: 'x' }, 'published'), undefined);
  assert.equal(parse({ ...staging, padding: 'x'.repeat(STAGING_RECORD_LIMIT) }), undefined);
  assert.equal(parseStagingRecord('{}', { installationId, id, state: 'staging' }), undefined);
});

// The import admits exactly the trees that `backupInCustody()` can back up and restore.
test('the offline import applies the backup tree limits', () => {
  const descriptor = { custody_root: '/var/lib/apollo/custody' };
  const directories = restoreTreeBudget(descriptor);
  for (let count = 1; count <= RESTORE_TREE_DIRECTORIES; count++) assert.equal(directories.directory(2), true, String(count));
  assert.equal(directories.directory(2), false);
  // Depth is that of the parent: storage/app is 2 and the extraction sits RESTORE_DEPTH_EXTRA deeper.
  const depth = restoreTreeBudget(descriptor);
  assert.equal(depth.directory(ADAPTER_LIMITS.depth - 1 - RESTORE_DEPTH_EXTRA), true);
  assert.equal(depth.directory(ADAPTER_LIMITS.depth - RESTORE_DEPTH_EXTRA), false);
  const files = restoreTreeBudget(descriptor);
  // The database dump travels in the same archive and takes one place.
  for (let count = 1; count < FILE_LIMIT; count++) assert.equal(files.file('storage/app/private/a'), true, String(count));
  assert.equal(files.file('storage/app/private/a'), false);
  const room = MAX_ABSOLUTE_PATH - descriptor.custody_root.length - 'restore-work/extracted/'.length - 1;
  assert.equal(restoreTreeBudget(descriptor).file('x'.repeat(room)), true);
  assert.equal(restoreTreeBudget(descriptor).file('x'.repeat(room + 1)), false);
});

// The controller refuses, when a backup is created, whatever the adapter could not
// recreate. That is only true while its constants are the adapter's own.
test('controller limits follow the native adapter', () => {
  const adapter = readFileSync(new URL('../../modules/Apollo/Platform/native/custody-linux/adapter.c', import.meta.url), 'utf8');
  const limit = name => Number(new RegExp(`${name} = (\\d+)`).exec(adapter)?.[1]);
  assert.deepEqual({ ...ADAPTER_LIMITS }, {
    directories: limit('MAX_DIRECTORIES'), depth: limit('MAX_DEPTH'), pathBytes: limit('MAX_PATH'),
  }, 'Update ADAPTER_LIMITS in scripts/platform/backup/custody-session.mjs with the adapter');
});

test('restore anchors get their own path and handle budget', () => {
  // The extraction removed at the end is the longest anchor: restore-work/extracted/ + storage/app/...
  assert.equal(RESTORE_PATH_EXTRA, 'restore-work/extracted/'.length);
  assert.ok(RESTORE_PATH_EXTRA > 'restore-candidate/'.length - 'storage/app/'.length);
  assert.equal(RESTORE_DEPTH_EXTRA, 2);
  // Extraction, published tree and removal of the extraction each register the tree.
  assert.ok(3 * RESTORE_TREE_DIRECTORIES + 100 <= ADAPTER_LIMITS.directories);
  assert.ok(RESTORE_TREE_DIRECTORIES > 4100);
});

test('a backup path must fit the extraction of the restore', () => {
  const descriptor = { custody_root: '/var/lib/apollo/custody' };
  const room = MAX_ABSOLUTE_PATH - descriptor.custody_root.length - 'restore-work/extracted/'.length - 1;
  assert.equal(restoreFits(descriptor, 'x'.repeat(room)), true);
  assert.equal(restoreFits(descriptor, 'x'.repeat(room + 1)), false);
  // The character count of the control plane binds before the byte budget of the adapter.
  assert.equal(restoreFits({ custody_root: '/c' }, '€'.repeat(334)), true);
  assert.equal(restoreFits({ custody_root: '/c' }, '€'.repeat(1000)), false);
});
