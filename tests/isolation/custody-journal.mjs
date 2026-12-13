import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmodSync, chownSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { once } from 'node:events';
import { root } from '../../scripts/core/runtime.mjs';
import { profilePaths, runtimeProjection } from '../../scripts/platform/systemd-profile.mjs';
import { verifyAdoptionCheckpoint } from './custody-adoption-checkpoint.mjs';
import { verifyAdoptionCli } from './custody-adoption-cli.mjs';
import { verifyAdoptionFirstStart } from './custody-adoption-first-start.mjs';
import { verifyManagedAdoption } from './custody-adoption-window.mjs';
import { verifyDeadline, verifyLingeringBackend, verifyOpenConnection, verifyPathBudget, verifyRejectedRequest } from './custody-journal-rounds.mjs';
import { verifyActivationRetry, verifyCandidateRootShape, verifyConcurrentActivation, verifyConsecutiveRestores,
  verifyDestinationBeforeJournal, verifyIntermediateShape, verifyOrphanTemporary, verifyResumeBudget, verifyStagingRetry,
  verifyUnopenedArchive } from './custody-journal-restore.mjs';

const pg = '/usr/lib/postgresql/16/bin';
const password = () => randomBytes(24).toString('hex');
const attachment = Buffer.from([0, 9, 10, 255, 17, 34]);
const checkpoints = ['after-sql-commit', 'after-rename', 'before-parent-sync'];

async function availablePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

async function postgres(fx, inst, operation) {
  const { admin, mode } = fx;
  const home = join(fx.work, 'pg16');
  const data = join(home, 'data');
  const uid = Number(admin('/usr/bin/id', '-u', 'postgres'));
  const gid = Number(admin('/usr/bin/id', '-g', 'postgres'));
  mkdirSync(home);
  mode(home, uid, gid, 0o700);
  const asPostgres = (tool, ...args) => admin('/usr/sbin/runuser', '-u', 'postgres', '--', join(pg, tool), ...args);
  asPostgres('initdb', '-D', data, '--auth-local=trust', '--auth-host=scram-sha-256', '--no-locale', '--encoding=UTF8');
  const port = await availablePort();
  asPostgres('pg_ctl', '-w', '-D', data, '-l', join(home, 'server.log'),
    '-o', `-h 127.0.0.1 -p ${port} -k ${home}`, 'start');
  const sql = (statement, db = inst.descriptor.database_name) => asPostgres('psql', '-XAtq', '-h', home, '-p', String(port),
    '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', statement);
  try {
    await operation(sql, port);
  } finally {
    asPostgres('pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop');
  }
}

function copyControl(inst, mode) {
  for (const relative of ['scripts/platform/adoption', 'scripts/platform/backup', 'scripts/platform/lifecycle/owned-child.mjs',
    'modules/Apollo/Platform/src', 'modules/Apollo/Identity/src', 'apps/core/vendor',
    // The `files` of Composer's autoloader point outside vendor (plugins/*/helpers.php) when
    // the plugins are installed, as on the hosted runner. Without them the control plane
    // cannot boot, so the tree that the projection needs is copied when it exists.
    ...(existsSync(join(root, 'apps/core/plugins')) ? ['apps/core/plugins'] : [])]) {
    const destination = join(inst.checkout, relative);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(join(root, relative), destination, { recursive: true });
  }
  // The imported production modules must be traversable from the private fixture copy.
  mode(inst.checkout, inst.control.uid, inst.control.gid, 0o755);
  const binary = join(dirname(inst.checkout), 'custody-adapter');
  assert.ok(process.env.APOLLO_CUSTODY_BINARY, 'Pass the compiled custody adapter');
  copyFileSync(process.env.APOLLO_CUSTODY_BINARY, binary);
  chownSync(binary, 0, 0);
  chmodSync(binary, 0o755);
  return binary;
}

