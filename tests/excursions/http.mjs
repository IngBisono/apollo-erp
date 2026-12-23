import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = '/excursions';
const cmd = (fields, expected_revision = 0) => ({
  operation_id: randomUUID(), expected_revision, ...fields,
});
const member = user => ({ 'X-Apollo-Membership': user.membership });
const publicExcursionKeys = [
  'id', 'name', 'description', 'active', 'duration_minutes', 'transport_included',
  'children_allowed', 'infants_allowed', 'min_passengers', 'max_passengers',
  'weekdays', 'seasons', 'closed_dates', 'shifts', 'revision',
].sort();
const publicPickupKeys = [
  'id', 'excursion_id', 'place_id', 'place_name', 'shift_id', 'shift_name',
  'shift_departure_time', 'pickup_time', 'location', 'instructions', 'active', 'revision',
].sort();

export async function checkExcursionsHttp(client, users, fixture) {
  fixture('clear-limits');
  const guest = client();
  const missing = randomUUID();
  for (const route of [
    base,
    `${base}/${missing}`,
    `${base}/${missing}/history`,
    `${base}/${missing}/availability?date=2031-01-01&adults=2&children=0&infants=0`,
    `${base}/${missing}/pickup?place_id=${missing}`,
    `${base}/${missing}/pickups`,
    `${base}/${missing}/pickups/${missing}`,
    `${base}/${missing}/pickups/${missing}/history`,
  ]) {
    await guest.request(route, 'GET', undefined, 401);
  }
  await guest.request(base, 'POST', {}, 419);
  await guest.request(`${base}/${missing}`, 'PATCH', {}, 419);
  await guest.request(`${base}/${missing}/pickups`, 'POST', {}, 419);
  await guest.request(`${base}/${missing}/pickups/${missing}`, 'PATCH', {}, 419);

  const actors = {};
  const profiles = ['administrator', 'reservations', 'operations', 'sales', 'finance', 'support-enrolled'];
  for (const profile of profiles) {
    const user = users[profile];
    const actor = client();
    const needsMfa = ['administrator', 'finance', 'support-enrolled'].includes(profile);
    await actor.login(user, needsMfa ? { code: fixture('code', user.id) } : {});
    actors[profile] = (route, method = 'GET', body, status = 200) => actor.request(route, method, body, status, member(user));
  }
  const admin = actors.administrator;

  // Catalog + Parties prerequisites.
  const lodging = (await admin('/catalog/places', 'POST', cmd({ name: 'Hotel Saona Breeze', type: 'lodging', active: true }))).data;
  const closedLodging = (await admin('/catalog/places', 'POST', cmd({ name: 'Hotel Cerrado Exc', type: 'lodging', active: false }))).data;
  const airport = (await admin('/catalog/places', 'POST', cmd({ name: 'Aeropuerto Exc', type: 'airport', active: true }))).data;

  const sentinelSupplierName = 'Centinela Supplier Exc HTTP Secreto';
  const excSupplier = (await admin('/parties/suppliers', 'POST', cmd({
    active: true, services: ['excursion'], partner: { name: sentinelSupplierName },
  }))).data;
  const transportSupplier = (await admin('/parties/suppliers', 'POST', cmd({
    active: true, services: ['transport'], partner: { name: 'Proveedor Solo Transporte Exc HTTP' },
  }))).data;
  const inactiveSupplier = (await admin('/parties/suppliers', 'POST', cmd({
    active: false, services: ['excursion'], partner: { name: 'Proveedor Exc Inactivo HTTP' },
  }))).data;
  const excSupplierExtra = (await admin('/parties/suppliers', 'POST', cmd({
    active: true, services: ['excursion'], partner: { name: 'Proveedor Exc No Asignado HTTP' },
  }))).data;

  const shiftAmInput = { name: 'Mañana', departure_time: '08:00', active: true };
  const shiftPmInput = { name: 'Tarde', departure_time: '13:30', active: true };
  const createPayload = (overrides = {}) => ({
    name: 'Catamarán Isla Saóna HTTP',
    description: 'Paseo completo\nAlmuerzo incluido',
    active: true,
    duration_minutes: 480,
    transport_included: true,
    children_allowed: true,
    infants_allowed: false,
    min_passengers: 2,
    max_passengers: 12,
    weekdays: [1, 3, 5],
    seasons: [{ starts_on: '2031-01-01', ends_on: '2031-02-01' }],
    closed_dates: ['2031-01-08'],
    shifts: [shiftAmInput, shiftPmInput],
    supplier_ids: [excSupplier.id],
    ...overrides,
  });

  // Permissions: support-enrolled cannot read or write; non-admin readers cannot write.
  for (const role of ['reservations', 'operations', 'sales', 'finance', 'support-enrolled']) {
    await actors[role](base, 'POST', cmd(createPayload()), 403);
    await actors[role](`${base}/${missing}`, 'PATCH', cmd(createPayload(), 1), 403);
    await actors[role](`${base}/${missing}/pickups`, 'POST', cmd({
      place_id: lodging.id, pickup_time: '07:30', location: 'Lobby', active: true,
    }), 403);
    await actors[role](`${base}/${missing}/pickups/${missing}`, 'PATCH', cmd({
      place_id: lodging.id, shift_id: null, supplier_id: null, pickup_time: '07:30', location: 'Lobby', instructions: null, active: true,
    }, 1), 403);
  }
  await actors['support-enrolled'](base, 'GET', undefined, 403);
  await actors['support-enrolled'](`${base}/${missing}`, 'GET', undefined, 403);
  await actors['support-enrolled'](`${base}/${missing}/history`, 'GET', undefined, 403);
  await actors['support-enrolled'](`${base}/${missing}/availability?date=2031-01-01&adults=2&children=0&infants=0`, 'GET', undefined, 403);
  await actors['support-enrolled'](`${base}/${missing}/pickup?place_id=${lodging.id}`, 'GET', undefined, 403);
  await actors['support-enrolled'](`${base}/${missing}/pickups`, 'GET', undefined, 403);
  await actors['support-enrolled'](`${base}/${missing}/pickups/${missing}`, 'GET', undefined, 403);
  await actors['support-enrolled'](`${base}/${missing}/pickups/${missing}/history`, 'GET', undefined, 403);

  // Validation and missing-resource 422 / 404 / 405 checks.
  await admin(base, 'POST', cmd(createPayload({ supplier_ids: [transportSupplier.id] })), 422);
  await admin(base, 'POST', cmd(createPayload({ supplier_ids: [inactiveSupplier.id] })), 422);
  await admin(base, 'POST', cmd(createPayload({ min_passengers: 10, max_passengers: 2 })), 422);
  await admin(`${base}/${missing}`, 'GET', undefined, 404);
  await admin(`${base}/${missing}/history`, 'GET', undefined, 404);
  await admin(`${base}/${missing}/availability?date=2031-01-01&adults=2&children=0&infants=0`, 'GET', undefined, 404);
  await admin(`${base}/${missing}/pickup?place_id=${lodging.id}`, 'GET', undefined, 404);
  await admin(`${base}/${missing}/pickups`, 'GET', undefined, 404);
  await admin(`${base}/${missing}/pickups/${missing}`, 'GET', undefined, 404);
  await admin(`${base}/${missing}/pickups/${missing}/history`, 'GET', undefined, 404);
  await admin(`${base}/${missing}`, 'DELETE', undefined, 405);

  // Create excursion, idempotent replay, conflict on altered operation_id, and duplicate name.
  const createCmd = cmd(createPayload());
  const created = (await admin(base, 'POST', createCmd)).data;
  assert.equal(created.id, createCmd.operation_id);
  assert.equal(created.revision, 1);
  assert.deepEqual(created.suppliers, [{ id: excSupplier.id, name: sentinelSupplierName }]);
  assert.equal(created.shifts.length, 2);

  const replayed = (await admin(base, 'POST', createCmd)).data;
  assert.deepEqual(replayed, created);
  assert.equal((await admin(base, 'POST', { ...createCmd, name: 'Otro Nombre Distinto' }, 409)).error.code, 'conflict');
  assert.equal((await admin(base, 'POST', cmd(createPayload({ name: '  CATAMARAN   isla   saona   http  ' })), 409)).error.code, 'conflict');

  const shiftAm = created.shifts[0];
  const shiftPm = created.shifts[1];

  // Create second inactive excursion with inactive shift for list filter and no_active_shift coverage.
  const secondExc = (await admin(base, 'POST', cmd(createPayload({
    name: 'Safari Cultural HTTP',
    active: false,
    shifts: [{ name: 'Unico', departure_time: '09:00', active: false }],
    supplier_ids: [],
  })))).data;

  // Bind an active pickup to shiftPm BEFORE deactivating shiftPm, then omit shiftPm in PATCH.
  const pmPrePickup = (await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: lodging.id, shift_id: shiftPm.id, pickup_time: '12:50', location: 'Lobby PM Pre-Baja', active: true,
  }))).data;

  // Revise first excursion: stale revision 409, then deactivate shiftPm by omitting it.
  assert.equal((await admin(`${base}/${created.id}`, 'PATCH', cmd(createPayload({ name: 'No aplica' }), 2), 409)).error.code, 'conflict');
  const revised = (await admin(`${base}/${created.id}`, 'PATCH', cmd({
    name: created.name,
    description: created.description,
    active: true,
    duration_minutes: 480,
    transport_included: true,
    children_allowed: true,
    infants_allowed: false,
    min_passengers: 2,
    max_passengers: 12,
    weekdays: [1, 3, 5],
    seasons: [{ starts_on: '2031-01-01', ends_on: '2031-02-01' }],
    closed_dates: ['2031-01-08'],
    shifts: [{ id: shiftAm.id, name: 'Mañana', departure_time: '08:00', active: true }],
    supplier_ids: [excSupplier.id],
  }, 1))).data;
  assert.equal(revised.revision, 2);
  assert.equal(revised.shifts.length, 2);
  assert.equal(revised.shifts[1].id, shiftPm.id);
  assert.equal(revised.shifts[1].active, false);
  const pmPostPickup = (await admin(`${base}/${created.id}/pickups/${pmPrePickup.id}`)).data;
  assert.equal(pmPostPickup.active, false);
  assert.equal(pmPostPickup.revision, 2);
  const pmPostHistory = (await admin(`${base}/${created.id}/pickups/${pmPrePickup.id}/history`)).data;
  assert.equal(pmPostHistory.length, 2);
  assert.equal(pmPostHistory[0].before.active, true);
  assert.equal(pmPostHistory[0].after.active, false);
  assert.equal(pmPostHistory[0].actor_name, 'Synthetic session user');

  // Availability coverage: valid date, multiple unavailability reasons, invalid query 422.
  const availOk = (await actors.reservations(`${base}/${created.id}/availability?date=2031-01-01&adults=2&children=0&infants=0`)).data;
  assert.equal(availOk.available, true);
  assert.deepEqual(availOk.reasons, []);
  assert.deepEqual(availOk.shifts.map(s => s.id), [shiftAm.id]);

  const availMultiBlock = (await actors.sales(`${base}/${created.id}/availability?date=2031-02-02&adults=0&children=0&infants=1`)).data;
  assert.equal(availMultiBlock.available, false);
  assert.deepEqual(availMultiBlock.reasons, ['weekday', 'out_of_season', 'infants_not_allowed', 'below_minimum']);

  const availClosed = (await actors.operations(`${base}/${created.id}/availability?date=2031-01-08&adults=2&children=0&infants=0`)).data;
  assert.equal(availClosed.available, false);
  assert.deepEqual(availClosed.reasons, ['closed_date']);
  await admin(`${base}/${created.id}/availability?date=2031-01-01&adults=0&children=0&infants=0`, 'GET', undefined, 422);

  // no_active_shift reason appended last when no active shift exists.
  const availNoShift = (await actors.reservations(`${base}/${secondExc.id}/availability?date=2031-01-01&adults=2&children=0&infants=0`)).data;
  assert.equal(availNoShift.available, false);
  assert.deepEqual(availNoShift.reasons, ['inactive', 'no_active_shift']);
  assert.deepEqual(availNoShift.shifts, []);

  // Date bounds 2000-01-01 to 2099-12-31 across availability, seasons and closed_dates.
  await admin(`${base}/${created.id}/availability?date=1999-12-31&adults=2&children=0&infants=0`, 'GET', undefined, 422);
  await admin(`${base}/${created.id}/availability?date=2100-01-01&adults=2&children=0&infants=0`, 'GET', undefined, 422);
  assert.equal((await admin(`${base}/${created.id}/availability?date=2000-01-01&adults=2&children=0&infants=0`)).data.date, '2000-01-01');
  assert.equal((await admin(`${base}/${created.id}/availability?date=2099-12-31&adults=2&children=0&infants=0`)).data.date, '2099-12-31');
  await admin(base, 'POST', cmd(createPayload({ name: 'RangoMinHTTP', seasons: [{ starts_on: '1999-12-31', ends_on: '2026-01-01' }] })), 422);
  await admin(base, 'POST', cmd(createPayload({ name: 'RangoMaxHTTP', seasons: [{ starts_on: '2099-12-30', ends_on: '2100-01-01' }] })), 422);
  await admin(base, 'POST', cmd(createPayload({ name: 'CierreMinHTTP', closed_dates: ['1999-12-31'] })), 422);
  await admin(base, 'POST', cmd(createPayload({ name: 'CierreMaxHTTP', closed_dates: ['2100-01-01'] })), 422);
  const boundaryExc = (await admin(base, 'POST', cmd(createPayload({
    name: 'Borde Fechas HTTP',
    seasons: [{ starts_on: '2000-01-01', ends_on: '2099-12-31' }],
    closed_dates: ['2000-01-01', '2099-12-31'],
    supplier_ids: [],
  })))).data;
  assert.deepEqual(boundaryExc.seasons, [{ starts_on: '2000-01-01', ends_on: '2099-12-31' }]);
  assert.deepEqual(boundaryExc.closed_dates, ['2000-01-01', '2099-12-31']);

  // Pickups: reject non-lodging, inactive lodging, deactivated shift, invalid supplier; create 4 priority levels + duplicate 409.
  await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: airport.id, pickup_time: '07:10', location: 'Terminal', active: true,
  }), 422);
  await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: closedLodging.id, pickup_time: '07:10', location: 'Lobby', active: true,
  }), 422);
  await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: lodging.id, shift_id: shiftPm.id, pickup_time: '12:45', location: 'Lobby', active: true,
  }), 422);
  await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: lodging.id, supplier_id: transportSupplier.id, pickup_time: '07:10', location: 'Lobby', active: true,
  }), 422);
  await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: lodging.id, supplier_id: excSupplierExtra.id, pickup_time: '07:10', location: 'Lobby', active: true,
  }), 422);

  const generalPickup = (await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: lodging.id, pickup_time: '07:15', location: 'Lobby principal', instructions: 'Esperar 5 min', active: true,
  }))).data;
  assert.equal((await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: lodging.id, pickup_time: '07:20', location: 'Duplicado nulo', active: true,
  }), 409)).error.code, 'conflict');

  const shiftPickup = (await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: lodging.id, shift_id: shiftAm.id, pickup_time: '07:25', location: 'Entrada bus AM', active: true,
  }))).data;
  const supplierPickup = (await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: lodging.id, supplier_id: excSupplier.id, pickup_time: '07:30', location: 'Portón proveedor', active: true,
  }))).data;
  const specificPickup = (await admin(`${base}/${created.id}/pickups`, 'POST', cmd({
    place_id: lodging.id, shift_id: shiftAm.id, supplier_id: excSupplier.id, pickup_time: '07:35', location: 'Exacto AM+Sup', active: true,
  }))).data;

  // Revise pickup + stale revision 409.
  assert.equal((await admin(`${base}/${created.id}/pickups/${generalPickup.id}`, 'PATCH', cmd({
    place_id: lodging.id, shift_id: null, supplier_id: null, pickup_time: '07:16', location: 'Lobby', instructions: null, active: true,
  }, 9), 409)).error.code, 'conflict');
  const revisedPickup = (await admin(`${base}/${created.id}/pickups/${generalPickup.id}`, 'PATCH', cmd({
    place_id: lodging.id, shift_id: null, supplier_id: null, pickup_time: '07:16', location: 'Lobby renovado', instructions: null, active: true,
  }, 1))).data;
  assert.equal(revisedPickup.revision, 2);
  assert.equal(revisedPickup.place_name, 'Hotel Saona Breeze');

  // Resolution endpoint across priority levels + null + 403 for non-supplier roles supplying supplier_id.
  assert.equal((await actors.operations(`${base}/${created.id}/pickup?place_id=${lodging.id}&shift_id=${shiftAm.id}&supplier_id=${excSupplier.id}`)).data.id, specificPickup.id);
  assert.equal((await actors.finance(`${base}/${created.id}/pickup?place_id=${lodging.id}&supplier_id=${excSupplier.id}`)).data.id, supplierPickup.id);
  assert.equal((await actors.reservations(`${base}/${created.id}/pickup?place_id=${lodging.id}&shift_id=${shiftAm.id}`)).data.id, shiftPickup.id);
  assert.equal((await actors.sales(`${base}/${created.id}/pickup?place_id=${lodging.id}`)).data.id, revisedPickup.id);
  assert.equal((await actors.reservations(`${base}/${created.id}/pickup?place_id=${airport.id}`)).data, null);
  await actors.reservations(`${base}/${created.id}/pickup?place_id=${lodging.id}&shift_id=${shiftPm.id}`, 'GET', undefined, 422);
  await actors.reservations(`${base}/${created.id}/pickup?place_id=${lodging.id}&shift_id=${secondExc.shifts[0].id}`, 'GET', undefined, 422);
  assert.equal((await actors.reservations(`${base}/${created.id}/pickup?place_id=${lodging.id}&supplier_id=${excSupplier.id}`)).data.id, supplierPickup.id);
  await actors.sales(`${base}/${created.id}/pickup?place_id=${lodging.id}&supplier_id=${excSupplier.id}`, 'GET', undefined, 403);

  // List & filter coverage (name normalized, active, pickups filters).
  const activeList = (await actors.reservations(`${base}?active=true&name=saona`)).data;
  assert.deepEqual(activeList.map(row => row.id), [created.id]);
  // "http" matches only this module's names, on both sides of the active filter.
  const activeOwnList = (await actors.reservations(`${base}?active=true&name=http`)).data;
  assert.deepEqual(activeOwnList.map(row => row.id).sort(), [created.id, boundaryExc.id].sort());
  const inactiveList = (await actors.operations(`${base}?active=false&name=http`)).data;
  assert.deepEqual(inactiveList.map(row => row.id), [secondExc.id]);
  const filteredPickups = (await actors.reservations(`${base}/${created.id}/pickups?place_id=${lodging.id}&shift_id=${shiftAm.id}&active=true`)).data;
  assert.deepEqual(filteredPickups.map(row => row.id).sort(), [shiftPickup.id, specificPickup.id].sort());

  // Supplier confidentiality & exact key sets: sales hides suppliers; reservations/operations/finance/admin see them.
  for (const role of ['sales']) {
    const row = (await actors[role](`${base}/${created.id}`)).data;
    assert.deepEqual(Object.keys(row).sort(), publicExcursionKeys, `${role} GET /excursions/{id} key set`);
    assert.ok(!JSON.stringify(row).includes(sentinelSupplierName));

    const hist = (await actors[role](`${base}/${created.id}/history`)).data;
    assert.equal(hist.length, 2);
    assert.equal(hist[0].actor_name, 'Synthetic session user');
    assert.ok(hist.every(ev => !('supplier_ids' in ev.after) && (ev.before === null || !('supplier_ids' in ev.before))));

    const pickupRow = (await actors[role](`${base}/${created.id}/pickups/${specificPickup.id}`)).data;
    assert.deepEqual(Object.keys(pickupRow).sort(), publicPickupKeys, `${role} GET pickup key set`);
    assert.ok(!JSON.stringify(pickupRow).includes(sentinelSupplierName));

    const resolvedShift = (await actors[role](`${base}/${created.id}/pickup?place_id=${lodging.id}&shift_id=${shiftAm.id}`)).data;
    assert.deepEqual(Object.keys(resolvedShift).sort(), publicPickupKeys);
    assert.ok(!JSON.stringify(resolvedShift).includes(sentinelSupplierName));

    const pickupHist = (await actors[role](`${base}/${created.id}/pickups/${specificPickup.id}/history`)).data;
    assert.equal(pickupHist.length, 1);
    assert.equal(pickupHist[0].actor_name, 'Synthetic session user');
    assert.ok(!('supplier_id' in pickupHist[0].after));
  }

  const internalExcursionKeys = [...publicExcursionKeys, 'supplier_ids', 'suppliers'].sort();
  const internalPickupKeys = [...publicPickupKeys, 'supplier_id', 'supplier_name'].sort();
  for (const role of ['administrator', 'reservations', 'operations', 'finance']) {
    const row = (await actors[role](`${base}/${created.id}`)).data;
    assert.deepEqual(Object.keys(row).sort(), internalExcursionKeys, `${role} GET /excursions/{id} internal key set`);
    assert.deepEqual(row.supplier_ids, [excSupplier.id]);
    assert.deepEqual(row.suppliers, [{ id: excSupplier.id, name: sentinelSupplierName }]);

    const hist = (await actors[role](`${base}/${created.id}/history`)).data;
    assert.deepEqual(hist[0].after.supplier_ids, [excSupplier.id]);

    const pickupRow = (await actors[role](`${base}/${created.id}/pickups/${specificPickup.id}`)).data;
    assert.deepEqual(Object.keys(pickupRow).sort(), internalPickupKeys, `${role} GET pickup internal key set`);
    assert.equal(pickupRow.supplier_id, excSupplier.id);
    assert.equal(pickupRow.supplier_name, sentinelSupplierName);

    const pickupHist = (await actors[role](`${base}/${created.id}/pickups/${specificPickup.id}/history`)).data;
    assert.equal(pickupHist[0].after.supplier_id, excSupplier.id);
  }

  // Inactive excursion returns null on pickup resolution even when an active pickup matches.
  const inactiveExcWithPickup = (await admin(base, 'POST', cmd(createPayload({
    name: 'Excursion Inactivable HTTP',
    active: true,
    shifts: [{ name: 'Unico', departure_time: '09:00', active: true }],
    supplier_ids: [],
  })))).data;
  await admin(`${base}/${inactiveExcWithPickup.id}/pickups`, 'POST', cmd({
    place_id: lodging.id, pickup_time: '07:45', location: 'Lobby Inactivo HTTP', active: true,
  }));
  await admin(`${base}/${inactiveExcWithPickup.id}`, 'PATCH', cmd({
    name: inactiveExcWithPickup.name, description: null, active: false, duration_minutes: 480, transport_included: true,
    children_allowed: true, infants_allowed: false, min_passengers: 2, max_passengers: 12,
    weekdays: [1, 3, 5], seasons: [], closed_dates: [],
    shifts: [{ id: inactiveExcWithPickup.shifts[0].id, name: 'Unico', departure_time: '09:00', active: true }],
    supplier_ids: [],
  }, 1));
  assert.equal((await actors.reservations(`${base}/${inactiveExcWithPickup.id}/pickup?place_id=${lodging.id}`)).data, null);

  console.log('Apollo excursions HTTP permissions, pickup priority, privacy and history verified');
}
