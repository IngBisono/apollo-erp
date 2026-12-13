import { createHash } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertCheckout, assertCoreComposition, root as checkoutRoot } from '../../core/runtime.mjs';
import { adoptionAdmission } from '../admission.mjs';
import { withCustodySession } from '../backup/custody-session.mjs';
import { pathsOverlap } from '../backup/files.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath, loadAdoptionDescriptor, loadDeploymentDescriptor } from '../deployment-descriptor.mjs';
import { assertNoLegacyCheckpoints, auditPaths, EXECUTABLE_CACHES, parseStagingRecord, verifyInstallationIdentity } from '../installation-principals.mjs';
import { verifyRelease } from '../lifecycle/release.mjs';
import { twoAccountProfileEnabled } from '../runtime-launcher.mjs';
import { assertRootPath, readHostProfile, verifyInstallationUnits, verifyResultChannel } from '../systemd-client.mjs';
import { ADMISSION_PARENT, isProfileError, profileFailure, UNIT_KEYS, visibleToUnits } from '../systemd-profile.mjs';
import { buildAdoptionCaches, verifyExecutablePath } from './build-caches.mjs';
import { regenerateCustodyCheckpoint } from './checkpoint.mjs';
import { acknowledgeImport, importLegacyStorage } from './import-storage.mjs';
import { PERMISSIONS_LIMIT, parsePermissionsRecord, transitionInPlacePermissions, verifyInPlaceRuntimeDirectories } from './in-place.mjs';
import { runManagedAdoption } from './managed-window.mjs';
import { assertNoSubmounts, assertQuarantineSeparated, hostIdentity, hostMountId, hostMounts } from './mount-separation.mjs';
import { publishAdoptionCaches } from './publish-caches.mjs';
import { historicalEntries, retireLegacyCheckpoints } from './retire-checkpoints.mjs';
import { readRequiredRuntimeDirectories } from './runtime-directories.mjs';

export const CUSTODY_BINARY = '/usr/lib/apollo/apollo-custody-linux';
export const SUPPORTED_PHP_BINARY = '/usr/bin/php';
const HTTP_ORIGIN_PATTERN = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/;

export const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const RECORD_LIMIT = 4096n;
export const CACHE_MANIFEST_LIMIT = 8192n;
const CACHE_BYTE_LIMIT = 8n * 1024n * 1024n;
export const CHECKPOINT_LIMIT = 32768n;
const CACHE_NAMES = Object.freeze(Object.values(EXECUTABLE_CACHES));

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function requireAdoption(condition, code = 'adoption_outcome_uncertain') {
  if (!condition) throw profileFailure(code);
}

export function requireCustodyRoots(custody, runtime, d) {
  const { control, runtime: rt } = d.principals;
  requireAdoption(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700);
  requireAdoption(runtime.uid === control.uid && runtime.gid === rt.gid && runtime.mode === 0o750);
}

export async function readPrivateFile(session, parentId, name, inode, limit, { code = 'adoption_outcome_uncertain', minBytes = 1n } = {}) {
  const { uid, gid } = session.roots[0];
  const check = info => requireAdoption(
    info.type === 'f' && info.uid === uid && info.gid === gid && info.mode === 0o600 &&
      info.bytes >= minBytes && info.bytes <= limit,
    code,
  );
  check(await session.stat(parentId, name, inode));
  const chunks = [];
  await session.read(parentId, name, inode, check, chunk => chunks.push(Buffer.from(chunk)));
  return Buffer.concat(chunks);
}

export async function writeAtomicRecord(session, custody, target, temporary, expected) {
  const entries = await session.list(custody.id);
  const existing = entries.get(target);
  const staged = entries.get(temporary);
  const serialized = JSON.stringify(expected);
  if (existing !== undefined) {
    const raw = await readPrivateFile(session, custody.id, target, existing, RECORD_LIMIT);
    let parsed;
    try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
    requireAdoption(isDeepStrictEqual(parsed, expected));
    await session.flush(custody.id, target, existing);
    if (staged !== undefined) {
      await readPrivateFile(session, custody.id, temporary, staged, RECORD_LIMIT, { minBytes: 0n });
      await session.remove(custody.id, temporary, staged);
    }
    await session.sync(custody.id);
    return;
  }
  if (staged !== undefined) {
    const raw = await readPrivateFile(session, custody.id, temporary, staged, RECORD_LIMIT, { minBytes: 0n });
    const text = raw.toString('utf8');
    if (text === serialized) {
      await session.flush(custody.id, temporary, staged);
      await session.rename(custody.id, temporary, staged, custody.id, target);
      return;
    }
    requireAdoption(serialized.startsWith(text));
    await session.remove(custody.id, temporary, staged);
  }
  const bytes = Buffer.from(serialized, 'utf8');
  requireAdoption(BigInt(bytes.length) <= RECORD_LIMIT);
  const file = await session.write(custody.id, temporary, custody.gid, 0o600, bytes.length, [bytes]);
  await session.flush(custody.id, temporary, file.ino);
  await session.rename(custody.id, temporary, file.ino, custody.id, target);
}

async function inspectStorage(session, runtime, d) {
  const { control, runtime: rt } = d.principals;
  const storageIno = (await session.list(runtime.id)).get('storage');
  requireAdoption(storageIno !== undefined, 'adoption_storage_uncertain');
  const info = await session.stat(runtime.id, 'storage', storageIno);
  requireAdoption(info.type === 'd' && info.uid === control.uid && info.gid === rt.gid && info.mode === 0o2770,
    'adoption_storage_uncertain');
  return info;
}

function verifyLiveRelease(d, errorCode = 'adoption_cache_uncertain') {
  let release;
  try {
    release = verifyRelease(d.release_sha);
    assertCheckout();
    assertCoreComposition();
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure(errorCode);
  }
  return release.fingerprint;
}