export async function verifyCustodyJournal({ inst, fx, ctl, ctlAsync, ctlOk, ctlRejects, startAs, state, adoptionCheckpoint, managedAdoption, adoptionPath, adoptionFirstStart }) {
  const binary = copyControl(inst, fx.mode);
  const d = inst.descriptor;
  const sharedIds = [inst.control.uid, inst.runtime.gid];
  const controlFile = join(d.custody_root, 'control.json');
  const backupKey = join(d.custody_root, 'backup.key');
  const marker = profilePaths(d).marker;
  const archive = join(d.custody_root, 'archive');
  const scratch = join(d.custody_root, 'scratch');
  const app = join(inst.storage, 'app');
  const candidate = join(d.custody_root, 'restore-candidate');
  const phase = join(d.custody_root, 'fixture-phase');
  const prepared = join(d.custody_root, 'restore-journal');
  const work = join(d.custody_root, 'restore-work');
  const attachmentAt = path => join(path, 'private', 'neighbor.txt');
  const layout = { descriptor: d, descriptorFile: inst.descriptorPath, storageRoot: inst.storage };
  const repo = inst.checkout;
  const identity = runtimeProjection(d);
  const owner = 'journal_ctl';
  const role = 'journal_rt';
  const code = (dir = archive) => `
    const { bindOfflineBackupControl } = await import(${JSON.stringify(join(repo, 'scripts/platform/backup/control.mjs'))});
    const { backupOperator, restoreOperator, activateRestoredOperator } = await import(${JSON.stringify(join(repo, 'scripts/platform/backup/operator.mjs'))});
    const { writeFileSync } = await import('node:fs');
    const key = readFileSync(${JSON.stringify(backupKey)});
    const base = bindOfflineBackupControl({ layout: ${JSON.stringify(layout)}, controlFile: ${JSON.stringify(controlFile)},
      custodyBinary: ${JSON.stringify(binary)}, environment: { PATH: '/usr/bin:/bin', LC_ALL: 'C',
        APOLLO_RUNTIME_CONTEXT: ${JSON.stringify(JSON.stringify(identity))} } });
    const control = { ...base, restore: (...args) => {
      writeFileSync(${JSON.stringify(phase + '-sql')}, 'pg_restore', { mode: 0o600 });
      return base.restore(...args);
    } };
    const options = { control, key, directory: ${JSON.stringify(dir)}, workDirectory: ${JSON.stringify(work)} };
  `;
  await postgres(fx, inst, async (sql, port) => {
    const secret = password();
    const appKey = randomBytes(32).toString('base64');
    const adminDb = 'postgres';
    sql(`CREATE ROLE ${owner} LOGIN PASSWORD '${secret}'; CREATE ROLE ${role} NOLOGIN; REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;`, adminDb);
    const newDatabase = () => {
      sql(`CREATE DATABASE ${d.database_name} OWNER ${owner};`, adminDb);
      sql(`REVOKE ALL ON DATABASE ${d.database_name} FROM PUBLIC; GRANT CONNECT ON DATABASE ${d.database_name} TO ${role};`);
    };
    const resetDatabase = () => {
      sql(`DROP DATABASE ${d.database_name};`, adminDb);
      newDatabase();
    };
    newDatabase();
    const binding = readFileSync(join(root, 'modules/Apollo/Platform/database/installation-binding.sql'), 'utf8');
    const literalCopy = binding.slice(binding.indexOf('CREATE SCHEMA'))
      .replaceAll(":'database_name'", `'${d.database_name}'`)
      .replaceAll(':"database_name"', d.database_name)
      .replaceAll(":'operator_id'", `'${d.operator_id}'`)
      .replaceAll(":'installation_id'", `'${d.installation_id}'`)
      .replaceAll(':"runtime_role"', role)
      .replaceAll(":'runtime_role'", `'${role}'`);
    sql(`SET ROLE ${owner}; ${literalCopy}` + (adoptionFirstStart ? '' : `
      CREATE TABLE public.sessions (id text); INSERT INTO public.sessions VALUES ('pre-restore');
      CREATE TABLE public.password_reset_tokens (id text);
      CREATE TABLE public.users (remember_token text, app_authentication_recovery_codes text);
      CREATE TABLE public.apollo_identity_mfa_recovery_states (revision int, pending boolean);
      CREATE TABLE public.apollo_identity_mfa_recovery_challenges (encrypted_secret text);
      CREATE TABLE public.jobs (id bigint, reserved_at bigint); INSERT INTO public.jobs VALUES (1, NULL);
      CREATE TABLE public.failed_jobs (id bigint);`));
    const rtPassword = password();
    writeFileSync(controlFile, JSON.stringify({ host: '127.0.0.1', port, username: owner, password: secret, sslmode: 'disable' }));
    writeFileSync(inst.environment, `APP_KEY=base64:${appKey}\nDB_HOST=127.0.0.1\nDB_PORT=${port}\nDB_USERNAME=${role}\nDB_SSLMODE=disable\n` +
      ((managedAdoption || adoptionPath !== null || adoptionFirstStart) ? `DB_PASSWORD=${rtPassword}\n` : ''));
    writeFileSync(backupKey, randomBytes(32));
    writeFileSync(inst.neighbor, attachment);

    if (adoptionFirstStart) {
      await verifyAdoptionFirstStart({ inst, fx, ctlOk, startAs, state, binary, controlFile, sql, owner, role, port, rtPassword });
      return;
    }

    if (adoptionPath !== null) {
      await verifyAdoptionCli({ inst, fx, ctl, ctlOk, ctlRejects, binary, controlFile, sql, role, port, adoptionPath });
      return;
    }
    if (managedAdoption) {
      await verifyManagedAdoption({ inst, fx, ctl, ctlOk, ctlRejects, binary, controlFile, sql, role, port });
      return;
    }
    if (adoptionCheckpoint) {
      verifyAdoptionCheckpoint({ inst, fx, ctlOk, ctlRejects, binary, controlFile, sql, role });
      return;
    }

    // A real RuntimeUID and cgroup are present before backup closes admission.
    fx.success(startAs(inst, 'http'));
    assert.equal(state(d, 'http').ActiveState, 'active');
    let backed;
    try {
      backed = ctlOk(inst, code() + `return backupOperator({ ...options, workDirectory: ${JSON.stringify(scratch)} });`);
    } catch (error) {
      // The control plane redacts its errors. Repeat its operations as ctl with PHP errors on.
      console.error('Diagnosis of the control plane', JSON.stringify(diagnoseControl({ inst, ctl, repo, controlFile, identity }), null, 1));
      throw error;
    }
    assert.equal(backed.file_count, 2);
    assert.equal(state(d, 'http').ActiveState, 'inactive');
    assert.equal(existsSync(marker), false);
    const lab = { inst, fx, ctl, ctlAsync, ctlOk, ctlRejects, startAs, state, d, sql, secret, port, role, code, scratch, app, marker,
      phase, archive, attachment, sharedIds, resetDatabase, custody: d.custody_root };
    await verifyOpenConnection(lab);
    await verifyLingeringBackend(lab);
    verifyDeadline(lab);
    verifyResumeBudget(lab);
    verifyPathBudget(lab);
    await verifyIntermediateShape(lab);
    verifyUnopenedArchive(lab);
    verifyOrphanTemporary(lab);
    verifyConsecutiveRestores(lab);
    verifyCandidateRootShape(lab);
    verifyActivationRetry(lab);
    await verifyConcurrentActivation(lab);
    verifyDestinationBeforeJournal(lab);
    for (const point of checkpoints) {
      resetDatabase();
      rmSync(app, { recursive: true });
      for (const path of [app, join(app, 'private'), join(app, 'public')]) inst.directory(path, ...sharedIds, 0o2770);
      for (const path of [phase, phase + '-sql']) {
        rmSync(path, { force: true });
      }
      const lost = ctl(inst, code() + `
        return restoreOperator(options, point => {
          if (point === ${JSON.stringify(point)}) {
            writeFileSync(${JSON.stringify(phase)}, point, { mode: 0o600 });
            process.kill(process.pid, 'SIGKILL');
          }
        });
      `);
      assert.equal(lost.status, 137, lost.stderr);
      assert.equal(readFileSync(phase, 'utf8'), point, 'Reached the requested interruption');
      assert.equal(readFileSync(marker, 'utf8'), 'restore-offline\n');
      assert.equal(existsSync(join(work, 'extracted', 'database.dump')), true);
      const journal = JSON.parse(readFileSync(prepared, 'utf8'));
      const receipt = sql("SELECT restore_id || ':' || restored_at::text FROM apollo_platform.restore_activations");
      assert.ok(receipt.startsWith(journal.restore_id + ':'));
      assert.equal(sql('SELECT verified_at IS NULL FROM apollo_platform.restore_activations'), 't');
      const oldPath = point === 'after-sql-commit' ? candidate : app;
      const before = statSync(oldPath, { bigint: true });
      assert.equal(String(before.ino), journal.publication.candidate_inode);
      assert.deepEqual(readFileSync(attachmentAt(oldPath)), attachment);
      rmSync(phase + '-sql');

      if (point === 'after-sql-commit') {
        rejectChangedCandidate({ inst, ctl, ctlRejects, code: code(), phase, oldPath, app });
      }
      const resumed = ctlOk(inst, code() + 'return restoreOperator(options);');
      assert.deepEqual(resumed, { snapshot_id: backed.snapshot_id, restore_id: journal.restore_id,
        file_count: 2, status: 'restored-offline' });
      assert.equal(existsSync(phase + '-sql'), false, 'Resume must skip pg_restore');
      assert.equal(existsSync(work), false, 'Resume must remove its private extraction');
      assert.equal(sql("SELECT restore_id || ':' || restored_at::text FROM apollo_platform.restore_activations"), receipt);
      const after = statSync(app, { bigint: true });
      assert.deepEqual([after.dev, after.ino], [before.dev, before.ino]);
      assert.deepEqual(readFileSync(attachmentAt(app)), attachment);

      const offline = statSync(marker, { bigint: true });
      ctlRejects(inst, code(archive + '-offline') + `
        control.pendingActivation = async () => { const pending = await base.pendingActivation();
          writeFileSync(${JSON.stringify(phase)}, String(pending), { mode: 0o600 }); return pending; };
        return backupOperator({ ...options, workDirectory: ${JSON.stringify(scratch)} });`,
      'backup_unavailable', 'Backup after a restore pending activation');
      assert.equal(readFileSync(phase, 'utf8'), 'true', 'Reached the real SQL pending-receipt verdict');
      assert.equal(statSync(marker, { bigint: true }).ino, offline.ino);
      assert.equal(readFileSync(marker, 'utf8'), 'restore-offline\n');
      assert.equal(existsSync(archive + '-offline'), false);
      assert.equal(sql('SELECT verified_at IS NOT NULL AND activated_at IS NULL FROM apollo_platform.restore_activations'), 't');
      if (point === 'after-sql-commit') {
        verifyAdmissionMutation({ inst, ctlOk, ctlRejects, code: code(archive + '-mutation'), marker, scratch, phase });
      }

      assert.equal(ctlOk(inst, code() + `return activateRestoredOperator({ control, restoreId: ${JSON.stringify(journal.restore_id)} });`).status, 'activated-offline');
      assert.equal(existsSync(marker), false);
      assert.equal(sql('SELECT activated_at IS NOT NULL FROM apollo_platform.restore_activations'), 't');
      assert.equal(sql('SELECT count(*) FROM public.sessions'), '0');
      assert.equal(sql('SELECT count(*) FROM apollo_platform.restored_job_quarantine'), '1');
      console.log('Custody journal verified', point);
    }
    verifyStagingRetry(lab);
    verifyRejectedRequest(lab);
  });
  if (!adoptionCheckpoint) console.log('Apollo custody journal, SQL and offline admission verified');
}

