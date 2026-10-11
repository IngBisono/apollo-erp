import { lifecycleFailure } from './release.mjs';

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
