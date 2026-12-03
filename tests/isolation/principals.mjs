import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, chownSync, copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { root, pin } from '../../scripts/core/runtime.mjs';
import { EXECUTABLE_CACHES } from '../../scripts/platform/installation-principals.mjs';

assert.equal(process.platform, 'linux');
assert.equal(process.geteuid(), 0, 'Run this fixture in disposable Linux as root (sudo on the CI runner)');
assert(process.argv[2]?.startsWith('/'), 'Pass the absolute PHP binary');
const php = realpathSync(process.argv[2]);
const node = realpathSync(process.execPath);
const admin = (file, ...args) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const as = ({ user }, file, ...args) => spawnSync('/usr/sbin/runuser', ['-u', user, '--', file, ...args], {
  encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 20000,
});
function success(result) {
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}
function denied(result) {
  assert.ifError(result.error);
  assert(result.status === 1 || result.status === 2, result.stderr);
  assert.match(result.stderr, /Permission denied/i);
}

// Use the same trusted ancestor as admission. A hosted image can grant
// permissions under /opt to its toolchain installer.
const fixtureParent = '/var/lib';
const work = mkdtempSync(join(fixtureParent, 'apollo-principals-'));
const admissionParent = join(fixtureParent, 'apollo');
const cleanup = [];
const tag = `p${process.pid}${Date.now().toString(36)}`;

// The probe boots the real application as ctl and rt. Run it from a copy under
// the same trusted ancestor as the fixture: a hosted runner's home directory is
// not traversable by those accounts and must not be relaxed.
const codeTree = join(work, 'code');
for (const name of ['apps/apollo', 'apps/core', 'modules/Apollo', 'tests/isolation/principals-cache.php']) {
  mkdirSync(dirname(join(codeTree, name)), { recursive: true });
  cpSync(join(root, name), join(codeTree, name), {
    recursive: true,
    filter: source => !/(^|[\\/])(\.git|node_modules)([\\/]|$)/.test(source),
  });
}
chownSync(codeTree, 0, 0);
admin('/bin/chmod', '-R', 'u=rwX,go=rX,u-s,g-s', codeTree);

function mode(path, owner, gid, bits) {
  chownSync(path, owner, gid);
  chmodSync(path, bits);
}

