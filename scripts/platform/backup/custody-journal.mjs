import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { finished } from 'node:stream/promises';
import { openBackupWorkspace, sealBackup, verifyBackupDetails } from './archive.mjs';
import { backupFailure, backupRelativePath, ownedTree, physicalFile, readOwnedFile } from './files.mjs';
import { MAX_ABSOLUTE_PATH, assertPhysicalPath } from '../deployment-descriptor.mjs';
import { isLegacyCheckpointPath } from '../checkpoint-path.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { ADAPTER_LIMITS, withCustodySession } from './custody-session.mjs';

const CANDIDATE = 'restore-candidate';
const JOURNAL = 'restore-journal';
const COMMITTED = 'restore-sql-committed';
const PUBLISHED = 'restore-published';
// Ownership of the staging, recorded before either staging directory exists.
const STAGING = 'restore-staging';
const WORK = 'restore-work';
const EXTRACTED = 'extracted';
const APP_PREFIX = 'storage/app/';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const TEMPORARY = /^restore-journal-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const RETIRED = 'restore-retired-';

// A restore walks the tree below three different anchors, and each has to fit the
// adapter: the published tree (`storage/app/...`, the path of the backup itself),
// the candidate (`restore-candidate/...`) and the private extraction that is
// removed at the end (`restore-work/extracted/storage/app/...`). A backup that
// the restore could not recreate is refused when it is created.
export const RESTORE_PATH_EXTRA = Math.max(
  Buffer.byteLength(CANDIDATE + '/') - Buffer.byteLength(APP_PREFIX),
  Buffer.byteLength(WORK + '/' + EXTRACTED + '/'));
// The extraction sits two levels deeper than `storage/app`.
export const RESTORE_DEPTH_EXTRA = 2;
// The extraction is also written with the paths of the control plane, which
// accepts at most MAX_ABSOLUTE_PATH characters: custody_root/restore-work/extracted/<path>.
export function restoreFits(descriptor, path) {
  return Buffer.byteLength(path) + RESTORE_PATH_EXTRA <= ADAPTER_LIMITS.pathBytes &&
    descriptor.custody_root.length + 1 + (WORK + '/' + EXTRACTED + '/').length + path.length <= MAX_ABSOLUTE_PATH;
}
// A session registers the tree at most three times: a fresh restore by the
// extraction, the published tree and (later, in a session of its own) the removal of
// the private extraction; a resumed one by the removal of the previous extraction,
// the candidate and the published tree. Verification of the candidate reuses the
// handles of the extraction. Some are held back for the fixed directories.
export const RESTORE_TREE_DIRECTORIES = Math.floor((ADAPTER_LIMITS.directories - 100) / 3);

function requireRecovery(condition) {
  if (!condition) backupFailure('backup_recovery_uncertain');
}

function checkMetadata(info, type, uid, gid, mode) {
  requireRecovery(info.type === type && info.uid === uid && info.gid === gid && info.mode === mode);
}

function treeInventory(manifest) {
  const root = new Map([['private', new Map()], ['public', new Map()]]);
  for (const file of manifest.files) {
    if (file.path === 'database.dump') continue;
    const names = file.path.slice(APP_PREFIX.length).split('/');
    const leaf = names.pop();
    let current = root;
    for (const name of names) {
      if (!current.has(name)) current.set(name, new Map());
      current = current.get(name);
      requireRecovery(current instanceof Map);
    }
    requireRecovery(!current.has(leaf));
    current.set(leaf, file);
  }
  return root;
}

async function openChild(session, parent, name, entries) {
  const ino = (entries ?? await session.list(parent.id)).get(name);
  return ino ? session.dir(parent.id, name, ino) : undefined;
}

async function readRecord(session, name) {
  const [custody] = session.roots;
  const ino = (await session.list(custody.id)).get(name);
  if (!ino) return undefined;
  const bytes = [];
  await session.read(custody.id, name, ino, info => {
    checkMetadata(info, 'f', custody.uid, custody.gid, 0o600);
    requireRecovery(info.bytes > 0n && info.bytes <= 4096n);
  }, chunk => bytes.push(chunk));
  return JSON.parse(Buffer.concat(bytes).toString('utf8'));
}

