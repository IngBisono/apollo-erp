import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { recoveryLink } from '../identity/smtp-sink.mjs';
import { runtimeReachable } from './fixture.mjs';

const rows = (installation, table) => Number(installation.sql(`SELECT count(*) FROM ${table}`));

async function runWorker(installation, complete, signal) {
  const worker = await installation.startWorker().catch(error => {
    throw new Error(`Own worker ${installation.suffix} failed to start`, { cause: error });
  });
  try {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (complete()) return;
      await delay(150, undefined, { signal });
    }
    assert.fail(`Worker ${installation.suffix} did not complete its synthetic delivery`);
  } finally {
    await worker.stop();
  }
}

export async function seedFailedQueues(pair, enqueue, signal) {
  for (const installation of pair) {
    await enqueue(installation, installation.users.queue);
    assert.equal(rows(installation, 'jobs'), 1);
    await runWorker(installation, () => rows(installation, 'failed_jobs') === 1, signal);
    assert.equal(rows(installation, 'jobs'), 0);
    assert.equal(installation.mail.messages.length, 0);
    assert.ok(installation.mail.rejected() > 0, 'Canonical job must have reached the failing SMTP peer');
    installation.mail.repair();
  }
}

async function withForeignConnection(local, foreign, check) {
  const environmentFile = join(local.runtime, 'environment', '.env.apollo');
  const originalEnvironment = readFileSync(environmentFile, 'utf8');
  const originalDescriptor = readFileSync(local.descriptorFile, 'utf8');
  const { port, role, password } = foreign.runtimeCredentials;
  // Use a reachable database and its valid runtime role so the worker must
  // reject the mismatched installation binding after connecting.
  const environment = originalEnvironment.replace(/^DB_(PORT|USERNAME|PASSWORD)=.*$/gm,
    (_, setting) => `DB_${setting}=${{ PORT: port, USERNAME: role, PASSWORD: password }[setting]}`);
  try {
    writeFileSync(environmentFile, environment);
    writeFileSync(local.descriptorFile, JSON.stringify({ ...local.descriptor, database_name: foreign.descriptor.database_name }));
    await check();
  } finally {
    writeFileSync(local.descriptorFile, originalDescriptor);
    writeFileSync(environmentFile, originalEnvironment);
  }
}

export async function checkQueueIsolation(pair, enqueue, signal) {
  const [a, b] = pair;
  const directions = [[a, b], [b, a]];
  const snapshot = installation => ({
    database: installation.digest({ strict: true }),
    mail: createHash('sha256').update(JSON.stringify(installation.mail.messages)).digest('hex'),
    rejected: installation.mail.rejected(),
  });
  for (const installation of pair) {
    assert.equal(rows(installation, 'jobs'), 1);
    assert.equal(rows(installation, 'failed_jobs'), 1);
    assert.equal(installation.mail.messages.length, 0);
  }
  for (const [local, foreign] of directions) {
    const before = pair.map(snapshot);
    await withForeignConnection(local, foreign, async () => {
      // The rewritten configuration really reaches the foreign database, so the
      // distinct redacted result below can only come from the binding check.
      assert.ok(runtimeReachable(foreign), 'Foreign database must be reachable with the rewritten connection');
      await assert.rejects(() => local.startWorker(), error => error.code === 'worker_binding_rejected' &&
        error.message === 'Apollo deployment lifecycle unavailable.' && error.stack === undefined);
    });
    assert.deepEqual(pair.map(snapshot), before, `Misconfigured worker ${local.suffix} changed installation state or mail`);
  }
  for (const [local, foreign] of directions) {
    // Keep an active job in the peer even after the first direction has delivered.
    if (local === b) await enqueue(foreign, foreign.users.enroll);
    assert.equal(rows(foreign, 'jobs'), 1);
    assert.equal(rows(foreign, 'failed_jobs'), 1);
    const before = snapshot(foreign);
    const failures = local.sql('SELECT to_jsonb(f) FROM failed_jobs f ORDER BY id');
    await runWorker(local, () => local.mail.messages.length === 1 && rows(local, 'jobs') === 0, signal);
    const [message] = local.mail.messages;
    assert.equal(local.mail.messages.length, 1);
    assert.equal(message.recipient, local.users.reset.email);
    local.resetLink = recoveryLink(message, local.origin);
    assert.equal(local.resetLink.email, local.users.reset.email);
    assert.ok(local.sql('SELECT to_jsonb(f) FROM failed_jobs f ORDER BY id') === failures,
      `Own worker ${local.suffix} changed earlier failed jobs`);
    assert.deepEqual(snapshot(foreign), before, `Worker ${local.suffix} changed foreign installation state or mail`);
  }
  console.log('Dedicated queue isolation verified');
}
