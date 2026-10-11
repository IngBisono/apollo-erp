import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { sessionDiagnostic } from './diagnostic-record.mjs';
const record = () => ({ schema_version: 2, timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  event: 'api.completed', level: 'info', trace_id: randomUUID(), entry_point: 'api', outcome: 'success' });
test('accepts only the current correlated HTTP record and finite exception categories', () => {
  const control = record();
  assert.deepEqual(sessionDiagnostic(JSON.stringify(control)), control);
  const { outcome: _outcome, ...exception } = control;
  for (const failure_category of ['database', 'transport', 'runtime', 'application'])
    assert.equal(sessionDiagnostic(JSON.stringify({ ...exception, event: 'exception.reported', level: 'error', failure_category })).failure_category, failure_category);
});
test('fails closed for legacy, incoherent, private and malformed diagnostics', () => {
  for (const changes of [{ schema_version: 1 }, { trace_id: 'private@example.invalid' }, { entry_point: 'cli' },
    { timestamp: '2026-02-30T09:00:00Z' }, { timestamp: '2020-01-01T00:00:00Z' },
    { event: 'queue.attempt' }, { level: 'error' }, { outcome: 'failed' },
    { message: 'private@example.invalid' }, { failure_category: 'private' }])
    assert.throws(() => sessionDiagnostic(JSON.stringify({ ...record(), ...changes })));
  for (const input of ['not-json', 'null', '[]', '{}', 'x'.repeat(1025)]) assert.throws(() => sessionDiagnostic(input));
});
