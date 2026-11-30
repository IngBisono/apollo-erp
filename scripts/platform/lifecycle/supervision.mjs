import { lifecycleFailure, verifyRelease } from './release.mjs';
import { join } from 'node:path';
import { assertCoreComposition } from '../../core/runtime.mjs';
import { startDeploymentObserver } from '../../observability/deployment-observer.mjs';
import { startIdentityMaintenance } from '../identity-maintenance.mjs';

// Install cancellation before any asynchronous startup can own a child.
export async function runSupervisedDeployment(start, signals = process, options = {}) {
  const cancellation = new AbortController();
  const cancel = () => cancellation.abort();
  signals.once('SIGINT', cancel); signals.once('SIGTERM', cancel);
  try {
    const deployment = await start(cancellation.signal);
    if (cancellation.signal.aborted) {
      await deployment.stop();
      return;
    }
    // The steady-state handlers are installed synchronously before handoff.
    const supervised = superviseDeployment(deployment, signals, options);
    signals.removeListener('SIGINT', cancel); signals.removeListener('SIGTERM', cancel);
    await supervised;
  } catch (error) {
    // deployLocal only reports cancellation after owned cleanup succeeded.
    if (!cancellation.signal.aborted || error?.code !== 'deployment_cancelled') throw error;
  } finally {
    signals.removeListener('SIGINT', cancel); signals.removeListener('SIGTERM', cancel);
  }
}

export async function superviseDeployment(deployment, signals = process, {
  startObserver = startDeploymentObserver, startMaintenance = startIdentityMaintenance,
  verifyMaintenanceRelease = verifyRelease, verifyMaintenanceComposition = assertCoreComposition,
} = {}) {
  let observer;
  let maintenance;
  let retirement;
  let closing;
  let signalComplete;
  const stoppedBySignal = new Promise(resolve => { signalComplete = resolve; });
  const retire = () => retirement ??= Promise.resolve().then(async () => {
    let failed = false;
    // Both background services own subprocesses; retire them before the runtime.
    try { await maintenance?.stop(); } catch { failed = true; }
    try { await observer?.stop(); } catch { failed = true; }
    try { await deployment.stop(); } catch { failed = true; }
    return !failed;
  });
  const close = () => {
    if (closing) return;
    closing = retire();
    void closing.then(signalComplete);
  };
  signals.once('SIGINT', close); signals.once('SIGTERM', close);
  try {
    try {
      observer = startObserver(join(deployment.server.descriptor.runtime_root, 'deployment.json'));
    } catch {
      if (!await retire()) lifecycleFailure('deployment_stop_failed');
      lifecycleFailure('observation_start_failed');
    }
    try {
      const { descriptor } = deployment.server;
      verifyMaintenanceRelease(descriptor.release_sha);
      verifyMaintenanceComposition();
      maintenance = startMaintenance(join(descriptor.runtime_root, 'deployment.json'));
    } catch {
      if (!await retire()) lifecycleFailure('deployment_stop_failed');
      lifecycleFailure('maintenance_start_failed');
    }
    const terminal = await Promise.race([
      deployment.server.exited.then(() => 'child'), deployment.worker.exited.then(() => 'child'),
      stoppedBySignal.then(() => 'signal'),
      observer.stopped.then(() => 'observation', () => 'observation'),
      maintenance.stopped.then(() => 'maintenance', () => 'maintenance'),
    ]);
    if (closing) {
      if (!await closing) lifecycleFailure('deployment_stop_failed');
      return;
    }
    // Even code zero is unexpected unless our own signal handler began teardown.
    // Stop the sibling too, rather than leaving a degraded partial deployment.
    if (!await retire()) lifecycleFailure('deployment_stop_failed');
    if (terminal === 'maintenance') lifecycleFailure('maintenance_exited');
    lifecycleFailure(terminal === 'observation' ? 'observation_exited' : 'child_exited');
  } finally {
    signals.removeListener('SIGINT', close); signals.removeListener('SIGTERM', close);
  }
}
