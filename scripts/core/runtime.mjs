import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { delimiter, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const core = resolve(root, 'apps/core');
export const pin = '070cacc4ec39939ac3ddbf3f62cbad8bbd0000a9';
export const upstream = 'https://github.com/aureuserp/aureuserp.git';
export const patch = resolve(root, 'patches/aureuserp/070cacc4-apollo-composition.patch');
export const php = process.env.APOLLO_PHP || 'php';

export function run(command, args, { trimOutput = true, ...options } = {}) {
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

export function assertCheckout(directory = core) {
  const gitRoot = run('git', ['rev-parse', '--show-toplevel'], { cwd: directory });
  if (resolve(gitRoot) !== resolve(directory)) throw new Error('Expected a dedicated upstream checkout');
  if (run('git', ['rev-parse', 'HEAD'], { cwd: directory }) !== pin) {
    throw new Error('Unexpected AureusERP revision; refusing to overwrite');
  }
  const git = compositionGit(directory);
  if (/(^|\0)[a-zS] /.test(git(['ls-files', '-v', '-z']))) {
    throw new Error('Upstream core contains files hidden from Git change detection');
  }
  const changes = git(['diff', '--name-only', '-z', '--no-color', '--no-renames',
    '--no-relative', '--no-ext-diff', '--no-textconv', '-O/dev/null', 'HEAD'], { trimOutput: false })
    .split('\0').filter(Boolean);
  if (changes.some(path => !compositionFiles.includes(path))) {
    throw new Error('Upstream core contains unapproved changes');
  }
  if (run('git', ['ls-files', '--others', '--exclude-standard'], { cwd: directory })) {
    throw new Error('Upstream core contains untracked source files');
  }
}

const compositionFiles = ['bootstrap/providers.php', 'composer.json', 'composer.lock'];

export function compositionGit(directory) {
  const keys = run('git', ['config', '--list', '--name-only'], { cwd: directory }).split(/\r?\n/);
  const filters = new Set(keys.flatMap(key => {
    const driver = /^filter\.(.+)\.(?:clean|smudge|process|required)$/.exec(key)?.[1];
    return driver ? [driver] : [];
  }));
  // Keep the pin's line-ending rules and bypass local conversion drivers.
  const config = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false',
    '-c', 'core.fsmonitor=false', '-c', 'core.ignoreStat=false',
    '-c', 'core.sparseCheckout=false', '-c', 'core.splitIndex=false', '-c', 'apply.ignoreWhitespace=no',
    ...Array.from(filters).flatMap(driver => [
      '-c', `filter.${driver}.clean=`, '-c', `filter.${driver}.smudge=`,
      '-c', `filter.${driver}.process=`, '-c', `filter.${driver}.required=false`,
    ])];
  return (args, options) => run('git', [...config, ...args], { cwd: directory, ...options });
}

export function readCoreComposition(git, upgradeFrom) {
  const gitDirectory = realpathSync(git(['rev-parse', '--absolute-git-dir']));
  const objects = git(['rev-parse', '--path-format=absolute', '--git-path', 'objects']);
  const scratch = mkdtempSync(resolve(gitDirectory, 'apollo-composition-'));
  const objectDirectory = resolve(scratch, 'objects');
  // A rejected working file must not leave a blob in the checkout's object store.
  const index = { env: {
    ...process.env,
    GIT_INDEX_FILE: resolve(scratch, 'index'),
    GIT_OBJECT_DIRECTORY: objectDirectory,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: [objects, process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES]
      .filter(Boolean).join(delimiter),
  } };
  try {
    mkdirSync(objectDirectory);
    git(['read-tree', pin], index);
    const clean = git(['write-tree'], index);
    // assertCheckout checks all other paths. Only stage composition files in the scratch index.
    git(['add', '-u', '--', ...compositionFiles], index);
    const actual = git(['write-tree'], index);
    git(['read-tree', pin], index);
    git(['apply', '--cached', '--whitespace=nowarn', patch], index);
    const approved = git(['write-tree'], index);
    const transition = actual === upgradeFrom
      ? git(['-c', 'diff.suppressBlankEmpty=false', 'diff-tree', '--unified=3',
        '--binary', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames',
        '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '-O/dev/null', actual, approved],
      { ...index, trimOutput: false })
      : undefined;
    return { clean, actual, approved, transition };
  } finally {
    if (dirname(realpathSync(scratch)) !== gitDirectory) throw new Error('Unexpected temporary Git directory');
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function assertApprovedComposition(actual, approved) {
  if (actual !== approved) {
    throw new Error('Only the exact approved core composition patch is permitted');
  }
}

export function assertCoreComposition(directory = core) {
  assertCheckout(directory);
  const { actual, approved } = readCoreComposition(compositionGit(directory));
  assertApprovedComposition(actual, approved);
}
