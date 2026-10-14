import assert from 'node:assert/strict';
import { test } from 'node:test';
import { driveRecoveryTraffic, recoveryWindow } from './recovery-traffic.mjs';

const now = Date.now();
const minute = String(Math.floor(now / 60000));
function metrics(requests, errors, slow, timestamp = minute) {
  return { schema_version: 1, minutes: { [timestamp]: { other: { requests, errors,
    histogram: { 50: requests - slow, 100: requests - slow, 250: requests - slow,
      500: requests - slow, 1000: requests - slow, 2500: requests, 5000: requests }, over_5000: 0 } } },
  alert_active: true, alerts: [] };
}

test('initial fixed batch cannot prove recovery if later traffic contains new slow samples', () => {
  const fixedBatch = 20 * 20 + 20;
  const observed = recoveryWindow(metrics(20 + fixedBatch, 20, 26), now);
  assert.ok(observed.slow * 20 >= observed.requests, 'Positive counterexample must remain an incident');
});

test('new slow samples require more healthy traffic, not changing counters or thresholds', async () => {
  let sent = 0;
  const result = await driveRecoveryTraffic({ now: () => now,
    snapshot: async () => metrics(20 + sent, 20, Math.min(sent, 26)),
    request: async () => { sent++; return `owned-trace-${sent}`; } });
  assert.ok(sent > 420 && sent <= 1000);
  assert.equal(result.sent, sent); assert.equal(result.trace, `owned-trace-${sent}`);
  assert.ok(result.window.requests > 20 && result.window.slow * 20 < result.window.requests);
  assert.ok(result.window.errors * 20 < result.window.requests);
});

test('persistent slowness cannot be labeled recovered and stops at its exact budget', async () => {
  let sent = 0;
  await assert.rejects(driveRecoveryTraffic({ budget: 100, now: () => now,
    snapshot: async () => metrics(20 + sent, 20, sent), request: async () => { sent++; } }), error => {
    assert.equal(error.code, 'recovery_unproven'); assert.equal(error.sent, 100);
    assert.equal(error.requests, 120); assert.equal(error.errors, 20); assert.equal(error.slow, 100);
    return true;
  });
  assert.equal(sent, 100);
});

test('expiry or existing healthy traffic still requires twenty real new successful requests', async () => {
  let sent = 0;
  const result = await driveRecoveryTraffic({ now: () => now,
    snapshot: async () => metrics(40 + sent, 0, 0), request: async () => { sent++; } });
  assert.equal(sent, 20); assert.equal(result.sent, 20);
  const expired = recoveryWindow(metrics(1000, 1000, 1000, String(Number(minute) - 5)), now);
  assert.deepEqual(expired, { requests: 0, errors: 0, slow: 0 });
});

test('no traffic after expiry cannot certify recovery', async () => {
  let sent = 0;
  await assert.rejects(driveRecoveryTraffic({ budget: 20, now: () => now,
    snapshot: async () => metrics(20, 20, 20, String(Number(minute) - 5)),
    request: async () => { sent++; } }), { code: 'recovery_unproven' });
  assert.equal(sent, 20);
});

test('a failed request propagates before a successful-traffic claim', async () => {
  let sent = 0;
  await assert.rejects(driveRecoveryTraffic({ now: () => now, snapshot: async () => metrics(20, 20, 0),
    request: async () => { if (++sent === 3) throw new Error('Synthetic request failed'); } }), /Synthetic request failed/);
  assert.equal(sent, 3);
});

test('malformed measurements and unbounded budgets fail closed', async () => {
  assert.throws(() => recoveryWindow(metrics(10, 11, 0), now));
  for (const budget of [0, 19, 1001, 20.5]) {
    await assert.rejects(driveRecoveryTraffic({ budget, snapshot: async () => metrics(20, 0, 0), request: async () => {} }));
  }
});
