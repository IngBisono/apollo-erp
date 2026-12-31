import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { assetPatch, assertCheckout, assertCoreComposition, core, patch, pin, root, run } from '../../scripts/core/runtime.mjs';
import { hashGitTree, readAssetPatchBlobs, readTreeBlobs } from '../../scripts/core/tree-identity.mjs';
import { prepareCoreComposition } from '../../scripts/setup-core.mjs';

// Keep approved historical patches available to shallow checkouts.
const previousPatchHashes = {
  '2fcef9a': '2fe3e90588d2415b1e272b102e97b219f98bd563deaf017284812486fb7dd846',
  f084ad7: '087d2e916c97e69db92bd7fa89f6466d46bffdb2a4afc463acd98cab49ad8fc2',
  '5f4eece': '0cb5f15e493ff39bd17b1007df45bd9b8bd78c105dd872d8bca901dc46591379',
  c30250f: '0cb5f15e493ff39bd17b1007df45bd9b8bd78c105dd872d8bca901dc46591379',
  '6ac9ee3': '777a781a2ba69abe8f6744198a847ac23c8d274f4260d5142c5bce86bdbb85d5',
  '4c1b526': 'e3ce69d56588fe31b8cc34c046b5ce06f3bac9863f8c20995add39d41b446f24',
  d39a61e: '0d88aa5c14b4bc9f5355567e1009ac7f39237c0fcbeb61f04fecec7f6ac84249',
  '904b3a4': '5112ed45f6894343e09eef47186267a94c1ad904ab25df05c7d57d2a37a3ae63',
  '7f45b2c': '06ae2574369ef8b8770d962e7fe2765aff312a1f80470db5a06fc8b97c46acf2',
  a9983e2: '566a60744d29d78cdd02f955e392f3722efc434aa219736153c3a6fa44a2ca9b',
  bafaf44: 'ac416efe00e3dad6d8d0148c2fef18c491473d22c3652a8c85ca2e8713ae5819',
  '1c2b9fa': 'd58d71dbca7c2b6468f17869fbdb8beafc3a52536da1f2d6408f3d16cce35b8a',
  3687873: 'f6421fbdf2114a0633a11381507f8484c6f70dd568f488904c5ebf626381b22d',
  e17114d: 'f0c246ac57d18e7b905205a8d12dabe1be71f7c1d112efc2bcd086f9330aa24f',
  '6002cc3': 'dd65846b40a35726cd2a8e5e1030041159d225ecd341df0806946c78603d0de5',
};

// Compositions from c30250f onwards already contain the published Filament v5.12.1 assets.
const withAssets = new Set(['c30250f', '6ac9ee3', '4c1b526', 'd39a61e', '904b3a4', '7f45b2c', 'a9983e2', 'bafaf44', '1c2b9fa', '3687873', 'e17114d', '6002cc3']);

const fixturePaths = ['bootstrap/providers.php', 'composer.json', 'composer.lock'];
const repeater = 'public/js/filament/forms/components/repeater.js';
const diffSettings = {
  'color.ui': 'always',
  'diff.indentHeuristic': 'false',
  'diff.noprefix': 'true',
  'diff.mnemonicPrefix': 'true',
  'diff.context': '0',
  'diff.orderFile': 'apollo-nonexistent-orderfile',
  'core.autocrlf': 'true',
  'core.safecrlf': 'true',
};

