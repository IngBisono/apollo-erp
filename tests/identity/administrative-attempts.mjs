import { randomUUID } from 'node:crypto';

// Valid commands against a different, active synthetic account. A validation
// error or missing route cannot stand in for the expected authorization denial.
export function administrativeAttempts(target) {
  const membership = { operation_id: randomUUID(), user_id: target.id, profile: 'sales',
    package_version: 1, active: true, starts_at: new Date(Date.now() - 60000).toISOString().replace(/\.\d{3}Z$/, '+00:00'),
    expected_revision: 0, reason: 'Synthetic authorization matrix' };
  return [
    { path: '/identity/memberships', method: 'GET' },
    { path: `/identity/memberships/${target.membership}/history`, method: 'GET' },
    { path: '/identity/security-events', method: 'GET' },
    { path: `/identity/users/${target.id}/mfa-recovery`, method: 'GET' },
    { path: '/identity/memberships', method: 'POST', body: membership },
    { path: `/identity/memberships/${target.membership}`, method: 'PATCH',
      body: { ...membership, operation_id: randomUUID(), expected_revision: 1, active: false } },
    { path: '/identity/users/invite', method: 'POST', body: { operation_id: randomUUID(),
      name: 'Synthetic session user', email: `${randomUUID()}@example.invalid`, profile: 'sales',
      reason: 'Synthetic authorization matrix' } },
    { path: '/identity/mfa-recovery/authorizations', method: 'POST', body: { operation_id: randomUUID(),
      user_id: target.id, expected_revision: 0, reason: 'Synthetic personal verification',
      evidence_reference: 'SYNTHETIC-MATRIX' } },
  ];
}
