import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { root as checkoutRoot } from '../core/runtime.mjs';
import { assertPhysicalPath, loadDeploymentDescriptor } from './deployment-descriptor.mjs';
import { isLegacyCheckpointPath, isShortPathAlias } from './checkpoint-path.mjs';

export const EXECUTABLE_CACHES = Object.freeze({
  APP_CONFIG_CACHE: 'config.php', APP_PACKAGES_CACHE: 'packages.php', APP_SERVICES_CACHE: 'services.php',
  APP_ROUTES_CACHE: 'routes-v7.php', APP_EVENTS_CACHE: 'events.php',
});

function requirePolicy(condition, code) {
  if (!condition) {
    const error = new Error('Installation principal policy rejected the layout.');
    error.code = code;
    throw error;
  }
}

function linuxTool(file, args) {
  return execFileSync(`/usr/bin/${file}`, args, {
    encoding: 'utf8', timeout: 15_000, maxBuffer: 8 * 1024 * 1024,
    env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function exactMembers(actual, expected) {
  return actual.length === expected.length && expected.every(value => actual.includes(value));
}

function verifyNss({ control, runtime }) {
  const records = database => linuxTool('getent', [database]).trimEnd().split('\n').map(line => line.split(':'));
  const users = records('passwd');
  const groups = records('group');
  for (const principal of [control, runtime]) {
    const account = users.filter(([name, , uid]) => name === principal.user || Number(uid) === principal.uid);
    const group = groups.filter(([name, , gid]) => name === principal.group || Number(gid) === principal.gid);
    requirePolicy(account.length === 1 && account[0][0] === principal.user &&
      Number(account[0][2]) === principal.uid && Number(account[0][3]) === principal.gid &&
      group.length === 1 && group[0][0] === principal.group && Number(group[0][2]) === principal.gid, 'principal_nss');
    for (const [database, name, record] of [['passwd', principal.user, account[0]], ['group', principal.group, group[0]]]) {
      requirePolicy(linuxTool('getent', [database, name]).trimEnd() === record.join(':'), 'principal_nss');
    }
    const members = new Set([
      ...users.filter(([, , , gid]) => Number(gid) === principal.gid).map(([name]) => name),
      ...(group[0][3] ? group[0][3].split(',') : []),
    ]);
    const expected = principal === control ? [control.user] : [control.user, runtime.user];
    requirePolicy(exactMembers([...members], expected), 'principal_nss');
    const gids = linuxTool('id', ['-G', '--', principal.user]).trim().split(/\s+/).map(Number);
    requirePolicy(exactMembers(gids,
      principal === control ? [control.gid, runtime.gid] : [runtime.gid]), 'principal_nss');
  }
}

function verifyControlProcess({ control, runtime }) {
  const status = readFileSync('/proc/self/status', 'utf8');
  const ids = field => (new RegExp(`^${field}:[ \\t]*(.*)$`, 'm').exec(status)?.[1] ?? '').trim().split(/\s+/).map(Number);
  requirePolicy(ids('Uid').length === 4 && ids('Uid').every(uid => uid === control.uid) &&
    ids('Gid').length === 4 && ids('Gid').every(gid => gid === control.gid) &&
    exactMembers(ids('Groups'), [control.gid, runtime.gid]), 'principal_process');
}

// Ownership records of the offline storage import. The importer and the audit share
// this one definition of the reserved names and of a valid record.
export const STAGING_RECORD_LIMIT = 4096;
const STAGING_NAME = new RegExp('^adoption-storage-([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})' +
  '(?:\\.(record|published|imported)(-stage)?)?$');

// Kinds: directory (the staging), record, published, imported (the completion receipt,
// kept until the adoption acknowledges it) and the temporaries `<kind>-stage` that precede a rename.
export function parseStagingName(name) {
  const match = STAGING_NAME.exec(name);
  return match ? { id: match[1], kind: match[2] ? match[2] + (match[3] ?? '') : 'directory' } : undefined;
}

// `state` is `staging` (the record of the staging), `published` or `imported` (which also
// pin the identity of the published tree). Returns the record, or undefined if anything differs.
export function parseStagingRecord(bytes, { installationId, id, state }) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 2 || bytes.length > STAGING_RECORD_LIMIT) return undefined;
  let record;
  try { record = JSON.parse(bytes.toString('utf8')); } catch { return undefined; }
  const keys = ['installation_id', 'operation_id', 'schema_version', 'state', ...(state !== 'staging' ? ['device', 'inode'] : [])];
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
    Object.keys(record).sort().join() !== keys.sort().join() || record.schema_version !== 1 ||
    record.state !== state || record.operation_id !== id || record.installation_id !== installationId ||
    !STAGING_NAME.test(`adoption-storage-${record.operation_id}`)) return undefined;
  // Only strings: a number would be coerced by the patterns and accepted by one reader and not by another.
  if (state !== 'staging' && !(typeof record.device === 'string' && /^\d{1,20}$/.test(record.device) &&
    typeof record.inode === 'string' && /^[1-9]\d{0,19}$/.test(record.inode))) return undefined;
  return record;
}

