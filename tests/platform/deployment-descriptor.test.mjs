import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { pin, root as checkoutRoot } from '../../scripts/core/runtime.mjs';
import { assertDisjointRuntimeLayouts, loadDeploymentDescriptor, readDeploymentReleaseSha, validateDeploymentDescriptor } from '../../scripts/platform/deployment-descriptor.mjs';

const ERROR_MESSAGES = {
  descriptor_invalid: 'Deployment descriptor is invalid.',
  descriptor_unreadable: 'Deployment descriptor cannot be read safely.',
  layout_invalid: 'Deployment runtime layout is invalid.',
  layout_overlap: 'Deployment runtime layouts overlap.',
};
const SENTINEL = 'SYNTHETIC-ENVIRONMENT-SECRET-NOT-FOR-ERRORS';

function fails(operation, code) {
  assert.throws(operation, error => {
    assert.equal(error.name, 'DeploymentDescriptorError');
    assert.equal(error.code, code);
    assert.equal(error.message, ERROR_MESSAGES[code]);
    assert.equal(error.cause, undefined);
    assert.equal(error.stack, undefined);
    assert.doesNotMatch(JSON.stringify(error), /SYNTHETIC|ENOENT|EISDIR|runtime_root|password|base64/);
    return true;
  });
}

function ownedDirectory(t) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'apollo-descriptor-test-'));
  const original = resolve(directory);
  t.after(() => {
    // Only the exact mkdtemp result is recursively removed, after resolving it again.
    assert.equal(resolve(directory), original);
    assert.equal(dirname(original), realpathSync(tmpdir()));
    assert.ok(original.startsWith(join(realpathSync(tmpdir()), 'apollo-descriptor-test-')));
    assert.ok(!lstatSync(original).isSymbolicLink());
    assert.equal(realpathSync(original), original);
    rmSync(original, { recursive: true });
  });
  return directory;
}

function descriptor(runtimeRoot, overrides = {}) {
  return { schema_version: 1, operator_id: 'operator-a',
    installation_id: 'f765b0ed-95fb-4f50-a76a-431bd5a4a12e', environment: 'local',
    release_sha: 'a'.repeat(40), core_revision: pin, runtime_root: runtimeRoot,
    database_name: 'apollo_operator_a', trusted_origin: 'https://operator-a.example.invalid',
    cookie_name: 'apollo_operator_a', key_reference: 'keyref:operator-a/app-v1', ...overrides };
}

function fixture(parent, name = 'operator-a', overrides = {}) {
  const directory = join(parent, name);
  for (const part of ['', 'environment', 'storage', 'cache']) mkdirSync(join(directory, part), { recursive: true });
  const value = descriptor(directory, overrides);
  const file = join(directory, 'deployment.json');
  writeFileSync(file, JSON.stringify(value));
  writeFileSync(join(directory, 'environment', '.env.apollo'), SENTINEL);
  return { directory, file, value };
}

function directoryLink(target, destination) {
  // Windows junctions work without developer mode; a failure is a real test failure.
  symlinkSync(target, destination, process.platform === 'win32' ? 'junction' : 'dir');
}

test('validates exact descriptor, approved pin, supported environments and canonical origins', t => {
  const root = ownedDirectory(t);
  for (const environment of ['local', 'preview', 'staging']) {
    for (const origin of ['https://example.invalid', 'https://example.invalid:8443',
      'http://localhost:8080', 'http://127.0.0.1:8080', 'http://[::1]:8080']) {
      const input = descriptor(join(root, 'future'), { environment, trusted_origin: origin });
      const result = validateDeploymentDescriptor(input);
      assert.deepEqual(result, input);
      assert.notEqual(result, input);
      assert.ok(Object.isFrozen(result));
      assert.throws(() => { result.operator_id = 'mutated'; }, TypeError);
      assert.equal(validateDeploymentDescriptor({ ...input, database_name: 'Apollo_$A' }).database_name, 'Apollo_$A');
    }
  }
});

