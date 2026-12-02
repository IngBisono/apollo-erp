import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openBackup, sealBackup, verifyBackup } from '../../../scripts/platform/backup/archive.mjs';
import { backupFixture, encryptedFiles, opaqueFailure } from './fixture.mjs';
import { durability } from '../../../scripts/platform/backup/files.mjs';

test('round-trips database and private/public storage bytes with an encrypted complete manifest', async t => {
  const f = backupFixture(t); const result = await f.seal();
  assert.equal(result.file_count, f.files.length);
  const manifest = await verifyBackup(f);
  assert.equal(manifest.snapshot_id, result.snapshot_id); assert.deepEqual(manifest.identity, f.identity);
  assert.equal(Object.isFrozen(manifest), true); assert.equal(Object.isFrozen(manifest.files), true);
  assert.deepEqual(readdirSync(f.directory).sort(), ['00000.enc', '00001.enc', '00002.enc', 'manifest.bin']);
  assert.ok(f.contents[0].includes('SYNTHETIC-DATABASE-PRIVACY-CONTROL'));
  for (const bytes of encryptedFiles(f.directory)) {
    for (const marker of ['SYNTHETIC-DATABASE-PRIVACY-CONTROL', 'Synthetic private passenger', 'passenger-document', f.identity.operator_id]) {
      assert.equal(bytes.includes(marker), false, 'Neither payload nor personal filenames/identity are plaintext');
    }
    assert.equal(bytes.includes(f.key), false); assert.equal(bytes.includes(f.appKey), false);
  }
  assert.deepEqual(await openBackup(f), manifest);
  f.files.forEach((entry, index) => assert.deepEqual(readFileSync(join(f.destination, ...entry.path.split('/'))), f.contents[index]));
  f.assertOriginal();
  console.log('Apollo encrypted snapshot verified');
});

test('fresh snapshots use distinct IVs even for the same installation and contents', async t => {
  const f = backupFixture(t); await f.seal();
  const second = join(f.owned, 'second'); await sealBackup({ ...f, directory: second });
  const first = await verifyBackup(f); const next = await verifyBackup({ ...f, directory: second });
  assert.notEqual(first.snapshot_id, next.snapshot_id);
  assert.notEqual(first.files[0].iv, next.files[0].iv);
  assert.notDeepEqual(readFileSync(join(f.directory, '00000.enc')), readFileSync(join(second, '00000.enc')));
});

test('wrong owner key, application key fingerprint and foreign installation reject before creating a destination', async t => {
  const f = backupFixture(t); await f.seal();
  for (const overrides of [ { key: randomBytes(32) }, { identity: { ...f.identity, app_key_fingerprint: 'b'.repeat(64) } },
    { identity: { ...f.identity, operator_id: 'operator-b' } }, { identity: { ...f.identity, installation_id: randomUUID() } },
    { identity: { ...f.identity, database_name: 'operator_b' } }, { identity: { ...f.identity, runtime_role: 'operator_b_runtime' } },
    { identity: { ...f.identity, environment: 'staging' } }, { identity: { ...f.identity, release_sha: 'b'.repeat(40) } },
    { identity: { ...f.identity, key_reference: 'keyref:operator-a/app-v2' } } ]) {
    await assert.rejects(openBackup({ ...f, ...overrides }), opaqueFailure);
    assert.equal(existsSync(f.destination), false);
  }
  assert.deepEqual((await verifyBackup(f)).identity, f.identity);
});

test('the application encryption key cannot be reused as the control-plane backup key', async t => {
  const f = backupFixture(t);
  await assert.rejects(sealBackup({ ...f, key: f.appKey }), opaqueFailure);
  assert.equal(existsSync(f.directory), false);
});

for (const target of ['manifest.bin', '00000.enc', '00001.enc']) {
  test(`tampered, appended or truncated ${target} fails complete authentication before restore writes`, async t => {
    const f = backupFixture(t); await f.seal();
    const path = join(f.directory, target); const original = readFileSync(path);
    const changed = Buffer.from(original); changed[changed.length - 1] ^= 1;
    for (const input of [changed, original.subarray(0, original.length - 1), Buffer.concat([original, Buffer.from('x')])]) {
      writeFileSync(path, input);
      await assert.rejects(openBackup(f), opaqueFailure);
      assert.equal(existsSync(f.destination), false);
    }
    writeFileSync(path, original); await verifyBackup(f);
  });
}

test('a sealed snapshot is flushed to disk before the receipt is returned', async t => {
  const f = backupFixture(t); const original = durability.fsync; const flushed = [];
  durability.fsync = handle => { flushed.push(handle); original(handle); };
  t.after(() => { durability.fsync = original; });
  const result = await f.seal(); const atReceipt = flushed.length;
  // Three encrypted files and the manifest; POSIX also flushes the directory and its parent.
  assert.ok(atReceipt >= 4, 'every written file is flushed');
  if (process.platform !== 'win32') assert.equal(atReceipt, 6, 'directory and parent directory are flushed too');
  assert.equal(result.file_count, f.files.length); assert.equal(flushed.length, atReceipt);
});

test('a failed flush withholds the receipt and removes the unflushed snapshot', async t => {
  const f = backupFixture(t); const original = durability.fsync;
  durability.fsync = () => { throw new Error('synthetic fsync failure'); };
  t.after(() => { durability.fsync = original; });
  await assert.rejects(f.seal(), opaqueFailure);
  assert.deepEqual(existsSync(f.directory) ? readdirSync(f.directory) : [], []);
});
