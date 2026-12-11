import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync, chownSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync,
  truncateSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from '../../scripts/core/runtime.mjs';

test('ext4 casefold with chattr +F exercises intermediate and leaf guards without renaming aliases', { timeout: 120_000 }, t => {
  if (process.platform !== 'linux') {
    const reason = 'Real ext4 casefold fixture requires Linux';
    t.diagnostic(reason);
    t.skip(reason);
    return;
  }
  assert.equal(process.getuid?.(), 0);
  const binary = process.env.APOLLO_CUSTODY_BINARY;
  assert.ok(binary);
  spawnSync('/usr/sbin/modprobe', ['ext4'], { encoding: 'utf8' });
  if (!existsSync('/sys/fs/ext4/features/casefold')) {
    const reason = 'Kernel lacks ext4 casefold (CONFIG_UNICODE) support (/sys/fs/ext4/features/casefold absent)';
    t.diagnostic(reason);
    t.skip(reason);
    return;
  }

  const dir = mkdtempSync('/var/lib/apollo-casefold-');
  chmodSync(dir, 0o755);
  const token = 'fold' + dir.slice(-6).toLowerCase();
  const ctl = token + 'ctl';
  const rt = token + 'rt';
  const admission = '/var/lib/apollo/' + token;
  const users = [];
  const mounted = [];
  const exec = (file, args) => execFileSync(file, args, { encoding: 'utf8' }).trim();
  const run = (user, args) => spawnSync('/usr/sbin/runuser', ['-u', user, '--', ...args], { encoding: 'utf8', timeout: 60_000 });

  try {
    const img = join(dir, 'casefold.img');
    const mnt = join(dir, 'mnt');
    writeFileSync(img, '', { mode: 0o600 });
    truncateSync(img, 64 * 1024 * 1024);
    exec('/usr/sbin/mkfs.ext4', ['-q', '-O', 'casefold', '-F', img]);
    mkdirSync(mnt, { mode: 0o755 });
    exec('/usr/bin/mount', ['-o', 'loop', img, mnt]);
    mounted.push(mnt);

    for (const user of [ctl, rt]) {
      exec('/usr/sbin/useradd', ['-M', '-U', '-s', '/usr/sbin/nologin', user]);
      users.push(user);
    }
    exec('/usr/sbin/usermod', ['-aG', rt, ctl]);
    const principal = user => ({
      user, group: user, uid: Number(exec('/usr/bin/id', ['-u', user])), gid: Number(exec('/usr/bin/id', ['-g', user])),
    });
    const control = principal(ctl);
    const runtimePrincipal = principal(rt);

    mkdirSync('/var/lib/apollo', { recursive: true, mode: 0o755 });
    mkdirSync(admission, { mode: 0o750 });
    chownSync(admission, control.uid, control.gid);

    const real = join(dir, 'adapter-real');
    cpSync(binary, real);
    chownSync(real, 0, 0);
    chmodSync(real, 0o755);
    const adapter = join(dir, 'adapter');
    const trace = join(dir, 'trace');
    writeFileSync(trace, '', { mode: 0o600 });
    chownSync(trace, control.uid, control.gid);
    writeFileSync(adapter, [
      '#!/bin/bash',
      `exec ${JSON.stringify(real)} "$@" < <(/usr/bin/tee -a ${JSON.stringify(trace)})`, '',
    ].join('\n'), { mode: 0o755 });
    const node = join(dir, 'node');
    cpSync(process.execPath, node);
    chmodSync(node, 0o755);
    cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
    mkdirSync(join(dir, 'modules/Apollo/Platform/src/Runtime'), { recursive: true, mode: 0o755 });
    cpSync(
      join(root, 'modules/Apollo/Platform/src/Runtime/RuntimeBootstrap.php'),
      join(dir, 'modules/Apollo/Platform/src/Runtime/RuntimeBootstrap.php'),
    );
    chmodSync(join(dir, 'modules/Apollo/Platform/src/Runtime/RuntimeBootstrap.php'), 0o644);

    const casefoldDir = (path, uid = control.uid, gid = control.gid, mode = 0o700) => {
      mkdirSync(path, { mode });
      exec('/usr/bin/chattr', ['+F', path]);
      chownSync(path, uid, gid);
      const attrs = exec('/usr/bin/lsattr', ['-d', path]).split(/\s+/)[0];
      assert.ok(attrs.includes('F'), `Expected +F attribute on ${path}, got ${attrs}`);
      return path;
    };

    // Verify that the kernel really resolves the Unicode alias in-place without renaming.
    const probe = casefoldDir(join(mnt, 'probe'));
    const probeAlias = casefoldDir(join(probe, '\u017ftorage'));
    assert.equal(statSync(join(probe, 'storage')).ino, statSync(probeAlias).ino);
    assert.deepEqual(readdirSync(probe), ['\u017ftorage']);

    const makeDescriptor = (runtimeRoot, custodyRoot) => ({
      schema_version: 1, operator_id: token, installation_id: '12345678-0000-4000-8000-000000000000',
      environment: 'local', database_name: token, trusted_origin: 'http://127.0.0.1', cookie_name: token,
      runtime_root: runtimeRoot, custody_root: custodyRoot,
      principals: { control, runtime: runtimePrincipal, shared_group: rt },
      units: Object.fromEntries(Object.entries({
        slice: 'slice', http: 'http.service', worker: 'worker.service', about_pre: 'about-pre.service',
        about_rollback: 'about-rollback.service', observe: 'observe-report.service', observe_evaluate: 'observe-evaluate.service',
      }).map(([key, suffix]) => [key, 'apollo-' + token + (key === 'slice' ? '.' : '-') + suffix])),
    });

    const retireModule = join(dir, 'scripts/platform/adoption/retire-checkpoints.mjs');
    const importModule = join(dir, 'scripts/platform/adoption/import-storage.mjs');
    const runRetire = (runtimeRoot, custodyRoot, quarantine, backupRoot) => {
      writeFileSync(trace, '');
      return run(ctl, [node, '--input-type=module', '-e', `
        import { retireLegacyCheckpoints } from ${JSON.stringify(retireModule)};
        import { withCustodyLock } from ${JSON.stringify(join(dir, 'scripts/platform/custody-lock.mjs'))};
        import { closeAdmission, retainOfflineAdmission } from ${JSON.stringify(join(dir, 'scripts/platform/admission.mjs'))};
        const descriptor = ${JSON.stringify(makeDescriptor(runtimeRoot, custodyRoot))};
        try {
          const count = await withCustodyLock(descriptor, lock => {
            closeAdmission(descriptor, lock);
            retainOfflineAdmission(descriptor, lock);
            return retireLegacyCheckpoints({ descriptor, binary: ${JSON.stringify(adapter)},
              quarantine: ${JSON.stringify(quarantine)}, backupRoot: ${JSON.stringify(backupRoot)},
              legacyUids: [${control.uid}] }, lock);
          });
          console.log(count);
        } catch (error) {
          console.error(error.code);
          process.exitCode = 7;
        }
      `]);
    };

    const runImport = (legacyRoot, runtimeRoot, custodyRoot, suffix = 1) => {
      writeFileSync(trace, '');
      return run(ctl, [node, '--input-type=module', '-e', `
        import { importLegacyStorage } from ${JSON.stringify(importModule)};
        import { withCustodyLock } from ${JSON.stringify(join(dir, 'scripts/platform/custody-lock.mjs'))};
        import { closeAdmission, retainOfflineAdmission } from ${JSON.stringify(join(dir, 'scripts/platform/admission.mjs'))};
        const descriptor = ${JSON.stringify(makeDescriptor(runtimeRoot, custodyRoot))};
        try {
          const result = await withCustodyLock(descriptor, lock => {
            closeAdmission(descriptor, lock);
            retainOfflineAdmission(descriptor, lock);
            return importLegacyStorage({ descriptor, binary: ${JSON.stringify(adapter)},
              legacyRoot: ${JSON.stringify(legacyRoot)}, legacyUids: [${control.uid}],
              operationId: '12345678-0000-4000-8000-00000000000${suffix}' }, lock);
          });
          console.log(result.status);
        } catch (error) {
          console.error(error.code);
          process.exitCode = 7;
        }
      `]);
    };

    const mutate = (file, from, to, check) => {
      const original = readFileSync(file, 'utf8');
      const changed = original.replaceAll(from, to);
      assert.notEqual(changed, original);
      try {
        writeFileSync(file, changed);
        check();
      } finally {
        writeFileSync(file, original);
      }
    };

    // 1. Retirement intermediate directory guard: `\u017ftorage` under chattr +F runtime.
    {
      const area = casefoldDir(join(mnt, 'retire-inter'), 0, 0, 0o755);
      const rtRoot = casefoldDir(join(area, 'runtime'));
      const quarantine = casefoldDir(join(area, 'quarantine'));
      const custody = casefoldDir(join(area, 'custody'));
      const backup = casefoldDir(join(area, 'backup'));
      const checkpoints = casefoldDir(join(
        casefoldDir(join(casefoldDir(join(casefoldDir(join(rtRoot, '\u017ftorage')), 'app')), 'private')),
        'checkpoints',
      ));
      writeFileSync(join(checkpoints, 'decoy'), 'secret', { mode: 0o600 });
      chownSync(join(checkpoints, 'decoy'), control.uid, control.gid);

      const rejected = runRetire(rtRoot, custody, quarantine, backup);
      assert.equal(rejected.status, 7, rejected.stderr);
      assert.equal(rejected.stderr.trim(), 'adoption_checkpoints_uncertain');
      assert.match(readFileSync(trace, 'utf8'), /^lookup\t0\tstorage$/m);
      assert.deepEqual(readdirSync(quarantine), []);
      assert.deepEqual(readdirSync(rtRoot), ['\u017ftorage']);

      mutate(
        retireModule,
        '  return canonicalComponentMatches(session, parent.id, await entries(session, parent), component, requireRetirement);',
        '  return [...await entries(session, parent)].filter(([name]) => name.toLowerCase() === component);',
        () => {
          const bypass = runRetire(rtRoot, custody, quarantine, backup);
          assert.equal(bypass.status, 7, bypass.stderr);
          assert.doesNotMatch(readFileSync(trace, 'utf8'), /^lookup\t0\tstorage$/m);
        },
      );
    }

    // 2. Retirement leaf guard: `checkpoint\u017f` under chattr +F storage/app/private.
    {
      const area = casefoldDir(join(mnt, 'retire-leaf'), 0, 0, 0o755);
      const rtRoot = casefoldDir(join(area, 'runtime'));
      const quarantine = casefoldDir(join(area, 'quarantine'));
      const custody = casefoldDir(join(area, 'custody'));
      const backup = casefoldDir(join(area, 'backup'));
      const leaf = casefoldDir(join(
        casefoldDir(join(casefoldDir(join(casefoldDir(join(rtRoot, 'storage')), 'app')), 'private')),
        'checkpoint\u017f',
      ));
      writeFileSync(join(leaf, 'decoy'), 'secret', { mode: 0o600 });
      chownSync(join(leaf, 'decoy'), control.uid, control.gid);

      const rejected = runRetire(rtRoot, custody, quarantine, backup);
      assert.equal(rejected.status, 7, rejected.stderr);
      assert.equal(rejected.stderr.trim(), 'adoption_checkpoints_uncertain');
      assert.match(readFileSync(trace, 'utf8'), /^lookup\t\d+\tcheckpoints$/m);
      assert.deepEqual(readdirSync(quarantine), []);
      assert.ok(existsSync(leaf));

      mutate(
        retireModule,
        "      for (const parent of last.parents) requireRetirement(await session.lookup(parent.id, 'checkpoints') === null);\n",
        '',
        () => {
          const bypass = runRetire(rtRoot, custody, quarantine, backup);
          assert.equal(bypass.status, 0, bypass.stderr);
          assert.equal(bypass.stdout.trim(), '0');
          assert.ok(existsSync(leaf));
        },
      );
    }

    // 3. Import leaf guards (`checkpoint\u017f`, `CheckPoints`) under lowercase `private` on ext4 casefold +F.
    {
      const area = casefoldDir(join(mnt, 'import-area'), 0, 0, 0o755);
      const legacy = casefoldDir(join(area, 'legacy'));
      const newRoot = casefoldDir(join(area, 'runtime'), control.uid, runtimePrincipal.gid, 0o750);
      const custody = casefoldDir(join(area, 'custody'));
      const app = casefoldDir(join(casefoldDir(join(legacy, 'storage')), 'app'));
      const priv = casefoldDir(join(app, 'private'));
      casefoldDir(join(app, 'public'));
      const attachment = join(priv, 'attachment.bin');
      writeFileSync(attachment, 'casefold-attachment', { mode: 0o600 });
      chownSync(attachment, control.uid, control.gid);
      const alias = casefoldDir(join(priv, 'checkpoint\u017f'));
      writeFileSync(join(alias, 'secret'), 'legacy-secret', { mode: 0o600 });
      chownSync(join(alias, 'secret'), control.uid, control.gid);

      const rejected = runImport(legacy, newRoot, custody, 1);
      assert.equal(rejected.status, 7, rejected.stderr);
      assert.equal(rejected.stderr.trim(), 'adoption_storage_uncertain');
      assert.match(readFileSync(trace, 'utf8'), /^lookup\t\d+\tprivate$/m);
      assert.match(readFileSync(trace, 'utf8'), /^lookup\t\d+\tcheckpoints$/m);
      assert.ok(!existsSync(join(newRoot, 'storage')));

      mutate(
        importModule,
        '    await canonicalComponentMatches(source, parent.id, entries, reservedComponent, requireImport);',
        '    await canonicalComponentMatches(source, parent.id, entries, reservedComponent, () => {});',
        () => {
          const bypass = runImport(legacy, newRoot, custody, 2);
          assert.equal(bypass.status, 0, bypass.stderr);
          assert.equal(bypass.stdout.trim(), 'storage-imported-offline');
          assert.ok(existsSync(join(newRoot, 'storage/app/private/checkpoint\u017f/secret')));
          rmSync(join(newRoot, 'storage'), { recursive: true, force: true });
          for (const entry of readdirSync(custody)) rmSync(join(custody, entry), { recursive: true, force: true });
        },
      );

      // Replacing the ambiguous alias with a known ASCII case spelling under lowercase private succeeds and omits it.
      rmSync(alias, { recursive: true, force: true });
      const ascii = casefoldDir(join(priv, 'CheckPoints'));
      writeFileSync(join(ascii, 'decoy'), 'ignored', { mode: 0o600 });
      chownSync(join(ascii, 'decoy'), control.uid, control.gid);
      const ok = runImport(legacy, newRoot, custody, 3);
      assert.equal(ok.status, 0, ok.stderr);
      assert.equal(ok.stdout.trim(), 'storage-imported-offline');
      assert.equal(readFileSync(join(newRoot, 'storage/app/private/attachment.bin'), 'utf8'), 'casefold-attachment');
      assert.ok(!existsSync(join(newRoot, 'storage/app/private/CheckPoints')));
    }

    // 4. Import intermediate mixed-case spelling (`Private`) runs canonical lookup and aborts before publishing.
    {
      const area = casefoldDir(join(mnt, 'import-mixed'), 0, 0, 0o755);
      const legacy = casefoldDir(join(area, 'legacy'));
      const newRoot = casefoldDir(join(area, 'runtime'), control.uid, runtimePrincipal.gid, 0o750);
      const custody = casefoldDir(join(area, 'custody'));
      const app = casefoldDir(join(casefoldDir(join(legacy, 'storage')), 'app'));
      const priv = casefoldDir(join(app, 'Private'));
      casefoldDir(join(app, 'public'));
      const attachment = join(priv, 'attachment.bin');
      writeFileSync(attachment, 'mixed-case-attachment', { mode: 0o600 });
      chownSync(attachment, control.uid, control.gid);

      const rejected = runImport(legacy, newRoot, custody, 4);
      assert.equal(rejected.status, 7, rejected.stderr);
      assert.equal(rejected.stderr.trim(), 'adoption_storage_uncertain');
      assert.match(readFileSync(trace, 'utf8'), /^lookup\t\d+\tprivate$/m);
      assert.ok(!existsSync(join(newRoot, 'storage')));

      mutate(
        importModule,
        "        for (const directory of ['private', 'public']) {",
        "        for (const directory of ['Private', 'public']) {",
        () => {
          const bypass = runImport(legacy, newRoot, custody, 5);
          assert.equal(bypass.status, 0, bypass.stderr);
          assert.equal(bypass.stdout.trim(), 'storage-imported-offline');
          assert.ok(existsSync(join(newRoot, 'storage/app/Private/attachment.bin')));
          rmSync(join(newRoot, 'storage'), { recursive: true, force: true });
          for (const entry of readdirSync(custody)) rmSync(join(custody, entry), { recursive: true, force: true });
        },
      );
    }
    t.diagnostic('ext4 casefold +F verified intermediate and leaf guards in retirement and import');
  } finally {
    for (const target of mounted.reverse()) spawnSync('/usr/bin/umount', ['-l', target]);
    for (const user of users) {
      spawnSync('/usr/bin/pkill', ['-KILL', '-u', user]);
      exec('/usr/sbin/userdel', [user]);
    }
    rmSync(admission, { recursive: true, force: true });
    assert.ok(!readFileSync('/proc/self/mountinfo', 'utf8').includes(dir));
    rmSync(dir, { recursive: true, force: true });
  }
});