async function verifyPublishedCaches(
  session,
  custody,
  runtime,
  d,
  entries,
  operationId,
  expectedManifestSha,
  contextDigest,
  sourceFingerprint,
) {
  const { control, runtime: rt } = d.principals;
  const manifestName = `adoption-cache-build-${operationId}.json`;
  const manifestIno = entries.get(manifestName);
  if (manifestIno === undefined) return 'adoption_cache_uncertain';
  const manifestBytes = await readPrivateFile(session, custody.id, manifestName, manifestIno, CACHE_MANIFEST_LIMIT,
    { code: 'adoption_cache_uncertain' });
  if (sha256(manifestBytes) !== expectedManifestSha) return 'adoption_cache_uncertain';
  let parsed;
  try { parsed = JSON.parse(manifestBytes.toString('utf8')); } catch { parsed = undefined; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
    parsed.schema_version !== 1 || parsed.installation_id !== d.installation_id ||
    parsed.operation_id !== operationId || parsed.release_sha !== d.release_sha ||
    parsed.source_fingerprint !== sourceFingerprint || parsed.core_revision !== d.core_revision ||
    parsed.context_digest !== contextDigest || !parsed.hashes || typeof parsed.hashes !== 'object' ||
    Array.isArray(parsed.hashes)) {
    return 'adoption_cache_uncertain';
  }
  const hashKeys = Object.keys(parsed.hashes).sort();
  const expectedKeys = [...CACHE_NAMES].sort();
  if (hashKeys.length !== expectedKeys.length ||
    !hashKeys.every((key, index) => key === expectedKeys[index] && /^[a-f0-9]{64}$/.test(parsed.hashes[key]))) {
    return 'adoption_cache_uncertain';
  }

  const cacheIno = (await session.list(runtime.id)).get('bootstrap-cache');
  if (cacheIno === undefined) return 'adoption_cache_uncertain';
  const cacheDir = await session.dir(runtime.id, 'bootstrap-cache', cacheIno);
  if (cacheDir.uid !== control.uid || cacheDir.gid !== rt.gid || cacheDir.mode !== 0o750) {
    return 'adoption_cache_uncertain';
  }
  const cacheEntries = await session.list(cacheDir.id);
  if (cacheEntries.size !== CACHE_NAMES.length || !CACHE_NAMES.every(name => cacheEntries.has(name))) {
    return 'adoption_cache_uncertain';
  }
  for (const name of CACHE_NAMES) {
    const fileIno = cacheEntries.get(name);
    const check = info => requireAdoption(
      info.type === 'f' && info.uid === control.uid && info.gid === rt.gid && info.mode === 0o640 &&
        info.bytes > 0n && info.bytes <= CACHE_BYTE_LIMIT,
      'adoption_cache_uncertain',
    );
    try { check(await session.stat(cacheDir.id, name, fileIno)); }
    catch { return 'adoption_cache_uncertain'; }
    const chunks = [];
    try { await session.read(cacheDir.id, name, fileIno, check, chunk => chunks.push(Buffer.from(chunk))); }
    catch { return 'adoption_cache_uncertain'; }
    if (sha256(Buffer.concat(chunks)) !== parsed.hashes[name]) return 'adoption_cache_uncertain';
    await session.flush(cacheDir.id, name, fileIno);
  }
  await session.flush(custody.id, manifestName, manifestIno);
  await session.sync(cacheDir.id);
  return undefined;
}

async function verifyCertificationRecord(
  session,
  custody,
  runtime,
  d,
  entries,
  operationId,
  mode,
  contextDigest,
  certIno,
  sourceFingerprint,
) {
  const certTarget = `adoption-certified-${operationId}.json`;
  const rawCert = await readPrivateFile(session, custody.id, certTarget, certIno, RECORD_LIMIT);
  let cert;
  try { cert = JSON.parse(rawCert.toString('utf8')); } catch { cert = undefined; }
  requireAdoption(
    cert && typeof cert === 'object' && cert.schema_version === 1 &&
      cert.installation_id === d.installation_id && cert.operation_id === operationId &&
      cert.status === 'certified-offline' && typeof cert.context_digest === 'string' &&
      (cert.mode === undefined || cert.mode === 'new-tree' || cert.mode === 'in-place') &&
      typeof cert.storage_device === 'string' && typeof cert.storage_inode === 'string' &&
      typeof cert.checkpoint_sha256 === 'string' && /^[a-f0-9]{64}$/.test(cert.checkpoint_sha256) &&
      typeof cert.cache_manifest_sha256 === 'string' && /^[a-f0-9]{64}$/.test(cert.cache_manifest_sha256),
  );
  if (cert.context_digest !== contextDigest) return { errorCode: 'adoption_context_changed' };
  const certMode = cert.mode ?? 'new-tree';
  if (certMode !== mode) return { errorCode: 'adoption_outcome_uncertain' };
  const storageInfo = await inspectStorage(session, runtime, d);
  if (String(storageInfo.dev) !== cert.storage_device || String(storageInfo.ino) !== cert.storage_inode) {
    return { errorCode: 'adoption_storage_uncertain' };
  }

  if (mode === 'in-place') {
    if (typeof cert.permissions_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(cert.permissions_sha256)) {
      return { errorCode: 'adoption_storage_uncertain' };
    }
    const permName = `adoption-permissions-${operationId}.json`;
    const permIno = entries.get(permName);
    if (permIno === undefined) return { errorCode: 'adoption_storage_uncertain' };
    const permBytes = await readPrivateFile(session, custody.id, permName, permIno, PERMISSIONS_LIMIT,
      { code: 'adoption_storage_uncertain' });
    if (sha256(permBytes) !== cert.permissions_sha256) return { errorCode: 'adoption_storage_uncertain' };
    const parsedPerm = parsePermissionsRecord(permBytes, { descriptor: d, operationId, contextDigest });
    if (parsedPerm === undefined || parsedPerm.storage.device !== cert.storage_device ||
      parsedPerm.storage.inode !== cert.storage_inode) {
      return { errorCode: 'adoption_storage_uncertain' };
    }
    try { assertNoLegacyCheckpoints(join(d.runtime_root, 'storage')); }
    catch { return { errorCode: 'adoption_checkpoints_uncertain' }; }
  }

  const checkpointName = `adoption-checkpoint-${operationId}.json`;
  const checkpointIno = entries.get(checkpointName);
  if (checkpointIno === undefined) return { errorCode: 'adoption_checkpoint_uncertain' };
  const checkpointBytes = await readPrivateFile(session, custody.id, checkpointName, checkpointIno, CHECKPOINT_LIMIT,
    { code: 'adoption_checkpoint_uncertain' });
  if (sha256(checkpointBytes) !== cert.checkpoint_sha256) return { errorCode: 'adoption_checkpoint_uncertain' };
  let parsedCheckpoint;
  try { parsedCheckpoint = JSON.parse(checkpointBytes.toString('utf8')); } catch { parsedCheckpoint = undefined; }
  if (!parsedCheckpoint || typeof parsedCheckpoint !== 'object' ||
    parsedCheckpoint.source_fingerprint !== sourceFingerprint) {
    return { errorCode: 'adoption_cache_uncertain' };
  }

  const cacheError = await verifyPublishedCaches(
    session, custody, runtime, d, entries, operationId, cert.cache_manifest_sha256, contextDigest, sourceFingerprint,
  );
  if (cacheError) return { errorCode: cacheError };
  return {};
}

