import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeAdmission, openAdmission, reconcileAdmission } from '../../scripts/platform/admission.mjs';
import { acquireCustodyLock, assertCustodyLock, withCustodyLock } from '../../scripts/platform/custody-lock.mjs';
import { assertNoLegacyWriters, assertProcVisibility, certifyStop, processesOfUsers, systemdPreflight } from '../../scripts/platform/systemd-client.mjs';
import {
  CONSOLE_KEYS, SERVICE_KEYS, UNIT_KEYS, assertProperties, checkedDescriptor, expandSyscallGroup, expectedProperties,
  parseExec, parseShow, parseTimespan, parseWords, profilePaths, renderSlice, renderSudoers, renderUnit, renderUnits,
  profileFailure, roleEnvironment, runtimeProjection, sudoCommands, validateHost,
} from '../../scripts/platform/systemd-profile.mjs';

const token = 'abc1';
const descriptor = () => ({
  schema_version: 1, operator_id: 'operator-a', installation_id: 'e115ef41-6bda-44c6-a802-b04af6d9d703', environment: 'local',
  release_sha: 'a'.repeat(40), core_revision: 'b'.repeat(40), runtime_root: '/srv/apollo/a/runtime', database_name: 'apollo_a',
  trusted_origin: 'http://127.0.0.1:8080', cookie_name: 'apollo_a', key_reference: 'keyref:operator-a/app-v1',
  custody_root: '/srv/apollo/a/custody',
  principals: { control: { user: 'a_ctl', uid: 1001, group: 'a_ctl', gid: 1001 },
    runtime: { user: 'a_rt', uid: 1002, group: 'a_shared', gid: 1002 }, shared_group: 'a_shared' },
  units: { http: `apollo-${token}-http.service`, worker: `apollo-${token}-worker.service`, about_pre: `apollo-${token}-about-pre.service`,
    about_rollback: `apollo-${token}-about-rollback.service`, observe: `apollo-${token}-observe-report.service`,
    observe_evaluate: `apollo-${token}-observe-evaluate.service`, slice: `apollo-${token}.slice` },
});
const host = () => ({ schema_version: 1, path: ['/usr/bin', '/bin'], other_roots: ['/srv/apollo/b/runtime'],
  exec: Object.fromEntries(UNIT_KEYS.map(key => [key, ['/usr/bin/php', '-d', 'display_errors=0', `/opt/apollo/${key}.php`]])) });

test('every unit pins the directives of ADR-0027 and none of the forbidden ones', () => {
  const d = descriptor();
  for (const key of UNIT_KEYS) {
    const lines = renderUnit(d, host(), key).split('\n');
    const has = line => lines.includes(line);
    for (const line of ['User=a_rt', 'Group=a_shared', 'SupplementaryGroups=', 'NoNewPrivileges=yes', 'CapabilityBoundingSet=',
      'AmbientCapabilities=', 'UMask=0007', 'RestrictSUIDSGID=yes', 'LockPersonality=yes', 'FileDescriptorStoreMax=0',
      'NotifyAccess=none', 'KillMode=control-group', 'SendSIGKILL=yes', 'TimeoutStopSec=30s', 'Delegate=no', 'Restart=no',
      'StartLimitIntervalSec=0', 'ProtectSystem=strict', 'ProtectHome=yes', 'PrivateDevices=yes', 'ProtectProc=invisible',
      'ProcSubset=pid', 'ProtectControlGroups=yes', 'SystemCallFilter=@system-service', 'StandardInput=null',
      'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6', `Slice=apollo-${token}.slice`,
      `AssertPathExists=!/var/lib/apollo/${token}/admission-closed`]) assert(has(line), `${key} lacks ${line}`);
    assert(has('ReadWritePaths=/srv/apollo/a/runtime/storage /srv/apollo/a/runtime/cache /srv/apollo/a/runtime/tmp'));
    assert(has('InaccessiblePaths=/srv/apollo/a/custody /srv/apollo/b/runtime /var/lib/apollo'));
    assert(lines.some(line => line.startsWith('ExecStart=/usr/bin/env -i -- ') && line.includes(' /usr/bin/php ')));
    for (const forbidden of ['DynamicUser', 'EnvironmentFile', 'PassEnvironment', 'Environment=', 'ExecStartPre', 'ExecStartPost',
      'ExecStop=', 'ExecStopPost', 'ExecReload', 'Sockets', 'ListenStream', 'Restart=on', 'ExecStart=+', 'ExecStart=!', 'ExecStart=-', 'ExecStart=@']) {
      assert(!lines.some(line => line.startsWith(forbidden)), `${key} contains ${forbidden}`);
    }
    if (CONSOLE_KEYS.includes(key)) {
      for (const line of ['Type=oneshot', 'TimeoutStartSec=120s', 'RuntimeMaxSec=150s', 'StandardError=journal',
        `StandardOutput=truncate:/var/lib/apollo-results/${token}/${d.units[key].replace('.service', '')}.json`]) assert(has(line), `${key} lacks ${line}`);
    } else {
      for (const line of ['Type=exec', 'StandardOutput=journal']) assert(has(line));
      assert(!lines.some(line => /^(TimeoutStartSec|RuntimeMaxSec)=/.test(line)));
    }
  }
  assert.deepEqual(Object.keys(renderUnits(d, host())).sort(), [d.units.slice, ...UNIT_KEYS.map(key => d.units[key])].sort());
  assert(renderSlice(d).includes('[Slice]'));
});

