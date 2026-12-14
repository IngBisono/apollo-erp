import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { pin } from '../../scripts/core/runtime.mjs';
import { loadDeploymentDescriptor, validateDeploymentDescriptor } from '../../scripts/platform/deployment-descriptor.mjs';
import { assertNoLegacyCheckpoints, verifyInstallationPrincipals } from '../../scripts/platform/installation-principals.mjs';
import { prepareDeployment, twoAccountProfileEnabled } from '../../scripts/platform/runtime-launcher.mjs';

function fixture(t) {
  const parent = realpathSync(tmpdir());
  const directory = mkdtempSync(join(parent, 'apollo-principals-test-'));
  t.after(() => {
    assert.equal(dirname(directory), parent);
    assert.match(basename(directory), /^apollo-principals-test-[A-Za-z0-9]+$/);
    assert.equal(realpathSync(directory), directory);
    rmSync(directory, { recursive: true });
  });
  const runtime = join(directory, 'runtime');
  for (const name of ['environment', 'storage/app/private', 'cache']) mkdirSync(join(runtime, name), { recursive: true });
  writeFileSync(join(runtime, 'environment', '.env.apollo'), 'synthetic');
  const descriptor = { schema_version: 1, operator_id: 'operator-a', installation_id: 'e115ef41-6bda-44c6-a802-b04af6d9d703',
    environment: 'local', release_sha: 'a'.repeat(40), core_revision: pin, runtime_root: runtime,
    database_name: 'apollo_a', trusted_origin: 'https://operator-a.example.invalid', cookie_name: 'apollo_a',
    key_reference: 'keyref:operator-a/app-v1' };
  const file = join(runtime, 'deployment.json');
  writeFileSync(file, JSON.stringify(descriptor));
  return { descriptor, file, directory, runtime };
}

test('the legacy fixture remains single-account and the reservation is checked before enabling two accounts', t => {
  const { descriptor, file, runtime } = fixture(t);
  assert.deepEqual(verifyInstallationPrincipals(file).descriptor, descriptor);
  assert.equal(twoAccountProfileEnabled(), false);
  const { environment } = prepareDeployment(file, {});
  assert.equal(environment.APP_CONFIG_CACHE, join(runtime, 'cache', 'config.php'));
  const storage = join(runtime, 'storage');
  const checkpoint = join(storage, 'app/private/CheckPoints');
  assert.doesNotThrow(() => assertNoLegacyCheckpoints(storage));
  mkdirSync(checkpoint);
  try {
    assert.throws(() => assertNoLegacyCheckpoints(storage), { code: 'principal_legacy_checkpoint' });
  } finally { rmdirSync(checkpoint); }
  assert.doesNotThrow(() => assertNoLegacyCheckpoints(storage));
  if (process.platform === 'linux') {
    const protectedCache = join(runtime, 'bootstrap-cache');
    mkdirSync(protectedCache);
    try { assert.throws(() => verifyInstallationPrincipals(file), { code: 'principal_downgrade' }); }
    finally { rmdirSync(protectedCache); }
    assert.doesNotThrow(() => verifyInstallationPrincipals(file));
  }
});

test('explicit Windows principals require one SID and are excluded from the legacy PHP context', { skip: process.platform !== 'win32' }, t => {
  const { descriptor, file } = fixture(t);
  const sid = 'S-1-5-21-100-200-300-1000';
  const explicit = { ...descriptor, principals: { control: { sid }, runtime: { sid } } };
  writeFileSync(file, JSON.stringify(explicit));
  try {
    assert.deepEqual(verifyInstallationPrincipals(file).descriptor, explicit);
    assert.deepEqual(JSON.parse(prepareDeployment(file, {}).environment.APOLLO_RUNTIME_CONTEXT), descriptor);
    for (const runtimeSid of ['S-1-5-21-100-200-300-1001', 'S-1-5-4294967296', 'invalid']) {
      explicit.principals.runtime.sid = runtimeSid;
      assert.throws(() => validateDeploymentDescriptor(explicit), { code: 'descriptor_invalid' });
    }
  } finally { writeFileSync(file, JSON.stringify(descriptor)); }
});

test('Linux principals are closed, distinct and bound to custody and fixed unit names', { skip: process.platform !== 'linux' }, t => {
  const { descriptor, file, directory } = fixture(t);
  const custody_root = join(directory, 'custody');
  mkdirSync(custody_root);
  const custodyDescriptor = join(custody_root, 'deployment.json');
  const protectedDescriptor = { ...descriptor, custody_root, principals: {
    control: { user: 'a_ctl', uid: 1001, group: 'a_ctl', gid: 1001 },
    runtime: { user: 'a_rt', uid: 1002, group: 'a_shared', gid: 1002 }, shared_group: 'a_shared',
  }, units: {
    http: 'apollo-a-http.service', worker: 'apollo-a-worker.service', about_pre: 'apollo-a-about-pre.service',
    about_rollback: 'apollo-a-about-rollback.service', observe: 'apollo-a-observe-report.service',
    observe_evaluate: 'apollo-a-observe-evaluate.service', slice: 'apollo-a.slice',
  } };
  writeFileSync(custodyDescriptor, JSON.stringify(protectedDescriptor));
  assert.deepEqual(loadDeploymentDescriptor(custodyDescriptor).descriptor, protectedDescriptor);
  for (const mutate of [
    value => { value.principals.control.uid = 0; },
    value => { value.principals.runtime.uid = value.principals.control.uid; },
    value => { value.principals.runtime.gid = value.principals.control.gid; },
    value => { value.principals.runtime.user = value.principals.control.user; },
    value => { value.principals.shared_group = value.principals.control.group; },
    value => { value.principals.control.secret = 'synthetic'; },
    value => { value.units.worker = 'apollo-ab-worker.service'; },
    value => { value.units.http = 'apollo-a-b-http.service'; },
    value => { value.custody_root = join(value.runtime_root, 'nested'); },
  ]) {
    const changed = structuredClone(protectedDescriptor);
    mutate(changed);
    assert.throws(() => validateDeploymentDescriptor(changed), { code: 'descriptor_invalid' });
  }
  writeFileSync(file, JSON.stringify(protectedDescriptor));
  try { assert.throws(() => loadDeploymentDescriptor(file), { code: 'layout_invalid' }); }
  finally { writeFileSync(file, JSON.stringify(descriptor)); }
  assert.deepEqual(loadDeploymentDescriptor(file).descriptor, descriptor);
});
