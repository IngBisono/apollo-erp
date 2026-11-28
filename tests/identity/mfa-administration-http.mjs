import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkMfaAdministration(client, users, password, fixture, restart, mail) {
  const mailCount = mail.messages.length;
  const target = users['mfa-admin-target'];
  const path = `/identity/users/${target.id}/mfa-recovery`;
  const authorizations = '/identity/mfa-recovery/authorizations';
  const adminUser = users['mfa-admin-approver'];
  const headers = { 'X-Apollo-Membership': adminUser.membership };
  const command = { operation_id: randomUUID(), user_id: target.id, expected_revision: 0,
    reason: 'Synthetic personal verification\nInternal reference', evidence_reference: 'SYNTHETIC-001' };
  const snapshot = user => JSON.parse(fixture('mfa-admin-state', user.id));
  const before = snapshot(target);
  assert.equal(before.secret, true); assert.equal(before.codes, true);
  const guest = client(); await guest.request();
  await guest.request(path, 'GET', undefined, 401, headers);
  await guest.request(authorizations, 'POST', command, 401, headers);
  await client().request(authorizations, 'POST', command, 419, headers);
  const admin = client();
  await admin.login(adminUser, { code: fixture('code', adminUser.id) });
  assert.deepEqual((await admin.request(path, 'GET', undefined, 200, headers)).data,
    { user_id: target.id, revision: 0, pending: false });
  assert.deepEqual(snapshot(target), before, 'Read cannot create state/audit/factors');
  for (const profile of ['reservations', 'operations', 'sales', 'finance']) {
    const actor = client(); const user = users[`mfa-negative-${profile}`];
    await actor.login(user, profile === 'finance' ? { code: fixture('code', user.id) } : {});
    const own = { 'X-Apollo-Membership': user.membership };
    await actor.request(path, 'GET', undefined, 403, own);
    await actor.request(authorizations, 'POST', command, 403, own);
  }
  fixture('clear-limits');
  await admin.request(path, 'GET', undefined, 403, { ...headers, Origin: 'https://attacker.invalid' });
  await admin.request(authorizations, 'POST', command, 403, { ...headers, Origin: 'https://attacker.invalid' });
  await admin.request(path, 'GET', undefined, 403);
  await admin.request(authorizations, 'POST', command, 403, { 'X-Apollo-Membership': target.membership });
  const branchUser = users['mfa-admin-branch']; const branch = client();
  await branch.login(branchUser, { code: fixture('code', branchUser.id) });
  await branch.request(path, 'GET', undefined, 403, { 'X-Apollo-Membership': branchUser.membership });
  await branch.request(authorizations, 'POST', command, 403, { 'X-Apollo-Membership': branchUser.membership });
  for (const user of [users['manage-foreign'], users.disabled, users.unassigned, { id: 2147483647 }]) {
    await admin.request(`/identity/users/${user.id}/mfa-recovery`, 'GET', undefined, 403, headers);
    await admin.request(authorizations, 'POST', { ...command, user_id: user.id }, 403, headers);
  }
  const shared = users['mfa-admin-shared'];
  for (const active of [true, false]) {
    fixture('mfa-admin-foreign', shared.id, { active });
    const sharedBefore = snapshot(shared);
    await admin.request(`/identity/users/${shared.id}/mfa-recovery`, 'GET', undefined, 403, headers);
    await admin.request(authorizations, 'POST', { ...command, user_id: shared.id }, 403, headers);
    assert.deepEqual(snapshot(shared), sharedBefore, 'Even inactive foreign history cannot be modified');
  }
  assert.deepEqual(snapshot(target), before, 'Rejected permissions cannot touch target');
  fixture('clear-limits');
  await admin.request(authorizations, 'POST', { ...command, user_id: adminUser.id }, 403, headers);
  for (const override of [{ reason: '' }, { evidence_reference: '' }, { evidence_reference: 'bad\nref' },
    { operation_id: 'not-uuid' }, { user_id: String(target.id) }, { expected_revision: '0' },
    { user_id: true }, { expected_revision: 0.5 }, { expected_revision: -1 }, { expected_revision: 2147483647 },
    { operator_id: 'operator-b' }, { actor_user_id: adminUser.id }, { reason: 'é'.repeat(1100) }, { reason: 'verified\u0000reference' }]) {
    await admin.request(authorizations, 'POST', { ...command, ...override }, 422, headers);
  }
  await admin.request(path + '?operator_id=operator-b', 'GET', undefined, 422, headers);
  assert.deepEqual(snapshot(target), before, 'Invalid input cannot revoke anything');
  fixture('clear-limits');
  const existing = client(); await existing.login(target, { recovery_code: target.recovery });
  const occupied = snapshot(target); assert.ok(occupied.sessions > 0);
  const rollback = users['mfa-admin-rollback']; const rollbackBefore = snapshot(rollback);
  fixture('mfa-admin-reject-grant', rollback.id);
  try {
    await admin.request(authorizations, 'POST', { ...command, operation_id: randomUUID(), user_id: rollback.id }, 500, headers);
    assert.deepEqual(snapshot(rollback), rollbackBefore, 'Audit failure rolls back factors, sessions and epoch');
  } finally { fixture('mfa-admin-restore-grant', rollback.id); }
  const escapedCommand = { ...command, reason: 'Verified\x01' + '\x01'.repeat(1990) + 'R' };
  assert.equal(Buffer.byteLength(escapedCommand.reason), 2000);
  assert.ok(Buffer.byteLength(JSON.stringify(escapedCommand)) > 4096, 'Contract-valid JSON exceeds the old test body limit');
  const receipt = (await admin.request(authorizations, 'POST', escapedCommand, 200, headers)).data;
  assert.match(receipt.authorization_token, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(receipt).sort(), ['authorization_token', 'expires_at', 'replayed', 'revision', 'user_id']);
  assert.equal(receipt.replayed, false); assert.equal(receipt.revision, 1);
  assert.ok(Date.parse(receipt.expires_at) > Date.now() + 590000);
  fixture('mfa-admin-grant', target.id, { token: receipt.authorization_token, actor: adminUser.id,
    membership: adminUser.membership, ...escapedCommand });
  const after = snapshot(target);
  assert.equal(after.pending, true); assert.equal(after.revision, 1);
  assert.equal(after.secret, false); assert.equal(after.codes, false); assert.equal(after.sessions, 0);
  assert.equal(after.memberships, occupied.memberships); assert.equal(after.password, occupied.password);
  assert.equal(after.grants, 1);
  await restart();
  await existing.request('/identity', 'GET', undefined, 401);
  await client().login(target, {}, 422);
  const enrollment = client(); await enrollment.request();
  await enrollment.request('/session/mfa/enroll', 'POST', { email: target.email, password }, 422);
  const replay = (await admin.request(authorizations, 'POST', escapedCommand, 200, headers)).data;
  assert.deepEqual(replay, { ...receipt, authorization_token: null, replayed: true });
  assert.deepEqual(snapshot(target), after, 'Replay has no second revocation or audit');
  for (const override of [{ reason: 'Other intent' }, { evidence_reference: 'OTHER' }, { user_id: rollback.id }]) {
    await admin.request(authorizations, 'POST', { ...escapedCommand, ...override }, 409, headers);
  }
  await admin.request(authorizations, 'POST', { ...escapedCommand, operation_id: randomUUID() }, 409, headers);
  assert.deepEqual((await admin.request(path, 'GET', undefined, 200, headers)).data,
    { user_id: target.id, revision: 1, pending: true });
  fixture('clear-limits');
  for (const state of ['disabled', 'shared-active', 'shared-inactive']) {
    if (state === 'disabled') fixture('mfa-admin-active', target.id, { active: false });
    else fixture('mfa-admin-foreign', target.id, { active: state === 'shared-active' });
    const changed = snapshot(target);
    try {
      await admin.request(path, 'GET', undefined, 403, headers);
      assert.deepEqual((await admin.request(authorizations, 'POST', escapedCommand, 200, headers)).data, replay,
        'An identical committed intent remains reconcilable without new authority over the changed target');
      await admin.request(authorizations, 'POST', { ...command, operation_id: randomUUID(), expected_revision: 1 }, 403, headers);
      assert.deepEqual(snapshot(target), changed, 'Metadata replay cannot revoke or modify changed target');
    } finally {
      if (state === 'disabled') fixture('mfa-admin-active', target.id, { active: true });
      else fixture('mfa-admin-unshare', target.id);
    }
  }
  const unchanged = snapshot(target);
  fixture('audit-branch', adminUser.id);
  try {
    await admin.request('/identity/memberships', 'GET', undefined, 200, headers);
    assert.equal((await admin.request('/identity/context', 'GET', undefined, 200, headers)).data.scope.branch_id, 'branch-a');
    await admin.request(authorizations, 'POST', escapedCommand, 403, headers);
  }
  finally { fixture('audit-full', adminUser.id); }
  fixture('mfa', adminUser.id);
  await admin.request(authorizations, 'POST', escapedCommand, 401, headers);
  assert.deepEqual(snapshot(target), unchanged, 'Replay requires the original approver current scope and valid canonical MFA proof');
  await mail.drain(); assert.equal(mail.messages.length, mailCount, 'Personal authorization never emails a token');
  console.log('Apollo MFA administration HTTP verified');
}
