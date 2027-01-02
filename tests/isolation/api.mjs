import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { checkDatabaseBoundary, withInstallationPair } from './fixture.mjs';
import { checkQueueIsolation, seedFailedQueues } from './queues.mjs';

const prefix = '/api/apollo/v1';
const absent = { id: 999999, membership: randomUUID(), email: 'absent@example.invalid' };
const wrongToken = randomBytes(32).toString('hex');
const secondPassword = () => `Updated-${randomBytes(20).toString('hex')}!`;

function browser(installation) {
  const cookies = new Map();
  let csrf;
  return {
    cookie: () => [...cookies.values()].join('; '),
    csrf: () => csrf,
    async request(method, path, body, headers = {}) {
      const response = await send(installation, method, path, body, {
        Cookie: this.cookie(), ...(csrf ? { 'X-CSRF-TOKEN': csrf } : {}), ...headers,
      });
      for (const value of response.cookies) {
        const pair = value.split(';')[0];
        cookies.set(pair.split('=')[0], pair);
      }
      csrf = response.value.data?.csrf_token ?? csrf;
      return response;
    },
  };
}

async function send(installation, method, path, body, headers) {
  const result = await fetch(installation.origin + prefix + path, {
    method: method.toUpperCase(), redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Origin: installation.origin, Accept: 'application/json', 'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest', ...headers },
    body: JSON.stringify(body),
  });
  assert.equal(result.headers.get('cache-control'), 'no-store, private');
  if (/^(?:application\/pdf|text\/csv; charset=utf-8)$/i.test(result.headers.get('content-type') ?? '')) {
    return { status: result.status, value: { data: await result.text() }, cookies: result.headers.getSetCookie() };
  }
  assert.match(result.headers.get('content-type') ?? '', /^application\/json/);
  return { status: result.status, value: await result.json(), cookies: result.headers.getSetCookie() };
}

// Laravel binds an encrypted cookie to its name and key, so a foreign cookie
// cannot just be renamed. Recover the foreign session ID and present it under
// the destination's cookie name, sealed either with the SOURCE key (the
// destination must fail to decrypt it) or with the DESTINATION key (it decrypts,
// so only the destination's own session store can reject the foreign ID).
function sessionId(installation, actor) {
  const name = installation.descriptor.cookie_name;
  const pair = actor.cookie().split('; ').find(candidate => candidate.startsWith(`${name}=`));
  assert.ok(pair, 'Actor must hold a session cookie');
  return installation.unseal(name, decodeURIComponent(pair.slice(name.length + 1)));
}

function sealed(signer, destination, id) {
  const name = destination.descriptor.cookie_name;
  return `${name}=${encodeURIComponent(signer.seal(name, id))}`;
}

// Positive control: the same mechanism makes the destination's own session authenticate.
const ownCookie = (local, actor) => sealed(local, local, sessionId(local, actor));
const foreignCookies = (local, other, actor) => [other, local].map(signer => sealed(signer, local, sessionId(other, actor)));

function expect(response, status, code) {
  assert.equal(response.status, status,
    `Expected HTTP ${status}, received ${response.status} (${response.value.error?.code ?? 'data'})`);
  if (code) assert.equal(response.value.error?.code, code);
  return response.value.data;
}

function membership(id) { return { 'X-Apollo-Membership': id }; }
const timestamp = delta => new Date(Date.now() + delta).toISOString().replace(/\.\d{3}Z$/, '+00:00');
const credentials = (installation, account) => ({ email: account.email, password: installation.password });

async function login(installation, account, password = installation.password) {
  const actor = browser(installation);
  assert.equal(expect(await actor.request('get', '/session'), 200).authenticated, false);
  assert.equal(expect(await actor.request('post', '/session/login', {
    email: account.email, password, ...(account.recovery ? { recovery_code: account.recovery } : {}),
  }), 200).authenticated, true);
  return actor;
}

async function equivalent(run, foreign, missing, status, code) {
  const other = await run(foreign);
  const unknown = await run(missing);
  expect(other, status, code);
  expect(unknown, status, code);
  assert.ok(JSON.stringify(other.value) === JSON.stringify(unknown.value), 'Foreign and missing response bodies differ');
}

function admin(installation, method, path, body, actorId = installation.users.admin.membership) {
  return installation.admin.request(method, path, body, membership(actorId));
}

function foreignActor(method, path, body) {
  return (local, other) => equivalent(
    id => admin(local, method, path, body?.(local), id),
    other.users.admin.membership, absent.membership, 403, 'access_denied',
  );
}

function foreignTarget(method, url, payload, account = 'recover') {
  return (local, other) => equivalent(
    target => admin(local, method, url(target), payload?.(target)),
    other.users[account], absent, 403, 'access_denied',
  );
}

const grantBody = (user, technical, revision = 0) => ({
  user_id: user.id, operation_id: randomUUID(), profile: technical ? 'technical-support' : 'reservations',
  package_version: 1, active: revision === 0, expected_revision: revision,
  starts_at: timestamp(-60000), ends_at: timestamp(3600000), reason: 'Synthetic isolation grant',
  ...(technical ? { support_ticket: 'ISOLATION-API' } : { additional_package: 'reservation-payments:v1' }),
});
const recoveryBody = user => ({
  operation_id: randomUUID(), user_id: user.id, expected_revision: 0,
  reason: 'Synthetic identity verification', evidence_reference: 'ISOLATION-API',
});

const cases = new Map();
function route(method, path, own, cross, {
  crossFirst = false, changesState = method !== 'get', attempts = false, pendingSessions, afterOwn,
} = {}) {
  const key = `${method} ${prefix}${path}`;
  assert.ok(!cases.has(key), 'Duplicate isolation case');
  cases.set(key, { own, cross, crossFirst, changesState, attempts, pendingSessions, afterOwn });
}

route('get', '/session', async local => {
  assert.equal(expect(await local.admin.request('get', '/session'), 200).authenticated, true);
}, async (local, other) => {
  // Positive control: the sealing mechanism authenticates the destination's own session.
  const own = expect(await send(local, 'get', '/session', undefined, { Cookie: ownCookie(local, local.admin) }), 200);
  assert.equal(own.authenticated, true);
  const replays = [];
  for (const Cookie of foreignCookies(local, other, other.admin)) {
    replays.push(expect(await send(local, 'get', '/session', undefined, { Cookie }), 200));
  }
  const guest = expect(await send(local, 'get', '/session'), 200);
  for (const data of [...replays, guest]) {
    assert.equal(typeof data.csrf_token, 'string');
    assert.ok(data.csrf_token.length > 0);
    assert.deepEqual({ ...data, csrf_token: '[fresh]' }, { authenticated: false, csrf_token: '[fresh]' });
  }
  assert.ok(replays.every(replay => replay.csrf_token !== guest.csrf_token));
});

route('post', '/session/login', async local => {
  local.admin = await login(local, local.users.admin);
}, (local, other) => equivalent(
  input => local.guest.request('post', '/session/login', input),
  { ...credentials(other, other.users.admin), recovery_code: other.users.admin.recovery },
  { ...credentials(other, absent), recovery_code: other.users.admin.recovery }, 422, 'invalid_credentials',
), { crossFirst: true });

for (const technical of [false, true]) {
  const group = technical ? '/identity/support' : '/identity';
  const collection = `${group}/memberships`;
  const slot = technical ? 'supportGrant' : 'serviceGrant';
  const item = user => `${collection}/${user.membership}`;
  const history = user => `${item(user)}/history`;
  route('post', collection, async local => {
    const payload = grantBody(local.users.target, technical);
    const data = expect(await admin(local, 'post', collection, payload), 200);
    assert.equal(data.id, payload.operation_id);
    assert.equal(data.user_id, local.users.target.id);
    local[slot] = { membership: data.id, id: data.user_id };
  }, foreignTarget('post', () => collection, user => grantBody(user, technical), 'target'));
  route('patch', `${collection}/{membership}`, async local => {
    const data = expect(await admin(local, 'patch', item(local[slot]), grantBody(local[slot], technical, 1)), 200);
    assert.equal(data.id, local[slot].membership);
    assert.equal(data.revision, 2);
    assert.equal(data.active, false);
  }, async (local, other) => {
    await equivalent(
      target => admin(local, 'patch', item(target), grantBody(target, technical, 1)),
      other[slot], absent, 403, 'access_denied',
    );
    await equivalent(
      target => admin(local, 'patch', item(target), grantBody(local.users.target, technical, 1)),
      other[slot], absent, 409, 'membership_conflict',
    );
  });
  route('get', collection, async local => {
    const rows = expect(await admin(local, 'get', collection), 200);
    assert.ok(rows.some(row => row.id === local[slot].membership));
    assert.ok(rows.every(row => row.operator_id === local.descriptor.operator_id));
  }, foreignActor('get', collection));
  route('get', `${collection}/{membership}/history`, async local => {
    const data = expect(await admin(local, 'get', history(local[slot])), 200);
    assert.deepEqual(data.map(row => row.after.revision), [2, 1]);
    assert.ok(data.every(row => row.after.operator_id === local.descriptor.operator_id));
  }, (local, other) => equivalent(
    target => admin(local, 'get', history(target)), other[slot], absent, 403, 'access_denied',
  ));
  const invite = () => ({
    operation_id: randomUUID(), name: 'Synthetic isolation invitation',
    email: `${randomUUID()}@example.invalid`, profile: technical ? 'technical-support' : 'reservations',
    reason: 'Synthetic isolation invitation',
    ...(technical ? { ends_at: timestamp(3600000), support_ticket: 'ISOLATION-INVITE' } : {}),
  });
  const invitePath = `${group}/users/invite`;
  route('post', invitePath, async local => {
    const payload = invite();
    const data = expect(await admin(local, 'post', invitePath, payload), 200);
    assert.equal(data.id, payload.operation_id);
    assert.ok(data.user_id > 0);
  }, foreignActor('post', invitePath, invite));
}

for (const [path, account] of [['/identity', 'admin'], ['/identity/support', 'support']]) {
  route('get', path, async local => {
    if (account === 'support') local.support = await login(local, local.users.support);
    const data = expect(await local[account].request('get', path), 200);
    assert.equal(data.user_id, local.users[account].id);
    assert.equal(data.operator_id, local.descriptor.operator_id);
  }, async (local, other) => {
    const own = expect(await send(local, 'get', path, undefined, { Cookie: ownCookie(local, local[account]) }), 200);
    assert.equal(own.user_id, local.users[account].id);
    for (const cookie of foreignCookies(local, other, other[account])) {
      await equivalent(
        value => send(local, 'get', path, undefined, { Cookie: value }), cookie, '', 401, 'unauthenticated',
      );
    }
  });
}

route('get', '/identity/context', async local => {
  const data = expect(await admin(local, 'get', '/identity/context'), 200);
  assert.equal(data.id, local.users.admin.membership);
  assert.equal(data.scope.operator_id, local.descriptor.operator_id);
}, foreignActor('get', '/identity/context'));

const adminArea = '/identity/areas/administration';
route('get', '/identity/areas/{area}', async local => {
  const data = expect(await admin(local, 'get', adminArea), 200);
  assert.equal(data.membership_id, local.users.admin.membership);
  assert.equal(data.scope.operator_id, local.descriptor.operator_id);
}, foreignActor('get', adminArea));

const recoveryStatus = user => `/identity/users/${user.id}/mfa-recovery`;
route('get', '/identity/users/{user}/mfa-recovery', async local => {
  assert.deepEqual(expect(await admin(local, 'get', recoveryStatus(local.users.recover)), 200),
    { user_id: local.users.recover.id, pending: false, revision: 0 });
}, foreignTarget('get', recoveryStatus));

const authorizationPath = '/identity/mfa-recovery/authorizations';
route('post', authorizationPath, async local => {
  const data = expect(await admin(local, 'post', authorizationPath, recoveryBody(local.users.recover)), 200);
  assert.equal(data.user_id, local.users.recover.id);
  assert.equal(data.revision, 1);
  assert.ok(/^[a-f0-9]{64}$/.test(data.authorization_token));
  local.authorization = data.authorization_token;
}, foreignTarget('post', () => authorizationPath, recoveryBody));

