import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, normalize, parse, relative, sep } from 'node:path';
import { pin, root as checkoutRoot } from '../core/runtime.mjs';

const MAX_DESCRIPTOR_BYTES = 16 * 1024;
// Longest absolute path the control plane accepts, also for the restore extraction.
export const MAX_ABSOLUTE_PATH = 1024;
const FIELDS = ['schema_version', 'operator_id', 'installation_id', 'environment', 'release_sha',
  'core_revision', 'runtime_root', 'database_name', 'trusted_origin', 'cookie_name', 'key_reference'];
const LAYOUT_FIELDS = ['descriptor', 'descriptorFile', 'environmentFile', 'storageRoot', 'cacheRoot'];
const LINUX_FIELDS = ['principals', 'custody_root', 'units'];
const ERRORS = Object.freeze({
  descriptor_invalid: 'Deployment descriptor is invalid.',
  descriptor_unreadable: 'Deployment descriptor cannot be read safely.',
  layout_invalid: 'Deployment runtime layout is invalid.',
  layout_overlap: 'Deployment runtime layouts overlap.',
});
const safeErrors = new WeakSet();

class DescriptorError extends Error {
  constructor(code) {
    super(ERRORS[code]);
    this.name = 'DeploymentDescriptorError';
    this.code = code;
    this.stack = undefined;
    safeErrors.add(this);
    Object.freeze(this);
  }
}

function fail(code) { throw new DescriptorError(code); }
function safely(code, operation) {
  try { return operation(); }
  catch (error) {
    if (safeErrors.has(error)) throw error;
    fail(code);
  }
}

function exactObject(input, fields, code) {
  if (input === null || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype) fail(code);
  const properties = Object.getOwnPropertyDescriptors(input);
  const keys = Reflect.ownKeys(properties);
  if (keys.length !== fields.length || keys.some(key => typeof key !== 'string' || !fields.includes(key))) fail(code);
  for (const field of fields) {
    if (!properties[field]?.enumerable || !Object.hasOwn(properties[field], 'value')) fail(code);
  }
  // Snapshot data properties once; caller-owned proxies must not swap validated values later.
  return Object.fromEntries(fields.map(field => [field, properties[field].value]));
}

function samePath(first, second) {
  return process.platform === 'win32' ? first.toLowerCase() === second.toLowerCase() : first === second;
}
function inside(parent, child) {
  const from = process.platform === 'win32' ? parent.toLowerCase() : parent;
  const to = process.platform === 'win32' ? child.toLowerCase() : child;
  const difference = relative(from, to);
  return difference === '' || (!isAbsolute(difference) && difference !== '..' && !difference.startsWith(`..${sep}`));
}
function overlap(first, second) { return inside(first, second) || inside(second, first); }

function absolutePath(value, code) {
  if (typeof value !== 'string' || value.length < 1 || value.length > MAX_ABSOLUTE_PATH || /[\x00-\x1f\x7f]/.test(value) ||
    !isAbsolute(value) || normalize(value) !== value || value === parse(value).root) fail(code);
  const segments = value.slice(parse(value).root.length).split(sep);
  if (segments.some(segment => segment === '.' || segment === '..' || segment === '')) fail(code);
  // Reject device/UNC paths and Windows alternate streams or normalized-away names.
  // The pinned Windows libuv cannot safely convert U+10FFFF (nodejs/node#65060).
  // Reject it before lstat/realpath/open; this failure cannot be caught afterward.
  if (process.platform === 'win32' && (value.includes('\u{10ffff}') || !/^[A-Za-z]:\\/.test(value) ||
    segments.some(segment => /[:<>"|?*]/.test(segment) || /[. ]$/.test(segment) ||
      /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(segment)))) fail(code);
  return value;
}

function runtimeRoot(value, code) {
  absolutePath(value, code);
  // Preflight also accepts future paths. Resolve their nearest existing ancestor
  // so an alias into the checkout cannot hide behind an absent final directory.
  let ancestor = value;
  const absent = [];
  while (true) {
    try { lstatSync(ancestor); break; }
    catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      absent.unshift(basename(ancestor));
      const parent = dirname(ancestor);
      if (samePath(parent, ancestor)) fail(code);
      ancestor = parent;
    }
  }
  const candidate = join(realpathSync(ancestor), ...absent);
  const canonicalCheckout = realpathSync(checkoutRoot);
  if ([value, candidate].some(path => overlap(checkoutRoot, path) || overlap(canonicalCheckout, path))) fail(code);
  return value;
}

function canonicalOrigin(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x20\x7f]/.test(value)) return false;
  const origin = new URL(value);
  return origin.origin === value && origin.username === '' && origin.password === '' &&
    origin.pathname === '/' && origin.search === '' && origin.hash === '' &&
    (origin.protocol === 'https:' || (origin.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)));
}

function linuxPrincipal(value) {
  const code = 'descriptor_invalid';
  const principal = exactObject(value, ['user', 'uid', 'group', 'gid'], code);
  const name = value => typeof value === 'string' && /^[a-z_][a-z0-9_-]{0,31}$/.test(value);
  const id = value => Number.isInteger(value) && value > 0 && value < 0xffffffff;
  if (!name(principal.user) || !name(principal.group) || !id(principal.uid) || !id(principal.gid)) fail(code);
  return Object.freeze(principal);
}

