import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { withCustodySession } from '../backup/custody-session.mjs';
import { pathsOverlap } from '../backup/files.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath, loadAdoptionDescriptor, loadDeploymentDescriptor } from '../deployment-descriptor.mjs';
import { parseStagingRecord } from '../installation-principals.mjs';
import { twoAccountProfileEnabled } from '../runtime-launcher.mjs';
import { assertRootPath, verifyInstallationUnits } from '../systemd-client.mjs';
import { isProfileError, profileFailure } from '../systemd-profile.mjs';
import { regenerateCustodyCheckpoint } from './checkpoint.mjs';
import { acknowledgeImport, importLegacyStorage } from './import-storage.mjs';
import { runManagedAdoption } from './managed-window.mjs';

export const CUSTODY_BINARY = '/usr/lib/apollo/apollo-custody-linux';

const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const RECORD_LIMIT = 4096n;
const CHECKPOINT_LIMIT = 32768n;

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function requireAdoption(condition, code = 'adoption_outcome_uncertain') {
  if (!condition) throw profileFailure(code);
}

function requireCustodyRoots(custody, runtime, d) {
  const { control, runtime: rt } = d.principals;
  requireAdoption(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700);
  requireAdoption(runtime.uid === control.uid && runtime.gid === rt.gid && runtime.mode === 0o750);
}

async function readPrivateFile(session, parentId, name, inode, limit, { code = 'adoption_outcome_uncertain', minBytes = 1n } = {}) {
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

async function writeAtomicRecord(session, custody, target, temporary, expected) {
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

async function prepareAttemptAndCertification({ descriptor: d, binary, operationId, legacyRoot, contextDigest }, lock) {
  const fd = custodyLockDescriptor(lock, d);
  return withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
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
      requireAdoption(parsed.legacy_root === legacyRoot && parsed.context_digest === contextDigest,
        'adoption_context_changed');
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

    const rawCert = await readPrivateFile(session, custody.id, certTarget, certIno, RECORD_LIMIT);
    let cert;
    try { cert = JSON.parse(rawCert.toString('utf8')); } catch { cert = undefined; }
    requireAdoption(
      cert && typeof cert === 'object' && cert.schema_version === 1 &&
        cert.installation_id === d.installation_id && cert.operation_id === operationId &&
        cert.status === 'certified-offline' && typeof cert.context_digest === 'string' &&
        typeof cert.storage_device === 'string' && typeof cert.storage_inode === 'string' &&
        typeof cert.checkpoint_sha256 === 'string' && /^[a-f0-9]{64}$/.test(cert.checkpoint_sha256),
    );
    requireAdoption(cert.context_digest === contextDigest, 'adoption_context_changed');
    const storageInfo = await inspectStorage(session, runtime, d);
    requireAdoption(String(storageInfo.dev) === cert.storage_device && String(storageInfo.ino) === cert.storage_inode,
      'adoption_storage_uncertain');

    const checkpointName = `adoption-checkpoint-${operationId}.json`;
    const checkpointIno = entries.get(checkpointName);
    requireAdoption(checkpointIno !== undefined, 'adoption_checkpoint_uncertain');
    const checkpointBytes = await readPrivateFile(session, custody.id, checkpointName, checkpointIno, CHECKPOINT_LIMIT,
      { code: 'adoption_checkpoint_uncertain' });
    requireAdoption(sha256(checkpointBytes) === cert.checkpoint_sha256, 'adoption_checkpoint_uncertain');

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
}

async function recordAdoptionCertification({ descriptor: d, binary, operationId, contextDigest, requireReceipt }, lock) {
  const fd = custodyLockDescriptor(lock, d);
  return withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
    const [custody, runtime] = session.roots;
    requireCustodyRoots(custody, runtime, d);
    const storageInfo = await inspectStorage(session, runtime, d);
    const entries = await session.list(custody.id);

    const checkpointName = `adoption-checkpoint-${operationId}.json`;
    const checkpointIno = entries.get(checkpointName);
    requireAdoption(checkpointIno !== undefined, 'adoption_checkpoint_uncertain');
    const checkpointBytes = await readPrivateFile(session, custody.id, checkpointName, checkpointIno, CHECKPOINT_LIMIT,
      { code: 'adoption_checkpoint_uncertain' });

    if (requireReceipt) {
      const receiptName = `adoption-storage-${operationId}.imported`;
      const receiptIno = entries.get(receiptName);
      requireAdoption(receiptIno !== undefined, 'adoption_storage_uncertain');
      const receiptBytes = await readPrivateFile(session, custody.id, receiptName, receiptIno, RECORD_LIMIT,
        { code: 'adoption_storage_uncertain' });
      const proof = parseStagingRecord(receiptBytes, {
        installationId: d.installation_id,
        id: operationId,
        state: 'imported',
      });
      requireAdoption(proof !== undefined && proof.device === String(storageInfo.dev) &&
        proof.inode === String(storageInfo.ino), 'adoption_storage_uncertain');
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
    };
    await writeAtomicRecord(session, custody, `adoption-certified-${operationId}.json`,
      `adoption-certified-stage-${operationId}`, expectedCert);
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
}

async function verifyAttemptBinding({ descriptor: d, binary, operationId, legacyRoot }, lock, contextDigest) {
  const fd = custodyLockDescriptor(lock, d);
  const outcome = await withCustodySession(binary, [d.custody_root], fd, async session => {
    const [custody] = session.roots;
    const { control } = d.principals;
    if (custody.uid !== control.uid || custody.gid !== control.gid || custody.mode !== 0o700) {
      return { errorCode: 'adoption_outcome_uncertain' };
    }
    const entries = await session.list(custody.id);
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
      return {};
    }
    const outcomePresent = entries.has(`adoption-outcome-${operationId}.json`) ||
      entries.has(`adoption-outcome-${operationId}.staged`);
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
