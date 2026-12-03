import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workerFailureCode } from '../../../scripts/platform/lifecycle/worker.mjs';

test('only the binding-rejection exit code is reported as a distinct redacted failure', () => {
  assert.equal(workerFailureCode(3), 'worker_binding_rejected');
  for (const code of [0, 1, 2, 255, null, undefined]) assert.equal(workerFailureCode(code), 'worker_start_failed');
});
