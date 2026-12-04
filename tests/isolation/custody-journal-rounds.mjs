import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Review round of the custody journal (PR 167). Every check runs on the real
// adapter, systemd, PostgreSQL and the ctl/rt accounts of the lab fixture, and
// every guard is shown necessary by a temporary mutation of the fixture's copy of
// the control code, restored afterwards.

const LONG = 'storage/app/private/'.length;
const slow = timeout => ({ timeout });
// The longest backup path whose extraction fits: custody_root/restore-work/extracted/<path>.
const edgeLength = lab => 1024 - lab.d.custody_root.length - 'restore-work/extracted/'.length - 1;

function mutate(path, from, to, body) {
  const original = readFileSync(path, 'utf8');
  assert.ok(original.includes(from), `Mutation anchor missing: ${from}`);
  writeFileSync(path, original.replace(from, to));
  try { return body(); } finally { writeFileSync(path, original); }
}

const source = (lab, name) => join(lab.inst.checkout, 'scripts/platform', name);

async function until(predicate, description) {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail(`Timed out waiting for ${description}`);
}

function backupCode(lab, directory, extra = '') {
  return lab.code(directory) + `return backupOperator({ ...options, workDirectory: ${JSON.stringify(lab.scratch)}${extra} });`;
}

function resetApplication(lab) {
  rmSync(lab.app, { recursive: true });
  for (const path of [lab.app, join(lab.app, 'private'), join(lab.app, 'public')]) lab.inst.directory(path, ...lab.sharedIds, 0o2770);
}

function placeAttachment(lab) {
  lab.inst.file(join(lab.app, 'private', 'neighbor.txt'), lab.attachment, ...lab.sharedIds, 0o660);
}

function restoreCode(lab, directory) {
  return lab.code(directory) + 'return restoreOperator(options);';
}

function activate(lab, restoreId) {
  const result = lab.ctlOk(lab.inst, lab.code() + `return activateRestoredOperator({ control, restoreId: ${JSON.stringify(restoreId)} });`);
  assert.equal(result.status, 'activated-offline');
  assert.equal(existsSync(lab.marker), false);
}

function clearRestoreState(lab) {
  for (const name of ['restore-journal', 'restore-sql-committed', 'restore-published']) rmSync(join(lab.custody, name), { force: true });
  for (const path of [lab.phase, lab.phase + '-sql']) rmSync(path, { force: true });
}

function noStaging(lab) {
  for (const name of ['restore-work', 'restore-candidate', 'restore-staging']) {
    assert.equal(existsSync(join(lab.custody, name)), false, `${name} must be gone`);
  }
}

// P1: the pending-activation probe needs the writers gone.
export async function verifyOpenConnection(lab) {
  const { inst, d, sql, role, secret, port, state } = lab;
  const hold = join(inst.storage, 'hold-db.json');
  const sessions = () => sql(`SELECT count(*) FROM pg_stat_activity WHERE usename = '${role}'`);
  const holdConnection = async () => {
    sql(`ALTER ROLE ${role} LOGIN PASSWORD '${secret}'`, 'postgres');
    inst.file(hold, JSON.stringify({ dsn: `pgsql:host=127.0.0.1;port=${port};dbname=${d.database_name}`, user: role, password: secret }),
      inst.control.uid, inst.runtime.gid, 0o660);
    lab.fx.success(lab.startAs(inst, 'http'));
    await until(() => sessions() === '1', 'the worker session');
    // PostgreSQL keeps the session of a role that becomes NOLOGIN.
    sql(`ALTER ROLE ${role} NOLOGIN PASSWORD NULL`, 'postgres');
    assert.equal(sessions(), '1');
  };
  const release = () => {
    rmSync(hold, { force: true });
    lab.fx.admin('/usr/bin/systemctl', 'stop', d.units.http);
  };

  await holdConnection();
  try {
    const held = lab.ctlOk(inst, backupCode(lab, join(lab.custody, 'archive-held')));
    assert.equal(held.file_count, 2);
    assert.equal(state(d, 'http').ActiveState, 'inactive', 'The stop released the worker');
    assert.equal(sessions(), '0', 'The stop released its database session');
    assert.equal(existsSync(lab.marker), false);
  } finally { release(); }
  rmSync(join(lab.custody, 'archive-held'), { recursive: true, force: true });

  const early = '      closeAdmission(d, lock);\n      await certifyStop(d, options);\n      const pending = await verdictAfterStop();';
  const late = '      const pending = await verdictAfterStop();\n      closeAdmission(d, lock);\n      await certifyStop(d, options);';
  await holdConnection();
  try {
    mutate(source(lab, 'systemd-client.mjs'), early, late, () => {
      lab.ctlRejects(inst, backupCode(lab, join(lab.custody, 'archive-held-mutation')), 'backup_unavailable',
        'The verdict read before the stop meets the open session');
    });
    assert.equal(state(d, 'http').ActiveState, 'active', 'The mutant failed before it reached the stop');
    assert.equal(existsSync(lab.marker), false);
  } finally { release(); }
  console.log('Custody journal verified backup with an open worker session');
}