function verifyAdmissionMutation({ inst, ctlOk, ctlRejects, code, marker, scratch, phase }) {
  const sqlControl = join(inst.checkout, 'modules/Apollo/Platform/src/Runtime/backup-control.php');
  const admission = join(inst.checkout, 'scripts/platform/systemd-client.mjs');
  const originals = [sqlControl, admission].map(path => readFileSync(path, 'utf8'));
  const runBackup = code + `
    control.pendingActivation = async () => false;
    control.dump = output => {
      writeFileSync(${JSON.stringify(phase)}, 'reached dump', { mode: 0o600 });
      return base.dump(output);
    };
    return backupOperator({ ...options, workDirectory: ${JSON.stringify(scratch)} });
  `;
  const mutated = [
    originals[0].replace('if (RestoreActivation::pending($connection)) {', 'if (false) {'),
    originals[1].replace("if (before === 'offline') throw profileFailure('admission_closed');", ''),
  ];
  assert.notEqual(mutated[0], originals[0]);
  assert.notEqual(mutated[1], originals[1]);
  const reason = readFileSync(marker);
  try {
    // Isolate the persistent reason by simulating a negative SQL verdict.
    writeFileSync(sqlControl, mutated[0]);
    ctlRejects(inst, runBackup, 'backup_unavailable', 'Backup honors the offline reason with a clear verdict');
    assert.equal(readFileSync(phase, 'utf8'), 'true', 'The marker blocked the dump');
    assert.deepEqual(readFileSync(marker), reason);
    writeFileSync(admission, mutated[1]);
    assert.equal(ctlOk(inst, runBackup).file_count, 2);
    assert.equal(readFileSync(phase, 'utf8'), 'reached dump');
    assert.equal(existsSync(marker), false, 'Removing the reason check makes the preservation assertion fail');
    console.log('Custody journal mutation verified offline admission');
  } finally {
    writeFileSync(sqlControl, originals[0]);
    writeFileSync(admission, originals[1]);
    if (!existsSync(marker)) inst.file(marker, reason, inst.control.uid, inst.control.gid, 0o600);
  }
}

