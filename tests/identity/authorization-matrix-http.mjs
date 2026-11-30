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
  const authorization = adminAttempts.find(({ path }) => path === '/identity/mfa-recovery/authorizations');
  const { data: receipt } = await admin.request(authorization.path, authorization.method, authorization.body, 200, adminHeaders);
  assert.equal(receipt.user_id, target.id);
  assert.equal(receipt.revision, 1);
  fixture('clear-limits');
  console.log(`Apollo administrative authorization matrix HTTP verified: denials=${denied}`);
}
