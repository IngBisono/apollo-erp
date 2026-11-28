import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertApprovedDiff, assertCheckout, assertCoreComposition, core, patch, pin, root, run } from '../../scripts/core/runtime.mjs';
import { prepareCoreComposition } from '../../scripts/setup-core.mjs';

const previousPatch = '2fcef9a34f3814bb19fed687fd96bf94b7ac5f46:patches/aureuserp/070cacc4-apollo-composition.patch';

function compositionCheckout(t) {
  const fixtures = join(root, '.apollo');
  mkdirSync(fixtures, { recursive: true });
  const directory = mkdtempSync(join(fixtures, 'setup-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  run('git', ['clone', '--shared', '--no-checkout', '-c', 'core.longpaths=true', core, directory], { cwd: fixtures });
  const git = (args, options) => run('git', args, { cwd: directory, ...options });
  git(['checkout', '--detach', pin]);
  return { directory, git };
}

function applyPreviousComposition(git) {
  const input = run('git', ['show', previousPatch], { cwd: root });
  git(['apply', '-'], { input: `${input}\n` });
}

test('upgrades the exact previous composition to the clean setup and preserves local configuration', t => {
  const old = compositionCheckout(t);
  applyPreviousComposition(old.git);
  const localConfig = join(old.directory, '.env');
  writeFileSync(localConfig, 'APP_NAME=ApolloTest\n', { flag: 'wx' });
  const clean = compositionCheckout(t);
  prepareCoreComposition(clean.directory);

  prepareCoreComposition(old.directory);

  assert.equal(old.git(['diff', 'HEAD']), clean.git(['diff', 'HEAD']));
  for (const path of ['bootstrap/providers.php', 'composer.json', 'composer.lock']) {
    assert.deepEqual(readFileSync(join(old.directory, path)), readFileSync(join(clean.directory, path)));
  }
  assert.equal(readFileSync(localConfig, 'utf8'), 'APP_NAME=ApolloTest\n');
});

test('rejects the old patch with an extra change and leaves the checkout intact', t => {
  const { directory, git } = compositionCheckout(t);
  applyPreviousComposition(git);
  const manifest = join(directory, 'composer.json');
  const source = readFileSync(manifest, 'utf8');
  const modified = source.replace('"name":', '"description": "Synthetic local change",\n    "name":');
  assert.notEqual(modified, source);
  writeFileSync(manifest, modified);
  const before = git(['diff', 'HEAD']);

  assert.throws(() => prepareCoreComposition(directory), /exact approved core composition patch/);
  assert.equal(git(['diff', 'HEAD']), before);
  assert.equal(readFileSync(manifest, 'utf8'), modified);
});

test('rejects an unknown composition without changing the checkout', t => {
  const { directory, git } = compositionCheckout(t);
  const providers = join(directory, 'bootstrap/providers.php');
  writeFileSync(providers, '<?php return [];\n');
  const before = git(['diff', 'HEAD']);

  assert.throws(() => prepareCoreComposition(directory), /exact approved core composition patch/);
  assert.equal(git(['diff', 'HEAD']), before);
  assert.equal(readFileSync(providers, 'utf8'), '<?php return [];\n');
});

test('rejects a staged change even when the working tree matches the previous composition', t => {
  const { directory, git } = compositionCheckout(t);
  const manifest = join(directory, 'composer.json');
  const source = readFileSync(manifest);
  writeFileSync(manifest, '{}\n');
  git(['add', 'composer.json']);
  writeFileSync(manifest, source);
  applyPreviousComposition(git);
  const staged = git(['diff', '--cached', 'HEAD']);
  const before = git(['diff', 'HEAD']);

  assert.throws(() => prepareCoreComposition(directory), /staged changes/);
  assert.equal(git(['diff', '--cached', 'HEAD']), staged);
  assert.equal(git(['diff', 'HEAD']), before);
});

test('leaves a checkout with the current composition unchanged on repeat setup', t => {
  const { directory, git } = compositionCheckout(t);
  prepareCoreComposition(directory);
  const before = git(['diff', 'HEAD']);

  prepareCoreComposition(directory);

  assert.equal(git(['diff', 'HEAD']), before);
});

test('permits only line-ending and Git index abbreviation differences in the approved composition patch', () => {
  const expected = readFileSync(patch, 'utf8').replace(/\r\n/g, '\n');
  const actual = expected.replace(/^index [^\n]+/gm, 'index 1234567..7654321 100644').replace(/\n/g, '\r\n');
  assertApprovedDiff(actual, expected);
});

test('rejects an absent patch, a changed version and an additional hunk', () => {
  const expected = readFileSync(patch, 'utf8');
  for (const actual of ['', expected.replace('2.10.3', '2.10.9'), `${expected}\n+unexpected`]) {
    assert.throws(() => assertApprovedDiff(actual, expected), /exact approved core composition patch/);
  }
});

test('accepts the approved checkout without modifying it', () => {
  const before = run('git', ['diff', 'HEAD']);
  assertCheckout(core);
  assertCoreComposition();
  assert.equal(run('git', ['diff', 'HEAD']), before);
});

test('keeps the dormant NativePHP mobile composition disabled', () => {
  const manifest = JSON.parse(readFileSync(join(core, 'composer.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  const installedPackages = new Set([
    ...lock.packages.map(({ name }) => name),
    ...(lock['packages-dev'] ?? []).map(({ name }) => name),
  ]);
  const providers = readFileSync(join(core, 'bootstrap/providers.php'), 'utf8');

  assert.equal(manifest.require['aureuserp/nativephp-remote'], undefined);
  assert.equal(manifest.require['nativephp/mobile'], undefined);
  assert.equal(installedPackages.has('aureuserp/nativephp-remote'), false);
  assert.equal(installedPackages.has('nativephp/mobile'), false);
  assert.doesNotMatch(providers, /BarcodeServiceProvider/);
});

test('pins the corrected Filament family and preserves password reauthentication guards', () => {
  const lock = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  const packages = [...lock.packages, ...lock['packages-dev']].filter(item => item.name.startsWith('filament/'));
  assert.equal(packages.length, 12);
  for (const item of packages) assert.equal(item.version, 'v5.8.3', item.name);

  // Artifact regression control, not a browser MFA test. A vulnerable source
  // or removed validation must fail independently of Composer advisory timing.
  const assertReauthentication = source => {
    const password = source.match(/TextInput::make\('password'\)([\s\S]*?)\s*;/)?.[1];
    assert.ok(password, 'Password field absent');
    assert.match(password, /->currentPassword\(guard: Filament::getAuthGuard\(\)\)/);
    assert.match(password, /->required\(\)/);
    assert.match(password, /->dehydrated\(false\)/);
    assert.match(source, /->beforeFormValidated\(/);
  };
  for (const name of ['SetUpAppAuthenticationAction', 'DisableAppAuthenticationAction', 'RegenerateAppAuthenticationRecoveryCodesAction']) {
    const source = readFileSync(join(core, 'vendor/filament/filament/src/Auth/MultiFactor/App/Actions', `${name}.php`), 'utf8');
    assertReauthentication(source);
    assert.throws(() => assertReauthentication(source.replace('->currentPassword(guard: Filament::getAuthGuard())', '')));
    assert.throws(() => assertReauthentication(source.replace('->required()', '')));
  }
});

test('pins the Core dependency versions approved in ADR-0024', () => {
  const lock = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  const expectedVersions = {
    'laravel/framework': 'v13.40.0',
    'laravel/prompts': 'v0.3.25',
    'league/csv': '9.28.1',
    'livewire/livewire': 'v4.4.8',
    'phpoffice/phpspreadsheet': '1.30.7',
    'symfony/html-sanitizer': 'v7.4.24',
    'symfony/http-foundation': 'v7.4.24',
    'symfony/http-kernel': 'v7.4.24',
    'symfony/mailer': 'v7.4.24',
    'symfony/mime': 'v7.4.22',
    'symfony/routing': 'v7.4.24',
    'symfony/yaml': 'v7.4.23',
  };
  for (const [name, expected] of Object.entries(expectedVersions)) {
    assert.equal(lock.packages.find(item => item.name === name)?.version, expected, name);
  }
});

test('rejects a missing dedicated checkout', () => {
  assert.throws(() => assertCheckout(join(core, 'app')), /dedicated upstream checkout/);
});

test('rejects a different revision and preserves its files', () => {
  const directory = mkdtempSync(join(tmpdir(), 'apollo-checkout-test-'));
  try {
    run('git', ['init', '--quiet', directory], { cwd: directory });
    run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      'commit', '--allow-empty', '-m', 'synthetic'], { cwd: directory });
    const before = run('git', ['rev-parse', 'HEAD'], { cwd: directory });
    assert.throws(() => assertCheckout(directory), /Unexpected AureusERP revision/);
    assert.equal(run('git', ['rev-parse', 'HEAD'], { cwd: directory }), before);
  } finally {
    // Exact directory returned by mkdtemp; never a user-supplied cleanup target.
    rmSync(directory, { recursive: true, force: true });
  }
});
