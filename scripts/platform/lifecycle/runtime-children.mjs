import { lifecycleFailure } from './release.mjs';

// Keep partial startup ownership separate from build/migration/checkpoint work.
// Each launcher must clean its own child if it cannot return a ready handle.
export async function startRuntimeChildren(startHttp, startWorker, signal) {
  let server; let worker; let stopping;
  const stop = () => stopping ??= (async () => {
    const results = await Promise.allSettled([server?.stop(), worker?.stop()]);
    if (results.some(result => result.status === 'rejected')) lifecycleFailure('deployment_stop_failed');
  })();
  try {
    signal?.throwIfAborted();
    server = await startHttp(signal);
    signal?.throwIfAborted();
    worker = await startWorker(signal);
    signal?.throwIfAborted();
    return Object.freeze({ server, worker, stop });
  } catch (error) {
    await stop();
    if (error?.code === 'child_stop_failed') lifecycleFailure('deployment_stop_failed');
    lifecycleFailure(signal?.aborted ? 'deployment_cancelled' : 'deployment_failed');
  }
}