async function verifyCertifiedAdoption({ descriptor: d, binary, operationId, mode, contextDigest }, lock) {
  const sourceFingerprint = verifyLiveRelease(d);
  const fd = custodyLockDescriptor(lock, d);
  const outcome = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
    const [custody, runtime] = session.roots;
    requireCustodyRoots(custody, runtime, d);
    const entries = await session.list(custody.id);
    const certIno = entries.get(`adoption-certified-${operationId}.json`);
    if (certIno === undefined) return { errorCode: 'adoption_outcome_uncertain' };
    return verifyCertificationRecord(
      session, custody, runtime, d, entries, operationId, mode, contextDigest, certIno, sourceFingerprint,
    );
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (outcome.errorCode) throw profileFailure(outcome.errorCode);
}

function attemptMatches(parsed, { mode, legacyRoot, quarantine, backupRoot, contextDigest }) {
  const attemptMode = parsed.mode ?? 'new-tree';
  if (attemptMode !== mode || parsed.context_digest !== contextDigest) return false;
  return mode === 'new-tree'
    ? parsed.legacy_root === legacyRoot
    : parsed.quarantine === quarantine && parsed.backup_root === backupRoot;
}

async function prepareAttemptAndCertification(
  { descriptor: d, binary, operationId, mode, legacyRoot, quarantine, backupRoot, contextDigest },
  lock,
) {
  const fd = custodyLockDescriptor(lock, d);
  const { control } = d.principals;
  const certLookup = await withCustodySession(binary, [d.custody_root], fd, async session => {
    const [custody] = session.roots;
    requireAdoption(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700);

    const attemptTarget = `adoption-attempt-${operationId}.json`;
    const attemptStage = `adoption-attempt-stage-${operationId}`;
    const expectedAttempt = {
      schema_version: 1,
      installation_id: d.installation_id,
      operation_id: operationId,
      mode,
      ...(mode === 'new-tree'
        ? { legacy_root: legacyRoot }
        : { quarantine, backup_root: backupRoot }),
      context_digest: contextDigest,
    };
    const entries = await session.list(custody.id);
    const attemptIno = entries.get(attemptTarget);
    if (attemptIno !== undefined) {
      const raw = await readPrivateFile(session, custody.id, attemptTarget, attemptIno, RECORD_LIMIT);
      let parsed;
      try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
      requireAdoption(
        parsed && typeof parsed === 'object' && parsed.schema_version === 1 &&
          parsed.installation_id === d.installation_id && parsed.operation_id === operationId,
      );
      if (!attemptMatches(parsed, { mode, legacyRoot, quarantine, backupRoot, contextDigest })) {
        return { errorCode: 'adoption_context_changed' };
      }
    }
    await writeAtomicRecord(session, custody, attemptTarget, attemptStage, expectedAttempt);

    const certTarget = `adoption-certified-${operationId}.json`;
    const certStage = `adoption-certified-stage-${operationId}`;
    const certIno = entries.get(certTarget);
    if (certIno === undefined) {
      const stagedCert = entries.get(certStage);
      if (stagedCert !== undefined) {
        await readPrivateFile(session, custody.id, certStage, stagedCert, RECORD_LIMIT, { minBytes: 0n });
      }
      return { certified: false };
    }
    return { checkCert: true, certIno };
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (certLookup.errorCode) throw profileFailure(certLookup.errorCode);
  if (!certLookup.checkCert) return certLookup;

  const sourceFingerprint = verifyLiveRelease(d);
  const certStage = `adoption-certified-stage-${operationId}`;
  const outcome = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
    const [custody, runtime] = session.roots;
    requireCustodyRoots(custody, runtime, d);
    const entries = await session.list(custody.id);
    const certIno = entries.get(`adoption-certified-${operationId}.json`);
    if (certIno === undefined) return { errorCode: 'adoption_outcome_uncertain' };
    const certifiedCheck = await verifyCertificationRecord(
      session, custody, runtime, d, entries, operationId, mode, contextDigest, certIno, sourceFingerprint,
    );
    if (certifiedCheck.errorCode) return certifiedCheck;

    await session.flush(custody.id, `adoption-certified-${operationId}.json`, certIno);
    const stagedCert = entries.get(certStage);
    if (stagedCert !== undefined) {
      await readPrivateFile(session, custody.id, certStage, stagedCert, RECORD_LIMIT, { minBytes: 0n });
      await session.remove(custody.id, certStage, stagedCert);
    }
    await session.sync(custody.id);
    return { certified: true };
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (outcome.errorCode) throw profileFailure(outcome.errorCode);
  return outcome;
}

async function retireInPlaceCheckpoints({ descriptor: d, binary, operationId, quarantine, backupRoot, legacyUids }, lock) {
  const fd = custodyLockDescriptor(lock, d);
  const { control } = d.principals;
  const target = `adoption-checkpoints-retired-${operationId}.json`;
  const temporary = `adoption-checkpoints-retired-stage-${operationId}`;
  const expectedRetired = {
    schema_version: 1,
    installation_id: d.installation_id,
    operation_id: operationId,
    quarantine,
    backup_root: backupRoot,
  };
  const alreadyRetired = await withCustodySession(binary, [d.custody_root], fd, async session => {
    const [custody] = session.roots;
    requireAdoption(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700,
      'adoption_checkpoints_uncertain');
    const entries = await session.list(custody.id);
    const retiredIno = entries.get(target);
    if (retiredIno === undefined) return false;
    const raw = await readPrivateFile(session, custody.id, target, retiredIno, RECORD_LIMIT,
      { code: 'adoption_checkpoints_uncertain' });
    let parsed;
    try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
    requireAdoption(isDeepStrictEqual(parsed, expectedRetired), 'adoption_checkpoints_uncertain');
    await session.flush(custody.id, target, retiredIno);
    const stagedIno = entries.get(temporary);
    if (stagedIno !== undefined) {
      await readPrivateFile(session, custody.id, temporary, stagedIno, RECORD_LIMIT,
        { code: 'adoption_checkpoints_uncertain', minBytes: 0n });
      await session.remove(custody.id, temporary, stagedIno);
    }
    await session.sync(custody.id);
    return true;
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_checkpoints_uncertain');
  });
  if (alreadyRetired) {
    try { assertNoLegacyCheckpoints(join(d.runtime_root, 'storage')); }
    catch { throw profileFailure('adoption_checkpoints_uncertain'); }
    return Object.freeze({ status: 'checkpoints-retired', count: 0 });
  }

  const count = await retireLegacyCheckpoints({
    descriptor: d,
    binary,
    quarantine,
    backupRoot,
    legacyUids,
  }, lock);
  await withCustodySession(binary, [d.custody_root], fd, async session => {
    const [custody] = session.roots;
    requireAdoption(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700,
      'adoption_checkpoints_uncertain');
    await writeAtomicRecord(session, custody, target, temporary, expectedRetired);
    await session.sync(custody.id);
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_checkpoints_uncertain');
  });
  return Object.freeze({ status: 'checkpoints-retired', count });
}

async function acknowledgeInPlaceAdoption({ descriptor: d, binary, operationId, contextDigest }, lock) {
  const fd = custodyLockDescriptor(lock, d);
  const outcome = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
    const [custody, runtime] = session.roots;
    requireCustodyRoots(custody, runtime, d);
    const storageInfo = await inspectStorage(session, runtime, d);
    const entries = await session.list(custody.id);

    const permName = `adoption-permissions-${operationId}.json`;
    const permIno = entries.get(permName);
    if (permIno === undefined) return { errorCode: 'adoption_storage_uncertain' };
    const permBytes = await readPrivateFile(session, custody.id, permName, permIno, PERMISSIONS_LIMIT,
      { code: 'adoption_storage_uncertain' });
    const parsedPerm = parsePermissionsRecord(permBytes, { descriptor: d, operationId, contextDigest });
    if (parsedPerm === undefined || parsedPerm.storage.device !== String(storageInfo.dev) ||
      parsedPerm.storage.inode !== String(storageInfo.ino)) {
      return { errorCode: 'adoption_storage_uncertain' };
    }

    const certName = `adoption-certified-${operationId}.json`;
    const certIno = entries.get(certName);
    if (certIno === undefined) return { errorCode: 'adoption_outcome_uncertain' };
    const certBytes = await readPrivateFile(session, custody.id, certName, certIno, RECORD_LIMIT);
    let cert;
    try { cert = JSON.parse(certBytes.toString('utf8')); } catch { cert = undefined; }
    if (!cert || typeof cert !== 'object' || cert.mode !== 'in-place' ||
      cert.permissions_sha256 !== sha256(permBytes)) {
      return { errorCode: 'adoption_storage_uncertain' };
    }

    await session.sync(runtime.id);
    const retiredTarget = `adoption-checkpoints-retired-${operationId}.json`;
    const retiredStage = `adoption-checkpoints-retired-stage-${operationId}`;
    const permStage = `adoption-permissions-stage-${operationId}`;
    for (const [name, limit, code, minBytes] of [
      [retiredTarget, RECORD_LIMIT, 'adoption_checkpoints_uncertain', 1n],
      [retiredStage, RECORD_LIMIT, 'adoption_checkpoints_uncertain', 0n],
      [permStage, PERMISSIONS_LIMIT, 'adoption_storage_uncertain', 0n],
    ]) {
      const ino = entries.get(name);
      if (ino === undefined) continue;
      await readPrivateFile(session, custody.id, name, ino, limit, { code, minBytes });
      await session.remove(custody.id, name, ino);
    }
    await session.sync(custody.id);
    return { status: 'in-place-acknowledged' };
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (outcome.errorCode) throw profileFailure(outcome.errorCode);
  return Object.freeze(outcome);
}

async function recordAdoptionCertification({ descriptor: d, binary, operationId, mode, contextDigest, requireReceipt }, lock) {
  const fd = custodyLockDescriptor(lock, d);
  const outcome = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
    const [custody, runtime] = session.roots;
    requireCustodyRoots(custody, runtime, d);
    const storageInfo = await inspectStorage(session, runtime, d);
    const entries = await session.list(custody.id);

    const checkpointName = `adoption-checkpoint-${operationId}.json`;
    const checkpointIno = entries.get(checkpointName);
    if (checkpointIno === undefined) return { errorCode: 'adoption_checkpoint_uncertain' };
    const checkpointBytes = await readPrivateFile(session, custody.id, checkpointName, checkpointIno, CHECKPOINT_LIMIT,
      { code: 'adoption_checkpoint_uncertain' });

    const manifestName = `adoption-cache-build-${operationId}.json`;
    const manifestIno = entries.get(manifestName);
    if (manifestIno === undefined) return { errorCode: 'adoption_cache_uncertain' };
    const manifestBytes = await readPrivateFile(session, custody.id, manifestName, manifestIno, CACHE_MANIFEST_LIMIT,
      { code: 'adoption_cache_uncertain' });

    let permissionsSha256;
    if (mode === 'in-place') {
      const permName = `adoption-permissions-${operationId}.json`;
      const permIno = entries.get(permName);
      if (permIno === undefined) return { errorCode: 'adoption_storage_uncertain' };
      const permBytes = await readPrivateFile(session, custody.id, permName, permIno, PERMISSIONS_LIMIT,
        { code: 'adoption_storage_uncertain' });
      const parsedPerm = parsePermissionsRecord(permBytes, { descriptor: d, operationId, contextDigest });
      if (parsedPerm === undefined || parsedPerm.storage.device !== String(storageInfo.dev) ||
        parsedPerm.storage.inode !== String(storageInfo.ino)) {
        return { errorCode: 'adoption_storage_uncertain' };
      }
      permissionsSha256 = sha256(permBytes);
    } else if (requireReceipt) {
      const receiptName = `adoption-storage-${operationId}.imported`;
      const receiptIno = entries.get(receiptName);
      if (receiptIno === undefined) return { errorCode: 'adoption_storage_uncertain' };
      const receiptBytes = await readPrivateFile(session, custody.id, receiptName, receiptIno, RECORD_LIMIT,
        { code: 'adoption_storage_uncertain' });
      const proof = parseStagingRecord(receiptBytes, {
        installationId: d.installation_id,
        id: operationId,
        state: 'imported',
      });
      if (proof === undefined || proof.device !== String(storageInfo.dev) ||
        proof.inode !== String(storageInfo.ino)) {
        return { errorCode: 'adoption_storage_uncertain' };
      }
    }

    const expectedCert = {
      schema_version: 1,
      installation_id: d.installation_id,
      operation_id: operationId,
      mode,
      status: 'certified-offline',
      context_digest: contextDigest,
      storage_device: String(storageInfo.dev),
      storage_inode: String(storageInfo.ino),
      ...(permissionsSha256 ? { permissions_sha256: permissionsSha256 } : {}),
      checkpoint_sha256: sha256(checkpointBytes),
      cache_manifest_sha256: sha256(manifestBytes),
    };
    await writeAtomicRecord(session, custody, `adoption-certified-${operationId}.json`,
      `adoption-certified-stage-${operationId}`, expectedCert);
    return {};
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (outcome.errorCode) throw profileFailure(outcome.errorCode);
}

export function assertSupportedHttpOrigin(descriptor) {
  const match = typeof descriptor?.trusted_origin === 'string'
    ? HTTP_ORIGIN_PATTERN.exec(descriptor.trusted_origin)
    : null;
  const port = match ? Number(match[1]) : 0;
  requireAdoption(Boolean(match) && Number.isInteger(port) && port >= 1 && port <= 65535, 'unit_invalid');
  return port;
}

export function expectedHttpLauncherArgv(checkout = checkoutRoot) {
  return [
    SUPPORTED_PHP_BINARY,
    '-d', 'display_errors=0',
    '-d', 'log_errors=0',
    join(checkout, 'apps/apollo/deployment-http-server.php'),
  ];
}

export function expectedHostExecMap(checkout = checkoutRoot) {
  const phpPrefix = [SUPPORTED_PHP_BINARY, '-d', 'display_errors=0', '-d', 'log_errors=0'];
  const consoleScript = join(checkout, 'apps/apollo/deployment-console.php');
  return {
    http: [...phpPrefix, join(checkout, 'apps/apollo/deployment-http-server.php')],
    worker: [...phpPrefix, join(checkout, 'apps/apollo/deployment-worker.php')],
    about_pre: [...phpPrefix, consoleScript, 'apollo:about'],
    about_rollback: [...phpPrefix, consoleScript, 'apollo:about'],
    observe: [...phpPrefix, consoleScript, 'apollo:observe'],
    observe_evaluate: [...phpPrefix, consoleScript, 'apollo:observe', '--evaluate'],
  };
}

export function verifyHttpLauncher(descriptor, host, checkout = checkoutRoot) {
  const port = assertSupportedHttpOrigin(descriptor);
  const expected = expectedHttpLauncherArgv(checkout);
  assertPhysicalPath(expected[expected.length - 1], 'file');
  requireAdoption(isDeepStrictEqual(host?.exec?.http, expected), 'unit_invalid');
  assertPhysicalPath(join(checkout, 'apps/apollo/deployment-router.php'), 'file');
  assertPhysicalPath(join(checkout, 'apps/apollo/deployment-http.php'), 'file');
  return port;
}

function verifyRuntimeHostAndLaunchers(descriptor, host, checkout = checkoutRoot) {
  const port = verifyHttpLauncher(descriptor, host, checkout);
  visibleToUnits(checkout);
  requireAdoption(!pathsOverlap(descriptor.runtime_root, checkout), 'layout_overlap');
  requireAdoption(
    !(host?.other_roots ?? []).some(other => pathsOverlap(other, descriptor.runtime_root) || pathsOverlap(other, checkout)),
    'unit_properties',
  );
  const expectedExec = expectedHostExecMap(checkout);
  for (const key of UNIT_KEYS) {
    requireAdoption(isDeepStrictEqual(host?.exec?.[key], expectedExec[key]), 'unit_invalid');
  }
  for (const rel of [
    'apps/apollo/deployment-worker.php',
    'apps/apollo/deployment-console.php',
    'apps/apollo/bootstrap.php',
    'apps/apollo/cache-build.php',
  ]) {
    assertPhysicalPath(join(checkout, rel), 'file');
  }
  verifyExecutablePath(SUPPORTED_PHP_BINARY);
  verifyResultChannel(descriptor);
  return port;
}

function assertAncestorsTraversableByRuntime(targetPath, { runtime }) {
  for (let parent = dirname(targetPath); ; parent = dirname(parent)) {
    const info = lstatSync(parent);
    const traversable = (info.mode & 0o001) !== 0 ||
      (info.gid === runtime.gid && (info.mode & 0o010) !== 0) ||
      (info.uid === runtime.uid && (info.mode & 0o100) !== 0);
    if (!traversable) {
      const error = new Error('Installation principal policy rejected the layout.');
      error.code = 'principal_ancestor';
      throw error;
    }
    if (parent === dirname(parent)) break;
  }
}

function verifyCheckoutAndAdmission(descriptor, checkout = checkoutRoot) {
  const { control, runtime } = descriptor.principals;
  const { ancestors, metadata, tree, verifyAcls } = auditPaths(control);
  const admission = join(ADMISSION_PARENT, descriptor.units.slice.slice('apollo-'.length, -'.slice'.length));
  for (const path of [descriptor.runtime_root, checkout, admission]) {
    assertPhysicalPath(path, 'directory');
    ancestors(path);
  }
  assertAncestorsTraversableByRuntime(descriptor.runtime_root, { runtime });
  assertAncestorsTraversableByRuntime(checkout, { runtime });
  metadata(ADMISSION_PARENT, { users: [0], group: 0, directory: 0o755 }, 'directory');
  metadata(admission, { users: [control.uid], group: control.gid, directory: 0o750 }, 'directory');
  const checkoutPolicy = { users: [control.uid], group: control.gid, directory: 0o755, file: 0o644, executable: 0o755 };
  const gitPolicy = { ...checkoutPolicy, readOnlyFile: 0o444 };
  tree(checkout, checkoutPolicy, new Map([
    [join(checkout, '.git'), gitPolicy],
    [join(checkout, 'apps/core/.git'), gitPolicy],
  ]));
  verifyAcls();
}

function verifyPreAdoptionNewTreeLayout(descriptor) {
  requireAdoption(!existsSync(join(descriptor.runtime_root, 'storage')), 'adoption_storage_uncertain');
  requireAdoption(!existsSync(join(descriptor.runtime_root, 'bootstrap-cache')), 'adoption_cache_uncertain');
  const { control, runtime } = descriptor.principals;
  const { metadata, tree, verifyAcls } = auditPaths(control);
  const protectedPolicy = { users: [control.uid], group: runtime.gid, directory: 0o750, file: 0o640 };
  const sharedPolicy = { users: [control.uid, runtime.uid], group: runtime.gid, directory: 0o2770, file: 0o660 };
  metadata(descriptor.runtime_root, protectedPolicy, 'directory');
  tree(join(descriptor.runtime_root, 'environment'), protectedPolicy);
  metadata(join(descriptor.runtime_root, 'environment/.env.apollo'), protectedPolicy, 'file');
  metadata(join(descriptor.runtime_root, 'cache'), { ...sharedPolicy, users: [control.uid] }, 'directory');
  tree(join(descriptor.runtime_root, 'cache'), sharedPolicy);
  tree(join(descriptor.runtime_root, 'releases'), protectedPolicy);
  metadata(join(descriptor.runtime_root, 'tmp'), { users: [runtime.uid], group: runtime.gid, directory: 0o700 }, 'directory');
  verifyAcls();
}

async function assertHttpPortAvailable(port) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () => {
      try { server.close(); } catch {}
      reject(profileFailure('adoption_port_unavailable'));
    });
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      server.close(closeError => {
        if (closeError) reject(profileFailure('adoption_port_unavailable'));
        else resolve();
      });
    });
  });
}

