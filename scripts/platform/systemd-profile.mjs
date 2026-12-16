import { lstatSync, readlinkSync } from 'node:fs';
import { posix } from 'node:path';
import { EXECUTABLE_CACHES } from './installation-principals.mjs';

// ADR-0027: the renderer and control account share the same profile contract.

export const SYSTEMD_MINIMUM_VERSION = 255;
export const ADMISSION_PARENT = '/var/lib/apollo';
export const RESULTS_PARENT = '/var/lib/apollo-results';
export const HOST_PARENT = '/etc/apollo';
export const UNIT_DIRECTORY = '/etc/systemd/system';
export const SUDOERS_DIRECTORY = '/etc/sudoers.d';
export const SERVICE_KEYS = Object.freeze(['http', 'worker']);
export const CONSOLE_KEYS = Object.freeze(['about_pre', 'about_rollback', 'observe', 'observe_evaluate']);
export const UNIT_KEYS = Object.freeze([...SERVICE_KEYS, ...CONSOLE_KEYS]);

const MESSAGES = Object.freeze({
  runtime_invalid: 'Deployment runtime is invalid.',
  unit_invalid: 'Systemd profile input is invalid.',
  custody_locked: 'The custody lock of the installation is held.',
  custody_unavailable: 'The custody lock of the installation could not be acquired.',
  runtime_root_hidden: 'The runtime root is hidden from the units by ProtectHome=yes.',
  unit_identity: 'Systemd unit identity does not match the installation.',
  unit_properties: 'Systemd unit properties do not match the contract.',
  unit_authority: 'Systemd unit authority is not held by root.',
  unit_sudoers: 'Sudo authorization does not match the contract.',
  systemd_preflight: 'The host does not provide the required systemd profile.',
  admission_closed: 'Admission is closed.',
  admission_invalid: 'Admission marker is invalid.',
  backup_stop_uncertain: 'Writer exclusion could not be certified.',
  adoption_writers_active: 'Legacy writers are still active. The host administrator must stop all processes of the legacy execution accounts.',
  adoption_window_unverified: 'The host administrator must verify retired credentials and install current evidence of the controlled boot.',
  adoption_launcher_active: 'The host administrator must mask the legacy services and timers and remove the inventoried launchers, cron entries and credentials.',
  adoption_sql_not_offline: 'The PostgreSQL administrator must set the application role to NOLOGIN and drain its sessions. Verify the offline control connection and installation binding.',
  adoption_context_changed: 'The verified adoption context or legacy source differs from the durable adoption record. Restore the verified descriptor, host attestation, legacy source and runtime environment without altering admission state before retrying.',
  adoption_outcome_uncertain: 'Adoption outcome is uncertain. Keep both administrative fences in place and verify the custody record before resuming.',
  adoption_receipt_unverifiable: 'Adoption receipt cannot be verified against a context digest or matching durable admission marker. Admission state was left unchanged; verify the custody receipt and administrative fences before retrying.',
  adoption_checkpoints_uncertain: 'Historical checkpoint retirement could not be certified.',
  adoption_checkpoints_cross_mount: 'Runtime and quarantine are on different mounts. Use the new-tree adoption path.',
  adoption_cross_mount: 'Custody and runtime roots must reside on the same filesystem mount.',
  adoption_port_unavailable: 'Deployment HTTP loopback port is already in use or unavailable.',
  adoption_storage_uncertain: 'Historical storage import could not be certified.',
  adoption_php_unavailable: 'The PHP executable required to read the runtime directory contract is unavailable.',
  adoption_checkpoint_uncertain: 'The protected adoption checkpoint could not be certified.',
  adoption_cache_uncertain: 'Protected executable caches could not be verified. Keep admission closed and verify or roll back the adoption before retrying.',
  result_invalid: 'Console result channel is invalid.',
  installation_collision: 'Installation identity is already in use.',
});
const safeErrors = new WeakSet();

