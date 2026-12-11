import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readlinkSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { assertCheckout, assertCoreComposition, root } from '../../core/runtime.mjs';
import { admissionState } from '../admission.mjs';
import { withCustodySession } from '../backup/custody-session.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { EXECUTABLE_CACHES } from '../installation-principals.mjs';
import { verifyRelease } from '../lifecycle/release.mjs';
import { assertRootPath, readHostProfile } from '../systemd-client.mjs';
import { isProfileError, profileFailure, roleEnvironment } from '../systemd-profile.mjs';
import { verifyCachePublicationPin } from './publish-caches.mjs';

const TARGET = 'bootstrap-cache';
const CACHE_NAMES = Object.freeze(Object.values(EXECUTABLE_CACHES));
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const BYTE_LIMIT = 8n * 1024n * 1024n;
const ENV_LIMIT = 65536n;
const MANIFEST_LIMIT = 8192n;
const PHP_BINARY = '/usr/bin/php';
const STORAGE_SUBDIRS = Object.freeze([
  'app/private',
  'app/public',
  'framework/cache/data',
  'framework/sessions',
  'framework/views',
  'logs',
]);

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function requireBuild(condition, code = 'adoption_cache_uncertain') {
  if (!condition) throw profileFailure(code);
}

// Verify the PHP binary and every link/ancestor remain root-owned and non-writable
// by group or others, matching verifyHostPaths semantics for distribution symlinks.
function verifyExecutablePath(targetPath) {
  try {
    const rootInfo = lstatSync('/');
    requireBuild(rootInfo.isDirectory() && rootInfo.uid === 0 && !(rootInfo.mode & 0o022), 'unit_authority');
    const pending = targetPath.slice(1).split('/');
    let parent = '/';
    let links = 0;
    while (pending.length) {
      const name = pending.shift();
      if (name === '' || name === '.') continue;
      if (name === '..') { parent = posix.dirname(parent); continue; }
      const current = posix.join(parent, name);
      const info = lstatSync(current);
      requireBuild(info.uid === 0, 'unit_authority');
      if (info.isSymbolicLink()) {
        requireBuild(++links <= 40, 'unit_authority');
        const target = readlinkSync(current);
        if (target.startsWith('/')) parent = '/';
        pending.unshift(...target.split('/'));
      } else {
        requireBuild(!(info.mode & 0o022), 'unit_authority');
        if (pending.length) requireBuild(info.isDirectory(), 'unit_authority');
        parent = current;
      }
    }
    const resolved = lstatSync(parent);
    requireBuild(resolved.isFile() && (resolved.mode & 0o111) !== 0, 'unit_authority');
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('unit_authority');
  }
}

async function readExactFile(session, parentId, name, inode, uid, gid, mode, limit) {
  const check = info => requireBuild(
    info.type === 'f' && info.uid === uid && info.gid === gid && info.mode === mode &&
      info.bytes > 0n && info.bytes <= limit,
  );
  check(await session.stat(parentId, name, inode));
  const chunks = [];
  await session.read(parentId, name, inode, check, chunk => chunks.push(Buffer.from(chunk)));
  return Buffer.concat(chunks);
}

async function readEnvironmentFingerprint(session, runtime, d) {
  const { control, runtime: rt } = d.principals;
  const envIno = (await session.list(runtime.id)).get('environment');
  requireBuild(envIno !== undefined);
  const envDir = await session.dir(runtime.id, 'environment', envIno);
  requireBuild(envDir.uid === control.uid && envDir.gid === rt.gid && envDir.mode === 0o750);
  const fileIno = (await session.list(envDir.id)).get('.env.apollo');
  requireBuild(fileIno !== undefined);
  const bytes = await readExactFile(session, envDir.id, '.env.apollo', fileIno, control.uid, rt.gid, 0o640, ENV_LIMIT);
  return sha256(bytes);
}

async function verifyCacheSet(session, directory, control, expectedGid, expectedDirMode, expectedFileMode, expectedHashes, { flush = false } = {}) {
  requireBuild(directory.uid === control.uid && directory.gid === expectedGid && directory.mode === expectedDirMode);
  const entries = await session.list(directory.id);
  requireBuild(entries.size === CACHE_NAMES.length && CACHE_NAMES.every(name => entries.has(name)));
  const hashes = {};
  for (const name of CACHE_NAMES) {
    const inode = entries.get(name);
    const bytes = await readExactFile(session, directory.id, name, inode, control.uid, expectedGid, expectedFileMode, BYTE_LIMIT);
    const hash = sha256(bytes);
    if (expectedHashes) requireBuild(hash === expectedHashes[name]);
    hashes[name] = hash;
    if (flush) await session.flush(directory.id, name, inode);
  }
  return hashes;
}

