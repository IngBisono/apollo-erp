import { ADAPTER_LIMITS, withCustodySession } from '../backup/custody-session.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { EXECUTABLE_CACHES, STAGING_RECORD_LIMIT, parseStagingRecord } from '../installation-principals.mjs';
import { isProfileError, profileFailure } from '../systemd-profile.mjs';
import {
  CACHE_MANIFEST_LIMIT,
  CHECKPOINT_LIMIT,
  CUSTODY_BINARY,
  RECORD_LIMIT,
  readPrivateFile,
  requireAdoption,
  requireCustodyRoots,
  sha256,
  validateAdoptionInputs,
  verifyAttemptBinding,
  writeAtomicRecord,
} from './adopt.mjs';
import { PERMISSIONS_LIMIT, parsePermissionsRecord, restoreInPlacePermissions } from './in-place.mjs';
import { runManagedAdoption } from './managed-window.mjs';
import { verifyCachePublicationPin } from './publish-caches.mjs';

const CACHE_NAMES = new Set(Object.values(EXECUTABLE_CACHES));

function isPin(value) {
  return value === null || (Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
    typeof value.device === 'string' && /^\d+$/.test(value.device) &&
    typeof value.inode === 'string' && /^\d+$/.test(value.inode));
}

function isPermissionsJournalRef(value) {
  return value === null || (Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
    typeof value.target === 'string' && value.target.startsWith('adoption-permissions-') &&
    typeof value.sha256 === 'string' && /^[a-f0-9]{64}$/.test(value.sha256));
}

function validRollbackJournal(parsed, d, operationId, mode, legacyRoot, quarantine, backupRoot, contextDigest) {
  if (!(parsed && typeof parsed === 'object' && !Array.isArray(parsed) &&
    parsed.schema_version === 1 && parsed.installation_id === d.installation_id &&
    parsed.operation_id === operationId && parsed.status === 'rolling-back' &&
    parsed.context_digest === contextDigest && isPin(parsed.bootstrap_cache))) {
    return false;
  }
  const journalMode = parsed.mode ?? 'new-tree';
  if (journalMode !== mode) return false;
  if (mode === 'new-tree') {
    return parsed.legacy_root === legacyRoot && isPin(parsed.storage);
  }
  return parsed.quarantine === quarantine && parsed.backup_root === backupRoot &&
    parsed.storage === null && isPermissionsJournalRef(parsed.permissions_journal);
}

function allowedInPlaceRuntime(runtime, control, rt) {
  return runtime.uid === control.uid &&
    ((runtime.gid === control.gid && (runtime.mode === 0o700 || runtime.mode === 0o750)) ||
      (runtime.gid === rt.gid && (runtime.mode === 0o700 || runtime.mode === 0o750)));
}

function allowedInPlaceStorage(info, control, rt) {
  return info.type === 'd' && info.uid === control.uid &&
    ((info.gid === control.gid && (info.mode === 0o700 || info.mode === 0o750)) ||
      (info.gid === rt.gid && (info.mode === 0o700 || info.mode === 0o2770)));
}

async function removeOwnedTree(session, parentId, name, inode, shapes, code, depth = 0) {
  if (depth >= ADAPTER_LIMITS.depth) throw profileFailure(code);
  const info = await session.stat(parentId, name, inode);
  const directory = info.type === 'd';
  const allowed = shapes.some(shape => shape.users.includes(info.uid) && shape.gid === info.gid &&
    (directory ? shape.directories.includes(info.mode) : shape.files.includes(info.mode)));
  if (!allowed) throw profileFailure(code);
  if (directory) {
    const dir = await session.dir(parentId, name, inode);
    for (const [entry, entryIno] of await session.list(dir.id)) {
      await removeOwnedTree(session, dir.id, entry, entryIno, shapes, code, depth + 1);
    }
  }
  await session.remove(parentId, name, inode);
}

