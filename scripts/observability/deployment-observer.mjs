import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { assertCheckout, assertCoreComposition, php, root } from '../core/runtime.mjs';
import { prepareDeployment } from '../platform/runtime-launcher.mjs';
import { ownChild } from '../platform/lifecycle/owned-child.mjs';
import { verifyRelease } from '../platform/lifecycle/release.mjs';
import { parseObservationReport } from '../platform/lifecycle/observation-report.mjs';
import { validateObservationReport } from './report.mjs';

function unavailable(code = 'observation_unavailable') {
  const error = new Error('Apollo private observation unavailable.');
  error.code = code; error.stack = undefined;
  return Object.freeze(error);
}
const degraded = () => Object.freeze({ event: 'observation.health', status: 'degraded', transition: Object.freeze([]) });

// The caller has already spawned this exact owned process, never a supplied PID.
// Resolve only after close (both capture streams drained), not after exit.
export async function readObservationProcess(child, { signal, timeoutMs = 15000 } = {}) {
  const owned = ownChild(child);
  let output = ''; let errors = ''; let size = 0; let rejected = false;
  let stopping; let closeFailed = false;
  let cleanupFailed;
  const cleanupFailure = new Promise(resolve => { cleanupFailed = resolve; });
  const stop = () => {
    rejected = true;
    stopping ??= (async () => {
      try {
        await owned.stop();
        // exitCode does not prove inherited pipes closed. Bound that separate
        // observation too, without signalling an exited PID or unknown child.
        let closeTimer;
        const closed = await Promise.race([owned.exited.then(() => true),
          new Promise(resolve => { closeTimer = setTimeout(() => resolve(false), 1000); })]);
        clearTimeout(closeTimer);
        if (closed) return;
      } catch { /* Retirement is not credited below. */ }
      closeFailed = true;
      for (const stream of [child.stdout, child.stderr]) {
        try { stream.destroy(); } catch { /* Only owned capture streams. */ }
      }
      cleanupFailed(null);
    })();
  };
  const capture = append => bytes => {
    size += bytes.length;
    if (size > 300000) { stop(); return; }
    append(bytes.toString());
  };
  const stdout = capture(value => { output += value; });
  const stderr = capture(value => { errors += value; });
  child.stdout.on('data', stdout); child.stderr.on('data', stderr);
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  try {
    const terminal = await Promise.race([owned.exited, cleanupFailure]);
    if (!terminal || rejected || terminal.failed || terminal.signal !== null || errors !== '') throw unavailable();
    return parseObservationReport(output, terminal.code);
  } catch { throw unavailable(); }
  finally {
    clearTimeout(timer); signal?.removeEventListener('abort', stop);
    child.stdout.removeListener('data', stdout); child.stderr.removeListener('data', stderr);
    await stopping;
    if (closeFailed) throw unavailable('observation_stop_failed');
    try { await owned.stop(); } catch { throw unavailable('observation_stop_failed'); }
  }
}

export async function readDeploymentObservation(absoluteDescriptor, { signal, systemEnvironment = process.env } = {}) {
  try {
    signal?.throwIfAborted();
    const { layout, environment } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    verifyRelease(layout.descriptor.release_sha); assertCheckout(); assertCoreComposition();
    signal?.throwIfAborted();
    const child = spawn(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'apps/apollo/deployment-console.php'), 'apollo:observe', '--evaluate'], {
      cwd: root, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    return await readObservationProcess(child, { signal });
  } catch (error) {
    if (error?.code === 'observation_stop_failed') throw unavailable('observation_stop_failed');
    throw unavailable();
  }
}

// DI belongs to trusted supervisor/test code. Descriptor/request data cannot
// select commands, subprocess arguments, intervals or report sinks.
export function startDeploymentObserver(absoluteDescriptor, { systemEnvironment = process.env,
  intervalMs = 30000, runCycle = readDeploymentObservation,
  onReport = report => process.stderr.write(`${JSON.stringify(report)}\n`) } = {}) {
  if (!Number.isInteger(intervalMs) || intervalMs < 1 || intervalMs > 600000 ||
    typeof absoluteDescriptor !== 'string' || typeof runCycle !== 'function' || typeof onReport !== 'function') {
    throw unavailable('observation_invalid');
  }
  const cancellation = new AbortController();
  const publish = report => {
    try { onReport(report); } catch {
      try { process.stderr.write('Apollo private observation sink unavailable.\n'); }
      catch { /* One constant fallback only, never recursive reporting. */ }
    }
  };
  const stopped = (async () => {
    while (!cancellation.signal.aborted) {
      try {
        const report = validateObservationReport(await runCycle(absoluteDescriptor,
          { signal: cancellation.signal, systemEnvironment }));
        if (!cancellation.signal.aborted) {
          const transition = Object.freeze(Array.isArray(report.transition) ? [] : { ...report.transition });
          publish(Object.freeze({ event: report.event, status: report.status,
            trace_id: report.trace_id, entry_point: report.entry_point, transition }));
        }
      } catch (error) {
        // A still-live owned child is a teardown failure, not a recoverable
        // telemetry sample. Never start another cycle or report stop success.
        if (error?.code === 'observation_stop_failed') throw unavailable('observation_stop_failed');
        if (!cancellation.signal.aborted) publish(degraded());
      }
      // Fixed-delay scheduling: even a slow console never overlaps another.
      if (!cancellation.signal.aborted) {
        try { await delay(intervalMs, undefined, { signal: cancellation.signal }); } catch { /* Owned cancellation. */ }
      }
    }
  })();
  const stop = async () => { cancellation.abort(); await stopped; };
  return Object.freeze({ stop, stopped });
}
