import assert from 'node:assert/strict';
import test from 'node:test';
import { parseObservationReport } from '../../../scripts/platform/lifecycle/observation-report.mjs';

const report = () => ({ schema_version: 1, event: 'observation.health',
  trace_id: '85adb49c-a391-4b71-b14a-aea0c2ca87f2', entry_point: 'cli', status: 'healthy',
  metrics: { schema_version: 1, minutes: [], alert_active: false, alerts: [] }, transition: [] });
test('private observation report returns deeply immutable bounded technical state', () => {
  const parsed = parseObservationReport(JSON.stringify(report()), 0);
  assert.ok(Object.isFrozen(parsed) && Object.isFrozen(parsed.metrics) && Object.isFrozen(parsed.metrics.minutes));
  const degraded = { ...report(), status: 'degraded', metrics: null };
  assert.equal(parseObservationReport(JSON.stringify(degraded), 1).status, 'degraded');
});
test('private observer rejects secrets, unknown fields, raw exceptions and inconsistent exit status', () => {
  for (const mutate of [r => { r.password = 'private-secret'; }, r => { r.metrics.username = 'private-person'; },
    r => { r.trace_id = 'caller-controlled'; }, r => { r.entry_point = 'api'; },
    r => { r.transition = { event: 'observation.alert', state: 'incident', severity: 'page', runbook: 'untrusted-url' }; }]) {
    const value = report(); mutate(value);
    assert.throws(() => parseObservationReport(JSON.stringify(value), 0), error => error.code === 'observation_invalid' && !error.message.includes('private'));
  }
  assert.throws(() => parseObservationReport(JSON.stringify(report()), 1), { code: 'observation_invalid' });
  assert.throws(() => parseObservationReport('private-secret exception output', 1), { code: 'observation_invalid' });
  assert.throws(() => parseObservationReport(' '.repeat(300001), 0), { code: 'observation_invalid' });
});
test('known actionable alert transition is preserved, never a free-form notification', () => {
  const value = report(); value.transition = { event: 'observation.alert', state: 'incident', severity: 'page', runbook: 'apollo-red' };
  value.metrics.alert_active = true;
  value.metrics.alerts = [{ ...value.transition, timestamp: '2026-10-09T22:00:00Z' }];
  assert.equal(parseObservationReport(JSON.stringify(value), 0).transition.runbook, 'apollo-red');
});