for (const recovery of [false, true]) {
  const key = recovery ? 'recover' : 'enroll';
  const start = recovery ? '/session/mfa/recovery/start' : '/session/mfa/enroll';
  const confirm = recovery ? '/session/mfa/recovery/confirm' : '/session/mfa/confirm';
  const payload = (installation, account) => ({
    ...credentials(installation, account), ...(recovery ? { authorization_token: installation.authorization } : {}),
  });
  route('post', start, async local => {
    const actor = browser(local);
    expect(await actor.request('get', '/session'), 200);
    const data = expect(await actor.request('post', start, payload(local, local.users[key])), 200);
    assert.equal(data.authenticated, false);
    assert.ok(/^[A-Z2-7]{16}$/.test(data.secret));
    local[key] = { actor, secret: data.secret };
  }, recovery
    // Valid destination credentials, so only the authorization grant can reject.
    // The destination's own grant stays unconsumed: the own control that runs
    // after this cross check starts its challenge with it.
    ? (local, other) => equivalent(
      authorization_token => local.guest.request('post', start, { ...credentials(local, local.users[key]), authorization_token }),
      other.authorization, wrongToken, 422, 'invalid_credentials')
    : (local, other) => equivalent(
      account => local.guest.request('post', start, payload(other, account)),
      other.users[key], absent, 422, 'invalid_credentials'),
  { crossFirst: true, changesState: recovery });
  route('post', confirm, async local => {
    const { actor, secret } = local[key];
    const data = expect(await actor.request('post', confirm, { code: local.otp(secret) }), 200);
    assert.equal(data.authenticated, true);
    assert.equal(data.recovery_codes.length, 8);
  }, async (local, other) => {
    // The destination has a pending challenge (started by the previous case's
    // own control); the foreign code must be rejected as an invalid code, not as
    // a missing challenge, and must match a known-wrong code's response.
    const { actor, secret } = local[key];
    // Both negative codes must lie outside every TOTP step the destination may accept
    // (previous, current, next, plus margin for a step boundary crossed mid-test).
    const accepted = new Set(local.window(secret));
    const sourceWindow = other.window(other[key].secret);
    const foreign = sourceWindow.slice(2, 4).find(code => !accepted.has(code));
    const wrong = ['000000', '000001', '000002'].find(code => !accepted.has(code) && !sourceWindow.includes(code));
    assert.ok(foreign && wrong, 'Negative codes must be outside the destination TOTP window');
    const attempts = () => local.sql('SELECT attempts FROM apollo_identity_mfa_recovery_challenges');
    const before = recovery ? Number(attempts()) : 0;
    await equivalent(code => actor.request('post', confirm, { code }), foreign, wrong, 422, 'invalid_code');
    // Only the attempt budget of the destination challenge may move (recovery).
    if (recovery) assert.equal(Number(attempts()), before + 2);
    if (recovery) {
      const sourceId = sessionId(other, other.recover.actor);
      const targetId = sessionId(local, actor);
      assert.ok(targetId !== sourceId, 'Pending recovery sessions must be distinct');
      const digest = () => [local.digest({ pendingSessions: [targetId] }), other.digest({ strict: true })];
      const beforeContext = digest();
      const Cookie = sealed(local, local, sourceId);
      const guest = expect(await send(local, 'get', '/session', undefined, { Cookie }), 200);
      assert.equal(guest.authenticated, false);
      // Bootstrap a valid destination CSRF for the presented session ID so
      // confirmation reaches recovery and rejects the absent local challenge.
      expect(await send(local, 'post', confirm, { code: other.otp(other.recover.secret) }, {
        Cookie, 'X-CSRF-TOKEN': guest.csrf_token,
      }), 409, 'enrollment_invalid');
      assert.deepEqual(digest(), beforeContext, 'Foreign context changed a pending challenge or either installation');
      // The case above proves session-store isolation: the foreign ID has no context
      // here. This one has a VALID destination recovery context under a different
      // session ID, so only the challenge-to-session binding can reject it, and it
      // must do so before spending an attempt (even with the correct local code).
      const cloneId = randomBytes(20).toString('hex');
      local.sql(`INSERT INTO sessions SELECT (jsonb_populate_record(null::sessions,
        to_jsonb(s) || jsonb_build_object('id', '${cloneId}'))).* FROM sessions s WHERE s.id = '${targetId}'`);
      try {
        const rebound = sealed(local, local, cloneId);
        const clone = expect(await send(local, 'get', '/session', undefined, { Cookie: rebound }), 200);
        assert.equal(clone.authenticated, false);
        const payload = Buffer.from(local.sql(`SELECT payload FROM sessions WHERE id = '${cloneId}'`), 'base64').toString('latin1');
        assert.ok(payload.includes('challenge_id'), 'Cloned session must carry the destination recovery context');
        const spent = Number(attempts());
        expect(await send(local, 'post', confirm, { code: local.otp(secret) }, {
          Cookie: rebound, 'X-CSRF-TOKEN': clone.csrf_token,
        }), 409, 'enrollment_invalid');
        assert.equal(Number(attempts()), spent, 'A session-binding rejection must not spend an attempt');
      } finally {
        local.sql(`DELETE FROM sessions WHERE id = '${cloneId}'`);
      }
    }
  }, {
    crossFirst: true, attempts: recovery,
    pendingSessions: installation => [sessionId(installation, installation[key].actor)],
  });
}

const requestPassword = '/session/password/request';
const enqueuePasswordReset = async (local, user) => {
  assert.equal(expect(await local.guest.request('post', requestPassword, { email: user.email }), 202).status,
    'reset_link_requested');
};
route('post', requestPassword, local => enqueuePasswordReset(local, local.users.reset), (local, other) => equivalent(
  email => local.guest.request('post', requestPassword, { email }),
  other.users.reset.email, absent.email, 202,
), { crossFirst: true, afterOwn: (pair, signal) => checkQueueIsolation(pair, enqueuePasswordReset, signal) });

const resetPassword = '/session/password/reset';
const resetPayload = (link, password) => ({ ...link, password, password_confirmation: password });
route('post', resetPassword, async local => {
  local.resetPassword = secondPassword();
  const data = expect(await local.guest.request('post', resetPassword, resetPayload(local.resetLink, local.resetPassword)), 200);
  assert.equal(data.status, 'password_reset');
}, (local, other) => equivalent(
  // An existing destination account, so only the token can reject. The own
  // control that runs after this cross check redeems the destination's own
  // token, proving the foreign attempt neither consumed nor invalidated it.
  token => local.guest.request('post', resetPassword, resetPayload({ email: local.users.reset.email, token }, other.password)),
  other.resetLink.token, wrongToken, 422, 'reset_invalid',
), { crossFirst: true });

const eventsPath = '/identity/security-events';
route('get', eventsPath, async local => {
  const data = expect(await admin(local, 'get', eventsPath), 200);
  assert.ok(data.some(event => event.user_id === local.users.reset.id && event.event === 'password_reset'));
}, foreignActor('get', eventsPath));

const revoke = '/session/revoke-others';
route('post', revoke, async local => {
  local.resetActor = await login(local, local.users.reset, local.resetPassword);
  const previous = await login(local, local.users.reset, local.resetPassword);
  assert.equal(expect(await local.resetActor.request('post', revoke, { password: local.resetPassword }), 200).authenticated, true);
  expect(await previous.request('get', '/identity'), 401, 'unauthenticated');
}, (local, other) => equivalent(
  password => local.resetActor.request('post', revoke, { password }),
  other.resetPassword, 'Synthetic incorrect password', 422, 'validation_failed',
));

const logout = '/session/logout';
route('post', logout, async local => {
  assert.equal(expect(await local.resetActor.request('post', logout), 200).authenticated, false);
}, async (local, other) => {
  const Cookie = ownCookie(local, local.resetActor);
  expect(await send(local, 'get', '/identity', undefined, { Cookie }), 200);
  assert.ok(local.resetActor.csrf() !== other.resetActor.csrf(), 'Own and foreign CSRF must differ');
  // The cookie remains valid in the destination. Only the submitted CSRF differs.
  expect(await send(local, 'post', logout, undefined, { Cookie, 'X-CSRF-TOKEN': other.resetActor.csrf() }),
    419, 'csrf_mismatch');
  for (const cookie of foreignCookies(local, other, other.resetActor)) {
    await equivalent(
      value => send(local, 'post', logout, undefined, { Cookie: value, 'X-CSRF-TOKEN': other.resetActor.csrf() }),
      cookie, '', 419, 'csrf_mismatch',
    );
  }
}, { crossFirst: true });

for (const resource of ['zones', 'places']) {
  const collection = '/catalog/' + resource;
  const command = (revision = 0) => ({
    operation_id: randomUUID(), expected_revision: revision, name: 'Synthetic isolation ' + resource,
    active: revision === 0, ...(resource === 'zones' ? { code: 'ISOLATION' } : { type: 'lodging' }),
  });
  const entry = installation => collection + '/' + installation.catalog[resource];
  route('post', collection, async local => {
    local.catalog ??= {};
    const input = command();
    const created = expect(await admin(local, 'post', collection, input), 200);
    assert.equal(created.id, input.operation_id);
    local.catalog[resource] = created.id;
  }, foreignActor('post', collection, () => command()));
  route('get', collection, async local => {
    assert.ok(expect(await admin(local, 'get', collection), 200).some(record => record.id === local.catalog[resource]));
  }, foreignActor('get', collection));
  route('get', collection + '/{id}', async local => {
    assert.equal(expect(await admin(local, 'get', entry(local)), 200).id, local.catalog[resource]);
  }, (local, other) => equivalent(id => admin(local, 'get', collection + '/' + id),
    other.catalog[resource], absent.membership, 404, 'not_found'));
  route('patch', collection + '/{id}', async local => {
    assert.equal(expect(await admin(local, 'patch', entry(local), command(1)), 200).revision, 2);
  }, (local, other) => equivalent(id => admin(local, 'patch', collection + '/' + id, command(1)),
    other.catalog[resource], absent.membership, 404, 'not_found'));
  route('get', collection + '/{id}/history', async local => {
    assert.equal(expect(await admin(local, 'get', entry(local) + '/history'), 200).length, 2);
  }, (local, other) => equivalent(id => admin(local, 'get', collection + '/' + id + '/history'),
    other.catalog[resource], absent.membership, 404, 'not_found'));
}

for (const kind of ['agencies', 'contacts', 'suppliers']) {
  const nested = kind === 'contacts';
  const declared = nested ? '/parties/agencies/{agency}/contacts' : '/parties/' + kind;
  const collection = installation => nested ? '/parties/agencies/' + installation.parties.agencies + '/contacts' : declared;
  const entry = installation => collection(installation) + '/' + installation.parties[kind];
  const input = (revision = 0) => ({
    operation_id: randomUUID(), expected_revision: revision, active: revision === 0 || kind === 'agencies',
    ...(revision === 0 ? { partner: { name: 'Synthetic isolation ' + kind } } : {}),
    ...(kind === 'agencies' ? { reference_policy: 'optional' } : kind === 'suppliers' ? { services: ['transport'] } : {}),
  });
  const rejectActor = (local, other, method, body) => equivalent(
    membershipId => admin(local, method, collection(local), body, membershipId),
    other.users.admin.membership, absent.membership, 403, 'access_denied',
  );
  const rejectTarget = (local, other, method, tail = '') => equivalent(
    id => admin(local, method, collection(local) + '/' + id + tail, method === 'patch' ? input(1) : undefined),
    other.parties[kind], absent.membership, 404, 'not_found',
  );
  route('post', declared, async local => {
    local.parties ??= {};
    const body = input();
    const created = expect(await admin(local, 'post', collection(local), body), 200);
    assert.equal(created.id, body.operation_id);
    local.parties[kind] = created.id;
  }, (local, other) => rejectActor(local, other, 'post', input()));
  route('get', declared, async local => {
    assert.ok(expect(await admin(local, 'get', collection(local)), 200).some(row => row.id === local.parties[kind]));
  }, (local, other) => rejectActor(local, other, 'get'));
  route('get', declared + '/{id}', async local => {
    assert.equal(expect(await admin(local, 'get', entry(local)), 200).id, local.parties[kind]);
  }, (local, other) => rejectTarget(local, other, 'get'));
  route('patch', declared + '/{id}', async local => {
    assert.equal(expect(await admin(local, 'patch', entry(local), input(1)), 200).revision, 2);
  }, (local, other) => rejectTarget(local, other, 'patch'));
  route('get', declared + '/{id}/history', async local => {
    const history = expect(await admin(local, 'get', entry(local) + '/history'), 200);
    assert.equal(history.length, 2);
    assert.ok(history.every(change => !('actor_membership_id' in change) && !('fingerprint' in change)));
  }, (local, other) => rejectTarget(local, other, 'get', '/history'));
}