function windowsPrincipal(value) {
  const code = 'descriptor_invalid';
  const { sid } = exactObject(value, ['sid'], code);
  if (typeof sid !== 'string' || !/^S-1-(?:0|[1-9][0-9]{0,14})(?:-(?:0|[1-9][0-9]{0,9})){1,15}$/.test(sid)) fail(code);
  const [authority, ...subauthorities] = sid.split('-').slice(2).map(Number);
  if (authority >= 2 ** 48 || subauthorities.some(part => part >= 2 ** 32)) fail(code);
  return Object.freeze({ sid });
}

function validatePrincipals(input) {
  const code = 'descriptor_invalid';
  if (process.platform === 'win32') {
    const principals = exactObject(input.principals, ['control', 'runtime'], code);
    const control = windowsPrincipal(principals.control);
    const runtime = windowsPrincipal(principals.runtime);
    if (control.sid !== runtime.sid) fail(code);
    return { principals: Object.freeze({ control, runtime }) };
  }
  if (process.platform !== 'linux') fail(code);
  const principals = exactObject(input.principals, ['control', 'runtime', 'shared_group'], code);
  const control = linuxPrincipal(principals.control);
  const runtime = linuxPrincipal(principals.runtime);
  if (control.user === runtime.user || control.uid === runtime.uid || control.group === runtime.group ||
    control.gid === runtime.gid || principals.shared_group !== runtime.group) fail(code);

  const custodyRoot = runtimeRoot(input.custody_root, code);
  if (overlap(input.runtime_root, custodyRoot)) fail(code);
  const units = exactObject(input.units, ['http', 'worker', 'about_pre', 'about_rollback', 'observe', 'observe_evaluate', 'slice'], code);
  const token = typeof units.http === 'string' && /^apollo-([a-z0-9]+)-http\.service$/.exec(units.http)?.[1];
  if (!token) fail(code);
  const suffixes = { http: 'http.service', worker: 'worker.service', about_pre: 'about-pre.service',
    about_rollback: 'about-rollback.service', observe: 'observe-report.service',
    observe_evaluate: 'observe-evaluate.service' };
  if (units.slice !== `apollo-${token}.slice` ||
    Object.entries(suffixes).some(([key, suffix]) => units[key] !== `apollo-${token}-${suffix}`)) fail(code);
  return { principals: Object.freeze({ control, runtime, shared_group: principals.shared_group }),
    custody_root: custodyRoot, units: Object.freeze(units) };
}

export function validateDeploymentDescriptor(input) {
  return safely('descriptor_invalid', () => {
    const hasPrincipals = input != null && Object.hasOwn(input, 'principals');
    const additions = !hasPrincipals ? [] : process.platform === 'win32' ? ['principals'] : LINUX_FIELDS;
    input = exactObject(input, [...FIELDS, ...additions], 'descriptor_invalid');
    if (FIELDS.filter(field => field !== 'schema_version').some(field =>
      typeof input[field] !== 'string' || /[\x00-\x1f\x7f]/.test(input[field]))) fail('descriptor_invalid');
    if (input.schema_version !== 1 || typeof input.operator_id !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{2,63}$/.test(input.operator_id) || typeof input.installation_id !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.installation_id) ||
      !['local', 'preview', 'staging'].includes(input.environment) || typeof input.release_sha !== 'string' ||
      !/^[a-f0-9]{40}$/.test(input.release_sha) || input.core_revision !== pin ||
      typeof input.database_name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_$]{0,62}$/.test(input.database_name) ||
      !canonicalOrigin(input.trusted_origin) || typeof input.cookie_name !== 'string' ||
      !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/.test(input.cookie_name) ||
      typeof input.key_reference !== 'string' || !/^keyref:[A-Za-z0-9][A-Za-z0-9._/-]{0,95}$/.test(input.key_reference) ||
      input.key_reference.slice(7).split('/').some(part => part === '' || part === '.' || part === '..')) fail('descriptor_invalid');
    runtimeRoot(input.runtime_root, 'descriptor_invalid');
    return Object.freeze({ ...Object.fromEntries(FIELDS.map(field => [field, input[field]])),
      ...(hasPrincipals ? validatePrincipals(input) : {}) });
  });
}

function regularPath(path, kind) {
  absolutePath(path, 'layout_invalid');
  const pathRoot = parse(path).root;
  let current = pathRoot;
  const segments = path.slice(pathRoot.length).split(sep);
  if (lstatSync(pathRoot).isSymbolicLink()) fail('layout_invalid');
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    const info = lstatSync(current);
    const expectedDirectory = index < segments.length - 1 || kind === 'directory';
    if (info.isSymbolicLink() || (expectedDirectory ? !info.isDirectory() : !info.isFile())) fail('layout_invalid');
    if (!samePath(realpathSync(current), current)) fail('layout_invalid');
  }
}

