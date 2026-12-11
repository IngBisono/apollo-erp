import assert from 'node:assert/strict';
import { chmodSync, chownSync, lstatSync, mkdirSync, realpathSync, renameSync, rmSync, rmdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { EXECUTABLE_CACHES } from '../../scripts/platform/installation-principals.mjs';
import { createFixture } from './principals-fixture.mjs';

assert(process.argv[2]?.startsWith('/'), 'Pass the absolute PHP binary');
const fixture = createFixture({ php: realpathSync(process.argv[2]), node: realpathSync(process.execPath), prefix: 'apollo-principals-' });
const { admin, as, success, denied, admissionParent, cleanup, tag, installation, rejectMutation, rejectsCacheProbe, work } = fixture;

try {
  chmodSync(work, 0o755);
  try {
    mkdirSync(admissionParent, { mode: 0o755 });
    cleanup.push(() => rmdirSync(admissionParent));
  } catch (error) { if (error?.code !== 'EEXIST') throw error; }
  const a = installation(`${tag}a`);
  const b = installation(`${tag}ab`);
  for (const [own, foreign] of [[a, b], [b, a]]) {
    success(own.verify());
    assert.equal(success(as(own.runtime, '/usr/bin/cat', own.environment)), 'SYNTHETIC-ENV');
    assert.equal(success(as(own.runtime, '/usr/bin/cat', own.neighbor)), 'SYNTHETIC-DATA');
    success(as(own.runtime, '/bin/sh', '-ec', 'umask 0007; mkdir -m 0770 "$1/created"; printf data > "$1/created/file"', 'fixture', own.data));
    assert.equal(lstatSync(join(own.data, 'created')).mode & 0o7777, 0o2770);
    assert.equal(lstatSync(join(own.data, 'created/file')).mode & 0o7777, 0o660);
    success(own.verify());
    denied(as(own.runtime, '/usr/bin/touch', own.environment));
    for (const file of ['deployment.json', 'control.json', 'backup.key', 'checkpoint.json']) {
      denied(as(own.runtime, '/usr/bin/cat', join(own.custody_root, file)));
    }
    for (const principal of [own.runtime, own.control]) {
      for (const file of [foreign.environment, foreign.neighbor, foreign.caches[0], foreign.descriptorPath]) {
        denied(as(principal, '/usr/bin/cat', file));
        denied(as(principal, '/usr/bin/touch', file));
      }
    }
    for (const target of [...own.caches, dirname(own.caches[0])]) {
      denied(as(own.runtime, '/bin/sh', '-ec', 'printf modified >> "$1"', 'fixture',
        target === dirname(own.caches[0]) ? join(target, 'new.php') : target));
      denied(as(own.runtime, '/usr/bin/mv', '--', target, `${target}.moved`));
      if (target !== dirname(own.caches[0])) denied(as(own.runtime, '/usr/bin/rm', '--', target));
    }
    denied(as(own.runtime, '/usr/bin/touch', join(own.admission, 'admission-closed')));
    own.file(join(own.admission, 'admission-closed'), '', own.control.uid, own.control.gid, 0o600);
    try {
      success(own.verify());
      denied(as(own.runtime, '/usr/bin/rm', '--', join(own.admission, 'admission-closed')));
    } finally { rmSync(join(own.admission, 'admission-closed')); }
  }
  rejectMutation(a, 'principal_nss', () => admin('/usr/bin/gpasswd', '-a', a.runtime.user, b.control.group),
    () => admin('/usr/bin/gpasswd', '-d', a.runtime.user, b.control.group));
  rejectMutation(a, 'principal_metadata', () => chmodSync(a.environment, 0o644), () => chmodSync(a.environment, 0o640));
  rejectMutation(a, 'principal_metadata', () => chmodSync(a.gitObject, 0o664), () => chmodSync(a.gitObject, 0o444));
  rejectMutation(a, 'principal_metadata', () => chownSync(a.gitObject, a.runtime.uid, a.control.gid),
    () => chownSync(a.gitObject, a.control.uid, a.control.gid));
  rejectMutation(a, 'principal_metadata', () => chmodSync(a.coreFile, 0o444), () => chmodSync(a.coreFile, 0o644));
  // The read-only Git exception must not spread to other trees or lookalike names.
  for (const [parent, name] of [['vendor/pkg', '.git'], ['storage', '.git'], ['', '.gitx']]) {
    const base = join(a.checkout, parent);
    const created = [];
    const make = path => { a.directory(path, a.control.uid, a.control.gid, 0o755); created.push(path); };
    rejectMutation(a, 'principal_metadata', () => {
      for (const part of parent.split('/').filter(Boolean).reduce((all, p) => [...all, join(all.at(-1) ?? a.checkout, p)], [])) {
        try { make(part); } catch (error) { if (error?.code !== 'EEXIST') throw error; }
      }
      make(join(base, name));
      a.file(join(base, name, 'object'), 'SYNTHETIC', a.control.uid, a.control.gid, 0o444);
    }, () => {
      rmSync(join(a.checkout, parent.split('/')[0] || name), { recursive: true, force: true });
    });
  }
  // With the two-account profile enabled, verified principals pass prepareDeployment without leaking principals.
  success(a.verify());
  const prepared = JSON.parse(success(a.launch('console.log(JSON.stringify(prepareDeployment(process.argv[1])))')));
  assert.equal(prepared.environment.DB_DATABASE, `apollo_${a.descriptor.operator_id}`);
  assert.equal('principals' in JSON.parse(prepared.environment.APOLLO_RUNTIME_CONTEXT), false);
  const uncomposed = a.launch("runDeploymentCommand(process.argv[1], 'apollo:about')");
  assert.equal(uncomposed.status, 7, uncomposed.stderr);
  assert.equal(uncomposed.stderr.trim(), 'runtime_command_failed');
  rejectMutation(a, 'principal_metadata', () => chownSync(a.caches[0], a.runtime.uid, a.runtime.gid),
    () => chownSync(a.caches[0], a.control.uid, a.runtime.gid));
  rejectMutation(a, 'principal_acl', () => admin('/usr/bin/setfacl', '-n', '-m', `u:${b.runtime.uid}:r-x`, a.runtime_root),
    () => admin('/usr/bin/setfacl', '-b', a.runtime_root));
  rejectMutation(a, 'principal_acl', () => admin('/usr/bin/setfacl', '-m', `d:u:${b.runtime.uid}:r-x`, a.storage),
    () => admin('/usr/bin/setfacl', '-k', a.storage));
  rejectMutation(a, 'principal_ancestor', () => chmodSync(a.home, 0o777), () => chmodSync(a.home, 0o755));
  rejectMutation(a, 'principal_acl', () => admin('/usr/bin/setfacl', '-n', '-m', `u:${b.runtime.uid}:rwx`, a.home),
    () => admin('/usr/bin/setfacl', '-b', a.home));
  const historical = join(a.storage, 'app/private/CheckPoints');
  rejectMutation(a, 'principal_legacy_checkpoint', () => a.directory(historical, a.control.uid, a.runtime.gid, 0o2770),
    () => rmdirSync(historical));

  // The staging of an interrupted offline import keeps the shared group in custody. The
  // audit accepts it only next to the ownership record that the importer writes first.
  const staging = join(a.custody_root, 'adoption-storage-12345678-0000-4000-8000-000000000001');
  const makeStaging = () => {
    a.directory(staging, a.control.uid, a.runtime.gid, 0o2770);
    a.directory(join(staging, 'app'), a.control.uid, a.runtime.gid, 0o2770);
    a.file(join(staging, 'app/file'), 'SYNTHETIC', a.control.uid, a.runtime.gid, 0o660);
  };
  rejectMutation(a, 'principal_metadata', makeStaging, () => rmSync(staging, { recursive: true }));
  try {
    makeStaging();
    const id = '12345678-0000-4000-8000-000000000001';
    const record = installation => JSON.stringify({ schema_version: 1, state: 'staging', operation_id: id, installation_id: installation });
    // Only a record that recovery would accept grants the exception.
    for (const content of ['', '{}', 'not json', record('00000000-0000-4000-8000-000000000000'),
      JSON.stringify({ ...JSON.parse(record(a.descriptor.installation_id)), operation_id: '12345678-0000-4000-8000-000000000002' }),
      JSON.stringify({ ...JSON.parse(record(a.descriptor.installation_id)), state: 'published' }),
      JSON.stringify({ ...JSON.parse(record(a.descriptor.installation_id)), extra: 'x'.repeat(5000) })]) {
      a.file(`${staging}.record`, content, a.control.uid, a.control.gid, 0o600);
      assert.equal(a.verify().stderr.trim(), 'principal_metadata', content.slice(0, 40));
      rmSync(`${staging}.record`);
    }
    a.file(`${staging}.record`, record(a.descriptor.installation_id), a.control.uid, a.control.gid, 0o600);
    success(a.verify());
    rmSync(`${staging}.record`);
    assert.equal(a.verify().stderr.trim(), 'principal_metadata');
  } finally {
    rmSync(staging, { recursive: true, force: true });
    rmSync(`${staging}.record`, { force: true });
  }
  success(a.verify());
  // The completion receipt of an import waits in custody for the adoption: a private file, and valid.
  const receiptId = '12345678-0000-4000-8000-000000000004';
  const receipt = `${a.custody_root}/adoption-storage-${receiptId}.imported`;
  const pinned = { schema_version: 1, state: 'imported', operation_id: receiptId, installation_id: a.descriptor.installation_id,
    device: '64769', inode: '295403' };
  try {
    for (const content of ['', '{}', JSON.stringify({ ...pinned, installation_id: '00000000-0000-4000-8000-000000000000' }),
      JSON.stringify({ ...pinned, state: 'published' }), JSON.stringify({ ...pinned, device: 64769 }),
      JSON.stringify({ ...pinned, inode: 295403 }), JSON.stringify({ ...pinned, inode: ['295403'] }), JSON.stringify({ ...pinned, operation_id: receiptId.replace(/4$/, '5') })]) {
      a.file(receipt, content, a.control.uid, a.control.gid, 0o600);
      assert.equal(a.verify().stderr.trim(), 'principal_metadata', content.slice(0, 40));
      rmSync(receipt);
    }
    a.file(receipt, JSON.stringify(pinned), a.control.uid, a.control.gid, 0o600);
    success(a.verify());
    rmSync(receipt);
    a.file(receipt, JSON.stringify(pinned), a.control.uid, a.runtime.gid, 0o660);
    assert.equal(a.verify().stderr.trim(), 'principal_metadata');
  } finally { rmSync(receipt, { force: true }); }
  success(a.verify());

  success(as(a.runtime, '/bin/sh', '-ec', 'umask 0007; printf "%s" "$2" > "$1/config.php"', 'fixture', a.data, '<?php echo "DECOY";'));
  assert.equal(success(a.cacheProbe(a.runtime, 'calibrate')), 'DECOY');
  for (const principal of [a.control, a.runtime]) {
    assert.deepEqual(JSON.parse(success(a.cacheProbe(principal))), a.caches);
    for (const [key, name] of Object.entries(EXECUTABLE_CACHES)) {
      rejectsCacheProbe(a.cacheProbe(principal, 'verify', { [key]: join(a.data, name) }),
        'Bootstrap accepted the data cache for ' + key);
    }
    rejectsCacheProbe(a.cacheProbe(principal, 'verify', { APP_CONFIG_CACHE: dirname(a.caches[0]) + '\\config.php' }),
      'Bootstrap accepted a literal backslash in place of a Linux separator');
  }
  for (const file of a.caches) {
    const held = file + '.held';
    renameSync(file, held);
    try {
      for (const principal of [a.control, a.runtime]) {
        rejectsCacheProbe(a.cacheProbe(principal), 'Bootstrap accepted a missing ' + basename(file));
      }
    } finally { renameSync(held, file); }
    assert.deepEqual(JSON.parse(success(a.cacheProbe(a.control))), a.caches);
  }
  console.log('Apollo Linux principals and protected cache fixture verified');
} finally {
  fixture.dispose();
}