function installation(token) {
  const ctl = `${token}ctl`;
  const rt = `${token}rt`;
  const group = `${token}shared`;
  for (const name of [ctl, group]) {
    admin('/usr/sbin/groupadd', '--system', name);
    cleanup.push(() => {
      // userdel may already remove a group with the same name as the account.
      const lookup = spawnSync('/usr/bin/getent', ['group', name]);
      assert.ifError(lookup.error);
      if (lookup.status === 2) return;
      assert.equal(lookup.status, 0);
      admin('/usr/sbin/groupdel', name);
    });
  }
  for (const [user, primary, supplementary] of [[ctl, ctl, ['--groups', group]], [rt, group, []]]) {
    admin('/usr/sbin/useradd', '--system', '--no-create-home', '--no-user-group',
      '--shell', '/usr/sbin/nologin', '--gid', primary, ...supplementary, user);
    cleanup.push(() => admin('/usr/sbin/userdel', user));
  }
  function principal(user, group) {
    return { user, uid: Number(admin('/usr/bin/id', '-u', user)), group, gid: Number(admin('/usr/bin/id', '-g', user)) };
  }
  const control = principal(ctl, ctl);
  const runtime = principal(rt, group);
  const home = join(work, token);
  const runtime_root = join(home, 'runtime');
  const custody_root = join(home, 'custody');
  const checkout = join(home, 'release');
  const storage = join(runtime_root, 'storage');
  const data = join(runtime_root, 'cache');
  function directory(path, uid, gid, bits) {
    mkdirSync(path);
    mode(path, uid, gid, bits);
  }
  function file(path, bytes, uid, gid, bits) {
    writeFileSync(path, bytes, { flag: 'wx' });
    mode(path, uid, gid, bits);
  }
  directory(home, 0, 0, 0o755);
  for (const path of [runtime_root, join(runtime_root, 'environment'), join(runtime_root, 'bootstrap-cache'), join(runtime_root, 'releases')]) {
    directory(path, control.uid, runtime.gid, 0o750);
  }
  for (const path of [storage, ...['app', 'app/private', 'app/public', 'framework', 'framework/cache',
    'framework/cache/data', 'framework/sessions', 'framework/views', 'logs'].map(name => join(storage, name)), data]) {
    directory(path, control.uid, runtime.gid, 0o2770);
  }
  directory(join(runtime_root, 'tmp'), runtime.uid, runtime.gid, 0o700);
  directory(custody_root, control.uid, control.gid, 0o700);
  for (const name of ['control.json', 'backup.key', 'checkpoint.json']) {
    file(join(custody_root, name), 'SYNTHETIC-PRIVATE', control.uid, control.gid, 0o600);
  }
  const environment = join(runtime_root, 'environment/.env.apollo');
  file(environment, 'SYNTHETIC-ENV', control.uid, runtime.gid, 0o640);
  const neighbor = join(storage, 'app/private/neighbor.txt');
  file(neighbor, 'SYNTHETIC-DATA', control.uid, runtime.gid, 0o660);
  const caches = Object.values(EXECUTABLE_CACHES).map(name => join(runtime_root, 'bootstrap-cache', name));
  for (const target of caches) file(target, '<?php return [];', control.uid, runtime.gid, 0o640);

  const admission = join(admissionParent, token);
  directory(admission, control.uid, control.gid, 0o750);
  cleanup.push(() => rmdirSync(admission));
  directory(checkout, control.uid, control.gid, 0o755);
  function copy(relativePath) {
    const target = join(checkout, relativePath);
    let parent = checkout;
    for (const part of relativePath.split('/').slice(0, -1)) {
      parent = join(parent, part);
      try { directory(parent, control.uid, control.gid, 0o755); }
      catch (error) { if (error?.code !== 'EEXIST') throw error; }
    }
    copyFileSync(join(root, relativePath), target);
    mode(target, control.uid, control.gid, 0o644);
  }
  for (const name of ['scripts/core/runtime.mjs', 'scripts/core/tree-identity.mjs', 'scripts/platform/deployment-descriptor.mjs',
    'scripts/platform/checkpoint-path.mjs', 'scripts/platform/installation-principals.mjs', 'scripts/observability/report.mjs',
    'scripts/platform/lifecycle/observation-report.mjs', 'scripts/platform/lifecycle/release.mjs',
    'scripts/platform/runtime-launcher.mjs']) copy(name);

  const apps = join(checkout, 'apps');
  const core = join(apps, 'core');
  directory(apps, control.uid, control.gid, 0o755);
  directory(core, control.uid, control.gid, 0o755);
  const git = (...args) => success(as(control, '/bin/sh', '-ec', 'umask 0022; exec /usr/bin/git "$@"',
    'fixture', '-C', core, ...args));
  git('init', '--quiet', '--template=');
  const coreFile = join(core, 'fixture.php');
  file(coreFile, '<?php return [];', control.uid, control.gid, 0o644);
  git('add', 'fixture.php');
  git('-c', 'user.name=Apollo fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Fixture');
  const blob = git('rev-parse', 'HEAD:fixture.php');
  const gitObject = join(core, '.git/objects', blob.slice(0, 2), blob.slice(2));
  assert.equal(lstatSync(gitObject).mode & 0o7777, 0o444);

  const descriptor = {
    schema_version: 1, operator_id: token, installation_id: randomUUID(), environment: 'local',
    release_sha: 'a'.repeat(40), core_revision: pin, runtime_root, database_name: `apollo_${token}`,
    trusted_origin: 'http://localhost:8080', cookie_name: `apollo_${token}`, key_reference: `keyref:${token}/app-v1`,
    custody_root, principals: { control, runtime, shared_group: group }, units: {
      http: `apollo-${token}-http.service`, worker: `apollo-${token}-worker.service`,
      about_pre: `apollo-${token}-about-pre.service`, about_rollback: `apollo-${token}-about-rollback.service`,
      observe: `apollo-${token}-observe-report.service`, observe_evaluate: `apollo-${token}-observe-evaluate.service`,
      slice: `apollo-${token}.slice`,
    },
  };
  const descriptorPath = join(custody_root, 'deployment.json');
  file(descriptorPath, JSON.stringify(descriptor), control.uid, control.gid, 0o600);
  const verifier = join(checkout, 'scripts/platform/installation-principals.mjs');
  const verify = () => as(control, node, '--input-type=module', '-e', `
    import { verifyInstallationPrincipals } from ${JSON.stringify(verifier)};
    try { verifyInstallationPrincipals(process.argv[1]); }
    catch (error) { console.error(error.code ?? error.message); process.exit(7); }
  `, descriptorPath);
  const launcher = join(checkout, 'scripts/platform/runtime-launcher.mjs');
  const launch = (call) => as(control, node, '--input-type=module', '-e', `
    import { prepareDeployment, runDeploymentCommand } from ${JSON.stringify(launcher)};
    try { ${call}; }
    catch (error) { console.error(error.code ?? error.message); process.exit(7); }
  `, descriptorPath);
  const projection = Object.fromEntries(['schema_version', 'operator_id', 'installation_id', 'environment',
    'runtime_root', 'database_name', 'trusted_origin', 'cookie_name'].map(key => [key, descriptor[key]]));
  const cacheEnvironment = Object.fromEntries(Object.entries(EXECUTABLE_CACHES)
    .map(([key, name]) => [key, join(runtime_root, 'bootstrap-cache', name)]));
  const cacheProbe = (principal, operation = 'verify', overrides = {}) => as(principal, '/usr/bin/env',
    ...Object.entries({ APOLLO_RUNTIME_CONTEXT: JSON.stringify(projection), ...cacheEnvironment, ...overrides })
      .map(([key, value]) => key + '=' + value),
    php, join(codeTree, 'tests/isolation/principals-cache.php'), operation, runtime_root);
  return { control, runtime, descriptor, descriptorPath, home, environment, custody_root, directory, file,
    storage, neighbor, caches, runtime_root, admission, data, verify, launch, cacheProbe, coreFile, gitObject, checkout };
}

function rejectMutation(install, code, mutate, restore) {
  success(install.verify());
  try {
    mutate();
    const result = install.verify();
    assert.equal(result.status, 7, result.stderr);
    assert.equal(result.stderr.trim(), code);
  } finally { restore(); }
  success(install.verify());
}

function rejectsCacheProbe(result, description) {
  assert.ifError(result.error);
  assert.equal(result.status, 7, description);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), 'Protected executable cache rejected.');
}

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
  // The two-account profile stays closed even when its principals verify.
  for (const call of ["prepareDeployment(process.argv[1])", "runDeploymentCommand(process.argv[1], 'apollo:about')"]) {
    success(a.verify());
    const result = a.launch(call);
    assert.equal(result.status, 7, call + ': ' + result.stderr);
    assert.equal(result.stderr.trim(), 'runtime_invalid');
  }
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
  assert.equal(dirname(work), fixtureParent);
  assert.match(basename(work), /^apollo-principals-[A-Za-z0-9]+$/);
  assert.equal(realpathSync(work), work);
  rmSync(work, { recursive: true });
  for (const dispose of cleanup.reverse()) dispose();
}