const ratePath = '/rates/transfers';
const rateBody = (fixture, revision = 0) => ({
  operation_id: randomUUID(), expected_revision: revision, active: true, applies_both_directions: false,
  origin_id: fixture.origin, zone_id: fixture.zone, mode: 'private', vehicle: 'Synthetic Van',
  max_passengers: 4, charge_unit: 'service', currency: 'USD', amount: revision === 0 ? '0.10' : '0.20',
  starts_on: '2031-01-01', ends_on: '2031-02-01',
});
const rateEntry = installation => ratePath + '/' + installation.rates.id;
const rateOptions = (origin, zone) => ratePath + '/options?' + new URLSearchParams({
  origin_id: origin, zone_id: zone, mode: 'private', date: '2031-01-01', passengers: '4',
});
route('post', ratePath, async local => {
  const catalogCommand = fields => ({ operation_id: randomUUID(), expected_revision: 0, active: true, ...fields });
  const origin = expect(await admin(local, 'post', '/catalog/places',
    catalogCommand({ name: 'Synthetic isolation port', type: 'seaport' })), 200).id;
  const zone = expect(await admin(local, 'post', '/catalog/zones',
    catalogCommand({ name: 'Synthetic isolation rate zone', code: 'ISO-RATE' })), 200).id;
  const input = rateBody({ origin, zone });
  const created = expect(await admin(local, 'post', ratePath, input), 200);
  assert.equal(created.id, input.operation_id);
  local.rates = { id: created.id, origin, zone };
}, async (local, other) => {
  await foreignActor('post', ratePath, () => rateBody(local.rates))(local, other);
  await equivalent(id => admin(local, 'post', ratePath, rateBody({ origin: id, zone: local.rates.zone })),
    other.rates.origin, absent.membership, 422, 'validation_failed');
});
route('get', ratePath, async local => {
  assert.deepEqual(expect(await admin(local, 'get', ratePath), 200).map(row => row.id), [local.rates.id]);
}, foreignActor('get', ratePath));
route('get', ratePath + '/options', async local => {
  assert.deepEqual(expect(await admin(local, 'get', rateOptions(local.rates.origin, local.rates.zone)), 200).map(row => row.id), [local.rates.id]);
}, async (local, other) => {
  await foreignActor('get', rateOptions(local.rates.origin, local.rates.zone))(local, other);
  assert.deepEqual(expect(await admin(local, 'get', rateOptions(other.rates.origin, other.rates.zone)), 200), []);
});
route('get', ratePath + '/{id}', async local => {
  assert.equal(expect(await admin(local, 'get', rateEntry(local)), 200).amount, '0.10');
}, (local, other) => equivalent(id => admin(local, 'get', ratePath + '/' + id),
  other.rates.id, absent.membership, 404, 'not_found'));
route('patch', ratePath + '/{id}', async local => {
  assert.equal(expect(await admin(local, 'patch', rateEntry(local), rateBody(local.rates, 1)), 200).revision, 2);
}, (local, other) => equivalent(id => admin(local, 'patch', ratePath + '/' + id, rateBody(local.rates, 1)),
  other.rates.id, absent.membership, 404, 'not_found'));
route('get', ratePath + '/{id}/history', async local => {
  const history = expect(await admin(local, 'get', rateEntry(local) + '/history'), 200);
  assert.equal(history.length, 2);
  assert.ok(history.every(change => !('actor_membership_id' in change) && !('fingerprint' in change)));
}, (local, other) => equivalent(id => admin(local, 'get', ratePath + '/' + id + '/history'),
  other.rates.id, absent.membership, 404, 'not_found'));

const reservationPath = '/reservations';
const reservationBody = (fixture, revision = 0) => ({
  operation_id: randomUUID(), expected_revision: revision,
  type: 'transfer',
  holder_name: 'Synthetic Isolation Holder',
  ...(revision > 0 ? { email: null, phone: null, members: [], language: null, public_notes: null, internal_notes: null } : {}),
  adults: 2, children: 0, infants: 0, source: 'office',
  routes: [{
    ...(revision > 0 ? { id: fixture.routeId } : {}),
    origin_id: fixture.origin, destination_id: fixture.destination,
    scheduled_at: '2031-01-01T14:00:00-04:00', mode: 'private',
    ...(revision > 0 ? { flight: null, lead_name: null, adults: null, children: null, infants: null } : {}),
    rate: revision === 0
      ? { choice: 'authorized', id: fixture.rateId, revision: fixture.rateRevision }
      : { choice: 'keep' },
  }],
});
const reservationEntry = installation => reservationPath + '/' + installation.reservations.id;
route('post', reservationPath, async local => {
  const destination = expect(await admin(local, 'post', '/catalog/places', {
    operation_id: randomUUID(), expected_revision: 0, name: 'Synthetic isolation lodging',
    type: 'lodging', active: true, zone_assignment: { zone_id: local.rates.zone, starts_on: '2031-01-01' },
  }), 200).id;
  const fixture = { origin: local.rates.origin, destination, rateId: local.rates.id, rateRevision: 2 };
  const input = reservationBody(fixture);
  const created = expect(await admin(local, 'post', reservationPath, input), 200);
  assert.equal(created.id, input.operation_id);
  assert.equal(created.code, 'R-000001');
  local.reservations = { ...fixture, id: created.id, code: created.code, routeId: created.routes[0].id };
}, async (local, other) => {
  await foreignActor('post', reservationPath, () => reservationBody(local.reservations))(local, other);
  await equivalent(id => admin(local, 'post', reservationPath, reservationBody({ ...local.reservations, origin: id })),
    other.reservations.origin, absent.membership, 422, 'validation_failed');
  await equivalent(id => admin(local, 'post', reservationPath, reservationBody({ ...local.reservations, destination: id })),
    other.reservations.destination, absent.membership, 422, 'validation_failed');
  await equivalent(id => admin(local, 'post', reservationPath, reservationBody({ ...local.reservations, rateId: id })),
    other.reservations.rateId, absent.membership, 409, 'rate_changed');
});
route('get', reservationPath, async local => {
  assert.deepEqual(expect(await admin(local, 'get', reservationPath), 200).map(row => row.id), [local.reservations.id]);
}, foreignActor('get', reservationPath));
route('get', reservationPath + '/representatives', async local => {
  const rows = expect(await admin(local, 'get', reservationPath + '/representatives'), 200);
  assert.ok(rows.some(row => row.id === local.users.admin.id));
  assert.ok(rows.every(row => Object.keys(row).sort().join(',') === 'id,name'));
}, foreignActor('get', reservationPath + '/representatives'));
route('get', reservationPath + '/calendar', async local => {
  assert.deepEqual(expect(await admin(local, 'get', reservationPath + '/calendar?date_from=2031-01-01&date_to=2031-01-01'), 200),
    [{ date: '2031-01-01', transfers: 1, excursions: 0, suspended: 0 }]);
}, foreignActor('get', reservationPath + '/calendar?date_from=2031-01-01&date_to=2031-01-01'));
route('get', reservationPath + '/calendar/{date}', async local => {
  assert.deepEqual(expect(await admin(local, 'get', reservationPath + '/calendar/2031-01-01'), 200).map(row => row.reservation_id), [local.reservations.id]);
}, foreignActor('get', reservationPath + '/calendar/2031-01-01'));
route('get', reservationPath + '/{id}', async local => {
  assert.equal(expect(await admin(local, 'get', reservationEntry(local)), 200).id, local.reservations.id);
}, (local, other) => equivalent(id => admin(local, 'get', reservationPath + '/' + id),
  other.reservations.id, absent.membership, 404, 'not_found'));
route('patch', reservationPath + '/{id}', async local => {
  assert.equal(expect(await admin(local, 'patch', reservationEntry(local), reservationBody(local.reservations, 1)), 200).revision, 2);
}, async (local, other) => {
  await equivalent(id => admin(local, 'patch', reservationPath + '/' + id, reservationBody(local.reservations, 1)),
    other.reservations.id, absent.membership, 404, 'not_found');
  await equivalent(routeId => admin(local, 'patch', reservationEntry(local), reservationBody({ ...local.reservations, routeId }, 2)),
    other.reservations.routeId, absent.membership, 422, 'validation_failed');
});

const settingsPath = reservationPath + '/voucher-settings';
const settingsBody = (local, revision) => ({ operation_id: randomUUID(), expected_revision: revision, logo: { action: 'keep' },
  company: { ...local.voucherSettings.company, trade_name: local.descriptor.operator_id }, instructions: local.voucherSettings.instructions });
route('get', settingsPath, async local => {
  local.voucherSettings = expect(await admin(local, 'get', settingsPath), 200);
  assert.equal(local.voucherSettings.revision, 0, 'Settings saved by the other installation must not appear');
}, foreignActor('get', settingsPath));
route('post', settingsPath, async local => {
  const saved = expect(await admin(local, 'post', settingsPath, settingsBody(local, 0)), 200);
  assert.deepEqual([saved.revision, saved.company.trade_name], [1, local.descriptor.operator_id]);
}, foreignActor('post', settingsPath, local => settingsBody(local, 1)));
route('get', settingsPath + '/history', async local => {
  assert.deepEqual(expect(await admin(local, 'get', settingsPath + '/history'), 200).map(change => change.after.company.trade_name), [local.descriptor.operator_id]);
}, foreignActor('get', settingsPath + '/history'));
route('get', reservationPath + '/{id}/voucher', async local => {
  assert.equal(expect(await admin(local, 'get', reservationEntry(local) + '/voucher'), 200).code, local.reservations.code);
}, (local, other) => equivalent(id => admin(local, 'get', reservationPath + '/' + id + '/voucher'),
  other.reservations.id, absent.membership, 404, 'not_found'));
route('post', reservationPath + '/{id}/voucher/issues', async local => {
  const { revision } = expect(await admin(local, 'get', reservationEntry(local)), 200);
  const issue = expect(await admin(local, 'post', reservationEntry(local) + '/voucher/issues',
    { operation_id: randomUUID(), expected_revision: revision }), 200);
  assert.equal(issue.reservation_id, local.reservations.id);
  local.voucherIssue = issue.id;
}, (local, other) => equivalent(id => admin(local, 'post', reservationPath + '/' + id + '/voucher/issues',
  { operation_id: randomUUID(), expected_revision: 1 }), other.reservations.id, absent.membership, 404, 'not_found'));
route('get', reservationPath + '/{id}/voucher/issues/{issue}/pdf', async local => {
  assert.match(expect(await admin(local, 'get', reservationEntry(local) + '/voucher/issues/' + local.voucherIssue + '/pdf'), 200), /^%PDF-/);
}, async (local, other) => {
  await equivalent(id => admin(local, 'get', reservationPath + '/' + id + '/voucher/issues/' + local.voucherIssue + '/pdf'),
    other.reservations.id, absent.membership, 404, 'not_found');
  await equivalent(issue => admin(local, 'get', reservationEntry(local) + '/voucher/issues/' + issue + '/pdf'),
    other.voucherIssue, absent.membership, 404, 'not_found');
});
route('get', reservationPath + '/{id}/operational-status', async local => {
  const status = expect(await admin(local, 'get', reservationEntry(local) + '/operational-status'), 200);
  assert.equal(status.reservation_id, local.reservations.id);
  assert.equal(status.routes[0].route_id, local.reservations.routeId);
}, (local, other) => equivalent(id => admin(local, 'get', reservationPath + '/' + id + '/operational-status'),
  other.reservations.id, absent.membership, 404, 'not_found'));
route('get', reservationPath + '/{id}/history', async local => {
  const history = expect(await admin(local, 'get', reservationEntry(local) + '/history'), 200);
  assert.equal(history.length, 2);
  assert.ok(history.every(change => !('actor_membership_id' in change) && !('fingerprint' in change)));
}, (local, other) => equivalent(id => admin(local, 'get', reservationPath + '/' + id + '/history'),
  other.reservations.id, absent.membership, 404, 'not_found'));

