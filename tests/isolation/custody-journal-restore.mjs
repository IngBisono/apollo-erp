import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LONG, activate, backupCode, edgeLength, mutate, mutateAsync, noStaging, placeAttachment, resetApplication, restoreCode, slow, until } from './custody-journal-rounds.mjs';

// Second review round of the custody journal (PR 167): resumption, staging shapes,
// retirement of the journal. Same method as custody-journal-rounds.mjs: real adapter,
// systemd, PostgreSQL and accounts, and a temporary mutation for every guard.

const journalFile = lab => join(lab.custody, 'restore-journal');
const journalRestoreId = lab => JSON.parse(readFileSync(journalFile(lab), 'utf8')).restore_id;
const journalSource = lab => join(lab.inst.checkout, 'scripts/platform/backup/custody-journal.mjs');
const operatorSource = lab => join(lab.inst.checkout, 'scripts/platform/backup/operator.mjs');

// A restore starts from an empty database and an empty storage skeleton. The custody
// records of earlier restores are deliberately left alone: the code must retire them.
function reset(lab) {
  lab.resetDatabase();
  resetApplication(lab);
  for (const path of [lab.phase, lab.phase + '-sql']) rmSync(path, { force: true });
}

const killAt = (lab, point, directory = lab.archive) => lab.ctl(lab.inst, lab.code(directory) + `
  return restoreOperator(options, point => {
    if (point === ${JSON.stringify(point)}) {
      writeFileSync(${JSON.stringify(lab.phase)}, point, { mode: 0o600 });
      process.kill(process.pid, 'SIGKILL');
    }
  });`, slow(1_500_000));

function rejectsSlow(lab, body, code, description) {
  const result = lab.ctl(lab.inst, body, slow(1_500_000));
  assert.equal(result.status, 7, `${description}: ${result.stderr}`);
  assert.equal(result.stderr.trim(), code, description);
}

// P2: the handles of a session bound the tree, also when a restore resumes.
export function verifyResumeBudget(lab) {
  const { inst, app } = lab;
  const base = join(app, 'private');
  const count = 5200;
  for (let index = 0; index < count; index += 1) {
    const directory = join(base, 'd' + String(index).padStart(4, '0'));
    inst.directory(directory, ...lab.sharedIds, 0o2770);
    inst.file(join(directory, 'f'), 'x', ...lab.sharedIds, 0o660);
  }
  // A path exactly at the budget of the restore.
  let nested = base;
  for (const letter of ['a', 'b', 'c', 'd']) {
    nested = join(nested, letter.repeat(200));
    inst.directory(nested, ...lab.sharedIds, 0o2770);
  }
  const name = 'z'.repeat(edgeLength(lab) - LONG - 4 * 201);
  inst.file(join(nested, name), 'edge', ...lab.sharedIds, 0o660);

  const archive = join(lab.custody, 'archive-big');
  const big = lab.ctlOk(inst, lab.code(archive) + `return backupOperator({ ...options, workDirectory: ${JSON.stringify(lab.scratch)} });`, slow(900_000));
  assert.equal(big.file_count, count + 3);

  // A fresh restore.
  reset(lab);
  const fresh = lab.ctlOk(inst, restoreCode(lab, archive), slow(1_500_000));
  assert.equal(fresh.file_count, count + 3);
  assert.equal(readdirSync(app, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).length, count + 2);
  assert.equal(existsSync(join(nested, name)), true);
  activate(lab, fresh.restore_id);

  // A resumed restore: previous extraction, candidate and published tree are three walks.
  reset(lab);
  assert.equal(killAt(lab, 'after-journal', archive).status, 137);
  const interrupted = journalRestoreId(lab);
  const resumed = lab.ctlOk(inst, restoreCode(lab, archive), slow(1_500_000));
  assert.equal(resumed.restore_id, interrupted);
  assert.equal(resumed.file_count, count + 3);
  noStaging(lab);
  activate(lab, resumed.restore_id);

  // With the removal of the extraction in the same session that is a fourth walk,
  // which exhausts the handles after the tree has been published.
  reset(lab);
  assert.equal(killAt(lab, 'after-journal', archive).status, 137);
  const inline = '      return { receipt, workInode: work?.ino, result:';
  mutate(journalSource(lab), inline,
    '      if (work) await removeOwnedTree(session, custody, WORK, work.ino, privateShape(ctl));\n      return { receipt, workInode: undefined, result:', () => {
      rejectsSlow(lab, restoreCode(lab, archive), 'backup_recovery_uncertain', 'A fourth walk in one session');
    });
  const completed = lab.ctlOk(inst, restoreCode(lab, archive), slow(1_500_000));
  assert.equal(completed.file_count, count + 3);
  activate(lab, completed.restore_id);

  // Abandoned candidate and extraction plus the new candidate and published tree
  // make four walks when staging is removed in the publication session.
  reset(lab);
  assert.equal(killAt(lab, 'before-journal', archive).status, 137);
  assert.equal(existsSync(journalFile(lab)), false);
  const retried = lab.ctlOk(inst, restoreCode(lab, archive), slow(1_500_000));
  assert.equal(retried.file_count, count + 3);
  assert.equal(retried.snapshot_id, big.snapshot_id);
  noStaging(lab);
  activate(lab, retried.restore_id);

  reset(lab);
  assert.equal(killAt(lab, 'before-journal', archive).status, 137);
  const cleanup = 'await recoverStaging(session, custody, ctl, rt, descriptor);\n';
  const freshAttempt = '      if (!journal) {\n';
  // Remove the standalone cleanup, then put it back in the publication session.
  mutate(journalSource(lab), '      ' + cleanup, '', () => {
    mutate(journalSource(lab), freshAttempt, freshAttempt + '        ' + cleanup, () => {
      rejectsSlow(lab, restoreCode(lab, archive), 'backup_recovery_uncertain', 'Abandoned staging shares the publication budget');
      assert.equal(existsSync(join(lab.custody, 'restore-sql-committed')), true, 'The mutant failed after SQL committed');
      assert.equal(existsSync(join(lab.custody, 'restore-published')), false, 'The mutant failed before certifying publication');
      assert.equal(existsSync(join(nested, name)), true, 'The mutant moved the candidate before failing');
    });
  });
  const recovered = lab.ctlOk(inst, restoreCode(lab, archive), slow(1_500_000));
  assert.equal(recovered.snapshot_id, big.snapshot_id);
  activate(lab, recovered.restore_id);
  rmSync(archive, { recursive: true });
  console.log('Custody journal verified the resumption of a large tree');
}

