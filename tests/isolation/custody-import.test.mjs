import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync, chownSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  statSync, symlinkSync, truncateSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from '../../scripts/core/runtime.mjs';
import { FILE_LIMIT, manifestBudget } from '../../scripts/platform/backup/archive.mjs';
import { RESTORE_TREE_DIRECTORIES } from '../../scripts/platform/backup/custody-journal.mjs';

test('offline new-tree import copies only validated attachments through the adapter', { timeout: 2_400_000 }, async () => {
  assert.equal(process.getuid(), 0);
  assert.ok(process.env.APOLLO_CUSTODY_BINARY);
  const directory = mkdtempSync('/var/lib/apollo-import-');
  chmodSync(directory, 0o755);
  const token = 'import' + directory.slice(-6).toLowerCase();
  const ctl = token + 'ctl';
  const rt = token + 'rt';
  const admission = '/var/lib/apollo/' + token;
  const users = [];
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
    cpSync(process.env.APOLLO_CUSTODY_BINARY, binary);
    // The fixture installs an adapter owned by root, regardless of who built it.
    chownSync(binary, 0, 0);
    writeFileSync(traceFile, '', { mode: 0o600 });
    chownSync(traceFile, control.uid, control.gid);
    writeFileSync(traced, '#!/bin/sh\n/usr/bin/tee -a ' + traceFile + ' | exec ' + binary + ' "$@"\n');
    chmodSync(node, 0o755);
    chmodSync(binary, 0o755);
    chmodSync(traced, 0o755);
    const commands = () => [...readFileSync(traceFile, 'latin1').matchAll(/(?:^|[\n}])(write|flush|sync|rename|remove)\t([^\n]*)/g)]
      .map(([, command, rest]) => [command, ...rest.split('\t')]);
    cpSync(join(root, 'scripts'), join(directory, 'scripts'), { recursive: true });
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
    const invoke = (suffix = 1, timeout = 120_000, symbol = 'importLegacyStorage', adapter = binary) => spawnSync('/usr/sbin/runuser', ['-u', ctl, '--', node, '--input-type=module', '-e', `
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
    `], { encoding: 'utf8', timeout });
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
    const cutAt = (point, suffix = 4) => mutate(`// Interruption point: ${point}.`, "throw new Error('cut');", () => {
      const cut = invoke(suffix);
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
  } finally {
    for (const user of users) exec('/usr/sbin/userdel', [user]);
    rmSync(admission, { recursive: true, force: true });
    rmSync(directory, { recursive: true, force: true });
  }
});
