import assert from 'node:assert/strict';

export async function checkSessions(base, users, password, fixture, restart) {
  function client(initialCookies = []) {
    const cookies = new Map(initialCookies);
    let csrf;
    return {
      clone: () => client(cookies),
      async request(path = '/session', method = 'GET', body, status = 200, headers = {}) {
        const response = await fetch(`${base}/api/apollo/v1${path}`, {
          method, headers: { Accept: 'application/json', 'Content-Type': 'application/json',
            Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; '),
            ...(csrf ? { 'X-CSRF-TOKEN': csrf } : {}), ...headers },
          body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
        });
        assert.equal(response.status, status, `${method} ${path}: expected ${status}, got ${response.status}`);
        assert.equal(response.headers.get('cache-control'), 'no-store, private');
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
        const text = await response.text();
        assert.ok(!text.includes(password), 'Password must never be reflected');
        assert.doesNotMatch(text, /exception|stack trace|app_authentication_secret|remember_token|Synthetic session user/);
        for (const value of response.headers.getSetCookie()) {
          const pair = value.split(';')[0]; const position = pair.indexOf('=');
          cookies.set(pair.slice(0, position), pair.slice(position + 1));
          if (pair.startsWith('apollo_session=')) {
            assert.match(value, /httponly/i); assert.match(value, /samesite=lax/i);
          }
        }
        const value = JSON.parse(text);
        if (value.data?.csrf_token) csrf = value.data.csrf_token;
        return value;
      },
      login: async function(user, extra = {}, status = 200) {
        await this.request();
        return this.request('/session/login', 'POST', { email: user.email, password, ...extra }, status);
      },
    };
  }
  const guest = client();
  assert.equal((await guest.request()).data.authenticated, false);
  await guest.request('/identity', 'GET', undefined, 401);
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
  assert.equal((await holder.request('/session/logout', 'POST', {})).data.authenticated, false);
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
}
