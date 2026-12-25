// Runs independent parts of one CI step at the same time: node run-parallel.mjs "name=shell command" ...
// Each part writes both streams to its own file and is printed whole when it ends. A failed part never
// stops the others; the step exits with the code of the first failed part in argument order.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const posix = process.platform !== 'win32';
const directory = mkdtempSync(join(tmpdir(), 'apollo-ci-parallel-'));
const tasks = process.argv.slice(2).map((argument, index) => {
  const split = argument.indexOf('=');
  assert.ok(split > 0 && split < argument.length - 1, 'Expected name=command');
  return { name: argument.slice(0, split), command: argument.slice(split + 1), log: join(directory, `${index}.log`) };
});
assert.ok(tasks.length > 1, 'Expected at least two parts');

/** Signals everything the part started; a part that already left nothing behind is not an error. */
function signalTree(task, signal) {
  if (!posix) { spawnSync('taskkill', ['/pid', String(task.child.pid), '/t', '/f'], { stdio: 'ignore' }); return; }
  try { process.kill(-task.child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
}

function report(task, outcome) {
  if (task.reported) return;
  task.reported = true;
  const seconds = Math.round((Date.now() - task.started) / 1000);
  const output = readFileSync(task.log, 'utf8');
  process.stdout.write(`::group::${task.name} (${outcome}, ${seconds}s)\n${output}${output === '' || output.endsWith('\n') ? '' : '\n'}::endgroup::\n`);
}

let cancelled = false;
const finished = tasks.map(task => new Promise(done => {
  const log = openSync(task.log, 'w');
  task.started = Date.now();
  // Its own process group, so that whatever it leaves running can be stopped with it.
  task.child = spawn(task.command, { shell: true, detached: posix, stdio: ['ignore', log, log] });
  closeSync(log);
  const end = code => {
    task.code = code;
    if (posix) signalTree(task, 'SIGKILL');
    report(task, cancelled ? 'interrupted' : `exit ${code}`);
    if (code !== 0 && !cancelled) process.stdout.write(`::error::${task.name} failed with exit code ${code}\n`);
    done();
  };
  task.child.once('error', () => end(1));
  task.child.once('exit', (code, signal) => end(signal ? 1 : code));
}));

// A cancelled or timed out job must still show what every part had written. The runner only signals the
// step's own process, so the workflow has to start this script with exec.
for (const [signal, status] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(signal, () => {
    if (cancelled) return;
    cancelled = true;
    const running = tasks.filter(task => !task.reported);
    // SIGINT lets Playwright close the web server it started before the group is killed.
    for (const task of running) signalTree(task, 'SIGINT');
    globalThis.setTimeout(() => {
      for (const task of running) { signalTree(task, 'SIGKILL'); report(task, 'interrupted'); }
      process.exit(status);
    }, 3000);
  });
}

await Promise.all(finished);
if (!cancelled) {
  rmSync(directory, { recursive: true, force: true });
  process.exitCode = tasks.find(task => task.code !== 0)?.code ?? 0;
}
