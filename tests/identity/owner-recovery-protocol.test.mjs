import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { php, root } from '../../scripts/core/runtime.mjs';
import { parseOwnerRecoveryReport, resolveOwnerRecoveryReport, runOwnerRecovery, validateOwnerIntent } from '../../scripts/platform/owner-recovery.mjs';

const intent = { operation_id: '77777777-7777-4777-8777-777777777777', user_id: 11, expected_revision: 0,
  personally_verified: true, reason: 'Synthetic owner recovery', evidence_reference: 'SYNTHETIC-OWNER' };
const report = { status: 'delivered', operation_id: intent.operation_id, user_id: 11, revision: 1, expires_at: '2026-10-24T12:30:00.123456Z' };
const denied = error => error?.message === 'Owner recovery unavailable.' && error.uncertain === false;
test('owner intents reject missing human confirmation and malformed flat data before dispatch', async () => {
  validateOwnerIntent('authorize', intent); validateOwnerIntent('cleanup', {});
  let read = false;
  const getter = { ...intent }; Object.defineProperty(getter, 'reason', { get() { read = true; return 'Synthetic'; } });
  for (const invalid of [null, [], 'text', getter, { ...intent, extra: true }, { ...intent, personally_verified: false },
    { ...intent, operation_id: '../private' }, { ...intent, user_id: 0 }, { ...intent, user_id: 2147483648 },
    { ...intent, expected_revision: -1 }, { ...intent, expected_revision: 1.5 }, { ...intent, expected_revision: 2147483647 },
    { ...intent, reason: ' padded' }, { ...intent, reason: '' }, { ...intent, reason: '\0' }, { ...intent, reason: 'x'.repeat(2001) },
    { ...intent, reason: '\ud800' }, { ...intent, evidence_reference: 'bad\nreference' }, { ...intent, evidence_reference: 'x'.repeat(201) }]) {
    assert.throws(() => validateOwnerIntent('authorize', invalid), denied);
    await assert.rejects(runOwnerRecovery('unused', 'unused', 'authorize', invalid), denied);
  }
  assert.equal(read, false);
  assert.throws(() => validateOwnerIntent('cleanup', []), denied);
  assert.throws(() => validateOwnerIntent('cleanup', { ...intent }), denied);
  assert.throws(() => validateOwnerIntent('unknown', {}), denied);
});

test('PHP returns redacted rejections through the executor protocol', t => {
  const entry = join(root, 'apps/apollo/owner-recovery.php');
  const env = { ...process.env };
  delete env.APOLLO_RUNTIME_CONTEXT;
  for (const [action, input, status, code, message] of [
    ['authorize', intent, 'rejected', 3, 'Owner recovery rejected before authorization was committed.'],
    ['cleanup', {}, 'cleanup_failed', 4, 'Owner recovery cleanup failed.'],
  ]) {
    const result = spawnSync(php, [entry, 'unused', action], { input: JSON.stringify(input), encoding: 'utf8', env, windowsHide: true });
    if (result.error?.code === 'ENOENT' && process.platform !== 'win32') {
      t.skip('PHP is absent in the Node-only protocol fixture');
      return;
    }
    assert.ok(!result.error && result.status === 0 && result.stderr === '');
    assert.deepEqual(JSON.parse(result.stdout), { status });
    assert.throws(() => resolveOwnerRecoveryReport(result.stdout, action, input), { exitCode: code, uncertain: false, message });
  }
});

test('the CLI requires reconciliation only for uncertain authorization', () => {
  assert.throws(() => resolveOwnerRecoveryReport('{"status":"rejected"}', 'authorize', intent), { exitCode: 3, uncertain: false });
  assert.throws(() => resolveOwnerRecoveryReport('{"status":"cleanup_failed"}', 'cleanup', {}), { exitCode: 4, uncertain: false });
  const uncertain = { exitCode: 2, uncertain: true, message: 'Owner recovery result uncertain; reconcile the same intention.' };
  for (const raw of ['{"status":"uncertain"}', '{"status":"rejected","extra":"synthetic-private"}', undefined]) {
    assert.throws(() => resolveOwnerRecoveryReport(raw, 'authorize', intent), uncertain);
  }
  assert.throws(() => resolveOwnerRecoveryReport(undefined, 'cleanup', {}), { exitCode: 4, uncertain: false });
  const cliCleanup = spawnSync(process.execPath, [join(root, 'scripts/platform/owner-recovery.mjs'), 'unused', 'unused', 'cleanup'],
    { input: '{}', encoding: 'utf8', windowsHide: true });
  assert.equal(cliCleanup.status, 4);
  assert.equal(cliCleanup.stdout, '');
  assert.equal(cliCleanup.stderr.trim(), 'Owner recovery cleanup failed.');
});
test('owner metadata is bound to the requested account, intention and revision', () => {
  assert.deepEqual(parseOwnerRecoveryReport(JSON.stringify(report), 'authorize', intent), report);
  assert.equal(parseOwnerRecoveryReport(JSON.stringify({ ...report, status: 'reconciled' }), 'authorize', intent).status, 'reconciled');
  assert.deepEqual(parseOwnerRecoveryReport('{"status":"cleaned","removed":0}', 'cleanup', {}), { status: 'cleaned', removed: 0 });
  for (const invalid of ['null', '[]', '{', 'x'.repeat(1025), JSON.stringify({ status: 'cleaned', removed: 0 }),
    ...[{ status: 'unknown' }, { operation_id: '88888888-8888-4888-8888-888888888888' }, { user_id: 12 }, { revision: 2 },
      { authorization_token: 'synthetic-canary' }, { expires_at: '2026-02-30T12:30:00.123456Z' }, { expires_at: '2026-10-24T12:30:00Z' }]
      .map(change => JSON.stringify({ ...report, ...change }))]) {
    assert.throws(() => parseOwnerRecoveryReport(invalid, 'authorize', intent), denied);
  }
  for (const invalid of [report, { status: 'cleaned', removed: -1 }, { status: 'cleaned', removed: 1025 }, { status: 'cleaned', removed: 0.1 }]) {
    assert.throws(() => parseOwnerRecoveryReport(JSON.stringify(invalid), 'cleanup', {}), denied);
  }
});