test('sudoers lists exactly start and stop of the own units', () => {
  const d = descriptor();
  const text = renderSudoers(d);
  const lines = text.split('\n').filter(line => line && !line.startsWith('#'));
  assert.deepEqual(lines.slice(0, 2), ['Defaults:a_ctl env_reset', 'Defaults:a_ctl use_pty']);
  const commands = lines.slice(2);
  assert.equal(commands.length, 12);
  assert.deepEqual(commands, sudoCommands(d).map(command => `a_ctl ALL=(root) NOPASSWD: ${command}`));
  for (const key of UNIT_KEYS) {
    const unit = d.units[key];
    assert(sudoCommands(d).includes(`/usr/bin/systemctl stop ${unit}`));
    if (CONSOLE_KEYS.includes(key)) {
      assert(sudoCommands(d).includes(`/etc/apollo/abc1/start-console ${unit}`));
      assert(!sudoCommands(d).includes(`/usr/bin/systemctl start ${unit}`));
    } else {
      assert(sudoCommands(d).includes(`/usr/bin/systemctl start ${unit}`));
    }
  }
  assert(!/[*?[\]!]|status|restart|kill|edit|set-property|systemd-run|ALL=\(ALL\)/.test(commands.join('\n')));
});

test('the descriptor and host profile are closed over a narrow alphabet', () => {
  assert.equal(checkedDescriptor(descriptor()), token);
  const mutations = [d => { d.units.slice = 'apollo-abc-1.slice'; }, d => { d.units.worker = 'apollo-abc2-worker.service'; },
    d => { d.runtime_root = '/srv/apollo/a b/runtime'; }, d => { d.runtime_root = '/srv/../runtime'; },
    d => { d.principals.runtime.user = 'A;rm'; }, d => { d.custody_root = '/srv/apollo/a/runtime/custody'; },
    d => { d.trusted_origin = 'http://x/%n'; }, d => { d.cookie_name = 'a"b'; }];
  for (const mutate of mutations) {
    const d = descriptor();
    mutate(d);
    assert.throws(() => checkedDescriptor(d), { code: 'unit_invalid' });
  }
  validateHost(host());
  for (const mutate of [h => { h.exec.http[0] = 'php'; }, h => { h.exec.http[0] = '+/usr/bin/php'; }, h => { h.exec.http.push('a b'); },
    h => { h.exec.http.push('$X'); }, h => { h.exec.http.push('%n'); }, h => { h.path.push('relative'); }, h => { h.extra = 1; },
    h => { delete h.exec.worker; }, h => { h.other_roots = ['/b', '/a']; }, h => { h.exec.http = []; }]) {
    const h = host();
    mutate(h);
    assert.throws(() => validateHost(h), { code: 'unit_invalid' });
  }
});

