// PHP 8.3's function JIT, which setup-php turns on, crashes long-running PHP processes:
// https://github.com/php/php-src/issues/26123
// Turns the JIT off for this runner and proves it in the command line and in `php -S`.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { php, root, run } from '../core/runtime.mjs';

const probe = `echo json_encode([
  'sapi' => PHP_SAPI,
  'ini' => php_ini_loaded_file(),
  'scanned' => array_values(array_filter(array_map('trim', explode(',', (string) php_ini_scanned_files())))),
  'buffer' => ini_get('opcache.jit_buffer_size'),
  'opcache' => ini_get('opcache.enable'),
  'jit' => function_exists('opcache_get_status') && (opcache_get_status(false)['jit']['on'] ?? false),
]);`;
// The step runs before the pinned core exists, so the default working directory of run() cannot be used.
const fromCommandLine = () => JSON.parse(run(php, ['-r', probe], { cwd: root }));

// Later files win. setup-php writes its JIT settings in the scan directory (99-pecl.ini), so a
// file sorting after it is needed; without a scan directory the loaded php.ini is extended.
function turnOff({ ini, scanned }) {
  const setting = 'opcache.jit_buffer_size=0\n';
  if (scanned.length === 0) {
    assert.ok(ini && existsSync(ini), 'PHP loads no .ini file that could turn the JIT off');
    appendFileSync(ini, `\n${setting}`);
    return;
  }
  const file = join(dirname(scanned[0]), 'zz-apollo-no-jit.ini');
  if (process.platform === 'win32') writeFileSync(file, setting);
  else {
    const written = spawnSync('sudo', ['tee', file], { input: setting, encoding: 'utf8' });
    assert.equal(written.status, 0, `Could not write ${file}: ${written.stderr}`);
  }
}

async function fromBuiltInServer() {
  const directory = mkdtempSync(join(tmpdir(), 'apollo-php-jit-'));
  const router = join(directory, 'router.php');
  writeFileSync(router, `<?php ${probe}`);
  const listener = createServer();
  await new Promise(done => listener.listen(0, '127.0.0.1', done));
  const { port } = listener.address();
  await new Promise(done => listener.close(done));
  const server = spawn(php, ['-S', `127.0.0.1:${port}`, router], { stdio: 'ignore', windowsHide: true });
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        return await (await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(5000) })).json();
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        await setTimeout(250);
      }
    }
    throw new Error('The PHP built-in server did not answer');
  } finally {
    server.kill();
    rmSync(directory, { recursive: true, force: true });
  }
}

const off = ({ buffer, jit }) => !jit && (buffer === false || /^0?[KMG]?$/i.test(buffer));

turnOff(fromCommandLine());
for (const state of [fromCommandLine(), await fromBuiltInServer()]) {
  console.log(`${state.sapi}: jit_buffer_size=${state.buffer} jit_on=${state.jit} opcache.enable=${state.opcache}`);
  console.log(`  php.ini: ${state.ini || 'none'}; scanned: ${state.scanned.join(', ') || 'none'}`);
  assert.ok(off(state), `The PHP JIT is still enabled for ${state.sapi}; see php/php-src#26123`);
}