// P2: a seal that outlasts the adapter deadline is not a failure.
export function verifyDeadline(lab) {
  const { inst } = lab;
  const delayed = `let calls = 0;
    const delayed = { ...control, inspect: async kind => { const value = await control.inspect(kind);
      if (++calls === 2) await new Promise(resolve => setTimeout(resolve, 6000)); return value; } };`;
  const run = directory => lab.code(directory) + delayed +
    `return backupOperator({ ...options, control: delayed, custodyDeadlineMs: 3000, workDirectory: ${JSON.stringify(lab.scratch)} });`;
  const sealed = lab.ctlOk(inst, run(join(lab.custody, 'archive-slow')), slow(120_000));
  assert.equal(sealed.file_count, 2);
  assert.equal(existsSync(join(lab.custody, 'archive-slow', 'manifest.bin')), true);
  assert.equal(existsSync(lab.marker), false);
  rmSync(join(lab.custody, 'archive-slow'), { recursive: true });

  const timed = 'try { return await command(...args); } finally { disarm(); }';
  mutate(join(inst.checkout, 'scripts/platform/backup/custody-session.mjs'), timed, 'try { return await command(...args); } finally { }', () => {
    lab.ctlRejects(inst, run(join(lab.custody, 'archive-slow-mutation')), 'backup_recovery_uncertain',
      'A session-wide deadline reports the sealed backup as a failure');
  });
  assert.equal(existsSync(join(lab.custody, 'archive-slow-mutation', 'manifest.bin')), true,
    'The mutant leaves a sealed archive that it reported as failed');
  rmSync(join(lab.custody, 'archive-slow-mutation'), { recursive: true });
  rmSync(lab.marker, { force: true });
  console.log('Custody journal verified the per-command adapter deadline');
}