const excursionPath = '/excursions';
const excursionBody = (fixture, revision = 0) => ({
  operation_id: randomUUID(), expected_revision: revision,
  name: revision === 0 ? 'Synthetic isolation excursion' : 'Synthetic isolation excursion revised',
  ...(revision > 0 ? { description: null, duration_minutes: 180, min_passengers: 1, max_passengers: 12 } : {}),
  active: true, transport_included: false, children_allowed: true, infants_allowed: false,
  weekdays: [1, 3, 5], seasons: [], closed_dates: [],
  shifts: [{ ...(fixture.shiftId ? { id: fixture.shiftId } : {}), name: 'Morning', departure_time: '09:00', active: true }],
  supplier_ids: fixture.supplierId ? [fixture.supplierId] : [],
});
const pickupBody = (fixture, revision = 0) => ({
  operation_id: randomUUID(), expected_revision: revision,
  place_id: fixture.placeId, shift_id: fixture.shiftId, supplier_id: fixture.supplierId,
  pickup_time: revision === 0 ? '08:15' : '08:30',
  location: revision === 0 ? 'Main lobby' : 'Side entrance',
  ...(revision > 0 ? { instructions: null } : {}),
  active: true,
});
const excursionEntry = installation => excursionPath + '/' + installation.excursions.id;
const pickupCollection = installation => excursionEntry(installation) + '/pickups';
const pickupEntry = installation => pickupCollection(installation) + '/' + installation.excursions.pickupId;
route('post', excursionPath, async local => {
  const supplierId = expect(await admin(local, 'post', '/parties/suppliers', {
    operation_id: randomUUID(), expected_revision: 0, active: true,
    partner: { name: 'Synthetic isolation excursion supplier' }, services: ['excursion'],
  }), 200).id;
  const fixture = { supplierId, placeId: local.reservations.destination };
  const input = excursionBody(fixture);
  const created = expect(await admin(local, 'post', excursionPath, input), 200);
  assert.equal(created.id, input.operation_id);
  local.excursions = { ...fixture, id: created.id, shiftId: created.shifts[0].id };
}, async (local, other) => {
  await foreignActor('post', excursionPath, () => excursionBody({ supplierId: local.excursions.supplierId }))(local, other);
  await equivalent(id => admin(local, 'post', excursionPath, excursionBody({ supplierId: id })),
    other.excursions.supplierId, absent.membership, 422, 'validation_failed');
});
route('get', excursionPath, async local => {
  assert.ok(expect(await admin(local, 'get', excursionPath), 200).some(row => row.id === local.excursions.id));
}, foreignActor('get', excursionPath));
route('get', excursionPath + '/{id}', async local => {
  assert.equal(expect(await admin(local, 'get', excursionEntry(local)), 200).id, local.excursions.id);
}, (local, other) => equivalent(id => admin(local, 'get', excursionPath + '/' + id),
  other.excursions.id, absent.membership, 404, 'not_found'));
route('patch', excursionPath + '/{id}', async local => {
  assert.equal(expect(await admin(local, 'patch', excursionEntry(local), excursionBody(local.excursions, 1)), 200).revision, 2);
}, (local, other) => equivalent(id => admin(local, 'patch', excursionPath + '/' + id, excursionBody(local.excursions, 1)),
  other.excursions.id, absent.membership, 404, 'not_found'));
route('get', excursionPath + '/{id}/history', async local => {
  const history = expect(await admin(local, 'get', excursionEntry(local) + '/history'), 200);
  assert.equal(history.length, 2);
  assert.ok(history.every(change => !('actor_membership_id' in change) && !('fingerprint' in change)));
}, (local, other) => equivalent(id => admin(local, 'get', excursionPath + '/' + id + '/history'),
  other.excursions.id, absent.membership, 404, 'not_found'));
route('get', excursionPath + '/{id}/availability', async local => {
  const avail = expect(await admin(local, 'get', excursionEntry(local) + '/availability?date=2031-01-01&adults=2&children=0&infants=0'), 200);
  assert.equal(avail.available, true);
}, (local, other) => equivalent(id => admin(local, 'get', excursionPath + '/' + id + '/availability?date=2031-01-01&adults=2&children=0&infants=0'),
  other.excursions.id, absent.membership, 404, 'not_found'));
route('post', excursionPath + '/{id}/pickups', async local => {
  const input = pickupBody(local.excursions);
  const created = expect(await admin(local, 'post', pickupCollection(local), input), 200);
  assert.equal(created.id, input.operation_id);
  local.excursions.pickupId = created.id;
}, async (local, other) => {
  await equivalent(id => admin(local, 'post', excursionPath + '/' + id + '/pickups', pickupBody(local.excursions)),
    other.excursions.id, absent.membership, 404, 'not_found');
  await equivalent(id => admin(local, 'post', pickupCollection(local), pickupBody({ ...local.excursions, placeId: id })),
    other.excursions.placeId, absent.membership, 422, 'validation_failed');
});
route('get', excursionPath + '/{id}/pickups', async local => {
  assert.deepEqual(expect(await admin(local, 'get', pickupCollection(local)), 200).map(row => row.id), [local.excursions.pickupId]);
}, (local, other) => equivalent(id => admin(local, 'get', excursionPath + '/' + id + '/pickups'),
  other.excursions.id, absent.membership, 404, 'not_found'));
route('get', excursionPath + '/{id}/pickup', async local => {
  const query = new URLSearchParams({ place_id: local.excursions.placeId, shift_id: local.excursions.shiftId, supplier_id: local.excursions.supplierId });
  assert.equal(expect(await admin(local, 'get', excursionEntry(local) + '/pickup?' + query), 200).id, local.excursions.pickupId);
}, (local, other) => equivalent(id => admin(local, 'get', excursionPath + '/' + id + '/pickup?place_id=' + local.excursions.placeId),
  other.excursions.id, absent.membership, 404, 'not_found'));
route('get', excursionPath + '/{id}/pickups/{pickup}', async local => {
  assert.equal(expect(await admin(local, 'get', pickupEntry(local)), 200).id, local.excursions.pickupId);
}, (local, other) => equivalent(id => admin(local, 'get', pickupCollection(local) + '/' + id),
  other.excursions.pickupId, absent.membership, 404, 'not_found'));
route('patch', excursionPath + '/{id}/pickups/{pickup}', async local => {
  assert.equal(expect(await admin(local, 'patch', pickupEntry(local), pickupBody(local.excursions, 1)), 200).revision, 2);
}, (local, other) => equivalent(id => admin(local, 'patch', pickupCollection(local) + '/' + id, pickupBody(local.excursions, 1)),
  other.excursions.pickupId, absent.membership, 404, 'not_found'));
route('get', excursionPath + '/{id}/pickups/{pickup}/history', async local => {
  const history = expect(await admin(local, 'get', pickupEntry(local) + '/history'), 200);
  assert.equal(history.length, 2);
  assert.ok(history.every(change => !('actor_membership_id' in change) && !('fingerprint' in change)));
}, (local, other) => equivalent(id => admin(local, 'get', pickupCollection(local) + '/' + id + '/history'),
  other.excursions.pickupId, absent.membership, 404, 'not_found'));

const excursionRatePath = '/rates/excursions';
const excursionRateBody = (fixture, revision = 0) => ({
  operation_id: randomUUID(), expected_revision: revision, excursion_id: fixture.id, shift_id: fixture.shiftId, agency_id: null,
  charge_unit: 'person', currency: 'USD', amount: revision === 0 ? '80.00' : '90.00', child_amount: '40.00', infant_amount: '0.00',
  max_passengers: null, unit_name: null, unit_capacity: null, starts_on: '2031-01-01', ends_on: null, active: true,
});
const excursionRateEntry = installation => excursionRatePath + '/' + installation.excursions.rateId;
const excursionRateOptions = fixture => excursionRatePath + '/options?' + new URLSearchParams({
  excursion_id: fixture.id, shift_id: fixture.shiftId, date: '2031-01-01', adults: '2', children: '1', infants: '0',
});
route('post', excursionRatePath, async local => {
  const input = excursionRateBody(local.excursions);
  const created = expect(await admin(local, 'post', excursionRatePath, input), 200);
  assert.equal(created.id, input.operation_id);
  local.excursions.rateId = created.id;
}, async (local, other) => {
  await foreignActor('post', excursionRatePath, () => excursionRateBody(local.excursions))(local, other);
  await equivalent(id => admin(local, 'post', excursionRatePath, excursionRateBody({ id, shiftId: null })),
    other.excursions.id, absent.membership, 422, 'validation_failed');
  await equivalent(id => admin(local, 'post', excursionRatePath, excursionRateBody({ ...local.excursions, shiftId: id })),
    other.excursions.shiftId, absent.membership, 422, 'validation_failed');
});
route('get', excursionRatePath, async local => {
  assert.deepEqual(expect(await admin(local, 'get', excursionRatePath), 200).map(row => row.id), [local.excursions.rateId]);
}, foreignActor('get', excursionRatePath));
route('get', excursionRatePath + '/options', async local => {
  const options = expect(await admin(local, 'get', excursionRateOptions(local.excursions)), 200);
  assert.deepEqual(options.map(row => [row.id, row.quote.total]), [[local.excursions.rateId, '200.00']]);
}, async (local, other) => {
  await foreignActor('get', excursionRateOptions(local.excursions))(local, other);
  assert.deepEqual(expect(await admin(local, 'get', excursionRateOptions(other.excursions)), 200), []);
});
route('get', excursionRatePath + '/{id}', async local => {
  assert.equal(expect(await admin(local, 'get', excursionRateEntry(local)), 200).amount, '80.00');
}, (local, other) => equivalent(id => admin(local, 'get', excursionRatePath + '/' + id),
  other.excursions.rateId, absent.membership, 404, 'not_found'));
route('patch', excursionRatePath + '/{id}', async local => {
  assert.equal(expect(await admin(local, 'patch', excursionRateEntry(local), excursionRateBody(local.excursions, 1)), 200).revision, 2);
}, (local, other) => equivalent(id => admin(local, 'patch', excursionRatePath + '/' + id, excursionRateBody(local.excursions, 1)),
  other.excursions.rateId, absent.membership, 404, 'not_found'));
route('get', excursionRatePath + '/{id}/history', async local => {
  const history = expect(await admin(local, 'get', excursionRateEntry(local) + '/history'), 200);
  assert.equal(history.length, 2);
  assert.ok(history.every(change => !('actor_membership_id' in change) && !('fingerprint' in change)));
}, (local, other) => equivalent(id => admin(local, 'get', excursionRatePath + '/' + id + '/history'),
  other.excursions.rateId, absent.membership, 404, 'not_found'));

for (const kind of ['transfers', 'excursions']) {
  const path = '/rates/supplier-' + kind;
  const key = 'supplier-' + kind;
  const service = local => kind === 'transfers'
    ? { ...rateBody(local.rates), child_amount: null, infant_amount: null }
    : (({ agency_id: _agency, ...body }) => body)(excursionRateBody(local.excursions));
  const body = (local, supplier, revision = 0) => ({
    ...service(local), operation_id: randomUUID(), expected_revision: revision, supplier_id: supplier, amount: revision === 0 ? '30.00' : '35.00',
  });
  const supplier = installation => installation.supplierRates[kind];
  const entry = installation => path + '/' + installation.supplierRates[key];
  const rejectTarget = (local, other, method, tail = '') => equivalent(
    id => admin(local, method, path + '/' + id + tail, method === 'patch' ? body(local, supplier(local), 1) : undefined),
    other.supplierRates[key], absent.membership, 404, 'not_found',
  );
  route('post', path, async local => {
    local.supplierRates ??= {};
    local.supplierRates[kind] = expect(await admin(local, 'post', '/parties/suppliers', {
      operation_id: randomUUID(), expected_revision: 0, active: true, partner: { name: 'Synthetic isolation rated supplier ' + kind },
      services: [kind === 'transfers' ? 'transport' : 'excursion'],
    }), 200).id;
    const input = body(local, supplier(local));
    assert.equal(expect(await admin(local, 'post', path, input), 200).id, input.operation_id);
    local.supplierRates[key] = input.operation_id;
  }, async (local, other) => {
    await foreignActor('post', path, () => body(local, supplier(local)))(local, other);
    await equivalent(id => admin(local, 'post', path, body(local, id)), supplier(other), absent.membership, 422, 'validation_failed');
  });
  route('get', path, async local => {
    assert.deepEqual(expect(await admin(local, 'get', path), 200).map(row => row.id), [local.supplierRates[key]]);
  }, foreignActor('get', path));
  route('get', path + '/{id}', async local => {
    assert.equal(expect(await admin(local, 'get', entry(local)), 200).amount, '30.00');
  }, (local, other) => rejectTarget(local, other, 'get'));
  route('patch', path + '/{id}', async local => {
    assert.equal(expect(await admin(local, 'patch', entry(local), body(local, supplier(local), 1)), 200).revision, 2);
  }, (local, other) => rejectTarget(local, other, 'patch'));
  route('get', path + '/{id}/history', async local => {
    const history = expect(await admin(local, 'get', entry(local) + '/history'), 200);
    assert.deepEqual(history.map(change => change.after.amount), ['35.00', '30.00']);
    assert.ok(history.every(change => !('actor_membership_id' in change) && !('fingerprint' in change)));
  }, (local, other) => rejectTarget(local, other, 'get', '/history'));
}

