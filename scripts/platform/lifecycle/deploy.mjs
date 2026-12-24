import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root } from '../../core/runtime.mjs';
import { prepareDeployment, runDeploymentCommand } from '../runtime-launcher.mjs';
import { launchDeploymentHttp } from './http.mjs';
import { launchDeploymentWorker } from './worker.mjs';
import { startRuntimeChildren } from './runtime-children.mjs';
import { runDeploymentMigrations } from './migrations.mjs';
import { lifecycleFailure, verifyRelease } from './release.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function regular(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) lifecycleFailure();
}
function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.isSymbolicLink()) lifecycleFailure();
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return files(path);
    regular(path); return [path];
  });
}
function privateDirectory(path) {
  if (existsSync(path)) {
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) lifecycleFailure();
  } else mkdirSync(path, { mode: 0o700 });
}
function atomic(file, bytes) {
  if (existsSync(file)) regular(file);
  const temporary = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
  renameSync(temporary, file);
}

export function checkAndBuildDeployment(absoluteDescriptor, systemEnvironment = process.env) {
  try {
    const { layout, environment } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    const release = verifyRelease(layout.descriptor.release_sha);
    assertCheckout(); assertCoreComposition();
    for (const file of files(join(root, 'modules/Apollo')).filter(file => file.endsWith('.php'))
      .concat(files(join(root, 'apps/apollo')).filter(file => file.endsWith('.php')))) {
      const lint = spawnSync(php, ['-l', file], { env: environment, encoding: 'utf8', timeout: 10000, windowsHide: true });
      if (lint.error || lint.signal || lint.status !== 0 || lint.stderr !== '') lifecycleFailure('checks_failed');
    }
    // Commands are fixed source, never supplied by a descriptor or operator.
    const build = process.platform === 'win32'
      ? spawnSync(environment.COMSPEC ?? 'cmd.exe', ['/d', '/s', '/c', 'npm run build'], {
        cwd: join(root, 'apps/backoffice'), env: environment, encoding: 'utf8', timeout: 180000, maxBuffer: 262144, windowsHide: true,
      })
      : spawnSync('npm', ['run', 'build'], { cwd: join(root, 'apps/backoffice'), env: environment,
        encoding: 'utf8', timeout: 180000, maxBuffer: 262144 });
    if (build.error || build.signal || build.status !== 0) lifecycleFailure('build_failed');
    // Catch a source mutation while the build was in progress.
    if (verifyRelease(layout.descriptor.release_sha).fingerprint !== release.fingerprint) lifecycleFailure('release_invalid');
    const releases = join(layout.storageRoot, 'app/private/releases');
    privateDirectory(releases);
    const artifact = join(releases, `${release.releaseSha}-${randomUUID()}`);
    mkdirSync(artifact, { mode: 0o700 });
    const assets = join(artifact, 'assets'); mkdirSync(assets, { mode: 0o700 });
    const built = join(root, 'apps/backoffice/dist');
    const manifest = [];
    for (const source of files(built)) {
      const name = source.slice(built.length + 1);
      const target = join(assets, name);
      mkdirSync(join(target, '..'), { recursive: true, mode: 0o700 });
      copyFileSync(source, target);
      manifest.push({ path: name.replaceAll('\\', '/'), sha256: hash(readFileSync(target)) });
    }
    if (!manifest.some(file => file.path === 'index.html')) lifecycleFailure('build_failed');
    const receipt = { schema_version: 1, release_sha: release.releaseSha, source_fingerprint: release.fingerprint,
      operator_id: layout.descriptor.operator_id, installation_id: layout.descriptor.installation_id,
      environment: layout.descriptor.environment, files: manifest };
    writeFileSync(join(artifact, 'manifest.json'), JSON.stringify(receipt), { flag: 'wx', mode: 0o600 });
    return Object.freeze({ artifact, receipt: Object.freeze(receipt) });
  } catch { lifecycleFailure('build_failed'); }
}