// P1: an interruption mid-copy leaves an entry of the adapter's intermediate shape.
export async function verifyIntermediateShape(lab) {
  const { inst } = lab;
  const candidate = join(lab.custody, 'restore-candidate');
  const partial = () => readdirSync(candidate, { recursive: true, withFileTypes: true })
    .map(entry => statSync(join(entry.parentPath, entry.name)))
    .filter(info => [0o600, 0o2700, 0o700].includes(info.mode & 0o7777));

  reset(lab);
  const lost = killAt(lab, 'mid-write');
  assert.equal(lost.status, 137, lost.stderr);
  await until(() => partial().length > 0, 'the adapter to create the entry');
  assert.equal(partial()[0].mode & 0o7777, 0o600, 'Intermediate shape: ctl:ctl 0600');
  const shapes = '  { uid: ctl.uid, gid: rt.gid, directory: 0o2700, file: 0o600 },\n  { uid: ctl.uid, gid: rt.gid, directory: 0o700, file: 0o600 },\n  { uid: ctl.uid, gid: ctl.gid, directory: 0o700, file: 0o600 },\n];';
  mutate(journalSource(lab), shapes, '];', () => {
    lab.ctlRejects(inst, restoreCode(lab, lab.archive), 'backup_recovery_uncertain', 'Only the final shape is accepted');
  });
  assert.equal(existsSync(candidate), true, 'The refused staging was not touched');
  const resumed = lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
  assert.equal(resumed.file_count, 2);
  noStaging(lab);
  activate(lab, resumed.restore_id);

  // A write that fails (ENOSPC, read error) leaves the same partial entry. The write
  // command has only just been sent at `mid-write` and the failure kills the adapter, so
  // it first waits for the entry. The phase file tells a timed out wait apart: both end
  // in the same redacted code.
  reset(lab);
  lab.ctlRejects(inst, lab.code() + `return restoreOperator(options, async point => {
    if (point !== 'mid-write') return;
    const { readdirSync, statSync } = await import('node:fs');
    const created = () => readdirSync(${JSON.stringify(candidate)}, { recursive: true, withFileTypes: true })
      .some(entry => entry.isFile() && (statSync(entry.parentPath + '/' + entry.name).mode & 0o7777) === 0o600);
    for (let attempt = 0; attempt < 300 && !created(); attempt += 1) await new Promise(resolve => setTimeout(resolve, 100));
    writeFileSync(${JSON.stringify(lab.phase)}, created() ? 'entry-created' : 'timed-out', { mode: 0o600 });
    throw new Error('injected write failure');
  });`, 'backup_recovery_uncertain', 'A write that fails mid-copy');
  assert.equal(readFileSync(lab.phase, 'utf8'), 'entry-created', 'The failure was injected after the partial entry existed');
  assert.equal(existsSync(candidate), true);
  assert.equal(partial().length > 0, true);
  const again = lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
  assert.equal(again.file_count, 2);
  noStaging(lab);
  activate(lab, again.restore_id);
  console.log('Custody journal verified the intermediate shapes of the staging');
}