describe('setup composition', { concurrency: false }, () => {
  let directory;
  let git;
  let config;
  const previous = new Map();
  let cleanComposition;
  let trackedAssets;
  let newAssets;
  let compositionPaths;

  before(() => {
    const fixtures = join(root, '.apollo');
    mkdirSync(fixtures, { recursive: true });
    directory = mkdtempSync(join(fixtures, 'setup-test-'));
    assert.equal(dirname(directory), fixtures);
    git = (args, options) => run('git', args, { cwd: directory, ...options });
    run('git', ['clone', '--shared', '--no-checkout', '-c', 'core.longpaths=true',
      '-c', 'core.autocrlf=false', core, directory], { cwd: fixtures });
    git(['checkout', '--detach', pin]);
    config = readFileSync(join(directory, '.git/config'));
    const pinned = readTreeBlobs(git, pin);
    const assets = [...readAssetPatchBlobs(readFileSync(assetPatch, 'utf8'), pinned).keys()];
    trackedAssets = assets.filter(path => pinned.has(path));
    newAssets = assets.filter(path => !pinned.has(path));
    compositionPaths = [...fixturePaths, ...trackedAssets, ...newAssets];
    for (const [revision, sha256] of Object.entries(previousPatchHashes)) {
      // 5f4eece and c30250f share one dependency patch; c30250f also had the published assets.
      const file = revision === '5f4eece' ? 'c30250f' : revision;
      const bytes = readFileSync(join(root, `tests/core/fixtures/composition-${file}.patch`));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, revision);
      previous.set(revision, bytes.toString('utf8') + (withAssets.has(revision) ? readFileSync(assetPatch, 'utf8') : ''));
    }
    prepareCoreComposition(directory);
    cleanComposition = compositionBytes();
  });

  beforeEach(() => {
    writeFileSync(join(directory, '.git/config'), config);
    git(['restore', '--source=HEAD', '--staged', '--worktree', '--', ...fixturePaths, ...trackedAssets]);
    for (const path of newAssets) rmSync(join(directory, path), { force: true });
  });

  after(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  function applyPreviousComposition(revision = '2fcef9a') {
    git(['apply', '-'], { input: previous.get(revision) });
  }

  function compositionBytes() {
    return compositionPaths.map(path => readFileSync(join(directory, path)));
  }

  function assertCompositionBytes(expected, checkout = directory) {
    // Keep failure diagnostics bounded even for large lockfiles and binary assets.
    for (const [index, path] of compositionPaths.entries()) {
      assert.ok(readFileSync(join(checkout, path)).equals(expected[index]), `Composition bytes differ: ${path}`);
    }
  }

  test('upgrades the exact previous composition under local Git settings and preserves ignored configuration', t => {
    applyPreviousComposition();
    const localConfig = join(directory, '.env');
    writeFileSync(localConfig, 'APP_NAME=ApolloTest\n', { flag: 'wx' });
    t.after(() => rmSync(localConfig));
    for (const [key, value] of Object.entries(diffSettings)) git(['config', key, value]);
    const attributes = join(directory, '.git/info/attributes');
    writeFileSync(attributes, 'composer.json filter=apollo-fixture diff=apollo-fixture\n', { flag: 'wx' });
    t.after(() => rmSync(attributes));
    git(['config', 'filter.apollo-fixture.required', 'true']);
    git(['config', 'filter.apollo-fixture.smudge', 'apollo-unavailable-smudge']);
    git(['config', 'diff.apollo-fixture.textconv', 'apollo-unavailable-textconv']);
    const lock = join(directory, 'composer.lock');
    writeFileSync(lock, readFileSync(lock, 'utf8').replaceAll('\n', '\r\n'));

    prepareCoreComposition(directory);

    assertCompositionBytes(cleanComposition);
    assertCoreComposition(directory);
    assert.equal(readFileSync(localConfig, 'utf8'), 'APP_NAME=ApolloTest\n');
  });

  for (const revision of ['f084ad7', '5f4eece', 'c30250f', '6ac9ee3', '4c1b526', 'd39a61e', '904b3a4', '7f45b2c', 'a9983e2', 'bafaf44', '1c2b9fa', '3687873', 'e17114d', '6002cc3']) {
    test(`upgrades the exact ${revision} composition and accepts a second setup`, () => {
      applyPreviousComposition(revision);
      assert.equal(existsSync(join(directory, repeater)), withAssets.has(revision));
      assert.throws(() => assertCoreComposition(directory), /exact approved core composition patch/);

      prepareCoreComposition(directory);
      assert.ok(statSync(join(directory, repeater)).size > 0);
      assertCompositionBytes(cleanComposition);
      prepareCoreComposition(directory);
      assertCoreComposition(directory);
    });
  }

  test('rejects a local edit to a newly published asset without overwriting it', () => {
    prepareCoreComposition(directory);
    const path = join(directory, repeater);
    writeFileSync(path, 'synthetic local change');

    assert.throws(() => assertCoreComposition(directory), /exact approved core composition patch/);
    assert.throws(() => prepareCoreComposition(directory), /exact approved core composition patch/);
    assert.equal(readFileSync(path, 'utf8'), 'synthetic local change');
  });

  test('rejects the old patch with an extra change and leaves the checkout intact', () => {
    applyPreviousComposition('f084ad7');
    const manifest = join(directory, 'composer.json');
    const source = readFileSync(manifest, 'utf8');
    const modified = source.replace('"name":', '"description": "Synthetic local change",\n    "name":');
    assert.notEqual(modified, source);
    writeFileSync(manifest, modified);

    assert.throws(() => prepareCoreComposition(directory), /exact approved core composition patch/);
    assert.equal(readFileSync(manifest, 'utf8'), modified);
  });

  test('rejects an unknown composition without changing the checkout', () => {
    const providers = join(directory, 'bootstrap/providers.php');
    const modified = '<?php return [];\n';
    writeFileSync(providers, modified);

    assert.throws(() => prepareCoreComposition(directory), /exact approved core composition patch/);
    assert.throws(() => assertCoreComposition(directory), /exact approved core composition patch/);
    assert.equal(readFileSync(providers, 'utf8'), modified);
  });

  test('rejects unrelated tracked and untracked source changes', t => {
    applyPreviousComposition();
    const unrelated = 'artisan';
    const original = readFileSync(join(directory, unrelated));
    t.after(() => writeFileSync(join(directory, unrelated), original));
    writeFileSync(join(directory, unrelated), '<?php // synthetic change\n');
    assert.throws(() => prepareCoreComposition(directory), /unapproved changes/);
    writeFileSync(join(directory, unrelated), original);

    const untracked = join(directory, 'apollo-synthetic-source.php');
    writeFileSync(untracked, '<?php\n', { flag: 'wx' });
    t.after(() => rmSync(untracked));
    assert.throws(() => prepareCoreComposition(directory), /untracked source files/);
  });

  test('rejects a staged change even when the working tree matches the previous composition', () => {
    const manifest = join(directory, 'composer.json');
    const source = readFileSync(manifest);
    writeFileSync(manifest, '{}\n');
    git(['add', 'composer.json']);
    writeFileSync(manifest, source);
    applyPreviousComposition();
    const staged = git(['diff', '--cached', 'HEAD']);
    const before = git(['diff', 'HEAD']);

    assert.throws(() => prepareCoreComposition(directory), /staged changes/);
    assert.throws(() => assertCoreComposition(directory), /staged changes/);
    assert.equal(git(['diff', '--cached', 'HEAD']), staged);
    assert.equal(git(['diff', 'HEAD']), before);
  });

  test('rejects configured clean and process filters without executing them', t => {
    prepareCoreComposition(directory);
    const gitDirectory = join(directory, '.git');
    const attributes = join(gitDirectory, 'info/attributes');
    const script = join(gitDirectory, 'apollo-test-clean');
    const marker = join(gitDirectory, 'apollo-test-filter-ran');
    const alternateConfig = join(gitDirectory, 'apollo-test-empty-config');
    t.after(() => {
      rmSync(attributes);
      rmSync(script);
      rmSync(alternateConfig, { force: true });
      rmSync(marker, { force: true });
    });
    writeFileSync(attributes, 'composer.json filter=apollo-fixture\nartisan filter=apollo-fixture\n');
    writeFileSync(script, '#!/bin/sh\nprintf ran > .git/apollo-test-filter-ran\ncat\n');
    git(['config', 'filter.apollo-fixture.clean', 'sh .git/apollo-test-clean']);
    git(['hash-object', '--path=composer.json', '--stdin'], { input: 'positive control\n' });
    assert.equal(readFileSync(marker, 'utf8'), 'ran');
    rmSync(marker);

    assert.throws(() => assertCoreComposition(directory), /Unsupported Git clean or process filter for artisan/);
    assert.equal(existsSync(marker), false);
    writeFileSync(alternateConfig, '');
    run(process.execPath, ['--input-type=module', '-e', `
      import { throws } from 'node:assert';
      import { assertCoreComposition } from './scripts/core/runtime.mjs';
      throws(() => assertCoreComposition(process.argv[1]), /Unsupported Git clean or process filter/);
    `, directory], { cwd: root, env: { ...process.env, GIT_CONFIG: alternateConfig } });
    assert.equal(existsSync(marker), false);
    git(['config', '--unset', 'filter.apollo-fixture.clean']);
    git(['config', 'filter.apollo-fixture.process', 'sh .git/apollo-test-clean']);
    assert.throws(() => prepareCoreComposition(directory), /Unsupported Git clean or process filter for artisan/);
    assert.equal(existsSync(marker), false);
  });

  test('leaves the Git directory and temp directory unchanged and needs no usable temp path', t => {
    prepareCoreComposition(directory);
    const temporary = mkdtempSync(join(dirname(directory), 'verify-temp-test-'));
    t.after(() => rmdirSync(temporary));
    const gitDirectory = join(directory, '.git');
    const index = join(gitDirectory, 'index');
    const list = path => readdirSync(path, { recursive: true }).sort();
    const before = { git: list(gitDirectory), temp: list(temporary), index: readFileSync(index) };
    const verify = temp => run(process.execPath, ['--input-type=module', '-e', `
      import { strictEqual } from 'node:assert';
      import { tmpdir } from 'node:os';
      import { assertCoreComposition } from './scripts/core/runtime.mjs';
      strictEqual(tmpdir(), process.env.TEMP);
      assertCoreComposition(process.argv[1]);
    `, directory], { cwd: root, env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } });

    verify(temporary);
    const unavailable = join(temporary, 'x'.repeat(245), 'missing');
    assert.ok(unavailable.length > 240);
    verify(unavailable);
    assert.deepEqual(list(temporary), before.temp);
    assert.deepEqual(list(gitDirectory), before.git);
    assert.ok(readFileSync(index).equals(before.index), 'Git index bytes changed');
  });

  test('leaves a checkout with the current composition unchanged on repeat setup', () => {
    prepareCoreComposition(directory);
    const before = compositionBytes();

    prepareCoreComposition(directory);

    assertCompositionBytes(before);
  });

  test('ignores inherited Git pathspec modes when verifying an approved checkout', t => {
    prepareCoreComposition(directory);
    const saved = process.env.GIT_LITERAL_PATHSPECS;
    const savedMixedCase = process.env.Git_Literal_Pathspecs;
    t.after(() => {
      if (saved === undefined) delete process.env.GIT_LITERAL_PATHSPECS;
      else process.env.GIT_LITERAL_PATHSPECS = saved;
      if (savedMixedCase === undefined) delete process.env.Git_Literal_Pathspecs;
      else process.env.Git_Literal_Pathspecs = savedMixedCase;
    });
    process.env.GIT_LITERAL_PATHSPECS = '1';
    assertCheckout(directory);
    assertCoreComposition(directory);

    // On Windows a variable keeps the spelling it was created with, so test the mixed-case name on its own.
    delete process.env.GIT_LITERAL_PATHSPECS;
    delete process.env.Git_Literal_Pathspecs;
    process.env.Git_Literal_Pathspecs = '1';
    assertCheckout(directory);
    assertCoreComposition(directory);
  });

  test('rejects a working-tree-encoding attribute on composition files', t => {
    prepareCoreComposition(directory);
    const attributes = join(directory, '.git/info/attributes');
    t.after(() => rmSync(attributes, { force: true }));
    mkdirSync(dirname(attributes), { recursive: true });
    writeFileSync(attributes, 'composer.lock working-tree-encoding=UTF-16LE\n');
    assert.throws(() => assertCheckout(directory), /Unsupported Git working-tree-encoding for composer\.lock/);
  });

  test('accepts an explicitly unset working-tree-encoding on composition files', t => {
    prepareCoreComposition(directory);
    const attributes = join(directory, '.git/info/attributes');
    t.after(() => rmSync(attributes, { force: true }));
    mkdirSync(dirname(attributes), { recursive: true });
    writeFileSync(attributes, 'composer.lock -working-tree-encoding\n');
    assertCheckout(directory);
    assertCoreComposition(directory);
  });

  test('rejects a literal unset working-tree-encoding value through Git diagnostics', t => {
    prepareCoreComposition(directory);
    const attributes = join(directory, '.git/info/attributes');
    t.after(() => rmSync(attributes, { force: true }));
    mkdirSync(dirname(attributes), { recursive: true });
    writeFileSync(attributes, 'composer.lock working-tree-encoding=unset\n');
    assert.throws(() => assertCoreComposition(directory), /Unexpected Git diagnostics|Command failed/);
  });

  test('verifies an approved checkout while the caller enables Git tracing', t => {
    prepareCoreComposition(directory);
    const names = ['GIT_TRACE', 'GIT_TRACE2', 'GIT_TRACE_SETUP'];
    const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
    t.after(() => {
      for (const name of names) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    });
    for (const name of names) process.env[name] = '1';
    assertCheckout(directory);
    assertCoreComposition(directory);
  });

  test('verifies an approved checkout when global Git config enables Trace2', t => {
    prepareCoreComposition(directory);
    const globalConfig = join(directory, '.git/apollo-test-global-trace2.gitconfig');
    writeFileSync(globalConfig, '[trace2]\n\tnormalTarget = 1\n');
    const names = ['GIT_CONFIG_GLOBAL', 'GIT_TRACE2'];
    const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
    t.after(() => {
      for (const name of names) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
      rmSync(globalConfig, { force: true });
    });
    process.env.GIT_CONFIG_GLOBAL = globalConfig;
    process.env.GIT_TRACE2 = '0';
    assertCheckout(directory);
    assertCoreComposition(directory);
  });

  test('runs setup and integrity without invoking checkout hooks or fsmonitor', t => {
    applyPreviousComposition();
    const gitDirectory = join(directory, '.git');
    const hookPath = join(gitDirectory, 'apollo-test-hooks');
    const marker = join(gitDirectory, 'apollo-test-automation');
    mkdirSync(hookPath);
    t.after(() => {
      rmSync(join(hookPath, 'post-index-change'));
      rmSync(join(hookPath, 'fsmonitor'));
      rmdirSync(hookPath);
      rmSync(marker, { force: true });
    });
    const script = name => `#!/bin/sh\nprintf '%s\\n' '${name}' >> .git/apollo-test-automation\n`;
    writeFileSync(join(hookPath, 'post-index-change'), script('post-index-change'), { mode: 0o700 });
    writeFileSync(join(hookPath, 'fsmonitor'), script('fsmonitor') + 'exit 1\n', { mode: 0o700 });
    git(['config', 'core.hooksPath', '.git/apollo-test-hooks']);
    git(['config', 'core.fsmonitor', '.git/apollo-test-hooks/fsmonitor']);
    git(['read-tree', 'HEAD'], { env: { ...process.env, GIT_INDEX_FILE: join(hookPath, 'control-index') } });
    rmSync(join(hookPath, 'control-index'));
    git(['status', '--porcelain', '--untracked-files=no']);
    const invoked = readFileSync(marker, 'utf8');
    assert.match(invoked, /^post-index-change$/m);
    assert.match(invoked, /^fsmonitor$/m);
    rmSync(marker);

    prepareCoreComposition(directory);
    const setupRanAutomation = existsSync(marker);
    rmSync(marker, { force: true });
    assertCoreComposition(directory);
    assert.deepEqual([setupRanAutomation, existsSync(marker)], [false, false], 'setup and integrity must be inert');
  });

  test('verifies a checkout whose Git directory denies writes', {
    skip: process.getuid?.() === 0 && 'root can bypass the fixture permissions',
  }, t => {
    prepareCoreComposition(directory);
    const gitDirectory = join(directory, '.git');
    const probe = join(gitDirectory, 'apollo-test-write-probe');
    const index = join(gitDirectory, 'index');
    const before = { entries: readdirSync(gitDirectory).sort(), index: readFileSync(index) };
    if (process.platform === 'win32') {
      const system = join(process.env.SystemRoot, 'System32');
      const sid = run(join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { cwd: directory })
        .match(/S-1-[\d-]+/)?.[0];
      assert.ok(sid, 'Current Windows SID is required to set the fixture ACL');
      const principal = `*${sid}`;
      const acl = args => run(join(system, 'icacls.exe'), [gitDirectory, ...args], { cwd: directory });
      acl(['/deny', `${principal}:(WD,AD)`]);
      t.after(() => acl(['/remove:d', principal]));
    } else {
      const mode = statSync(gitDirectory).mode;
      chmodSync(gitDirectory, mode & ~0o222);
      t.after(() => chmodSync(gitDirectory, mode));
    }
    try {
      assert.throws(() => mkdirSync(probe), { code: /^(EACCES|EPERM)$/ });
    } finally {
      if (existsSync(probe)) rmdirSync(probe);
    }
    assertCoreComposition(directory);
    assert.deepEqual(readdirSync(gitDirectory).sort(), before.entries);
    assert.ok(readFileSync(index).equals(before.index), 'Git index bytes changed');
  });

  test('upgrades and verifies a checkout with spaces and a semicolon in its path', t => {
    applyPreviousComposition();
    const specialPath = `${directory}; alternate path`;
    renameSync(directory, specialPath);
    t.after(() => renameSync(specialPath, directory));
    prepareCoreComposition(specialPath);
    assertCoreComposition(specialPath);
    assertCompositionBytes(cleanComposition, specialPath);
  });
});

