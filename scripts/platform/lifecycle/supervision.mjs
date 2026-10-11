import { lifecycleFailure } from './release.mjs';

// Install cancellation before any asynchronous startup can own a child.
export async function runSupervisedDeployment(start, signals = process) {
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
    const supervised = superviseDeployment(deployment, signals);
    signals.removeListener('SIGINT', cancel); signals.removeListener('SIGTERM', cancel);
    await supervised;
  } catch (error) {
    // deployLocal only reports cancellation after owned cleanup succeeded.
    if (!cancellation.signal.aborted || error?.code !== 'deployment_cancelled') throw error;
  } finally {
    signals.removeListener('SIGINT', cancel); signals.removeListener('SIGTERM', cancel);
  }
}

export async function superviseDeployment(deployment, signals = process) {
  let closing;
  let signalComplete;
  const stoppedBySignal = new Promise(resolve => { signalComplete = resolve; });
  const close = () => {
    if (closing) return;
    closing = Promise.resolve().then(() => deployment.stop()).then(() => true, () => false);
    void closing.then(signalComplete);
  };
  signals.once('SIGINT', close); signals.once('SIGTERM', close);
  try {
    await Promise.race([deployment.server.exited, deployment.worker.exited, stoppedBySignal]);
    if (closing) {
      if (!await closing) lifecycleFailure('deployment_stop_failed');
      return;
    }
    // Even code zero is unexpected unless our own signal handler began teardown.
    // Stop the sibling too, rather than leaving a degraded partial deployment.
    try { await deployment.stop(); } catch { /* Preserve the original failure. */ }
    lifecycleFailure('child_exited');
  } finally {
    signals.removeListener('SIGINT', close); signals.removeListener('SIGTERM', close);
  }
}
