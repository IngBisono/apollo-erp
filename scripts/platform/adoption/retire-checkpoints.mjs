import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { admissionState } from '../admission.mjs';
import { backupRelativePath, pathsOverlap } from '../backup/files.mjs';
import { withCustodySession } from '../backup/custody-session.mjs';
import { isLegacyCheckpointPath } from '../checkpoint-path.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { assertNoLegacyWriters, assertRootPath } from '../systemd-client.mjs';
import { isProfileError, profileFailure } from '../systemd-profile.mjs';
import { assertQuarantineSeparated, hostIdentity, hostMountId, hostMounts } from './mount-separation.mjs';

function requireRetirement(condition) {
  if (!condition) throw profileFailure('adoption_checkpoints_uncertain');
}

async function entries(session, parent) {
  const children = await session.list(parent.id);
  // Apply the same lexical restrictions as backup even at the first three
  // levels, where this scan needs to classify names before opening entries.
  for (const name of children.keys()) backupRelativePath(`storage/app/public/${name}`);
  return children;
}

// The reserved prefix is compared by component without regard to case, at every
// level including `storage`, and every spelling that exists is scanned. The
// directories that hold the candidates are returned too: a retry must flush them
// even when an earlier attempt already moved the entries.
async function spellings(session, parent, component) {
  const children = await entries(session, parent);
  const matches = [...children].filter(([name]) => name.toLowerCase() === component);
  // A filesystem lookup can resolve a spelling that JavaScript did not match.
  const canonicalInode = await session.lookup(parent.id, component);
  requireRetirement(canonicalInode === null || matches.some(([, inode]) => inode === canonicalInode));
  return matches;
}

async function historicalEntries(session, runtime) {
  const found = [];
  const parents = new Map();
  const storages = await spellings(session, runtime, 'storage');
  requireRetirement(storages.length > 0);
  for (const [storageName, storageInode] of storages) {
    const storage = await session.dir(runtime.id, storageName, storageInode);
    for (const [appName, appInode] of await spellings(session, storage, 'app')) {
      const app = await session.dir(storage.id, appName, appInode);
      for (const [privateName, privateInode] of await spellings(session, app, 'private')) {
        const parent = await session.dir(app.id, privateName, privateInode);
        parents.set(parent.id, parent);
        for (const [name, inode] of await entries(session, parent)) {
          const path = `${storageName}/${appName}/${privateName}/${name}`;
          if (isLegacyCheckpointPath(path)) found.push({ parent, name, inode, path });
        }
      }
    }
  }
  return { found: found.sort((left, right) => left.path < right.path ? -1 : 1), parents: [...parents.values()] };
}

// Internal filesystem step. The adoption coordinator must certify legacy launcher,
// credential and writer exclusion before calling, and keep it through first start.
// This step requires offline admission and performs no permissions changes.
export async function retireLegacyCheckpoints({ descriptor, binary, quarantine, backupRoot, legacyUids }, lock) {
  try {
    const fd = custodyLockDescriptor(lock, descriptor);
    requireRetirement(admissionState(descriptor) === 'offline');
    requireRetirement(Array.isArray(legacyUids) && legacyUids.length > 0 &&
      legacyUids.every(uid => Number.isInteger(uid) && uid > 0 && uid < 2 ** 32 - 1));
    assertNoLegacyWriters(descriptor, legacyUids);
    const { control } = descriptor.principals;
    const runtimeRoot = descriptor.runtime_root;
    for (const path of [runtimeRoot, descriptor.custody_root, quarantine, backupRoot]) assertPhysicalPath(path, 'directory');
    // Quick lexical screen. The decisive separation check by filesystem identity
    // and mount relations runs below on the opened roots.
    requireRetirement(![runtimeRoot, descriptor.custody_root, backupRoot].some(path => pathsOverlap(path, quarantine)));
    // Neither a legacy group nor another installation controls the parent of
    // the diagnostic quarantine.
    assertRootPath(dirname(quarantine));
    assertPhysicalPath(binary, 'file');
    assertRootPath(binary, undefined, { file: true });
    const count = await withCustodySession(binary, [runtimeRoot, quarantine], fd, async session => {
      const [runtime, retired] = session.roots;
      for (const parent of [runtime, retired]) {
        requireRetirement(parent.uid === control.uid && parent.gid === control.gid && parent.mode === 0o700);
      }
      // The two roots use the identity of the objects the adapter opened, not the
      // result of resolving their paths again.
      const opened = new Map([[runtimeRoot, runtime], [quarantine, retired]]);
      const runtimeMount = hostMountId(runtimeRoot, runtime);
      const retiredMount = hostMountId(quarantine, retired);
      const mountIds = new Map([[runtimeRoot, runtimeMount], [quarantine, retiredMount]]);
      assertQuarantineSeparated(quarantine, [runtimeRoot, descriptor.custody_root, backupRoot], {
        identity: path => opened.get(path) ?? hostIdentity(path),
        mounts: hostMounts(),
        mountId: path => mountIds.get(path) ?? hostMountId(path),
      });
      const first = await historicalEntries(session, runtime);
      // With submounts excluded, each source parent is on the runtime mount.
      // Return the layout failure so the session can close before reporting it.
      if (first.found.length && runtimeMount !== retiredMount) return null;
      for (const { parent, name, inode, path } of first.found) {
        const target = createHash('sha256').update(path).digest('hex');
        // The adapter checks the inode and renames without replacement and
        // fsyncs both parents. It never traverses the quarantined contents.
        await session.rename(parent.id, name, inode, retired.id, target);
      }
      // A retry can find nothing left to move because an earlier attempt was
      // interrupted after the rename and before it became durable. Flush the
      // quarantine and every scanned source parent regardless.
      const last = await historicalEntries(session, runtime);
      requireRetirement(last.found.length === 0);
      for (const parent of last.parents) requireRetirement(await session.lookup(parent.id, 'checkpoints') === null);
      const flushed = new Set([retired.id]);
      await session.sync(retired.id);
      for (const { id } of [...first.parents, ...last.parents]) {
        if (flushed.has(id)) continue;
        flushed.add(id);
        await session.sync(id);
      }
      return first.found.length;
    });
    if (count === null) throw profileFailure('adoption_checkpoints_cross_mount');
    return count;
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_checkpoints_uncertain');
  }
}