test('computes the same tree as Git for the pin and its subtrees', () => {
  const git = (args, options) => run('git', args, options);
  const blobs = readTreeBlobs(git, pin);
  assert.equal(hashGitTree(blobs), git(['rev-parse', `${pin}^{tree}`]));
  for (const path of ['bootstrap', 'plugins/webkul', 'plugins/webkul/accounts']) {
    const prefix = `${path}/`;
    const subTree = new Map([...blobs].filter(([name]) => name.startsWith(prefix))
      .map(([name, blob]) => [name.slice(prefix.length), blob]));
    assert.equal(hashGitTree(subTree), git(['rev-parse', `${pin}:${path}`]), path);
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
  assert.deepEqual(packages.map(item => item.name).sort(), [
    'filament/actions', 'filament/filament', 'filament/forms', 'filament/infolists',
    'filament/notifications', 'filament/query-builder', 'filament/schemas',
    'filament/spatie-laravel-settings-plugin', 'filament/support', 'filament/tables',
    'filament/upgrade', 'filament/widgets',
  ]);
  for (const item of packages) assert.equal(item.version, 'v5.12.1', item.name);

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

test('preserves the Core dependency pins from ADR-0024 that later addenda did not revise', () => {
  const lock = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  const expectedVersions = {
    'laravel/prompts': 'v0.3.25',
    'league/csv': '9.28.1',
    'phpoffice/phpspreadsheet': '1.30.7',
    'symfony/yaml': 'v7.4.23',
  };
  for (const [name, expected] of Object.entries(expectedVersions)) {
    assert.equal(lock.packages.find(item => item.name === name)?.version, expected, name);
  }
});

test('pins the minimum Filament transitive updates in ADR-0026', () => {
  const { packages } = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  assert.equal(packages.find(item => item.name === 'livewire/livewire')?.version, 'v4.4.14');
  assert.equal(packages.find(item => item.name === 'ueberdosis/tiptap-php')?.version, '2.2.1');
});

test('pins the patched Composer graph from the 2026-12-10 ADR-0028 addendum', () => {
  const lock = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  const expected = {
    packages: {
      'guzzlehttp/promises': '2.6.2',
      'laravel/framework': 'v13.46.0',
      'symfony/polyfill-time': 'v1.42.0',
    },
    'packages-dev': {
      'laravel/boost': 'v2.9.0',
      'laravel/mcp': 'v1.2.1',
      'laravel/roster': 'v1.0.0',
    },
  };
  for (const [group, versions] of Object.entries(expected)) {
    for (const [name, version] of Object.entries(versions)) {
      assert.equal(lock[group].find(item => item.name === name)?.version, version, name);
    }
  }
});

test('pins the CommonMark release that fixes GHSA-3jp3-hwvj-8g9p and GHSA-5gh6-chcf-gvwv', () => {
  const { packages } = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  assert.equal(packages.find(item => item.name === 'league/commonmark')?.version, '2.12.1');
});

test('pins the Eloquent Power Joins release that fixes GHSA-x2qr-f49m-x39g', () => {
  const { packages } = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  assert.equal(packages.find(item => item.name === 'kirschbaum-development/eloquent-power-joins')?.version, '4.4.1');
});

test('pins the Carbon release that fixes GHSA-5cvh-686p-h46c and GHSA-3hfg-7jjg-93f8', () => {
  const { packages } = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  assert.equal(packages.find(item => item.name === 'nesbot/carbon')?.version, '3.17.0');
});

test('pins the Email Validator and Nette Utils releases that fix the 2026-12-28 advisories', () => {
  const { packages } = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  assert.equal(packages.find(item => item.name === 'egulias/email-validator')?.version, '4.0.7');
  assert.equal(packages.find(item => item.name === 'nette/utils')?.version, 'v4.1.7');
});

test('pins the OpenSpout release that fixes GHSA-2fvc-2hc6-3v92', () => {
  const { packages } = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  assert.equal(packages.find(item => item.name === 'openspout/openspout')?.version, 'v4.33.3');
});

test('pins the minimum Pint and HTML5 patches in the ADR-0028 addendum', () => {
  const lock = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  assert.equal(lock['packages-dev'].find(item => item.name === 'laravel/pint')?.version, 'v1.32.3');
  assert.equal(lock.packages.find(item => item.name === 'masterminds/html5')?.version, '2.15.1');
});

test('pins the patched Composer graph from the 2026-12-16 ADR-0028 addendum', () => {
  const { packages } = JSON.parse(readFileSync(join(core, 'composer.lock'), 'utf8'));
  const expected = {
    'guzzlehttp/guzzle': '7.19.1',
    'guzzlehttp/psr7': '2.13.8',
    'nette/php-generator': 'v4.2.7',
    'symfony/error-handler': 'v7.4.27',
    'symfony/html-sanitizer': 'v7.4.27',
    'symfony/http-foundation': 'v7.4.27',
    'symfony/http-kernel': 'v7.4.27',
    'symfony/mailer': 'v7.4.27',
    'symfony/mime': 'v7.4.27',
    'symfony/routing': 'v7.4.27',
    'vlucas/phpdotenv': 'v5.8.1',
  };
  const versions = new Map(packages.map(({ name, version }) => [name, version]));
  for (const [name, version] of Object.entries(expected)) {
    assert.equal(versions.get(name), version, name);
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

test('explicitly rejects AureusERP checkouts with a SHA-256 object format', t => {
  const directory = mkdtempSync(join(root, '.apollo', 'sha256-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  run('git', ['init', '--quiet', '--object-format=sha256'], { cwd: directory });
  assert.throws(() => assertCheckout(directory), /Unsupported AureusERP Git object format: sha256; expected SHA-1/);
});

test('deployment migrator includes every Apollo module migration directory', () => {
  const migrate = readFileSync(join(root, 'modules/Apollo/Platform/src/Runtime/migrate.php'), 'utf8');
  const match = migrate.match(/\$paths\s*=\s*\[(.*?)\];/s);
  assert.ok(match, 'Expected $paths array in migrate.php');
  const modules = readdirSync(join(root, 'modules/Apollo'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(root, 'modules/Apollo', entry.name, 'database/migrations')))
    .map(entry => entry.name);
  assert.ok(modules.length > 0, 'Expected Apollo modules with migrations');
  for (const name of modules) {
    assert.ok(
      match[1].includes(`'/modules/Apollo/${name}/database/migrations'`),
      `migrate.php $paths must include modules/Apollo/${name}/database/migrations`,
    );
  }
});
