import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const inputs = ['modules/Apollo/Platform/native/custody-linux', 'scripts/platform/build-custody-linux.sh',
  'scripts/platform/custody-linux-sbom.mjs', 'THIRD_PARTY_NOTICES.md'];
const unavailable = process.platform === 'linux' && spawnSync('gcc', ['--version']).status === 0 ? false : 'needs Linux with GCC';

// Build from a throwaway checkout so the claimed commit and the packaged inputs can be varied.
function checkout(t, { git = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'apollo-custody-provenance-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const path of inputs) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    cpSync(join(source, path), join(root, path), { recursive: true });
  }
  if (git) {
    const run = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' });
    run('init', '-q');
    run('add', '.');
    run('commit', '-q', '-m', 'inputs');
    return { root, head: run('rev-parse', 'HEAD').trim() };
  }
  return { root };
}

function build(root, name, env = {}) {
  const output = join(root, name);
  const result = spawnSync('bash', [join(root, 'scripts/platform/build-custody-linux.sh'), output], {
    encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, LC_ALL: 'C', ...env },
  });
  const read = file => existsSync(join(output, file)) ? readFileSync(join(output, file), 'utf8') : undefined;
  return { result, output, manifest: read('build.txt'), sbom: read('sbom.cdx.json') && JSON.parse(read('sbom.cdx.json')) };
}
const provenance = sbom => sbom.metadata.component.properties.find(item => item.name === 'apollo:source-provenance').value;

test('procedencia del release: commit verificado cuando las entradas coinciden', { skip: unavailable, timeout: 120_000 }, t => {
  const { root, head } = checkout(t);
  for (const [name, env] of [['plain', {}], ['claimed', { APOLLO_SOURCE_REVISION: head }], ['ci', { GITHUB_SHA: head, APOLLO_SOURCE_REVISION: head }],
    // A caller's repository redirection must not change what is inspected.
    ['redirected', { GIT_DIR: join(root, 'nowhere'), GIT_WORK_TREE: root }]]) {
    const built = build(root, name, env);
    assert.equal(built.result.status, 0, built.result.stderr);
    assert.match(built.manifest, new RegExp(`^revision=${head}\\nsource_provenance=verified\\n`));
    assert.equal(built.sbom.metadata.component.version, head);
    assert.equal(provenance(built.sbom), 'verified');
  }
});

test('procedencia del release: entradas distintas del commit quedan unverified', { skip: unavailable, timeout: 180_000 }, t => {
  const unverified = (name, reason, env, prepare) => {
    const { root, head } = checkout(t);
    prepare?.(root);
    const built = build(root, name, env);
    assert.equal(built.result.status, 0, built.result.stderr);
    assert.match(built.manifest, new RegExp(`^revision=unverified\\nsource_provenance=unverified\\nsource_provenance_reason=${reason}\\n`), name);
    assert.equal(built.sbom.metadata.component.version, 'unverified', name);
    assert.equal(provenance(built.sbom), 'unverified', name);
    // No commit is claimed anywhere in the evidence.
    assert.ok(!built.manifest.includes(head) && !JSON.stringify(built.sbom).includes(head), name);
  };
  unverified('modified-source', 'modified-inputs', {}, root => appendFileSync(join(root, inputs[0], 'adapter.c'), '\n// local change\n'));
  unverified('modified-notice', 'modified-inputs', {}, root => appendFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), '\nlocal change\n'));
  // git status cannot see a change hidden by these index flags; the content comparison with HEAD can.
  for (const flag of ['--assume-unchanged', '--skip-worktree']) {
    unverified(`hidden-source${flag}`, 'modified-inputs', {}, root => {
      const adapter = join(inputs[0], 'adapter.c');
      appendFileSync(join(root, adapter), '\n// hidden change\n');
      execFileSync('git', ['-C', root, 'update-index', flag, adapter]);
    });
  }
  unverified('untracked-input', 'modified-inputs', {}, root => writeFileSync(join(root, inputs[0], 'extra.c'), '// extra\n'));
  unverified('foreign-revision', 'revision-mismatch', { APOLLO_SOURCE_REVISION: 'a'.repeat(40) });
  unverified('foreign-ci-revision', 'revision-mismatch', { GITHUB_SHA: 'b'.repeat(40) });
  unverified('no-checkout', 'no-checkout', { APOLLO_SOURCE_REVISION: 'c'.repeat(40) }, root => rmSync(join(root, '.git'), { recursive: true, force: true }));
});

test('procedencia del release: el modo exigente falla antes de compilar', { skip: unavailable, timeout: 60_000 }, t => {
  const { root } = checkout(t);
  appendFileSync(join(root, inputs[0], 'adapter.c'), '\n// local change\n');
  const built = build(root, 'strict', { APOLLO_REQUIRE_VERIFIED_SOURCE: '1' });
  assert.equal(built.result.status, 1);
  assert.match(built.result.stderr, /unverified source \(modified-inputs\)/);
  assert.equal(existsSync(built.output), false);
});
