import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyCompositionPatch, compositionTransition, hashGitObject, hashGitTree, readAssetPatchBlobs, readTreeBlobs,
} from './tree-identity.mjs';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const core = resolve(root, 'apps/core');
export const pin = '070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9';
export const upstream = 'https://github.com/aureuserp/aureuserp.git';
export const patch = resolve(root, 'patches/aureuserp/070cacc4-apollo-composition.patch');
export const assetPatch = resolve(root, 'patches/aureuserp/070cacc4-filament-assets.patch');
export const php = process.env.APOLLO_PHP || 'php';

export function run(command, args, { trimOutput = true, rejectStderr = false, ...options } = {}) {
  if (rejectStderr) {
    // Some Git conversions report errors on stderr but still exit 0; treat any diagnostic as a failure.
    const result = spawnSync(command, args, {
      cwd: core, encoding: 'utf8', timeout: 300_000, maxBuffer: 8 * 1024 * 1024, ...options,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Command failed: ${command} ${args.join(' ')}\n${result.stderr ?? ''}`);
    if ((result.stderr ?? '').trim()) throw new Error(`Unexpected Git diagnostics: ${result.stderr.trim()}`);
    const output = result.stdout ?? '';
    return trimOutput ? output.trim() : output;
  }
  const output = execFileSync(command, args, {
    cwd: core, encoding: 'utf8', timeout: 300_000, stdio: 'pipe',
    maxBuffer: 8 * 1024 * 1024, ...options,
  }) ?? '';
  return trimOutput ? output.trim() : output;
}

export function composer(args, options = {}) {
  const local = process.env.LOCALAPPDATA
    ? resolve(process.env.LOCALAPPDATA, 'ApolloTools/composer/composer.phar') : '';
  const phar = process.env.APOLLO_COMPOSER_PHAR || (existsSync(local) ? local : null);
  return phar ? run(php, [phar, ...args], options) : run('composer', args, options);
}

const dependencyFiles = ['bootstrap/providers.php', 'composer.json', 'composer.lock'];

export function assertCheckout(directory = core) {
  const git = compositionGit(directory);
  const gitRoot = git(['rev-parse', '--show-toplevel']);
  if (resolve(gitRoot) !== resolve(directory)) throw new Error('Expected a dedicated upstream checkout');
  const format = git(['rev-parse', '--show-object-format']);
  if (format !== 'sha1') throw new Error(`Unsupported AureusERP Git object format: ${format}; expected SHA-1`);
  if (git(['rev-parse', 'HEAD']) !== pin) {
    throw new Error('Unexpected AureusERP revision; refusing to overwrite');
  }

  const original = readTreeBlobs(git, pin);
  const assets = readAssetPatchBlobs(readFileSync(assetPatch, 'utf8'), original);
  const compositionFiles = [...dependencyFiles, ...assets.keys()];
  const encodings = git(['check-attr', '-z', 'working-tree-encoding', '--', ...compositionFiles], { trimOutput: false })
    .split('\0');
  for (let index = 0; index + 2 < encodings.length; index += 3) {
    if (!['unspecified', 'unset'].includes(encodings[index + 2])) {
      throw new Error(`Unsupported Git working-tree-encoding for ${encodings[index]}`);
    }
  }

  const tracked = git(['ls-files', '-v', '-z'], { trimOutput: false }).split('\0').filter(Boolean);
  if (tracked.some(entry => /^[a-zS] /.test(entry))) {
    throw new Error('Upstream core contains files hidden from Git change detection');
  }
  if (git(['diff', '--cached', '--name-only', '-z', '--no-relative', '--no-renames', '-O/dev/null', pin],
    { trimOutput: false })) {
    throw new Error('Upstream core contains staged changes');
  }
  const unapproved = git(['diff', '--name-only', '-z', '--no-color', '--no-renames',
    '--no-relative', '--no-ext-diff', '--no-textconv', '-O/dev/null', pin, '--', '.',
    ...compositionFiles.map(path => `:(exclude,literal)${path}`)], { trimOutput: false });
  if (unapproved) throw new Error('Upstream core contains unapproved changes');
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'], { trimOutput: false })
    .split('\0').filter(Boolean);
  if (untracked.some(path => !assets.has(path) || original.has(path))) {
    throw new Error('Upstream core contains untracked source files');
  }
  return git;
}

export function compositionGit(directory) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' };
  // GIT_CONFIG redirects git config alone. Inspect the same config the other commands use.
  delete env.GIT_CONFIG;
  // Inherited pathspec modes would turn the :(exclude,literal) arguments into literal filenames.
  // Windows environment names are case-insensitive, so match every spelling.
  const pathspecModes = new Set(['GIT_LITERAL_PATHSPECS', 'GIT_GLOB_PATHSPECS', 'GIT_NOGLOB_PATHSPECS', 'GIT_ICASE_PATHSPECS']);
  for (const name of Object.keys(env)) if (pathspecModes.has(name.toUpperCase())) delete env[name];
  // Tracing and stderr redirection would turn harmless diagnostics into failures or hide real ones.
  for (const name of Object.keys(env)) {
    if (/^GIT_TRACE/i.test(name) || name.toUpperCase() === 'GIT_REDIRECT_STDERR') delete env[name];
  }
  // Trace2 can also be enabled by global config, which -c cannot override before Trace2 starts.
  Object.assign(env, { GIT_TRACE2: '0', GIT_TRACE2_PERF: '0', GIT_TRACE2_EVENT: '0' });
  const keys = run('git', ['config', '--null', '--list', '--name-only'], { cwd: directory, env }).split('\0');
  const filters = new Set();
  const cleanFilters = new Set();
  for (const key of keys) {
    const match = /^filter\.([\s\S]*)\.(clean|smudge|process|required)$/.exec(key);
    if (!match) continue;
    const [, driver, setting] = match;
    filters.add(driver);
    if (setting === 'clean' || setting === 'process') cleanFilters.add(driver);
  }

  // Keep the pin's line-ending rules and disarm external conversion and index automation.
  const config = ['-c', 'trace2.normalTarget=0', '-c', 'trace2.perfTarget=0', '-c', 'trace2.eventTarget=0',
    '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false',
    '-c', 'core.fsmonitor=false', '-c', 'core.ignoreStat=false',
    '-c', 'core.sparseCheckout=false', '-c', 'core.splitIndex=false', '-c', 'apply.ignoreWhitespace=no',
    ...Array.from(filters).flatMap(driver => [
      '-c', `filter.${driver}.clean=`, '-c', `filter.${driver}.smudge=`,
      '-c', `filter.${driver}.process=`, '-c', `filter.${driver}.required=false`,
    ])];
  const git = (args, options) => run('git', [...config, ...args], { cwd: directory, ...options, env });
  if (cleanFilters.size) {
    const paths = git(['ls-files', '-z'], { trimOutput: false });
    const attributes = git(['check-attr', '-z', '--stdin', 'filter'], {
      input: paths, trimOutput: false,
    }).split('\0');
    for (let index = 0; index < attributes.length - 1; index += 3) {
      const [path, , driver] = attributes.slice(index, index + 3);
      if (cleanFilters.has(driver)) throw new Error(`Unsupported Git clean or process filter for ${path}`);
    }
  }
  return git;
}

export function readCoreComposition(git, previousCompositions) {
  const original = readTreeBlobs(git, pin);
  const dependencyPatch = readFileSync(patch, 'utf8');
  const publishedAssetPatch = readFileSync(assetPatch, 'utf8');
  const dependencies = applyCompositionPatch(git, dependencyPatch, original, dependencyFiles);
  const assets = readAssetPatchBlobs(publishedAssetPatch, original);
  const clean = hashGitTree(original);
  const approved = hashGitTree(new Map([...original, ...dependencies, ...assets]));

  const directory = git(['rev-parse', '--show-toplevel']);
  const respectFileMode = git(['config', '--type=bool', '--default=true', '--get', 'core.filemode']) === 'true';
  const worktree = new Map(original);
  const regularFiles = [];
  for (const path of [...dependencies.keys(), ...assets.keys()]) {
    const filename = resolve(directory, path);
    const stat = lstatSync(filename, { throwIfNoEntry: false });
    if (!stat?.isFile() && !stat?.isSymbolicLink()) {
      worktree.delete(path);
      continue;
    }
    if (stat.isSymbolicLink()) {
      const body = readlinkSync(filename, { encoding: 'buffer' });
      worktree.set(path, { mode: '120000', oid: hashGitObject('blob', body) });
    } else {
      const mode = respectFileMode && (stat.mode & 0o100) ? '100755' : '100644';
      if (assets.has(path)) {
        // The publisher copies the bundles byte for byte, including files without a final LF.
        worktree.set(path, { mode, oid: hashGitObject('blob', readFileSync(filename)) });
      } else {
        regularFiles.push({ path, mode: respectFileMode ? mode : original.get(path).mode });
      }
    }
  }
  if (regularFiles.length) {
    const ids = git(['hash-object', '--stdin-paths'], {
      input: regularFiles.map(({ path }) => `${path}\n`).join(''),
      rejectStderr: true,
    }).split(/\r?\n/);
    if (ids.length !== regularFiles.length || ids.some(id => !/^[a-f0-9]{40}$/.test(id))) {
      throw new Error('Invalid Git blob identities for the core composition');
    }
    regularFiles.forEach(({ path, mode }, index) => worktree.set(path, { mode, oid: ids[index] }));
  }
  const actual = hashGitTree(worktree);
  const transition = previousCompositions?.has(actual)
    ? compositionTransition(worktree, dependencies, path => readFileSync(resolve(directory, path))) +
      // A checkout that already has the published assets only needs the dependency changes.
      ([...assets].every(([path, { oid }]) => worktree.get(path)?.oid === oid) ? '' : publishedAssetPatch)
    : undefined;
  return { clean, actual, approved, transition, fullPatch: dependencyPatch + publishedAssetPatch };
}

export function assertApprovedComposition(actual, approved) {
  if (actual !== approved) {
    throw new Error('Only the exact approved core composition patch is permitted');
  }
}

export function assertCoreComposition(directory = core) {
  const { actual, approved } = readCoreComposition(assertCheckout(directory));
  assertApprovedComposition(actual, approved);
}
