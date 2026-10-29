import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pin } from '../../../scripts/core/runtime.mjs';
import { makeBackupIdentity, sealBackup } from '../../../scripts/platform/backup/archive.mjs';

export function backupFixture(t) {
  const parent = realpathSync(tmpdir());
  const owned = mkdtempSync(join(parent, 'apollo-backup-test-'));
  t.after(() => {
    assert.equal(dirname(owned), parent);
    assert.match(basename(owned), /^apollo-backup-test-[A-Za-z0-9]+$/);
    assert.equal(realpathSync(owned), owned);
    rmSync(owned, { recursive: true, force: false });
  });
  const descriptor = { schema_version: 1, operator_id: 'operator-a', installation_id: randomUUID(),
    environment: 'preview', release_sha: 'a'.repeat(40), core_revision: pin, runtime_root: join(owned, 'runtime'),
    database_name: 'operator_a', trusted_origin: 'https://apollo.example.invalid', cookie_name: 'apollo_a', key_reference: 'keyref:operator-a/app-v1' };
  const appKey = randomBytes(32); const key = randomBytes(32);
  const identity = makeBackupIdentity(descriptor, 'operator_a_runtime', createHash('sha256').update(appKey).digest('hex'));
  const source = join(owned, 'source'); mkdirSync(source, { mode: 0o700 });
  const contents = [Buffer.from('PGDMP\0SYNTHETIC-DATABASE-PRIVACY-CONTROL'), Buffer.from('Synthetic private passenger content '.repeat(10000)), Buffer.alloc(0)];
  const files = ['database.dump', 'storage/app/private/passenger-document.txt', 'storage/app/public/empty.txt'].map((path, index) => {
    const file = { path, source: join(source, String(index)) };
    writeFileSync(file.source, contents[index], { mode: 0o600 });
    return file;
  });
  const directory = join(owned, 'snapshot'); const destination = join(owned, 'restored');
  return { owned, descriptor, identity, appKey, key, files, contents, directory, destination,
    seal: () => sealBackup({ directory, identity, key, files }),
    assertOriginal: () => files.forEach((file, index) => assert.deepEqual(readFileSync(file.source), contents[index])),
  };
}
export function opaqueFailure(error) {
  assert.equal(error.name, 'OperatorBackupError'); assert.equal(error.message, 'Apollo operator backup unavailable.');
  assert.equal(error.stack, undefined); assert.deepEqual(Object.keys(error).sort(), ['code', 'name']); return true;
}
export function encryptedFiles(directory) {
  assert.ok(existsSync(directory));
  return readdirSync(directory).map(name => readFileSync(join(directory, name)));
}
