const MAX_TIMEOUT_MS = 2_147_483_647;
const TIMEOUT_FLAG_PREFIX = '--timeout-ms=';

/** Error raised when an explicit session integration timeout expires. */
export class IntegrationTimeoutError extends Error {
  /**
   * @param {number} timeoutMs
   */
  constructor(timeoutMs) {
    super(`Session integration timed out after ${timeoutMs} ms`);
    this.name = 'IntegrationTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Parse an explicit timeout in milliseconds from CLI flags (`--timeout-ms=<ms>`)
 * or `APOLLO_SESSION_TIMEOUT_MS`, returning the remaining positional arguments.
 *
 * When neither is provided, `timeoutMs` is `null` so CI behavior stays unchanged.
 *
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ args: string[], timeoutMs: number | null }}
 */
export function parseIntegrationTimeout(argv, env = process.env) {
  const args = [];
  let flagValue;
  for (const arg of argv) {
    if (arg.startsWith(TIMEOUT_FLAG_PREFIX)) {
      if (flagValue !== undefined) throw new Error('Duplicate --timeout-ms argument');
      flagValue = arg.slice(TIMEOUT_FLAG_PREFIX.length);
      continue;
    }
    args.push(arg);
  }

  const envValue = env.APOLLO_SESSION_TIMEOUT_MS;
  const hasEnvValue = envValue !== undefined && envValue !== '';
  if (flagValue !== undefined && hasEnvValue && flagValue !== envValue) {
    throw new Error('Conflicting --timeout-ms and APOLLO_SESSION_TIMEOUT_MS values');
  }

  const raw = flagValue ?? (hasEnvValue ? envValue : undefined);
  if (raw === undefined) return { args, timeoutMs: null };
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new Error('Integration timeout must be a positive integer in milliseconds');
  }
  const timeoutMs = Number(raw);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error('Integration timeout exceeds the supported millisecond range');
  }
  return { args, timeoutMs };
}

/**
 * Create a cooperative deadline guard for integration verification runs.
 * Returns a pass-through guard when `timeoutMs` is `null`.
 *
 * @param {number | null} timeoutMs
 */
export function createIntegrationDeadline(timeoutMs) {
  if (timeoutMs === null) {
    return {
      timeoutMs: null,
      signal: undefined,
      throwIfAborted() {},
      remainingMs(fallbackMs) { return fallbackMs; },
      wrapFetch(baseFetch) { return baseFetch; },
      race(promise) { return promise; },
      dispose() {},
    };
  }

  const controller = new AbortController();
  const timeoutError = new IntegrationTimeoutError(timeoutMs);
  const deadlineAt = Date.now() + timeoutMs;
  const timer = globalThis.setTimeout(() => controller.abort(timeoutError), timeoutMs);
  timer.unref?.();

  function throwIfAborted() {
    if (!controller.signal.aborted) return;
    throw controller.signal.reason ?? timeoutError;
  }

  function remainingMs(fallbackMs = timeoutMs) {
    throwIfAborted();
    const left = deadlineAt - Date.now();
    if (left <= 0) {
      controller.abort(timeoutError);
      throw timeoutError;
    }
    return fallbackMs === undefined ? left : Math.min(fallbackMs, left);
  }

  function wrapFetch(baseFetch) {
    return async (input, init = {}) => {
      throwIfAborted();
      const requestSignal = init.signal ?? (input instanceof Request ? input.signal : undefined);
      const signal = requestSignal ? AbortSignal.any([requestSignal, controller.signal]) : controller.signal;
      return baseFetch(input, { ...init, signal });
    };
  }

  function race(promise) {
    if (controller.signal.aborted) {
      return Promise.reject(controller.signal.reason ?? timeoutError);
    }
    return new Promise((resolvePromise, rejectPromise) => {
      const onAbort = () => rejectPromise(controller.signal.reason ?? timeoutError);
      controller.signal.addEventListener('abort', onAbort, { once: true });
      Promise.resolve(promise).then(
        value => {
          controller.signal.removeEventListener('abort', onAbort);
          resolvePromise(value);
        },
        error => {
          controller.signal.removeEventListener('abort', onAbort);
          rejectPromise(error);
        },
      );
    });
  }

  function dispose() {
    globalThis.clearTimeout(timer);
  }

  return {
    timeoutMs,
    signal: controller.signal,
    throwIfAborted,
    remainingMs,
    wrapFetch,
    race,
    dispose,
  };
}
