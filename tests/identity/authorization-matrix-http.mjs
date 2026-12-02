import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { administrativeAttempts } from './administrative-attempts.mjs';

export async function checkAuthorizationMatrix(client, users, fixture) {
  fixture('authorization-state-control');
  const administrator = users['manage-admin'];
  const target = users['mfa-admin-matrix-target'];
  const admin = client();
  fixture('clear-limits');
  await admin.login(administrator, { code: fixture('code', administrator.id) });
  const adminHeaders = { 'X-Apollo-Membership': administrator.membership };
  const override = { ...adminHeaders, 'X-Apollo-Operator': 'operator-b' };
  const adminAttempts = administrativeAttempts(target, 'administrator');
  const beforeReads = fixture('authorization-state');
  for (const { path, method } of adminAttempts.filter(attempt => attempt.method === 'GET')) {
    const baseline = await admin.request(path, method, undefined, 200, adminHeaders);
    assert.deepEqual(await admin.request(path, method, undefined, 200, override), baseline,
      `Operator override must preserve the authorized result for ${method} ${path}`);
  }
  assert.equal(fixture('authorization-state'), beforeReads, 'Administrative reads must not mutate canonical data');
  let denied = 0;
  for (const profile of ['reservations', 'operations', 'sales', 'finance']) {
    fixture('clear-limits');
    const user = users[`mfa-negative-${profile}`];
    const actor = client();
    await actor.login(user, { code: fixture('code', user.id) });
    let additional;
    const grant = { operation_id: randomUUID(), user_id: user.id, profile: 'administrator', package_version: 1,
      active: true, starts_at: new Date(Date.now() - 60000).toISOString().replace(/\.\d{3}Z$/, '+00:00'),
      expected_revision: 0, reason: 'Synthetic explicit context control' };
    if (profile === 'finance') {
      additional = (await admin.request('/identity/memberships', 'POST', grant, 200, adminHeaders)).data;
      const elevated = { 'X-Apollo-Membership': additional.id };
      assert.equal((await actor.request('/identity/context', 'GET', undefined, 200, elevated)).data.profile, 'administrator');
      await actor.request('/identity/memberships', 'GET', undefined, 200, elevated);
    }
    const selected = (await actor.request('/identity/context', 'GET', undefined, 200,
      { 'X-Apollo-Membership': user.membership })).data;
    assert.equal(selected.profile, profile);
    const before = fixture('authorization-state');
    for (const { path, method, body } of administrativeAttempts(target, profile)) {
      for (const membership of [user.membership, administrator.membership]) {
        const result = await actor.request(path, method, body, 403, { 'X-Apollo-Membership': membership });
        assert.equal(result.error.code, 'access_denied');
        denied++;
      }
    }
    assert.equal(fixture('authorization-state'), before,
      `Denied ${profile} reads and writes must preserve users, memberships, factors, grants, journal, tokens and jobs`);
    await actor.request('/identity/context', 'GET', undefined, 200, { 'X-Apollo-Membership': user.membership });
    if (additional) {
      await admin.request(`/identity/memberships/${additional.id}`, 'PATCH', { ...grant,
        operation_id: randomUUID(), expected_revision: 1, active: false }, 200, adminHeaders);
    }
  }
  assert.equal(denied, 64, 'Four profiles, eight administrative operations, own and forged memberships');

  // Temporary technical support has only its own diagnostics scope: no administrative,
  // commercial or financial operation, with its own grant or a forged administrator grant.
  fixture('clear-limits');
  const technician = users['mfa-negative-technical-support'];
  const support = client();
  await support.login(technician, { code: fixture('code', technician.id) });
  const supportScope = (await support.request('/identity/support')).data;
  assert.equal(supportScope.user_id, technician.id);
  assert.deepEqual(supportScope.memberships.map(item => [item.id, item.profile, item.capabilities]),
    [[technician.membership, 'technical-support', ['technical.diagnostics.view']]]);
  const supportBefore = fixture('authorization-state');
  let supportDenied = 0;
  // The ordinary administrative commands only accept business profiles, so they request a
  // valid business grant; the support-specific routes are exercised in temporary-support-http.
  for (const { path, method, body } of administrativeAttempts(target, 'reservations')) {
    for (const membership of [technician.membership, administrator.membership]) {
      const result = await support.request(path, method, body, 403, { 'X-Apollo-Membership': membership });
      assert.equal(result.error.code, 'access_denied');
      supportDenied++;
    }
  }
  for (const area of ['reservations', 'operations', 'sales', 'finance', 'administration']) {
    await support.request(`/identity/areas/${area}`, 'GET', undefined, 403, { 'X-Apollo-Membership': technician.membership });
    supportDenied++;
  }
  assert.equal(supportDenied, 21, 'Eight operations twice plus five authorized areas');
  assert.equal(fixture('authorization-state'), supportBefore,
    'Denied technical support reads and writes must preserve canonical data');
  denied += supportDenied;
  const operatorState = operator => fixture('authorization-state', operator);
  async function writeWithOverride({ path, method, body }) {
    const beforeOwn = operatorState('operator-a');
    const beforeForeign = operatorState('operator-b');
    const { data } = await admin.request(path, method, body, 200, override);
    assert.notEqual(operatorState('operator-a'), beforeOwn,
      `The authorized write must be persisted in the configured operator for ${method} ${path}`);
    assert.deepEqual(operatorState('operator-b'), beforeForeign,
      `The foreign operator must preserve memberships, audit records and recovery grants for ${method} ${path}`);
    return data;
  }

  async function checkMembershipHistory(membership) {
    assert.equal(membership.operator_id, 'operator-a');
    const history = await admin.request(`/identity/memberships/${membership.id}/history`, 'GET', undefined, 200, adminHeaders);
    assert.deepEqual(history.data[0].after, membership, 'The configured operator must record the membership write');
  }

  const write = adminAttempts.find(({ path, method }) => path === '/identity/memberships' && method === 'POST');
  const membership = await writeWithOverride(write);
  assert.equal(membership.id, write.body.operation_id);
  await checkMembershipHistory(membership);

  const authorization = adminAttempts.find(({ path }) => path === '/identity/mfa-recovery/authorizations');
  const receipt = await writeWithOverride(authorization);
  assert.equal(receipt.user_id, target.id);
  assert.equal(receipt.revision, 1);
  fixture('authorization-grant-operator', authorization.body.operation_id);

  const revision = adminAttempts.find(({ method }) => method === 'PATCH');
  const revised = await writeWithOverride(revision);
  assert.equal(revised.id, target.membership);
  assert.equal(revised.revision, revision.body.expected_revision + 1);
  assert.equal(revised.active, false);
  await checkMembershipHistory(revised);

  const invitation = adminAttempts.find(({ path }) => path === '/identity/users/invite');
  const invited = await writeWithOverride(invitation);
  assert.equal(invited.id, invitation.body.operation_id);
  await checkMembershipHistory(invited);
  fixture('clear-limits');
  console.log(`Apollo administrative authorization matrix HTTP verified: denials=${denied}`);
}