test('the runtime environment is a closed projection with protected cache paths', () => {
  const d = descriptor();
  const entries = roleEnvironment('runtime', d, host());
  const env = Object.fromEntries(entries);
  assert.deepEqual(Object.keys(JSON.parse(env.APOLLO_RUNTIME_CONTEXT)),
    ['schema_version', 'operator_id', 'installation_id', 'environment', 'runtime_root', 'database_name', 'trusted_origin', 'cookie_name']);
  assert.deepEqual(JSON.parse(env.APOLLO_RUNTIME_CONTEXT), runtimeProjection(d));
  for (const secret of ['release_sha', 'core_revision', 'key_reference', 'custody', 'principals', 'units', 'uid']) {
    assert(!entries.some(([, value]) => value.includes(secret)), secret);
  }
  assert.equal(entries.length, new Set(entries.map(([key]) => key)).size);
  assert.deepEqual(Object.keys(env).filter(key => /^APP_.*_CACHE$/.test(key)).map(key => env[key]),
    ['config.php', 'packages.php', 'services.php', 'routes-v7.php', 'events.php'].map(name => `/srv/apollo/a/runtime/bootstrap-cache/${name}`));
  assert.equal(env.LARAVEL_STORAGE_PATH, '/srv/apollo/a/runtime/storage');
  assert.equal(env.PATH, '/usr/bin:/bin');
  assert.equal(env.LC_ALL, 'C');
  assert.deepEqual([env.TEMP, env.TMP, env.TMPDIR], Array(3).fill('/srv/apollo/a/runtime/tmp'));
  assert(!('APOLLO_HTTP_INSTANCE' in env), 'The listener instance is generated inside the process');
  const workspaceName = 'adoption-build-12345678-0000-4000-8000-000000000000';
  const build = Object.fromEntries(roleEnvironment('cache-build', d, host(), workspaceName));
  assert.deepEqual(Object.keys(build), Object.keys(env));
  for (const [key, value] of Object.entries(build)) {
    if (/CACHE$|STORAGE_PATH|^TEMP$|^TMP$|^TMPDIR$/.test(key) && key !== 'CACHE_STORE') {
      assert(value.startsWith(`/srv/apollo/a/custody/${workspaceName}/`), `${key} must stay in protected work storage`);
    }
    assert(!value.includes('/srv/apollo/a/runtime/cache'));
  }
  assert.throws(() => roleEnvironment('cache-build', d, host()), { code: 'unit_invalid' });
  assert.throws(() => roleEnvironment('other', d, host()), { code: 'unit_invalid' });
});

test('systemd text parsers handle quoting, timespans, exec records and syscall groups', () => {
  assert.deepEqual(parseWords('A=1 "B={\\"x\\":\\"y z\\"}" C='), ['A=1', 'B={"x":"y z"}', 'C=']);
  assert.throws(() => parseWords('"unterminated'), { code: 'unit_properties' });
  assert.throws(() => parseWords('"bad\\q"'), { code: 'unit_properties' });
  assert.equal(parseTimespan('2min 30s'), 150e6);
  assert.equal(parseTimespan('30s'), 30e6);
  assert.equal(parseTimespan('infinity'), Infinity);
  assert.equal(parseTimespan('0'), 0);
  assert.throws(() => parseTimespan('soon'), { code: 'unit_properties' });
  assert.equal(parseExec('{ path=/usr/bin/php ; argv[]=/usr/bin/php -d x ; ignore_errors=no ; start_time=[n/a] }'), '/usr/bin/php|/usr/bin/php -d x|');
  assert.equal(parseExec('{ path=/p ; argv[]=/p a ; flags=privileged ; start_time=[n/a] }'), '/p|/p a|privileged');
  assert.throws(() => parseExec('{ path=/p ; argv[]=/p ; ignore_errors=yes ; x }'), { code: 'unit_properties' });
  const listing = '@system-service\n    # note\n    @basic-io\n    brk\n@basic-io\n    # note\n    close\n    read\n';
  assert.deepEqual(expandSyscallGroup(listing, '@system-service'), ['brk', 'close', 'read']);
  assert.throws(() => expandSyscallGroup('@a\n    @b\n@b\n    @a\n', '@a'), { code: 'unit_properties' });
  assert.throws(() => expandSyscallGroup(listing, '@missing'), { code: 'unit_properties' });
});

function shown(d, key, overrides = {}, { drop = [] } = {}) {
  const wanted = expectedProperties(d, host(), key, { manager: { timeoutStartUSec: 90e6 }, syscalls: ['brk', 'close', 'read'] });
  const text = {
    Environment: '',
    ExecStart: '', ExecStartEx: '', TimeoutStopUSec: '30s', TimeoutStartUSec: '1min 30s', RuntimeMaxUSec: 'infinity', StartLimitIntervalUSec: '0',
    SystemCallFilter: 'brk close read',
  };
  const argv = ['/usr/bin/env', '-i', '--', ...roleEnvironment('runtime', d, host()).map(([k, v]) => `${k}=${v}`)];
  if (CONSOLE_KEYS.includes(key)) {
    argv.push('/bin/sh', '-c', 'printf "%s\\n" "$$1" || exit 1; shift; exec "$$@"', 'apollo-console', '${INVOCATION_ID}');
  }
  argv.push(...(host().exec[key] ?? ['/x']));
  text.ExecStart = `{ path=${argv[0]} ; argv[]=${argv.join(' ')} ; ignore_errors=no ; start_time=[n/a] }`;
  text.ExecStartEx = `{ path=${argv[0]} ; argv[]=${argv.join(' ')} ; flags= ; start_time=[n/a] }`;
  if (CONSOLE_KEYS.includes(key)) { text.TimeoutStartUSec = '2min'; text.RuntimeMaxUSec = '2min 30s'; }
  const actual = new Map();
  for (const [name, value] of Object.entries(wanted)) {
    if (name in text) actual.set(name, text[name]);
    else actual.set(name, typeof value === 'string' ? value : value.set);
  }
  for (const [name, value] of Object.entries(overrides)) actual.set(name, value);
  for (const name of drop) actual.delete(name);
  return { actual, wanted };
}

