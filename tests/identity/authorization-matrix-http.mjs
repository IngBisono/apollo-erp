import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { administrativeAttempts } from './administrative-attempts.mjs';

export async function checkAuthorizationMatrix(client, users, fixture) {
  fixture('authorization-state-control');
  const administrator = users['manage-admin'];
  const target = users['manage-sales'];
  const admin = client();
  fixture('clear-limits');
  await admin.login(administrator, { code: fixture('code', administrator.id) });
  const adminHeaders = { 'X-Apollo-Membership': administrator.membership };
  const beforeReads = fixture('authorization-state');
  for (const { path, method } of administrativeAttempts(target).filter(attempt => attempt.method === 'GET')) {
    await admin.request(path, method, undefined, 200, adminHeaders);
  }
  assert.equal(fixture('authorization-state'), beforeReads, 'Administrative reads must not mutate canonical data');
  let denied = 0;
  for (const profile of ['reservations', 'operations', 'sales', 'finance']) {
    fixture('clear-limits');
    const user = users[`mfa-negative-${profile}`];
    const actor = client();
    await actor.login(user, profile === 'finance' ? { recovery_code: user.recovery } : {});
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
    for (const { path, method, body } of administrativeAttempts(target)) {
      for (const membership of [user.membership, administrator.membership]) {
        const result = await actor.request(path, method, body, 403,
          { 'X-Apollo-Membership': membership, 'X-Apollo-Operator': 'operator-b' });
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
  fixture('clear-limits');
  console.log(`Apollo administrative authorization matrix HTTP verified: denials=${denied}`);
}