async function openRelativeRuntimeDir(session, rootDir, relPath) {
  let current = rootDir;
  for (const component of relPath.split('/')) {
    const ino = (await session.list(current.id)).get(component);
    requireAdoption(ino !== undefined, 'adoption_storage_uncertain');
    const info = await session.stat(current.id, component, ino);
    requireAdoption(info.type === 'd', 'adoption_storage_uncertain');
    current = await session.dir(current.id, component, ino);
  }
  return current;
}

async function verifyNewTreeRuntimeDirectories({ descriptor: d, binary, legacyRoot, operationId }, lock) {
  const fd = custodyLockDescriptor(lock, d);
  const { control, runtime: rt } = d.principals;
  const requiredDirs = readRequiredRuntimeDirectories();
  const topNonStorageDirs = requiredDirs.filter(dir => dir !== 'storage' && !dir.startsWith('storage/'));
  const storageDirs = requiredDirs.filter(dir => dir === 'storage' || dir.startsWith('storage/'));
  const hasImportedStorage = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
    const [custody, runtime] = session.roots;
    requireCustodyRoots(custody, runtime, d);
    const custodyEntries = await session.list(custody.id);
    const runtimeEntries = await session.list(runtime.id);
    for (const dirPath of [...topNonStorageDirs, 'releases']) {
      await openRelativeRuntimeDir(session, runtime, dirPath);
    }
    const storageIno = runtimeEntries.get('storage');
    const storageProven = custodyEntries.has(`adoption-storage-${operationId}.published`) ||
      custodyEntries.has(`adoption-storage-${operationId}.imported`) ||
      custodyEntries.has(`adoption-certified-${operationId}.json`);
    if (storageIno !== undefined) {
      requireAdoption(storageProven, 'adoption_storage_uncertain');
      for (const dirPath of storageDirs) {
        const dir = await openRelativeRuntimeDir(session, runtime, dirPath);
        requireAdoption(dir.uid === control.uid && dir.gid === rt.gid && dir.mode === 0o2770, 'adoption_storage_uncertain');
      }
      return true;
    }
    return false;
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_storage_uncertain');
  });

  if (!hasImportedStorage) {
    await withCustodySession(binary, [legacyRoot], fd, async session => {
      const [legacy] = session.roots;
      requireAdoption(legacy.uid === control.uid && legacy.gid === control.gid && legacy.mode === 0o700,
        'adoption_storage_uncertain');
      for (const requiredLegacy of ['storage', 'storage/app', 'storage/app/private', 'storage/app/public']) {
        const dir = await openRelativeRuntimeDir(session, legacy, requiredLegacy);
        requireAdoption(dir.uid === control.uid && dir.gid === control.gid && !(dir.mode & 0o7022),
          'adoption_storage_uncertain');
      }
    }).catch(error => {
      if (isProfileError(error)) throw error;
      throw profileFailure('adoption_storage_uncertain');
    });
  }
}

