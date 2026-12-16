import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { php as configuredPhp, root as checkoutRoot } from '../../core/runtime.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { profileFailure } from '../systemd-profile.mjs';

const LINUX_PHP_BINARY = '/usr/bin/php';
const SAFE_RELATIVE_DIR = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

export function readRequiredRuntimeDirectories(checkout = checkoutRoot, { code = 'adoption_storage_uncertain' } = {}) {
  const bootstrapPath = join(checkout, 'modules/Apollo/Platform/src/Runtime/RuntimeBootstrap.php');
  assertPhysicalPath(bootstrapPath, 'file');
  const phpBinary = process.platform === 'linux' ? LINUX_PHP_BINARY : configuredPhp;
  const result = spawnSync(
    phpBinary,
    [
      '-d', 'display_errors=0',
      '-d', 'log_errors=0',
      '-r', 'require $argv[1]; echo json_encode(Apollo\\Platform\\Runtime\\RuntimeBootstrap::REQUIRED_RUNTIME_DIRECTORIES, JSON_THROW_ON_ERROR);',
      '--',
      bootstrapPath,
    ],
    {
      encoding: 'utf8',
      env: process.platform === 'linux' ? { PATH: '/usr/bin:/bin', LC_ALL: 'C' } : process.env,
      timeout: 15_000,
      maxBuffer: 64 * 1024,
    },
  );
  if (result.error?.code === 'ENOENT' || result.error?.code === 'EACCES') {
    throw profileFailure('adoption_php_unavailable');
  }
  if (result.error || result.signal || result.status !== 0 || result.stderr !== '') {
    throw profileFailure(code);
  }
  let parsed;
  try { parsed = JSON.parse(result.stdout); } catch { parsed = undefined; }
  if (!Array.isArray(parsed) || parsed.length === 0 ||
    !parsed.every(entry => typeof entry === 'string' && SAFE_RELATIVE_DIR.test(entry) &&
      !entry.split('/').some(part => part === '.' || part === '..'))) {
    throw profileFailure(code);
  }
  const unique = [...new Set(parsed)];
  if (!unique.includes('environment') || !unique.includes('cache') || !unique.includes('storage')) {
    throw profileFailure(code);
  }
  return Object.freeze(unique);
}

export function requiredStorageSubdirectories(checkout = checkoutRoot, options) {
  return Object.freeze(
    readRequiredRuntimeDirectories(checkout, options)
      .filter(entry => entry.startsWith('storage/'))
      .map(entry => entry.slice('storage/'.length)),
  );
}