async function record(session, name, value) {
  const [custody] = session.roots;
  const temporary = 'restore-journal-' + randomUUID();
  const bytes = Buffer.from(JSON.stringify(value));
  const file = await session.write(custody.id, temporary, custody.gid, 0o600, bytes.length, [bytes]);
  await session.rename(custody.id, temporary, file.ino, custody.id, name);
}

async function verifyTree(session, directory, inventory, ctl, rt) {
  checkMetadata(directory, 'd', ctl.uid, rt.gid, 0o2770);
  const entries = await session.list(directory.id);
  requireRecovery(entries.size === inventory.size);
  for (const [name, expected] of inventory) {
    requireRecovery(entries.has(name));
    if (expected instanceof Map) {
      await verifyTree(session, await openChild(session, directory, name, entries), expected, ctl, rt);
    } else {
      const hash = createHash('sha256');
      await session.read(directory.id, name, entries.get(name), info => {
        checkMetadata(info, 'f', ctl.uid, rt.gid, 0o660);
        requireRecovery(info.bytes === BigInt(expected.bytes));
      }, chunk => hash.update(chunk));
      requireRecovery(hash.digest('hex') === expected.sha256);
    }
  }
}

// The adapter creates an entry as ctl:ctl 0700/0600 and applies the final owner and
// mode only after it has copied the bytes, so an interruption in between leaves one
// entry of the intermediate shape. `mid-write` marks that window for the tests.
async function* beforeBytes(stream, checkpoint) {
  await checkpoint('mid-write');
  yield* stream;
}

async function extractTree(session, directory, inventory, workDirectory, rt, checkpoint) {
  for (const [name, entry] of inventory) {
    if (entry instanceof Map) {
      const child = await session.mkdir(directory.id, name, rt.gid, 0o2770);
      await extractTree(session, child, entry, workDirectory, rt, checkpoint);
    } else {
      const { stream } = readOwnedFile(join(workDirectory, ...entry.path.split('/')));
      try { await session.write(directory.id, name, rt.gid, 0o660, entry.bytes, beforeBytes(stream, checkpoint)); }
      finally { stream.destroy(); }
    }
  }
  await session.sync(directory.id);
}

async function checkSkeleton(session, app, ctl, rt, allowPartial = false) {
  checkMetadata(app, 'd', ctl.uid, rt.gid, 0o2770);
  const entries = await session.list(app.id);
  requireRecovery((allowPartial || entries.size === 2) && [...entries.keys()].every(name => name === 'private' || name === 'public'));
  for (const [name, ino] of entries) {
    const child = await session.dir(app.id, name, ino);
    checkMetadata(child, 'd', ctl.uid, rt.gid, 0o2770);
    requireRecovery((await session.list(child.id)).size === 0);
  }
  return entries;
}

async function removeSkeleton(session, storage, app, ctl, rt) {
  const entries = await checkSkeleton(session, app, ctl, rt, true);
  for (const [name, ino] of entries) await session.remove(app.id, name, ino);
  await session.remove(storage.id, 'app', app.ino);
}

function matchesCandidate(info, binding) {
  return info?.dev === binding.candidate_device && info.ino === binding.candidate_inode;
}

function receiptArguments(journal) {
  return [journal.restore_id, journal.snapshot_id, journal.publication];
}

function phaseRecord(journal, state) {
  return { schema_version: 1, restore_id: journal.restore_id, state };
}

function validateJournal(journal, descriptor, storage) {
  requireRecovery(journal?.schema_version === 1 && journal.state === 'prepared' && UUID.test(journal.restore_id) && UUID.test(journal.attempt_id) &&
    UUID.test(journal.snapshot_id) && isDeepStrictEqual(journal.destination, {
      installation_id: descriptor.installation_id, path: descriptor.runtime_root + '/storage/app',
      parent_device: storage.dev, parent_inode: storage.ino,
    }) && SHA256.test(journal.publication?.manifest_sha256) &&
    /^\d{1,20}$/.test(journal.publication.candidate_device) && /^[1-9]\d{0,19}$/.test(journal.publication.candidate_inode) &&
    /^[1-9]\d{0,19}$/.test(journal.work_inode));
}

