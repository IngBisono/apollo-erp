import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { php, root } from '../../../scripts/core/runtime.mjs';
import { waitForBackupControl } from '../../../scripts/platform/backup/control.mjs';
import { backupFixture, opaqueFailure } from './fixture.mjs';

test('restore watchdog allows the PHP subprocess budgets before requesting cooperative cleanup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cancellationDirectory = join(backupFixture(t).owned, 'restore-cancel');
  const child = Object.assign(new EventEmitter(), {
    pid: 1, exitCode: null, signalCode: null, stdout: new PassThrough(), stderr: new PassThrough(),
    kill: t.mock.fn(() => { child.signalCode = 'SIGTERM'; child.emit('close', null, 'SIGTERM'); }),
  });
  const result = waitForBackupControl(child, { cancellationDirectory });
  const rejected = assert.rejects(result, error => opaqueFailure(error) && error.code === 'backup_recovery_uncertain');
  // Docker endpoint, version, conversion and psql may each consume 120 s.
  t.mock.timers.tick(4 * 122_000);
  assert.equal(existsSync(cancellationDirectory), false);
  assert.equal(child.kill.mock.callCount(), 0);
  t.mock.timers.tick(112_000);
  assert.equal(existsSync(cancellationDirectory), true);
  t.mock.timers.tick(14_999);
  assert.equal(child.kill.mock.callCount(), 0);
  child.exitCode = 1;
  child.emit('close', 1, null);
  await rejected;
  assert.equal(existsSync(cancellationDirectory), false);
  t.mock.timers.tick(1);
  assert.equal(child.kill.mock.callCount(), 0);
});

test('PHP observes cancellation during a subprocess and unwinds through cleanup', async t => {
  const f = backupFixture(t);
  const cancellationDirectory = join(f.owned, 'restore-cancel');
  const sql = join(f.owned, 'synthetic.sql');
  const completed = join(f.owned, 'unexpected-completion');
  const program = String.raw`
    require $argv[1];
    $output = fopen($argv[2], 'wb');
    try {
        Apollo\Platform\Runtime\BackupProcess::run(
            [$argv[3], '-e', 'process.stdout.write("ready\\n"); setTimeout(() => require("node:fs").writeFileSync(process.argv[1], ""), 2500)', $argv[4]],
            getenv(), null, $output);
        exit(2);
    } catch (RuntimeException) {
        echo "cancelled\n";
    } finally {
        fclose($output);
        unlink($argv[2]);
    }
  `;
  const child = spawn(php, ['-r', program, join(root, 'modules/Apollo/Platform/src/Runtime/BackupProcess.php'),
    sql, process.execPath, completed], {
    windowsHide: true, env: { ...process.env, APOLLO_BACKUP_RESTORE_CANCEL: cancellationDirectory },
  });
  const closed = once(child, 'close');
  t.after(() => closed);
  let stdout = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await readFile(sql, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    })).startsWith('ready')) break;
    await delay(10);
  }
  assert.match(await readFile(sql, 'utf8'), /^ready/);
  mkdirSync(cancellationDirectory);
  assert.deepEqual(await closed, [0, null]);
  assert.equal(stdout, 'cancelled\n');
  assert.equal(existsSync(sql), false);
  assert.equal(existsSync(completed), false);
});

test('PHP keeps captured stdout intact while polling for restore cancellation', async t => {
  const f = backupFixture(t);
  const program = String.raw`
    require $argv[1];
    echo Apollo\Platform\Runtime\BackupProcess::run([$argv[2], '-r', 'echo "apollo-capture-ok";'], getenv());
  `;
  const child = spawn(php, ['-r', program, join(root, 'modules/Apollo/Platform/src/Runtime/BackupProcess.php'), php], {
    windowsHide: true, env: { ...process.env, APOLLO_BACKUP_RESTORE_CANCEL: join(f.owned, 'restore-cancel') },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const [code] = await once(child, 'close');
  assert.equal(stdout, 'apollo-capture-ok', stderr);
  assert.equal(code, 0, stderr);
});