export function verifyInstallationIdentity(principals) {
  verifyNss(principals);
  verifyControlProcess(principals);
}

export function auditPaths(control) {
  const aclPaths = new Set();
  function ancestors(path) {
    for (let parent = dirname(path); ; parent = dirname(parent)) {
      const info = lstatSync(parent);
      requirePolicy(info.isDirectory() && (info.uid === 0 || info.uid === control.uid) &&
        !(info.mode & 0o002) && (!(info.mode & 0o020) || info.gid === control.gid), 'principal_ancestor');
      aclPaths.add(parent);
      if (parent === dirname(parent)) break;
    }
  }
  function metadata(path, { users, group, directory, file, executable, readOnlyFile }, kind) {
    const info = lstatSync(path);
    const dir = info.isDirectory();
    const actualMode = info.mode & 0o7777;
    const mode = dir ? directory : executable && (info.mode & 0o111) ? executable : file;
    requirePolicy((kind === undefined || (kind === 'directory') === dir) &&
      (dir || (info.isFile() && info.nlink === 1)) && users.includes(info.uid) &&
      info.gid === group && (actualMode === mode || (!dir && actualMode === readOnlyFile)), 'principal_metadata');
    aclPaths.add(path);
    return dir;
  }
  function tree(path, policy, overrides) {
    policy = overrides?.get(path) ?? policy;
    if (!metadata(path, policy)) return;
    for (const entry of readdirSync(path)) {
      const child = join(path, entry);
      if (overrides?.has(child) && overrides.get(child) === null) continue;
      tree(child, policy, overrides);
    }
  }
  function verifyAcls() {
    let batch = [];
    for (const path of aclPaths) {
      batch.push(path);
      if (batch.length === 32) {
        requirePolicy(linuxTool('getfacl', ['-c', '-p', '-n', '-s', '--', ...batch]) === '', 'principal_acl');
        batch = [];
      }
    }
    if (batch.length) requirePolicy(linuxTool('getfacl', ['-c', '-p', '-n', '-s', '--', ...batch]) === '', 'principal_acl');
  }
  return { ancestors, metadata, tree, verifyAcls };
}

export function assertNoLegacyCheckpoints(storageRoot) {
  // Enumerate physical names, including case variants, instead of probing an alias.
  const names = path => {
    assertPhysicalPath(path, 'directory');
    const entries = readdirSync(path);
    requirePolicy(!entries.some(isShortPathAlias), 'principal_path_alias');
    return entries;
  };
  for (const app of names(storageRoot).filter(name => name.toLowerCase() === 'app')) {
    const appRoot = join(storageRoot, app);
    for (const privateName of names(appRoot).filter(name => name.toLowerCase() === 'private')) {
      const privateRoot = join(appRoot, privateName);
      requirePolicy(!names(privateRoot).some(name => isLegacyCheckpointPath(`storage/${app}/${privateName}/${name}`)),
        'principal_legacy_checkpoint');
    }
  }
}

