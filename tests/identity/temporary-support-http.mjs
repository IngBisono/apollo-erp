import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { recoveryLink } from './smtp-sink.mjs';

export async function checkTemporarySupport(client, users, password, fixture, mail, base) {
  fixture('clear-limits');
  const path = '/identity/support';
  const admin = client();
  await admin.login(users['support-admin'], { recovery_code: users['support-admin'].recovery });
  const header = { 'X-Apollo-Membership': users['support-admin'].membership };
  const enrolled = users['support-enrolled'];
  const support = client();
  assert.equal((await support.login(enrolled, {}, 422)).error.code, 'mfa_required');
  await support.login(enrolled, { recovery_code: enrolled.recovery });
  const ownHeader = { 'X-Apollo-Membership': enrolled.membership };
  const own = (await support.request(path)).data;
  assert.equal(own.user_id, enrolled.id);
  assert.equal(own.memberships.length, 1);
  assert.equal(own.memberships[0].support_ticket, 'SYNTHETIC-42');
  assert.deepEqual(own.memberships[0].capabilities, ['technical.diagnostics.view']);
  await support.request('/identity', 'GET', undefined, 403);
  for (const area of ['reservations', 'operations', 'sales', 'finance', 'administration']) {
    await support.request(`/identity/areas/${area}`, 'GET', undefined, 403, ownHeader);
  }
  await support.request(`${path}/memberships`, 'GET', undefined, 403, ownHeader);
  await support.request(`${path}/memberships/${enrolled.membership}/history`, 'GET', undefined, 403, ownHeader);
  await support.request('/identity/security-events', 'GET', undefined, 403, ownHeader);
  await support.request(`/identity/users/${enrolled.id}/mfa-recovery`, 'GET', undefined, 403, ownHeader);
  await support.request('/identity/mfa-recovery/authorizations', 'POST', {
    operation_id: randomUUID(), user_id: enrolled.id, expected_revision: 0,
    reason: 'Synthetic prohibited recovery', evidence_reference: 'SYNTHETIC-42',
  }, 403, ownHeader);
  await client().login(users['support-foreign'], { recovery_code: users['support-foreign'].recovery }, 422);

  const hybrid = client();
  await hybrid.login(users['support-hybrid']);
  const instant = delta => new Date(Date.now() + delta).toISOString().replace(/\.\d{3}Z$/, '+00:00');
  const grant = { operation_id: randomUUID(), user_id: users['support-hybrid'].id,
    profile: 'technical-support', package_version: 1, active: true, expected_revision: 0,
    starts_at: instant(-60000), ends_at: instant(3600000), support_ticket: 'SUPPORT-HTTP/42',
    reason: 'Synthetic personally approved support' };
  const guest = client();
  await guest.request(`${path}/memberships`, 'POST', grant, 419, header);
  await guest.request();
  await guest.request(`${path}/memberships`, 'POST', grant, 401, header);
  await admin.request(`${path}/memberships`, 'POST', grant, 403, { ...header, Origin: 'https://attacker.invalid' });
  await support.request(`${path}/memberships`, 'POST', grant, 403, ownHeader);
  const { ends_at, ...withoutEnd } = grant;
  const { support_ticket, ...withoutTicket } = grant;
  await admin.request(`${path}/memberships`, 'POST', withoutEnd, 422, header);
  await admin.request(`${path}/memberships`, 'POST', withoutTicket, 422, header);
  await admin.request(`${path}/memberships`, 'POST', { ...grant, user_id: users['support-foreign'].id }, 403, header);
  const created = (await admin.request(`${path}/memberships`, 'POST', grant, 200, header)).data;
  assert.equal(created.id, grant.operation_id);
  assert.deepEqual((await admin.request(`${path}/memberships`, 'POST', grant, 200, header)).data, created);
  await admin.request(`${path}/memberships`, 'POST', { ...grant, support_ticket: 'ALTERED' }, 409, header);
  await hybrid.request('/identity', 'GET', undefined, 401);
  assert.equal((await hybrid.login(users['support-hybrid'], {}, 409)).error.code, 'mfa_enrollment_required');
  // Enroll the real account through cookies/CSRF; the earlier password-only session cannot be upgraded silently.
  const enrollment = (await hybrid.request('/session/mfa/enroll', 'POST', {
    email: users['support-hybrid'].email, password,
  })).data;
  const code = fixture('enrollment-code', users['support-hybrid'].id, { secret: enrollment.secret });
  const confirmed = (await hybrid.request('/session/mfa/confirm', 'POST', { code })).data;
  assert.equal(confirmed.authenticated, true);
  assert.equal(confirmed.recovery_codes.length, 8);
  assert.equal((await hybrid.request(path)).data.memberships[0].id, created.id);
  const revised = { ...grant, operation_id: randomUUID(), expected_revision: 1, active: false,
    reason: 'Synthetic end of support' };
  await support.request(`${path}/memberships/${created.id}`, 'PATCH', revised, 403, ownHeader);
  await admin.request(`${path}/memberships/${created.id}`, 'PATCH', revised, 200, header);
  await admin.request(`${path}/memberships/${created.id}`, 'PATCH', { ...revised, operation_id: randomUUID() }, 409, header);
  await hybrid.request(path, 'GET', undefined, 403);
  assert.equal((await hybrid.request('/identity')).data.user_id, users['support-hybrid'].id,
    'Revocation preserves the other business grant');
  const history = (await admin.request(`${path}/memberships/${created.id}/history`, 'GET', undefined, 200, header)).data;
  assert.equal(history.length, 2);
  assert.equal(history[0].after.support_ticket, grant.support_ticket);
  assert.equal(history[0].after.active, false);
  fixture('support-expire', enrolled.id);
  await support.request(path, 'GET', undefined, 401);
  fixture('support-restore', enrolled.id);
  await support.login(enrolled, { code: fixture('code', enrolled.id) });
  assert.equal((await support.request(path)).data.user_id, enrolled.id);

  const invite = { operation_id: randomUUID(), name: 'Synthetic session user',
    email: `${randomUUID()}@example.invalid`, profile: 'technical-support',
    support_ticket: 'SUPPORT-INVITE', ends_at: instant(3600000), reason: 'Synthetic approved invitation' };
  await support.request(`${path}/users/invite`, 'POST', invite, 403, ownHeader);
  const invited = (await admin.request(`${path}/users/invite`, 'POST', invite, 200, header)).data;
  await admin.request(`${path}/users/invite`, 'POST', invite, 200, header);
  await mail.drain();
  const messages = mail.messages.filter(item => item.recipient === invite.email);
  assert.equal(messages.length, 1, 'Identical support invite delivers exactly one initial link');
  const recipient = client();
  await recipient.request();
  const newPassword = `${password.slice(0, 45)}-support`;
  await recipient.request('/session/password/reset', 'POST', {
    ...recoveryLink(messages[0], base), password: newPassword, password_confirmation: newPassword,
  });
  assert.equal((await recipient.login({ email: invite.email }, { password: newPassword }, 409)).error.code, 'mfa_enrollment_required');
  await recipient.request('/session/mfa/enroll', 'POST', { email: invite.email, password: newPassword });
  await recipient.request('/session/mfa/confirm', 'POST', { code: fixture('enrollment-code', invited.user_id) });
  assert.equal((await recipient.request(path)).data.memberships[0].id, invited.id);
  await recipient.request('/identity/areas/finance', 'GET', undefined, 403, { 'X-Apollo-Membership': invited.id });
  const directory = (await admin.request(`${path}/memberships`, 'GET', undefined, 200, header)).data;
  assert.ok(directory.some(row => row.id === invited.id && row.support_ticket === invite.support_ticket));
  assert.ok(!directory.some(row => row.user_id === users['support-foreign'].id));
  const revoked = { operation_id: randomUUID(), user_id: invited.user_id, profile: 'technical-support',
    package_version: 1, active: false, starts_at: invited.starts_at, ends_at: invited.ends_at,
    expected_revision: 1, support_ticket: invited.support_ticket, reason: 'Synthetic final revocation' };
  await admin.request(`${path}/memberships/${invited.id}`, 'PATCH', revoked, 200, header);
  await recipient.request(path, 'GET', undefined, 401);
  console.log('Apollo temporary support HTTP verified');
}
