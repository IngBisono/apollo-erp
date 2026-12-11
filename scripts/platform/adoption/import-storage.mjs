import { once } from 'node:events';
import { dirname } from 'node:path';
import { PassThrough } from 'node:stream';
import { admissionState } from '../admission.mjs';
import { FILE_LIMIT, manifestBudget } from '../backup/archive.mjs';
import { backupRelativePath, pathsOverlap } from '../backup/files.mjs';
import { RESTORE_DEPTH_EXTRA, RESTORE_TREE_DIRECTORIES, restoreFits } from '../backup/custody-journal.mjs';
import { ADAPTER_LIMITS, withCustodySession } from '../backup/custody-session.mjs';
import { canonicalComponentMatches, isLegacyCheckpointPath } from '../checkpoint-path.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { assertNoLegacyWriters, assertRootPath } from '../systemd-client.mjs';
import { STAGING_RECORD_LIMIT, parseStagingName, parseStagingRecord } from '../installation-principals.mjs';
import { isProfileError, profileFailure } from '../systemd-profile.mjs';
import { requiredStorageSubdirectories } from './runtime-directories.mjs';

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

const UUID_V4 = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';

// The staging lives in custody under the reserved name `adoption-storage-<id>`,
// and its ownership record `adoption-storage-<id>.record` is written first. The
// principal audit accepts that directory only next to a valid record, and a retry
// removes only what a valid record claims. Before the staging is published, a
// second record `adoption-storage-<id>.published` pins the identity of the tree that
// the rename publishes. After the rename, a completion receipt
// `adoption-storage-<id>.imported` (same identity) is written durably and then the
// two records are removed. The import never removes the receipt: it is the proof of
// the published tree, and only `acknowledgeImport()`, called by the adoption once it
// confirms the whole transition, retires it. A retry of the same attempt that finds
// a record or the receipt and a `storage` of that identity finishes the cleanup and
// succeeds without touching the tree. Entries of the staging have the intermediate
// shapes of the adapter (created ctl:ctl 0700, group applied, final ctl:rt 2770 or 0660).
const stagingShapes = (control, runtime) => [
  { uid: control.uid, gid: runtime.gid, directory: 0o2770, file: 0o660 },
  { uid: control.uid, gid: runtime.gid, directory: 0o2700, file: 0o600 },
  { uid: control.uid, gid: runtime.gid, directory: 0o700, file: 0o600 },
  { uid: control.uid, gid: control.gid, directory: 0o700, file: 0o600 },
];

