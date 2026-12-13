import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, chownSync, copyFileSync, existsSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync,
  writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { loadAdoptionDescriptor, loadDeploymentDescriptor } from '../../scripts/platform/deployment-descriptor.mjs';
import { profilePaths } from '../../scripts/platform/systemd-profile.mjs';
import { prepareAdoptionCheckout } from './custody-adoption-cli.mjs';

async function observed(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = predicate();
    if (result) return result;
    await delay(50);
  }
  assert.fail('The test mutation never became observable');
}

export async function verifyManagedAdoption({ inst, fx, ctl, ctlOk, ctlRejects, binary, controlFile, sql, role, port }) {
  const d = inst.descriptor;
  const { hostDirectory, marker } = profilePaths(d);
  const evidenceFile = join(hostDirectory, 'adoption-window.json');
  const trustedBinary = join(hostDirectory, 'fixture-adapter');
  copyFileSync(binary, trustedBinary);
  chownSync(trustedBinary, 0, 0);
  chmodSync(trustedBinary, 0o755);
  const unit = `legacy-${d.operator_id}.service`;
  const unitFile = join('/etc/systemd/system', unit);
  const launcherFile = join(hostDirectory, 'old-launcher');
  const first = join(d.custody_root, 'fixture-adoption-first');
  const second = join(d.custody_root, 'fixture-adoption-second');
  const operationId = randomUUID();
  const markerPrefix = `A${operationId}`;
  const report = join(d.custody_root, `adoption-outcome-${operationId}.json`);
  const stagedReport = join(d.custody_root, `adoption-outcome-${operationId}.staged`);
  const terminalCollision = JSON.stringify(stagedReport);
  const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  const evidence = { schema_version: 1, installation_id: d.installation_id, operation_id: operationId,
    boot_id: boot, previous_boot_id: randomUUID(), runtime_role: role,
    legacy_uids: [inst.control.uid], masked_units: [unit], absent_paths: [launcherFile] };
  const systemctl = (...args) => fx.admin('/usr/bin/systemctl', ...args);
  const invoke = (body, id = operationId) => `
    const { runManagedAdoption } = await import(${JSON.stringify(join(inst.checkout, 'scripts/platform/adoption/managed-window.mjs'))});
    const { loadAdoptionDescriptor } = await import(${JSON.stringify(join(inst.checkout, 'scripts/platform/deployment-descriptor.mjs'))});
    const { existsSync, writeFileSync } = await import('node:fs');
    const first = ${JSON.stringify(first)};
    const second = ${JSON.stringify(second)};
    return runManagedAdoption({ layout: loadAdoptionDescriptor(${JSON.stringify(inst.descriptorPath)}), binary: ${JSON.stringify(trustedBinary)},
      controlFile: ${JSON.stringify(controlFile)}, operationId: ${JSON.stringify(id)} }, async (lock, evidence, stage) => {
      if (admission.admissionState(d) !== 'offline' || evidence.binding.runtime_role !== ${JSON.stringify(role)}) process.exit(42);
      ${body}
    });`;
  const stages = `
    const { spawnSync } = await import('node:child_process');
    for (const key of ['http', 'worker']) {
      const attempt = spawnSync('/usr/bin/sudo', ['-n', '/usr/bin/systemctl', 'start', d.units[key]],
        { encoding: 'utf8', timeout: 15000 });
      if (attempt.status !== 1 || !/assertion failed/i.test(attempt.stderr)) process.exit(43);
    }
    await stage(() => { if (!existsSync(first)) writeFileSync(first, 'first', { flag: 'wx' }); });
    await stage(() => writeFileSync(second, 'second', { flag: 'wx' }));
    return 'adopted-offline';`;
  const mask = () => {
    symlinkSync('/dev/null', unitFile);
    systemctl('daemon-reload');
    assert.equal(readlinkSync(unitFile), '/dev/null');
  };
  const noChanges = () => {
    for (const file of [marker, first, second, report, stagedReport]) assert.equal(existsSync(file), false, file);
  };
  const rejected = (code, label, id) => {
    ctlRejects(inst, invoke(stages, id), code, label);
    noChanges();
    console.log(`${label}: exit 7 (${code}), no changes`);
  };
  const setLogin = state => sql(`ALTER ROLE ${role} ${state}`);
  const originalDescriptor = readFileSync(inst.descriptorPath);
  try {
    prepareAdoptionCheckout(inst);
    const git = (...args) => fx.admin('/usr/sbin/runuser', '-u', inst.control.user, '--', '/usr/bin/git',
      '-C', inst.checkout, ...args);
    git('init', '-q');
    git('add', 'apps/apollo', 'scripts', 'modules', 'patches');
    git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test', 'commit', '-qm', 'Fixture release');
    writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: git('rev-parse', 'HEAD') }));
    mask();
    writeFileSync(evidenceFile, JSON.stringify({ ...evidence, boot_id: evidence.previous_boot_id }));
    rejected('adoption_window_unverified', 'Stale boot ID');
    writeFileSync(evidenceFile, JSON.stringify(evidence));
    rejected('adoption_window_unverified', 'Other operation ID', randomUUID());

    rmSync(unitFile);
    writeFileSync(unitFile, '[Service]\nExecStart=/usr/bin/true\n[Install]\nWantedBy=multi-user.target\n');
    systemctl('enable', unit);
    systemctl('daemon-reload');
    try {
      assert.equal(systemctl('is-enabled', unit).trim(), 'enabled');
      rejected('adoption_launcher_active', 'Enabled legacy service');
    } finally {
      systemctl('disable', unit);
      rmSync(unitFile);
      mask();
    }
    writeFileSync(launcherFile, 'retired credential fixture');
    try { rejected('adoption_launcher_active', 'Legacy launch or credential path restored'); }
    finally { rmSync(launcherFile); }

    const stray = spawn('/usr/bin/sleep', ['45'], { uid: inst.control.uid, gid: inst.control.gid, stdio: 'ignore' });
    const strayExit = once(stray, 'exit');
    try {
      assert.doesNotMatch(readFileSync(`/proc/${stray.pid}/cgroup`, 'utf8'), new RegExp(d.units.slice.replaceAll('.', '\\.')));
      rejected('adoption_writers_active', 'Legacy UID outside the slice');
    } finally {
      stray.kill();
      await strayExit;
    }
    setLogin('LOGIN');
    try { rejected('adoption_sql_not_offline', 'SQL role LOGIN'); }
    finally { setLogin('NOLOGIN'); }

    for (const database of [d.database_name, 'postgres']) {
      const foreign = database === 'postgres';
      if (foreign) sql(`GRANT CONNECT ON DATABASE postgres TO ${role}`);
      setLogin('LOGIN');
      const session = spawn('/usr/sbin/runuser', ['-u', 'postgres', '--', '/usr/lib/postgresql/16/bin/psql',
        '-X', '-h', join(fx.work, 'pg16'), '-p', String(port), '-U', role, '-d', database,
        '-c', 'SELECT pg_sleep(45)'], { stdio: 'ignore' });
      const sessionExit = once(session, 'exit');
      try {
        await observed(() => sql(`SELECT count(*) FROM pg_stat_activity WHERE usename = '${role}'`).trim() === '1');
        setLogin('NOLOGIN');
        if (foreign) sql(`REVOKE CONNECT ON DATABASE postgres FROM ${role}`);
        assert.equal(sql(`SELECT rolcanlogin FROM pg_roles WHERE rolname = '${role}'`).trim(), 'f');
        assert.equal(sql(`SELECT count(*) FROM pg_stat_activity WHERE usename = '${role}' AND datname = '${database}'`).trim(), '1');
        rejected('adoption_sql_not_offline', foreign ? 'Foreign SQL session survives revocation' : 'SQL session survives NOLOGIN');
      } finally {
        setLogin('NOLOGIN');
        if (foreign) sql(`REVOKE CONNECT ON DATABASE postgres FROM ${role}`);
        sql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '${role}'`);
        await sessionExit;
      }
    }

    const breakFence = `
      await stage(() => writeFileSync(first, 'first', { flag: 'wx' }));
      writeFileSync(${JSON.stringify(join(d.custody_root, 'fixture-old-credential'))}, 'unexpected legacy credential');
      await stage(() => writeFileSync(second, 'second', { flag: 'wx' }));`;
    const interruptedPath = join(d.custody_root, 'fixture-old-credential');
    writeFileSync(evidenceFile, JSON.stringify({ ...evidence, absent_paths: [launcherFile, interruptedPath] }));
    ctlRejects(inst, invoke(breakFence), 'adoption_launcher_active', 'Fence breaks between stages');
    const ownedMarker = readFileSync(marker, 'utf8');
    assert.match(ownedMarker, new RegExp(`^${markerPrefix}P[a-f0-9]{64}$`));
    assert.equal(readFileSync(first, 'utf8'), 'first');
    assert.equal(existsSync(second), false, 'Fence breaks between stages: second stage must leave no effect');
    ctlRejects(inst, invoke(stages), 'adoption_launcher_active', 'Resume must check fences before changing anything');
    ctlRejects(inst, 'return client.runUnderExclusion(d, () => process.exit(42), { recoverOffline: true });',
      'admission_closed', 'Restore cannot clear the adoption marker');
    console.log('Fence breaks between stages: exit 7, retry exit 7, marker and completed stage retained');
    rmSync(interruptedPath);
    const otherId = randomUUID();
    writeFileSync(evidenceFile, JSON.stringify({ ...evidence, operation_id: otherId, absent_paths: [launcherFile, interruptedPath] }));
    ctlRejects(inst, invoke("return 'rolled-back-offline';", otherId), 'admission_closed', 'Valid attestation for another attempt');
    assert.equal(readFileSync(marker, 'utf8'), ownedMarker);
    assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${otherId}.json`)), false);
    writeFileSync(evidenceFile, JSON.stringify({ ...evidence, absent_paths: [launcherFile, interruptedPath] }));
    ctlRejects(inst, invoke(''), 'adoption_outcome_uncertain', 'Missing terminal outcome after an earlier stage');
    ctlRejects(inst, invoke("return 'pending';"), 'adoption_outcome_uncertain', 'Nonterminal outcome');
    assert.equal(readFileSync(marker, 'utf8'), ownedMarker);
    assert.equal(existsSync(report), false);
    assert.equal(existsSync(stagedReport), false);
    const interrupted = ctl(inst, invoke('process.exit(31);'));
    assert.equal(interrupted.status, 31, interrupted.stderr);
    assert.equal(readFileSync(marker, 'utf8'), ownedMarker);
    assert.equal(readFileSync(first, 'utf8'), 'first');
    assert.equal(existsSync(second), false);
    ctlRejects(inst, invoke(stages.replace("return 'adopted-offline';", `
      writeFileSync(${terminalCollision}, 'unrelated', { flag: 'wx', mode: 0o600 });
      return 'adopted-offline';`)), 'adoption_outcome_uncertain', 'Terminal marker survives a failed receipt write');
    const terminalMarker = readFileSync(marker, 'utf8');
    assert.equal(terminalMarker, `${markerPrefix}A${ownedMarker.slice(-64)}`);
    assert.equal(existsSync(report), false);
    rmSync(stagedReport);
    const completedInode = statSync(second).ino;
    const originalEnvironment = readFileSync(inst.environment, 'utf8');
    assert.match(originalEnvironment, /^DB_PASSWORD=.+$/m);
    writeFileSync(inst.environment, originalEnvironment.replace(/^DB_PASSWORD=.+$/m, `DB_PASSWORD=${randomUUID()}`));
    try {
      ctlRejects(inst, invoke(stages), 'adoption_context_changed', 'Runtime environment changed after the terminal write');
      assert.equal(readFileSync(marker, 'utf8'), terminalMarker);
      assert.equal(statSync(second).ino, completedInode);
      assert.equal(existsSync(report), false);
      assert.equal(existsSync(stagedReport), false);
    } finally {
      writeFileSync(inst.environment, originalEnvironment);
    }
    const completed = ctlOk(inst, invoke('process.exit(42);'));
    console.log('Terminal write without receipt: environment drift exit 7, original context resumes with exit 0 without replay');
    assert.equal(completed.status, 'adopted-offline');
    assert.deepEqual(JSON.parse(readFileSync(report, 'utf8')), completed);
    assert.equal(statSync(report).mode & 0o777, 0o600);
    assert.equal(fx.as(inst.runtime, '/usr/bin/test', '-r', report).status, 1);
    assert.equal(completed.next_steps[0], `PostgreSQL administrator: ALTER ROLE "${role}" LOGIN;`);
    assert.equal(existsSync(marker), false);
    assert.equal(readFileSync(second, 'utf8'), 'second');
    assert.equal(sql(`SELECT rolcanlogin FROM pg_roles WHERE rolname = '${role}'`).trim(), 'f');
    assert.equal(systemctl('show', '--property=UnitFileState', '--value', unit).trim(), 'masked');
    for (const truncated of [true, false]) {
      // Recreate the durable state left by a cut after recording the decision.
      ctlOk(inst, `return underLock(lock => {
        admission.closeAdmission(d, lock);
        admission.retainAdoptionAdmission(d, lock, ${JSON.stringify(operationId)}, ${JSON.stringify(terminalMarker.slice(-64))});
        admission.recordAdoptionOutcome(d, lock, ${JSON.stringify(operationId)}, 'adopted-offline',
          ${JSON.stringify(terminalMarker.slice(-64))});
      });`);
      renameSync(report, stagedReport);
      if (truncated) writeFileSync(stagedReport, readFileSync(stagedReport).subarray(0, 13));
      assert.equal(readFileSync(marker, 'utf8'), terminalMarker);
      assert.deepEqual(ctlOk(inst, invoke(stages)), completed);
      assert.equal(statSync(second).ino, completedInode);
      assert.equal(existsSync(marker), false);
      assert.equal(existsSync(stagedReport), false);
      console.log(`Recovered ${truncated ? 'truncated' : 'complete'} staged receipt: exit 0, stages preserved`);
    }
    assert.equal(completed.schema_version, 2);
    assert.equal(completed.context_digest, ownedMarker.slice(-64));
    assert.deepEqual(ctlOk(inst, invoke('process.exit(42);')), completed);
    const legacyId = randomUUID();
    const legacyReport = join(d.custody_root, `adoption-outcome-${legacyId}.json`);
    const legacyStaged = join(d.custody_root, `adoption-outcome-${legacyId}.staged`);
    writeFileSync(evidenceFile, JSON.stringify({ ...evidence, operation_id: legacyId, absent_paths: [launcherFile, interruptedPath] }));
    try {
      const seededLegacy = ctlOk(inst, invoke("return 'adopted-offline';", legacyId));
      const legacyDigest = seededLegacy.context_digest;
      assert.equal(seededLegacy.schema_version, 2);
      const { context_digest: _omitDigest, ...schema1Receipt } = seededLegacy;
      const legacyReceipt = { ...schema1Receipt, schema_version: 1 };
      const legacyBytes = JSON.stringify(legacyReceipt);
      writeFileSync(legacyReport, legacyBytes, { mode: 0o600 });
      chownSync(legacyReport, inst.control.uid, inst.control.gid);
      assert.equal(existsSync(marker), false);
      ctlRejects(inst, invoke('process.exit(42);', legacyId), 'adoption_receipt_unverifiable',
        'Schema 1 receipt without durable marker rejects without closing admission');
      assert.equal(existsSync(marker), false);
      assert.equal(readFileSync(legacyReport, 'utf8'), legacyBytes);

      ctlOk(inst, `return underLock(lock => {
        admission.closeAdmission(d, lock);
        admission.retainAdoptionAdmission(d, lock, ${JSON.stringify(legacyId)}, ${JSON.stringify(legacyDigest)});
      });`);
      ctlRejects(inst, invoke('process.exit(42);', legacyId), 'adoption_receipt_unverifiable',
        'Schema 1 receipt with pending marker fails closed');
      assert.equal(readFileSync(marker, 'utf8'), `A${legacyId}P${legacyDigest}`);

      ctlOk(inst, `return underLock(lock => {
        admission.recordAdoptionOutcome(d, lock, ${JSON.stringify(legacyId)}, 'rolled-back-offline', ${JSON.stringify(legacyDigest)});
      });`);
      ctlRejects(inst, invoke('process.exit(42);', legacyId), 'adoption_outcome_uncertain',
        'Schema 1 receipt mismatched with durable terminal marker fails closed');
      assert.equal(readFileSync(marker, 'utf8'), `A${legacyId}R${legacyDigest}`);

      ctlOk(inst, `return underLock(lock => {
        admission.openAdmission(d, lock);
        admission.closeAdmission(d, lock);
        admission.retainAdoptionAdmission(d, lock, ${JSON.stringify(legacyId)}, ${JSON.stringify(legacyDigest)});
        admission.recordAdoptionOutcome(d, lock, ${JSON.stringify(legacyId)}, 'adopted-offline', ${JSON.stringify(legacyDigest)});
      });`);
      assert.deepEqual(ctlOk(inst, invoke('process.exit(42);', legacyId)), legacyReceipt);
      assert.equal(existsSync(marker), false);

      renameSync(legacyReport, legacyStaged);
      ctlOk(inst, `return underLock(lock => {
        admission.closeAdmission(d, lock);
        admission.retainAdoptionAdmission(d, lock, ${JSON.stringify(legacyId)}, ${JSON.stringify(legacyDigest)});
        admission.recordAdoptionOutcome(d, lock, ${JSON.stringify(legacyId)}, 'adopted-offline', ${JSON.stringify(legacyDigest)});
      });`);
      assert.deepEqual(ctlOk(inst, invoke('process.exit(42);', legacyId)), legacyReceipt);
      assert.equal(existsSync(marker), false);
      assert.equal(existsSync(legacyStaged), false);
      assert.deepEqual(JSON.parse(readFileSync(legacyReport, 'utf8')), legacyReceipt);
      console.log('Legacy schema 1 receipt: open/pending/mismatched fail closed without side effects; matching durable marker recovers');
    } finally {
      rmSync(legacyReport, { force: true });
      rmSync(legacyStaged, { force: true });
      writeFileSync(evidenceFile, JSON.stringify({ ...evidence, absent_paths: [launcherFile, interruptedPath] }));
    }
    const importId = randomUUID();
    const storage = join(d.runtime_root, 'storage');
    const savedStorage = join(d.runtime_root, 'fixture-storage-aside');
    renameSync(storage, savedStorage);
    try {
      ctlRejects(inst, invoke('process.exit(42);'), 'adoption_storage_uncertain', 'Completed retry requires published storage');
      assert.equal(readFileSync(marker, 'utf8'), ownedMarker);
    } finally {
      renameSync(savedStorage, storage);
    }
    assert.deepEqual(ctlOk(inst, invoke('process.exit(42);')), completed);
    assert.equal(existsSync(marker), false);
    const cacheDir = join(d.runtime_root, 'bootstrap-cache');
    const savedCacheDir = join(d.runtime_root, 'fixture-cache-aside');
    renameSync(cacheDir, savedCacheDir);
    try {
      ctlRejects(inst, invoke('process.exit(42);'), 'adoption_cache_uncertain', 'Completed retry requires published bootstrap-cache');
      assert.equal(readFileSync(marker, 'utf8'), ownedMarker);
    } finally {
      renameSync(savedCacheDir, cacheDir);
    }
    assert.deepEqual(ctlOk(inst, invoke('process.exit(42);')), completed);
    assert.equal(existsSync(marker), false);
    const routesCache = join(cacheDir, 'routes-v7.php');
    const savedRoutesCache = readFileSync(routesCache);
    rmSync(routesCache);
    try {
      ctlRejects(inst, invoke('process.exit(42);'), 'adoption_cache_uncertain', 'Completed retry requires every executable cache file');
      assert.equal(readFileSync(marker, 'utf8'), ownedMarker);
    } finally {
      writeFileSync(routesCache, savedRoutesCache, { mode: 0o640 });
      chownSync(routesCache, inst.control.uid, inst.runtime.gid);
    }
    assert.deepEqual(ctlOk(inst, invoke('process.exit(42);')), completed);
    assert.equal(existsSync(marker), false);
    ctlOk(inst, `return underLock(lock => {
      admission.closeAdmission(d, lock);
      admission.retainAdoptionAdmission(d, lock, ${JSON.stringify(operationId)}, ${JSON.stringify(terminalMarker.slice(-64))});
      admission.recordAdoptionOutcome(d, lock, ${JSON.stringify(operationId)}, 'adopted-offline',
        ${JSON.stringify(terminalMarker.slice(-64))});
    });`);
    renameSync(report, stagedReport);
    rmSync(routesCache);
    try {
      ctlRejects(inst, invoke('process.exit(42);'), 'adoption_cache_uncertain', 'Interrupted terminal shortcut requires every executable cache file');
      assert.equal(readFileSync(marker, 'utf8'), terminalMarker);
    } finally {
      writeFileSync(routesCache, savedRoutesCache, { mode: 0o640 });
      chownSync(routesCache, inst.control.uid, inst.runtime.gid);
    }
    assert.deepEqual(ctlOk(inst, invoke('process.exit(42);')), completed);
    assert.equal(existsSync(marker), false);
    assert.equal(existsSync(stagedReport), false);
    writeFileSync(evidenceFile, JSON.stringify({ ...evidence, absent_paths: [launcherFile] }));
    try {
      ctlRejects(inst, invoke('process.exit(42);'), 'adoption_context_changed', 'Completed retry binds legacy inventory');
      assert.equal(readFileSync(marker, 'utf8'), ownedMarker);
    } finally {
      writeFileSync(evidenceFile, JSON.stringify({ ...evidence, absent_paths: [launcherFile, interruptedPath] }));
    }
    assert.deepEqual(ctlOk(inst, invoke('process.exit(42);')), completed);
    assert.equal(existsSync(marker), false);
    console.log('Completed retry: missing storage and inventory drift fail closed with admission kept closed; restoring state recovers');
    const legacyRoot = `${d.runtime_root}-fixture-legacy`;
    const attachment = 'fixture-adoption.txt';
    const importStage = invoke(`
      const { importLegacyStorage } = await import(${JSON.stringify(join(inst.checkout, 'scripts/platform/adoption/import-storage.mjs'))});
      await stage(() => importLegacyStorage({ descriptor: d, binary: ${JSON.stringify(trustedBinary)},
        legacyRoot: ${JSON.stringify(legacyRoot)}, legacyUids: evidence.legacyUids,
        operationId: ${JSON.stringify(importId)} }, lock));
      await stage(() => process.exit(32));
    `, importId);
    writeFileSync(evidenceFile, JSON.stringify({ ...evidence, operation_id: importId }));
    renameSync(storage, savedStorage);
    try {
      assert.throws(() => loadDeploymentDescriptor(inst.descriptorPath), { code: 'layout_invalid' });
      assert.equal(loadAdoptionDescriptor(inst.descriptorPath).storageRoot, storage);
      symlinkSync('/nonexistent', storage);
      try { assert.throws(() => loadAdoptionDescriptor(inst.descriptorPath), { code: 'layout_invalid' }); }
      finally { rmSync(storage); }
      for (const relative of ['', 'storage', 'storage/app', 'storage/app/private', 'storage/app/public']) {
        const path = join(legacyRoot, relative);
        mkdirSync(path, { mode: 0o700 });
        chownSync(path, d.principals.control.uid, d.principals.control.gid);
      }
      const source = join(legacyRoot, 'storage/app/private', attachment);
      writeFileSync(source, 'legacy attachment', { mode: 0o600 });
      chownSync(source, d.principals.control.uid, d.principals.control.gid);
      setLogin('LOGIN');
      try {
        ctlRejects(inst, importStage, 'adoption_sql_not_offline', 'Missing destination still requires the SQL fence');
        assert.equal(existsSync(storage), false);
        assert.equal(existsSync(marker), false);
      } finally { setLogin('NOLOGIN'); }
      const imported = ctl(inst, importStage);
      assert.equal(imported.status, 32, imported.stderr);
      const importMarker = readFileSync(marker, 'utf8');
      assert.match(importMarker, new RegExp(`^A${importId}P[a-f0-9]{64}$`));
      assert.equal(loadDeploymentDescriptor(inst.descriptorPath).storageRoot, storage);
      const published = join(storage, 'app/private', attachment);
      assert.equal(readFileSync(published, 'utf8'), 'legacy attachment');
      const storageInode = statSync(storage).ino;
      const publishedInode = statSync(published).ino;
      const receipt = join(d.custody_root, `adoption-storage-${importId}.imported`);
      const receiptInode = statSync(receipt).ino;
      writeFileSync(inst.environment, originalEnvironment.replace(/^DB_PASSWORD=.+$/m, `DB_PASSWORD=${randomUUID()}`));
      try {
        ctlRejects(inst, importStage, 'adoption_context_changed', 'Runtime environment changed after storage publication');
        assert.equal(readFileSync(marker, 'utf8'), importMarker);
        assert.equal(statSync(storage).ino, storageInode);
        assert.equal(statSync(published).ino, publishedInode);
        assert.equal(statSync(receipt).ino, receiptInode);
        assert.equal(existsSync(join(d.custody_root, `adoption-outcome-${importId}.json`)), false);
      } finally {
        writeFileSync(inst.environment, originalEnvironment);
      }
      // Renew the boot evidence without changing the inventory or SQL context.
      writeFileSync(evidenceFile, JSON.stringify({ ...evidence, operation_id: importId, previous_boot_id: randomUUID() }));
      const resumed = ctl(inst, importStage);
      assert.equal(resumed.status, 32, resumed.stderr);
      assert.equal(statSync(storage).ino, storageInode);
      assert.equal(statSync(published).ino, publishedInode);
      assert.equal(statSync(receipt).ino, receiptInode);
      console.log('Published storage with pending receipt: environment drift exit 7, original context resumes to cut 32');
      console.log('Prepublication SQL fence verified with storage absent; import and retry preserved the published inode');
    } finally {
      rmSync(storage, { recursive: true, force: true });
      renameSync(savedStorage, storage);
      rmSync(legacyRoot, { recursive: true, force: true });
    }
    console.log('Controller interrupted with exit 31; resume exit 0, admission reopened and external fences retained');
    console.log('Apollo managed adoption window verified');
  } finally {
    const result = ctl(inst, 'return underLock(lock => admission.openAdmission(d, lock));');
    assert.equal(result.status, 0, result.stderr);
    writeFileSync(inst.descriptorPath, originalDescriptor);
    rmSync(unitFile, { force: true });
    systemctl('daemon-reload');
  }
}