async function removeOwnedPrivateTree(session, parentId, name, inode, control, depth = 0) {
  requireBuild(depth < 32);
  const info = await session.stat(parentId, name, inode);
  const isDir = info.type === 'd';
  // Laravel's Filesystem::replace() creates manifests with (0777 - umask), which
  // leaves regular files at 0700 under umask 0077 if PHP is killed before chmod.
  requireBuild((isDir || info.type === 'f') && info.uid === control.uid && info.gid === control.gid &&
    (isDir ? info.mode === 0o700 : (info.mode === 0o600 || info.mode === 0o700)));
  if (isDir) {
    const dir = await session.dir(parentId, name, inode);
    for (const [childName, childIno] of await session.list(dir.id)) {
      await removeOwnedPrivateTree(session, dir.id, childName, childIno, control, depth + 1);
    }
  }
  await session.remove(parentId, name, inode);
}

async function prepareBuildWorkspace(session, custody, control) {
  const entries = await session.list(custody.id);
  for (const dirName of ['build', 'tmp']) {
    const ino = entries.get(dirName);
    if (ino !== undefined) await removeOwnedPrivateTree(session, custody.id, dirName, ino, control);
  }
  await session.mkdir(custody.id, 'tmp', control.gid, 0o700);
  const build = await session.mkdir(custody.id, 'build', control.gid, 0o700);
  await session.mkdir(build.id, TARGET, control.gid, 0o700);
  const storage = await session.mkdir(build.id, 'storage', control.gid, 0o700);
  for (const relative of STORAGE_SUBDIRS) {
    let parent = storage;
    for (const component of relative.split('/')) {
      const existing = (await session.list(parent.id)).get(component);
      parent = existing === undefined
        ? await session.mkdir(parent.id, component, control.gid, 0o700)
        : await session.dir(parent.id, component, existing);
    }
  }
  await session.sync(custody.id);
}

function validManifestShape(parsed, d, operationId) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
    parsed.schema_version !== 1 || parsed.installation_id !== d.installation_id ||
    parsed.operation_id !== operationId || !parsed.hashes || typeof parsed.hashes !== 'object' ||
    Array.isArray(parsed.hashes)) {
    return false;
  }
  const hashKeys = Object.keys(parsed.hashes).sort();
  const expectedKeys = [...CACHE_NAMES].sort();
  return hashKeys.length === expectedKeys.length &&
    hashKeys.every((key, index) => key === expectedKeys[index] && /^[a-f0-9]{64}$/.test(parsed.hashes[key]));
}

