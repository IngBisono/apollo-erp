import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { loadDeploymentDescriptor } from '../../../scripts/platform/deployment-descriptor.mjs';
import { assertBackupContext } from '../../../scripts/platform/backup/context.mjs';
import { backupFixture, opaqueFailure } from './fixture.mjs';

function context(t) {
  const f = backupFixture(t);
  for (const part of ['environment', 'storage', 'cache']) mkdirSync(join(f.descriptor.runtime_root, part), { recursive: true });
  writeFileSync(join(f.descriptor.runtime_root, 'environment/.env.apollo'), 'SYNTHETIC=not-read');
  const path = join(f.descriptor.runtime_root, 'deployment.json');
  writeFileSync(path, JSON.stringify(f.descriptor));
  return { ...f, path, layout: loadDeploymentDescriptor(path) };
}

test('unchanged descriptor remains usable including a serialization-only rewrite', t => {
  const f = context(t);
  assert.doesNotThrow(() => assertBackupContext(f.layout));
  writeFileSync(f.path, JSON.stringify(Object.fromEntries(Object.entries(f.descriptor).reverse()), null, 2));
  assert.doesNotThrow(() => assertBackupContext(f.layout));
});

test('valid but different installation, release, key reference, role context or origin fails closed', t => {
  const f = context(t);
  for (const change of [
    { operator_id: 'operator-b' }, { installation_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    { release_sha: 'b'.repeat(40) }, { key_reference: 'keyref:operator-a/changed' },
    { database_name: 'other_database' }, { environment: 'staging' },
    { trusted_origin: 'https://other.example.invalid' }, { cookie_name: 'other_cookie' },
  ]) {
    writeFileSync(f.path, JSON.stringify({ ...f.descriptor, ...change }));
    assert.throws(() => assertBackupContext(f.layout), opaqueFailure);
  }
  writeFileSync(f.path, JSON.stringify(f.descriptor));
  assert.doesNotThrow(() => assertBackupContext(f.layout));
});

test('missing or malformed current descriptor never falls back to the cached layout', t => {
  const f = context(t);
  writeFileSync(f.path, '{invalid');
  assert.throws(() => assertBackupContext(f.layout), opaqueFailure);
  unlinkSync(f.path);
  assert.throws(() => assertBackupContext(f.layout), opaqueFailure);
});
