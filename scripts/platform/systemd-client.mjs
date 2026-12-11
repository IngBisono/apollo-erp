import { spawnSync } from 'node:child_process';
import { closeSync, constants, lstatSync, openSync, readFileSync, readSync, readdirSync, readlinkSync } from 'node:fs';
import { release } from 'node:os';
import { dirname, posix } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { adoptionAdmission, admissionState, assertAdmissionOpen, closeAdmission, openAdmission, reconcileAdmission, retainAdoptionAdmission,
  retainOfflineAdmission } from './admission.mjs';
import { withCustodyLock } from './custody-lock.mjs';
import { verifyInstallationIdentity, verifyInstallationPrincipals } from './installation-principals.mjs';
import { twoAccountProfileEnabled } from './runtime-launcher.mjs';
import {
  CONSOLE_KEYS, RESULTS_PARENT, SERVICE_KEYS, SUDOERS_DIRECTORY, SYSTEMCTL, SYSTEMD_MINIMUM_VERSION, UNIT_DIRECTORY, UNIT_KEYS, assertProperties,
  checkedDescriptor, expandSyscallGroup, expectedProperties, isProfileError, parseShow, parseTimespan, profileFailure, profilePaths, renderHost,
  renderSlice, renderUnit, runtimeProjection, sudoCommands, validateHost, verifyHostPaths,
} from './systemd-profile.mjs';

// ADR-0027: control-side client. It never signals processes. Starting and
// stopping goes through the exact `sudo` entries.

const TRUSTED_ENV = Object.freeze({ LC_ALL: 'C', PATH: '/usr/bin:/bin' });