const operationsPath = '/operations';
route('get', operationsPath + '/services', async local => {
  const rows = expect(await admin(local, 'get', operationsPath + '/services?date=2031-01-01'), 200);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'transfer');
  assert.equal(rows[0].reservation_id, local.reservations.id);
  local.operations = { serviceId: rows[0].id, missionId: rows[0].mission_id, revision: rows[0].revision };
}, foreignActor('get', operationsPath + '/services?date=2031-01-01'));
route('get', operationsPath + '/suppliers', async local => {
  const suppliers = expect(await admin(local, 'get', operationsPath + '/suppliers'), 200);
  assert.ok(Array.isArray(suppliers));
  const excursionSuppliers = expect(await admin(local, 'get', `${operationsPath}/suppliers?service=excursion&excursion_id=${local.excursions.id}`), 200);
  assert.deepEqual(excursionSuppliers.map(s => s.id), [local.excursions.supplierId]);
}, async (local, other) => {
  await foreignActor('get', operationsPath + '/suppliers')(local, other);
  await equivalent(id => admin(local, 'get', `${operationsPath}/suppliers?service=excursion&excursion_id=${id}`),
    other.excursions.id, absent.membership, 404, 'not_found');
});
route('get', operationsPath + '/services/{id}', async local => {
  assert.equal(expect(await admin(local, 'get', `${operationsPath}/services/${local.operations.serviceId}`), 200).id, local.operations.serviceId);
}, (local, other) => equivalent(id => admin(local, 'get', `${operationsPath}/services/${id}`),
  other.operations.serviceId, absent.membership, 404, 'not_found'));
// A registered pair for each own assignment: typed names are rejected.
const registeredFleet = async local => {
  const create = async (kind, fields) => expect(await admin(local, 'post', `${operationsPath}/${kind}`, {
    operation_id: randomUUID(), expected_revision: 0, active: true, unavailability: [], ...fields,
  }), 200).id;
  const pair = {
    kind: 'own',
    driver_id: await create('drivers', { name: 'Chofer Sintético', phone: null, languages: [], license_expires_on: null }),
    vehicle_id: await create('vehicles', { name: 'Van Sintética', plate: null, vehicle_type: 'Van', passenger_capacity: 999, luggage_capacity: null }),
  };
  (local.registered ??= []).push(pair);
  return pair;
};
// Listings stay exact: this installation's route-created resource plus the pairs registered above.
const ownFleet = (local, kind) => [local.fleet[kind],
  ...(local.registered ?? []).map(pair => pair[kind === 'drivers' ? 'driver_id' : 'vehicle_id'])].sort();
route('post', operationsPath + '/missions/{id}/assignment', async local => {
  const updated = expect(await admin(local, 'post', `${operationsPath}/missions/${local.operations.missionId}/assignment`, {
    operation_id: randomUUID(), expected_revision: local.operations.revision,
    assignment: { kind: 'supplier', supplier_id: local.supplierRates.transfers }, reason: null,
  }), 200);
  assert.equal(updated.planning_status, 'assigned');
  local.operations.revision = updated.revision;
}, async (local, other) => {
  await equivalent(id => admin(local, 'post', `${operationsPath}/missions/${id}/assignment`, {
    operation_id: randomUUID(), expected_revision: 1,
    assignment: { kind: 'own', driver_id: randomUUID(), vehicle_id: randomUUID() }, reason: null,
  }), other.operations.missionId, absent.membership, 404, 'not_found');
});
route('post', operationsPath + '/missions/{id}/route-review', async local => {
  const baseBody = reservationBody(local.reservations, 2);
  expect(await admin(local, 'patch', reservationEntry(local), {
    ...baseBody, adults: 3,
    routes: [{ ...baseBody.routes[0], rate: { choice: 'authorized', id: local.reservations.rateId, revision: local.reservations.rateRevision } }],
  }), 200);
  const reviewed = expect(await admin(local, 'post', `${operationsPath}/missions/${local.operations.missionId}/route-review`, {
    operation_id: randomUUID(), expected_revision: local.operations.revision + 1, reason: 'Horario revisado',
  }), 200);
  assert.equal(reviewed.route_changed, false);
  local.operations.revision = reviewed.revision;
}, (local, other) => equivalent(id => admin(local, 'post', `${operationsPath}/missions/${id}/route-review`, {
  operation_id: randomUUID(), expected_revision: 1, reason: 'Horario revisado',
}), other.operations.missionId, absent.membership, 404, 'not_found'));
route('post', operationsPath + '/missions/{id}/transitions', async local => {
  const transitioned = expect(await admin(local, 'post', `${operationsPath}/missions/${local.operations.missionId}/transitions`, {
    operation_id: randomUUID(), expected_revision: local.operations.revision, target_status: 'in_progress', reason: null,
  }), 200);
  assert.equal(transitioned.execution_status, 'in_progress');
  local.operations.revision = transitioned.revision;
}, (local, other) => equivalent(id => admin(local, 'post', `${operationsPath}/missions/${id}/transitions`, {
  operation_id: randomUUID(), expected_revision: 1, target_status: 'in_progress', reason: null,
}), other.operations.missionId, absent.membership, 404, 'not_found'));
route('post', operationsPath + '/missions/{id}/no-show', async local => {
  const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Santo_Domingo' });
  const baseBody = reservationBody(local.reservations);
  const res = expect(await admin(local, 'post', reservationPath, {
    ...baseBody,
    routes: [{ ...baseBody.routes[0], scheduled_at: `${yesterday}T10:00:00-04:00`, rate: { choice: 'pending' } }],
  }), 200);
  const [svc] = expect(await admin(local, 'get', `${operationsPath}/services?date=${yesterday}`), 200);
  const assigned = expect(await admin(local, 'post', `${operationsPath}/missions/${svc.mission_id}/assignment`, {
    operation_id: randomUUID(), expected_revision: svc.revision,
    assignment: await registeredFleet(local), reason: null,
  }), 200);
  const marked = expect(await admin(local, 'post', `${operationsPath}/missions/${svc.mission_id}/no-show`, {
    operation_id: randomUUID(), expected_revision: assigned.revision,
    arrived_at: `${yesterday}T10:00:00-04:00`, wait_ended_at: `${yesterday}T10:15:00-04:00`,
    contact_attempts: [{ channel: 'phone', attempted_at: `${yesterday}T10:05:00-04:00`, result: 'no_answer' }],
    reason: 'Pasajero no se presentó',
  }), 200);
  assert.equal(marked.execution_status, 'no_show');
  assert.equal(marked.no_show.wait_minutes, 15);
  assert.equal(res.id, marked.reservation_id);
}, (local, other) => equivalent(id => admin(local, 'post', `${operationsPath}/missions/${id}/no-show`, {
  operation_id: randomUUID(), expected_revision: 1,
  arrived_at: '2026-01-01T10:00:00-04:00', wait_ended_at: '2026-01-01T10:15:00-04:00',
  contact_attempts: [{ channel: 'phone', attempted_at: '2026-01-01T10:05:00-04:00', result: 'no_answer' }],
  reason: 'Aislamiento',
}), other.operations.missionId, absent.membership, 404, 'not_found'));
route('get', operationsPath + '/services/{id}/events', async local => {
  const events = expect(await admin(local, 'get', `${operationsPath}/services/${local.operations.serviceId}/events`), 200);
  assert.equal(events.length, 5);
  assert.ok(events.every(event => !('actor_membership_id' in event) && !('fingerprint' in event)));
}, (local, other) => equivalent(id => admin(local, 'get', `${operationsPath}/services/${id}/events`),
  other.operations.serviceId, absent.membership, 404, 'not_found'));

route('get', operationsPath + '/services/{id}/costs', async local => {
  const entries = expect(await admin(local, 'get', `${operationsPath}/services/${local.operations.serviceId}/costs`), 200);
  assert.equal(entries[0].rate_id, local.supplierRates['supplier-transfers']);
  assert.ok(entries.every(entry => entry.supplier_name !== undefined && !('actor_user_id' in entry)));
}, (local, other) => equivalent(id => admin(local, 'get', `${operationsPath}/services/${id}/costs`),
  other.operations.serviceId, absent.membership, 404, 'not_found'));
route('get', operationsPath + '/services/{id}/cost-options', async local => {
  const options = expect(await admin(local, 'get', `${operationsPath}/services/${local.operations.serviceId}/cost-options`), 200);
  assert.deepEqual(options.rates.map(rate => rate.rate_id), [local.supplierRates['supplier-transfers']]);
  local.operations.costRevision = options.revision;
}, (local, other) => equivalent(id => admin(local, 'get', `${operationsPath}/services/${id}/cost-options`),
  other.operations.serviceId, absent.membership, 404, 'not_found'));
const chooseCost = (local, serviceId, rateId) => admin(local, 'post', `${operationsPath}/services/${serviceId}/costs`, {
  operation_id: randomUUID(), expected_revision: local.operations.costRevision, rate_id: rateId, reason: 'Synthetic isolation',
});
route('post', operationsPath + '/services/{id}/costs', async local => {
  const rateId = local.supplierRates['supplier-transfers'];
  const chosen = expect(await chooseCost(local, local.operations.serviceId, rateId), 200);
  assert.deepEqual([chosen.chosen, chosen.rate_id, chosen.revision], [true, rateId, local.operations.costRevision + 1]);
  local.operations.costRevision = chosen.revision;
}, async (local, other) => {
  await equivalent(id => chooseCost(local, id, local.supplierRates['supplier-transfers']),
    other.operations.serviceId, absent.membership, 404, 'not_found');
  await equivalent(id => chooseCost(local, local.operations.serviceId, id),
    other.supplierRates['supplier-transfers'], absent.membership, 422, 'validation_failed');
});
const costPeriod = operationsPath + '/service-costs?from=2031-01-01&to=2031-01-31';
route('get', operationsPath + '/service-costs', async local => {
  assert.ok(Array.isArray(expect(await admin(local, 'get', costPeriod), 200)));
}, async (local, other) => {
  await foreignActor('get', costPeriod)(local, other);
  assert.deepEqual(expect(await admin(local, 'get', costPeriod + '&supplier_id=' + other.excursions.supplierId), 200), []);
});

const fleetBody = {
  drivers: revision => ({ operation_id: randomUUID(), expected_revision: revision, name: 'Chofer aislado', phone: null,
    languages: [], license_expires_on: null, active: true, unavailability: [] }),
  vehicles: revision => ({ operation_id: randomUUID(), expected_revision: revision, name: 'Unidad aislada', plate: null,
    vehicle_type: 'Van', passenger_capacity: 8, luggage_capacity: null, active: true, unavailability: [] }),
};
for (const [kind, body] of Object.entries(fleetBody)) {
  const path = `${operationsPath}/${kind}`;
  route('post', path, async local => {
    local.fleet = { ...local.fleet, [kind]: expect(await admin(local, 'post', path, body(0)), 200).id };
  }, foreignActor('post', path, () => body(0)));
  route('get', path, async local => {
    assert.deepEqual(expect(await admin(local, 'get', path), 200).map(row => row.id).sort(), ownFleet(local, kind));
  }, foreignActor('get', path));
  route('get', `${path}/{id}`, async local => {
    assert.equal(expect(await admin(local, 'get', `${path}/${local.fleet[kind]}`), 200).id, local.fleet[kind]);
  }, (local, other) => equivalent(id => admin(local, 'get', `${path}/${id}`), other.fleet[kind], absent.membership, 404, 'not_found'));
  route('patch', `${path}/{id}`, async local => {
    assert.equal(expect(await admin(local, 'patch', `${path}/${local.fleet[kind]}`, body(1)), 200).revision, 2);
  }, (local, other) => equivalent(id => admin(local, 'patch', `${path}/${id}`, body(1)), other.fleet[kind], absent.membership, 404, 'not_found'));
  route('get', `${path}/{id}/history`, async local => {
    const history = expect(await admin(local, 'get', `${path}/${local.fleet[kind]}/history`), 200);
    assert.equal(history.length, 2);
    assert.ok(history.every(change => !('actor_membership_id' in change) && !('fingerprint' in change)));
  }, (local, other) => equivalent(id => admin(local, 'get', `${path}/${id}/history`), other.fleet[kind], absent.membership, 404, 'not_found'));
}
route('get', operationsPath + '/missions/{id}/resources', async local => {
  const options = expect(await admin(local, 'get', `${operationsPath}/missions/${local.operations.missionId}/resources`), 200);
  assert.deepEqual(options.drivers.map(row => row.id).sort(), ownFleet(local, 'drivers'));
  assert.deepEqual(options.vehicles.map(row => row.id).sort(), ownFleet(local, 'vehicles'));
}, async (local, other) => {
  await equivalent(id => admin(local, 'get', `${operationsPath}/missions/${id}/resources`),
    other.operations.missionId, absent.membership, 404, 'not_found');
  // A foreign driver or vehicle is indistinguishable from one that does not exist.
  for (const field of ['driver_id', 'vehicle_id']) {
    await equivalent(id => admin(local, 'post', `${operationsPath}/missions/${local.operations.missionId}/assignment`, {
      operation_id: randomUUID(), expected_revision: local.operations.revision, reason: 'Aislamiento',
      assignment: { kind: 'own', driver_id: local.fleet.drivers, vehicle_id: local.fleet.vehicles, [field]: id },
    }), other.fleet[field === 'driver_id' ? 'drivers' : 'vehicles'], absent.membership, 422, 'validation_failed');
  }
});

