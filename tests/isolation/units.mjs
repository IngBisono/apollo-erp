import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { chmodSync, chownSync, lchownSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync,
  renameSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { root } from '../../scripts/core/runtime.mjs';
import * as client from '../../scripts/platform/systemd-client.mjs';
import { CONSOLE_KEYS, UNIT_KEYS, profilePaths, renderSudoers, roleEnvironment } from '../../scripts/platform/systemd-profile.mjs';
import { createFixture, descriptorFor } from './principals-fixture.mjs';
import { verifyCustodyJournal } from './custody-journal.mjs';

const adoptionFlags = process.argv.slice(2).filter(arg => /^--adoption-cli(?:=|$)/.test(arg));
assert.ok(adoptionFlags.length <= 1, 'Choose only one adoption CLI path');
const adoptionPath = adoptionFlags[0]?.split('=').slice(1).join('=') ?? null;
assert.ok(adoptionPath === null || adoptionFlags[0] === '--adoption-cli' ||
  ['new-tree', 'in-place'].includes(adoptionPath), 'Expected --adoption-cli[=new-tree|in-place]');

// ADR-0027 increment 2 on a real systemd (PID 1) with sudo: provisioner, fixed
// units, exact sudoers, admission marker and stop certification.
assert.equal(process.platform, 'linux');
assert.equal(process.geteuid(), 0, 'Run as root (sudo on the CI runner)');
const node = realpathSync(process.execPath);
const fx = createFixture({ php: '', node, prefix: 'apollo-units-' });
const { admin, success, denied, work, tag } = fx;
const trusted = `/var/lib/apollo-units-tools-${tag}`;
const unitDir = '/etc/systemd/system';
const sh = (file, args, options = {}) => spawnSync(file, args, { encoding: 'utf8', timeout: 90_000, ...options });
const systemctl = (...args) => sh('/usr/bin/systemctl', args);
const run = (principal, args, options = {}) => sh('/usr/sbin/runuser', ['-u', principal.user, '--', ...args],
  { env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, ...options });
const sudoAs = (inst, ...args) => run(inst.control, ['/usr/bin/sudo', '-n', ...args]);

async function waitFor(description, predicate, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await delay(100)) {
    const value = predicate();
    if (value) return value;
  }
  assert.fail(`Timed out waiting for ${description}`);
}

// ---- Provisioner tree owned by root -------------------------------------------------
function installTree() {
  mkdirSync(trusted, { mode: 0o755 });
  for (const path of ['provisioner', 'provisioner/scripts', 'provisioner/scripts/core', 'provisioner/scripts/platform', 'worker', 'stage', 'stage/inputs']) {
    mkdirSync(join(trusted, path), { mode: 0o755 });
  }
  for (const name of ['scripts/core/runtime.mjs', 'scripts/core/tree-identity.mjs', 'scripts/platform/deployment-descriptor.mjs',
    'scripts/platform/checkpoint-path.mjs', 'scripts/platform/installation-principals.mjs', 'scripts/platform/systemd-profile.mjs',
    'scripts/platform/systemd-profile-input.mjs', 'scripts/platform/render-systemd-profile.mjs',
    'scripts/platform/provision-installation.sh', 'scripts/platform/start-console.sh']) {
    copyFileSync(join(root, name), join(trusted, 'provisioner', name));
    chownSync(join(trusted, 'provisioner', name), 0, 0);
    chmodSync(join(trusted, 'provisioner', name), statSync(join(root, name)).mode & 0o777);
  }
  copyFileSync(node, join(trusted, 'node'));
  chownSync(join(trusted, 'node'), 0, 0);
  chmodSync(join(trusted, 'node'), 0o755);
  copyFileSync(join(root, 'tests/isolation/units-worker.mjs'), join(trusted, 'worker/units-worker.mjs'));
  chmodSync(join(trusted, 'worker/units-worker.mjs'), 0o644);
  chmodSync(join(trusted, 'stage'), 0o700);
}
const provisioner = join(trusted, 'provisioner/scripts/platform/provision-installation.sh');

function freeIds(count) {
  const used = new Set(['passwd', 'group'].flatMap(db => admin('/usr/bin/getent', db).split('\n').map(line => Number(line.split(':')[2]))));
  for (let base = 62000 + (process.pid % 1000) * 8; ; base += 8) {
    if ([...Array(count).keys()].every(offset => !used.has(base + offset))) return base;
  }
}

function plan(token, base, otherRoots) {
  const control = { user: `${token}ctl`, uid: base, group: `${token}ctl`, gid: base };
  const runtime = { user: `${token}rt`, uid: base + 1, group: `${token}shared`, gid: base + 1 };
  const descriptor = descriptorFor({ token, work, control, runtime, group: runtime.group });
  const w = (...argv) => [join(trusted, 'node'), join(trusted, 'worker/units-worker.mjs'), ...argv];
  const host = { schema_version: 1, path: ['/usr/bin', '/bin'], other_roots: otherRoots,
    exec: { http: w('probe', descriptor.custody_root, otherRoots[0] ?? '/nonexistent'), worker: w('stray'),
      about_pre: w('console', 'about-pre'), about_rollback: w('console', 'about-rollback'),
      observe: w('console', 'observe'), observe_evaluate: w('console', 'evaluate') } };
  return { token, control, runtime, descriptor, host };
}

function stage({ token, descriptor, host }) {
  const dfile = join(trusted, 'stage/inputs', `${token}-descriptor.json`);
  const hfile = join(trusted, 'stage/inputs', `${token}-host.json`);
  writeFileSync(dfile, JSON.stringify(descriptor));
  writeFileSync(hfile, JSON.stringify(host));
  return [dfile, hfile];
}
function provisionStaged([dfile, hfile], options) {
  return sh(provisioner, ['--node', join(trusted, 'node'), '--descriptor', dfile, '--host', hfile], options);
}
const provision = plan => provisionStaged(stage(plan));

function restoresMode(path, mode, check) {
  const original = statSync(path).mode & 0o777;
  chmodSync(path, mode);
  try { check(); } finally { chmodSync(path, original); }
}

const cronBefore = ['/etc/at.deny'].map(path => [path, existsSync(path) ? readFileSync(path, 'utf8') : null]);
const accountsCreated = [];
const cronAside = `/etc/cron.deny.apollo-aside-${tag}`;
let cronAsideUsed = false;
function deprovision({ token, control, runtime, descriptor }) {
  for (const key of UNIT_KEYS) systemctl('stop', descriptor.units[key]);
  systemctl('stop', descriptor.units.slice);
  for (const name of [descriptor.units.slice, ...UNIT_KEYS.map(key => descriptor.units[key])]) {
    systemctl('reset-failed', name);
    rmSync(join(unitDir, name), { force: true });
    rmSync(join(unitDir, `${name}.d`), { recursive: true, force: true });
  }
  rmSync(`/etc/sudoers.d/apollo-${token}`, { force: true });
  rmSync(`/etc/apollo/.identities/${token}.json`, { force: true });
  rmSync(`/etc/apollo/${token}`, { recursive: true, force: true });
  rmSync(`/var/lib/apollo-results/${token}`, { recursive: true, force: true });
  rmSync(`/var/lib/apollo/${token}`, { recursive: true, force: true });
  for (const user of [control.user, runtime.user]) sh('/usr/sbin/userdel', [user]);
  for (const group of new Set([control.group, runtime.group])) sh('/usr/sbin/groupdel', [group]);
}

// ---- Control-side helpers -----------------------------------------------------------
function ctl(inst, body, options = {}) {
  const script = `
    import * as client from ${JSON.stringify(join(inst.checkout, 'scripts/platform/systemd-client.mjs'))};
    import * as admission from ${JSON.stringify(join(inst.checkout, 'scripts/platform/admission.mjs'))};
    import * as custody from ${JSON.stringify(join(inst.checkout, 'scripts/platform/custody-lock.mjs'))};
    import { readFileSync } from 'node:fs';
    const d = JSON.parse(readFileSync(${JSON.stringify(inst.descriptorPath)}, 'utf8'));
    const underLock = operation => custody.withCustodyLock(d, operation);
    try { const out = await (async () => { ${body} })(); if (out !== undefined) console.log(JSON.stringify(out)); }
    catch (error) { console.error(error.code ?? error.message); process.exit(7); }`;
  return run(inst.control, [node, '--input-type=module', '-e', script], options);
}
const ctlOk = (inst, body, options) => { const out = success(ctl(inst, body, options)); return out === '' ? undefined : JSON.parse(out); };
function ctlRejects(inst, body, code, description) {
  const result = ctl(inst, body);
  assert.equal(result.status, 7, `${description}: ${result.stderr}`);
  assert.equal(result.stderr.trim(), code, description);
}

