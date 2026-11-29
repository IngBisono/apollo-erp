import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { assertCheckout, assertCoreComposition, core, pin, root, run } from '../../scripts/core/runtime.mjs';
import { hashGitTree, readTreeBlobs } from '../../scripts/core/tree-identity.mjs';
import { prepareCoreComposition } from '../../scripts/setup-core.mjs';

// Approved composition patch from Apollo 2fcef9a, versioned so shallow checkouts can run this suite.
const previousPatch = join(root, 'tests/core/fixtures/composition-2fcef9a.patch');
const previousPatchSha256 = '2fe3e90588d2415b1e272b102e97b219f98bd563deaf017284812486fb7dd846';

const fixturePaths = ['bootstrap/providers.php', 'composer.json', 'composer.lock'];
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
  let previous;
  let cleanComposition;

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
    const previousBytes = readFileSync(previousPatch);
    assert.equal(createHash('sha256').update(previousBytes).digest('hex'), previousPatchSha256);
    previous = previousBytes.toString('utf8');
    prepareCoreComposition(directory);
    cleanComposition = fixturePaths.map(path => readFileSync(join(directory, path)));
  });

  beforeEach(() => {
    writeFileSync(join(directory, '.git/config'), config);
    git(['restore', '--source=HEAD', '--staged', '--worktree', '--', ...fixturePaths]);
  });

  after(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  function applyPreviousComposition() {
    git(['apply', '-'], { input: previous });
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

    assert.deepEqual(fixturePaths.map(path => readFileSync(join(directory, path))), cleanComposition);
    assertCoreComposition(directory);
    assert.equal(readFileSync(localConfig, 'utf8'), 'APP_NAME=ApolloTest\n');
  });

  test('rejects the old patch with an extra change and leaves the checkout intact', () => {
    applyPreviousComposition();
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
    assert.deepEqual(readFileSync(index), before.index);
  });

  test('leaves a checkout with the current composition unchanged on repeat setup', () => {
    prepareCoreComposition(directory);
    const before = fixturePaths.map(path => readFileSync(join(directory, path)));

    prepareCoreComposition(directory);

    assert.deepEqual(fixturePaths.map(path => readFileSync(join(directory, path))), before);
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
    assert.deepEqual(readFileSync(index), before.index);
  });

  test('upgrades and verifies a checkout with spaces and a semicolon in its path', t => {
    applyPreviousComposition();
    const specialPath = `${directory}; alternate path`;
    renameSync(directory, specialPath);
    t.after(() => renameSync(specialPath, directory));
    prepareCoreComposition(specialPath);
    assertCoreComposition(specialPath);
    assert.deepEqual(fixturePaths.map(path => readFileSync(join(specialPath, path))), cleanComposition);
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

test('explicitly rejects AureusERP checkouts with a SHA-256 object format', t => {
  const directory = mkdtempSync(join(root, '.apollo', 'sha256-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  run('git', ['init', '--quiet', '--object-format=sha256'], { cwd: directory });
  assert.throws(() => assertCheckout(directory), /Unsupported AureusERP Git object format: sha256; expected SHA-1/);
});