export function profileFailure(code) {
  const error = new Error(MESSAGES[code] ?? MESSAGES.unit_invalid);
  error.name = 'SystemdProfileError';
  error.code = code;
  error.stack = undefined;
  safeErrors.add(error);
  return Object.freeze(error);
}
export function isProfileError(error) { return safeErrors.has(error); }

function require(condition, code = 'unit_invalid') {
  if (!condition) throw profileFailure(code);
}

const NAME = /^[a-z_][a-z0-9_-]{0,31}$/;
const ABSOLUTE = /^\/(?:[A-Za-z0-9._@+-]+\/)*[A-Za-z0-9._@+-]+$/;
const ARGUMENT = /^[A-Za-z0-9._\/:=@+,-]+$/;
const ENV = '/usr/bin/env';
const SHELL = '/bin/sh';
const CONSOLE_SCRIPT = 'printf "%s\\n" "$1" || exit 1; shift; exec "$@"';
// Filter loader hooks before the dynamically linked env launcher can run.
const LOADER_ENVIRONMENT = 'GLIBC_TUNABLES LD_AUDIT LD_LIBRARY_PATH LD_PRELOAD LD_PROFILE LD_PROFILE_OUTPUT';
const SUFFIX = Object.freeze({ http: 'http.service', worker: 'worker.service', about_pre: 'about-pre.service',
  about_rollback: 'about-rollback.service', observe: 'observe-report.service', observe_evaluate: 'observe-evaluate.service' });

function absolute(value) {
  require(typeof value === 'string' && ABSOLUTE.test(value) && posix.normalize(value) === value &&
    !value.split('/').some(part => part === '..' || part === '.'));
  return value;
}

// ProtectHome=yes hides these trees and ReadWritePaths= cannot expose a path
// nested in them again. Reject such roots and executables before anything is
// installed instead of weakening the sandbox.
export function visibleToUnits(path) {
  require(!/^\/(?:home|root|run\/user)(?:\/|$)/.test(path), 'runtime_root_hidden');
}

// Fields embedded in units or sudoers must stay inside a narrow alphabet, so no
// value can introduce a directive, a specifier or a command separator.
export function checkedDescriptor(d) {
  require(d !== null && typeof d === 'object' && d.principals && d.units && typeof d.custody_root === 'string');
  const token = /^apollo-([a-z0-9]+)\.slice$/.exec(d.units.slice)?.[1];
  require(token);
  for (const key of UNIT_KEYS) require(d.units[key] === `apollo-${token}-${SUFFIX[key]}`);
  const { control, runtime, shared_group: shared } = d.principals;
  for (const principal of [control, runtime]) {
    require(NAME.test(principal.user) && NAME.test(principal.group) && Number.isInteger(principal.uid) &&
      Number.isInteger(principal.gid) && principal.uid > 0 && principal.gid > 0);
  }
  require(shared === runtime.group && control.uid !== runtime.uid && control.gid !== runtime.gid);
  absolute(d.runtime_root); absolute(d.custody_root);
  visibleToUnits(d.runtime_root);
  require(!`${d.runtime_root}/`.startsWith(`${d.custody_root}/`) && !`${d.custody_root}/`.startsWith(`${d.runtime_root}/`));
  require(typeof d.trusted_origin === 'string' && /^https?:\/\/[A-Za-z0-9.:[\]-]+$/.test(d.trusted_origin));
  require(/^[A-Za-z0-9_.-]{1,64}$/.test(d.cookie_name) && /^[A-Za-z0-9_.-]{1,64}$/.test(d.database_name) &&
    /^[A-Za-z0-9_.-]{1,64}$/.test(d.operator_id) && /^[0-9a-f-]{36}$/.test(d.installation_id) &&
    /^[a-z]{1,32}$/.test(d.environment) && d.schema_version === 1);
  return token;
}

