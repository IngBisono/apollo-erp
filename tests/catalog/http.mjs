import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const zones = '/catalog/zones';
const places = '/catalog/places';
const membership = id => ({ 'X-Apollo-Membership': id });

export async function checkCatalogHttp(client, users, fixture) {
  fixture('clear-limits');
  const foreign = JSON.parse(fixture('catalog-fixtures', users.administrator.id));
  const guest = client();
  for (const route of [zones, places]) {
    await guest.request(route, 'GET', undefined, 401);
    await guest.request(route + '/' + foreign.zone, 'GET', undefined, 401);
    await guest.request(route + '/' + foreign.zone + '/history', 'GET', undefined, 401);
    await guest.request(route, 'POST', {}, 419);
    await guest.request(route + '/' + foreign.zone, 'PATCH', {}, 419);
  }

  const actors = new Map();
  for (const profile of ['administrator', 'reservations', 'operations', 'sales', 'finance', 'support-enrolled', 'mfa-admin-branch']) {
    const user = users[profile];
    const actor = client();
    const needsMfa = ['administrator', 'finance', 'support-enrolled', 'mfa-admin-branch'].includes(profile);
    await actor.login(user, needsMfa ? { code: fixture('code', user.id) } : {});
    const headers = membership(user.membership);
    for (const route of [zones, places]) {
      await actor.request(route, 'GET', undefined, profile === 'support-enrolled' ? 403 : 200, headers);
    }
    actors.set(profile, { actor, headers });
  }

  const { actor: admin, headers } = actors.get('administrator');
  const send = (path, method = 'GET', body, status = 200) => admin.request(path, method, body, status, headers);
  const zone = {
    operation_id: randomUUID(), expected_revision: 0, code: 'SYNTH-COAST', name: 'Côsta   Sintética', active: true,
  };
  const coast = (await send(zones, 'POST', zone)).data;
  assert.equal(coast.id, zone.operation_id);
  assert.equal(coast.revision, 1);
  const other = (await send(zones, 'POST', { ...zone, operation_id: randomUUID(), code: 'SYNTH-INLAND', name: 'Interior' })).data;
  const duplicate = await send(zones, 'POST', { ...zone, operation_id: randomUUID(), code: 'OTHER', name: 'costa sinte\u0301tica' }, 409);
  assert.equal(duplicate.error.existing_id, coast.id);
  assert.equal((await send(zones, 'POST', { ...zone, operation_id: randomUUID(), name: 'Other name' }, 409)).error.existing_id, coast.id);
  assert.equal((await send(zones + '?active=true&q=costa%20sintetica&page=1')).data[0].id, coast.id);
  assert.equal((await send(zones + '?q=FOREIGN-ONLY')).data.length, 0);
  assert.equal((await send(zones + '/' + foreign.zone, 'GET', undefined, 404)).error.code, 'not_found');
  await send(zones + '/' + foreign.zone + '/history', 'GET', undefined, 404);
  await send(zones + '/' + foreign.zone, 'PATCH', { ...zone, operation_id: randomUUID(), expected_revision: 1 }, 404);
  for (const query of ['page=01', 'page=1001', 'page=', 'page%5B%5D=1', 'active=1', 'operator_id=operator-b', 'q=%00', 'q=']) {
    await send(zones + '?' + query, 'GET', undefined, 422);
  }
  await admin.request(zones, 'GET', undefined, 403);
  await admin.request(zones, 'GET', undefined, 403, membership(foreign.membership));
  await admin.request(zones, 'GET', undefined, 403, membership(headers['X-Apollo-Membership'] + ', ' + foreign.membership));
  assert.equal((await admin.request(zones + '/' + coast.id, 'GET', undefined, 200, {
    ...headers, 'X-Apollo-Operator': 'operator-b',
  })).data.id, coast.id);

  const hotel = {
    operation_id: randomUUID(), expected_revision: 0, type: 'lodging', name: 'Hôtel   Sintético',
    aliases: ['Parada Única'], access_instructions: 'Entrada principal', active: true,
    zone_assignment: { zone_id: coast.id, starts_on: '2000-01-01' },
  };
  const created = (await send(places, 'POST', hotel)).data;
  const hotelPath = places + '/' + created.id;
  assert.equal(created.zone_assignments[0].zone_id, coast.id);
  for (const [profile, ctx] of actors) {
    const status = profile === 'support-enrolled' ? 403 : 200;
    await ctx.actor.request(hotelPath, 'GET', undefined, status, ctx.headers);
    await ctx.actor.request(hotelPath + '/history', 'GET', undefined, status, ctx.headers);
    if (!['administrator', 'mfa-admin-branch'].includes(profile)) {
      await ctx.actor.request(places, 'POST', hotel, 403, ctx.headers);
      await ctx.actor.request(zones, 'POST', zone, 403, ctx.headers);
    }
  }
  assert.equal((await send(places + '?active=true&type=lodging&zone_id=' + coast.id + '&q=parada%20unica')).data[0].id, created.id);
  assert.equal((await send(places, 'POST', { ...hotel, operation_id: randomUUID(), name: 'hotel sintetico' }, 409)).error.existing_id, created.id);
  const airport = {
    operation_id: randomUUID(), expected_revision: 0, name: hotel.name, type: 'airport', active: true, iata_code: 'ZZZ',
  };
  const hub = (await send(places, 'POST', airport)).data;
  assert.equal((await send(places, 'POST', { ...airport, operation_id: randomUUID(), name: 'Different airport' }, 409)).error.existing_id, hub.id);
  for (const invalid of [
    { ...airport, zone_assignment: hotel.zone_assignment },
    { ...airport, type: 'seaport', iata_code: null, zone_assignment: hotel.zone_assignment },
    { ...airport, type: 'point_of_interest' },
    { ...hotel, active: 1 }, { ...hotel, expected_revision: '0' },
    { ...hotel, aliases: { 0: 'Not a list' } }, { ...hotel, aliases: [{}] }, { ...hotel, name: {} },
    { ...hotel, zone_assignment: { ...hotel.zone_assignment, extra: true } },
    { ...hotel, zone_assignment: { ...hotel.zone_assignment, zone_id: {} } },
    { ...hotel, zone_assignment: { ...hotel.zone_assignment, starts_on: '2024-02-30' } },
  ]) {
    await send(places, 'POST', { ...invalid, operation_id: randomUUID() }, 422);
  }
  await send(places, 'POST', { ...hotel, operation_id: randomUUID(), name: 'Cross operator',
    zone_assignment: { ...hotel.zone_assignment, zone_id: foreign.zone } }, 409);

  fixture('clear-limits');
  const revise = { ...hotel, operation_id: randomUUID(), expected_revision: 1,
    zone_assignment: { zone_id: other.id, starts_on: '2001-01-01' } };
  const revised = (await send(hotelPath, 'PATCH', revise)).data;
  assert.equal(revised.revision, 2);
  assert.equal(revised.zone_assignments[0].zone_id, other.id);
  assert.equal((await send(places + '?zone_id=' + coast.id)).data.length, 0);
  assert.equal((await send(places + '?zone_id=' + other.id)).data[0].id, created.id);
  const history = (await send(hotelPath + '/history?page=1')).data;
  assert.equal(history.length, 2);
  assert.equal(history[0].actor_name, 'Synthetic session user');
  assert.equal(history[0].actor_user_id, users.administrator.id);
  assert.ok(!('actor_membership_id' in history[0]) && !('fingerprint' in history[0]));
  assert.equal(history[0].before.zone_assignments[0].zone_id, coast.id);
  assert.equal(history[0].after.zone_assignments[0].ends_on, '2001-01-01');
  assert.equal(history[0].after.zone_assignments[1].zone_id, other.id);
  assert.equal(history[1].before, null);
  await send(hotelPath, 'PATCH', { ...revise, operation_id: randomUUID() }, 409);
  await send(hotelPath, 'PATCH', { ...revise, active: false }, 409);
  assert.deepEqual((await send(places, 'POST', hotel)).data, created);
  assert.deepEqual((await send(hotelPath, 'PATCH', revise)).data, revised);
  await send(places + '/' + foreign.place, 'GET', undefined, 404);
  await send(places + '/' + foreign.place + '/history', 'GET', undefined, 404);
  await send(places + '/' + foreign.place, 'PATCH', revise, 409);
  await send(places + '/' + foreign.place, 'PATCH', { ...revise, operation_id: randomUUID() }, 404);

  fixture('catalog-verify-move', created.id, { previous: coast.id, current: other.id });
  const correction = { ...revise, expected_revision: 2, operation_id: randomUUID(), zone_assignment: { zone_id: coast.id, starts_on: '2001-01-01', ends_on: '2999-01-02' } };
  const corrected = (await send(hotelPath, 'PATCH', correction)).data;
  assert.equal(corrected.zone_assignments[0].zone_id, coast.id);
  assert.deepEqual((await send(hotelPath, 'PATCH', correction)).data, corrected);
  const [change] = (await send(hotelPath + '/history')).data;
  assert.equal(change.before.zone_assignments.at(-1).zone_id, other.id);
  assert.equal(change.after.zone_assignments.at(-1).ends_on, '2999-01-02');
  await send(hotelPath, 'PATCH', { ...correction, expected_revision: 3, operation_id: randomUUID(), zone_assignment: { ...correction.zone_assignment, starts_on: '2000-06-01' } }, 409);
  const future = (await send(hotelPath, 'PATCH', { ...correction, expected_revision: 3, operation_id: randomUUID(), zone_assignment: { zone_id: other.id, starts_on: '2999-01-01' } })).data;
  assert.deepEqual(future.zone_assignments.map(item => item.zone_id), [coast.id, other.id]);
  assert.deepEqual((await send(hotelPath)).data, future);
  assert.equal((await send(places + '?zone_id=' + coast.id)).data[0].id, created.id);
  assert.equal((await send(places + '?zone_id=' + other.id)).data.length, 0);
  const sameDate = (await send(hotelPath, 'PATCH', { ...correction, expected_revision: 4, operation_id: randomUUID(),
    zone_assignment: future.zone_assignments[0] })).data;
  assert.deepEqual(sameDate.zone_assignments, future.zone_assignments);
  const [noChange] = (await send(hotelPath + '/history')).data;
  assert.deepEqual(noChange.before.zone_assignments, noChange.after.zone_assignments);

  fixture('catalog-limit', users.administrator.id);
  await send(zones, 'POST', zone, 429);
  await client().login(users.reservations);
  const { actor: branchAdmin, headers: branch } = actors.get('mfa-admin-branch');
  const deactivated = (await branchAdmin.request(zones + '/' + coast.id, 'PATCH',
    { ...zone, operation_id: randomUUID(), expected_revision: 1, active: false }, 200, branch)).data;
  assert.equal(deactivated.active, false);
  assert.equal((await send(zones + '/' + coast.id + '/history')).data.length, 2);
  assert.equal((await send(zones + '?active=false')).data[0].id, coast.id);
  assert.deepEqual((await send(zones + '/' + coast.id)).data, deactivated);
  console.log('Apollo catalog HTTP permissions, scope, filters, idempotency and history verified');
}
