import assert from 'node:assert/strict';
import fs, { existsSync, linkSync, mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { openBackup, sealBackup, verifyBackup } from '../../../scripts/platform/backup/archive.mjs';
import { backupFixture, opaqueFailure } from './fixture.mjs';

test('unsafe logical paths, duplicate case-insensitive names and file/directory collisions are rejected', async t => {
  const f = backupFixture(t);
  for (const path of ['../escape', '/database.dump', 'storage/app/private/../escape', 'storage/app/private\\escape',
    'storage/app/private/CON.txt', 'storage/app/private/a.', 'storage/app/private/a:stream', 'storage/app/private/a\n',
    'environment/.env.apollo', 'cache/config.php', 'storage/app/private/\u{10ffff}']) {
    await assert.rejects(sealBackup({ ...f, files: [f.files[0], { ...f.files[1], path }] }), opaqueFailure);
    assert.equal(existsSync(f.directory), false);
  }
  for (const paths of [ ['storage/app/private/A', 'storage/app/private/a'],
    ['storage/app/private/a', 'storage/app/private/a-b', 'storage/app/private/a/child'] ]) {
    await assert.rejects(sealBackup({ ...f, files: [f.files[0], ...paths.map(path => ({ path, source: f.files[1].source }))] }), opaqueFailure);
  }
  f.assertOriginal();
});

test('existing snapshot and restore destinations are never overwritten or removed', async t => {
  const f = backupFixture(t); await f.seal();
  const manifest = readFileSync(join(f.directory, 'manifest.bin'));
  await assert.rejects(f.seal(), opaqueFailure);
  assert.deepEqual(readFileSync(join(f.directory, 'manifest.bin')), manifest);
  mkdirSync(f.destination); const marker = join(f.destination, 'keep.txt'); writeFileSync(marker, 'Existing target');
  await assert.rejects(openBackup(f), opaqueFailure); assert.equal(readFileSync(marker, 'utf8'), 'Existing target');
  await assert.rejects(openBackup({ ...f, destination: join(f.directory, 'nested') }), opaqueFailure);
  assert.equal(existsSync(join(f.directory, 'nested')), false); await verifyBackup(f);
});

test('missing or unexpected artifact files are not accepted as a complete backup', async t => {
  const f = backupFixture(t); await f.seal();
  const file = join(f.directory, '00001.enc'); const saved = join(f.owned, 'held'); renameSync(file, saved);
  await assert.rejects(openBackup(f), opaqueFailure); assert.equal(existsSync(f.destination), false);
  renameSync(saved, file); await verifyBackup(f);
  const extra = join(f.directory, 'untracked'); writeFileSync(extra, 'extra');
  await assert.rejects(openBackup(f), opaqueFailure); assert.equal(existsSync(f.destination), false);
  unlinkSync(extra); await verifyBackup(f);
});

test('hard-linked data and aliased source/destination parents are refused with positive controls', async t => {
  const f = backupFixture(t);
  const hardlink = join(f.owned, 'hardlink'); linkSync(f.files[0].source, hardlink);
  try { await assert.rejects(f.seal(), opaqueFailure); assert.equal(existsSync(f.directory), false); }
  finally { unlinkSync(hardlink); }
  await f.seal();
  const link = join(f.owned, 'alias'); symlinkSync(join(f.owned, 'source'), link, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    await assert.rejects(openBackup({ ...f, destination: join(link, 'restored') }), opaqueFailure);
    await assert.rejects(sealBackup({ ...f, directory: join(f.owned, 'second'), files: [{ path: 'database.dump', source: join(link, '0') }] }), opaqueFailure);
    assert.equal(existsSync(join(f.owned, 'source', 'restored')), false);
  } finally { unlinkSync(link); }
  await openBackup(f); f.assertOriginal();
});

test('cancellation after verification and first destination creation removes unpublished plaintext', async t => {
  const f = backupFixture(t); await f.seal();
  const controller = new AbortController(); const original = fs.openSync;
  const interception = t.mock.method(fs, 'openSync', (...args) => {
    const fd = original(...args);
    if (args[0] === join(f.destination, 'database.dump')) controller.abort();
    return fd;
  });
  syncBuiltinESMExports();
  try { await assert.rejects(openBackup({ ...f, signal: controller.signal }), opaqueFailure); }
  finally { interception.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(controller.signal.aborted, true, 'Control must actually interrupt an opened restore target');
  assert.equal(existsSync(f.destination), false); f.assertOriginal();
  await openBackup(f);
});

test('caller cancellation prevents any new backup destination', async t => {
  const f = backupFixture(t); const controller = new AbortController(); controller.abort();
  await assert.rejects(sealBackup({ ...f, signal: controller.signal }), opaqueFailure);
  assert.equal(existsSync(f.directory), false); f.assertOriginal();
  console.log('Apollo backup file safety verified');
});