export function validateHost(host) {
  require(host !== null && typeof host === 'object' && Object.getPrototypeOf(host) === Object.prototype);
  require(Object.keys(host).sort().join() === 'exec,other_roots,path,schema_version' && host.schema_version === 1);
  require(Array.isArray(host.path) && host.path.length > 0 && host.path.every(entry => absolute(entry)));
  require(host.exec !== null && typeof host.exec === 'object' && Object.keys(host.exec).sort().join() === [...UNIT_KEYS].sort().join());
  for (const key of UNIT_KEYS) {
    const argv = host.exec[key];
    require(Array.isArray(argv) && argv.length > 0 && argv.length <= 32);
    absolute(argv[0]);
    visibleToUnits(argv[0]);
    require(argv.every(argument => typeof argument === 'string' && ARGUMENT.test(argument)));
  }
  require(Array.isArray(host.other_roots) && host.other_roots.every(entry => absolute(entry)));
  require(host.other_roots.join('\n') === [...new Set(host.other_roots)].sort().join('\n'));
  return host;
}

// A trusted distribution may use links such as /bin -> usr/bin. Check each
// link and both chains before following it, including the target's ancestors.
export function verifyHostPaths(host, { lstat = lstatSync, readlink = readlinkSync } = {}) {
  const paths = new Map(host.path.map(path => [path, false]));
  for (const executable of [ENV, SHELL, ...Object.values(host.exec).map(argv => argv[0])]) {
    require(!paths.has(executable) || paths.get(executable), 'unit_authority');
    paths.set(executable, true);
  }
  try {
    for (const [path, executable] of paths) {
      const root = lstat('/');
      require(root.isDirectory() && root.uid === 0 && !(root.mode & 0o022), 'unit_authority');
      const pending = path.slice(1).split('/');
      let parent = '/';
      let links = 0;
      while (pending.length) {
        const name = pending.shift();
        if (name === '' || name === '.') continue;
        if (name === '..') { parent = posix.dirname(parent); continue; }
        const current = posix.join(parent, name);
        const info = lstat(current);
        require(info.uid === 0, 'unit_authority');
        if (info.isSymbolicLink()) {
          require(++links <= 40, 'unit_authority');
          const target = readlink(current);
          if (target.startsWith('/')) parent = '/';
          pending.unshift(...target.split('/'));
        } else {
          require(!(info.mode & 0o022), 'unit_authority');
          if (pending.length || !executable) require(info.isDirectory(), 'unit_authority');
          parent = current;
        }
      }
      const resolved = lstat(parent);
      if (executable) require(resolved.isFile() && (resolved.mode & 0o111) !== 0, 'unit_authority');
    }
  } catch {
    throw profileFailure('unit_authority');
  }
}

export function profilePaths(d) {
  const token = checkedDescriptor(d);
  const admission = posix.join(ADMISSION_PARENT, token);
  const results = posix.join(RESULTS_PARENT, token);
  return Object.freeze({
    token, admission, marker: posix.join(admission, 'admission-closed'), results,
    host: posix.join(HOST_PARENT, token, 'host.json'), hostDirectory: posix.join(HOST_PARENT, token),
    consoleStart: posix.join(HOST_PARENT, token, 'start-console'),
    sudoers: posix.join(SUDOERS_DIRECTORY, `apollo-${token}`),
    storage: posix.join(d.runtime_root, 'storage'), cache: posix.join(d.runtime_root, 'cache'),
    tmp: posix.join(d.runtime_root, 'tmp'), bootstrap: posix.join(d.runtime_root, 'bootstrap-cache'),
    result: key => posix.join(results, `${d.units[key].slice(0, -'.service'.length)}.json`),
  });
}

export function runtimeProjection(d) {
  checkedDescriptor(d);
  return Object.freeze(Object.fromEntries(['schema_version', 'operator_id', 'installation_id', 'environment',
    'runtime_root', 'database_name', 'trusted_origin', 'cookie_name'].map(field => [field, d[field]])));
}