test('rejects every missing field, wrong type, unknown secret and nonplain/accessor object without executing getters', t => {
  const good = descriptor(join(ownedDirectory(t), 'future'));
  for (const field of Object.keys(good)) {
    const missing = { ...good }; delete missing[field];
    fails(() => validateDeploymentDescriptor(missing), 'descriptor_invalid');
    for (const value of [null, undefined, [], {}, true, field === 'schema_version' ? '1' : 1]) {
      fails(() => validateDeploymentDescriptor({ ...good, [field]: value }), 'descriptor_invalid');
    }
  }
  for (const secret of ['APP_KEY', 'password', 'database_url']) {
    fails(() => validateDeploymentDescriptor({ ...good, [secret]: SENTINEL }), 'descriptor_invalid');
  }
  for (const input of [null, [], new Date(), Object.assign(Object.create(null), good),
    Object.assign(Object.create({ inherited: true }), good), { ...good, [Symbol('secret')]: SENTINEL }]) {
    fails(() => validateDeploymentDescriptor(input), 'descriptor_invalid');
  }
  let calls = 0;
  const accessor = { ...good };
  Object.defineProperty(accessor, 'operator_id', { enumerable: true, get() { calls++; throw new Error(SENTINEL); } });
  fails(() => validateDeploymentDescriptor(accessor), 'descriptor_invalid');
  assert.equal(calls, 0);
  fails(() => validateDeploymentDescriptor(new Proxy(good, { ownKeys() { throw new Error(SENTINEL); } })), 'descriptor_invalid');
  const hostileError = new Proxy({}, { getPrototypeOf() { throw new Error(SENTINEL); } });
  fails(() => validateDeploymentDescriptor(new Proxy(good, { ownKeys() { throw hostileError; } })), 'descriptor_invalid');
  const swapped = new Proxy(good, { get() { throw new Error(SENTINEL); } });
  assert.deepEqual(validateDeploymentDescriptor(swapped), good, 'Validation copies data descriptors without executing value traps');
});

test('rejects invalid identifiers, version, pin, release, origin, cookie and key material', t => {
  const good = descriptor(join(ownedDirectory(t), 'future'));
  const invalid = {
    schema_version: [0, 2, 1.5], operator_id: ['ab', 'Operator-a', '-operator-a', 'a'.repeat(65), 'operator-a\n'],
    installation_id: ['not-uuid', good.installation_id.toUpperCase(), `${good.installation_id}\n`],
    environment: ['production', 'LOCAL', ''], release_sha: ['a'.repeat(39), 'A'.repeat(40), 'x'.repeat(40)],
    core_revision: ['b'.repeat(40), `${pin}\n`],
    database_name: ['1database', 'a'.repeat(64), 'db;drop', 'db/name', 'db-name', 'db\n'],
    trusted_origin: ['http://remote.example.invalid', 'http://127.0.0.2', 'http://localhost.evil.invalid',
      'https://EXAMPLE.invalid', 'https://example.invalid/', 'https://example.invalid/path',
      'https://user:pass@example.invalid', 'https://example.invalid?key=secret', 'https://example.invalid#fragment',
      'https://example.invalid:443', 'https://example.invalid\n', 'https://example.invalid/#', 'not-a-url'],
    cookie_name: ['', 'a'.repeat(65), 'cookie=value', 'cookie;token', 'has space', 'cookie\n'],
    key_reference: ['', 'base64:'.concat('A'.repeat(43), '='), 'a'.repeat(64), 'keyref:',
      'keyref:'.concat('a'.repeat(97)), 'keyref:../secret', 'keyref:a/../secret', 'keyref:a//b', 'keyref:a\0b'],
  };
  for (const [field, values] of Object.entries(invalid)) {
    for (const value of values) fails(() => validateDeploymentDescriptor({ ...good, [field]: value }), 'descriptor_invalid');
  }
});

