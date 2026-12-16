import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { adoptionAdmission, closeAdmission, recordAdoptionOutcome, retainAdoptionAdmission } from '../admission.mjs';
import { bindOfflineBackupControl } from '../backup/control.mjs';
import { withCustodySession } from '../backup/custody-session.mjs';
import { assertCustodyLock, custodyLockDescriptor } from '../custody-lock.mjs';
import { loadDeploymentDescriptor } from '../deployment-descriptor.mjs';
import { EXECUTABLE_CACHES } from '../installation-principals.mjs';
import { assertNoLegacyWriters, assertRootPath, hostOperations, readHostProfile, runUnderExclusion, systemdPreflight,
  verifyAssertions, verifyInstallationUnits, verifySudoers, verifyUnitFiles, verifyUnitProperties } from '../systemd-client.mjs';
import { isProfileError, parseShow, profileFailure, profilePaths, runtimeProjection, SYSTEMCTL } from '../systemd-profile.mjs';
import { verifyCheckoutAndAdmission, verifyLiveRelease } from './checkout.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const fields = 'absent_paths,boot_id,installation_id,legacy_uids,masked_units,operation_id,previous_boot_id,runtime_role,schema_version';
const unitName = /^[A-Za-z0-9_.:@-]{1,240}\.(?:service|timer|socket|path)$/;

function requireFence(condition, code = 'adoption_window_unverified') {
  if (!condition) throw profileFailure(code);
}

function list(value, predicate) {
  return Array.isArray(value) && value.length <= 256 && value.every(predicate) && new Set(value).size === value.length;
}

function absentPath(path) {
  return typeof path === 'string' && path.length <= 1024 && /^\/(?:[\w.@+-]+\/)*[\w.@+-]+$/.test(path) &&
    !path.split('/').some(part => part === '.' || part === '..');
}

function assertAbsent(path) {
  // Check each component so a dangling symlink cannot masquerade as retirement.
  let parent = '';
  for (const part of path.slice(1).split('/')) {
    parent += `/${part}`;
    try {
      const info = hostOperations.lstat(parent);
      requireFence(parent !== path && info.isDirectory(), 'adoption_launcher_active');
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      throw profileFailure('adoption_launcher_active');
    }
  }
}

function assertLegacyAccountRetired(uid) {
  const result = hostOperations.run('/usr/bin/getent', ['passwd', String(uid)]);
  requireFence(!result.error && !result.signal, 'adoption_launcher_active');
  if (result.status === 2 && result.stdout === '') return; // The UID has no NSS account.
  const entry = result.stdout.trimEnd().split(':');
  requireFence(result.status === 0 && entry.length === 7 && /^[a-z_][a-z0-9_-]{0,31}$/.test(entry[0]) &&
    entry[2] === String(uid) && ['/usr/sbin/nologin', '/bin/false', '/usr/bin/false'].includes(entry[6]), 'adoption_launcher_active');
  assertAbsent(`/var/lib/systemd/linger/${entry[0]}`);
}

function hostFence(d, operationId) {
  try {
    const file = posix.join(profilePaths(d).hostDirectory, 'adoption-window.json');
    assertRootPath(file, hostOperations, { file: true });
    const info = hostOperations.lstat(file);
    requireFence(info.nlink === 1 && info.size > 0 && info.size <= 65_536);
    const text = hostOperations.readText(file);
    const evidence = JSON.parse(text);
    const boot = hostOperations.readText('/proc/sys/kernel/random/boot_id').trim();
    requireFence(evidence && Object.keys(evidence).sort().join(',') === fields && evidence.schema_version === 1 &&
      uuid.test(operationId) && evidence.operation_id === operationId && evidence.installation_id === d.installation_id &&
      uuid.test(boot) && evidence.boot_id === boot && uuid.test(evidence.previous_boot_id) && evidence.previous_boot_id !== boot &&
      typeof evidence.runtime_role === 'string' && /^[A-Za-z_][A-Za-z0-9_$]{0,62}$/.test(evidence.runtime_role) &&
      list(evidence.legacy_uids, uid => Number.isInteger(uid) && uid > 0 && uid < 2 ** 32 - 1) && evidence.legacy_uids.length > 0 &&
      list(evidence.masked_units, name => typeof name === 'string' && unitName.test(name) && !Object.values(d.units).includes(name)) &&
      list(evidence.absent_paths, absentPath));
    for (const unit of evidence.masked_units) {
      const result = hostOperations.run(SYSTEMCTL, ['show', '--property=ActiveState', '--property=UnitFileState', '--', unit]);
      requireFence(result.status === 0 && !result.error && !result.signal, 'adoption_launcher_active');
      const state = parseShow(result.stdout);
      requireFence(state.get('UnitFileState') === 'masked' && state.get('ActiveState') === 'inactive', 'adoption_launcher_active');
    }
    for (const path of evidence.absent_paths) assertAbsent(path);
    for (const uid of evidence.legacy_uids) assertLegacyAccountRetired(uid);
    assertNoLegacyWriters(d, evidence.legacy_uids);
    // A freshly attested boot can resume the same operation. The inventory
    // stays bound to the decision while boot IDs remain live fence evidence.
    const inventory = [evidence.runtime_role, evidence.legacy_uids.toSorted((a, b) => a - b),
      evidence.masked_units.toSorted(), evidence.absent_paths.toSorted()];
    return { legacyUids: Object.freeze(evidence.legacy_uids), role: evidence.runtime_role, inventory,
      fingerprint: createHash('sha256').update(text).digest('hex') };
  } catch (error) {
    if (isProfileError(error) && error.code !== 'unit_authority') throw error;
    throw profileFailure('adoption_window_unverified');
  }
}