// P2: only an archive that opens makes the attempt a restore.
export function verifyUnopenedArchive(lab) {
  const { inst } = lab;
  const wrongKey = lab.code(lab.archive) + 'return restoreOperator({ ...options, key: Buffer.alloc(32, 7) });';
  const rejected = () => {
    lab.ctlRejects(inst, wrongKey, 'backup_recovery_uncertain', 'An archive that does not open');
    noStaging(lab);
  };
  reset(lab);
  rejected();
  assert.equal(readFileSync(lab.marker, 'utf8'), '', 'The residual marker holds no offline reason');
  const early = 'await record(session, STAGING,';
  mutate(journalSource(lab), early, 'retain(); await record(session, STAGING,', () => {
    rejected();
    assert.equal(readFileSync(lab.marker, 'utf8'), 'restore-offline\n', 'The mutant persists the reason before the archive opens');
  });
  const restored = lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
  activate(lab, restored.restore_id);
  console.log('Custody journal verified the restore reason after an unopened archive');
}

// P3: temporaries of an interrupted record are removed.
export function verifyOrphanTemporary(lab) {
  const { inst } = lab;
  const orphan = join(lab.custody, 'restore-journal-' + randomUUID());
  const place = () => inst.file(orphan, '{"partial"', inst.control.uid, inst.control.gid, 0o600);

  reset(lab);
  place();
  const removal = '      await removeTemporaries(session, custody);\n';
  mutate(journalSource(lab), removal, '', () => {
    const restored = lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
    assert.equal(existsSync(orphan), true, 'The mutant keeps the orphan');
    activate(lab, restored.restore_id);
  });
  rmSync(orphan);
  reset(lab);
  place();
  const restored = lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
  assert.equal(existsSync(orphan), false, 'The orphan temporary was removed');
  activate(lab, restored.restore_id);
  console.log('Custody journal verified the removal of orphan temporaries');
}

// Out of the previous diff: the journal is retired after the activation, so a second
// restore on the same installation needs no manual cleanup.
export function verifyConsecutiveRestores(lab) {
  const { inst } = lab;
  const records = ['restore-journal', 'restore-sql-committed', 'restore-published'].map(name => join(lab.custody, name));
  const restoreOnce = () => {
    reset(lab);
    return lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
  };

  const first = restoreOnce();
  assert.equal(existsSync(journalFile(lab)), true);
  activate(lab, first.restore_id);
  for (const path of records) assert.equal(existsSync(path), false, `${path} was retired`);
  const audit = id => join(lab.custody, 'restore-retired-' + id);
  assert.equal(JSON.parse(readFileSync(audit(first.restore_id), 'utf8')).state, 'retired');
  // Repeating the activation is harmless.
  activate(lab, first.restore_id);

  const second = restoreOnce();
  assert.notEqual(second.restore_id, first.restore_id);
  assert.equal(second.file_count, 2);
  activate(lab, second.restore_id);
  assert.equal(existsSync(audit(second.restore_id)), true);
  assert.equal(existsSync(audit(first.restore_id)), true, 'The audit trail of the first restore remains');

  // A retirement interrupted after the journal went: its remains are cleaned by the next restore.
  const orphan = join(lab.custody, 'restore-published');
  lab.inst.file(orphan, JSON.stringify({ schema_version: 1, restore_id: second.restore_id, state: 'published' }),
    inst.control.uid, inst.control.gid, 0o600);
  const third = restoreOnce();
  // The phase record is the one of the new restore, not the orphan of the old one.
  assert.equal(JSON.parse(readFileSync(orphan, 'utf8')).restore_id, third.restore_id);
  activate(lab, third.restore_id);

  // Without the retirement the journal of the activated restore blocks the next one.
  mutate(operatorSource(lab), 'await retireCustodyJournal(control, restoreId, lock);', '', () => {
    const fourth = restoreOnce();
    activate(lab, fourth.restore_id);
    assert.equal(existsSync(journalFile(lab)), true, 'The mutant leaves the journal behind');
    reset(lab);
    lab.ctlRejects(inst, restoreCode(lab, lab.archive), 'backup_recovery_uncertain', 'A restore that meets the stale journal');
  });
  for (const path of records) rmSync(path, { force: true });
  rmSync(lab.marker, { force: true });
  console.log('Custody journal verified two consecutive restores');
}