async function verifyAdoptionMounts({ descriptor: d, binary, mode, quarantine, backupRoot, retiredCheckpointsPresent = false }, lock) {
  const mounts = hostMounts();
  try {
    assertPhysicalPath(d.custody_root, 'directory');
    assertPhysicalPath(d.runtime_root, 'directory');
    assertNoSubmounts([d.custody_root, d.runtime_root], mounts, 'adoption_cross_mount');
    assertNoSubmounts([checkoutRoot], mounts, 'unit_authority');
    const custodyMount = hostMountId(d.custody_root);
    const runtimeMount = hostMountId(d.runtime_root);
    if (custodyMount !== runtimeMount) {
      throw profileFailure('adoption_cross_mount');
    }
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_cross_mount');
  }

  if (mode === 'in-place' && !retiredCheckpointsPresent) {
    const fd = custodyLockDescriptor(lock, d);
    try {
      assertPhysicalPath(quarantine, 'directory');
      assertPhysicalPath(backupRoot, 'directory');
      const runtimeMount = hostMountId(d.runtime_root);
      const retiredMount = hostMountId(quarantine);
      assertQuarantineSeparated(quarantine, [d.runtime_root, d.custody_root, backupRoot], {
        identity: hostIdentity,
        mounts,
        mountId: path => {
          if (path === d.runtime_root) return runtimeMount;
          if (path === quarantine) return retiredMount;
          return hostMountId(path);
        },
      });
      if (runtimeMount !== retiredMount) {
        const hasHistorical = await withCustodySession(binary, [d.runtime_root], fd, async session => {
          const [runtime] = session.roots;
          const first = await historicalEntries(session, runtime);
          return first.found.length > 0;
        });
        if (hasHistorical) {
          throw profileFailure('adoption_checkpoints_cross_mount');
        }
      }
    } catch (error) {
      if (isProfileError(error)) throw error;
      throw profileFailure('adoption_checkpoints_uncertain');
    }
  }
}

