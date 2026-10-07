import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { recoveryLink } from './smtp-sink.mjs';

export async function checkUserOnboarding(client, admin, seller, users, headers, fixture, mail, base, password) {
  fixture('clear-limits');
  const invite = { operation_id: randomUUID(), name: 'Synthetic session user', email: `${randomUUID()}@example.invalid`,
    profile: 'reservations', reason: 'Synthetic personal approval' };
  const path = '/identity/users/invite';
  const guest = client();
  await guest.request(path, 'POST', invite, 419, headers);
  await guest.request(); await guest.request(path, 'POST', invite, 401, headers);
  await admin.request(path, 'POST', invite, 403, { ...headers, Origin: 'https://attacker.invalid' });
  await seller.request(path, 'POST', invite, 403, { 'X-Apollo-Membership': users['manage-sales'].membership });
  await admin.request(path, 'POST', invite, 403);
  await admin.request(path, 'POST', invite, 403, { 'X-Apollo-Membership': users['manage-foreign'].membership });
  await admin.request(`${path}?profile=administrator`, 'POST', invite, 422, headers);
  for (const override of [{ operator_id: 'operator-b' }, { password }, { profile: 'super_admin' },
    { reason: '' }, { email: [] }, { ends_at: 'tomorrow' }, { additional_package: 'finance-refunds:v1' }]) {
    await admin.request(path, 'POST', { ...invite, ...override }, 422, headers);
  }
  const created = (await admin.request(path, 'POST', invite, 200, headers)).data;
  assert.equal(created.id, invite.operation_id); assert.equal(created.revision, 1);
  assert.equal(created.profile, 'reservations'); assert.equal(created.operator_id, 'operator-a');
  assert.deepEqual(Object.keys(created).sort(), ['active', 'additional_package', 'branch_id', 'ends_at', 'id',
    'operator_id', 'package_version', 'profile', 'revision', 'starts_at', 'user_id'].sort());
  const subject = { id: created.user_id, email: invite.email, membership: created.id };
  const state = user => JSON.parse(fixture('password-state', user.id));
  const before = state(subject);
  assert.deepEqual((await admin.request(path, 'POST', invite, 200, headers)).data, created);
  assert.deepEqual(state(subject), before, 'Identical retry changes no password/token/job/audit');
  await admin.request(path, 'POST', { ...invite, email: `${randomUUID()}@example.invalid` }, 409, headers);
  for (const email of [subject.email, users['manage-foreign'].email]) {
    await admin.request(path, 'POST', { ...invite, operation_id: randomUUID(), email }, 409, headers);
  }
  // Admin cannot pick a shared password; recipient starts with an unknowable hash.
  await client().login(subject, {}, 422);
  fixture('password-storage', subject.id); await mail.drain();
  assert.equal(state(subject).failed_jobs, 0);
  const messages = mail.messages.filter(item => item.recipient === subject.email);
  assert.equal(messages.length, 1, 'Separate worker delivers one invitation link');
  const link = recoveryLink(messages[0], base); assert.equal(link.email, subject.email);
  const newPassword = `${password.slice(0, 45)}-invite`;
  const recipient = client(); await recipient.request();
  const reset = { ...link, password: newPassword, password_confirmation: newPassword };
  assert.deepEqual((await recipient.request('/session/password/reset', 'POST', reset)).data.status, 'password_reset');
  await recipient.request('/session/password/reset', 'POST', reset, 422);
  await recipient.login(subject, { password: newPassword });
  const context = (await recipient.request('/identity/context', 'GET', undefined, 200,
    { 'X-Apollo-Membership': created.id })).data;
  assert.equal(context.profile, 'reservations');
  await recipient.request('/identity/areas/finance', 'GET', undefined, 403, { 'X-Apollo-Membership': created.id });
  assert.equal(state(subject).memberships, before.memberships, 'Password choice never changes membership');
  fixture('clear-limits');
  const financialInput = { ...invite, operation_id: randomUUID(), email: `${randomUUID()}@example.invalid`, profile: 'finance' };
  const financial = (await admin.request(path, 'POST', financialInput, 200, headers)).data;
  const finance = { id: financial.user_id, email: financialInput.email, membership: financial.id };
  await mail.drain();
  const financeLink = recoveryLink(mail.messages.findLast(item => item.recipient === finance.email), base);
  const financialRecipient = client(); await financialRecipient.request();
  await financialRecipient.request('/session/password/reset', 'POST', { ...financeLink, password: newPassword, password_confirmation: newPassword });
  assert.equal((await financialRecipient.login(finance, { password: newPassword }, 409)).error.code, 'mfa_enrollment_required');
  await financialRecipient.request('/identity/context', 'GET', undefined, 401, { 'X-Apollo-Membership': finance.membership });
  fixture('clear-limits');
  const expiredInput = { ...invite, operation_id: randomUUID(), email: `${randomUUID()}@example.invalid` };
  const expired = (await admin.request(path, 'POST', expiredInput, 200, headers)).data;
  await mail.drain();
  const expiredUser = { id: expired.user_id, email: expiredInput.email };
  const expiredLink = recoveryLink(mail.messages.findLast(item => item.recipient === expiredUser.email), base);
  const expiredBefore = state(expiredUser);
  fixture('password-token-expire', expiredUser.id);
  const late = client(); await late.request();
  await late.request('/session/password/reset', 'POST', { ...expiredLink, password: newPassword, password_confirmation: newPassword }, 422);
  assert.equal(state(expiredUser).password, expiredBefore.password, 'Expired invitation cannot set credentials');
  await mail.drain(); fixture('clear-limits');
  console.log('Apollo user onboarding HTTP verified');
}
