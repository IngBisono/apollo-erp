import { spawn } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { assertCheckout, assertCoreComposition, php, root } from '../../core/runtime.mjs';
import { prepareDeployment } from '../runtime-launcher.mjs';
import { verifyRelease } from '../lifecycle/release.mjs';
import { ownChild } from '../lifecycle/owned-child.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { makeBackupIdentity } from './archive.mjs';
import { backupFailure, ownedTree, pathsOverlap } from './files.mjs';
import { assertBackupContext } from './context.mjs';
import { assertRootPath, readHostProfile } from '../systemd-client.mjs';
import { runtimeProjection } from '../systemd-profile.mjs';

const CUSTODY_BINARY = '/usr/lib/apollo/apollo-custody-linux';

// Four 120 s PHP subprocess budgets (Docker port, version, pg_restore, psql),
// plus teardown, PDO preflight and workspace cleanup.
const RESTORE_WATCHDOG_MS = 600_000;
const RESTORE_CLEANUP_GRACE_MS = 15_000;

export async function waitForBackupControl(child, { output, cancellationDirectory } = {}) {
  const { exited, stop } = ownChild(child);
  let stderr = false; let stdout = ''; let overflow = false;
  let timedOut = false; let cancellation; let watchdogTimer; let forceTimer;
  const watchdog = new Promise(resolve => {
    const forceStop = () => { stop().then(() => resolve(null), () => resolve(null)); };
    watchdogTimer = setTimeout(() => {
      timedOut = true;
      if (!cancellationDirectory) { forceStop(); return; }
      // Signal PHP without killing it. BackupProcess polls this marker so its
      // own child teardown and backup-control.php's SQL cleanup can run.
      try { cancellation = ownedTree(cancellationDirectory); }
      catch { /* The bounded fallback still applies if signaling fails. */ }
      forceTimer = setTimeout(forceStop, RESTORE_CLEANUP_GRACE_MS);
    }, cancellationDirectory ? RESTORE_WATCHDOG_MS : 180_000);
  });

  child.stderr.on('data', chunk => { stderr ||= chunk.length > 0; });
  if (!output) child.stdout.on('data', chunk => {
    if (overflow) return;
    stdout += chunk.toString();
    if (Buffer.byteLength(stdout) > 16384) { overflow = true; stdout = ''; }
  });
  const completed = output ? Promise.all([exited, pipeline(child.stdout, output)]).then(([status]) => status) : exited;
  try {
    const status = await Promise.race([completed, watchdog]);
    if (cancellationDirectory && (timedOut || status?.signal)) {
      backupFailure('backup_recovery_uncertain');
    }
    if (!status || status.failed || status.code !== 0 || status.signal !== null || stderr || overflow) backupFailure();
    return stdout;
  } catch (error) {
    if (error?.name === 'OperatorBackupError') throw error;
    try { await stop(); } catch { backupFailure(); }
    backupFailure();
  } finally {
    clearTimeout(watchdogTimer);
    clearTimeout(forceTimer);
    if (cancellation && (child.exitCode !== null || child.signalCode !== null)) {
      try { cancellation.cleanup(); }
      catch { backupFailure('backup_recovery_uncertain', { cleanupRequired: true }); }
    }
  }
}

export function createBackupControl({ descriptorFile, controlFile, container }) {
  try {
    const { layout, environment } = prepareDeployment(descriptorFile);
    const custodyBinary = layout.descriptor.custody_root ? CUSTODY_BINARY : undefined;
    let controlEnvironment = environment;
    if (custodyBinary) {
      assertRootPath(custodyBinary, undefined, { file: true });
      const d = layout.descriptor;
      const host = readHostProfile(d);
      const temp = d.custody_root;
      controlEnvironment = { PATH: host.path.join(':'), LC_ALL: 'C', TMP: temp, TEMP: temp, TMPDIR: temp,
        APOLLO_RUNTIME_CONTEXT: JSON.stringify(runtimeProjection(d)) };
    }
    verifyRelease(layout.descriptor.release_sha); assertCheckout(); assertCoreComposition();
    return bindOfflineBackupControl({ layout, environment: controlEnvironment, controlFile, container, custodyBinary });
  } catch { backupFailure(); }
}

