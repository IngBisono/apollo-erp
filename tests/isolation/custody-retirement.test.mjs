import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  chmodSync, chownSync, closeSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync,
  readFileSync, readSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { constants as osConstants } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from '../../scripts/core/runtime.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
// Three spellings of the reserved prefix: storage, APP/Private and a second storage
// directory whose own components differ in case.
const RESERVED = ['storage/app/private/checkpoints', 'storage/APP/Private/CheckPoints', 'Storage/App/PRIVATE/checkpoints'];

test('historical checkpoint retirement uses the adapter and keeps diagnostic material private', { timeout: 120_000 }, async t => {
  assert.equal(process.getuid?.(), 0);
  const binary = process.env.APOLLO_CUSTODY_BINARY;
  assert.ok(binary);
  const injected = readFileSync(binary).includes('APOLLO_CUSTODY_INJECT');
  assert.equal(injected, process.env.APOLLO_CUSTODY_INJECTION === '1', 'Injection points exist only in the sanitized test build');
  const dir = mkdtempSync('/var/lib/apollo-retirement-');
  chmodSync(dir, 0o755);
  const token = 'retire' + dir.slice(-6).toLowerCase();
  const ctl = token + 'ctl';
  const rt = token + 'rt';
  const admission = '/var/lib/apollo/' + token;
  const users = [];
  const mounted = [];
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
    // The controller reaches the adapter through a wrapper that records every
    // protocol request, so the commands that were issued are observable. The
    // injection point, if any, is armed through the `inject` file.
    const real = join(dir, 'adapter-real');
    cpSync(binary, real);
    chmodSync(real, 0o755);
    const adapter = join(dir, 'adapter');
    const trace = join(dir, 'trace');
    const adapterErrors = join(dir, 'adapter-errors');
    for (const log of [trace, adapterErrors]) {
      writeFileSync(log, '');
      chownSync(log, uid(ctl), gid(ctl));
    }
    writeFileSync(adapter, [
      '#!/bin/bash',
      `if [ -r ${JSON.stringify(join(dir, 'inject'))} ]; then APOLLO_CUSTODY_INJECT=$(/bin/cat ${JSON.stringify(join(dir, 'inject'))}); export APOLLO_CUSTODY_INJECT; fi`,
      'export ASAN_OPTIONS=detect_leaks=1 UBSAN_OPTIONS=halt_on_error=1',
      // The adapter is exec'd, so it alone owns stdout and its exit is seen at once.
      `exec ${JSON.stringify(real)} "$@" < <(/usr/bin/tee -a ${JSON.stringify(trace)}) 2>${JSON.stringify(adapterErrors)}`, '',
    ].join('\n'), { mode: 0o755 });
    const node = join(dir, 'node');
    cpSync(process.execPath, node);
    chmodSync(node, 0o755);
    cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
    const module = join(dir, 'scripts/platform/adoption/retire-checkpoints.mjs');
    const separation = join(dir, 'scripts/platform/adoption/mount-separation.mjs');
    const command = (retired = quarantine, custodyPath = custody) => [node, '--input-type=module', '-e', `
      import { retireLegacyCheckpoints } from ${JSON.stringify(module)};
      import { withCustodyLock } from ${JSON.stringify(join(dir, 'scripts/platform/custody-lock.mjs'))};
      import { closeAdmission, retainOfflineAdmission } from ${JSON.stringify(join(dir, 'scripts/platform/admission.mjs'))};
      const token = ${JSON.stringify(token)};
      const descriptor = {
        schema_version: 1, operator_id: 'retirement', installation_id: '12345678-0000-4000-8000-000000000000',
        environment: 'local', database_name: 'retirement', trusted_origin: 'http://127.0.0.1', cookie_name: 'retirement',
        runtime_root: ${JSON.stringify(runtime)}, custody_root: ${JSON.stringify(custodyPath)},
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
            quarantine: ${JSON.stringify(retired)}, backupRoot: ${JSON.stringify(backup)}, legacyUids: [${uid(ctl)}] }, lock);
        });
        console.log(count);
      } catch (error) {
        console.error(error.code);
        if (error.code === 'adoption_checkpoints_cross_mount') console.error(error.message);
        process.exitCode = 7;
      }
    `];
    const invoke = (retired, custodyPath) => run(ctl, command(retired, custodyPath));
    // Directories that received a `sync` request during the last observed call.
    const clearTrace = () => writeFileSync(trace, '');
    const synced = () => new Set(readFileSync(trace, 'utf8').split('\n')
      .filter(line => line.startsWith('sync\t')).map(line => Number(line.split('\t')[1])));
    // Quarantine (root 1) plus the private directory of each of the three spellings.
    const flushedEverything = ids => ids.has(1) && ids.size === 1 + 3;
    for (const parts of [['storage', 'app', 'private', 'checkpoints'], ['storage', 'APP', 'Private', 'CheckPoints'],
      ['Storage', 'App', 'PRIVATE', 'checkpoints']]) {
      let current = runtime;
      for (const part of parts) {
        current = join(current, part);
        if (!existsSync(current)) privateDirectory(current);
      }
      writeFileSync(join(current, 'decoy'), 'historical material', { mode: 0o644 });
      // The operation retires opaque data without opening its descendants.
      symlinkSync('/nonexistent', join(current, 'unknown-link'));
    }
    const reserved = join(runtime, RESERVED[0]);
    const alias = join(runtime, 'storage/app/private/CHECKP~1');
    symlinkSync(reserved, alias);
    const restore = (from = quarantine) => {
      for (const path of RESERVED) {
        const moved = join(from, digest(path));
        if (existsSync(moved)) renameSync(moved, join(runtime, path));
      }
    };
    const mutate = (from, to, check, file = module) => {
      const original = readFileSync(file, 'utf8');
      const mutation = original.replace(from, to);
      assert.notEqual(mutation, original);
      try {
        writeFileSync(file, mutation);
        check();
      } finally {
        writeFileSync(file, original);
      }
      assert.equal(readFileSync(file, 'utf8'), original);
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
      assert.equal(bypass.status, 0, [bypass.stderr, readFileSync(adapterErrors, 'utf8'), readFileSync(trace, 'utf8')].join('\n'));
      assert.equal(bypass.stdout.trim(), '3');
      assert.equal(statSync(quarantine).mode & 0o777, 0o700);
    });
    rmSync(alias);
    // Restore the inputs under exclusion and exercise the actual successful path.
    restore();
    // Occupy the third target (path order) and observe the durable result of the first two renames.
    const collision = privateDirectory(join(quarantine, digest(RESERVED[0])));
    writeFileSync(join(collision, 'keep'), 'existing data');
    const interrupted = invoke();
    assert.equal(interrupted.status, 7, interrupted.stderr);
    assert.equal(interrupted.stderr.trim(), 'adoption_checkpoints_uncertain');
    assert.ok(!existsSync(join(runtime, RESERVED[1])));
    assert.ok(!existsSync(join(runtime, RESERVED[2])));
    assert.ok(existsSync(reserved));
    assert.equal(readFileSync(join(collision, 'keep'), 'utf8'), 'existing data');
    assert.ok(statSync(join(admission, 'admission-closed')).size > 0);
    rmSync(collision, { recursive: true });
    const retired = invoke();
    assert.equal(retired.status, 0, retired.stderr);
    assert.equal(retired.stdout.trim(), '1');
    assert.ok(!existsSync(reserved));
    assert.deepEqual(readdirSync(backup), []);
    assert.equal(readdirSync(quarantine).length, 3);
    for (const entry of readdirSync(quarantine)) {
      const path = join(quarantine, entry, 'decoy');
      assert.equal(readFileSync(path, 'utf8'), 'historical material');
      assert.equal(run(rt, ['/usr/bin/test', '-r', path]).status, 1);
    }
    clearTrace();
    const rerun = invoke();
    assert.equal(rerun.status, 0, rerun.stderr);
    assert.equal(rerun.stdout.trim(), '0');
    assert.ok(statSync(join(admission, 'admission-closed')).size > 0);
    // Nothing was left to move, yet the quarantine and every scanned source parent were flushed.
    assert.ok(flushedEverything(synced()), [...synced()].join());
    mutate('      await session.sync(retired.id);\n', '', () => {
      clearTrace();
      const bypass = invoke();
      assert.equal(bypass.status, 0, bypass.stderr);
      assert.ok(!synced().has(1), 'The bypass must skip only the quarantine flush');
      assert.equal(synced().size, 3);
    });
    mutate('        await session.sync(id);\n', '', () => {
      clearTrace();
      const bypass = invoke();
      assert.equal(bypass.status, 0, bypass.stderr);
      assert.deepEqual([...synced()], [1], 'The bypass must skip only the source parents');
    });

    // Every case spelling of every level of the reserved prefix is retired.
    for (const [level, pattern, left] of [
      ['storage', "await spellings(session, runtime, 'storage')", 1],
      ['app', "await spellings(session, storage, 'app')", 2],
      ['private', "await spellings(session, app, 'private')", 2],
    ]) {
      restore();
      mutate(pattern, `(${pattern}).filter(([name]) => name === '${level}')`, () => {
        const bypass = invoke();
        assert.equal(bypass.status, 0, `${level}: ${bypass.stderr}`);
        assert.ok(existsSync(join(runtime, RESERVED[2])), `${level}: the exact-name scan must leave a spelling behind`);
      });
      const complete = invoke();
      assert.equal(complete.status, 0, complete.stderr);
      assert.equal(complete.stdout.trim(), String(left), level);
      for (const path of RESERVED) assert.ok(!existsSync(join(runtime, path)), `${level}: ${path}`);
      assert.equal(readdirSync(quarantine).length, 3);
    }

    if (injected) {
      // The adapter dies right after renameat2 of the last entry and before any fsync.
      restore();
      const hooks = join(dir, 'hooks');
      mkdirSync(hooks);
      const prefix = join(hooks, 'rename-moved');
      const fifos = ['.reached', '.resume'].map(suffix => prefix + suffix);
      for (const fifo of fifos) admin('/usr/bin/mkfifo', ['-m', '666', fifo]);
      writeFileSync(join(dir, 'inject'), `rename-moved:${prefix}`);
      const child = spawn('/usr/sbin/runuser', ['-u', ctl, '--', ...command()], { stdio: ['ignore', 'pipe', 'pipe'] });
      let diagnostic = '';
      child.stderr.on('data', chunk => { diagnostic += chunk; });
      const closed = once(child, 'close');
      let gone = false;
      child.once('exit', () => { gone = true; });
      const options = what => ({ gone: () => gone, what });
      try {
        for (let rename = 0; rename < RESERVED.length; ++rename) {
          await awaitHook(fifos[0], options('the rename-moved hook'));
          if (rename < RESERVED.length - 1) await releaseHook(fifos[1], options('the adapter to resume'));
        }
        spawnSync('/usr/bin/pkill', ['-KILL', '-f', real]);
        const [code] = await closed;
        assert.equal(code, 7, diagnostic);
        assert.equal(diagnostic.trim(), 'adoption_checkpoints_uncertain');
      } finally {
        // Whatever happened, no subprocess outlives the attempt and the FIFOs are removed.
        spawnSync('/usr/bin/pkill', ['-KILL', '-u', ctl]);
        await closed;
        rmSync(join(dir, 'inject'), { force: true });
        for (const fifo of fifos) rmSync(fifo, { force: true });
      }
      for (const path of RESERVED) assert.ok(!existsSync(join(runtime, path)), `${path} moved before the interruption`);
      assert.equal(readdirSync(quarantine).length, 3);
      clearTrace();
      const resumed = invoke();
      assert.equal(resumed.status, 0, resumed.stderr);
      assert.equal(resumed.stdout.trim(), '0');
      assert.ok(flushedEverything(synced()), [...synced()].join());
      mutate('      await session.sync(retired.id);\n', '', () => {
        clearTrace();
        const bypass = invoke();
        assert.equal(bypass.status, 0, bypass.stderr);
        assert.ok(!synced().has(1), 'The retry without the flush leaves the move undurable');
      });
    }

    // The quarantine may not alias a protected root: a bind mount has the identity of
    // that root (or of a directory inside it) although its path is unrelated.
    const bind = (source, name) => {
      const target = privateDirectory(join(dir, name));
      admin('/usr/bin/mount', ['--bind', source, target]);
      mounted.push(target);
      return target;
    };
    const unbind = target => {
      admin('/usr/bin/umount', [target]);
      mounted.splice(mounted.indexOf(target), 1);
    };
    const untouched = () => {
      for (const path of RESERVED) assert.ok(existsSync(join(runtime, path)), path);
    };
    restore();
    // Separation is checked before the adapter lists any directory. Bypassing it
    // reaches the scan even when the later mount check prevents the rename.
    const attempt = (retired, custodyPath) => {
      clearTrace();
      return invoke(retired, custodyPath);
    };
    const stoppedEarly = () => assert.doesNotMatch(readFileSync(trace, 'utf8'), /^(list|dir|rename)\t/m);
    const reachedScan = () => assert.match(readFileSync(trace, 'utf8'), /^list\t/m);
    const reachedRename = () => assert.match(readFileSync(trace, 'utf8'), /^rename\t/m);
    const stoppedBeforeRename = () => {
      reachedScan();
      assert.doesNotMatch(readFileSync(trace, 'utf8'), /^rename\t/m);
    };
    for (const [label, source] of [['runtime', runtime], ['custody', custody], ['backup', backup]]) {
      const alias = bind(source, `alias-${label}`);
      const refused = attempt(alias);
      assert.equal(refused.status, 7, `${label}: ${refused.stderr}`);
      assert.equal(refused.stderr.trim(), 'adoption_checkpoints_uncertain', label);
      stoppedEarly();
      untouched();
      mutate('assertQuarantineSeparated(quarantine,', 'void (quarantine,', () => {
        const bypass = attempt(alias);
        assert.equal(bypass.status, 7, `${label}: ${bypass.stderr}`);
        reachedScan();
      });
      untouched();
      unbind(alias);
    }
    const inner = bind(join(runtime, 'storage/app'), 'alias-inner');
    const refused = attempt(inner);
    assert.equal(refused.status, 7, refused.stderr);
    assert.equal(refused.stderr.trim(), 'adoption_checkpoints_uncertain');
    stoppedEarly();
    untouched();
    // Only the mount relation can tell this directory from an unrelated one.
    mutate('location.device !== quarantineLocation.device ||', 'true ||', () => {
      const bypass = attempt(inner);
      assert.equal(bypass.status, 7, bypass.stderr);
      reachedScan();
    }, separation);
    untouched();
    unbind(inner);
    // A submount below a protected root is not part of the supported layout, and a
    // quarantine bound to it escapes both identity and device checks.
    const other = privateDirectory(join(dir, 'other'));
    const sub = privateDirectory(join(runtime, 'sub'));
    admin('/usr/bin/mount', ['--bind', other, sub]);
    mounted.push(sub);
    const submounted = attempt();
    assert.equal(submounted.status, 7, submounted.stderr);
    stoppedEarly();
    const aliasSub = bind(sub, 'alias-sub');
    const refusedSub = attempt(aliasSub);
    assert.equal(refusedSub.status, 7, refusedSub.stderr);
    stoppedEarly();
    mutate('uncertain(!mounts.some(mount => inside(path, mount.mountPoint)));', 'void mounts;', () => {
      const bypass = attempt(aliasSub);
      assert.equal(bypass.status, 7, bypass.stderr);
      reachedScan();
    }, separation);
    unbind(aliasSub);
    // An overmount of the root hides that submount, which is still refused: the rule
    // counts every mount below the roots, visible or not.
    admin('/usr/bin/mount', ['--bind', runtime, runtime]);
    mounted.push(runtime);
    const covered = attempt();
    assert.equal(covered.status, 7, covered.stderr);
    stoppedEarly();
    mutate('uncertain(!mounts.some(mount => inside(path, mount.mountPoint)));', 'void mounts;', () => {
      const bypass = attempt();
      assert.equal(bypass.status, 7, bypass.stderr);
      reachedScan();
    }, separation);
    unbind(runtime);
    unbind(sub);
    rmSync(sub, { recursive: true });
    untouched();

    // A self-bind preserves st_dev and st_ino, but has a different mount ID.
    const beforeMount = statSync(runtime, { bigint: true });
    admin('/usr/bin/mount', ['--bind', runtime, runtime]);
    mounted.push(runtime);
    const onMount = statSync(runtime, { bigint: true });
    assert.equal(onMount.dev, beforeMount.dev);
    assert.equal(onMount.ino, beforeMount.ino);
    const mountRejected = attempt();
    assert.equal(mountRejected.status, 7, mountRejected.stderr);
    assert.equal(mountRejected.stderr.trim(),
      'adoption_checkpoints_cross_mount\nRuntime and quarantine are on different mounts. Use the new-tree adoption path.');
    stoppedBeforeRename();
    untouched();
    assert.deepEqual(readdirSync(quarantine), []);
    mutate('      if (first.found.length && runtimeMount !== retiredMount) return null;\n', '', () => {
      const bypass = attempt();
      assert.equal(bypass.status, 7, bypass.stderr);
      assert.equal(bypass.stderr.trim(), 'adoption_checkpoints_uncertain');
      reachedRename();
      assert.equal(readFileSync(adapterErrors, 'utf8').trim(), `custody-linux: renameat2 (errno ${osConstants.errno.EXDEV})`);
      untouched();
      assert.deepEqual(readdirSync(quarantine), []);
    });
    t.diagnostic('Self-bind: guarded exit=7 with new-tree diagnostic and no rename; mutation exit=7 after renameat2 EXDEV');
    unbind(runtime);

    // A symlink in an ancestor of the custody root would make the mountinfo comparison
    // look at the wrong directory: it is refused by the physical-path check and, if
    // that were skipped, by the canonical-path check of the separation itself.
    symlinkSync(dir, join(dir, 'custlink'));
    const linked = join(dir, 'custlink', 'custody');
    const viaLink = attempt(undefined, linked);
    assert.equal(viaLink.status, 7, viaLink.stderr);
    assert.equal(viaLink.stderr.trim(), 'adoption_checkpoints_uncertain');
    stoppedEarly();
    mutate('descriptor.custody_root, quarantine, backupRoot]) assertPhysicalPath', 'quarantine, backupRoot]) assertPhysicalPath', () => {
      const bypass = attempt(undefined, linked);
      assert.equal(bypass.status, 7, bypass.stderr);
      stoppedEarly();
      mutate('for (const path of [quarantine, ...protectedRoots]) uncertain(canonical(path) === path);', '', () => {
        const open = attempt(undefined, linked);
        assert.equal(open.status, 0, open.stderr);
        restore();
      }, separation);
    });
    untouched();
    // An ordinary directory elsewhere is still accepted.
    const accepted = invoke();
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.equal(accepted.stdout.trim(), '3');

    // A runtime mount with nothing to move can still certify a no-op.
    admin('/usr/bin/mount', ['--bind', runtime, runtime]);
    mounted.push(runtime);
    const emptyMount = attempt();
    assert.equal(emptyMount.status, 0, emptyMount.stderr);
    assert.equal(emptyMount.stdout.trim(), '0');
    stoppedBeforeRename();
    unbind(runtime);

    if (injected) {
      // Emulate the kernel resolving a Unicode alias omitted by the lexical
      // scan, using the lookup rendezvous after both listings have finished.
      const variant = join(runtime, 'storage/app/private/checkpoint\u017f');
      const prefix = join(dir, 'hooks', 'lookup-checkpoints');
      const original = readFileSync(module, 'utf8');
      const mutated = original.replace("requireRetirement(await session.lookup(parent.id, 'checkpoints') === null)",
        "await session.lookup(parent.id, 'checkpoints')");
      try {
        for (const bypass of [false, true]) {
          if (bypass) {
            assert.notEqual(mutated, original);
            writeFileSync(module, mutated);
          }
          privateDirectory(variant);
          const inode = statSync(variant, { bigint: true }).ino;
          assert.ok(!existsSync(reserved));
          const [reached, resume] = ['.reached', '.resume'].map(suffix => prefix + suffix);
          for (const fifo of [reached, resume]) admin('/usr/bin/mkfifo', ['-m', '666', fifo]);
          writeFileSync(join(dir, 'inject'), `lookup-checkpoints:${prefix}`);
          clearTrace();
          const child = spawn('/usr/sbin/runuser', ['-u', ctl, '--', ...command()], { stdio: ['ignore', 'pipe', 'pipe'] });
          const closed = once(child, 'close');
          let diagnostic = '';
          let count = '';
          child.stderr.on('data', chunk => { diagnostic += chunk; });
          child.stdout.on('data', chunk => { count += chunk; });
          const hookOptions = { gone: () => child.exitCode !== null, what: 'the canonical checkpoint lookup' };
          try {
            await awaitHook(reached, hookOptions);
            renameSync(variant, reserved);
            rmSync(reached); // Only the first lookup needs a rendezvous.
            await releaseHook(resume, hookOptions);
            const [code] = await closed;
            assert.equal(code, bypass ? 0 : 7, `Canonical checkpoint lookup: ${diagnostic}`);
            assert.equal(diagnostic.trim(), bypass ? '' : 'adoption_checkpoints_uncertain');
            assert.equal(count.trim(), bypass ? '0' : '');
            assert.equal(statSync(reserved, { bigint: true }).ino, inode);
            stoppedBeforeRename();
            assert.equal(readdirSync(quarantine).length, 3);
          } finally {
            if (child.exitCode === null) spawnSync('/usr/bin/pkill', ['-KILL', '-u', ctl]);
            await closed;
            rmSync(join(dir, 'inject'), { force: true });
            for (const fifo of [reached, resume]) rmSync(fifo, { force: true });
            rmSync(reserved, { recursive: true, force: true });
          }
        }
      } finally {
        writeFileSync(module, original);
      }
      t.diagnostic('Canonical lookup: guarded exit=7; mutation falsely reports zero moves with exit=0 and the same inode reachable');

      // A self-bind mount placed after the adapter opens its anchors changes the
      // mount at the path, while the opened root descriptor stays on the original mount.
      restore();
      const mountHookPrefix = join(dir, 'hooks', 'anchors-opened');
      const [mountReached, mountResume] = ['.reached', '.resume'].map(suffix => mountHookPrefix + suffix);
      for (const fifo of [mountReached, mountResume]) admin('/usr/bin/mkfifo', ['-m', '666', fifo]);
      writeFileSync(join(dir, 'inject'), `anchors-opened:${mountHookPrefix}`);
      clearTrace();
      const mountChild = spawn('/usr/sbin/runuser', ['-u', ctl, '--', ...command()], { stdio: ['ignore', 'pipe', 'pipe'] });
      const mountClosed = once(mountChild, 'close');
      let mountDiag = '';
      let mountOut = '';
      mountChild.stderr.on('data', chunk => { mountDiag += chunk; });
      mountChild.stdout.on('data', chunk => { mountOut += chunk; });
      const mountHookOptions = { gone: () => mountChild.exitCode !== null, what: 'the anchors-opened hook' };
      try {
        await awaitHook(mountReached, mountHookOptions);
        admin('/usr/bin/mount', ['--bind', runtime, runtime]);
        mounted.push(runtime);
        await releaseHook(mountResume, mountHookOptions);
        const [code] = await mountClosed;
        assert.equal(code, 0, mountDiag);
        assert.equal(mountOut.trim(), '3');
        assert.match(readFileSync(trace, 'utf8'), /^mount-id\t0$/m);
        assert.match(readFileSync(trace, 'utf8'), /^mount-id\t1$/m);
        for (const path of RESERVED) assert.ok(!existsSync(join(runtime, path)), path);
        assert.equal(readdirSync(quarantine).length, 3);
      } finally {
        if (mountChild.exitCode === null) spawnSync('/usr/bin/pkill', ['-KILL', '-u', ctl]);
        await mountClosed;
        rmSync(join(dir, 'inject'), { force: true });
        for (const fifo of [mountReached, mountResume]) rmSync(fifo, { force: true });
        if (mounted.includes(runtime)) unbind(runtime);
      }
      t.diagnostic('Descriptor mount ID: overmount after anchor open still reads original mount ID and retires with exit=0');
    }
  } finally {
    for (const target of mounted.reverse()) spawnSync('/usr/bin/umount', ['-l', target]);
    for (const user of users) {
      spawnSync('/usr/bin/pkill', ['-KILL', '-u', user]);
      admin('/usr/sbin/userdel', [user]);
    }
    rmSync(admission, { recursive: true, force: true });
    // A bind mount that survived must never let the removal reach a protected root.
    const live = readFileSync('/proc/self/mountinfo', 'utf8').includes(dir);
    assert.ok(!live, 'A bind mount of the fixture is still attached');
    rmSync(dir, { recursive: true, force: true });
  }
});