// P2: the directory handles bound the tree, not the walk.
export function verifyDirectoryBudget(lab) {
  const { inst, app, sql } = lab;
  const base = join(app, 'private');
  const count = 4100;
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
  assert.equal(('storage/app/private/' + ['a', 'b', 'c', 'd'].map(letter => letter.repeat(200) + '/').join('') + name).length, edgeLength(lab));

  const archive = join(lab.custody, 'archive-big');
  const big = lab.ctlOk(inst, backupCode(lab, archive), slow(900_000));
  assert.equal(big.file_count, count + 3);
  const restore = () => {
    lab.resetDatabase();
    resetApplication(lab);
    clearRestoreState(lab);
  };
  restore();
  const restored = lab.ctlOk(inst, restoreCode(lab, archive), slow(1_500_000));
  assert.equal(restored.file_count, count + 3);
  const files = readdirSync(app, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).length;
  assert.equal(files, count + 2);
  assert.equal(existsSync(join(nested, name)), true);
  assert.equal(sql('SELECT verified_at IS NOT NULL FROM apollo_platform.restore_activations'), 't');
  activate(lab, restored.restore_id);

  // Without the reuse of handles the extraction and the four passes of the
  // restore exhaust the 20000 handles after SQL has committed and published.
  const reuse = 'if (cached) {';
  restore();
  mutate(join(inst.checkout, 'scripts/platform/backup/custody-session.mjs'), reuse, 'if (false) {', () => {
    const result = lab.ctl(inst, restoreCode(lab, archive), slow(1_500_000));
    assert.equal(result.status, 7, result.stderr);
    assert.equal(result.stderr.trim(), 'backup_recovery_uncertain', 'A restore that registers every directory again');
  });
  const resumed = lab.ctlOk(inst, restoreCode(lab, archive), slow(1_500_000));
  assert.equal(resumed.file_count, count + 3);
  activate(lab, resumed.restore_id);
  rmSync(archive, { recursive: true });
  console.log('Custody journal verified directory handles of a large tree');
}

// P2: a backup the restore could not recreate is refused when it is created.
export function verifyPathBudget(lab) {
  const { inst, app } = lab;
  resetApplication(lab);
  placeAttachment(lab);
  let nested = join(app, 'private');
  for (const letter of ['a', 'b', 'c', 'd']) {
    nested = join(nested, letter.repeat(200));
    inst.directory(nested, ...lab.sharedIds, 0o2770);
  }
  // One character beyond the longest path whose extraction fits.
  const name = 'y'.repeat(edgeLength(lab) + 1 - LONG - 4 * 201);
  inst.file(join(nested, name), 'long', ...lab.sharedIds, 0o660);
  const archive = join(lab.custody, 'archive-long');
  lab.ctlRejects(inst, backupCode(lab, archive), 'backup_unavailable', 'A path that the restore extraction cannot hold');
  assert.equal(existsSync(archive), false);

  const guard = 'if (!restoreFits(control.layout.descriptor, path)) backupFailure();';
  mutate(join(inst.checkout, 'scripts/platform/backup/custody-journal.mjs'), guard, '', () => {
    assert.equal(lab.ctlOk(inst, backupCode(lab, archive)).file_count, 3);
  });
  // The archive that the guard prevents cannot be restored: the extraction path is refused.
  lab.resetDatabase();
  resetApplication(lab);
  clearRestoreState(lab);
  lab.ctlRejects(inst, restoreCode(lab, archive), 'backup_recovery_uncertain', 'Restore of an archive beyond the path budget');
  assert.equal(existsSync(lab.phase + '-sql'), false, 'No SQL ran');
  rmSync(archive, { recursive: true });

  // The failed attempt left nothing behind that the next restore must recognize or refuse.
  const resumed = lab.ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
  assert.equal(resumed.file_count, 2);
  noStaging(lab);
  assert.deepEqual(readFileSync(join(app, 'private', 'neighbor.txt')), lab.attachment);
  activate(lab, resumed.restore_id);
  console.log('Custody journal verified the restore path budget');
}

