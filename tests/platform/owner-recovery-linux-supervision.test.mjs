import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { supervise } from '../../scripts/platform/owner-supervision.mjs';

const childScript = fileURLToPath(new URL('./owner-recovery-supervision-child.mjs', import.meta.url));
const callerScript = fileURLToPath(new URL('./owner-recovery-supervision-caller.mjs', import.meta.url));
const denied = error => error?.message === 'Owner recovery unavailable.';
async function until(check) {
  const deadline = Date.now() + 6000;
  while (!check()) { assert.ok(Date.now() < deadline, 'Synthetic Linux process bound exceeded'); await delay(20); }
}
function state(identifier) {
  try {
    const raw = readFileSync(`/proc/${identifier}/stat`, 'utf8');
    const fields = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
    return { state: fields[0], start: fields[19] };
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
test('Linux owner supervisor bounds IO and rejects errors and malformed UTF-8', { skip: process.platform !== 'linux', timeout: 20000 }, async () => {
  assert.notEqual(process.getuid(), 0, 'Actual unprivileged Linux required');
  const code = "let text='';for await(const chunk of process.stdin)text+=chunk;process.stdout.write(JSON.stringify({args:process.argv.slice(1),text}));";
  const args = ['', 'with spaces', 'quotes"\\', 'España 日本'];
  const result = await supervise(process.execPath, ['--input-type=module', '-e', code, ...args], 'synthetic\ninput', process.env, 1000);
  assert.deepEqual(JSON.parse(result.output), { args, text: 'synthetic\ninput' });
  for (const code of ["process.exit(7)", "process.stdout.write('x'.repeat(16385))", "process.stderr.write('synthetic-diagnostic')",
    'process.stdout.write(Buffer.from([255]))']) {
    await assert.rejects(supervise(process.execPath, ['-e', code], '', process.env, 1000), denied);
  }
  await assert.rejects(supervise(process.execPath, [childScript, 'blocked', '.'], 'x'.repeat(16384), process.env, 200), denied);
});
test('Linux owner process group retires after exit, timeout, cancellation and caller death', { skip: process.platform !== 'linux', timeout: 45000 }, async () => {
  const parent = realpathSync(tmpdir());
  for (const mode of ['success', 'timeout', 'cancel', 'caller-death']) {
    const directory = mkdtempSync(join(parent, 'apollo-owner-tree-')); let caller, outcome;
    try {
      if (mode === 'caller-death') {
        caller = spawn(process.execPath, [callerScript, directory], { env: process.env, stdio: 'ignore' });
        outcome = once(caller, 'close');
      } else {
        outcome = supervise(process.execPath, [childScript, 'tree', directory], '', process.env, mode === 'timeout' ? 1500 : 12000)
          .then(value => ({ value }), error => ({ error }));
      }
      await until(() => existsSync(join(directory, 'tree-ready')));
      const identifiers = JSON.parse(readFileSync(join(directory, 'tree-ready'), 'utf8'));
      assert.ok(identifiers.length === 2 && identifiers.every(id => Number.isInteger(id) && id > 0));
      const before = identifiers.map(state);
      assert.ok(before.every(value => value && value.state !== 'Z'), 'Both processes must be live before the retirement trigger');
      if (mode === 'success') writeFileSync(join(directory, 'release'), '', { flag: 'wx' });
      if (mode === 'cancel') process.emit('SIGTERM');
      if (mode === 'caller-death') caller.kill('SIGKILL');
      const result = await outcome;
      if (mode === 'success') assert.deepEqual(result.value, { code: 0, output: '' });
      else if (mode !== 'caller-death') assert.ok(denied(result.error));
      await until(() => identifiers.every((id, index) => {
        const now = state(id);
        return !now || now.state === 'Z' || now.start !== before[index].start;
      }));
    } finally {
      if (caller && caller.exitCode === null && caller.signalCode === null) caller.kill('SIGKILL');
      if (mode !== 'caller-death') process.emit('SIGTERM');
      assert.equal(dirname(directory), parent); assert.equal(realpathSync(directory), directory);
      assert.ok(readdirSync(directory).every(name => ['descendant-ready', 'tree-ready', 'release'].includes(name)));
      rmSync(directory, { recursive: true });
    }
  }
  console.log('Apollo owner Linux supervision verified');
});