function applicationEnvironment(d, host, { storage, caches, temp }) {
  const entries = [
    ['APOLLO_RUNTIME_CONTEXT', JSON.stringify(runtimeProjection(d))],
    ['APP_NAME', 'Apollo'], ['APP_ENV', d.environment], ['APP_DEBUG', 'false'], ['APP_URL', d.trusted_origin],
    ['APOLLO_OPERATOR_ID', d.operator_id], ['APOLLO_FRONTEND_ORIGIN', d.trusted_origin],
    ['APOLLO_IDENTITY_BOOTSTRAP', 'false'], ['DB_CONNECTION', 'pgsql'], ['DB_DATABASE', d.database_name],
    ['SESSION_COOKIE', d.cookie_name], ['SESSION_DOMAIN', ''],
    ['SESSION_SECURE_COOKIE', String(d.trusted_origin.startsWith('https:'))], ['SESSION_HTTP_ONLY', 'true'],
    ['SESSION_SAME_SITE', 'lax'], ['SESSION_DRIVER', 'database'], ['CACHE_STORE', 'database'],
    ['QUEUE_CONNECTION', 'database'], ['MAIL_MAILER', 'log'], ['LOG_CHANNEL', 'stderr'],
    ['LOG_STDERR_FORMATTER', 'Monolog\\Formatter\\JsonFormatter'], ['LARAVEL_STORAGE_PATH', storage],
    ...Object.entries(EXECUTABLE_CACHES).map(([key, name]) => [key, posix.join(caches, name)]),
    ['PATH', host.path.join(':')], ['LC_ALL', 'C'], ['TEMP', temp], ['TMP', temp], ['TMPDIR', temp],
  ];
  for (const [key, value] of entries) {
    require(/^[A-Z][A-Z0-9_]*$/.test(key) && typeof value === 'string' && !/[\x00-\x1f\x7f%$]/.test(value));
  }
  return Object.freeze(entries);
}

// ADR-0027 "Entorno y descriptores": a new environment per role from a closed
// list. `runtime` is reconstructed by the fixed env launcher.
// `cache-build` is the control generation of the executable caches. It reads
// only protected code and writes only private work storage under custody, so
// nothing from the data trees of `rt` is ever loaded.
export function roleEnvironment(role, d, host, workspaceName) {
  const paths = profilePaths(d);
  validateHost(host);
  if (role === 'runtime') {
    return applicationEnvironment(d, host, { storage: paths.storage, caches: paths.bootstrap, temp: paths.tmp });
  }
  require(role === 'cache-build' && typeof workspaceName === 'string' &&
    /^adoption-build-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(workspaceName));
  const work = posix.join(d.custody_root, workspaceName);
  return applicationEnvironment(d, host, { storage: posix.join(work, 'storage'),
    caches: posix.join(work, 'bootstrap-cache'), temp: posix.join(work, 'tmp') });
}

function runtimeCommand(d, host, key) {
  const environment = roleEnvironment('runtime', d, host).map(([name, value]) => `${name}=${value}`);
  const launcher = [ENV, '-i', '--'];
  const quote = value => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  // systemd expands its invocation ID as a single argument. Escape the shell
  // script's own expansions for systemd, then run it with the clean environment.
  const console = CONSOLE_KEYS.includes(key);
  const prefix = console ? [SHELL, '-c', CONSOLE_SCRIPT.replace(/\$/g, () => '$$'), 'apollo-console', '${INVOCATION_ID}'] : [];
  const renderedPrefix = console ? [prefix[0], prefix[1], quote(prefix[2].replaceAll('%', '%%')), ...prefix.slice(3)] : [];
  const argv = [...launcher, ...environment, ...prefix, ...host.exec[key]];
  const directive = [...launcher, ...environment.map(quote), ...renderedPrefix, ...host.exec[key]].join(' ');
  return { argv, directive };
}