test('the closed property list matches the contract and fails on any drift', () => {
  const d = descriptor();
  for (const key of ['slice', ...UNIT_KEYS]) {
    const { actual, wanted } = shown(d, key);
    assert.doesNotThrow(() => assertProperties(actual, wanted), key);
  }
  const drift = { NoNewPrivileges: 'no', User: 'a_ctl', Group: 'a_ctl', SupplementaryGroups: 'a_ctl', DynamicUser: 'yes', CapabilityBoundingSet: 'cap_kill',
    AmbientCapabilities: 'cap_kill', UMask: '0022', EnvironmentFiles: '/etc/x', PassEnvironment: 'X', UnsetEnvironment: 'X', KillMode: 'process',
    SendSIGKILL: 'no', Delegate: 'yes', Restart: 'always', Type: 'simple', ProtectSystem: 'full', PrivateDevices: 'no', DropInPaths: '/etc/x.d/y.conf',
    SourcePath: '/etc/x', NeedDaemonReload: 'yes', ExecStartPre: '{ path=/bin/true }', Requires: 'x.target', Wants: 'x.target', BindsTo: 'x.service',
    TimeoutStopUSec: '5min', StandardOutput: 'file', RestrictAddressFamilies: 'AF_UNIX AF_INET AF_INET6 AF_NETLINK', SystemCallFilter: 'brk close read ptrace',
    FragmentPath: '/run/systemd/system/x.service', ExecStartEx: '{ path=/usr/bin/php ; argv[]=/usr/bin/php -d display_errors=0 /opt/apollo/http.php ; flags=privileged ; x }',
    InaccessiblePaths: '/var/lib/apollo' };
  for (const [name, value] of Object.entries(drift)) {
    const { actual, wanted } = shown(d, 'http', { [name]: value });
    assert.throws(() => assertProperties(actual, wanted), { code: 'unit_properties' }, name);
  }
  // A missing property fails, except list-valued ones that systemd omits when empty.
  const { actual, wanted } = shown(d, 'http', {}, { drop: ['NoNewPrivileges'] });
  assert.throws(() => assertProperties(actual, wanted), { code: 'unit_properties' });
  const omitted = shown(d, 'http', {}, { drop: ['ExecStartPre', 'EnvironmentFiles', 'ExecReload'] });
  assert.doesNotThrow(() => assertProperties(omitted.actual, omitted.wanted));
  const extra = shown(d, 'http', { Unlisted: 'x' });
  assert.throws(() => assertProperties(extra.actual, extra.wanted), { code: 'unit_properties' });
  // The syscall filter must stay inside the expansion and may omit only a few names.
  const few = shown(d, 'http', { SystemCallFilter: 'brk close' });
  assert.doesNotThrow(() => assertProperties(few.actual, few.wanted), 'a few unresolved names are tolerated');
  const empty = shown(d, 'http', { SystemCallFilter: '' });
  assert.throws(() => assertProperties(empty.actual, empty.wanted), { code: 'unit_properties' });
  assert.deepEqual([...parseShow('A=1\nB=\n').entries()], [['A', '1'], ['B', '']]);
  assert.throws(() => parseShow('A=1\nA=2\n'), { code: 'unit_properties' });
});

test('profile paths are fixed per installation', () => {
  const paths = profilePaths(descriptor());
  assert.equal(paths.marker, '/var/lib/apollo/abc1/admission-closed');
  assert.equal(paths.sudoers, '/etc/sudoers.d/apollo-abc1');
  assert.equal(paths.host, '/etc/apollo/abc1/host.json');
  assert.equal(paths.result('observe'), '/var/lib/apollo-results/abc1/apollo-abc1-observe-report.json');
  assert.deepEqual(SERVICE_KEYS, ['http', 'worker']);
});

