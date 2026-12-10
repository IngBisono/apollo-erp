import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync, chownSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { root } from '../../scripts/core/runtime.mjs';
import { CUSTODY_BINARY } from '../../scripts/platform/adoption/adopt.mjs';
import { profilePaths } from '../../scripts/platform/systemd-profile.mjs';

function fixCheckoutPermissions(directory, uid, gid) {
  const visit = (path, gitTree) => {
    const info = lstatSync(path);
    chownSync(path, uid, gid);
    if (info.isSymbolicLink()) return;
    if (info.isDirectory()) {
      chmodSync(path, 0o755);
      for (const entry of readdirSync(path)) {
        visit(join(path, entry), gitTree || entry === '.git');
      }
      return;
    }
    const mode = info.mode & 0o7777;
    if (gitTree && (mode === 0o444 || path.includes('/.git/objects/'))) {
      chmodSync(path, 0o444);
    } else if (mode & 0o111) {
      chmodSync(path, 0o755);
    } else {
      chmodSync(path, 0o644);
    }
  };
  visit(directory, false);
}

function replaceSymlinksWithRegularCopies(directory, uid, gid) {
  const visit = path => {
    const info = lstatSync(path);
    if (info.isSymbolicLink()) {
      const target = readlinkSync(path);
      const resolved = target.startsWith('/') ? target : join(dirname(path), target);
      const mode = statSync(resolved).mode & 0o777;
      const bytes = readFileSync(resolved);
      rmSync(path);
      writeFileSync(path, bytes, { mode: (mode & 0o111) ? 0o755 : 0o644 });
      chownSync(path, uid, gid);
      return;
    }
    if (info.isDirectory()) {
      for (const entry of readdirSync(path)) visit(join(path, entry));
    }
  };
  visit(directory);
}

