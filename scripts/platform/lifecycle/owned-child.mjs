import { setTimeout as delay } from 'node:timers/promises';
import { lifecycleFailure } from './release.mjs';

export function ownChild(child) {
  let failed = false;
  const exited = new Promise(resolve => {
    child.once('close', (code, signal) => resolve(Object.freeze({ code, signal, failed })));
    // An error does not prove that the process and its streams have closed.
    child.once('error', () => { failed = true; });
  });
  let stopping;
  const stop = () => stopping ??= (async () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    try { child.kill(); } catch { lifecycleFailure('child_stop_failed'); }
    await Promise.race([exited, delay(3000, undefined, { ref: false })]);
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill('SIGKILL'); } catch { lifecycleFailure('child_stop_failed'); }
      await Promise.race([exited, delay(3000, undefined, { ref: false })]);
    }
    if (child.exitCode === null && child.signalCode === null) lifecycleFailure('child_stop_failed');
  })();
  return Object.freeze({ exited, stop });
}