// Removes a tree after checking every entry against the exact shape this controller
// gives it: the private extraction (ctl:ctl 0700/0600) or the candidate (ctl:rt
// 2770/0660). Anything else is not ours to remove.
const privateShape = ctl => [{ uid: ctl.uid, gid: ctl.gid, directory: 0o700, file: 0o600 }];
// The adapter creates an entry of the candidate with mode 0700/0600 and applies the
// final ctl:rt 2770/0660 only after it has copied the bytes. Until then the entry
// has the group of its parent (rt below the setgid candidate, with the setgid bit
// on a directory; ctl for the candidate itself, created in custody), so a staging
// interrupted mid-copy holds an entry of one of these shapes. `apply_metadata`
// changes the group (fchown) and then the mode (fchmod), and only the candidate
// itself changes group: between both it is ctl:rt 0700. Every other entry already
// has group rt (a file or directory below the setgid candidate), so fchown changes
// nothing and the list is complete: created, group applied, final.
const candidateShape = (ctl, rt) => [
  { uid: ctl.uid, gid: rt.gid, directory: 0o2770, file: 0o660 },
  { uid: ctl.uid, gid: rt.gid, directory: 0o2700, file: 0o600 },
  { uid: ctl.uid, gid: rt.gid, directory: 0o700, file: 0o600 },
  { uid: ctl.uid, gid: ctl.gid, directory: 0o700, file: 0o600 },
];

async function removeOwnedTree(session, parent, name, ino, shapes, depth = 0) {
  requireRecovery(depth < ADAPTER_LIMITS.depth);
  const info = await session.stat(parent.id, name, ino);
  const directory = info.type === 'd';
  requireRecovery(shapes.some(shape => info.uid === shape.uid && info.gid === shape.gid &&
    info.mode === (directory ? shape.directory : shape.file)));
  if (directory) {
    const dir = await session.dir(parent.id, name, ino);
    for (const [entry, inode] of await session.list(dir.id)) {
      await removeOwnedTree(session, dir, entry, inode, shapes, depth + 1);
    }
  }
  await session.remove(parent.id, name, ino);
}

async function removeRecord(session, custody, name, ino) {
  checkMetadata(await session.stat(custody.id, name, ino), 'f', custody.uid, custody.gid, 0o600);
  await session.remove(custody.id, name, ino);
}

// Temporaries of `record` left by a controller that died between the write and the
// rename. They carry this controller's prefix, so they are removed under the lock.
async function removeTemporaries(session, custody) {
  let removed = false;
  for (const [name, ino] of await session.list(custody.id)) {
    if (!TEMPORARY.test(name)) continue;
    await removeRecord(session, custody, name, ino);
    removed = true;
  }
  if (removed) await session.sync(custody.id);
}

async function readStaging(session, descriptor) {
  const intent = await readRecord(session, STAGING);
  if (intent !== undefined) {
    requireRecovery(isDeepStrictEqual(Object.keys(intent).sort(), ['attempt_id', 'installation_id', 'schema_version', 'state']) &&
      intent.schema_version === 1 && intent.state === 'staging' && UUID.test(intent.attempt_id) &&
      intent.installation_id === descriptor.installation_id);
  }
  return intent;
}

// The intent leaves with the journal that supersedes it, or with the staging it
// described. Removing it is the last step of any cleanup.
async function dropStaging(session, custody) {
  const ino = (await session.list(custody.id)).get(STAGING);
  if (!ino) return;
  checkMetadata(await session.stat(custody.id, STAGING, ino), 'f', custody.uid, custody.gid, 0o600);
  await session.remove(custody.id, STAGING, ino);
  await session.sync(custody.id);
}

// Without a journal no SQL restore can have started, so the staging is disposable,
// but only when it provably belongs to an interrupted attempt of this controller:
// the intent is written under the custody lock before either directory is created.
// A staging directory with no intent has an unknown origin and is refused.
async function recoverStaging(session, custody, ctl, rt, descriptor) {
  const intent = await readStaging(session, descriptor);
  const entries = await session.list(custody.id);
  const work = entries.get(WORK);
  const candidate = entries.get(CANDIDATE);
  if (!intent) {
    requireRecovery(!work && !candidate);
    return;
  }
  if (candidate) await removeOwnedTree(session, custody, CANDIDATE, candidate, candidateShape(ctl, rt));
  if (work) await removeOwnedTree(session, custody, WORK, work, privateShape(ctl));
  await dropStaging(session, custody);
}