const unplannedPath = operationsPath + '/unplanned-services';
const yesterdayAt = time => `${new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Santo_Domingo' })}T${time}:00-04:00`;
const unplannedBody = (places, overrides = {}) => ({
  operation_id: randomUUID(), expected_revision: 0, origin: 'go_show', lead_name: 'Pasajero aislado', adults: 1, children: 0, infants: 0,
  origin_id: places.origin, destination_id: places.destination, scheduled_at: yesterdayAt('15:00'), mode: 'private', flight: null, phone: null, language: null,
  claimed_agency_name: null, internal_note: null, authorized_by: 'Despacho', authorization_reason: 'Aislamiento',
  evidence: { available: false, kinds: [], note: null }, ...overrides,
});
const regularizationBody = (target, extra = {}, revision = 1) => ({
  operation_id: randomUUID(), expected_revision: revision, target_status: target, reason: 'Aislamiento', ...extra,
});
route('post', unplannedPath, async local => {
  local.unplanned = expect(await admin(local, 'post', unplannedPath, unplannedBody(local.reservations)), 200).id;
}, async (local, other) => {
  await foreignActor('post', unplannedPath, installation => unplannedBody(installation.reservations))(local, other);
  await equivalent(id => admin(local, 'post', unplannedPath, unplannedBody({ ...local.reservations, destination: id })),
    other.reservations.destination, absent.membership, 422, 'validation_failed');
});
route('get', unplannedPath, async local => {
  assert.deepEqual(expect(await admin(local, 'get', unplannedPath), 200).map(row => row.id), [local.unplanned]);
}, foreignActor('get', unplannedPath));
route('post', unplannedPath + '/{id}/regularization', async local => {
  const base = reservationBody(local.reservations);
  const reserved = expect(await admin(local, 'post', reservationPath, {
    ...base, routes: [{ ...base.routes[0], scheduled_at: yesterdayAt('16:00'), rate: { choice: 'pending' } }],
  }), 200);
  local.unplannedRoute = reserved.routes[0].id;
  const linked = expect(await admin(local, 'post', `${unplannedPath}/${local.unplanned}/regularization`,
    regularizationBody('regularized', { route_id: local.unplannedRoute })), 200);
  assert.equal(linked.reservation_id, reserved.id);
  const undone = expect(await admin(local, 'post', `${unplannedPath}/${local.unplanned}/regularization`, regularizationBody('investigating', {}, 2)), 200);
  assert.equal(undone.reservation_id, null);
}, async (local, other) => {
  await equivalent(id => admin(local, 'post', `${unplannedPath}/${id}/regularization`, regularizationBody('investigating', {}, 3)),
    other.unplanned, absent.membership, 404, 'not_found');
  // A foreign route is indistinguishable from one that does not exist.
  await equivalent(id => admin(local, 'post', `${unplannedPath}/${local.unplanned}/regularization`, regularizationBody('regularized', { route_id: id }, 3)),
    other.unplannedRoute, absent.membership, 422, 'validation_failed');
});
route('get', unplannedPath + '/{id}/regularization-events', async local => {
  const events = expect(await admin(local, 'get', `${unplannedPath}/${local.unplanned}/regularization-events`), 200);
  assert.deepEqual(events.map(event => event.after.status), ['investigating', 'regularized', 'pending']);
  assert.ok(events.every(event => !('actor_membership_id' in event) && !('fingerprint' in event)));
}, (local, other) => equivalent(id => admin(local, 'get', `${unplannedPath}/${id}/regularization-events`), other.unplanned, absent.membership, 404, 'not_found'));

const financePath = '/finance';
const exchangeRatePath = financePath + '/exchange-rates';
const exchangeRateBody = (fields, revision = 0) => ({ operation_id: randomUUID(), expected_revision: revision, ...fields });
route('post', exchangeRatePath, async local => {
  local.exchangeRate = expect(await admin(local, 'post', exchangeRatePath, exchangeRateBody({ rate_date: '2031-01-01', rate: '60.5' })), 200).id;
}, foreignActor('post', exchangeRatePath, () => exchangeRateBody({ rate_date: '2031-01-02', rate: '60.5' })));
route('get', exchangeRatePath, async local => {
  assert.deepEqual(expect(await admin(local, 'get', exchangeRatePath), 200).map(row => row.id), [local.exchangeRate]);
}, foreignActor('get', exchangeRatePath));
route('get', exchangeRatePath + '/{id}', async local => {
  assert.equal(expect(await admin(local, 'get', `${exchangeRatePath}/${local.exchangeRate}`), 200).rate, '60.50000000');
}, (local, other) => equivalent(id => admin(local, 'get', `${exchangeRatePath}/${id}`), other.exchangeRate, absent.membership, 404, 'not_found'));
route('patch', exchangeRatePath + '/{id}', async local => {
  assert.equal(expect(await admin(local, 'patch', `${exchangeRatePath}/${local.exchangeRate}`, exchangeRateBody({ rate: '61' }, 1)), 200).revision, 2);
}, (local, other) => equivalent(id => admin(local, 'patch', `${exchangeRatePath}/${id}`, exchangeRateBody({ rate: '62' }, 1)),
  other.exchangeRate, absent.membership, 404, 'not_found'));
route('post', exchangeRatePath + '/{id}/approval', async local => {
  assert.equal(expect(await admin(local, 'post', `${exchangeRatePath}/${local.exchangeRate}/approval`, exchangeRateBody({}, 2)), 200).status, 'approved');
}, (local, other) => equivalent(id => admin(local, 'post', `${exchangeRatePath}/${id}/approval`, exchangeRateBody({}, 2)),
  other.exchangeRate, absent.membership, 404, 'not_found'));
route('get', exchangeRatePath + '/{id}/history', async local => {
  const events = expect(await admin(local, 'get', `${exchangeRatePath}/${local.exchangeRate}/history`), 200);
  assert.deepEqual(events.map(event => event.action), ['approved', 'revised', 'proposed']);
  assert.ok(events.every(event => !('actor_membership_id' in event) && !('fingerprint' in event)));
}, (local, other) => equivalent(id => admin(local, 'get', `${exchangeRatePath}/${id}/history`), other.exchangeRate, absent.membership, 404, 'not_found'));
const periodPath = financePath + '/periods';
route('post', periodPath, async local => {
  local.period = expect(await admin(local, 'post', periodPath, exchangeRateBody({ month: '2031-01' })), 200).id;
}, foreignActor('post', periodPath, () => exchangeRateBody({ month: '2031-02' })));
route('get', periodPath, async local => {
  assert.deepEqual(expect(await admin(local, 'get', periodPath), 200).map(row => row.id), [local.period]);
}, foreignActor('get', periodPath));
route('post', periodPath + '/{id}/closure', async local => {
  assert.equal(expect(await admin(local, 'post', `${periodPath}/${local.period}/closure`, exchangeRateBody({}, 1)), 200).status, 'closed');
}, (local, other) => equivalent(id => admin(local, 'post', `${periodPath}/${id}/closure`, exchangeRateBody({}, 1)),
  other.period, absent.membership, 404, 'not_found'));
route('get', periodPath + '/{id}/history', async local => {
  const events = expect(await admin(local, 'get', `${periodPath}/${local.period}/history`), 200);
  assert.deepEqual(events.map(event => event.action), ['closed', 'opened']);
}, (local, other) => equivalent(id => admin(local, 'get', `${periodPath}/${id}/history`), other.period, absent.membership, 404, 'not_found'));
route('post', periodPath + '/{id}/reopening', async local => {
  local.approval = expect(await admin(local, 'post', `${periodPath}/${local.period}/reopening`, exchangeRateBody({ reason: 'Aislamiento' }, 2)), 200).id;
}, (local, other) => equivalent(id => admin(local, 'post', `${periodPath}/${id}/reopening`, exchangeRateBody({ reason: 'Aislamiento' }, 2)),
  other.period, absent.membership, 404, 'not_found'));
route('get', financePath + '/approvals', async local => {
  assert.deepEqual(expect(await admin(local, 'get', financePath + '/approvals'), 200).map(row => row.id), [local.approval]);
}, foreignActor('get', financePath + '/approvals'));
route('post', financePath + '/approvals/{id}/decision', async local => {
  // The requester cannot decide it, even as administrator.
  expect(await admin(local, 'post', `${financePath}/approvals/${local.approval}/decision`, exchangeRateBody({ decision: 'approved' }, 1)), 403, 'access_denied');
}, (local, other) => equivalent(id => admin(local, 'post', `${financePath}/approvals/${id}/decision`, exchangeRateBody({ decision: 'approved' }, 1)),
  other.approval, absent.membership, 404, 'not_found'), { changesState: false });
// No API posts entries yet. The finance integration covers the isolation of existing ones.
// The ledger of this installation is not provisioned, so nothing can be invoiced, but every reservation is already visible.
const pendingPath = financePath + '/billable-services';
route('get', pendingPath, async local => {
  const rows = expect(await admin(local, 'get', pendingPath + '?fortnight_start=2031-01-01'), 200);
  assert.ok(rows.every(row => row.reservation_id === local.reservations.id));
}, foreignActor('get', pendingPath + '?fortnight_start=2031-01-01'));
const invoicePath = financePath + '/invoices';
route('post', invoicePath + '/preview', async local => {
  const preview = expect(await admin(local, 'post', invoicePath + '/preview', { invoice_date: '2031-01-31', service_ids: [local.reservations.routeId] }), 200);
  assert.ok(preview.obstacles.includes('ledger_not_provisioned') && preview.fingerprint === null);
}, (local, other) => equivalent(id => admin(local, 'post', invoicePath + '/preview', { invoice_date: '2031-01-31', service_ids: [id] }),
  other.reservations.routeId, absent.membership, 404, 'not_found'), { changesState: false });
