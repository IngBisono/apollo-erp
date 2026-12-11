import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync, chownSync, closeSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync,
  readFileSync, readSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync, writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from '../../scripts/core/runtime.mjs';
import { FILE_LIMIT, manifestBudget } from '../../scripts/platform/backup/archive.mjs';
import { RESTORE_TREE_DIRECTORIES } from '../../scripts/platform/backup/custody-journal.mjs';

test('offline new-tree import copies only validated attachments through the adapter', { timeout: 2_400_000 }, async t => {
  assert.equal(process.getuid(), 0);
  const sourceBinary = process.env.APOLLO_CUSTODY_BINARY;
  assert.ok(sourceBinary);
  const injected = readFileSync(sourceBinary).includes('APOLLO_CUSTODY_INJECT');
  assert.equal(injected, process.env.APOLLO_CUSTODY_INJECTION === '1', 'Injection points exist only in the sanitized test build');
  const directory = mkdtempSync('/var/lib/apollo-import-');
  chmodSync(directory, 0o755);
  const token = 'import' + directory.slice(-6).toLowerCase();
  const ctl = token + 'ctl';
  const rt = token + 'rt';
  const admission = '/var/lib/apollo/' + token;
  const users = [];
  const mounted = [];
  const exec = (file, args) => execFileSync(file, args, { encoding: 'utf8' }).trim();
  try {
    for (const user of [ctl, rt]) {
      exec('/usr/sbin/useradd', ['-M', '-U', '-s', '/usr/sbin/nologin', user]);
      users.push(user);
    }
    exec('/usr/sbin/usermod', ['-aG', rt, ctl]);
    const principal = user => ({
      user, group: user, uid: Number(exec('/usr/bin/id', ['-u', user])), gid: Number(exec('/usr/bin/id', ['-g', user])),
    });
    const control = principal(ctl);
    const runtime = principal(rt);
    const own = (path, mode = 0o700) => {
      mkdirSync(path, { mode });
      chownSync(path, control.uid, control.gid);
      return path;
    };
    const legacyRoot = own(join(directory, 'legacy'));
    // The runtime root as ADR-0027 provisions it: ctl:rt, 0750 and without storage.
    const newRoot = own(join(directory, 'runtime'), 0o750);
    chownSync(newRoot, control.uid, runtime.gid);
    const custody = own(join(directory, 'custody'));
    mkdirSync('/var/lib/apollo', { recursive: true, mode: 0o755 });
    own(admission, 0o750);
    const node = join(directory, 'node');
    const binary = join(directory, 'adapter');
    cpSync(process.execPath, node);
    // The adapter behind a recorder of the commands it receives, in a directory for control only.
    const traced = join(directory, 'adapter-traced');
    const traceFile = join(own(join(directory, 'trace')), 'commands');
    const injectFile = join(directory, 'inject');
    cpSync(sourceBinary, binary);
    // The fixture installs an adapter owned by root, regardless of who built it.
    chownSync(binary, 0, 0);
    writeFileSync(traceFile, '', { mode: 0o600 });
    chownSync(traceFile, control.uid, control.gid);
    writeFileSync(traced, [
      '#!/bin/bash',
      `if [ -r ${JSON.stringify(injectFile)} ]; then APOLLO_CUSTODY_INJECT=$(/bin/cat ${JSON.stringify(injectFile)}); export APOLLO_CUSTODY_INJECT; fi`,
      'export ASAN_OPTIONS=detect_leaks=1 UBSAN_OPTIONS=halt_on_error=1',
      `exec ${JSON.stringify(binary)} "$@" < <(/usr/bin/tee -a ${JSON.stringify(traceFile)})`, '',
    ].join('\n'));
    chmodSync(node, 0o755);
    chmodSync(binary, 0o755);
    chmodSync(traced, 0o755);
    const commands = () => [...readFileSync(traceFile, 'latin1').matchAll(/(?:^|[\n}])(write|flush|sync|rename|remove|lookup|stat|dir)\t([^\n]*)/g)]
      .map(([, command, rest]) => [command, ...rest.split('\t')]);
    cpSync(join(root, 'scripts'), join(directory, 'scripts'), { recursive: true });
    mkdirSync(join(directory, 'modules/Apollo/Platform/src/Runtime'), { recursive: true, mode: 0o755 });
    cpSync(
      join(root, 'modules/Apollo/Platform/src/Runtime/RuntimeBootstrap.php'),
      join(directory, 'modules/Apollo/Platform/src/Runtime/RuntimeBootstrap.php'),
    );
    chmodSync(join(directory, 'modules/Apollo/Platform/src/Runtime/RuntimeBootstrap.php'), 0o644);
    const platform = join(directory, 'scripts/platform');
    const module = join(platform, 'adoption/import-storage.mjs');
    const descriptor = {
      schema_version: 1, operator_id: 'import', installation_id: '12345678-0000-4000-8000-000000000000',
      environment: 'local', database_name: 'import', trusted_origin: 'http://127.0.0.1', cookie_name: 'import',
      runtime_root: newRoot, custody_root: custody, principals: { control, runtime, shared_group: rt },
      units: Object.fromEntries(Object.entries({
        slice: 'slice', http: 'http.service', worker: 'worker.service', about_pre: 'about-pre.service',
        about_rollback: 'about-rollback.service', observe: 'observe-report.service', observe_evaluate: 'observe-evaluate.service',
      }).map(([key, suffix]) => [key, 'apollo-' + token + (key === 'slice' ? '.' : '-') + suffix])),
    };
    const scriptFor = (suffix = 1, symbol = 'importLegacyStorage', adapter = binary) => `
      import { ${symbol} } from ${JSON.stringify(module)};
      import { withCustodyLock } from ${JSON.stringify(join(platform, 'custody-lock.mjs'))};
      import { closeAdmission, retainOfflineAdmission } from ${JSON.stringify(join(platform, 'admission.mjs'))};
      const descriptor = ${JSON.stringify(descriptor)};
      try {
        const result = await withCustodyLock(descriptor, lock => {
          closeAdmission(descriptor, lock);
          retainOfflineAdmission(descriptor, lock);
          return ${symbol}({ descriptor, binary: ${JSON.stringify(adapter)}, legacyRoot: ${JSON.stringify(legacyRoot)},
            legacyUids: [${control.uid}], operationId: '12345678-0000-4000-8000-00000000000${suffix}' }, lock);
        });
        console.log(result.status);
      } catch (error) {
        console.error(error.code);
        process.exitCode = 7;
      }
    `;
    const invoke = (suffix = 1, timeout = 120_000, symbol = 'importLegacyStorage', adapter = binary) =>
      spawnSync('/usr/sbin/runuser', ['-u', ctl, '--', node, '--input-type=module', '-e',
        scriptFor(suffix, symbol, adapter)], { encoding: 'utf8', timeout });
    const storage = own(join(legacyRoot, 'storage'));
    const app = own(join(storage, 'app'));
    const privateData = own(join(app, 'private'));
    own(join(app, 'public'));
    const decoy = own(join(privateData, 'CheckPoints'));
    symlinkSync('/nonexistent', join(decoy, 'opaque'));
    const payload = Buffer.alloc(384 * 1024, 'apollo-adoption');
    const attachment = join(privateData, 'attachment.bin');
    writeFileSync(attachment, payload, { mode: 0o600 });
    chownSync(attachment, control.uid, control.gid);
    const alias = join(privateData, 'CHECKP~1');
    symlinkSync(decoy, alias);
    const original = readFileSync(module, 'utf8');
    const reject = (result, code) => {
      assert.equal(result.status, 7, result.stderr);
      assert.equal(result.stderr.trim(), code);
      assert.ok(!existsSync(join(newRoot, 'storage')));
      assert.ok(statSync(join(admission, 'admission-closed')).size > 0);
    };
    // Any other shape of the runtime root is refused before the staging exists.
    for (const [owner, group, mode] of [
      [control.uid, control.gid, 0o700], [control.uid, runtime.gid, 0o770], [control.uid, runtime.gid, 0o2750],
      [runtime.uid, runtime.gid, 0o750], [control.uid, control.gid, 0o750],
    ]) {
      chownSync(newRoot, owner, group);
      chmodSync(newRoot, mode);
      reject(invoke(5), 'adoption_storage_uncertain');
      assert.ok(!existsSync(join(custody, 'adoption-storage-12345678-0000-4000-8000-000000000005')));
    }
    chownSync(newRoot, control.uid, runtime.gid);
    chmodSync(newRoot, 0o750);
    const mutate = (from, to, check) => {
      const changed = original.replaceAll(from, to);
      assert.notEqual(changed, original);
      try {
        writeFileSync(module, changed);
        check();
      } finally {
        writeFileSync(module, original);
      }
      assert.equal(readFileSync(module, 'utf8'), original);
    };
    const writer = spawn('/usr/sbin/runuser', ['-u', ctl, '--', node, '-e', `
      require('node:fs').openSync(process.argv[1], 'r+');
      process.stdout.write(String(process.pid) + '\\n');
      setInterval(() => {}, 1000);
    `, attachment], { stdio: ['ignore', 'pipe', 'pipe'] });
    const exited = once(writer, 'close');
    let pid;
    try {
      const [line] = await Promise.race([once(writer.stdout, 'data'), exited.then(() => assert.fail('Writer did not open file'))]);
      pid = Number(line.toString().trim());
      assert.ok(pid > 1);
      reject(invoke(), 'adoption_writers_active');
      assert.ok(!existsSync(join(custody, 'adoption-storage-12345678-0000-4000-8000-000000000001')));
      mutate('    assertNoLegacyWriters(descriptor, legacyUids);', '', () => {
        reject(invoke(), 'adoption_storage_uncertain');
        assert.ok(existsSync(join(custody, 'adoption-storage-12345678-0000-4000-8000-000000000001')));
      });
    } finally {
      if (pid) process.kill(pid, 'SIGKILL');
      else writer.kill('SIGTERM');
      await exited;
    }
    const stage = id => join(custody, `adoption-storage-12345678-0000-4000-8000-00000000000${id}`);
    reject(invoke(2), 'adoption_storage_uncertain');
    // The interrupted attempt leaves its staging with the ownership record written first.
    assert.ok(existsSync(stage(2)) && statSync(stage(2) + '.record').isFile());
    assert.equal(statSync(stage(2) + '.record').mode & 0o7777, 0o600);
    // A staging without a record is not ours: refused, and left as it was.
    const foreign = stage(7);
    own(foreign);
    reject(invoke(2), 'adoption_storage_uncertain');
    assert.ok(existsSync(foreign) && existsSync(stage(2)));
    rmSync(foreign, { recursive: true });
    // A record is bounded before it is read: a huge file under a reserved name is refused unread.
    const oversized = stage(7) + '.record';
    writeFileSync(oversized, '', { mode: 0o600 });
    chownSync(oversized, control.uid, control.gid);
    truncateSync(oversized, 64 * 1024 * 1024);
    reject(invoke(2), 'adoption_storage_uncertain');
    assert.ok(existsSync(oversized) && existsSync(stage(2)));
    rmSync(oversized);
    rmSync(alias);
    // A tree whose manifest the backup could not seal is rejected before anything is published,
    // even though it has fewer files than the backup admits.
    const wide = own(join(privateData, 'a'.repeat(250)));
    const deep = own(join(own(join(wide, 'b'.repeat(250))), 'c'.repeat(250)));
    const budget = manifestBudget(descriptor);
    const widePath = 'storage/app/private/' + 'a'.repeat(250) + '/' + 'b'.repeat(250) + '/' + 'c'.repeat(250) + '/' + 'x'.repeat(120);
    let wideFiles = 0;
    while (budget.admit(widePath)) wideFiles++;
    assert.ok(wideFiles + 3 < FILE_LIMIT && wideFiles > 1000, String(wideFiles));
    // One file more than the manifest admits.
    for (let index = 0; index <= wideFiles; index++) {
      const name = join(deep, String(index).padStart(6, '0').padEnd(120, 'x'));
      writeFileSync(name, '', { mode: 0o600 });
      chownSync(name, control.uid, control.gid);
    }
    reject(invoke(8, 280_000), 'adoption_storage_uncertain');
    // This attempt removed the staging of the interrupted one, by its record, and left its own.
    assert.ok(!existsSync(stage(2)) && !existsSync(stage(2) + '.record') && existsSync(stage(8)));
    // Independent of the estimator: the manifest that sealBackup() would serialize for this
    // tree (the dump, the attachment and the files below) is built here, and it exceeds 4 MiB.
    const sealed = count => {
      const entry = (path, bytes) => ({ bytes, file: '00000.enc', iv: '0'.repeat(24), path, sha256: 'f'.repeat(64), tag: '1'.repeat(32) });
      return Buffer.byteLength(JSON.stringify({
        created_at: new Date().toISOString(),
        files: [entry('database.dump', 1), entry('storage/app/private/attachment.bin', payload.length),
          ...Array.from({ length: count }, (_, index) => entry(widePath, 0))],
        identity: { app_key_fingerprint: '0'.repeat(64), core_revision: '0'.repeat(40), database_name: 'import', environment: 'local',
          installation_id: descriptor.installation_id, key_reference: 'keyref:import/app-v1', operator_id: 'import',
          release_sha: '0'.repeat(40), runtime_role: 'apollo_runtime', schema_version: 1 },
        schema_version: 1, snapshot_id: '12345678-0000-4000-8000-000000000000',
      }));
    };
    const limit = 4 * 1024 * 1024;
    let sealable = wideFiles;
    while (sealed(sealable + 1) <= limit) sealable++;
    assert.ok(sealed(sealable) <= limit && sealed(sealable + 1) > limit && sealable >= wideFiles && sealable < FILE_LIMIT - 2);
    for (let index = wideFiles + 1; index <= sealable + 1; index++) {
      const name = join(deep, String(index).padStart(6, '0').padEnd(120, 'x'));
      writeFileSync(name, '', { mode: 0o600 });
      chownSync(name, control.uid, control.gid);
    }
    reject(invoke(9, 280_000), 'adoption_storage_uncertain');
    rmSync(wide, { recursive: true });
    // A tree that the next backup would refuse is rejected before anything is published.
    const bulk = own(join(privateData, 'bulk'));
    for (let index = 0; index < RESTORE_TREE_DIRECTORIES - 2; index++) own(join(bulk, `d${index}`));
    reject(invoke(6, 280_000), 'adoption_storage_uncertain');
    rmSync(bulk, { recursive: true });
    const sourcePath = join(newRoot, 'storage/app/private/attachment.bin');
    mutate('    if (isLegacyCheckpointPath(relative)) continue;', '', () => {
      reject(invoke(3), 'adoption_storage_uncertain');
      assert.ok(existsSync(join(custody, 'adoption-storage-12345678-0000-4000-8000-000000000003')));
    });
    // The retry removes every interrupted staging with its record, by descriptors, and completes.
    assert.ok(existsSync(stage(3)) && statSync(stage(3) + '.record').isFile());
    // The controller stops right after the rename that publishes `storage`.
    const cutAt = (point, suffix = 4, symbol = 'importLegacyStorage') => mutate(`// Interruption point: ${point}.`, "throw new Error('cut');", () => {
      const cut = invoke(suffix, 120_000, symbol);
      assert.equal(cut.status, 7, cut.stderr);
      assert.equal(cut.stderr.trim(), 'adoption_storage_uncertain');
    });
    cutAt('storage published');
    assert.ok(statSync(join(newRoot, 'storage')).isDirectory() && existsSync(stage(4) + '.record') && existsSync(stage(4) + '.published'));
    const published = statSync(join(newRoot, 'storage')).ino;
    // A record that pins another tree does not make the existing `storage` ours: refused, nothing removed.
    const pinned = readFileSync(stage(4) + '.published');
    writeFileSync(stage(4) + '.published', pinned.toString().replace(/"inode":"(\d+)"/, (_, n) => `"inode":"${Number(n) + 1}"`));
    assert.equal(invoke(4).stderr.trim(), 'adoption_storage_uncertain');
    assert.ok(existsSync(stage(4) + '.record') && existsSync(stage(4) + '.published'));
    // A record that does not validate is refused too.
    writeFileSync(stage(4) + '.published', '{}');
    assert.equal(invoke(4).stderr.trim(), 'adoption_storage_uncertain');
    writeFileSync(stage(4) + '.published', pinned);
    // The retry recognizes its own published tree and finishes the cleanup without copying again.
    // The destination parent is made durable before any record is touched.
    writeFileSync(traceFile, '');
    const result = invoke(4, 120_000, 'importLegacyStorage', traced);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'storage-imported-offline');
    assert.equal(statSync(join(newRoot, 'storage')).ino, published);
    {
      const trace = commands();
      const synced = trace.findIndex(([command, parent]) => command === 'sync' && parent === '1');
      const touched = trace.findIndex(([command]) => ['write', 'remove', 'rename'].includes(command));
      assert.ok(synced >= 0 && touched > synced, JSON.stringify(trace));
    }
    // The receipt of the attempt stays, with the identity of the published tree, until the adoption acknowledges it.
    const receiptName = stage(4) + '.imported';
    const receiptOf = () => JSON.parse(readFileSync(receiptName, 'utf8'));
    assert.deepEqual(readdirSync(custody), [receiptName.split('/').at(-1)]);
    assert.equal(statSync(receiptName).mode & 0o7777, 0o600);
    assert.equal(receiptOf().inode, String(published));
    assert.equal(receiptOf().operation_id, '12345678-0000-4000-8000-000000000004');
    assert.deepEqual(readFileSync(sourcePath), payload);
    assert.equal(statSync(sourcePath).mode & 0o7777, 0o660);
    assert.equal(statSync(sourcePath).gid, runtime.gid);
    assert.ok(!existsSync(join(newRoot, 'storage/app/private/CheckPoints')));
    assert.ok(existsSync(decoy));
    // The same attempt is idempotent and touches nothing; another attempt is refused.
    const again = invoke(4);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(again.stdout.trim(), 'storage-imported-offline');
    assert.equal(statSync(join(newRoot, 'storage')).ino, published);
    assert.equal(invoke(5).stderr.trim(), 'adoption_storage_uncertain');
    assert.deepEqual(readFileSync(sourcePath), payload);
    // A receipt of another identity, or one that does not validate, is refused and kept.
    const receipt = readFileSync(receiptName);
    for (const content of [receipt.toString().replace(/"inode":"(\d+)"/, (_, n) => `"inode":"${Number(n) + 1}"`), '{}', '']) {
      writeFileSync(receiptName, content);
      assert.equal(invoke(4).stderr.trim(), 'adoption_storage_uncertain');
      assert.equal(readFileSync(receiptName, 'utf8'), content);
      const refused = invoke(4, 120_000, 'acknowledgeImport');
      assert.equal(refused.stderr.trim(), 'adoption_storage_uncertain');
    }
    writeFileSync(receiptName, receipt);
    // Interruption after each step of writing and removing records: the retry completes with the same tree.
    const reset = () => {
      rmSync(join(newRoot, 'storage'), { recursive: true });
      for (const entry of readdirSync(custody)) rmSync(join(custody, entry), { recursive: true });
    };
    const completes = () => {
      const retry = invoke(4);
      assert.equal(retry.status, 0, retry.stderr);
      assert.equal(retry.stdout.trim(), 'storage-imported-offline');
      assert.deepEqual(readdirSync(custody), [receiptName.split('/').at(-1)]);
      assert.equal(receiptOf().inode, String(statSync(join(newRoot, 'storage')).ino));
      assert.deepEqual(readFileSync(sourcePath), payload);
    };
    for (const point of ['storage published', 'receipt written', 'record removed', 'publication record removed']) {
      reset();
      cutAt(point);
      const tree = statSync(join(newRoot, 'storage')).ino;
      completes();
      assert.equal(statSync(join(newRoot, 'storage')).ino, tree, point);
    }
    // An interrupted recovery is resumed in the same way, however far it got.
    reset();
    cutAt('storage published');
    const recovered = statSync(join(newRoot, 'storage')).ino;
    for (const point of ['destination synced', 'receipt written', 'record removed', 'publication record removed']) {
      cutAt(point);
      assert.equal(statSync(join(newRoot, 'storage')).ino, recovered, point);
    }
    completes();
    assert.equal(statSync(join(newRoot, 'storage')).ino, recovered);
    // The adoption retires the receipt once it confirms the whole transition, and only then.
    reset();
    cutAt('storage published');
    // An import that did not finish has no receipt to retire.
    assert.equal(invoke(4, 120_000, 'acknowledgeImport').stderr.trim(), 'adoption_storage_uncertain');
    completes();
    const acknowledged = invoke(6, 120_000, 'acknowledgeImport');
    assert.equal(acknowledged.status, 0, acknowledged.stderr);
    assert.ok(existsSync(receiptName), 'Another attempt cannot retire the receipt');
    // An interruption after removing the receipt and before syncing custody leaves the
    // removal non-durable; the retry must fsync custody before acknowledging.
    cutAt('receipt removed', 4, 'acknowledgeImport');
    assert.ok(!existsSync(receiptName));
    writeFileSync(traceFile, '');
    const ackAfterCut = invoke(4, 120_000, 'acknowledgeImport', traced);
    assert.equal(ackAfterCut.status, 0, ackAfterCut.stderr);
    assert.equal(ackAfterCut.stdout.trim(), 'import-acknowledged');
    assert.deepEqual(readdirSync(custody), []);
    assert.ok(commands().some(([command, parent]) => command === 'sync' && parent === '0'),
      'Absent-receipt retry must fsync custody: ' + JSON.stringify(commands()));
    mutate(
      "        await session.sync(privateRoot.id);\n        return Object.freeze({ status: 'import-acknowledged' });",
      "        return Object.freeze({ status: 'import-acknowledged' });",
      () => {
        writeFileSync(traceFile, '');
        const bypass = invoke(4, 120_000, 'acknowledgeImport', traced);
        assert.equal(bypass.status, 0, bypass.stderr);
        assert.ok(!commands().some(([command, parent]) => command === 'sync' && parent === '0'),
          'The mutation must omit the custody fsync');
      },
    );
    for (let repeat = 0; repeat < 2; repeat++) {
      const done = invoke(4, 120_000, 'acknowledgeImport');
      assert.equal(done.status, 0, done.stderr);
      assert.equal(done.stdout.trim(), 'import-acknowledged');
      assert.deepEqual(readdirSync(custody), []);
    }
    // Any leftover of the attempt under a reserved name, even a temporary, is an unfinished import.
    for (const leftover of ['.record-stage', '.published-stage', '.imported-stage', '.record']) {
      const name = stage(9) + leftover;
      writeFileSync(name, '{', { mode: 0o600 });
      chownSync(name, control.uid, control.gid);
      const unfinished = invoke(9, 120_000, 'acknowledgeImport');
      assert.equal(unfinished.stderr.trim(), 'adoption_storage_uncertain', leftover);
      assert.ok(existsSync(name));
      rmSync(name);
    }
    const nothing = invoke(9, 120_000, 'acknowledgeImport');
    assert.equal(nothing.status, 0, nothing.stderr);
    assert.equal(nothing.stdout.trim(), 'import-acknowledged');
    // Without its receipt the existing storage is not recognized any more.
    assert.equal(invoke(4).stderr.trim(), 'adoption_storage_uncertain');
    assert.deepEqual(readFileSync(sourcePath), payload);
    // Runtime reaches the published storage through its group, but never the private staging.
    assert.equal(spawnSync('/usr/sbin/runuser', ['-u', rt, '--', 'test', '-r', sourcePath]).status, 0);
    assert.equal(spawnSync('/usr/sbin/runuser', ['-u', rt, '--', 'test', '-x', custody]).status, 1);

    // An exact `storage/app/private/checkpoints` mountpoint in the legacy source is omitted
    // without opening it (avoiding EXDEV), while non-exact spellings still run canonical lookup.
    {
      rmSync(join(newRoot, 'storage'), { recursive: true });
      const mountSource = own(join(directory, 'mounted-checkpoints'));
      const mountedSecret = join(mountSource, 'secret');
      writeFileSync(mountedSecret, 'mounted-secret', { mode: 0o600 });
      chownSync(mountedSecret, control.uid, control.gid);
      const mountedCheckpoints = own(join(privateData, 'checkpoints'));
      exec('/usr/bin/mount', ['--bind', mountSource, mountedCheckpoints]);
      mounted.push(mountedCheckpoints);
      try {
        writeFileSync(traceFile, '');
        const mountedResult = invoke('b', 120_000, 'importLegacyStorage', traced);
        assert.equal(mountedResult.status, 0, mountedResult.stderr);
        assert.equal(mountedResult.stdout.trim(), 'storage-imported-offline');
        assert.deepEqual(readFileSync(sourcePath), payload);
        assert.ok(!existsSync(join(newRoot, 'storage/app/private/checkpoints')));
        assert.ok(!existsSync(join(newRoot, 'storage/app/private/CheckPoints')));
        assert.ok(!commands().some(([command, , name]) => command === 'lookup' && name === 'checkpoints'),
          'Exact checkpoints entry must be omitted without lookup: ' + JSON.stringify(commands()));
        assert.equal(readFileSync(mountedSecret, 'utf8'), 'mounted-secret');
      } finally {
        exec('/usr/bin/umount', [mountedCheckpoints]);
        mounted.splice(mounted.indexOf(mountedCheckpoints), 1);
        rmSync(mountedCheckpoints, { recursive: true, force: true });
        rmSync(mountSource, { recursive: true, force: true });
        for (const entry of readdirSync(custody)) rmSync(join(custody, entry), { recursive: true, force: true });
      }
      rmSync(join(newRoot, 'storage'), { recursive: true });
      writeFileSync(traceFile, '');
      const mixedResult = invoke('c', 120_000, 'importLegacyStorage', traced);
      assert.equal(mixedResult.status, 0, mixedResult.stderr);
      assert.ok(commands().some(([command, , name]) => command === 'lookup' && name === 'checkpoints'),
        'Mixed-case spelling must still run canonical lookup: ' + JSON.stringify(commands()));
      for (const entry of readdirSync(custody)) rmSync(join(custody, entry), { recursive: true, force: true });
    }
    if (injected) {
      // Interruption between unlinkat and sync_fd in acknowledgeImport: the receipt
      // is already unlinked without a durable parent fsync; retry must fsync custody.
      rmSync(join(newRoot, 'storage'), { recursive: true });
      const prep = invoke('d', 120_000, 'importLegacyStorage');
      assert.equal(prep.status, 0, prep.stderr);
      const receiptD = stage('d') + '.imported';
      assert.ok(existsSync(receiptD));
      const hooks = join(directory, 'hooks');
      mkdirSync(hooks);
      const removePrefix = join(hooks, 'remove-unlinked');
      const [removeReached, removeResume] = ['.reached', '.resume'].map(suffix => removePrefix + suffix);
      for (const fifo of [removeReached, removeResume]) exec('/usr/bin/mkfifo', ['-m', '666', fifo]);
      writeFileSync(injectFile, `remove-unlinked:${removePrefix}`, { mode: 0o644 });
      writeFileSync(traceFile, '');
      const ackChild = spawn('/usr/sbin/runuser', ['-u', ctl, '--', node, '--input-type=module', '-e',
        scriptFor('d', 'acknowledgeImport', traced)], { stdio: ['ignore', 'pipe', 'pipe'] });
      const ackClosed = once(ackChild, 'close');
      let ackDiag = '';
      ackChild.stderr.on('data', chunk => { ackDiag += chunk; });
      try {
        await awaitHook(removeReached, { gone: () => ackChild.exitCode !== null, what: 'the remove-unlinked hook' });
        assert.ok(!existsSync(receiptD), 'unlinkat must already have removed the receipt');
        assert.equal(ackChild.exitCode, null, 'adapter must pause before sync_fd');
        assert.ok(commands().some(([command, parent, name]) => command === 'remove' && parent === '0' && name.endsWith('.imported')),
          'Expected remove in trace before crash: ' + JSON.stringify(commands()));
        assert.ok(!commands().some(([command, parent]) => command === 'sync' && parent === '0'),
          'acknowledgeImport must not have issued session.sync before sync_fd: ' + JSON.stringify(commands()));
        spawnSync('/usr/bin/pkill', ['-KILL', '-u', ctl, '-x', 'adapter']);
        const [code] = await ackClosed;
        assert.equal(code, 7, ackDiag);
        assert.equal(ackDiag.trim(), 'adoption_storage_uncertain');
      } finally {
        if (ackChild.exitCode === null) spawnSync('/usr/bin/pkill', ['-KILL', '-u', ctl]);
        await ackClosed;
        rmSync(injectFile, { force: true });
        for (const fifo of [removeReached, removeResume]) rmSync(fifo, { force: true });
      }
      writeFileSync(traceFile, '');
      const ackRecovered = invoke('d', 120_000, 'acknowledgeImport', traced);
      assert.equal(ackRecovered.status, 0, ackRecovered.stderr);
      assert.equal(ackRecovered.stdout.trim(), 'import-acknowledged');
      assert.deepEqual(readdirSync(custody), []);
      assert.ok(commands().some(([command, parent]) => command === 'sync' && parent === '0'),
        'Retry after remove-unlinked crash must fsync custody: ' + JSON.stringify(commands()));
      t.diagnostic('Acknowledge durability: killed between unlinkat and sync_fd; retry issued sync 0 on custody');

      // Emulate a Unicode casefolding filesystem resolving a checkpoints alias that JS did not
      // classify as reserved, using the lookup-checkpoints rendezvous in the sanitized build.
      rmSync(join(newRoot, 'storage'), { recursive: true });
      rmSync(decoy, { recursive: true });
      const variant = join(privateData, 'checkpoint\u017f');
      const reserved = join(privateData, 'checkpoints');
      const prefix = join(hooks, 'lookup-checkpoints');
      const [reached, resume] = ['.reached', '.resume'].map(suffix => prefix + suffix);
      for (const bypass of [false, true]) {
        own(variant);
        writeFileSync(join(variant, 'secret'), 'legacy secret', { mode: 0o600 });
        chownSync(join(variant, 'secret'), control.uid, control.gid);
        for (const fifo of [reached, resume]) exec('/usr/bin/mkfifo', ['-m', '666', fifo]);
        writeFileSync(injectFile, `lookup-checkpoints:${prefix}`, { mode: 0o644 });
        writeFileSync(traceFile, '');
        if (bypass) {
          const changed = original.replaceAll(
            'await canonicalComponentMatches(source, parent.id, entries, reservedComponent, requireImport);',
            'await canonicalComponentMatches(source, parent.id, entries, reservedComponent, () => {});',
          );
          assert.notEqual(changed, original);
          writeFileSync(module, changed);
        }
        const child = spawn('/usr/sbin/runuser', ['-u', ctl, '--', node, '--input-type=module', '-e',
          scriptFor('a', 'importLegacyStorage', traced)], { stdio: ['ignore', 'pipe', 'pipe'] });
        const closed = once(child, 'close');
        let diagnostic = '';
        child.stderr.on('data', chunk => { diagnostic += chunk; });
        const hookOptions = { gone: () => child.exitCode !== null, what: 'the canonical checkpoint lookup' };
        try {
          await awaitHook(reached, hookOptions);
          renameSync(variant, reserved);
          rmSync(reached);
          await releaseHook(resume, hookOptions);
          const [code] = await closed;
          assert.equal(code, 7, diagnostic);
          assert.equal(diagnostic.trim(), 'adoption_storage_uncertain');
          assert.ok(!existsSync(join(newRoot, 'storage')), 'Nothing may be published when lookup finds an alias');
          assert.ok(!existsSync(join(stage('a'), 'app/private/checkpoint\u017f')));
          assert.ok(!existsSync(join(stage('a'), 'app/private/checkpoints')));
          const trace = commands();
          const lookupIndex = trace.findIndex(([command, , name]) => command === 'lookup' && name === 'checkpoints');
          assert.ok(lookupIndex >= 0, JSON.stringify(trace));
          const afterLookup = trace.slice(lookupIndex + 1);
          if (!bypass) {
            assert.ok(!afterLookup.some(([command]) => command === 'stat' || command === 'dir' || command === 'write'),
              'Must abort before copying entries in private: ' + JSON.stringify(trace));
            assert.ok(!existsSync(join(stage('a'), 'app/private/attachment.bin')));
          } else {
            assert.ok(afterLookup.some(([command]) => command === 'stat'),
              'Bypassing the canonical guard must enter the copy loop: ' + JSON.stringify(trace));
          }
        } finally {
          writeFileSync(module, original);
          if (child.exitCode === null) spawnSync('/usr/bin/pkill', ['-KILL', '-u', ctl]);
          await closed;
          rmSync(injectFile, { force: true });
          for (const fifo of [reached, resume]) rmSync(fifo, { force: true });
          rmSync(variant, { recursive: true, force: true });
          rmSync(reserved, { recursive: true, force: true });
          rmSync(stage('a'), { recursive: true, force: true });
          rmSync(`${stage('a')}.record`, { force: true });
        }
      }
      t.diagnostic('Canonical lookup: guarded aborts at lookup with nothing copied or published; mutation enters copy loop');
    }
  } finally {
    for (const target of mounted.reverse()) spawnSync('/usr/bin/umount', ['-l', target]);
    for (const user of users) exec('/usr/sbin/userdel', [user]);
    rmSync(admission, { recursive: true, force: true });
    assert.ok(!readFileSync('/proc/self/mountinfo', 'utf8').includes(directory), 'A mount of the fixture is still attached');
    rmSync(directory, { recursive: true, force: true });
  }
});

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