export function assertPhysicalPath(path, kind) {
  if (!['file', 'directory'].includes(kind)) fail('layout_invalid');
  return safely('layout_invalid', () => regularPath(path, kind));
}

export function assertCanonicalPath(path) {
  return safely('layout_invalid', () => absolutePath(path, 'layout_invalid'));
}

function expectedLayout(descriptor, descriptorFile) {
  return { descriptor, descriptorFile, environmentFile: join(descriptor.runtime_root, 'environment', '.env.apollo'),
    storageRoot: join(descriptor.runtime_root, 'storage'), cacheRoot: join(descriptor.runtime_root, 'cache') };
}

function verifyLayout(layout, allowMissingStorage = false) {
  layout = exactObject(layout, LAYOUT_FIELDS, 'layout_invalid');
  const descriptor = validateDeploymentDescriptor(layout.descriptor);
  const expected = expectedLayout(descriptor, join(descriptor.custody_root ?? descriptor.runtime_root, 'deployment.json'));
  for (const field of LAYOUT_FIELDS.filter(field => field !== 'descriptor')) {
    if (typeof layout[field] !== 'string' || !samePath(layout[field], expected[field])) fail('layout_invalid');
  }
  regularPath(descriptor.runtime_root, 'directory');
  regularPath(layout.descriptorFile, 'file');
  regularPath(layout.environmentFile, 'file');
  // The adoption importer creates storage at the final rename. An existing
  // entry must still be a physical directory, including on adoption retries.
  try { regularPath(layout.storageRoot, 'directory'); }
  catch (error) {
    if (!allowMissingStorage || error?.code !== 'ENOENT') throw error;
  }
  regularPath(layout.cacheRoot, 'directory');
  return descriptor;
}

function readDescriptor(file) {
  let handle;
  return safely('descriptor_unreadable', () => {
    try {
      handle = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const info = fstatSync(handle);
      if (!info.isFile() || info.size > MAX_DESCRIPTOR_BYTES) fail('descriptor_unreadable');
      const bytes = Buffer.alloc(MAX_DESCRIPTOR_BYTES + 1);
      let length = 0;
      while (length < bytes.length) {
        const count = readSync(handle, bytes, length, bytes.length - length, null);
        if (count === 0) break;
        length += count;
      }
      if (length > MAX_DESCRIPTOR_BYTES) fail('descriptor_unreadable');
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    } finally { if (handle !== undefined) closeSync(handle); }
  });
}

function readDescriptorAtInstallationPath(absoluteFile) {
  return safely('layout_invalid', () => {
    absolutePath(absoluteFile, 'layout_invalid');
    runtimeRoot(dirname(absoluteFile), 'layout_invalid');
    if (!samePath(absoluteFile, join(dirname(absoluteFile), 'deployment.json'))) fail('layout_invalid');
    regularPath(absoluteFile, 'file');
    return readDescriptor(absoluteFile);
  });
}

export function readDeploymentReleaseSha(absoluteFile) {
  // Full descriptor validation resolves runtime_root on disk. Read only the
  // release SHA here so runtime layout failures cannot mask a mismatch.
  const raw = readDescriptorAtInstallationPath(absoluteFile);
  const sha = raw?.release_sha;
  if (typeof sha !== 'string' || sha.length !== 40 || !/^[a-f0-9]{40}$/.test(sha)) fail('descriptor_invalid');
  return sha;
}

function loadDescriptorLayout(absoluteFile, allowMissingStorage) {
  return safely('layout_invalid', () => {
    const descriptor = validateDeploymentDescriptor(readDescriptorAtInstallationPath(absoluteFile));
    if (allowMissingStorage && !descriptor.custody_root) fail('layout_invalid');
    if (!samePath(descriptor.custody_root ?? descriptor.runtime_root, dirname(absoluteFile))) fail('layout_invalid');
    const layout = expectedLayout(descriptor, absoluteFile);
    verifyLayout(layout, allowMissingStorage);
    return Object.freeze(layout);
  });
}

export function loadDeploymentDescriptor(absoluteFile) {
  return loadDescriptorLayout(absoluteFile, false);
}

// For the offline adoption coordinator. All runtime entry points use the
// complete layout, and the importer separately verifies its owned candidate.
export function loadAdoptionDescriptor(absoluteFile) {
  return loadDescriptorLayout(absoluteFile, true);
}

export function assertDisjointRuntimeLayouts(firstLayout, secondLayout) {
  return safely('layout_invalid', () => {
    const a = verifyLayout(firstLayout);
    const b = verifyLayout(secondLayout);
    const roots = descriptor => [descriptor.runtime_root, descriptor.custody_root].filter(Boolean);
    if (roots(a).some(left => roots(b).some(right => overlap(left, right)))) fail('layout_overlap');
    if (a.custody_root && b.custody_root) {
      if (a.units.slice === b.units.slice ||
        ['uid', 'gid'].some(id => [a.principals.control[id], a.principals.runtime[id]]
          .some(value => [b.principals.control[id], b.principals.runtime[id]].includes(value)))) fail('layout_overlap');
    }
  });
}
