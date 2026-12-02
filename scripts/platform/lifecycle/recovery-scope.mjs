import { addAbortListener } from 'node:events';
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

async function waitForGuard(signal, guard) {
  signal.throwIfAborted();
  let abortListener;
  const aborted = new Promise((_, reject) => {
    abortListener = addAbortListener(signal, () => reject(signal.reason));
  });
  try {
    await Promise.race([aborted, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return guard();
    })]);
  } finally {
    abortListener[Symbol.dispose]();
  }
}

function trackWork(work) {
  // The bridge can discard the callback promise. Observe it here and keep the
  // same rejection available to the caller and to the cleanup path.
  const promise = Promise.resolve().then(work);
  void promise.catch(() => {});
  return promise;
}

// Consumer seam only: production authority must be supplied by I21's registered
// runtime bridge. A caller-created scope or these identity fields grant nothing.
export async function startRuntimeChildrenWithRecoveryScope(withLifecycleScope, request,
  startHttp, startWorker, signal) {
  if (typeof withLifecycleScope !== 'function') lifecycleFailure('lifecycle_invalid');
  const lifecycleRequest = requestFor('start', request);
  const cancellation = linkedCancellation(signal);
  let workPromise;
  let runtime;
  try {
    const result = await withLifecycleScope(lifecycleRequest, scope => {
      if (workPromise) lifecycleFailure('deployment_failed');
      workPromise = trackWork(async () => {
        if (!scope || typeof scope.requireLive !== 'function' || typeof scope.requireStartAuthorized !== 'function') {
          lifecycleFailure('deployment_failed');
        }
        const guardedStart = async actuator => {
          await waitForGuard(cancellation.signal, () => scope.requireLive());
          await waitForGuard(cancellation.signal, () => scope.requireStartAuthorized());
          cancellation.signal.throwIfAborted();
          return actuator(cancellation.signal);
        };
        runtime = await startRuntimeChildren(() => guardedStart(startHttp), () => guardedStart(startWorker), cancellation.signal);
        return runtime;
      });
      return workPromise;
    }, cancellation.signal);
    cancellation.signal.throwIfAborted();
    if (!runtime || result !== runtime) lifecycleFailure('deployment_failed');
    return runtime;
  } catch (error) {
    // Latch and cancel before joining workPromise: guard checks may still be in
    // flight, and must observe cancellation before another actuator can start.
    cancellation.abort();
    const [work] = await Promise.allSettled([workPromise]);
    try { await runtime?.stop(); } catch { lifecycleFailure('deployment_stop_failed'); }
    if (error?.code === 'deployment_stop_failed' ||
      (work.status === 'rejected' && work.reason?.code === 'deployment_stop_failed')) {
      lifecycleFailure('deployment_stop_failed');
    }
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
  const cancellation = linkedCancellation(signal);
  let workPromise;
  let retired = false;
  let stopping;
  const stopOwnedChildren = () => stopping ??= Promise.resolve().then(() => runtime.stop());
  try {
    const result = await withLifecycleScope(lifecycleRequest, scope => {
      if (workPromise) lifecycleFailure('deployment_stop_failed');
      workPromise = trackWork(async () => {
        // Cleanup begins independently of the live check and is never cancelled
        // by a lost guard/AbortSignal once retirement has started.
        const cleanup = stopOwnedChildren();
        const live = waitForGuard(cancellation.signal, () => {
          if (!scope || typeof scope.requireLive !== 'function') lifecycleFailure('deployment_stop_failed');
          return scope.requireLive();
        });
        const settled = await Promise.allSettled([cleanup, live]);
        if (settled.some(item => item.status === 'rejected')) lifecycleFailure('deployment_stop_failed');
        retired = true;
        return true;
      });
      return workPromise;
    }, signal);
    cancellation.signal.throwIfAborted();
    if (!retired || result !== true) lifecycleFailure('deployment_stop_failed');
  } catch {
    // A bridge rejection/EOF/abort must not strand children already owned by I24.
    cancellation.abort();
    await Promise.allSettled([workPromise, stopOwnedChildren()]);
    lifecycleFailure('deployment_stop_failed');
  } finally {
    cancellation.dispose();
  }
}