function serviceDirectives(d, host, key) {
  const paths = profilePaths(d);
  const { runtime } = d.principals;
  const console = CONSOLE_KEYS.includes(key);
  const inaccessible = [...new Set([d.custody_root, ADMISSION_PARENT, ...host.other_roots])].sort();
  const lines = [
    `Type=${console ? 'oneshot' : 'exec'}`,
    `Slice=${d.units.slice}`,
    `User=${runtime.user}`, `Group=${d.principals.shared_group}`, 'SupplementaryGroups=',
    'NoNewPrivileges=yes', 'CapabilityBoundingSet=', 'AmbientCapabilities=', 'UMask=0007',
    'RestrictSUIDSGID=yes', 'LockPersonality=yes',
    `UnsetEnvironment=${LOADER_ENVIRONMENT}`,
    'FileDescriptorStoreMax=0', 'NotifyAccess=none',
    'StandardInput=null',
    `StandardOutput=${console ? `truncate:${paths.result(key)}` : 'journal'}`, 'StandardError=journal',
    'KillMode=control-group', 'SendSIGKILL=yes', 'TimeoutStopSec=30s', 'Delegate=no', 'Restart=no',
    ...(console ? ['TimeoutStartSec=120s', 'RuntimeMaxSec=150s'] : []),
    'ProtectSystem=strict', 'ProtectHome=yes',
    `ReadWritePaths=${[paths.storage, paths.cache, paths.tmp].join(' ')}`,
    `InaccessiblePaths=${inaccessible.join(' ')}`,
    'PrivateDevices=yes', 'ProtectProc=invisible', 'ProcSubset=pid', 'ProtectControlGroups=yes',
    'SystemCallFilter=@system-service', 'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6',
    `ExecStart=${runtimeCommand(d, host, key).directive}`,
  ];
  return lines;
}

export function renderUnit(d, host, key) {
  checkedDescriptor(d); validateHost(host);
  require(UNIT_KEYS.includes(key));
  const paths = profilePaths(d);
  return ['# Generated by the Apollo provisioner (ADR-0027). Edit the descriptor and provision again.',
    '[Unit]', `Description=Apollo ${paths.token} ${key.replaceAll('_', '-')}`,
    'StartLimitIntervalSec=0', `AssertPathExists=!${paths.marker}`,
    '', '[Service]', ...serviceDirectives(d, host, key), ''].join('\n');
}

export function renderSlice(d) {
  const { token } = profilePaths(d);
  return ['# Generated by the Apollo provisioner (ADR-0027).', '[Unit]', `Description=Apollo ${token} installation slice`,
    '', '[Slice]', ''].join('\n');
}

export function renderUnits(d, host) {
  return Object.freeze({ [d.units.slice]: renderSlice(d),
    ...Object.fromEntries(UNIT_KEYS.map(key => [d.units[key], renderUnit(d, host, key)])) });
}

export const SYSTEMCTL = '/usr/bin/systemctl';

export function sudoCommands(d) {
  const { consoleStart } = profilePaths(d);
  return UNIT_KEYS.flatMap(key => [
    CONSOLE_KEYS.includes(key) ? `${consoleStart} ${d.units[key]}` : `${SYSTEMCTL} start ${d.units[key]}`,
    `${SYSTEMCTL} stop ${d.units[key]}`,
  ]);
}

export function renderSudoers(d) {
  checkedDescriptor(d);
  const user = d.principals.control.user;
  return ['# Generated by the Apollo provisioner (ADR-0027). Exact commands only.',
    `Defaults:${user} env_reset`, `Defaults:${user} use_pty`,
    ...sudoCommands(d).map(command => `${user} ALL=(root) NOPASSWD: ${command}`), ''].join('\n');
}

export function renderHost(host) {
  return `${JSON.stringify(validateHost(host), null, 2)}\n`;
}

// ---- Expected `systemctl show` state -------------------------------------------