export function validateAdoptionInputs({
  descriptorFile,
  controlFile,
  operationId,
  mode = 'new-tree',
  legacyRoot,
  quarantine,
  backupRoot,
  binary = CUSTODY_BINARY,
}) {
  if (!twoAccountProfileEnabled()) throw profileFailure('runtime_invalid');
  requireAdoption(typeof operationId === 'string' && UUID_V4.test(operationId), 'unit_invalid');
  requireAdoption(mode === 'new-tree' || mode === 'in-place', 'unit_invalid');
  const layout = loadAdoptionDescriptor(descriptorFile);
  const d = layout.descriptor;
  assertPhysicalPath(controlFile, 'file');
  requireAdoption(dirname(controlFile) === d.custody_root, 'adoption_sql_not_offline');
  assertPhysicalPath(binary, 'file');
  assertRootPath(binary, undefined, { file: true });
  if (mode === 'new-tree') {
    requireAdoption(typeof legacyRoot === 'string' && legacyRoot.length > 0 &&
      quarantine === undefined && backupRoot === undefined, 'unit_invalid');
    assertPhysicalPath(legacyRoot, 'directory');
    assertRootPath(dirname(legacyRoot));
    requireAdoption(![d.custody_root, d.runtime_root].some(path => pathsOverlap(legacyRoot, path)),
      'adoption_storage_uncertain');
  } else {
    requireAdoption(legacyRoot === undefined && typeof quarantine === 'string' && quarantine.length > 0 &&
      typeof backupRoot === 'string' && backupRoot.length > 0, 'unit_invalid');
    loadDeploymentDescriptor(descriptorFile);
    assertPhysicalPath(quarantine, 'directory');
    assertPhysicalPath(backupRoot, 'directory');
    assertRootPath(dirname(quarantine));
    requireAdoption(![d.runtime_root, d.custody_root, backupRoot].some(path => pathsOverlap(path, quarantine)),
      'adoption_checkpoints_uncertain');
  }
  return { layout, mode };
}