// Bounded, cancellable rendezvous with the adapter's injection FIFOs. Opens never
// block: they are polled until the peer shows up, the child is gone or the deadline
// passes, so a hook that is never reached cannot hang the run.
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function poll(attempt, { gone, deadline = 60_000, what }) {
  const end = Date.now() + deadline;
  for (;;) {
    const result = attempt();
    if (result !== undefined) return result;
    if (gone()) throw new Error(`The adapter exited before ${what}`);
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await pause(20);
  }
}

async function awaitHook(fifo, options) {
  const fd = openSync(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    await poll(() => {
      try {
        return readSync(fd, Buffer.alloc(1), 0, 1, null) === 1 ? true : undefined;
      } catch (error) {
        if (error.code === 'EAGAIN') return undefined;
        throw error;
      }
    }, options);
  } finally {
    closeSync(fd);
  }
}

async function releaseHook(fifo, options) {
  const fd = await poll(() => {
    try {
      return openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK);
    } catch (error) {
      if (error.code === 'ENXIO') return undefined;
      throw error;
    }
  }, options);
  try {
    writeSync(fd, 'x');
  } finally {
    closeSync(fd);
  }
}

test('the hook rendezvous gives up as soon as the adapter is gone and never hangs', { timeout: 30_000 }, async () => {
  const base = mkdtempSync('/var/tmp/apollo-rendezvous-');
  try {
    const fifo = join(base, 'hook');
    execFileSync('/usr/bin/mkfifo', [fifo]);
    const child = spawn('/bin/true');
    let gone = false;
    child.once('exit', () => { gone = true; });
    const started = Date.now();
    await assert.rejects(awaitHook(fifo, { gone: () => gone, deadline: 10_000, what: 'the hook' }), /exited before the hook/);
    await assert.rejects(releaseHook(fifo, { gone: () => gone, deadline: 10_000, what: 'the resume' }), /exited before the resume/);
    assert.ok(Date.now() - started < 5_000);
    // With a child that never goes away, the deadline ends the wait.
    await assert.rejects(awaitHook(fifo, { gone: () => false, deadline: 300, what: 'the hook' }), /Timed out waiting for the hook/);
    // No descriptor is left open on the FIFO, so it can be removed at once.
    rmSync(fifo);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