test('rejects relative, traversing, noncanonical, bounded and code-checkout-related roots', t => {
  const root = ownedDirectory(t);
  const good = descriptor(join(root, 'future'));
  const invalidRoots = ['relative', '.', '..', `${root}${sep}..${sep}other`, `${root}${sep}.${sep}other`,
    `${root}${sep}`, `${root}\0secret`, `${root}${sep}${'x'.repeat(1024)}`, parse(root).root,
    checkoutRoot, dirname(checkoutRoot), join(checkoutRoot, 'runtime')];
  for (const value of invalidRoots) fails(() => validateDeploymentDescriptor({ ...good, runtime_root: value }), 'descriptor_invalid');
  if (process.platform === 'win32') {
    const absentDrive = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(letter => `${letter}:\\`).find(path => !fs.existsSync(path));
    assert.ok(absentDrive, 'Windows negative control requires an unmounted drive');
    fails(() => validateDeploymentDescriptor({ ...good, runtime_root: join(absentDrive, 'future') }), 'descriptor_invalid');
    for (const name of ['CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$',
      'COM1', 'COM9', 'COM¹', 'COM²', 'COM³', 'LPT1', 'LPT9', 'LPT¹', 'LPT²', 'LPT³']) {
      for (const spelling of [name, name.toLowerCase(), `${name}.txt`]) {
        fails(() => validateDeploymentDescriptor({ ...good, runtime_root: join(root, spelling) }), 'descriptor_invalid');
      }
    }
    assert.equal(validateDeploymentDescriptor({ ...good, runtime_root: join(root, 'COM10') }).runtime_root, join(root, 'COM10'));
  }
});

test('rejects checkout aliases during preflight, including missing descendants, without touching checkout contents', t => {
  const root = ownedDirectory(t);
  const alias = join(root, 'checkout-alias');
  directoryLink(checkoutRoot, alias);
  try {
    assert.ok(lstatSync(alias).isSymbolicLink());
    assert.equal(realpathSync(alias), realpathSync(checkoutRoot));
    for (const value of [alias, join(alias, 'absent-runtime'), join(alias, 'apps', 'absent', 'child')]) {
      fails(() => validateDeploymentDescriptor(descriptor(value)), 'descriptor_invalid');
    }
    // This positive control distinguishes missing paths from checkout overlap.
    const unrelated = join(root, 'unrelated', 'missing', 'child');
    assert.equal(validateDeploymentDescriptor(descriptor(unrelated)).runtime_root, unrelated);
  } finally {
    // Remove only this owned link, never recursively remove its external target.
    assert.equal(dirname(alias), root);
    assert.ok(lstatSync(alias).isSymbolicLink());
    unlinkSync(alias);
  }
});

