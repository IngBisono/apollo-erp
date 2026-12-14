import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

// Review round of the custody journal (PR 167). Every check runs on the real
// adapter, systemd, PostgreSQL and the ctl/rt accounts of the lab fixture, and
// every guard is shown necessary by a temporary mutation of the fixture's copy of
// the control code, restored afterwards.

export const LONG = 'storage/app/private/'.length;
export const slow = timeout => ({ timeout });
// The longest backup path whose extraction fits: custody_root/restore-work/extracted/<path>.
export const edgeLength = lab => 1024 - lab.d.custody_root.length - 'restore-work/extracted/'.length - 1;

export function mutate(path, from, to, body) {
  const original = readFileSync(path, 'utf8');
  assert.ok(original.includes(from), `Mutation anchor missing: ${from}`);
  writeFileSync(path, original.replace(from, to));
  try { return body(); } finally { writeFileSync(path, original); }
}

const source = (lab, name) => join(lab.inst.checkout, 'scripts/platform', name);

export async function mutateAsync(path, from, to, body) {
  const original = readFileSync(path, 'utf8');
  assert.ok(original.includes(from), `Mutation anchor missing: ${from}`);
  writeFileSync(path, original.replace(from, to));
  try { return await body(); } finally { writeFileSync(path, original); }
}

const untilReady = (predicate, description, maxAttempts) => until(predicate, description, maxAttempts);

export async function until(predicate, description, maxAttempts = 300) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail(`Timed out waiting for ${description}`);
}

export function backupCode(lab, directory, extra = '') {
  return lab.code(directory) + `return backupOperator({ ...options, workDirectory: ${JSON.stringify(lab.scratch)}${extra} });`;
}

export function resetApplication(lab) {
  rmSync(lab.app, { recursive: true });
  for (const path of [lab.app, join(lab.app, 'private'), join(lab.app, 'public')]) lab.inst.directory(path, ...lab.sharedIds, 0o2770);
}

export function placeAttachment(lab) {
  lab.inst.file(join(lab.app, 'private', 'neighbor.txt'), lab.attachment, ...lab.sharedIds, 0o660);
}

export function restoreCode(lab, directory) {
  return lab.code(directory) + 'return restoreOperator(options);';
}

export function activate(lab, restoreId) {
  const result = lab.ctlOk(lab.inst, lab.code() + `return activateRestoredOperator({ control, restoreId: ${JSON.stringify(restoreId)} });`);
  assert.equal(result.status, 'activated-offline');
  assert.equal(existsSync(lab.marker), false);
}

export function clearRestoreState(lab) {
  for (const path of [lab.phase, lab.phase + '-sql']) rmSync(path, { force: true });
}

export function noStaging(lab) {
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

// A backend that a finished process left behind disappears from pg_stat_activity a moment
// after its socket closed. The control plane waits for that, and only for that. The
// rendezvous is the control itself: it announces that it is polling by the statement
// that drops the cached activity snapshot, so no timer decides when the session ends.
export async function verifyLingeringBackend(lab) {
  const { inst, d, sql, port } = lab;
  const php = join(inst.checkout, 'modules/Apollo/Platform/src/Runtime/backup-control.php');
  const lingering = () => spawn('/usr/sbin/runuser', ['-u', 'postgres', '--', '/usr/lib/postgresql/16/bin/psql', '-XAtq',
    '-h', join(lab.fx.work, 'pg16'), '-p', String(port), '-d', d.database_name, '-c', 'SELECT pg_sleep(600)'], { stdio: 'ignore' });
  const sessions = condition => Number(sql(`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()
    AND pid <> pg_backend_pid() AND ${condition}`));
  const end = () => sql(`SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = current_database()
    AND pid <> pg_backend_pid() AND query LIKE 'SELECT pg_sleep%'`);
  const archive = join(lab.custody, 'archive-lingering');
  const sleeping = "query LIKE 'SELECT pg_sleep%'";
  // The control plane waits inside its transaction, between statements, while it polls.
  const polling = "state = 'idle in transaction'";
  const activity = () => sql(`SELECT pid, usename, state, wait_event, left(query, 90) FROM pg_stat_activity WHERE datname = current_database()`);
  const until = async (predicate, description, maxAttempts) => {
    try { await untilReady(predicate, description, maxAttempts); } catch (error) { console.error(activity()); throw error; }
  };
  // The lab first has to stop the units and start the control process.
  // Allow for that startup without changing the SQL polling deadline.
  const controlStartupAttempts = 900;

  let child = lingering();
  await until(() => sessions(sleeping) === 1, 'the lingering session');
  let ended; const began = Date.now();
  const waiting = lab.ctlAsync(inst, backupCode(lab, archive)).then(result => { ended = result; return result; });
  await until(() => ended !== undefined || sessions(polling) >= 1, 'the control plane to poll for the session', controlStartupAttempts);
  assert.equal(ended, undefined, `The control plane ended before it polled (${Date.now() - began} ms): ${JSON.stringify(ended)}`);
  end();
  const done = await waiting;
  assert.equal(done.status, 0, done.stderr);
  assert.equal(JSON.parse(done.stdout).file_count, 2);
  child.kill();
  rmSync(archive, { recursive: true, force: true });

  // The activity view is cached for the whole transaction: without dropping the snapshot the
  // session that ended is still seen and the operation is rejected.
  child = lingering();
  await until(() => sessions(sleeping) === 1, 'the lingering session');
  await mutateAsync(php, 'SELECT pg_stat_clear_snapshot()', 'SELECT 1 /* pg_stat_clear_snapshot */', async () => {
    let early;
    const stale = lab.ctlAsync(inst, backupCode(lab, archive)).then(result => { early = result; return result; });
    await until(() => early !== undefined || sessions(polling) >= 1, 'the control plane to poll for the session', controlStartupAttempts);
    assert.equal(early, undefined, `The control plane ended before it polled: ${JSON.stringify(early)}`);
    end();
    const rejected = await stale;
    assert.equal(rejected.status, 7, rejected.stdout);
    assert.equal(rejected.stderr.trim(), 'backup_unavailable');
  });
  child.kill();
  rmSync(archive, { recursive: true, force: true });
  child = lingering();
  await until(() => sessions(sleeping) === 1, 'the lingering session');
  // Without the wait a session that is still open is rejected at once, as before.
  mutate(php, '$attempt < 40 &&', '$attempt < 0 &&', () => {
    lab.ctlRejects(inst, backupCode(lab, archive), 'backup_unavailable', 'A session left open and no wait');
  });
  // A session that stays open is still rejected after the wait.
  lab.ctlRejects(inst, backupCode(lab, archive), 'backup_unavailable', 'A session that never ends');
  end();
  child.kill();
  // A rejection after the stop keeps admission closed; the residual marker is cleared by hand.
  assert.equal(existsSync(lab.marker), true, 'Admission stays closed after the rejection');
  rmSync(lab.marker, { force: true });
  rmSync(archive, { recursive: true, force: true });
  console.log('Custody journal verified the wait for a backend that is closing');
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
