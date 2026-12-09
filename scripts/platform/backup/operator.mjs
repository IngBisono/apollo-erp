import { lstatSync, readdirSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { root } from '../../core/runtime.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { isLegacyCheckpointPath } from '../checkpoint-path.mjs';
import { openBackupWorkspace, sealBackup } from './archive.mjs';
import { backupFailure, backupRelativePath, ownedTree, pathsOverlap, physicalFile, readOwnedFile, unchangedFile } from './files.mjs';
import { runUnderExclusion } from '../systemd-client.mjs';
import { admissionState, openAdmission } from '../admission.mjs';
import { assertCustodyActivation, assertRestoreRequest, backupInCustody, custodyActivationRequest, restoreInCustody, retireCustodyJournal } from './custody-journal.mjs';

const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const RESTORE_ID = { test: value => typeof value === 'string' && UUID_V4.test(value) };

function separated(path, control) {
  if (pathsOverlap(root, path) || pathsOverlap(control.layout.descriptor.runtime_root, path)) backupFailure();
}
function storageFiles(control) {
  const app = join(control.layout.storageRoot, 'app'); const result = [];
  const visit = directory => {
    assertPhysicalPath(directory, 'directory');
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const name = `storage/app/${relative(app, path).split(sep).join('/')}`;
      if (isLegacyCheckpointPath(name)) continue;
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) {
        backupRelativePath(name); result.push({ path: name, source: path, before: physicalFile(path) });
        if (result.length > 9999) backupFailure();
      } else backupFailure();
    }
  };
  visit(app); return result.sort((a, b) => a.path < b.path ? -1 : 1);
}
function sameIdentity(first, second) {
  if (JSON.stringify(first) !== JSON.stringify(second)) backupFailure();
}

export async function backupOperator({ control, key, directory, workDirectory, signal, custodyDeadlineMs }) {
  let work;
  try {
    signal?.throwIfAborted(); separated(directory, control); separated(workDirectory, control);
    if (pathsOverlap(directory, workDirectory)) backupFailure();
    const d = control.layout.descriptor;
    if (d.custody_root) {
      // The SQL probe needs the writers gone, so the verdict is read after the stop.
      return await runUnderExclusion(d, lock => backupInCustody({ control, key, directory, workDirectory, signal, custodyDeadlineMs }, lock),
        { verdictAfterStop: () => control.pendingActivation() });
    }
    const identity = await control.inspect('source');
    const files = storageFiles(control);
    work = ownedTree(workDirectory);
    const dump = work.file('database.dump'); await control.dump(dump.stream);
    const result = await sealBackup({ directory, identity, key, signal,
      files: [{ path: 'database.dump', source: dump.path }, ...files.map(({ path, source }) => ({ path, source }))],
      beforeCommit: async () => {
        sameIdentity(identity, await control.inspect('source'));
        const current = storageFiles(control);
        if (current.map(file => file.path).join('\0') !== files.map(file => file.path).join('\0')) backupFailure();
        for (const file of files) unchangedFile(file.source, file.before);
      },
    });
    return result;
  } catch (error) { backupFailure(error?.name === 'OperatorBackupError' ? error.code : undefined); }
  finally { if (work) { try { work.cleanup(); } catch { backupFailure('backup_cleanup_required'); } } }
}

