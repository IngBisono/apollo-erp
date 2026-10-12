import assert from 'node:assert/strict';
import { recoveryLink } from './smtp-sink.mjs';

export async function checkRecoveryFencing(client, users, password, fixture, restart, mail, base) {
  const subject = users['fence-session'];
  const old = client(); await old.login(subject);
  const untouched = client(); await untouched.login(subject);
  fixture('recovery-begin', subject.id);
  await restart();
  await old.request('/identity', 'GET', undefined, 401);
  assert.equal((await client().login(subject, {}, 422)).error.code, 'invalid_credentials');
  fixture('recovery-finish', subject.id);
  // This cookie was not read while pending: epoch, not logout, must invalidate it.
  await untouched.request('/identity', 'GET', undefined, 401);
  assert.equal((await client().login(subject)).data.authenticated, true);

  const factors = users['fence-factors'];
  const enrolled = client(); await enrolled.login(factors, { code: fixture('code', factors.id) });
  fixture('recovery-begin', factors.id);
  await enrolled.request('/identity', 'GET', undefined, 401);
  await client().login(factors, { recovery_code: factors.recovery }, 422);
  await client().login(factors, { code: fixture('code', factors.id) }, 422);
  fixture('recovery-finish', factors.id);
  // Denied attempts must not consume existing recovery codes in this state-only fixture.
  await client().login(factors, { recovery_code: factors.recovery });

  fixture('clear-limits');
  const candidate = users['fence-enroll'];
  const pending = client(); await pending.request();
  const challenge = (await pending.request('/session/mfa/enroll', 'POST', { email: candidate.email, password })).data;
  assert.match(challenge.secret, /^[A-Z2-7]{16}$/);
  const alternate = client(); await alternate.request();
  const secondChallenge = (await alternate.request('/session/mfa/enroll', 'POST', { email: candidate.email, password })).data;
  const code = fixture('enrollment-code', candidate.id, { secret: challenge.secret });
  const secondCode = fixture('enrollment-code', candidate.id, { secret: secondChallenge.secret });
  fixture('recovery-begin', candidate.id);
  await pending.request('/session/mfa/confirm', 'POST', { code }, 409);
  fixture('enrollment-empty', candidate.id);
  const stranger = client(); await stranger.request();
  await stranger.request('/session/mfa/enroll', 'POST', { email: candidate.email, password }, 422);
  await client().login(candidate, {}, 422);
  fixture('recovery-finish', candidate.id);
  // No pending flag remains, but the old encrypted challenge still has the wrong epoch.
  await alternate.request('/session/mfa/confirm', 'POST', { code: secondCode }, 409);
  fixture('enrollment-empty', candidate.id);

  fixture('clear-limits');
  const reset = users['fence-reset']; const actor = client(); await actor.request();
  fixture('recovery-begin', reset.id);
  await actor.request('/session/password/request', 'POST', { email: reset.email }, 202);
  await mail.drain();
  const message = mail.messages.findLast(item => item.recipient === reset.email);
  assert.ok(message, 'Synthetic password reset mail must actually be delivered');
  const link = recoveryLink(message, base);
  const newPassword = password.slice(0, 48) + '-fenced';
  await actor.request('/session/password/reset', 'POST', { ...link, password: newPassword, password_confirmation: newPassword });
  fixture('recovery-pending', reset.id);
  await client().login(reset, { password: newPassword }, 422);
  const enrollment = client(); await enrollment.request();
  await enrollment.request('/session/mfa/enroll', 'POST', { email: reset.email, password: newPassword }, 422);
  fixture('recovery-finish', reset.id);
  await client().login(reset, { password: newPassword });
  await mail.drain();
  console.log('Apollo pending and completed recovery HTTP fencing checks passed');
}