export function verifyInstallationPrincipals(descriptorFile) {
  const layout = loadDeploymentDescriptor(descriptorFile);
  const d = layout.descriptor;
  if (process.platform !== 'linux') return layout;
  if (!d.principals) {
    try {
      lstatSync(join(d.runtime_root, 'bootstrap-cache'));
      requirePolicy(false, 'principal_downgrade');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return layout;
  }
  const { control, runtime } = d.principals;
  verifyInstallationIdentity(d.principals);

  const { ancestors, metadata, tree, verifyAcls } = auditPaths(control);
  const runtimeRoot = d.runtime_root;
  const protectedPolicy = { users: [control.uid], group: runtime.gid, directory: 0o750, file: 0o640 };
  const privatePolicy = { users: [control.uid], group: control.gid, directory: 0o700, file: 0o600 };
  const sharedPolicy = { users: [control.uid, runtime.uid], group: runtime.gid, directory: 0o2770, file: 0o660 };
  const admissionParent = '/var/lib/apollo';
  const admission = join(admissionParent, d.units.slice.slice('apollo-'.length, -'.slice'.length));
  for (const path of [runtimeRoot, d.custody_root, checkoutRoot, admission]) {
    assertPhysicalPath(path, 'directory');
    ancestors(path);
  }
  metadata(runtimeRoot, protectedPolicy, 'directory');
  metadata(join(runtimeRoot, 'environment'), protectedPolicy, 'directory');
  metadata(layout.environmentFile, protectedPolicy, 'file');
  tree(join(runtimeRoot, 'environment'), protectedPolicy);
  for (const path of [layout.storageRoot, layout.cacheRoot]) {
    metadata(path, { ...sharedPolicy, users: [control.uid] }, 'directory');
    tree(path, sharedPolicy);
  }
  assertNoLegacyCheckpoints(layout.storageRoot);
  for (const name of ['bootstrap-cache', 'releases']) {
    const path = join(runtimeRoot, name);
    metadata(path, protectedPolicy, 'directory');
    tree(path, protectedPolicy);
  }
  metadata(join(runtimeRoot, 'tmp'), { users: [runtime.uid], group: runtime.gid, directory: 0o700 }, 'directory');
  metadata(d.custody_root, privatePolicy, 'directory');
  // The stopped restore checks the staged shared tree through the native adapter.
  // It remains inaccessible to runtime under this verified private parent.
  // An interrupted offline import leaves `adoption-storage-<id>` with the shared group,
  // verified through the adapter by its retry. It is accepted only next to the ownership
  // record that the importer writes first, which is a private file audited as usual.
  const overrides = new Map([[join(d.custody_root, 'restore-candidate'), null]]);
  for (const name of readdirSync(d.custody_root)) {
    const parts = parseStagingName(name);
    if (parts?.kind === 'imported') {
      // The completion receipt of an import waits there for the adoption to acknowledge it.
      const receipt = join(d.custody_root, name);
      const info = lstatSync(receipt);
      requirePolicy(info.isFile() && info.nlink === 1 && info.size <= STAGING_RECORD_LIMIT &&
        parseStagingRecord(readFileSync(receipt), { installationId: d.installation_id, id: parts.id, state: 'imported' }),
      'principal_metadata');
    }
    if (parts?.kind !== 'directory') continue;
    const record = join(d.custody_root, `${name}.record`);
    try {
      const info = lstatSync(record);
      // A record that recovery would reject grants nothing: the tree is audited as usual.
      if (lstatSync(join(d.custody_root, name)).isDirectory() && info.isFile() && info.nlink === 1 &&
        info.size <= STAGING_RECORD_LIMIT &&
        parseStagingRecord(readFileSync(record), { installationId: d.installation_id, id: parts.id, state: 'staging' })) {
        overrides.set(join(d.custody_root, name), null);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  tree(d.custody_root, privatePolicy, overrides);
  const checkoutPolicy = { users: [control.uid], group: control.gid, directory: 0o755, file: 0o644, executable: 0o755 };
  // Git writes immutable objects and pack files with mode 0444.
  const gitPolicy = { ...checkoutPolicy, readOnlyFile: 0o444 };
  tree(checkoutRoot, checkoutPolicy, new Map([
    [join(checkoutRoot, '.git'), gitPolicy],
    [join(checkoutRoot, 'apps/core/.git'), gitPolicy],
  ]));
  metadata(admissionParent, { users: [0], group: 0, directory: 0o755 }, 'directory');
  metadata(admission, { ...privatePolicy, directory: 0o750 }, 'directory');
  const markers = readdirSync(admission);
  requirePolicy(markers.length === 0 || (markers.length === 1 && markers[0] === 'admission-closed'), 'principal_metadata');
  if (markers.length) metadata(join(admission, markers[0]), privatePolicy, 'file');
  verifyAcls();
  return layout;
}