// ---- Stop certification with a scripted host -------------------------------------------
function scriptedHost(d, { mountinfo, procStatus = 'Uid:\t0\t0\t0\t0', units, slice, events, processes = [], start = 0 }) {
  const calls = [];
  let clock = start;
  const ops = {
    calls,
    run(file, args) {
      calls.push([file, ...args]);
      if (file === '/usr/bin/sudo') return { status: 0, stdout: '', stderr: '' };
      const unit = args.at(-1);
      const current = unit === d.units.slice ? slice(clock) : units(unit, clock);
      return { status: 0, stdout: Object.entries(current).map(([k, v]) => `${k}=${v}`).join('\n'), stderr: '' };
    },
    readText(path) {
      if (path === '/proc/self/mountinfo') return mountinfo;
      if (path === '/proc/1/status') return procStatus;
      if (path.endsWith('/cgroup.events')) return events(clock);
      const pid = /^\/proc\/(\d+)\/status$/.exec(path)?.[1];
      if (pid && processes.some(entry => String(entry.pid) === pid)) return `Uid:\t${processes.find(entry => String(entry.pid) === pid).uid}`.padEnd(40) + '\n';
      throw Object.assign(new Error('absent'), { code: 'ENOENT' });
    },
    readdir: () => ['1', '2', 'self', ...processes.map(entry => String(entry.pid))],
    now: () => clock,
    sleep: async ms => { clock += ms; },
  };
  return ops;
}
const PROC = '25 20 0:23 / /proc rw,nosuid,nodev,noexec,relatime shared:5 - proc proc rw\n';
const state = (active, group = '') => ({ ActiveState: active, SubState: active, MainPID: '0', Result: 'success', ExecMainStatus: '0', ControlGroup: group });

test('stop is certified only by an empty cgroup, stopped units and no rt process', async () => {
  const d = descriptor();
  const populatedUntil = limit => time => `populated ${time < limit ? 1 : 0}\nfrozen 0\n`;
  const base = { mountinfo: PROC, units: () => state('inactive'), slice: () => state('active', '/apollo.slice/apollo-abc1.slice') };
  let ops = scriptedHost(d, { ...base, events: populatedUntil(500) });
  assert.deepEqual(await certifyStop(d, { ops, pollMs: 100 }), { certified: true });
  assert(ops.calls.filter(call => call[0] === '/usr/bin/sudo').length === UNIT_KEYS.length);
  assert(ops.calls.filter(call => call[0] === '/usr/bin/sudo').every(call => /^\/usr\/bin\/systemctl$/.test(call[2]) && call[3] === 'stop'));
  // A nonexistent cgroup also certifies.
  ops = scriptedHost(d, { ...base, slice: () => state('inactive'), events: () => { throw new Error('unused'); } });
  assert.deepEqual(await certifyStop(d, { ops }), { certified: true });
  // The return of systemctl stop is no certificate: the cgroup stays populated until the deadline.
  ops = scriptedHost(d, { ...base, events: populatedUntil(Infinity) });
  await assert.rejects(certifyStop(d, { ops, unitMs: 1000, totalMs: 5000, pollMs: 100 }), { code: 'backup_stop_uncertain' });
  // failed with a populated cgroup behaves like deactivating, and failed with an empty one is accepted.
  ops = scriptedHost(d, { ...base, units: unit => state(unit === d.units.worker ? 'failed' : 'inactive'), events: populatedUntil(Infinity) });
  await assert.rejects(certifyStop(d, { ops, unitMs: 1000, totalMs: 5000, pollMs: 100 }), { code: 'backup_stop_uncertain' });
  ops = scriptedHost(d, { ...base, units: unit => state(unit === d.units.worker ? 'failed' : 'inactive'), events: populatedUntil(0) });
  assert.deepEqual(await certifyStop(d, { ops }), { certified: true });
  // A unit still deactivating never certifies even when the slice looks empty.
  ops = scriptedHost(d, { ...base, units: unit => state(unit === d.units.worker ? 'deactivating' : 'inactive'), events: populatedUntil(0) });
  await assert.rejects(certifyStop(d, { ops, unitMs: 1000, totalMs: 5000, pollMs: 100 }), { code: 'backup_stop_uncertain' });
  // Secondary evidence: a process with the UID of rt keeps the stop uncertain.
  ops = scriptedHost(d, { ...base, events: populatedUntil(0), processes: [{ pid: 4242, uid: '1002\t1002\t1002\t1002' }] });
  await assert.rejects(certifyStop(d, { ops, unitMs: 1000, totalMs: 5000, pollMs: 100 }), { code: 'backup_stop_uncertain' });
  for (const uid of ['1000\t1002\t1000\t1000', '1000\t1000\t1002\t1000', '1000\t1000\t1000\t1002']) {
    assert.deepEqual(processesOfUsers([1002], scriptedHost(d, { ...base, events: populatedUntil(0), processes: [{ pid: 7, uid }] })), [7], uid);
  }
  assert.deepEqual(processesOfUsers([1002], scriptedHost(d, { ...base, events: populatedUntil(0), processes: [{ pid: 7, uid: '1000\t1000\t1000\t1000' }] })), []);
});

