import { startRuntimeChildren } from './runtime-children.mjs';
import { lifecycleFailure } from './release.mjs';

function requestFor(action, request) {
  if (!request || typeof request.descriptorFile !== 'string' || request.descriptorFile.length === 0 ||
    typeof request.operation_id !== 'string' || request.operation_id.length === 0 ||
    !(request.restore_run_id === null || typeof request.restore_run_id === 'string')) {
    lifecycleFailure('lifecycle_invalid');
  }
  return Object.freeze({ action, descriptorFile: request.descriptorFile,
    operation_id: request.operation_id, restore_run_id: request.restore_run_id });
}

function linkedCancellation(parent) {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parent?.reason);
  if (parent?.aborted) abortFromParent();
  else parent?.addEventListener('abort', abortFromParent, { once: true });
  return Object.freeze({ signal: controller.signal, abort: () => controller.abort(),
    dispose: () => parent?.removeEventListener('abort', abortFromParent) });
}

// Consumer seam only: production authority must be supplied by I21's registered
// runtime bridge. A caller-created scope or these identity fields grant nothing.
export async function startRuntimeChildrenWithRecoveryScope(withLifecycleScope, request,
  startHttp, startWorker, signal) {
  if (typeof withLifecycleScope !== 'function') lifecycleFailure('lifecycle_invalid');
  const lifecycleRequest = requestFor('start', request);
  const cancellation = linkedCancellation(signal);
  let invoked = false;
  let workPromise;
  let runtime;
  try {
    const result = await withLifecycleScope(lifecycleRequest, scope => {
      if (invoked) lifecycleFailure('deployment_failed');
      invoked = true;
      workPromise = (async () => {
        if (!scope || typeof scope.requireLive !== 'function' || typeof scope.requireStartAuthorized !== 'function') {
          lifecycleFailure('deployment_failed');
        }
        const guardedStart = async actuator => {
          await scope.requireLive();
          await scope.requireStartAuthorized();
          cancellation.signal.throwIfAborted();
          return actuator(cancellation.signal);
        };
        runtime = await startRuntimeChildren(() => guardedStart(startHttp), () => guardedStart(startWorker), cancellation.signal);
        return runtime;
      })();
      return workPromise;
    }, cancellation.signal);
    cancellation.signal.throwIfAborted();
    if (!invoked || !runtime || result !== runtime) lifecycleFailure('deployment_failed');
    return runtime;
  } catch (error) {
    // Latch and cancel before joining workPromise: guard checks may still be in
    // flight, and must observe cancellation before another actuator can start.
    cancellation.abort();
    try { await workPromise; } catch { /* Startup reports failure after its owned partial cleanup. */ }
    try { await runtime?.stop(); } catch { lifecycleFailure('deployment_stop_failed'); }
    if (error?.code === 'deployment_stop_failed') lifecycleFailure('deployment_stop_failed');
    lifecycleFailure(signal?.aborted ? 'deployment_cancelled' : 'deployment_failed');
  } finally {
    cancellation.dispose();
  }
}

export async function retireRuntimeChildrenWithRecoveryScope(withLifecycleScope, request, runtime, signal) {
  if (typeof withLifecycleScope !== 'function' || !runtime || typeof runtime.stop !== 'function') {
    lifecycleFailure('lifecycle_invalid');
  }
  const lifecycleRequest = requestFor('retire', request);
  let invoked = false;
  let stopping;
  const stopOwnedChildren = () => stopping ??= Promise.resolve().then(() => runtime.stop());
  let boundaryFailed = false;
  try {
    const result = await withLifecycleScope(lifecycleRequest, async scope => {
      if (invoked) lifecycleFailure('deployment_stop_failed');
      invoked = true;
      // Cleanup begins independently of the live check and is never cancelled by
      // a lost guard/AbortSignal once retirement has started.
      const cleanup = stopOwnedChildren();
      const live = Promise.resolve().then(() => {
        if (!scope || typeof scope.requireLive !== 'function') lifecycleFailure('deployment_stop_failed');
        return scope.requireLive();
      });
      const settled = await Promise.allSettled([cleanup, live]);
      if (settled.some(item => item.status === 'rejected')) lifecycleFailure('deployment_stop_failed');
      return true;
    }, signal);
    if (!invoked || result !== true) boundaryFailed = true;
  } catch {
    boundaryFailed = true;
  }

  // A bridge rejection/EOF/abort must not strand children already owned by I24.
  // Reuse the same retirement promise; never issue a second signal/stop sequence.
  try { await stopOwnedChildren(); } catch { lifecycleFailure('deployment_stop_failed'); }
  if (boundaryFailed) lifecycleFailure('deployment_stop_failed');
}
