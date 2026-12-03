import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, chownSync, copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { root, pin } from '../../scripts/core/runtime.mjs';
import { EXECUTABLE_CACHES } from '../../scripts/platform/installation-principals.mjs';

// Shared disposable-Linux fixture for tests/isolation/principals.mjs and
// tests/isolation/units.mjs. Installations are built the way ADR-0027 lays them
// out. When `accounts` is passed to installation(), the accounts and the
// admission directory already exist because the provisioner created them.
export function descriptorFor({ token, work, control, runtime, group }) {
  const home = join(work, token);
  return {
    schema_version: 1, operator_id: token, installation_id: randomUUID(), environment: 'local',
    release_sha: 'a'.repeat(40), core_revision: pin, runtime_root: join(home, 'runtime'), database_name: `apollo_${token}`,
    trusted_origin: 'http://localhost:8080', cookie_name: `apollo_${token}`, key_reference: `keyref:${token}/app-v1`,
    custody_root: join(home, 'custody'), principals: { control, runtime, shared_group: group }, units: {
      http: `apollo-${token}-http.service`, worker: `apollo-${token}-worker.service`,
      about_pre: `apollo-${token}-about-pre.service`, about_rollback: `apollo-${token}-about-rollback.service`,
      observe: `apollo-${token}-observe-report.service`, observe_evaluate: `apollo-${token}-observe-evaluate.service`,
      slice: `apollo-${token}.slice`,
    },
  };
}

export function createFixture({ php, node, prefix }) {
assert.equal(process.platform, 'linux');
assert.equal(process.geteuid(), 0, 'Run this fixture in disposable Linux as root (sudo on the CI runner)');
const fixtureParent = '/var/lib';
const work = mkdtempSync(join(fixtureParent, prefix));
const admissionParent = join(fixtureParent, 'apollo');
const cleanup = [];
const tag = `p${process.pid}${Date.now().toString(36)}`;

// The cache probe boots the real application as ctl and rt. Run it from a copy under
// the same trusted ancestor as the fixture: a hosted runner's home directory is
// not traversable by those accounts and must not be relaxed.
const codeTree = join(work, 'code');
if (php) {
  for (const name of ['apps/apollo', 'apps/core', 'modules/Apollo', 'tests/isolation/principals-cache.php']) {
    mkdirSync(dirname(join(codeTree, name)), { recursive: true });
    cpSync(join(root, name), join(codeTree, name), {
      recursive: true,
      filter: source => !/(^|[\\/])(\.git|node_modules)([\\/]|$)/.test(source),
    });
  }
  chownSync(codeTree, 0, 0);
  execFileSync('/bin/chmod', ['-R', 'u=rwX,go=rX,u-s,g-s', codeTree]);
}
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

function mode(path, owner, gid, bits) {
  chownSync(path, owner, gid);
  chmodSync(path, bits);
}

function installation(token, accounts) {
  const ctl = `${token}ctl`;
  const rt = `${token}rt`;
  const group = `${token}shared`;
  if (!accounts) for (const name of [ctl, group]) {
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
  if (!accounts) for (const [user, primary, supplementary] of [[ctl, ctl, ['--groups', group]], [rt, group, []]]) {
    admin('/usr/sbin/useradd', '--system', '--no-create-home', '--no-user-group',
      '--shell', '/usr/sbin/nologin', '--gid', primary, ...supplementary, user);
    cleanup.push(() => admin('/usr/sbin/userdel', user));
  }
  function principal(user, group) {
    return { user, uid: Number(admin('/usr/bin/id', '-u', user)), group, gid: Number(admin('/usr/bin/id', '-g', user)) };
  }
  const control = accounts?.control ?? principal(ctl, ctl);
  const runtime = accounts?.runtime ?? principal(rt, group);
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
  if (!accounts) {
    directory(admission, control.uid, control.gid, 0o750);
    cleanup.push(() => rmdirSync(admission));
  }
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
    'scripts/platform/runtime-launcher.mjs', 'scripts/platform/admission.mjs', 'scripts/platform/custody-lock.mjs', 'scripts/platform/systemd-profile.mjs',
    'scripts/platform/systemd-client.mjs']) copy(name);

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

  const descriptor = accounts?.descriptor ?? descriptorFor({ token, work, control, runtime, group });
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

function dispose() {
  assert.equal(dirname(work), fixtureParent);
  assert.match(basename(work), new RegExp('^' + prefix + '[A-Za-z0-9]+$'));
  assert.equal(realpathSync(work), work);
  rmSync(work, { recursive: true });
  for (const run of cleanup.reverse()) run();
}
return { admin, as, success, denied, work, admissionParent, cleanup, tag, installation, rejectMutation, rejectsCacheProbe, mode, dispose };
}