test('hidepid or an unreadable /proc makes the scan untrustworthy before any stop is requested', async () => {
  const d = descriptor();
  const base = { units: () => state('inactive'), slice: () => state('inactive'), events: () => 'populated 0\n' };
  for (const options of ['hidepid=2', 'hidepid=1', 'hidepid=invisible', 'hidepid=noaccess', 'hidepid=ptraceable']) {
    const mountinfo = `25 20 0:23 / /proc rw,nosuid,relatime shared:5 - proc proc rw,${options}\n`;
    const ops = scriptedHost(d, { ...base, mountinfo });
    await assert.rejects(certifyStop(d, { ops }), { code: 'backup_stop_uncertain' }, options);
    assert.equal(ops.calls.length, 0, 'No stop may be requested');
    assert.throws(() => assertProcVisibility(ops), { code: 'backup_stop_uncertain' });
    assert.throws(() => assertNoLegacyWriters(d, [1], { ops }), { code: 'backup_stop_uncertain' });
  }
  const perMount = `25 20 0:23 / /proc rw,nosuid,hidepid=2 shared:5 - proc proc rw\n`;
  assert.throws(() => assertProcVisibility(scriptedHost(d, { ...base, mountinfo: perMount })), { code: 'backup_stop_uncertain' });
  assert.throws(() => assertProcVisibility(scriptedHost(d, { ...base, mountinfo: PROC, procStatus: 'Name: init' })), { code: 'backup_stop_uncertain' });
  assert.doesNotThrow(() => assertProcVisibility(scriptedHost(d, { ...base, mountinfo: `${PROC}26 20 0:24 / /proc/sys ro - proc proc hidepid=off\n` })));
  assert.doesNotThrow(() => assertProcVisibility(scriptedHost(d, { ...base, mountinfo: PROC.replace('proc rw', 'proc rw,hidepid=0') })));
});

test('legacy writers outside the units block adoption', () => {
  const d = descriptor();
  const base = { mountinfo: PROC, units: () => state('inactive'), slice: () => state('inactive'), events: () => 'populated 0\n' };
  const clean = scriptedHost(d, base);
  assert.doesNotThrow(() => assertNoLegacyWriters(d, [500], { ops: clean, excluding: [] }));
  const busy = scriptedHost(d, { ...base, processes: [{ pid: 91, uid: '500\t500\t500\t500' }] });
  assert.throws(() => assertNoLegacyWriters(d, [500], { ops: busy, excluding: [] }), { code: 'adoption_writers_active' });
  assert.doesNotThrow(() => assertNoLegacyWriters(d, [500], { ops: busy, excluding: [91] }));
  const runtimeProcess = scriptedHost(d, { ...base, processes: [{ pid: 92, uid: '1002\t1002\t1002\t1002' }] });
  assert.throws(() => assertNoLegacyWriters(d, [500], { ops: runtimeProcess, excluding: [] }), { code: 'adoption_writers_active' });
});

test('an incomplete UID scan blocks stop and adoption, except for vanished processes', async () => {
  const d = descriptor();
  const base = { mountinfo: PROC, units: () => state('inactive'), slice: () => state('inactive'), events: () => '' };
  for (const status of ['Name: fixture', 'Uid: 0 0 abc 0', 'Uid: 0 0 0 0\nUid: 0 0 0 0',
    'Uid: 0 0 0 4294967295', 'EACCES', 'EPERM', 'EIO']) {
    const ops = scriptedHost(d, base);
    const read = ops.readText;
    ops.readText = path => {
      if (path !== '/proc/2/status') return read(path);
      if (/^E/.test(status)) throw Object.assign(new Error('unreadable'), { code: status });
      return status;
    };
    await assert.rejects(certifyStop(d, { ops }), { code: 'backup_stop_uncertain' }, status);
    assert.throws(() => assertNoLegacyWriters(d, [], { ops }), { code: 'backup_stop_uncertain' }, status);
  }
  for (const code of ['ENOENT', 'ESRCH']) {
    const ops = scriptedHost(d, base);
    const read = ops.readText;
    ops.readText = path => {
      if (path === '/proc/2/status') throw Object.assign(new Error('vanished'), { code });
      return read(path);
    };
    assert.deepEqual(await certifyStop(d, { ops }), { certified: true }, code);
  }
});

