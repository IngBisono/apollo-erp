import { once } from 'node:events';
import { dirname } from 'node:path';
import { PassThrough } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import { admissionState } from '../admission.mjs';
import { FILE_LIMIT, manifestBudget } from '../backup/archive.mjs';
import { backupRelativePath, pathsOverlap } from '../backup/files.mjs';
import { RESTORE_DEPTH_EXTRA, RESTORE_TREE_DIRECTORIES, restoreFits } from '../backup/custody-journal.mjs';
import { ADAPTER_LIMITS, withCustodySession } from '../backup/custody-session.mjs';
import { isLegacyCheckpointPath } from '../checkpoint-path.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { assertNoLegacyWriters, assertRootPath } from '../systemd-client.mjs';
import { isProfileError, profileFailure } from '../systemd-profile.mjs';

function requireImport(condition) {
  if (!condition) throw profileFailure('adoption_storage_uncertain');
}

async function child(session, parent, name) {
  const inode = (await session.list(parent.id)).get(name);
  requireImport(inode !== undefined);
  return session.dir(parent.id, name, inode);
}

function requirePrivateRoot(directory, control) {
  requireImport(directory.uid === control.uid && directory.gid === control.gid && directory.mode === 0o700);
}

// The runtime root is provisioned as `ctl:rt` 0750 (ADR-0027). The import never
// changes it; it only checks that it is the protected root and still has no storage.
function requireRuntimeRoot(directory, control, runtime) {
  requireImport(directory.type === 'd' && directory.uid === control.uid && directory.gid === runtime.gid &&
    directory.mode === 0o750);
}

// The same limits as `backupInCustody()`: the next backup and its restore must be
// able to walk what the import publishes. The tree starts at `storage/app`, depth 2.
// A backup also carries the database dump, which counts against the file limit.
export function restoreTreeBudget(descriptor) {
  let directories = 0;
  let files = 1;
  // The serialized manifest of the backup is bounded too (`sealBackup()`).
  const manifest = manifestBudget(descriptor);
  return {
    directory: depth => ++directories <= RESTORE_TREE_DIRECTORIES &&
      depth + 1 + RESTORE_DEPTH_EXTRA <= ADAPTER_LIMITS.depth,
    file: path => restoreFits(descriptor, path) && ++files <= FILE_LIMIT && manifest.admit(path),
  };
}

const UUID_PATTERN = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const STAGING_NAME = new RegExp(`^adoption-storage-(${UUID_PATTERN})(\\.record|\\.record-stage)?$`);

// The staging lives in custody under the reserved name `adoption-storage-<id>`,
// and its ownership record `adoption-storage-<id>.record` is written first. The
// principal audit accepts that directory only next to its record, and a retry
// removes only what a record claims. Entries have the intermediate shapes of the
// adapter (created ctl:ctl 0700, group applied, final ctl:rt 2770 or 0660).
const stagingShapes = (control, runtime) => [
  { uid: control.uid, gid: runtime.gid, directory: 0o2770, file: 0o660 },
  { uid: control.uid, gid: runtime.gid, directory: 0o2700, file: 0o600 },
  { uid: control.uid, gid: runtime.gid, directory: 0o700, file: 0o600 },
  { uid: control.uid, gid: control.gid, directory: 0o700, file: 0o600 },
];

function stagingRecord(descriptor, operationId) {
  return { schema_version: 1, state: 'staging', operation_id: operationId, installation_id: descriptor.installation_id };
}

async function removeOwnedTree(session, parent, name, inode, shapes, depth = 0) {
  requireImport(depth < ADAPTER_LIMITS.depth);
  const info = await session.stat(parent.id, name, inode);
  const directory = info.type === 'd';
  requireImport(shapes.some(shape => info.uid === shape.uid && info.gid === shape.gid &&
    info.mode === (directory ? shape.directory : shape.file)));
  if (directory) {
    const dir = await session.dir(parent.id, name, inode);
    for (const [entry, ino] of await session.list(dir.id)) {
      await removeOwnedTree(session, dir, entry, ino, shapes, depth + 1);
    }
  }
  await session.remove(parent.id, name, inode);
}