const invoiceBody = id => exchangeRateBody({ invoice_date: '2031-01-31', service_ids: [id], fingerprint: '0'.repeat(64) });
route('post', invoicePath, async local => {
  expect(await admin(local, 'post', invoicePath, invoiceBody(local.reservations.routeId)), 409, 'conflict');
}, (local, other) => equivalent(id => admin(local, 'post', invoicePath, invoiceBody(id)), other.reservations.routeId, absent.membership, 404, 'not_found'),
{ changesState: false });
for (const path of [invoicePath, invoicePath + '/exceptions']) {
  route('get', path, async local => assert.deepEqual(expect(await admin(local, 'get', path), 200), []), foreignActor('get', path));
}
const creditPath = financePath + '/credit-notes';
const creditBody = () => exchangeRateBody({ invoice_id: absent.membership, void: true, reason: 'Motivo' });
route('post', creditPath, async local => {
  expect(await admin(local, 'post', creditPath, creditBody()), 404, 'not_found');
}, foreignActor('post', creditPath, creditBody), { changesState: false });
route('get', creditPath, async local => assert.deepEqual(expect(await admin(local, 'get', creditPath), 200), []), foreignActor('get', creditPath));
route('get', creditPath + '/{id}', async local => {
  expect(await admin(local, 'get', `${creditPath}/${absent.membership}`), 404, 'not_found');
}, foreignActor('get', `${creditPath}/${absent.membership}`));
const receiptPath = financePath + '/receipts';
const receiptBody = id => exchangeRateBody({ agency_id: id, branch_id: 'branch-a', method: 'cash', currency: 'DOP', amount: '10.00', receipt_date: '2026-01-02' });
// Nothing can enter a ledger that is not provisioned.
route('post', receiptPath, async local => {
  expect(await admin(local, 'post', receiptPath, receiptBody(local.parties.agencies)), 409, 'conflict');
}, (local, other) => equivalent(id => admin(local, 'post', receiptPath, receiptBody(id)), other.parties.agencies, absent.membership, 404, 'not_found'), { changesState: false });
const branchPath = financePath + '/receipt-branches';
route('get', branchPath, async local => assert.deepEqual(expect(await admin(local, 'get', branchPath), 200), []), foreignActor('get', branchPath));
const salePath = financePath + '/direct-sales';
const saleCode = code => `${salePath}?code=${code}`;
route('get', salePath, async local => {
  expect(await admin(local, 'get', saleCode('R-999999')), 404, 'not_found');
}, foreignActor('get', saleCode('R-999999')));
const expenseReservationPath = financePath + '/reservations';
const expenseReservationCode = code => `${expenseReservationPath}?code=${code}`;
route('get', expenseReservationPath, async local => {
  expect(await admin(local, 'get', expenseReservationCode('R-999999')), 404, 'not_found');
}, foreignActor('get', expenseReservationCode('R-999999')));
const expensePath = financePath + '/expenses';
const expenseBody = (reservation_id = undefined) => exchangeRateBody({
  branch_id: 'branch-a', method: 'cash', currency: 'DOP', amount: '10.00', expense_date: '2026-01-02',
  category: 'fuel', recipient: 'Chofer sintético', merchant: 'Estación', receipt_number: 'FAC-1',
  ...(reservation_id ? { reservation_id } : {}),
});
route('get', expensePath, async local => assert.deepEqual(expect(await admin(local, 'get', expensePath), 200), []), foreignActor('get', expensePath));
route('post', expensePath, async local => {
  expect(await admin(local, 'post', expensePath, expenseBody()), 409, 'conflict');
}, (local, other) => equivalent(id => admin(local, 'post', expensePath, expenseBody(id)), other.reservations.id, absent.membership, 404, 'not_found'), { changesState: false });
route('get', expensePath + '/{id}', async local => {
  expect(await admin(local, 'get', `${expensePath}/${absent.membership}`), 404, 'not_found');
}, foreignActor('get', `${expensePath}/${absent.membership}`));
const expenseVoid = `${expensePath}/${absent.membership}/void`;
route('post', expensePath + '/{id}/void', async local => {
  expect(await admin(local, 'post', expenseVoid, exchangeRateBody({ reason: 'Motivo' }, 1)), 404, 'not_found');
}, foreignActor('post', expenseVoid, () => exchangeRateBody({ reason: 'Motivo' }, 1)), { changesState: false });
route('get', receiptPath, async local => assert.deepEqual(expect(await admin(local, 'get', receiptPath), 200), []), foreignActor('get', receiptPath));
route('get', receiptPath + '/{id}', async local => {
  expect(await admin(local, 'get', `${receiptPath}/${absent.membership}`), 404, 'not_found');
}, foreignActor('get', `${receiptPath}/${absent.membership}`));
const receiptReversal = `${receiptPath}/${absent.membership}/reversal`;
route('post', receiptPath + '/{id}/reversal', async local => {
  expect(await admin(local, 'post', receiptReversal, exchangeRateBody({ reason: 'Motivo' }, 1)), 404, 'not_found');
}, foreignActor('post', receiptReversal, () => exchangeRateBody({ reason: 'Motivo' }, 1)), { changesState: false });
const receiptPdf = `${receiptPath}/${absent.membership}/pdf`;
route('post', receiptPath + '/{id}/pdf', async local => {
  expect(await admin(local, 'post', receiptPdf, { operation_id: randomUUID() }), 404, 'not_found');
}, foreignActor('post', receiptPdf, () => ({ operation_id: randomUUID() })), { changesState: false });
const applicationPath = financePath + '/receipt-applications';
const applying = `${receiptPath}/${absent.membership}/applications`;
const applyingBody = () => exchangeRateBody({ invoice_id: absent.membership, amount: '1.00' });
route('post', receiptPath + '/{id}/applications', async local => {
  expect(await admin(local, 'post', applying, applyingBody()), 404, 'not_found');
}, foreignActor('post', applying, applyingBody), { changesState: false });
route('get', applicationPath, async local => {
  assert.deepEqual(expect(await admin(local, 'get', `${applicationPath}?receipt_id=${absent.membership}`), 200), []);
}, foreignActor('get', `${applicationPath}?receipt_id=${absent.membership}`));
const releasing = `${applicationPath}/${absent.membership}/release`;
route('post', applicationPath + '/{id}/release', async local => {
  expect(await admin(local, 'post', releasing, exchangeRateBody({ reason: 'Motivo' }, 1)), 404, 'not_found');
}, foreignActor('post', releasing, () => exchangeRateBody({ reason: 'Motivo' }, 1)), { changesState: false });
for (const path of ['/invoice-balances', '/receivables-aging'].map(tail => financePath + tail)) {
  route('get', path, async local => assert.deepEqual(expect(await admin(local, 'get', path), 200), []), foreignActor('get', path));
}
const paymentTermsPath = financePath + '/payment-terms';
const paymentTermsBody = (local, revision) => exchangeRateBody({ default_days: 30, agencies: [{ agency_id: local.parties.agencies, days: 15 }] }, revision);
route('get', paymentTermsPath, async local => {
  const terms = expect(await admin(local, 'get', paymentTermsPath), 200);
  assert.equal(terms.revision, 0);
}, foreignActor('get', paymentTermsPath));
route('post', paymentTermsPath, async local => {
  const saved = expect(await admin(local, 'post', paymentTermsPath, paymentTermsBody(local, 0)), 200);
  assert.deepEqual([saved.revision, saved.default_days, saved.agencies.length], [1, 30, 1]);
}, async (local, other) => {
  await foreignActor('post', paymentTermsPath, l => paymentTermsBody(l, 1))(local, other);
  await equivalent(id => admin(local, 'post', paymentTermsPath, exchangeRateBody({ default_days: 30, agencies: [{ agency_id: id, days: 15 }] }, 1)), other.parties.agencies, absent.membership, 404, 'not_found');
});
route('get', paymentTermsPath + '/history', async local => {
  assert.equal(expect(await admin(local, 'get', paymentTermsPath + '/history'), 200).length, 1);
}, foreignActor('get', paymentTermsPath + '/history'));
const depositPath = financePath + '/deposits';
const closingPath = financePath + '/cash-closings';
const treasuryBody = {
  [depositPath]: () => exchangeRateBody({ branch_id: 'branch-a', currency: 'DOP', amount: '10.00', deposit_date: '2026-01-02', reference: 'Volante' }),
  [closingPath]: () => exchangeRateBody({ branch_id: 'branch-a', currency: 'DOP', closing_date: '2026-01-02', counted_amount: '0.00' }),
};
for (const [path, ...tails] of [[depositPath, 'reversal'], [closingPath, 'difference', 'reopening']]) {
  route('get', path, async local => assert.deepEqual(expect(await admin(local, 'get', path), 200), []), foreignActor('get', path));
  route('post', path, async local => {
    expect(await admin(local, 'post', path, treasuryBody[path]()), 409, 'conflict');
  }, foreignActor('post', path, treasuryBody[path]), { changesState: false });
  route('get', path + '/{id}', async local => {
    expect(await admin(local, 'get', `${path}/${absent.membership}`), 404, 'not_found');
  }, foreignActor('get', `${path}/${absent.membership}`));
  for (const tail of tails) {
    const asking = `${path}/${absent.membership}/${tail}`;
    route('post', `${path}/{id}/${tail}`, async local => {
      expect(await admin(local, 'post', asking, exchangeRateBody({ reason: 'Motivo' }, 1)), 404, 'not_found');
    }, foreignActor('post', asking, () => exchangeRateBody({ reason: 'Motivo' }, 1)), { changesState: false });
  }
}
route('get', financePath + '/treasury-boxes', async local => assert.deepEqual(expect(await admin(local, 'get', financePath + '/treasury-boxes'), 200), []), foreignActor('get', financePath + '/treasury-boxes'));
const movementsOf = `${financePath}/treasury-movements?branch_id=branch-a&type=cash&currency=DOP`;
route('get', financePath + '/treasury-movements', async local => assert.deepEqual(expect(await admin(local, 'get', movementsOf), 200), []), foreignActor('get', movementsOf));
const sheetPath = financePath + '/bank-reconciliations';
const sheetBody = () => exchangeRateBody({ branch_id: 'branch-a', currency: 'DOP', statement_date: '2026-01-02', statement_balance: '0.00' });
route('get', sheetPath, async local => assert.deepEqual(expect(await admin(local, 'get', sheetPath), 200), []), foreignActor('get', sheetPath));
route('post', sheetPath, async local => {
  expect(await admin(local, 'post', sheetPath, sheetBody()), 409, 'conflict');
}, foreignActor('post', sheetPath, sheetBody), { changesState: false });
for (const [method, tail, body, query = ''] of [['get', ''], ['patch', '', () => exchangeRateBody({ statement_balance: '1.00' }, 1)], ['get', '/movements', undefined, '?state=marked'],
  ['post', '/closure', () => exchangeRateBody({}, 1)], ['post', '/discard', () => exchangeRateBody({}, 1)], ['post', '/reopening', () => exchangeRateBody({ reason: 'Motivo' }, 1)]]) {
  const path = `${sheetPath}/${absent.membership}${tail}${query}`;
  route(method, `${sheetPath}/{id}${tail}`, async local => {
    expect(await admin(local, method, path, body?.()), 404, 'not_found');
  }, foreignActor(method, path, body), { changesState: false });
}
const payablePath = financePath + '/payable-services';
const payableIn = `${payablePath}?from=2031-01-01&to=2031-01-31`;
route('get', payablePath, async local => {
  assert.deepEqual(expect(await admin(local, 'get', payableIn), 200), []);
}, async (local, other) => {
  await foreignActor('get', payableIn)(local, other);
  await equivalent(id => admin(local, 'get', `${payableIn}&supplier_id=${id}`), other.excursions.supplierId, absent.membership, 200);
});
const billPath = financePath + '/supplier-invoices';
const billBody = (supplierId, serviceId) => exchangeRateBody({ supplier_id: supplierId, number: 'AIS-1', invoice_date: '2026-01-02', currency: 'USD', total_amount: '10.00',
  lines: [{ service_id: serviceId, amount: '10.00', cost_revision: 1, no_show: false }] });
