import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, chownSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, closeSync, constants,
  readFileSync, readSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pin, root } from '../../scripts/core/runtime.mjs';
import { CUSTODY_BINARY } from '../../scripts/platform/adoption/adopt.mjs';
import { buildWorkspaceName } from '../../scripts/platform/adoption/build-workspace.mjs';
import { EXECUTABLE_CACHES } from '../../scripts/platform/installation-principals.mjs';
import { profilePaths, renderHost, renderUnit } from '../../scripts/platform/systemd-profile.mjs';

const CACHE_NAMES = Object.freeze(Object.values(EXECUTABLE_CACHES).sort());

export function fixCheckoutPermissions(directory, uid, gid) {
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

export function replaceSymlinksWithRegularCopies(directory, uid, gid) {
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

const WRAPPER_SOURCE = `
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, constants, existsSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';

const [,, realAdapter, traceFile, injectFile, cutFile, ...anchorArgs] = process.argv;
let injectSpec = '';
let injectArmPattern = null;
let injectArmBeforePattern = null;
let injectPrefix = null;
let injectDirectory = null;
if (existsSync(injectFile)) {
  const cfg = JSON.parse(readFileSync(injectFile, 'utf8'));
  if (!cfg.requireFile || existsSync(cfg.requireFile)) {
    injectSpec = cfg.spec;
    injectArmPattern = cfg.armPattern ?? null;
    injectArmBeforePattern = cfg.armBeforePattern ?? null;
    injectPrefix = cfg.fifoPrefix ?? null;
    injectDirectory = cfg.directory ?? null;
  }
}
let cutSpec = null;
if (existsSync(cutFile)) cutSpec = JSON.parse(readFileSync(cutFile, 'utf8'));

const child = spawn(realAdapter, anchorArgs, {
  env: {
    LC_ALL: 'C',
    ASAN_OPTIONS: 'detect_leaks=1',
    UBSAN_OPTIONS: 'halt_on_error=1',
    ...(injectSpec ? { APOLLO_CUSTODY_INJECT: injectSpec } : {}),
  },
  stdio: ['pipe', 'pipe', 'inherit', 3],
});

let inBuf = Buffer.alloc(0);
let outBuf = Buffer.alloc(0);
let outClosed = false;
const outWaiters = [];

child.stdout.on('data', chunk => {
  outBuf = Buffer.concat([outBuf, chunk]);
  while (outWaiters.length) outWaiters.shift()();
});
child.stdout.on('end', () => {
  outClosed = true;
  while (outWaiters.length) outWaiters.shift()();
});

async function waitOut() {
  if (outClosed) return false;
  await new Promise(resolve => outWaiters.push(resolve));
  return true;
}

async function readOutLine() {
  for (;;) {
    const nl = outBuf.indexOf(10);
    if (nl !== -1) {
      const line = outBuf.subarray(0, nl + 1);
      outBuf = outBuf.subarray(nl + 1);
      return line;
    }
    if (outClosed) return null;
    await waitOut();
  }
}

async function readOutBytes(count) {
  while (outBuf.length < count) {
    if (outClosed) return null;
    await waitOut();
  }
  const slice = outBuf.subarray(0, count);
  outBuf = outBuf.subarray(count);
  return slice;
}

async function forwardResponse(isRead) {
  const chunks = [];
  if (isRead) {
    const header = await readOutLine();
    if (!header) return null;
    chunks.push(header);
    const match = /^[df] \\d+ \\d+ \\d+ \\d+ \\d+ (\\d+)\\n$/.exec(header.toString('utf8'));
    if (match) {
      const payload = await readOutBytes(Number(match[1]));
      if (!payload) return null;
      chunks.push(payload);
    }
  }
  for (;;) {
    const line = await readOutLine();
    if (!line) {
      if (chunks.length) process.stdout.write(Buffer.concat(chunks));
      return null;
    }
    chunks.push(line);
    if (line.toString('utf8') === 'OK\\n') {
      return Buffer.concat(chunks);
    }
  }
}

const inWaiters = [];
let inClosed = false;
process.stdin.on('data', chunk => {
  inBuf = Buffer.concat([inBuf, chunk]);
  while (inWaiters.length) inWaiters.shift()();
});
process.stdin.on('end', () => {
  inClosed = true;
  while (inWaiters.length) inWaiters.shift()();
});

async function waitIn() {
  if (inClosed) return false;
  await new Promise(resolve => inWaiters.push(resolve));
  return true;
}

async function readInLine() {
  for (;;) {
    const nl = inBuf.indexOf(10);
    if (nl !== -1) {
      const line = inBuf.subarray(0, nl + 1);
      inBuf = inBuf.subarray(nl + 1);
      return line;
    }
    if (inClosed) return null;
    await waitIn();
  }
}

async function readInBytes(count) {
  while (inBuf.length < count) {
    if (inClosed) return null;
    await waitIn();
  }
  const slice = inBuf.subarray(0, count);
  inBuf = inBuf.subarray(count);
  return slice;
}

const banner = await forwardResponse(false);
if (!banner) process.exit(1);
process.stdout.write(banner);

let armed = cutSpec ? !cutSpec.afterPattern : false;
let targetDirectoryId = null;
const matches = (pattern, text) => pattern ? new RegExp(pattern).test(text) : false;
const armFifos = () => {
  for (const suffix of ['.reached', '.resume']) {
    rmSync(injectPrefix + suffix, { force: true });
    spawnSync('/usr/bin/mkfifo', ['-m', '666', injectPrefix + suffix]);
  }
  const reachedFd = openSync(injectPrefix + '.reached', constants.O_RDONLY | constants.O_NONBLOCK);
  const killer = setInterval(() => {
    try {
      if (readSync(reachedFd, Buffer.alloc(1), 0, 1, null) === 1) {
        clearInterval(killer);
        closeSync(reachedFd);
        child.kill('SIGKILL');
        for (const suffix of ['.reached', '.resume']) rmSync(injectPrefix + suffix, { force: true });
        rmSync(injectFile, { force: true });
        process.exit(86);
      }
    } catch (error) {
      if (error?.code !== 'EAGAIN') {
        clearInterval(killer);
        try { closeSync(reachedFd); } catch {}
      }
    }
  }, 10);
  killer.unref();
};

for (;;) {
  const cmdLine = await readInLine();
  if (!cmdLine) break;
  const cmdText = cmdLine.toString('utf8');
  const cmdTrimmed = cmdText.trimEnd();
  appendFileSync(traceFile, cmdText);
  const fields = cmdTrimmed.split('\\t');
  if (armed && cutSpec?.when === 'before' && matches(cutSpec.pattern, cmdTrimmed)) {
    rmSync(cutFile, { force: true });
    child.kill('SIGKILL');
    process.exit(86);
  }
  if (injectArmBeforePattern && injectPrefix && matches(injectArmBeforePattern, cmdTrimmed)) {
    injectArmBeforePattern = null;
    armFifos();
  }
  if (targetDirectoryId !== null && fields[0] === 'dir-metadata' && fields[1] === targetDirectoryId) {
    targetDirectoryId = null;
    armFifos();
  }
  child.stdin.write(cmdLine);
  if (fields[0] === 'write' && fields.length === 6) {
    const payload = await readInBytes(Number(fields[5]));
    if (!payload) break;
    child.stdin.write(payload);
  }
  const response = await forwardResponse(fields[0] === 'read');
  if (!response) break;
  if (injectDirectory && fields[0] === 'dir' && fields[1] === '0' && fields[2] === injectDirectory) {
    targetDirectoryId = response.toString('utf8').split('\\n')[1];
  }
  if (armed && cutSpec?.when === 'after' && matches(cutSpec.pattern, cmdTrimmed)) {
    rmSync(cutFile, { force: true });
    child.kill('SIGKILL');
    process.exit(86);
  }
  if (!armed && cutSpec?.afterPattern && matches(cutSpec.afterPattern, cmdTrimmed)) {
    armed = true;
  }
  if (injectArmPattern && injectPrefix && matches(injectArmPattern, cmdTrimmed)) {
    injectArmPattern = null;
    armFifos();
  }
  process.stdout.write(response);
}

child.stdin.end();
const [code] = await new Promise(resolve => child.on('close', (...args) => resolve(args)));
process.exit(code ?? 1);
`;

export function prepareAdoptionCheckout(inst) {
  // Prepare the fixture checkout with Core + Apollo + Git + clean permissions so verifyInstallationUnits and cache-build pass.
  const coreDirectory = join(inst.checkout, 'apps/core');
  rmSync(coreDirectory, { recursive: true, force: true });
  cpSync(join(root, 'apps/core'), coreDirectory, { recursive: true });
  rmSync(join(inst.checkout, 'apps/apollo'), { recursive: true, force: true });
  cpSync(join(root, 'apps/apollo'), join(inst.checkout, 'apps/apollo'), { recursive: true });
  rmSync(join(inst.checkout, 'modules/Apollo'), { recursive: true, force: true });
  cpSync(join(root, 'modules/Apollo'), join(inst.checkout, 'modules/Apollo'), { recursive: true });
  cpSync(join(root, 'patches/aureuserp'), join(inst.checkout, 'patches/aureuserp'), { recursive: true });
  replaceSymlinksWithRegularCopies(join(coreDirectory, 'vendor'), inst.control.uid, inst.control.gid);
  fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);
  return coreDirectory;
}

export async function verifyAdoptionCli({ inst, fx, ctlOk, ctlRejects, binary: sourceBinary, controlFile, sql, role, port, adoptionPath }) {
  const d = inst.descriptor;
  const { hostDirectory, marker } = profilePaths(d);
  const evidenceFile = join(hostDirectory, 'adoption-window.json');
  const unit = `legacy-${d.operator_id}.service`;
  const unitFile = join('/etc/systemd/system', unit);
  const launcherFile = join(hostDirectory, 'old-launcher');
  const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  const systemctl = (...args) => fx.admin('/usr/bin/systemctl', ...args);
  const injected = process.env.APOLLO_CUSTODY_INJECTION === '1';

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

  const rootNode = join(hostDirectory, 'fixture-node');
  copyFileSync(process.execPath, rootNode);
  chownSync(rootNode, 0, 0);
  chmodSync(rootNode, 0o755);

  const wrapperScript = join(hostDirectory, 'fixture-adapter-wrapper.mjs');
  writeFileSync(wrapperScript, WRAPPER_SOURCE, { mode: 0o644 });
  chownSync(wrapperScript, 0, 0);

  const traceDir = mkdtempSync('/var/tmp/apollo-adopt-cli-trace-');
  chownSync(traceDir, inst.control.uid, inst.control.gid);
  chmodSync(traceDir, 0o700);
  const traceFile = join(traceDir, 'commands');
  writeFileSync(traceFile, '', { mode: 0o600 });
  chownSync(traceFile, inst.control.uid, inst.control.gid);
  const injectFile = join(traceDir, 'inject-spec.json');
  const cutFile = join(traceDir, 'cut-spec.json');

  const installWrapper = () => {
    mkdirSync(custodyDir, { recursive: true, mode: 0o755 });
    chownSync(custodyDir, 0, 0);
    chmodSync(custodyDir, 0o755);
    writeFileSync(CUSTODY_BINARY, [
      '#!/bin/sh',
      `exec ${JSON.stringify(rootNode)} ${JSON.stringify(wrapperScript)} ${JSON.stringify(realAdapter)} ${JSON.stringify(traceFile)} ${JSON.stringify(injectFile)} ${JSON.stringify(cutFile)} "$@"`,
      '',
    ].join('\n'), { mode: 0o755 });
    chownSync(CUSTODY_BINARY, 0, 0);
    chmodSync(CUSTODY_BINARY, 0o755);
  };
  installWrapper();

  const commands = () => readFileSync(traceFile, 'latin1').split('\n').filter(Boolean)
    .map(line => line.split('\t'));
  const forget = () => writeFileSync(traceFile, '');

  const coreDirectory = prepareAdoptionCheckout(inst);

  const cliPath = join(inst.checkout, 'scripts/platform/adoption/cli.mjs');
  const launcherPath = join(inst.checkout, 'scripts/platform/runtime-launcher.mjs');
  const originalLauncher = readFileSync(launcherPath, 'utf8');
  const originalDescriptor = readFileSync(inst.descriptorPath);
  const originalEnvironment = readFileSync(inst.environment);

  const git = (...args) => fx.admin('/usr/sbin/runuser', '-u', inst.control.user, '--', '/usr/bin/git',
    '-C', inst.checkout, ...args);
  const runAdoptionCommand = (subcommand, opId, ...targets) => {
    const result = spawnSync('/usr/sbin/runuser', [
      '-u', inst.control.user, '--', process.execPath, cliPath,
      subcommand, inst.descriptorPath, controlFile, opId, ...targets,
    ], {
      encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      // The PHP cache build alone can use 120 s. Reserve time for the
      // checkout audit, storage work and teardown before killing the fixture.
      timeout: 240_000,
    });
    assert.ifError(result.error);
    return result;
  };
  const runCli = (opId, legacy) => runAdoptionCommand('adopt', opId, legacy);
  const runRollbackCli = (opId, legacy) => runAdoptionCommand('rollback', opId, legacy);
  const runInPlaceCli = (opId, quarantine, backup) =>
    runAdoptionCommand('adopt', opId, '--in-place', quarantine, backup);
  const runInPlaceRollbackCli = (opId, quarantine, backup) =>
    runAdoptionCommand('rollback', opId, '--in-place', quarantine, backup);

  const storage = join(d.runtime_root, 'storage');
  const cutTerminalHandoff = run => {
    writeFileSync(cutFile, JSON.stringify({ when: 'before', pattern: '^write\\t0\\tadoption-outcome-' }), { mode: 0o600 });
    chownSync(cutFile, inst.control.uid, inst.control.gid);
    try { return run(); } finally { rmSync(cutFile, { force: true }); }
  };
  const assertTerminalRejectsRuntimeDrift = (
    opId,
    run,
    path = join(storage, 'framework/views'),
    aclPath = join(storage, 'framework/views'),
  ) => {
    const before = statSync(path);
    const closed = readFileSync(marker, 'utf8');
    assert.match(closed, new RegExp(`^A${opId}A[a-f0-9]{64}$`));
    chmodSync(path, 0o700);
    try {
      assert.equal(statSync(path).ino, before.ino);
      const rejected = run();
      assert.equal(rejected.status, 1, `terminal replay accepted inaccessible ${path}`);
      assert.equal(rejected.stderr.trim(), 'principal_metadata');
      assert.equal(readFileSync(marker, 'utf8'), closed);
      assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${opId}.json`)), false);
    } finally { chmodSync(path, before.mode & 0o7777); }
    assert.equal(statSync(path).ino, before.ino);
    const aclBefore = statSync(aclPath);
    fx.admin('/usr/bin/setfacl', '-m', `u:${inst.runtime.user}:rwx`, aclPath);
    try {
      assert.equal(statSync(aclPath).ino, aclBefore.ino);
      const rejectedAcl = run();
      assert.equal(rejectedAcl.status, 1, `terminal replay accepted unexpected ACL on ${aclPath}`);
      assert.equal(rejectedAcl.stderr.trim(), 'principal_acl');
      assert.equal(readFileSync(marker, 'utf8'), closed);
      assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${opId}.json`)), false);
    } finally { fx.admin('/usr/bin/setfacl', '-b', aclPath); }
    assert.equal(statSync(aclPath).ino, aclBefore.ino);
  };
  const assertCompletedReplayRejectsRuntimeDrift = (opId, run, path, expectedReceipt) => {
    const before = statSync(path);
    assert.equal(existsSync(marker), false);
    chmodSync(path, 0o700);
    try {
      assert.equal(statSync(path).ino, before.ino);
      const rejected = run();
      assert.equal(rejected.status, 1, `completed replay accepted inaccessible ${path}`);
      assert.equal(rejected.stderr.trim(), 'principal_metadata');
      assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${opId}P[a-f0-9]{64}$`));
    } finally { chmodSync(path, before.mode & 0o7777); }
    assert.equal(statSync(path).ino, before.ino);
    const recovered = run();
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.deepEqual(JSON.parse(recovered.stdout), expectedReceipt);
    assert.equal(existsSync(marker), false);
  };
  const seedForeignBuildDirectories = () => {
    const payload = 'unrelated custody data';
    const entries = ['build', 'tmp'].map(name => {
      const directory = join(d.custody_root, name);
      const file = join(directory, 'operator-note');
      mkdirSync(directory, { mode: 0o700 });
      chownSync(directory, inst.control.uid, inst.control.gid);
      writeFileSync(file, payload, { mode: 0o600 });
      chownSync(file, inst.control.uid, inst.control.gid);
      return { directory, file, dirInode: statSync(directory).ino, fileInode: statSync(file).ino };
    });
    return () => {
      for (const { directory, file, dirInode, fileInode } of entries) {
        assert.ok(existsSync(file), `adoption deleted unrelated custody data at ${directory}`);
        assert.equal(readFileSync(file, 'utf8'), payload);
        assert.equal(statSync(file).ino, fileInode);
        assert.equal(statSync(directory).ino, dirInode);
      }
    };
  };
  const cacheDir = join(d.runtime_root, 'bootstrap-cache');
  const dataCacheDir = join(d.runtime_root, 'cache');
  const releasesDir = join(d.runtime_root, 'releases');
  const envDir = join(d.runtime_root, 'environment');
  const savedStorage = join(d.runtime_root, 'fixture-storage-aside');
  const savedCacheDir = join(d.runtime_root, 'fixture-bootstrap-cache-aside');
  const legacyRoot = `${d.runtime_root}-fixture-legacy`;
  const legacyRootOther = `${d.runtime_root}-fixture-legacy-other`;
  const quarantineDir = `${d.runtime_root}-fixture-quarantine`;
  const backupRoot = `${d.runtime_root}-fixture-backups`;

  const mask = () => {
    symlinkSync('/dev/null', unitFile);
    systemctl('daemon-reload');
    assert.equal(readlinkSync(unitFile), '/dev/null');
  };

  try {
    mask();
    git('init', '-q');
    git('add', 'apps/apollo', 'scripts', 'modules', 'patches');
    git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test', 'commit', '-qm', 'Fixture base release');
    const gatedRelease = git('rev-parse', 'HEAD');
    writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: gatedRelease }));

    const populateLegacy = (targetRoot = legacyRoot, attachmentText = 'legacy attachment') => {
      rmSync(targetRoot, { recursive: true, force: true });
      for (const rel of ['', 'storage', 'storage/app', 'storage/app/private', 'storage/app/public', 'storage/app/private/CheckPoints']) {
        const path = join(targetRoot, rel);
        mkdirSync(path, { mode: 0o700 });
        chownSync(path, inst.control.uid, inst.control.gid);
      }
      const priv = join(targetRoot, 'storage/app/private/neighbor.txt');
      const pub = join(targetRoot, 'storage/app/public/logo.txt');
      const cp = join(targetRoot, 'storage/app/private/CheckPoints/legacy-secret');
      writeFileSync(priv, attachmentText, { mode: 0o600 });
      chownSync(priv, inst.control.uid, inst.control.gid);
      writeFileSync(pub, 'public asset', { mode: 0o600 });
      chownSync(pub, inst.control.uid, inst.control.gid);
      writeFileSync(cp, 'secret checkpoint', { mode: 0o600 });
      chownSync(cp, inst.control.uid, inst.control.gid);
    };

    const resetTargetState = opId => {
      rmSync(cutFile, { force: true });
      rmSync(injectFile, { force: true });
      rmSync(storage, { recursive: true, force: true });
      rmSync(cacheDir, { recursive: true, force: true });
      ctlOk(inst, 'return underLock(lock => admission.openAdmission(d, lock));');
      for (const entry of readdirSync(d.custody_root)) {
        if (entry.startsWith('adoption-') || entry === 'build' || entry === 'tmp') {
          rmSync(join(d.custody_root, entry), { recursive: true, force: true });
        }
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
    if (existsSync(cacheDir)) renameSync(cacheDir, savedCacheDir);
    populateLegacy();
    populateLegacy(legacyRootOther, 'other legacy attachment');

    // 1. Before forcing the gate in the fixture copy, the CLI must refuse with runtime_invalid.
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

    const withModifiedHost = (mutateHost, unitKeys, fn) => {
      const hostFile = profilePaths(d).host;
      const originalHostText = readFileSync(hostFile, 'utf8');
      const originalHost = JSON.parse(originalHostText);
      const savedUnits = unitKeys.map(key => {
        const file = join('/etc/systemd/system', d.units[key]);
        return [key, file, readFileSync(file, 'utf8')];
      });
      const modifiedHost = mutateHost(structuredClone(originalHost));
      writeFileSync(hostFile, renderHost(modifiedHost), { mode: 0o600 });
      for (const [key, file] of savedUnits) {
        writeFileSync(file, renderUnit(d, modifiedHost, key), { mode: 0o644 });
      }
      systemctl('daemon-reload');
      try {
        fn();
      } finally {
        writeFileSync(hostFile, originalHostText, { mode: 0o600 });
        for (const [, file, originalText] of savedUnits) {
          writeFileSync(file, originalText, { mode: 0o644 });
        }
        systemctl('daemon-reload');
      }
    };
    const withModifiedHttpLauncher = (httpArgv, fn) => withModifiedHost(
      host => ({ ...host, exec: { ...host.exec, http: httpArgv } }),
      ['http'],
      fn,
    );

    const directRouterHttpArgv = [
      '/usr/bin/php',
      '-d', 'display_errors=0',
      '-d', 'log_errors=0',
      '-S', new URL(d.trusted_origin).host,
      '-t', join(inst.checkout, 'apps/apollo'),
      join(inst.checkout, 'apps/apollo/deployment-router.php'),
    ];

    if (adoptionPath !== 'in-place') {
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

      // Observe an attempted probe through a credential-free double. Even the
      // positive control cannot run PHP or connect to the test database.
      const probeMarker = join(traceDir, 'sql-probe');
      const probeModule = join(inst.checkout, 'scripts/platform/backup/control.mjs');
      const phpFile = join(inst.checkout, 'apps/apollo/deployment-http.php');
      const phpBytes = readFileSync(phpFile);
      const guardedEntry = (entry, operationId) => `
        const { registerHooks } = await import('node:module');
        const { pathToFileURL } = await import('node:url');
        const probeModule = pathToFileURL(${JSON.stringify(probeModule)}).href;
        registerHooks({ load(url, context, nextLoad) {
          if (url !== probeModule) return nextLoad(url, context);
          return { format: 'module', shortCircuit: true, source: ${JSON.stringify(
            "import { writeFileSync } from 'node:fs'; export function bindOfflineBackupControl() { " +
            `return { inspectAdoption() { writeFileSync(${JSON.stringify(probeMarker)}, 'called'); ` +
            "throw new Error('fixture probe'); } }; }",
          )} };
        } });
        const { ${entry} } = await import(${JSON.stringify(join(inst.checkout, 'scripts/platform/adoption',
          entry === 'adoptInstallation' ? 'adopt.mjs' : 'rollback.mjs'))});
        return ${entry}(${JSON.stringify({ descriptorFile: inst.descriptorPath, controlFile, operationId, legacyRoot })});
      `;
      for (const entry of ['adoptInstallation', 'rollbackAdoption']) {
        const opId = randomUUID();
        resetTargetState(opId);
        const invoke = guardedEntry(entry, opId);
        ctlRejects(inst, invoke, 'adoption_sql_not_offline', `${entry}: clean checkout reaches probe double`);
        assert.equal(readFileSync(probeMarker, 'utf8'), 'called');
        rmSync(probeMarker);
        chownSync(phpFile, inst.runtime.uid, inst.runtime.gid);
        try {
          ctlRejects(inst, invoke, 'principal_metadata', `${entry}: runtime-writable checkout before probe`);
          assert.equal(existsSync(probeMarker), false);
        } finally {
          chownSync(phpFile, inst.control.uid, inst.control.gid);
        }
        writeFileSync(phpFile, Buffer.concat([phpBytes, Buffer.from('\n// Fixture release drift\n')]));
        try {
          ctlRejects(inst, invoke, 'adoption_checkpoint_uncertain', `${entry}: dirty release before probe`);
          assert.equal(existsSync(probeMarker), false);
          assert.equal(existsSync(marker), false);
        } finally {
          writeFileSync(phpFile, phpBytes);
        }
      }
      console.log('Adopt and rollback reject checkout drift before the SQL probe');

      // 3b. P1 preflight check: host.json launching php -S directly with deployment-router.php
      // or using an unsupported trusted_origin must fail preflight before touching admission or storage.
      {
        const directRouterOp = randomUUID();
        resetTargetState(directRouterOp);
        withModifiedHttpLauncher(directRouterHttpArgv, () => {
          const rejectedNewTree = runCli(directRouterOp, legacyRoot);
          assert.equal(rejectedNewTree.status, 1, rejectedNewTree.stderr);
          assert.equal(rejectedNewTree.stderr.trim(), 'unit_invalid');
          assert.equal(existsSync(marker), false, 'Direct php -S must not close admission');
          assert.equal(existsSync(storage), false, 'Direct php -S must not publish storage');
          assert.equal(existsSync(cacheDir), false, 'Direct php -S must not publish caches');
          assert.equal(existsSync(join(d.custody_root, `adoption-attempt-${directRouterOp}.json`)), false);
        });

        const badOriginOp = randomUUID();
        resetTargetState(badOriginOp);
        const savedDesc = readFileSync(inst.descriptorPath);
        try {
          writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: release, trusted_origin: 'http://localhost:8080' }));
          const rejectedOrigin = runCli(badOriginOp, legacyRoot);
          assert.equal(rejectedOrigin.status, 1, rejectedOrigin.stderr);
          assert.equal(rejectedOrigin.stderr.trim(), 'unit_invalid');
          assert.equal(existsSync(marker), false);
          assert.equal(existsSync(storage), false);
        } finally {
          writeFileSync(inst.descriptorPath, savedDesc);
        }

        // P2 preflight check (new-tree): missing required runtime directory or legacy storage subdir
        // must fail preflight before closing admission or copying attachments.
        const missingCacheOp = randomUUID();
        resetTargetState(missingCacheOp);
        const asideDataCache = join(d.runtime_root, 'fixture-data-cache-aside');
        renameSync(dataCacheDir, asideDataCache);
        try {
          const rejectedMissingCache = runCli(missingCacheOp, legacyRoot);
          assert.equal(rejectedMissingCache.status, 1, rejectedMissingCache.stderr);
          assert.equal(rejectedMissingCache.stderr.trim(), 'layout_invalid');
          assert.equal(existsSync(marker), false);
          assert.equal(existsSync(storage), false);
          assert.equal(existsSync(join(d.custody_root, `adoption-attempt-${missingCacheOp}.json`)), false);
        } finally {
          renameSync(asideDataCache, dataCacheDir);
        }

        const missingLegacyPrivOp = randomUUID();
        resetTargetState(missingLegacyPrivOp);
        const asideLegacyPriv = join(legacyRoot, 'storage/app/fixture-private-aside');
        renameSync(join(legacyRoot, 'storage/app/private'), asideLegacyPriv);
        try {
          const rejectedMissingLegacyPriv = runCli(missingLegacyPrivOp, legacyRoot);
          assert.equal(rejectedMissingLegacyPriv.status, 1, rejectedMissingLegacyPriv.stderr);
          assert.equal(rejectedMissingLegacyPriv.stderr.trim(), 'adoption_storage_uncertain');
          assert.equal(existsSync(marker), false);
          assert.equal(existsSync(storage), false);
          assert.equal(existsSync(join(d.custody_root, `adoption-attempt-${missingLegacyPrivOp}.json`)), false);
        } finally {
          renameSync(asideLegacyPriv, join(legacyRoot, 'storage/app/private'));
        }

        // P2 preflight check (new-tree): real cross-mount between custody_root and runtime_root
        // must fail preflight before closing admission or importing storage (no EXDEV later).
        const crossMountOp = randomUUID();
        resetTargetState(crossMountOp);
        fx.admin('/usr/bin/mount', '--bind', d.runtime_root, d.runtime_root);
        try {
          const rejectedCrossMount = runCli(crossMountOp, legacyRoot);
          assert.equal(rejectedCrossMount.status, 1, rejectedCrossMount.stderr);
          assert.equal(rejectedCrossMount.stderr.trim(), 'adoption_cross_mount');
          assert.equal(existsSync(marker), false);
          assert.equal(existsSync(storage), false);
          assert.equal(existsSync(cacheDir), false);
          assert.equal(existsSync(join(d.custody_root, `adoption-attempt-${crossMountOp}.json`)), false);
        } finally {
          fx.admin('/usr/bin/umount', d.runtime_root);
        }

        // Paso 3 preflight audit checks (new-tree): worker/console launchers, other_roots overlap,
        // result channel, live release cleanliness, runtime ancestor traversal + checkout modes,
        // pre-adoption new-tree layout, SQL schema/binding privileges, and occupied HTTP port.
        withModifiedHost(
          host => ({ ...host, exec: { ...host.exec, worker: ['/usr/bin/php', '-d', 'display_errors=0', '-d', 'log_errors=0', join(inst.checkout, 'apps/apollo/deployment-router.php')] } }),
          ['worker'],
          () => {
            const opId = randomUUID();
            resetTargetState(opId);
            const res = runCli(opId, legacyRoot);
            assert.equal(res.status, 1, res.stderr);
            assert.equal(res.stderr.trim(), 'unit_invalid');
            assert.equal(existsSync(marker), false);
            assert.equal(existsSync(storage), false);
          },
        );
        withModifiedHost(
          host => ({ ...host, exec: { ...host.exec, observe: ['/usr/bin/php', '-d', 'display_errors=0', '-d', 'log_errors=0', join(inst.checkout, 'apps/apollo/deployment-console.php'), 'migrate'] } }),
          ['observe'],
          () => {
            const opId = randomUUID();
            resetTargetState(opId);
            const res = runCli(opId, legacyRoot);
            assert.equal(res.status, 1, res.stderr);
            assert.equal(res.stderr.trim(), 'unit_invalid');
            assert.equal(existsSync(marker), false);
          },
        );
        withModifiedHost(
          host => ({ ...host, other_roots: [d.runtime_root] }),
          ['http', 'worker', 'about_pre', 'about_rollback', 'observe', 'observe_evaluate'],
          () => {
            const opId = randomUUID();
            resetTargetState(opId);
            const res = runCli(opId, legacyRoot);
            assert.equal(res.status, 1, res.stderr);
            assert.equal(res.stderr.trim(), 'unit_properties');
            assert.equal(existsSync(marker), false);
          },
        );
        const resultsDir = profilePaths(d).results;
        chmodSync(resultsDir, 0o755);
        try {
          const opId = randomUUID();
          resetTargetState(opId);
          const res = runCli(opId, legacyRoot);
          assert.equal(res.status, 1, res.stderr);
          assert.equal(res.stderr.trim(), 'result_invalid');
          assert.equal(existsSync(marker), false);
        } finally {
          chmodSync(resultsDir, 0o750);
        }
        const workerScript = join(inst.checkout, 'apps/apollo/deployment-worker.php');
        const savedWorkerScript = readFileSync(workerScript, 'utf8');
        writeFileSync(workerScript, `${savedWorkerScript}\n// dirty preflight\n`);
        chownSync(workerScript, inst.control.uid, inst.control.gid);
        chmodSync(workerScript, 0o644);
        try {
          const opId = randomUUID();
          resetTargetState(opId);
          const res = runCli(opId, legacyRoot);
          assert.equal(res.status, 1, res.stderr);
          assert.equal(res.stderr.trim(), 'adoption_checkpoint_uncertain');
          assert.equal(existsSync(marker), false);
          assert.equal(existsSync(storage), false);
        } finally {
          writeFileSync(workerScript, savedWorkerScript);
          chownSync(workerScript, inst.control.uid, inst.control.gid);
          chmodSync(workerScript, 0o644);
        }
        chmodSync(workerScript, 0o600);
        try {
          const opId = randomUUID();
          resetTargetState(opId);
          const res = runCli(opId, legacyRoot);
          assert.equal(res.status, 1, res.stderr);
          assert.equal(res.stderr.trim(), 'principal_metadata');
          assert.equal(existsSync(marker), false);
        } finally {
          chmodSync(workerScript, 0o644);
        }
        const checkoutParent = dirname(inst.checkout);
        const savedParentStat = statSync(checkoutParent);
        chownSync(checkoutParent, 0, inst.control.gid);
        chmodSync(checkoutParent, 0o710);
        try {
          const opId = randomUUID();
          resetTargetState(opId);
          const res = runCli(opId, legacyRoot);
          assert.equal(res.status, 1, res.stderr);
          assert.equal(res.stderr.trim(), 'principal_ancestor');
          assert.equal(existsSync(marker), false);
        } finally {
          chownSync(checkoutParent, savedParentStat.uid, savedParentStat.gid);
          chmodSync(checkoutParent, savedParentStat.mode & 0o7777);
        }
        {
          const opId = randomUUID();
          resetTargetState(opId);
          chownSync(join(d.runtime_root, 'tmp'), inst.control.uid, inst.control.gid);
          try {
            const res = runCli(opId, legacyRoot);
            assert.equal(res.status, 1, res.stderr);
            assert.equal(res.stderr.trim(), 'principal_metadata');
            assert.equal(existsSync(marker), false);
            assert.equal(existsSync(storage), false);
          } finally {
            chownSync(join(d.runtime_root, 'tmp'), inst.runtime.uid, inst.runtime.gid);
          }
        }
        {
          const opId = randomUUID();
          resetTargetState(opId);
          mkdirSync(cacheDir, { mode: 0o750 });
          try {
            const res = runCli(opId, legacyRoot);
            assert.equal(res.status, 1, res.stderr);
            assert.equal(res.stderr.trim(), 'adoption_cache_uncertain');
            assert.equal(existsSync(marker), false);
          } finally {
            rmSync(cacheDir, { recursive: true, force: true });
          }
        }
        for (const [grantSql, revokeSql] of [
          [`GRANT CREATE ON SCHEMA public TO ${role};`, `REVOKE CREATE ON SCHEMA public FROM ${role};`],
          [`REVOKE SELECT ON apollo_platform.installation_binding FROM ${role};`, `GRANT SELECT ON apollo_platform.installation_binding TO ${role};`],
          [`GRANT INSERT ON apollo_platform.installation_binding TO ${role};`, `REVOKE INSERT ON apollo_platform.installation_binding FROM ${role};`],
        ]) {
          sql(grantSql);
          try {
            const opId = randomUUID();
            resetTargetState(opId);
            const res = runCli(opId, legacyRoot);
            assert.equal(res.status, 1, res.stderr);
            assert.equal(res.stderr.trim(), 'adoption_sql_not_offline');
            assert.equal(existsSync(marker), false);
            assert.equal(existsSync(storage), false);
          } finally {
            sql(revokeSql);
          }
        }
        {
          const httpPort = Number(new URL(d.trusted_origin).port);
          const blocker = createServer();
          await new Promise(resolve => blocker.listen({ host: '127.0.0.1', port: httpPort, exclusive: true }, resolve));
          try {
            const opId = randomUUID();
            resetTargetState(opId);
            const res = runCli(opId, legacyRoot);
            assert.equal(res.status, 1, res.stderr);
            assert.equal(res.stderr.trim(), 'adoption_port_unavailable');
            assert.equal(existsSync(marker), false);
            assert.equal(existsSync(storage), false);
          } finally {
            await new Promise(resolve => blocker.close(resolve));
          }
        }
      }

      const assertAdopted = (opId, res, expectedInodes = {}) => {
        assert.equal(res.status, 0, res.stderr);
        const receipt = JSON.parse(res.stdout);
        assert.equal(receipt.schema_version, 2);
        assert.equal(receipt.status, 'adopted-offline');
        assert.equal(receipt.installation_id, d.installation_id);
        assert.equal(receipt.operation_id, opId);
        assert.equal(receipt.release_sha, release);
        assert.match(receipt.context_digest, /^[a-f0-9]{64}$/);
        assert.equal(existsSync(marker), false);
        assert.equal(readFileSync(join(storage, 'app/private/neighbor.txt'), 'utf8'), 'legacy attachment');
        assert.equal(readFileSync(join(storage, 'app/public/logo.txt'), 'utf8'), 'public asset');
        assert.equal(existsSync(join(storage, 'app/private/CheckPoints')), false);
        assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.imported`)), false);
        const checkpointFile = join(d.custody_root, `adoption-checkpoint-${opId}.json`);
        const cacheManifestFile = join(d.custody_root, `adoption-cache-build-${opId}.json`);
        const certifiedFile = join(d.custody_root, `adoption-certified-${opId}.json`);
        const outcomeFile = join(d.custody_root, `adoption-outcome-${opId}.json`);
        for (const file of [checkpointFile, cacheManifestFile, certifiedFile, outcomeFile]) {
          assert.equal(statSync(file).mode & 0o777, 0o600);
          assert.equal(fx.as(inst.runtime, '/usr/bin/test', '-r', file).status, 1);
        }
        const cacheDirStat = statSync(cacheDir);
        assert.equal(cacheDirStat.uid, inst.control.uid);
        assert.equal(cacheDirStat.gid, inst.runtime.gid);
        assert.equal(cacheDirStat.mode & 0o777, 0o750);
        assert.deepEqual(readdirSync(cacheDir).sort(), CACHE_NAMES);
        const cacheManifest = JSON.parse(readFileSync(cacheManifestFile, 'utf8'));
        assert.equal(cacheManifest.release_sha, release);
        assert.equal(cacheManifest.core_revision, d.core_revision);
        for (const name of CACHE_NAMES) {
          const filePath = join(cacheDir, name);
          const st = statSync(filePath, { bigint: true });
          assert.equal(Number(st.uid), inst.control.uid);
          assert.equal(Number(st.gid), inst.runtime.gid);
          assert.equal(Number(st.mode & 0o777n), 0o640);
          assert.ok(st.size > 0n);
          assert.equal(fx.as(inst.runtime, '/usr/bin/test', '-r', filePath).status, 0);
          assert.equal(fx.as(inst.runtime, '/usr/bin/test', '-w', filePath).status, 1);
          assert.equal(createHash('sha256').update(readFileSync(filePath)).digest('hex'), cacheManifest.hashes[name]);
          if (expectedInodes.cacheFiles?.[name] !== undefined) {
            assert.equal(Number(st.ino), expectedInodes.cacheFiles[name].ino);
            assert.equal(st.mtimeNs, expectedInodes.cacheFiles[name].mtimeNs);
          }
        }
        assert.deepEqual(JSON.parse(readFileSync(outcomeFile, 'utf8')), receipt);
        assert.equal(sql(`SELECT rolcanlogin FROM pg_roles WHERE rolname = '${role}'`).trim(), 'f');
        if (expectedInodes.storage !== undefined) assert.equal(statSync(storage).ino, expectedInodes.storage);
        if (expectedInodes.attachment !== undefined) {
          assert.equal(statSync(join(storage, 'app/private/neighbor.txt')).ino, expectedInodes.attachment);
        }
        if (expectedInodes.checkpoint !== undefined) assert.equal(statSync(checkpointFile).ino, expectedInodes.checkpoint);
        if (expectedInodes.cacheManifest !== undefined) {
          assert.equal(statSync(cacheManifestFile).ino, expectedInodes.cacheManifest);
        }
        if (expectedInodes.cacheDir !== undefined) assert.equal(cacheDirStat.ino, expectedInodes.cacheDir);
        if (expectedInodes.certified !== undefined) assert.equal(statSync(certifiedFile).ino, expectedInodes.certified);
        if (expectedInodes.outcome !== undefined) assert.equal(statSync(outcomeFile).ino, expectedInodes.outcome);
        return receipt;
      };

      // 4. G1 Full Real Transition via CLI + Idempotent Resume.
      resetTargetState(op1);
      forget();
      const res1 = runCli(op1, legacyRoot);
      const receipt1 = assertAdopted(op1, res1);
      const checkpointFile1 = join(d.custody_root, `adoption-checkpoint-${op1}.json`);
      const cacheManifestFile1 = join(d.custody_root, `adoption-cache-build-${op1}.json`);
      const certifiedFile1 = join(d.custody_root, `adoption-certified-${op1}.json`);
      const outcomeFile1 = join(d.custody_root, `adoption-outcome-${op1}.json`);
      const snapshotCaches = () => Object.fromEntries(CACHE_NAMES.map(name => {
        const st = statSync(join(cacheDir, name), { bigint: true });
        return [name, { ino: Number(st.ino), mtimeNs: st.mtimeNs }];
      }));
      const inodes1 = {
        storage: statSync(storage).ino,
        attachment: statSync(join(storage, 'app/private/neighbor.txt')).ino,
        checkpoint: statSync(checkpointFile1).ino,
        cacheManifest: statSync(cacheManifestFile1).ino,
        cacheDir: statSync(cacheDir).ino,
        cacheFiles: snapshotCaches(),
        certified: statSync(certifiedFile1).ino,
        outcome: statSync(outcomeFile1).ino,
      };

      forget();
      const res1Repeat = runCli(op1, legacyRoot);
      assert.deepEqual(assertAdopted(op1, res1Repeat, inodes1), receipt1);
      assert.equal(commands().some(([cmd]) => cmd === 'write' || cmd === 'rename'), false);

      // Reusing a completed operation ID with a different valid legacy source must fail closed
      // under the custody lock before returning a cached handoff, without altering admission state.
      const wrongOriginReplay = runCli(op1, legacyRootOther);
      assert.equal(wrongOriginReplay.status, 1, wrongOriginReplay.stderr);
      assert.equal(wrongOriginReplay.stdout, '');
      assert.equal(wrongOriginReplay.stderr.trim(), 'adoption_context_changed');
      assert.equal(existsSync(marker), false, 'Completed replay mismatch must leave admission open');
      assert.equal(readFileSync(join(storage, 'app/private/neighbor.txt'), 'utf8'), 'legacy attachment');
      assert.equal(statSync(storage).ino, inodes1.storage);
      assert.equal(statSync(outcomeFile1).ino, inodes1.outcome);
      assert.deepEqual(assertAdopted(op1, runCli(op1, legacyRoot), inodes1), receipt1);
      console.log('G1 operator CLI transition and idempotent resume verified');

      // 5. G2 Boundary Interruptions & Resumption without duplicate effects.
      const exerciseBoundary = ({ name, cut, inject, expectPublished, verifyMidState, assertResumeCommands }) => {
        const opId = randomUUID();
        resetTargetState(opId);
        if (inject) {
          const cfg = typeof inject === 'function' ? inject(opId) : { spec: inject };
          writeFileSync(injectFile, JSON.stringify(cfg), { mode: 0o600 });
          chownSync(injectFile, inst.control.uid, inst.control.gid);
        }
        if (cut) {
          writeFileSync(cutFile, JSON.stringify(cut), { mode: 0o600 });
          chownSync(cutFile, inst.control.uid, inst.control.gid);
        }
        forget();
        const interrupted = runCli(opId, legacyRoot);
        rmSync(injectFile, { force: true });
        rmSync(cutFile, { force: true });
        assert.equal(interrupted.status, 1, `${name}: expected cut failure, got ${interrupted.status}`);
        assert.equal(existsSync(marker), true, `${name}: admission must stay closed`);
        const observedInodes = {};
        if (expectPublished) {
          assert.equal(existsSync(storage), true, `${name}: storage should already be published`);
          observedInodes.storage = statSync(storage).ino;
          observedInodes.attachment = statSync(join(storage, 'app/private/neighbor.txt')).ino;
        }
        const cpPath = join(d.custody_root, `adoption-checkpoint-${opId}.json`);
        if (existsSync(cpPath)) observedInodes.checkpoint = statSync(cpPath).ino;
        const manifestPath = join(d.custody_root, `adoption-cache-build-${opId}.json`);
        if (existsSync(manifestPath)) observedInodes.cacheManifest = statSync(manifestPath).ino;
        const buildCachePath = join(d.custody_root, buildWorkspaceName(opId), 'bootstrap-cache');
        const buildCacheSnapshot = existsSync(manifestPath) && existsSync(buildCachePath)
          ? Object.fromEntries(CACHE_NAMES.filter(n => existsSync(join(buildCachePath, n))).map(n => {
              const st = statSync(join(buildCachePath, n), { bigint: true });
              return [n, { ino: Number(st.ino), mtimeNs: st.mtimeNs }];
            }))
          : undefined;
        if (existsSync(cacheDir)) {
          observedInodes.cacheDir = statSync(cacheDir).ino;
          observedInodes.cacheFiles = snapshotCaches();
        }
        const certPath = join(d.custody_root, `adoption-certified-${opId}.json`);
        if (existsSync(certPath)) observedInodes.certified = statSync(certPath).ino;
        if (verifyMidState) verifyMidState(opId);

        forget();
        const resumed = runCli(opId, legacyRoot);
        const receipt = assertAdopted(opId, resumed, observedInodes);
        if (expectPublished) {
          const storageWrites = commands().filter(([cmd, , fileName]) =>
            cmd === 'write' && ['neighbor.txt', 'logo.txt'].includes(fileName));
          assert.equal(storageWrites.length, 0, `${name}: resume must not recopy storage`);
        }
        if (observedInodes.checkpoint !== undefined) {
          assert.equal(commands().some(([cmd, , fileName]) =>
            cmd === 'write' && fileName === `adoption-checkpoint-stage-${opId}`), false,
            `${name}: resume must not rewrite checkpoint`);
        }
        if (observedInodes.cacheManifest !== undefined) {
          assert.equal(commands().some(([cmd, , fileName]) =>
            cmd === 'write' && fileName === `adoption-cache-build-stage-${opId}`), false,
            `${name}: resume must not rebuild cache manifest`);
          if (buildCacheSnapshot && Object.keys(buildCacheSnapshot).length === CACHE_NAMES.length && existsSync(buildCachePath)) {
            for (const cacheName of CACHE_NAMES) {
              const st = statSync(join(buildCachePath, cacheName), { bigint: true });
              assert.equal(Number(st.ino), buildCacheSnapshot[cacheName].ino,
                `${name}: resume must not regenerate ${cacheName}`);
              assert.equal(st.mtimeNs, buildCacheSnapshot[cacheName].mtimeNs,
                `${name}: resume must not modify ${cacheName}`);
            }
          }
        }
        if (observedInodes.cacheDir !== undefined) {
          assert.equal(commands().some(([cmd, , target]) =>
            (cmd === 'mkdir' && (target === `adoption-cache-${opId}` || target === 'bootstrap-cache')) ||
            (cmd === 'write' && (target === '.writing' || CACHE_NAMES.includes(target))) ||
            (cmd === 'rename' && target === `adoption-cache-${opId}`)), false,
            `${name}: resume must not republish caches`);
        }
        if (observedInodes.certified !== undefined) {
          assert.equal(commands().some(([cmd, , fileName]) =>
            cmd === 'write' && fileName === `adoption-certified-stage-${opId}`), false,
            `${name}: resume must not rewrite certification`);
        }
        assert.deepEqual(
          readdirSync(d.custody_root).filter(entry => entry.startsWith(`adoption-outcome-${opId}`)),
          [`adoption-outcome-${opId}.json`],
        );
        if (assertResumeCommands) assertResumeCommands(commands(), opId);
        return receipt;
      };

      // 5a. Before Stage 1 (after adoption-attempt record, before importLegacyStorage),
      // and empty staged attempt/certification records from cuts between openat2 and payload write.
      {
        const mismatchOp = randomUUID();
        resetTargetState(mismatchOp);
        writeFileSync(cutFile, JSON.stringify({ when: 'after', pattern: '^rename\\t0\\tadoption-attempt-stage-' }),
          { mode: 0o600 });
        chownSync(cutFile, inst.control.uid, inst.control.gid);
        const cutAttempt = runCli(mismatchOp, legacyRoot);
        rmSync(cutFile, { force: true });
        assert.equal(cutAttempt.status, 1);
        const pendingMarker = readFileSync(marker, 'utf8');
        const wrongOriginPending = runCli(mismatchOp, legacyRootOther);
        assert.equal(wrongOriginPending.status, 1);
        assert.equal(wrongOriginPending.stderr.trim(), 'adoption_context_changed');
        assert.equal(readFileSync(marker, 'utf8'), pendingMarker);
        assertAdopted(mismatchOp, runCli(mismatchOp, legacyRoot));
      }
      if (injected) {
        exerciseBoundary({
          name: 'sanitized-empty-staged-attempt',
          inject: 'file-created:!',
          expectPublished: false,
          verifyMidState: opId => {
            const stagedAttempt = join(d.custody_root, `adoption-attempt-stage-${opId}`);
            assert.equal(existsSync(stagedAttempt), true);
            assert.equal(statSync(stagedAttempt).size, 0);
            assert.equal(existsSync(join(d.custody_root, `adoption-attempt-${opId}.json`)), false);
          },
        });
      }
      exerciseBoundary({
        name: 'before-import',
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-attempt-stage-' },
        expectPublished: false,
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-attempt-${opId}.json`)), true);
          assert.equal(existsSync(storage), false);
        },
      });

      // 5b. Inside Stage 1 via sanitized native injection (`directory-created:!` & `rename-moved:!`) or protocol cut.
      if (injected) {
        exerciseBoundary({
          name: 'sanitized-directory-created',
          inject: 'directory-created:!',
          expectPublished: false,
          verifyMidState: opId => {
            assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}`)), true);
            assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.record`)), true);
          },
        });
        const fifoPrefix = join(traceDir, 'hook-rename');
        exerciseBoundary({
          name: 'sanitized-rename-moved-storage',
          inject: opId => ({
            spec: `rename-moved:${fifoPrefix}`,
            fifoPrefix,
            armPattern: '^rename\\t0\\tadoption-storage-.*\\.published-stage',
            requireFile: join(d.custody_root, `adoption-attempt-${opId}.json`),
          }),
          expectPublished: true,
          verifyMidState: opId => {
            assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.published`)), true);
            assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.imported`)), false);
          },
        });
      } else {
        exerciseBoundary({
          name: 'inside-import-copy',
          cut: { when: 'before', pattern: '^write\\t\\d+\\tneighbor\\.txt\\t' },
          expectPublished: false,
        });
        exerciseBoundary({
          name: 'after-storage-rename',
          cut: { when: 'after', pattern: '^rename\\t0\\tadoption-storage-.*\\t1\\tstorage$' },
          expectPublished: true,
          verifyMidState: opId => {
            assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.published`)), true);
            assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.imported`)), false);
          },
        });
      }

      // 5c. After Stage 1 / Before Stage 2 checkpoint.
      exerciseBoundary({
        name: 'between-import-and-checkpoint',
        cut: { when: 'before', pattern: '^write\\t0\\tadoption-checkpoint-stage-' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.imported`)), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-checkpoint-${opId}.json`)), false);
        },
      });

      // 5d. Inside Stage 2 checkpoint (interrupted write / partial prefix / complete staged) & After Stage 2 / Before Certification.
      if (injected) {
        exerciseBoundary({
          name: 'sanitized-empty-staged-checkpoint',
          inject: opId => ({
            spec: 'file-created:!',
            requireFile: join(d.custody_root, `adoption-storage-${opId}.imported`),
          }),
          expectPublished: true,
          verifyMidState: opId => {
            const stagedCp = join(d.custody_root, `adoption-checkpoint-stage-${opId}`);
            assert.equal(existsSync(stagedCp), true);
            assert.equal(statSync(stagedCp).size, 0);
            assert.equal(existsSync(join(d.custody_root, `adoption-checkpoint-${opId}.json`)), false);
          },
        });
      }
      exerciseBoundary({
        name: 'inside-checkpoint-staged-partial-prefix',
        cut: { when: 'after', pattern: '^write\\t0\\tadoption-checkpoint-stage-' },
        expectPublished: true,
        verifyMidState: opId => {
          const stagedCp = join(d.custody_root, `adoption-checkpoint-stage-${opId}`);
          const full = readFileSync(stagedCp);
          const nonPrefixOp = randomUUID();
          writeFileSync(stagedCp, '{"wrong":true}', { mode: 0o600 });
          chownSync(stagedCp, inst.control.uid, inst.control.gid);
          const rejectedNonPrefix = runCli(opId, legacyRoot);
          assert.equal(rejectedNonPrefix.status, 1, 'non-prefix staged checkpoint must fail closed');
          assert.equal(rejectedNonPrefix.stderr.trim(), 'adoption_checkpoint_uncertain');
          assert.equal(existsSync(join(d.custody_root, `adoption-checkpoint-${opId}.json`)), false);
          writeFileSync(stagedCp, full.subarray(0, 17), { mode: 0o600 });
          chownSync(stagedCp, inst.control.uid, inst.control.gid);
          assert.equal(existsSync(join(d.custody_root, `adoption-checkpoint-${nonPrefixOp}.json`)), false);
        },
      });
      exerciseBoundary({
        name: 'inside-checkpoint-staged',
        cut: { when: 'after', pattern: '^write\\t0\\tadoption-checkpoint-stage-' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-checkpoint-stage-${opId}`)), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-checkpoint-${opId}.json`)), false);
        },
      });
      exerciseBoundary({
        name: 'between-checkpoint-and-certification',
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-checkpoint-stage-' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-checkpoint-${opId}.json`)), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-certified-${opId}.json`)), false);
        },
      });

      // 5e. Between verifyInstallationUnits and durable certification write, and between certification and acknowledgeImport.
      exerciseBoundary({
        name: 'before-certification-write',
        cut: { when: 'before', pattern: '^write\\t0\\tadoption-certified-stage-' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.imported`)), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-certified-${opId}.json`)), false);
        },
      });
      exerciseBoundary({
        name: 'between-certification-and-ack',
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-certified-stage-' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-certified-${opId}.json`)), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.imported`)), true);
        },
      });

      // 5f. Inside acknowledgeImport (`remove-unlinked:!` in sanitized build, or after remove in release).
      if (injected) {
        exerciseBoundary({
          name: 'sanitized-empty-staged-certification',
          inject: () => ({
            spec: 'file-created:!',
            requireFile: cacheDir,
          }),
          expectPublished: true,
          verifyMidState: opId => {
            const stagedCert = join(d.custody_root, `adoption-certified-stage-${opId}`);
            assert.equal(existsSync(stagedCert), true);
            assert.equal(statSync(stagedCert).size, 0);
            assert.equal(existsSync(join(d.custody_root, `adoption-certified-${opId}.json`)), false);
            assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.imported`)), true);
          },
        });
        exerciseBoundary({
          name: 'sanitized-ack-remove-unlinked',
          inject: opId => ({
            spec: 'remove-unlinked:!',
            requireFile: join(d.custody_root, `adoption-certified-${opId}.json`),
          }),
          expectPublished: true,
          verifyMidState: opId => {
            assert.equal(existsSync(join(d.custody_root, `adoption-certified-${opId}.json`)), true);
            assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.imported`)), false);
            assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${opId}P[a-f0-9]{64}$`));
          },
        });
      } else {
        exerciseBoundary({
          name: 'inside-ack-after-remove',
          cut: { when: 'after', pattern: '^remove\\t0\\tadoption-storage-.*\\.imported\\t' },
          expectPublished: true,
          verifyMidState: opId => {
            assert.equal(existsSync(join(d.custody_root, `adoption-certified-${opId}.json`)), true);
            assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.imported`)), false);
          },
        });
      }

      // 5g. Between acknowledgeImport and recordAdoptionOutcome, between recordAdoptionOutcome and terminalHandoff, staged handoff,
      // and a cut while staging the terminal outcome marker before renameSync.
      {
        const termCutOp = randomUUID();
        resetTargetState(termCutOp);
        const hook = join(traceDir, 'cut-terminal-rename.mjs');
        writeFileSync(hook, [
          "import fs from 'node:fs';",
          "import { syncBuiltinESMExports } from 'node:module';",
          'const origRename = fs.renameSync;',
          'fs.renameSync = (from, to) => {',
          "  if (typeof to === 'string' && to.endsWith('/admission-closed') && from.includes('.staged-') &&",
          "      /^A[a-f0-9-]{36}[AR][a-f0-9]{64}$/.test(fs.readFileSync(from, 'utf8'))) {",
          "    throw new Error('simulated cut before terminal marker rename');",
          '  }',
          '  return origRename(from, to);',
          '};',
          'syncBuiltinESMExports();',
        ].join('\n'), { mode: 0o644 });
        chownSync(hook, inst.control.uid, inst.control.gid);
        let cutRes;
        try {
          cutRes = spawnSync('/usr/sbin/runuser', [
            '-u', inst.control.user, '--', process.execPath, cliPath,
            'adopt', inst.descriptorPath, controlFile, termCutOp, legacyRoot,
          ], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C', NODE_OPTIONS: `--import ${hook}` }, timeout: 240_000 });
        } finally {
          rmSync(hook, { force: true });
        }
        assert.equal(cutRes.status, 1);
        assert.equal(cutRes.stderr.trim(), 'admission_invalid');
        assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${termCutOp}P[a-f0-9]{64}$`));
        const markerStat = statSync(marker);
        const exactStageName = `admission-closed.staged-${markerStat.dev}-${markerStat.ino}`;
        const exactStagePath = join(dirname(marker), exactStageName);
        assert.deepEqual(readdirSync(dirname(marker)).sort(), ['admission-closed', exactStageName].sort());

        chmodSync(exactStagePath, 0o644);
        try {
          const rejectedMode = runCli(termCutOp, legacyRoot);
          assert.equal(rejectedMode.status, 1);
          assert.equal(rejectedMode.stderr.trim(), 'admission_invalid');
          assert.equal(existsSync(exactStagePath), true, 'stage with invalid mode must be preserved');
        } finally {
          chmodSync(exactStagePath, 0o600);
        }

        const checkpointPathCut = join(d.custody_root, `adoption-checkpoint-${termCutOp}.json`);
        const cacheManifestCut = join(d.custody_root, `adoption-cache-build-${termCutOp}.json`);
        const certifiedCut = join(d.custody_root, `adoption-certified-${termCutOp}.json`);
        const expectedCutInodes = {
          storage: statSync(storage).ino,
          attachment: statSync(join(storage, 'app/private/neighbor.txt')).ino,
          checkpoint: statSync(checkpointPathCut).ino,
          cacheManifest: statSync(cacheManifestCut).ino,
          cacheDir: statSync(cacheDir).ino,
          cacheFiles: snapshotCaches(),
          certified: statSync(certifiedCut).ino,
        };
        forget();
        const resumed = runCli(termCutOp, legacyRoot);
        assertAdopted(termCutOp, resumed, expectedCutInodes);
        assert.deepEqual(readdirSync(dirname(marker)), []);
        assert.equal(commands().some(([cmd, , target]) =>
          cmd === 'mkdir' && (target === `adoption-storage-${termCutOp}` || target === `adoption-cache-${termCutOp}` ||
            target.startsWith('adoption-build-'))), false);
        assert.equal(commands().some(([cmd, , fileName]) =>
          cmd === 'write' && [`adoption-checkpoint-stage-${termCutOp}`, `adoption-cache-build-stage-${termCutOp}`,
            `adoption-certified-stage-${termCutOp}`].includes(fileName)), false);
      }
      exerciseBoundary({
        name: 'between-ack-and-terminal-marker',
        cut: { afterPattern: '^remove\\t0\\tadoption-storage-.*\\.imported\\t', when: 'after', pattern: '^sync\\t0$' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-storage-${opId}.imported`)), false);
          assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${opId}P[a-f0-9]{64}$`));
          assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${opId}.json`)), false);
          const foreignStagePath = join(dirname(marker), 'admission-closed.staged-0-0');
          writeFileSync(foreignStagePath, 'foreign', { mode: 0o600 });
          chownSync(foreignStagePath, inst.control.uid, inst.control.gid);
          try {
            const rejectedForeign = runCli(opId, legacyRoot);
            assert.equal(rejectedForeign.status, 1);
            assert.equal(rejectedForeign.stderr.trim(), 'principal_metadata');
            assert.equal(existsSync(foreignStagePath), true, 'unmatched stage name must be preserved');
          } finally {
            rmSync(foreignStagePath, { force: true });
          }
        },
      });
      exerciseBoundary({
        name: 'between-terminal-marker-and-handoff',
        cut: { when: 'before', pattern: '^write\\t0\\tadoption-outcome-' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${opId}A[a-f0-9]{64}$`));
          assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${opId}.json`)), false);
          assertTerminalRejectsRuntimeDrift(opId, () => runCli(opId, legacyRoot), dataCacheDir);
        },
      });
      exerciseBoundary({
        name: 'inside-handoff-staged',
        cut: { when: 'after', pattern: '^write\\t0\\tadoption-outcome-.*\\.staged\\t' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${opId}A[a-f0-9]{64}$`));
          assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${opId}.staged`)), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${opId}.json`)), false);
        },
      });

      // 5g-bis. Terminal handoff shortcut must revalidate storage, bootstrap-cache, and certification
      // without reimporting or rebuilding; missing/tampered caches fail closed with admission closed.
      {
        const termOp = randomUUID();
        resetTargetState(termOp);
        writeFileSync(cutFile, JSON.stringify({ when: 'after', pattern: '^write\\t0\\tadoption-outcome-.*\\.staged\\t' }),
          { mode: 0o600 });
        chownSync(cutFile, inst.control.uid, inst.control.gid);
        const termCut = runCli(termOp, legacyRoot);
        rmSync(cutFile, { force: true });
        assert.notEqual(termCut.status, 0);
        const expectedMarker = readFileSync(marker, 'utf8');
        assert.match(expectedMarker, new RegExp(`^A${termOp}A[a-f0-9]{64}$`));
        const termInodes = {
          storage: statSync(storage).ino,
          cacheDir: statSync(cacheDir).ino,
          cacheFiles: snapshotCaches(),
        };
        const assertNoReimportOrRebuild = () => {
          const cmds = commands();
          assert.equal(cmds.some(([cmd, , target]) =>
            cmd === 'mkdir' && (target === 'build' || target.startsWith('adoption-build-') || target.startsWith('adoption-cache-') || target.startsWith('adoption-storage-'))), false);
        };
        const assertTerminalRejected = (code, label) => {
          forget();
          const res = runCli(termOp, legacyRoot);
          assert.equal(res.status, 1, `${label}: expected exit 1`);
          assert.equal(res.stderr.trim(), code, label);
          assert.equal(readFileSync(marker, 'utf8'), expectedMarker, `${label}: admission must stay closed`);
          assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${termOp}.json`)), false, label);
          assertNoReimportOrRebuild();
        };

        const savedTermCacheDir = join(d.runtime_root, 'fixture-term-cache-aside');
        renameSync(cacheDir, savedTermCacheDir);
        try { assertTerminalRejected('adoption_cache_uncertain', 'terminal shortcut missing bootstrap-cache'); }
        finally { renameSync(savedTermCacheDir, cacheDir); }

        const termRoutesPath = join(cacheDir, 'routes-v7.php');
        const savedTermRoutes = readFileSync(termRoutesPath);
        rmSync(termRoutesPath);
        try { assertTerminalRejected('adoption_cache_uncertain', 'terminal shortcut missing routes-v7.php'); }
        finally {
          writeFileSync(termRoutesPath, savedTermRoutes, { mode: 0o640 });
          chownSync(termRoutesPath, inst.control.uid, inst.runtime.gid);
        }

        const termConfigPath = join(cacheDir, 'config.php');
        const savedTermConfig = readFileSync(termConfigPath);
        writeFileSync(termConfigPath, '<?php return ["tampered" => true];', { mode: 0o640 });
        chownSync(termConfigPath, inst.control.uid, inst.runtime.gid);
        try { assertTerminalRejected('adoption_cache_uncertain', 'terminal shortcut tampered config.php'); }
        finally {
          writeFileSync(termConfigPath, savedTermConfig, { mode: 0o640 });
          chownSync(termConfigPath, inst.control.uid, inst.runtime.gid);
        }

        const savedTermStorage = join(d.runtime_root, 'fixture-term-storage-aside');
        renameSync(storage, savedTermStorage);
        try { assertTerminalRejected('adoption_storage_uncertain', 'terminal shortcut missing storage'); }
        finally { renameSync(savedTermStorage, storage); }

        const termCoreGit = (...args) => fx.admin('/usr/sbin/runuser', '-u', inst.control.user, '--', '/bin/sh', '-ec',
          'umask 0022; exec /usr/bin/git "$@"', 'fixture', '-C', coreDirectory, ...args);
        const termHttpEntry = join(inst.checkout, 'apps/apollo/deployment-http.php');
        const savedTermHttpEntry = readFileSync(termHttpEntry, 'utf8');
        writeFileSync(termHttpEntry, `${savedTermHttpEntry}\n// dirty terminal release drift\n`);
        chownSync(termHttpEntry, inst.control.uid, inst.control.gid);
        chmodSync(termHttpEntry, 0o644);
        try { assertTerminalRejected('adoption_cache_uncertain', 'terminal shortcut dirty release checkout'); }
        finally {
          writeFileSync(termHttpEntry, savedTermHttpEntry);
          chownSync(termHttpEntry, inst.control.uid, inst.control.gid);
          chmodSync(termHttpEntry, 0o644);
        }

        termCoreGit('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test',
          'commit', '--allow-empty', '-qm', 'Wrong terminal Core revision');
        try { assertTerminalRejected('adoption_cache_uncertain', 'terminal shortcut wrong Core revision'); }
        finally { termCoreGit('reset', '--soft', pin); }

        const termComposerPath = join(coreDirectory, 'composer.json');
        const savedTermComposer = readFileSync(termComposerPath, 'utf8');
        writeFileSync(termComposerPath, `${savedTermComposer}\n`);
        chownSync(termComposerPath, inst.control.uid, inst.control.gid);
        chmodSync(termComposerPath, 0o644);
        try { assertTerminalRejected('adoption_cache_uncertain', 'terminal shortcut unapproved Core composition'); }
        finally {
          writeFileSync(termComposerPath, savedTermComposer);
          chownSync(termComposerPath, inst.control.uid, inst.control.gid);
          chmodSync(termComposerPath, 0o644);
        }

        const termManifestPath = join(d.custody_root, `adoption-cache-build-${termOp}.json`);
        const termCertPath = join(d.custody_root, `adoption-certified-${termOp}.json`);
        const savedTermManifest = readFileSync(termManifestPath);
        const savedTermCert = readFileSync(termCertPath);
        const forgedManifest = Buffer.from(JSON.stringify({
          ...JSON.parse(savedTermManifest.toString('utf8')),
          source_fingerprint: '0'.repeat(64),
        }), 'utf8');
        const forgedCert = Buffer.from(JSON.stringify({
          ...JSON.parse(savedTermCert.toString('utf8')),
          cache_manifest_sha256: createHash('sha256').update(forgedManifest).digest('hex'),
        }), 'utf8');
        writeFileSync(termManifestPath, forgedManifest, { mode: 0o600 });
        chownSync(termManifestPath, inst.control.uid, inst.control.gid);
        writeFileSync(termCertPath, forgedCert, { mode: 0o600 });
        chownSync(termCertPath, inst.control.uid, inst.control.gid);
        try { assertTerminalRejected('adoption_cache_uncertain', 'terminal shortcut source_fingerprint mismatch'); }
        finally {
          writeFileSync(termManifestPath, savedTermManifest, { mode: 0o600 });
          chownSync(termManifestPath, inst.control.uid, inst.control.gid);
          writeFileSync(termCertPath, savedTermCert, { mode: 0o600 });
          chownSync(termCertPath, inst.control.uid, inst.control.gid);
        }

        termInodes.cacheFiles['routes-v7.php'] = {
          ino: Number(statSync(termRoutesPath, { bigint: true }).ino),
          mtimeNs: statSync(termRoutesPath, { bigint: true }).mtimeNs,
        };
        termInodes.cacheFiles['config.php'] = {
          ino: Number(statSync(termConfigPath, { bigint: true }).ino),
          mtimeNs: statSync(termConfigPath, { bigint: true }).mtimeNs,
        };
        forget();
        const termCompleted = assertAdopted(termOp, runCli(termOp, legacyRoot), termInodes);
        assertNoReimportOrRebuild();

        // Completed terminal replay (admission open) must also fail closed and keep admission closed on release/Core drift.
        writeFileSync(termHttpEntry, `${savedTermHttpEntry}\n// dirty completed replay drift\n`);
        chownSync(termHttpEntry, inst.control.uid, inst.control.gid);
        chmodSync(termHttpEntry, 0o644);
        try {
          forget();
          const dirtyReplay = runCli(termOp, legacyRoot);
          assert.equal(dirtyReplay.status, 1, 'completed replay dirty checkout: expected failure');
          assert.equal(dirtyReplay.stderr.trim(), 'adoption_cache_uncertain');
          assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${termOp}P[a-f0-9]{64}$`));
          assertNoReimportOrRebuild();
        } finally {
          writeFileSync(termHttpEntry, savedTermHttpEntry);
          chownSync(termHttpEntry, inst.control.uid, inst.control.gid);
          chmodSync(termHttpEntry, 0o644);
        }
        assert.deepEqual(assertAdopted(termOp, runCli(termOp, legacyRoot), termInodes), termCompleted);

        writeFileSync(termComposerPath, `${savedTermComposer}\n`);
        chownSync(termComposerPath, inst.control.uid, inst.control.gid);
        chmodSync(termComposerPath, 0o644);
        try {
          forget();
          const coreReplay = runCli(termOp, legacyRoot);
          assert.equal(coreReplay.status, 1, 'completed replay Core drift: expected failure');
          assert.equal(coreReplay.stderr.trim(), 'adoption_cache_uncertain');
          assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${termOp}P[a-f0-9]{64}$`));
          assertNoReimportOrRebuild();
        } finally {
          writeFileSync(termComposerPath, savedTermComposer);
          chownSync(termComposerPath, inst.control.uid, inst.control.gid);
          chmodSync(termComposerPath, 0o644);
        }
        assert.deepEqual(assertAdopted(termOp, runCli(termOp, legacyRoot), termInodes), termCompleted);
        assertCompletedReplayRejectsRuntimeDrift(termOp, () => runCli(termOp, legacyRoot), dataCacheDir, termCompleted);
      }

      // 5h. Negative control: certification failure must NOT acknowledge or delete .imported.
      const certFailOp = randomUUID();
      resetTargetState(certFailOp);
      const cacheDecoy = join(d.custody_root, 'decoy');
      writeFileSync(cacheDecoy, 'decoy', { mode: 0o644 });
      chownSync(cacheDecoy, inst.control.uid, inst.control.gid);
      try {
        const failedCert = runCli(certFailOp, legacyRoot);
        assert.equal(failedCert.status, 1, failedCert.stderr);
        assert.equal(failedCert.stderr.trim(), 'principal_metadata');
        assert.equal(existsSync(join(d.custody_root, `adoption-certified-${certFailOp}.json`)), false);
        assert.equal(existsSync(join(d.custody_root, `adoption-storage-${certFailOp}.imported`)), true,
          'Import receipt must remain intact when certification fails');
        assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${certFailOp}P[a-f0-9]{64}$`));
      } finally {
        rmSync(cacheDecoy, { force: true });
      }
      const publishedIno = statSync(storage).ino;
      assertAdopted(certFailOp, runCli(certFailOp, legacyRoot), { storage: publishedIno });

      // Negative control: empty FINAL records (not owned temporaries) must remain rejected.
      const emptyFinalOp = randomUUID();
      resetTargetState(emptyFinalOp);
      writeFileSync(cutFile, JSON.stringify({ when: 'after', pattern: '^rename\\t0\\tadoption-attempt-stage-' }),
        { mode: 0o600 });
      chownSync(cutFile, inst.control.uid, inst.control.gid);
      const emptyCut = runCli(emptyFinalOp, legacyRoot);
      rmSync(cutFile, { force: true });
      assert.equal(emptyCut.status, 1);
      const attemptPath = join(d.custody_root, `adoption-attempt-${emptyFinalOp}.json`);
      const savedAttempt = readFileSync(attemptPath);
      writeFileSync(attemptPath, '');
      try {
        const rejectedEmpty = runCli(emptyFinalOp, legacyRoot);
        assert.equal(rejectedEmpty.status, 1);
        assert.equal(rejectedEmpty.stderr.trim(), 'adoption_outcome_uncertain');
        assert.equal(existsSync(marker), true);
      } finally {
        writeFileSync(attemptPath, savedAttempt);
      }
      assertAdopted(emptyFinalOp, runCli(emptyFinalOp, legacyRoot));
      console.log('G2 boundary interruptions and post-certification acknowledgement verified');

      // 6. G3 Integrated checkpoint drift checks during the real adoption flow.
      // Pause right after storage publication and before checkpoint creation.
      const g3Op = randomUUID();
      resetTargetState(g3Op);
      writeFileSync(cutFile, JSON.stringify({ when: 'before', pattern: '^write\\t0\\tadoption-checkpoint-stage-' }),
        { mode: 0o600 });
      chownSync(cutFile, inst.control.uid, inst.control.gid);
      const g3Cut = runCli(g3Op, legacyRoot);
      rmSync(cutFile, { force: true });
      assert.equal(g3Cut.status, 1);
      const g3StorageIno = statSync(storage).ino;
      const g3Receipt = join(d.custody_root, `adoption-storage-${g3Op}.imported`);
      const g3Checkpoint = join(d.custody_root, `adoption-checkpoint-${g3Op}.json`);
      const g3Certified = join(d.custody_root, `adoption-certified-${g3Op}.json`);
      const g3Outcome = join(d.custody_root, `adoption-outcome-${g3Op}.json`);
      const assertDriftAborted = (expectedCode, label) => {
        const res = runCli(g3Op, legacyRoot);
        assert.equal(res.status, 1, `${label}: expected failure, got ${res.status}`);
        assert.equal(res.stderr.trim(), expectedCode, label);
        assert.equal(statSync(storage).ino, g3StorageIno, `${label}: storage inode must not change`);
        assert.equal(existsSync(g3Receipt), true, `${label}: import receipt must stay intact`);
        assert.equal(existsSync(g3Checkpoint), false, `${label}: checkpoint must not be written`);
        assert.equal(existsSync(g3Certified), false, `${label}: certification must not be written`);
        assert.equal(existsSync(g3Outcome), false, `${label}: outcome must not be written`);
        assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${g3Op}P[a-f0-9]{64}$`),
          `${label}: admission must stay closed`);
      };

      // 6a. Release drift: dirty checkout file, wrong Core revision, unapproved Core composition.
      const cpSourcePath = join(inst.checkout, 'scripts/platform/adoption/checkpoint.mjs');
      const cpSourceOrig = readFileSync(cpSourcePath, 'utf8');
      writeFileSync(cpSourcePath, `${cpSourceOrig}\n// dirty fixture drift\n`);
      chownSync(cpSourcePath, inst.control.uid, inst.control.gid);
      chmodSync(cpSourcePath, 0o644);
      try { assertDriftAborted('adoption_checkpoint_uncertain', 'Dirty release checkout'); }
      finally {
        writeFileSync(cpSourcePath, cpSourceOrig);
        chownSync(cpSourcePath, inst.control.uid, inst.control.gid);
        chmodSync(cpSourcePath, 0o644);
      }

      const coreGit = (...args) => fx.admin('/usr/sbin/runuser', '-u', inst.control.user, '--', '/bin/sh', '-ec',
        'umask 0022; exec /usr/bin/git "$@"', 'fixture', '-C', coreDirectory, ...args);
      coreGit('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test',
        'commit', '--allow-empty', '-qm', 'Wrong Core revision');
      try { assertDriftAborted('adoption_checkpoint_uncertain', 'Wrong Core revision'); }
      finally { coreGit('reset', '--soft', pin); }

      const composerJson = join(coreDirectory, 'composer.json');
      const originalComposer = readFileSync(composerJson, 'utf8');
      writeFileSync(composerJson, `${originalComposer}\n`);
      chownSync(composerJson, inst.control.uid, inst.control.gid);
      chmodSync(composerJson, 0o644);
      try { assertDriftAborted('adoption_checkpoint_uncertain', 'Unapproved Core composition'); }
      finally {
        writeFileSync(composerJson, originalComposer);
        chownSync(composerJson, inst.control.uid, inst.control.gid);
        chmodSync(composerJson, 0o644);
      }

      // Upgrading to a new release while an attempt is still pending must be refused
      // (both adopt and rollback) without modifying runtime or custody; the operator
      // must finish or roll back with the original pinned release first.
      git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test',
        'commit', '--allow-empty', '-qm', 'Candidate upgrade release');
      const upgradedRelease = git('rev-parse', 'HEAD');
      writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: upgradedRelease }));
      try {
        assertDriftAborted('adoption_context_changed', 'Upgraded release with pending attempt (adopt)');
        const rejectedUpgradeRollback = runRollbackCli(g3Op, legacyRoot);
        assert.equal(rejectedUpgradeRollback.status, 1);
        assert.equal(rejectedUpgradeRollback.stderr.trim(), 'adoption_context_changed');
        assert.equal(statSync(storage).ino, g3StorageIno);
        assert.equal(existsSync(g3Receipt), true);
        assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${g3Op}P[a-f0-9]{64}$`));
      } finally {
        git('reset', '--soft', release);
        fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);
        writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: release }));
      }

      // 6b. Environment drift: unsupported key and DB_PASSWORD change.
      const g3Env = readFileSync(inst.environment, 'utf8');
      writeFileSync(inst.environment, `${g3Env}APP_DEBUG=true\n`);
      try { assertDriftAborted('adoption_sql_not_offline', 'Unsupported environment key'); }
      finally { writeFileSync(inst.environment, g3Env); }

      writeFileSync(inst.environment, g3Env.replace(/^DB_PASSWORD=.+$/m, `DB_PASSWORD=${randomUUID()}`));
      try { assertDriftAborted('adoption_context_changed', 'Environment DB_PASSWORD drift'); }
      finally { writeFileSync(inst.environment, g3Env); }

      // 6c. SQL binding drift: LOGIN role, active SQL session under NOLOGIN, and installation_binding mismatch.
      sql(`ALTER ROLE ${role} LOGIN`);
      try { assertDriftAborted('adoption_sql_not_offline', 'SQL role LOGIN'); }
      finally { sql(`ALTER ROLE ${role} NOLOGIN`); }

      sql(`ALTER ROLE ${role} LOGIN`);
      const pgSession = spawn('/usr/sbin/runuser', ['-u', 'postgres', '--', '/usr/lib/postgresql/16/bin/psql',
        '-X', '-h', join(fx.work, 'pg16'), '-p', String(port), '-U', role, '-d', d.database_name,
        '-c', 'SELECT pg_sleep(45)'], { stdio: 'ignore' });
      const pgSessionExit = once(pgSession, 'exit');
      try {
        for (let attempt = 0; attempt < 100; attempt++) {
          if (sql(`SELECT count(*) FROM pg_stat_activity WHERE usename = '${role}'`).trim() === '1') break;
          await delay(50);
        }
        sql(`ALTER ROLE ${role} NOLOGIN`);
        assert.equal(sql(`SELECT count(*) FROM pg_stat_activity WHERE usename = '${role}'`).trim(), '1');
        assertDriftAborted('adoption_sql_not_offline', 'Active SQL session under NOLOGIN');
      } finally {
        sql(`ALTER ROLE ${role} NOLOGIN`);
        sql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '${role}'`);
        await pgSessionExit;
      }

      const mutateBinding = installation => sql(`
        ALTER TABLE apollo_platform.installation_binding DISABLE TRIGGER immutable_installation_binding;
        UPDATE apollo_platform.installation_binding SET installation_id = '${installation}';
        ALTER TABLE apollo_platform.installation_binding ENABLE TRIGGER immutable_installation_binding;`);
      mutateBinding('00000000-0000-4000-8000-000000000000');
      try { assertDriftAborted('adoption_sql_not_offline', 'SQL installation_binding mismatch'); }
      finally { mutateBinding(d.installation_id); }

      // 6d. Resume cleanly after all drift conditions are cleared.
      fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);
      assertAdopted(g3Op, runCli(g3Op, legacyRoot), { storage: g3StorageIno });
      const savedCp = JSON.parse(readFileSync(g3Checkpoint, 'utf8'));
      assert.equal(savedCp.descriptor.release_sha, release);
      assert.equal(savedCp.binding.runtime_role, role);
      assert.equal(savedCp.binding.installation_id, d.installation_id);
      assert.equal(savedCp.environment_fingerprint, createHash('sha256').update(g3Env).digest('hex'));
      console.log('G3 integrated checkpoint drift checks and clean resumption verified');

      // 7. G4 Protected Laravel cache build, verification, idempotence, and negative checks.
      // 7a. Verify generated PHP caches semantically under the runtime account without leaks.
      const semanticCheck = fx.as(
        inst.runtime,
        '/usr/bin/php',
        '-r',
        [
          '$dir = $argv[1]; $custody = $argv[2]; $storageRoot = $argv[3];',
          '$config = require $dir."/config.php";',
          '$packages = require $dir."/packages.php";',
          '$services = require $dir."/services.php";',
          '$events = require $dir."/events.php";',
          'if (!is_array($config) || !is_array($packages) || !is_array($services) || !is_array($events)) exit(2);',
          'if (($config["view"]["compiled"] ?? null) !== $storageRoot."/framework/views") exit(3);',
          'if (($config["filesystems"]["disks"]["local"]["root"] ?? null) !== $storageRoot."/app/private") exit(4);',
          'if (str_contains(file_get_contents($dir."/config.php"), $custody)) exit(5);',
          'foreach (($services["providers"] ?? []) as $provider) { if (str_contains($provider, "AdminPanelProvider") || str_contains($provider, "CustomerPanelProvider")) exit(6); }',
          '$routes = file_get_contents($dir."/routes-v7.php");',
          'if (!str_contains($routes, "SessionController@show")) exit(7);',
        ].join(' '),
        cacheDir,
        d.custody_root,
        storage,
      );
      assert.equal(semanticCheck.status, 0, semanticCheck.stderr);

      // 7b. Interruptions around cache build & publish must resume cleanly without regeneration or republication.
      exerciseBoundary({
        name: 'before-cache-build-manifest',
        cut: { when: 'before', pattern: '^write\\t\\d+\\tadoption-cache-build-stage-' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-cache-build-${opId}.json`)), false);
          assert.equal(existsSync(cacheDir), false);
        },
      });
      exerciseBoundary({
        name: 'between-cache-build-and-publish',
        cut: { when: 'after', pattern: '^rename\\t\\d+\\tadoption-cache-build-stage-' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-cache-build-${opId}.json`)), true);
          assert.equal(existsSync(join(d.custody_root, buildWorkspaceName(opId), 'bootstrap-cache/config.php')), true);
          assert.equal(existsSync(cacheDir), false);
        },
      });
      {
        const legacyPendingOp = randomUUID();
        resetTargetState(legacyPendingOp);
        writeFileSync(cutFile, JSON.stringify({ when: 'after', pattern: '^rename\\t\\d+\\tadoption-cache-build-stage-' }),
          { mode: 0o600 });
        chownSync(cutFile, inst.control.uid, inst.control.gid);
        const cutLegacy = runCli(legacyPendingOp, legacyRoot);
        rmSync(cutFile, { force: true });
        assert.notEqual(cutLegacy.status, 0);

        const wsName = buildWorkspaceName(legacyPendingOp);
        const wsPath = join(d.custody_root, wsName);
        const wsPinPath = join(d.custody_root, `${wsName}.json`);
        const legacyBuildDir = join(d.custody_root, 'build');
        const legacyBuildCacheDir = join(legacyBuildDir, 'bootstrap-cache');
        const legacyTmpDir = join(d.custody_root, 'tmp');
        mkdirSync(legacyBuildDir, { mode: 0o700 });
        chownSync(legacyBuildDir, inst.control.uid, inst.control.gid);
        renameSync(join(wsPath, 'bootstrap-cache'), legacyBuildCacheDir);
        if (existsSync(join(wsPath, 'tmp'))) renameSync(join(wsPath, 'tmp'), legacyTmpDir);
        else {
          mkdirSync(legacyTmpDir, { mode: 0o700 });
          chownSync(legacyTmpDir, inst.control.uid, inst.control.gid);
        }
        rmSync(wsPath, { recursive: true, force: true });
        rmSync(wsPinPath, { force: true });

        const legacyConfig = join(legacyBuildCacheDir, 'config.php');
        const legacyTmpNote = join(legacyTmpDir, 'legacy-pending-note');
        writeFileSync(legacyTmpNote, 'legacy build temp', { mode: 0o600 });
        chownSync(legacyTmpNote, inst.control.uid, inst.control.gid);

        const beforeLegacy = {
          marker: readFileSync(marker, 'utf8'),
          storageIno: statSync(storage).ino,
          manifestIno: statSync(join(d.custody_root, `adoption-cache-build-${legacyPendingOp}.json`)).ino,
          buildCacheIno: statSync(legacyBuildCacheDir).ino,
          buildConfigIno: statSync(legacyConfig).ino,
          tmpIno: statSync(legacyTmpDir).ino,
          tmpNoteIno: statSync(legacyTmpNote).ino,
        };
        const rejectedLegacyResume = runCli(legacyPendingOp, legacyRoot);
        assert.equal(rejectedLegacyResume.status, 1, 'updated controller must refuse pre-workspace pending build');
        assert.equal(rejectedLegacyResume.stderr.trim(), 'adoption_cache_uncertain');
        assert.equal(existsSync(cacheDir), false);
        assert.equal(existsSync(wsPath), false);
        assert.equal(existsSync(wsPinPath), false);
        assert.equal(readFileSync(marker, 'utf8'), beforeLegacy.marker);
        assert.equal(statSync(storage).ino, beforeLegacy.storageIno);
        assert.equal(statSync(join(d.custody_root, `adoption-cache-build-${legacyPendingOp}.json`)).ino, beforeLegacy.manifestIno);
        assert.equal(statSync(legacyBuildCacheDir).ino, beforeLegacy.buildCacheIno);
        assert.equal(statSync(legacyConfig).ino, beforeLegacy.buildConfigIno);
        assert.equal(statSync(legacyTmpDir).ino, beforeLegacy.tmpIno);
        assert.equal(statSync(legacyTmpNote).ino, beforeLegacy.tmpNoteIno);
        assert.equal(readFileSync(legacyTmpNote, 'utf8'), 'legacy build temp');
        resetTargetState(legacyPendingOp);
      }
      if (injected) {
        exerciseBoundary({
          name: 'sanitized-cache-publish-directory-created',
          inject: opId => ({
            spec: 'directory-created:!',
            requireFile: join(d.custody_root, `adoption-cache-build-${opId}.json`),
          }),
          expectPublished: true,
          verifyMidState: opId => {
            assert.equal(existsSync(join(d.custody_root, `adoption-cache-${opId}`)), true);
            assert.equal(existsSync(cacheDir), false);
          },
        });
      } else {
        exerciseBoundary({
          name: 'inside-cache-publish-staged-file',
          cut: { when: 'after', pattern: '^write\\t\\d+\\t\\.writing\\t' },
          expectPublished: true,
          verifyMidState: opId => {
            assert.equal(existsSync(join(d.custody_root, `adoption-cache-${opId}`)), true);
            assert.equal(existsSync(cacheDir), false);
          },
        });
      }
      const assertCacheResumeSynced = (cmds, opId) => {
        const cacheDirIdx = cmds.findIndex(([cmd, parent, target]) =>
          cmd === 'dir' && parent === '1' && target === 'bootstrap-cache');
        assert.notEqual(cacheDirIdx, -1, 'Expected build-caches resume to open published bootstrap-cache');
        const manifestFlushIdx = cmds.findIndex(([cmd, parent, target], idx) =>
          idx > cacheDirIdx && cmd === 'flush' && parent === '0' && target === `adoption-cache-build-${opId}.json`);
        assert.notEqual(manifestFlushIdx, -1, 'Expected build-caches resume to flush cache manifest');
        const withinBuildVerify = cmds.slice(cacheDirIdx, manifestFlushIdx);
        assert.equal(withinBuildVerify.some(([cmd, dir]) => cmd === 'sync' && dir === '3'), true,
          'Expected build-caches resume to sync published bootstrap-cache dir');
        assert.equal(withinBuildVerify.some(([cmd, dir]) => cmd === 'sync' && dir === '1'), true,
          'Expected build-caches resume to sync runtime_root parent');
      };
      if (injected) {
        const cacheRenameFifo = join(traceDir, 'hook-cache-rename');
        exerciseBoundary({
          name: 'sanitized-cache-publish-rename-moved',
          inject: opId => ({
            spec: `rename-moved:${cacheRenameFifo}`,
            fifoPrefix: cacheRenameFifo,
            armBeforePattern: '^rename\\t0\\tadoption-cache-.*\\t1\\tbootstrap-cache$',
            requireFile: join(d.custody_root, `adoption-cache-build-${opId}.json`),
          }),
          expectPublished: true,
          verifyMidState: opId => {
            assert.equal(existsSync(cacheDir), true);
            assert.equal(existsSync(join(d.custody_root, `adoption-certified-${opId}.json`)), false);
          },
          assertResumeCommands: assertCacheResumeSynced,
        });
      }
      exerciseBoundary({
        name: 'between-cache-publish-and-cert',
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-cache-.*\\t1\\tbootstrap-cache$' },
        expectPublished: true,
        verifyMidState: opId => {
          assert.equal(existsSync(cacheDir), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-certified-${opId}.json`)), false);
        },
        assertResumeCommands: assertCacheResumeSynced,
      });

      // 7c. Negative G4 tests: missing, extra, altered, wrong-release, or wrong-environment caches abort closed.
      const g4Op = randomUUID();
      resetTargetState(g4Op);
      const assertForeignBuildIntact = seedForeignBuildDirectories();
      writeFileSync(cutFile, JSON.stringify({ when: 'after', pattern: '^rename\\t\\d+\\tadoption-cache-build-stage-' }),
        { mode: 0o600 });
      chownSync(cutFile, inst.control.uid, inst.control.gid);
      const g4PrePubCut = runCli(g4Op, legacyRoot);
      rmSync(cutFile, { force: true });
      assert.equal(g4PrePubCut.status, 1);

      const g4BuildDir = join(d.custody_root, buildWorkspaceName(g4Op), 'bootstrap-cache');
      const g4ManifestPath = join(d.custody_root, `adoption-cache-build-${g4Op}.json`);
      assertForeignBuildIntact();
      // An unpinned collision on adoption-build-<id> must fail closed without touching it.
      const unpinnedOp = randomUUID();
      resetTargetState(unpinnedOp);
      const unpinnedDir = join(d.custody_root, buildWorkspaceName(unpinnedOp));
      const unpinnedNote = join(unpinnedDir, 'foreign-collision');
      mkdirSync(unpinnedDir, { mode: 0o700 });
      chownSync(unpinnedDir, inst.control.uid, inst.control.gid);
      writeFileSync(unpinnedNote, 'do not delete', { mode: 0o600 });
      chownSync(unpinnedNote, inst.control.uid, inst.control.gid);
      const unpinnedDirIno = statSync(unpinnedDir).ino;
      const unpinnedNoteIno = statSync(unpinnedNote).ino;
      const unpinnedBuildRes = runCli(unpinnedOp, legacyRoot);
      assert.equal(unpinnedBuildRes.status, 1);
      assert.equal(unpinnedBuildRes.stderr.trim(), 'adoption_cache_uncertain');
      assert.equal(readFileSync(unpinnedNote, 'utf8'), 'do not delete');
      assert.equal(statSync(unpinnedNote).ino, unpinnedNoteIno);
      assert.equal(statSync(unpinnedDir).ino, unpinnedDirIno);
      const unpinnedRbRes = runRollbackCli(unpinnedOp, legacyRoot);
      assert.equal(unpinnedRbRes.status, 0, unpinnedRbRes.stderr);
      assert.equal(readFileSync(unpinnedNote, 'utf8'), 'do not delete');
      assert.equal(statSync(unpinnedNote).ino, unpinnedNoteIno);
      assert.equal(statSync(unpinnedDir).ino, unpinnedDirIno);
      rmSync(unpinnedDir, { recursive: true, force: true });
      resetTargetState(g4Op);
      const assertForeignBuildIntact2 = seedForeignBuildDirectories();
      writeFileSync(cutFile, JSON.stringify({ when: 'after', pattern: '^rename\\t\\d+\\tadoption-cache-build-stage-' }),
        { mode: 0o600 });
      chownSync(cutFile, inst.control.uid, inst.control.gid);
      const g4PrePubCut2 = runCli(g4Op, legacyRoot);
      rmSync(cutFile, { force: true });
      assert.equal(g4PrePubCut2.status, 1);
      assertForeignBuildIntact2();
      const savedG4Manifest = readFileSync(g4ManifestPath);
      const assertPrePublishRejected = label => {
        const res = runCli(g4Op, legacyRoot);
        assert.equal(res.status, 1, `${label}: expected failure`);
        assert.equal(res.stderr.trim(), 'adoption_cache_uncertain', label);
        assert.equal(existsSync(cacheDir), false, `${label}: must not publish bootstrap-cache`);
        assert.equal(existsSync(join(d.custody_root, `adoption-certified-${g4Op}.json`)), false, label);
      };

      const savedEvents = readFileSync(join(g4BuildDir, 'events.php'));
      rmSync(join(g4BuildDir, 'events.php'));
      try { assertPrePublishRejected('missing built cache'); }
      finally {
        writeFileSync(join(g4BuildDir, 'events.php'), savedEvents, { mode: 0o600 });
        chownSync(join(g4BuildDir, 'events.php'), inst.control.uid, inst.control.gid);
      }

      const extraBuilt = join(g4BuildDir, 'extra.php');
      writeFileSync(extraBuilt, '<?php return [];', { mode: 0o600 });
      chownSync(extraBuilt, inst.control.uid, inst.control.gid);
      try { assertPrePublishRejected('extra built cache'); }
      finally { rmSync(extraBuilt, { force: true }); }

      const savedConfig = readFileSync(join(g4BuildDir, 'config.php'));
      writeFileSync(join(g4BuildDir, 'config.php'), '<?php return ["tampered" => true];', { mode: 0o600 });
      chownSync(join(g4BuildDir, 'config.php'), inst.control.uid, inst.control.gid);
      try { assertPrePublishRejected('altered built cache'); }
      finally {
        writeFileSync(join(g4BuildDir, 'config.php'), savedConfig, { mode: 0o600 });
        chownSync(join(g4BuildDir, 'config.php'), inst.control.uid, inst.control.gid);
      }

      const parsedG4Manifest = JSON.parse(savedG4Manifest.toString('utf8'));
      writeFileSync(g4ManifestPath, JSON.stringify({ ...parsedG4Manifest, release_sha: gatedRelease }), { mode: 0o600 });
      chownSync(g4ManifestPath, inst.control.uid, inst.control.gid);
      try { assertPrePublishRejected('cache built for another release'); }
      finally {
        writeFileSync(g4ManifestPath, savedG4Manifest, { mode: 0o600 });
        chownSync(g4ManifestPath, inst.control.uid, inst.control.gid);
      }

      writeFileSync(g4ManifestPath, JSON.stringify({ ...parsedG4Manifest, environment_fingerprint: '0'.repeat(64) }),
        { mode: 0o600 });
      chownSync(g4ManifestPath, inst.control.uid, inst.control.gid);
      try { assertPrePublishRejected('cache built for another environment'); }
      finally {
        writeFileSync(g4ManifestPath, savedG4Manifest, { mode: 0o600 });
        chownSync(g4ManifestPath, inst.control.uid, inst.control.gid);
      }

      // Advance g4Op past publish (cut before certification) and verify post-publish tamper detection.
      writeFileSync(cutFile, JSON.stringify({ when: 'after', pattern: '^rename\\t0\\tadoption-cache-.*\\t1\\tbootstrap-cache$' }),
        { mode: 0o600 });
      chownSync(cutFile, inst.control.uid, inst.control.gid);
      const g4PostPubCut = runCli(g4Op, legacyRoot);
      rmSync(cutFile, { force: true });
      assert.equal(g4PostPubCut.status, 1);
      assert.equal(existsSync(cacheDir), true);
      const g4CacheSnap = snapshotCaches();
      const assertPostPublishRejected = label => {
        const res = runCli(g4Op, legacyRoot);
        assert.equal(res.status, 1, `${label}: expected failure`);
        assert.equal(res.stderr.trim(), 'adoption_cache_uncertain', label);
        assert.equal(existsSync(join(d.custody_root, `adoption-certified-${g4Op}.json`)), false, label);
        assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${g4Op}.json`)), false, label);
      };

      const savedPubRoutes = readFileSync(join(cacheDir, 'routes-v7.php'));
      rmSync(join(cacheDir, 'routes-v7.php'));
      try { assertPostPublishRejected('missing published cache'); }
      finally {
        writeFileSync(join(cacheDir, 'routes-v7.php'), savedPubRoutes, { mode: 0o640 });
        chownSync(join(cacheDir, 'routes-v7.php'), inst.control.uid, inst.runtime.gid);
      }

      const extraPub = join(cacheDir, 'extra.php');
      writeFileSync(extraPub, '<?php return [];', { mode: 0o640 });
      chownSync(extraPub, inst.control.uid, inst.runtime.gid);
      try { assertPostPublishRejected('extra published cache'); }
      finally { rmSync(extraPub, { force: true }); }

      writeFileSync(join(cacheDir, 'routes-v7.php'), '<?php // tampered', { mode: 0o640 });
      chownSync(join(cacheDir, 'routes-v7.php'), inst.control.uid, inst.runtime.gid);
      try { assertPostPublishRejected('altered published cache'); }
      finally {
        writeFileSync(join(cacheDir, 'routes-v7.php'), savedPubRoutes, { mode: 0o640 });
        chownSync(join(cacheDir, 'routes-v7.php'), inst.control.uid, inst.runtime.gid);
      }

      // Restoring untouched files preserves original file inodes/mtimes; snapshot updated mtimeNs for routes-v7.php.
      g4CacheSnap['routes-v7.php'] = {
        ino: Number(statSync(join(cacheDir, 'routes-v7.php'), { bigint: true }).ino),
        mtimeNs: statSync(join(cacheDir, 'routes-v7.php'), { bigint: true }).mtimeNs,
      };
      forget();
      assertAdopted(g4Op, runCli(g4Op, legacyRoot), { cacheFiles: g4CacheSnap });
      assert.equal(commands().some(([cmd, , target]) =>
        cmd === 'mkdir' && target === `adoption-cache-${g4Op}`), false);

      // 7d. R172d-2: PHP child inherits the custody lock fd so killing the Node coordinator
      // while PHP is alive keeps the lock held against retry and rollback until PHP exits.
      {
        const lockFifoDir = mkdtempSync('/var/tmp/apollo-php-lock-');
        chownSync(lockFifoDir, inst.control.uid, inst.control.gid);
        chmodSync(lockFifoDir, 0o700);
        const readyFifo = join(lockFifoDir, 'ready.fifo');
        const releaseFifo = join(lockFifoDir, 'release.fifo');
        fx.admin('/usr/bin/mkfifo', '-m', '600', readyFifo);
        fx.admin('/usr/bin/mkfifo', '-m', '600', releaseFifo);
        chownSync(readyFifo, inst.control.uid, inst.control.gid);
        chownSync(releaseFifo, inst.control.uid, inst.control.gid);
        const cacheBuildPhpPath = join(inst.checkout, 'apps/apollo/cache-build.php');
        const originalCacheBuildPhp = readFileSync(cacheBuildPhpPath, 'utf8');
        const hookMarker = '$bootstrap = RuntimeBootstrap::attachCacheBuild($app, $runtimeJson, $buildStorage, $cacheDirectory);';
        const hookedPhp = originalCacheBuildPhp.replace(
          hookMarker,
          `${hookMarker}\n    if ($mode === 'build' && file_exists(${JSON.stringify(readyFifo)}) && file_exists(${JSON.stringify(releaseFifo)})) {\n        file_put_contents(${JSON.stringify(readyFifo)}, 'x');\n        file_get_contents(${JSON.stringify(releaseFifo)});\n    }`,
        );
        assert.notEqual(hookedPhp, originalCacheBuildPhp);
        let phpPid = null;
        const readyFd = openSync(readyFifo, constants.O_RDONLY | constants.O_NONBLOCK);
        try {
          writeFileSync(cacheBuildPhpPath, hookedPhp);
          fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);
          git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test',
            'commit', '-am', 'Fixture PHP lock rendezvous');
          const lockRelease = git('rev-parse', 'HEAD');
          writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: lockRelease }));
          const lockOp = randomUUID();
          resetTargetState(lockOp);

          const coordinator = spawn('/usr/sbin/runuser', [
            '-u', inst.control.user, '--', process.execPath, cliPath,
            'adopt', inst.descriptorPath, controlFile, lockOp, legacyRoot,
          ], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'] });
          const coordinatorClosed = once(coordinator, 'close');

          const buf = Buffer.alloc(1);
          let ready = false;
          for (let i = 0; i < 600; i++) {
            if (coordinator.exitCode !== null) break;
            try {
              if (readSync(readyFd, buf, 0, 1, null) === 1) { ready = true; break; }
            } catch (error) {
              if (error?.code !== 'EAGAIN') throw error;
            }
            await delay(50);
          }
          assert.equal(ready, true, 'PHP cache-build did not reach rendezvous');

          const nodePids = spawnSync('/usr/bin/pgrep', ['-u', inst.control.user, '-f', lockOp], { encoding: 'utf8' })
            .stdout.trim().split('\n').filter(Boolean).map(Number);
          const phpPids = spawnSync('/usr/bin/pgrep', ['-u', inst.control.user, '-f', 'apps/apollo/cache-build.php'], { encoding: 'utf8' })
            .stdout.trim().split('\n').filter(Boolean).map(Number);
          assert.equal(nodePids.length, 1, `Expected 1 coordinator node pid, got ${JSON.stringify(nodePids)}`);
          assert.equal(phpPids.length, 1, `Expected 1 cache-build php pid, got ${JSON.stringify(phpPids)}`);
          const nodePid = nodePids[0];
          phpPid = phpPids[0];
          assert.notEqual(nodePid, phpPid);

          process.kill(nodePid, 'SIGKILL');
          await coordinatorClosed;

          // PHP is still alive and must keep holding the custody lock until it finishes.
          process.kill(phpPid, 0);
          const retryLocked = runCli(lockOp, legacyRoot);
          assert.equal(retryLocked.status, 1, 'Retry must fail while PHP still holds custody lock');
          assert.equal(retryLocked.stderr.trim(), 'custody_locked');
          const rollbackLocked = runRollbackCli(lockOp, legacyRoot);
          assert.equal(rollbackLocked.status, 1, 'Rollback must fail while PHP still holds custody lock');
          assert.equal(rollbackLocked.stderr.trim(), 'custody_locked');

          // Release PHP and wait for it to exit; lock must then be free.
          const releaseFd = openSync(releaseFifo, constants.O_WRONLY);
          closeSync(releaseFd);
          for (let i = 0; i < 300; i++) {
            try { process.kill(phpPid, 0); } catch { break; }
            await delay(50);
          }
          assert.throws(() => process.kill(phpPid, 0), { code: 'ESRCH' });
          phpPid = null;
          rmSync(lockFifoDir, { recursive: true, force: true });

          const resumedAfterPhp = runCli(lockOp, legacyRoot);
          assert.equal(resumedAfterPhp.status, 0, resumedAfterPhp.stderr);
          assert.equal(JSON.parse(resumedAfterPhp.stdout).status, 'adopted-offline');
          assert.equal(JSON.parse(resumedAfterPhp.stdout).release_sha, lockRelease);
        } finally {
          closeSync(readyFd);
          if (phpPid !== null) {
            try { process.kill(phpPid, 'SIGKILL'); } catch {}
          }
          rmSync(lockFifoDir, { recursive: true, force: true });
          git('reset', '--hard', release);
          fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);
          writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: release }));
        }
      }

      // 7e. Kill PHP after Laravel writes packages.php/services.php (mode 0700 under umask 0077)
      // and before cache-build.php normalizes them to 0600: retry cleans up 0700 files in
      // the verified build workspace while still rejecting non-private modes (e.g. 0644).
      {
        const normFifoDir = mkdtempSync('/var/tmp/apollo-php-0700-');
        chownSync(normFifoDir, inst.control.uid, inst.control.gid);
        chmodSync(normFifoDir, 0o700);
        const readyFifo = join(normFifoDir, 'ready.fifo');
        const releaseFile = join(normFifoDir, 'release');
        fx.admin('/usr/bin/mkfifo', '-m', '600', readyFifo);
        chownSync(readyFifo, inst.control.uid, inst.control.gid);
        const cacheBuildPhpPath = join(inst.checkout, 'apps/apollo/cache-build.php');
        const originalCacheBuildPhp = readFileSync(cacheBuildPhpPath, 'utf8');
        const normMarker = 'foreach (ExecutableCache::FILES as $name) {';
        const hookedPhp = originalCacheBuildPhp.replace(
          normMarker,
          `if (file_exists(${JSON.stringify(readyFifo)})) {
            file_put_contents(${JSON.stringify(readyFifo)}, 'x');
            while (!file_exists(${JSON.stringify(releaseFile)})) {
                usleep(50000);
                clearstatcache();
            }
        }
        ${normMarker}`,
        );
        assert.notEqual(hookedPhp, originalCacheBuildPhp);
        let phpPid = null;
        let coordinatorClosed;
        const readyFd = openSync(readyFifo, constants.O_RDONLY | constants.O_NONBLOCK);
        try {
          writeFileSync(cacheBuildPhpPath, hookedPhp);
          fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);
          git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test',
            'commit', '-am', 'Fixture PHP pre-chmod rendezvous');
          const preChmodRelease = git('rev-parse', 'HEAD');
          writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: preChmodRelease }));
          const normOp = randomUUID();
          resetTargetState(normOp);

          const coordinator = spawn('/usr/sbin/runuser', [
            '-u', inst.control.user, '--', process.execPath, cliPath,
            'adopt', inst.descriptorPath, controlFile, normOp, legacyRoot,
          ], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'] });
          let stderr = '';
          coordinator.stderr.on('data', chunk => { stderr += chunk; });
          coordinatorClosed = once(coordinator, 'close');

          const buf = Buffer.alloc(1);
          let ready = false;
          // Adoption audits the protected checkout and imports storage before
          // PHP can signal. Allow that work to finish on a contended runner.
          const deadline = performance.now() + 90_000;
          while (performance.now() < deadline && coordinator.exitCode === null && coordinator.signalCode === null) {
            try {
              if (readSync(readyFd, buf, 0, 1, null) === 1) { ready = true; break; }
            } catch (error) {
              if (error?.code !== 'EAGAIN') throw error;
            }
            await delay(50);
          }
          assert.ok(ready, `PHP cache-build did not reach pre-chmod rendezvous: ${stderr.trim() || 'no coordinator diagnostic'}`);

          const phpPids = spawnSync('/usr/bin/pgrep', ['-u', inst.control.user, '-f', 'apps/apollo/cache-build.php'], { encoding: 'utf8' })
            .stdout.trim().split('\n').filter(Boolean).map(Number);
          assert.equal(phpPids.length, 1, `Expected 1 cache-build php pid, got ${JSON.stringify(phpPids)}`);
          phpPid = phpPids[0];

          const packagesPath = join(d.custody_root, buildWorkspaceName(normOp), 'bootstrap-cache/packages.php');
          const servicesPath = join(d.custody_root, buildWorkspaceName(normOp), 'bootstrap-cache/services.php');
          assert.equal(statSync(packagesPath).mode & 0o777, 0o700);
          assert.equal(statSync(servicesPath).mode & 0o777, 0o700);

          process.kill(phpPid, 'SIGKILL');
          const [code] = await coordinatorClosed;
          phpPid = null;
          assert.equal(code, 1);
          assert.equal(stderr.trim(), 'adoption_cache_uncertain');
          assert.equal(statSync(packagesPath).mode & 0o777, 0o700);
          assert.equal(statSync(servicesPath).mode & 0o777, 0o700);
          assert.equal(existsSync(cacheDir), false);

          rmSync(normFifoDir, { recursive: true, force: true });

          // Non-private file in build workspace must still fail closed.
          const strayPublic = join(d.custody_root, buildWorkspaceName(normOp), 'bootstrap-cache/stray-public.php');
          writeFileSync(strayPublic, '<?php return [];', { mode: 0o644 });
          chownSync(strayPublic, inst.control.uid, inst.control.gid);
          chmodSync(strayPublic, 0o644);
          const rejectedNonPrivate = runCli(normOp, legacyRoot);
          assert.equal(rejectedNonPrivate.status, 1);
          assert.equal(rejectedNonPrivate.stderr.trim(), 'adoption_cache_uncertain');
          rmSync(strayPublic, { force: true });

          // Retry with the 0700 packages.php/services.php still present must clean up and complete.
          const resumedNorm = runCli(normOp, legacyRoot);
          assert.equal(resumedNorm.status, 0, resumedNorm.stderr);
          assert.equal(JSON.parse(resumedNorm.stdout).status, 'adopted-offline');
          assert.equal(JSON.parse(resumedNorm.stdout).release_sha, preChmodRelease);
          assert.equal(statSync(join(cacheDir, 'packages.php')).mode & 0o777, 0o640);
          assert.equal(statSync(join(cacheDir, 'services.php')).mode & 0o777, 0o640);
        } finally {
          // On timeout the child may still reach the hook. A regular file
          // lets it finish even when nobody is waiting on the release signal.
          if (phpPid !== null) {
            try { process.kill(phpPid, 'SIGKILL'); } catch {}
          }
          if (coordinatorClosed && existsSync(normFifoDir)) {
            writeFileSync(releaseFile, '');
            await coordinatorClosed;
          }
          closeSync(readyFd);
          rmSync(normFifoDir, { recursive: true, force: true });
          git('reset', '--hard', release);
          fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);
          writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: release }));
        }
      }
      console.log('G4 protected Laravel cache build, verification, and idempotent resumption verified');

      // 8. G5 Integrated rollback from every irreversible stage, journal & admission recovery,
      // interrupted rollback resumption without repeated deletes, clean retry, and negative controls.
      const assertLegacyIntact = () => {
        assert.equal(readFileSync(join(legacyRoot, 'storage/app/private/neighbor.txt'), 'utf8'), 'legacy attachment');
        assert.equal(readFileSync(join(legacyRoot, 'storage/app/public/logo.txt'), 'utf8'), 'public asset');
        assert.equal(readFileSync(join(legacyRoot, 'storage/app/private/CheckPoints/legacy-secret'), 'utf8'),
          'secret checkpoint');
      };
      const assertRolledBack = (opId, res, { expectedJournalIno, expectStorage = true, expectCache = true } = {}) => {
        assert.equal(res.status, 0, res.stderr);
        const receipt = JSON.parse(res.stdout);
        assert.equal(receipt.schema_version, 2);
        assert.equal(receipt.status, 'rolled-back-offline');
        assert.equal(receipt.installation_id, d.installation_id);
        assert.equal(receipt.operation_id, opId);
        assert.equal(receipt.release_sha, release);
        assert.match(receipt.context_digest, /^[a-f0-9]{64}$/);
        assert.equal(existsSync(marker), false, 'Admission must reopen after completed rollback');
        assert.equal(existsSync(storage), false, 'Published runtime storage must be removed by rollback');
        assert.equal(existsSync(cacheDir), false, 'Published bootstrap-cache must be removed by rollback');
        assert.equal(existsSync(join(d.custody_root, buildWorkspaceName(opId))), false);
        assert.equal(existsSync(join(d.custody_root, `${buildWorkspaceName(opId)}.json`)), false);
        for (const prefix of [
          `adoption-storage-${opId}`, `adoption-cache-${opId}`,
          `adoption-checkpoint-${opId}.json`, `adoption-checkpoint-stage-${opId}`,
          `adoption-cache-build-${opId}.json`, `adoption-cache-build-stage-${opId}`,
          `adoption-cache-${opId}.published`, `adoption-cache-${opId}.published-stage`,
          `adoption-certified-${opId}.json`, `adoption-certified-stage-${opId}`,
        ]) {
          assert.equal(existsSync(join(d.custody_root, prefix)), false, `Rollback must clean ${prefix}`);
        }
        const journalFile = join(d.custody_root, `adoption-rollback-${opId}.json`);
        const outcomeFile = join(d.custody_root, `adoption-outcome-${opId}.json`);
        for (const file of [journalFile, outcomeFile]) {
          assert.equal(existsSync(file), true);
          assert.equal(statSync(file).mode & 0o777, 0o600);
          assert.equal(fx.as(inst.runtime, '/usr/bin/test', '-r', file).status, 1);
        }
        const journal = JSON.parse(readFileSync(journalFile, 'utf8'));
        assert.equal(journal.status, 'rolling-back');
        assert.equal(journal.legacy_root, legacyRoot);
        assert.equal(journal.context_digest, receipt.context_digest);
        assert.equal(journal.storage !== null, expectStorage);
        assert.equal(journal.bootstrap_cache !== null, expectCache);
        if (expectedJournalIno !== undefined) assert.equal(statSync(journalFile).ino, expectedJournalIno);
        assert.deepEqual(JSON.parse(readFileSync(outcomeFile, 'utf8')), receipt);
        assert.equal(sql(`SELECT rolcanlogin FROM pg_roles WHERE rolname = '${role}'`).trim(), 'f');
        assertLegacyIntact();
        return receipt;
      };

      const pauseAdoptAt = ({ opId, cut, inject }) => {
        resetTargetState(opId);
        if (inject) {
          const cfg = typeof inject === 'function' ? inject(opId) : { spec: inject };
          writeFileSync(injectFile, JSON.stringify(cfg), { mode: 0o600 });
          chownSync(injectFile, inst.control.uid, inst.control.gid);
        }
        if (cut) {
          writeFileSync(cutFile, JSON.stringify(cut), { mode: 0o600 });
          chownSync(cutFile, inst.control.uid, inst.control.gid);
        }
        const res = runCli(opId, legacyRoot);
        rmSync(injectFile, { force: true });
        rmSync(cutFile, { force: true });
        assert.equal(res.status, 1, 'Expected interrupted adopt step');
        assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${opId}P[a-f0-9]{64}$`));
      };

      // 8a. Rollback from each irreversible stage restores prior clean state and records the journal.
      const rbImportedOp = randomUUID();
      pauseAdoptAt({
        opId: rbImportedOp,
        cut: { when: 'before', pattern: '^write\\t0\\tadoption-checkpoint-stage-' },
      });
      assert.equal(existsSync(join(d.custody_root, `adoption-storage-${rbImportedOp}.imported`)), true);
      assert.equal(existsSync(storage), true);
      assert.equal(existsSync(cacheDir), false);
      const assertForeignBuildIntactRollback = seedForeignBuildDirectories();
      // Unpinned adoption-storage-<id> without .record must fail closed and remain intact.
      const strayStorageStage = join(d.custody_root, `adoption-storage-${rbImportedOp}`);
      const strayStorageNote = join(strayStorageStage, 'operator-note');
      mkdirSync(strayStorageStage, { mode: 0o700 });
      chownSync(strayStorageStage, inst.control.uid, inst.control.gid);
      writeFileSync(strayStorageNote, 'keep-stray-storage', { mode: 0o600 });
      chownSync(strayStorageNote, inst.control.uid, inst.control.gid);
      const strayStorageIno = statSync(strayStorageStage).ino;
      const strayStorageFail = runRollbackCli(rbImportedOp, legacyRoot);
      assert.equal(strayStorageFail.status, 1);
      assert.equal(strayStorageFail.stderr.trim(), 'adoption_storage_uncertain');
      assert.equal(readFileSync(strayStorageNote, 'utf8'), 'keep-stray-storage');
      assert.equal(statSync(strayStorageStage).ino, strayStorageIno);
      rmSync(strayStorageStage, { recursive: true, force: true });
      assertRolledBack(rbImportedOp, runRollbackCli(rbImportedOp, legacyRoot),
        { expectStorage: true, expectCache: false });
      assertForeignBuildIntactRollback();

      // Rollback after interrupted import staging (with valid .record) removes owned staging.
      const rbStagedImportOp = randomUUID();
      pauseAdoptAt({
        opId: rbStagedImportOp,
        cut: { when: 'after', pattern: '^mkdir\\t0\\tadoption-storage-' },
      });
      assert.equal(existsSync(join(d.custody_root, `adoption-storage-${rbStagedImportOp}`)), true);
      assert.equal(existsSync(join(d.custody_root, `adoption-storage-${rbStagedImportOp}.record`)), true);
      assertRolledBack(rbStagedImportOp, runRollbackCli(rbStagedImportOp, legacyRoot),
        { expectStorage: false, expectCache: false });

      const rbCheckpointCachesOp = randomUUID();
      pauseAdoptAt({
        opId: rbCheckpointCachesOp,
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-cache-.*\\t1\\tbootstrap-cache$' },
      });
      assert.equal(existsSync(join(d.custody_root, `adoption-checkpoint-${rbCheckpointCachesOp}.json`)), true);
      assert.equal(existsSync(cacheDir), true);
      assertRolledBack(rbCheckpointCachesOp, runRollbackCli(rbCheckpointCachesOp, legacyRoot),
        { expectStorage: true, expectCache: true });

      const rbCertifiedOp = randomUUID();
      pauseAdoptAt({
        opId: rbCertifiedOp,
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-certified-stage-' },
      });
      assert.equal(existsSync(join(d.custody_root, `adoption-certified-${rbCertifiedOp}.json`)), true);
      assert.equal(existsSync(join(d.custody_root, `adoption-storage-${rbCertifiedOp}.imported`)), true);
      assertRolledBack(rbCertifiedOp, runRollbackCli(rbCertifiedOp, legacyRoot),
        { expectStorage: true, expectCache: true });

      const rbAckedOp = randomUUID();
      pauseAdoptAt({
        opId: rbAckedOp,
        ...(injected
          ? {
              inject: opId => ({
                spec: 'remove-unlinked:!',
                requireFile: join(d.custody_root, `adoption-certified-${opId}.json`),
              }),
            }
          : { cut: { when: 'after', pattern: '^remove\\t0\\tadoption-storage-.*\\.imported\\t' } }),
      });
      assert.equal(existsSync(join(d.custody_root, `adoption-storage-${rbAckedOp}.imported`)), false);
      assert.equal(existsSync(join(d.custody_root, `adoption-certified-${rbAckedOp}.json`)), true);
      const rbAckedReceipt = assertRolledBack(rbAckedOp, runRollbackCli(rbAckedOp, legacyRoot),
        { expectStorage: true, expectCache: true });

      // Idempotent repeat of completed rollback and rejection of forward adopt on the rolled-back ID.
      forget();
      assert.deepEqual(assertRolledBack(rbAckedOp, runRollbackCli(rbAckedOp, legacyRoot),
        { expectStorage: true, expectCache: true }), rbAckedReceipt);
      assert.equal(commands().some(([cmd]) => cmd === 'write' || cmd === 'rename' || cmd === 'remove'), false);

      const readoptRolledBack = runCli(rbAckedOp, legacyRoot);
      assert.equal(readoptRolledBack.status, 1);
      assert.equal(readoptRolledBack.stderr.trim(), 'adoption_outcome_uncertain');
      assert.equal(existsSync(marker), false);

      // 8b. Subsequent retry with a fresh operation ID starts clean and succeeds.
      const retryAfterRollbackOp = randomUUID();
      writeFileSync(evidenceFile, JSON.stringify({
        schema_version: 1,
        installation_id: d.installation_id,
        operation_id: retryAfterRollbackOp,
        boot_id: boot,
        previous_boot_id: randomUUID(),
        runtime_role: role,
        legacy_uids: [inst.control.uid],
        masked_units: [unit],
        absent_paths: [launcherFile],
      }));
      const retryReceipt = assertAdopted(retryAfterRollbackOp, runCli(retryAfterRollbackOp, legacyRoot));
      // Re-running rollback on a completed adopted-offline ID must fail closed without touching admission or storage.
      const rollbackCompletedOp = runRollbackCli(retryAfterRollbackOp, legacyRoot);
      assert.equal(rollbackCompletedOp.status, 1);
      assert.equal(rollbackCompletedOp.stderr.trim(), 'adoption_outcome_uncertain');
      assert.equal(existsSync(marker), false);
      assert.equal(existsSync(storage), true);
      assert.deepEqual(assertAdopted(retryAfterRollbackOp, runCli(retryAfterRollbackOp, legacyRoot)), retryReceipt);

      // 8c. Interrupted rollback resumes cleanly without repeating deletions.
      const exerciseRollbackBoundary = ({ name, cut, inject, verifyMid, assertResumeCommands }) => {
        const rbOp = randomUUID();
        pauseAdoptAt({
          opId: rbOp,
          cut: { when: 'after', pattern: '^rename\\t0\\tadoption-certified-stage-' },
        });
        if (inject) {
          const cfg = typeof inject === 'function' ? inject(rbOp) : { spec: inject };
          writeFileSync(injectFile, JSON.stringify(cfg), { mode: 0o600 });
          chownSync(injectFile, inst.control.uid, inst.control.gid);
        }
        if (cut) {
          writeFileSync(cutFile, JSON.stringify(cut), { mode: 0o600 });
          chownSync(cutFile, inst.control.uid, inst.control.gid);
        }
        forget();
        const interrupted = runRollbackCli(rbOp, legacyRoot);
        rmSync(injectFile, { force: true });
        rmSync(cutFile, { force: true });
        assert.equal(interrupted.status, 1, `${name}: expected cut failure`);
        assert.equal(existsSync(marker), true, `${name}: admission must stay closed during rollback`);
        const journalPath = join(d.custody_root, `adoption-rollback-${rbOp}.json`);
        const expectedJournalIno = existsSync(journalPath) ? statSync(journalPath).ino : undefined;
        if (verifyMid) verifyMid(rbOp);

        forget();
        const resumed = runRollbackCli(rbOp, legacyRoot);
        assertRolledBack(rbOp, resumed, { expectedJournalIno, expectStorage: true, expectCache: true });
        if (expectedJournalIno !== undefined) {
          assert.equal(commands().some(([cmd, , fileName]) =>
            cmd === 'write' && fileName === `adoption-rollback-stage-${rbOp}`), false,
            `${name}: resume must not rewrite rollback journal`);
        }
        if (assertResumeCommands) assertResumeCommands(commands(), rbOp);
      };

      if (injected) {
        exerciseRollbackBoundary({
          name: 'sanitized-rollback-empty-staged-journal',
          inject: 'file-created:!',
          verifyMid: rbOp => {
            const staged = join(d.custody_root, `adoption-rollback-stage-${rbOp}`);
            assert.equal(existsSync(staged), true);
            assert.equal(statSync(staged).size, 0);
            assert.equal(existsSync(join(d.custody_root, `adoption-rollback-${rbOp}.json`)), false);
          },
        });
      }
      exerciseRollbackBoundary({
        name: 'after-rollback-journal',
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-rollback-stage-' },
        verifyMid: () => {
          assert.equal(existsSync(storage), true);
          assert.equal(existsSync(cacheDir), true);
        },
      });
      exerciseRollbackBoundary({
        name: 'after-rollback-storage-removed',
        cut: { when: 'after', pattern: '^remove\\t0\\tstorage\\t' },
        verifyMid: () => {
          assert.equal(existsSync(storage), false);
          assert.equal(existsSync(cacheDir), true);
        },
        assertResumeCommands: cmds => {
          assert.equal(cmds.some(([cmd, dir, target]) => cmd === 'remove' && dir === '0' && target === 'storage'), false,
            'Resume must not attempt storage removal again');
          const absentSyncCount = cmds.filter((entry, idx) =>
            idx > 0 && cmds[idx - 1][0] === 'list' && cmds[idx - 1][1] === '0' &&
            entry[0] === 'sync' && entry[1] === '0').length;
          assert.equal(absentSyncCount, 1, 'Resume must sync runtime_root when storage is already absent');
        },
      });
      exerciseRollbackBoundary({
        name: 'after-rollback-caches-removed',
        cut: { when: 'after', pattern: '^remove\\t0\\tbootstrap-cache\\t' },
        verifyMid: () => {
          assert.equal(existsSync(storage), false);
          assert.equal(existsSync(cacheDir), false);
        },
        assertResumeCommands: cmds => {
          assert.equal(cmds.some(([cmd, dir, target]) =>
            cmd === 'remove' && dir === '0' && (target === 'storage' || target === 'bootstrap-cache')), false,
            'Resume must not repeat storage or cache removal');
          const absentSyncCount = cmds.filter((entry, idx) =>
            idx > 0 && cmds[idx - 1][0] === 'list' && cmds[idx - 1][1] === '0' &&
            entry[0] === 'sync' && entry[1] === '0').length;
          assert.equal(absentSyncCount, 2, 'Resume must sync runtime_root for each absent journaled directory');
        },
      });
      if (injected) {
        const rbRemoveFifo = join(traceDir, 'hook-rb-remove');
        exerciseRollbackBoundary({
          name: 'sanitized-rollback-cache-remove-unlinked',
          inject: () => ({
            spec: `remove-unlinked:${rbRemoveFifo}`,
            fifoPrefix: rbRemoveFifo,
            armBeforePattern: '^remove\\t0\\tbootstrap-cache\\t',
          }),
          verifyMid: () => {
            assert.equal(existsSync(storage), false);
            assert.equal(existsSync(cacheDir), false);
          },
          assertResumeCommands: cmds => {
            assert.equal(cmds.some(([cmd, dir, target]) =>
              cmd === 'remove' && dir === '0' && (target === 'storage' || target === 'bootstrap-cache')), false,
              'Resume must not repeat storage or cache removal');
            const absentSyncCount = cmds.filter((entry, idx) =>
              idx > 0 && cmds[idx - 1][0] === 'list' && cmds[idx - 1][1] === '0' &&
              entry[0] === 'sync' && entry[1] === '0').length;
            assert.equal(absentSyncCount, 2,
              'Resume after remove-unlinked must sync runtime_root for each absent journaled directory');
          },
        });
      }
      exerciseRollbackBoundary({
        name: 'between-rollback-cleanup-and-marker',
        cut: { afterPattern: '^remove\\t0\\tadoption-certified-.*\\.json\\t', when: 'after', pattern: '^sync\\t0$' },
        verifyMid: rbOp => {
          assert.equal(existsSync(join(d.custody_root, `adoption-certified-${rbOp}.json`)), false);
          assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${rbOp}P[a-f0-9]{64}$`));
        },
        assertResumeCommands: cmds => {
          assert.equal(cmds.some(([cmd]) => cmd === 'remove'), false);
        },
      });
      exerciseRollbackBoundary({
        name: 'after-rollback-terminal-marker',
        cut: { when: 'before', pattern: '^write\\t0\\tadoption-outcome-' },
        verifyMid: rbOp => {
          assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${rbOp}R[a-f0-9]{64}$`));
          assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${rbOp}.json`)), false);
        },
        assertResumeCommands: cmds => {
          assert.equal(cmds.some(([cmd]) => cmd === 'remove'), false);
        },
      });

      // 8d. Rollback negative controls: wrong origin, unknown operation ID, and unowned storage abort closed.
      const wrongOriginRbOp = randomUUID();
      pauseAdoptAt({
        opId: wrongOriginRbOp,
        cut: { when: 'before', pattern: '^write\\t0\\tadoption-checkpoint-stage-' },
      });
      const wrongOriginRb = runRollbackCli(wrongOriginRbOp, legacyRootOther);
      assert.equal(wrongOriginRb.status, 1);
      assert.equal(wrongOriginRb.stderr.trim(), 'adoption_context_changed');
      assert.equal(existsSync(storage), true);
      assertRolledBack(wrongOriginRbOp, runRollbackCli(wrongOriginRbOp, legacyRoot),
        { expectStorage: true, expectCache: false });

      const unknownRbOp = randomUUID();
      writeFileSync(evidenceFile, JSON.stringify({
        schema_version: 1,
        installation_id: d.installation_id,
        operation_id: unknownRbOp,
        boot_id: boot,
        previous_boot_id: randomUUID(),
        runtime_role: role,
        legacy_uids: [inst.control.uid],
        masked_units: [unit],
        absent_paths: [launcherFile],
      }));
      const unknownRb = runRollbackCli(unknownRbOp, legacyRoot);
      assert.equal(unknownRb.status, 1);
      assert.equal(unknownRb.stderr.trim(), 'adoption_outcome_uncertain');

      const unownedOp = randomUUID();
      resetTargetState(unownedOp);
      mkdirSync(storage, { mode: 0o2770 });
      chownSync(storage, inst.control.uid, inst.runtime.gid);
      chmodSync(storage, 0o2770);
      const unownedChild = join(storage, 'foreign.txt');
      writeFileSync(unownedChild, 'foreign data', { mode: 0o660 });
      chownSync(unownedChild, inst.control.uid, inst.runtime.gid);
      const unownedBeforeRb = runRollbackCli(unownedOp, legacyRoot);
      assert.equal(unownedBeforeRb.status, 1);
      assert.equal(unownedBeforeRb.stderr.trim(), 'adoption_outcome_uncertain');
      // Even if admission was paused at attempt for unownedOp, unowned storage rejects with adoption_storage_uncertain.
      pauseAdoptAt({ opId: unownedOp, cut: { when: 'after', pattern: '^rename\\t0\\tadoption-attempt-stage-' } });
      mkdirSync(storage, { mode: 0o2770 });
      chownSync(storage, inst.control.uid, inst.runtime.gid);
      chmodSync(storage, 0o2770);
      writeFileSync(unownedChild, 'foreign data', { mode: 0o660 });
      chownSync(unownedChild, inst.control.uid, inst.runtime.gid);
      const unownedWithPendingRb = runRollbackCli(unownedOp, legacyRoot);
      assert.equal(unownedWithPendingRb.status, 1);
      assert.equal(unownedWithPendingRb.stderr.trim(), 'adoption_storage_uncertain');
      assert.equal(readFileSync(unownedChild, 'utf8'), 'foreign data');

      // Foreign bootstrap-cache provisioned between cache manifest build and publication
      // must survive rollback and force rollback to fail closed without deleting it.
      const foreignCacheOp = randomUUID();
      pauseAdoptAt({
        opId: foreignCacheOp,
        cut: { when: 'after', pattern: '^rename\\t\\d+\\tadoption-cache-build-stage-' },
      });
      assert.equal(existsSync(join(d.custody_root, `adoption-cache-build-${foreignCacheOp}.json`)), true);
      assert.equal(existsSync(join(d.custody_root, `adoption-cache-${foreignCacheOp}.published`)), false);
      assert.equal(existsSync(cacheDir), false);
      mkdirSync(cacheDir, { mode: 0o750 });
      chownSync(cacheDir, inst.control.uid, inst.runtime.gid);
      chmodSync(cacheDir, 0o750);
      const foreignCacheFile = join(cacheDir, 'foreign.php');
      writeFileSync(foreignCacheFile, '<?php return "foreign";', { mode: 0o640 });
      chownSync(foreignCacheFile, inst.control.uid, inst.runtime.gid);
      const foreignCacheIno = statSync(cacheDir).ino;
      const foreignCacheFileIno = statSync(foreignCacheFile).ino;
      const foreignCacheRb = runRollbackCli(foreignCacheOp, legacyRoot);
      assert.equal(foreignCacheRb.status, 1, foreignCacheRb.stderr);
      assert.equal(foreignCacheRb.stderr.trim(), 'adoption_cache_uncertain');
      assert.equal(existsSync(cacheDir), true, 'Foreign bootstrap-cache must survive rejected rollback');
      assert.equal(statSync(cacheDir).ino, foreignCacheIno);
      assert.equal(statSync(foreignCacheFile).ino, foreignCacheFileIno);
      assert.equal(readFileSync(foreignCacheFile, 'utf8'), '<?php return "foreign";');
      assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${foreignCacheOp}P[a-f0-9]{64}$`));
      rmSync(cacheDir, { recursive: true, force: true });
      assertRolledBack(foreignCacheOp, runRollbackCli(foreignCacheOp, legacyRoot),
        { expectStorage: true, expectCache: false });
      console.log('G5 integrated rollback, journal recovery, clean retry, and negative controls verified');
    }

    if (adoptionPath !== 'new-tree') {
      // 9. In-place adoption path: checkpoint retirement, reversible permission transition,
      // certification, acknowledgement, boundary interruptions (G2), stage rollback (G5), and negative controls.
      const checkpointQuarantineTarget = join(
        quarantineDir,
        createHash('sha256').update('storage/app/private/CheckPoints').digest('hex'),
      );
      const resetInPlaceRuntime = (opId, { withCheckpoints = true } = {}) => {
        resetTargetState(opId);
        rmSync(quarantineDir, { recursive: true, force: true });
        rmSync(backupRoot, { recursive: true, force: true });
        mkdirSync(quarantineDir, { mode: 0o700 });
        chownSync(quarantineDir, inst.control.uid, inst.control.gid);
        chmodSync(quarantineDir, 0o700);
        mkdirSync(backupRoot, { mode: 0o700 });
        chownSync(backupRoot, inst.control.uid, inst.control.gid);
        chmodSync(backupRoot, 0o700);

        chownSync(d.runtime_root, inst.control.uid, inst.control.gid);
        chmodSync(d.runtime_root, 0o700);
        chownSync(join(d.runtime_root, 'tmp'), inst.runtime.uid, inst.runtime.gid);
        chmodSync(join(d.runtime_root, 'tmp'), 0o700);

        for (const dirPath of [
          envDir, dataCacheDir, releasesDir, storage,
          join(storage, 'app'), join(storage, 'app/private'), join(storage, 'app/public'),
          join(storage, 'framework'), join(storage, 'framework/cache'),
          join(storage, 'framework/cache/data'), join(storage, 'framework/sessions'),
          join(storage, 'framework/views'), join(storage, 'logs'),
        ]) {
          mkdirSync(dirPath, { recursive: true, mode: 0o700 });
          chownSync(dirPath, inst.control.uid, inst.control.gid);
          chmodSync(dirPath, 0o700);
        }
        mkdirSync(join(storage, 'app/private/sub'), { recursive: true, mode: 0o750 });
        chownSync(join(storage, 'app/private/sub'), inst.control.uid, inst.control.gid);
        chmodSync(join(storage, 'app/private/sub'), 0o750);

        writeFileSync(inst.environment, originalEnvironment);
        chownSync(inst.environment, inst.control.uid, inst.control.gid);
        chmodSync(inst.environment, 0o600);
        const privFile = join(storage, 'app/private/neighbor.txt');
        writeFileSync(privFile, 'in-place attachment');
        chownSync(privFile, inst.control.uid, inst.control.gid);
        chmodSync(privFile, 0o600);
        const subFile = join(storage, 'app/private/sub/report.txt');
        writeFileSync(subFile, 'in-place mode 0640');
        chownSync(subFile, inst.control.uid, inst.control.gid);
        chmodSync(subFile, 0o640);
        const pubFile = join(storage, 'app/public/logo.txt');
        writeFileSync(pubFile, 'in-place public');
        chownSync(pubFile, inst.control.uid, inst.control.gid);
        chmodSync(pubFile, 0o600);

        if (withCheckpoints) {
          const cpDir = join(storage, 'app/private/CheckPoints');
          mkdirSync(cpDir, { recursive: true, mode: 0o700 });
          chownSync(cpDir, inst.control.uid, inst.control.gid);
          chmodSync(cpDir, 0o700);
          const cpFile = join(cpDir, 'in-place-secret');
          writeFileSync(cpFile, 'retired in-place secret');
          chownSync(cpFile, inst.control.uid, inst.control.gid);
          chmodSync(cpFile, 0o600);
        }

        return {
          storageIno: statSync(storage).ino,
          attachmentIno: statSync(privFile).ino,
          subDirIno: statSync(join(storage, 'app/private/sub')).ino,
          subFileIno: statSync(subFile).ino,
          pubIno: statSync(pubFile).ino,
        };
      };

      const assertInPlaceAdopted = (opId, res, origInodes) => {
        assert.equal(res.status, 0, res.stderr);
        const receipt = JSON.parse(res.stdout);
        assert.equal(receipt.schema_version, 2);
        assert.equal(receipt.status, 'adopted-offline');
        assert.equal(receipt.installation_id, d.installation_id);
        assert.equal(receipt.operation_id, opId);
        assert.equal(receipt.release_sha, release);
        assert.equal(existsSync(marker), false);

        assert.equal(statSync(storage).ino, origInodes.storageIno, 'in-place must preserve storage inode');
        assert.equal(statSync(join(storage, 'app/private/neighbor.txt')).ino, origInodes.attachmentIno,
          'in-place must preserve attachment inode');
        assert.equal(statSync(join(storage, 'app/private/sub')).ino, origInodes.subDirIno);
        assert.equal(statSync(join(storage, 'app/private/sub/report.txt')).ino, origInodes.subFileIno);
        assert.equal(readFileSync(join(storage, 'app/private/neighbor.txt'), 'utf8'), 'in-place attachment');
        assert.equal(readFileSync(join(storage, 'app/private/sub/report.txt'), 'utf8'), 'in-place mode 0640');
        assert.equal(readFileSync(join(storage, 'app/public/logo.txt'), 'utf8'), 'in-place public');

        assert.equal(existsSync(join(storage, 'app/private/CheckPoints')), false);
        assert.equal(existsSync(join(checkpointQuarantineTarget, 'in-place-secret')), true);
        assert.equal(readFileSync(join(checkpointQuarantineTarget, 'in-place-secret'), 'utf8'), 'retired in-place secret');
        assert.notEqual(fx.as(inst.runtime, '/usr/bin/test', '-r', checkpointQuarantineTarget).status, 0);

        for (const [path, uid, gid, modeBits] of [
          [d.runtime_root, inst.control.uid, inst.runtime.gid, 0o750],
          [envDir, inst.control.uid, inst.runtime.gid, 0o750],
          [inst.environment, inst.control.uid, inst.runtime.gid, 0o640],
          [storage, inst.control.uid, inst.runtime.gid, 0o2770],
          [join(storage, 'app/private/sub'), inst.control.uid, inst.runtime.gid, 0o2770],
          [join(storage, 'app/private/neighbor.txt'), inst.control.uid, inst.runtime.gid, 0o660],
          [join(storage, 'app/private/sub/report.txt'), inst.control.uid, inst.runtime.gid, 0o660],
          [dataCacheDir, inst.control.uid, inst.runtime.gid, 0o2770],
          [releasesDir, inst.control.uid, inst.runtime.gid, 0o750],
          [join(d.runtime_root, 'tmp'), inst.runtime.uid, inst.runtime.gid, 0o700],
          [cacheDir, inst.control.uid, inst.runtime.gid, 0o750],
        ]) {
          const st = statSync(path);
          assert.equal(st.uid, uid, `uid mismatch on ${path}`);
          assert.equal(st.gid, gid, `gid mismatch on ${path}`);
          assert.equal(st.mode & 0o7777, modeBits, `mode mismatch on ${path}`);
        }

        const attempt = JSON.parse(readFileSync(join(d.custody_root, `adoption-attempt-${opId}.json`), 'utf8'));
        assert.equal(attempt.mode, 'in-place');
        assert.equal(attempt.quarantine, quarantineDir);
        assert.equal(attempt.backup_root, backupRoot);
        const cert = JSON.parse(readFileSync(join(d.custody_root, `adoption-certified-${opId}.json`), 'utf8'));
        assert.equal(cert.mode, 'in-place');
        assert.match(cert.permissions_sha256, /^[a-f0-9]{64}$/);
        assert.equal(existsSync(join(d.custody_root, `adoption-checkpoints-retired-${opId}.json`)), false);
        assert.equal(existsSync(join(d.custody_root, `adoption-permissions-${opId}.json`)), true);
        return receipt;
      };

      const assertInPlaceRolledBack = (opId, res, origInodes, {
        expectPermJournal = true, expectCache = false, expectQuarantine = true, storageMode = 0o700,
      } = {}) => {
        assert.equal(res.status, 0, res.stderr);
        const receipt = JSON.parse(res.stdout);
        assert.equal(receipt.schema_version, 2);
        assert.equal(receipt.status, 'rolled-back-offline');
        assert.equal(receipt.installation_id, d.installation_id);
        assert.equal(receipt.operation_id, opId);
        assert.equal(existsSync(marker), false);
        assert.equal(existsSync(cacheDir), false);
        assert.equal(existsSync(storage), true, 'in-place rollback must preserve storage');
        assert.equal(statSync(storage).ino, origInodes.storageIno);
        assert.equal(statSync(join(storage, 'app/private/neighbor.txt')).ino, origInodes.attachmentIno);
        assert.equal(readFileSync(join(storage, 'app/private/neighbor.txt'), 'utf8'), 'in-place attachment');
        assert.equal(readFileSync(join(storage, 'app/private/sub/report.txt'), 'utf8'), 'in-place mode 0640');

        for (const [path, modeBits] of [
          [d.runtime_root, 0o700],
          [envDir, 0o700],
          [inst.environment, 0o600],
          [storage, storageMode],
          [join(storage, 'app/private/sub'), 0o750],
          [join(storage, 'app/private/neighbor.txt'), 0o600],
          [join(storage, 'app/private/sub/report.txt'), 0o640],
          [dataCacheDir, 0o700],
          [releasesDir, 0o700],
        ]) {
          const st = statSync(path);
          assert.equal(st.uid, inst.control.uid, `restored uid mismatch on ${path}`);
          assert.equal(st.gid, inst.control.gid, `restored gid mismatch on ${path}`);
          assert.equal(st.mode & 0o7777, modeBits, `restored mode mismatch on ${path}`);
        }
        assert.equal(statSync(join(d.runtime_root, 'tmp')).uid, inst.runtime.uid);
        assert.equal(statSync(join(d.runtime_root, 'tmp')).mode & 0o7777, 0o700);

        if (expectQuarantine) {
          assert.equal(existsSync(join(checkpointQuarantineTarget, 'in-place-secret')), true,
            'Quarantined checkpoints must be excluded from rollback');
          assert.equal(existsSync(join(storage, 'app/private/CheckPoints')), false);
        }
        for (const artifact of [
          `adoption-checkpoints-retired-${opId}.json`, `adoption-checkpoints-retired-stage-${opId}`,
          `adoption-permissions-${opId}.json`, `adoption-permissions-stage-${opId}`,
          `adoption-checkpoint-${opId}.json`, `adoption-cache-build-${opId}.json`,
          buildWorkspaceName(opId), `${buildWorkspaceName(opId)}.json`,
          `adoption-certified-${opId}.json`,
        ]) {
          assert.equal(existsSync(join(d.custody_root, artifact)), false, `Rollback must clean ${artifact}`);
        }
        const journal = JSON.parse(readFileSync(join(d.custody_root, `adoption-rollback-${opId}.json`), 'utf8'));
        assert.equal(journal.mode, 'in-place');
        assert.equal(journal.quarantine, quarantineDir);
        assert.equal(journal.backup_root, backupRoot);
        assert.equal(journal.storage, null);
        assert.equal(journal.bootstrap_cache !== null, expectCache);
        assert.equal(journal.permissions_journal !== null, expectPermJournal);
      };

      // 9a-pre. In-place mode also rejects direct php -S host.json and missing required runtime
      // directories (e.g. storage/framework/views) in preflight without retiring checkpoints or changing permissions.
      {
        const badInPlaceHttpOp = randomUUID();
        resetInPlaceRuntime(badInPlaceHttpOp);
        withModifiedHttpLauncher(directRouterHttpArgv, () => {
          const rejectedInPlace = runInPlaceCli(badInPlaceHttpOp, quarantineDir, backupRoot);
          assert.equal(rejectedInPlace.status, 1, rejectedInPlace.stderr);
          assert.equal(rejectedInPlace.stderr.trim(), 'unit_invalid');
          assert.equal(existsSync(marker), false);
          assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
          assert.equal(existsSync(join(storage, 'app/private/CheckPoints/in-place-secret')), true);
          assert.deepEqual(readdirSync(quarantineDir), []);
        });

        const missingViewsOp = randomUUID();
        resetInPlaceRuntime(missingViewsOp);
        const viewsDir = join(storage, 'framework/views');
        rmSync(viewsDir, { recursive: true });
        const rejectedMissingViews = runInPlaceCli(missingViewsOp, quarantineDir, backupRoot);
        assert.equal(rejectedMissingViews.status, 1, rejectedMissingViews.stderr);
        assert.equal(rejectedMissingViews.stderr.trim(), 'adoption_storage_uncertain');
        assert.equal(existsSync(marker), false, 'Missing storage/framework/views must not close admission');
        assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700, 'Missing storage/framework/views must not alter runtime_root mode');
        assert.equal(statSync(storage).mode & 0o777, 0o700, 'Missing storage/framework/views must not alter storage mode');
        assert.equal(existsSync(join(storage, 'app/private/CheckPoints/in-place-secret')), true,
          'Missing storage/framework/views must not retire checkpoints');
        assert.deepEqual(readdirSync(quarantineDir), []);
        assert.equal(existsSync(join(d.custody_root, `adoption-attempt-${missingViewsOp}.json`)), false);
        assert.equal(existsSync(join(d.custody_root, `adoption-permissions-${missingViewsOp}.json`)), false);

        // P2 preflight check (in-place): real cross-mount between custody_root and runtime_root,
        // real submount under runtime_root, and cross-mount quarantine must all fail before closing admission,
        // retiring checkpoints, or changing permissions.
        const crossInPlaceOp = randomUUID();
        resetInPlaceRuntime(crossInPlaceOp);
        fx.admin('/usr/bin/mount', '--bind', d.runtime_root, d.runtime_root);
        try {
          const rejectedInPlaceMount = runInPlaceCli(crossInPlaceOp, quarantineDir, backupRoot);
          assert.equal(rejectedInPlaceMount.status, 1, rejectedInPlaceMount.stderr);
          assert.equal(rejectedInPlaceMount.stderr.trim(), 'adoption_cross_mount');
          assert.equal(existsSync(marker), false);
          assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
          assert.equal(existsSync(join(storage, 'app/private/CheckPoints/in-place-secret')), true);
          assert.deepEqual(readdirSync(quarantineDir), []);
        } finally {
          fx.admin('/usr/bin/umount', d.runtime_root);
        }

        const subMountOp = randomUUID();
        resetInPlaceRuntime(subMountOp);
        fx.admin('/usr/bin/mount', '--bind', storage, storage);
        try {
          const rejectedSubMount = runInPlaceCli(subMountOp, quarantineDir, backupRoot);
          assert.equal(rejectedSubMount.status, 1, rejectedSubMount.stderr);
          assert.equal(rejectedSubMount.stderr.trim(), 'adoption_cross_mount');
          assert.equal(existsSync(marker), false);
          assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
          assert.equal(existsSync(join(storage, 'app/private/CheckPoints/in-place-secret')), true);
        } finally {
          fx.admin('/usr/bin/umount', storage);
        }

        const quarantineMountOp = randomUUID();
        resetInPlaceRuntime(quarantineMountOp);
        fx.admin('/usr/bin/mount', '--bind', quarantineDir, quarantineDir);
        try {
          const rejectedQuarantineMount = runInPlaceCli(quarantineMountOp, quarantineDir, backupRoot);
          assert.equal(rejectedQuarantineMount.status, 1, rejectedQuarantineMount.stderr);
          assert.equal(rejectedQuarantineMount.stderr.trim(), 'adoption_checkpoints_cross_mount');
          assert.equal(existsSync(marker), false);
          assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
          assert.equal(existsSync(join(storage, 'app/private/CheckPoints/in-place-secret')), true);
          assert.deepEqual(readdirSync(quarantineDir), []);
        } finally {
          fx.admin('/usr/bin/umount', quarantineDir);
        }

        // Paso 3 preflight checks (in-place): invalid worker launcher, SQL binding policy violation,
        // and occupied HTTP port must all fail before closing admission, retiring checkpoints, or altering permissions.
        withModifiedHost(
          host => ({ ...host, exec: { ...host.exec, worker: ['/usr/bin/php', '-d', 'display_errors=0', '-d', 'log_errors=0', join(inst.checkout, 'apps/apollo/deployment-router.php')] } }),
          ['worker'],
          () => {
            const opId = randomUUID();
            resetInPlaceRuntime(opId);
            const res = runInPlaceCli(opId, quarantineDir, backupRoot);
            assert.equal(res.status, 1, res.stderr);
            assert.equal(res.stderr.trim(), 'unit_invalid');
            assert.equal(existsSync(marker), false);
            assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
            assert.equal(existsSync(join(storage, 'app/private/CheckPoints/in-place-secret')), true);
          },
        );
        sql(`GRANT CREATE ON SCHEMA public TO ${role};`);
        try {
          const opId = randomUUID();
          resetInPlaceRuntime(opId);
          const res = runInPlaceCli(opId, quarantineDir, backupRoot);
          assert.equal(res.status, 1, res.stderr);
          assert.equal(res.stderr.trim(), 'adoption_sql_not_offline');
          assert.equal(existsSync(marker), false);
          assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
          assert.equal(existsSync(join(storage, 'app/private/CheckPoints/in-place-secret')), true);
        } finally {
          sql(`REVOKE CREATE ON SCHEMA public FROM ${role};`);
        }
        {
          const httpPort = Number(new URL(d.trusted_origin).port);
          const blocker = createServer();
          await new Promise(resolve => blocker.listen({ host: '127.0.0.1', port: httpPort, exclusive: true }, resolve));
          try {
            const opId = randomUUID();
            resetInPlaceRuntime(opId);
            const res = runInPlaceCli(opId, quarantineDir, backupRoot);
            assert.equal(res.status, 1, res.stderr);
            assert.equal(res.stderr.trim(), 'adoption_port_unavailable');
            assert.equal(existsSync(marker), false);
            assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
            assert.equal(existsSync(join(storage, 'app/private/CheckPoints/in-place-secret')), true);
          } finally {
            await new Promise(resolve => blocker.close(resolve));
          }
        }
      }

      // 9a. Complete in-place adoption, idempotent terminal replay, and cross-mode rejection.
      const inPlaceOp = randomUUID();
      const inPlaceOrig = resetInPlaceRuntime(inPlaceOp);
      const runInPlace = () => runInPlaceCli(inPlaceOp, quarantineDir, backupRoot);
      const terminalCut = cutTerminalHandoff(runInPlace);
      assert.equal(terminalCut.status, 1, terminalCut.stderr);
      assert.ok(existsSync(marker), terminalCut.stderr);
      assertTerminalRejectsRuntimeDrift(inPlaceOp, runInPlace);
      const inPlaceReceipt = assertInPlaceAdopted(
        inPlaceOp,
        runInPlace(),
        inPlaceOrig,
      );
      assertCompletedReplayRejectsRuntimeDrift(inPlaceOp, runInPlace, join(storage, 'framework/views'), inPlaceReceipt);
      const cacheInodesBeforeReplay = Object.fromEntries(CACHE_NAMES.map(name => [name, {
        ino: Number(statSync(join(cacheDir, name), { bigint: true }).ino),
        mtimeNs: statSync(join(cacheDir, name), { bigint: true }).mtimeNs,
      }]));
      forget();
      const inPlaceReplay = runInPlaceCli(inPlaceOp, quarantineDir, backupRoot);
      assert.equal(inPlaceReplay.status, 0, inPlaceReplay.stderr);
      assert.deepEqual(JSON.parse(inPlaceReplay.stdout), inPlaceReceipt);
      assert.equal(statSync(storage).ino, inPlaceOrig.storageIno);
      for (const name of CACHE_NAMES) {
        const st = statSync(join(cacheDir, name), { bigint: true });
        assert.equal(Number(st.ino), cacheInodesBeforeReplay[name].ino);
        assert.equal(st.mtimeNs, cacheInodesBeforeReplay[name].mtimeNs);
      }
      const crossModeAdopt = runCli(inPlaceOp, legacyRoot);
      assert.equal(crossModeAdopt.status, 1);
      assert.equal(crossModeAdopt.stderr.trim(), 'adoption_context_changed');
      const otherBackupRoot = `${backupRoot}-other`;
      rmSync(otherBackupRoot, { recursive: true, force: true });
      mkdirSync(otherBackupRoot, { mode: 0o700 });
      chownSync(otherBackupRoot, inst.control.uid, inst.control.gid);
      try {
        const crossArgsAdopt = runInPlaceCli(inPlaceOp, quarantineDir, otherBackupRoot);
        assert.equal(crossArgsAdopt.status, 1);
        assert.equal(crossArgsAdopt.stderr.trim(), 'adoption_context_changed');
      } finally {
        rmSync(otherBackupRoot, { recursive: true, force: true });
      }

      // Negative control: wrong tmp owner fails closed before permission journal / transition.
      const badTmpOp = randomUUID();
      resetInPlaceRuntime(badTmpOp);
      chownSync(join(d.runtime_root, 'tmp'), inst.control.uid, inst.control.gid);
      const badTmpRes = runInPlaceCli(badTmpOp, quarantineDir, backupRoot);
      assert.equal(badTmpRes.status, 1);
      assert.equal(badTmpRes.stderr.trim(), 'adoption_storage_uncertain');
      assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
      chownSync(join(d.runtime_root, 'tmp'), inst.runtime.uid, inst.runtime.gid);

      // 9b. G2 boundary interruptions for in-place adoption & idempotent resumption without repeating effects.
      const exerciseInPlaceBoundary = ({ name, cut, inject, verifyMidState, assertResumeCommands }) => {
        const opId = randomUUID();
        const orig = resetInPlaceRuntime(opId);
        if (inject) {
          const cfg = typeof inject === 'function' ? inject(opId) : { spec: inject };
          writeFileSync(injectFile, JSON.stringify(cfg), { mode: 0o600 });
          chownSync(injectFile, inst.control.uid, inst.control.gid);
        }
        if (cut) {
          writeFileSync(cutFile, JSON.stringify(cut), { mode: 0o600 });
          chownSync(cutFile, inst.control.uid, inst.control.gid);
        }
        const interrupted = runInPlaceCli(opId, quarantineDir, backupRoot);
        rmSync(injectFile, { force: true });
        rmSync(cutFile, { force: true });
        assert.equal(interrupted.status, 1, `Expected interrupted in-place adopt at ${name}`);
        assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${opId}P[a-f0-9]{64}$`));
        if (verifyMidState) verifyMidState(opId, orig);
        forget();
        const resumed = runInPlaceCli(opId, quarantineDir, backupRoot);
        assertInPlaceAdopted(opId, resumed, orig);
        if (assertResumeCommands) assertResumeCommands(commands(), opId);
      };

      exerciseInPlaceBoundary({
        name: 'in-place-after-retire-before-marker',
        cut: { when: 'before', pattern: '^write\\t0\\tadoption-checkpoints-retired-stage-' },
        verifyMidState: opId => {
          assert.equal(existsSync(join(checkpointQuarantineTarget, 'in-place-secret')), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-checkpoints-retired-${opId}.json`)), false);
          assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
        },
      });
      exerciseInPlaceBoundary({
        name: 'in-place-after-retired-marker',
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-checkpoints-retired-stage-' },
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-checkpoints-retired-${opId}.json`)), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-permissions-${opId}.json`)), false);
        },
        assertResumeCommands: cmds => {
          assert.equal(cmds.some(c => c[0] === 'mount-id'), false,
            'Resume after retired marker must not re-run checkpoint retirement');
        },
      });
      exerciseInPlaceBoundary({
        name: 'in-place-after-permissions-journal',
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-permissions-stage-' },
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-permissions-${opId}.json`)), true);
          assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
        },
      });
      if (injected) {
        exerciseInPlaceBoundary({
          name: 'in-place-sanitized-directory-group-applied',
          inject: opId => ({
            spec: 'directory-group-applied:!',
            requireFile: join(d.custody_root, `adoption-permissions-${opId}.json`),
          }),
          verifyMidState: opId => {
            assert.equal(existsSync(join(d.custody_root, `adoption-permissions-${opId}.json`)), true);
            assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
          },
        });
      }
      exerciseInPlaceBoundary({
        name: 'in-place-mid-permission-metadata',
        cut: { when: 'after', pattern: '^metadata\\t' },
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-permissions-${opId}.json`)), true);
          assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
        },
      });
      exerciseInPlaceBoundary({
        name: 'in-place-after-permissions-before-checkpoint',
        cut: { when: 'before', pattern: '^write\\t0\\tadoption-checkpoint-stage-' },
        verifyMidState: () => {
          assert.equal(statSync(d.runtime_root).gid, inst.runtime.gid);
          assert.equal(statSync(d.runtime_root).mode & 0o777, 0o750);
        },
        assertResumeCommands: cmds => {
          assert.equal(cmds.some(c => c[0] === 'metadata' || c[0] === 'dir-metadata'), false,
            'Resume after completed permission transition must not re-apply metadata');
        },
      });
      exerciseInPlaceBoundary({
        name: 'in-place-after-certification-before-ack',
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-certified-stage-' },
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-certified-${opId}.json`)), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-checkpoints-retired-${opId}.json`)), true);
        },
        assertResumeCommands: cmds => {
          assert.equal(cmds.some(c => c[0] === 'metadata' || c[0] === 'dir-metadata'), false);
          assert.equal(cmds.some(c => c[0] === 'write' && String(c[3]).startsWith('adoption-cache-build-stage-')), false);
        },
      });
      exerciseInPlaceBoundary({
        name: 'in-place-after-ack-retired-removed',
        cut: { when: 'after', pattern: '^remove\\t0\\tadoption-checkpoints-retired-.*\\.json\\t' },
        verifyMidState: opId => {
          assert.equal(existsSync(join(d.custody_root, `adoption-checkpoints-retired-${opId}.json`)), false);
          assert.equal(existsSync(join(d.custody_root, `adoption-permissions-${opId}.json`)), true);
          assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${opId}.json`)), false);
        },
      });

      // 9c. G5 stage-by-stage rollback for in-place adoption & interrupted rollback resumption.
      const pauseInPlaceAt = ({ opId, cut, inject, storageMode = 0o700 }) => {
        const orig = resetInPlaceRuntime(opId);
        chmodSync(storage, storageMode);
        if (inject) {
          const cfg = typeof inject === 'function' ? inject(opId) : { spec: inject };
          writeFileSync(injectFile, JSON.stringify(cfg), { mode: 0o600 });
          chownSync(injectFile, inst.control.uid, inst.control.gid);
        }
        if (cut) {
          writeFileSync(cutFile, JSON.stringify(cut), { mode: 0o600 });
          chownSync(cutFile, inst.control.uid, inst.control.gid);
        }
        const res = runInPlaceCli(opId, quarantineDir, backupRoot);
        rmSync(injectFile, { force: true });
        rmSync(cutFile, { force: true });
        assert.equal(res.status, 1, 'Expected interrupted in-place adopt step');
        assert.match(readFileSync(marker, 'utf8'), new RegExp(`^A${opId}P[a-f0-9]{64}$`));
        return orig;
      };

      // Rollback right after checkpoint retirement (no permission transition started yet)
      const rbInPlaceRetiredOp = randomUUID();
      const rbRetiredOrig = pauseInPlaceAt({
        opId: rbInPlaceRetiredOp,
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-checkpoints-retired-stage-' },
      });
      const quarantineSecretIno = statSync(join(checkpointQuarantineTarget, 'in-place-secret')).ino;
      const assertForeignBuildIntact = seedForeignBuildDirectories();
      assertInPlaceRolledBack(
        rbInPlaceRetiredOp,
        runInPlaceRollbackCli(rbInPlaceRetiredOp, quarantineDir, backupRoot),
        rbRetiredOrig,
        { expectPermJournal: false, expectCache: false, expectQuarantine: true },
      );
      assertForeignBuildIntact();
      assert.equal(statSync(join(checkpointQuarantineTarget, 'in-place-secret')).ino, quarantineSecretIno);

      // Rollback from mid-permission transition
      const rbInPlaceMidPermOp = randomUUID();
      const rbMidOrig = pauseInPlaceAt({
        opId: rbInPlaceMidPermOp,
        ...(injected
          ? {
              inject: opId => ({
                spec: 'directory-group-applied:!',
                requireFile: join(d.custody_root, `adoption-permissions-${opId}.json`),
              }),
            }
          : { cut: { when: 'after', pattern: '^dir-metadata\\t' } }),
      });
      assertInPlaceRolledBack(
        rbInPlaceMidPermOp,
        runInPlaceRollbackCli(rbInPlaceMidPermOp, quarantineDir, backupRoot),
        rbMidOrig,
        { expectPermJournal: true, expectCache: false, expectQuarantine: true },
      );

      const rbStorageOp = randomUUID();
      const fifoPrefix = join(traceDir, 'storage-group');
      const rbStorageOrig = pauseInPlaceAt({
        opId: rbStorageOp,
        storageMode: 0o750,
        ...(injected ? {
          inject: opId => ({
            spec: `directory-group-applied:${fifoPrefix}`,
            fifoPrefix,
            directory: 'storage',
            requireFile: join(d.custody_root, `adoption-permissions-${opId}.json`),
          }),
        } : { cut: { when: 'after', pattern: '^rename\\t0\\tadoption-permissions-stage-' } }),
      });
      // The release adapter has no injection hooks. Replay the same journaled
      // metadata state on the fixture without altering its inode or contents.
      if (!injected) chownSync(storage, inst.control.uid, inst.runtime.gid);
      assert.equal(statSync(storage).gid, inst.runtime.gid);
      assert.equal(statSync(storage).mode & 0o7777, 0o750);
      assert.equal(statSync(storage).ino, rbStorageOrig.storageIno);

      const storageRollbackJournal = join(d.custody_root, `adoption-rollback-${rbStorageOp}.json`);
      writeFileSync(cutFile, JSON.stringify({
        when: 'after', pattern: `^rename\\t0\\tadoption-rollback-stage-${rbStorageOp}\\t`,
      }), { mode: 0o600 });
      chownSync(cutFile, inst.control.uid, inst.control.gid);
      const cutStorageRollback = runInPlaceRollbackCli(rbStorageOp, quarantineDir, backupRoot);
      rmSync(cutFile, { force: true });
      assert.equal(cutStorageRollback.status, 1);
      assert.equal(existsSync(storageRollbackJournal), true, cutStorageRollback.stderr);
      assert.equal(statSync(storage).gid, inst.runtime.gid);
      assertInPlaceRolledBack(rbStorageOp, runInPlaceRollbackCli(rbStorageOp, quarantineDir, backupRoot),
        rbStorageOrig, { storageMode: 0o750 });
      console.log('In-place rollback recovered journaled storage group/mode interruption before and after its rollback journal');

      // Rollback after full permission transition + caches + certification + ack, PLUS cross-mode rejection + interrupted rollback!
      const rbInPlaceAckOp = randomUUID();
      const rbAckOrig = pauseInPlaceAt({
        opId: rbInPlaceAckOp,
        cut: { when: 'after', pattern: '^remove\\t0\\tadoption-checkpoints-retired-.*\\.json\\t' },
      });
      const wrongModeRollback = runRollbackCli(rbInPlaceAckOp, legacyRoot);
      assert.equal(wrongModeRollback.status, 1);
      assert.equal(wrongModeRollback.stderr.trim(), 'adoption_context_changed');

      if (injected) {
        writeFileSync(injectFile, JSON.stringify({
          spec: 'directory-group-applied:!',
          requireFile: join(d.custody_root, `adoption-rollback-${rbInPlaceAckOp}.json`),
        }), { mode: 0o600 });
        chownSync(injectFile, inst.control.uid, inst.control.gid);
      } else {
        writeFileSync(cutFile, JSON.stringify({
          when: 'after',
          pattern: '^dir-metadata\\t',
        }), { mode: 0o600 });
        chownSync(cutFile, inst.control.uid, inst.control.gid);
      }
      const cutRbAck = runInPlaceRollbackCli(rbInPlaceAckOp, quarantineDir, backupRoot);
      rmSync(injectFile, { force: true });
      rmSync(cutFile, { force: true });
      assert.equal(cutRbAck.status, 1);
      assertInPlaceRolledBack(
        rbInPlaceAckOp,
        runInPlaceRollbackCli(rbInPlaceAckOp, quarantineDir, backupRoot),
        rbAckOrig,
        { expectPermJournal: true, expectCache: true, expectQuarantine: true },
      );

      // Interrupted rollback AFTER adoption-permissions removed during cleanup
      const rbInPlaceCleanupOp = randomUUID();
      const rbCleanupOrig = pauseInPlaceAt({
        opId: rbInPlaceCleanupOp,
        cut: { when: 'after', pattern: '^rename\\t0\\tadoption-certified-stage-' },
      });
      writeFileSync(cutFile, JSON.stringify({
        when: 'after',
        pattern: `^remove\\t0\\tadoption-permissions-${rbInPlaceCleanupOp}\\.json\\t`,
      }), { mode: 0o600 });
      chownSync(cutFile, inst.control.uid, inst.control.gid);
      const cutCleanupRb = runInPlaceRollbackCli(rbInPlaceCleanupOp, quarantineDir, backupRoot);
      rmSync(cutFile, { force: true });
      assert.equal(cutCleanupRb.status, 1);
      assert.equal(existsSync(join(d.custody_root, `adoption-permissions-${rbInPlaceCleanupOp}.json`)), false);
      assert.equal(statSync(d.runtime_root).mode & 0o777, 0o700);
      assertInPlaceRolledBack(
        rbInPlaceCleanupOp,
        runInPlaceRollbackCli(rbInPlaceCleanupOp, quarantineDir, backupRoot),
        rbCleanupOrig,
        { expectPermJournal: true, expectCache: true, expectQuarantine: true },
      );
      console.log('In-place adoption, G2 boundary resumption, G5 stage rollback, and negative controls verified');
    }
  } finally {
    rmSync(injectFile, { force: true });
    rmSync(cutFile, { force: true });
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
    rmSync(wrapperScript, { force: true });
    rmSync(rootNode, { force: true });
    rmSync(realAdapter, { force: true });
    rmSync(traceDir, { recursive: true, force: true });
    rmSync(legacyRoot, { recursive: true, force: true });
    rmSync(legacyRootOther, { recursive: true, force: true });
    rmSync(quarantineDir, { recursive: true, force: true });
    rmSync(backupRoot, { recursive: true, force: true });
    rmSync(storage, { recursive: true, force: true });
    if (existsSync(savedStorage)) renameSync(savedStorage, storage);
    rmSync(cacheDir, { recursive: true, force: true });
    if (existsSync(savedCacheDir)) renameSync(savedCacheDir, cacheDir);
    chownSync(d.runtime_root, inst.control.uid, inst.runtime.gid);
    chmodSync(d.runtime_root, 0o750);
    for (const [dirPath, gid, modeBits] of [
      [envDir, inst.runtime.gid, 0o750],
      [dataCacheDir, inst.runtime.gid, 0o2770],
      [releasesDir, inst.runtime.gid, 0o750],
    ]) {
      if (existsSync(dirPath)) {
        chownSync(dirPath, inst.control.uid, gid);
        chmodSync(dirPath, modeBits);
      }
    }
    chownSync(join(d.runtime_root, 'tmp'), inst.runtime.uid, inst.runtime.gid);
    chmodSync(join(d.runtime_root, 'tmp'), 0o700);
    chownSync(inst.environment, inst.control.uid, inst.runtime.gid);
    chmodSync(inst.environment, 0o640);
    writeFileSync(inst.descriptorPath, originalDescriptor);
    writeFileSync(inst.environment, originalEnvironment);
    ctlOk(inst, 'return underLock(lock => admission.openAdmission(d, lock));');
  }
}