const DEPENDENCIES = new Set(['Requires', 'Wants', 'Requisite', 'BindsTo', 'PartOf', 'Upholds', 'TriggeredBy', 'Triggers']);
const SYSCALL_UNRESOLVED_LIMIT = 4;
const TOKEN = (value) => value.split(/\s+/).filter(Boolean).sort().join(' ');

export function parseWords(text) {
  const words = [];
  let word = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      word ??= '';
      for (index += 1; ; index += 1) {
        require(index < text.length, 'unit_properties');
        if (text[index] === '"') break;
        if (text[index] === '\\') {
          index += 1;
          require(text[index] === '"' || text[index] === '\\', 'unit_properties');
        }
        word += text[index];
      }
    } else if (/\s/.test(char)) {
      if (word !== null) words.push(word);
      word = null;
    } else word = (word ?? '') + char;
  }
  if (word !== null) words.push(word);
  return words;
}

const UNITS = { us: 1, ms: 1e3, s: 1e6, min: 6e7, h: 3.6e9, d: 8.64e10, w: 6.048e11 };
export function parseTimespan(text) {
  if (text === 'infinity') return Infinity;
  if (text === '0') return 0;
  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)(us|ms|s|min|h|d|w)(?:\s+|$)/g)];
  require(parts.length > 0 && parts.map(part => part[0]).join('').trim() === text.trim(), 'unit_properties');
  return Math.round(parts.reduce((sum, [, amount, unit]) => sum + Number(amount) * UNITS[unit], 0));
}