// P1 of the previous round, with the attempt identifier now compared with the journal.
export function verifyStagingRetry(lab) {
  const { inst, ctlOk, ctlRejects } = lab;
  const intent = join(lab.custody, 'restore-staging');
  const work = join(lab.custody, 'restore-work');
  const candidate = join(lab.custody, 'restore-candidate');
  const points = ['after-work-create', 'after-candidate-create', 'before-journal', 'after-journal'];
  for (const [index, point] of points.entries()) {
    reset(lab);
    const lost = killAt(lab, point);
    assert.equal(lost.status, 137, lost.stderr);
    assert.equal(readFileSync(lab.phase, 'utf8'), point, 'Reached the requested interruption');
    // The reason is persistent once the archive has opened; before that the marker is residual.
    assert.equal(readFileSync(lab.marker, 'utf8'), point === 'after-work-create' ? '' : 'restore-offline\n');
    assert.equal(existsSync(join(lab.custody, 'restore-journal')), point === 'after-journal');
    assert.equal(existsSync(intent), true);
    assert.equal(existsSync(work), true);
    assert.equal(existsSync(candidate), point !== 'after-work-create');
    rmSync(lab.phase);

    if (index === 0) {
      // Before the correction a staging directory made the retry impossible.
      mutate(journalSource(lab), 'if (!intent) {', 'if (true) {', () => {
        ctlRejects(inst, restoreCode(lab, lab.archive), 'backup_recovery_uncertain', 'An interrupted staging without ownership');
      });
      assert.equal(existsSync(work), true);
      // A staging directory with no intent has an unknown origin and is refused.
      rmSync(intent);
      ctlRejects(inst, restoreCode(lab, lab.archive), 'backup_recovery_uncertain', 'Foreign staging');
      assert.equal(existsSync(work), true, 'The foreign directory was not touched');
      // Without the ownership check the same foreign directory is cleaned and used.
      mutate(journalSource(lab), 'if (!intent) {', 'if (false) {', () => {
        const accepted = ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
        assert.equal(accepted.file_count, 2);
      });
      activate(lab, journalRestoreId(lab));
      noStaging(lab);
      continue;
    }
    if (point === 'after-journal') {
      // The intent that survives next to a journal must be the one the journal came from.
      const record = JSON.parse(readFileSync(intent, 'utf8'));
      writeFileSync(intent, JSON.stringify({ ...record, attempt_id: randomUUID() }));
      ctlRejects(inst, restoreCode(lab, lab.archive), 'backup_recovery_uncertain', 'An intent of another attempt');
      mutate(journalSource(lab), 'requireRecovery(intent.attempt_id === journal.attempt_id);', '', () => {
        assert.equal(ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000)).file_count, 2);
      });
      activate(lab, journalRestoreId(lab));
      noStaging(lab);
      continue;
    }
    const resumed = ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
    assert.equal(resumed.file_count, 2);
    assert.equal(existsSync(lab.phase + '-sql'), true, 'The retry ran pg_restore once');
    assert.equal(resumed.restore_id, journalRestoreId(lab));
    noStaging(lab);
    assert.deepEqual(readFileSync(join(lab.app, 'private', 'neighbor.txt')), lab.attachment);
    activate(lab, resumed.restore_id);
    console.log('Custody journal verified the staging retry', point);
  }
}