// P1: an interrupted staging is owned by the attempt that began it.
export function verifyStagingRetry(lab) {
  const { inst, ctl, ctlOk, ctlRejects } = lab;
  const intent = join(lab.custody, 'restore-staging');
  const work = join(lab.custody, 'restore-work');
  const candidate = join(lab.custody, 'restore-candidate');
  const kill = point => ctl(inst, lab.code() + `
    return restoreOperator(options, point => {
      if (point === ${JSON.stringify(point)}) {
        writeFileSync(${JSON.stringify(lab.phase)}, point, { mode: 0o600 });
        process.kill(process.pid, 'SIGKILL');
      }
    });`);
  const journalRestoreId = () => JSON.parse(readFileSync(join(lab.custody, 'restore-journal'), 'utf8')).restore_id;
  const points = ['after-work-create', 'after-candidate-create', 'before-journal'];
  for (const [index, point] of points.entries()) {
    lab.resetDatabase();
    resetApplication(lab);
    clearRestoreState(lab);
    const lost = kill(point);
    assert.equal(lost.status, 137, lost.stderr);
    assert.equal(readFileSync(lab.phase, 'utf8'), point, 'Reached the requested interruption');
    assert.equal(readFileSync(lab.marker, 'utf8'), 'restore-offline\n');
    assert.equal(existsSync(join(lab.custody, 'restore-journal')), false, 'No journal was published');
    assert.equal(existsSync(intent), true);
    assert.equal(existsSync(work), true);
    assert.equal(existsSync(candidate), point !== 'after-work-create');
    rmSync(lab.phase);

    if (index === 0) {
      // Before the correction a staging directory made the retry impossible.
      mutate(join(inst.checkout, 'scripts/platform/backup/custody-journal.mjs'), 'if (!intent) {', 'if (true) {', () => {
        ctlRejects(inst, restoreCode(lab, lab.archive), 'backup_recovery_uncertain', 'An interrupted staging without ownership');
      });
      assert.equal(existsSync(work), true);
      // A staging directory with no intent has an unknown origin and is refused.
      const record = readFileSync(intent);
      rmSync(intent);
      ctlRejects(inst, restoreCode(lab, lab.archive), 'backup_recovery_uncertain', 'Foreign staging');
      assert.equal(existsSync(work), true, 'The foreign directory was not touched');
      assert.equal(readFileSync(lab.marker, 'utf8'), 'restore-offline\n');
      // Without the ownership check the same foreign directory is cleaned and used.
      mutate(join(inst.checkout, 'scripts/platform/backup/custody-journal.mjs'), 'if (!intent) {', 'if (false) {', () => {
        const accepted = ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
        assert.equal(accepted.file_count, 2);
      });
      activate(lab, journalRestoreId());
      noStaging(lab);
      assert.ok(record.length > 0);
      continue;
    }
    const resumed = ctlOk(inst, restoreCode(lab, lab.archive), slow(300_000));
    assert.equal(resumed.file_count, 2);
    assert.equal(existsSync(lab.phase + '-sql'), true, 'The retry ran pg_restore once');
    assert.equal(resumed.restore_id, journalRestoreId());
    noStaging(lab);
    assert.deepEqual(readFileSync(join(lab.app, 'private', 'neighbor.txt')), lab.attachment);
    activate(lab, resumed.restore_id);
    console.log('Custody journal verified the staging retry', point);
  }
}

// P2: a request that is wrong on its face changes nothing.
export function verifyRejectedRequest(lab) {
  const { inst, d, ctlRejects, state } = lab;
  const unchanged = () => {
    assert.equal(state(d, 'http').ActiveState, 'active', 'The units were not stopped');
    assert.equal(existsSync(lab.marker), false, 'No marker was written');
  };
  lab.fx.success(lab.startAs(inst, 'http'));
  const wrong = lab.code(lab.archive) + `return restoreOperator({ ...options, workDirectory: ${JSON.stringify(lab.scratch)} });`;
  ctlRejects(inst, wrong, 'backup_unavailable', 'Restore with a work directory that is not the staging');
  unchanged();
  ctlRejects(inst, restoreCode(lab, join(lab.custody, 'absent-archive')), 'backup_unavailable', 'Restore without an archive');
  unchanged();

  mutate(join(inst.checkout, 'scripts/platform/backup/operator.mjs'), 'assertRestoreRequest({ control, directory, workDirectory });', '', () => {
    ctlRejects(inst, wrong, 'backup_recovery_uncertain', 'The same request once the units are stopped');
  });
  assert.equal(state(d, 'http').ActiveState, 'inactive', 'The mutant stopped the units');
  assert.equal(existsSync(lab.marker), true, 'The mutant wrote the marker');
  rmSync(lab.marker);
  console.log('Custody journal verified the rejected restore request');
}
