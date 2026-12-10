import assert from 'node:assert/strict';
import { chmodSync, closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { withCustodySession } from '../../../scripts/platform/backup/custody-session.mjs';

// A stand-in for the native adapter that speaks its line protocol. The adapter
// itself is exercised against real accounts by tests/isolation/custody-journal.mjs.
const FAKE = `
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const log = process.env.FAKE_LOG;
let ids = 2;
let lingering = false;
for (let index = 0; index < process.argv.length - 2; index += 3) console.log('d 1 ' + process.argv[index + 4] + ' 0 0 448 4096');
console.log('OK');
for await (const line of createInterface({ input: process.stdin })) {
  const [command, parent, , ino] = line.split('\\t');
  appendFileSync(log, command + '\\n');
  if (command === 'list' && parent === 'hang') continue;
  if (command === 'read' && parent === 'oversized') {
    // The record is announced, then more bytes than the controller will ever consume.
    console.log('f 1 ' + ino + ' 0 0 384 67108864');
    process.stdout.write(Buffer.alloc(16 << 20));
    continue;
  }
  if (command === 'dir') console.log('d 1 ' + ino + ' 0 0 1528 0\\n' + ids++);
  else if (command === 'stat') console.log('d 1 ' + ino + ' 0 0 1528 0');
  else if (command === 'sync' && parent === 'linger') lingering = true;
  console.log('OK');
}
if (lingering) setInterval(() => {}, 1 << 30);
`;

test('custody adapter session', { skip: process.platform === 'win32' }, async t => {
  const base = mkdtempSync(join(tmpdir(), 'apollo-session-'));
  const log = join(base, 'log');
  const script = join(base, 'fake.mjs');
  const binary = join(base, 'adapter');
  writeFileSync(script, FAKE);
  writeFileSync(log, '');
  writeFileSync(binary, `#!/bin/sh\nFAKE_LOG=${log} exec ${process.execPath} ${script} "$@"\n`);
  chmodSync(binary, 0o755);
  const lock = openSync(base, 'r');
  t.after(() => { closeSync(lock); rmSync(base, { recursive: true, force: true }); });
  const commands = () => readFileSync(log, 'utf8').split('\n').filter(Boolean);
  const open = (operation, options) => withCustodySession(binary, [base], lock, operation, options);

  await t.test('a registered directory keeps its handle and is checked again', async () => {
    const ids = await open(async session => {
      const first = await session.dir('0', 'child', '7');
      const again = await session.dir('0', 'child', '7');
      const other = await session.dir('0', 'child', '8');
      assert.equal(again.id, first.id);
      assert.notEqual(other.id, first.id);
      assert.equal(again.mode, 0o2770);
      return [first.id, again.id, other.id];
    });
    assert.equal(ids.length, 3);
    assert.deepEqual(commands(), ['dir', 'stat', 'dir']);
  });

  await t.test('an idle adapter is not timed', async () => {
    const entries = await open(async session => {
      await session.list('0');
      await new Promise(resolve => setTimeout(resolve, 900));
      return session.list('0');
    }, { commandMs: 300 });
    assert.equal(entries.size, 0);
  });

  await t.test('an adapter that does not exit after its input ends is killed', { timeout: 5000 }, async () => {
    await assert.rejects(open(session => session.sync('linger'), { commandMs: 300 }), { code: 'backup_recovery_uncertain' });
  });

  await t.test('a validation that throws with unconsumed output kills the adapter and ends', { timeout: 10000 }, async () => {
    const consumed = [];
    await assert.rejects(
      open(session => session.read('oversized', 'record', '5', () => { throw new Error('secret detail of an oversized record'); },
        async chunk => { consumed.push(chunk.length); }), { commandMs: 8000 }),
      error => error.code === 'backup_recovery_uncertain' && !/secret/.test(error.message));
    assert.deepEqual(consumed, []);
  });

  await t.test('a command that never answers is killed at its deadline', async () => {
    await assert.rejects(open(session => session.list('hang'), { commandMs: 300 }), { code: 'backup_recovery_uncertain' });
  });
});
