import { spawn } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { assertCheckout, assertCoreComposition, php, root } from '../../core/runtime.mjs';
import { prepareDeployment } from '../runtime-launcher.mjs';
import { verifyRelease } from '../lifecycle/release.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { makeBackupIdentity } from './archive.mjs';
import { backupFailure, pathsOverlap } from './files.mjs';
import { assertBackupContext } from './context.mjs';

export function createBackupControl({ descriptorFile, controlFile, container }) {
  try {
    const { layout, environment } = prepareDeployment(descriptorFile);
    verifyRelease(layout.descriptor.release_sha); assertCheckout(); assertCoreComposition();
    assertPhysicalPath(controlFile, 'file');
    const info = lstatSync(controlFile);
    if (pathsOverlap(root, controlFile) || pathsOverlap(layout.descriptor.runtime_root, controlFile) ||
      info.nlink !== 1 || info.size > 16384 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0) ||
      (container !== undefined && (typeof container !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(container)))) backupFailure();
    const run = async (operation, { archive, output } = {}) => {
      assertBackupContext(layout);
      let stderr = ''; let stdout = ''; let failed = false;
      const child = spawn(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
        join(root, 'modules/Apollo/Platform/src/Runtime/backup-control.php'), operation, controlFile, ...(archive ? [archive] : [])], {
        cwd: root, env: { ...environment, ...(container ? { APOLLO_BACKUP_POSTGRES_CONTAINER: container } : {}) },
        windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      });
      const finished = new Promise(resolve => {
        child.once('error', () => { failed = true; });
        child.once('close', (code, signal) => resolve({ code, signal }));
      });
      child.stderr.on('data', chunk => {
        stderr += chunk.toString();
        if (Buffer.byteLength(stderr) > 8192) { failed = true; child.kill(); }
      });
      if (!output) child.stdout.on('data', chunk => {
        stdout += chunk.toString();
        if (Buffer.byteLength(stdout) > 16384) { failed = true; child.kill(); }
      });
      const timer = setTimeout(() => { failed = true; child.kill(); }, 180000);
      let streamFailed = false;
      try {
        if (output) {
          try { await pipeline(child.stdout, output); }
          catch { streamFailed = true; child.kill(); }
        }
        const status = await finished;
        if (failed || streamFailed || status.code !== 0 || status.signal !== null || stderr !== '') backupFailure();
        return stdout;
      } finally { clearTimeout(timer); }
    };
    return Object.freeze({
      layout,
      async inspect(kind) {
        if (!['source', 'target'].includes(kind)) backupFailure();
        let data;
        try { data = JSON.parse(await run(`inspect-${kind}`)); } catch { backupFailure(); }
        if (Object.keys(data).sort().join(',') !== 'app_key_fingerprint,runtime_role') backupFailure();
        return makeBackupIdentity(layout.descriptor, data.runtime_role, data.app_key_fingerprint);
      },
      dump: output => run('dump', { output }),
      async restore(archive) { if (await run('restore', { archive }) !== 'Apollo offline backup control completed.\n') backupFailure(); },
      async verify() { if (await run('verify-target') !== 'Apollo offline backup control completed.\n') backupFailure(); },
    });
  } catch { backupFailure(); }
}