async function provePublishedStorage(session, custody, d, entries, operationId, storageInfo, contextDigest) {
  for (const [suffix, state] of [['imported', 'imported'], ['published', 'published']]) {
    const name = `adoption-storage-${operationId}.${suffix}`;
    const inode = entries.get(name);
    if (inode === undefined) continue;
    const raw = await readPrivateFile(session, custody.id, name, inode, BigInt(STAGING_RECORD_LIMIT),
      { code: 'adoption_storage_uncertain' });
    const parsed = parseStagingRecord(raw, { installationId: d.installation_id, id: operationId, state });
    if (parsed !== undefined && parsed.device === String(storageInfo.dev) &&
      parsed.inode === String(storageInfo.ino)) {
      return true;
    }
  }
  const certIno = entries.get(`adoption-certified-${operationId}.json`);
  if (certIno === undefined) return false;
  const rawCert = await readPrivateFile(session, custody.id, `adoption-certified-${operationId}.json`, certIno, RECORD_LIMIT,
    { code: 'adoption_storage_uncertain' });
  let cert;
  try { cert = JSON.parse(rawCert.toString('utf8')); } catch { cert = undefined; }
  return Boolean(
    cert && typeof cert === 'object' && cert.schema_version === 1 &&
    cert.installation_id === d.installation_id && cert.operation_id === operationId &&
    cert.status === 'certified-offline' && cert.context_digest === contextDigest &&
    cert.storage_device === String(storageInfo.dev) && cert.storage_inode === String(storageInfo.ino),
  );
}

async function provePublishedCaches(session, custody, d, entries, operationId, cacheInfo, contextDigest) {
  const manifestName = `adoption-cache-build-${operationId}.json`;
  const manifestIno = entries.get(manifestName);
  if (manifestIno === undefined) return false;
  const raw = await readPrivateFile(session, custody.id, manifestName, manifestIno, CACHE_MANIFEST_LIMIT,
    { code: 'adoption_cache_uncertain' });
  let parsed;
  try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
  if (!(
    parsed && typeof parsed === 'object' && parsed.schema_version === 1 &&
    parsed.installation_id === d.installation_id && parsed.operation_id === operationId &&
    parsed.context_digest === contextDigest
  )) {
    return false;
  }
  return verifyCachePublicationPin(session, custody, d, entries, operationId, cacheInfo);
}

