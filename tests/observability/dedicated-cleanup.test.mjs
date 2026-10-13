import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanupDedicatedFixture } from './dedicated-cleanup.mjs';

function fixture({ restorationFails = false, observerFails = false, deploymentFails = false,
  supervisorFails = false, closeFails = false, mailFails = false } = {}) {
  const events = [];
  const step = (name, fails = false) => async () => {
    events.push(name); if (fails) throw new Error('SYNTHETIC-PRIVATE-CLEANUP');
  };
  return { events, actions: {
    restore: [step('restore-table', restorationFails), step('restore-login')],
    stopSupervisor: step('supervisor', supervisorFails), stopObserver: step('observer', observerFails),
    stopDeployment: step('deployment', deploymentFails), confirmClosed: step('confirmed-close', closeFails),
    closeMail: step('mail', mailFails), closeDatabase: step('database'), removeRuntime: step('runtime'),
  } };
}
const finiteFailure = error => {
  assert.equal(error.code, 'dedicated_cleanup_failed'); assert.equal(error.stack, undefined);
  assert.doesNotMatch(error.message, /SYNTHETIC/); return true;
};

test('restoration failure cannot skip owned teardown or turn into success', async () => {
  const f = fixture({ restorationFails: true });
  await assert.rejects(cleanupDedicatedFixture(f.actions), finiteFailure);
  assert.deepEqual(f.events, ['restore-table', 'restore-login', 'supervisor', 'observer',
    'deployment', 'confirmed-close', 'mail', 'database', 'runtime']);
});
for (const failure of ['observerFails', 'deploymentFails', 'closeFails']) {
  test(`${failure} preserves PostgreSQL, mail and runtime rather than deleting live resources`, async () => {
    const f = fixture({ [failure]: true });
    await assert.rejects(cleanupDedicatedFixture(f.actions), finiteFailure);
    assert.deepEqual(f.events, ['restore-table', 'restore-login', 'supervisor', 'observer', 'deployment', 'confirmed-close']);
  });
}
test('a rejected supervisor remains a failure even when independent closure allows safe disposal', async () => {
  const f = fixture({ supervisorFails: true });
  await assert.rejects(cleanupDedicatedFixture(f.actions), finiteFailure);
  assert.equal(f.events.at(-1), 'runtime');
});
test('a disposal failure still tries database retirement but preserves the runtime for reconciliation', async () => {
  const f = fixture({ mailFails: true });
  await assert.rejects(cleanupDedicatedFixture(f.actions), finiteFailure);
  assert.deepEqual(f.events.slice(-2), ['mail', 'database']);
  assert.ok(!f.events.includes('runtime'));
});
test('verified normal teardown disposes resources only after every process close', async () => {
  const f = fixture(); await cleanupDedicatedFixture(f.actions);
  assert.deepEqual(f.events, ['restore-table', 'restore-login', 'supervisor', 'observer',
    'deployment', 'confirmed-close', 'mail', 'database', 'runtime']);
});
