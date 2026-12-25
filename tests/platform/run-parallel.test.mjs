import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('../../scripts/ci/run-parallel.mjs', import.meta.url));

/** Runs the named scripts side by side, each from its own file so no shell quoting is involved. */
function parallel(scripts) {
  const directory = mkdtempSync(join(tmpdir(), 'apollo-parallel-'));
  try {
    const tasks = Object.entries(scripts).map(([name, source]) => {
      const file = join(directory, `${name}.mjs`);
      writeFileSync(file, source.replaceAll('$DIR', directory.replaceAll('\\', '/')));
      return `${name}="${process.execPath}" "${file}"`;
    });
    const result = spawnSync(process.execPath, [runner, ...tasks], { encoding: 'utf8', timeout: 30_000 });
    let pid;
    try { pid = Number(readFileSync(join(directory, 'pid'), 'utf8')); } catch { pid = undefined; }
    return { ...result, pid };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

// Alternates both streams with pauses, so that the two parts really overlap.
const talk = (name, code) => `
for (let line = 0; line < 5; line++) {
  (line % 2 ? process.stderr : process.stdout).write('${name} ' + line + '\\n');
  await new Promise(done => setTimeout(done, 40));
}
process.exitCode = ${code};
`;
const lines = name => [0, 1, 2, 3, 4].map(line => `${name} ${line}`).join('\n');

for (const [title, first, second, expected] of [
  ['both parts pass', 0, 0, 0],
  ['the first part fails', 3, 0, 3],
  ['the second part fails', 0, 4, 4],
]) {
  test(title, () => {
    const { status, stdout } = parallel({ alpha: talk('alpha', first), beta: talk('beta', second) });
    assert.equal(status, expected, stdout);
    for (const [name, code] of [['alpha', first], ['beta', second]]) {
      assert.ok(stdout.includes(`${lines(name)}\n`), `${name} output is complete and unmixed:\n${stdout}`);
      assert.equal(stdout.includes(`::error::${name} failed with exit code ${code}`), code !== 0, stdout);
    }
  });
}

test('a process left behind by a failed part does not stay alive', { skip: process.platform === 'win32' }, () => {
  const { status, pid, stdout } = parallel({
    alpha: `
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const orphan = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' });
orphan.unref();
writeFileSync('$DIR/pid', String(orphan.pid));
process.exitCode = 5;
`,
    beta: talk('beta', 0),
  });
  assert.equal(status, 5, stdout);
  assert.ok(pid > 0);
  // Killed with its group; give the system a moment to reap it.
  for (let attempt = 0; attempt < 50; attempt++) {
    try { process.kill(pid, 0); } catch { return; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  assert.fail('The orphan is still alive');
});

test('a cancelled step still prints what each part had written', { skip: process.platform === 'win32' }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'apollo-parallel-'));
  try {
    const tasks = ['alpha', 'beta'].map(name => {
      const file = join(directory, `${name}.mjs`);
      writeFileSync(file, `
import { writeFileSync } from 'node:fs';
process.stdout.write('${name} was running\\n');
writeFileSync('${directory}/${name}.ready', '');
setTimeout(() => {}, 60_000);
`);
      return `${name}="${process.execPath}" "${file}"`;
    });
    const child = spawn(process.execPath, [runner, ...tasks], { stdio: ['ignore', 'pipe', 'inherit'], timeout: 30_000 });
    let stdout = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    const closed = new Promise(done => child.once('close', done));
    while (!['alpha', 'beta'].every(name => existsSync(join(directory, `${name}.ready`)))) {
      assert.equal(child.exitCode, null, stdout);
      await new Promise(done => setTimeout(done, 50));
    }
    child.kill('SIGTERM');
    assert.equal(await closed, 143, stdout);
    for (const name of ['alpha', 'beta']) assert.ok(stdout.includes(`${name} was running\n`), stdout);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