async function prepareRollbackJournal(
  { descriptor: d, binary, operationId, mode, legacyRoot, quarantine, backupRoot, contextDigest },
  lock,
) {
  const fd = custodyLockDescriptor(lock, d);
  const result = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
    const [custody, runtime] = session.roots;
    const { control, runtime: rt } = d.principals;
    if (mode === 'in-place') {
      requireAdoption(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700);
      if (!allowedInPlaceRuntime(runtime, control, rt)) return { errorCode: 'adoption_outcome_uncertain' };
    } else {
      requireCustodyRoots(custody, runtime, d);
    }
    const custodyEntries = await session.list(custody.id);
    const runtimeEntries = await session.list(runtime.id);
    const rollbackTarget = `adoption-rollback-${operationId}.json`;
    const rollbackStage = `adoption-rollback-stage-${operationId}`;
    const existingRollback = custodyEntries.get(rollbackTarget);
    const storageIno = runtimeEntries.get('storage');
    const cacheIno = runtimeEntries.get('bootstrap-cache');

    if (existingRollback !== undefined) {
      const raw = await readPrivateFile(session, custody.id, rollbackTarget, existingRollback, RECORD_LIMIT);
      let parsed;
      try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
      if (!validRollbackJournal(parsed, d, operationId, mode, legacyRoot, quarantine, backupRoot, contextDigest)) {
        return { errorCode: 'adoption_outcome_uncertain' };
      }
      if (mode === 'in-place') {
        if (storageIno === undefined) return { errorCode: 'adoption_storage_uncertain' };
        const storageInfo = await session.stat(runtime.id, 'storage', storageIno);
        if (!allowedInPlaceStorage(storageInfo, control, rt)) return { errorCode: 'adoption_storage_uncertain' };
        if (parsed.permissions_journal !== null) {
          const permName = `adoption-permissions-${operationId}.json`;
          const permIno = custodyEntries.get(permName);
          if (permIno !== undefined) {
            if (parsed.permissions_journal.target !== permName) return { errorCode: 'adoption_storage_uncertain' };
            const permBytes = await readPrivateFile(session, custody.id, permName, permIno, PERMISSIONS_LIMIT,
              { code: 'adoption_storage_uncertain' });
            const parsedPerm = parsePermissionsRecord(permBytes, { descriptor: d, operationId, contextDigest });
            if (parsedPerm === undefined || sha256(permBytes) !== parsed.permissions_journal.sha256 ||
              String(storageInfo.dev) !== parsedPerm.storage.device ||
              String(storageInfo.ino) !== parsedPerm.storage.inode) {
              return { errorCode: 'adoption_storage_uncertain' };
            }
          } else if (runtime.gid !== control.gid || runtime.mode !== 0o700 ||
            storageInfo.gid !== control.gid || (storageInfo.mode !== 0o700 && storageInfo.mode !== 0o750) ||
            cacheIno !== undefined) {
            return { errorCode: 'adoption_storage_uncertain' };
          }
        }
      } else if (storageIno !== undefined) {
        const info = await session.stat(runtime.id, 'storage', storageIno);
        if (parsed.storage === null || info.type !== 'd' || info.uid !== control.uid || info.gid !== rt.gid ||
          info.mode !== 0o2770 || String(info.dev) !== parsed.storage.device ||
          String(info.ino) !== parsed.storage.inode) {
          return { errorCode: 'adoption_storage_uncertain' };
        }
      }
      if (cacheIno !== undefined) {
        if (runtime.gid !== rt.gid || runtime.mode !== 0o750) return { errorCode: 'adoption_cache_uncertain' };
        const info = await session.stat(runtime.id, 'bootstrap-cache', cacheIno);
        if (parsed.bootstrap_cache === null || info.type !== 'd' || info.uid !== control.uid ||
          info.gid !== rt.gid || info.mode !== 0o750 ||
          String(info.dev) !== parsed.bootstrap_cache.device ||
          String(info.ino) !== parsed.bootstrap_cache.inode) {
          return { errorCode: 'adoption_cache_uncertain' };
        }
      }
      await session.flush(custody.id, rollbackTarget, existingRollback);
      const stagedIno = custodyEntries.get(rollbackStage);
      if (stagedIno !== undefined) {
        await readPrivateFile(session, custody.id, rollbackStage, stagedIno, RECORD_LIMIT, { minBytes: 0n });
        await session.remove(custody.id, rollbackStage, stagedIno);
      }
      await session.sync(custody.id);
      return { journal: parsed };
    }

    let storagePin = null;
    let permissionsJournal = null;
    if (mode === 'in-place') {
      if (storageIno === undefined) return { errorCode: 'adoption_storage_uncertain' };
      const storageInfo = await session.stat(runtime.id, 'storage', storageIno);
      const permName = `adoption-permissions-${operationId}.json`;
      const permIno = custodyEntries.get(permName);
      if (permIno === undefined) {
        if (runtime.gid !== control.gid || runtime.mode !== 0o700 ||
          storageInfo.type !== 'd' || storageInfo.uid !== control.uid || storageInfo.gid !== control.gid ||
          (storageInfo.mode !== 0o700 && storageInfo.mode !== 0o750) || cacheIno !== undefined) {
          return { errorCode: 'adoption_storage_uncertain' };
        }
      } else {
        if (!allowedInPlaceStorage(storageInfo, control, rt)) return { errorCode: 'adoption_storage_uncertain' };
        const permBytes = await readPrivateFile(session, custody.id, permName, permIno, PERMISSIONS_LIMIT,
          { code: 'adoption_storage_uncertain' });
        const parsedPerm = parsePermissionsRecord(permBytes, { descriptor: d, operationId, contextDigest });
        if (parsedPerm === undefined || String(storageInfo.dev) !== parsedPerm.storage.device ||
          String(storageInfo.ino) !== parsedPerm.storage.inode) {
          return { errorCode: 'adoption_storage_uncertain' };
        }
        permissionsJournal = { target: permName, sha256: sha256(permBytes) };
      }
    } else if (storageIno !== undefined) {
      const info = await session.stat(runtime.id, 'storage', storageIno);
      if (info.type !== 'd' || info.uid !== control.uid || info.gid !== rt.gid || info.mode !== 0o2770) {
        return { errorCode: 'adoption_storage_uncertain' };
      }
      const proven = await provePublishedStorage(session, custody, d, custodyEntries, operationId, info, contextDigest);
      if (!proven) return { errorCode: 'adoption_storage_uncertain' };
      storagePin = { device: String(info.dev), inode: String(info.ino) };
    }

    let cachePin = null;
    if (cacheIno !== undefined) {
      if (runtime.gid !== rt.gid || runtime.mode !== 0o750) return { errorCode: 'adoption_cache_uncertain' };
      const info = await session.stat(runtime.id, 'bootstrap-cache', cacheIno);
      if (info.type !== 'd' || info.uid !== control.uid || info.gid !== rt.gid || info.mode !== 0o750) {
        return { errorCode: 'adoption_cache_uncertain' };
      }
      const proven = await provePublishedCaches(session, custody, d, custodyEntries, operationId, info, contextDigest);
      if (!proven) return { errorCode: 'adoption_cache_uncertain' };
      cachePin = { device: String(info.dev), inode: String(info.ino) };
    }

    const journal = {
      schema_version: 1,
      installation_id: d.installation_id,
      operation_id: operationId,
      mode,
      status: 'rolling-back',
      ...(mode === 'new-tree'
        ? { legacy_root: legacyRoot }
        : { quarantine, backup_root: backupRoot, permissions_journal: permissionsJournal }),
      context_digest: contextDigest,
      storage: storagePin,
      bootstrap_cache: cachePin,
    };
    await writeAtomicRecord(session, custody, rollbackTarget, rollbackStage, journal);
    await session.sync(custody.id);
    return { journal };
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (result.errorCode) throw profileFailure(result.errorCode);
  return result.journal;
}