export const hostOperations = Object.freeze({
  run(file, args, { timeout = 15_000 } = {}) {
    const result = spawnSync(file, args, { encoding: 'utf8', timeout, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024,
      env: TRUSTED_ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    return { status: result.status, signal: result.signal, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error };
  },
  readText: path => readFileSync(path, 'utf8'),
  lstat: path => lstatSync(path),
  readlink: path => readlinkSync(path),
  readdir: path => readdirSync(path),
  now: () => performance.now(),
  sleep: ms => delay(ms),
  kernel: () => release(),
});

const must = (condition, code) => { if (!condition) throw profileFailure(code); };
const ok = result => result.error === undefined && result.status === 0;

function stats(ops, path) {
  try { return ops.lstat(path); } catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
}

// Anything that decides what runs as root or as `rt` must be root-owned and not
// writable by group or others, together with every ancestor.
export function assertRootPath(path, ops = hostOperations, { file = false } = {}) {
  for (let current = path; ; current = dirname(current)) {
    const info = stats(ops, current);
    must(info && info.uid === 0 && !(info.mode & 0o022) && !info.isSymbolicLink() &&
      (current === path && file ? info.isFile() : info.isDirectory()), 'unit_authority');
    if (current === dirname(current)) break;
  }
}

export function systemdPreflight(ops = hostOperations) {
  const fail = () => { throw profileFailure('systemd_preflight'); };
  try {
    if (ops.readText('/proc/1/comm').trim() !== 'systemd') fail();
    const version = ops.run(SYSTEMCTL, ['--version']);
    if (!ok(version) || Number(/^systemd (\d+)/.exec(version.stdout)?.[1]) < SYSTEMD_MINIMUM_VERSION) fail();
    const filesystem = ops.run('/usr/bin/stat', ['-f', '-c', '%T', '/sys/fs/cgroup']);
    if (!ok(filesystem) || filesystem.stdout.trim() !== 'cgroup2fs') fail();
    ops.readText('/sys/fs/cgroup/cgroup.controllers');
    const [major, minor] = ops.kernel().split('.').map(Number);
    if (!(major > 5 || (major === 5 && minor >= 15))) fail();
  } catch (error) {
    if (isProfileError(error)) throw error;
    fail();
  }
}

// `hidepid` would make the process scan report an empty list for processes of
// other accounts, so it is rejected before the scan is trusted.
export function assertProcVisibility(ops = hostOperations, witness) {
  const fail = () => { throw profileFailure('backup_stop_uncertain'); };
  try {
    for (const line of ops.readText('/proc/self/mountinfo').split('\n')) {
      const [left, right] = line.split(' - ');
      const filesystem = right?.split(' ');
      if (filesystem?.[0] !== 'proc') continue;
      const options = `${left.split(' ')[5] ?? ''},${filesystem[2] ?? ''}`.split(',');
      if (options.some(option => /^hidepid=(?!0$|off$)/.test(option))) fail();
    }
    processUids(ops.readText('/proc/1/status'));
    if (witness) {
      const found = processesOfUsers([witness.uid], ops);
      if (!witness.pids.every(pid => found.includes(pid))) fail();
    }
  } catch {
    fail();
  }
}

function processUids(status) {
  const lines = [...status.matchAll(/^Uid:[^\n]*$/gm)];
  const line = lines.length === 1 && /^Uid:[ \t]+(\d+)[ \t]+(\d+)[ \t]+(\d+)[ \t]+(\d+)[ \t]*$/.exec(lines[0][0]);
  must(line, 'backup_stop_uncertain');
  const ids = line.slice(1).map(Number);
  must(ids.every(id => id < 2 ** 32 - 1), 'backup_stop_uncertain');
  return ids;
}

export function processesOfUsers(uids, ops = hostOperations) {
  const wanted = new Set(uids);
  const found = [];
  let entries;
  try { entries = ops.readdir('/proc'); } catch { throw profileFailure('backup_stop_uncertain'); }
  for (const entry of entries) {
    if (!/^[1-9][0-9]*$/.test(entry)) continue;
    let status;
    try { status = ops.readText(`/proc/${entry}/status`); }
    catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ESRCH') continue;
      throw profileFailure('backup_stop_uncertain');
    }
    if (processUids(status).some(id => wanted.has(id))) found.push(Number(entry));
  }
  return found;
}

export function readHostProfile(d, ops = hostOperations) {
  const paths = profilePaths(d);
  assertRootPath(paths.hostDirectory, ops);
  assertRootPath(paths.host, ops, { file: true });
  let host;
  try { host = JSON.parse(ops.readText(paths.host)); } catch { throw profileFailure('unit_authority'); }
  validateHost(host);
  must(ops.readText(paths.host) === renderHost(host), 'unit_authority');
  verifyHostPaths(host, ops);
  return host;
}

function objectPath(unit) {
  return `/org/freedesktop/systemd1/unit/${[...unit].map(char => (/[A-Za-z0-9]/.test(char) ? char
    : `_${char.charCodeAt(0).toString(16).padStart(2, '0')}`)).join('')}`;
}

function managerFacts(ops) {
  const show = ops.run(SYSTEMCTL, ['show', '--no-pager', '--property=DefaultTimeoutStartUSec', '--property=Version']);
  must(ok(show), 'unit_properties');
  const facts = parseShow(show.stdout);
  const listing = ops.run('/usr/bin/systemd-analyze', ['--no-pager', 'syscall-filter']);
  must(ok(listing), 'unit_properties');
  return { timeoutStartUSec: parseTimespan(facts.get('DefaultTimeoutStartUSec') ?? ''),
    syscalls: expandSyscallGroup(listing.stdout, '@system-service') };
}

// The unit files are the authority. They are compared byte for byte with the
// rendering of the contract, together with their directory and absent drop-ins.
export function verifyUnitFiles(d, host, ops = hostOperations) {
  const paths = profilePaths(d);
  assertRootPath(UNIT_DIRECTORY, ops);
  const expected = { [d.units.slice]: renderSlice(d), ...Object.fromEntries(UNIT_KEYS.map(key => [d.units[key], renderUnit(d, host, key)])) };
  const own = ops.readdir(UNIT_DIRECTORY).filter(name => name.startsWith(`apollo-${paths.token}-`) || name.startsWith(`apollo-${paths.token}.`));
  must(own.length === Object.keys(expected).length && own.every(name => Object.hasOwn(expected, name)), 'unit_properties');
  for (const [name, text] of Object.entries(expected)) {
    const file = posix.join(UNIT_DIRECTORY, name);
    const info = stats(ops, file);
    must(info?.isFile() && info.uid === 0 && info.nlink === 1 && !(info.mode & 0o022), 'unit_authority');
    must(ops.readText(file) === text, 'unit_properties');
  }
  for (const directory of ['/etc/systemd/system.control', '/run/systemd/system.control', '/run/systemd/system', '/usr/lib/systemd/system']) {
    let names = [];
    try { names = ops.readdir(directory); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    must(!names.some(name => name.startsWith(`apollo-${paths.token}-`) || name.startsWith(`apollo-${paths.token}.`)), 'unit_properties');
  }
}

export function verifyUnitProperties(d, host, ops = hostOperations, keys = ['slice', ...UNIT_KEYS]) {
  const facts = managerFacts(ops);
  for (const key of keys) {
    const unit = key === 'slice' ? d.units.slice : d.units[key];
    const wanted = expectedProperties(d, host, key, { manager: facts, syscalls: facts.syscalls });
    const shown = ops.run(SYSTEMCTL, ['show', '--no-pager', '--all', `--property=${Object.keys(wanted).join(',')}`, unit]);
    must(ok(shown), 'unit_properties');
    assertProperties(parseShow(shown.stdout), wanted);
  }
}

// `systemctl show` prints conditions and assertions as [unprintable] in systemd
// 255, so the admission assertion is read from the D-Bus property.
export function verifyAssertions(d, ops = hostOperations, keys = UNIT_KEYS) {
  const paths = profilePaths(d);
  for (const key of keys) {
    const result = ops.run('/usr/bin/busctl', ['--system', '--json=short', 'get-property', 'org.freedesktop.systemd1',
      objectPath(d.units[key]), 'org.freedesktop.systemd1.Unit', 'Asserts']);
    must(ok(result), 'unit_properties');
    let value;
    try { value = JSON.parse(result.stdout); } catch { throw profileFailure('unit_properties'); }
    must(value?.type === 'a(sbbsi)' && JSON.stringify(value.data.map(entry => entry.slice(0, 4))) ===
      JSON.stringify([['AssertPathExists', false, true, paths.marker]]), 'unit_properties');
    const conditions = ops.run('/usr/bin/busctl', ['--system', '--json=short', 'get-property', 'org.freedesktop.systemd1',
      objectPath(d.units[key]), 'org.freedesktop.systemd1.Unit', 'Conditions']);
    must(ok(conditions) && JSON.parse(conditions.stdout).data.length === 0, 'unit_properties');
  }
}

// `sudo -l` as the control account must list exactly the contract and nothing
// else, without reading the root-only sudoers file.
export function verifySudoers(d, ops = hostOperations) {
  assertRootPath(profilePaths(d).consoleStart, ops, { file: true });
  const listing = ops.run('/usr/bin/sudo', ['-n', '-l']);
  must(ok(listing), 'unit_sudoers');
  // sudo wraps long entries onto continuation lines indented by eight spaces.
  const lines = [];
  for (const line of listing.stdout.split('\n')) {
    if (/^ {8}\S/.test(line) && lines.length) lines[lines.length - 1] += ` ${line.trim()}`;
    else lines.push(line);
  }
  const defaults = lines.filter(line => /^ {4}\S/.test(line) && !line.includes('(')).join(', ').split(/,\s*/);
  const entries = lines.filter(line => /^ {4}\(/.test(line));
  const commands = entries.map(line => /^ {4}\(root\) NOPASSWD: (\S.*)$/.exec(line)?.[1]);
  must(commands.length === entries.length && commands.join('\n') === sudoCommands(d).join('\n'), 'unit_sudoers');
  must(defaults.includes('env_reset') && defaults.includes('use_pty') &&
    !defaults.includes('!env_reset') && !defaults.includes('!use_pty'), 'unit_sudoers');
}

// The result channel is root-owned: `ctl` can read it but cannot create,
// replace or link entries, and `rt` cannot reach the directory at all.
export function verifyResultChannel(d, ops = hostOperations) {
  const paths = profilePaths(d);
  const { control } = d.principals;
  assertRootPath(RESULTS_PARENT, ops);
  const directory = stats(ops, paths.results);
  must(directory?.isDirectory() && directory.uid === 0 && directory.gid === control.gid &&
    (directory.mode & 0o7777) === 0o750, 'result_invalid');
  const expected = CONSOLE_KEYS.map(key => `${d.units[key].slice(0, -'.service'.length)}.json`).sort();
  must(ops.readdir(paths.results).sort().join('\n') === expected.join('\n'), 'result_invalid');
  for (const name of expected) {
    const info = stats(ops, posix.join(paths.results, name));
    must(info?.isFile() && info.nlink === 1 && info.uid === 0 && info.gid === control.gid &&
      (info.mode & 0o7777) === 0o640, 'result_invalid');
  }
}

const MAX_RESULT_BYTES = 64 * 1024;
const INVOCATION_LINE_BYTES = 33;

// Sudo returns a snapshot and exit status captured under the console's result
// lock. A later manual request cannot replace the bytes returned to this call.
export function runConsole(d, key, parse, ops = hostOperations) {
  must(CONSOLE_KEYS.includes(key) && typeof parse === 'function', 'unit_invalid');
  verifyStart(d, key, ops);
  verifyResultChannel(d, ops);
  const paths = profilePaths(d);
  assertRootPath(paths.consoleStart, ops, { file: true });
  let fd;
  try {
    fd = openSync(paths.result(key), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const previous = Buffer.alloc(INVOCATION_LINE_BYTES);
    readSync(fd, previous, 0, previous.length, 0);
    const started = ops.run('/usr/bin/sudo', ['-n', paths.consoleStart, d.units[key]], { timeout: 150_000 });
    must(ok(started), 'result_invalid');
    const bytes = Buffer.from(started.stdout ?? '', 'utf8');
    must(bytes.length > INVOCATION_LINE_BYTES && bytes.length <= MAX_RESULT_BYTES, 'result_invalid');
    const invocation = bytes.subarray(0, INVOCATION_LINE_BYTES);
    must(/^[a-f0-9]{32}\n$/.test(invocation.toString('utf8')) && !invocation.equals(previous), 'result_invalid');
    return parse(JSON.parse(bytes.toString('utf8', INVOCATION_LINE_BYTES)));
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('result_invalid');
  } finally { if (fd !== undefined) closeSync(fd); }
}

export function prepareCustodyControl(descriptorFile, { custodyBinary = '/usr/lib/apollo/apollo-custody-linux', ops = hostOperations } = {}) {
  if (!twoAccountProfileEnabled()) throw profileFailure('runtime_invalid');
  const layout = verifyInstallationPrincipals(descriptorFile);
  const d = layout.descriptor;
  must(Boolean(d.custody_root), 'unit_invalid');
  assertRootPath(custodyBinary, ops, { file: true });
  const host = readHostProfile(d, ops);
  const temp = d.custody_root;
  const environment = Object.freeze({
    PATH: host.path.join(':'),
    LC_ALL: 'C',
    TMP: temp,
    TEMP: temp,
    TMPDIR: temp,
    APOLLO_RUNTIME_CONTEXT: JSON.stringify(runtimeProjection(d)),
  });
  return Object.freeze({ layout, host, environment, custodyBinary });
}

export function verifyInstallationUnits(descriptorFile, ops = hostOperations) {
  const layout = verifyInstallationPrincipals(descriptorFile);
  const d = layout.descriptor;
  must(d.units !== undefined, 'unit_invalid');
  checkedDescriptor(d);
  systemdPreflight(ops);
  const host = readHostProfile(d, ops);
  verifyUnitFiles(d, host, ops);
  verifyUnitProperties(d, host, ops);
  verifyAssertions(d, ops);
  verifySudoers(d, ops);
  verifyResultChannel(d, ops);
  const paths = profilePaths(d);
  must(stats(ops, SUDOERS_DIRECTORY)?.isDirectory(), 'unit_sudoers');
  return Object.freeze({ layout, host, paths });
}

export function unitState(unit, ops = hostOperations) {
  const result = ops.run(SYSTEMCTL, ['show', '--no-pager', '--all', '--property=ActiveState,SubState,MainPID,Result,ExecMainStatus,ControlGroup', unit]);
  must(ok(result), 'unit_properties');
  const state = parseShow(result.stdout);
  return Object.freeze(Object.fromEntries(['ActiveState', 'SubState', 'MainPID', 'Result', 'ExecMainStatus', 'ControlGroup']
    .map(name => [name, state.get(name) ?? ''])));
}

function statusFields(text) {
  const read = name => (new RegExp(`^${name}:[ \\t]*(.*)$`, 'm').exec(text)?.[1] ?? '').trim();
  return { uid: read('Uid').split(/\s+/).map(Number), gid: read('Gid').split(/\s+/).map(Number),
    groups: read('Groups').split(/\s+/).filter(Boolean).map(Number), noNewPrivs: read('NoNewPrivs'),
    capabilities: ['CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb'].map(read) };
}

// After start: the main process of a runtime unit must hold exactly the
// declared identity, with the shared group as its only group and no capability.
export function verifyRunningUnit(d, key, ops = hostOperations) {
  const { runtime } = d.principals;
  const state = unitState(d.units[key], ops);
  must(state.ActiveState === 'active' && /^[1-9][0-9]*$/.test(state.MainPID), 'unit_identity');
  const fields = statusFields(ops.readText(`/proc/${state.MainPID}/status`));
  must(fields.uid.length === 4 && fields.uid.every(uid => uid === runtime.uid) &&
    fields.gid.length === 4 && fields.gid.every(gid => gid === runtime.gid) &&
    fields.groups.length === 1 && fields.groups[0] === runtime.gid && fields.noNewPrivs === '1' &&
    fields.capabilities.every(set => /^0+$/.test(set)), 'unit_identity');
  const groups = ops.run('/usr/bin/id', ['-G', '--', runtime.user]);
  must(ok(groups) && groups.stdout.trim() === String(runtime.gid), 'unit_identity');
  const host = readHostProfile(d, ops);
  verifyUnitProperties(d, host, ops, [key]);
  verifyAssertions(d, ops, [key]);
  assertProcVisibility(ops, { uid: runtime.uid, pids: [Number(state.MainPID)] });
  return Object.freeze({ pid: Number(state.MainPID), ...fields });
}

function verifyStart(d, key, ops) {
  assertAdmissionOpen(d);
  verifyInstallationIdentity(d.principals);
  const host = readHostProfile(d, ops);
  verifyUnitFiles(d, host, ops);
  verifyUnitProperties(d, host, ops, ['slice', key]);
  verifyAssertions(d, ops, [key]);
}

export function startUnit(d, key, ops = hostOperations) {
  must(SERVICE_KEYS.includes(key), 'unit_invalid');
  verifyStart(d, key, ops);
  const result = ops.run('/usr/bin/sudo', ['-n', SYSTEMCTL, 'start', d.units[key]], { timeout: 150_000 });
  must(ok(result), 'unit_identity');
  try { verifyRunningUnit(d, key, ops); }
  catch (error) {
    ops.run('/usr/bin/sudo', ['-n', SYSTEMCTL, 'stop', d.units[key]], { timeout: 60_000 });
    if (isProfileError(error)) throw error;
    throw profileFailure('unit_identity');
  }
}

function cgroupPopulated(state, ops) {
  if (state.ControlGroup === '') return false;
  let text;
  try { text = ops.readText(`/sys/fs/cgroup${state.ControlGroup}/cgroup.events`); }
  catch (error) { if (error?.code === 'ENOENT') return false; throw error; }
  const populated = /^populated (0|1)$/m.exec(text)?.[1];
  must(populated !== undefined, 'backup_stop_uncertain');
  return populated === '1';
}

// ADR-0027 asks for `inactive` units after the stop. systemd 255 leaves a unit
// that needed the final SIGKILL in `failed` (Result=timeout) with its cgroup
// empty, and the control account cannot reset it. The cgroup is the primary
// evidence, so `failed` is accepted only together with a depopulated slice.
const STOPPED_STATES = new Set(['inactive', 'failed']);
const UNIT_STOP_MS = 60_000;
const TOTAL_STOP_MS = 120_000;

// The return of `systemctl stop` certifies nothing. The cgroup of the slice is
// the primary evidence, every registered unit must have stopped, and no process
// may still run with the UID of `rt`.
export async function certifyStop(d, { ops = hostOperations, unitMs = UNIT_STOP_MS, totalMs = TOTAL_STOP_MS, pollMs = 100 } = {}) {
  checkedDescriptor(d);
  const uncertain = () => { throw profileFailure('backup_stop_uncertain'); };
  if (![unitMs, totalMs, pollMs].every(ms => Number.isSafeInteger(ms) && ms > 0)) uncertain();
  const unitBudget = Math.min(unitMs, UNIT_STOP_MS);
  const total = ops.now() + Math.min(totalMs, TOTAL_STOP_MS);
  let deadline = total;
  const remaining = () => {
    const ms = Math.floor(deadline - ops.now());
    if (ms < 1) uncertain();
    return ms;
  };
  const checkedRead = read => (...args) => {
    remaining();
    const value = read(...args);
    remaining();
    return value;
  };
  const bounded = { ...ops, readText: checkedRead(ops.readText), readdir: checkedRead(ops.readdir),
    run(file, args) {
      const result = ops.run(file, args, { timeout: Math.min(unitBudget, remaining()) });
      remaining();
      return result;
    } };

  try {
    assertProcVisibility(bounded);
    const uid = d.principals.runtime.uid;
    const pids = UNIT_KEYS.map(key => unitState(d.units[key], bounded).MainPID)
      .filter(pid => /^[1-9][0-9]*$/.test(pid)).map(Number);
    if (pids.length) assertProcVisibility(bounded, { uid, pids });
    for (const key of UNIT_KEYS) bounded.run('/usr/bin/sudo', ['-n', SYSTEMCTL, 'stop', d.units[key]]);

    deadline = Math.min(total, ops.now() + unitBudget);
    for (;;) {
      const slice = unitState(d.units.slice, bounded);
      const states = UNIT_KEYS.map(key => unitState(d.units[key], bounded));
      if (!cgroupPopulated(slice, bounded) && states.every(state => STOPPED_STATES.has(state.ActiveState)) &&
        processesOfUsers([uid], bounded).length === 0) {
        remaining();
        return Object.freeze({ certified: true });
      }
      await ops.sleep(Math.min(pollMs, remaining()));
    }
  } catch {
    uncertain();
  }
}

// The custody lock is taken before admission is closed and released after it is
// reopened, so two controllers can never be inside their operations together and
// one can never reopen admission under the other. Without the lock the call fails
// closed (or waits up to `lockWaitMs`). A failed operation keeps the marker.
//
// Marker ownership. A pending journal (`journalPending`, a boolean or a function
// read under the lock) rejects with `admission_closed` before anything runs and
// keeps or restores the marker. Without `journalPending` the caller did not say
// whether a marker found at entry is residual, so such a marker is left alone. At
// the end the marker is removed only when this call closed it or when the
// reconciliation declared it residual. keepClosed records the offline restore
// in the marker so a later negative verdict cannot clear it.
//
// `verdictAfterStop` is the journal verdict of a caller whose probe needs the
// writers gone (the SQL probe refuses a database that still has sessions, and
// PostgreSQL keeps the sessions of a role that becomes NOLOGIN). Admission is
// closed and the stop certified first, under the same lock, and only then is the
// verdict read. A pending receipt keeps the marker together with its reason and
// rejects with `admission_closed`; so does a marker that already holds a reason.
// A clear verdict declares an empty marker residual.
//
// keepClosed with recoverOffline defers the reason to `retain`, the second argument
// of the operation, so the persistent marker is reserved for the attempts that
// enter recovery or whose outcome is uncertain, not for a request rejected before
// it changed anything.
// `closedHere` lets a caller release only its own marker on a read-only rejection.
export async function runUnderExclusion(d, operation, {
  lockWaitMs = 0, journalPending, verdictAfterStop, shortcut, keepClosed = false, recoverOffline = false,
  adoptionPreflight, adoptionOperationId, ...options
} = {}) {
  if (journalPending !== undefined && typeof journalPending !== 'boolean' && typeof journalPending !== 'function') {
    throw profileFailure('unit_invalid');
  }
  if ((shortcut !== undefined && typeof shortcut !== 'function') ||
    typeof keepClosed !== 'boolean' || typeof recoverOffline !== 'boolean' ||
    (recoverOffline && journalPending !== undefined) ||
    (verdictAfterStop !== undefined && (typeof verdictAfterStop !== 'function' ||
      journalPending !== undefined || recoverOffline)) ||
    ((adoptionPreflight === undefined) !== (adoptionOperationId === undefined)) ||
    (adoptionPreflight !== undefined && (typeof adoptionPreflight !== 'function' || shortcut !== undefined ||
      journalPending !== undefined ||
      verdictAfterStop !== undefined || keepClosed || recoverOffline))) throw profileFailure('unit_invalid');
  return withCustodyLock(d, async lock => {
    const adoptionMarker = adoptionAdmission(d, lock);
    if (adoptionPreflight !== undefined) {
      if (admissionState(d) === 'offline' && !adoptionMarker) throw profileFailure('admission_closed');
      if (adoptionMarker && adoptionMarker.operationId !== adoptionOperationId) throw profileFailure('admission_closed');
      // Validate before even writing the marker or stopping the new units.
      const { fence, contextDigest } = await adoptionPreflight(lock);
      closeAdmission(d, lock);
      if (!adoptionMarker) retainAdoptionAdmission(d, lock, adoptionOperationId, contextDigest);
      await certifyStop(d, options);
      const result = await operation(lock, fence);
      await fence();
      openAdmission(d, lock);
      return result;
    }
    if (adoptionMarker) throw profileFailure('admission_closed');
    // `shortcut` decides under the lock, before admission is closed or anything is
    // stopped: a result other than undefined is returned as is. Concurrent retries of
    // an operation that already completed are therefore idempotent, because the
    // decision and the closing of admission cannot be separated by another process.
    if (shortcut !== undefined) {
      const early = await shortcut(lock);
      if (early !== undefined) return early;
    }
    if (verdictAfterStop !== undefined) {
      const before = admissionState(d);
      closeAdmission(d, lock);
      await certifyStop(d, options);
      const pending = await verdictAfterStop();
      if (typeof pending !== 'boolean') throw profileFailure('unit_invalid');
      if (pending) {
        retainOfflineAdmission(d, lock);
        throw profileFailure('admission_closed');
      }
      if (before === 'offline') throw profileFailure('admission_closed');
      const outcome = await operation(lock);
      if (keepClosed) retainOfflineAdmission(d, lock);
      else openAdmission(d, lock);
      return outcome;
    }
    // Offline restore and activation reconcile their own receipts after stopping writers.
    const pending = typeof journalPending === 'function' ? await journalPending() : journalPending;
    const markerExisted = recoverOffline ||
      reconcileAdmission(d, { lock, journalPending: journalPending === undefined ? false : pending }) === 'closed';
    const closedHere = closeAdmission(d, lock);
    await certifyStop(d, options);
    // The reason is durable before the operation can change anything, so an
    // exception or a killed process cannot leave a marker that reconciliation clears.
    // Recovery operations defer it to `retain` until they write.
    if (keepClosed && !recoverOffline) retainOfflineAdmission(d, lock);
    const result = await operation(lock, () => retainOfflineAdmission(d, lock), closedHere);
    if (keepClosed) retainOfflineAdmission(d, lock);
    else if (recoverOffline || closedHere || (markerExisted && journalPending !== undefined)) openAdmission(d, lock);
    return result;
  }, { waitMs: lockWaitMs });
}

// Adoption of a one-account installation requires proof that no old launcher,
// credential holder or writer survived outside the new units.
export function assertNoLegacyWriters(d, legacyUids, { ops = hostOperations, excluding = [process.pid] } = {}) {
  assertProcVisibility(ops);
  const uids = [...new Set([...legacyUids, d.principals.runtime.uid])];
  const present = processesOfUsers(uids, ops).filter(pid => !excluding.includes(pid));
  if (present.length) throw profileFailure('adoption_writers_active');
}
