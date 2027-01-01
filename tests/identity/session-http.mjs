import assert from 'node:assert/strict';
import { anonymousWithoutAccept } from './anonymous-request.mjs';
import { checkPasswordRecovery } from './password-http.mjs';
import { checkMembershipAdministration } from './administration-http.mjs';
import { checkRecoveryFencing } from './mfa-recovery-fencing-http.mjs';
import { checkMfaAdministration } from './mfa-administration-http.mjs';
import { checkMfaRecoveryEnrollment } from './mfa-recovery-enrollment-http.mjs';
import { checkTemporarySupport } from './temporary-support-http.mjs';
import { checkCatalogHttp } from '../catalog/http.mjs';
import { checkExcursionsHttp } from '../excursions/http.mjs';
import { checkPartiesHttp } from '../parties/http.mjs';
import { checkRatesHttp } from '../rates/http.mjs';
import { checkReservationsHttp } from '../reservations/http.mjs';
import { checkFinanceHttp } from '../finance/http.mjs';
import { checkOperationsHttp } from '../operations/http.mjs';

function sessionClient(base, password, initialCookies = []) {
    const cookies = new Map(initialCookies);
    let csrf;
    return {
      clone: () => sessionClient(base, password, cookies),
      async request(path = '/session', method = 'GET', body, status = 200, headers = {}) {
        const response = await fetch(`${base}/api/apollo/v1${path}`, {
          method, headers: { Accept: 'application/json', 'Content-Type': 'application/json',
            Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; '),
            ...(csrf ? { 'X-CSRF-TOKEN': csrf } : {}), ...headers },
          body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
        }).catch(error => {
          // Contract diagnostics are deliberately payload-free; preserve the
          // operation/status/keyword instead of reducing them to "Error".
          if (error.name === 'ContractConformanceError') throw error;
          // Only the transport code: the cause message may carry addresses or data.
          throw new Error(`${method} ${path}: ${error.name}${error.cause?.code ? ` (${error.cause.code})` : ''}`);
        });
        const bytes = Buffer.from(await response.arrayBuffer());
        const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        const file = contentType === 'application/pdf';
        const csv = contentType === 'text/csv';
        const text = bytes.toString(file ? 'latin1' : 'utf8');
        const value = file ? { pdf: bytes, disposition: response.headers.get('content-disposition') }
          : csv ? { csv: bytes, disposition: response.headers.get('content-disposition'), contentType: response.headers.get('content-type'), contentLength: response.headers.get('content-length') }
          : JSON.parse(text);
        assert.equal(response.status, status, `${method} ${path}: expected ${status}, got ${response.status} (${value.error?.code ?? 'validation'})`);
        assert.equal(response.headers.get('cache-control'), 'no-store, private');
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
        if (status >= 400) {
          assert.deepEqual(Object.keys(value), ['error']);
          const duplicate = path.startsWith('/catalog/') && status === 409 && value.error.code === 'catalog_duplicate';
          const partyDuplicate = path.startsWith('/parties/') && status === 409 && value.error.code === 'party_duplicate';
          const rateOverlap = /^\/rates\/(?:supplier-)?(?:transfers|excursions)/.test(path) && status === 409 && value.error.code === 'rate_overlap';
          const reservationField = /^\/reservations(?:\/[^/?]+)?$/.test(path) && ['POST', 'PATCH'].includes(method)
            && status === 422 && value.error.code === 'validation_failed' && Object.hasOwn(value.error, 'field');
          assert.deepEqual(Object.keys(value.error), ['code', 'message',
            ...(duplicate || rateOverlap ? ['existing_id'] : partyDuplicate ? ['existing_partner_id'] : reservationField ? ['field'] : [])],
          `${method} ${path}: unexpected error fields`);
          if (reservationField) {
            assert.match(value.error.field, /^(?:type|email|excursion(?:\.(?:shift_id|lodging_id|supplier_id|rate\.units))?|logo|instructions\.(?:transfer|excursion)|company\.[a-z_]+)$/);
          }
          assert.equal(typeof value.error.message, 'string');
          assert.ok(value.error.message.length > 0 && value.error.message.length <= 256);
        }
        assert.ok(!text.includes(password), 'Password must never be reflected');
        assert.doesNotMatch(text, /exception|stack trace|app_authentication_secret|remember_token/);
        // Only the authorized administrative directory may disclose canonical account names.
        const publicActorName = method === 'GET' && status === 200 && /^\/(?:(?:catalog\/(?:zones|places)|excursions(?:\/[^/]+\/pickups)?|parties\/(?:agencies\/[^/]+\/contacts|agencies|suppliers)|rates\/(?:supplier-)?(?:transfers|excursions)|reservations)\/[^/]+\/history|reservations\/[^/]+\/voucher|finance\/(?:(?:exchange-rates|periods)\/[^/]+\/history|approvals|(?:invoices|credit-notes|receipts|receipt-applications|supplier-applications|deposits|expenses|cash-closings|bank-reconciliations|supplier-invoices|supplier-payments)(?:\/[^/]+)?)|operations\/(?:services\/[^/]+\/(?:events|costs)|(?:drivers|vehicles)\/[^/]+\/history|unplanned-services\/[^/]+\/regularization-events)|reservations\/representatives)(?:\?|$)/.test(path);
        // Choosing the cost of a service answers with the history entry it adds, and a receipt PDF prints who registered it.
        const choosesCost = method === 'POST' && status === 200 && /^\/operations\/services\/[^/]+\/costs$/.test(path);
        const receiptDocument = method === 'POST' && status === 200 && /^\/finance\/receipts\/[^/]+\/pdf$/.test(path);
        if (!publicActorName && !choosesCost && !receiptDocument && (method !== 'GET' || !/^\/identity\/(?:support\/)?memberships(?:\?|$)/.test(path))) assert.ok(!text.includes('Synthetic session user'));
        for (const value of response.headers.getSetCookie()) {
          const pair = value.split(';')[0]; const position = pair.indexOf('=');
          cookies.set(pair.slice(0, position), pair.slice(position + 1));
          if (pair.startsWith('apollo_session=')) {
            assert.match(value, /httponly/i); assert.match(value, /samesite=lax/i);
          }
        }
        if (value.data?.csrf_token) csrf = value.data.csrf_token;
        return value;
      },
      login: async function(user, extra = {}, status = 200) {
        await this.request();
        return this.request('/session/login', 'POST', { email: user.email, password, ...extra }, status);
      },
    };
  }