const terminalStatuses = ['adopted-offline', 'rolled-back-offline'];
const RECEIPT_SCHEMA_VERSION = 2;

function digestContext(d, hostContext, sql) {
  return createHash('sha256')
    .update(JSON.stringify([d, hostContext, sql.binding, sql.environmentFingerprint]))
    .digest('hex');
}

function handoff(d, operationId, evidence, status, schemaVersion = RECEIPT_SCHEMA_VERSION) {
  requireFence(terminalStatuses.includes(status), 'adoption_outcome_uncertain');
  const role = evidence.binding.runtime_role;
  return {
    schema_version: schemaVersion, installation_id: d.installation_id, operation_id: operationId, status,
    release_sha: d.release_sha, environment_fingerprint: evidence.environmentFingerprint,
    ...(schemaVersion === RECEIPT_SCHEMA_VERSION ? { context_digest: evidence.contextDigest } : {}),
    next_steps: [
      `PostgreSQL administrator: ALTER ROLE "${role}" LOGIN;`,
      status === 'adopted-offline'
        ? `Host administrator: keep legacy launchers disabled and run systemctl start ${d.units.http} ${d.units.worker}`
        : 'Host administrator: restore the verified legacy launchers and credentials, then start the legacy profile.',
    ],
  };
}

function validSchema2Receipt(parsed, d, operationId) {
  return Boolean(
    parsed && typeof parsed === 'object' && parsed.schema_version === RECEIPT_SCHEMA_VERSION &&
    parsed.installation_id === d.installation_id && parsed.operation_id === operationId &&
    terminalStatuses.includes(parsed.status) &&
    typeof parsed.context_digest === 'string' && /^[a-f0-9]{64}$/.test(parsed.context_digest),
  );
}

async function readOutcomeEntry(session, custody, control, operationId) {
  const report = `adoption-outcome-${operationId}.json`;
  const temporary = `adoption-outcome-${operationId}.staged`;
  const valid = info => info.uid === control.uid && info.gid === control.gid && info.mode === 0o600 && info.bytes <= 4096n;
  requireFence(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700, 'adoption_outcome_uncertain');
  const entries = await session.list(custody.id);
  const recorded = entries.get(report);
  const staged = entries.get(temporary);
  if (recorded === undefined && staged === undefined) return { report, temporary };
  requireFence(recorded === undefined || staged === undefined, 'adoption_outcome_uncertain');
  const name = recorded === undefined ? temporary : report;
  const inode = recorded ?? staged;
  const chunks = [];
  await session.read(custody.id, name, inode,
    info => requireFence(valid(info), 'adoption_outcome_uncertain'), chunk => chunks.push(chunk));
  return { report, temporary, recorded, staged, name, inode, bytes: Buffer.concat(chunks).toString('utf8') };
}

