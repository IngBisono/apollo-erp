import assert from 'node:assert/strict';
import { summarizeMetrics } from '../../scripts/observability/report.mjs';

export function recoveryWindow(metrics, now = Date.now()) {
  const summary = summarizeMetrics(metrics, now);
  const minute = Math.floor(now / 60000);
  let slow = 0;
  for (const [key, routes] of Object.entries(metrics.minutes)) {
    if (Number(key) < minute - 4 || Number(key) > minute) continue;
    for (const sample of Object.values(routes)) slow += sample.requests - sample.histogram['1000'];
  }
  return { requests: summary.requests, errors: summary.errors, slow };
}

export async function driveRecoveryTraffic({ snapshot, request, budget = 1000, now = Date.now }) {
  assert.ok(Number.isInteger(budget) && budget >= 20 && budget <= 1000);
  let window = recoveryWindow(await snapshot(), now());
  let sent = 0;
  let trace;
  while (sent < 20 || window.requests < 20 || window.errors * 20 >= window.requests || window.slow * 20 >= window.requests) {
    if (sent === budget) {
      throw Object.assign(new Error('New healthy traffic did not establish recovery.'),
        { code: 'recovery_unproven', sent, ...window });
    }
    // Re-read the actual five-minute window. Even successful requests may be
    // slow; a single batch calculated before they run cannot prove recovery.
    const needed = Math.max(20, 20 - window.requests, window.errors * 20 - window.requests + 1,
      window.slow * 20 - window.requests + 1);
    const samples = Math.min(100, needed, budget - sent);
    for (let index = 0; index < samples; index++) { trace = await request(); sent++; }
    window = recoveryWindow(await snapshot(), now());
  }
  return { sent, trace, window };
}