// ADR-0027: after the activation the journal has done its job. Its three records
// leave custody and a `restore-retired-<restore_id>` audit record, written first
// and only once the receipt is activated, stays as the trace. The journal goes
// first among the three, so a restore that finds the audit record can finish an
// interrupted retirement and an orphan phase record can never meet a new journal.
const retiredName = restoreId => RETIRED + restoreId;

async function retireRecords(session, custody) {
  const entries = await session.list(custody.id);
  for (const name of [JOURNAL, PUBLISHED, COMMITTED]) {
    const ino = entries.get(name);
    if (ino) await removeRecord(session, custody, name, ino);
  }
  await session.sync(custody.id);
}

// Phase records without a journal are the remains of a retirement that was interrupted.
async function removeOrphanRecords(session, custody) {
  const entries = await session.list(custody.id);
  requireRecovery(!entries.has(JOURNAL));
  for (const name of [PUBLISHED, COMMITTED]) {
    const ino = entries.get(name);
    if (!ino) continue;
    const orphan = await readRecord(session, name);
    requireRecovery(orphan?.schema_version === 1 && UUID.test(orphan.restore_id) && entries.has(retiredName(orphan.restore_id)));
    await removeRecord(session, custody, name, ino);
  }
}

// Inputs that decide the outcome before anything is stopped or written.
export function assertRestoreRequest({ control, directory, workDirectory }) {
  const descriptor = control.layout.descriptor;
  if (typeof descriptor.custody_root !== 'string' || workDirectory !== join(descriptor.custody_root, WORK)) backupFailure();
  assertPhysicalPath(directory, 'directory');
  physicalFile(join(directory, 'manifest.bin'));
}

function withInstallationCustody(control, lock, operation, commandMs) {
  const d = control.layout.descriptor;
  return withCustodySession(control.custodyBinary, [d.custody_root, d.runtime_root], custodyLockDescriptor(lock, d), async session => {
    const [custody, runtime] = session.roots;
    const { control: ctl, runtime: rt } = d.principals;
    checkMetadata(custody, 'd', ctl.uid, ctl.gid, 0o700);
    checkMetadata(runtime, 'd', ctl.uid, rt.gid, 0o750);
    const storage = await openChild(session, runtime, 'storage');
    requireRecovery(storage && storage.dev === custody.dev);
    checkMetadata(storage, 'd', ctl.uid, rt.gid, 0o2770);
    return operation(session, storage, ctl, rt);
  }, { commandMs });
}

// `custodyDeadlineMs` shortens the per-command deadline of the adapter session.
export function backupInCustody({ control, key, directory, workDirectory, signal, custodyDeadlineMs }, lock) {
  return withInstallationCustody(control, lock, async (session, storage, ctl, rt) => {
    const identity = await control.inspect('source');
    const work = ownedTree(workDirectory);
    try {
      const dump = work.file('database.dump');
      await control.dump(dump.stream);
      const files = [{ path: 'database.dump', source: dump.path }];
      const shared = (info, type, mode) => {
        requireRecovery(info.uid === ctl.uid || info.uid === rt.uid);
        checkMetadata(info, type, info.uid, rt.gid, mode);
      };
      let directories = 0;
      const stage = async (dir, prefix, depth) => {
        shared(dir, 'd', 0o2770);
        for (const [name, ino] of await session.list(dir.id)) {
          signal?.throwIfAborted();
          const path = prefix + name;
          if (isLegacyCheckpointPath(path)) continue;
          const info = await session.stat(dir.id, name, ino);
          if (info.type === 'd') {
            // Refuse the backup that the restore could not rebuild within the adapter budget.
            if (++directories > RESTORE_TREE_DIRECTORIES || depth + 1 + RESTORE_DEPTH_EXTRA > ADAPTER_LIMITS.depth) backupFailure();
            await stage(await session.dir(dir.id, name, ino), path + '/', depth + 1);
          } else {
            backupRelativePath(path);
            if (!restoreFits(control.layout.descriptor, path)) backupFailure();
            requireRecovery(files.length < 10000);
            const output = work.file('attachment-' + files.length);
            const done = finished(output.stream);
            done.catch(() => {});
            try {
              await session.read(dir.id, name, ino, metadata => shared(metadata, 'f', 0o660),
                chunk => new Promise((resolve, reject) => output.stream.write(chunk, error => error ? reject(error) : resolve())));
              output.stream.end();
              await done;
            } finally {
              output.stream.destroy();
              await done.catch(() => {});
            }
            files.push({ path, source: output.path });
          }
        }
      };
      const app = await openChild(session, storage, 'app');
      requireRecovery(app);
      await stage(app, APP_PREFIX, 2);
      return await sealBackup({ directory, identity, key, files, signal, beforeCommit: async () => {
        requireRecovery(isDeepStrictEqual(identity, await control.inspect('source')));
      } });
    } finally {
      try { work.cleanup(); } catch { backupFailure('backup_cleanup_required'); }
    }
  }, custodyDeadlineMs);
}

