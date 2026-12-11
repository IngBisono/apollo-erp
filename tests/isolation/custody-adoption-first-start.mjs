import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  chmodSync, chownSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync,
  readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pin, root } from '../../scripts/core/runtime.mjs';
import { CUSTODY_BINARY } from '../../scripts/platform/adoption/adopt.mjs';
import { EXECUTABLE_CACHES } from '../../scripts/platform/installation-principals.mjs';
import { profilePaths, runtimeProjection } from '../../scripts/platform/systemd-profile.mjs';
import { smtpSink } from '../identity/smtp-sink.mjs';
import { fixCheckoutPermissions, replaceSymlinksWithRegularCopies } from './custody-adoption-cli.mjs';

const CACHE_NAMES = Object.freeze(Object.values(EXECUTABLE_CACHES).sort());
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

async function waitFor(description, predicate, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await delay(100)) {
    const value = await predicate();
    if (value) return value;
  }
  assert.fail(`Timed out waiting for ${description}`);
}

export async function verifyAdoptionFirstStart({ inst, fx, ctlOk, startAs, state, binary, controlFile, sql, owner, role, port, rtPassword }) {
  const d = inst.descriptor;
  const { hostDirectory, marker } = profilePaths(d);
  const evidenceFile = join(hostDirectory, 'adoption-window.json');
  const custodyDir = dirname(CUSTODY_BINARY);
  const custodyDirExisted = existsSync(custodyDir);
  let savedBinary = null;
  if (existsSync(CUSTODY_BINARY)) {
    savedBinary = join(hostDirectory, 'saved-custody-binary-first-start');
    copyFileSync(CUSTODY_BINARY, savedBinary);
  }
  mkdirSync(custodyDir, { recursive: true, mode: 0o755 });
  chownSync(custodyDir, 0, 0);
  chmodSync(custodyDir, 0o755);
  copyFileSync(binary, CUSTODY_BINARY);
  chownSync(CUSTODY_BINARY, 0, 0);
  chmodSync(CUSTODY_BINARY, 0o755);
  const unit = `legacy-${d.operator_id}.service`;
  const unitFile = join('/etc/systemd/system', unit);
  const launcherFile = join(hostDirectory, 'old-launcher');
  const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  const systemctl = (...args) => fx.admin('/usr/bin/systemctl', ...args);
  const stopUnits = () => {
    for (const key of ['http', 'worker']) {
      spawnSync('/usr/bin/systemctl', ['stop', d.units[key]], { stdio: 'ignore' });
      spawnSync('/usr/bin/systemctl', ['reset-failed', d.units[key]], { stdio: 'ignore' });
    }
  };

  // Prepare the fixture checkout with Core + Apollo + Git + clean permissions.
  const coreDirectory = join(inst.checkout, 'apps/core');
  rmSync(coreDirectory, { recursive: true, force: true });
  cpSync(join(root, 'apps/core'), coreDirectory, { recursive: true });
  rmSync(join(inst.checkout, 'apps/apollo'), { recursive: true, force: true });
  cpSync(join(root, 'apps/apollo'), join(inst.checkout, 'apps/apollo'), { recursive: true });
  rmSync(join(inst.checkout, 'modules/Apollo'), { recursive: true, force: true });
  cpSync(join(root, 'modules/Apollo'), join(inst.checkout, 'modules/Apollo'), { recursive: true });
  cpSync(join(root, 'scripts/platform/lifecycle'), join(inst.checkout, 'scripts/platform/lifecycle'), { recursive: true });
  cpSync(join(root, 'patches/aureuserp'), join(inst.checkout, 'patches/aureuserp'), { recursive: true });
  replaceSymlinksWithRegularCopies(join(coreDirectory, 'vendor'), inst.control.uid, inst.control.gid);
  fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);

  const cliPath = join(inst.checkout, 'scripts/platform/adoption/cli.mjs');
  const launcherPath = join(inst.checkout, 'scripts/platform/runtime-launcher.mjs');
  const originalLauncher = readFileSync(launcherPath, 'utf8');
  const originalDescriptor = readFileSync(inst.descriptorPath);
  const originalEnvironment = readFileSync(inst.environment, 'utf8');

  const git = (...args) => fx.admin('/usr/sbin/runuser', '-u', inst.control.user, '--', '/usr/bin/git',
    '-C', inst.checkout, ...args);
  const runCli = (opId, legacy) => spawnSync('/usr/sbin/runuser', [
    '-u', inst.control.user, '--', process.execPath, cliPath,
    'adopt', inst.descriptorPath, controlFile, opId, legacy,
  ], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 120_000 });

  const storage = join(d.runtime_root, 'storage');
  const cacheDir = join(d.runtime_root, 'bootstrap-cache');
  const fallbackCacheDir = join(d.runtime_root, 'cache');
  const releasesDir = join(d.runtime_root, 'releases');
  const envDir = join(d.runtime_root, 'environment');
  const savedStorage = join(d.runtime_root, 'fixture-storage-aside');
  const savedCacheDir = join(d.runtime_root, 'fixture-bootstrap-cache-aside');
  const legacyRoot = `${d.runtime_root}-fixture-legacy-first-start`;
  const inPlaceQuarantine = `${d.runtime_root}-fixture-in-place-quarantine`;
  const inPlaceBackupRoot = `${d.runtime_root}-fixture-in-place-backups`;
  const mail = await smtpSink();

  try {
    symlinkSync('/dev/null', unitFile);
    systemctl('daemon-reload');
    assert.equal(readlinkSync(unitFile), '/dev/null');

    // Add loopback SMTP delivery port to .env.apollo before adoption so G4 caches match runtime.
    writeFileSync(inst.environment, `${originalEnvironment}APOLLO_LOCAL_SMTP_PORT=${mail.port}\n`);
    chownSync(inst.environment, inst.control.uid, inst.runtime.gid);
    chmodSync(inst.environment, 0o640);

    // Run real Laravel/Identity migrations as database owner before offline adoption.
    const migrateRes = spawnSync('/usr/sbin/runuser', [
      '-u', inst.control.user, '--', '/usr/bin/php', '-d', 'display_errors=0', '-d', 'log_errors=0',
      join(inst.checkout, 'modules/Apollo/Platform/src/Runtime/migrate.php'), controlFile,
    ], {
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C', APOLLO_RUNTIME_CONTEXT: JSON.stringify(runtimeProjection(d)) },
      timeout: 60_000,
    });
    assert.equal(migrateRes.status, 0, migrateRes.stderr);
    assert.equal(migrateRes.stdout, 'Apollo deployment migrations completed.\n');

    // Populate a real legacy fixture tree (storage + attachments + legacy CheckPoints) and
    // seed two eligible legacy users via the legacy single-account context before fencing SQL.
    rmSync(legacyRoot, { recursive: true, force: true });
    for (const rel of [
      '', 'environment', 'cache', 'storage', 'storage/app', 'storage/app/private', 'storage/app/public',
      'storage/app/private/CheckPoints', 'storage/framework', 'storage/framework/cache',
      'storage/framework/cache/data', 'storage/framework/sessions', 'storage/framework/views', 'storage/logs',
    ]) {
      const path = join(legacyRoot, rel);
      mkdirSync(path, { mode: 0o700 });
      chownSync(path, inst.control.uid, inst.control.gid);
    }
    const priv = join(legacyRoot, 'storage/app/private/neighbor.txt');
    const pub = join(legacyRoot, 'storage/app/public/logo.txt');
    const cp = join(legacyRoot, 'storage/app/private/CheckPoints/legacy-secret');
    writeFileSync(priv, 'legacy first-start attachment', { mode: 0o600 });
    chownSync(priv, inst.control.uid, inst.control.gid);
    writeFileSync(pub, 'public asset', { mode: 0o600 });
    chownSync(pub, inst.control.uid, inst.control.gid);
    writeFileSync(cp, 'secret checkpoint', { mode: 0o600 });
    chownSync(cp, inst.control.uid, inst.control.gid);
    const legacyEnvFile = join(legacyRoot, 'environment/.env.apollo');
    writeFileSync(legacyEnvFile, readFileSync(inst.environment, 'utf8'), { mode: 0o600 });
    chownSync(legacyEnvFile, inst.control.uid, inst.control.gid);

    const legacyDescriptor = {
      schema_version: 1,
      operator_id: d.operator_id,
      installation_id: d.installation_id,
      environment: d.environment,
      release_sha: 'a'.repeat(40),
      core_revision: pin,
      runtime_root: legacyRoot,
      database_name: d.database_name,
      trusted_origin: d.trusted_origin,
      cookie_name: d.cookie_name,
      key_reference: d.key_reference,
    };
    sql(`ALTER ROLE ${role} LOGIN PASSWORD '${rtPassword}';`);
    try {
      const seedRes = spawnSync('/usr/sbin/runuser', [
        '-u', inst.control.user, '--', '/usr/bin/php', '-d', 'display_errors=stderr', '-d', 'log_errors=1',
        '-r', [
          `require ${JSON.stringify(join(inst.checkout, 'apps/core/vendor/autoload.php'))};`,
          `$app = require ${JSON.stringify(join(inst.checkout, 'apps/apollo/bootstrap.php'))};`,
          '$app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap();',
          'foreach (["firststart-user-1@example.invalid", "firststart-user-2@example.invalid", "firststart-user-3@example.invalid"] as $index => $email) {',
          '  $user = Webkul\\Security\\Models\\User::create(["name" => "First Start User ".$index, "email" => $email, "password" => Illuminate\\Support\\Facades\\Hash::make("synthetic-password-".bin2hex(random_bytes(8)))]);',
          '  $membership = new Apollo\\Identity\\Domain\\Membership((string) Illuminate\\Support\\Str::uuid(), (int) $user->id, config("apollo.operator_id"), Apollo\\Identity\\Domain\\WorkProfile::Reservations, 1, true, new DateTimeImmutable("-1 minute"));',
          '  $store = app(Apollo\\Identity\\Application\\MembershipAdministrationStore::class);',
          '  $store->atomic(config("apollo.operator_id"), [$user->id], fn (): array => [$store->save($membership)]);',
          '}',
        ].join(' '),
      ], {
        encoding: 'utf8',
        env: {
          PATH: '/usr/bin:/bin',
          LC_ALL: 'C',
          APOLLO_RUNTIME_CONTEXT: JSON.stringify(legacyDescriptor),
          APP_NAME: 'Apollo',
          APP_ENV: legacyDescriptor.environment,
          APP_DEBUG: 'false',
          APP_URL: legacyDescriptor.trusted_origin,
          APOLLO_OPERATOR_ID: legacyDescriptor.operator_id,
          APOLLO_FRONTEND_ORIGIN: legacyDescriptor.trusted_origin,
          APOLLO_IDENTITY_BOOTSTRAP: 'false',
          DB_CONNECTION: 'pgsql',
          DB_DATABASE: legacyDescriptor.database_name,
          SESSION_COOKIE: legacyDescriptor.cookie_name,
          SESSION_DOMAIN: '',
          SESSION_SECURE_COOKIE: String(legacyDescriptor.trusted_origin.startsWith('https:')),
          SESSION_HTTP_ONLY: 'true',
          SESSION_SAME_SITE: 'lax',
          SESSION_DRIVER: 'database',
          CACHE_STORE: 'database',
          QUEUE_CONNECTION: 'database',
          MAIL_MAILER: 'log',
          LOG_CHANNEL: 'stderr',
          LARAVEL_STORAGE_PATH: join(legacyRoot, 'storage'),
          ...Object.fromEntries(Object.entries(EXECUTABLE_CACHES).map(([k, v]) => [k, join(legacyRoot, 'cache', v)])),
        },
        timeout: 60_000,
      });
      assert.equal(seedRes.status, 0, `${seedRes.stderr}\n${seedRes.stdout}`);
    } finally {
      sql(`ALTER ROLE ${role} NOLOGIN;`);
      sql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '${role}';`);
    }

    // Remove pre-populated storage and bootstrap-cache from the runtime target, keeping admission open.
    renameSync(storage, savedStorage);
    if (existsSync(cacheDir)) renameSync(cacheDir, savedCacheDir);
    ctlOk(inst, 'return underLock(lock => admission.openAdmission(d, lock));');
    for (const entry of readdirSync(d.custody_root)) {
      if (entry.startsWith('adoption-') || entry === 'build' || entry === 'tmp') {
        rmSync(join(d.custody_root, entry), { recursive: true, force: true });
      }
    }

    // Commit the base checkout and enable twoAccountProfileEnabled() ONLY in this fixture copy.
    git('init', '-q');
    git('add', 'apps/apollo', 'scripts', 'modules', 'patches');
    git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test', 'commit', '-qm', 'Fixture base release');
    const enabledLauncher = originalLauncher.replace('return false;', 'return true;');
    assert.notEqual(enabledLauncher, originalLauncher);
    writeFileSync(launcherPath, enabledLauncher);
    fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);
    git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test', 'commit', '-am', 'Fixture G6 adoption release');
    const release = git('rev-parse', 'HEAD');
    writeFileSync(inst.descriptorPath, JSON.stringify({ ...d, release_sha: release }));

    // Execute full operator adoption from the legacy fixture.
    const opId = randomUUID();
    writeFileSync(evidenceFile, JSON.stringify({
      schema_version: 1,
      installation_id: d.installation_id,
      operation_id: opId,
      boot_id: boot,
      previous_boot_id: randomUUID(),
      runtime_role: role,
      legacy_uids: [inst.control.uid],
      masked_units: [unit],
      absent_paths: [launcherFile],
    }));
    const adopted = runCli(opId, legacyRoot);
    assert.equal(adopted.status, 0, adopted.stderr);
    const receipt = JSON.parse(adopted.stdout);
    assert.equal(receipt.status, 'adopted-offline');
    assert.equal(existsSync(marker), false);
    assert.equal(readFileSync(join(storage, 'app/private/neighbor.txt'), 'utf8'), 'legacy first-start attachment');
    assert.equal(existsSync(join(storage, 'app/private/CheckPoints')), false);

    // Even with twoAccountProfileEnabled() enabled, the legacy single-account launcher and
    // deployLocal() reject two-account descriptors before writing to storage or cache/,
    // while custody-aware backup control uses its own systemd-bounded preparation path.
    const launcherBoundary = spawnSync('/usr/sbin/runuser', [
      '-u', inst.control.user, '--', process.execPath, '--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import { prepareDeployment, runDeploymentCommand, twoAccountProfileEnabled } from ${JSON.stringify(launcherPath)};
        import { deployLocal } from ${JSON.stringify(join(inst.checkout, 'scripts/platform/lifecycle/deploy.mjs'))};
        import { createBackupControl } from ${JSON.stringify(join(inst.checkout, 'scripts/platform/backup/control.mjs'))};
        assert.equal(twoAccountProfileEnabled(), true);
        assert.throws(() => prepareDeployment(process.argv[1]), { code: 'runtime_invalid' });
        assert.throws(() => runDeploymentCommand(process.argv[1], 'apollo:about'), { code: 'runtime_invalid' });
        await assert.rejects(() => deployLocal(process.argv[1], process.argv[2]), { code: 'deployment_failed' });
        const control = createBackupControl({ descriptorFile: process.argv[1], controlFile: process.argv[2] });
        assert.equal(await control.pendingActivation(), false);
      `,
      inst.descriptorPath, controlFile,
    ], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 60_000 });
    assert.equal(launcherBoundary.status, 0, launcherBoundary.stderr);
    assert.equal(existsSync(join(storage, 'app/private/releases')), false);
    assert.deepEqual(readdirSync(fallbackCacheDir), []);

    // Snapshot G4 published cache directory and files before starting units as rt.
    const snapshotCaches = () => ({
      dirIno: Number(statSync(cacheDir, { bigint: true }).ino),
      files: Object.fromEntries(CACHE_NAMES.map(name => {
        const st = statSync(join(cacheDir, name), { bigint: true });
        return [name, { ino: Number(st.ino), mtimeNs: st.mtimeNs }];
      })),
    });
    const cacheSnapBefore = snapshotCaches();
    assert.deepEqual(readdirSync(fallbackCacheDir), []);

    // Lift PostgreSQL LOGIN fence ONLY for the unprivileged runtime role.
    sql(`ALTER ROLE ${role} LOGIN PASSWORD '${rtPassword}';`);

    // Start real HTTP and worker systemd units under ctl -> rt.
    ctlOk(inst, "client.startUnit(d, 'http');");
    ctlOk(inst, "client.startUnit(d, 'worker');");
    assert.equal(state(d, 'http').ActiveState, 'active');
    assert.equal(state(d, 'worker').ActiveState, 'active');

    const assertHttpAndWorker = async (email, expectedMessages, previousListener = null) => {
      let sessionRes;
      await waitFor('HTTP session endpoint', async () => {
        try {
          const res = await fetch(`${d.trusted_origin}/api/apollo/v1/session`, {
            headers: { Accept: 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
          });
          if (res.status === 200) {
            sessionRes = res;
            return true;
          }
          return false;
        } catch {
          return false;
        }
      });
      const listenerId = sessionRes.headers.get('X-Apollo-Listener');
      assert.match(listenerId ?? '', UUID_V4);
      if (previousListener !== null) {
        assert.notEqual(listenerId, previousListener, 'Restarted HTTP unit must run a fresh listener process');
      }
      const repeatSessionRes = await fetch(`${d.trusted_origin}/api/apollo/v1/session`, {
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      assert.equal(repeatSessionRes.status, 200);
      assert.equal(
        repeatSessionRes.headers.get('X-Apollo-Listener'),
        listenerId,
        'Listener ID must stay stable across requests without a unit restart',
      );
      const sessionBody = await sessionRes.json();
      assert.equal(sessionBody?.data?.authenticated, false);
      assert.ok(typeof sessionBody?.data?.csrf_token === 'string' && sessionBody.data.csrf_token.length > 0);
      const cookie = sessionRes.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
      assert.ok(cookie.includes(`${d.cookie_name}=`));

      // Private paths must remain hidden on the public HTTP surface.
      for (const hiddenPath of ['/deployment-http.php', '/api/apollo/v1/health']) {
        const hiddenRes = await fetch(`${d.trusted_origin}${hiddenPath}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000),
        });
        assert.equal(hiddenRes.status, 404);
      }

      // Dispatch a real queued job over HTTP and verify the systemd worker processes it.
      const queued = await fetch(`${d.trusted_origin}/api/apollo/v1/session/password/request`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Cookie: cookie,
          Origin: d.trusted_origin,
          'X-CSRF-TOKEN': sessionBody.data.csrf_token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email }),
        signal: AbortSignal.timeout(10_000),
      });
      const queuedBody = await queued.text();
      assert.equal(queued.status, 202, queuedBody);
      assert.deepEqual(JSON.parse(queuedBody), { data: { status: 'reset_link_requested' } });

      await waitFor('worker processes queued job', () =>
        mail.messages.length === expectedMessages &&
        sql('SELECT count(*) FROM jobs;').trim() === '0' &&
        sql('SELECT count(*) FROM failed_jobs;').trim() === '0',
      30_000);
      assert.equal(mail.messages[expectedMessages - 1].recipient, email);
      return listenerId;
    };

    const firstListener = await assertHttpAndWorker('firststart-user-1@example.invalid', 1);

    // Check rt CANNOT read, list, write, or traverse custody_root or any custody artifact.
    const assertRtDeniedCustody = () => {
      const listCustody = fx.as(inst.runtime, '/bin/ls', '-la', d.custody_root);
      assert.notEqual(listCustody.status, 0, 'rt must not list custody_root');
      assert.match(listCustody.stderr, /Permission denied/i);

      const writeCustody = fx.as(inst.runtime, '/usr/bin/touch', join(d.custody_root, 'rt-write-probe'));
      assert.notEqual(writeCustody.status, 0, 'rt must not write inside custody_root');
      assert.match(writeCustody.stderr, /Permission denied/i);
      assert.equal(existsSync(join(d.custody_root, 'rt-write-probe')), false);

      const traverseCustody = fx.as(inst.runtime, '/usr/bin/test', '-x', d.custody_root);
      assert.notEqual(traverseCustody.status, 0, 'rt must not traverse custody_root');

      const custodyFiles = [
        inst.descriptorPath,
        controlFile,
        join(d.custody_root, 'backup.key'),
        join(d.custody_root, `adoption-attempt-${opId}.json`),
        join(d.custody_root, `adoption-checkpoint-${opId}.json`),
        join(d.custody_root, `adoption-cache-build-${opId}.json`),
        join(d.custody_root, `adoption-cache-${opId}.published`),
        join(d.custody_root, `adoption-certified-${opId}.json`),
        join(d.custody_root, `adoption-outcome-${opId}.json`),
      ];
      for (const file of custodyFiles) {
        assert.equal(existsSync(file), true, `Expected custody artifact ${file}`);
        const readRes = fx.as(inst.runtime, '/bin/cat', file);
        assert.notEqual(readRes.status, 0, `rt must not read ${file}`);
        assert.match(readRes.stderr, /Permission denied/i);
        assert.equal(readRes.stdout, '');
      }

      const admissionDir = profilePaths(d).admission;
      const listAdmission = fx.as(inst.runtime, '/bin/ls', '-la', admissionDir);
      assert.notEqual(listAdmission.status, 0, 'rt must not list admission directory');
      assert.match(listAdmission.stderr, /Permission denied/i);

      const nodeProbe = fx.as(inst.runtime, process.execPath, '-e', `
        const fs = require('node:fs');
        for (const fn of [
          () => fs.readdirSync(${JSON.stringify(d.custody_root)}),
          () => fs.readFileSync(${JSON.stringify(join(d.custody_root, `adoption-outcome-${opId}.json`))}),
          () => fs.statSync(${JSON.stringify(join(d.custody_root, `adoption-checkpoint-${opId}.json`))}),
        ]) {
          let denied = false;
          try { fn(); } catch (err) { denied = err && err.code === 'EACCES'; }
          if (!denied) process.exit(2);
        }
      `);
      assert.equal(nodeProbe.status, 0, `rt Node EACCES custody probe failed: ${nodeProbe.stderr}`);
    };
    assertRtDeniedCustody();

    // Check PostgreSQL runtime role privileges and zero owner sessions.
    assert.equal(sql(`SELECT count(*) FROM pg_stat_activity WHERE usename = '${owner}';`).trim(), '0');
    assert.ok(Number(sql(`SELECT count(*) FROM pg_stat_activity WHERE usename = '${role}';`).trim()) >= 1);
    assert.equal(
      sql(`SELECT rolsuper || ',' || rolcreatedb || ',' || rolcreaterole || ',' || rolreplication || ',' || rolbypassrls FROM pg_roles WHERE rolname = '${role}';`).trim(),
      'false,false,false,false,false',
    );
    assert.equal(sql(`SELECT pg_get_userbyid(datdba)::regrole::text FROM pg_database WHERE datname = '${d.database_name}';`).trim(), owner);
    assert.equal(sql(`SELECT has_table_privilege('${role}', 'public.migrations', 'INSERT,UPDATE,DELETE');`).trim(), 'f');
    assert.equal(sql(`SELECT has_table_privilege('${role}', 'apollo_platform.installation_binding', 'INSERT,UPDATE,DELETE');`).trim(), 'f');

    const rtSqlDeny = statement => spawnSync('/usr/sbin/runuser', [
      '-u', inst.runtime.user, '--', '/usr/lib/postgresql/16/bin/psql',
      '-XAtq', '-h', '127.0.0.1', '-p', String(port), '-U', role, '-d', d.database_name, '-c', statement,
    ], {
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C', PGPASSWORD: rtPassword },
      timeout: 15_000,
    });
    for (const forbiddenSql of [
      'CREATE TABLE public.rt_forbidden (id int);',
      "INSERT INTO public.migrations (migration, batch) VALUES ('forbidden', 999);",
      "UPDATE apollo_platform.installation_binding SET operator_id = 'tampered';",
    ]) {
      const deniedSql = rtSqlDeny(forbiddenSql);
      assert.notEqual(deniedSql.status, 0, `rt SQL must reject: ${forbiddenSql}`);
      assert.match(deniedSql.stderr, /permission denied/i);
    }

    // Check G4 published caches were used without regeneration as rt.
    assert.deepEqual(snapshotCaches(), cacheSnapBefore);
    assert.deepEqual(readdirSync(fallbackCacheDir), []);
    const rtCacheWrite = fx.as(inst.runtime, '/usr/bin/touch', join(cacheDir, 'config.php'));
    assert.notEqual(rtCacheWrite.status, 0, 'rt must not modify bootstrap-cache');

    // Restart both systemd units and confirm system returns to the same healthy/isolated state.
    fx.success(fx.as(inst.control, '/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'stop', d.units.http));
    fx.success(fx.as(inst.control, '/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'stop', d.units.worker));
    assert.equal(state(d, 'http').ActiveState, 'inactive');
    assert.equal(state(d, 'worker').ActiveState, 'inactive');

    ctlOk(inst, "client.startUnit(d, 'http');");
    ctlOk(inst, "client.startUnit(d, 'worker');");
    assert.equal(state(d, 'http').ActiveState, 'active');
    assert.equal(state(d, 'worker').ActiveState, 'active');

    await assertHttpAndWorker('firststart-user-2@example.invalid', 2, firstListener);
    assert.deepEqual(snapshotCaches(), cacheSnapBefore);
    assert.deepEqual(readdirSync(fallbackCacheDir), []);
    assertRtDeniedCustody();

    console.log('G6 first start under real Linux principals (ctl/rt) and PostgreSQL 16 verified');

    // Verify in-place adoption + real first start under systemd + PostgreSQL 16.
    fx.success(fx.as(inst.control, '/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'stop', d.units.http));
    fx.success(fx.as(inst.control, '/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'stop', d.units.worker));
    sql(`ALTER ROLE ${role} NOLOGIN;`);
    sql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '${role}';`);

    ctlOk(inst, 'return underLock(lock => admission.openAdmission(d, lock));');
    for (const entry of readdirSync(d.custody_root)) {
      if (entry.startsWith('adoption-') || entry === 'build' || entry === 'tmp') {
        rmSync(join(d.custody_root, entry), { recursive: true, force: true });
      }
    }
    rmSync(cacheDir, { recursive: true, force: true });
    rmSync(storage, { recursive: true, force: true });
    rmSync(fallbackCacheDir, { recursive: true, force: true });
    rmSync(inPlaceQuarantine, { recursive: true, force: true });
    rmSync(inPlaceBackupRoot, { recursive: true, force: true });
    mkdirSync(inPlaceQuarantine, { mode: 0o700 });
    chownSync(inPlaceQuarantine, inst.control.uid, inst.control.gid);
    chmodSync(inPlaceQuarantine, 0o700);
    mkdirSync(inPlaceBackupRoot, { mode: 0o700 });
    chownSync(inPlaceBackupRoot, inst.control.uid, inst.control.gid);
    chmodSync(inPlaceBackupRoot, 0o700);

    chownSync(d.runtime_root, inst.control.uid, inst.control.gid);
    chmodSync(d.runtime_root, 0o700);
    chownSync(join(d.runtime_root, 'tmp'), inst.runtime.uid, inst.runtime.gid);
    chmodSync(join(d.runtime_root, 'tmp'), 0o700);
    for (const dirPath of [
      envDir, fallbackCacheDir, releasesDir, storage,
      join(storage, 'app'), join(storage, 'app/private'), join(storage, 'app/public'),
      join(storage, 'framework'), join(storage, 'framework/cache'),
      join(storage, 'framework/cache/data'), join(storage, 'framework/sessions'),
      join(storage, 'framework/views'), join(storage, 'logs'),
    ]) {
      mkdirSync(dirPath, { recursive: true, mode: 0o700 });
      chownSync(dirPath, inst.control.uid, inst.control.gid);
      chmodSync(dirPath, 0o700);
    }
    chownSync(inst.environment, inst.control.uid, inst.control.gid);
    chmodSync(inst.environment, 0o600);
    const inPlacePriv = join(storage, 'app/private/neighbor.txt');
    writeFileSync(inPlacePriv, 'in-place first-start attachment');
    chownSync(inPlacePriv, inst.control.uid, inst.control.gid);
    chmodSync(inPlacePriv, 0o600);
    const inPlacePub = join(storage, 'app/public/logo.txt');
    writeFileSync(inPlacePub, 'public asset');
    chownSync(inPlacePub, inst.control.uid, inst.control.gid);
    chmodSync(inPlacePub, 0o600);
    const inPlaceCpDir = join(storage, 'app/private/CheckPoints');
    mkdirSync(inPlaceCpDir, { recursive: true, mode: 0o700 });
    chownSync(inPlaceCpDir, inst.control.uid, inst.control.gid);
    chmodSync(inPlaceCpDir, 0o700);
    const inPlaceCpFile = join(inPlaceCpDir, 'in-place-secret');
    writeFileSync(inPlaceCpFile, 'secret in-place checkpoint');
    chownSync(inPlaceCpFile, inst.control.uid, inst.control.gid);
    chmodSync(inPlaceCpFile, 0o600);

    const origStorageIno = statSync(storage).ino;
    const origPrivIno = statSync(inPlacePriv).ino;
    const inPlaceOpId = randomUUID();
    writeFileSync(evidenceFile, JSON.stringify({
      schema_version: 1,
      installation_id: d.installation_id,
      operation_id: inPlaceOpId,
      boot_id: boot,
      previous_boot_id: randomUUID(),
      runtime_role: role,
      legacy_uids: [inst.control.uid],
      masked_units: [unit],
      absent_paths: [launcherFile],
    }));

    const inPlaceAdopted = spawnSync('/usr/sbin/runuser', [
      '-u', inst.control.user, '--', process.execPath, cliPath,
      'adopt', inst.descriptorPath, controlFile, inPlaceOpId, '--in-place', inPlaceQuarantine, inPlaceBackupRoot,
    ], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 120_000 });
    assert.equal(inPlaceAdopted.status, 0, inPlaceAdopted.stderr);
    const inPlaceReceipt = JSON.parse(inPlaceAdopted.stdout);
    assert.equal(inPlaceReceipt.status, 'adopted-offline');
    assert.equal(existsSync(marker), false);
    assert.equal(statSync(storage).ino, origStorageIno, 'in-place first-start must preserve storage inode');
    assert.equal(statSync(inPlacePriv).ino, origPrivIno, 'in-place first-start must preserve attachment inode');
    assert.equal(readFileSync(inPlacePriv, 'utf8'), 'in-place first-start attachment');
    assert.equal(existsSync(inPlaceCpDir), false);
    const retiredTarget = join(
      inPlaceQuarantine,
      createHash('sha256').update('storage/app/private/CheckPoints').digest('hex'),
    );
    assert.equal(readFileSync(join(retiredTarget, 'in-place-secret'), 'utf8'), 'secret in-place checkpoint');
    assert.notEqual(fx.as(inst.runtime, '/usr/bin/test', '-r', retiredTarget).status, 0);

    const inPlaceCacheSnap = snapshotCaches();
    sql(`ALTER ROLE ${role} LOGIN PASSWORD '${rtPassword}';`);
    ctlOk(inst, "client.startUnit(d, 'http');");
    ctlOk(inst, "client.startUnit(d, 'worker');");
    assert.equal(state(d, 'http').ActiveState, 'active');
    assert.equal(state(d, 'worker').ActiveState, 'active');

    await assertHttpAndWorker('firststart-user-3@example.invalid', 3, firstListener);
    assert.deepEqual(snapshotCaches(), inPlaceCacheSnap);
    assert.deepEqual(readdirSync(fallbackCacheDir), []);
    assert.equal(fx.as(inst.runtime, '/usr/bin/test', '-r', join(d.custody_root, `adoption-permissions-${inPlaceOpId}.json`)).status, 1);
    console.log('G6 in-place first start under real Linux principals (ctl/rt) and PostgreSQL 16 verified');
  } finally {
    stopUnits();
    await mail.close().catch(() => {});
    rmSync(unitFile, { force: true });
    systemctl('daemon-reload');
    rmSync(legacyRoot, { recursive: true, force: true });
    rmSync(inPlaceQuarantine, { recursive: true, force: true });
    rmSync(inPlaceBackupRoot, { recursive: true, force: true });
    rmSync(storage, { recursive: true, force: true });
    if (existsSync(savedStorage)) renameSync(savedStorage, storage);
    rmSync(cacheDir, { recursive: true, force: true });
    if (existsSync(savedCacheDir)) renameSync(savedCacheDir, cacheDir);
    chownSync(d.runtime_root, inst.control.uid, inst.runtime.gid);
    chmodSync(d.runtime_root, 0o750);
    for (const [dirPath, gid, modeBits] of [
      [envDir, inst.runtime.gid, 0o750],
      [fallbackCacheDir, inst.runtime.gid, 0o2770],
      [releasesDir, inst.runtime.gid, 0o750],
    ]) {
      if (existsSync(dirPath)) {
        chownSync(dirPath, inst.control.uid, gid);
        chmodSync(dirPath, modeBits);
      }
    }
    chownSync(join(d.runtime_root, 'tmp'), inst.runtime.uid, inst.runtime.gid);
    chmodSync(join(d.runtime_root, 'tmp'), 0o700);
    chownSync(inst.environment, inst.control.uid, inst.runtime.gid);
    chmodSync(inst.environment, 0o640);
    if (existsSync(join(inst.checkout, '.git'))) {
      git('reset', '--hard', 'HEAD');
    }
    writeFileSync(launcherPath, originalLauncher);
    fixCheckoutPermissions(inst.checkout, inst.control.uid, inst.control.gid);
    writeFileSync(inst.descriptorPath, originalDescriptor);
    writeFileSync(inst.environment, originalEnvironment);
    if (savedBinary !== null) {
      copyFileSync(savedBinary, CUSTODY_BINARY);
      chownSync(CUSTODY_BINARY, 0, 0);
      chmodSync(CUSTODY_BINARY, 0o755);
      rmSync(savedBinary, { force: true });
    } else {
      rmSync(CUSTODY_BINARY, { force: true });
      if (!custodyDirExisted) rmSync(custodyDir, { recursive: true, force: true });
    }
    ctlOk(inst, 'return underLock(lock => admission.openAdmission(d, lock));');
  }
}