route('post', billPath, async local => {
  // The own service was done with the own fleet, so no supplier is owed for it.
  expect(await admin(local, 'post', billPath, billBody(local.excursions.supplierId, local.operations.serviceId)), 409, 'service_changed');
}, async (local, other) => {
  await equivalent(id => admin(local, 'post', billPath, billBody(id, local.operations.serviceId)), other.excursions.supplierId, absent.membership, 404, 'not_found');
  await equivalent(id => admin(local, 'post', billPath, billBody(local.excursions.supplierId, id)), other.operations.serviceId, absent.membership, 404, 'not_found');
}, { changesState: false });
route('get', billPath, async local => assert.deepEqual(expect(await admin(local, 'get', billPath), 200), []), foreignActor('get', billPath));
const billExceptions = `${billPath}/exceptions?from=2031-01-01&to=2031-01-31`;
route('get', billPath + '/exceptions', async local => assert.deepEqual(expect(await admin(local, 'get', billExceptions), 200), []), foreignActor('get', billExceptions));
route('get', billPath + '/{id}', async local => {
  expect(await admin(local, 'get', `${billPath}/${absent.membership}`), 404, 'not_found');
}, foreignActor('get', `${billPath}/${absent.membership}`));
const billVoid = `${billPath}/${absent.membership}/void`;
route('post', billPath + '/{id}/void', async local => {
  expect(await admin(local, 'post', billVoid, exchangeRateBody({ reason: 'Motivo' }, 1)), 404, 'not_found');
}, foreignActor('post', billVoid, () => exchangeRateBody({ reason: 'Motivo' }, 1)), { changesState: false });
const supplierPayments = financePath + '/supplier-payments';
const supplierApplications = financePath + '/supplier-applications';
const applySupplierAdvance = supplierPayments + '/' + absent.membership + '/applications';
const listSupplierApplications = supplierApplications + '?payment_id=' + absent.membership;
const releaseSupplierApplication = supplierApplications + '/' + absent.membership + '/release';
route('post', supplierPayments + '/{id}/applications', async local => {
  expect(await admin(local, 'post', applySupplierAdvance, applyingBody()), 404, 'not_found');
}, foreignActor('post', applySupplierAdvance, applyingBody), { changesState: false });
route('get', supplierApplications, async local => {
  expect(await admin(local, 'get', listSupplierApplications), 404, 'not_found');
}, foreignActor('get', listSupplierApplications));
route('post', supplierApplications + '/{id}/release', async local => {
  expect(await admin(local, 'post', releaseSupplierApplication, exchangeRateBody({ reason: 'Motivo' }, 1)), 404, 'not_found');
}, foreignActor('post', releaseSupplierApplication, () => exchangeRateBody({ reason: 'Motivo' }, 1)), { changesState: false });
const paymentBody = (supplier_id, allocations = []) => exchangeRateBody({ supplier_id, branch_id: 'branch-a', method: 'cash', currency: 'DOP', amount: '5.00', payment_date: '2026-01-02', allocations });
route('post', supplierPayments, async local => {
  // The isolation ledger has no provisioned branches. A local supplier reaches this check.
  expect(await admin(local, 'post', supplierPayments, paymentBody(local.excursions.supplierId)), 409, 'conflict');
}, async (local, other) => {
  await equivalent(id => admin(local, 'post', supplierPayments, paymentBody(id)), other.excursions.supplierId, absent.membership, 404, 'not_found');
  await equivalent(id => admin(local, 'post', supplierPayments, paymentBody(local.excursions.supplierId, [{ invoice_id: id, amount: '1.00' }])), other.exchangeRate, absent.membership, 404, 'not_found');
}, { changesState: false });
route('get', supplierPayments, async local => assert.deepEqual(expect(await admin(local, 'get', supplierPayments), 200), []), foreignActor('get', supplierPayments));
route('get', financePath + '/supplier-invoice-balances', async local => assert.deepEqual(expect(await admin(local, 'get', financePath + '/supplier-invoice-balances'), 200), []), foreignActor('get', financePath + '/supplier-invoice-balances'));
route('get', financePath + '/payables-aging', async local => assert.deepEqual(expect(await admin(local, 'get', financePath + '/payables-aging'), 200), []), foreignActor('get', financePath + '/payables-aging'));
const supplierStatement = financePath + '/supplier-statement';
const supplierStatementOf = id => `${supplierStatement}?supplier_id=${id}&currency=DOP`;
route('get', supplierStatement, async local => {
  assert.deepEqual(expect(await admin(local, 'get', supplierStatementOf(local.excursions.supplierId)), 200), []);
}, (local, other) => equivalent(id => admin(local, 'get', supplierStatementOf(id)), other.excursions.supplierId, absent.membership, 404, 'not_found'));
const cashWarning = supplierPayments + '/pending-cash?branch_id=branch-a&currency=DOP&through=2026-01-02';
route('get', supplierPayments + '/pending-cash', async local => assert.deepEqual(expect(await admin(local, 'get', cashWarning), 200), { pending: false }), foreignActor('get', cashWarning));
for (const path of [supplierPayments + '/{id}', financePath + '/approvals/{id}/supplier-applications']) {
  const missing = path.replace('{id}', absent.membership);
  route('get', path, async local => expect(await admin(local, 'get', missing), 404, 'not_found'), foreignActor('get', missing));
}
const reverseSupplierPayment = `${supplierPayments}/${absent.membership}/reversal`;
route('post', supplierPayments + '/{id}/reversal', async local => {
  expect(await admin(local, 'post', reverseSupplierPayment, exchangeRateBody({ reason: 'Motivo' }, 2)), 404, 'not_found');
}, foreignActor('post', reverseSupplierPayment, () => exchangeRateBody({ reason: 'Motivo' }, 2)), { changesState: false });
const statementPath = financePath + '/customer-statement';
const statementOf = id => `${statementPath}?agency_id=${id}&currency=DOP`;
route('get', statementPath, async local => {
  assert.deepEqual(expect(await admin(local, 'get', statementOf(local.parties.agencies)), 200), []);
}, (local, other) => equivalent(id => admin(local, 'get', statementOf(id)), other.parties.agencies, absent.membership, 404, 'not_found'));
route('get', invoicePath + '/{id}', async local => {
  expect(await admin(local, 'get', `${invoicePath}/${absent.membership}`), 404, 'not_found');
}, foreignActor('get', `${invoicePath}/${absent.membership}`));
route('post', creditPath + '/{id}/pdf', async local => {
  expect(await admin(local, 'post', `${creditPath}/${absent.membership}/pdf`, { operation_id: randomUUID() }), 404, 'not_found');
}, foreignActor('post', `${creditPath}/${absent.membership}/pdf`, () => ({ operation_id: randomUUID() })), { changesState: false });
route('post', invoicePath + '/{id}/pdf', async local => {
  expect(await admin(local, 'post', `${invoicePath}/${absent.membership}/pdf`, { operation_id: randomUUID() }), 404, 'not_found');
}, foreignActor('post', `${invoicePath}/${absent.membership}/pdf`, () => ({ operation_id: randomUUID() })), { changesState: false });
route('get', financePath + '/entries', async local => {
  assert.deepEqual(expect(await admin(local, 'get', financePath + '/entries'), 200), []);
}, foreignActor('get', financePath + '/entries'));
route('get', financePath + '/entries/{id}', async local => {
  expect(await admin(local, 'get', `${financePath}/entries/${absent.membership}`), 404, 'not_found');
}, foreignActor('get', `${financePath}/entries/${absent.membership}`));
const balanceOf = `${financePath}/trial-balance?from=2031-01-01&to=2031-01-31`;
route('get', financePath + '/trial-balance', async local => {
  const balance = expect(await admin(local, 'get', balanceOf), 200);
  assert.deepEqual([balance.rows, balance.balanced], [[], true]);
}, foreignActor('get', balanceOf));
const incomeOf = `${financePath}/income-statement?from=2031-01-01&to=2031-01-31`;
route('get', financePath + '/income-statement', async local => {
  const statement = expect(await admin(local, 'get', incomeOf), 200);
  assert.deepEqual([statement.income.accounts, statement.net_income, statement.unclassified.accounts], [[], '0.00', []]);
}, foreignActor('get', incomeOf));
const sheetOf = `${financePath}/balance-sheet?as_of=2031-01-31`;
route('get', financePath + '/balance-sheet', async local => {
  const sheet = expect(await admin(local, 'get', sheetOf), 200);
  assert.deepEqual([sheet.assets.accounts, sheet.equity.accumulated_result.amount, sheet.balanced], [[], '0.00', true]);
}, foreignActor('get', sheetOf));
const cashFlowOf = `${financePath}/cash-flow?from=2031-01-01&to=2031-01-31`;
route('get', financePath + '/cash-flow', async local => {
  const flow = expect(await admin(local, 'get', cashFlowOf), 200);
  assert.deepEqual([flow.summary.closing_balance, flow.reasons, flow.boxes, flow.balanced], ['0.00', [], [], true]);
}, foreignActor('get', cashFlowOf));
const exportBody = () => ({ operation_id: randomUUID(), from: '2031-01-01', to: '2031-01-31' });
route('post', financePath + '/entries/export', async local => {
  const csv = expect(await admin(local, 'post', financePath + '/entries/export', exportBody()), 200);
  assert.match(csv, /^\uFEFF?Número,Fecha,[^\n]+\r\n$/);
}, foreignActor('post', financePath + '/entries/export', exportBody));

// The lifecycle uses its own reservation: the shared one already has a service in progress.
const lifecycleAction = (installation, id, action, body) => admin(installation, 'post', `${reservationPath}/${id}/${action}`, body);
const statusBody = (revision, reason) => ({ operation_id: randomUUID(), expected_revision: revision, ...(reason ? { reason } : {}) });
const restoreBody = (revision, sourceRevision, reason) => ({
  operation_id: randomUUID(), expected_revision: revision, source_revision: sourceRevision, ...(reason ? { reason } : {}),
});
const rescheduleBody = (installation, revision) => {
  const { reservations, lifecycle } = installation;
  const body = reservationBody({ ...reservations, routeId: lifecycle.routeId }, revision);
  return { ...body, routes: [{
    ...body.routes[0], scheduled_at: '2031-01-02T14:00:00-04:00',
    rate: { choice: 'authorized', id: reservations.rateId, revision: reservations.rateRevision },
  }] };
};
const foreignLifecycle = (action, body) => (local, other) => equivalent(id => lifecycleAction(local, id, action, body(local)),
  other.lifecycle.id, absent.membership, 404, 'not_found');
route('post', reservationPath + '/{id}/suspend', async local => {
  const created = expect(await admin(local, 'post', reservationPath, reservationBody(local.reservations)), 200);
  local.lifecycle = { id: created.id, routeId: created.routes[0].id };
  assert.equal(expect(await lifecycleAction(local, created.id, 'suspend', statusBody(1)), 200).status, 'suspended');
}, foreignLifecycle('suspend', () => statusBody(1)));
route('post', reservationPath + '/{id}/reactivate', async local => {
  assert.equal(expect(await lifecycleAction(local, local.lifecycle.id, 'reactivate', rescheduleBody(local, 2)), 200).status, 'active');
}, foreignLifecycle('reactivate', local => rescheduleBody(local, 2)));
route('post', reservationPath + '/{id}/restore', async local => {
  const restored = expect(await lifecycleAction(local, local.lifecycle.id, 'restore', restoreBody(3, 1, 'Motivo sintético')), 200);
  assert.equal(restored.revision, 4);
  assert.equal(restored.status, 'active');
}, async (local, other) => {
  await foreignLifecycle('restore', () => restoreBody(4, 1, 'Motivo sintético'))(local, other);
  await foreignActor('post', `${reservationPath}/${local.lifecycle.id}/restore`, () => restoreBody(4, 1, 'Motivo sintético'))(local, other);
});
route('post', reservationPath + '/{id}/cancel', async local => {
  assert.equal(expect(await lifecycleAction(local, local.lifecycle.id, 'cancel', statusBody(4, 'Motivo sintético')), 200).status, 'cancelled');
}, foreignLifecycle('cancel', () => statusBody(4, 'Motivo sintético')));

await withInstallationPair(async (pair, signal) => {
  const routeKeys = [...cases.keys()].sort();
  for (const installation of pair) {
    const mounted = installation.routes();
    assert.deepEqual(routeKeys, mounted, 'Every mounted Apollo API operation requires an isolation case');
    installation.users = installation.seed();
    await installation.startHttp();
    installation.guest = browser(installation);
    expect(await installation.guest.request('get', '/session'), 200);
  }
  const [a, b] = pair;
  for (const key of ['operator_id', 'installation_id', 'runtime_root', 'database_name', 'cookie_name', 'key_reference', 'trusted_origin']) {
    assert.notEqual(a.descriptor[key], b.descriptor[key]);
  }
  assert.ok(a.secrets.every(secret => !b.secrets.includes(secret)), 'Installation keys and passwords must be distinct');
  const configurations = pair.map(installation => {
    const configuration = installation.sessionConfiguration();
    assert.match(configuration.keyFingerprint, /^[a-f0-9]{64}$/);
    assert.equal(configuration.cookie, installation.descriptor.cookie_name);
    sessionId(installation, installation.guest);
    return configuration;
  });
  assert.ok(configurations[0].keyFingerprint !== configurations[1].keyFingerprint, 'Active encrypter keys must differ');
  const digestPair = () => pair.map(installation => installation.digest({ strict: true }));
  const directions = [[a, b], [b, a]];
  for (const [source, destination] of directions) {
    const before = digestPair();
    checkDatabaseBoundary(source, destination);
    assert.deepEqual(digestPair(), before, 'Connection controls must preserve both states');
  }
  // Exercise the canonical queues before invitation cases add unrelated jobs.
  const requestRoute = `post ${prefix}${requestPassword}`;
  // Login establishes the sessions needed by the GET /session case.
  const loginRoute = `post ${prefix}/session/login`;
  const ordered = new Map([[requestRoute, cases.get(requestRoute)], [loginRoute, cases.get(loginRoute)], ...cases]);
  await seedFailedQueues(pair, enqueuePasswordReset, signal);
  for (const [key, { own, cross, crossFirst, changesState, attempts, pendingSessions, afterOwn }] of ordered) {
    signal.throwIfAborted();
    try {
      // Independent scenarios exercise the real rate limiter without sharing
      // their per-IP budget across the entire suite.
      for (const installation of pair) installation.sql('DELETE FROM cache');
      const verifyCross = async () => {
        for (const [destination, source] of directions) {
          // Only the destination challenge may spend attempts; the source digest keeps every column.
          const targets = pair.map(pendingSessions ?? (() => []));
          const digests = () => pair.map((installation, index) => installation.digest({
            attempts: attempts && installation === destination,
            pendingSessions: targets[index],
            strict: installation === source,
          }));
          const before = digests();
          await cross(destination, source);
          assert.deepEqual(digests(), before, `Crossed ${source.suffix} → ${destination.suffix} changed state`);
        }
      };
      if (crossFirst) await verifyCross();
      for (const [local, other] of directions) {
        const previous = changesState ? local.digest() : undefined;
        const untouched = other.digest({ strict: true });
        await own(local);
        if (changesState) assert.notEqual(local.digest(), previous, 'Own mutation must persist a state change');
        assert.equal(other.digest({ strict: true }), untouched, 'Own control changed the other installation');
      }
      await afterOwn?.(pair, signal);
      if (!crossFirst) await verifyCross();
      console.log(`Verified ${key}`);
    } catch (error) {
      throw new Error(`Isolation case failed: ${key}`, { cause: error });
    }
  }
  console.log(`Verified ${cases.size} mounted operations in both directions and the PostgreSQL boundary`);
});
console.log('Dedicated API isolation verified');
