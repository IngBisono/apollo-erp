import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOwnerRecoveryReport, runOwnerRecovery, validateOwnerIntent } from '../../scripts/platform/owner-recovery.mjs';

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
