import { execFile } from 'node:child_process';
import { join, isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { php, root } from '../core/runtime.mjs';
import { prepareDeployment } from './runtime-launcher.mjs';
import { readDeploymentReleaseSha } from './deployment-descriptor.mjs';
import { ownChild } from './lifecycle/owned-child.mjs';

function unavailable(code = 'maintenance_unavailable') {
  const error = new Error('Apollo identity maintenance unavailable.');
  error.code = code; error.stack = undefined;
  return Object.freeze(error);
}

async function runMaintenancePhp(signal, environment, execute) {
  let owned;
  let cancel;
  let stopping;
  try {
    signal.throwIfAborted();
    let result;
    // Fixed PHP entry point, no request-controlled commands, flags or operator.
    const child = execute(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'apps/apollo/identity-maintenance.php')], {
      cwd: root, env: environment, windowsHide: true, maxBuffer: 1024, encoding: 'utf8', killSignal: 'SIGKILL',
    }, (error, stdout, stderr) => { result = { error, stdout, stderr }; });
    owned = ownChild(child);
    let failedRetirement;
    const retirementFailure = new Promise(resolve => { failedRetirement = resolve; });
    cancel = () => {
      stopping ??= (async () => {
        try {
          await owned.stop();
          let timer;
          const closed = await Promise.race([owned.exited.then(() => true),
            new Promise(resolve => { timer = setTimeout(() => resolve(false), 1000); })]);
          clearTimeout(timer);
          if (closed) return true;
        } catch { /* Report unverified retirement below, never as success. */ }
        for (const stream of [child.stdout, child.stderr]) {
          try { stream?.destroy(); } catch { /* Only owned capture streams. */ }
        }
        failedRetirement(null);
        return false;
      })();
    };
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    // Do not treat sending a signal or an exec callback as proof of retirement.
    const terminal = await Promise.race([owned.exited, retirementFailure]);
    if (!terminal) throw unavailable('maintenance_stop_failed');
    if (signal.aborted || terminal.failed || terminal.code !== 0 || terminal.signal !== null) throw unavailable();
    if (!result || result.error || result.stderr !== '') throw unavailable();
    return result.stdout;
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel);
    if (stopping) {
      if (!await stopping) throw unavailable('maintenance_stop_failed');
    } else {
      try { await owned?.stop(); } catch { throw unavailable('maintenance_stop_failed'); }
    }
  }
}

// The executor is a trusted test dependency, never a descriptor field.
export async function runIdentityMaintenance(absoluteDescriptor, { verifiedReleaseSha, signal, systemEnvironment = process.env,
  execute = execFile } = {}) {
  const pass = new AbortController();
  const deadline = setTimeout(() => pass.abort(), 15000);
  try {
    const cancellation = signal ? AbortSignal.any([signal, pass.signal]) : pass.signal;
    cancellation.throwIfAborted();
    if (readDeploymentReleaseSha(absoluteDescriptor) !== verifiedReleaseSha) throw unavailable('maintenance_release_mismatch');
    const { layout, environment } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    if (layout.descriptor.release_sha !== verifiedReleaseSha) throw unavailable('maintenance_release_mismatch');
    const result = await runMaintenancePhp(cancellation, environment, execute);
    if (result !== 'Apollo identity maintenance completed.\n') throw unavailable();
  } catch (error) {
    if (error?.code === 'maintenance_release_mismatch') throw unavailable('maintenance_release_mismatch');
    if (error?.code === 'maintenance_stop_failed') throw unavailable('maintenance_stop_failed');
    throw unavailable();
  } finally {
    clearTimeout(deadline);
  }
}

// Options are trusted composition/test dependencies, never descriptor fields.
export function startIdentityMaintenance(absoluteDescriptor, { verifiedReleaseSha, systemEnvironment = process.env,
  intervalMs = 60000, runCycle = runIdentityMaintenance,
  onReport = report => process.stderr.write(`${JSON.stringify(report)}\n`) } = {}) {
  if (typeof absoluteDescriptor !== 'string' || !isAbsolute(absoluteDescriptor) ||
    typeof verifiedReleaseSha !== 'string' || !/^[a-f0-9]{40}$/.test(verifiedReleaseSha) ||
    !Number.isInteger(intervalMs) || intervalMs < 1 || intervalMs > 600000 ||
    typeof runCycle !== 'function' || typeof onReport !== 'function') throw unavailable('maintenance_invalid');
  const cancellation = new AbortController();
  const stopped = (async () => {
    while (!cancellation.signal.aborted) {
      try {
        await runCycle(absoluteDescriptor, { verifiedReleaseSha, signal: cancellation.signal, systemEnvironment });
      } catch (error) {
        if (error?.code === 'maintenance_stop_failed') throw unavailable('maintenance_stop_failed');
        if (error?.code === 'maintenance_release_mismatch') return error.code;
        if (cancellation.signal.aborted) return;
        // Cleanup is idempotent. A transient database failure must not defeat
        // the runtime's observed degraded/recovered lifecycle; retry only after
        // the ordinary fixed delay, with no extra immediate attempt.
        try { onReport(Object.freeze({ event: 'identity.maintenance', status: 'unavailable' })); }
        catch {
          try { process.stderr.write('Apollo identity maintenance reporting unavailable.\n'); }
          catch { /* One fixed fallback, never recursive or private diagnostics. */ }
        }
      }
      if (!cancellation.signal.aborted) {
        try { await delay(intervalMs, undefined, { signal: cancellation.signal }); }
        catch { /* Owned cancellation only. */ }
      }
    }
  })();
  const stop = async () => { cancellation.abort(); await stopped; };
  return Object.freeze({ stop, stopped });
}