// `retain` records the offline reason once the archive opens, before candidate
// creation. A rejected fresh destination can release this call's temporary marker.
export async function restoreInCustody({ control, key, directory, workDirectory, signal }, lock, checkpoint = () => {}, retain, releaseRejectedDestination) {
  const descriptor = control.layout.descriptor;
  requireRecovery(workDirectory === join(descriptor.custody_root, WORK));
  const extraction = join(workDirectory, EXTRACTED);
  let workspace;
  try {
    // Cleaning abandoned staging registers the old candidate and extraction trees.
    // Release their handles before building and publishing the next candidate.
    await withInstallationCustody(control, lock, async (session, storage, ctl, rt) => {
      const [custody] = session.roots;
      await removeTemporaries(session, custody);
      const journal = await readRecord(session, JOURNAL);
      if (journal) {
        validateJournal(journal, descriptor, storage);
        if (!(await session.list(custody.id)).has(retiredName(journal.restore_id))) return;
        await retireRecords(session, custody);
      } else {
        await removeOrphanRecords(session, custody);
      }
      await recoverStaging(session, custody, ctl, rt, descriptor);
    });
    const finished = await withInstallationCustody(control, lock, async (session, storage, ctl, rt) => {
      const [custody] = session.roots;
      let journal = await readRecord(session, JOURNAL);
      let candidate = await openChild(session, custody, CANDIDATE);
      let work = await openChild(session, custody, WORK);
      let manifest;
      let manifestSha256;
      if (!journal) {
        try {
          const destination = await openChild(session, storage, 'app');
          if (destination) await checkSkeleton(session, destination, ctl, rt);
        } catch (error) {
          releaseRejectedDestination();
          throw error;
        }
        const identity = await control.inspect('target');
        const attempt = randomUUID();
        await record(session, STAGING, { schema_version: 1, state: 'staging', attempt_id: attempt,
          installation_id: descriptor.installation_id });
        work = await session.mkdir(custody.id, WORK, ctl.gid, 0o700);
        await checkpoint('after-work-create');
        try {
          workspace = await openBackupWorkspace({ directory, identity, key, destination: extraction, signal });
        } catch (error) {
          if ((await session.list(work.id)).size === 0) {
            await session.remove(custody.id, WORK, work.ino);
            await dropStaging(session, custody);
          }
          throw error;
        }
        // The archive opened, so this attempt is a restore: from here its reason is persistent.
        retain();
        ({ manifest, manifestSha256 } = workspace);
        candidate = await session.mkdir(custody.id, CANDIDATE, rt.gid, 0o2770);
        await checkpoint('after-candidate-create');
        const inventory = treeInventory(manifest);
        await extractTree(session, candidate, inventory, extraction, rt, checkpoint);
        await verifyTree(session, candidate, inventory, ctl, rt);
        await session.sync(custody.id);
        await checkpoint('before-journal');
        journal = {
          schema_version: 1, state: 'prepared', attempt_id: attempt, restore_id: randomUUID(), snapshot_id: manifest.snapshot_id, work_inode: work.ino,
          destination: { installation_id: descriptor.installation_id, path: descriptor.runtime_root + '/storage/app',
            parent_device: storage.dev, parent_inode: storage.ino },
          publication: { manifest_sha256: manifestSha256, candidate_device: candidate.dev, candidate_inode: candidate.ino },
        };
        await record(session, JOURNAL, journal);
        await checkpoint('after-journal');
      }
      validateJournal(journal, descriptor, storage);
      // The journal supersedes the staging intent, also after an interruption between
      // both. The intent that survives must be the one the journal came from.
      const intent = await readStaging(session, descriptor);
      if (intent) {
        requireRecovery(intent.attempt_id === journal.attempt_id);
        await dropStaging(session, custody);
      }
      retain();
      if (work) {
        checkMetadata(work, 'd', ctl.uid, ctl.gid, 0o700);
        requireRecovery(work.ino === journal.work_inode);
      }
      const receipt = receiptArguments(journal);
      // Only a verified empty database may re-enter pg_restore.
      let status;
      try { status = await control.publicationStatus(...receipt); }
      catch {
        requireRecovery(!await readRecord(session, COMMITTED) && !await readRecord(session, PUBLISHED));
        const identity = await control.inspect('target');
        requireRecovery(matchesCandidate(candidate, journal.publication));
        requireRecovery(work);
        if (!workspace) {
          const previous = (await session.list(work.id)).get(EXTRACTED);
          if (previous) await removeOwnedTree(session, work, EXTRACTED, previous, privateShape(ctl));
          workspace = await openBackupWorkspace({ directory, identity, key, destination: extraction, signal });
        }
        ({ manifest, manifestSha256 } = workspace);
        requireRecovery(manifest.snapshot_id === journal.snapshot_id && manifestSha256 === journal.publication.manifest_sha256);
        await verifyTree(session, candidate, treeInventory(manifest), ctl, rt);
        const initialApp = await openChild(session, storage, 'app');
        if (initialApp) await checkSkeleton(session, initialApp, ctl, rt);
        signal?.throwIfAborted();
        await session.sync(custody.id);
        await control.restore(join(extraction, 'database.dump'), ...receipt);
        await checkpoint('after-sql-commit');
        status = await control.publicationStatus(...receipt);
      }
      requireRecovery(status === 'pending-publication' || status === 'published');
      const identity = await control.inspect('source');
      if (!manifest) ({ manifest, manifestSha256 } = await verifyBackupDetails({ directory, identity, key, signal }));
      requireRecovery(isDeepStrictEqual(manifest.identity, identity) && manifest.snapshot_id === journal.snapshot_id &&
        manifestSha256 === journal.publication.manifest_sha256);
      const inventory = treeInventory(manifest);
      const committed = await readRecord(session, COMMITTED);
      const committedRecord = phaseRecord(journal, 'sql_committed');
      if (committed) requireRecovery(isDeepStrictEqual(committed, committedRecord));
      else await record(session, COMMITTED, committedRecord);
      let app = await openChild(session, storage, 'app');
      if (candidate) {
        requireRecovery(status === 'pending-publication' && matchesCandidate(candidate, journal.publication) &&
          !matchesCandidate(app, journal.publication) && !await readRecord(session, PUBLISHED));
        await verifyTree(session, candidate, inventory, ctl, rt);
        if (app) await removeSkeleton(session, storage, app, ctl, rt);
        await session.publish(custody.id, CANDIDATE, candidate.ino, storage.id, 'app');
        await checkpoint('after-rename');
        app = await openChild(session, storage, 'app');
      }
      requireRecovery(matchesCandidate(app, journal.publication));
      await verifyTree(session, app, inventory, ctl, rt);
      await checkpoint('before-parent-sync');
      await session.sync(storage.id);
      await session.sync(custody.id);
      const published = await readRecord(session, PUBLISHED);
      const publishedRecord = phaseRecord(journal, 'published');
      if (published) requireRecovery(isDeepStrictEqual(published, publishedRecord));
      else await record(session, PUBLISHED, publishedRecord);
      return { receipt, workInode: work?.ino, result: Object.freeze({ snapshot_id: journal.snapshot_id, restore_id: journal.restore_id,
        file_count: manifest.files.length, status: 'restored-offline' }) };
    });
    // The adapter bounds the directory handles of a session, and the removal of the
    // extraction registers the whole tree again, so it gets a session of its own.
    if (finished.workInode) {
      workspace = undefined;
      await withInstallationCustody(control, lock, async (session, _storage, ctl) => {
        const [custody] = session.roots;
        await removeOwnedTree(session, custody, WORK, finished.workInode, privateShape(ctl));
        await session.sync(custody.id);
      });
    }
    await control.verifyPublication(...finished.receipt);
    return finished.result;
  } catch (error) {
    backupFailure('backup_recovery_uncertain', { cleanupRequired: error?.cleanupRequired === true || error?.code === 'backup_cleanup_required' });
  } finally {
    if (workspace) {
      try { workspace.discard(); }
      catch { backupFailure('backup_recovery_uncertain', { cleanupRequired: true }); }
    }
  }
}

