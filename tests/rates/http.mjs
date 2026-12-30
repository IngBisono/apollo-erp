import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = '/rates/transfers';
const excursionBase = '/rates/excursions';
const supplierBases = ['/rates/supplier-transfers', '/rates/supplier-excursions'];
const cmd = (fields, expected_revision = 0) => ({
  operation_id: randomUUID(), expected_revision, active: true, ...fields,
});

export async function checkRatesHttp(client, users, fixture) {
  fixture('clear-limits');
  const guest = client();
  const missing = randomUUID();
  for (const root of [base, excursionBase]) {
    for (const route of [root, root + '/options', root + '/' + missing, root + '/' + missing + '/history']) {
      await guest.request(route, 'GET', undefined, 401);
    }
  }
  for (const root of supplierBases) {
    for (const route of [root, root + '/' + missing, root + '/' + missing + '/history']) await guest.request(route, 'GET', undefined, 401);
    await guest.request(root, 'POST', {}, 419);
    await guest.request(root + '/' + missing, 'PATCH', {}, 419);
  }
  await guest.request(excursionBase, 'POST', {}, 419);
  await guest.request(excursionBase + '/' + missing, 'PATCH', {}, 419);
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
  await admin(base, 'POST', cmd({ ...terms, vehicle: {} }), 422);

  const choice = async (date, passengers, id, mode, direction) => (await admin(options(date, passengers, id, mode, direction))).data;
  assert.deepEqual(await choice('2030-01-01', 4, agency), [{
    id: special.id, revision: 1, amount: '9999999999.99', child_amount: null, infant_amount: null, charge_unit: 'service', currency: 'USD', vehicle: 'Ván', max_passengers: 4,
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
  assert.deepEqual([legacyHistory[0].after.child_amount, legacyHistory[1].after.infant_amount], [null, null]);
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

  // Age amounts: undeclared, kept by clients that omit them, and cleared explicitly.
  assert.equal(generic.child_amount, null);
  const ageTerms = { ...terms, mode: 'shared', vehicle: 'Age coach', charge_unit: 'person' };
  const agePerson = (await admin(base, 'POST', cmd({ ...ageTerms, child_amount: '5.00', infant_amount: '0.00' }))).data;
  assert.deepEqual([agePerson.child_amount, agePerson.infant_amount], ['5.00', '0.00']);
  const ageOption = (await choice('2030-01-01', 4, undefined, 'shared')).find(row => row.id === agePerson.id);
  assert.deepEqual([ageOption.child_amount, ageOption.infant_amount], ['5.00', '0.00']);
  const kept = cmd({ ...ageTerms, amount: '0.30' }, 1);
  for (const expected of [2, 2]) {
    const row = (await admin(base + '/' + agePerson.id, 'PATCH', kept)).data;
    assert.deepEqual([row.revision, row.amount, row.child_amount, row.infant_amount], [expected, '0.30', '5.00', '0.00']);
  }
  await admin(base + '/' + agePerson.id, 'PATCH', { ...kept, child_amount: null, infant_amount: null }, 409);
  const cleared = (await admin(base + '/' + agePerson.id, 'PATCH', cmd({ ...ageTerms, child_amount: null, infant_amount: '1.00' }, 2))).data;
  assert.deepEqual([cleared.child_amount, cleared.infant_amount], [null, '1.00']);
  for (const invalid of [{ child_amount: '5.00' }, { child_amount: 5, infant_amount: null }, { child_amount: '-1.00', infant_amount: null },
    { charge_unit: 'service', child_amount: '5.00', infant_amount: null }]) {
    await admin(base, 'POST', cmd({ ...ageTerms, vehicle: 'Age van', ...invalid }), 422);
  }

  await admin(base + '/' + agePerson.id, 'PATCH', cmd({ ...ageTerms, active: false }, 3));

  await checkExcursionRates(admin, requests, { agency });
  await checkSupplierRates(admin, requests, { transfer: terms, agencyId: agency, choice });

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

async function checkExcursionRates(admin, requests, { agency }) {
  const excursionFields = { name: 'Synthetic rated excursion', description: null, active: true, duration_minutes: null, transport_included: false,
    children_allowed: true, infants_allowed: true, min_passengers: null, max_passengers: null, weekdays: [1, 2, 3, 4, 5, 6, 7], seasons: [],
    closed_dates: [], supplier_ids: [], shifts: [{ name: 'Morning', departure_time: '09:00', active: true }, { name: 'Evening', departure_time: '17:00', active: true }] };
  const excursion = (await admin('/excursions', 'POST', cmd(excursionFields))).data;
  const [morning, evening] = excursion.shifts.map(shift => shift.id);
  const terms = { excursion_id: excursion.id, shift_id: null, agency_id: null, charge_unit: 'person', currency: 'USD', amount: '80.00',
    child_amount: '40.05', infant_amount: null, max_passengers: null, unit_name: null, unit_capacity: null, starts_on: '2030-01-01', ends_on: '2030-02-01' };
  const create = async (changes, status = 200) => admin(excursionBase, 'POST', cmd({ ...terms, ...changes }), status);
  const search = (changes = {}) => excursionBase + '/options?' + new URLSearchParams({
    excursion_id: excursion.id, shift_id: morning, date: '2030-01-01', adults: '2', children: '1', infants: '0', ...changes,
  });
  const options = async changes => (await admin(search(changes))).data;
  assert.deepEqual(await options(), []);

  const first = cmd(terms);
  const general = (await admin(excursionBase, 'POST', first)).data;
  const path = excursionBase + '/' + general.id;
  assert.deepEqual(general, { id: first.operation_id, ...terms, active: true, revision: 1 });
  assert.deepEqual((await admin(excursionBase, 'POST', first)).data, general);
  await admin(excursionBase, 'POST', { ...first, infant_amount: '0.00' }, 409);
  assert.deepEqual((await admin(path)).data, general);
  const { excursion_id: _excursion, agency_id: _agency, starts_on: _start, ends_on: _end, active: _active, ...option } = general;
  assert.deepEqual(await options(), [{ ...option, quote: { total: '200.05', total_status: 'calculated', lines: [
    { concept: 'adult', quantity: 2, unit_amount: '80.00', subtotal: '160.00' },
    { concept: 'child', quantity: 1, unit_amount: '40.05', subtotal: '40.05' },
  ] } }]);
  const pending = (await options({ infants: '1' }))[0].quote;
  assert.deepEqual([pending.total, pending.total_status, pending.lines[2].unit_amount], [null, 'rule_pending', null]);
  assert.equal((await options({ date: '2030-01-31' })).length, 1);
  assert.deepEqual(await options({ date: '2030-02-01' }), []);
  assert.deepEqual(await options({ date: '2029-12-31' }), []);

  const overlap = await create({ starts_on: '2030-01-31', ends_on: null }, 409);
  assert.deepEqual([overlap.error.code, overlap.error.existing_id], ['rate_overlap', general.id]);
  const shiftRate = (await create({ shift_id: evening, amount: '95.00' })).data;
  assert.deepEqual((await options()).map(row => row.id), [general.id]);
  assert.deepEqual((await options({ shift_id: evening })).map(row => row.id), [shiftRate.id]);
  const euro = (await create({ currency: 'EUR' })).data;
  assert.deepEqual((await options({ shift_id: evening })).map(row => row.id).sort(), [shiftRate.id, euro.id].sort());
  const special = (await create({ agency_id: agency, amount: '60.00' })).data;
  assert.deepEqual((await options({ agency_id: agency, shift_id: evening })).map(row => row.id), [special.id]);
  const buggy = (await create({ agency_id: agency, charge_unit: 'unit', child_amount: null, unit_name: 'Buggy', unit_capacity: 2, amount: '75.50' })).data;
  const units = (await options({ agency_id: agency })).find(row => row.id === buggy.id).quote;
  assert.deepEqual([units.total, units.lines[0].quantity], ['151.00', 2]);
  for (const [asked, total, quantity] of [['1', '151.00', 2], ['2', '151.00', 2], ['3', '226.50', 3], ['2997', '226273.50', 2997]]) {
    const priced = await options({ agency_id: agency, units: asked });
    const { quote } = priced.find(row => row.id === buggy.id);
    assert.deepEqual([quote.total, quote.lines[0].quantity], [total, quantity]);
    assert.equal(priced.find(row => row.id === special.id).quote.total, '160.05', 'Units never price a person rate');
  }

  for (const invalid of [
    { infant_amount: undefined }, { shift_id: undefined }, { ends_on: '2030-01-01' }, { charge_unit: 'group' }, { charge_unit: 'service' },
    { max_passengers: 4 }, { charge_unit: 'unit', child_amount: null, unit_name: 'Van' }, { amount: 80 }, { amount: '0.00' }, { child_amount: '-1.00' },
    { excursion_id: randomUUID() }, { shift_id: randomUUID() }, { agency_id: randomUUID() }, { surcharge: '1.00' },
  ]) await create({ starts_on: '2035-01-01', ends_on: null, ...invalid }, 422);
  for (const invalid of [{ adults: '0', children: '0' }, { adults: '1000' }, { adults: '-1' }, { date: '2030-02-30' }, { shift_id: 'x' },
    { units: '0' }, { units: '2998' }, { units: '1.5' }, { units: '-1' }, { units: '03' }, { units: '' }, { units: 'x' }]) {
    await admin(search(invalid), 'GET', undefined, 422);
  }
  for (const role of ['operations', 'support-enrolled']) {
    for (const entry of [excursionBase, path, path + '/history', search()]) await requests[role](entry, 'GET', undefined, 403);
    await requests[role](excursionBase, 'POST', cmd(terms), 403);
  }
  for (const role of ['reservations', 'sales', 'finance']) {
    await requests[role](search());
    await requests[role](path + '/history');
    await requests[role](excursionBase, 'POST', cmd(terms), 403);
    await requests[role](path, 'PATCH', cmd(terms, 1), 403);
  }
  assert.deepEqual((await admin(excursionBase + '?' + new URLSearchParams({ excursion_id: excursion.id, shift_id: evening, charge_unit: 'person',
    currency: 'USD', active: 'true', valid_on: '2030-01-31', page: '1' }))).data.map(row => row.id), [shiftRate.id]);
  assert.deepEqual((await admin(excursionBase + '?agency_id=' + agency)).data.map(row => row.id), [special.id, buggy.id]);

  const missing = excursionBase + '/' + randomUUID();
  await admin(missing, 'GET', undefined, 404);
  await admin(missing + '/history', 'GET', undefined, 404);
  await admin(missing, 'PATCH', cmd(terms, 1), 404);
  assert.equal((await admin(path, 'PATCH', cmd({ ...terms, infant_amount: '0.00' }, 1))).data.revision, 2);
  await admin(path, 'PATCH', cmd(terms, 1), 409);
  assert.equal((await options({ infants: '1' })).find(row => row.id === general.id).quote.total, '200.05');
  const history = (await admin(path + '/history')).data;
  assert.deepEqual(history.map(event => [event.before?.infant_amount, event.after.infant_amount, event.actor_name]),
    [[null, '0.00', 'Synthetic session user'], [undefined, null, 'Synthetic session user']]);
  assert.ok(history.every(event => !('actor_membership_id' in event) && !('fingerprint' in event)));

  // An inactive shift or excursion has no options, and its rates can still be withdrawn.
  const revise = (changes, revision) => admin('/excursions/' + excursion.id, 'PATCH', cmd({ ...excursionFields,
    shifts: excursion.shifts, ...changes }, revision));
  await revise({ shifts: excursion.shifts.map(shift => ({ ...shift, active: shift.id !== evening })) }, 1);
  assert.deepEqual(await options({ shift_id: evening }), []);
  await create({ shift_id: evening, starts_on: '2036-01-01', ends_on: null }, 422);
  await revise({ active: false }, 2);
  assert.deepEqual(await options(), []);
  await create({ starts_on: '2036-01-01', ends_on: null }, 422);
  assert.equal((await admin(path, 'PATCH', cmd({ ...terms, active: false }, 2))).data.active, false);
  await revise({}, 3);
  assert.deepEqual((await options()).map(row => row.id), [euro.id]);
}

async function checkSupplierRates(admin, requests, { transfer, agencyId, choice }) {
  const supplier = async services => (await admin('/parties/suppliers', 'POST', cmd({ services, partner: { name: 'Synthetic rated ' + services[0] } }))).data.id;
  const [carrier, guide] = [await supplier(['transport']), await supplier(['excursion'])];
  const shifts = [{ name: 'Morning', departure_time: '09:00', active: true }];
  const excursion = (await admin('/excursions', 'POST', cmd({ name: 'Synthetic excursion with a cost', description: null, duration_minutes: null,
    transport_included: true, children_allowed: true, infants_allowed: true, min_passengers: null, max_passengers: null, weekdays: [1, 2, 3, 4, 5, 6, 7],
    seasons: [], closed_dates: [], supplier_ids: [guide], shifts }))).data;
  const secret = '7341.97';
  const kinds = {
    transfers: { ...transfer, supplier_id: carrier, amount: secret, child_amount: null, infant_amount: null, applies_both_directions: true },
    excursions: { supplier_id: guide, excursion_id: excursion.id, shift_id: null, charge_unit: 'person', currency: 'DOP', amount: secret, child_amount: '40.05',
      infant_amount: null, max_passengers: null, unit_name: null, unit_capacity: null, starts_on: '2030-01-01', ends_on: '2030-02-01' },
  };
  const { operations, finance } = requests;
  for (const [kind, terms] of Object.entries(kinds)) {
    const root = '/rates/supplier-' + kind;
    const first = cmd(terms);
    const rate = (await operations(root, 'POST', first)).data;
    const path = root + '/' + rate.id;
    assert.deepEqual(rate, { id: first.operation_id, ...terms, active: true, revision: 1 });
    assert.deepEqual((await operations(root, 'POST', first)).data, rate, 'Replay returns the same rate');
    await operations(root, 'POST', { ...first, amount: '1.00' }, 409);
    const overlap = await operations(root, 'POST', cmd({ ...terms, currency: terms.currency === 'USD' ? 'DOP' : 'USD', starts_on: '2030-01-31', ends_on: null }), 409);
    assert.deepEqual([overlap.error.code, overlap.error.existing_id], ['rate_overlap', rate.id]);

    // Operations agrees the price, Finance only reads it and nobody else sees it.
    for (const role of ['operations', 'finance', 'administrator']) {
      assert.deepEqual((await requests[role](path)).data, rate);
      assert.deepEqual((await requests[role](root + '?' + new URLSearchParams({ supplier_id: terms.supplier_id, active: 'true', valid_on: '2030-01-31' }))).data, [rate]);
      assert.equal((await requests[role](path + '/history')).data.length, 1);
    }
    await finance(root, 'POST', cmd({ ...terms, starts_on: '2036-01-01', ends_on: null }), 403);
    await finance(path, 'PATCH', cmd(terms, 1), 403);
    for (const role of ['reservations', 'sales', 'support-enrolled']) {
      for (const entry of [root, path, path + '/history']) await requests[role](entry, 'GET', undefined, 403);
      await requests[role](root, 'POST', cmd(terms), 403);
      await requests[role](path, 'PATCH', cmd(terms, 1), 403);
    }

    for (const invalid of [{ currency: 'EUR' }, { supplier_id: undefined }, { supplier_id: randomUUID() }, { supplier_id: kind === 'transfers' ? guide : carrier },
      { agency_id: agencyId }, { child_amount: undefined }, { ends_on: undefined }, { amount: 5 }, { amount: '0.00' }]) {
      await operations(root, 'POST', cmd({ ...terms, starts_on: '2036-01-01', ends_on: null, ...invalid }), 422);
    }
    await operations(root + '?agency_id=' + agencyId, 'GET', undefined, 422);
    const revised = (await operations(path, 'PATCH', cmd({ ...terms, amount: '7342.97' }, 1))).data;
    assert.equal(revised.revision, 2);
    await operations(path, 'PATCH', cmd(terms, 1), 409);
    assert.deepEqual((await finance(path + '/history')).data.map(event => [event.before?.amount, event.after.amount, event.actor_name]),
      [[secret, '7342.97', 'Synthetic session user'], [undefined, secret, 'Synthetic session user']]);
    const missing = root + '/' + randomUUID();
    await operations(missing, 'GET', undefined, 404);
    await operations(missing + '/history', 'GET', undefined, 404);
    await operations(missing, 'PATCH', cmd(terms, 1), 404);

    // A deactivated supplier keeps its rates, which can still be withdrawn, and agrees no new ones.
    const profile = { services: [kind === 'transfers' ? 'transport' : 'excursion'] };
    await admin('/parties/suppliers/' + terms.supplier_id, 'PATCH', cmd({ ...profile, active: false }, 1));
    await operations(root, 'POST', cmd({ ...terms, starts_on: '2036-01-01', ends_on: null }), 422);
    await operations(path, 'PATCH', cmd(terms, 2), 422);
    assert.equal((await operations(path)).data.active, true);
    assert.equal((await operations(path, 'PATCH', cmd({ ...terms, active: false }, 2))).data.active, false);
  }

  // What a supplier charges never appears where sale rates are read.
  assert.ok((await choice('2030-01-01', 4)).length > 0);
  const sale = [base, excursionBase, base + '/options?' + new URLSearchParams({ origin_id: transfer.origin_id, zone_id: transfer.zone_id, mode: 'private', date: '2030-01-01', passengers: '4' }),
    excursionBase + '/options?' + new URLSearchParams({ excursion_id: excursion.id, shift_id: excursion.shifts[0].id, date: '2030-01-01', adults: '2', children: '0', infants: '0' })];
  for (const role of ['reservations', 'sales', 'finance', 'administrator']) {
    for (const entry of sale) assert.doesNotMatch(JSON.stringify(await requests[role](entry)), /734[12]\.97|supplier/);
  }
  console.log('Apollo supplier rates HTTP, permissions and confidentiality verified');
}