async function verifiedReceipt(d, binary, operationId, lock) {
  const fd = custodyLockDescriptor(lock, d);
  const outcome = await withCustodySession(binary, [d.custody_root], fd, async session => {
    const [custody] = session.roots;
    const entry = await readOutcomeEntry(session, custody, d.principals.control, operationId);
    if (entry.bytes === undefined) return { kind: 'absent' };
    // Without a durable admission marker, staged or schema-1 receipts cannot be
    // verified against a context digest; fail before creating any marker.
    if (entry.staged !== undefined) return { kind: 'unverifiable' };
    let parsed;
    try { parsed = JSON.parse(entry.bytes); }
    catch { return { kind: 'unverifiable' }; }
    if (validSchema2Receipt(parsed, d, operationId)) return { kind: 'verified', receipt: parsed };
    return { kind: 'unverifiable' };
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (outcome.kind === 'absent') return undefined;
  if (outcome.kind === 'verified') return outcome.receipt;
  throw profileFailure('adoption_receipt_unverifiable');
}

async function terminalHandoff(d, binary, operationId, evidence, lock, status) {
  const fd = custodyLockDescriptor(lock, d);
  const result = await withCustodySession(binary, [d.custody_root], fd, async session => {
    const [custody] = session.roots;
    const { gid } = d.principals.control;
    const { report, temporary, staged, name, inode, bytes } =
      await readOutcomeEntry(session, custody, d.principals.control, operationId);
    let writeNew = true;
    if (bytes !== undefined) {
      for (const outcome of terminalStatuses) {
        const expected = handoff(d, operationId, evidence, outcome);
        if (bytes !== JSON.stringify(expected)) continue;
        requireFence(status === undefined || status === outcome, 'adoption_outcome_uncertain');
        await session.flush(custody.id, name, inode);
        if (staged !== undefined) await session.rename(custody.id, temporary, inode, custody.id, report);
        else await session.sync(custody.id);
        return { receipt: expected };
      }
      // A schema-1 receipt lacks context_digest and is recoverable only when a
      // matching durable terminal marker already verified the context.
      if (status !== undefined) {
        const legacy = handoff(d, operationId, evidence, status, 1);
        if (bytes === JSON.stringify(legacy)) {
          await session.flush(custody.id, name, inode);
          if (staged !== undefined) await session.rename(custody.id, temporary, inode, custody.id, report);
          else await session.sync(custody.id);
          return { receipt: legacy };
        }
        if (staged !== undefined && JSON.stringify(legacy).startsWith(bytes)) {
          await session.remove(custody.id, temporary, staged);
          writeNew = false;
        }
      }
      if (writeNew) {
        let parsed;
        try { parsed = JSON.parse(bytes); } catch { parsed = undefined; }
        if (parsed?.schema_version === 1) {
          return { errorCode: status === undefined ? 'adoption_receipt_unverifiable' : 'adoption_outcome_uncertain' };
        }
        // Only an interrupted write of our own terminal record is discardable.
        requireFence(staged !== undefined && status !== undefined &&
          JSON.stringify(handoff(d, operationId, evidence, status)).startsWith(bytes), 'adoption_outcome_uncertain');
        await session.remove(custody.id, temporary, staged);
      }
    }
    if (status === undefined) return {};
    const expected = handoff(d, operationId, evidence, status);
    const serialized = Buffer.from(JSON.stringify(expected));
    const file = await session.write(custody.id, temporary, gid, 0o600, serialized.length, [serialized]);
    await session.flush(custody.id, temporary, file.ino);
    await session.rename(custody.id, temporary, file.ino, custody.id, report);
    return { receipt: expected };
  }).catch(error => {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_outcome_uncertain');
  });
  if (result.errorCode) throw profileFailure(result.errorCode);
  return result.receipt;
}

const CACHE_NAMES = Object.freeze(Object.values(EXECUTABLE_CACHES));
const CACHE_BYTE_LIMIT = 8n * 1024n * 1024n;

// Only the verified adoption coordinator may supply an operation. Every stage
// must use the fencing callback immediately before irreversible effects.
export async function runManagedAdoption({ layout, binary, controlFile, operationId, verifyAttempt, verifyPublished }, operation) {
  const d = layout.descriptor;
  const requirePublishedLayout = async (lock, contextDigest) => {
    try { loadDeploymentDescriptor(layout.descriptorFile); }
    catch { throw profileFailure('adoption_storage_uncertain'); }
    const fd = custodyLockDescriptor(lock, d);
    const { control, runtime: rt } = d.principals;
    await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
      const [custody, runtime] = session.roots;
      requireFence(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700, 'adoption_cache_uncertain');
      requireFence(runtime.uid === control.uid && runtime.gid === rt.gid && runtime.mode === 0o750, 'adoption_cache_uncertain');
      const cacheIno = (await session.list(runtime.id)).get('bootstrap-cache');
      requireFence(cacheIno !== undefined, 'adoption_cache_uncertain');
      const cacheDir = await session.dir(runtime.id, 'bootstrap-cache', cacheIno);
      requireFence(cacheDir.uid === control.uid && cacheDir.gid === rt.gid && cacheDir.mode === 0o750, 'adoption_cache_uncertain');
      const entries = await session.list(cacheDir.id);
      requireFence(entries.size === CACHE_NAMES.length && CACHE_NAMES.every(name => entries.has(name)), 'adoption_cache_uncertain');
      for (const name of CACHE_NAMES) {
        const info = await session.stat(cacheDir.id, name, entries.get(name));
        requireFence(info.type === 'f' && info.uid === control.uid && info.gid === rt.gid && info.mode === 0o640 &&
          info.bytes > 0n && info.bytes <= CACHE_BYTE_LIMIT, 'adoption_cache_uncertain');
      }
    }).catch(error => {
      if (isProfileError(error)) throw error;
      throw profileFailure('adoption_cache_uncertain');
    });
    if (verifyPublished !== undefined) {
      if (typeof verifyPublished !== 'function') throw profileFailure('unit_invalid');
      await verifyPublished(lock, contextDigest);
      // The certified inode and cache hashes do not establish current runtime
      // permissions. Reapply the full principal, mode and ACL audit before
      // emitting a receipt or reopening admission.
      verifyInstallationUnits(layout.descriptorFile);
    }
  };
  const adoptionPreflight = async lock => {
    assertCustodyLock(lock, d);
    systemdPreflight();
    verifySudoers(d);
    requireFence(posix.dirname(controlFile) === d.custody_root, 'adoption_sql_not_offline');
    assertRootPath(binary, hostOperations, { file: true });
    const control = bindOfflineBackupControl({ layout, controlFile, custodyBinary: binary,
      adoptionPrepublication: true,
      environment: { PATH: '/usr/bin:/bin', LC_ALL: 'C', APOLLO_RUNTIME_CONTEXT: JSON.stringify(runtimeProjection(d)) } });
    let expected;
    const fence = async () => {
      assertCustodyLock(lock, d);
      const durable = adoptionAdmission(d, lock);
      const profile = readHostProfile(d);
      verifyUnitFiles(d, profile);
      verifyUnitProperties(d, profile);
      verifyAssertions(d);
      const host = hostFence(d, operationId);
      if (expected === undefined) {
        // Git and PHP both consume checkout files. Establish ownership and
        // ACLs before Git, then establish source integrity before PHP.
        try {
          verifyCheckoutAndAdmission(d);
          verifyLiveRelease(d, durable?.status === 'adopted-offline'
            ? 'adoption_cache_uncertain' : 'adoption_checkpoint_uncertain');
        } catch (error) {
          if (!durable) {
            const receipt = await verifiedReceipt(d, binary, operationId, lock);
            if (receipt?.status === 'adopted-offline') {
              // Replay after a successful adoption still closes admission on drift.
              closeAdmission(d, lock);
              retainAdoptionAdmission(d, lock, operationId, receipt.context_digest);
              throw profileFailure('adoption_cache_uncertain');
            }
          }
          throw error;
        }
      }
      let sql;
      try { sql = await control.inspectAdoption(); }
      catch { throw profileFailure('adoption_sql_not_offline'); }
      requireFence(sql.binding.runtime_role === host.role, 'adoption_sql_not_offline');
      // Recheck the host after the SQL round trip before issuing the verdict.
      requireFence(hostFence(d, operationId).fingerprint === host.fingerprint);
      const current = digestContext(d, host.inventory, sql);
      // Terminal markers written before the inventory digest used the entire
      // attestation. Recover them if their original context is still verifiable.
      requireFence(!durable || durable.contextDigest === current ||
        (durable.status !== undefined && durable.contextDigest === digestContext(d, host.fingerprint, sql)),
      'adoption_context_changed');
      requireFence(expected === undefined || expected === current);
      if (durable?.status === 'adopted-offline') await requirePublishedLayout(lock, current);
      expected = current;
      return Object.freeze({ legacyUids: host.legacyUids, binding: sql.binding,
        environmentFingerprint: sql.environmentFingerprint, contextDigest: current });
    };
    const { contextDigest } = await fence();
    const pinnedDigest = adoptionAdmission(d, lock)
      ? contextDigest
      : (await verifiedReceipt(d, binary, operationId, lock))?.context_digest ?? contextDigest;
    if (verifyAttempt !== undefined) {
      if (typeof verifyAttempt !== 'function') throw profileFailure('unit_invalid');
      await verifyAttempt(lock, pinnedDigest);
    }
    return { fence, contextDigest: pinnedDigest };
  };
  return runUnderExclusion(d, async (lock, fence) => {
    const evidence = await fence();
    const durable = adoptionAdmission(d, lock);
    const previous = await terminalHandoff(d, binary, operationId, evidence, lock, durable?.status);
    if (previous) {
      if (previous.status === 'adopted-offline') await requirePublishedLayout(lock, evidence.contextDigest);
      return previous;
    }
    const status = await operation(lock, evidence, async stage => {
      await fence();
      return stage();
    });
    requireFence(terminalStatuses.includes(status), 'adoption_outcome_uncertain');
    await fence();
    if (status === 'adopted-offline') await requirePublishedLayout(lock, evidence.contextDigest);
    // Keep the terminal decision durable before creating the variable-length receipt.
    recordAdoptionOutcome(d, lock, operationId, status, evidence.contextDigest);
    return terminalHandoff(d, binary, operationId, evidence, lock, status);
  }, { adoptionPreflight, adoptionOperationId: operationId });
}