// Returns 'published' or 'activated' (the receipt, to be activated or already so) or
// 'retired' when the activation and the retirement of its journal both finished.
export function assertCustodyActivation(control, restoreId, lock) {
  return withInstallationCustody(control, lock, async (session, storage, ctl, rt) => {
    const journal = await readRecord(session, JOURNAL);
    const entries = await session.list(session.roots[0].id);
    if (!journal && UUID.test(restoreId) && entries.has(retiredName(restoreId))) {
      requireRecovery(!entries.has(CANDIDATE) && !entries.has(WORK) && !entries.has(STAGING));
      return 'retired';
    }
    requireRecovery(journal && !entries.has(CANDIDATE) && !entries.has(WORK) && !entries.has(STAGING));
    validateJournal(journal, control.layout.descriptor, storage);
    const published = await readRecord(session, PUBLISHED);
    const app = await openChild(session, storage, 'app');
    requireRecovery(journal.restore_id === restoreId && isDeepStrictEqual(published, phaseRecord(journal, 'published')) &&
      matchesCandidate(app, journal.publication));
    checkMetadata(app, 'd', ctl.uid, rt.gid, 0o2770);
    const status = await control.publicationStatus(...receiptArguments(journal));
    requireRecovery(status === 'published' || status === 'activated');
    return status;
  });
}

