import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { core, php, root, run } from './runtime.mjs';

export function verifyFilamentAssets() {
  const report = JSON.parse(run(php, [resolve(root, 'tests/core/filament-assets.php')]));
  console.log(`Verified ${report.count} published Filament assets against locked sources`);
  return report.repeater;
}

export async function verifyFilamentAssetHttp(path) {
  const publicDirectory = resolve(core, 'public');
  // Port zero lets PHP bind an available loopback port without a reservation race.
  const server = spawn(php, ['-S', '127.0.0.1:0', '-t', publicDirectory], {
    cwd: core, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true,
  });
  const closed = new Promise(done => server.once('close', done));
  const lines = createInterface({ input: server.stderr });
  try {
    const [startup] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(5000) }),
      once(server, 'error').then(([error]) => { throw error; }),
      closed.then(() => { throw new Error('Filament asset HTTP server exited during startup'); }),
    ]);
    const address = /Development Server \((http:\/\/127\.0\.0\.1:\d+)\) started/.exec(startup);
    assert.ok(address, `Unexpected PHP HTTP startup: ${startup}`);
    const response = await fetch(new URL(path, address[1]), { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type') ?? '', /(?:application|text)\/javascript\b/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync(resolve(publicDirectory, `.${path}`)));
    console.log(`Verified HTTP 200 and JavaScript bytes for ${path}`);
  } finally {
    lines.close();
    server.kill();
    await closed;
  }
}
