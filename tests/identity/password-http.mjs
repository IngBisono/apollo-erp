import assert from 'node:assert/strict';
import { recoveryLink } from './smtp-sink.mjs';

export async function checkPasswordRecovery(client, users, password, fixture, restart, mail, base) {
  fixture('password-transport');
  const state = user => JSON.parse(fixture('password-state', user.id));
  async function request(user) {
    const actor = client(); await actor.request();
    const value = await actor.request('/session/password/request', 'POST', { email: user.email }, 202);
    assert.deepEqual(value, { data: { status: 'reset_link_requested' } });
    return actor;
  }
  async function link(user) {
    await request(user); fixture('password-storage', user.id); await mail.drain();
    const result = state(user);
    assert.equal(result.failed_jobs, 0, `Queued mail failed: ${result.failure_classes.join(', ')}`);
    assert.equal(result.jobs, 0, 'Mail worker must drain owned queue');
    const message = mail.messages.findLast(item => item.recipient === user.email);
    assert.ok(message, 'Separate queue worker must deliver requested mail');
    const value = recoveryLink(message, base); assert.equal(value.email, user.email);
    return value;
  }
  const newPassword = password.slice(0, 48) + '-new';
  async function reset(actor, value, status = 200, extra = {}) {
    await actor.request();
    return actor.request('/session/password/reset', 'POST', { ...value, password: newPassword,
      password_confirmation: newPassword, ...extra }, status);
  }
  const subject = users['reset-success'];
  await client().request('/session/password/request', 'POST', { email: subject.email }, 419);
  const guest = client(); await guest.request();
  await guest.request('/session/password/request', 'POST', { email: subject.email }, 403, { Origin: 'https://attacker.invalid' });
  for (const body of [{ email: [] }, { email: subject.email, operator_id: 'operator-b' }, { email: subject.email, return_url: 'https://attacker.invalid' }]) {
    await guest.request('/session/password/request', 'POST', body, 422);
  }
  const baseline = state(subject);
  for (const user of [users.disabled, users.unassigned, users['enroll-other-operator'], { email: 'nonexistent@example.invalid' }]) await request(user);
  await mail.drain(); assert.equal(mail.messages.length, 0);
  assert.deepEqual(state(subject), baseline);
  const holder = client(); await holder.login(subject); const second = client(); await second.login(subject);
  const value = await link(subject);
  const pending = state(subject); assert.equal(pending.password, baseline.password);
  const count = mail.messages.length;
  await request(subject); await mail.drain(); assert.equal(mail.messages.length, count, 'Canonical resend throttle prevents duplicate mail');
  await reset(guest, value, 422, { password_confirmation: 'different' });
  await reset(guest, value, 422, { password: 'short', password_confirmation: 'short' });
  await reset(guest, value, 422, { password: 'é'.repeat(40), password_confirmation: 'é'.repeat(40) });
  await reset(guest, value, 422, { token: '0'.repeat(64) });
  assert.equal(state(subject).password, baseline.password);
  // Separate counters were tested below; this phase has deliberately exhausted
  // malformed/invalid submissions, so reset the disposable cache only now.
  fixture('clear-limits');
  await reset(guest, value);
  const changed = state(subject);
  assert.notEqual(changed.password, baseline.password); assert.equal(changed.mfa, baseline.mfa);
  assert.equal(changed.memberships, baseline.memberships); assert.equal(changed.token, false); assert.equal(changed.events, 1);
  await guest.request('/identity', 'GET', undefined, 401);
  await holder.request('/identity', 'GET', undefined, 401); await second.request('/identity', 'GET', undefined, 401);
  await reset(client(), value, 422);
  await client().login(subject, {}, 422);
  await client().login(subject, { password: newPassword });
  await mail.drain(); assert.equal(state(subject).failed_jobs, 0);
  const notice = mail.messages.findLast(item => item.recipient === subject.email);
  assert.ok(notice && !notice.body.includes(value.token) && !notice.body.includes(newPassword), 'Confirmation contains no credentials');

  const finance = users['reset-finance']; const financeBefore = state(finance);
  const financeLink = await link(finance); await reset(client(), financeLink);
  assert.equal(state(finance).mfa, financeBefore.mfa); assert.equal(state(finance).memberships, financeBefore.memberships);
  assert.equal((await client().login(finance, { password: newPassword }, 422)).error.code, 'mfa_required');
  await client().login(finance, { password: newPassword, recovery_code: finance.recovery });
  await client().login(finance, { password: newPassword, recovery_code: finance.recovery }, 422);

  fixture('clear-limits'); await mail.drain();
  const literal = users['reset-literal']; const literalLink = await link(literal);
  const hashShapedPassword = fixture('password-literal', literal.id);
  await reset(client(), literalLink, 200, { password: hashShapedPassword, password_confirmation: hashShapedPassword });
  await client().login(literal, { password: hashShapedPassword });
  await mail.drain();
  for (const [profile, action] of [['reset-expire', 'password-token-expire'], ['reset-disable', 'disable'], ['reset-member', 'membership']]) {
    const user = users[profile]; const old = state(user); const token = await link(user);
    fixture(action, user.id); await reset(client(), token, 422);
    assert.equal(state(user).password, old.password); assert.equal(state(user).events, 0);
  }
  fixture('clear-limits');
  const rollback = users['reset-audit']; const token = await link(rollback); const before = state(rollback);
  fixture('audit-fail', rollback.id); await reset(client(), token, 500); fixture('audit-restore', rollback.id);
  assert.deepEqual(state(rollback), before, 'Password, token, audit and mail must roll back together');
  await reset(client(), token); assert.equal(state(rollback).events, 1); await mail.drain();

  const queued = users['reset-queued']; const queueBefore = state(queued);
  const messagesBefore = mail.messages.length;
  await request(queued); fixture('password-storage', queued.id); fixture('disable', queued.id);
  await mail.drain(); assert.equal(mail.messages.length, messagesBefore, 'Revoked identity cannot receive a queued recovery link');
  assert.equal(state(queued).password, queueBefore.password); assert.equal(state(queued).failed_jobs, 0);

  for (const [profile, action] of [['reset-notice-disabled', 'disable'], ['reset-notice-member', 'membership']]) {
    fixture('clear-limits');
    const user = users[profile]; const deliveredLink = await link(user);
    await reset(client(), deliveredLink); assert.equal(state(user).events, 1);
    const countBeforeNotice = mail.messages.length;
    fixture(action, user.id); await mail.drain();
    assert.equal(state(user).failed_jobs, 0);
    assert.equal(mail.messages.length, countBeforeNotice + 1, 'Committed password-change notice survives later revocation');
    const notice = mail.messages.at(-1);
    assert.equal(notice.recipient, user.email);
    assert.ok(!notice.body.includes(deliveredLink.token) && !notice.body.includes(newPassword), 'Revoked-account security notice contains no credentials');
  }

  fixture('clear-limits');
  const limited = client(); await limited.request();
  for (let i = 0; i < 5; i++) await limited.request('/session/password/request', 'POST',
    { email: 'limit@example.invalid' }, 202, { 'X-Forwarded-For': `192.0.2.${i}` });
  await restart();
  await limited.request('/session/password/request', 'POST', { email: 'limit@example.invalid' }, 429, { 'X-Forwarded-For': '192.0.2.99' });
  fixture('clear-limits');
  for (let i = 0; i < 5; i++) await reset(limited, { email: 'limit@example.invalid', token: '0'.repeat(64) }, 422);
  await restart(); await reset(limited, { email: 'limit@example.invalid', token: '0'.repeat(64) }, 429);
  fixture('clear-limits');
  await restart({ MAIL_MAILER: 'log' });
  await guest.request(); await guest.request('/session/password/request', 'POST', { email: subject.email }, 500);
  await restart({ MAIL_MAILER: 'smtp' });
  await restart({ MAIL_URL: 'log://localhost' });
  await guest.request(); await guest.request('/session/password/request', 'POST', { email: subject.email }, 500);
  await restart({ MAIL_URL: '(null)' });
  assert.equal(state(subject).failed_jobs, 0);
  console.log('Apollo password recovery HTTP verified');
}
