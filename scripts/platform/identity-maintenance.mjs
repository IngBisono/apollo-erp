import { execFile, spawn } from 'node:child_process';
import { join, isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { assertCoreComposition, php, root } from '../core/runtime.mjs';
import { prepareDeployment } from './runtime-launcher.mjs';
import { ownChild } from './lifecycle/owned-child.mjs';
import { verifyRelease } from './lifecycle/release.mjs';

function unavailable(code = 'maintenance_unavailable') {
  const error = new Error('Apollo identity maintenance unavailable.');
  error.code = code; error.stack = undefined;
  return Object.freeze(error);
}

const execFileAsync = promisify(execFile);

function signalVerifierGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

async function stopVerifierTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot;
    if (!systemRoot || !isAbsolute(systemRoot)) throw unavailable('maintenance_stop_failed');
    await execFileAsync(join(systemRoot, 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'],
      { windowsHide: true, timeout: 5000 });
    return;
  }
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    if (!signalVerifierGroup(pid, signal)) return;
    const deadline = performance.now() + 3000;
    while (signalVerifierGroup(pid, 0) && performance.now() < deadline) await delay(50);
    if (!signalVerifierGroup(pid, 0)) return;
  }
  throw unavailable('maintenance_stop_failed');
}

async function runPassCommand(command, args, signal, { environment, verifier = false } = {}) {
  let owned;
  let cancel;
  let stopping;
  try {
    signal.throwIfAborted();
    let result;
    let verifierOutput = false;
    const options = { cwd: root, env: environment, windowsHide: true };
    // execFile does not forward detached to spawn. The verifier must own its POSIX process group.
    const child = verifier
      ? spawn(command, args, { ...options, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
      : execFile(command, args, { ...options, maxBuffer: 1024, encoding: 'utf8', killSignal: 'SIGKILL' },
        (error, stdout, stderr) => { result = { error, stdout, stderr }; });
    owned = ownChild(child);
    if (verifier) {
      for (const stream of [child.stdout, child.stderr]) {
        stream.once('data', () => { verifierOutput = true; });
        stream.resume();
      }
    }
    let failedRetirement;
    const retirementFailure = new Promise(resolve => { failedRetirement = resolve; });
    cancel = () => {
      stopping ??= (async () => {
        try {
          if (verifier) await stopVerifierTree(child.pid);
          else await owned.stop();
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
    if (verifier) {
      if (verifierOutput) throw unavailable();
      return '';
    }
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

// The verifier command is a trusted composition/test dependency.
export async function runIdentityMaintenance(absoluteDescriptor, { signal, systemEnvironment = process.env,
  verificationArgs = sha => [fileURLToPath(import.meta.url), sha] } = {}) {
  const pass = new AbortController();
  const deadline = setTimeout(() => pass.abort(), 15000);
  try {
    const cancellation = signal ? AbortSignal.any([signal, pass.signal]) : pass.signal;
    cancellation.throwIfAborted();
    const { layout, environment } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    // Release and composition checks perform synchronous Git and filesystem work.
    await runPassCommand(process.execPath,
      verificationArgs(layout.descriptor.release_sha), cancellation, { verifier: true });
    // Fixed PHP entry point, no request-controlled commands, flags or operator.
    const result = await runPassCommand(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'apps/apollo/identity-maintenance.php')], cancellation, { environment });
    if (result !== 'Apollo identity maintenance completed.\n') throw unavailable();
  } catch (error) {
    throw unavailable(error?.code === 'maintenance_stop_failed' ? 'maintenance_stop_failed' : 'maintenance_unavailable');
  } finally {
    clearTimeout(deadline);
  }
}

if (import.meta.main) {
  try {
    verifyRelease(process.argv[2]);
    assertCoreComposition();
  } catch { process.exitCode = 1; }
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
