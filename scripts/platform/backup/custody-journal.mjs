import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { finished } from 'node:stream/promises';
import { openBackupWorkspace, sealBackup, verifyBackupDetails } from './archive.mjs';
import { backupFailure, backupRelativePath, ownedTree, readOwnedFile } from './files.mjs';
import { isLegacyCheckpointPath } from '../checkpoint-path.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { withCustodySession } from './custody-session.mjs';

const CANDIDATE = 'restore-candidate';
const JOURNAL = 'restore-journal';
const COMMITTED = 'restore-sql-committed';
const PUBLISHED = 'restore-published';
const WORK = 'restore-work';
const EXTRACTED = 'extracted';
const APP_PREFIX = 'storage/app/';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;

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

async function extractTree(session, directory, inventory, workDirectory, rt) {
  for (const [name, entry] of inventory) {
    if (entry instanceof Map) {
      const child = await session.mkdir(directory.id, name, rt.gid, 0o2770);
      await extractTree(session, child, entry, workDirectory, rt);
    } else {
      const { stream } = readOwnedFile(join(workDirectory, ...entry.path.split('/')));
      try { await session.write(directory.id, name, rt.gid, 0o660, entry.bytes, stream); }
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
  requireRecovery(journal?.schema_version === 1 && journal.state === 'prepared' && UUID.test(journal.restore_id) &&
    UUID.test(journal.snapshot_id) && isDeepStrictEqual(journal.destination, {
      installation_id: descriptor.installation_id, path: descriptor.runtime_root + '/storage/app',
      parent_device: storage.dev, parent_inode: storage.ino,
    }) && SHA256.test(journal.publication?.manifest_sha256) &&
    /^\d{1,20}$/.test(journal.publication.candidate_device) && /^[1-9]\d{0,19}$/.test(journal.publication.candidate_inode) &&
    /^[1-9]\d{0,19}$/.test(journal.work_inode));
}

async function removePrivateTree(session, parent, name, ino, ctl, depth = 0) {
  requireRecovery(depth <= 64);
  const info = await session.stat(parent.id, name, ino);
  if (info.type === 'd') {
    checkMetadata(info, 'd', ctl.uid, ctl.gid, 0o700);
    const dir = await session.dir(parent.id, name, ino);
    for (const [entry, inode] of await session.list(dir.id)) {
      await removePrivateTree(session, dir, entry, inode, ctl, depth + 1);
    }
  } else {
    checkMetadata(info, 'f', ctl.uid, ctl.gid, 0o600);
  }
  await session.remove(parent.id, name, ino);
}

function withInstallationCustody(control, lock, operation) {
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
  });
}

export function backupInCustody({ control, key, directory, workDirectory, signal }, lock) {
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
      const stage = async (dir, prefix) => {
        shared(dir, 'd', 0o2770);
        for (const [name, ino] of await session.list(dir.id)) {
          signal?.throwIfAborted();
          const path = prefix + name;
          if (isLegacyCheckpointPath(path)) continue;
          const info = await session.stat(dir.id, name, ino);
          if (info.type === 'd') {
            await stage(await session.dir(dir.id, name, ino), path + '/');
          } else {
            backupRelativePath(path);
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
      await stage(app, APP_PREFIX);
      return await sealBackup({ directory, identity, key, files, signal, beforeCommit: async () => {
        requireRecovery(isDeepStrictEqual(identity, await control.inspect('source')));
      } });
    } finally {
      try { work.cleanup(); } catch { backupFailure('backup_cleanup_required'); }
    }
  });
}

export async function restoreInCustody({ control, key, directory, workDirectory, signal }, lock, checkpoint = () => {}) {
  const descriptor = control.layout.descriptor;
  requireRecovery(workDirectory === join(descriptor.custody_root, WORK));
  const extraction = join(workDirectory, EXTRACTED);
  let workspace;
  try {
    return await withInstallationCustody(control, lock, async (session, storage, ctl, rt) => {
      const [custody] = session.roots;
      let journal = await readRecord(session, JOURNAL);
      let candidate = await openChild(session, custody, CANDIDATE);
      let work = await openChild(session, custody, WORK);
      let manifest;
      let manifestSha256;
      if (!journal) {
        requireRecovery(!candidate && !work);
        const identity = await control.inspect('target');
        work = await session.mkdir(custody.id, WORK, ctl.gid, 0o700);
        try {
          workspace = await openBackupWorkspace({ directory, identity, key, destination: extraction, signal });
        } catch (error) {
          if ((await session.list(work.id)).size === 0) await session.remove(custody.id, WORK, work.ino);
          throw error;
        }
        ({ manifest, manifestSha256 } = workspace);
        candidate = await session.mkdir(custody.id, CANDIDATE, rt.gid, 0o2770);
        const inventory = treeInventory(manifest);
        await extractTree(session, candidate, inventory, extraction, rt);
        await verifyTree(session, candidate, inventory, ctl, rt);
        await session.sync(custody.id);
        journal = {
          schema_version: 1, state: 'prepared', restore_id: randomUUID(), snapshot_id: manifest.snapshot_id, work_inode: work.ino,
          destination: { installation_id: descriptor.installation_id, path: descriptor.runtime_root + '/storage/app',
            parent_device: storage.dev, parent_inode: storage.ino },
          publication: { manifest_sha256: manifestSha256, candidate_device: candidate.dev, candidate_inode: candidate.ino },
        };
        await record(session, JOURNAL, journal);
      }
      validateJournal(journal, descriptor, storage);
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
          if (previous) await removePrivateTree(session, work, EXTRACTED, previous, ctl);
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
      if (work) {
        workspace = undefined;
        await removePrivateTree(session, custody, WORK, work.ino, ctl);
      }
      await control.verifyPublication(...receipt);
      return Object.freeze({ snapshot_id: journal.snapshot_id, restore_id: journal.restore_id,
        file_count: manifest.files.length, status: 'restored-offline' });
    });
  } catch (error) {
    backupFailure('backup_recovery_uncertain', { cleanupRequired: error?.cleanupRequired === true || error?.code === 'backup_cleanup_required' });
  } finally {
    if (workspace) {
      try { workspace.discard(); }
      catch { backupFailure('backup_recovery_uncertain', { cleanupRequired: true }); }
    }
  }
}

export function assertCustodyActivation(control, restoreId, lock) {
  return withInstallationCustody(control, lock, async (session, storage, ctl, rt) => {
    const journal = await readRecord(session, JOURNAL);
    const entries = await session.list(session.roots[0].id);
    requireRecovery(journal && !entries.has(CANDIDATE) && !entries.has(WORK));
    validateJournal(journal, control.layout.descriptor, storage);
    const published = await readRecord(session, PUBLISHED);
    const app = await openChild(session, storage, 'app');
    requireRecovery(journal.restore_id === restoreId && isDeepStrictEqual(published, phaseRecord(journal, 'published')) &&
      matchesCandidate(app, journal.publication));
    checkMetadata(app, 'd', ctl.uid, rt.gid, 0o2770);
    const status = await control.publicationStatus(...receiptArguments(journal));
    requireRecovery(status === 'published' || status === 'activated');
  });
}
