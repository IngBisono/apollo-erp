import assert from 'node:assert/strict';

export async function checkSecurityEvents(client, admin, seller, users, headers, fixture, base) {
  const path = '/identity/security-events';
  await client().request(path, 'GET', undefined, 401, headers);
  await seller.request(path, 'GET', undefined, 403, { 'X-Apollo-Membership': users['manage-sales'].membership });
  await admin.request(path, 'GET', undefined, 403);
  await admin.request(path, 'GET', undefined, 403, { 'X-Apollo-Membership': users['manage-foreign'].membership });
  await admin.request(path, 'GET', undefined, 403, { ...headers, Origin: 'https://attacker.invalid' });
  for (const query of ['page=0', 'page=-1', 'page=1001', 'page=01', 'page=1.5', 'page=1e2', 'page=',
    'page[]=1', 'operator_id=operator-b', 'branch_id=branch-a', 'per_page=100000', 'user_id=1']) {
    await admin.request(`${path}?${query}`, 'GET', undefined, 422, headers);
  }
  fixture('security-events', users['manage-admin'].id);
  const first = await admin.request(path, 'GET', undefined, 200, headers);
  assert.deepEqual(Object.keys(first).sort(), ['data', 'has_more', 'page']);
  assert.equal(first.page, 1); assert.equal(first.data.length, 25); assert.equal(first.has_more, true);
  assert.deepEqual(await admin.request(`${path}?page=1`, 'GET', undefined, 200,
    { ...headers, 'X-Apollo-Operator': 'operator-b' }), first);
  const seen = new Set(); let adminEvents = 0; let page = first;
  do {
    assert.ok(page.data.length <= 25);
    for (const event of page.data) {
      assert.deepEqual(Object.keys(event).sort(), ['event', 'id', 'occurred_at', 'user_id']);
      assert.ok(!seen.has(event.id)); seen.add(event.id);
      assert.ok(['mfa_enrolled', 'password_reset'].includes(event.event), 'Foreign journal positive control cannot be projected');
      assert.equal(typeof event.user_id, 'number');
      assert.match(event.occurred_at, /T[0-9:]+\+00:00$/);
      if (event.user_id === users['manage-admin'].id) adminEvents++;
    }
    if (!page.has_more) break;
    assert.ok(page.page < 10, 'Synthetic event pages must terminate');
    page = await admin.request(`${path}?page=${page.page + 1}`, 'GET', undefined, 200, headers);
  } while (true);
  assert.equal(adminEvents, 32);
  assert.deepEqual(await admin.request(`${path}?page=1000`, 'GET', undefined, 200, headers),
    { data: [], page: 1000, has_more: false });
  // The router registers GET/HEAD only: method rejection occurs before session middleware.
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const response = await fetch(`${base}/api/apollo/v1${path}`, { method, headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, 405);
  }
  fixture('audit-branch', users['manage-admin'].id);
  await admin.request(path, 'GET', undefined, 403, headers);
  fixture('audit-full', users['manage-admin'].id);
  assert.deepEqual(await admin.request(path, 'GET', undefined, 200, headers), first);
  fixture('membership', users['manage-admin'].id);
  await admin.request(path, 'GET', undefined, 401, headers);
  console.log('Apollo security event queries HTTP verified');
}