function rejectChangedCandidate({ inst, ctl, ctlRejects, code, phase, oldPath, app }) {
  const file = join(oldPath, 'private', 'neighbor.txt');
  const published = join(app, 'private', 'neighbor.txt');
  const source = join(inst.checkout, 'scripts/platform/backup/custody-journal.mjs');
  const original = readFileSync(source, 'utf8');
  const mutated = original.replace("requireRecovery(hash.digest('hex') === expected.sha256);", "hash.digest('hex');");
  assert.notEqual(mutated, original);
  const changed = Buffer.from(attachment);
  changed[0] ^= 1;
  writeFileSync(file, changed);
  try {
    ctlRejects(inst, code + 'return restoreOperator(options);',
      'backup_recovery_uncertain', 'Candidate with a modified attachment');
    assert.equal(existsSync(file), true, 'Tampered candidate must stay in custody');
    assert.equal(existsSync(published), false);
    writeFileSync(source, mutated);
    const result = ctl(inst, code + `return restoreOperator(options, point => {
      if (point === 'after-rename') {
        writeFileSync(${JSON.stringify(phase)}, 'mutation reached rename', { mode: 0o600 });
        process.kill(process.pid, 'SIGKILL');
      }
    });`);
    assert.equal(result.status, 137, result.stderr);
    assert.equal(readFileSync(phase, 'utf8'), 'mutation reached rename');
    assert.deepEqual(readFileSync(published), changed);
    console.log('Custody journal mutation verified attachment digest');
  } finally {
    writeFileSync(source, original);
    writeFileSync(existsSync(file) ? file : published, attachment);
  }
}

