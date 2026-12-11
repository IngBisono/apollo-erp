import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertCheckout, assertCoreComposition } from '../../core/runtime.mjs';
import { adoptionAdmission } from '../admission.mjs';
import { withCustodySession } from '../backup/custody-session.mjs';
import { pathsOverlap } from '../backup/files.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath, loadAdoptionDescriptor, loadDeploymentDescriptor } from '../deployment-descriptor.mjs';
import { EXECUTABLE_CACHES, parseStagingRecord } from '../installation-principals.mjs';
import { verifyRelease } from '../lifecycle/release.mjs';
import { twoAccountProfileEnabled } from '../runtime-launcher.mjs';
import { assertRootPath, verifyInstallationUnits } from '../systemd-client.mjs';
import { isProfileError, profileFailure } from '../systemd-profile.mjs';
import { buildAdoptionCaches } from './build-caches.mjs';
import { regenerateCustodyCheckpoint } from './checkpoint.mjs';
import { acknowledgeImport, importLegacyStorage } from './import-storage.mjs';
import { runManagedAdoption } from './managed-window.mjs';
import { publishAdoptionCaches } from './publish-caches.mjs';

export const CUSTODY_BINARY = '/usr/lib/apollo/apollo-custody-linux';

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

function verifyLiveRelease(d) {
  let release;
  try {
    release = verifyRelease(d.release_sha);
    assertCheckout();
    assertCoreComposition();
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_cache_uncertain');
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
      typeof cert.storage_device === 'string' && typeof cert.storage_inode === 'string' &&
      typeof cert.checkpoint_sha256 === 'string' && /^[a-f0-9]{64}$/.test(cert.checkpoint_sha256) &&
      typeof cert.cache_manifest_sha256 === 'string' && /^[a-f0-9]{64}$/.test(cert.cache_manifest_sha256),
  );
  if (cert.context_digest !== contextDigest) return { errorCode: 'adoption_context_changed' };
  const storageInfo = await inspectStorage(session, runtime, d);
  if (String(storageInfo.dev) !== cert.storage_device || String(storageInfo.ino) !== cert.storage_inode) {
    return { errorCode: 'adoption_storage_uncertain' };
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

async function verifyCertifiedAdoption({ descriptor: d, binary, operationId, contextDigest }, lock) {
  const sourceFingerprint = verifyLiveRelease(d);
  const fd = custodyLockDescriptor(lock, d);
  const outcome = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
    const [custody, runtime] = session.roots;
    requireCustodyRoots(custody, runtime, d);
    const entries = await session.list(custody.id);
    const certIno = entries.get(`adoption-certified-${operationId}.json`);
    if (certIno === undefined) return { errorCode: 'adoption_outcome_uncertain' };
    return verifyCertificationRecord(
      session, custody, runtime, d, entries, operationId, contextDigest, certIno, sourceFingerprint,
    );
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (outcome.errorCode) throw profileFailure(outcome.errorCode);
}

async function prepareAttemptAndCertification({ descriptor: d, binary, operationId, legacyRoot, contextDigest }, lock) {
  const fd = custodyLockDescriptor(lock, d);
  const outcome = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
    const [custody, runtime] = session.roots;
    requireCustodyRoots(custody, runtime, d);

    const attemptTarget = `adoption-attempt-${operationId}.json`;
    const attemptStage = `adoption-attempt-stage-${operationId}`;
    const expectedAttempt = {
      schema_version: 1,
      installation_id: d.installation_id,
      operation_id: operationId,
      legacy_root: legacyRoot,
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
      if (parsed.legacy_root !== legacyRoot || parsed.context_digest !== contextDigest) {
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

    const sourceFingerprint = verifyLiveRelease(d);
    const certifiedCheck = await verifyCertificationRecord(
      session, custody, runtime, d, entries, operationId, contextDigest, certIno, sourceFingerprint,
    );
    if (certifiedCheck.errorCode) return certifiedCheck;

    await session.flush(custody.id, certTarget, certIno);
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

async function recordAdoptionCertification({ descriptor: d, binary, operationId, contextDigest, requireReceipt }, lock) {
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

    if (requireReceipt) {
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
      status: 'certified-offline',
      context_digest: contextDigest,
      storage_device: String(storageInfo.dev),
      storage_inode: String(storageInfo.ino),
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

export function validateAdoptionInputs({ descriptorFile, controlFile, operationId, legacyRoot, binary }) {
  if (!twoAccountProfileEnabled()) throw profileFailure('runtime_invalid');
  requireAdoption(typeof operationId === 'string' && UUID_V4.test(operationId), 'unit_invalid');
  const layout = loadAdoptionDescriptor(descriptorFile);
  const d = layout.descriptor;
  assertPhysicalPath(controlFile, 'file');
  requireAdoption(dirname(controlFile) === d.custody_root, 'adoption_sql_not_offline');
  assertPhysicalPath(binary, 'file');
  assertRootPath(binary, undefined, { file: true });
  assertPhysicalPath(legacyRoot, 'directory');
  assertRootPath(dirname(legacyRoot));
  requireAdoption(![d.custody_root, d.runtime_root].some(path => pathsOverlap(legacyRoot, path)),
    'adoption_storage_uncertain');
  return layout;
}

export async function verifyAttemptBinding(
  { descriptor: d, binary, operationId, legacyRoot },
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
      if (parsed.legacy_root !== legacyRoot || parsed.context_digest !== contextDigest) {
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
      if (parsed.legacy_root !== legacyRoot || parsed.context_digest !== contextDigest) {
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
    if (expectedStatus === 'rolled-back-offline') {
      const known = durable?.operationId === operationId ||
        attemptIno !== undefined || entries.has(`adoption-attempt-stage-${operationId}`) ||
        rollbackIno !== undefined || entries.has(rollbackStage) ||
        outcomeIno !== undefined || entries.has(`adoption-outcome-${operationId}.staged`);
      if (!known) return { errorCode: 'adoption_outcome_uncertain' };
      return {};
    }
    if (attemptIno !== undefined) return {};
    const outcomePresent = outcomeIno !== undefined || entries.has(`adoption-outcome-${operationId}.staged`);
    return outcomePresent ? { errorCode: 'adoption_outcome_uncertain' } : {};
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (outcome.errorCode) throw profileFailure(outcome.errorCode);
}

// Operator adoption entry point: executes the managed window over the real
// transition (fences, offline storage import, checkpoint regeneration,
// certification, import acknowledgement after certification, and handoff).
export async function adoptInstallation({ descriptorFile, controlFile, operationId, legacyRoot, binary = CUSTODY_BINARY }) {
  const layout = validateAdoptionInputs({ descriptorFile, controlFile, operationId, legacyRoot, binary });
  const d = layout.descriptor;

  return runManagedAdoption({
    layout,
    binary,
    controlFile,
    operationId,
    verifyAttempt: (lock, contextDigest) => verifyAttemptBinding({
      descriptor: d,
      binary,
      operationId,
      legacyRoot,
    }, lock, contextDigest),
    verifyPublished: (lock, contextDigest) => verifyCertifiedAdoption({
      descriptor: d,
      binary,
      operationId,
      contextDigest,
    }, lock),
  }, async (lock, evidence, runStage) => {
    const { certified } = await runStage(() => prepareAttemptAndCertification({
      descriptor: d,
      binary,
      operationId,
      legacyRoot,
      contextDigest: evidence.contextDigest,
    }, lock));

    if (!certified) {
      await runStage(() => importLegacyStorage({
        descriptor: d,
        binary,
        legacyRoot,
        legacyUids: evidence.legacyUids,
        operationId,
      }, lock));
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
        contextDigest: evidence.contextDigest,
        requireReceipt: !certified,
      }, lock);
    });

    await runStage(() => acknowledgeImport({
      descriptor: d,
      binary,
      operationId,
    }, lock));

    return 'adopted-offline';
  });
}