export function createDeploymentCheckpoint(absoluteDescriptor, systemEnvironment = process.env) {
  try {
    const { layout } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    const release = verifyRelease(layout.descriptor.release_sha);
    const file = join(layout.cacheRoot, 'config.php');
    if (existsSync(file)) regular(file);
    const checkpoint = { schema_version: 1, descriptor: layout.descriptor, source_fingerprint: release.fingerprint,
      environment_fingerprint: hash(readFileSync(layout.environmentFile)),
      config: existsSync(file) ? readFileSync(file).toString('base64') : null };
    const directory = join(layout.storageRoot, 'app/private/checkpoints'); privateDirectory(directory);
    const target = join(directory, `${randomUUID()}.json`);
    writeFileSync(target, JSON.stringify(checkpoint), { flag: 'wx', mode: 0o600 });
    return target;
  } catch { lifecycleFailure('checkpoint_failed'); }
}

export function rollbackDeployment(absoluteDescriptor, checkpointFile, systemEnvironment = process.env) {
  try {
    const { layout } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    const directory = join(layout.storageRoot, 'app/private/checkpoints');
    if (dirname(checkpointFile) !== directory || realpathSync(checkpointFile) !== checkpointFile ||
      !/^[a-f0-9-]{36}\.json$/.test(basename(checkpointFile))) lifecycleFailure();
    regular(checkpointFile);
    if (lstatSync(checkpointFile).size > 4 * 1024 * 1024) lifecycleFailure();
    const checkpoint = JSON.parse(readFileSync(checkpointFile, 'utf8'));
    const previous = checkpoint.descriptor;
    if (checkpoint.schema_version !== 1 || typeof previous !== 'object' || previous === null ||
      ['operator_id', 'installation_id', 'runtime_root', 'database_name', 'key_reference', 'cookie_name', 'trusted_origin']
        .some(key => previous[key] !== layout.descriptor[key]) ||
      hash(readFileSync(layout.environmentFile)) !== checkpoint.environment_fingerprint ||
      verifyRelease(previous.release_sha).fingerprint !== checkpoint.source_fingerprint ||
      (checkpoint.config !== null && typeof checkpoint.config !== 'string')) lifecycleFailure();
    // The trusted coordinator must first restore the exact clean code release.
    // Never reset Git, delete business data, downgrade schema or rotate keys here.
    atomic(layout.descriptorFile, JSON.stringify(previous));
    runDeploymentCommand(absoluteDescriptor, 'config:clear', systemEnvironment);
    if (checkpoint.config !== null) atomic(join(layout.cacheRoot, 'config.php'), Buffer.from(checkpoint.config, 'base64'));
    runDeploymentCommand(absoluteDescriptor, 'apollo:about', systemEnvironment);
  } catch { lifecycleFailure('rollback_failed'); }
}

export async function deployLocal(absoluteDescriptor, absoluteControlFile, systemEnvironment = process.env, { signal } = {}) {
  let runtime;
  try {
    signal?.throwIfAborted();
    const build = checkAndBuildDeployment(absoluteDescriptor, systemEnvironment);
    runDeploymentMigrations(absoluteDescriptor, absoluteControlFile, systemEnvironment);
    runDeploymentCommand(absoluteDescriptor, 'apollo:reservations:sync-operations', systemEnvironment);
    runDeploymentCommand(absoluteDescriptor, 'config:cache', systemEnvironment);
    signal?.throwIfAborted();
    runtime = await startRuntimeChildren(
      signal => launchDeploymentHttp(absoluteDescriptor, { systemEnvironment, signal }),
      signal => launchDeploymentWorker(absoluteDescriptor, { systemEnvironment, signal }), signal);
    signal?.throwIfAborted();
    const checkpoint = createDeploymentCheckpoint(absoluteDescriptor, systemEnvironment);
    return Object.freeze({ ...build, checkpoint, ...runtime });
  } catch (error) {
    await runtime?.stop();
    if (error?.code === 'deployment_stop_failed') throw error;
    if (signal?.aborted) lifecycleFailure('deployment_cancelled');
    lifecycleFailure('deployment_failed');
  }
}