async function removePublishedDirectory(
  { descriptor: d, binary, name, pin, shapes, expectedMode, code, allowInPlaceRuntime = false },
  lock,
) {
  if (pin === null) return;
  const fd = custodyLockDescriptor(lock, d);
  const result = await withCustodySession(binary, [d.runtime_root], fd, async session => {
    const [runtime] = session.roots;
    const { control, runtime: rt } = d.principals;
    if (allowInPlaceRuntime) {
      if (!allowedInPlaceRuntime(runtime, control, rt)) return { errorCode: code };
    } else if (runtime.uid !== control.uid || runtime.gid !== rt.gid || runtime.mode !== 0o750) {
      return { errorCode: code };
    }
    const targetIno = (await session.list(runtime.id)).get(name);
    if (targetIno === undefined) {
      await session.sync(runtime.id);
      return {};
    }
    if (runtime.gid !== rt.gid || runtime.mode !== 0o750) return { errorCode: code };
    const info = await session.stat(runtime.id, name, targetIno);
    if (info.type !== 'd' || info.uid !== control.uid || info.gid !== rt.gid || info.mode !== expectedMode ||
      String(info.dev) !== pin.device || String(info.ino) !== pin.inode) {
      return { errorCode: code };
    }
    try {
      await removeOwnedTree(session, runtime.id, name, targetIno, shapes, code);
    } catch (error) {
      return { errorCode: isProfileError(error) ? error.code : code };
    }
    await session.sync(runtime.id);
    return {};
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure(code);
  });
  if (result.errorCode) throw profileFailure(result.errorCode);
}