test('handles the Windows unsupported Unicode scalar in a child without process abort or diagnostic disclosure', t => {
  const good = descriptor(join(ownedDirectory(t), 'future'));
  // Construct the scalar inside the child; a literal in argv could trigger the
  // same native conversion defect before our validator gets a chance to run.
  const script = `
    import assert from 'node:assert/strict';
    import { join } from 'node:path';
    import { validateDeploymentDescriptor, loadDeploymentDescriptor } from ${JSON.stringify(new URL('../../scripts/platform/deployment-descriptor.mjs', import.meta.url).href)};
    const good = ${JSON.stringify(good)};
    assert.deepEqual(validateDeploymentDescriptor(good), good);
    const root = good.runtime_root + String.fromCodePoint(0x10ffff);
    const invalid = { ...good, runtime_root: root };
    if (process.platform === 'win32') {
      assert.throws(() => validateDeploymentDescriptor(invalid), error =>
        error.code === 'descriptor_invalid' && error.message === 'Deployment descriptor is invalid.' && error.stack === undefined && error.cause === undefined);
    } else {
      assert.equal(validateDeploymentDescriptor(invalid).runtime_root, root);
    }
    assert.throws(() => loadDeploymentDescriptor(join(root, 'deployment.json')), error =>
      error.code === 'layout_invalid' && error.message === 'Deployment runtime layout is invalid.' && error.stack === undefined && error.cause === undefined);
    console.log('Unicode path child verified');
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024, windowsHide: true,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, 'Child must reject safely, not abort or time out');
  assert.equal(result.stdout.trim(), 'Unicode path child verified');
  assert.equal(result.stderr, '');
});

test('loads fixed frozen layouts, permits same operator separate environments and never reads/writes environment content', t => {
  const root = ownedDirectory(t);
  const first = fixture(root, 'operator-a');
  const second = fixture(root, 'operator-a-staging', { environment: 'staging' });
  const before = [first, second].map(item => [readFileSync(item.file), statSync(join(item.directory, 'environment', '.env.apollo'))]);
  const originalOpen = fs.openSync;
  const allowedFiles = [first.file, second.file];
  const open = t.mock.method(fs, 'openSync', (file, ...args) => {
    assert.ok(allowedFiles.includes(file), 'Only descriptor files may be opened by the library');
    return originalOpen(file, ...args);
  });
  syncBuiltinESMExports();
  let a; let b;
  try {
    a = loadDeploymentDescriptor(first.file);
    b = loadDeploymentDescriptor(second.file);
    assert.equal(open.mock.callCount(), 2, 'Positive controls actually read their two descriptors');
  } finally { open.mock.restore(); syncBuiltinESMExports(); }
  assert.deepEqual(Object.keys(a).sort(), ['descriptor', 'descriptorFile', 'environmentFile', 'storageRoot', 'cacheRoot'].sort());
  assert.equal(a.descriptorFile, first.file);
  assert.equal(a.environmentFile, join(first.directory, 'environment', '.env.apollo'));
  assert.equal(a.storageRoot, join(first.directory, 'storage'));
  assert.equal(a.cacheRoot, join(first.directory, 'cache'));
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.descriptor));
  assert.throws(() => { a.cacheRoot = root; }, TypeError);
  assert.equal(assertDisjointRuntimeLayouts(a, b), undefined);
  for (const [index, item] of [first, second].entries()) {
    assert.deepEqual(readFileSync(item.file), before[index][0]);
    const environment = statSync(join(item.directory, 'environment', '.env.apollo'));
    assert.equal(environment.size, before[index][1].size);
    assert.equal(environment.mtimeMs, before[index][1].mtimeMs);
    assert.equal(environment.ctimeMs, before[index][1].ctimeMs);
  }
  assert.equal(Object.values(a).includes(SENTINEL), false);
});

test('reads only the release SHA before the runtime layout exists', t => {
  const directory = ownedDirectory(t);
  const file = join(directory, 'deployment.json');
  const value = descriptor(directory);
  writeFileSync(file, JSON.stringify(value));
  assert.equal(readDeploymentReleaseSha(file), value.release_sha);
  fails(() => loadDeploymentDescriptor(file), 'layout_invalid');
  writeFileSync(file, JSON.stringify({ ...value, release_sha: value.release_sha.toUpperCase() }));
  fails(() => readDeploymentReleaseSha(file), 'descriptor_invalid');
});

test('enforces descriptor location, JSON/UTF-8 size, missing paths and wrong filesystem kinds', t => {
  const root = ownedDirectory(t);
  const good = fixture(root);
  fails(() => loadDeploymentDescriptor('deployment.json'), 'layout_invalid');
  fails(() => loadDeploymentDescriptor(join(root, 'absent', 'deployment.json')), 'layout_invalid');
  writeFileSync(join(good.directory, 'other.json'), JSON.stringify(good.value));
  fails(() => loadDeploymentDescriptor(join(good.directory, 'other.json')), 'layout_invalid');
  writeFileSync(good.file, JSON.stringify(good.value).padEnd(16 * 1024, ' '));
  assert.equal(loadDeploymentDescriptor(good.file).descriptor.operator_id, 'operator-a', 'Exact 16 KiB bound remains readable');
  for (const data of ['{invalid}', Buffer.from([0xff]), ' '.repeat(16 * 1024 + 1)]) {
    writeFileSync(good.file, data);
    fails(() => loadDeploymentDescriptor(good.file), 'descriptor_unreadable');
  }
  writeFileSync(good.file, JSON.stringify({ ...good.value, runtime_root: join(root, 'elsewhere') }));
  fails(() => loadDeploymentDescriptor(good.file), 'layout_invalid');
  writeFileSync(good.file, JSON.stringify({ ...good.value, APP_KEY: SENTINEL }));
  fails(() => loadDeploymentDescriptor(good.file), 'descriptor_invalid');
  fails(() => loadDeploymentDescriptor(`${root}${sep}..${sep}deployment.json`), 'layout_invalid');
  for (const part of ['deployment.json', 'environment', join('environment', '.env.apollo'), 'storage', 'cache']) {
    const item = fixture(root, `missing-${part.replaceAll(sep, '-')}`);
    const target = join(item.directory, part);
    renameSync(target, `${target}.saved`);
    fails(() => loadDeploymentDescriptor(item.file), 'layout_invalid');
    // Failure did not mkdir/write the missing target.
    assert.throws(() => lstatSync(target), { code: 'ENOENT' });
    if (['deployment.json', join('environment', '.env.apollo')].includes(part)) mkdirSync(target);
    else writeFileSync(target, 'synthetic wrong type');
    fails(() => loadDeploymentDescriptor(item.file), 'layout_invalid');
  }
});

test('rejects symlink/junction runtime roots, parent aliases and directory aliases', t => {
  const root = ownedDirectory(t);
  const actual = fixture(root, 'actual');
  const alias = join(root, 'alias');
  directoryLink(actual.directory, alias);
  fails(() => loadDeploymentDescriptor(join(alias, 'deployment.json')), 'layout_invalid');
  const parentAlias = join(root, 'parent-alias');
  directoryLink(root, parentAlias);
  fails(() => loadDeploymentDescriptor(join(parentAlias, 'actual', 'deployment.json')), 'layout_invalid');
  for (const part of ['environment', 'storage', 'cache']) {
    const item = fixture(root, `alias-${part}`);
    const target = join(item.directory, part);
    const destination = `${target}.saved`;
    renameSync(target, destination);
    directoryLink(destination, target);
    fails(() => loadDeploymentDescriptor(item.file), 'layout_invalid');
  }
});

test('rejects nonregular descriptor/environment files and POSIX file symlinks', t => {
  const root = ownedDirectory(t);
  // Windows requires privilege for file symlinks. A junction at each file path
  // still exercises link rejection; POSIX additionally exercises file symlinks.
  for (const part of ['deployment.json', join('environment', '.env.apollo')]) {
    const item = fixture(root, part.startsWith('deployment') ? 'descriptor-link' : 'environment-link');
    const target = join(item.directory, part);
    renameSync(target, `${target}.saved`);
    if (process.platform === 'win32') directoryLink(item.directory, target);
    else symlinkSync(`${target}.saved`, target, 'file');
    fails(() => loadDeploymentDescriptor(item.file), 'layout_invalid');
  }
});

test('rejects identical and nested roots in either order, forged layouts and aliases at pair verification', t => {
  const root = ownedDirectory(t);
  const parent = fixture(root, 'parent');
  const nested = fixture(parent.directory, 'child');
  const sibling = fixture(root, 'sibling', { operator_id: 'operator-b' });
  const a = loadDeploymentDescriptor(parent.file);
  const b = loadDeploymentDescriptor(nested.file);
  const c = loadDeploymentDescriptor(sibling.file);
  assertDisjointRuntimeLayouts(a, c);
  for (const pair of [[a, a], [a, b], [b, a]]) fails(() => assertDisjointRuntimeLayouts(...pair), 'layout_overlap');
  fails(() => assertDisjointRuntimeLayouts(a, { ...c, cacheRoot: a.cacheRoot }), 'layout_invalid');
  fails(() => assertDisjointRuntimeLayouts(a, { ...c, extra: SENTINEL }), 'layout_invalid');
  const alias = join(root, 'pair-alias'); directoryLink(sibling.directory, alias);
  const forged = { descriptor: { ...c.descriptor, runtime_root: alias }, descriptorFile: join(alias, 'deployment.json'),
    environmentFile: join(alias, 'environment', '.env.apollo'), storageRoot: join(alias, 'storage'), cacheRoot: join(alias, 'cache') };
  fails(() => assertDisjointRuntimeLayouts(a, forged), 'layout_invalid');
  if (process.platform === 'win32') {
    const differentCase = { ...a, descriptor: { ...a.descriptor, runtime_root: a.descriptor.runtime_root.toUpperCase() },
      descriptorFile: a.descriptorFile.toUpperCase(), environmentFile: a.environmentFile.toUpperCase(),
      storageRoot: a.storageRoot.toUpperCase(), cacheRoot: a.cacheRoot.toUpperCase() };
    fails(() => assertDisjointRuntimeLayouts(a, differentCase), 'layout_overlap');
  }
});