export async function checkSessions(base, users, password, fixture, restart, mail, passwordOnly = false, administrationOnly = false, fencingOnly = false, mfaAdministrationOnly = false, mfaRecoveryOnly = false, supportOnly = false) {
  const client = () => sessionClient(base, password);
  if (supportOnly) {
    await checkTemporarySupport(client, users, password, fixture, mail, base);
    return;
  }
  if (mfaRecoveryOnly) {
    await checkMfaRecoveryEnrollment(client, users, password, fixture, restart, mail);
    return;
  }
  if (mfaAdministrationOnly) {
    await checkMfaAdministration(client, users, password, fixture, restart, mail);
    return;
  }
  if (fencingOnly) {
    await checkRecoveryFencing(client, users, password, fixture, restart, mail, base);
    return;
  }
  if (administrationOnly) {
    fixture('database-timezone');
    await checkMembershipAdministration(client, users, fixture, mail, base, password);
    return;
  }
  if (passwordOnly) {
    await checkPasswordRecovery(client, users, password, fixture, restart, mail, base);
    return;
  }
  const guest = client();
  assert.equal((await guest.request()).data.authenticated, false);
  await guest.request('/session', 'GET', undefined, 403, { Origin: 'https://attacker.invalid' });
  await client().request('/session/logout', 'POST', undefined, 419);
  await guest.request('/identity', 'GET', undefined, 401);
  for (const accept of [undefined, 'text/html', '*/*', 'application/json']) {
    for (const path of ['/identity', '/identity/context', '/identity/memberships', '/identity/security-events', '/identity/areas/reservations']) {
      const url = `${base}/api/apollo/v1${path}`;
      const response = accept === undefined ? await anonymousWithoutAccept(url) : await fetch(url, {
        headers: { Accept: accept }, redirect: 'manual', signal: AbortSignal.timeout(15000),
      });
      assert.equal(response.status, 401, `Anonymous ${path} must reject independently of Accept`);
      assert.equal(response.headers.get('location'), null, 'Apollo API cannot redirect anonymous callers');
      assert.match(response.headers.get('content-type'), /^application\/json/);
      assert.equal(response.headers.get('cache-control'), 'no-store, private');
      assert.deepEqual(await response.json(), { error: { code: 'unauthenticated', message: 'Inicia sesión para continuar.' } });
    }
  }
  // Real HTTP, not a kernel test that disables Laravel CSRF in console testing.
  await client().request('/session/login', 'POST', { email: users.reservations.email, password }, 419);
  await guest.request('/session/login', 'POST', { email: users.reservations.email, password }, 403, { Origin: 'https://attacker.invalid' });
  for (const body of [{ email: [], password }, { email: users.reservations.email, password, operator_id: 'operator-b' }]) {
    await guest.request('/session/login', 'POST', body, 422);
  }
  for (const user of [users.disabled, users.unassigned]) {
    assert.equal((await client().login(user, {}, 422)).error.code, 'invalid_credentials');
  }
  assert.equal((await client().login(users.reservations, { password: 'wrong' }, 422)).error.code, 'invalid_credentials');

  const holder = client(); await holder.request();
  const fixedCookie = holder.clone();
  assert.equal((await holder.login(users.reservations)).data.authenticated, true);
  await fixedCookie.request('/identity', 'GET', undefined, 401);
  await holder.request('/session/login', 'POST', { email: users.sales.email, password }, 409);
  const identity = await holder.request('/identity');
  assert.equal(identity.data.user_id, users.reservations.id);
  const header = { 'X-Apollo-Membership': users.reservations.membership };
  await holder.request('/identity/areas/reservations', 'GET', undefined, 200, header);
  await holder.request('/identity/areas/unknown', 'GET', undefined, 404, header);
  await holder.request('/identity/areas/finance', 'GET', undefined, 403, header);
  await holder.request('/identity/context', 'GET', undefined, 403, { 'X-Apollo-Membership': users.sales.membership });
  const other = client(); await other.login(users.reservations);
  await restart(); // Session/counters survive a new PHP process, not a fake in-memory server.
  assert.equal((await holder.request()).data.authenticated, true);
  await holder.request('/session/revoke-others', 'POST', { password: 'wrong' }, 422);
  assert.equal((await other.request()).data.authenticated, true);
  await holder.request('/session/revoke-others', 'POST', { password });
  // Do not bootstrap GET /session: it would clear the stale guard and hide this regression.
  const staleCookie = other.clone();
  assert.equal((await other.request('/session/login', 'POST', { email: users.reservations.email, password })).data.authenticated, true);
  await staleCookie.request('/identity', 'GET', undefined, 401);
  assert.equal((await other.request('/identity')).data.user_id, users.reservations.id);
  assert.equal((await holder.request()).data.authenticated, true);
  const loggedOut = holder.clone();
  assert.equal((await holder.request('/session/logout', 'POST')).data.authenticated, false);
  await loggedOut.request('/identity', 'GET', undefined, 401);
  console.log('Apollo session cookies, CSRF and revocation checks passed');

  assert.equal((await client().login(users.unenrolled, {}, 409)).error.code, 'mfa_enrollment_required');
  const admin = client();
  assert.equal((await admin.login(users.administrator, {}, 422)).error.code, 'mfa_required');
  assert.equal((await admin.request()).data.authenticated, false);
  for (const extra of [{ code: '123456', recovery_code: 'both-forbidden' }, { code: '12345' }, { code: [] }]) {
    await admin.login(users.administrator, extra, 422);
    assert.equal((await admin.request()).data.authenticated, false);
  }
  const code = fixture('code', users.administrator.id);
  await admin.login(users.administrator, { code });
  await admin.request('/identity/areas/administration', 'GET', undefined, 200, { 'X-Apollo-Membership': users.administrator.membership });
  console.log('Apollo session TOTP login checks passed');
  await client().login(users.administrator, { code }, 422); // TOTP reuse denied by shared timestamp/lock.
  const recovered = client();
  await recovered.login(users.administrator, { recovery_code: users.administrator.recovery });
  await client().login(users.administrator, { recovery_code: users.administrator.recovery }, 422);
  fixture('mfa', users.administrator.id);
  await admin.request('/identity', 'GET', undefined, 401);
  await recovered.request('/identity', 'GET', undefined, 401);
  const finance = client();
  await finance.login(users.finance, { code: fixture('code', users.finance.id) });
  await finance.request('/identity/areas/finance', 'GET', undefined, 200, { 'X-Apollo-Membership': users.finance.membership });
  fixture('expire', users.finance.id);
  await finance.request('/identity', 'GET', undefined, 401);

  for (const [profile, action] of [['operations', 'password'], ['sales', 'disable'], ['reservations', 'membership']]) {
    const actor = client(); await actor.login(users[profile]);
    fixture(action, users[profile].id);
    await actor.request('/identity', 'GET', undefined, 401);
  }
  const blocked = client();
  for (let i = 0; i < 5; i++) {
    await blocked.request();
    await blocked.request('/session/login', 'POST', { email: 'unknown@example.invalid', password }, 422, { 'X-Forwarded-For': `192.0.2.${i + 1}` });
  }
  await restart();
  await blocked.request('/session/login', 'POST', { email: 'unknown@example.invalid', password }, 429, { 'X-Forwarded-For': '192.0.2.100' });
  for (const path of ['/admin', '/api/v1/security/login', '/.env', '/apps/core/.env', '/session-test-router.php']) {
    assert.equal((await fetch(base + path)).status, 404);
  }
  assert.equal((await fetch(`${base}/api/apollo/v1/session/login`, { method: 'POST', body: 'x'.repeat(4097) })).status, 413);
  console.log('Apollo session abuse and lifecycle checks passed');
  fixture('clear-limits'); // Separate test phase; existing shared-limit/restart assertions already passed.
  fixture('database-timezone');
  await checkEnrollment(client, users, password, fixture, restart);
  fixture('clear-limits');
  await checkPasswordRecovery(client, users, password, fixture, restart, mail, base);
  fixture('clear-limits');
  await checkMembershipAdministration(client, users, fixture, mail, base, password);
  fixture('clear-limits');
  await checkRecoveryFencing(client, users, password, fixture, restart, mail, base);
  fixture('clear-limits');
  await checkMfaAdministration(client, users, password, fixture, restart, mail);
  fixture('clear-limits');
  await checkMfaRecoveryEnrollment(client, users, password, fixture, restart, mail);
  fixture('clear-limits');
  await checkTemporarySupport(client, users, password, fixture, mail, base);
}

