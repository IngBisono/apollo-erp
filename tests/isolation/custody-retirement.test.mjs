import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  chmodSync, chownSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from '../../scripts/core/runtime.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');

test('historical checkpoint retirement uses the adapter and keeps diagnostic material private', { timeout: 60_000 }, async () => {
  assert.equal(process.getuid?.(), 0);
  const binary = process.env.APOLLO_CUSTODY_BINARY;
  assert.ok(binary);
  const dir = mkdtempSync('/var/lib/apollo-retirement-');
  chmodSync(dir, 0o755);
  const token = 'retire' + dir.slice(-6).toLowerCase();
  const ctl = token + 'ctl';
  const rt = token + 'rt';
  const admission = '/var/lib/apollo/' + token;
  const users = [];
  const admin = (program, args) => execFileSync(program, args, { encoding: 'utf8' }).trim();
  const run = (user, args) => spawnSync('/usr/sbin/runuser', ['-u', user, '--', ...args], { encoding: 'utf8', timeout: 30_000 });
  const makeDirectory = (path, uid, gid, mode) => {
    mkdirSync(path, { mode });
    chownSync(path, uid, gid);
    return path;
  };
  try {
    for (const user of [ctl, rt]) {
      admin('/usr/sbin/useradd', ['-M', '-U', '-s', '/usr/sbin/nologin', user]);
      users.push(user);
    }
    const uid = user => Number(admin('/usr/bin/id', ['-u', user]));
    const gid = user => Number(admin('/usr/bin/id', ['-g', user]));
    const privateDirectory = path => makeDirectory(path, uid(ctl), gid(ctl), 0o700);
    const runtime = privateDirectory(join(dir, 'runtime'));
    const custody = privateDirectory(join(dir, 'custody'));
    const quarantine = privateDirectory(join(dir, 'quarantine'));
    const backup = privateDirectory(join(dir, 'backup'));
    mkdirSync('/var/lib/apollo', { recursive: true, mode: 0o755 });
    makeDirectory(admission, uid(ctl), gid(ctl), 0o750);
    const adapter = join(dir, 'adapter');
    cpSync(binary, adapter);
    chownSync(adapter, 0, 0);
    chmodSync(adapter, 0o755);
    const node = join(dir, 'node');
    cpSync(process.execPath, node);
    chmodSync(node, 0o755);
    cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
    const module = join(dir, 'scripts/platform/adoption/retire-checkpoints.mjs');
    const invoke = () => run(ctl, [node, '--input-type=module', '-e', `
      import { retireLegacyCheckpoints } from ${JSON.stringify(module)};
      import { withCustodyLock } from ${JSON.stringify(join(dir, 'scripts/platform/custody-lock.mjs'))};
      import { closeAdmission, retainOfflineAdmission } from ${JSON.stringify(join(dir, 'scripts/platform/admission.mjs'))};
      const token = ${JSON.stringify(token)};
      const descriptor = {
        schema_version: 1, operator_id: 'retirement', installation_id: '12345678-0000-4000-8000-000000000000',
        environment: 'local', database_name: 'retirement', trusted_origin: 'http://127.0.0.1', cookie_name: 'retirement',
        runtime_root: ${JSON.stringify(runtime)}, custody_root: ${JSON.stringify(custody)},
        principals: {
          control: { user: ${JSON.stringify(ctl)}, group: ${JSON.stringify(ctl)}, uid: ${uid(ctl)}, gid: ${gid(ctl)} },
          runtime: { user: ${JSON.stringify(rt)}, group: ${JSON.stringify(rt)}, uid: ${uid(rt)}, gid: ${gid(rt)} },
          shared_group: ${JSON.stringify(rt)},
        },
        units: Object.fromEntries(Object.entries({
          slice: 'slice', http: 'http.service', worker: 'worker.service', about_pre: 'about-pre.service',
          about_rollback: 'about-rollback.service', observe: 'observe-report.service', observe_evaluate: 'observe-evaluate.service',
        }).map(([key, suffix]) => [key, 'apollo-' + token + (key === 'slice' ? '.' : '-') + suffix])),
      };
      try {
        const count = await withCustodyLock(descriptor, lock => {
          closeAdmission(descriptor, lock);
          retainOfflineAdmission(descriptor, lock);
          return retireLegacyCheckpoints({ descriptor, binary: ${JSON.stringify(adapter)},
            quarantine: ${JSON.stringify(quarantine)}, backupRoot: ${JSON.stringify(backup)}, legacyUids: [${uid(ctl)}] }, lock);
        });
        console.log(count);
      } catch (error) {
        console.error(error.code);
        process.exitCode = 7;
      }
    `]);
    privateDirectory(join(runtime, 'storage'));
    for (const [app, privateName, checkpoint] of [['app', 'private', 'checkpoints'], ['APP', 'Private', 'CheckPoints']]) {
      privateDirectory(join(runtime, 'storage', app));
      privateDirectory(join(runtime, 'storage', app, privateName));
      const path = privateDirectory(join(runtime, 'storage', app, privateName, checkpoint));
      writeFileSync(join(path, 'decoy'), 'historical material', { mode: 0o644 });
      // The operation retires opaque data without opening its descendants.
      symlinkSync('/nonexistent', join(path, 'unknown-link'));
    }
    const reserved = join(runtime, 'storage/app/private/checkpoints');
    const alias = join(runtime, 'storage/app/private/CHECKP~1');
    symlinkSync(reserved, alias);
    const original = readFileSync(module, 'utf8');
    const mutate = (from, to, check) => {
      const mutation = original.replace(from, to);
      assert.notEqual(mutation, original);
      try {
        writeFileSync(module, mutation);
        check();
      } finally {
        writeFileSync(module, original);
      }
      assert.equal(readFileSync(module, 'utf8'), original);
    };
    const writer = spawn('/usr/sbin/runuser', ['-u', ctl, '--', node, '-e', `
      const fd = require('node:fs').openSync(process.argv[1], 'a');
      process.stdout.write(String(process.pid) + '\\n');
      setInterval(() => require('node:fs').writeSync(fd, 'x'), 100);
    `, join(reserved, 'active')], { stdio: ['ignore', 'pipe', 'pipe'] });
    const exited = once(writer, 'close');
    let writerPid;
    try {
      const [chunk] = await Promise.race([
        once(writer.stdout, 'data'),
        exited.then(() => assert.fail('The legacy writer did not open its file')),
      ]);
      writerPid = Number(chunk.toString().trim());
      assert.ok(writerPid > 1);
      const rejected = invoke();
      assert.equal(rejected.status, 7, rejected.stderr);
      assert.equal(rejected.stderr.trim(), 'adoption_writers_active');
      assert.ok(existsSync(join(reserved, 'active')));
      assert.deepEqual(readdirSync(quarantine), []);
      mutate('    assertNoLegacyWriters(descriptor, legacyUids);', '', () => {
        const bypass = invoke();
        assert.equal(bypass.status, 7, bypass.stderr);
        assert.equal(bypass.stderr.trim(), 'adoption_checkpoints_uncertain', 'The bypass must reach the alias guard');
        assert.deepEqual(readdirSync(quarantine), []);
      });
    } finally {
      if (writerPid) process.kill(writerPid, 'SIGKILL');
      else writer.kill('SIGTERM');
      await exited;
    }
    const rejected = invoke();
    assert.equal(rejected.status, 7, rejected.stderr);
    assert.equal(rejected.stderr.trim(), 'adoption_checkpoints_uncertain');
    assert.deepEqual(readdirSync(quarantine), []);
    assert.ok(existsSync(reserved));
    mutate('for (const name of children.keys()) backupRelativePath', 'for (const name of []) backupRelativePath', () => {
      const bypass = invoke();
      assert.equal(bypass.status, 0, bypass.stderr);
      assert.equal(bypass.stdout.trim(), '2');
      assert.equal(statSync(quarantine).mode & 0o777, 0o700);
    });
    rmSync(alias);
    // Restore the inputs under exclusion and exercise the actual successful path.
    for (const path of ['storage/app/private/checkpoints', 'storage/APP/Private/CheckPoints']) {
      renameSync(join(quarantine, digest(path)), join(runtime, path));
    }
    // Occupy the second target and observe the durable result of the first rename.
    const collision = privateDirectory(join(quarantine, digest('storage/app/private/checkpoints')));
    writeFileSync(join(collision, 'keep'), 'existing data');
    const interrupted = invoke();
    assert.equal(interrupted.status, 7, interrupted.stderr);
    assert.equal(interrupted.stderr.trim(), 'adoption_checkpoints_uncertain');
    assert.ok(!existsSync(join(runtime, 'storage/APP/Private/CheckPoints')));
    assert.ok(existsSync(reserved));
    assert.equal(readFileSync(join(collision, 'keep'), 'utf8'), 'existing data');
    assert.ok(statSync(join(admission, 'admission-closed')).size > 0);
    rmSync(collision, { recursive: true });
    const retired = invoke();
    assert.equal(retired.status, 0, retired.stderr);
    assert.equal(retired.stdout.trim(), '1');
    assert.ok(!existsSync(reserved));
    assert.deepEqual(readdirSync(backup), []);
    for (const entry of readdirSync(quarantine)) {
      const path = join(quarantine, entry, 'decoy');
      assert.equal(readFileSync(path, 'utf8'), 'historical material');
      assert.equal(run(rt, ['/usr/bin/test', '-r', path]).status, 1);
    }
    const rerun = invoke();
    assert.equal(rerun.status, 0, rerun.stderr);
    assert.equal(rerun.stdout.trim(), '0');
    assert.ok(statSync(join(admission, 'admission-closed')).size > 0);
  } finally {
    for (const user of users) admin('/usr/sbin/userdel', [user]);
    rmSync(admission, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