async function cleanupCustodyArtifacts({ descriptor: d, binary, operationId }, lock) {
  const fd = custodyLockDescriptor(lock, d);
  const result = await withCustodySession(binary, [d.custody_root], fd, async session => {
    const [custody] = session.roots;
    const { control, runtime: rt } = d.principals;
    if (custody.uid !== control.uid || custody.gid !== control.gid || custody.mode !== 0o700) {
      return { errorCode: 'adoption_outcome_uncertain' };
    }
    const entries = await session.list(custody.id);
    const storageShapes = [
      { users: [control.uid, rt.uid], gid: rt.gid, directories: [0o2770], files: [0o660] },
      { users: [control.uid], gid: rt.gid, directories: [0o2700, 0o700], files: [0o600] },
      { users: [control.uid], gid: control.gid, directories: [0o700], files: [0o600] },
    ];
    const cacheStageShapes = [
      { users: [control.uid], gid: rt.gid, directories: [0o750, 0o700], files: [0o640, 0o600] },
      { users: [control.uid], gid: control.gid, directories: [0o700], files: [0o600] },
    ];
    const privateBuildShapes = [
      { users: [control.uid], gid: control.gid, directories: [0o700], files: [0o600, 0o700] },
    ];

    const directoryTargets = [
      [`adoption-storage-${operationId}`, storageShapes, 'adoption_storage_uncertain'],
      [`adoption-cache-${operationId}`, cacheStageShapes, 'adoption_cache_uncertain'],
      ['build', privateBuildShapes, 'adoption_cache_uncertain'],
      ['tmp', privateBuildShapes, 'adoption_cache_uncertain'],
    ];
    for (const [name, shapes, code] of directoryTargets) {
      const ino = entries.get(name);
      if (ino === undefined) continue;
      try {
        await removeOwnedTree(session, custody.id, name, ino, shapes, code);
      } catch (error) {
        return { errorCode: isProfileError(error) ? error.code : code };
      }
    }

    const fileTargets = [
      [`adoption-storage-${operationId}.record`, BigInt(STAGING_RECORD_LIMIT), 'adoption_storage_uncertain', 1n],
      [`adoption-storage-${operationId}.record-stage`, BigInt(STAGING_RECORD_LIMIT), 'adoption_storage_uncertain', 0n],
      [`adoption-storage-${operationId}.published`, BigInt(STAGING_RECORD_LIMIT), 'adoption_storage_uncertain', 1n],
      [`adoption-storage-${operationId}.published-stage`, BigInt(STAGING_RECORD_LIMIT), 'adoption_storage_uncertain', 0n],
      [`adoption-storage-${operationId}.imported`, BigInt(STAGING_RECORD_LIMIT), 'adoption_storage_uncertain', 1n],
      [`adoption-storage-${operationId}.imported-stage`, BigInt(STAGING_RECORD_LIMIT), 'adoption_storage_uncertain', 0n],
      [`adoption-checkpoints-retired-${operationId}.json`, RECORD_LIMIT, 'adoption_checkpoints_uncertain', 1n],
      [`adoption-checkpoints-retired-stage-${operationId}`, RECORD_LIMIT, 'adoption_checkpoints_uncertain', 0n],
      [`adoption-permissions-${operationId}.json`, PERMISSIONS_LIMIT, 'adoption_storage_uncertain', 1n],
      [`adoption-permissions-stage-${operationId}`, PERMISSIONS_LIMIT, 'adoption_storage_uncertain', 0n],
      [`adoption-checkpoint-${operationId}.json`, CHECKPOINT_LIMIT, 'adoption_checkpoint_uncertain', 1n],
      [`adoption-checkpoint-stage-${operationId}`, CHECKPOINT_LIMIT, 'adoption_checkpoint_uncertain', 0n],
      [`adoption-cache-build-${operationId}.json`, CACHE_MANIFEST_LIMIT, 'adoption_cache_uncertain', 1n],
      [`adoption-cache-build-stage-${operationId}`, CACHE_MANIFEST_LIMIT, 'adoption_cache_uncertain', 0n],
      [`adoption-cache-${operationId}.published`, BigInt(STAGING_RECORD_LIMIT), 'adoption_cache_uncertain', 1n],
      [`adoption-cache-${operationId}.published-stage`, BigInt(STAGING_RECORD_LIMIT), 'adoption_cache_uncertain', 0n],
      [`adoption-certified-${operationId}.json`, RECORD_LIMIT, 'adoption_outcome_uncertain', 1n],
      [`adoption-certified-stage-${operationId}`, RECORD_LIMIT, 'adoption_outcome_uncertain', 0n],
      [`adoption-attempt-stage-${operationId}`, RECORD_LIMIT, 'adoption_outcome_uncertain', 0n],
    ];
    for (const [name, limit, code, minBytes] of fileTargets) {
      const ino = entries.get(name);
      if (ino === undefined) continue;
      const info = await session.stat(custody.id, name, ino);
      if (info.type !== 'f' || info.uid !== control.uid || info.gid !== control.gid ||
        info.mode !== 0o600 || info.bytes < minBytes || info.bytes > limit) {
        return { errorCode: code };
      }
      await session.remove(custody.id, name, ino);
    }
    await session.sync(custody.id);
    return {};
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (result.errorCode) throw profileFailure(result.errorCode);
}

// Operator adoption rollback entry point: verifies ownership of any published
// runtime trees, records a durable rollback journal before deleting anything,
// removes runtime/custody artifacts of `operationId`, preserves `legacyRoot` (or
// restores `in-place` permissions & leaves `quarantine` excluded/untouched),
// marks the terminal `rolled-back-offline` journal/receipt, and opens admission.
export async function rollbackAdoption({
  descriptorFile,
  controlFile,
  operationId,
  mode = 'new-tree',
  legacyRoot,
  quarantine,
  backupRoot,
  binary = CUSTODY_BINARY,
}) {
  requireAdoption(CACHE_NAMES.size === 5);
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

  return runManagedAdoption({
    layout,
    binary,
    controlFile,
    operationId,
    verifyAttempt: (lock, contextDigest) => verifyAttemptBinding({
      descriptor: d,
      binary,
      operationId,
      mode,
      legacyRoot,
      quarantine,
      backupRoot,
    }, lock, contextDigest, { expectedStatus: 'rolled-back-offline' }),
  }, async (lock, evidence, runStage) => {
    const journal = await runStage(() => prepareRollbackJournal({
      descriptor: d,
      binary,
      operationId,
      mode,
      legacyRoot,
      quarantine,
      backupRoot,
      contextDigest: evidence.contextDigest,
    }, lock));

    const { control, runtime: rt } = d.principals;
    if (journal.storage !== null) {
      await runStage(() => removePublishedDirectory({
        descriptor: d,
        binary,
        name: 'storage',
        pin: journal.storage,
        shapes: [
          { users: [control.uid, rt.uid], gid: rt.gid, directories: [0o2770], files: [0o660] },
        ],
        expectedMode: 0o2770,
        code: 'adoption_storage_uncertain',
      }, lock));
    }

    if (journal.bootstrap_cache !== null) {
      await runStage(() => removePublishedDirectory({
        descriptor: d,
        binary,
        name: 'bootstrap-cache',
        pin: journal.bootstrap_cache,
        shapes: [
          { users: [control.uid], gid: rt.gid, directories: [0o750], files: [0o640] },
        ],
        expectedMode: 0o750,
        code: 'adoption_cache_uncertain',
        allowInPlaceRuntime: mode === 'in-place',
      }, lock));
    }

    if (mode === 'in-place' && journal.permissions_journal !== null) {
      await runStage(() => restoreInPlacePermissions({
        descriptor: d,
        binary,
        operationId,
        contextDigest: evidence.contextDigest,
        allowMissing: true,
      }, lock));
    }

    await runStage(() => cleanupCustodyArtifacts({
      descriptor: d,
      binary,
      operationId,
    }, lock));

    return 'rolled-back-offline';
  });
}
