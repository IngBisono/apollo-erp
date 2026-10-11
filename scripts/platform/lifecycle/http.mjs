import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root } from '../../core/runtime.mjs';
import { prepareDeployment } from '../runtime-launcher.mjs';
import { lifecycleFailure, verifyRelease } from './release.mjs';

export async function launchDeploymentHttp(absoluteDescriptor, { systemEnvironment = process.env,
  readyTimeoutMs = 15000 } = {}) {
  let child;
  let exited;
  const stop = async () => {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    child.kill();
    await Promise.race([exited, delay(3000, undefined, { ref: false })]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await Promise.race([exited, delay(3000, undefined, { ref: false })]);
    }
    if (child.exitCode === null && child.signalCode === null) lifecycleFailure('http_stop_failed');
  };
  try {
    if (!Number.isInteger(readyTimeoutMs) || readyTimeoutMs < 100 || readyTimeoutMs > 60000) lifecycleFailure();
    const { layout, environment } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    const descriptor = layout.descriptor;
    const origin = new URL(descriptor.trusted_origin);
    if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port) lifecycleFailure();
    verifyRelease(descriptor.release_sha); assertCheckout(); assertCoreComposition();
    const instance = randomUUID();
    child = spawn(php, ['-d', 'display_errors=0', '-d', 'log_errors=0', '-S', `127.0.0.1:${origin.port}`,
      '-t', join(root, 'apps/apollo'), join(root, 'apps/apollo/deployment-router.php')], {
      cwd: root, env: { ...environment, APOLLO_HTTP_INSTANCE: instance }, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'],
    });
    let failed = false;
    exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', () => { failed = true; resolve(); }); });
    const deadline = Date.now() + readyTimeoutMs;
    while (Date.now() < deadline) {
      if (failed || child.exitCode !== null || child.signalCode !== null) lifecycleFailure('http_start_failed');
      try {
        const response = await fetch(`${origin.origin}/api/apollo/v1/session`, {
          headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(1000),
        });
        if (response.status === 200 && response.headers.get('X-Apollo-Listener') === instance) {
          const value = await response.json();
          if (value?.data?.authenticated === false) {
            return Object.freeze({ origin: origin.origin, descriptor, pid: child.pid, stop });
          }
        }
      } catch { /* Startup connection failures are bounded by the owned deadline. */ }
      await delay(100);
    }
    lifecycleFailure('http_start_failed');
  } catch {
    await stop();
    lifecycleFailure('http_start_failed');
  }
}
