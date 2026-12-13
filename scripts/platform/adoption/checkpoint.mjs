import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertCheckout, assertCoreComposition } from '../../core/runtime.mjs';
import { admissionState } from '../admission.mjs';
import { bindOfflineBackupControl } from '../backup/control.mjs';
import { withCustodySession } from '../backup/custody-session.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { verifyRelease } from '../lifecycle/release.mjs';
import { assertNoLegacyCheckpoints } from '../installation-principals.mjs';
import { assertRootPath } from '../systemd-client.mjs';
import { isProfileError, profileFailure, runtimeProjection } from '../systemd-profile.mjs';
import { verifyCheckoutAndAdmission } from './checkout.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function requireCheckpoint(condition) {
  if (!condition) throw profileFailure('adoption_checkpoint_uncertain');
}

async function environmentFingerprint(session, runtime, descriptor) {
  const { control, runtime: rt } = descriptor.principals;
  const inode = (await session.list(runtime.id)).get('environment');
  requireCheckpoint(inode !== undefined);
  const environment = await session.dir(runtime.id, 'environment', inode);
  requireCheckpoint(environment.uid === control.uid && environment.gid === rt.gid && environment.mode === 0o750);
  const name = '.env.apollo';
  const file = (await session.list(environment.id)).get(name);
  requireCheckpoint(file !== undefined);
  const hash = createHash('sha256');
  await session.read(environment.id, name, file, info => {
    requireCheckpoint(info.uid === control.uid && info.gid === rt.gid && info.mode === 0o640 &&
      info.bytes > 0n && info.bytes <= 65536n);
  }, chunk => hash.update(chunk));
  return hash.digest('hex');
}

async function readCheckpoint(session, custody, name, inode, { minBytes = 1n } = {}) {
  const chunks = [];
  await session.read(custody.id, name, inode, info => {
    requireCheckpoint(info.uid === custody.uid && info.gid === custody.gid &&
      info.mode === 0o600 && info.bytes >= minBytes && info.bytes <= 32768n);
  }, chunk => chunks.push(chunk));
  return Buffer.concat(chunks);
}

// Build from current verified inputs. A historical checkpoint is never an
// input. The checkpoint stays private under the custody root and is immutable.
export async function regenerateCustodyCheckpoint({ layout, binary, controlFile, operationId }, lock) {
  try {
    const d = layout.descriptor;
    const fd = custodyLockDescriptor(lock, d);
    requireCheckpoint(typeof operationId === 'string' && uuid.test(operationId));
    requireCheckpoint(admissionState(d) === 'offline' && dirname(controlFile) === d.custody_root);
    assertPhysicalPath(binary, 'file');
    assertRootPath(binary, undefined, { file: true });
    assertNoLegacyCheckpoints(layout.storageRoot);
    verifyCheckoutAndAdmission(d);
    const release = verifyRelease(d.release_sha);
    assertCheckout();
    assertCoreComposition();
    const control = bindOfflineBackupControl({
      layout, controlFile, custodyBinary: binary,
      environment: { PATH: '/usr/bin:/bin', LC_ALL: 'C', APOLLO_RUNTIME_CONTEXT: JSON.stringify(runtimeProjection(d)) },
    });
    return await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
      const [custody, runtime] = session.roots;
      requireCheckpoint(custody.uid === d.principals.control.uid &&
        custody.gid === d.principals.control.gid && custody.mode === 0o700);
      const inspected = await control.inspectAdoption();
      requireCheckpoint(await environmentFingerprint(session, runtime, d) === inspected.environmentFingerprint);
      requireCheckpoint(verifyRelease(d.release_sha).fingerprint === release.fingerprint);
      const checkpoint = { schema_version: 1, operation_id: operationId, descriptor: d, binding: inspected.binding,
        source_fingerprint: release.fingerprint, environment_fingerprint: inspected.environmentFingerprint };
      const target = `adoption-checkpoint-${operationId}.json`;
      const temporary = `adoption-checkpoint-stage-${operationId}`;
      const entries = await session.list(custody.id);
      const inode = entries.get(target);
      const staged = entries.get(temporary);
      const bytes = Buffer.from(JSON.stringify(checkpoint), 'utf8');
      requireCheckpoint(bytes.length <= 32768);
      // A retry cannot know whether an interrupted attempt flushed its file or the
      // rename, so every branch flushes the verified file before it is reported.
      if (inode !== undefined) {
        requireCheckpoint(staged === undefined);
        const raw = await readCheckpoint(session, custody, target, inode);
        let parsed;
        try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
        requireCheckpoint(isDeepStrictEqual(parsed, checkpoint));
        await session.flush(custody.id, target, inode);
        await session.sync(custody.id);
      } else {
        if (staged !== undefined) {
          const raw = await readCheckpoint(session, custody, temporary, staged, { minBytes: 0n });
          let parsed;
          try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = undefined; }
          if (raw.length > 0 && isDeepStrictEqual(parsed, checkpoint)) {
            await session.flush(custody.id, temporary, staged);
            // The rename flushes the parent directory.
            await session.rename(custody.id, temporary, staged, custody.id, target);
            return Object.freeze({ status: 'checkpoint-regenerated-offline', operation_id: operationId });
          }
          requireCheckpoint(raw.length < bytes.length && bytes.subarray(0, raw.length).equals(raw));
          await session.remove(custody.id, temporary, staged);
        }
        const file = await session.write(custody.id, temporary, custody.gid, 0o600, bytes.length, [bytes]);
        await session.flush(custody.id, temporary, file.ino);
        await session.rename(custody.id, temporary, file.ino, custody.id, target);
      }
      return Object.freeze({ status: 'checkpoint-regenerated-offline', operation_id: operationId });
    });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_checkpoint_uncertain');
  }
}