export function parseExec(text) {
  // ExecStart reports `ignore_errors=no`; ExecStartEx reports the prefix flags.
  const match = /^\{ path=(\S+) ; argv\[\]=(.*?) ; (?:ignore_errors=no|flags=(\S*)) ;/.exec(text);
  require(match, 'unit_properties');
  return `${match[1]}|${match[2]}|${match[3] ?? ''}`;
}

// Expand a systemd syscall group using the host's own tables, so a systemd
// release that changes `@system-service` makes the comparison fail closed.
export function expandSyscallGroup(listing, group) {
  const groups = new Map();
  let current = null;
  for (const line of listing.replace(/\x1b\[[0-9;]*m/g, '').split('\n')) {
    if (line.startsWith('@')) { current = new Set(); groups.set(line.trim(), current); }
    else if (current && /^\s+[@a-z0-9_-]+$/.test(line)) current.add(line.trim());
  }
  const result = new Set();
  const visit = (name, seen) => {
    require(groups.has(name) && !seen.has(name), 'unit_properties');
    for (const member of groups.get(name)) {
      if (member.startsWith('@')) visit(member, new Set([...seen, name]));
      else result.add(member);
    }
  };
  visit(group, new Set());
  return [...result].sort();
}

export function expectedProperties(d, host, key, { manager, syscalls }) {
  const paths = profilePaths(d);
  const fragment = `${UNIT_DIRECTORY}/${key === 'slice' ? d.units.slice : d.units[key]}`;
  const common = { FragmentPath: fragment, SourcePath: '', DropInPaths: '', NeedDaemonReload: 'no',
    Wants: '', Requisite: '', BindsTo: '', PartOf: '', Upholds: '', TriggeredBy: '', Triggers: '' };
  if (key === 'slice') {
    return { ...common, Requires: `apollo.slice`, Slice: 'apollo.slice', Delegate: 'no' };
  }
  const console = CONSOLE_KEYS.includes(key);
  const inaccessible = [...new Set([d.custody_root, ADMISSION_PARENT, ...host.other_roots])];
  const { argv } = runtimeCommand(d, host, key);
  const exec = { exec: `${argv[0]}|${argv.join(' ')}|` };
  return {
    ...common, Requires: `${d.units.slice} sysinit.target`, Slice: d.units.slice,
    User: d.principals.runtime.user, Group: d.principals.shared_group, SupplementaryGroups: '', DynamicUser: 'no',
    NoNewPrivileges: 'yes', CapabilityBoundingSet: '', AmbientCapabilities: '', UMask: '0007',
    RestrictSUIDSGID: 'yes', LockPersonality: 'yes',
    Environment: '', EnvironmentFiles: '', PassEnvironment: '', UnsetEnvironment: { set: LOADER_ENVIRONMENT },
    FileDescriptorStoreMax: '0', NotifyAccess: 'none', StandardInput: 'null',
    StandardOutput: console ? 'truncate' : 'journal', StandardError: 'journal',
    ExecStart: exec,
    // ExecStartEx exposes the prefix flags (+, !, !!, -, @) that ExecStart hides.
    ExecStartEx: exec,
    ExecStartPre: '', ExecStartPost: '', ExecStop: '', ExecStopPost: '', ExecReload: '',
    KillMode: 'control-group', SendSIGKILL: 'yes', TimeoutStopUSec: { usec: 3e7 },
    TimeoutStartUSec: { usec: console ? 1.2e8 : manager.timeoutStartUSec },
    RuntimeMaxUSec: { usec: console ? 1.5e8 : Infinity },
    Delegate: 'no', Restart: 'no', StartLimitIntervalUSec: { usec: 0 }, Type: console ? 'oneshot' : 'exec',
    ProtectSystem: 'strict', ProtectHome: 'yes',
    ReadWritePaths: { set: [paths.storage, paths.cache, paths.tmp].join(' ') },
    InaccessiblePaths: { set: inaccessible.join(' ') },
    PrivateDevices: 'yes', ProtectProc: 'invisible', ProcSubset: 'pid', ProtectControlGroups: 'yes',
    SystemCallFilter: { subset: syscalls }, RestrictAddressFamilies: { set: 'AF_UNIX AF_INET AF_INET6' },
  };
}

const EMPTY_WHEN_ABSENT = new Set(['EnvironmentFiles', 'ExecStartPre', 'ExecStartPost', 'ExecStop', 'ExecStopPost', 'ExecReload']);

export function parseShow(text) {
  const properties = new Map();
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const index = line.indexOf('=');
    require(index > 0, 'unit_properties');
    const name = line.slice(0, index);
    require(!properties.has(name), 'unit_properties');
    properties.set(name, line.slice(index + 1));
  }
  return properties;
}

// Every expected property must be present with the exact value. A property
// returned by `show` that is not in the closed list also fails closed.
export function assertProperties(actual, expected) {
  for (const [name, wanted] of Object.entries(expected)) {
    // systemd prints list-valued exec and file properties only when non-empty.
    require(actual.has(name) || (EMPTY_WHEN_ABSENT.has(name) && wanted === ''), 'unit_properties');
    const value = actual.get(name) ?? '';
    let ok;
    if (typeof wanted === 'string') ok = DEPENDENCIES.has(name) ? TOKEN(value) === TOKEN(wanted) : value === wanted;
    else if (wanted.set !== undefined) ok = TOKEN(value) === TOKEN(wanted.set);
    else if (wanted.subset !== undefined) {
      // The table printed by systemd-analyze names syscalls of every architecture
      // and libseccomp may omit a few it cannot resolve. A larger filter would
      // widen the sandbox, so the shown list must be inside the expansion, with
      // at most a handful of unresolved names missing and no denylist marker.
      const shown = new Set(value.split(/\s+/).filter(Boolean));
      ok = shown.size > 0 && [...shown].every(name => wanted.subset.includes(name)) &&
        wanted.subset.filter(name => !shown.has(name)).length <= SYSCALL_UNRESOLVED_LIMIT;
    }
    else if (wanted.usec !== undefined) ok = parseTimespan(value) === wanted.usec;
    else if (wanted.exec !== undefined) ok = parseExec(value) === wanted.exec;
    else ok = JSON.stringify(parseWords(value)) === JSON.stringify(wanted.environment);
    require(ok, 'unit_properties');
  }
  for (const name of actual.keys()) require(Object.hasOwn(expected, name), 'unit_properties');
}
