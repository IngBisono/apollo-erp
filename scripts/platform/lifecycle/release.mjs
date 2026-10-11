import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { root } from '../../core/runtime.mjs';

export function lifecycleFailure(code = 'lifecycle_invalid') {
  const error = new Error('Apollo deployment lifecycle unavailable.');
  error.name = 'DeploymentLifecycleError';
  error.code = code;
  error.stack = undefined;
  throw Object.freeze(error);
}

// This authenticates the checked-out release against Git's object database,
// not a user-supplied SHA-shaped string. Host/Git/package stores are trusted.
export function verifyRelease(releaseSha, checkout = root) {
  try {
    if (!/^[a-f0-9]{40}$/.test(releaseSha)) lifecycleFailure();
    const git = args => execFileSync('git', args, { cwd: checkout, encoding: 'utf8',
      timeout: 15000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }).trim();
    if (realpathSync(git(['rev-parse', '--show-toplevel'])) !== realpathSync(checkout) ||
      git(['rev-parse', 'HEAD']) !== releaseSha ||
      git(['cat-file', '-t', releaseSha]) !== 'commit' ||
      git(['diff', '--name-only', 'HEAD']) !== '') lifecycleFailure('release_invalid');
    const paths = git(['ls-files', '-z']).split('\0').filter(Boolean).sort();
    // Untracked execution source must not be silently included in a release.
    const extras = git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
    if (extras.some(path => /^(?:apps\/apollo|modules\/Apollo|scripts\/(?:platform|observability)|apps\/backoffice\/(?:src|public))\//.test(path))) {
      lifecycleFailure('release_invalid');
    }
    const hash = createHash('sha256');
    for (const path of paths) {
      const file = join(checkout, path);
      if (isAbsolute(relative(checkout, file)) || relative(checkout, file).startsWith('..')) lifecycleFailure();
      const info = lstatSync(file);
      if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) lifecycleFailure('release_invalid');
      hash.update(path).update('\0').update(readFileSync(file)).update('\0');
    }
    return Object.freeze({ releaseSha, fingerprint: hash.digest('hex'), files: paths.length });
  } catch { lifecycleFailure('release_invalid'); }
}
