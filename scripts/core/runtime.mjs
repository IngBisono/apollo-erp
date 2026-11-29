import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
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
  if (git(['ls-files', '--others', '--exclude-standard'])) {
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
  return (args, { env = process.env, ...options } = {}) => run('git', [...config, ...args], {
    cwd: directory,
    ...options,
    // A working-tree diff can otherwise refresh and write the real index.
    env: { ...env, GIT_OPTIONAL_LOCKS: '0' },
  });
}

export function readCoreComposition(git, upgradeFrom) {
  const objects = git(['rev-parse', '--path-format=absolute', '--git-path', 'objects']);
  const temporaryRoot = realpathSync(tmpdir());
  const scratch = mkdtempSync(resolve(temporaryRoot, 'apollo-composition-'));
  try {
    if (process.platform === 'win32') {
      // Unlike POSIX mkdtemp, Windows can inherit access for other accounts from its temp directory.
      const icacls = resolve(process.env.SystemRoot, 'System32/icacls.exe');
      run(icacls, [scratch, '/grant:r', '*S-1-3-4:(OI)(CI)F', '/inheritance:r'], {
        cwd: scratch, windowsHide: true,
      });
    }
    const hooks = resolve(scratch, 'hooks');
    const objectDirectory = resolve(scratch, 'objects');
    const info = resolve(objectDirectory, 'info');
    mkdirSync(hooks);
    mkdirSync(info, { recursive: true });
    // Git reads one alternate per line, including paths with its environment list separator.
    if (/[\r\n]/.test(objects)) throw new Error('Cannot register a Git object directory containing a line break');
    writeFileSync(resolve(info, 'alternates'), `${objects}\n`);

    // Keep new blobs and index writes isolated from the checkout and its hooks.
    const env = {
      ...process.env,
      GIT_INDEX_FILE: resolve(scratch, 'index'),
      GIT_OBJECT_DIRECTORY: objectDirectory,
    };
    const scratchGit = (args, options) => git(['-c', `core.hooksPath=${hooks}`, ...args], { ...options, env });
    scratchGit(['read-tree', pin]);
    const clean = scratchGit(['write-tree']);
    // assertCheckout checks all other paths. Only stage composition files in the scratch index.
    scratchGit(['add', '-u', '--', ...compositionFiles]);
    const actual = scratchGit(['write-tree']);
    scratchGit(['read-tree', pin]);
    scratchGit(['apply', '--cached', '--whitespace=nowarn', patch]);
    const approved = scratchGit(['write-tree']);
    const transition = actual === upgradeFrom
      ? scratchGit(['-c', 'diff.suppressBlankEmpty=false', 'diff-tree', '--unified=3',
        '--binary', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames',
        '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '-O/dev/null', actual, approved],
      { trimOutput: false })
      : undefined;
    return { clean, actual, approved, transition };
  } finally {
    if (dirname(realpathSync(scratch)) !== temporaryRoot) throw new Error('Unexpected temporary Git directory');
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
