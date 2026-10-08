import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkMembershipQueries(client, admin, seller, users, headers, targetId) {
  const snapshotKeys = ['active', 'additional_package', 'branch_id', 'ends_at', 'id', 'operator_id',
    'package_version', 'profile', 'revision', 'starts_at', 'user_id'];
  const guest = client();
  await guest.request('/identity/memberships', 'GET', undefined, 401, headers);
  await guest.request(`/identity/memberships/${targetId}/history`, 'GET', undefined, 401, headers);
  for (const path of ['/identity/memberships', `/identity/memberships/${targetId}/history`]) {
    await seller.request(path, 'GET', undefined, 403, { 'X-Apollo-Membership': users['manage-sales'].membership });
    await admin.request(path, 'GET', undefined, 403);
    await admin.request(path, 'GET', undefined, 403, { 'X-Apollo-Membership': users['manage-reservations'].membership });
    await admin.request(path, 'GET', undefined, 403, { ...headers, Origin: 'https://attacker.invalid' });
    for (const query of ['page=0', 'page=-1', 'page=1001', 'page=1.5', 'page=01', 'page[]=1',
      'page=1e2', 'page=', 'operator_id=operator-b', 'branch_id=other-branch', 'per_page=100000']) {
      await admin.request(`${path}?${query}`, 'GET', undefined, 422, headers);
    }
  }
  const first = await admin.request('/identity/memberships', 'GET', undefined, 200, headers);
  assert.deepEqual(Object.keys(first).sort(), ['data', 'has_more', 'page']);
  assert.equal(first.page, 1); assert.ok(first.data.length <= 25);
  assert.deepEqual(await admin.request('/identity/memberships?page=1', 'GET', undefined, 200,
    { ...headers, 'X-Apollo-Operator': 'operator-b' }), first);
  const ids = new Set();
  let page = first;
  do {
    for (const row of page.data) {
      assert.equal(row.operator_id, 'operator-a');
      assert.notEqual(row.user_id, users['manage-foreign'].id);
      assert.deepEqual(Object.keys(row.user).sort(), ['active', 'email', 'name']);
      assert.deepEqual(Object.keys(row).sort(), [...snapshotKeys, 'user'].sort());
      assert.equal(row.user.name, 'Synthetic session user');
      assert.ok(row.user.email.endsWith('@example.invalid'));
      assert.ok(!ids.has(row.id)); ids.add(row.id);
      assert.doesNotMatch(JSON.stringify(row), /password|app_authentication|remember_token|fingerprint/);
    }
    if (!page.has_more) break;
    assert.ok(page.page < 10, 'Synthetic directory must not paginate forever');
    page = await admin.request(`/identity/memberships?page=${page.page + 1}`, 'GET', undefined, 200, headers);
  } while (true);
  assert.ok(ids.has(targetId) && ids.has(users['manage-admin'].membership), 'Directory includes revoked target and the current administrator');
  assert.deepEqual(await admin.request('/identity/memberships?page=1000', 'GET', undefined, 200, headers),
    { data: [], page: 1000, has_more: false });
  const history = await admin.request(`/identity/memberships/${targetId}/history`, 'GET', undefined, 200, headers);
  assert.equal(history.data.length, 3); assert.equal(history.has_more, false);
  assert.deepEqual(history.data.map(x => x.after.revision), [3, 2, 1]);
  assert.equal(history.data[0].after.active, false);
  assert.equal(history.data[2].before, null);
  for (const event of history.data) {
    assert.equal(event.actor_user_id, users['manage-admin'].id);
    assert.match(event.occurred_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$/);
    assert.ok(Number.isFinite(Date.parse(event.occurred_at)), 'History instant must be parseable');
    // A legitimate reason may mention the word "password"; check fields, not prose.
    assert.deepEqual(Object.keys(event).sort(), ['actor_membership_id', 'actor_user_id', 'after', 'before',
      'occurred_at', 'operation_id', 'reason']);
    assert.deepEqual(Object.keys(event.after).sort(), snapshotKeys);
    if (event.before !== null) assert.deepEqual(Object.keys(event.before).sort(), snapshotKeys);
  }
  const foreign = await admin.request(`/identity/memberships/${users['manage-foreign'].membership}/history`, 'GET', undefined, 403, headers);
  const missing = await admin.request(`/identity/memberships/${randomUUID()}/history`, 'GET', undefined, 403, headers);
  assert.deepEqual(foreign, missing);
  await admin.request(`/identity/memberships/${'-'.repeat(36)}/history`, 'GET', undefined, 403, headers);
  const unaudited = await admin.request(`/identity/memberships/${users['manage-reservations'].membership}/history`, 'GET', undefined, 200, headers);
  assert.deepEqual(unaudited, { data: [], page: 1, has_more: false });
  console.log('Apollo membership queries HTTP verified');
}