// Protected Laravel cache generation for offline adoption (ADR-0027 G4).
// Generates config, packages, services, routes and events into private custody
// build storage under `ctl`, binds release/Core/environment provenance, and
// verifies existing outputs on resumption without regenerating or republishing.
export async function buildAdoptionCaches({ layout, binary, controlFile, operationId, contextDigest }, lock) {
  try {
    const d = layout.descriptor;
    const fd = custodyLockDescriptor(lock, d);
    requireBuild(admissionState(d) === 'offline' && typeof operationId === 'string' && UUID_V4.test(operationId) &&
      typeof contextDigest === 'string' && /^[a-f0-9]{64}$/.test(contextDigest) &&
      dirname(controlFile) === d.custody_root);
    for (const path of [d.custody_root, d.runtime_root]) assertPhysicalPath(path, 'directory');
    assertRootPath(dirname(d.custody_root));
    assertRootPath(dirname(d.runtime_root));
    assertPhysicalPath(binary, 'file');
    assertRootPath(binary, undefined, { file: true });

    const host = readHostProfile(d);
    const release = verifyRelease(d.release_sha);
    assertCheckout();
    assertCoreComposition();
    verifyExecutablePath(PHP_BINARY);

    const { control, runtime: rt } = d.principals;
    const manifestName = `adoption-cache-build-${operationId}.json`;
    const manifestStage = `adoption-cache-build-stage-${operationId}`;

    const phase1 = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
      const [custody, runtime] = session.roots;
      requireBuild(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700);
      requireBuild(runtime.uid === control.uid && runtime.gid === rt.gid && runtime.mode === 0o750);

      const envFingerprint = await readEnvironmentFingerprint(session, runtime, d);
      const custodyEntries = await session.list(custody.id);
      const runtimeEntries = await session.list(runtime.id);
      const manifestIno = custodyEntries.get(manifestName);
      const stagedIno = custodyEntries.get(manifestStage);
      const publishedIno = runtimeEntries.get(TARGET);

      if (manifestIno !== undefined) {
        const raw = await readExactFile(session, custody.id, manifestName, manifestIno, control.uid, control.gid, 0o600, MANIFEST_LIMIT);
        let parsed;
        try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
        requireBuild(validManifestShape(parsed, d, operationId));
        requireBuild(
          parsed.release_sha === d.release_sha &&
          parsed.source_fingerprint === release.fingerprint &&
          parsed.core_revision === d.core_revision &&
          parsed.environment_fingerprint === envFingerprint &&
          parsed.context_digest === contextDigest,
        );

        if (publishedIno !== undefined) {
          const publishedDir = await session.dir(runtime.id, TARGET, publishedIno);
          requireBuild(await verifyCachePublicationPin(session, custody, d, custodyEntries, operationId, publishedDir, { flush: true }));
          await verifyCacheSet(session, publishedDir, control, rt.gid, 0o750, 0o640, parsed.hashes, { flush: true });
          await session.sync(publishedDir.id);
          await session.sync(runtime.id);
        } else {
          const buildIno = custodyEntries.get('build');
          requireBuild(buildIno !== undefined);
          const buildDir = await session.dir(custody.id, 'build', buildIno);
          requireBuild(buildDir.uid === control.uid && buildDir.gid === control.gid && buildDir.mode === 0o700);
          const sourceIno = (await session.list(buildDir.id)).get(TARGET);
          requireBuild(sourceIno !== undefined);
          const sourceDir = await session.dir(buildDir.id, TARGET, sourceIno);
          await verifyCacheSet(session, sourceDir, control, control.gid, 0o700, 0o600, parsed.hashes, { flush: true });
        }

        await session.flush(custody.id, manifestName, manifestIno);
        if (stagedIno !== undefined) {
          const info = await session.stat(custody.id, manifestStage, stagedIno);
          requireBuild(info.type === 'f' && info.uid === control.uid && info.gid === control.gid &&
            info.mode === 0o600 && info.bytes <= MANIFEST_LIMIT);
          await session.remove(custody.id, manifestStage, stagedIno);
        }
        await session.sync(custody.id);
        return {
          status: publishedIno !== undefined ? 'caches-verified-published' : 'caches-verified-build',
          hashes: parsed.hashes,
        };
      }

      requireBuild(publishedIno === undefined);
      if (stagedIno !== undefined) {
        const info = await session.stat(custody.id, manifestStage, stagedIno);
        requireBuild(info.type === 'f' && info.uid === control.uid && info.gid === control.gid &&
          info.mode === 0o600 && info.bytes <= MANIFEST_LIMIT);
        await session.remove(custody.id, manifestStage, stagedIno);
      }
      await prepareBuildWorkspace(session, custody, control);
      return { status: 'needs-build', envFingerprint };
    });

    if (phase1.status !== 'needs-build') {
      return Object.freeze({
        status: phase1.status,
        operation_id: operationId,
        hashes: Object.freeze({ ...phase1.hashes }),
      });
    }

    const buildEnv = Object.fromEntries(roleEnvironment('cache-build', d, host));
    const built = spawnSync(PHP_BINARY, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'apps/apollo/cache-build.php'), 'build'], {
      cwd: root,
      env: buildEnv,
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 256 * 1024,
      stdio: ['ignore', 'pipe', 'pipe', fd],
    });
    requireBuild(!built.error && !built.signal && built.status === 0 && built.stdout === '' && built.stderr === '');
    requireBuild(verifyRelease(d.release_sha).fingerprint === release.fingerprint);
    assertCheckout();
    assertCoreComposition();

    const hashes = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
      const [custody, runtime] = session.roots;
      requireBuild(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700);
      requireBuild(runtime.uid === control.uid && runtime.gid === rt.gid && runtime.mode === 0o750);
      requireBuild(await readEnvironmentFingerprint(session, runtime, d) === phase1.envFingerprint);

      const custodyEntries = await session.list(custody.id);
      const buildIno = custodyEntries.get('build');
      requireBuild(buildIno !== undefined);
      const buildDir = await session.dir(custody.id, 'build', buildIno);
      requireBuild(buildDir.uid === control.uid && buildDir.gid === control.gid && buildDir.mode === 0o700);
      const buildEntries = await session.list(buildDir.id);
      const sourceIno = buildEntries.get(TARGET);
      requireBuild(sourceIno !== undefined);
      const sourceDir = await session.dir(buildDir.id, TARGET, sourceIno);
      const computedHashes = await verifyCacheSet(session, sourceDir, control, control.gid, 0o700, 0o600, undefined, { flush: true });
      await session.sync(sourceDir.id);

      const buildStorageIno = buildEntries.get('storage');
      if (buildStorageIno !== undefined) {
        await removeOwnedPrivateTree(session, buildDir.id, 'storage', buildStorageIno, control);
      }
      const tmpIno = custodyEntries.get('tmp');
      if (tmpIno !== undefined) {
        await removeOwnedPrivateTree(session, custody.id, 'tmp', tmpIno, control);
      }
      await session.sync(buildDir.id);

      const manifest = {
        schema_version: 1,
        installation_id: d.installation_id,
        operation_id: operationId,
        release_sha: d.release_sha,
        source_fingerprint: release.fingerprint,
        core_revision: d.core_revision,
        environment_fingerprint: phase1.envFingerprint,
        context_digest: contextDigest,
        hashes: computedHashes,
      };
      const payload = Buffer.from(JSON.stringify(manifest), 'utf8');
      requireBuild(BigInt(payload.length) <= MANIFEST_LIMIT);
      const staged = await session.write(custody.id, manifestStage, control.gid, 0o600, payload.length, [payload]);
      await session.flush(custody.id, manifestStage, staged.ino);
      await session.rename(custody.id, manifestStage, staged.ino, custody.id, manifestName);
      return computedHashes;
    });

    return Object.freeze({
      status: 'caches-built-offline',
      operation_id: operationId,
      hashes: Object.freeze({ ...hashes }),
    });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_cache_uncertain');
  }
}
