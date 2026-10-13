import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { php, root, run } from '../../scripts/core/runtime.mjs';
import { deployLocal } from '../../scripts/platform/lifecycle/deploy.mjs';
import { verifyRelease } from '../../scripts/platform/lifecycle/release.mjs';
import { superviseDeployment } from '../../scripts/platform/lifecycle/supervision.mjs';
import { prepareDeployment, runDeploymentCommand } from '../../scripts/platform/runtime-launcher.mjs';
import { startDeploymentObserver } from '../../scripts/observability/deployment-observer.mjs';
import { summarizeMetrics } from '../../scripts/observability/report.mjs';
import { lifecycleFixture } from '../platform/lifecycle/fixture.mjs';
import { runIdentityFixture } from '../platform/lifecycle/identity.mjs';
import { recoveryLink } from '../identity/smtp-sink.mjs';
import { controlledSmtp } from './smtp-control.mjs';
import { cleanupDedicatedFixture } from './dedicated-cleanup.mjs';

const tracePattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
async function waitFor(check, message, timeoutMs = 45000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) { if (await check()) return; await delay(250); }
  assert.fail(message);
}
async function ownedOrigin() {
  const socket = createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${socket.address().port}`;
  await new Promise(resolve => socket.close(resolve)); return origin;
}

export async function checkDedicatedObservation() {
  // This must fail BEFORE creating resources if implementation is uncommitted.
  verifyRelease(run('git', ['rev-parse', 'HEAD'], { cwd: root }));
  const parent = realpathSync(tmpdir());
  const owned = mkdtempSync(join(parent, 'apollo-observation-dedicated-'));
  let fixture; let mail; let deployment; let supervised; let observer;
  const signals = new EventEmitter(); const reports = [];
  let renamed = false; let disabled = false; let startupCleanupFailed = false; let stage = 'owned-setup';
  const password = randomBytes(32).toString('hex');
  const recipient = 'observation-private@example.invalid';
  try {
    const origin = await ownedOrigin();
    fixture = await lifecycleFixture(owned, origin); mail = await controlledSmtp();
    appendFileSync(join(fixture.runtime, 'environment/.env.apollo'), `APOLLO_LOCAL_SMTP_PORT=${mail.port}\n`);
    const diagnosticDirectory = join(fixture.runtime, 'storage/app/private/observability');
    const retained = () => ['events.previous.jsonl', 'events.jsonl'].map(name => join(diagnosticDirectory, name))
      .filter(existsSync).flatMap(path => {
        const raw = readFileSync(path, 'utf8');
        assert.ok(Buffer.byteLength(raw) <= 65536 && raw.endsWith('\n'));
        for (const secret of [...fixture.secrets, password, recipient]) assert.ok(!raw.includes(secret));
        return raw.trim().split('\n').map(line => JSON.parse(line));
      });
    const events = (trace, event, outcome) => retained().filter(record => record.trace_id === trace &&
      record.event === event && (!outcome || record.outcome === outcome));
    const fixtureCommand = (action, input = {}) => {
      const { environment } = prepareDeployment(fixture.descriptorFile);
      return run(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
        join(root, 'tests/observability/dedicated-fixture.php'), action], {
        cwd: root, env: environment, input: JSON.stringify(input), timeout: 30000,
      });
    };
    stage = 'authenticated-release';
    deployment = await deployLocal(fixture.descriptorFile, fixture.controlFile);
    // The REAL supervisor owns the REAL observer; only its private report sink
    // is captured by this fixture. No clock override or injected observation.
    supervised = superviseDeployment(deployment, signals, { startObserver: descriptor =>
      observer = startDeploymentObserver(descriptor, { onReport: report => {
        assert.ok(reports.length < 64); reports.push({ report, observedAt: Date.now() });
      } }),
    });
    // Attach immediately: a genuine child crash must not become an unhandled rejection.
    supervised.catch(() => {});
    await runIdentityFixture(fixture.descriptorFile, 'canonical-user.php');
    assert.equal(fixtureCommand('seed', { password }), 'Dedicated observation fixture ready');
    await waitFor(() => reports.some(({ report }) => report.status === 'healthy'), 'Periodic observer must run immediately');
    const request = (path, options = {}) => fetch(origin + path, { ...options, signal: AbortSignal.timeout(15000) });
    const session = await request('/api/apollo/v1/session'); assert.equal(session.status, 200);
    const sessionData = (await session.json()).data;
    const cookie = session.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    const headers = { Cookie: cookie, Origin: origin, 'X-CSRF-TOKEN': sessionData.csrf_token, 'Content-Type': 'application/json' };
    stage = 'private-http-surface';
    for (const path of ['/health', '/storage/app/private/observability/red.json', '/storage/logs/laravel.log',
      '/api/apollo/v1/health', '/api/apollo/v1/observability', '/deployment-console.php']) {
      const response = await request(path); assert.equal(response.status, 404);
      const body = await response.text();
      for (const secret of fixture.secrets) assert.ok(!body.includes(secret));
    }
    stage = 'canonical-encrypted-api-delivery';
    const dispatched = await request('/api/apollo/v1/session/password/request', { method: 'POST',
      headers: { ...headers, 'X-Apollo-Trace': recipient }, body: JSON.stringify({ email: recipient }) });
    assert.equal(dispatched.status, 202);
    assert.deepEqual(await dispatched.json(), { data: { status: 'reset_link_requested' } });
    const trace = dispatched.headers.get('X-Apollo-Trace'); assert.match(trace, tracePattern);
    assert.notEqual(trace, recipient);
    await waitFor(() => fixture.sql('SELECT count(*) FROM failed_jobs;') === '1', 'Actual worker must finish three SMTP failures');
    assert.equal(mail.messages.length, 0); assert.ok(mail.rejected() >= 3);
    assert.equal(fixtureCommand('failed', { trace_id: trace }), 'Dedicated encrypted failure traced safely');
    assert.equal(events(trace, 'queue.attempt', 'starting').length, 3);
    assert.equal(events(trace, 'queue.attempt', 'released_after_exception').length, 2);
    assert.equal(events(trace, 'queue.attempt', 'failed').length, 1);
    assert.equal(events(trace, 'api.completed', 'success').length, 1);
    assert.ok(events(trace, 'exception.reported').every(record => record.failure_category === 'transport' && record.entry_point === 'api'));
    stage = 'real-delivery-recovery';
    mail.repair();
    assert.equal(fixtureCommand('retry', { trace_id: trace }), 'Owned canonical delivery requeued');
    await waitFor(() => mail.messages.length === 1 && fixture.sql('SELECT count(*) FROM jobs;') === '0', 'Same owned job must deliver after actual SMTP repair');
    assert.equal(fixture.sql('SELECT count(*) FROM failed_jobs;'), '0');
    assert.equal(mail.messages[0].recipient, recipient);
    const link = recoveryLink(mail.messages[0], origin); assert.equal(link.email, recipient);
    assert.equal(events(trace, 'queue.attempt', 'success').length, 1);
    // Known-private positive controls really exist in the delivered mail, then
    // absence checks run over real retained output rather than a missing sink.
    const forbidden = [...fixture.secrets, password, recipient, link.token];
    for (const path of ['events.jsonl', 'events.previous.jsonl'].map(name => join(diagnosticDirectory, name)).filter(existsSync)) {
      const output = readFileSync(path, 'utf8'); for (const value of forbidden) assert.ok(!output.includes(value));
    }
    stage = 'real-api-incident';
    fixture.sql('ALTER TABLE users RENAME TO observation_users_before_failure;'); renamed = true;
    let failureTrace;
    for (let index = 0; index < 20; index++) {
      const response = await request('/api/apollo/v1/session/login', { method: 'POST', headers,
        // Separate synthetic identities exercise real SQL failures without
        // bypassing the published per-email/IP authentication attempt limit.
        body: JSON.stringify({ email: `failure-${index}@example.invalid`, password }) });
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: { code: 'server_error', message: 'No fue posible completar la solicitud.' } });
      failureTrace = response.headers.get('X-Apollo-Trace'); assert.match(failureTrace, tracePattern);
    }
    assert.ok(events(failureTrace, 'exception.reported').some(record => record.failure_category === 'database'));
    await waitFor(() => reports.some(({ report }) => report.transition?.state === 'incident'), 'Real 30-second supervisor cycle must raise an actionable incident');
    const incidentEvent = reports.find(({ report }) => report.transition?.state === 'incident');
    assert.equal(incidentEvent.report.transition.runbook, 'apollo-red');
    assert.equal(incidentEvent.report.transition.severity, 'page');
    // Never call --evaluate in this oracle: transition delivery belongs to the supervisor.
    const incident = runDeploymentCommand(fixture.descriptorFile, 'apollo:observe');
    assert.equal(incident.metrics.alert_active, true);
    stage = 'real-api-recovery';
    fixture.sql('ALTER TABLE observation_users_before_failure RENAME TO users;'); renamed = false;
    const repaired = await request('/api/apollo/v1/session/login', { method: 'POST', headers,
      body: JSON.stringify({ email: recipient, password }) });
    assert.equal(repaired.status, 200); assert.equal((await repaired.json()).data.authenticated, true);
    const summary = summarizeMetrics(incident.metrics);
    const slow = Object.values(incident.metrics.minutes).reduce((total, routes) => total +
      Object.values(routes).reduce((sum, sample) => sum + sample.requests - sample.histogram['1000'], 0), 0);
    const samples = Math.max(20, summary.errors * 20 + 20, slow * 20 + 20);
    assert.ok(samples <= 1000);
    for (let index = 0; index < samples; index++) {
      const response = await request('/api/apollo/v1/session'); assert.equal(response.status, 200); await response.json();
    }
    await waitFor(() => reports.some(({ report }) => report.transition?.state === 'recovered'), 'New real healthy traffic must produce supervisor recovery');
    const recoveredEvent = reports.find(({ report }) => report.transition?.state === 'recovered');
    assert.ok(recoveredEvent.observedAt > incidentEvent.observedAt);
    assert.equal(recoveredEvent.report.transition.runbook, 'apollo-red');
    assert.equal(runDeploymentCommand(fixture.descriptorFile, 'apollo:observe').metrics.alert_active, false);
    stage = 'private-connectivity-health';
    const beforeFailure = reports.length;
    fixture.sql('ALTER ROLE lifecycle_runtime NOLOGIN;'); disabled = true;
    await waitFor(() => reports.slice(beforeFailure).some(({ report }) => report.status === 'degraded'), 'Fresh private health connection must detect unavailable runtime login');
    fixture.sql('ALTER ROLE lifecycle_runtime LOGIN;'); disabled = false;
    const afterRepair = reports.length;
    await waitFor(() => reports.slice(afterRepair).some(({ report }) => report.status === 'healthy'), 'Private health must recover from repaired connectivity');
    assert.ok(reports.length >= 4);
    assert.ok(reports.some((entry, index) => index > 0 && entry.observedAt - reports[index - 1].observedAt >= 29000),
      'Actual supervisor uses the default thirty-second period, not a synthetic clock');
    for (const value of forbidden) assert.ok(!JSON.stringify(reports).includes(value));
    retained();
    stage = 'owned-teardown';
    signals.emit('SIGTERM'); await supervised;
    verifyRelease(run('git', ['rev-parse', 'HEAD'], { cwd: root }));
  } catch (error) {
    // A failed partial launch may never return its handles. The launcher reports
    // unverified retirement explicitly; absence of a handle is not proof of it.
    startupCleanupFailed = !deployment && ['deployment_stop_failed', 'child_stop_failed'].includes(error?.code);
    throw new Error(`Dedicated observation verification failed at ${stage}.`);
  } finally {
    await cleanupDedicatedFixture({
      restore: [() => { if (renamed) fixture.sql('ALTER TABLE observation_users_before_failure RENAME TO users;'); },
        () => { if (disabled) fixture.sql('ALTER ROLE lifecycle_runtime LOGIN;'); }],
      stopSupervisor: async () => { if (supervised) { signals.emit('SIGTERM'); await supervised; } },
      stopObserver: async () => { await observer?.stop(); },
      stopDeployment: async () => { await deployment?.stop(); },
      confirmClosed: async () => {
        assert.equal(startupCleanupFailed, false);
        if (!deployment) return;
        let timer;
        try {
          await Promise.race([Promise.all([deployment.server.exited, deployment.worker.exited]),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Owned close unavailable')), 3000); })]);
        } finally { clearTimeout(timer); }
      },
      closeMail: async () => { await mail?.close(); },
      closeDatabase: () => { fixture?.close(); },
      removeRuntime: () => {
        assert.equal(dirname(realpathSync(owned)), parent); assert.equal(realpathSync(owned), owned);
        rmSync(owned, { recursive: true });
      },
    });
  }
  console.log('Apollo dedicated observation lifecycle verified');
}