// Read the journal and retirement state under the admission lock before stopping services.
export function custodyActivationRequest(control, restoreId, lock) {
  return withInstallationCustody(control, lock, async session => {
    const retirement = UUID.test(restoreId) ? await readRecord(session, retiredName(restoreId)) : undefined;
    const retiredIdMatches = retirement?.schema_version === 1 && retirement.restore_id === restoreId && retirement.state === 'retired';
    const journal = await readRecord(session, JOURNAL);
    const entries = await session.list(session.roots[0].id);
    return {
      known: journal?.restore_id === restoreId || retiredIdMatches,
      retired: retiredIdMatches && ![JOURNAL, PUBLISHED, COMMITTED, STAGING, CANDIDATE, WORK].some(name => entries.has(name)),
    };
  });
}

// Once the receipt is activated: audit record first, then the records of the journal.
// Idempotent, so an interrupted retirement is finished by the next call.
export function retireCustodyJournal(control, restoreId, lock) {
  return withInstallationCustody(control, lock, async (session, storage) => {
    const [custody] = session.roots;
    const journal = await readRecord(session, JOURNAL);
    if (!journal) {
      requireRecovery((await session.list(custody.id)).has(retiredName(restoreId)));
      await retireRecords(session, custody);
      return;
    }
    validateJournal(journal, control.layout.descriptor, storage);
    requireRecovery(journal.restore_id === restoreId);
    requireRecovery(await control.publicationStatus(...receiptArguments(journal)) === 'activated');
    if (!(await session.list(custody.id)).has(retiredName(restoreId))) {
      await record(session, retiredName(restoreId), { schema_version: 1, restore_id: restoreId, snapshot_id: journal.snapshot_id,
        attempt_id: journal.attempt_id, state: 'retired' });
    }
    await retireRecords(session, custody);
  });
}