test('stop checks that the scan sees the systemd runtime PID before it stops the unit', async () => {
  const d = descriptor();
  const base = { mountinfo: PROC, units: unit => unit === d.units.http ? { ...state('active'), MainPID: '42' } : state('inactive'),
    slice: () => state('inactive'), events: () => '', processes: [{ pid: 42, uid: '1002 1002 1002 1002' }] };
  const witness = { uid: 1002, pids: [42] };
  assert.doesNotThrow(() => assertProcVisibility(scriptedHost(d, base), witness));
  const hidden = scriptedHost(d, { ...base, processes: [{ pid: 43, uid: '1002 1002 1002 1002' }] });
  assert.throws(() => assertProcVisibility(hidden, witness), { code: 'backup_stop_uncertain' });
  await assert.rejects(certifyStop(d, { ops: hidden }), { code: 'backup_stop_uncertain' });
  assert(!hidden.calls.some(call => call.includes('stop')));
});

test('stop caps each query and wait by remaining time, rejecting late empty evidence', async () => {
  const d = descriptor();
  const base = { mountinfo: PROC, units: () => state('inactive'), slice: () => state('inactive'), events: () => '' };
  const late = scriptedHost(d, base);
  const run = late.run;
  const budgets = [];
  let spent = 0;
  late.now = () => spent;
  late.run = (file, args, options) => {
    const budget = 100 - spent;
    budgets.push([options.timeout, budget]);
    spent += args[0] === 'show' && args.at(-1) === d.units.slice ? budget : 3;
    return run(file, args);
  };
  await assert.rejects(certifyStop(d, { ops: late, unitMs: 100, totalMs: 100 }), { code: 'backup_stop_uncertain' });
  for (const [supplied, remaining] of budgets) assert.equal(supplied, remaining, 'each query must get the remaining deadline');
  assert.equal(spent, 100, 'late reply must reach the deadline');
  assert.equal(late.calls.at(-1).at(-1), d.units.slice, 'no queries after the late reply');

  const waiting = scriptedHost(d, { ...base, units: () => state('deactivating') });
  const waits = [];
  const sleep = waiting.sleep;
  waiting.sleep = ms => { waits.push(ms); return sleep(ms); };
  await assert.rejects(certifyStop(d, { ops: waiting, unitMs: 100, totalMs: 100, pollMs: 60 }), { code: 'backup_stop_uncertain' });
  assert.deepEqual(waits, [60, 40]);

  const scan = scriptedHost(d, base);
  const read = scan.readText;
  let expired = false;
  scan.now = () => expired ? 100 : 0;
  scan.readText = path => {
    if (path === '/proc/2/status') expired = true;
    return read(path);
  };
  await assert.rejects(certifyStop(d, { ops: scan, unitMs: 100, totalMs: 100 }), { code: 'backup_stop_uncertain' });
});

test('the systemd preflight requires PID 1 systemd, a minimum version, cgroup v2 and a recent kernel', () => {
  const ok = { readText: path => (path === '/proc/1/comm' ? 'systemd\n' : ''), kernel: () => '6.8.0-1',
    run: (file, args) => (file === '/usr/bin/stat' ? { status: 0, stdout: 'cgroup2fs\n', stderr: '' } : { status: 0, stdout: 'systemd 255 (255.4)\n', stderr: '' }) };
  assert.doesNotThrow(() => systemdPreflight(ok));
  const cases = [{ readText: path => (path === '/proc/1/comm' ? 'init\n' : '') }, { kernel: () => '5.14.0' }, { kernel: () => '4.19.0' },
    { run: file => (file === '/usr/bin/stat' ? { status: 0, stdout: 'tmpfs\n' } : { status: 0, stdout: 'systemd 255\n' }) },
    { run: file => (file === '/usr/bin/stat' ? { status: 0, stdout: 'cgroup2fs\n' } : { status: 0, stdout: 'systemd 254 (254.5)\n' }) },
    { readText: path => { if (path === '/proc/1/comm') return 'systemd\n'; throw new Error('no controllers'); } }];
  for (const override of cases) assert.throws(() => systemdPreflight({ ...ok, ...override }), { code: 'systemd_preflight' });
});

test('the preflight recognizes its own profile errors by type instead of rewriting them', () => {
  const own = { readText: () => { throw profileFailure('unit_invalid'); }, kernel: () => '6.8.0', run: () => ({ status: 0, stdout: '' }) };
  assert.throws(() => systemdPreflight(own), { code: 'unit_invalid' });
});