// A retry removes the staging of any interrupted attempt that has its record, by
// descriptors, and then the record. A staging without a record is not ours.
async function recoverStagings(session, custody, descriptor, control, runtime) {
  const found = new Map();
  for (const [name, inode] of await session.list(custody.id)) {
    const match = STAGING_NAME.exec(name);
    if (!match) continue;
    const slot = found.get(match[1]) ?? {};
    slot[match[2] === '.record' ? 'record' : match[2] ? 'temporary' : 'directory'] = inode;
    found.set(match[1], slot);
  }
  const privateFile = info => requireImport(info.type === 'f' && info.uid === control.uid &&
    info.gid === control.gid && info.mode === 0o600);
  // Nothing is removed while any staging has an unknown origin.
  requireImport([...found.values()].every(slot => slot.directory === undefined || slot.record !== undefined));
  for (const [id, slot] of found) {
    const base = `adoption-storage-${id}`;
    if (slot.temporary !== undefined) {
      privateFile(await session.stat(custody.id, `${base}.record-stage`, slot.temporary));
      await session.remove(custody.id, `${base}.record-stage`, slot.temporary);
    }
    if (slot.record !== undefined) {
      const chunks = [];
      await session.read(custody.id, `${base}.record`, slot.record, privateFile, chunk => chunks.push(Buffer.from(chunk)));
      requireImport(isDeepStrictEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), stagingRecord(descriptor, id)));
    }
    if (slot.directory !== undefined) {
      requireImport(slot.record !== undefined);
      await removeOwnedTree(session, custody, base, slot.directory, stagingShapes(control, runtime));
    }
    if (slot.record !== undefined) await session.remove(custody.id, `${base}.record`, slot.record);
    await session.sync(custody.id);
  }
}

async function recordStaging(session, custody, descriptor, operationId) {
  const base = `adoption-storage-${operationId}`;
  const bytes = Buffer.from(JSON.stringify(stagingRecord(descriptor, operationId)));
  const file = await session.write(custody.id, `${base}.record-stage`, custody.gid, 0o600, bytes.length, [bytes]);
  await session.flush(custody.id, `${base}.record-stage`, file.ino);
  await session.rename(custody.id, `${base}.record-stage`, file.ino, custody.id, `${base}.record`);
  return file.ino;
}

function requireLegacyEntry(info, control) {
  requireImport(info.uid === control.uid && info.gid === control.gid && !(info.mode & 0o7022));
}

async function copyFile(source, parent, name, info, destination, target, group, control) {
  // The two sessions share the custody lock but have independent protocol
  // streams. Backpressure bounds memory even for large attachments.
  const bytes = new PassThrough();
  const transfer = new AbortController();
  const read = source.read(parent.id, name, info.ino, current => {
    requireLegacyEntry(current, control);
    requireImport(current.type === 'f' && current.bytes === info.bytes);
  }, async chunk => {
    transfer.signal.throwIfAborted();
    if (!bytes.write(chunk)) await once(bytes, 'drain', { signal: transfer.signal });
  }).then(() => bytes.end(), error => {
    bytes.destroy();
    throw error;
  });
  const write = destination.write(target.id, name, group, 0o660, info.bytes, bytes);
  try {
    await Promise.all([read, write]);
  } finally {
    // Abort a producer waiting for drain if the destination rejected a write.
    transfer.abort();
    bytes.destroy();
    await Promise.allSettled([read, write]);
  }
}

async function copyDirectory(source, parent, path, destination, target, descriptor, budget, depth) {
  const { control, runtime } = descriptor.principals;
  requireLegacyEntry(parent, control);
  const entries = await source.list(parent.id);
  const names = new Set();
  for (const [name, inode] of entries) {
    const relative = `${path}/${name}`;
    if (isLegacyCheckpointPath(relative)) continue;
    backupRelativePath(path === 'storage/app' ? `${relative}/entry` : relative);
    // Backups are portable across case-sensitive and case-insensitive trees.
    const folded = name.toLowerCase();
    requireImport(!names.has(folded));
    names.add(folded);
    const info = await source.stat(parent.id, name, inode);
    requireLegacyEntry(info, control);
    if (info.type === 'd') {
      requireImport(budget.directory(depth));
      const next = await source.dir(parent.id, name, inode);
      const output = await destination.mkdir(target.id, name, runtime.gid, 0o2770);
      await copyDirectory(source, next, relative, destination, output, descriptor, budget, depth + 1);
    } else {
      backupRelativePath(relative);
      requireImport(budget.file(relative));
      await copyFile(source, parent, name, info, destination, target, runtime.gid, control);
    }
  }
  await destination.sync(target.id);
}

