import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { decodeWindowsOwnerReport, supervise } from '../../scripts/platform/owner-supervision.mjs';
import { createWindowsOwnerFixture, windowsOwnerEnvironment, windowsPowerShell } from './owner-policy-windows-fixture.mjs';

const childScript = fileURLToPath(new URL('./owner-recovery-supervision-child.mjs', import.meta.url));
const callerScript = fileURLToPath(new URL('./owner-recovery-supervision-caller.mjs', import.meta.url));
const observerScript = fileURLToPath(new URL('./owner-recovery-process-observer.ps1', import.meta.url));
const unavailable = error => error?.message === 'Owner recovery unavailable.';
async function until(check, milliseconds = 6000) {
  const deadline = Date.now() + milliseconds;
  while (!check()) { assert.ok(Date.now() < deadline, 'Owned process readiness timed out'); await delay(20); }
}
async function holdProcesses(pids) {
  const observer = spawn(windowsPowerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-File', observerScript], {
    env: windowsOwnerEnvironment(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '', stderr = '';
  observer.stdout.on('data', bytes => { stdout += bytes; }); observer.stderr.on('data', bytes => { stderr += bytes; });
  observer.stdin.on('error', () => {});
  const closed = once(observer, 'close');
  observer.stdin.write(JSON.stringify(pids) + '\n');
  try {
    await until(() => stdout.startsWith('HELD') || observer.exitCode !== null || observer.signalCode !== null);
    assert.ok(stdout.startsWith('HELD') && stderr === '', 'Could not hold exact synthetic process handles');
    return {
      async verify() {
        observer.stdin.end('verify\n');
        const [code] = await closed;
        assert.ok(code === 0 && stdout.replace(/\r/g, '') === 'HELD\nRETIRED' && stderr === '', 'Owned processes were not retired');
      },
      close() { observer.kill(); },
    };
  } catch (error) { observer.kill(); throw error; }
}

test('Windows supervision report decoder rejects untrusted encodings and fields', () => {
  const source = { code: 0, encoded: Buffer.from('synthetic-result').toString('base64') };
  assert.deepEqual(decodeWindowsOwnerReport(JSON.stringify(source)), { code: 0, output: 'synthetic-result' });
  for (const invalid of ['null', '[]', '{', JSON.stringify({ ...source, code: 1 }), JSON.stringify({ ...source, secret: 'canary' }),
    JSON.stringify({ ...source, encoded: source.encoded + '\n' }), JSON.stringify({ ...source, encoded: '/w==' }),
    JSON.stringify({ ...source, encoded: Buffer.alloc(16385).toString('base64') })]) {
    assert.throws(() => decodeWindowsOwnerReport(invalid), unavailable);
  }
});

test('Windows supervision preserves argv/input and refuses failed or oversized output', { skip: process.platform !== 'win32', timeout: 45000 }, async () => {
  const args = ['', 'spaces here', 'quotes"and\\', 'España 日本', '\\trailing\\'];
  const input = 'synthetic\nstdin\t'.repeat(50);
  const script = "let input='';for await(const chunk of process.stdin)input+=chunk;process.stdout.write(JSON.stringify({args:process.argv.slice(1),input}));";
  const result = await supervise(process.execPath, ['--input-type=module', '-e', script, ...args], input, windowsOwnerEnvironment(), 3000);
  assert.deepEqual(JSON.parse(result.output), { args, input });
  for (const script of ["process.stdout.write('synthetic-error');process.exitCode=7;", "process.stdout.write('x'.repeat(16385));",
    "process.stdout.write('synthetic-result');process.stderr.write('synthetic-diagnostic');"]) {
    await assert.rejects(supervise(process.execPath, ['-e', script], '', windowsOwnerEnvironment(), 3000), unavailable);
  }
  const started = Date.now();
  await assert.rejects(supervise(process.execPath, [childScript, 'blocked', '.'], 'x'.repeat(16384), windowsOwnerEnvironment(), 500), unavailable);
  assert.ok(Date.now() - started < 12000, 'Blocked stdin escaped the execution bound');
});

test('Windows Job retires exact held descendants after exit, timeout, cancellation and caller death', { skip: process.platform !== 'win32', timeout: 90000 }, async () => {
  for (const mode of ['success', 'timeout', 'cancel', 'caller-death']) {
    const fixture = createWindowsOwnerFixture(); let observer, caller, outcome;
    try {
      if (mode === 'caller-death') {
        caller = spawn(process.execPath, [callerScript, fixture.root], { env: windowsOwnerEnvironment(), windowsHide: true, stdio: 'ignore' });
        outcome = once(caller, 'close');
      } else {
        outcome = supervise(process.execPath, [childScript, 'tree', fixture.root], '', windowsOwnerEnvironment(), mode === 'timeout' ? 2500 : 12000)
          .then(value => ({ value }), error => ({ error }));
      }
      await until(() => existsSync(join(fixture.root, 'tree-ready')));
      observer = await holdProcesses(JSON.parse(readFileSync(join(fixture.root, 'tree-ready'), 'utf8')));
      if (mode === 'success') writeFileSync(join(fixture.root, 'release'), '', { flag: 'wx' });
      if (mode === 'cancel') process.emit('SIGTERM');
      if (mode === 'caller-death') caller.kill();
      const result = await outcome;
      if (mode === 'success') assert.deepEqual(result.value, { code: 0, output: '' });
      else if (mode !== 'caller-death') assert.ok(unavailable(result.error), 'Expected bounded generic execution refusal');
      await observer.verify();
    } finally {
      if (caller && caller.exitCode === null && caller.signalCode === null) caller.kill();
      // Exact live caller handle / the supervisor's own cancellation listener,
      // never taskkill or a PID read from a test artifact.
      if (mode !== 'caller-death') process.emit('SIGTERM');
      observer?.close(); fixture.close();
    }
  }
  console.log('Apollo owner Windows supervision verified');
});