// Internal process binding. Entry points establish release and principal authority first.
export function bindOfflineBackupControl({ layout, environment, controlFile, container, custodyBinary, adoptionPrepublication = false }) {
  try {
    assertPhysicalPath(controlFile, 'file');
    const info = lstatSync(controlFile);
    if (pathsOverlap(root, controlFile) || pathsOverlap(layout.descriptor.runtime_root, controlFile) ||
      info.nlink !== 1 || info.size > 16384 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0) ||
      (container !== undefined && (typeof container !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(container)))) backupFailure();
    const run = async (operation, { archive, output, restoreId, snapshotId, publication } = {}) => {
      assertBackupContext(layout, { allowMissingStorage: adoptionPrepublication && operation === 'inspect-adoption' });
      const cancellationDirectory = operation === 'restore' ? `${archive}.cancel` : undefined;
      const child = spawn(custodyBinary ? '/usr/bin/php' : php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
        join(root, 'modules/Apollo/Platform/src/Runtime/backup-control.php'), operation, controlFile,
        ...(archive ? [archive] : []), ...(restoreId ? [restoreId] : []), ...(snapshotId ? [snapshotId] : []),
        ...(publication === undefined ? [] : [JSON.stringify(publication)])], {
        cwd: root, env: { ...environment, ...(container ? { APOLLO_BACKUP_POSTGRES_CONTAINER: container } : {}),
          ...(cancellationDirectory ? { APOLLO_BACKUP_RESTORE_CANCEL: cancellationDirectory } : {}) },
        windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      });
      return waitForBackupControl(child, { output, cancellationDirectory });
    };
    return Object.freeze({
      layout,
      custodyBinary,
      async pendingActivation() {
        const result = await run('pending-activation');
        if (result !== 'pending\n' && result !== 'clear\n') backupFailure();
        return result === 'pending\n';
      },
      async inspect(kind) {
        if (!['source', 'target'].includes(kind)) backupFailure();
        let data;
        try { data = JSON.parse(await run(`inspect-${kind}`)); } catch { backupFailure(); }
        if (Object.keys(data).sort().join(',') !== 'app_key_fingerprint,runtime_role') backupFailure();
        return makeBackupIdentity(layout.descriptor, data.runtime_role, data.app_key_fingerprint);
      },
      async inspectAdoption() {
        if (!custodyBinary) backupFailure();
        const result = JSON.parse(await run('inspect-adoption'));
        if (Object.keys(result).sort().join(',') !== 'app_key_fingerprint,environment_fingerprint,runtime_role' ||
          !/^[a-f0-9]{64}$/.test(result.environment_fingerprint)) backupFailure();
        return Object.freeze({
          binding: makeBackupIdentity(layout.descriptor, result.runtime_role, result.app_key_fingerprint),
          environmentFingerprint: result.environment_fingerprint,
        });
      },
      dump: output => run('dump', { output }),
      async restore(archive, restoreId, snapshotId, publication) {
        if (await run('restore', { archive, restoreId, snapshotId, publication }) !== 'Apollo offline backup control completed.\n') backupFailure();
      },
      async publicationStatus(restoreId, snapshotId, publication) {
        const status = await run('publication-status', { restoreId, snapshotId, publication });
        if (!['activated\n', 'published\n', 'pending-publication\n'].includes(status)) backupFailure();
        return status.trimEnd();
      },
      async verifyPublication(restoreId, snapshotId, publication) {
        if (await run('verify-publication', { restoreId, snapshotId, publication }) !== 'Apollo offline backup control completed.\n') backupFailure();
      },
      async verify(restoreId) {
        if (await run('verify-target', { restoreId }) !== 'Apollo offline backup control completed.\n') backupFailure();
      },
      async activate(restoreId) {
        let result;
        try { result = await run('activate', { restoreId }); }
        catch { backupFailure('backup_recovery_uncertain'); }
        if (result === 'Apollo offline activation rejected.\n') return false;
        if (result !== 'Apollo offline backup control completed.\n') backupFailure('backup_recovery_uncertain');
        return true;
      },
    });
  } catch { backupFailure(); }
}
