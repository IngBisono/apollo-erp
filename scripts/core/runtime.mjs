import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const core = resolve(root, 'apps/core');
export const pin = '070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9';
export const upstream = 'https://github.com/aureuserp/aureuserp.git';
export const patch = resolve(root, 'patches/aureuserp/070cacc4-apollo-composition.patch');
export const php = process.env.APOLLO_PHP || 'php';

export function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: core, encoding: 'utf8', timeout: 300_000, stdio: 'pipe',
    maxBuffer: 8 * 1024 * 1024, ...options,
  })?.trim() ?? '';
}

export function composer(args, options = {}) {
  const local = process.env.LOCALAPPDATA
    ? resolve(process.env.LOCALAPPDATA, 'ApolloTools/composer/composer.phar') : '';
  const phar = process.env.APOLLO_COMPOSER_PHAR || (existsSync(local) ? local : null);
  return phar ? run(php, [phar, ...args], options) : run('composer', args, options);
}

export function assertCheckout(directory = core) {
  const gitRoot = run('git', ['rev-parse', '--show-toplevel'], { cwd: directory });
  if (resolve(gitRoot) !== resolve(directory)) throw new Error('Expected a dedicated upstream checkout');
  if (run('git', ['rev-parse', 'HEAD'], { cwd: directory }) !== pin) {
    throw new Error('Unexpected AureusERP revision; refusing to overwrite');
  }
  const changes = run('git', ['diff', '--name-only', 'HEAD'], { cwd: directory })
    .split(/\r?\n/).filter(Boolean);
  const approvedFiles = new Set(['bootstrap/providers.php', 'composer.json', 'composer.lock']);
  if (changes.some(path => !approvedFiles.has(path))) {
    throw new Error('Upstream core contains unapproved changes');
  }
  if (run('git', ['ls-files', '--others', '--exclude-standard'], { cwd: directory })) {
    throw new Error('Upstream core contains untracked source files');
  }
}

export function assertApprovedDiff(actual, expected) {
  const normalize = value => value.replace(/\r\n/g, '\n').replace(/^index [^\n]+\n/gm, '').trim();
  if (normalize(actual) !== normalize(expected)) {
    throw new Error('Only the exact approved core composition patch is permitted');
  }
}

export function assertCoreComposition() {
  assertApprovedDiff(run('git', ['diff', 'HEAD']), readFileSync(patch, 'utf8'));
}