function stagingRecord(descriptor, operationId, identity, state = identity ? 'published' : 'staging') {
  return { schema_version: 1, state, operation_id: operationId, installation_id: descriptor.installation_id,
    ...(identity ? { device: String(identity.dev), inode: String(identity.ino) } : {}) };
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

// Reads a record of custody after bounding its size, and validates it with the
// definition that the principal audit shares.
async function readStagingRecord(session, custody, control, descriptor, id, state, name, inode) {
  const bounded = info => requireImport(info.type === 'f' && info.uid === control.uid && info.gid === control.gid &&
    info.mode === 0o600 && info.bytes > 0n && info.bytes <= BigInt(STAGING_RECORD_LIMIT));
  // The size is checked by `stat` first, so nothing of an oversized file is requested.
  bounded(await session.stat(custody.id, name, inode));
  const chunks = [];
  await session.read(custody.id, name, inode, bounded, chunk => chunks.push(Buffer.from(chunk)));
  const record = parseStagingRecord(Buffer.concat(chunks), { installationId: descriptor.installation_id, id, state });
  requireImport(record !== undefined);
  return record;
}

// Writes a record under a temporary name and renames it, so a record that exists is whole.
async function writeStagingRecord(session, custody, name, record) {
  const bytes = Buffer.from(JSON.stringify(record));
  requireImport(bytes.length <= STAGING_RECORD_LIMIT);
  const file = await session.write(custody.id, `${name}-stage`, custody.gid, 0o600, bytes.length, [bytes]);
  await session.flush(custody.id, `${name}-stage`, file.ino);
  await session.rename(custody.id, `${name}-stage`, file.ino, custody.id, name);
  return file.ino;
}

async function removeTemporaries(session, custody, control, id, slot) {
  for (const kind of ['record-stage', 'published-stage', 'imported-stage']) {
    if (slot[kind] === undefined) continue;
    const name = `adoption-storage-${id}.${kind}`;
    const info = await session.stat(custody.id, name, slot[kind]);
    requireImport(info.type === 'f' && info.uid === control.uid && info.gid === control.gid && info.mode === 0o600);
    await session.remove(custody.id, name, slot[kind]);
  }
}

// The published tree of an attempt is proven by its receipt before anything else is
// removed. Every step is idempotent and can be repeated after an interruption:
// receipt (if absent), then the record, then the publication record, then the directory.
async function finishPublication(session, custody, descriptor, id, identity, slot) {
  const base = `adoption-storage-${id}`;
  if (slot.imported === undefined) {
    await writeStagingRecord(session, custody, `${base}.imported`, stagingRecord(descriptor, id, identity, 'imported'));
  }
  // Interruption point: receipt written.
  if (slot.record !== undefined) await session.remove(custody.id, `${base}.record`, slot.record);
  // Interruption point: record removed.
  if (slot.published !== undefined) await session.remove(custody.id, `${base}.published`, slot.published);
  // Interruption point: publication record removed.
  await session.sync(custody.id);
}

// A retry removes the staging of any interrupted attempt that has a valid record, by
// descriptors, and then its records. A staging without one is not ours, and nothing
// is removed while any staging has an unknown origin. If `storage` already exists it
// must be the tree that a record or receipt of this attempt pins: the retry then only
// finishes the cleanup and reports `published`. An unacknowledged receipt without
// that storage is never removed here.
async function recoverStagings(session, custody, runtimeDirectory, descriptor, control, runtime, operationId) {
  const found = new Map();
  for (const [name, inode] of await session.list(custody.id)) {
    const parts = parseStagingName(name);
    if (!parts) continue;
    const slot = found.get(parts.id) ?? {};
    slot[parts.kind] = inode;
    found.set(parts.id, slot);
  }
  const proofs = new Map();
  for (const [id, slot] of found) {
    const base = `adoption-storage-${id}`;
    requireImport(slot.directory === undefined || slot.record !== undefined);
    if (slot.record !== undefined) await readStagingRecord(session, custody, control, descriptor, id, 'staging', `${base}.record`, slot.record);
    for (const state of ['published', 'imported']) {
      if (slot[state] === undefined) continue;
      const record = await readStagingRecord(session, custody, control, descriptor, id, state, `${base}.${state}`, slot[state]);
      if (proofs.has(id)) requireImport(proofs.get(id).device === record.device && proofs.get(id).inode === record.inode);
      proofs.set(id, record);
    }
  }
  const storage = (await session.list(runtimeDirectory.id)).get('storage');
  if (storage !== undefined) {
    const info = await session.stat(runtimeDirectory.id, 'storage', storage);
    const proof = proofs.get(operationId);
    requireImport(proof !== undefined && proof.device === info.dev && proof.inode === info.ino && info.type === 'd' &&
      info.uid === control.uid && info.gid === runtime.gid && info.mode === 0o2770 &&
      found.size === 1 && found.get(operationId).directory === undefined);
    // The destination first, as the adapter does: its entry must be durable before any record goes.
    await session.sync(runtimeDirectory.id);
    // Interruption point: destination synced.
    const slot = found.get(operationId);
    await removeTemporaries(session, custody, control, operationId, slot);
    await finishPublication(session, custody, descriptor, operationId, { dev: info.dev, ino: info.ino }, slot);
    return true;
  }
  for (const slot of found.values()) requireImport(slot.imported === undefined);
  for (const [id, slot] of found) {
    const base = `adoption-storage-${id}`;
    await removeTemporaries(session, custody, control, id, slot);
    if (slot.directory !== undefined) {
      await removeOwnedTree(session, custody, base, slot.directory, stagingShapes(control, runtime));
    }
    if (slot.record !== undefined) await session.remove(custody.id, `${base}.record`, slot.record);
    if (slot.published !== undefined) await session.remove(custody.id, `${base}.published`, slot.published);
    await session.sync(custody.id);
  }
  return false;
}

// Called by the adoption once it confirms the whole transition. Retires the receipt of
// the attempt; repeating it, or calling it without a receipt, changes nothing. A receipt
// that does not pin the current `storage` is refused and kept.
export async function acknowledgeImport({ descriptor, binary, operationId }, lock) {
  try {
    const fd = custodyLockDescriptor(lock, descriptor);
    requireImport(admissionState(descriptor) === 'offline');
    requireImport(typeof operationId === 'string' && new RegExp(`^${UUID_V4}$`).test(operationId));
    const { custody_root: custody, runtime_root: runtimeRoot, principals: { control, runtime } } = descriptor;
    for (const path of [runtimeRoot, custody]) {
      assertPhysicalPath(path, 'directory');
      assertRootPath(dirname(path));
    }
    assertPhysicalPath(binary, 'file');
    assertRootPath(binary, undefined, { file: true });
    return await withCustodySession(binary, [custody, runtimeRoot], fd, async session => {
      const [privateRoot, runtimeDirectory] = session.roots;
      requirePrivateRoot(privateRoot, control);
      requireRuntimeRoot(runtimeDirectory, control, runtime);
      const base = `adoption-storage-${operationId}`;
      const entries = await session.list(privateRoot.id);
      const receipt = entries.get(`${base}.imported`);
      if (receipt === undefined) {
        // Nothing of this attempt may remain either, under any reserved name (the staging, the
        // records and every temporary): a leftover means an unfinished import.
        requireImport(![...entries.keys()].some(name => parseStagingName(name)?.id === operationId));
        await session.sync(privateRoot.id);
        return Object.freeze({ status: 'import-acknowledged' });
      }
      const proof = await readStagingRecord(session, privateRoot, control, descriptor, operationId, 'imported', `${base}.imported`, receipt);
      const storage = (await session.list(runtimeDirectory.id)).get('storage');
      requireImport(storage !== undefined);
      const info = await session.stat(runtimeDirectory.id, 'storage', storage);
      requireImport(info.type === 'd' && proof.device === info.dev && proof.inode === info.ino);
      await session.sync(runtimeDirectory.id);
      // Leftovers of the attempt go first, the receipt last.
      for (const kind of ['record', 'published']) {
        if (entries.has(`${base}.${kind}`)) await session.remove(privateRoot.id, `${base}.${kind}`, entries.get(`${base}.${kind}`));
      }
      await session.remove(privateRoot.id, `${base}.imported`, receipt);
      // Interruption point: receipt removed.
      await session.sync(privateRoot.id);
      return Object.freeze({ status: 'import-acknowledged' });
    });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_storage_uncertain');
  }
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
  const reservedComponent = path.toLowerCase() === 'storage/app'
    ? 'private'
    : path.toLowerCase() === 'storage/app/private' ? 'checkpoints' : undefined;
  if (reservedComponent !== undefined && !(reservedComponent === 'checkpoints' && entries.has('checkpoints'))) {
    await canonicalComponentMatches(source, parent.id, entries, reservedComponent, requireImport);
  }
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
    // A retry cut off after the rename recognizes its own published tree and only finishes.
    const alreadyPublished = await withCustodySession(binary, [custody, runtimeRoot], fd, async destination => {
      const [privateRoot, runtimeDirectory] = destination.roots;
      requirePrivateRoot(privateRoot, control);
      requireRuntimeRoot(runtimeDirectory, control, runtime);
      return recoverStagings(destination, privateRoot, runtimeDirectory, descriptor, control, runtime, operationId);
    });
    if (alreadyPublished) return Object.freeze({ status: 'storage-imported-offline' });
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
        const recordInode = await writeStagingRecord(destination, privateRoot, `${name}.record`,
          stagingRecord(descriptor, operationId));
        const staged = await destination.mkdir(privateRoot.id, name, runtime.gid, 0o2770);
        const output = await destination.mkdir(staged.id, 'app', runtime.gid, 0o2770);
        await copyDirectory(source, app, 'storage/app', destination, output, descriptor, restoreTreeBudget(descriptor), 2);
        const expected = await destination.list(output.id);
        for (const directory of ['private', 'public']) {
          requireImport(expected.has(directory));
          await destination.dir(output.id, directory, expected.get(directory));
        }
        for (const path of requiredStorageSubdirectories()) {
          if (path === 'app/private' || path === 'app/public') continue;
          let parent = staged;
          for (const component of path.split('/')) {
            const existing = (await destination.list(parent.id)).get(component);
            parent = existing === undefined
              ? await destination.mkdir(parent.id, component, runtime.gid, 0o2770)
              : await destination.dir(parent.id, component, existing);
          }
        }
        await destination.sync(staged.id);
        // Pin the identity of the tree before it is published.
        const publishedInode = await writeStagingRecord(destination, privateRoot, `${name}.published`,
          stagingRecord(descriptor, operationId, staged));
        await destination.rename(privateRoot.id, name, staged.ino, runtimeDirectory.id, 'storage');
        // Interruption point: storage published.
        await finishPublication(destination, privateRoot, descriptor, operationId, staged,
          { record: recordInode, published: publishedInode });
        return Object.freeze({ status: 'storage-imported-offline' });
      });
    });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_storage_uncertain');
  }
}
