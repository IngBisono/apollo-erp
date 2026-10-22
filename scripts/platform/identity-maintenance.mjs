import { execFile } from 'node:child_process';
import { join, isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { assertCheckout, assertCoreComposition, php, root } from '../core/runtime.mjs';
import { prepareDeployment } from './runtime-launcher.mjs';
import { ownChild } from './lifecycle/owned-child.mjs';
import { verifyRelease } from './lifecycle/release.mjs';

function unavailable(code = 'maintenance_unavailable') {
  const error = new Error('Apollo identity maintenance unavailable.');
  error.code = code; error.stack = undefined;
  return Object.freeze(error);
}

export async function runIdentityMaintenance(absoluteDescriptor, { signal, systemEnvironment = process.env } = {}) {
  let owned;
  let cancel;
  let deadline;
  let stopping;
  try {
    signal?.throwIfAborted();
    const { layout, environment } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    verifyRelease(layout.descriptor.release_sha); assertCheckout(); assertCoreComposition();
    signal?.throwIfAborted();
    let result;
    // Fixed PHP entry point, no request-controlled commands, flags or operator.
    // execFile bounds both capture streams and kills a timed-out process.
    const child = execFile(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'apps/apollo/identity-maintenance.php')], {
      cwd: root, env: environment, windowsHide: true, timeout: 15000,
      maxBuffer: 1024, encoding: 'utf8', killSignal: 'SIGKILL',
    }, (error, stdout, stderr) => { result = { error, stdout, stderr }; });
    owned = ownChild(child);
    let interrupted = false;
    let failedRetirement;
    const retirementFailure = new Promise(resolve => { failedRetirement = resolve; });
    cancel = () => {
      interrupted = true;
      stopping ??= (async () => {
        try {
          await owned.stop();
          let timer;
          const closed = await Promise.race([owned.exited.then(() => true),
            new Promise(resolve => { timer = setTimeout(() => resolve(false), 1000); })]);
          clearTimeout(timer);
          if (closed) return;
        } catch { /* Report unverified retirement below, never as success. */ }
        for (const stream of [child.stdout, child.stderr]) {
          try { stream?.destroy(); } catch { /* Only owned capture streams. */ }
        }
        failedRetirement(null);
      })();
    };
    deadline = setTimeout(cancel, 15000);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    // Do not treat sending a signal or an exec callback as proof of retirement.
    const terminal = await Promise.race([owned.exited, retirementFailure]);
    if (!terminal) throw unavailable('maintenance_stop_failed');
    if (interrupted || signal?.aborted || terminal.failed || terminal.code !== 0 || terminal.signal !== null ||
      !result || result.error || result.stderr !== '' || result.stdout !== 'Apollo identity maintenance completed.\n') {
      throw unavailable();
    }
  } catch (error) {
    throw unavailable(error?.code === 'maintenance_stop_failed' ? 'maintenance_stop_failed' : 'maintenance_unavailable');
  } finally {
    clearTimeout(deadline);
    if (cancel) signal?.removeEventListener('abort', cancel);
    await stopping;
    try { await owned?.stop(); } catch { throw unavailable('maintenance_stop_failed'); }
  }
}

// Options are trusted composition/test dependencies, never descriptor fields.
export function startIdentityMaintenance(absoluteDescriptor, { systemEnvironment = process.env,
  intervalMs = 60000, runCycle = runIdentityMaintenance,
  onReport = report => process.stderr.write(`${JSON.stringify(report)}\n`) } = {}) {
  if (typeof absoluteDescriptor !== 'string' || !isAbsolute(absoluteDescriptor) ||
    !Number.isInteger(intervalMs) || intervalMs < 1 || intervalMs > 600000 ||
    typeof runCycle !== 'function' || typeof onReport !== 'function') throw unavailable('maintenance_invalid');
  const cancellation = new AbortController();
  const stopped = (async () => {
    while (!cancellation.signal.aborted) {
      try {
        await runCycle(absoluteDescriptor, { signal: cancellation.signal, systemEnvironment });
      } catch (error) {
        if (error?.code === 'maintenance_stop_failed') throw unavailable('maintenance_stop_failed');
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