test('runtime roots and executables hidden by ProtectHome are rejected', () => {
  for (const root of ['/home/apollo/runtime', '/root/runtime', '/run/user/1000/runtime', '/home']) {
    const d = descriptor();
    d.runtime_root = root;
    assert.throws(() => checkedDescriptor(d), { code: 'runtime_root_hidden' }, root);
  }
  for (const root of ['/homes/apollo', '/srv/home/runtime', '/rootfs/x', '/run/users/1']) {
    const d = descriptor();
    d.runtime_root = root;
    assert.equal(checkedDescriptor(d), token, root);
  }
  for (const executable of ['/home/tool/php', '/root/php', '/run/user/1/php']) {
    const h = host();
    h.exec.http[0] = executable;
    assert.throws(() => validateHost(h), { code: 'runtime_root_hidden' }, executable);
  }
});

test('one custody lock per installation is exclusive, non-blocking by default and bound to its handle',
  { skip: process.platform !== 'linux' }, async t => {
    const custody = mkdtempSync(join(tmpdir(), 'apollo-custody-lock-'));
    t.after(() => rmSync(custody, { recursive: true }));
    const d = { custody_root: custody, principals: { control: { uid: process.getuid() } } };
    const other = { ...d, custody_root: tmpdir() };
    const lock = acquireCustodyLock(d);
    assert.doesNotThrow(() => assertCustodyLock(lock, d));
    assert.throws(() => assertCustodyLock(lock, other), { code: 'unit_invalid' });
    assert.throws(() => acquireCustodyLock(d), { code: 'custody_locked' });
    assert.throws(() => acquireCustodyLock(d, { waitMs: 1000 }), { code: 'custody_locked' });
    assert.throws(() => assertCustodyLock({ custody }, d), { code: 'unit_invalid' });
    lock.release();
    lock.release();
    assert.throws(() => assertCustodyLock(lock, d), { code: 'unit_invalid' });
    await withCustodyLock(d, async inner => {
      assert.throws(() => acquireCustodyLock(d), { code: 'custody_locked' });
      assertCustodyLock(inner, d);
    });
    await assert.rejects(withCustodyLock(d, async () => { throw new Error('operation failed'); }), /operation failed/);
    acquireCustodyLock(d).release();
    assert.throws(() => acquireCustodyLock(d, { waitMs: -1 }), { code: 'unit_invalid' });
  });

function custodyFixture(t) {
  const custody = mkdtempSync(join(tmpdir(), 'apollo-custody-id-'));
  t.after(() => { rmSync(custody, { recursive: true, force: true }); rmSync(`${custody}.old`, { recursive: true, force: true }); });
  const d = { ...descriptor(), custody_root: custody };
  d.principals.control.uid = process.getuid();
  return { custody, d };
}

test('a held custody lock is told apart from a failure to acquire it, and reconciliation never reports open for either',
  { skip: process.platform !== 'linux' }, t => {
    const { custody, d } = custodyFixture(t);
    const missing = { ...d, custody_root: `${custody}/absent` };
    assert.throws(() => acquireCustodyLock(missing), { code: 'custody_unavailable' });
    const foreign = structuredClone(d);
    foreign.principals.control.uid = process.getuid() + 1;
    assert.throws(() => acquireCustodyLock(foreign), { code: 'custody_unavailable' });
    assert.throws(() => reconcileAdmission(missing, { journalPending: false }), { code: 'custody_unavailable' });
    assert.throws(() => reconcileAdmission(missing, { journalPending: true }), { code: 'custody_unavailable' });
    assert.throws(() => reconcileAdmission(foreign, { journalPending: () => false }), { code: 'custody_unavailable' });
    const held = acquireCustodyLock(d);
    try {
      assert.throws(() => acquireCustodyLock(d), { code: 'custody_locked' });
      // A known pending journal is closed whoever holds the lock, without reading the marker.
      assert.throws(() => reconcileAdmission(d, { journalPending: true }), { code: 'admission_closed' });
    } finally { held.release(); }
  });

test('the custody lock is bound to the identity of the directory it was taken on',
  { skip: process.platform !== 'linux' }, t => {
    const { custody, d } = custodyFixture(t);
    const lock = acquireCustodyLock(d);
    assert.doesNotThrow(() => assertCustodyLock(lock, d));
    renameSync(custody, `${custody}.old`);
    mkdirSync(custody, { mode: 0o700 });
    assert.throws(() => assertCustodyLock(lock, d), { code: 'custody_unavailable' });
    // The marker functions check the identity before touching any path.
    assert.throws(() => closeAdmission(d, lock), { code: 'custody_unavailable' });
    assert.throws(() => openAdmission(d, lock), { code: 'custody_unavailable' });
    lock.release();
    // A directory replaced by a symbolic link to the original does not restore it either.
    const second = acquireCustodyLock(d);
    rmSync(custody, { recursive: true });
    symlinkSync(`${custody}.old`, custody);
    assert.throws(() => assertCustodyLock(second, d), { code: 'custody_unavailable' });
    second.release();
  });