export async function verifyAdoptionCli({ inst, fx, ctl, ctlOk, binary: sourceBinary, controlFile, sql, role }) {
  const d = inst.descriptor;
  const { hostDirectory, marker } = profilePaths(d);
  const evidenceFile = join(hostDirectory, 'adoption-window.json');
  const unit = `legacy-${d.operator_id}.service`;
  const unitFile = join('/etc/systemd/system', unit);
  const launcherFile = join(hostDirectory, 'old-launcher');
  const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  const systemctl = (...args) => fx.admin('/usr/bin/systemctl', ...args);

  // Trace & inject wrapper installed at the real root-owned custody binary path.
  const custodyDir = dirname(CUSTODY_BINARY);
  const custodyDirExisted = existsSync(custodyDir);
  let savedBinary = null;
  if (existsSync(CUSTODY_BINARY)) {
    savedBinary = join(hostDirectory, 'saved-custody-binary');
    copyFileSync(CUSTODY_BINARY, savedBinary);
  }
  const realAdapter = join(hostDirectory, 'fixture-adapter-real');
  copyFileSync(sourceBinary, realAdapter);
  chownSync(realAdapter, 0, 0);
  chmodSync(realAdapter, 0o755);

  const traceDir = mkdtempSync('/var/tmp/apollo-adopt-cli-trace-');
  chownSync(traceDir, inst.control.uid, inst.control.gid);
  chmodSync(traceDir, 0o700);
  const traceFile = join(traceDir, 'commands');
  writeFileSync(traceFile, '', { mode: 0o600 });
  chownSync(traceFile, inst.control.uid, inst.control.gid);
  const injectFile = join(hostDirectory, 'inject-spec');

  const installWrapper = () => {
    mkdirSync(custodyDir, { recursive: true, mode: 0o755 });
    chownSync(custodyDir, 0, 0);
    chmodSync(custodyDir, 0o755);
    writeFileSync(CUSTODY_BINARY, [
      '#!/bin/bash',
      `if [ -r ${JSON.stringify(injectFile)} ]; then APOLLO_CUSTODY_INJECT=$(/bin/cat ${JSON.stringify(injectFile)}); export APOLLO_CUSTODY_INJECT; fi`,
      'export ASAN_OPTIONS=detect_leaks=1 UBSAN_OPTIONS=halt_on_error=1',
      `exec ${JSON.stringify(realAdapter)} "$@" < <(/usr/bin/tee -a ${JSON.stringify(traceFile)})`,
      '',
    ].join('\n'), { mode: 0o755 });
    chownSync(CUSTODY_BINARY, 0, 0);
    chmodSync(CUSTODY_BINARY, 0o755);
  };
  installWrapper();

  const commands = () => [...readFileSync(traceFile, 'latin1').matchAll(/(?:^|[\n}])(write|flush|sync|rename|remove|lookup|stat|dir|mkdir)\t([^\n]*)/g)]
    .map(([, command, rest]) => [command, ...rest.split('\t')]);
  const forget = () => writeFileSync(traceFile, '');

  // Prepare the fixture checkout with Core + Git + clean permissions so verifyInstallationUnits passes.
  const coreDirectory = join(inst.checkout, 'apps/core');
  rmSync(coreDirectory, { recursive: true, force: true });
  cpSync(join(root, 'apps/core'), coreDirectory, { recursive: true });
  cpSync(join(root, 'patches/aureuserp'), join(inst.checkout, 'patches/aureuserp'), { recursive: true });
  replaceSymlinksWithRegularCopies(join(coreDirectory, 'vendor'), inst.control.uid, inst.control.gid);
  fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);

  const cliPath = join(inst.checkout, 'scripts/platform/adoption/cli.mjs');
  const launcherPath = join(inst.checkout, 'scripts/platform/runtime-launcher.mjs');
  const originalLauncher = readFileSync(launcherPath, 'utf8');
  const originalDescriptor = readFileSync(inst.descriptorPath);
  const originalEnvironment = readFileSync(inst.environment);

  const git = (...args) => fx.admin('/usr/sbin/runuser', '-u', inst.control.user, '--', '/usr/bin/git',
    '-C', inst.checkout, ...args);
  const runCli = (opId, legacyRoot) => spawnSync('/usr/sbin/runuser', [
    '-u', inst.control.user, '--', process.execPath, cliPath,
    'adopt', inst.descriptorPath, controlFile, opId, legacyRoot,
  ], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 120_000 });

  const storage = join(d.runtime_root, 'storage');
  const savedStorage = join(d.runtime_root, 'fixture-storage-aside');
  const legacyRoot = `${d.runtime_root}-fixture-legacy`;

  const mask = () => {
    symlinkSync('/dev/null', unitFile);
    systemctl('daemon-reload');
    assert.equal(readlinkSync(unitFile), '/dev/null');
  };

  try {
    mask();
    git('init', '-q');
    git('add', 'scripts', 'modules', 'patches');
    git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test', 'commit', '-qm', 'Fixture base release');
    const gatedRelease = git('rev-parse', 'HEAD');
    writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: gatedRelease }));

    // Prepare legacy tree and remove storage from new runtime_root.
    const populateLegacy = () => {
      rmSync(legacyRoot, { recursive: true, force: true });
      for (const rel of ['', 'storage', 'storage/app', 'storage/app/private', 'storage/app/public', 'storage/app/private/CheckPoints']) {
        const path = join(legacyRoot, rel);
        mkdirSync(path, { mode: 0o700 });
        chownSync(path, inst.control.uid, inst.control.gid);
      }
      const priv = join(legacyRoot, 'storage/app/private/neighbor.txt');
      const pub = join(legacyRoot, 'storage/app/public/logo.txt');
      const cp = join(legacyRoot, 'storage/app/private/CheckPoints/legacy-secret');
      writeFileSync(priv, 'legacy attachment', { mode: 0o600 });
      chownSync(priv, inst.control.uid, inst.control.gid);
      writeFileSync(pub, 'public asset', { mode: 0o600 });
      chownSync(pub, inst.control.uid, inst.control.gid);
      writeFileSync(cp, 'secret checkpoint', { mode: 0o600 });
      chownSync(cp, inst.control.uid, inst.control.gid);
    };

    const resetTargetState = opId => {
      rmSync(storage, { recursive: true, force: true });
      ctlOk(inst, 'return underLock(lock => admission.openAdmission(d, lock));');
      for (const entry of readdirSync(d.custody_root)) {
        if (entry.startsWith('adoption-')) rmSync(join(d.custody_root, entry), { recursive: true, force: true });
      }
      writeFileSync(evidenceFile, JSON.stringify({
        schema_version: 1,
        installation_id: d.installation_id,
        operation_id: opId,
        boot_id: boot,
        previous_boot_id: randomUUID(),
        runtime_role: role,
        legacy_uids: [inst.control.uid],
        masked_units: [unit],
        absent_paths: [launcherFile],
      }));
    };

    renameSync(storage, savedStorage);
    populateLegacy();

    // 1. Before forcing the gate in the fixture copy, the CLI must refuse with runtime_invalid
    // even when layout, fences, SQL and legacy root are otherwise ready.
    const preGateId = randomUUID();
    resetTargetState(preGateId);
    const gated = runCli(preGateId, legacyRoot);
    assert.equal(gated.status, 1, gated.stderr);
    assert.equal(gated.stdout, '');
    assert.equal(gated.stderr.trim(), 'runtime_invalid');
    assert.equal(existsSync(storage), false);
    assert.equal(existsSync(marker), false);

    // 2. Enable the two-account gate ONLY in this fixture's private checkout and commit its release.
    const enabledLauncher = originalLauncher.replace('return false;', 'return true;');
    assert.notEqual(enabledLauncher, originalLauncher);
    writeFileSync(launcherPath, enabledLauncher);
    fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);

    git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test', 'commit', '-am', 'Fixture adoption release');
    const release = git('rev-parse', 'HEAD');
    writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: release }));

    // 3. G1 Negative fence control through the real CLI: launcher present rejects cleanly with no side effects.
    const op1 = randomUUID();
    resetTargetState(op1);
    writeFileSync(launcherFile, 'legacy launcher');
    try {
      const rejected = runCli(op1, legacyRoot);
      assert.equal(rejected.status, 1, rejected.stderr);
      assert.equal(rejected.stderr.trim(), 'adoption_launcher_active');
      assert.equal(existsSync(storage), false);
      assert.equal(existsSync(marker), false);
    } finally {
      rmSync(launcherFile, { force: true });
    }

    // 4. G1 Full Real Transition via CLI + Idempotent Resume.
    forget();
    const res1 = runCli(op1, legacyRoot);
    assert.equal(res1.status, 0, res1.stderr);
    const receipt1 = JSON.parse(res1.stdout);
    assert.equal(receipt1.schema_version, 2);
    assert.equal(receipt1.status, 'adopted-offline');
    assert.equal(receipt1.installation_id, d.installation_id);
    assert.equal(receipt1.operation_id, op1);
    assert.equal(receipt1.release_sha, release);
    assert.match(receipt1.context_digest, /^[a-f0-9]{64}$/);

    // Verify all artifacts, modes, ownership and absence of legacy checkpoints / import receipt / marker.
    assert.equal(existsSync(marker), false);
    assert.equal(readFileSync(join(storage, 'app/private/neighbor.txt'), 'utf8'), 'legacy attachment');
    assert.equal(readFileSync(join(storage, 'app/public/logo.txt'), 'utf8'), 'public asset');
    assert.equal(existsSync(join(storage, 'app/private/CheckPoints')), false);
    assert.equal(existsSync(join(d.custody_root, `adoption-storage-${op1}.imported`)), false);
    const checkpointFile = join(d.custody_root, `adoption-checkpoint-${op1}.json`);
    const certifiedFile = join(d.custody_root, `adoption-certified-${op1}.json`);
    const outcomeFile = join(d.custody_root, `adoption-outcome-${op1}.json`);
    for (const file of [checkpointFile, certifiedFile, outcomeFile]) {
      assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.equal(fx.as(inst.runtime, '/usr/bin/test', '-r', file).status, 1);
    }
    assert.deepEqual(JSON.parse(readFileSync(outcomeFile, 'utf8')), receipt1);
    assert.equal(sql(`SELECT rolcanlogin FROM pg_roles WHERE rolname = '${role}'`).trim(), 'f');

    const storageIno = statSync(storage).ino;
    const attachmentIno = statSync(join(storage, 'app/private/neighbor.txt')).ino;
    const checkpointIno = statSync(checkpointFile).ino;
    const certifiedIno = statSync(certifiedFile).ino;
    const outcomeIno = statSync(outcomeFile).ino;

    // Resume after completion with the same CLI command: identical receipt, no duplicate copies or writes.
    forget();
    const res1Repeat = runCli(op1, legacyRoot);
    assert.equal(res1Repeat.status, 0, res1Repeat.stderr);
    assert.deepEqual(JSON.parse(res1Repeat.stdout), receipt1);
    assert.equal(statSync(storage).ino, storageIno);
    assert.equal(statSync(join(storage, 'app/private/neighbor.txt')).ino, attachmentIno);
    assert.equal(statSync(checkpointFile).ino, checkpointIno);
    assert.equal(statSync(certifiedFile).ino, certifiedIno);
    assert.equal(statSync(outcomeFile).ino, outcomeIno);
    assert.equal(commands().some(([cmd]) => cmd === 'write' || cmd === 'rename'), false);
    console.log('G1 operator CLI transition and idempotent resume verified');
  } finally {
    rmSync(injectFile, { force: true });
    rmSync(unitFile, { force: true });
    systemctl('daemon-reload');
    if (savedBinary !== null) {
      copyFileSync(savedBinary, CUSTODY_BINARY);
      chownSync(CUSTODY_BINARY, 0, 0);
      chmodSync(CUSTODY_BINARY, 0o755);
      rmSync(savedBinary, { force: true });
    } else {
      rmSync(CUSTODY_BINARY, { force: true });
      if (!custodyDirExisted) rmSync(custodyDir, { recursive: true, force: true });
    }
    rmSync(traceDir, { recursive: true, force: true });
    rmSync(legacyRoot, { recursive: true, force: true });
    rmSync(storage, { recursive: true, force: true });
    if (existsSync(savedStorage)) renameSync(savedStorage, storage);
    writeFileSync(inst.descriptorPath, originalDescriptor);
    writeFileSync(inst.environment, originalEnvironment);
    ctlOk(inst, 'return underLock(lock => admission.openAdmission(d, lock));');
  }
}