export function checkCatalogSessions(base, users, password, fixture) {
  return checkCatalogHttp(() => sessionClient(base, password), users, fixture);
}

export function checkPartySessions(base, users, password, fixture) {
  return checkPartiesHttp(() => sessionClient(base, password), users, fixture);
}

export function checkRateSessions(base, users, password, fixture) {
  return checkRatesHttp(() => sessionClient(base, password), users, fixture);
}

export function checkReservationSessions(base, users, password, fixture) {
  return checkReservationsHttp(() => sessionClient(base, password), users, fixture);
}

export function checkExcursionSessions(base, users, password, fixture) {
  return checkExcursionsHttp(() => sessionClient(base, password), users, fixture);
}

export function checkFinanceSessions(base, users, password, fixture) {
  return checkFinanceHttp(() => sessionClient(base, password), users, fixture);
}

export function checkOperationSessions(base, users, password, fixture) {
  return checkOperationsHttp(() => sessionClient(base, password), users, fixture);
}

async function checkEnrollment(client, users, password, fixture, restart) {
  async function begin(actor, user, status = 200, extra = {}) {
    await actor.request();
    return actor.request('/session/mfa/enroll', 'POST', { email: user.email, password, ...extra }, status);
  }
  const stranger = client(); await stranger.request();
  await client().request('/session/mfa/enroll', 'POST', { email: users.unenrolled.email, password }, 419);
  await stranger.request('/session/mfa/enroll', 'POST', { email: users.unenrolled.email, password }, 403, { Origin: 'https://attacker.invalid' });
  for (const user of [users.disabled, users.unassigned, users.finance, users['enroll-other-operator']]) {
    assert.equal((await begin(client(), user, 422)).error.code, 'invalid_credentials');
  }
  await begin(stranger, users.unenrolled, 422, { password: 'wrong' });
  await stranger.request('/session/mfa/confirm', 'POST', { code: '123456' }, 409);
  await begin(stranger, users.unenrolled, 422, { operator_id: 'operator-b' });
  await stranger.request('/session/mfa/confirm', 'POST', { code: [] }, 422);

  const actor = client(); await actor.request(); const before = actor.clone();
  const first = (await begin(actor, users.unenrolled)).data;
  assert.equal(first.authenticated, false); assert.equal(first.expires_in, 300);
  assert.match(first.secret, /^[A-Z2-7]{16}$/);
  await before.request('/session/mfa/confirm', 'POST', { code: '123456' }, 419);
  await actor.request('/identity', 'GET', undefined, 401);
  assert.equal((await actor.request()).data.authenticated, false);
  assert.equal((await actor.request()).data.secret, undefined);
  const competitor = client(); await begin(competitor, users.unenrolled);
  const code = fixture('enrollment-code', users.unenrolled.id, { secret: first.secret });
  const wrong = code === '000000' ? '111111' : '000000';
  await actor.request('/session/mfa/confirm', 'POST', { code: wrong }, 422);
  fixture('enrollment-empty', users.unenrolled.id);
  await actor.request('/session/mfa/confirm', 'POST', { code, user_id: users.administrator.id }, 422);
  await restart(); // Encrypted challenge survives another PHP process.
  // Generate immediately before use: slow Windows bootstraps may span a TOTP window.
  const freshCode = fixture('enrollment-code', users.unenrolled.id, { secret: first.secret });
  const stale = actor.clone();
  const confirmed = (await actor.request('/session/mfa/confirm', 'POST', { code: freshCode })).data;
  assert.equal(confirmed.authenticated, true); assert.equal(confirmed.recovery_codes.length, 8);
  assert.equal(new Set(confirmed.recovery_codes).size, 8);
  await client().login(users.unenrolled, { code: freshCode }, 422); // Enrollment consumed this TOTP too.
  await stale.request('/identity', 'GET', undefined, 401);
  assert.equal((await actor.request('/identity')).data.user_id, users.unenrolled.id);
  await actor.request('/identity/areas/administration', 'GET', undefined, 403, { 'X-Apollo-Membership': users.unenrolled.membership });
  fixture('enrollment-storage', users.unenrolled.id);
  await actor.request('/session/mfa/confirm', 'POST', { code }, 409);
  await competitor.request('/session/mfa/confirm', 'POST', { code }, 409);
  fixture('enrollment-storage', users.unenrolled.id); // Losing challenge cannot overwrite or duplicate audit.
  const recovery = confirmed.recovery_codes[0];
  await client().login(users.unenrolled, { recovery_code: recovery });
  await client().login(users.unenrolled, { recovery_code: recovery }, 422);
  await begin(actor, users.unenrolled, 409);
  console.log('Apollo MFA enrolment activation, privacy and recovery checks passed');

  fixture('clear-limits');
  const canceled = client(); await begin(canceled, users['enroll-cancel']);
  await canceled.request('/session/logout', 'POST');
  await canceled.request('/session/mfa/confirm', 'POST', { code: '123456' }, 409);
  await begin(canceled, users['enroll-cancel']);
  await canceled.login(users['switch-target']);
  await canceled.request('/session/mfa/confirm', 'POST', { code: '123456' }, 409);
  assert.equal((await canceled.request('/identity')).data.user_id, users['switch-target'].id);
  fixture('enrollment-empty', users['enroll-cancel'].id);
  for (const [profile, change] of [['enroll-expire', 'expire-enrollment'], ['enroll-password', 'password'],
    ['enroll-membership', 'membership'], ['enroll-disabled', 'disable']]) {
    const pending = client(); await begin(pending, users[profile]);
    const pendingCode = fixture('enrollment-code', users[profile].id);
    fixture(change, users[profile].id);
    await pending.request('/session/mfa/confirm', 'POST', { code: pendingCode }, 409);
    fixture('enrollment-empty', users[profile].id);
    await pending.request('/identity', 'GET', undefined, 401);
  }
  const waiting = client(); await begin(waiting, users['enroll-locked-expire']);
  const waitingCode = fixture('enrollment-code', users['enroll-locked-expire'].id);
  fixture('wait-enrollment-expiry', users['enroll-locked-expire'].id);
  await waiting.request('/session/mfa/confirm', 'POST', { code: waitingCode }, 409);
  fixture('enrollment-waited', users['enroll-locked-expire'].id);
  fixture('enrollment-empty', users['enroll-locked-expire'].id);
  await waiting.request('/identity', 'GET', undefined, 401);
  const limited = client(); await begin(limited, users['enroll-rate']);
  const realCode = fixture('enrollment-code', users['enroll-rate'].id);
  const invalid = realCode === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await limited.request('/session/mfa/confirm', 'POST', { code: invalid }, 422);
  await restart();
  await limited.request('/session/mfa/confirm', 'POST', { code: realCode }, 429);
  fixture('enrollment-empty', users['enroll-rate'].id);
  const alternative = client(); await begin(alternative, users['enroll-rate']);
  await alternative.request('/session/mfa/confirm', 'POST', { code: fixture('enrollment-code', users['enroll-rate'].id) }, 429);

  const rollback = client(); await begin(rollback, users['enroll-rollback']);
  fixture('audit-fail', users['enroll-rollback'].id);
  const rollbackCode = fixture('enrollment-code', users['enroll-rollback'].id);
  await rollback.request('/session/mfa/confirm', 'POST', { code: rollbackCode }, 500);
  fixture('audit-restore', users['enroll-rollback'].id);
  fixture('enrollment-empty', users['enroll-rollback'].id);
  assert.equal((await rollback.request()).data.authenticated, false);
  fixture('clear-limits');
  const startLimited = client();
  for (let i = 0; i < 5; i++) {
    await startLimited.request();
    await startLimited.request('/session/mfa/enroll', 'POST', { email: 'unknown@example.invalid', password }, 422,
      { 'X-Forwarded-For': `192.0.2.${i + 1}` });
  }
  await restart();
  assert.equal((await startLimited.request('/session/mfa/enroll', 'POST', { email: 'unknown@example.invalid', password }, 429,
    { 'X-Forwarded-For': '192.0.2.100' })).error.code, 'too_many_attempts');
  console.log('Apollo MFA enrolment HTTP verified');
}