// Test-only: what a failed control operation hides, with the environment the control gets.
function diagnoseControl({ inst, ctl, repo, controlFile, identity }) {
  // The control plane hides every Throwable behind a fixed message. A copy that prints
  // it, kept beside the original so that its paths resolve, shows the real cause.
  const runtimeDirectory = join(repo, 'modules/Apollo/Platform/src/Runtime');
  const original = readFileSync(join(runtimeDirectory, 'backup-control.php'), 'utf8');
  writeFileSync(join(runtimeDirectory, 'backup-control-diagnosis.php'),
    original.replace('} catch (Throwable) {\n    if ($operation', '} catch (Throwable $diagnosed) {\n    fwrite(STDERR, get_class($diagnosed).": ".$diagnosed->getMessage()." at ".$diagnosed->getFile().":".$diagnosed->getLine()."\\n");\n    if ($operation'), { mode: 0o644 });
  const result = ctl(inst, `
    const { spawnSync } = await import('node:child_process');
    const env = { PATH: '/usr/bin:/bin', LC_ALL: 'C', APOLLO_RUNTIME_CONTEXT: ${JSON.stringify(JSON.stringify(identity))} };
    const php = ${JSON.stringify(join(runtimeDirectory, 'backup-control-diagnosis.php'))};
    const run = (file, args) => {
      const r = spawnSync(file, args, { env, encoding: 'utf8', cwd: ${JSON.stringify(repo)}, maxBuffer: 1 << 28 });
      return { command: [file, ...args].join(' ').slice(0, 160), status: r.status, signal: r.signal, error: r.error?.code,
        stdout: String(r.stdout).slice(0, 3000), stderr: String(r.stderr).slice(0, 1500) };
    };
    const verbose = ['-d', 'display_errors=1', '-d', 'log_errors=0', '-d', 'error_reporting=-1'];
    // The exclusion alone: close admission, stop and certify, with the raw error code.
    let exclusion;
    try { exclusion = await client.runUnderExclusion(d, async () => 'ran'); } catch (error) { exclusion = 'error ' + error.code + ' ' + error.message; }
    return [{ exclusion },
      run('/usr/bin/systemctl', ['show', '--no-pager', '--property=ActiveState,SubState,MainPID,Result,ControlGroup', ...Object.values(d.units).filter(unit => /(http|worker|slice)/.test(unit))]),
      run('/usr/bin/ps', ['-eo', 'pid,uid,gid,stat,args']),
      run('/usr/bin/id', []), run('/usr/bin/php', ['-v']), run('/usr/bin/php', ['-r', 'echo implode(",", array_filter(get_loaded_extensions(), fn ($e) => str_starts_with($e, "pdo")));']),
      run('/usr/bin/php', [...verbose, php, 'inspect-source', ${JSON.stringify(controlFile)}]),
      run('/usr/bin/php', [...verbose, php, 'pending-activation', ${JSON.stringify(controlFile)}]),
      { ...run('/usr/bin/php', [...verbose, php, 'dump', ${JSON.stringify(controlFile)}]), stdout: undefined },
      run('/usr/bin/pg_dump', ['--version']), run('/usr/bin/which', ['pg_dump'])];`);
  return { status: result.status, stderr: result.stderr, report: result.stdout.length ? JSON.parse(result.stdout) : undefined };
}