function ctlAsync(inst, body) {
  const script = `
    import * as client from ${JSON.stringify(join(inst.checkout, 'scripts/platform/systemd-client.mjs'))};
    import * as admission from ${JSON.stringify(join(inst.checkout, 'scripts/platform/admission.mjs'))};
    import * as custody from ${JSON.stringify(join(inst.checkout, 'scripts/platform/custody-lock.mjs'))};
    import { readFileSync } from 'node:fs';
    const d = JSON.parse(readFileSync(${JSON.stringify(inst.descriptorPath)}, 'utf8'));
    const underLock = operation => custody.withCustodyLock(d, operation);
    try { const out = await (async () => { ${body} })(); if (out !== undefined) console.log(JSON.stringify(out)); }
    catch (error) { console.error(error.code ?? error.message); process.exit(7); }`;
  return new Promise(resolve => {
    const child = spawn('/usr/sbin/runuser', ['-u', inst.control.user, '--', node, '--input-type=module', '-e', script],
      { env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', status => resolve({ status, stdout, stderr }));
  });
}

const unitFile = (descriptor, key) => join(unitDir, key === 'slice' ? descriptor.units.slice : descriptor.units[key]);
function mutateUnit(descriptor, key, edit, body) {
  const file = unitFile(descriptor, key);
  const original = readFileSync(file, 'utf8');
  const changed = edit(original);
  assert.notEqual(changed, original, 'Mutation did not change the unit');
  writeFileSync(file, changed);
  systemctl('daemon-reload');
  try { return body(); } finally {
    writeFileSync(file, original);
    systemctl('daemon-reload');
  }
}
async function mutateUnitAsync(descriptor, key, edit, body) {
  const file = unitFile(descriptor, key);
  const original = readFileSync(file, 'utf8');
  writeFileSync(file, edit(original));
  systemctl('daemon-reload');
  try { return await body(); } finally {
    writeFileSync(file, original);
    systemctl('daemon-reload');
  }
}
const state = (descriptor, key) => client.unitState(descriptor.units[key]);
const startAs = (inst, key) => CONSOLE_KEYS.includes(key)
  ? sudoAs(inst, profilePaths(inst.descriptor).consoleStart, inst.descriptor.units[key])
  : sudoAs(inst, '/usr/bin/systemctl', 'start', inst.descriptor.units[key]);
const stopAll = inst => { for (const key of UNIT_KEYS) systemctl('stop', inst.descriptor.units[key]); };
const slicePopulated = inst => {
  const cgroup = systemctl('show', '--property=ControlGroup', '--value', inst.descriptor.units.slice).stdout.trim();
  if (!cgroup) return false;
  try { return /populated 1/.test(readFileSync(`/sys/fs/cgroup${cgroup}/cgroup.events`, 'utf8')); } catch { return false; }
};

let a; let b;
const plans = [];
const managerDirectory = '/etc/systemd/system.conf.d';
const managerDropIn = join(managerDirectory, `90-apollo-${tag}.conf`);
const managerDirectoryExisted = existsSync(managerDirectory);
async function exerciseUnits() {
  chmodSync(work, 0o755);
  installTree();
  const base = freeIds(32);
  const planA = plan(`${tag}a`, base, []);
  const planB = plan(`${tag}ab`, base + 8, []);
  plans.push(planA, planB);
  planA.host.other_roots = [planB.descriptor.runtime_root];
  planB.host.other_roots = [planA.descriptor.runtime_root];
  planA.host.exec.http[4] = planB.descriptor.runtime_root;
  planB.host.exec.http[4] = planA.descriptor.runtime_root;
  const adoptionCheckpoint = process.argv.includes('--adoption-checkpoint');
  const managedAdoption = process.argv.includes('--managed-adoption');
  const adoptionCli = adoptionPath !== null;
  const adoptionFirstStart = process.argv.includes('--adoption-first-start');
  if (adoptionCheckpoint || managedAdoption || adoptionCli || adoptionFirstStart || process.argv.includes('--custody-journal')) {
    if (existsSync('/etc/cron.deny')) { renameSync('/etc/cron.deny', cronAside); cronAsideUsed = true; }
    planA.host.other_roots = [];
    if (adoptionFirstStart || adoptionCli) {
      const server = createServer().listen(0, '127.0.0.1');
      await once(server, 'listening');
      const httpPort = server.address().port;
      server.close();
      await once(server, 'close');
      const checkout = join(dirname(planA.descriptor.runtime_root), 'release');
      const phpExec = (...args) => ['/usr/bin/php', '-d', 'display_errors=0', '-d', 'log_errors=0', ...args];
      planA.descriptor.trusted_origin = `http://127.0.0.1:${httpPort}`;
      planA.host.exec = {
        http: phpExec(join(checkout, 'apps/apollo/deployment-http-server.php')),
        worker: phpExec(join(checkout, 'apps/apollo/deployment-worker.php')),
        about_pre: phpExec(join(checkout, 'apps/apollo/deployment-console.php'), 'apollo:about'),
        about_rollback: phpExec(join(checkout, 'apps/apollo/deployment-console.php'), 'apollo:about'),
        observe: phpExec(join(checkout, 'apps/apollo/deployment-console.php'), 'apollo:observe'),
        observe_evaluate: phpExec(join(checkout, 'apps/apollo/deployment-console.php'), 'apollo:observe', '--evaluate'),
      };
    } else {
      planA.host.exec.http[4] = '/nonexistent';
      planA.host.exec.worker[2] = 'idle';
    }
    success(provision(planA));
    a = fx.installation(planA.token, planA);
    await verifyCustodyJournal({ inst: a, fx, ctl, ctlAsync, ctlOk, ctlRejects, startAs, state, adoptionCheckpoint, managedAdoption, adoptionPath, adoptionFirstStart });
    return;
  }
  // Negative control first: a provisioner running from a tree that is not root-managed must refuse.
  const untrusted = join(work, 'untrusted');
  mkdirSync(untrusted, { mode: 0o777 }); chmodSync(untrusted, 0o777);
  for (const name of ['provision-installation.sh']) copyFileSync(join(root, 'scripts/platform', name), join(untrusted, name));
  const refused = sh('/bin/sh', [join(untrusted, 'provision-installation.sh'), '--node', join(trusted, 'node'),
    '--descriptor', join(trusted, 'stage/none'), '--host', join(trusted, 'stage/none')]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /writable by group or others|not owned by root/);
  assert(!existsSync('/etc/apollo') || !readdirSync('/etc/apollo').some(name => name.startsWith(tag)), 'Refused run must change nothing');
  // A descriptor with a dash in the installation token cannot reach any root mutation.
  const dashed = plan(`${tag}x-y`, base + 16, []);
  const bad = provision({ ...dashed, descriptor: { ...dashed.descriptor, units: { ...dashed.descriptor.units, slice: `apollo-${tag}x-y.slice` } } });
  assert.ifError(bad.error);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /profile rejected/);
  assert(!sh('/usr/bin/getent', ['passwd', `${tag}x-yctl`]).stdout, 'Rejected descriptor created accounts');

  const beforeNode = () => {
    const result = provision(planA);
    assert.equal(result.status, 1, result.stderr || result.error?.message || 'Untrusted provisioner tree');
    assert.match(result.stderr, /provisioner_tree_untrusted/);
    assert.equal(sh('/usr/bin/getent', ['passwd', planA.runtime.user]).status, 2);
  };
  for (const relative of ['platform/render-systemd-profile.mjs', 'core/tree-identity.mjs']) {
    const file = join(trusted, 'provisioner/scripts', relative);
    restoresMode(file, 0o666, beforeNode);
    chownSync(file, planA.runtime.uid, 0);
    try { beforeNode(); } finally { chownSync(file, 0, 0); }
    renameSync(file, `${file}.held`);
    symlinkSync(`${file}.held`, file);
    try { beforeNode(); } finally { rmSync(file); renameSync(`${file}.held`, file); }
  }

  const inputs = stage(planA);
  const rejectInput = () => {
    const result = provisionStaged(inputs);
    assert.equal(result.status, 1, 'provisioning accepted an input outside root custody');
    assert.match(result.stderr, /unit_authority/);
    assert.equal(sh('/usr/bin/getent', ['passwd', planA.runtime.user]).status, 2);
  };
  for (const file of inputs) {
    restoresMode(file, 0o620, rejectInput);
    chownSync(file, planA.control.uid, 0);
    try { rejectInput(); } finally { chownSync(file, 0, 0); }
    renameSync(file, `${file}.held`);
    symlinkSync(`${file}.held`, file);
    try { rejectInput(); } finally { rmSync(file); renameSync(`${file}.held`, file); }
  }
  restoresMode(dirname(inputs[0]), 0o720, rejectInput);
  const stageDirectory = dirname(dirname(inputs[0]));
  restoresMode(stageDirectory, 0o757, rejectInput);
  chownSync(stageDirectory, planA.runtime.uid, 0);
  try { rejectInput(); } finally { chownSync(stageDirectory, 0, 0); }
  renameSync(stageDirectory, `${stageDirectory}.held`);
  symlinkSync(`${stageDirectory}.held`, stageDirectory);
  try { rejectInput(); } finally { rmSync(stageDirectory); renameSync(`${stageDirectory}.held`, stageDirectory); }

  const untrustedTools = join(trusted, 'tools');
  mkdirSync(untrustedTools, { mode: 0o755 });
  const linkedTools = join(trusted, 'linked-tools');
  symlinkSync(untrustedTools, linkedTools);
  const linkedNode = join(linkedTools, 'node');
  symlinkSync(join(trusted, 'node'), join(untrustedTools, 'node'));
  const withTools = host => {
    const result = provision({ ...planA, host });
    assert.equal(result.status, 1, result.stderr || 'Untrusted runtime tools');
    assert.match(result.stderr, /unit_authority/);
  };
  restoresMode(untrustedTools, 0o775, () => {
    withTools({ ...planA.host, path: [linkedTools, ...planA.host.path] });
    withTools({ ...planA.host, exec: { ...planA.host.exec, http: [linkedNode, ...planA.host.exec.http.slice(1)] } });
  });

  // A runtime root that ProtectHome=yes hides is rejected before any root mutation.
  for (const [label, change] of [['runtime root', d => ({ ...d, runtime_root: `/home/${tag}/runtime` })],
    ['runtime root under /root', d => ({ ...d, runtime_root: `/root/${tag}/runtime` })]]) {
    const hiddenPlan = plan(`${tag}hid`, base + 32, []);
    hiddenPlan.descriptor = change(hiddenPlan.descriptor);
    const rejectedRoot = provision(hiddenPlan);
    assert.equal(rejectedRoot.status, 1, label);
    assert.match(rejectedRoot.stderr, /runtime_root_hidden/, label);
    assert.equal(sh('/usr/bin/getent', ['passwd', hiddenPlan.control.user]).status, 2, `${label} created accounts`);
    assert(!existsSync(`/etc/sudoers.d/apollo-${hiddenPlan.token}`) && !existsSync(join(unitDir, hiddenPlan.descriptor.units.http)), `${label} installed units`);
  }
  const hiddenExec = plan(`${tag}hex`, base + 32, []);
  hiddenExec.host.exec.worker = ['/home/tool/bin/worker'];
  const rejectedExec = provision(hiddenExec);
  assert.equal(rejectedExec.status, 1);
  assert.match(rejectedExec.stderr, /runtime_root_hidden/);
  // With no cron policy file, the new one must stay readable by cron for every account.
  if (existsSync('/etc/cron.deny')) { renameSync('/etc/cron.deny', cronAside); cronAsideUsed = true; }
  const provisioned = result => assert.equal(result.status, 0, result.stderr || result.error?.message);
  provisioned(provision(planA));
  const deny = statSync('/etc/cron.deny');
  assert.equal(deny.mode & 0o7777, 0o644, 'A new cron policy file must be readable by cron');
  assert.equal(deny.uid, 0);
  assert.deepEqual(readFileSync('/etc/cron.deny', 'utf8'), `${planA.runtime.user}\n`);
  // A policy file whose last line has no newline keeps the accounts it lists and still denies the new one.
  const legacyDenied = `${tag}legacydeny`;
  writeFileSync('/etc/cron.deny', `${planA.runtime.user}\n${legacyDenied}`);
  chmodSync('/etc/cron.deny', 0o640);
  provisioned(provision(planB));
  assert.equal(statSync('/etc/cron.deny').mode & 0o7777, 0o640, 'An existing cron policy keeps the mode of the host');
  const denied = readFileSync('/etc/cron.deny', 'utf8').split('\n');
  assert.deepEqual(denied, [planA.runtime.user, legacyDenied, planB.runtime.user, ''], 'cron.deny lines after a missing final newline');
  assert(!denied.includes(planA.control.user));
  chmodSync('/etc/cron.deny', 0o644);
  provisioned(provision(planB));
  assert.deepEqual(readFileSync('/etc/cron.deny', 'utf8').split('\n'), denied, 'Reprovisioning must not duplicate or alter cron.deny');
  const policyReader = sh('/usr/sbin/runuser', ['-u', 'nobody', '--', '/bin/cat', '/etc/cron.deny']);
  assert.equal(policyReader.status, 0, 'An unrelated account must be able to read the cron policy');
  if (existsSync('/usr/bin/crontab')) {
    const crontab = account => run({ user: account }, ['/usr/bin/crontab', '-l']);
    assert.doesNotMatch(crontab('nobody').stderr, /not allowed/i, 'An unrelated account must keep crontab');
    assert.match(crontab(planA.runtime.user).stderr, /not allowed/i, 'The runtime account must be denied crontab');
  }
  const fresh = plan(`${tag}fresh`, base + 16, []);
  const other = plan(`${tag}other`, base + 24, []);
  plans.push(fresh, other);
  const firstHost = `/etc/apollo/${planA.token}/host.json`;
  const firstSudoers = `/etc/sudoers.d/apollo-${planA.token}`;
  const firstIdentity = `/etc/apollo/.identities/${planA.token}.json`;
  const registeredFiles = [firstHost, firstSudoers, firstIdentity, unitFile(planA.descriptor, 'http')];
  const originals = registeredFiles.map(file => readFileSync(file, 'utf8'));
  assert.equal(statSync(firstIdentity).uid, 0);
  assert.equal(statSync(firstIdentity).mode & 0o777, 0o600);
  for (const candidate of [
    { ...planA, descriptor: { ...planA.descriptor, installation_id: randomUUID() } },
    { ...planA, descriptor: { ...planA.descriptor, principals: fresh.descriptor.principals } },
    { ...fresh, descriptor: { ...fresh.descriptor, principals: planA.descriptor.principals } },
    { ...fresh, descriptor: { ...fresh.descriptor, principals: { ...fresh.descriptor.principals, control: planB.control } } },
    { ...other, descriptor: { ...other.descriptor, installation_id: planA.descriptor.installation_id } },
  ]) {
    const result = provision(candidate);
    assert.equal(result.status, 1, 'provisioning accepted an installation identity collision');
    assert.match(result.stderr, /installation_collision/);
    assert.deepEqual(registeredFiles.map(file => readFileSync(file, 'utf8')), originals);
    assert(!existsSync(`/etc/apollo/${fresh.token}`) && !existsSync(`/etc/apollo/${other.token}`));
    assert.equal(sh('/usr/bin/getent', ['passwd', fresh.control.user]).status, 2);
  }
  a = fx.installation(planA.token, { control: planA.control, runtime: planA.runtime, descriptor: planA.descriptor });
  b = fx.installation(planB.token, { control: planB.control, runtime: planB.runtime, descriptor: planB.descriptor });
  for (const inst of [a, b]) {
    inst.descriptor = JSON.parse(readFileSync(inst.descriptorPath, 'utf8'));
    for (const name of ['probe.json', 'ready']) rmSync(join(inst.storage, name), { force: true });
  }
  for (const inst of [a, b]) {
    const r = run(inst.control, [node, '--input-type=module', '-e', `
      import { verifyInstallationUnits } from ${JSON.stringify(join(inst.checkout, 'scripts/platform/systemd-client.mjs'))};
      try { verifyInstallationUnits(process.argv[1]); } catch (error) { console.error(error.code ?? error.message); process.exit(7); }`, inst.descriptorPath]);
    success(r);
  }
  const verifyAll = (inst) => run(inst.control, [node, '--input-type=module', '-e', `
      import { verifyInstallationUnits } from ${JSON.stringify(join(inst.checkout, 'scripts/platform/systemd-client.mjs'))};
      try { verifyInstallationUnits(process.argv[1]); } catch (error) { console.error(error.code ?? error.message); process.exit(7); }`, inst.descriptorPath]);

  // Provisioned files: sudoers text and modes.
  const sudoersFile = `/etc/sudoers.d/apollo-${a.descriptor.operator_id}`;
  assert.equal(readFileSync(sudoersFile, 'utf8'), renderSudoers(a.descriptor));
  assert.equal(statSync(sudoersFile).mode & 0o7777, 0o440);
  assert.equal(statSync(sudoersFile).uid, 0);
  success(sh('/usr/sbin/visudo', ['-c', '-f', sudoersFile]));
  // Idempotent re-provisioning keeps the profile valid.
  assert.equal(provision(planA).status, 0);
  success(verifyAll(a));

  const tempParent = join(work, 'untrusted-tmp');
  mkdirSync(tempParent, { mode: 0o700 });
  chownSync(tempParent, a.runtime.uid, a.runtime.gid);
  success(run(a.runtime, ['/usr/bin/test', '-w', tempParent]));
  const renderer = join(dirname(provisioner), 'render-systemd-profile.mjs');
  const renderSource = readFileSync(renderer, 'utf8');
  writeFileSync(renderer, `${renderSource}\nconsole.log('stage=' + process.argv[4]);\n`);
  try {
    const result = success(provisionStaged(stage(planA), { env: { ...process.env, TMPDIR: tempParent } }));
    assert.match(result, /^stage=\/var\/lib\/apollo-provision\.[A-Za-z0-9]+$/m, 'provisioner staging inherited TMPDIR');
    assert.deepEqual(readdirSync(tempParent), []);
  } finally { writeFileSync(renderer, renderSource); }

  const atAllow = '/etc/at.allow';
  const atDeny = '/etc/at.deny';
  const savedPolicies = [atAllow, atDeny].filter(path => existsSync(path));
  for (const path of savedPolicies) renameSync(path, `${path}.${tag}`);
  try {
    success(provision(planA));
    assert(!existsSync(atDeny), 'provisioning changed the root-only at policy');
    writeFileSync(atAllow, 'fixture-other-user\n', { mode: 0o640 });
    success(provision(planA));
    assert.equal(readFileSync(atAllow, 'utf8'), 'fixture-other-user\n');
    assert(!existsSync(atDeny));
    writeFileSync(atAllow, `fixture-other-user\n${a.runtime.user}\n`);
    const refused = provision(planA);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /runtime is allowed in \/etc\/at\.allow/);
    rmSync(atAllow);
    writeFileSync(atDeny, 'fixture-other-user', { mode: 0o640 });
    for (let run = 0; run < 2; run += 1) {
      success(provision(planA));
      assert.equal(readFileSync(atDeny, 'utf8'), `fixture-other-user\n${a.runtime.user}\n`);
    }
  } finally {
    for (const path of [atAllow, atDeny]) rmSync(path, { force: true });
    for (const path of savedPolicies) renameSync(`${path}.${tag}`, path);
  }

  // Synthetic spool records are inert and also work on runners without cron/at.
  for (const [directory, name, code] of [
    ['/var/spool/cron/crontabs', a.runtime.user, 'runtime_crontab_present'],
    ['/var/spool/cron/atjobs', `.apollo-${tag}`, 'runtime_at_jobs_present'],
  ]) {
    const missing = [directory, dirname(directory)].filter(path => !existsSync(path));
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = join(directory, name);
    writeFileSync(file, '# fixture only\n', { flag: 'wx', mode: 0o600 });
    chownSync(file, a.runtime.uid, a.runtime.gid);
    try {
      const rejected = provision(planA);
      assert.equal(rejected.status, 1, rejected.stderr || code);
      assert.match(rejected.stderr, new RegExp(code));
      assert.equal(readFileSync(file, 'utf8'), '# fixture only\n', 'The scheduled job must be kept for cleanup by root');
    } finally {
      rmSync(file);
      for (const path of missing) rmdirSync(path);
    }
  }
  assert.equal(provision(planA).status, 0);

  // A root-owned profile may still resolve through an unsafe runtime toolchain.
  const liveHost = `/etc/apollo/${planA.token}/host.json`;
  const originalHost = readFileSync(liveHost, 'utf8');
  writeFileSync(liveHost, `${JSON.stringify({ ...planA.host, path: [linkedTools, ...planA.host.path] }, null, 2)}\n`);
  try {
    restoresMode(untrustedTools, 0o775, () => ctlRejects(a, 'return client.readHostProfile(d);', 'unit_authority', 'live PATH target'));
  } finally { writeFileSync(liveHost, originalHost); }

  // ---- Identity, environment and sandbox of real units ------------------------------
  mkdirSync(managerDirectory, { recursive: true });
  writeFileSync(managerDropIn, '[Manager]\nDefaultEnvironment=APOLLO_MANAGER_CANARY=manager-only PHPRC=/nonexistent-apollo-php\n', { flag: 'wx' });
  success(systemctl('daemon-reload'));
  assert.match(success(systemctl('show-environment')), /APOLLO_MANAGER_CANARY=manager-only/);
  const decoyFile = join(a.custody_root, 'decoy.txt');
  a.file(decoyFile, 'SYNTHETIC-DECOY', a.control.uid, a.control.gid, 0o600);
  admin('/usr/bin/gpasswd', '-a', a.control.user, b.runtime.group);
  try {
    const rejected = verifyAll(a);
    assert.equal(rejected.status, 7);
    assert.equal(rejected.stderr.trim(), 'principal_nss');
    const decoy = openSync(decoyFile, 'r');
    const marker = join(a.custody_root, 'inherited');
    const started = sh('/usr/sbin/runuser', ['-u', a.control.user, '--', '/bin/sh', '-c',
      `umask 077; readlink /proc/self/fd/3 > ${marker}; exec /usr/bin/sudo -n /usr/bin/systemctl start ${a.descriptor.units.http}`],
      { stdio: ['ignore', 'pipe', 'pipe', decoy],
        env: { PATH: '/tmp/decoybin:/usr/bin:/bin', TMPDIR: '/tmp/decoy', PHPRC: '/tmp/decoy', LD_PRELOAD: '/tmp/decoy.so', APOLLO_DECOY: 'x', LC_ALL: 'C' } });
    success(started);
    assert.equal(readFileSync(marker, 'utf8').trim(), decoyFile, 'The decoy descriptor must have been open in the invoker');
  } finally { admin('/usr/bin/gpasswd', '-d', a.control.user, b.runtime.group); }
  const probe = await waitFor('probe report', () => existsSync(join(a.storage, 'probe.json')) && readFileSync(join(a.storage, 'probe.json'), 'utf8'));
  const report = JSON.parse(probe);
  const rtId = String(a.runtime.uid);
  assert.equal(report.uid, [rtId, rtId, rtId, rtId].join('\t'));
  assert.equal(report.groups, String(a.runtime.gid));
  assert.equal(report.noNewPrivs, '1');
  assert(report.capabilities.every(set => /^0+$/.test(set)));
  assert.equal(report.custody, 'EACCES');
  assert.equal(report.admission, 'EACCES', 'InaccessiblePaths must hide /var/lib/apollo');
  assert.equal(report.otherRoot, 'EACCES');
  assert.equal(report.cgroupMove, 'EROFS');
  assert.equal(report.environmentWrite, 'EROFS');
  assert.equal(report.storageWrite, 'allowed');
  assert.equal(report.tmpWrite, 'allowed');
  const running = client.verifyRunningUnit(a.descriptor, 'http');
  const environ = readFileSync(`/proc/${running.pid}/environ`, 'utf8').split('\0').filter(Boolean);
  const expectedEnv = roleEnvironment('runtime', a.descriptor, planA.host).map(([k, v]) => `${k}=${v}`);
  assert(!Object.hasOwn(report.environment, 'APOLLO_MANAGER_CANARY'), 'manager DefaultEnvironment reached the application');
  assert.deepEqual(environ.sort(), expectedEnv.sort());
  const targets = readdirSync(`/proc/${running.pid}/fd`).map(fd => { try { return readlinkSync(`/proc/${running.pid}/fd/${fd}`); } catch { return ''; } });
  assert(!targets.includes(decoyFile), 'The unit inherited the decoy descriptor');
  stopAll(a);
  rmSync(managerDropIn);
  success(systemctl('daemon-reload'));

  // ---- sudoers: exact commands only ---------------------------------------------------
  const rejects = [['/usr/bin/systemd-run', '/bin/true'], ['/usr/bin/systemctl', 'restart', a.descriptor.units.http],
    ['/usr/bin/systemctl', 'kill', a.descriptor.units.http], ['/usr/bin/systemctl', 'status', a.descriptor.units.http],
    ['/usr/bin/systemctl', 'edit', a.descriptor.units.http], ['/usr/bin/systemctl', 'set-property', a.descriptor.units.http, 'CPUWeight=1'],
    ['/usr/bin/systemctl', 'start', `apollo-${a.descriptor.operator_id}-*.service`],
    ['/usr/bin/systemctl', 'start', b.descriptor.units.http], ['/usr/bin/systemctl', 'stop', b.descriptor.units.worker],
    ['/usr/bin/systemctl', 'start', a.descriptor.units.http, '--no-block']];
  for (const args of rejects) {
    const result = sudoAs(a, ...args);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(result.stderr.trim(), 'sudo: a password is required', args.join(' '));
  }
  assert.equal(state(b.descriptor, 'http').ActiveState, 'inactive');
  // Positive control with the same call shape on an own unit, and the same denial from the other side.
  success(startAs(a, 'http'));
  assert.equal(state(a.descriptor, 'http').ActiveState, 'active');
  assert.equal(sudoAs(b, '/usr/bin/systemctl', 'stop', a.descriptor.units.http).status, 1);
  assert.equal(state(a.descriptor, 'http').ActiveState, 'active');
  success(sudoAs(a, '/usr/bin/systemctl', 'stop', a.descriptor.units.http));
  assert.equal(run(a.runtime, ['/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'start', a.descriptor.units.http]).status, 1);
  const sudoersOriginal = readFileSync(sudoersFile, 'utf8');
  try {
    for (const extra of [`${a.control.user} ALL=(root) NOPASSWD: /usr/bin/systemctl start apollo-${a.descriptor.operator_id}-*`,
      `${a.control.user} ALL=(root) NOPASSWD: /usr/bin/systemctl status ${a.descriptor.units.http}`, `Defaults:${a.control.user} !use_pty`]) {
      writeFileSync(sudoersFile, `${sudoersOriginal}${extra}\n`);
      const r = verifyAll(a);
      assert.equal(r.status, 7, extra);
      assert.equal(r.stderr.trim(), 'unit_sudoers', extra);
      writeFileSync(sudoersFile, sudoersOriginal);
    }
  } finally { writeFileSync(sudoersFile, sudoersOriginal); chmodSync(sudoersFile, 0o440); }
  success(verifyAll(a));

  // ---- Authority over units, sudoers, host profile and results ---------------------------
  const targets2 = [join(unitDir, 'apollo-planted.service'), join(unitDir, `${a.descriptor.units.http}.d`), join(unitDir, a.descriptor.units.http),
    `/etc/sudoers.d/apollo-planted`, `/etc/apollo/${a.descriptor.operator_id}/host.json`, `/etc/apollo/${a.descriptor.operator_id}/x`,
    `/var/lib/apollo-results/${a.descriptor.operator_id}/planted`, `/var/lib/apollo-results/${a.descriptor.operator_id}/${a.descriptor.units.about_pre.slice(0, -8)}.json`];
  for (const principal of [a.control, a.runtime]) {
    for (const target of targets2) {
      for (const script of [`: > "$1"`, `mkdir "$1"`, `ln -s /etc/passwd "$1"`]) {
        const r = run(principal, ['/bin/sh', '-c', script, 'fixture', target]);
        assert.notEqual(r.status, 0, `${principal.user} ${script} ${target}`);
        assert.match(r.stderr, /Permission denied|Not a directory|File exists|Operation not permitted/i, `${principal.user} ${script} ${target}: ${r.stderr}`);
      }
      if (existsSync(target)) {
        // Removal must be refused, and the object must still be there.
        const r = run(principal, ['/bin/rm', '-rf', target]);
        assert.notEqual(r.status, 0, `${principal.user} removed ${target}`);
        assert(existsSync(target));
      }
    }
  }
  success(verifyAll(a));

  // ---- Property drift fails closed -------------------------------------------------------
  const drift = [['NoNewPrivileges=yes\n', ''], ['KillMode=control-group', 'KillMode=process'], ['SendSIGKILL=yes', 'SendSIGKILL=no'],
    ['Delegate=no', 'Delegate=yes'], ['Restart=no', 'Restart=on-failure'], ['TimeoutStopSec=30s', 'TimeoutStopSec=300s'],
    ['CapabilityBoundingSet=\n', 'CapabilityBoundingSet=CAP_KILL\n'], ['SupplementaryGroups=\n', `SupplementaryGroups=${b.runtime.group}\n`],
    ['UMask=0007', 'UMask=0022'], ['PrivateDevices=yes', 'PrivateDevices=no'], ['ProtectProc=invisible', 'ProtectProc=default'],
    ['\nExecStart=', '\nExecStartPre=/usr/bin/true\nExecStart='], ['\nExecStart=', '\nEnvironmentFile=/dev/null\nExecStart='],
    ['\nExecStart=', '\nExecStart=+']];
  for (const [from, to] of drift) {
    const property = () => run(a.control, [node, '--input-type=module', '-e', `
      import * as c from ${JSON.stringify(join(a.checkout, 'scripts/platform/systemd-client.mjs'))};
      import { readFileSync } from 'node:fs';
      const d = JSON.parse(readFileSync(${JSON.stringify(a.descriptorPath)}, 'utf8'));
      try { c.verifyUnitProperties(d, c.readHostProfile(d)); } catch (error) { console.error(error.code ?? error.message); process.exit(7); }`]);
    success(property());
    mutateUnit(a.descriptor, 'http', text => text.replace(from, to), () => {
      const r = property();
      assert.equal(r.status, 7, `${from.trim()} -> ${to.trim()}`);
      assert.equal(r.stderr.trim(), 'unit_properties');
    });
  }
  // Drop-in directory, edit without reload and file modes.
  const dropin = `${unitFile(a.descriptor, 'worker')}.d`;
  mkdirSync(dropin);
  writeFileSync(join(dropin, '10.conf'), '[Service]\nNice=5\n');
  systemctl('daemon-reload');
  try { const r = verifyAll(a); assert.equal(r.status, 7); assert.equal(r.stderr.trim(), 'unit_properties'); }
  finally { rmSync(dropin, { recursive: true }); systemctl('daemon-reload'); }
  const consoleCall = 'return client.runConsole(d, "about_pre", value => value);';
  const aboutFile = profilePaths(a.descriptor).result('about_pre');
  const sharedDropIns = join(unitDir, 'service.d');
  const hadSharedDropIns = existsSync(sharedDropIns);
  const sharedDrift = join(sharedDropIns, `90-apollo-${tag}.conf`);
  mkdirSync(sharedDropIns, { recursive: true });
  writeFileSync(sharedDrift, '[Service]\nUMask=0022\n', { flag: 'wx' });
  try {
    success(systemctl('daemon-reload'));
    // A type-wide drop-in is visible in PID 1's properties, including for
    // inactive units, but is outside the per-installation filename checks.
    for (const [key, body, output] of [
      ['http', "client.startUnit(d, 'http', ops);", join(a.storage, 'probe.json')],
      ['about_pre', 'client.runConsole(d, "about_pre", value => value, ops);', aboutFile],
    ]) {
      const before = readFileSync(output);
      ctlRejects(a, `
        const ops = { ...client.hostOperations, run(file, args, options) {
          if (file === '/usr/bin/sudo') throw new Error('sudo reached before verifying loaded unit');
          return client.hostOperations.run(file, args, options);
        } };
        ${body}
      `, 'unit_properties', `pre-start drift: ${key}`);
      assert.deepEqual(readFileSync(output), before, `drifted ${key} executed`);
    }
  } finally {
    rmSync(sharedDrift);
    if (!hadSharedDropIns) rmdirSync(sharedDropIns);
    success(systemctl('daemon-reload'));
  }
  const httpFile = unitFile(a.descriptor, 'http');
  const originalHttp = readFileSync(httpFile, 'utf8');
  writeFileSync(httpFile, originalHttp.replace('UMask=0007', 'UMask=0022'));
  try { const r = verifyAll(a); assert.equal(r.status, 7); }
  finally { writeFileSync(httpFile, originalHttp); }
  chmodSync(httpFile, 0o666);
  try { const r = verifyAll(a); assert.equal(r.status, 7); assert.equal(r.stderr.trim(), 'unit_authority'); }
  finally { chmodSync(httpFile, 0o644); }
  success(verifyAll(a));

  // ---- Admission marker ------------------------------------------------------------------
  ctlOk(a, 'return underLock(lock => admission.closeAdmission(d, lock));');
  const closedStart = startAs(a, 'http');
  assert.notEqual(closedStart.status, 0, 'systemd admission allowed a direct start with the marker closed');
  assert.match(closedStart.stderr, /Assertion failed/i);
  assert.equal(state(a.descriptor, 'http').ActiveState, 'inactive');
  // Keep the D-Bus drift check separate from the direct systemd admission test.
  mutateUnit(a.descriptor, 'http', text => text.replace(/AssertPathExists=.*\n/, ''), () => {
    ctlRejects(a, 'client.verifyAssertions(d);', 'unit_properties', 'missing assertion drift');
  });
  ctlRejects(a, "client.startUnit(d, 'http');", 'admission_closed', 'startUnit with a closed marker');
  assert.equal(run(a.runtime, ['/usr/bin/touch', join('/var/lib/apollo', a.descriptor.operator_id, 'admission-closed')]).status, 1);
  assert.equal(run(a.runtime, ['/bin/rm', '-f', join('/var/lib/apollo', a.descriptor.operator_id, 'admission-closed')]).status, 1);
  assert(existsSync(join('/var/lib/apollo', a.descriptor.operator_id, 'admission-closed')));
  ctlRejects(a, 'return admission.reconcileAdmission(d, { journalPending: true });', 'admission_closed', 'pending journal');
  assert(existsSync(join('/var/lib/apollo', a.descriptor.operator_id, 'admission-closed')));
  assert.equal(ctlOk(a, 'return underLock(lock => admission.reconcileAdmission(d, { lock, journalPending: false }));'), 'closed');
  assert.equal(ctlOk(a, 'return admission.reconcileAdmission(d, { journalPending: false });'), 'reconciled');
  assert(!existsSync(join('/var/lib/apollo', a.descriptor.operator_id, 'admission-closed')));
  const markerFile = profilePaths(a.descriptor).marker;
  ctlRejects(a, 'return admission.reconcileAdmission(d, { journalPending: true });', 'admission_closed', 'pending journal without its marker');
  assert.equal(statSync(markerFile).mode & 0o777, 0o600);
  assert.equal(statSync(markerFile).uid, a.control.uid);
  assert.notEqual(startAs(a, 'http').status, 0, 'restored marker must block systemd');
  ctlOk(a, 'return underLock(lock => admission.openAdmission(d, lock));');
  ctlOk(a, "client.startUnit(d, 'http');");
  stopAll(a);

  // ---- One custody lock for exclusion and reconciliation ----------------------------------------
  const markerPath = profilePaths(a.descriptor).marker;
  const gate = join(a.custody_root, 'gate');
  const insideFirst = join(a.custody_root, 'inside-first');
  const secondRan = join(a.custody_root, 'second-ran');
  const secondWitness = join(a.custody_root, 'second-witness.json');
  const holdUntil = file => `while (!fs.existsSync(${JSON.stringify(file)})) await new Promise(resolve => setTimeout(resolve, 50));`;
  const fsImport = "const fs = await import('node:fs');";
  const first = ctlAsync(a, `${fsImport} return await client.runUnderExclusion(d, async () => {
      fs.writeFileSync(${JSON.stringify(insideFirst)}, '1'); ${holdUntil(gate)} return 'first'; });`);
  await waitFor('first exclusion inside its callback', () => existsSync(insideFirst));
  assert(existsSync(markerPath), 'Admission is closed while the first operation runs');
  // A second controller without a wait budget fails closed and leaves the marker alone.
  const refusedSecond = await ctlAsync(a, `${fsImport} return await client.runUnderExclusion(d, async () => {
      fs.writeFileSync(${JSON.stringify(secondRan)}, '1'); return 'second'; });`);
  assert.equal(refusedSecond.status, 7, refusedSecond.stderr);
  assert.equal(refusedSecond.stderr.trim(), 'custody_locked');
  assert(!existsSync(secondRan), 'The second operation must not run while the first holds the lock');
  assert(existsSync(markerPath));
  // A waiting controller enters only after the first has finished and reopened admission.
  const waiting = ctlAsync(a, `${fsImport} return await client.runUnderExclusion(d, async () => {
      fs.writeFileSync(${JSON.stringify(secondWitness)}, JSON.stringify({ closed: fs.existsSync(${JSON.stringify(markerPath)}) }));
      return 'second'; }, { lockWaitMs: 30000 });`);
  await delay(1500);
  assert(!existsSync(secondWitness), 'The waiting operation entered while the first still held the lock');
  assert(existsSync(markerPath), 'Admission must stay closed while the first operation is inside');
  writeFileSync(gate, '1');
  assert.equal((await first).status, 0);
  const waited = await waiting;
  assert.equal(waited.status, 0, waited.stderr);
  assert.deepEqual(JSON.parse(readFileSync(secondWitness, 'utf8')), { closed: true },
    'Admission must be closed again inside the second operation');
  assert(!existsSync(markerPath), 'The last operation reopens admission');
  // Reconciliation never removes a marker that another process holds the custody lock for.
  const hold = join(a.custody_root, 'hold-release');
  const holding = join(a.custody_root, 'holding');
  const lockHolder = ctlAsync(a, `${fsImport} return await underLock(async lock => {
      admission.closeAdmission(d, lock); fs.writeFileSync(${JSON.stringify(holding)}, '1'); ${holdUntil(hold)} return 'held'; });`);
  await waitFor('lock holder', () => existsSync(holding));
  assert.equal(ctlOk(a, 'return admission.reconcileAdmission(d, { journalPending: false });'), 'closed');
  assert(existsSync(markerPath), 'Reconciliation removed a marker owned by a locked operation');
  writeFileSync(hold, '1');
  assert.equal((await lockHolder).status, 0);
  assert(existsSync(markerPath), 'The marker outlives the holder as a residual');
  // The journal is read under the lock, after it is acquired.
  assert.deepEqual(ctlOk(a, `const { spawnSync } = await import('node:child_process');
    let held; const outcome = admission.reconcileAdmission(d, { journalPending: () => {
      held = spawnSync('/usr/bin/flock', ['-n', d.custody_root, '/bin/true']).status !== 0; return false; } });
    return { outcome, held };`), { outcome: 'reconciled', held: true });
  assert(!existsSync(markerPath));
  // Reconciliation without the lock: only flock's own conflict means "held elsewhere", and
  // an absent marker under a lock held elsewhere or a pending journal is never `open`.
  const hold2 = join(a.custody_root, 'hold-release-2');
  const holding2 = join(a.custody_root, 'holding-2');
  const holderWithoutMarker = ctlAsync(a, `${fsImport} return await underLock(async () => {
      fs.writeFileSync(${JSON.stringify(holding2)}, '1'); ${holdUntil(hold2)} return 'held'; });`);
  await waitFor('lock holder without marker', () => existsSync(holding2));
  for (const pending of ['false', '() => false', 'true', '() => true']) {
    ctlRejects(a, `return admission.reconcileAdmission(d, { journalPending: ${pending} });`, 'admission_closed',
      `lock held elsewhere, marker absent, journalPending ${pending}`);
  }
  assert(!existsSync(markerPath), 'Reconciliation without the lock must not create the marker');
  writeFileSync(hold2, '1');
  assert.equal((await holderWithoutMarker).status, 0);
  // A pending journal never yields open, and an unreadable custody directory never reads as held.
  ctlRejects(a, 'return admission.reconcileAdmission(d, { journalPending: true });', 'admission_closed', 'pending journal, lock free');
  assert(existsSync(markerPath), 'A pending journal restores the marker');
  ctlOk(a, 'return underLock(lock => admission.openAdmission(d, lock));');
  ctlRejects(a, 'return admission.reconcileAdmission({ ...d, custody_root: d.custody_root + "/absent" }, { journalPending: false });',
    'custody_unavailable', 'a custody directory that cannot be locked');

  // Marker ownership of runUnderExclusion: pending journal, residual marker and keepClosed.
  const ran = join(a.custody_root, 'ran');
  const exclusive = options => `${fsImport} return await client.runUnderExclusion(d, async () => {
      fs.writeFileSync(${JSON.stringify(ran)}, '1'); return 'ran'; }, ${options});`;
  const ranOnce = () => { const happened = existsSync(ran); rmSync(ran, { force: true }); return happened; };
  ctlRejects(a, exclusive('{ journalPending: true }'), 'admission_closed', 'pending journal, marker absent');
  assert(!ranOnce(), 'The operation ran with a pending journal');
  assert(existsSync(markerPath), 'A pending journal leaves the marker closed');
  ctlRejects(a, exclusive('{ journalPending: () => true }'), 'admission_closed', 'pending journal, marker present');
  assert(!ranOnce() && existsSync(markerPath), 'A pending journal keeps the existing marker');
  assert.equal(ctlOk(a, exclusive('{}')), 'ran');
  assert(ranOnce() && existsSync(markerPath), 'A marker found at entry without a journal verdict is not removed');
  assert.equal(ctlOk(a, exclusive('{ journalPending: false }')), 'ran');
  assert(ranOnce() && !existsSync(markerPath), 'A marker declared residual is removed at the end');
  assert.equal(ctlOk(a, exclusive('{ journalPending: false }')), 'ran');
  assert(ranOnce() && !existsSync(markerPath), 'A marker closed by the call is removed at the end');
  assert.equal(ctlOk(a, exclusive('{ keepClosed: true }')), 'ran');
  assert(ranOnce() && existsSync(markerPath), 'keepClosed leaves admission closed');
  for (const verdict of ['{}', '{ journalPending: false }', '{ journalPending: () => false }']) {
    ctlRejects(a, exclusive(verdict), 'admission_closed', 'another operation after offline restore');
    assert(!ranOnce() && existsSync(markerPath), 'An offline restore must keep admission closed');
  }
  ctlRejects(a, 'return admission.reconcileAdmission(d, { journalPending: false });',
    'admission_closed', 'reconciliation keeps a completed offline restore closed');
  assert(existsSync(markerPath));
  ctlOk(a, 'return underLock(lock => admission.openAdmission(d, lock));');
  ctlOk(a, 'return underLock(lock => admission.closeAdmission(d, lock));');
  assert.equal(ctlOk(a, exclusive('{ keepClosed: true, journalPending: false }')), 'ran');
  assert(ranOnce() && existsSync(markerPath), 'keepClosed also keeps a residual marker');
  // An interrupted offline restore: the callback changes something and throws.
  ctlOk(a, 'return underLock(lock => admission.openAdmission(d, lock));');
  ctlRejects(a, `${fsImport} return await client.runUnderExclusion(d, async () => {
      fs.writeFileSync(${JSON.stringify(ran)}, '1'); throw new Error('interrupted'); },
      { keepClosed: true, journalPending: false });`, 'interrupted', 'an offline restore that throws');
  assert(ranOnce() && existsSync(markerPath), 'An interrupted offline restore keeps the marker');
  assert.equal(readFileSync(markerPath, 'utf8'), 'restore-offline\n', 'The marker records the reason before the restore runs');
  ctlRejects(a, 'return admission.reconcileAdmission(d, { journalPending: false });',
    'admission_closed', 'reconciliation keeps an interrupted offline restore closed');
  assert(existsSync(markerPath));
  ctlOk(a, 'return underLock(lock => admission.openAdmission(d, lock));');
  ctlRejects(a, exclusive('{ journalPending: "yes" }'), 'unit_invalid', 'journalPending must be a boolean or a function');
  ctlRejects(a, exclusive('{ keepClosed: 1 }'), 'unit_invalid', 'keepClosed must be a boolean');
  assert(!ranOnce());
  ctlOk(a, 'return underLock(lock => admission.openAdmission(d, lock));');

  // Without the handle, the marker functions refuse to act.
  ctlRejects(a, 'return admission.closeAdmission(d, undefined);', 'unit_invalid', 'closeAdmission without the lock');
  ctlRejects(a, 'return admission.openAdmission(d, {});', 'unit_invalid', 'openAdmission with a forged lock');
  for (const file of [gate, insideFirst, secondRan, secondWitness, hold, holding, hold2, holding2, ran]) rmSync(file, { force: true });
  symlinkSync('/nonexistent', join('/var/lib/apollo', a.descriptor.operator_id, 'admission-closed'));
  lchownSync(join("/var/lib/apollo", a.descriptor.operator_id, "admission-closed"), a.control.uid, a.control.gid);
  try { ctlRejects(a, "client.startUnit(d, 'http');", 'admission_invalid', 'symbolic link marker'); }
  finally { rmSync(join('/var/lib/apollo', a.descriptor.operator_id, 'admission-closed')); }

  admin('/usr/bin/gpasswd', '-a', a.runtime.user, b.runtime.group);
  try {
    for (const key of ['http', 'worker']) {
      ctlRejects(a, `client.startUnit(d, '${key}');`, 'principal_nss', `pre-start NSS drift: ${key}`);
      assert.equal(state(a.descriptor, key).ActiveState, 'inactive', `failed identity must stop ${key}`);
    }
  } finally { admin('/usr/bin/gpasswd', '-d', a.runtime.user, b.runtime.group); }
  mutateUnit(a.descriptor, 'http', text => text.replace('UMask=0007', 'UMask=0022'), () => {
    ctlRejects(a, "client.startUnit(d, 'http');", 'unit_properties', 'pre-start property drift');
    assert.equal(state(a.descriptor, 'http').ActiveState, 'inactive');
  });

  // ---- Console result channel -------------------------------------------------------------
  assert.equal(ctlOk(a, consoleCall).unit, 'about-pre');
  // A profile error raised by the parser is recognized by type and not rewritten to result_invalid.
  ctlRejects(a, `const profile = await import(${JSON.stringify(join(a.checkout, 'scripts/platform/systemd-profile.mjs'))});
    return client.runConsole(d, "about_pre", () => { throw profile.profileFailure('unit_invalid'); });`, 'unit_invalid',
    'runConsole must keep a profile error of its parser');
  assert.equal(statSync(aboutFile).uid, 0);
  const originalResult = readFileSync(aboutFile, 'utf8');
  ctlRejects(a, `
    const ops = { ...client.hostOperations, run(file, args, options) {
      const toggle = change => { const lock = custody.acquireCustodyLock(d); try { change(lock); } finally { lock.release(); } };
      if (file === '/usr/bin/sudo') toggle(lock => admission.closeAdmission(d, lock));
      try { return client.hostOperations.run(file, args, options); }
      finally { if (file === '/usr/bin/sudo') toggle(lock => admission.openAdmission(d, lock)); }
    } };
    return client.runConsole(d, "about_pre", value => value, ops);
  `, 'result_invalid', 'a rejected systemd assertion must not return a previous result');
  assert.equal(readFileSync(aboutFile, 'utf8'), originalResult);
  ctlRejects(a, `
    const ops = { ...client.hostOperations, run(file, args, options) {
      const result = client.hostOperations.run(file, args, options);
      return file === '/usr/bin/sudo' ? { ...result, status: 1 } : result;
    } };
    return client.runConsole(d, "about_pre", value => value, ops);
  `, 'result_invalid', 'a failed start request must not return a result even with a fresh invocation');
  ctlRejects(a, `
    const ops = { ...client.hostOperations, run(file, args, options) {
      return file === '/usr/bin/sudo' ? { status: 0, stdout: readFileSync(${JSON.stringify(aboutFile)}, 'utf8') }
        : client.hostOperations.run(file, args, options);
    } };
    return client.runConsole(d, "about_pre", value => value, ops);
  `, 'result_invalid', 'a start without a fresh invocation must not return a previous result');
  const consoleStart = profilePaths(a.descriptor).consoleStart;
  const aboutUnit = a.descriptor.units.about_pre;
  const lockedStart = run(a.control, ['/usr/bin/flock', '-n', aboutFile, '/usr/bin/sudo', '-n', consoleStart, aboutUnit]);
  assert.equal(lockedStart.status, 1, 'a manual console request must use the result lock');
  assert.equal(lockedStart.stdout, '');
  const concurrent = ctlOk(a, `
    let first;
    let manual;
    const ops = { ...client.hostOperations, run(file, args, options) {
      const started = client.hostOperations.run(file, args, options);
      if (file !== '/usr/bin/sudo') return started;
      const raw = client.hostOperations.run(file, ['-n', '/usr/bin/systemctl', 'start', ${JSON.stringify(aboutUnit)}]);
      if (raw.status !== 1 || !raw.stderr.includes('a password is required')) throw new Error('raw manual start is authorized');
      const next = client.hostOperations.run(file, args, options);
      if (started.status !== 0 || next.status !== 0) throw new Error('console start failed');
      first = JSON.parse(started.stdout.slice(33)).pid;
      manual = JSON.parse(next.stdout.slice(33)).pid;
      return started;
    } };
    const answer = client.runConsole(d, "about_pre", value => value, ops);
    return { first, manual, answer: answer.pid };
  `);
  assert.notEqual(concurrent.manual, concurrent.first);
  assert.equal(concurrent.answer, concurrent.first, 'manual invocation replaced the requested console result');
  // A valid document without a successful state is discarded.
  mutateUnit(a.descriptor, 'about_pre', text => text.replace('units-worker.mjs console about-pre', 'units-worker.mjs console-fail about-pre'), () => {
    const failed = startAs(a, 'about_pre');
    assert.notEqual(failed.status, 0, 'failed console result');
    assert.equal(failed.stdout, '', 'a failed console must not return its payload');
    assert(readFileSync(aboutFile, 'utf8').includes('"ok":true'), 'The failed run still wrote a valid document');
  });
  assert.equal(ctlOk(a, consoleCall).ok, true);
  // systemd follows a root-planted link (calibration); nobody else can plant one.
  const decoyOut = join(a.custody_root, 'decoy-out.txt');
  a.file(decoyOut, 'UNTOUCHED', a.control.uid, a.control.gid, 0o600);
  assert.notEqual(run(a.control, ['/bin/ln', '-sf', decoyOut, aboutFile]).status, 0);
  assert.notEqual(run(a.runtime, ['/bin/ln', '-sf', decoyOut, aboutFile]).status, 0);
  assert.equal(readFileSync(decoyOut, 'utf8'), 'UNTOUCHED');
  renameSync(aboutFile, `${aboutFile}.held`);
  symlinkSync(decoyOut, aboutFile);
  success(systemctl('start', aboutUnit));
  assert(readFileSync(decoyOut, 'utf8').includes('"ok":true'), 'Calibration: systemd follows a planted link');
  rmSync(aboutFile); renameSync(`${aboutFile}.held`, aboutFile);
  chmodSync(dirname(aboutFile), 0o770);
  try { const r = verifyAll(a); assert.equal(r.status, 7); assert.equal(r.stderr.trim(), 'result_invalid'); }
  finally { chmodSync(dirname(aboutFile), 0o750); }
  success(verifyAll(a));

  // ---- Unknown user never starts the executable --------------------------------------------
  const evalFile = join('/var/lib/apollo-results', b.descriptor.operator_id, `${b.descriptor.units.observe_evaluate.slice(0, -8)}.json`);
  mutateUnit(b.descriptor, 'observe_evaluate', text => text.replace(/^User=.*$/m, 'User=nosuchaccount'), () => {
    const r = startAs(b, 'observe_evaluate');
    assert.notEqual(r.status, 0);
    assert.equal(systemctl('show', '--property=ExecMainStatus', '--value', b.descriptor.units.observe_evaluate).stdout.trim(), '217');
    assert.equal(statSync(evalFile).size, 0, 'ExecStart must not have run');
  });
  success(startAs(b, 'observe_evaluate'));
  assert(statSync(evalFile).size > 0);

  // ---- No start-limit with Restart=no and StartLimitIntervalSec=0 --------------------------
  // The journal records "repeated too quickly" when systemd refuses a start. The contract unit
  // never gets that line however often it is started; a variant with a limit does.
  const failing = text => text.replace('units-worker.mjs stray', 'units-worker.mjs fail');
  const limited = () =>
    sh('/usr/bin/journalctl', ['-u', b.descriptor.units.worker, '--no-pager', '--since', '-5min']).stdout.includes('repeated too quickly');
  const repeat = async () => {
    for (let index = 0; index < 8; index += 1) {
      startAs(b, 'worker');
      await waitFor('exit', () => state(b.descriptor, 'worker').ActiveState !== 'active' && state(b.descriptor, 'worker').ActiveState !== 'activating');
    }
  };
  await mutateUnitAsync(b.descriptor, 'worker', failing, async () => {
    await repeat();
    assert(!limited(), 'The contract unit must not hit a start limit');
  });
  systemctl('reset-failed', b.descriptor.units.worker);
  await mutateUnitAsync(b.descriptor, 'worker', text => failing(text).replace('StartLimitIntervalSec=0', 'StartLimitIntervalSec=60\nStartLimitBurst=3'), async () => {
    await repeat();
    assert(limited(), 'Calibration: a start limit must show in the journal');
  });
  systemctl('reset-failed', b.descriptor.units.worker);
  // RuntimeMaxSec is ignored by systemd for oneshot units. TimeoutStartSec is the effective bound.
  mutateUnit(b.descriptor, 'about_rollback', text => text.replace('units-worker.mjs console about-rollback', 'units-worker.mjs hang').replace('TimeoutStartSec=120s', 'TimeoutStartSec=3s'), () => {
    const began = Date.now();
    assert.notEqual(startAs(b, 'about_rollback').status, 0);
    assert(Date.now() - began < 20_000);
    assert.equal(systemctl('show', '--property=Result', '--value', b.descriptor.units.about_rollback).stdout.trim(), 'timeout');
  });
  systemctl('reset-failed', b.descriptor.units.about_rollback);

  // ---- Legacy writers are detected outside the units --------------------------------------
  const legacy = `${tag}old`;
  admin('/usr/sbin/useradd', '--system', '--no-create-home', '--shell', '/usr/sbin/nologin', '--uid', String(base + 14), '--user-group', legacy);
  accountsCreated.push({ legacy });
  const holder = spawn('/usr/sbin/runuser', ['-u', legacy, '--', '/usr/bin/setsid', '/bin/sh', '-c', 'sleep 600'], { stdio: 'ignore' });
  const legacyUid = Number(admin('/usr/bin/id', '-u', legacy));
  try {
    await waitFor('legacy process', () => run(a.control, ['/usr/bin/pgrep', '-u', String(legacyUid), 'sleep']).status === 0);
    ctlRejects(a, `client.assertNoLegacyWriters(d, [${legacyUid}]); return 'accepted';`, 'adoption_writers_active', 'legacy writer present');
    sh('/usr/bin/pkill', ['-KILL', '-u', String(legacyUid)]);
    await waitFor('legacy exit', () => run(a.control, ['/usr/bin/pgrep', '-u', String(legacyUid)]).status === 1);
    assert.equal(ctlOk(a, `client.assertNoLegacyWriters(d, [${legacyUid}]); return 'accepted';`), 'accepted');
  } finally { holder.kill(); }

  // ---- hidepid makes the process scan untrustworthy -----------------------------------------
  const proc = remount => spawnSync('/usr/bin/unshare',
    ['--pid', '--fork', '--mount', '--mount-proc', '/bin/sh', '-ec',
      `${remount ? 'mount -o remount,hidepid=2 /proc;' : ''} exec runuser -u ${a.control.user} -- ${node} --input-type=module -e "
        import * as c from '${join(a.checkout, 'scripts/platform/systemd-client.mjs')}';
        try { c.assertProcVisibility(); console.log('visible'); } catch (error) { console.error(error.code); process.exit(7); }"`], { encoding: 'utf8' });
  assert.equal(proc(false).stdout.trim(), 'visible');
  const hidden = proc(true);
  assert.equal(hidden.status, 7, hidden.stderr);
  assert.equal(hidden.stderr.trim(), 'backup_stop_uncertain');

  // ---- Descendant that ignores SIGTERM: certification waits for the cgroup ---------------------
  for (const name of ['stray.log', 'stray.pid', 'ready']) rmSync(join(a.storage, name), { force: true });
  ctlOk(a, "client.startUnit(d, 'worker');");
  await waitFor('stray writing', () => existsSync(join(a.storage, 'ready')) && existsSync(join(a.storage, 'stray.log')));
  const strayPid = Number(readFileSync(join(a.storage, 'stray.pid'), 'utf8'));
  const lines = () => readFileSync(join(a.storage, 'stray.log'), 'utf8').split('\n').length;
  assert(slicePopulated(a));
  systemctl('stop', '--no-block', a.descriptor.units.worker);
  await waitFor('deactivating with a live descendant', () => state(a.descriptor, 'worker').ActiveState === 'deactivating');
  const before = lines();
  await delay(400);
  assert(lines() > before, 'Barrier: the descendant must keep writing while the unit is deactivating');
  assert(slicePopulated(a));
  const witness = join(a.custody_root, 'witness.json');
  // A budget shorter than the stop cuts the client off while the unit is still deactivating. The
  // return of the client is no certificate, so the guarded operation must not run.
  const early = join(a.custody_root, 'early.json');
  const cutOff = await ctlAsync(a, `
      return await client.runUnderExclusion(d, async () => {
        (await import('node:fs')).writeFileSync(${JSON.stringify(early)}, 'ran');
        return 'ran';
      }, { unitMs: 3000, totalMs: 9000 });`);
  assert.equal(cutOff.status, 7, cutOff.stderr);
  assert.equal(cutOff.stderr.trim(), 'backup_stop_uncertain');
  assert(!existsSync(early), 'The guarded operation ran without a certificate');
  assert(slicePopulated(a), 'The window must still be open after the short budget');
  assert(existsSync(join('/var/lib/apollo', a.descriptor.operator_id, 'admission-closed')), 'A failed exclusion keeps admission closed');
  // The marker left by the failed call is residual because the caller states that no journal is pending.
  const exclusion = ctlAsync(a, `
      return await client.runUnderExclusion(d, async () => {
        const fs = await import('node:fs');
        const alive = (() => { try { process.kill(${strayPid}, 0); return true; } catch { return false; } })();
        fs.writeFileSync(${JSON.stringify(witness)}, JSON.stringify({ alive }));
        return 'ran';
      }, { journalPending: false });`);
  for (let sample = 0; sample < 12; sample += 1) {
    if (slicePopulated(a)) assert(!existsSync(witness), 'The guarded operation ran while the cgroup was populated');
    await delay(500);
  }
  const outcome = await exclusion;
  assert.equal(outcome.status, 0, outcome.stderr);
  const seen = JSON.parse(readFileSync(witness, 'utf8'));
  assert.equal(seen.alive, false, 'The descendant must be dead when the operation runs');
  assert(!slicePopulated(a));
  const frozen = lines(); await delay(300);
  assert.equal(lines(), frozen);
  assert.equal(state(a.descriptor, 'worker').ActiveState, 'failed', 'systemd 255 reports failed (timeout) after the final SIGKILL');
  assert.equal(systemctl('show', '--property=Result', '--value', a.descriptor.units.worker).stdout.trim(), 'timeout');
  assert(!existsSync(join('/var/lib/apollo', a.descriptor.operator_id, 'admission-closed')), 'Success reopens admission');
  assert.equal(readdirSync(`/proc`).filter(name => name === String(strayPid)).length, 0);
  systemctl('reset-failed', a.descriptor.units.worker);

  // ---- SendSIGKILL=no: failed with a populated cgroup is not a certificate ----------------------
  for (const name of ['stray.log', 'stray.pid', 'ready']) rmSync(join(b.storage, name), { force: true });
  await mutateUnitAsync(b.descriptor, 'worker', text => text.replace('SendSIGKILL=yes', 'SendSIGKILL=no'), async () => {
    success(startAs(b, 'worker'));
    await waitFor('stray writing', () => existsSync(join(b.storage, 'ready')) && existsSync(join(b.storage, 'stray.log')));
    const pid = Number(readFileSync(join(b.storage, 'stray.pid'), 'utf8'));
    systemctl('stop', '--no-block', b.descriptor.units.worker);
    await waitFor('failed with a populated cgroup', () => state(b.descriptor, 'worker').ActiveState === 'failed', 45_000);
    assert(slicePopulated(b));
    ctlRejects(b, 'return await client.certifyStop(d, { unitMs: 4000, totalMs: 12000 });', 'backup_stop_uncertain', 'failed with a populated cgroup');
    process.kill(pid, 'SIGKILL');
    await waitFor('cgroup empty', () => !slicePopulated(b));
    assert.deepEqual(ctlOk(b, 'return await client.certifyStop(d, { unitMs: 4000, totalMs: 12000 });'), { certified: true });
  });
  systemctl('reset-failed', b.descriptor.units.worker);
  console.log('Apollo systemd units, sudoers, admission and stop certification verified');
}

try {
  await exerciseUnits();
} finally {
  rmSync(managerDropIn, { force: true });
  if (!managerDirectoryExisted && existsSync(managerDirectory) && readdirSync(managerDirectory).length === 0) rmdirSync(managerDirectory);
  for (const p of plans.reverse()) deprovision(p);
  for (const entry of accountsCreated) if (entry.legacy) { sh('/usr/bin/pkill', ['-KILL', '-u', entry.legacy]); sh('/usr/sbin/userdel', [entry.legacy]); }
  if (cronAsideUsed) renameSync(cronAside, '/etc/cron.deny'); else rmSync('/etc/cron.deny', { force: true });
  for (const [path, text] of cronBefore) {
    if (text === null) rmSync(path, { force: true }); else writeFileSync(path, text);
  }
  systemctl('daemon-reload');
  rmSync(trusted, { recursive: true, force: true });
  for (const path of ['/var/lib/apollo-results', '/var/lib/apollo', '/etc/apollo/.identities', '/etc/apollo']) {
    try { if (readdirSync(path).length === 0) rmSync(path, { recursive: true }); } catch { /* shared or absent */ }
  }
  fx.dispose();
}
