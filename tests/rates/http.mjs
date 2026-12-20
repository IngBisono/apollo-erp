import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = '/rates/transfers';
const cmd = (fields, expected_revision = 0) => ({
  operation_id: randomUUID(), expected_revision, active: true, ...fields,
});

export async function checkRatesHttp(client, users, fixture) {
  fixture('clear-limits');
  const guest = client();
  const missing = randomUUID();
  for (const route of [base, base + '/options', base + '/' + missing, base + '/' + missing + '/history']) {
    await guest.request(route, 'GET', undefined, 401);
  }
  await guest.request(base, 'POST', {}, 419);
  await guest.request(base + '/' + missing, 'PATCH', {}, 419);
  const requests = {};
  for (const role of ['administrator', 'reservations', 'operations', 'sales', 'finance', 'support-enrolled', 'mfa-admin-branch']) {
    const browser = client();
    const user = users[role];
    await browser.login(user, ['administrator', 'finance', 'support-enrolled', 'mfa-admin-branch'].includes(role)
      ? { code: fixture('code', user.id) } : {});
    requests[role] = (path, method = 'GET', body, status = 200) =>
      browser.request(path, method, body, status, { 'X-Apollo-Membership': user.membership });
  }
  const admin = requests.administrator;
  const hubFields = { name: 'Synthetic transfer test port', type: 'seaport' };
  const zoneFields = { name: 'Synthetic transfer test zone', code: 'RATE-TEST' };
  const agencyFields = { reference_policy: 'optional' };
  const origin = (await admin('/catalog/places', 'POST', cmd(hubFields))).data.id;
  const zone = (await admin('/catalog/zones', 'POST', cmd(zoneFields))).data.id;
  const agency = (await admin('/parties/agencies', 'POST', cmd({ ...agencyFields, partner: { name: 'Synthetic transfer buyer' } }))).data.id;
  const otherAgency = (await admin('/parties/agencies', 'POST', cmd({ ...agencyFields, partner: { name: 'Synthetic transfer buyer without special rates' } }))).data.id;
  const terms = { origin_id: origin, zone_id: zone, mode: 'private', vehicle: 'Ván', max_passengers: 6,
    charge_unit: 'service', currency: 'USD', amount: '0.10', starts_on: '2030-01-01', ends_on: '2030-02-01',
    applies_both_directions: false };
  const first = cmd(terms);
  const generic = (await admin(base, 'POST', first)).data;
  assert.equal(generic.applies_both_directions, false);
  const path = base + '/' + generic.id;
  const agencyTerms = { ...terms, agency_id: agency, max_passengers: 4, amount: '9999999999.99', applies_both_directions: true };
  const special = (await requests['mfa-admin-branch'](base, 'POST', cmd(agencyTerms))).data;
  assert.equal(special.applies_both_directions, true);
  const options = (date, passengers, agencyId, mode = 'private', direction) => base + '/options?' + new URLSearchParams({
    origin_id: origin, zone_id: zone, date, mode, passengers,
    ...(agencyId ? { agency_id: agencyId } : {}),
    ...(direction ? { direction } : {}),
  });
  await admin(base, 'POST', cmd({ ...terms, applies_both_directions: undefined }), 422);
  await admin(options('2030-01-01', 4, undefined, 'private', 'local'), 'GET', undefined, 422);
  // One-way generic rate omitted on departure; bidirectional special agency rate included on departure.
  assert.deepEqual(await (async () => (await admin(options('2030-01-01', 4, otherAgency, 'private', 'departure'))).data)(), []);
  assert.deepEqual((await admin(options('2030-01-01', 4, agency, 'private', 'departure'))).data.map(r => r.id), [special.id]);
  assert.equal((await admin(path)).data.amount, '0.10');
  await admin(base + '/' + missing, 'GET', undefined, 404);
  await admin(base + '/' + missing + '/history', 'GET', undefined, 404);
  await admin(base + '/' + missing, 'PATCH', cmd(terms, 1), 404);
  assert.deepEqual((await admin(base, 'POST', first)).data, generic);
  await admin(base, 'POST', { ...first, amount: '0.11' }, 409);
  const overlap = await admin(base, 'POST', cmd({ ...terms, vehicle: '  VAN  ' }), 409);
  assert.equal(overlap.error.code, 'rate_overlap');
  assert.equal(overlap.error.existing_id, generic.id);
  for (const amount of [0.1, '0.00', '10000000000.00']) await admin(base, 'POST', cmd({ ...terms, amount }), 422);

  const choice = async (date, passengers, id, mode, direction) => (await admin(options(date, passengers, id, mode, direction))).data;
  assert.deepEqual(await choice('2030-01-01', 4, agency), [{
    id: special.id, revision: 1, amount: '9999999999.99', charge_unit: 'service', currency: 'USD', vehicle: 'Ván', max_passengers: 4,
  }]);
  assert.equal((await choice('2030-01-01', 5, agency))[0].id, generic.id);
  assert.equal((await choice('2030-01-01', 6, otherAgency))[0].id, generic.id);
  assert.deepEqual(await choice('2030-01-01', 7, otherAgency), []);
  assert.equal((await choice('2030-01-31', 4, agency))[0].id, special.id);
  assert.deepEqual(await choice('2030-02-01', 4, agency), []);
  assert.deepEqual(await choice('2030-01-01', 4, agency, 'shared'), []);
  assert.deepEqual((await admin(base + '?' + new URLSearchParams({
    origin_id: origin, zone_id: zone, agency_id: agency, mode: 'private', active: 'true', valid_on: '2030-01-31', page: '1',
  }))).data.map(row => row.id), [special.id]);

  for (const role of ['operations', 'support-enrolled']) {
    for (const entry of [base, path, path + '/history', options('2030-01-01', 1)]) {
      assert.deepEqual(await requests[role](entry, 'GET', undefined, 403),
        { error: { code: 'access_denied', message: 'Acceso no autorizado.' } });
    }
  }
  for (const role of ['reservations', 'sales', 'finance']) {
    await requests[role](options('2030-01-01', 1));
    await requests[role](base, 'POST', cmd(terms), 403);
  }

  const edited = (await admin(path, 'PATCH', cmd({ ...terms, amount: '0.20', applies_both_directions: true }, 1))).data;
  assert.equal(edited.revision, 2);
  assert.equal(edited.applies_both_directions, true);
  assert.deepEqual((await choice('2030-01-01', 4, otherAgency, 'private', 'departure')).map(r => r.id), [generic.id]);
  await admin(path, 'PATCH', cmd(terms, 1), 409);
  const history = (await admin(path + '/history')).data;
  assert.equal(history[0].actor_name, 'Synthetic session user');
  assert.equal(history[0].before.amount, '0.10');
  assert.equal(history[0].before.applies_both_directions, false);
  assert.equal(history[0].after.amount, '0.20');
  assert.equal(history[0].after.applies_both_directions, true);
  assert.ok(history.every(event => !('actor_membership_id' in event) && !('fingerprint' in event)));

  const legacyRateId = randomUUID();
  const legacyOp2 = randomUUID();
  fixture('rates-legacy-history', undefined, {
    id: legacyRateId, op2: legacyOp2, origin, zone,
    user_id: users.administrator.id, membership_id: users.administrator.membership,
  });
  const legacyHistory = (await admin(base + '/' + legacyRateId + '/history')).data;
  assert.equal(legacyHistory.length, 2);
  assert.equal(legacyHistory[0].before.applies_both_directions, false);
  assert.equal(legacyHistory[0].after.applies_both_directions, false);
  assert.equal(legacyHistory[1].before, null);
  assert.equal(legacyHistory[1].after.applies_both_directions, false);
  const legacyReplay = (await admin(base, 'POST', {
    operation_id: legacyRateId, expected_revision: 0, origin_id: origin, zone_id: zone,
    mode: 'private', vehicle: 'Legacy Coach', max_passengers: 8, charge_unit: 'service',
    currency: 'USD', amount: '75.00', starts_on: '2033-01-01', ends_on: null,
    agency_id: null, active: true, applies_both_directions: false,
  })).data;
  assert.equal(legacyReplay.revision, 1);
  assert.equal(legacyReplay.applies_both_directions, false);

  const sharedAgencyRate = (await admin(base, 'POST', cmd({ ...agencyTerms, mode: 'shared' }))).data;
  assert.equal((await choice('2030-01-01', 4, agency, 'shared'))[0].id, sharedAgencyRate.id);

  await admin('/parties/agencies/' + agency, 'PATCH', cmd({ ...agencyFields, active: false }, 1));
  assert.equal((await choice('2030-01-01', 4, agency))[0].id, generic.id);
  assert.deepEqual(await choice('2030-01-01', 4, agency, 'shared'), []);
  await admin('/catalog/zones/' + zone, 'PATCH', cmd({ ...zoneFields, active: false }, 1));
  assert.deepEqual(await choice('2030-01-01', 4), []);
  await admin(base, 'POST', cmd(terms), 422);
  assert.equal((await admin(path, 'PATCH', cmd({ ...terms, active: false }, 2))).data.active, false);
  await admin('/catalog/zones/' + zone, 'PATCH', cmd({ ...zoneFields, active: true }, 2));
  assert.equal((await choice('2030-01-01', 4)).length, 0);
  const activeForOriginCheck = (await admin(base, 'POST', cmd(terms))).data;
  assert.equal((await choice('2030-01-01', 4))[0].id, activeForOriginCheck.id);
  await admin('/catalog/places/' + origin, 'PATCH', cmd({ ...hubFields, active: false }, 1));
  assert.deepEqual(await choice('2030-01-01', 4), []);
  console.log('Apollo transfer rates HTTP and options verified');
}
