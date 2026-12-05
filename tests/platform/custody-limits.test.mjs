import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ADAPTER_LIMITS } from '../../scripts/platform/backup/custody-session.mjs';
import { RESTORE_DEPTH_EXTRA, RESTORE_PATH_EXTRA, RESTORE_TREE_DIRECTORIES, restoreFits } from '../../scripts/platform/backup/custody-journal.mjs';
import { MAX_ABSOLUTE_PATH } from '../../scripts/platform/deployment-descriptor.mjs';
import { FILE_LIMIT } from '../../scripts/platform/backup/archive.mjs';
import { restoreTreeBudget } from '../../scripts/platform/adoption/import-storage.mjs';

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
