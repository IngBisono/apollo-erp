import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { php, root } from '../../scripts/core/runtime.mjs';
import { launchDeploymentHttp } from '../../scripts/platform/lifecycle/http.mjs';
import { runDeploymentMigrations } from '../../scripts/platform/lifecycle/migrations.mjs';
import { launchDeploymentWorker } from '../../scripts/platform/lifecycle/worker.mjs';
import { prepareDeployment } from '../../scripts/platform/runtime-launcher.mjs';
import { controlledSmtp } from '../observability/smtp-control.mjs';
import { lifecycleFixture } from '../platform/lifecycle/fixture.mjs';

async function freeOrigin() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return `http://127.0.0.1:${port}`;
}

async function dispose(actions) {
  const errors = [];
  for (const action of actions.reverse()) {
    try { await action(); } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, 'Isolation fixture cleanup failed');
}

export async function withInstallationPair(check) {
  const parent = realpathSync(tmpdir());
  const owned = mkdtempSync(join(parent, 'apollo-api-isolation-'));
  const cleanup = [() => {
    assert.equal(dirname(realpathSync(owned)), parent);
    assert.equal(realpathSync(owned), owned);
    assert.ok(!lstatSync(owned).isSymbolicLink());
    rmSync(owned, { recursive: true });
  }];
  const interrupt = new AbortController();
  const stop = () => interrupt.abort(new Error('Isolation verification interrupted'));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  let failure;
  try {
    const pair = [];
    for (const suffix of ['a', 'b']) {
      interrupt.signal.throwIfAborted();
      let origin = await freeOrigin();
      while (pair.some(installation => installation.origin === origin)) origin = await freeOrigin();
      const fixture = await lifecycleFixture(join(owned, suffix), origin, {
        operatorId: `operator-isolation-${suffix}`, database: `apollo_isolation_${suffix}`,
        role: `isolation_${suffix}_runtime`, cookieName: `apollo_isolation_${suffix}`,
      });
      cleanup.push(fixture.close);
      const mail = await controlledSmtp();
      cleanup.push(() => mail.close());
      appendFileSync(join(fixture.runtime, 'environment/.env.apollo'), `APOLLO_LOCAL_SMTP_PORT=${mail.port}\n`);
      runDeploymentMigrations(fixture.descriptorFile, fixture.controlFile);
      const { environment } = prepareDeployment(fixture.descriptorFile);
      const runFixture = (relativePath, args = [], input = {}) => {
        const result = spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0', join(root, relativePath), ...args], {
          cwd: root, env: environment, input: JSON.stringify(input), encoding: 'utf8', timeout: 45000,
          maxBuffer: 65536, windowsHide: true,
        });
        const location = /^Isolation fixture failed at ([\w.-]+:\d+)\r?\n$/.exec(result.stderr ?? '')?.[1];
        assert.ok(result.status === 0 && result.stderr === '', `PHP fixture ${relativePath} failed (${location ?? result.status})`);
        return JSON.parse(result.stdout);
      };
      const ownService = async launcher => {
        const service = await launcher(fixture.descriptorFile, { readyTimeoutMs: 45000, signal: interrupt.signal });
        cleanup.push(service.stop);
        return service;
      };
      const password = `Isolation-${randomBytes(20).toString('hex')}!`;
      pair.push({
        ...fixture, suffix, origin, mail, password,
        seed: () => runFixture('tests/isolation/canonical.php', ['seed'], { password }),
        otp: secret => runFixture('tests/isolation/canonical.php', ['code'], { secret }),
        window: secret => runFixture('tests/isolation/canonical.php', ['window'], { secret }),
        sessionConfiguration: () => runFixture('tests/isolation/canonical.php', ['session-configuration']),
        seal: (name, value) => runFixture('tests/isolation/canonical.php', ['seal'], { name, value }),
        unseal: (name, value) => runFixture('tests/isolation/canonical.php', ['unseal'], { name, value }),
        routes: () => runFixture('tests/contracts/route-inventory.php'),
        startHttp: () => ownService(launchDeploymentHttp),
        startWorker: () => ownService(launchDeploymentWorker),
        digest: options => stateDigest(fixture, options),
      });
    }
    await check(pair, interrupt.signal);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try { await dispose(cleanup); } catch (error) {
      if (failure) throw new AggregateError([failure, error], 'Isolation verification and cleanup failed');
      throw error;
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  }
}

function stateDigest(fixture, { attempts = false, pendingSessions = [], strict = false } = {}) {
  assert.ok(pendingSessions.every(id => /^[A-Za-z0-9]{40}$/.test(id)), 'Expected canonical pending session IDs');
  const pending = pendingSessions.map(id => `'${id}'`).join(', ') || 'NULL';
  // Allow incidental rate limits and guest sessions created by a request.
  // Keep the payload of authenticated sessions and selected pending challenges.
  const state = fixture.sql(`
    SELECT format(
      'SELECT %L, COALESCE(jsonb_agg(row ORDER BY row::text), ''[]''::jsonb)
       FROM (SELECT to_jsonb(t) - %L AS row FROM %I.%I t) snapshot',
      schemaname || '.' || tablename,
      CASE WHEN tablename = 'apollo_identity_mfa_recovery_challenges' THEN '${attempts ? 'attempts' : ''}' ELSE '' END,
      schemaname, tablename)
    FROM pg_tables
    WHERE schemaname IN ('public', 'apollo_platform')
      ${strict ? '' : "AND tablename NOT IN ('cache', 'cache_locks', 'sessions')"}
    ORDER BY schemaname, tablename
    \\gexec
    ${strict ? '' : `SELECT 'protected sessions', COALESCE(jsonb_agg(to_jsonb(s) - 'last_activity' ORDER BY id), '[]'::jsonb)
    FROM sessions s WHERE user_id IS NOT NULL OR id IN (${pending});`}
  `);
  return createHash('sha256').update(state).digest('hex');
}

// Connectivity control: the runtime role of `target` reaches its own database
// through the published port and sees its own installation binding.
export function runtimeReachable(target) {
  const { port, role, password } = target.runtimeCredentials;
  const result = spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0', join(root, 'tests/isolation/postgres.php')], {
    timeout: 15000, encoding: 'utf8', windowsHide: true,
    input: JSON.stringify({ port, database: target.descriptor.database_name, role, password }),
  });
  return result.status === 0 && result.stdout.trim() === target.descriptor.operator_id;
}

export function checkDatabaseBoundary(origin, destination) {
  const { role, password } = origin.runtimeCredentials;
  const connect = (target, candidatePassword) => spawnSync(php, [
    '-d', 'display_errors=0', '-d', 'log_errors=0', join(root, 'tests/isolation/postgres.php'),
  ], {
    timeout: 15000, encoding: 'utf8', windowsHide: true,
    input: JSON.stringify({
      port: target.runtimeCredentials.port, database: target.descriptor.database_name, role, password: candidatePassword,
    }),
  });
  const own = connect(origin, password);
  assert.equal(own.status, 0, 'Runtime role must connect to its own database');
  assert.equal(own.stdout.trim(), origin.descriptor.operator_id);
  for (const attempt of [connect(origin, randomBytes(32).toString('hex')), connect(destination, password)]) {
    assert.equal(attempt.status, 2, 'PostgreSQL must reject an incorrect password and foreign role on its published port');
    assert.equal(attempt.stdout, 'authentication_denied');
    assert.equal(attempt.stderr, '');
  }
}
