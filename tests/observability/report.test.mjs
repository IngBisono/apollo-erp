import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeMetrics, validateMetrics, parseObservationReport } from '../../scripts/observability/report.mjs';
const now = Date.now(); const minute = String(Math.floor(now / 60000));
const sample = () => ({ requests: 20, errors: 2,
  histogram: { 50: 10, 100: 15, 250: 19, 500: 19, 1000: 19, 2500: 19, 5000: 19 }, over_5000: 1 });
const state = () => ({ schema_version: 1, minutes: { [minute]: { session_show: sample() } }, alert_active: false, alerts: [] });

test('catalog metrics aggregate without identifiers', () => {
  const record = state();
  record.minutes[minute].catalog = sample();
  assert.equal(summarizeMetrics(record).requests, 40);
  record.minutes[minute].catalog_places = sample();
  assert.throws(() => validateMetrics(record), /Invalid private observation record/);
});
test('RED reports bounded cumulative histograms rather than averages', () => {
  assert.deepEqual(summarizeMetrics(state(), now), { requests: 20, errors: 2, requests_per_second: 20 / 300,
    error_fraction: 0.1, p50_ms_upper_bound: '50', p95_ms_upper_bound: '250', p99_ms_upper_bound: '>5000', alert_active: false });
});
test('stale minutes and future samples cannot create a current alert summary', () => {
  assert.equal(summarizeMetrics(state(), now + 360000).requests, 0);
  assert.equal(summarizeMetrics(state(), now - 360000).requests, 0);
});
test('schema rejects arbitrary metric labels, PII, unbounded or inconsistent counts', () => {
  for (const mutate of [s => { s.minutes[minute]['private@example.invalid'] = sample(); },
    s => { s.minutes[minute].session_show.email = 'private@example.invalid'; },
    s => { s.minutes[minute].session_show.requests = Infinity; },
    s => { s.minutes[minute].session_show.histogram[100] = 9; },
    s => { s.minutes[minute].session_show.errors = 21; },
    s => { s.minutes[minute].session_show.over_5000 = 2; },
    s => { s.secret = 'private'; }]) {
    const changed = state(); mutate(changed);
    assert.throws(() => validateMetrics(changed), /^Error: Invalid private observation record\.$/);
  }
});
test('incident and recovered local alert records use a fixed actionable runbook', () => {
  const s = state();
  s.alerts = ['incident', 'recovered'].map(value => ({ event: 'observation.alert', state: value,
    severity: 'page', runbook: 'apollo-red', timestamp: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z') }));
  assert.equal(validateMetrics(s).alerts.length, 2);
  s.alerts[0].runbook = 'https://untrusted.invalid/token';
  assert.throws(() => validateMetrics(s));
});
test('minute and alert instants are canonical and the health contract rejects corrupt state', () => {
  assert.equal(validateMetrics(state()).minutes[minute].session_show.requests, 20);
  for (const key of [`0${minute}`, String(Number(minute) + 60), '9'.repeat(30), '-1']) {
    const s = state(); s.minutes = { [key]: { session_show: sample() } };
    assert.throws(() => validateMetrics(s));
  }
  for (const timestamp of ['2026-02-30T12:00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T12:60:00Z']) {
    const s = state(); s.alerts = [{ event: 'observation.alert', state: 'recovered', severity: 'page', runbook: 'apollo-red', timestamp }];
    assert.throws(() => validateMetrics(s));
  }
  const s = state(); s.alerts = [{ event: 'observation.alert', state: 'incident', severity: 'page', runbook: 'apollo-red',
    timestamp: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z') }];
  assert.throws(() => validateMetrics(s));
});
test('CLI report transition agrees with its atomically captured metric state', () => {
  const metrics = state();
  metrics.alert_active = true;
  const transition = { event: 'observation.alert', state: 'incident', severity: 'page', runbook: 'apollo-red' };
  metrics.alerts.push({ ...transition, timestamp: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z') });
  const report = { schema_version: 1, event: 'observation.health', trace_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    entry_point: 'cli', status: 'healthy', metrics, transition };
  assert.equal(parseObservationReport(`${JSON.stringify(report)}\n`).transition.state, 'incident');
  report.metrics.alert_active = false;
  assert.throws(() => parseObservationReport(JSON.stringify(report)));
  report.transition.state = 'recovered'; report.metrics.alerts[0].state = 'recovered';
  assert.equal(parseObservationReport(JSON.stringify(report)).metrics.alert_active, false);
  report.status = 'degraded'; report.metrics = null; report.transition = [];
  assert.equal(parseObservationReport(JSON.stringify(report)).status, 'degraded');
  assert.throws(() => parseObservationReport(`${JSON.stringify(report)}\n${JSON.stringify(report)}`));
  assert.throws(() => parseObservationReport(' '.repeat(307201)));
  report.password = 'private';
  assert.throws(() => parseObservationReport(JSON.stringify(report)));
});
