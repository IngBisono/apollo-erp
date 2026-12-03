import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID, createHash } from 'node:crypto';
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

// Reproduce the v1 writer with a historical entry name and valid AAD on both
// envelopes. The good package and file bytes are identical between variants.
export function replaceHistoricalEntry(fixture, name) {
  const { directory, identity, key, contents } = fixture;
  const magic = Buffer.from('APOLLO-BACKUP-1\n');
  const manifestPath = join(directory, 'manifest.bin');
  const filePath = join(directory, '00001.enc');
  const originalManifest = readFileSync(manifestPath);
  const originalFile = readFileSync(filePath);
  const canonicalIdentity = JSON.stringify(Object.fromEntries(Object.entries(identity).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
  const salt = createHash('sha256').update(canonicalIdentity).digest();
  const derive = purpose => Buffer.from(hkdfSync('sha256', key, salt, `apollo-operator-backup/v1/${purpose}`, 32));
  const decipher = createDecipheriv('aes-256-gcm', derive('manifest'), originalManifest.subarray(magic.length, magic.length + 12));
  decipher.setAAD(magic);
  decipher.setAuthTag(originalManifest.subarray(magic.length + 12, magic.length + 28));
  const manifest = JSON.parse(Buffer.concat([decipher.update(originalManifest.subarray(magic.length + 28)), decipher.final()]));
  const file = manifest.files[1];
  file.path = name;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derive('file'), iv);
  cipher.setAAD(Buffer.from(JSON.stringify({ path: file.path, snapshot_id: manifest.snapshot_id })));
  writeFileSync(filePath, Buffer.concat([cipher.update(contents[1]), cipher.final()]));
  file.iv = iv.toString('hex');
  file.tag = cipher.getAuthTag().toString('hex');
  const manifestIv = randomBytes(12);
  const manifestCipher = createCipheriv('aes-256-gcm', derive('manifest'), manifestIv);
  manifestCipher.setAAD(magic);
  const payload = Buffer.concat([manifestCipher.update(JSON.stringify(manifest)), manifestCipher.final()]);
  writeFileSync(manifestPath, Buffer.concat([magic, manifestIv, manifestCipher.getAuthTag(), payload]));
  return () => {
    writeFileSync(manifestPath, originalManifest);
    writeFileSync(filePath, originalFile);
  };
}
