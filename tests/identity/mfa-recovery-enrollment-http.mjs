import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkMfaRecoveryEnrollment(client, users, password, fixture, restart, mail) {
  const target = users['mfa-admin-enrollment-target'];
  const approver = users['mfa-admin-enrollment-approver'];
  const mailCount = mail.messages.length;
  const admin = client(); await admin.login(approver, { code: fixture('code', approver.id) });
  const authorize = async (user, revision = 0) => (await admin.request('/identity/mfa-recovery/authorizations', 'POST', {
    operation_id: randomUUID(), user_id: user.id, expected_revision: revision,
    reason: 'Synthetic personal identity verification', evidence_reference: 'SYNTHETIC-ENROLLMENT',
  }, 200, { 'X-Apollo-Membership': approver.membership })).data;
  const start = '/session/mfa/recovery/start'; const confirm = '/session/mfa/recovery/confirm';
  const original = client(); await original.login(target, { recovery_code: target.recovery });
  const before = JSON.parse(fixture('mfa-admin-state', target.id));
  const receipt = await authorize(target);
  const protectedState = JSON.parse(fixture('mfa-admin-state', target.id));
  fixture('mfa-recovery-timebox', target.id);
  assert.deepEqual(JSON.parse(fixture('mfa-admin-state', target.id)), protectedState,
    'Timebox denial controls must not consume a grant or change canonical credentials');
  const actor = client(); await actor.request();
  const input = { email: target.email, password, authorization_token: receipt.authorization_token };
  await client().request(start, 'POST', input, 419);
  await actor.request(start, 'POST', input, 403, { Origin: 'https://attacker.invalid' });
  for (const override of [{ user_id: target.id }, { operator_id: 'operator-b' }, { password: [] },
    { authorization_token: 'invalid' }, { authorization_token: null }]) {
    await actor.request(start, 'POST', { ...input, ...override }, 422);
  }
  await actor.request(start + '?email=other@example.invalid', 'POST', input, 422);
  await actor.request('/session/mfa/recovery/start', 'POST', { email: target.email, password }, 422);
  await actor.request('/session/mfa/recovery/start', 'POST', { ...input, password: 'wrong' }, 422);
  await actor.request(start, 'POST', { ...input, authorization_token: 'a'.repeat(64) }, 422);
  await actor.request(start, 'POST', { ...input, email: 'unknown@example.invalid' }, 422);
  fixture('mfa-recovery-pending', target.id);
  fixture('clear-limits');
  const wrongTarget = users['mfa-admin-enrollment-token-other']; await authorize(wrongTarget);
  await actor.request(start, 'POST', { ...input, email: wrongTarget.email }, 422);
  fixture('mfa-recovery-pending', wrongTarget.id);
  for (const active of [true, false]) {
    fixture('mfa-admin-foreign', target.id, { active });
    try { await actor.request(start, 'POST', input, 422); }
    finally { fixture('mfa-admin-unshare', target.id); }
  }
  fixture('clear-limits');
  const fixed = actor.clone();
  const enrollment = (await actor.request('/session/mfa/recovery/start', 'POST', input)).data;
  assert.equal(enrollment.authenticated, false); assert.equal(enrollment.expires_in, 300);
  assert.match(enrollment.secret, /^[A-Z2-7]{16}$/);
  await original.request('/identity', 'GET', undefined, 401);
  await actor.request('/identity', 'GET', undefined, 401);
  await fixed.request(confirm, 'POST', { code: '123456' }, 419);
  const outsider = client(); await outsider.request();
  await outsider.request(confirm, 'POST', { code: '123456' }, 409);
  await outsider.request(start, 'POST', input, 422); // grant was spent by the other session.
  await actor.request(confirm, 'POST', { code: '123456', user_id: approver.id }, 422);
  const correct = fixture('mfa-recovery-code', target.id, { secret: enrollment.secret });
  await actor.request(confirm, 'POST', { code: correct === '000000' ? '111111' : '000000' }, 422);
  fixture('mfa-recovery-attempts', target.id, { attempts: 1 });
  fixture('mfa-recovery-pending', target.id);
  await restart();
  const code = fixture('mfa-recovery-code', target.id, { secret: enrollment.secret });
  const stale = actor.clone();
  const confirmed = (await actor.request('/session/mfa/recovery/confirm', 'POST', { code })).data;
  assert.equal(confirmed.authenticated, true); assert.equal(confirmed.recovery_codes.length, 8);
  assert.equal(new Set(confirmed.recovery_codes).size, 8);
  assert.equal((await actor.request('/identity')).data.user_id, target.id);
  await stale.request('/identity', 'GET', undefined, 401);
  const after = JSON.parse(fixture('mfa-admin-state', target.id));
  assert.equal(after.pending, false); assert.equal(after.revision, 2);
  assert.equal(after.password, before.password); assert.equal(after.memberships, before.memberships);
  fixture('mfa-recovery-storage', target.id, { secret: enrollment.secret, codes: confirmed.recovery_codes });
  await actor.request(confirm, 'POST', { code }, 409);
  await client().login(target, { recovery_code: target.recovery }, 422);
  await client().login(target, { recovery_code: confirmed.recovery_codes[0] });
  await client().login(target, { recovery_code: confirmed.recovery_codes[0] }, 422);
  fixture('clear-limits');
  for (const [suffix, change] of [['expire', 'mfa-recovery-expire-challenge'], ['password', 'password'],
    ['disabled', 'disable'], ['cancel', 'cancel'], ['shared', 'shared'], ['renew', 'renew']]) {
    const user = users[`mfa-admin-enrollment-${suffix}`];
    const grant = await authorize(user); const session = client(); await session.request();
    const challenge = (await session.request(start, 'POST', { email: user.email, password, authorization_token: grant.authorization_token })).data;
    const currentCode = fixture('mfa-recovery-code', user.id, { secret: challenge.secret });
    if (change === 'cancel') await session.request('/session/logout', 'POST');
    else if (change === 'shared') fixture('mfa-admin-foreign', user.id, { active: false });
    else if (change === 'renew') await authorize(user, 1);
    else fixture(change, user.id);
    await session.request(confirm, 'POST', { code: currentCode }, 409);
    fixture('mfa-recovery-pending', user.id);
    await session.request('/identity', 'GET', undefined, 401);
    fixture('clear-limits');
  }
  const rate = users['mfa-admin-enrollment-rate']; const grant = await authorize(rate);
  const limited = client(); await limited.request();
  fixture('mfa-recovery-expire-grant', rate.id);
  const startInput = { email: rate.email, password, authorization_token: grant.authorization_token };
  for (let i = 0; i < 5; i++) await limited.request(start, 'POST', startInput, 422, { 'X-Forwarded-For': `192.0.2.${i + 1}` });
  await restart();
  await limited.request(start, 'POST', startInput, 429, { 'X-Forwarded-For': '192.0.2.100' });
  fixture('clear-limits');
  const newGrant = await authorize(rate, 1);
  const challenge = (await limited.request(start, 'POST', { ...startInput, authorization_token: newGrant.authorization_token })).data;
  const rateCode = fixture('mfa-recovery-code', rate.id, { secret: challenge.secret });
  for (let i = 0; i < 5; i++) await limited.request(confirm, 'POST', { code: rateCode === '000000' ? '111111' : '000000' }, 422);
  await restart();
  await limited.request(confirm, 'POST', { code: rateCode }, 409);
  fixture('mfa-recovery-attempts', rate.id, { attempts: 5 });
  fixture('mfa-recovery-pending', rate.id);
  fixture('clear-limits');
  const rollback = users['mfa-admin-enrollment-rollback']; const rollbackGrant = await authorize(rollback);
  const pending = client(); await pending.request();
  const rollbackChallenge = (await pending.request(start, 'POST', { email: rollback.email, password, authorization_token: rollbackGrant.authorization_token })).data;
  const rollbackBefore = JSON.parse(fixture('mfa-admin-state', rollback.id));
  const rollbackCode = fixture('mfa-recovery-code', rollback.id, { secret: rollbackChallenge.secret });
  fixture('audit-fail', rollback.id);
  try { await pending.request(confirm, 'POST', { code: rollbackCode }, 500); }
  finally { fixture('audit-restore', rollback.id); }
  assert.deepEqual(JSON.parse(fixture('mfa-admin-state', rollback.id)), rollbackBefore);
  fixture('mfa-recovery-pending', rollback.id);
  await pending.request('/identity', 'GET', undefined, 401);
  await mail.drain(); assert.equal(mail.messages.length, mailCount, 'No email bypass for lost-all-factor recovery');
  console.log('Apollo MFA recovery enrollment HTTP verified');
}
