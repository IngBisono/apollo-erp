// Evidence about the disposable PHP server, printed only when a session run fails.

// Only synthetic ids and fixed route words survive; queries, headers and bodies are never read.
const safePath = url => new URL(url).pathname.split('/')
  .map(segment => (/^[A-Za-z0-9._-]{0,64}$/.test(segment) ? segment : ':value')).join('/');
// Failures that surface outside fetch(): a body cut short and the raw anonymous request.
const lateTransportMessages = ['terminated', 'Anonymous HTTP control unavailable'];

export function createSessionServerWatch({ limit = 10 } = {}) {
  let server;
  const requested = new Map();
  const unexpected = new Map();
  const completed = [];
  let failures = [];

  const exitLine = (pid, { code, signal }) => `pid ${pid}, code ${code ?? 'none'}, signal ${signal ?? 'none'}`;
  const serverState = pid => (unexpected.has(pid)
    ? `server pid ${pid} had exited on its own (${exitLine(pid, unexpected.get(pid))})`
    : `server pid ${pid} was still alive`);

  function watch(child) {
    server = child;
    child.once('exit', (code, signal) => {
      // A crash that has not been delivered yet can race stop(): trust only how the child ended.
      if (!requested.has(child) || (signal !== 'SIGTERM' && code !== 0)) unexpected.set(child.pid, { code, signal });
    });
  }

  /** Repeated calls share one wait, so a server that will not die cannot add a second timeout. */
  function stop(timeoutMs = 10_000) {
    const child = server;
    if (requested.has(child)) return requested.get(child);
    if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    const stopped = new Promise((done, reject) => {
      const timer = globalThis.setTimeout(() => reject(new Error('Owned PHP server did not stop')), timeoutMs);
      child.once('close', () => { globalThis.clearTimeout(timer); done(); });
      requested.set(child, undefined); // Marked before the signal; the shared wait is stored below.
      child.kill();
    });
    requested.set(child, stopped);
    return stopped;
  }

  function wrapFetch(baseFetch) {
    return async (input, init) => {
      const method = init?.method ?? input.method ?? 'GET';
      const path = safePath(input.url ?? input);
      const pid = server?.pid;
      try {
        const response = await baseFetch(input, init);
        completed.push(`${method} ${path} ${response.status}`);
        if (completed.length > limit) completed.shift();
        return response;
      } catch (error) {
        failures.push({ method, path, pid, code: error.cause?.code ?? error.name });
        throw error;
      }
    };
  }

  /** The server answered its startup poll, so earlier refusals were expected. */
  function ready() { failures = []; }

  function exitFailures() {
    return [...unexpected].map(([pid, exit]) => `Session PHP server exited without stop(): ${exitLine(pid, exit)}`).join('\n');
  }

  /** Call after stop(), when every child has ended and "alive or exited" is settled. */
  function report(error) {
    const lines = failures.map(({ method, path, code, pid }) => `Transport failure: ${method} ${path} (${code}); ${serverState(pid)}`);
    if (lines.length === 0 && lateTransportMessages.includes(error?.message)) {
      lines.push(`Transport failure after response headers or outside fetch; ${serverState(server?.pid)}`);
    }
    const exits = exitFailures();
    if (lines.length === 0 && !exits) return '';
    return [exits, ...lines, 'Last completed requests:', ...completed].filter(Boolean).join('\n');
  }

  return { watch, stop, wrapFetch, ready, exitFailures, report };
}