// Internal offline import. The operator must retire the old launch authority
// and SQL login before invoking this step, and certify again before first start.
// Import only durable attachment data. Cache and temporary storage are derived.
export async function importLegacyStorage({ descriptor, binary, legacyRoot, legacyUids, operationId }, lock) {
  try {
    const fd = custodyLockDescriptor(lock, descriptor);
    requireImport(admissionState(descriptor) === 'offline');
    requireImport(typeof operationId === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(operationId));
    const { custody_root: custody, runtime_root: runtimeRoot, principals: { control, runtime } } = descriptor;
    requireImport(Array.isArray(legacyUids) && legacyUids.includes(control.uid) &&
      legacyUids.every(uid => Number.isInteger(uid) && uid > 0 && uid < 2 ** 32 - 1));
    assertNoLegacyWriters(descriptor, legacyUids);
    requireImport(![custody, runtimeRoot].some(path => pathsOverlap(legacyRoot, path)));
    for (const path of [legacyRoot, runtimeRoot, custody]) {
      assertPhysicalPath(path, 'directory');
      assertRootPath(dirname(path));
    }
    assertPhysicalPath(binary, 'file');
    assertRootPath(binary, undefined, { file: true });
    // Recover first, in a session of its own: the handles of a large leftover tree
    // do not count against the budget of the copy.
    await withCustodySession(binary, [custody, runtimeRoot], fd, async destination => {
      const [privateRoot, runtimeDirectory] = destination.roots;
      requirePrivateRoot(privateRoot, control);
      requireRuntimeRoot(runtimeDirectory, control, runtime);
      requireImport(!(await destination.list(runtimeDirectory.id)).has('storage'));
      await recoverStagings(destination, privateRoot, descriptor, control, runtime);
    });
    return await withCustodySession(binary, [legacyRoot], fd, async source => {
      const [legacy] = source.roots;
      requirePrivateRoot(legacy, control);
      const storage = await child(source, legacy, 'storage');
      requireLegacyEntry(storage, control);
      const names = await source.list(storage.id);
      for (const name of names.keys()) {
        backupRelativePath(`storage/app/public/${name}`);
        requireImport(name === 'app' || name.toLowerCase() !== 'app');
      }
      const app = await child(source, storage, 'app');
      return withCustodySession(binary, [custody, runtimeRoot], fd, async destination => {
        const [privateRoot, runtimeDirectory] = destination.roots;
        requirePrivateRoot(privateRoot, control);
        requireRuntimeRoot(runtimeDirectory, control, runtime);
        requireImport(!(await destination.list(runtimeDirectory.id)).has('storage'));
        // An interrupted candidate stays private and is recorded before it exists.
        // A retry removes it with its record and never reuses a partial tree.
        const name = `adoption-storage-${operationId}`;
        const recordInode = await recordStaging(destination, privateRoot, descriptor, operationId);
        const staged = await destination.mkdir(privateRoot.id, name, runtime.gid, 0o2770);
        const output = await destination.mkdir(staged.id, 'app', runtime.gid, 0o2770);
        await copyDirectory(source, app, 'storage/app', destination, output, descriptor, restoreTreeBudget(descriptor), 2);
        const expected = await destination.list(output.id);
        for (const directory of ['private', 'public']) {
          requireImport(expected.has(directory));
          await destination.dir(output.id, directory, expected.get(directory));
        }
        for (const path of ['framework/cache/data', 'framework/sessions', 'framework/views', 'logs']) {
          let parent = staged;
          for (const component of path.split('/')) {
            const existing = (await destination.list(parent.id)).get(component);
            parent = existing === undefined
              ? await destination.mkdir(parent.id, component, runtime.gid, 0o2770)
              : await destination.dir(parent.id, component, existing);
          }
        }
        await destination.sync(staged.id);
        await destination.rename(privateRoot.id, name, staged.ino, runtimeDirectory.id, 'storage');
        await destination.remove(privateRoot.id, `${name}.record`, recordInode);
        return Object.freeze({ status: 'storage-imported-offline' });
      });
    });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_storage_uncertain');
  }
}