export async function verifyAttemptBinding(
  { descriptor: d, binary, operationId, mode = 'new-tree', legacyRoot, quarantine, backupRoot },
  lock,
  contextDigest,
  { expectedStatus = 'adopted-offline' } = {},
) {
  const durable = adoptionAdmission(d, lock);
  if (durable?.status !== undefined && durable.status !== expectedStatus) {
    throw profileFailure('adoption_outcome_uncertain');
  }
  const fd = custodyLockDescriptor(lock, d);
  const outcome = await withCustodySession(binary, [d.custody_root], fd, async session => {
    const [custody] = session.roots;
    const { control } = d.principals;
    if (custody.uid !== control.uid || custody.gid !== control.gid || custody.mode !== 0o700) {
      return { errorCode: 'adoption_outcome_uncertain' };
    }
    const entries = await session.list(custody.id);
    const rollbackTarget = `adoption-rollback-${operationId}.json`;
    const rollbackStage = `adoption-rollback-stage-${operationId}`;
    const rollbackIno = entries.get(rollbackTarget);
    if (expectedStatus === 'adopted-offline' && (rollbackIno !== undefined || entries.has(rollbackStage))) {
      return { errorCode: 'adoption_outcome_uncertain' };
    }
    const attemptTarget = `adoption-attempt-${operationId}.json`;
    const attemptIno = entries.get(attemptTarget);
    if (attemptIno !== undefined) {
      const raw = await readPrivateFile(session, custody.id, attemptTarget, attemptIno, RECORD_LIMIT);
      let parsed;
      try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
      if (!parsed || typeof parsed !== 'object' || parsed.schema_version !== 1 ||
        parsed.installation_id !== d.installation_id || parsed.operation_id !== operationId) {
        return { errorCode: 'adoption_outcome_uncertain' };
      }
      if (!attemptMatches(parsed, { mode, legacyRoot, quarantine, backupRoot, contextDigest })) {
        return { errorCode: 'adoption_context_changed' };
      }
    }
    if (rollbackIno !== undefined) {
      const raw = await readPrivateFile(session, custody.id, rollbackTarget, rollbackIno, RECORD_LIMIT);
      let parsed;
      try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
      if (!parsed || typeof parsed !== 'object' || parsed.schema_version !== 1 ||
        parsed.installation_id !== d.installation_id || parsed.operation_id !== operationId ||
        parsed.status !== 'rolling-back') {
        return { errorCode: 'adoption_outcome_uncertain' };
      }
      if (!attemptMatches(parsed, { mode, legacyRoot, quarantine, backupRoot, contextDigest })) {
        return { errorCode: 'adoption_context_changed' };
      }
    }
    const outcomeIno = entries.get(`adoption-outcome-${operationId}.json`);
    if (outcomeIno !== undefined) {
      const raw = await readPrivateFile(session, custody.id, `adoption-outcome-${operationId}.json`, outcomeIno, RECORD_LIMIT);
      let parsed;
      try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
      if (!parsed || typeof parsed !== 'object' ||
        parsed.installation_id !== d.installation_id || parsed.operation_id !== operationId) {
        return { errorCode: 'adoption_outcome_uncertain' };
      }
      if (parsed.status !== expectedStatus) return { errorCode: 'adoption_outcome_uncertain' };
    }
    const retiredCheckpointsPresent = entries.has(`adoption-checkpoints-retired-${operationId}.json`);
    const attemptStarted = Boolean(durable) || attemptIno !== undefined || outcomeIno !== undefined;
    const terminalOutcome = durable?.status === 'adopted-offline' || outcomeIno !== undefined;
    if (expectedStatus === 'rolled-back-offline') {
      const known = durable?.operationId === operationId ||
        attemptIno !== undefined || entries.has(`adoption-attempt-stage-${operationId}`) ||
        rollbackIno !== undefined || entries.has(rollbackStage) ||
        outcomeIno !== undefined || entries.has(`adoption-outcome-${operationId}.staged`);
      if (!known) return { errorCode: 'adoption_outcome_uncertain' };
      return { retiredCheckpointsPresent, attemptStarted, terminalOutcome };
    }
    if (attemptIno !== undefined) return { retiredCheckpointsPresent, attemptStarted, terminalOutcome };
    const outcomePresent = outcomeIno !== undefined || entries.has(`adoption-outcome-${operationId}.staged`);
    return outcomePresent
      ? { errorCode: 'adoption_outcome_uncertain' }
      : { retiredCheckpointsPresent, attemptStarted, terminalOutcome };
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (outcome.errorCode) throw profileFailure(outcome.errorCode);
  return outcome;
}

// Operator adoption entry point: executes the managed window over the real
// transition (`new-tree` offline storage import OR `in-place` checkpoint
// retirement + reversible permission transition, then checkpoint regeneration,
// caches, certification, acknowledgement, and handoff).
export async function adoptInstallation({
  descriptorFile,
  controlFile,
  operationId,
  mode = 'new-tree',
  legacyRoot,
  quarantine,
  backupRoot,
  binary = CUSTODY_BINARY,
}) {
  const { layout } = validateAdoptionInputs({
    descriptorFile,
    controlFile,
    operationId,
    mode,
    legacyRoot,
    quarantine,
    backupRoot,
    binary,
  });
  const d = layout.descriptor;
  assertSupportedHttpOrigin(d);

  return runManagedAdoption({
    layout,
    binary,
    controlFile,
    operationId,
    verifyAttempt: async (lock, contextDigest) => {
      const port = verifyRuntimeHostAndLaunchers(d, readHostProfile(d));
      verifyInstallationIdentity(d.principals);
      const { retiredCheckpointsPresent, attemptStarted, terminalOutcome } = await verifyAttemptBinding({
        descriptor: d,
        binary,
        operationId,
        mode,
        legacyRoot,
        quarantine,
        backupRoot,
      }, lock, contextDigest);
      await verifyAdoptionMounts({ descriptor: d, binary, mode, quarantine, backupRoot, retiredCheckpointsPresent }, lock);
      if (mode === 'in-place') {
        await verifyInPlaceRuntimeDirectories({ descriptor: d, binary, operationId, contextDigest }, lock);
      } else {
        await verifyNewTreeRuntimeDirectories({ descriptor: d, binary, legacyRoot, operationId }, lock);
        if (!attemptStarted) verifyPreAdoptionNewTreeLayout(d);
      }
      if (!terminalOutcome) {
        verifyLiveRelease(d, 'adoption_checkpoint_uncertain');
        verifyCheckoutAndAdmission(d);
        await assertHttpPortAvailable(port);
      }
    },
    verifyPublished: (lock, contextDigest) => verifyCertifiedAdoption({
      descriptor: d,
      binary,
      operationId,
      mode,
      contextDigest,
    }, lock),
  }, async (lock, evidence, runStage) => {
    const { certified } = await runStage(() => prepareAttemptAndCertification({
      descriptor: d,
      binary,
      operationId,
      mode,
      legacyRoot,
      quarantine,
      backupRoot,
      contextDigest: evidence.contextDigest,
    }, lock));

    if (!certified) {
      if (mode === 'in-place') {
        await runStage(() => retireInPlaceCheckpoints({
          descriptor: d,
          binary,
          operationId,
          quarantine,
          backupRoot,
          legacyUids: evidence.legacyUids,
        }, lock));
        await runStage(() => transitionInPlacePermissions({
          descriptor: d,
          binary,
          operationId,
          contextDigest: evidence.contextDigest,
        }, lock));
      } else {
        await runStage(() => importLegacyStorage({
          descriptor: d,
          binary,
          legacyRoot,
          legacyUids: evidence.legacyUids,
          operationId,
        }, lock));
      }
    }

    await runStage(() => {
      let completeLayout;
      try { completeLayout = loadDeploymentDescriptor(layout.descriptorFile); }
      catch { throw profileFailure('adoption_storage_uncertain'); }
      return regenerateCustodyCheckpoint({
        layout: completeLayout,
        binary,
        controlFile,
        operationId,
      }, lock);
    });

    const cacheBuild = await runStage(() => {
      let completeLayout;
      try { completeLayout = loadDeploymentDescriptor(layout.descriptorFile); }
      catch { throw profileFailure('adoption_cache_uncertain'); }
      return buildAdoptionCaches({
        layout: completeLayout,
        binary,
        controlFile,
        operationId,
        contextDigest: evidence.contextDigest,
      }, lock);
    });

    if (cacheBuild.status !== 'caches-verified-published') {
      await runStage(() => publishAdoptionCaches({
        descriptor: d,
        binary,
        operationId,
        expected: cacheBuild.hashes,
      }, lock));
    }

    await runStage(async () => {
      let completeLayout;
      try { completeLayout = loadDeploymentDescriptor(layout.descriptorFile); }
      catch { throw profileFailure('adoption_storage_uncertain'); }
      verifyInstallationUnits(completeLayout.descriptorFile);
      await recordAdoptionCertification({
        descriptor: completeLayout.descriptor,
        binary,
        operationId,
        mode,
        contextDigest: evidence.contextDigest,
        requireReceipt: !certified && mode === 'new-tree',
      }, lock);
    });

    if (mode === 'in-place') {
      await runStage(() => acknowledgeInPlaceAdoption({
        descriptor: d,
        binary,
        operationId,
        contextDigest: evidence.contextDigest,
      }, lock));
    } else {
      await runStage(() => acknowledgeImport({
        descriptor: d,
        binary,
        operationId,
      }, lock));
    }

    return 'adopted-offline';
  });
}
