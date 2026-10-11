import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root } from '../../core/runtime.mjs';
import { prepareDeployment, runDeploymentCommand } from '../runtime-launcher.mjs';
import { lifecycleFailure, verifyRelease } from './release.mjs';

function within(parent, child) {
  const difference = relative(parent, child);
  return difference === '' || (!isAbsolute(difference) && difference !== '..' && !difference.startsWith(`..${sep}`));
}

export function runDeploymentMigrations(absoluteDescriptor, absoluteControlFile, systemEnvironment = process.env) {
  try {
    const { layout, environment } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    verifyRelease(layout.descriptor.release_sha); assertCheckout(); assertCoreComposition();
    // Validate the private key, effective runtime principal and real binding
    // before allowing the separate provisioning process to change any schema.
    runDeploymentCommand(absoluteDescriptor, 'apollo:about', systemEnvironment);
    if (!isAbsolute(absoluteControlFile) || realpathSync(absoluteControlFile) !== absoluteControlFile ||
      within(root, absoluteControlFile) || within(layout.descriptor.runtime_root, absoluteControlFile)) lifecycleFailure();
    const info = lstatSync(absoluteControlFile);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 16384 ||
      (process.platform !== 'win32' && (info.mode & 0o077) !== 0)) lifecycleFailure();
    const child = spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'modules/Apollo/Platform/src/Runtime/migrate.php'), absoluteControlFile], {
      cwd: root, env: environment, encoding: 'utf8', timeout: 120000, maxBuffer: 65536, windowsHide: true,
    });
    if (child.error || child.signal || child.status !== 0 || child.stderr !== '' ||
      child.stdout !== 'Apollo deployment migrations completed.\n') lifecycleFailure('migrations_failed');
  } catch { lifecycleFailure('migrations_failed'); }
}