// P2 of round 3: the candidate root between the group change and the mode change of
// `apply_metadata` is ctl:rt 0700. The state is built directly: the adapter has no
// injection point between fchown and fchmod.
export function verifyCandidateRootShape(lab) {
  const { inst } = lab;
  const candidate = join(lab.custody, 'restore-candidate');
  reset(lab);
  assert.equal(killAt(lab, 'after-work-create').status, 137);
  lab.fx.admin('/usr/bin/mkdir', candidate);
  lab.fx.admin('/usr/bin/chown', `${inst.control.uid}:${inst.runtime.gid}`, candidate);
  lab.fx.admin('/usr/bin/chmod', '0700', candidate);
  const shape = '  { uid: ctl.uid, gid: rt.gid, directory: 0o700, file: 0o600 },\n';
  mutate(journalSource(lab), shape, '', () => {
    lab.ctlRejects(inst, restoreCode(lab, lab.archive), 'backup_recovery_uncertain', 'A candidate root between chown and chmod');
  });
  assert.equal(existsSync(candidate), true, 'The refused staging was not touched');
  const resumed = lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
  assert.equal(resumed.file_count, 2);
  noStaging(lab);
  activate(lab, resumed.restore_id);
  console.log('Custody journal verified the candidate root between chown and chmod');
}

// P2 of round 3: a retried or malformed activation never stops services that already run.
export function verifyActivationRetry(lab) {
  const { inst, d, state } = lab;
  reset(lab);
  const restored = lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
  activate(lab, restored.restore_id);
  const running = () => {
    assert.equal(state(d, 'http').ActiveState, 'active', 'The services were not stopped');
    assert.equal(existsSync(lab.marker), false, 'No marker was written');
  };
  const call = id => lab.code() + `return activateRestoredOperator({ control, restoreId: ${JSON.stringify(id)} });`;
  lab.fx.success(lab.startAs(inst, 'http'));
  assert.equal(lab.ctlOk(inst, call(restored.restore_id)).status, 'activated-offline');
  running();
  lab.ctlRejects(inst, call('not-an-identifier'), 'backup_unavailable', 'A malformed restore identifier');
  running();

  // An identifier of another installation leaves both runtime units running.
  const unknown = randomUUID();
  lab.fx.success(lab.startAs(inst, 'worker'));
  assert.equal(state(d, 'worker').ActiveState, 'active');
  lab.ctlRejects(inst, call(unknown), 'backup_unavailable', 'A well-formed identifier of no restore');
  running();
  assert.equal(state(d, 'worker').ActiveState, 'active');
  const rejectUnknown = 'if (!known) backupFailure();';
  mutate(operatorSource(lab), rejectUnknown, '', () => {
    lab.ctlRejects(inst, call(unknown), 'backup_recovery_uncertain', 'An unknown identifier once the services are stopped');
  });
  assert.equal(state(d, 'http').ActiveState, 'inactive', 'The mutant stopped the running services');
  assert.equal(state(d, 'worker').ActiveState, 'inactive', 'The mutant also stopped the worker');
  assert.equal(existsSync(lab.marker), true, 'The mutant left the marker');
  rmSync(lab.marker, { force: true });
  lab.fx.success(lab.startAs(inst, 'http'));
  mutate(operatorSource(lab), "return (admissionState(d) === 'open' &&", 'return (false &&', () => {
    assert.equal(lab.ctlOk(inst, call(restored.restore_id)).status, 'activated-offline');
  });
  assert.equal(state(d, 'http').ActiveState, 'inactive', 'The mutant stopped the running services');
  lab.fx.success(lab.startAs(inst, 'http'));
  // The knowledge check rejects a malformed identifier too, so both guards are removed.
  mutate(operatorSource(lab), 'if (!RESTORE_ID.test(restoreId)) backupFailure();', '', () => {
    mutate(operatorSource(lab), rejectUnknown, '', () => {
      lab.ctlRejects(inst, call('not-an-identifier'), 'backup_recovery_uncertain', 'A malformed identifier once the services are stopped');
    });
  });
  assert.equal(state(d, 'http').ActiveState, 'inactive', 'The mutant stopped the running services');
  rmSync(lab.marker, { force: true });
  console.log('Custody journal verified retried, malformed and unknown activations');
}

