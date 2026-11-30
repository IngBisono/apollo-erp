import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { checkMembershipQueries } from './queries-http.mjs';
import { checkUserOnboarding } from './onboarding-http.mjs';
import { checkSecurityEvents } from './security-events-http.mjs';
import { checkAuthorizationMatrix } from './authorization-matrix-http.mjs';

export async function checkMembershipAdministration(client, users, fixture, mail, base, password) {
  await checkAuthorizationMatrix(client, users, fixture);
  const admin = client();
  await admin.login(users['manage-admin'], { recovery_code: users['manage-admin'].recovery });
  const headers = { 'X-Apollo-Membership': users['manage-admin'].membership };
  const target = client(); await target.login(users['manage-reservations']);
  const seller = client(); await seller.login(users['manage-sales']);
  const grant = { operation_id: randomUUID(), user_id: users['manage-reservations'].id,
    profile: 'reservations', package_version: 1, additional_package: 'reservation-payments:v1',
    active: true, starts_at: new Date(Date.now() - 60000).toISOString().replace(/\.\d{3}Z$/, '+00:00'),
    expected_revision: 0, reason: 'Synthetic temporary coverage',
    ends_at: new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, '+00:00') };
  const guest = client();
  await guest.request('/identity/memberships', 'POST', grant, 419, headers);
  await guest.request();
  await guest.request('/identity/memberships', 'POST', grant, 401, headers);
  await admin.request('/identity/memberships', 'POST', grant, 403, { ...headers, Origin: 'https://attacker.invalid' });
  await seller.request('/identity/memberships', 'POST', grant, 403, { 'X-Apollo-Membership': users['manage-sales'].membership });
  await admin.request('/identity/memberships', 'POST', { ...grant, user_id: users['manage-admin'].id }, 403, headers);
  await admin.request('/identity/memberships', 'POST', { ...grant, user_id: users['manage-foreign'].id }, 403, headers);
  await admin.request('/identity/memberships', 'POST', grant, 403, { 'X-Apollo-Membership': users['manage-reservations'].membership });
  for (const overrides of [{ reason: '' }, { profile: 'super_admin' }, { package_version: 2 },
    { operator_id: 'operator-b' }, { expected_revision: 1 }, { starts_at: 'tomorrow' },
    { additional_package: 'finance-refunds:v1' }]) {
    await admin.request('/identity/memberships', 'POST', { ...grant, ...overrides }, 422, headers);
  }
  await admin.request('/identity/memberships', 'POST', { ...grant, profile: 'sales' }, 422, headers);
  const created = (await admin.request('/identity/memberships', 'POST', grant, 200, headers)).data;
  assert.equal(created.id, grant.operation_id); assert.equal(created.revision, 1);
  assert.equal(created.additional_package, 'reservation-payments:v1');
  assert.deepEqual((await admin.request('/identity/memberships', 'POST', grant, 200, headers)).data, created);
  await admin.request('/identity/memberships', 'POST', { ...grant, reason: 'Altered replay' }, 409, headers);
  // Adding financial authority invalidates a pre-MFA session, not just a hidden button.
  await target.request('/identity', 'GET', undefined, 401);
  assert.equal((await target.login(users['manage-reservations'], {}, 409)).error.code, 'mfa_enrollment_required');
  await target.request('/identity/context', 'GET', undefined, 401, { 'X-Apollo-Membership': created.id });
  const removed = { ...grant, operation_id: randomUUID(), expected_revision: 1, additional_package: null,
    reason: 'Remove financial package without resetting password or MFA' };
  assert.equal((await admin.request(`/identity/memberships/${created.id}`, 'PATCH', removed, 200, headers)).data.revision, 2);
  await admin.request(`/identity/memberships/${created.id}`, 'PATCH', { ...removed, operation_id: randomUUID() }, 409, headers);
  await target.login(users['manage-reservations']);
  const context = (await target.request('/identity/context', 'GET', undefined, 200, { 'X-Apollo-Membership': created.id })).data;
  assert.ok(!context.capabilities.includes('reservations.collect_payment'));
  assert.equal(context.revision, 2);
  const revoke = { ...removed, operation_id: randomUUID(), expected_revision: 2, active: false, reason: 'End temporary coverage' };
  assert.equal((await admin.request(`/identity/memberships/${created.id}`, 'PATCH', revoke, 200, headers)).data.active, false);
  await target.request('/identity/context', 'GET', undefined, 403, { 'X-Apollo-Membership': created.id });
  await target.request('/identity/context', 'GET', undefined, 200, { 'X-Apollo-Membership': users['manage-reservations'].membership });
  // Revoking one context never removes another valid membership or modifies a password.
  assert.equal((await target.request('/identity')).data.memberships.length, 1);
  const verified = client();
  await verified.login(users['manage-mfa'], { recovery_code: users['manage-mfa'].recovery });
  const financialGrant = { ...grant, operation_id: randomUUID(), user_id: users['manage-mfa'].id };
  const granted = (await admin.request('/identity/memberships', 'POST', financialGrant, 200, headers)).data;
  const paymentContext = (await verified.request('/identity/context', 'GET', undefined, 200, { 'X-Apollo-Membership': granted.id })).data;
  assert.ok(paymentContext.capabilities.includes('reservations.collect_payment'));
  assert.ok(!paymentContext.capabilities.includes('finance.refund'));
  await checkMembershipQueries(client, admin, seller, users, headers, created.id);
  await checkUserOnboarding(client, admin, seller, users, headers, fixture, mail, base, password);
  await checkSecurityEvents(client, admin, seller, users, headers, fixture, base);
  console.log('Apollo membership administration HTTP verified');
}