export async function restoreOperator({ control, key, directory, workDirectory, signal }, checkpoint) {
  let workspace; let target; let restoreStarted = false; let committed = false; let uncertain = false;
  try {
    signal?.throwIfAborted(); separated(directory, control); separated(workDirectory, control);
    if (pathsOverlap(directory, workDirectory)) backupFailure();
    const d = control.layout.descriptor;
    if (d.custody_root) {
      // A request that is wrong on its face is rejected before units stop or a marker is written.
      assertRestoreRequest({ control, directory, workDirectory });
      return await runUnderExclusion(d, (lock, retain, closedHere) => restoreInCustody({
        control, key, directory, workDirectory, signal,
      }, lock, checkpoint, retain, () => {
        if (closedHere) openAdmission(d, lock);
      }),
        { recoverOffline: true, keepClosed: true });
    }
    const runtimeRoot = control.layout.descriptor.runtime_root;
    assertPhysicalPath(runtimeRoot, 'directory');
    if (process.geteuid && lstatSync(runtimeRoot).uid !== process.geteuid()) backupFailure();
    const identity = await control.inspect('target');
    workspace = await openBackupWorkspace({ directory, identity, key, destination: workDirectory, signal });
    target = ownedTree(join(control.layout.storageRoot, 'app'), { emptyStorage: true });
    for (const entry of workspace.manifest.files.filter(file => file.path !== 'database.dump')) {
      const source = readOwnedFile(join(workDirectory, ...entry.path.split('/')));
      let output;
      try {
        let bytes = 0; const hash = createHash('sha256');
        const digest = new Transform({ transform(chunk, _encoding, next) {
          bytes += chunk.length; hash.update(chunk); next(null, chunk);
        } });
        output = target.file(entry.path.slice('storage/app/'.length));
        await pipeline(source.stream, digest, output.stream, { signal });
        unchangedFile(join(workDirectory, ...entry.path.split('/')), source.before);
        if (bytes !== entry.bytes || hash.digest('hex') !== entry.sha256) backupFailure();
      } finally { source.stream.destroy(); output?.stream.destroy(); }
    }
    // Flush restored files and their directories before SQL registers the receipt: a
    // surviving receipt must never outlive missing attachments after power loss.
    // A failure here precedes any SQL, so the candidate stays unrestored and is cleaned.
    target.sync();
    sameIdentity(identity, await control.inspect('target')); signal?.throwIfAborted();
    restoreStarted = true;
    // Once SQL starts, wait for the bounded atomic operation; never blindly kill
    // its parent and assume rollback. An unknown result keeps the candidate offline.
    const restoreId = randomUUID();
    const { snapshot_id, files } = workspace.manifest;
    await control.restore(join(workDirectory, 'database.dump'), restoreId, snapshot_id); committed = true;
    // Re-read the key fingerprint and runtime role under the offline policy.
    // A postcommit mismatch cannot roll SQL back: retain the candidate and fail.
    sameIdentity(identity, await control.inspect('source'));
    workspace.discard();
    workspace = undefined;
    await control.verify(restoreId);
    return Object.freeze({ snapshot_id, restore_id: restoreId, file_count: files.length, status: 'restored-offline' });
  } catch (error) {
    const controlUncertain = error?.name === 'OperatorBackupError' && error.code === 'backup_recovery_uncertain';
    uncertain = committed || controlUncertain;
    if (restoreStarted && !uncertain) {
      try { await control.inspect('target'); } catch { uncertain = true; }
    }
    if (uncertain) backupFailure('backup_recovery_uncertain', { cleanupRequired: controlUncertain && error.cleanupRequired === true });
    if (target) { try { target.cleanup(); } catch { backupFailure('backup_cleanup_required'); } }
    backupFailure(error?.name === 'OperatorBackupError' ? error.code : undefined);
  } finally {
    if (workspace) {
      try { workspace.discard(); }
      catch {
        if (uncertain) backupFailure('backup_recovery_uncertain', { cleanupRequired: true });
        backupFailure('backup_cleanup_required');
      }
    }
  }
}

export async function activateRestoredOperator({ control, restoreId, signal, lockWaitMs = 0 }) {
  const d = control.layout?.descriptor;
  if (d?.custody_root) {
    try {
      // A malformed identifier is rejected before anything is stopped, as offline.
      if (!RESTORE_ID.test(restoreId)) backupFailure();
      return await runUnderExclusion(d, async lock => {
        const status = await assertCustodyActivation(control, restoreId, lock);
        // An activation that already happened is not repeated; only its retirement may be pending.
        const result = status === 'published' ? await activateOffline({ control, restoreId, signal })
          : Object.freeze({ restore_id: restoreId, status: 'activated-offline' });
        await retireCustodyJournal(control, restoreId, lock);
        return result;
      }, {
        recoverOffline: true, lockWaitMs,
        // A retried activation whose retirement is complete and whose admission is already
        // open is a no-op. It is decided under the lock that protects the closing of
        // admission, so a concurrent retry cannot stop services that run again.
        // An identifier that this installation has neither a journal nor a retirement
        // record for is rejected here too, before admission closes or a unit stops.
        shortcut: async lock => {
          const { known, retired } = await custodyActivationRequest(control, restoreId, lock);
          if (!known) backupFailure();
          return (admissionState(d) === 'open' && retired)
            ? Object.freeze({ restore_id: restoreId, status: 'activated-offline' }) : undefined;
        },
      });
    } catch (error) {
      backupFailure(error?.name === 'OperatorBackupError' ? error.code : undefined);
    }
  }
  return activateOffline({ control, restoreId, signal });
}

async function activateOffline({ control, restoreId, signal }) {
  let attempted = false;
  try {
    if (typeof restoreId !== 'string' || !RESTORE_ID.test(restoreId)) backupFailure();
    signal?.throwIfAborted();
    const identity = await control.inspect('source');
    signal?.throwIfAborted();
    attempted = true;
    const result = await control.activate(restoreId);
    if (result === false) {
      attempted = false;
      backupFailure();
    }
    if (result !== true) backupFailure('backup_recovery_uncertain');
    sameIdentity(identity, await control.inspect('source'));
    return Object.freeze({ restore_id: restoreId, status: 'activated-offline' });
  } catch {
    backupFailure(attempted ? 'backup_recovery_uncertain' : 'backup_unavailable');
  }
}
