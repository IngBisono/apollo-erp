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

async function historicalEntries(session, storage) {
  const found = [];
  for (const [appName, appInode] of await entries(session, storage)) {
    if (appName.toLowerCase() !== 'app') continue;
    const app = await session.dir(storage.id, appName, appInode);
    for (const [privateName, privateInode] of await entries(session, app)) {
      if (privateName.toLowerCase() !== 'private') continue;
      const parent = await session.dir(app.id, privateName, privateInode);
      for (const [name, inode] of await entries(session, parent)) {
        const path = `storage/${appName}/${privateName}/${name}`;
        if (isLegacyCheckpointPath(path)) found.push({ parent, name, inode, path });
      }
    }
  }
  return found.sort((left, right) => left.path < right.path ? -1 : 1);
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
    for (const path of [runtimeRoot, quarantine, backupRoot]) assertPhysicalPath(path, 'directory');
    requireRetirement(![runtimeRoot, descriptor.custody_root, backupRoot].some(path => pathsOverlap(path, quarantine)));
    // Neither a legacy group nor another installation controls the parent of
    // the diagnostic quarantine.
    assertRootPath(dirname(quarantine));
    assertPhysicalPath(binary, 'file');
    assertRootPath(binary, undefined, { file: true });
    return await withCustodySession(binary, [runtimeRoot, quarantine], fd, async session => {
      const [runtime, retired] = session.roots;
      for (const parent of [runtime, retired]) {
        requireRetirement(parent.uid === control.uid && parent.gid === control.gid && parent.mode === 0o700);
      }
      const storageInode = (await entries(session, runtime)).get('storage');
      requireRetirement(storageInode !== undefined);
      const storage = await session.dir(runtime.id, 'storage', storageInode);
      const candidates = await historicalEntries(session, storage);
      for (const { parent, name, inode, path } of candidates) {
        const target = createHash('sha256').update(path).digest('hex');
        // The adapter checks the inode and renames without replacement and
        // fsyncs both parents. It never traverses the quarantined contents.
        await session.rename(parent.id, name, inode, retired.id, target);
      }
      requireRetirement((await historicalEntries(session, storage)).length === 0);
      return candidates.length;
    });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_checkpoints_uncertain');
  }
}
