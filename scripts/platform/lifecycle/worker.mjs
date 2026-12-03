import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root } from '../../core/runtime.mjs';
import { prepareDeployment } from '../runtime-launcher.mjs';
import { ownChild } from './owned-child.mjs';
import { lifecycleFailure, verifyRelease } from './release.mjs';

// Exit code 3 is the worker's redacted signal that its database does not match
// the installation binding; every other failure stays a generic start failure.
export const workerFailureCode = exitCode => exitCode === 3 ? 'worker_binding_rejected' : 'worker_start_failed';

export async function launchDeploymentWorker(absoluteDescriptor, { systemEnvironment = process.env,
  readyTimeoutMs = 15000, signal } = {}) {
  let child; let owned; let code = 'worker_start_failed';
  try {
    signal?.throwIfAborted();
    if (!Number.isInteger(readyTimeoutMs) || readyTimeoutMs < 100 || readyTimeoutMs > 60000) lifecycleFailure();
    const { layout, environment } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    verifyRelease(layout.descriptor.release_sha); assertCheckout(); assertCoreComposition();
    child = spawn(php, ['-d', 'display_errors=0', '-d', 'log_errors=0', join(root, 'apps/apollo/deployment-worker.php')], {
      cwd: root, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    owned = ownChild(child);
    let failed = false; let stdout = '';
    child.once('error', () => { failed = true; });
    child.stdout.on('data', bytes => {
      stdout += bytes.toString();
      if (Buffer.byteLength(stdout) > 1024) { failed = true; child.kill(); }
    });
    const deadline = Date.now() + readyTimeoutMs;
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      const exitCode = child.exitCode;
      code = workerFailureCode(exitCode);
      if (failed || exitCode !== null || child.signalCode !== null) lifecycleFailure();
      if (stdout === 'Apollo deployment worker ready.\n') {
        return Object.freeze({ pid: child.pid, ...owned });
      }
      await delay(100);
    }
    lifecycleFailure();
  } catch {
    await owned?.stop();
    lifecycleFailure(code);
  }
}