// P2 of round 3: two activations of the same restore never interleave around the closing
// of admission. A waits for the custody lock held by H; while H holds it, the services are
// brought back (admission open, units running), and only then is the lock released. The
// order is fixed by observable state (H holds the lock, A's flock helper exists), not by time.
async function interleave(lab, restoreId) {
  const { inst } = lab;
  // The retirement left admission closed and the services down.
  inst.file(lab.marker, '', inst.control.uid, inst.control.gid, 0o600);
  const held = join(lab.custody, 'rendezvous-held');
  const release = join(lab.custody, 'rendezvous-release');
  for (const path of [held, release]) rmSync(path, { force: true });
  const holder = lab.ctlAsync(inst, `
    const { existsSync, writeFileSync } = await import('node:fs');
    await underLock(async () => {
      writeFileSync(${JSON.stringify(held)}, '1');
      while (!existsSync(${JSON.stringify(release)})) await new Promise(resolve => setTimeout(resolve, 20));
    });`);
  await until(() => existsSync(held), 'the holder to take the lock');
  const waiting = lab.ctlAsync(inst, lab.code() + `return activateRestoredOperator({ control, restoreId: ${JSON.stringify(restoreId)}, lockWaitMs: 120000 });`);
  await until(() => spawnSync('/usr/bin/pgrep', ['-x', 'flock']).status === 0, 'the second activation to wait for the lock');
  // The first activation completed meanwhile: admission is open and the services run.
  rmSync(lab.marker);
  lab.fx.success(lab.startAs(inst, 'http'));
  writeFileSync(release, '1');
  const [first, second] = await Promise.all([holder, waiting]);
  rmSync(held); rmSync(release);
  assert.equal(first.status, 0, first.stderr);
  return second;
}

export async function verifyConcurrentActivation(lab) {
  const { inst, d, state } = lab;
  reset(lab);
  const restored = lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
  activate(lab, restored.restore_id);

  const second = await interleave(lab, restored.restore_id);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(JSON.parse(second.stdout).status, 'activated-offline');
  assert.equal(state(d, 'http').ActiveState, 'active', 'The waiting activation did not stop the services');
  assert.equal(existsSync(lab.marker), false, 'It did not close admission');
  lab.fx.admin('/usr/bin/systemctl', 'stop', d.units.http);

  // Without the decision under the lock the waiting activation closes admission and stops them.
  await mutateAsync(operatorSource(lab), "return (admissionState(d) === 'open' &&", 'return (false &&', async () => {
    const stopped = await interleave(lab, restored.restore_id);
    assert.equal(stopped.status, 0, stopped.stderr);
  });
  assert.equal(state(d, 'http').ActiveState, 'inactive', 'The mutant stopped the running services');
  console.log('Custody journal verified concurrent activations');
}

// P2 of round 6: a destination that cannot take the restore is refused before the journal
// binds the retries to an archive or the offline reason becomes persistent.
export function verifyDestinationBeforeJournal(lab) {
  const { inst } = lab;
  const alternate = join(lab.custody, 'archive-alternate');
  const backed = lab.ctlOk(inst, backupCode(lab, alternate), slow(300_000));
  const refused = () => lab.ctlRejects(inst, restoreCode(lab, lab.archive), 'backup_recovery_uncertain', 'A destination that holds files');
  reset(lab);
  placeAttachment(lab);
  refused();
  assert.equal(existsSync(journalFile(lab)), false, 'No journal binds the retries');
  noStaging(lab);
  assert.equal(existsSync(lab.marker), false, 'The rejected attempt leaves no marker');
  assert.equal(existsSync(lab.phase + '-sql'), false, 'The rejected attempt did not start SQL');
  assert.deepEqual(readFileSync(join(lab.app, 'private', 'neighbor.txt')), lab.attachment);
  resetApplication(lab);
  const restored = lab.ctlOk(inst, restoreCode(lab, alternate), slow(300_000));
  assert.equal(restored.snapshot_id, backed.snapshot_id);
  activate(lab, restored.restore_id);

  reset(lab);
  placeAttachment(lab);
  mutate(journalSource(lab), 'if (destination) await checkSkeleton(session, destination, ctl, rt);', '', () => {
    refused();
    const journal = JSON.parse(readFileSync(journalFile(lab), 'utf8'));
    assert.notEqual(journal.snapshot_id, backed.snapshot_id, 'The mutant bound the attempt to the original archive');
    assert.equal(readFileSync(lab.marker, 'utf8'), 'restore-offline\n', 'The mutant persisted the reason');
    resetApplication(lab);
    lab.ctlRejects(inst, restoreCode(lab, alternate), 'backup_recovery_uncertain', 'The mutant refuses the alternate snapshot');
  });
  const resumed = lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
  activate(lab, resumed.restore_id);
  rmSync(alternate, { recursive: true });
  console.log('Custody journal verified the destination check before the journal');
}
