import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { agreedExcursion, agreedTransfer, SUPPLIER_COST, withoutCosts } from '../rates/confidential.mjs';

export async function checkOperationsHttp(client, users, fixture) {
  fixture('clear-limits');
  const base = '/operations';
  const resBase = '/reservations';
  const missing = randomUUID();
  const cmd = (body = {}, expectedRevision = 0) => ({ operation_id: randomUUID(), expected_revision: expectedRevision, ...body });
  const member = user => ({ 'X-Apollo-Membership': user.membership });

  const actors = {};
  const profiles = ['administrator', 'operations', 'reservations', 'sales', 'finance', 'support-enrolled', 'mfa-admin-branch'];
  for (const profile of profiles) {
    const user = users[profile];
    const actor = client();
    const needsMfa = ['administrator', 'finance', 'support-enrolled', 'mfa-admin-branch'].includes(profile);
    await actor.login(user, needsMfa ? { code: fixture('code', user.id) } : {});
    actors[profile] = withoutCosts((route, method = 'GET', body, status = 200) => actor.request(route, method, body, status, member(user)));
  }
  const admin = actors.administrator;
  const ops = actors.operations;
  const registered = async (name = 'Comodín', label = 'Comodín') => {
    const common = { active: true, unavailability: [] };
    const driver = (await ops(`${base}/drivers`, 'POST', cmd({
      ...common, name, phone: null, languages: [], license_expires_on: null,
    }))).data;
    const vehicle = (await ops(`${base}/vehicles`, 'POST', cmd({
      ...common, name: label, plate: null, vehicle_type: 'Bus', passenger_capacity: 999, luggage_capacity: null,
    }))).data;
    return { kind: 'own', driver_id: driver.id, vehicle_id: vehicle.id };
  };
  const resActor = actors.reservations;

  // Master data setup: places, zone, rate (99.99 sentinel), agency, suppliers.
  const airport = (await admin('/catalog/places', 'POST', cmd({ name: 'Punta Cana Ops Airport', type: 'airport', active: true }))).data.id;
  const zone = (await admin('/catalog/zones', 'POST', cmd({ name: 'Bavaro Ops Zone', code: 'OPS-BAV', active: true }))).data.id;
  const lodging = (await admin('/catalog/places', 'POST', cmd({
    name: 'Hotel Ops Sol', type: 'lodging', active: true,
    zone_assignment: { zone_id: zone, starts_on: '2033-01-01', ends_on: '2033-02-01' },
  }))).data.id;
  const sentinelRate = (await admin('/rates/transfers', 'POST', cmd({
    origin_id: airport, zone_id: zone, mode: 'private', vehicle: 'SUV Ops', max_passengers: 6,
    charge_unit: 'service', currency: 'USD', amount: '99.99', starts_on: '2033-01-01', ends_on: '2033-02-01', active: true,
    applies_both_directions: false,
  }))).data;
  const agency = (await admin('/parties/agencies', 'POST', cmd({ reference_policy: 'required', active: true, partner: { name: 'Agencia Ops Test' } }))).data.id;
  const transportSupplier = (await admin('/parties/suppliers', 'POST', cmd({ active: true, services: ['transport'], partner: { name: 'Transporte Ops Activo' } }))).data;
  const excursionSupplier = (await admin('/parties/suppliers', 'POST', cmd({ active: true, services: ['excursion'], partner: { name: 'Excursion Ops Solo' } }))).data;
  const inactiveSupplier = (await admin('/parties/suppliers', 'POST', cmd({ active: false, services: ['transport'], partner: { name: 'Transporte Ops Inactivo' } }))).data;

  await ops('/rates/supplier-transfers', 'POST', cmd(agreedTransfer(transportSupplier.id, airport, zone, '2033-01-01')));

  // Seed arrival reservations (main, midnight boundary pair, branch-a).
  const resPayload = (overrides = {}) => ({
    type: "transfer",
    holder_name: 'Elena Vargas', email: 'holder-private@example.invalid', phone: '809-555-0188',
    adults: 2, children: 1, infants: 0, members: ['Elena Vargas', 'Marco Vargas'], language: 'es',
    public_notes: 'Esperar en salida 3', internal_notes: 'NOTA-INTERNA-OPS',
    source: 'agency', agency_id: agency, agency_reference: 'AG-OPS-99',
    routes: [{
      origin_id: airport, destination_id: lodging, scheduled_at: '2033-01-15T14:00:00-04:00',
      mode: 'private', flight: 'AA777',
      rate: { choice: 'authorized', id: sentinelRate.id, revision: sentinelRate.revision },
      ...(overrides.route ?? {}),
    }],
    ...overrides.header,
  });
  const patchResPayload = (res, overrides = {}) => ({
    type: "transfer",
    holder_name: res.holder_name, email: res.email, phone: res.phone,
    adults: res.adults, children: res.children, infants: res.infants,
    members: res.members, language: res.language, public_notes: res.public_notes, internal_notes: res.internal_notes,
    source: res.source, agency_id: res.agency_id, contact_id: res.contact_id, agency_reference: res.agency_reference,
    routes: res.routes.map(({ id, origin_id, destination_id, scheduled_at, mode, flight, lead_name, adults, children, infants }, index) => ({
      id, origin_id, destination_id, scheduled_at, mode, flight, lead_name, adults, children, infants,
      rate: { choice: 'keep' },
      ...(index === 0 ? overrides.route : {}),
    })),
    ...overrides.header,
  });

  let reservation = (await resActor(resBase, 'POST', cmd(resPayload()))).data;
  let lateNightRes = (await resActor(resBase, 'POST', cmd(resPayload({
    header: { holder_name: 'Medianoche Prev' },
    route: { scheduled_at: '2033-01-15T03:59:59Z', flight: 'UA001' },
  })))).data;
  await resActor(resBase, 'POST', cmd(resPayload({
    header: { holder_name: 'Medianoche Sig' },
    route: { scheduled_at: '2033-01-15T04:00:00Z', flight: 'UA002' },
  })));
  const branchActor = actors['mfa-admin-branch'];
  const branchRes = (await branchActor(resBase, 'POST', cmd(resPayload({
    header: { holder_name: 'Sucursal A Ops' },
    route: { scheduled_at: '2033-01-15T16:00:00-04:00' },
  })))).data;

  // Permission denials: reservations, sales, finance, support-enrolled receive 403 across all operations endpoints.
  for (const role of ['reservations', 'sales', 'finance', 'support-enrolled']) {
    for (const path of [`${base}/services?date=2033-01-15`, `${base}/services/${missing}`, `${base}/services/${missing}/events`, `${base}/services/${missing}/costs`, `${base}/service-costs?from=2033-01-15&to=2033-01-15`, `${base}/suppliers`]) {
      assert.deepEqual(await actors[role](path, 'GET', undefined, 403), { error: { code: 'access_denied', message: 'Acceso no autorizado.' } });
    }
    await actors[role](`${base}/missions/${missing}/assignment`, 'POST', cmd({ assignment: null }, 1), 403);
    await actors[role](`${base}/services/${missing}/cost-options`, 'GET', undefined, 403);
    await actors[role](`${base}/services/${missing}/costs`, 'POST', cmd({ rate_id: missing }), 403);
    await actors[role](`${base}/missions/${missing}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, 1), 403);
    await actors[role](`${base}/missions/${missing}/route-review`, 'POST', cmd({}, 1), 403);
  }
  await ops(`${base}/services/${missing}`, 'GET', undefined, 404);
  await ops(`${base}/services/${missing}/events`, 'GET', undefined, 404);
  await ops(`${base}/services/${missing}/costs`, 'GET', undefined, 404);

  // Operations cannot read rates/transfers or reservations.
  await ops('/rates/transfers', 'GET', undefined, 403);
  await ops(resBase, 'GET', undefined, 403);

  // Validation 422 checks + disallowed DELETE on assignment (405).
  await ops(`${base}/services`, 'GET', undefined, 422);
  await ops(`${base}/services?date=2033-02-30`, 'GET', undefined, 422);
  await ops(`${base}/missions/${missing}/assignment`, 'DELETE', undefined, 405);

  // Suppliers list returns active transport suppliers only (id + name).
  const suppliers = (await ops(`${base}/suppliers`)).data;
  assert.ok(suppliers.every(row => Object.keys(row).sort().join(',') === 'id,name'));
  assert.ok(suppliers.some(row => row.id === transportSupplier.id && row.name === 'Transporte Ops Activo'));
  assert.ok(!suppliers.some(row => row.id === excursionSupplier.id || row.id === inactiveSupplier.id));

  // Midnight Santo Domingo split: 23:59-04:00 on 2033-01-14, 00:00-04:00 & 14:00-04:00 on 2033-01-15.
  const jan14 = (await ops(`${base}/services?date=2033-01-14`)).data;
  assert.equal(jan14.length, 1);
  assert.equal(jan14[0].holder_name, 'Medianoche Prev');
  assert.equal(jan14[0].scheduled_at, '2033-01-14T23:59:59-04:00');

  // Unassigned reservation edit increments mission revision keeping route_changed=false and changed_fields.
  lateNightRes = (await resActor(`${resBase}/${lateNightRes.id}`, 'PATCH', cmd(patchResPayload(lateNightRes, {
    route: { scheduled_at: '2033-01-14T22:30:00-04:00' },
  }), lateNightRes.revision))).data;
  assert.equal((await ops(`${base}/missions/${jan14[0].mission_id}/assignment`, 'POST', cmd({
    assignment: await registered(),
  }, 1), 409)).error.code, 'conflict');
  const jan14Updated = (await ops(`${base}/services/${jan14[0].id}`)).data;
  assert.equal(jan14Updated.revision, 2);
  assert.equal(lateNightRes.routes[0].id, jan14[0].route_id);
  assert.equal(jan14Updated.mission_id, jan14[0].mission_id);
  assert.equal(jan14Updated.route_changed, false);
  const jan14Assigned = (await ops(`${base}/missions/${jan14[0].mission_id}/assignment`, 'POST', cmd({
    assignment: await registered(),
  }, 2))).data;
  assert.equal(jan14Assigned.revision, 3);
  const jan14Events = (await ops(`${base}/services/${jan14[0].id}/events`)).data;
  assert.equal(jan14Events[1].event_type, 'route_changed');
  assert.deepEqual(jan14Events[1].changed_fields, ['scheduled_at']);
  assert.deepEqual(jan14Events[0].changed_fields, []);

  const jan15Page = await ops(`${base}/services?date=2033-01-15&planning_status=unassigned&execution_status=pending&mode=private`);
  assert.match(jan15Page.as_of, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-04:00$/);
  assert.equal(jan15Page.data.length, 3);
  assert.deepEqual(jan15Page.data.map(row => row.holder_name), ['Medianoche Sig', 'Elena Vargas', 'Sucursal A Ops']);

  const mainRow = jan15Page.data.find(row => row.reservation_id === reservation.id);
  const branchRow = jan15Page.data.find(row => row.reservation_id === branchRes.id);
  assert.ok(mainRow && branchRow);
  const missionId = mainRow.mission_id;

  // Exact key sets & complete exclusion of sentinel rate/price/commercial/email fields.
  const expectedRowKeys = [
    'adults', 'as_of', 'assignment', 'attention', 'branch_id', 'business_date', 'children', 'closed', 'closed_cause', 'code',
    'destination_name', 'execution_status', 'flight', 'holder_name', 'id', 'infants', 'internal_notes',
    'kind', 'language', 'lead_name', 'mission_id', 'mode', 'no_show', 'origin', 'origin_name', 'phone', 'planning_status', 'public_notes',
    'reservation_id', 'revision', 'route_changed', 'route_id', 'scheduled_at', 'stops', 'type', 'unplanned',
  ];
  assert.deepEqual(Object.keys(mainRow).sort(), expectedRowKeys);
  assert.equal(mainRow.type, 'transfer');
  assert.equal(mainRow.origin, 'reservation');
  assert.equal(mainRow.unplanned, null);
  assert.deepEqual(Object.keys(mainRow).sort(), expectedRowKeys);
  assert.deepEqual(mainRow.stops.map(s => Object.keys(s).sort()), [
    ['id', 'place_name', 'position', 'stop_type'],
    ['id', 'place_name', 'position', 'stop_type'],
  ]);
  const mainDetail = (await ops(`${base}/services/${mainRow.id}`)).data;
  assert.deepEqual(Object.keys(mainDetail).sort(), expectedRowKeys);
  const projectedText = JSON.stringify({ list: jan15Page, detail: mainDetail });
  assert.doesNotMatch(projectedText, /99\.99|holder-private@example\.invalid|AG-OPS-99|Agencia Ops Test|SUV Ops/);

  // Non-transport or inactive supplier rejected with 422 without leaking names.
  for (const badAssign of [
    { assignment: { kind: 'supplier', supplier_id: excursionSupplier.id } },
    { assignment: { kind: 'supplier', supplier_id: inactiveSupplier.id } },
    { assignment: { kind: 'own', driver_name: 'Ana Díaz', vehicle_label: 'Bus 1' } }, // Typed own assignments are no longer accepted.
  ]) {
    const err = await ops(`${base}/missions/${missionId}/assignment`, 'POST', cmd(badAssign, 1), 422);
    assert.doesNotMatch(JSON.stringify(err), /Excursion|Inactivo|Bus 1/);
  }

  // Cannot start unassigned mission; cannot review route when route_changed=false; cannot unassign unassigned.
  assert.equal((await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, 1), 409)).error.code, 'invalid_transition');
  assert.equal((await ops(`${base}/missions/${missionId}/route-review`, 'POST', cmd({}, 1), 409)).error.code, 'invalid_transition');
  assert.equal((await ops(`${base}/missions/${missionId}/assignment`, 'POST', cmd({ assignment: null }, 1), 409)).error.code, 'invalid_transition');

  // Assign own fleet, check idempotent replay, altered body 409 and stale revision 409.
  const ownAssignBody = cmd({ assignment: await registered('Carlos Méndez', 'Hyundai H1') }, 1);
  const assignedOwn = (await ops(`${base}/missions/${missionId}/assignment`, 'POST', ownAssignBody)).data;
  assert.equal(assignedOwn.revision, 2);
  assert.equal(assignedOwn.planning_status, 'assigned');
  assert.deepEqual(assignedOwn.assignment, { ...ownAssignBody.assignment, driver_name: 'Carlos Méndez', vehicle_label: 'Hyundai H1' });
  assert.equal((await ops(`${base}/missions/${missionId}/assignment`, 'POST', ownAssignBody)).data.revision, 2);
  await ops(`${base}/missions/${missionId}/assignment`, 'POST', { ...ownAssignBody, assignment: null }, 409);
  await ops(`${base}/missions/${missionId}/assignment`, 'POST', cmd({ assignment: null }, 1), 409);

  // Unassign while pending, then assign active transport supplier without driver/vehicle.
  const unassigned = (await ops(`${base}/missions/${missionId}/assignment`, 'POST', cmd({ assignment: null }, 2))).data;
  assert.equal(unassigned.planning_status, 'unassigned');
  assert.equal(unassigned.assignment, null);
  const assignedSup = (await ops(`${base}/missions/${missionId}/assignment`, 'POST', cmd({
    assignment: { kind: 'supplier', supplier_id: transportSupplier.id }, reason: 'Servicio urgente',
  }, 3))).data;
  assert.deepEqual(assignedSup.assignment, {
    kind: 'supplier', supplier_id: transportSupplier.id, supplier_name: 'Transporte Ops Activo',
    driver_name: null, vehicle_label: null,
  });

  // Reservation schedule edit marks route_changed preserving assignment; cannot transition until route-review.
  reservation = (await resActor(`${resBase}/${reservation.id}`, 'PATCH', cmd(patchResPayload(reservation, {
    route: { scheduled_at: '2033-01-15T15:00:00-04:00' },
  }), reservation.revision))).data;
  const dirtySvc = (await ops(`${base}/services/${mainRow.id}`)).data;
  assert.equal(dirtySvc.route_changed, true);
  assert.equal(dirtySvc.revision, 5);
  assert.equal(dirtySvc.assignment.supplier_id, transportSupplier.id);
  assert.equal((await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, 5), 409)).error.code, 'invalid_transition');

  const routeReviewBody = cmd({ reason: 'Confirmado cambio de vuelo' }, 5);
  const reviewed = (await ops(`${base}/missions/${missionId}/route-review`, 'POST', routeReviewBody)).data;
  assert.equal(reviewed.route_changed, false);
  assert.equal(reviewed.revision, 6);

  // Flight-only reservation edit marks assigned mission route_changed with changed_fields=['flight'] and requires route-review.
  reservation = (await resActor(`${resBase}/${reservation.id}`, 'PATCH', cmd(patchResPayload(reservation, {
    route: { flight: 'AA888' },
  }), reservation.revision))).data;
  const flightDirtySvc = (await ops(`${base}/services/${mainRow.id}`)).data;
  assert.equal(flightDirtySvc.flight, 'AA888');
  assert.equal(flightDirtySvc.route_changed, true);
  assert.equal(flightDirtySvc.revision, 7);
  assert.equal((await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, 7), 409)).error.code, 'invalid_transition');
  const reviewedFlight = (await ops(`${base}/missions/${missionId}/route-review`, 'POST', cmd({ reason: 'Vuelo confirmado' }, 7))).data;
  assert.equal(reviewedFlight.route_changed, false);
  assert.equal(reviewedFlight.revision, 8);

  // Transition pending -> in_progress.
  const inProgress = (await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, 8))).data;
  assert.equal(inProgress.execution_status, 'in_progress');
  assert.equal(inProgress.revision, 9);

  // While in_progress: schedule or flight-only change -> 409 service_in_progress, while notes edit -> 200!
  const blockedRes = await resActor(`${resBase}/${reservation.id}`, 'PATCH', cmd(patchResPayload(reservation, {
    route: { scheduled_at: '2033-01-15T17:00:00-04:00' },
  }), reservation.revision), 409);
  assert.equal(blockedRes.error.code, 'service_in_progress');
  const blockedFlightRes = await resActor(`${resBase}/${reservation.id}`, 'PATCH', cmd(patchResPayload(reservation, {
    route: { flight: 'AA999' },
  }), reservation.revision), 409);
  assert.equal(blockedFlightRes.error.code, 'service_in_progress');
  reservation = (await resActor(`${resBase}/${reservation.id}`, 'PATCH', cmd(patchResPayload(reservation, {
    header: { internal_notes: 'NOTA-MODIFICADA-EN-RUTA' },
  }), reservation.revision))).data;

  const pedro = await registered('Pedro Ruiz', 'Coaster 2');
  // Reassignment in_progress: missing reason -> 422; unassign -> 409 invalid_transition; with reason -> 200.
  await ops(`${base}/missions/${missionId}/assignment`, 'POST', cmd({
    assignment: pedro,
  }, 9), 422);
  assert.equal((await ops(`${base}/missions/${missionId}/assignment`, 'POST', cmd({ assignment: null, reason: 'No allowed' }, 9), 409)).error.code, 'invalid_transition');
  const reassigned = (await ops(`${base}/missions/${missionId}/assignment`, 'POST', cmd({
    assignment: pedro,
    reason: 'Cambio a unidad propia por avería',
  }, 9))).data;
  assert.equal(reassigned.revision, 10);

  // Corrections with and without reason, invalid skips, completion, and blocked assignment after completed.
  await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'pending' }, 10), 422);
  const rolledBack = (await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'pending', reason: 'Vuelo retrasado' }, 10))).data;
  assert.equal(rolledBack.execution_status, 'pending');
  assert.equal((await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'completed' }, 11), 409)).error.code, 'invalid_transition');
  await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, 11));
  const completed = (await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'completed' }, 12))).data;
  assert.equal(completed.execution_status, 'completed');
  assert.equal((await ops(`${base}/missions/${missionId}/assignment`, 'POST', cmd({
    assignment: await registered(), reason: 'Blocked',
  }, 13), 409)).error.code, 'invalid_transition');
  await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, 13), 422);
  await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'in_progress', reason: 'Reapertura controlada' }, 13));
  const finalCompleted = (await ops(`${base}/missions/${missionId}/transitions`, 'POST', cmd({ target_status: 'completed' }, 14))).data;
  assert.equal(finalCompleted.revision, 15);

  // Reusing an Operations operation_id on Reservations create or operational PATCH returns 409 conflict (never 500).
  const collideCreate = await resActor(resBase, 'POST', {
    ...resPayload({ header: { holder_name: 'Colision Nunca Guardada' } }),
    operation_id: routeReviewBody.operation_id, expected_revision: 0,
  }, 409);
  assert.equal(collideCreate.error.code, 'conflict');
  const collideEdit = await resActor(`${resBase}/${lateNightRes.id}`, 'PATCH', {
    ...patchResPayload(lateNightRes, { route: { flight: 'ZZ000' } }),
    operation_id: routeReviewBody.operation_id, expected_revision: lateNightRes.revision,
  }, 409);
  assert.equal(collideEdit.error.code, 'conflict');

  // Check service after completed STILL blocks schedule/passenger edit via Reservations -> 409 service_in_progress!
  const blockedCompleted = await resActor(`${resBase}/${reservation.id}`, 'PATCH', cmd(patchResPayload(reservation, {
    header: { adults: 4 },
    route: { rate: { choice: 'authorized', id: sentinelRate.id, revision: sentinelRate.revision } },
  }), reservation.revision), 409);
  assert.equal(blockedCompleted.error.code, 'service_in_progress');

  // Events audit endpoint: actor_name resolved, supplier_name resolved/null, no fingerprint/actor_membership_id/PII/prices, exact changed_fields.
  const eventsPage = await ops(`${base}/services/${mainRow.id}/events`);
  assert.equal(eventsPage.data.length, 15);
  assert.equal(eventsPage.data[0].actor_name, 'Synthetic session user');
  assert.ok(eventsPage.data.every(ev => !('fingerprint' in ev) && !('actor_membership_id' in ev)));
  const routeChangedFields = eventsPage.data.filter(ev => ev.event_type === 'route_changed').map(ev => ev.changed_fields);
  assert.deepEqual(routeChangedFields, [['flight'], ['scheduled_at']]);
  assert.ok(eventsPage.data.filter(ev => ev.event_type !== 'route_changed').every(ev => ev.changed_fields.length === 0));
  const supAssignEv = eventsPage.data.find(ev => ev.after.assignment?.kind === 'supplier');
  const ownAssignEv = eventsPage.data.find(ev => ev.after.assignment?.kind === 'own');
  assert.equal(supAssignEv.after.assignment.supplier_name, 'Transporte Ops Activo');
  assert.equal(ownAssignEv.after.assignment.supplier_name, null);
  assert.ok('supplier_name' in ownAssignEv.after.assignment);
  const eventsText = JSON.stringify(eventsPage.data);
  assert.doesNotMatch(eventsText, /99\.99|holder-private@example\.invalid|NOTA-MODIFICADA-EN-RUTA|809-555-0188/);

  // Branch scope enforcement: branch-a actor sees branchRow only, gets 404 on mainRow/missionId;
  // grant branch-b operations membership -> gets 404 on branchRow and its mission!
  const opsBranchB = (await admin('/identity/memberships', 'POST', {
    operation_id: randomUUID(), user_id: users.operations.id, profile: 'operations',
    package_version: 1, branch_id: 'branch-b', active: true,
    starts_at: '2026-01-01T00:00:00+00:00', expected_revision: 0, reason: 'Cross-branch operations test',
  })).data.id;
  const opsBranchClient = client();
  await opsBranchClient.login(users.operations);
  await opsBranchClient.request(`${base}/services/${branchRow.id}`, 'GET', undefined, 404, { 'X-Apollo-Membership': opsBranchB });
  await opsBranchClient.request(`${base}/services/${branchRow.id}/events`, 'GET', undefined, 404, { 'X-Apollo-Membership': opsBranchB });
  await opsBranchClient.request(`${base}/missions/${branchRow.mission_id}/assignment`, 'POST', cmd({ assignment: null }, 1), 404, { 'X-Apollo-Membership': opsBranchB });
  await opsBranchClient.request(`${base}/missions/${branchRow.mission_id}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, 1), 404, { 'X-Apollo-Membership': opsBranchB });
  await opsBranchClient.request(`${base}/missions/${branchRow.mission_id}/route-review`, 'POST', cmd({}, 1), 404, { 'X-Apollo-Membership': opsBranchB });
  assert.deepEqual((await opsBranchClient.request(`${base}/services?date=2033-01-15`, 'GET', undefined, 200, { 'X-Apollo-Membership': opsBranchB })).data, []);

  // branch-a actor (mfa-admin-branch) gets branchRow on GET list & GET service, 404 on mainRow.
  assert.deepEqual((await branchActor(`${base}/services?date=2033-01-15`)).data.map(r => r.id), [branchRow.id]);
  assert.equal((await branchActor(`${base}/services/${branchRow.id}`)).data.id, branchRow.id);
  await branchActor(`${base}/services/${mainRow.id}`, 'GET', undefined, 404);

  // Each route owns its service and mission. Removal retains the audit trail.
  const transferPort = (await admin('/catalog/places', 'POST', cmd({
    name: 'Puerto Operativo Sintético', type: 'seaport', active: true,
  }))).data.id;
  const firstRoute = resPayload({ route: {
    scheduled_at: '2033-01-25T08:00:00-04:00', lead_name: null, adults: null, children: null, infants: null,
  } }).routes[0];
  const secondRoute = {
    ...firstRoute, origin_id: airport, destination_id: transferPort, scheduled_at: '2033-01-25T10:00:00-04:00',
    lead_name: 'Encargado alterno', adults: 1, children: 0, infants: 0, rate: { choice: 'pending' },
  };
  const multiCreateCollision = await resActor(resBase, 'POST', {
    ...cmd({ ...resPayload(), routes: [firstRoute, secondRoute] }),
    operation_id: routeReviewBody.operation_id,
  }, 409);
  assert.equal(multiCreateCollision.error.code, 'conflict');
  const multi = (await resActor(resBase, 'POST', cmd({ ...resPayload(), routes: [firstRoute, secondRoute] }))).data;
  const daily = base + '/services?date=2033-01-25&execution_status=pending';
  const [firstService, secondService] = (await ops(daily)).data;
  assert.equal(firstService.route_id, multi.routes[0].id);
  assert.equal(secondService.route_id, multi.routes[1].id);
  assert.notEqual(firstService.mission_id, secondService.mission_id);
  assert.equal(secondService.kind, 'interport');
  assert.equal(secondService.lead_name, secondRoute.lead_name);
  assert.equal(secondService.adults, 1);

  const revisedRoute = { ...firstRoute, id: firstService.route_id, lead_name: 'Nuevo encargado', flight: 'AA728', rate: { choice: 'keep' } };
  const removePayload = { ...patchResPayload(multi), routes: [revisedRoute] };
  const removal = cmd(removePayload, multi.revision);
  const reduced = (await resActor(resBase + '/' + multi.id, 'PATCH', removal)).data;
  assert.deepEqual((await resActor(resBase + '/' + multi.id, 'PATCH', removal)).data, reduced);
  assert.deepEqual(reduced.routes.map(route => route.id), [firstService.route_id]);
  assert.deepEqual((await ops(daily)).data.map(service => service.id), [firstService.id]);
  const removed = (await ops(base + '/services/' + secondService.id)).data;
  assert.equal(removed.closed, true);
  const [closedEvent] = (await ops(base + '/services/' + secondService.id + '/events')).data;
  assert.equal(closedEvent.event_type, 'route_removed');
  assert.equal(closedEvent.before.closed, false);
  assert.equal(closedEvent.after.closed, true);
  assert.ok(closedEvent.actor_user_id);
  const [advanceEvent] = (await ops(base + '/services/' + firstService.id + '/events')).data;
  assert.deepEqual(advanceEvent.changed_fields, ['flight', 'lead_name']);
  assert.equal(advanceEvent.mission_id, firstService.mission_id);
  const assignment = await registered();
  await ops(base + '/missions/' + secondService.mission_id + '/assignment', 'POST', cmd({ assignment }, removed.revision), 409);

  const expanded = (await resActor(resBase + '/' + multi.id, 'PATCH', cmd({
    ...removePayload, routes: [revisedRoute, secondRoute],
  }, reduced.revision))).data;
  const fresh = (await ops(daily)).data.find(service => service.route_id === expanded.routes[1].id);
  const assignCommand = cmd({ assignment }, fresh.revision);
  const assigned = (await ops(base + '/missions/' + fresh.mission_id + '/assignment', 'POST', assignCommand)).data;
  const collision = await resActor(resBase + '/' + multi.id, 'PATCH', cmd({
    ...removePayload, operation_id: assignCommand.operation_id,
    routes: [{ ...revisedRoute, lead_name: 'Colisión sintética' }, { ...secondRoute, id: fresh.route_id }],
  }, expanded.revision), 409);
  assert.equal(collision.error.code, 'conflict');
  assert.deepEqual((await resActor(resBase + '/' + multi.id)).data, expanded);
  await ops(base + '/missions/' + fresh.mission_id + '/transitions', 'POST', cmd({ target_status: 'in_progress' }, assigned.revision));
  const flightRefused = await resActor(resBase + '/' + multi.id, 'PATCH', cmd({
    ...patchResPayload(expanded),
    routes: [revisedRoute, { ...secondRoute, id: fresh.route_id, flight: 'AA729', rate: { choice: 'keep' } }],
  }, expanded.revision), 409);
  assert.equal(flightRefused.error.code, 'service_in_progress');
  const refused = await resActor(resBase + '/' + multi.id, 'PATCH', cmd(removePayload, expanded.revision), 409);
  assert.equal(refused.error.code, 'service_in_progress');
  assert.deepEqual((await resActor(resBase + '/' + multi.id)).data, expanded);

  // Suspension, reactivation and cancellation as Operations sees them.
  const lifeRoutes = [firstRoute, { ...secondRoute, scheduled_at: '2033-01-25T12:00:00-04:00' }]
    .map(route => ({ ...route, scheduled_at: route.scheduled_at.replace('-25T', '-27T') }));
  const life = (await resActor(resBase, 'POST', cmd({ ...resPayload(), routes: lifeRoutes }))).data;
  const lifePath = resBase + '/' + life.id;
  const onDay = (day, extra = '') => ops(`${base}/services?date=2033-01-${day}${extra}`).then(body => body.data);
  const [lifeFirst, lifeSecond] = await onDay(27);
  await ops(`${base}/missions/${lifeFirst.mission_id}/assignment`, 'POST', cmd({ assignment }, 1));
  assert.equal((await resActor(`${lifePath}/suspend`, 'POST', cmd({ reason: 'MOTIVO-INTERNO' }, 1))).data.status, 'suspended');
  assert.deepEqual(await onDay(27), []);
  assert.deepEqual(await onDay(27, '&closed=false'), []);
  await ops(`${base}/services?date=2033-01-27&closed=1`, 'GET', undefined, 422);
  const withdrawn = await onDay(27, '&closed=true');
  assert.deepEqual(withdrawn.map(row => [row.id, row.closed, row.closed_cause, row.assignment]), [
    [lifeFirst.id, true, 'reservation_suspended', { ...assignment, driver_name: 'Comodín', vehicle_label: 'Comodín' }], [lifeSecond.id, true, 'reservation_suspended', null],
  ]);
  assert.doesNotMatch(JSON.stringify(withdrawn), /MOTIVO-INTERNO/);
  assert.deepEqual((await branchActor(`${base}/services?date=2033-01-27&closed=true`)).data, []);
  const moved = (route, day) => route.scheduled_at.replace('-27T', `-${day}T`);
  const reactivated = (await resActor(`${lifePath}/reactivate`, 'POST', cmd({
    ...patchResPayload(life), routes: [
      { ...lifeRoutes[0], id: lifeFirst.route_id, scheduled_at: moved(lifeRoutes[0], 28) },
      { ...lifeRoutes[1], scheduled_at: moved(lifeRoutes[1], 28) },
    ],
  }, 2))).data;
  assert.equal(reactivated.status, 'active');
  const returned = await onDay(28);
  assert.deepEqual(returned.map(row => [row.route_id, row.assignment, row.planning_status]),
    reactivated.routes.map(route => [route.id, null, 'unassigned']));
  assert.equal(returned[0].id, lifeFirst.id);
  assert.deepEqual((await onDay(27, '&closed=true')).map(row => [row.id, row.closed_cause]), [[lifeSecond.id, 'route_removed']]);
  assert.equal((await ops(`${base}/services/${lifeFirst.id}/events`)).data[0].event_type, 'reservation_reactivated');
  await ops(`${base}/missions/${returned[0].mission_id}/assignment`, 'POST', cmd({ assignment }, returned[0].revision));
  await ops(`${base}/missions/${returned[0].mission_id}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, returned[0].revision + 1));
  for (const [action, body] of [['suspend', {}], ['cancel', { reason: 'Solicitud' }]]) {
    assert.equal((await resActor(`${lifePath}/${action}`, 'POST', cmd(body, 3), 409)).error.code, 'service_in_progress');
  }
  assert.deepEqual((await resActor(lifePath)).data, reactivated);
  await ops(`${base}/missions/${returned[0].mission_id}/transitions`, 'POST', cmd({ target_status: 'pending', reason: 'Salida pospuesta' }, returned[0].revision + 2));
  assert.equal((await resActor(`${lifePath}/cancel`, 'POST', cmd({ reason: 'Solicitud' }, 3))).data.status, 'cancelled');
  assert.deepEqual(await onDay(28), []);
  assert.deepEqual((await onDay(28, '&closed=true')).map(row => row.closed_cause), ['reservation_cancelled', 'reservation_cancelled']);

  // Restoring an earlier reservation version keeps retained route missions and creates a new mission for any previously removed route.
  const restoreRoutes = [firstRoute, { ...secondRoute, scheduled_at: '2033-01-29T12:00:00-04:00' }]
    .map(route => ({ ...route, scheduled_at: route.scheduled_at.replace('-25T', '-29T') }));
  const restoreRes = (await resActor(resBase, 'POST', cmd({ ...resPayload(), routes: restoreRoutes }))).data;
  const restorePath = resBase + '/' + restoreRes.id;
  const [restoreFirstSvc, restoreSecondSvc] = await onDay(29);
  const removedRev = (await resActor(restorePath, 'PATCH', cmd({
    ...patchResPayload(restoreRes),
    routes: [{ ...restoreRoutes[0], id: restoreFirstSvc.route_id, lead_name: 'Editado sin ruta 2', rate: { choice: 'keep' } }],
  }, 1))).data;
  assert.equal((await ops(`${base}/services/${restoreSecondSvc.id}`)).data.closed_cause, 'route_removed');
  const updatedFirstSvc = (await ops(`${base}/services/${restoreFirstSvc.id}`)).data;
  const assignedKeep = (await ops(`${base}/missions/${restoreFirstSvc.mission_id}/assignment`, 'POST', cmd({ assignment }, updatedFirstSvc.revision))).data;
  await ops(`${base}/missions/${restoreFirstSvc.mission_id}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, assignedKeep.revision));
  assert.equal((await resActor(`${restorePath}/restore`, 'POST', cmd({ source_revision: 1 }, removedRev.revision), 409)).error.code, 'service_in_progress');
  await ops(`${base}/missions/${restoreFirstSvc.mission_id}/transitions`, 'POST', cmd({ target_status: 'pending', reason: 'Reapertura operativa' }, assignedKeep.revision + 1));
  const restoredOpsRes = (await resActor(`${restorePath}/restore`, 'POST', cmd({ source_revision: 1, reason: 'Restaurar segunda ruta' }, removedRev.revision))).data;
  assert.equal(restoredOpsRes.routes[0].id, restoreFirstSvc.route_id);
  assert.notEqual(restoredOpsRes.routes[1].id, restoreSecondSvc.route_id);
  assert.equal((await ops(`${base}/services/${restoreSecondSvc.id}`)).data.closed_cause, 'route_removed');
  const activeDay29 = await onDay(29);
  assert.deepEqual(activeDay29.map(row => row.route_id), restoredOpsRes.routes.map(route => route.id));
  assert.notEqual(activeDay29[1].mission_id, restoreSecondSvc.mission_id);
  assert.equal(activeDay29[0].route_changed, true);

  fixture('clear-limits');

  // Excursion services, supplier rules, permissions, calendar projection, lifecycle and branch scope.
  for (const role of ['reservations', 'sales', 'finance', 'support-enrolled']) {
    for (const path of [`${base}/services?date=2033-02-02&type=excursion`, `${base}/suppliers?service=excursion`]) {
      assert.deepEqual(await actors[role](path, 'GET', undefined, 403), { error: { code: 'access_denied', message: 'Acceso no autorizado.' } });
    }
  }
  await actors.sales('/parties/suppliers', 'GET', undefined, 403);
  await actors.reservations('/parties/suppliers', 'POST', cmd({ active: true, services: ['excursion'], partner: { name: 'Alta Denegada Reserva' } }), 403);

  const otherExcursionSupplier = (await ops('/parties/suppliers', 'POST', cmd({
    active: true, services: ['excursion'], partner: { name: 'Excursion Ops B' },
  }))).data;
  const dualSupplier = (await ops('/parties/suppliers', 'POST', cmd({
    active: true, services: ['transport', 'excursion'], partner: { name: 'Excursion Dual Activo' },
  }))).data;
  const secondExcursionSupplier = (await ops('/parties/suppliers', 'POST', cmd({
    active: true, services: ['excursion'], partner: { name: 'Excursion Ops Product Two' },
  }))).data;
  const tempSupplier = (await ops('/parties/suppliers', 'POST', cmd({
    active: true, services: ['excursion'], partner: { name: 'Excursion Temp Desactivable' },
  }))).data;
  await resActor(`/parties/suppliers/${tempSupplier.id}`, 'PATCH', cmd({ active: false, services: ['excursion'] }, 1), 403);
  const deactivatedTemp = (await ops(`/parties/suppliers/${tempSupplier.id}`, 'PATCH', cmd({ active: false, services: ['excursion'] }, 1))).data;
  assert.equal(deactivatedTemp.active, false);

  const excSetup = (name, supplierIds) => ({
    name, active: true, description: null, duration_minutes: 180,
    transport_included: true, children_allowed: true, infants_allowed: false,
    min_passengers: 1, max_passengers: 8, weekdays: [1, 2, 3, 4, 5, 6, 7], seasons: [], closed_dates: [],
    shifts: [{ name: 'Manana', departure_time: '08:00', active: true }, { name: 'Tarde', departure_time: '13:30', active: true }],
    supplier_ids: supplierIds,
  });
  const excOne = (await admin('/excursions', 'POST', cmd(excSetup('Buggy Ops Uno', [
    excursionSupplier.id, otherExcursionSupplier.id, dualSupplier.id,
  ])))).data;
  await ops('/rates/supplier-excursions', 'POST', cmd(agreedExcursion(excursionSupplier.id, excOne.id, '2033-01-01')));
  const excTwo = (await admin('/excursions', 'POST', cmd(excSetup('Catamaran Ops Dos', [secondExcursionSupplier.id])))).data;
  await admin(`/excursions/${excOne.id}/pickups`, 'POST', cmd({
    place_id: lodging, location: 'Lobby Excursion Uno', pickup_time: '07:20', active: true,
    instructions: 'Esperar 10 minutos antes',
  }));
  const salesExcDetail = (await actors.sales(`/excursions/${excOne.id}`)).data;
  assert.equal(salesExcDetail.id, excOne.id);
  assert.ok(!('supplier_ids' in salesExcDetail) && !('suppliers' in salesExcDetail));
  const salesExcList = (await actors.sales('/excursions')).data;
  assert.ok(salesExcList.every(item => !('supplier_ids' in item) && !('suppliers' in item)));

  const opsExcSuppliersOne = (await ops(`${base}/suppliers?service=excursion&excursion_id=${excOne.id}`)).data.map(row => row.id);
  assert.ok(opsExcSuppliersOne.includes(excursionSupplier.id));
  assert.ok(opsExcSuppliersOne.includes(otherExcursionSupplier.id));
  assert.ok(opsExcSuppliersOne.includes(dualSupplier.id));
  assert.ok(!opsExcSuppliersOne.includes(transportSupplier.id));
  assert.ok(!opsExcSuppliersOne.includes(secondExcursionSupplier.id));
  assert.ok(!opsExcSuppliersOne.includes(tempSupplier.id));
  await ops(`${base}/suppliers?service=invalid`, 'GET', undefined, 422);
  await ops(`${base}/suppliers?service=excursion&excursion_id=${missing}`, 'GET', undefined, 404);
  await ops(`${base}/services?date=2033-02-02&type=invalid`, 'GET', undefined, 422);

  const excResPayload = (overrides = {}) => ({
    type: 'excursion',
    holder_name: 'Sofia Mendoza', email: 'excursion-private@example.invalid', phone: '809-555-0244',
    adults: 2, children: 1, infants: 0, members: ['Sofia Mendoza'], language: 'en',
    public_notes: 'Llevar toalla', internal_notes: 'NOTA-INTERNA-EXC-SENTINEL',
    source: 'office',
    excursion: {
      excursion_id: excOne.id, service_date: '2033-02-02', shift_id: excOne.shifts[0].id,
      lodging_id: lodging, supplier_id: excursionSupplier.id,
      pickup: { time: null, location: null },
      details: 'Grupo privado familia Mendoza',
      rate: { choice: 'pending' },
      ...(overrides.excursion?.supplier_id === null ? {} : { supplier_reason: 'Excursión urgente' }),
      ...(overrides.excursion ?? {}),
    },
    ...overrides.header,
  });

  // Coexist transfer + assigned excursion + unassigned excursion on 2033-02-02.
  const mixedTransfer = (await resActor(resBase, 'POST', cmd(resPayload({
    route: { scheduled_at: '2033-02-02T10:00:00-04:00', mode: 'private', rate: { choice: 'pending' } },
  })))).data;
  let excAssignedRes = (await resActor(resBase, 'POST', cmd(excResPayload()))).data;
  let excUnassignedRes = (await resActor(resBase, 'POST', cmd(excResPayload({
    header: { holder_name: 'Carlos Navarro' },
    excursion: {
      supplier_id: null, lodging_id: null,
      pickup: { time: '07:45', location: 'Muelle Central' },
      details: null,
    },
  })))).data;

  const dayFeb02All = (await ops(`${base}/services?date=2033-02-02`)).data;
  assert.deepEqual(dayFeb02All.map(row => row.type).sort(), ['excursion', 'excursion', 'transfer']);
  const dayFeb02Transfers = (await ops(`${base}/services?date=2033-02-02&type=transfer`)).data;
  assert.deepEqual(dayFeb02Transfers.map(row => row.reservation_id), [mixedTransfer.id]);
  const dayFeb02Private = (await ops(`${base}/services?date=2033-02-02&mode=private`)).data;
  assert.deepEqual(dayFeb02Private.map(row => row.type), ['transfer']);
  const dayFeb02Excursions = (await ops(`${base}/services?date=2033-02-02&type=excursion`)).data;
  assert.equal(dayFeb02Excursions.length, 2);

  const excAssignedRow = dayFeb02Excursions.find(row => row.reservation_id === excAssignedRes.id);
  const excUnassignedRow = dayFeb02Excursions.find(row => row.reservation_id === excUnassignedRes.id);
  assert.ok(excAssignedRow && excUnassignedRow);
  const expectedExcursionKeys = [
    'adults', 'as_of', 'assignment', 'attention', 'branch_id', 'business_date', 'children', 'closed', 'closed_cause', 'code',
    'details', 'excursion_id', 'excursion_name', 'execution_status', 'holder_name', 'id', 'infants', 'internal_notes',
    'language', 'mission_id', 'no_show', 'origin', 'phone', 'pickup', 'planning_status', 'public_notes', 'reservation_id', 'revision',
    'route_changed', 'scheduled_at', 'shift_id', 'shift_name', 'shift_time', 'type',
  ];
  assert.deepEqual(Object.keys(excAssignedRow).sort(), expectedExcursionKeys);
  assert.equal(excAssignedRow.type, 'excursion');
  assert.equal(excAssignedRow.excursion_name, 'Buggy Ops Uno');
  assert.equal(excAssignedRow.shift_name, 'Manana');
  assert.equal(excAssignedRow.shift_time, '08:00');
  assert.deepEqual(excAssignedRow.pickup, {
    lodging_id: lodging, lodging_name: 'Hotel Ops Sol', time: '07:20',
    location: 'Lobby Excursion Uno', instructions: 'Esperar 10 minutos antes', pending: false,
  });
  assert.equal(excAssignedRow.details, 'Grupo privado familia Mendoza');
  assert.equal(excAssignedRow.planning_status, 'assigned');
  assert.deepEqual(excAssignedRow.assignment, {
    kind: 'supplier', supplier_id: excursionSupplier.id, supplier_name: 'Excursion Ops Solo',
    driver_name: null, vehicle_label: null,
  });
  assert.equal(excUnassignedRow.planning_status, 'unassigned');
  assert.equal(excUnassignedRow.assignment, null);
  assert.equal((await ops(`${base}/services/${excAssignedRow.id}`)).data.id, excAssignedRow.id);

  // Calendar projects operational status for excursions without leaking supplier or internal notes.
  const calEntries = (await resActor(`${resBase}/calendar/2033-02-02`)).data;
  const calExcAssigned = calEntries.find(item => item.reservation_id === excAssignedRes.id);
  const calExcUnassigned = calEntries.find(item => item.reservation_id === excUnassignedRes.id);
  assert.deepEqual(calExcAssigned.operational, { mission: 'open', planning_status: 'assigned', execution_status: 'pending' });
  assert.deepEqual(calExcUnassigned.operational, { mission: 'open', planning_status: 'unassigned', execution_status: 'pending' });
  assert.doesNotMatch(JSON.stringify(calEntries), /supplier|NOTA-INTERNA-EXC-SENTINEL|Excursion Ops Solo/);

  // Unassigned excursion silently adopts newly proposed supplier from Reservations.
  excUnassignedRes = (await resActor(`${resBase}/${excUnassignedRes.id}`, 'PATCH', cmd(excResPayload({
    header: { holder_name: 'Carlos Navarro' },
    excursion: {
      supplier_id: excursionSupplier.id, lodging_id: null,
      pickup: { time: '07:45', location: 'Muelle Central' },
      details: null,
    },
  }), excUnassignedRes.revision))).data;
  const adoptedExc = (await ops(`${base}/services/${excUnassignedRow.id}`)).data;
  assert.equal(adoptedExc.planning_status, 'assigned');
  assert.equal(adoptedExc.route_changed, false);
  assert.equal(adoptedExc.assignment.supplier_id, excursionSupplier.id);

  // The cost of the agreed rate is read apart, by whoever manages costs, and never by the rest of the profiles.
  const costPath = `${base}/services/${excAssignedRow.id}/costs`;
  const [committed] = (await ops(costPath)).data;
  const travelers = excAssignedRes.adults + excAssignedRes.children + excAssignedRes.infants;
  assert.deepEqual([committed.status, committed.currency, committed.amount, committed.rate_revision, committed.supplier_name, committed.service_date],
    ['agreed', 'USD', (Number(SUPPLIER_COST) * travelers).toFixed(2), 1, 'Excursion Ops Solo', '2033-02-02']);
  assert.deepEqual((await admin(costPath)).data, [committed]);
  const costList = query => `${base}/service-costs?from=2033-02-02&to=2033-02-02${query}`;
  const listed = await ops(costList(`&supplier_id=${excursionSupplier.id}&status=agreed`));
  assert.deepEqual(listed.data.map(row => row.service_id).sort(), [excAssignedRow.id, excUnassignedRow.id].sort());
  assert.deepEqual(Object.keys(listed.data[0]).sort(), ['branch_id', 'code', 'cost', 'destination_name', 'excursion_name', 'execution_status', 'origin_name', 'reservation_id',
    'route_id', 'service_date', 'service_id', 'shift_name', 'supplier_id', 'supplier_name', 'type', 'withdrawn']);
  const labels = ({ code, origin_name = null, destination_name = null, excursion_name = null, shift_name = null }) => ({ code, origin_name, destination_name, excursion_name, shift_name });
  for (const row of listed.data) assert.deepEqual(labels(row), labels((await ops(`${base}/services/${row.service_id}`)).data), 'Costs name a service as its detail does');
  assert.ok(!JSON.stringify(listed).includes(excAssignedRow.holder_name));
  for (const status of ['none', 'unresolved']) assert.deepEqual((await ops(costList('&status=' + status))).data, []);
  for (const role of ['reservations', 'sales', 'finance', 'support-enrolled']) {
    for (const path of [costPath, costList('')]) assert.equal((await actors[role](path, 'GET', undefined, 403)).error.code, 'access_denied');
  }
  await branchActor(costPath, 'GET', undefined, 404);
  assert.deepEqual((await branchActor(costList(''))).data, []);
  for (const invalid of ['?from=2033-02-02', '?from=2033-02-02&to=2033-02-01', '?from=2033-01-01&to=2033-12-31', '?from=2033-02-02&to=2033-02-02&status=released',
    '?from=2033-02-02&to=2033-02-02&page=0', '?from=2033-02-02&to=2033-02-02&other=1']) await ops(base + '/service-costs' + invalid, 'GET', undefined, 422);
  await ops(costPath + '?page=0', 'GET', undefined, 422);

  // Choosing the rate by hand: one that fits, with a reason to replace an amount, exactly once.
  const { data: choices } = await ops(`${base}/services/${excAssignedRow.id}/cost-options`);
  assert.deepEqual([choices.revision, choices.rates.map(rate => rate.rate_id)], [1, [committed.rate_id]]);
  const choose = (fields, status = 200) => ops(costPath, 'POST', fields, status);
  const choice = cmd({ rate_id: committed.rate_id, reason: 'Confirmado con el proveedor' }, 1);
  await choose(cmd({ rate_id: committed.rate_id }, 1), 422);
  await choose(cmd({ rate_id: missing, reason: 'Otra' }, 1), 422);
  await choose({ ...choice, amount: '1.00' }, 422);
  await choose(cmd({ rate_id: committed.rate_id, reason: 'Tarde' }, 0), 409);
  const { data: fixed } = await choose(choice);
  assert.deepEqual([fixed.revision, fixed.chosen, fixed.reason, fixed.amount], [2, true, 'Confirmado con el proveedor', committed.amount]);
  assert.deepEqual((await choose(choice)).data, fixed);
  const repeated = cmd({ rate_id: committed.rate_id, reason: 'Misma tarifa' }, fixed.revision);
  assert.deepEqual((await choose(repeated)).data, fixed);
  assert.deepEqual((await choose(repeated)).data, fixed);
  assert.deepEqual((await ops(costPath)).data.map(cost => cost.revision), [2, 1]);
  await choose({ ...repeated, reason: 'Otro motivo' }, 409);
  await choose({ ...choice, reason: 'Distinto' }, 409);
  await branchActor(costPath, 'POST', cmd({ rate_id: committed.rate_id }), 404);
  await branchActor(`${base}/services/${excAssignedRow.id}/cost-options`, 'GET', undefined, 404);
  assert.equal((await ops(`${base}/services/${excAssignedRow.id}`)).data.revision, excAssignedRow.revision);

  // Excursion missions forbid own-fleet assignment, transport-only, inactive, or unauthorized suppliers.
  await ops(`${base}/missions/${excAssignedRow.mission_id}/assignment`, 'POST', cmd({
    assignment: await registered(),
  }, excAssignedRow.revision), 422);
  for (const invalidSupId of [transportSupplier.id, secondExcursionSupplier.id, tempSupplier.id]) {
    await ops(`${base}/missions/${excAssignedRow.mission_id}/assignment`, 'POST', cmd({
      assignment: { kind: 'supplier', supplier_id: invalidSupId },
    }, excAssignedRow.revision), 422);
  }
  assert.equal((await ops(`${base}/missions/${excAssignedRow.mission_id}/assignment`, 'POST', cmd({
    assignment: { kind: 'supplier', supplier_id: otherExcursionSupplier.id },
  }, excAssignedRow.revision), 409)).error.code, 'supplier_rate_reason_required');
  const preview = `${base}/suppliers?service=excursion&excursion_id=${excOne.id}&mission_id=${excAssignedRow.mission_id}&supplier_id=${otherExcursionSupplier.id}`;
  const [unrated] = (await ops(preview)).data;
  assert.deepEqual(Object.keys(unrated).sort(), ['id', 'name', 'unrated']);
  assert.equal(unrated.unrated, true);
  await branchActor(preview, 'GET', undefined, 404);
  const excReassigned = (await ops(`${base}/missions/${excAssignedRow.mission_id}/assignment`, 'POST', cmd({
    assignment: { kind: 'supplier', supplier_id: otherExcursionSupplier.id }, reason: 'Servicio urgente',
  }, excAssignedRow.revision))).data;
  assert.equal(excReassigned.assignment.supplier_id, otherExcursionSupplier.id);
  assert.equal((await ops(costList('&status=unresolved'))).data[0].cost.unrated_reason, 'Servicio urgente');
  assert.deepEqual((await ops(costPath)).data.map(entry => [entry.status, entry.amount]), [['none', null], ['agreed', committed.amount], ['agreed', committed.amount]]);
  assert.deepEqual((await ops(costList('&status=unresolved'))).data.map(row => [row.service_id, row.cost.status]), [[excAssignedRow.id, 'none']]);

  // Changing supplier/excursion on Reservations preserves Operations assignment & flags route_changed with supplier/excursion/shift fields.
  excAssignedRes = (await resActor(`${resBase}/${excAssignedRes.id}`, 'PATCH', cmd(excResPayload({
    excursion: {
      excursion_id: excTwo.id, shift_id: excTwo.shifts[1].id, lodging_id: null,
      supplier_id: secondExcursionSupplier.id, pickup: { time: '12:45', location: 'Marina Punta Cana' },
    },
  }), excAssignedRes.revision))).data;
  const afterProductChange = (await ops(`${base}/services/${excAssignedRow.id}`)).data;
  assert.equal(afterProductChange.excursion_id, excTwo.id);
  assert.equal(afterProductChange.excursion_name, 'Catamaran Ops Dos');
  assert.equal(afterProductChange.shift_name, 'Tarde');
  assert.equal(afterProductChange.shift_time, '13:30');
  assert.equal(afterProductChange.route_changed, true);
  assert.equal(afterProductChange.assignment.supplier_id, otherExcursionSupplier.id);
  const excEvents = (await ops(`${base}/services/${excAssignedRow.id}/events`)).data;
  assert.ok(excEvents.some(ev => ev.event_type === 'route_changed'
    && ev.changed_fields.includes('excursion')
    && ev.changed_fields.includes('shift')
    && ev.changed_fields.includes('supplier')));
  const reviewedExc = (await ops(`${base}/missions/${excAssignedRow.mission_id}/route-review`, 'POST', cmd({
    reason: 'Revisado cambio de excursion',
  }, afterProductChange.revision))).data;
  assert.equal(reviewedExc.route_changed, false);

  // Editing only excursion details marks route_changed with changed_fields=['details'] without leaking content in mission events.
  excAssignedRes = (await resActor(`${resBase}/${excAssignedRes.id}`, 'PATCH', cmd(excResPayload({
    excursion: {
      excursion_id: excTwo.id, shift_id: excTwo.shifts[1].id, lodging_id: null,
      supplier_id: secondExcursionSupplier.id, pickup: { time: '12:45', location: 'Marina Punta Cana' },
      details: 'SENTINEL-DETALLE-PII-EXCURSION',
    },
  }), excAssignedRes.revision))).data;
  const afterDetailsChange = (await ops(`${base}/services/${excAssignedRow.id}`)).data;
  assert.equal(afterDetailsChange.route_changed, true);
  assert.equal(afterDetailsChange.details, 'SENTINEL-DETALLE-PII-EXCURSION');
  const detailsEvents = (await ops(`${base}/services/${excAssignedRow.id}/events`)).data;
  assert.equal(detailsEvents[0].event_type, 'route_changed');
  assert.deepEqual(detailsEvents[0].changed_fields, ['details']);
  assert.doesNotMatch(JSON.stringify(detailsEvents), /SENTINEL-DETALLE-PII-EXCURSION/);

  // Re-submitting identical details creates no extra route_changed event.
  excAssignedRes = (await resActor(`${resBase}/${excAssignedRes.id}`, 'PATCH', cmd(excResPayload({
    excursion: {
      excursion_id: excTwo.id, shift_id: excTwo.shifts[1].id, lodging_id: null,
      supplier_id: secondExcursionSupplier.id, pickup: { time: '12:45', location: 'Marina Punta Cana' },
      details: 'SENTINEL-DETALLE-PII-EXCURSION',
    },
  }), excAssignedRes.revision))).data;
  assert.equal((await ops(`${base}/services/${excAssignedRow.id}/events`)).data.length, detailsEvents.length);

  const reviewedDetailsExc = (await ops(`${base}/missions/${excAssignedRow.mission_id}/route-review`, 'POST', cmd({
    reason: 'Revisado cambio de detalles',
  }, (await ops(`${base}/services/${excAssignedRow.id}`)).data.revision))).data;
  assert.equal(reviewedDetailsExc.route_changed, false);

  // Transition to in_progress blocks operational edits from Reservations (409 service_in_progress), allows notes & Ops reassignment.
  const excInProgress = (await ops(`${base}/missions/${excAssignedRow.mission_id}/transitions`, 'POST', cmd({
    target_status: 'in_progress',
  }, reviewedDetailsExc.revision))).data;
  assert.equal((await resActor(`${resBase}/${excAssignedRes.id}`, 'PATCH', cmd(excResPayload({
    excursion: {
      excursion_id: excTwo.id, shift_id: excTwo.shifts[0].id, lodging_id: null,
      supplier_id: secondExcursionSupplier.id, pickup: { time: '12:45', location: 'Marina Punta Cana' },
      details: 'SENTINEL-DETALLE-PII-EXCURSION',
    },
  }), excAssignedRes.revision), 409)).error.code, 'service_in_progress');
  excAssignedRes = (await resActor(`${resBase}/${excAssignedRes.id}`, 'PATCH', cmd(excResPayload({
    header: { internal_notes: 'NOTA-EXC-EN-CURSO' },
    excursion: {
      excursion_id: excTwo.id, shift_id: excTwo.shifts[1].id, lodging_id: null,
      supplier_id: secondExcursionSupplier.id, pickup: { time: '12:45', location: 'Marina Punta Cana' },
      details: 'SENTINEL-DETALLE-PII-EXCURSION',
    },
  }), excAssignedRes.revision))).data;
  assert.equal((await ops(`${base}/missions/${excAssignedRow.mission_id}/assignment`, 'POST', cmd({
    assignment: { kind: 'supplier', supplier_id: secondExcursionSupplier.id },
  }, excInProgress.revision), 409)).error.code, 'supplier_rate_reason_required');
  const excReassignedLive = (await ops(`${base}/missions/${excAssignedRow.mission_id}/assignment`, 'POST', cmd({
    assignment: { kind: 'supplier', supplier_id: secondExcursionSupplier.id }, reason: 'Ajuste de proveedor autorizado',
  }, excInProgress.revision))).data;
  assert.equal(excReassignedLive.assignment.supplier_id, secondExcursionSupplier.id);
  await ops(`${base}/missions/${excAssignedRow.mission_id}/transitions`, 'POST', cmd({
    target_status: 'completed',
  }, excReassignedLive.revision));
  assert.equal((await ops(`${base}/missions/${excAssignedRow.mission_id}/assignment`, 'POST', cmd({
    assignment: null, reason: 'Tarde',
  }, excReassignedLive.revision + 1), 409)).error.code, 'invalid_transition');
  assert.equal((await resActor(`${resBase}/${excAssignedRes.id}`, 'PATCH', cmd(excResPayload({
    excursion: {
      excursion_id: excTwo.id, shift_id: excTwo.shifts[0].id, lodging_id: null,
      supplier_id: secondExcursionSupplier.id, pickup: { time: '12:45', location: 'Marina Punta Cana' },
    },
  }), excAssignedRes.revision), 409)).error.code, 'service_in_progress');

  // Voucher never exposes supplier_id or internal notes.
  const excVoucher = (await resActor(`${resBase}/${excAssignedRes.id}/voucher`)).data;
  assert.doesNotMatch(JSON.stringify(excVoucher), /supplier_id|NOTA-EXC-EN-CURSO|Excursion Ops/);

  // Excursion suspend -> reactivate takes revalidated reservation supplier -> cancel.
  let excLife = (await resActor(resBase, 'POST', cmd(excResPayload({
    header: { holder_name: 'Lucia Ciclo' },
    excursion: { service_date: '2033-02-09', supplier_id: excursionSupplier.id },
  })))).data;
  const [excLifeSvc] = (await ops(`${base}/services?date=2033-02-09&type=excursion`)).data;
  await ops(`${base}/missions/${excLifeSvc.mission_id}/assignment`, 'POST', cmd({
    assignment: { kind: 'supplier', supplier_id: otherExcursionSupplier.id }, reason: 'Servicio urgente',
  }, excLifeSvc.revision));
  excLife = (await resActor(`${resBase}/${excLife.id}/suspend`, 'POST', cmd({ reason: 'Suspension clima' }, excLife.revision))).data;
  assert.deepEqual((await ops(`${base}/services?date=2033-02-09&type=excursion`)).data, []);
  const closedExcLife = (await ops(`${base}/services?date=2033-02-09&type=excursion&closed=true`)).data[0];
  assert.equal(closedExcLife.closed, true);
  assert.equal(closedExcLife.closed_cause, 'reservation_suspended');

  excLife = (await resActor(`${resBase}/${excLife.id}/reactivate`, 'POST', cmd(excResPayload({
    header: { holder_name: 'Lucia Ciclo' },
    excursion: { service_date: '2033-02-10', supplier_id: dualSupplier.id },
  }), excLife.revision))).data;
  const [reopenedExcSvc] = (await ops(`${base}/services?date=2033-02-10&type=excursion`)).data;
  assert.equal(reopenedExcSvc.id, excLifeSvc.id);
  assert.equal(reopenedExcSvc.planning_status, 'assigned');
  assert.equal(reopenedExcSvc.assignment.supplier_id, dualSupplier.id);
  const reactivateEv = (await ops(`${base}/services/${reopenedExcSvc.id}/events`)).data[0];
  assert.equal(reactivateEv.event_type, 'reservation_reactivated');
  assert.equal(reactivateEv.after.assignment.supplier_id, dualSupplier.id);

  await resActor(`${resBase}/${excLife.id}/cancel`, 'POST', cmd({ reason: 'Cancelacion final' }, excLife.revision));
  assert.deepEqual((await ops(`${base}/services?date=2033-02-10&type=excursion`)).data, []);
  assert.equal((await ops(`${base}/services?date=2033-02-10&type=excursion&closed=true`)).data[0].closed_cause, 'reservation_cancelled');

  // Branch scope for excursion operational service.
  const branchExcRes = (await branchActor(resBase, 'POST', cmd(excResPayload({
    header: { holder_name: 'Sucursal A Excursion' },
    excursion: { service_date: '2033-02-11', supplier_id: null },
  })))).data;
  const [branchExcSvc] = (await branchActor(`${base}/services?date=2033-02-11&type=excursion`)).data;
  assert.equal(branchExcSvc.reservation_id, branchExcRes.id);
  await opsBranchClient.request(`${base}/services/${branchExcSvc.id}`, 'GET', undefined, 404, { 'X-Apollo-Membership': opsBranchB });
  assert.deepEqual((await opsBranchClient.request(`${base}/services?date=2033-02-11&type=excursion`, 'GET', undefined, 200, {
    'X-Apollo-Membership': opsBranchB,
  })).data, []);

  fixture('clear-limits');

  // No-show over HTTP: transfer & excursion, dispatch-only permissions, validation 422, idempotency, branch scope, Reservations 409 lock & privacy, and corrections.
  const santoDomingoDate = offsetMs => new Date(Date.now() + offsetMs).toLocaleDateString('en-CA', { timeZone: 'America/Santo_Domingo' });
  const nsDate = santoDomingoDate(-86_400_000);
  const nsOlderDate = santoDomingoDate(-2 * 86_400_000);
  const futureDate = santoDomingoDate(86_400_000);
  const nsBody = (overrides = {}) => ({
    arrived_at: `${nsDate}T10:00:00-04:00`,
    wait_ended_at: `${nsDate}T10:18:00-04:00`,
    contact_attempts: [
      { channel: 'phone', attempted_at: `${nsDate}T09:30:00-04:00`, result: 'no_answer' },
      { channel: 'agency', attempted_at: `${nsDate}T10:25:00-04:00`, result: 'left_message' },
    ],
    reason: 'SENTINEL-NO-SHOW-HTTP-MOTIVO',
    ...overrides,
  });

  // Permissions: non-operations profiles receive 403 on no-show endpoint.
  for (const role of ['reservations', 'sales', 'finance', 'support-enrolled']) {
    assert.deepEqual(await actors[role](`${base}/missions/${missing}/no-show`, 'POST', cmd(nsBody(), 1), 403),
      { error: { code: 'access_denied', message: 'Acceso no autorizado.' } });
  }
  await ops(`${base}/missions/${missing}/no-show`, 'POST', cmd(nsBody(), 1), 404);

  // Create past transfer & excursion services on nsDate so timestamps are non-future relative to SystemOperationClock.
  let nsTransferRes = (await resActor(resBase, 'POST', cmd(resPayload({
    header: { holder_name: 'Carlos NoShow Transfer' },
    route: { scheduled_at: `${nsDate}T10:00:00-04:00`, rate: { choice: 'pending' } },
  })))).data;
  const nsTransferSvc = (await ops(`${base}/services?date=${nsDate}&type=transfer`)).data.find(row => row.reservation_id === nsTransferRes.id);
  assert.ok(nsTransferSvc);

  let nsExcRes = (await resActor(resBase, 'POST', cmd(excResPayload({
    header: { holder_name: 'Ana NoShow Excursion' },
    excursion: { service_date: nsDate, supplier_id: excursionSupplier.id, pickup: { time: '10:00', location: 'Lobby NS' } },
  })))).data;
  const nsExcSvc = (await ops(`${base}/services?date=${nsDate}&type=excursion`)).data.find(row => row.reservation_id === nsExcRes.id);
  assert.ok(nsExcSvc);

  // Unassigned transfer rejects no-show (409 invalid_transition).
  assert.equal((await ops(`${base}/missions/${nsTransferSvc.mission_id}/no-show`, 'POST', cmd(nsBody(), 1), 409)).error.code, 'invalid_transition');

  // Assign transfer, then check 422 validation cases without leaking input values.
  const nsAssigned = (await ops(`${base}/missions/${nsTransferSvc.mission_id}/assignment`, 'POST', cmd({
    assignment: await registered('Chofer NS', 'Van NS'),
  }, 1))).data;
  for (const badBody of [
    nsBody({ contact_attempts: [] }),
    nsBody({ arrived_at: `${nsDate}T10:20:00-04:00`, wait_ended_at: `${nsDate}T10:10:00-04:00` }),
    nsBody({ contact_attempts: [{ channel: 'sms', attempted_at: `${nsDate}T10:05:00-04:00`, result: 'no_answer' }] }),
    nsBody({ contact_attempts: [{ channel: 'phone', attempted_at: `${nsDate}T10:05:00-04:00`, result: 'passenger_cancelled' }] }),
    nsBody({ contact_attempts: [{ channel: 'phone', attempted_at: `${nsDate}T03:59:59-04:00`, result: 'no_answer' }] }),
    nsBody({ contact_attempts: [{ channel: 'phone', attempted_at: `${futureDate}T10:05:00-04:00`, result: 'no_answer' }] }),
    nsBody({ arrived_at: `${futureDate}T10:00:00-04:00`, wait_ended_at: `${futureDate}T10:15:00-04:00`, contact_attempts: [{ channel: 'phone', attempted_at: `${futureDate}T10:05:00-04:00`, result: 'no_answer' }] }),
    nsBody({ reason: '   ' }),
    nsBody({ reason: 'SENTINEL-SECRETO-422', attachment: 'forbidden' }),
  ]) {
    const err = await ops(`${base}/missions/${nsTransferSvc.mission_id}/no-show`, 'POST', cmd(badBody, nsAssigned.revision), 422);
    assert.doesNotMatch(JSON.stringify(err), /SENTINEL-SECRETO-422|SENTINEL-NO-SHOW-HTTP-MOTIVO/);
  }

  // Contact attempt past +24h after scheduled_at (while still non-future) returns 422.
  const nsOlderRes = (await resActor(resBase, 'POST', cmd(resPayload({
    header: { holder_name: 'Older NoShow Transfer' },
    route: { scheduled_at: `${nsOlderDate}T10:00:00-04:00`, rate: { choice: 'pending' } },
  })))).data;
  const nsOlderSvc = (await ops(`${base}/services?date=${nsOlderDate}&type=transfer`)).data.find(row => row.reservation_id === nsOlderRes.id);
  const nsOlderAssigned = (await ops(`${base}/missions/${nsOlderSvc.mission_id}/assignment`, 'POST', cmd({
    assignment: await registered(),
  }, 1))).data;
  await ops(`${base}/missions/${nsOlderSvc.mission_id}/no-show`, 'POST', cmd({
    arrived_at: `${nsOlderDate}T10:00:00-04:00`,
    wait_ended_at: `${nsOlderDate}T10:15:00-04:00`,
    contact_attempts: [{ channel: 'agency', attempted_at: `${nsDate}T10:00:01-04:00`, result: 'contacted' }],
    reason: 'Contacto excede +24h de ventana',
  }, nsOlderAssigned.revision), 422);

  // Submitting target_status: 'no_show' through /transitions is rejected with 422.
  await ops(`${base}/missions/${nsTransferSvc.mission_id}/transitions`, 'POST', cmd({ target_status: 'no_show', reason: 'Directo' }, nsAssigned.revision), 422);

  // Valid no-show on transfer (idempotent replay, altered payload 409, stale revision 409).
  const nsCmd = cmd(nsBody(), nsAssigned.revision);
  const markedTransferNs = (await ops(`${base}/missions/${nsTransferSvc.mission_id}/no-show`, 'POST', nsCmd)).data;
  assert.equal(markedTransferNs.execution_status, 'no_show');
  assert.deepEqual(markedTransferNs.attention, []);
  assert.equal(markedTransferNs.no_show.wait_minutes, 18);
  assert.equal(markedTransferNs.no_show.reason, 'SENTINEL-NO-SHOW-HTTP-MOTIVO');
  assert.equal(markedTransferNs.no_show.contact_attempts.length, 2);
  const replayedTransferNs = (await ops(`${base}/missions/${nsTransferSvc.mission_id}/no-show`, 'POST', nsCmd)).data;
  assert.deepEqual({ ...replayedTransferNs, as_of: markedTransferNs.as_of }, markedTransferNs);
  await ops(`${base}/missions/${nsTransferSvc.mission_id}/no-show`, 'POST', { ...nsCmd, reason: 'Otro motivo' }, 409);
  await ops(`${base}/missions/${nsTransferSvc.mission_id}/no-show`, 'POST', cmd(nsBody(), nsAssigned.revision), 409);

  // Filter list by execution_status=no_show.
  const nsFiltered = (await ops(`${base}/services?date=${nsDate}&execution_status=no_show`)).data;
  assert.deepEqual(nsFiltered.map(row => row.id), [nsTransferSvc.id]);

  // Reservations calendar sees only execution_status='no_show' without evidence, reason or contacts; voucher omits it; lifecycle/edits return 409 service_in_progress.
  const nsCalEntries = (await resActor(`${resBase}/calendar/${nsDate}`)).data;
  const nsCalTransfer = nsCalEntries.find(item => item.reservation_id === nsTransferRes.id);
  assert.deepEqual(nsCalTransfer.operational, { mission: 'open', planning_status: 'assigned', execution_status: 'no_show' });
  assert.doesNotMatch(JSON.stringify(nsCalEntries), /SENTINEL-NO-SHOW-HTTP-MOTIVO|wait_ended_at|contact_attempts|arrived_at/);
  const nsResVoucher = (await resActor(`${resBase}/${nsTransferRes.id}/voucher`)).data;
  assert.doesNotMatch(JSON.stringify(nsResVoucher), /SENTINEL-NO-SHOW-HTTP-MOTIVO|no_show/);

  assert.equal((await resActor(`${resBase}/${nsTransferRes.id}/suspend`, 'POST', cmd({}, nsTransferRes.revision), 409)).error.code, 'service_in_progress');
  assert.equal((await resActor(`${resBase}/${nsTransferRes.id}/cancel`, 'POST', cmd({ reason: 'Intento' }, nsTransferRes.revision), 409)).error.code, 'service_in_progress');
  assert.equal((await resActor(`${resBase}/${nsTransferRes.id}`, 'PATCH', cmd(patchResPayload(nsTransferRes, {
    route: { scheduled_at: `${nsDate}T11:00:00-04:00` },
  }), nsTransferRes.revision), 409)).error.code, 'service_in_progress');

  // Excursion no-show from in_progress + calendar visibility + correction back to in_progress keeping immutable history.
  const nsExcLive = (await ops(`${base}/missions/${nsExcSvc.mission_id}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, nsExcSvc.revision))).data;
  const markedExcNs = (await ops(`${base}/missions/${nsExcSvc.mission_id}/no-show`, 'POST', cmd(nsBody({
    reason: 'SENTINEL-EXC-NO-SHOW',
  }), nsExcLive.revision))).data;
  assert.equal(markedExcNs.execution_status, 'no_show');
  assert.equal(markedExcNs.no_show.wait_minutes, 18);
  const nsCalExc = (await resActor(`${resBase}/calendar/${nsDate}`)).data.find(item => item.reservation_id === nsExcRes.id);
  assert.deepEqual(nsCalExc.operational, { mission: 'open', planning_status: 'assigned', execution_status: 'no_show' });
  assert.doesNotMatch(JSON.stringify(nsCalExc), /SENTINEL-EXC-NO-SHOW|contact_attempts/);

  // Correction from no_show requires reason (422 if missing), cannot go directly to completed (409), and retains history when corrected to pending/in_progress.
  await ops(`${base}/missions/${nsTransferSvc.mission_id}/transitions`, 'POST', cmd({ target_status: 'pending' }, markedTransferNs.revision), 422);
  await ops(`${base}/missions/${nsTransferSvc.mission_id}/transitions`, 'POST', cmd({ target_status: 'completed', reason: 'Invalido' }, markedTransferNs.revision), 409);
  const correctedNs = (await ops(`${base}/missions/${nsTransferSvc.mission_id}/transitions`, 'POST', cmd({
    target_status: 'pending', reason: 'Despacho reabre servicio',
  }, markedTransferNs.revision))).data;
  assert.equal(correctedNs.execution_status, 'pending');
  assert.equal(correctedNs.no_show, null);
  const nsHistory = (await ops(`${base}/services/${nsTransferSvc.id}/events`)).data;
  assert.equal(nsHistory[0].event_type, 'execution_transition');
  assert.equal(nsHistory[1].event_type, 'no_show_recorded');
  assert.equal(nsHistory[1].reason, 'SENTINEL-NO-SHOW-HTTP-MOTIVO');
  assert.equal(nsHistory[1].evidence.wait_minutes, 18);
  assert.equal(nsHistory[1].evidence.contact_attempts.length, 2);

  // Branch scope on no-show endpoint (branch-b gets 404 on branch-a mission).
  const branchNsRes = (await branchActor(resBase, 'POST', cmd(resPayload({
    header: { holder_name: 'Sucursal A NoShow' },
    route: { scheduled_at: `${nsDate}T10:00:00-04:00`, rate: { choice: 'pending' } },
  })))).data;
  const branchNsSvc = (await branchActor(`${base}/services?date=${nsDate}&type=transfer`)).data.find(row => row.reservation_id === branchNsRes.id);
  await opsBranchClient.request(`${base}/missions/${branchNsSvc.mission_id}/no-show`, 'POST', cmd(nsBody(), branchNsSvc.revision), 404, {
    'X-Apollo-Membership': opsBranchB,
  });

  fixture('clear-limits');

  // Own fleet: drivers and vehicles, history, mission options and validated assignment by id.
  const driverBody = (overrides = {}, revision = 0) => cmd({
    name: 'Rosa Chofer', phone: '809-555-0177', languages: ['es'], license_expires_on: '2033-12-31',
    active: true, unavailability: [], ...overrides,
  }, revision);
  const vehicleBody = (overrides = {}, revision = 0) => cmd({
    name: 'Ficha 21', plate: 'I-778899', vehicle_type: 'Van', passenger_capacity: 6, luggage_capacity: null,
    active: true, unavailability: [], ...overrides,
  }, revision);
  for (const role of ['reservations', 'sales', 'finance', 'support-enrolled']) {
    for (const [kind, body] of [['drivers', driverBody], ['vehicles', vehicleBody]]) {
      await actors[role](`${base}/${kind}`, 'GET', undefined, 403);
      await actors[role](`${base}/${kind}/${missing}`, 'GET', undefined, 403);
      await actors[role](`${base}/${kind}/${missing}/history`, 'GET', undefined, 403);
      await actors[role](`${base}/${kind}`, 'POST', body(), 403);
      await actors[role](`${base}/${kind}/${missing}`, 'PATCH', body({}, 1), 403);
    }
    await actors[role](`${base}/missions/${missing}/resources`, 'GET', undefined, 403);
  }
  fixture('clear-limits');

  const period = { starts_at: '2033-03-05T12:00:00Z', ends_at: '2033-03-05T20:00:00Z', reason: 'Descanso' };
  for (const bad of [
    driverBody({ license_number: 'SENTINEL-DOC-422' }), driverBody({ unavailability: [{ ...period, note: 'SENTINEL-DOC-422' }] }),
    driverBody({ unavailability: [{ ...period, ends_at: period.starts_at }] }), driverBody({ license_expires_on: '2033-02-30' }),
    driverBody({ active: 'true' }), driverBody({ languages: ['es', 'es'] }), driverBody({ phone: 'sin numero' }),
    driverBody({ name: ' ' }), driverBody({}, 1), (({ phone, ...rest }) => rest)(driverBody()),
  ]) {
    assert.doesNotMatch(JSON.stringify(await ops(`${base}/drivers`, 'POST', bad, 422)), /SENTINEL/);
  }
  for (const bad of [{ passenger_capacity: 0 }, { passenger_capacity: '6' }, { luggage_capacity: -1 }, { vehicle_type: '' }, { plate: '' }]) {
    await ops(`${base}/vehicles`, 'POST', vehicleBody(bad), 422);
  }

  const createDriver = driverBody();
  const driver = (await ops(`${base}/drivers`, 'POST', createDriver)).data;
  assert.equal(driver.id, createDriver.operation_id);
  assert.deepEqual((await ops(`${base}/drivers`, 'POST', createDriver)).data, driver);
  await ops(`${base}/drivers`, 'POST', { ...createDriver, name: 'Otra persona' }, 409);
  const vehicle = (await ops(`${base}/vehicles`, 'POST', vehicleBody())).data;
  const resting = (await ops(`${base}/drivers`, 'POST', driverBody({ name: 'Raúl Descanso', unavailability: [period] }))).data;
  assert.deepEqual(resting.unavailability, [{ starts_at: '2033-03-05T08:00:00-04:00', ends_at: '2033-03-05T16:00:00-04:00', reason: 'Descanso' }]);
  const small = (await ops(`${base}/vehicles`, 'POST', vehicleBody({ name: 'Sedán 3', plate: null, passenger_capacity: 2 }))).data;
  const edited = (await ops(`${base}/drivers/${driver.id}`, 'PATCH', driverBody({ languages: ['en', 'es'] }, 1))).data;
  assert.equal(edited.revision, 2);
  await ops(`${base}/drivers/${driver.id}`, 'PATCH', driverBody({}, 1), 409);
  await ops(`${base}/drivers/${missing}`, 'PATCH', driverBody({}, 1), 404);
  await ops(`${base}/vehicles/${driver.id}`, 'GET', undefined, 404);
  await ops(`${base}/drivers/${missing}/history`, 'GET', undefined, 404);
  assert.equal((await ops(`${base}/vehicles/${vehicle.id}`, 'PATCH', vehicleBody({ luggage_capacity: 8 }, 1))).data.luggage_capacity, 8);
  assert.deepEqual((await ops(`${base}/drivers/${driver.id}`)).data, edited);
  assert.equal((await ops(`${base}/vehicles/${vehicle.id}`)).data.plate, 'I-778899');
  const driverHistory = (await ops(`${base}/drivers/${driver.id}/history`)).data;
  assert.deepEqual(driverHistory.map(change => change.after.revision), [2, 1]);
  assert.ok(driverHistory.every(change => change.actor_name && !('fingerprint' in change) && !('actor_membership_id' in change)));
  assert.equal((await ops(`${base}/vehicles/${vehicle.id}/history`)).data.length, 2);
  assert.deepEqual((await ops(`${base}/drivers?q=raul&active=true`)).data.map(row => row.id), [resting.id]);
  assert.deepEqual((await ops(`${base}/vehicles?q=7788&page=1`)).data.map(row => row.id), [vehicle.id]);
  await ops(`${base}/drivers?active=1`, 'GET', undefined, 422);
  await ops(`${base}/vehicles?type=Van`, 'GET', undefined, 422);
  await ops(`${base}/drivers/${driver.id}`, 'DELETE', undefined, 405);

  const fleetMission = async time => {
    const booked = (await resActor(resBase, 'POST', cmd(resPayload({
      header: { holder_name: `Flota ${time}` }, route: { scheduled_at: `2033-03-05T${time}:00-04:00`, rate: { choice: 'pending' } },
    })))).data;
    const service = (await ops(`${base}/services?date=2033-03-05`)).data.find(row => row.reservation_id === booked.id);
    return { booked, service, path: `${base}/missions/${service.mission_id}` };
  };
  const byId = (driverId, vehicleId, revision = 1, reason) => cmd({
    assignment: { kind: 'own', driver_id: driverId, vehicle_id: vehicleId }, ...(reason ? { reason } : {}),
  }, revision);
  const morning = await fleetMission('10:00');
  const options = (await ops(`${morning.path}/resources`)).data;
  assert.equal(options.passengers, 3);
  assert.equal(options.overlap_minutes, 60);
  assert.equal(options.scheduled_at, '2033-03-05T10:00:00-04:00');
  assert.deepEqual(options.drivers.find(row => row.id === driver.id), {
    id: driver.id, name: 'Rosa Chofer', languages: ['en', 'es'], eligibility: 'eligible', reasons: [], warnings: [],
  });
  assert.deepEqual(options.drivers.find(row => row.id === resting.id).reasons, ['resource_unavailable']);
  assert.deepEqual(options.vehicles.find(row => row.id === small.id).reasons, ['capacity_exceeded']);
  assert.doesNotMatch(JSON.stringify(options), /809-555-0177|"(?:phone|unavailability|license_expires_on)"/);
  await ops(`${base}/missions/${missing}/resources`, 'GET', undefined, 404);
  await ops(`${morning.path}/resources?date=2033-03-05`, 'GET', undefined, 422);
  await opsBranchClient.request(`${base}/missions/${branchNsSvc.mission_id}/resources`, 'GET', undefined, 404, { 'X-Apollo-Membership': opsBranchB });

  assert.equal((await ops(`${morning.path}/assignment`, 'POST', byId(resting.id, vehicle.id), 409)).error.code, 'resource_unavailable');
  assert.equal((await ops(`${morning.path}/assignment`, 'POST', byId(driver.id, small.id, 1, 'Insisto'), 409)).error.code, 'capacity_exceeded');
  await ops(`${morning.path}/assignment`, 'POST', byId(missing, vehicle.id), 422);
  for (const mixed of [
    { kind: 'own', driver_id: driver.id }, { kind: 'own', driver_id: driver.id, vehicle_id: vehicle.id, driver_name: 'Mezcla' },
    { kind: 'supplier', supplier_id: transportSupplier.id, driver_id: driver.id },
  ]) {
    await ops(`${morning.path}/assignment`, 'POST', cmd({ assignment: mixed }, 1), 422);
  }
  const assignById = byId(driver.id, vehicle.id);
  const fleetAssigned = (await ops(`${morning.path}/assignment`, 'POST', assignById)).data;
  const frozen = { kind: 'own', driver_id: driver.id, vehicle_id: vehicle.id, driver_name: 'Rosa Chofer', vehicle_label: 'Ficha 21' };
  assert.deepEqual(fleetAssigned.assignment, frozen);
  assert.equal((await ops(`${morning.path}/assignment`, 'POST', assignById)).data.revision, 2);
  await ops(`${morning.path}/assignment`, 'POST', byId(driver.id, vehicle.id), 409);

  const nearby = await fleetMission('10:45');
  const overlap = await ops(`${nearby.path}/assignment`, 'POST', byId(driver.id, vehicle.id), 409);
  assert.deepEqual(overlap, { error: { code: 'resource_overlap', message: 'El chofer o el vehículo tiene otro servicio cercano. Para continuar, acepta el solape e indica un motivo.' } });
  assert.equal((await ops(`${nearby.path}/resources`)).data.drivers.find(row => row.id === driver.id).eligibility, 'reason_required');
  const accepting = (value, body) => ({ ...body, accept_overlap: value });
  assert.equal((await ops(`${nearby.path}/assignment`, 'POST', byId(driver.id, vehicle.id, 1, 'Cambio de chofer'), 409)).error.code, 'resource_overlap');
  assert.equal((await ops(`${nearby.path}/assignment`, 'POST', accepting(true, byId(driver.id, vehicle.id)), 409)).error.code, 'resource_overlap');
  assert.equal((await ops(`${nearby.path}/assignment`, 'POST', accepting(true, byId(driver.id, small.id, 1, 'Insisto')), 409)).error.code, 'capacity_exceeded');
  for (const value of ['true', 1, null]) await ops(`${nearby.path}/assignment`, 'POST', accepting(value, byId(driver.id, vehicle.id, 1, 'Mismo vuelo')), 422);
  for (const [value, assignment] of [
    [true, { kind: 'own', driver_name: 'Libre', vehicle_label: 'Van' }], [false, { kind: 'supplier', supplier_id: transportSupplier.id }], [true, null],
  ]) await ops(`${nearby.path}/assignment`, 'POST', accepting(value, cmd({ assignment, reason: 'Motivo' }, 1)), 422);
  const acceptOverlap = accepting(true, byId(driver.id, vehicle.id, 1, 'Mismo vuelo'));
  await ops(`${nearby.path}/assignment`, 'POST', acceptOverlap);
  assert.equal((await ops(`${nearby.path}/assignment`, 'POST', acceptOverlap)).data.revision, 2);
  await ops(`${nearby.path}/assignment`, 'POST', accepting(false, acceptOverlap), 409);
  const [nearbyEvent] = (await ops(`${base}/services/${nearby.service.id}/events`)).data;
  assert.equal(nearbyEvent.reason, 'Mismo vuelo');
  assert.deepEqual(nearbyEvent.after.assignment, { ...frozen, supplier_name: null });
  assert.equal(nearbyEvent.after.overlap_accepted, true);
  assert.doesNotMatch(JSON.stringify(nearbyEvent), new RegExp(`${morning.service.mission_id}|${morning.service.id}`));

  // Confirming a schedule change that still overlaps needs the same explicit acceptance.
  await resActor(`${resBase}/${nearby.booked.id}`, 'PATCH', cmd(patchResPayload(nearby.booked, {
    route: { scheduled_at: '2033-03-05T10:40:00-04:00' },
  }), nearby.booked.revision));
  const review = (body, status) => ops(`${nearby.path}/route-review`, 'POST', cmd(body, 3), status);
  assert.equal((await review({ reason: 'Hora confirmada' }, 409)).error.code, 'resource_overlap');
  assert.equal((await review({ accept_overlap: true }, 409)).error.code, 'resource_overlap');
  await review({ accept_overlap: 'true', reason: 'Hora confirmada' }, 422);
  assert.equal((await review({ accept_overlap: true, reason: 'Hora confirmada' })).data.revision, 4);
  assert.equal((await ops(`${base}/services/${nearby.service.id}/events`)).data[0].after.overlap_accepted, true);

  // Deactivating keeps the assignment; the pending mission is flagged until somebody reviews it.
  await ops(`${base}/drivers/${driver.id}`, 'PATCH', driverBody({ active: false }, 2));
  const flagged = (await ops(`${base}/services/${morning.service.id}`)).data;
  assert.deepEqual(flagged.assignment, frozen);
  assert.ok(flagged.attention.includes('resource_conflict'));
  const third = await fleetMission('15:00');
  assert.equal((await ops(`${third.path}/assignment`, 'POST', byId(driver.id, vehicle.id), 409)).error.code, 'resource_inactive');
  await ops(`${base}/drivers/${driver.id}`, 'PATCH', driverBody({ license_expires_on: '2033-03-04' }, 3));
  assert.equal((await ops(`${third.path}/assignment`, 'POST', byId(driver.id, vehicle.id), 409)).error.code, 'license_expired');
  await ops(`${base}/missions/${excAssignedRow.mission_id}/resources`, 'GET', undefined, 422);

  // Reservations never sees drivers, vehicles or their data.
  const reservationText = JSON.stringify([
    await resActor(`${resBase}/${morning.booked.id}`), await resActor(`${resBase}/${morning.booked.id}/voucher`), await resActor(`${resBase}/calendar/2033-03-05`),
  ]);
  assert.doesNotMatch(reservationText, /Rosa Chofer|Ficha 21|I-778899|driver_id|vehicle_id|resource_conflict/);

  fixture('clear-limits');

  // Go-show and urgent services: recorded and performed without a reservation, regularized by linking a route.
  const unplanned = `${base}/unplanned-services`;
  const declared = (overrides = {}) => cmd({
    origin: 'go_show', lead_name: 'SENTINEL-PASAJERA', adults: 2, children: 0, infants: 0, origin_id: airport, destination_id: lodging,
    scheduled_at: `${nsDate}T17:00:00-04:00`, mode: 'private', flight: 'DL101', phone: '809-555-0166', language: 'en',
    claimed_agency_name: 'SENTINEL-AGENCIA', internal_note: 'SENTINEL-NOTA', authorized_by: 'SENTINEL-AUTORIZA', authorization_reason: 'Vuelo en tierra',
    evidence: { available: false, kinds: [], note: null }, ...overrides,
  });
  const follow = (target, revision, extra = {}) => cmd({ target_status: target, reason: 'Seguimiento', ...extra }, revision);
  for (const role of ['reservations', 'sales', 'finance', 'support-enrolled']) {
    await actors[role](unplanned, 'GET', undefined, 403);
    await actors[role](unplanned, 'POST', declared(), 403);
    await actors[role](`${unplanned}/${missing}/regularization`, 'POST', follow('investigating', 1), 403);
    await actors[role](`${unplanned}/${missing}/regularization-events`, 'GET', undefined, 403);
  }
  for (const bad of [
    declared({ price: 'SENTINEL-PRECIO' }), declared({ origin: 'reservation' }), declared({ lead_name: ' ' }), declared({ adults: 0 }), declared({ adults: '2' }),
    declared({ destination_id: airport }), declared({ origin_id: missing }), declared({ scheduled_at: `${nsDate}T17:00:00` }), declared({ phone: 'sin numero' }),
    declared({ authorized_by: '' }), declared({ authorization_reason: null }), declared({ evidence: { available: true, kinds: [], note: null } }),
    declared({ evidence: { available: false, kinds: ['voucher'], note: null } }), declared({ evidence: { available: true, kinds: ['rumor'], note: null } }),
    declared({ scheduled_at: `${santoDomingoDate(3 * 86_400_000)}T10:00:00-04:00` }), (({ claimed_agency_name, ...rest }) => rest)(declared()), { ...declared(), expected_revision: 1 },
  ]) {
    assert.doesNotMatch(JSON.stringify(await ops(unplanned, 'POST', bad, 422)), /SENTINEL/);
  }
  fixture('clear-limits');
  const registerBody = declared();
  const goShow = (await ops(unplanned, 'POST', registerBody)).data;
  assert.equal(goShow.id, registerBody.operation_id);
  assert.deepEqual([goShow.origin, goShow.reservation_id, goShow.route_id, goShow.code, goShow.holder_name], ['go_show', null, null, null, null]);
  assert.deepEqual(goShow.attention, ['unassigned', 'unregularized', 'overdue']);
  assert.deepEqual(goShow.unplanned.claimed_agency, { name: 'SENTINEL-AGENCIA', verified: false });
  assert.deepEqual(goShow.unplanned.evidence, { available: false, kinds: [], note: null });
  assert.deepEqual({ ...(await ops(unplanned, 'POST', registerBody)).data, as_of: goShow.as_of }, goShow);
  await ops(unplanned, 'POST', { ...registerBody, adults: 3 }, 409);
  const urgent = (await ops(unplanned, 'POST', declared({
    origin: 'agency_urgent', scheduled_at: `${futureDate}T09:00:00-04:00`, evidence: { available: true, kinds: ['voucher', 'message'], note: 'Foto del voucher' },
  }))).data;
  assert.deepEqual(urgent.unplanned.evidence, { available: true, kinds: ['message', 'voucher'], note: 'Foto del voucher' });
  assert.deepEqual((await ops(`${unplanned}?regularization_status=pending&page=1`)).data.map(row => row.id), [goShow.id, urgent.id]);
  assert.deepEqual((await ops(`${unplanned}?regularization_status=rejected`)).data, []);
  await ops(`${unplanned}?regularization_status=other`, 'GET', undefined, 422);
  await ops(`${unplanned}?q=SENTINEL`, 'GET', undefined, 422);
  assert.ok((await ops(`${base}/services?date=${nsDate}`)).data.some(row => row.id === goShow.id));

  // Performed with the usual mission operations.
  const goShowMission = `${base}/missions/${goShow.mission_id}`;
  await ops(`${goShowMission}/resources`);
  await ops(`${goShowMission}/assignment`, 'POST', cmd({ assignment: await registered('SENTINEL-CHOFER', 'SENTINEL-VAN') }, 1));
  await ops(`${goShowMission}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, 2));
  assert.deepEqual((await ops(`${goShowMission}/transitions`, 'POST', cmd({ target_status: 'completed' }, 3))).data.attention, ['unregularized']);

  // Regularization: errors with their own code, link, reservation side, blocked changes and undo.
  const follows = `${unplanned}/${goShow.id}/regularization`;
  const bookedFor = async (actor, date, time = '16:30') => (await actor(resBase, 'POST', cmd(resPayload({
    header: { holder_name: 'Regulariza' }, route: { scheduled_at: `${date}T${time}:00-04:00`, rate: { choice: 'pending' } },
  })))).data;
  const late = await bookedFor(resActor, nsDate);
  const lateRoute = late.routes[0].id;
  for (const bad of [
    follow('regularized', 1), follow('rejected', 1), follow('investigating', 1, { resolution: 'No aplica' }), follow('investigating', 1, { route_id: lateRoute }),
    follow('regularized', 1, { route_id: missing }), follow('pending', 1), { ...follow('investigating', 1), reason: ' ' }, follow('investigating', 0),
  ]) await ops(follows, 'POST', bad, 422);
  await ops(`${unplanned}/${missing}/regularization`, 'POST', follow('investigating', 1), 404);
  await ops(`${unplanned}/${missing}/regularization-events`, 'GET', undefined, 404);
  await ops(`${unplanned}/${nsTransferSvc.id}/regularization`, 'POST', follow('investigating', 1), 404);
  const investigating = follow('investigating', 1);
  assert.equal((await ops(follows, 'POST', investigating)).data.unplanned.regularization.revision, 2);
  assert.equal((await ops(follows, 'POST', investigating)).data.unplanned.regularization.revision, 2);
  await ops(follows, 'POST', follow('rejected', 1, { resolution: 'Tarde' }), 409);
  const otherDay = await bookedFor(resActor, nsOlderDate);
  assert.equal((await ops(follows, 'POST', follow('regularized', 2, { route_id: otherDay.routes[0].id }), 409)).error.code, 'route_date_mismatch');
  assert.equal((await ops(follows, 'POST', follow('regularized', 2, { route_id: nsTransferRes.routes[0].id }), 409)).error.code, 'route_not_linkable');
  const linkBody = follow('regularized', 2, { route_id: lateRoute });
  const linkedService = (await ops(follows, 'POST', linkBody)).data;
  assert.equal(linkedService.code, late.code);
  assert.deepEqual(linkedService.unplanned.differences, ['scheduled_at', 'passengers']);
  assert.equal(linkedService.unplanned.declared_applies, true);
  assert.equal((await ops(follows, 'POST', linkBody)).data.unplanned.regularization.revision, 3);
  assert.deepEqual((await ops(`${base}/services?date=${nsDate}&closed=true`)).data.filter(row => row.closed_cause === 'unplanned_linked').map(row => row.route_id), [lateRoute]);
  const calendarEntry = (await resActor(`${resBase}/calendar/${nsDate}`)).data.find(row => row.reservation_id === late.id);
  assert.deepEqual(calendarEntry.operational, { mission: 'open', planning_status: 'assigned', execution_status: 'completed' });
  assert.deepEqual((await resActor(`${resBase}/${late.id}`)).data, late);
  assert.doesNotMatch(JSON.stringify([calendarEntry, await resActor(`${resBase}/${late.id}/history`), await resActor(`${resBase}/${late.id}/voucher`)]), /SENTINEL|go_show|unplanned/);
  assert.equal((await resActor(`${resBase}/${late.id}/cancel`, 'POST', cmd({ reason: 'Intento' }, late.revision), 409)).error.code, 'service_in_progress');
  assert.equal((await ops(follows, 'POST', follow('investigating', 3))).data.reservation_id, null);
  await ops(follows, 'POST', follow('regularized', 4, { route_id: lateRoute }));
  const followed = (await ops(`${unplanned}/${goShow.id}/regularization-events`)).data;
  assert.deepEqual(followed.map(event => event.after.status), ['regularized', 'investigating', 'regularized', 'investigating', 'pending']);
  assert.ok(followed.every(event => event.actor_name && !('fingerprint' in event) && !('actor_membership_id' in event)));
  assert.ok((await ops(`${base}/services/${goShow.id}/events`)).data.length >= 4);
  const urgentRejected = (await ops(`${unplanned}/${urgent.id}/regularization`, 'POST', follow('rejected', 1, { resolution: 'La agencia no lo reconoce' }))).data;
  assert.deepEqual([urgentRejected.closed_cause, urgentRejected.unplanned.regularization.resolution], ['unplanned_rejected', 'La agencia no lo reconoce']);
  assert.deepEqual((await ops(`${base}/services?date=${futureDate}&closed=true`)).data.map(row => row.id), [urgent.id]);
  assert.equal((await ops(`${unplanned}/${urgent.id}/regularization`, 'POST', follow('investigating', 2))).data.planning_status, 'unassigned');

  // Branch scope: another branch neither sees the service nor links its routes.
  fixture('clear-limits');
  const inB = { 'X-Apollo-Membership': opsBranchB };
  const branchGoShow = (await branchActor(unplanned, 'POST', declared())).data;
  assert.equal(branchGoShow.branch_id, 'branch-a');
  assert.deepEqual((await opsBranchClient.request(unplanned, 'GET', undefined, 200, inB)).data, []);
  await opsBranchClient.request(`${unplanned}/${branchGoShow.id}/regularization`, 'POST', follow('investigating', 1), 404, inB);
  await opsBranchClient.request(`${unplanned}/${branchGoShow.id}/regularization-events`, 'GET', undefined, 404, inB);
  await branchActor(`${unplanned}/${branchGoShow.id}/regularization`, 'POST', follow('regularized', 1, { route_id: otherDay.routes[0].id }), 422);
  const branchLate = await bookedFor(branchActor, nsDate, '18:00');
  assert.equal((await branchActor(`${unplanned}/${branchGoShow.id}/regularization`, 'POST', follow('regularized', 1, { route_id: branchLate.routes[0].id }))).data.code, branchLate.code);

  // Control tower: figures equal rows, the priority order, who performs it and the branch scope.
  fixture('clear-limits');
  const day = `${base}/services?date=${nsDate}`;
  const whole = await ops(day);
  assert.deepEqual(Object.keys(whole).sort(), ['as_of', 'assignees', 'data', 'has_more', 'indicators', 'page']);
  assert.equal(whole.has_more, false);
  assert.deepEqual(Object.keys(whole.indicators).sort(), ['next_120', 'next_60', 'no_show', 'overdue', 'resource_conflict', 'route_changed', 'unassigned', 'unplanned', 'unregularized']);
  assert.ok(whole.indicators.unplanned > 0 && whole.indicators.unassigned > 0);
  for (const [indicator, figure] of Object.entries(whole.indicators)) {
    const shown = await ops(`${day}&indicator=${indicator}`);
    assert.equal(shown.data.length, figure, indicator);
    assert.deepEqual(shown.indicators, whole.indicators);
  }
  const sortedIds = rows => rows.map(row => row.id).sort();
  const prioritized = await ops(`${day}&sort=priority`);
  assert.deepEqual(sortedIds(prioritized.data), sortedIds(whole.data));
  const settled = prioritized.data.map(row => ['completed', 'no_show'].includes(row.execution_status));
  assert.deepEqual(settled, [...settled].sort((a, b) => a - b));
  assert.deepEqual((await ops(`${day}&sort=time`)).data.map(row => row.id), whole.data.map(row => row.id));
  assert.ok(whole.assignees.length > 0 && whole.assignees.every(row => Object.keys(row).sort().join(',') === 'id,kind,name'));
  for (const { kind, id } of whole.assignees) {
    const own = await ops(`${day}&${kind}_id=${id}`);
    assert.ok(own.data.length > 0 && own.data.every(row => row.assignment[`${kind}_id`] === id));
    assert.deepEqual(own.assignees, whole.assignees);
  }
  assert.deepEqual((await ops(`${day}&driver_id=${missing}`)).data, []);
  for (const bad of [`driver_id=${missing}&vehicle_id=${missing}`, 'driver_id=Ana', 'indicator=eta', 'sort=name', 'closed=true&indicator=overdue', 'closed=true&sort=priority', 'driver_name=Ana']) {
    await ops(`${day}&${bad}`, 'GET', undefined, 422);
  }
  assert.equal((await ops(`${day}&closed=true`)).indicators, null);
  const elsewhere = await opsBranchClient.request(day, 'GET', undefined, 200, inB);
  assert.deepEqual([elsewhere.data, elsewhere.assignees, Object.values(elsewhere.indicators).every(figure => figure === 0)], [[], [], true]);
  await actors.sales(`${day}&indicator=overdue&sort=priority`, 'GET', undefined, 403);

  // Driver privacy: operations.view without operations.dispatch omits driver phone and unavailability reason on every read.
  fixture('clear-limits');
  const viewOnlyUser = users['operations-view-only'];
  const viewOnlyClient = client();
  await viewOnlyClient.login(viewOnlyUser, {});
  const grantedDispatch = (await admin('/identity/memberships', 'POST', {
    operation_id: randomUUID(),
    user_id: viewOnlyUser.id,
    profile: 'operations',
    package_version: 1,
    branch_id: null,
    active: true,
    expected_revision: 0,
    reason: 'Synthetic dispatch membership for cross-membership privacy test',
    starts_at: new Date(Date.now() - 60000).toISOString().replace(/\.\d{3}Z$/, '+00:00'),
  })).data;
  const viewOnly = (route, method = 'GET', body, status = 200) => viewOnlyClient.request(route, method, body, status, member(viewOnlyUser));
  const sameUserDispatch = (route, method = 'GET', body, status = 200) => viewOnlyClient.request(route, method, body, status, { 'X-Apollo-Membership': grantedDispatch.id });

  const secretPeriod = (secretReason) => ({ starts_at: '2033-04-10T08:00:00-04:00', ends_at: '2033-04-10T16:00:00-04:00', reason: secretReason });
  const privacyDriver = (await ops(`${base}/drivers`, 'POST', driverBody({
    name: 'Chofer Privacidad',
    phone: '809-555-0191',
    license_expires_on: '2034-06-30',
    unavailability: [secretPeriod('CITA-MEDICA-SECRETA')],
  }))).data;
  await ops(`${base}/drivers/${privacyDriver.id}`, 'PATCH', driverBody({
    name: 'Chofer Privacidad',
    phone: '809-555-0192',
    license_expires_on: '2034-06-30',
    unavailability: [secretPeriod('CITA-MEDICA-SECRETA')],
  }, 1));
  await ops(`${base}/drivers/${privacyDriver.id}`, 'PATCH', driverBody({
    name: 'Chofer Privacidad',
    phone: '809-555-0192',
    license_expires_on: '2034-06-30',
    unavailability: [secretPeriod('REUNION-PRIVADA-SECRETA')],
  }, 2));
  const privacyNullDriver = (await ops(`${base}/drivers`, 'POST', driverBody({
    name: 'Chofer Sin Teléfono',
    phone: null,
    unavailability: [],
  }))).data;
  const privacyVehicle = (await ops(`${base}/vehicles`, 'POST', vehicleBody({
    name: 'Furgón Privacidad',
    plate: 'PRIV-01',
    unavailability: [secretPeriod('TALLER-VEHICULO-VISIBLE')],
  }))).data;

  const viewDriversList = await viewOnly(`${base}/drivers?page=1`);
  const viewPrivacyRow = viewDriversList.data.find(row => row.id === privacyDriver.id);
  const viewNullRow = viewDriversList.data.find(row => row.id === privacyNullDriver.id);
  const viewRestingRow = viewDriversList.data.find(row => row.id === resting.id);
  assert.ok(viewPrivacyRow && viewNullRow && viewRestingRow);
  assert.equal('phone' in viewPrivacyRow, false);
  assert.equal('phone' in viewNullRow, false);
  assert.equal('reason' in viewRestingRow.unavailability[0], false);
  assert.equal(viewPrivacyRow.license_expires_on, '2034-06-30');
  assert.equal(viewPrivacyRow.unavailability.length, 1);
  assert.deepEqual(Object.keys(viewPrivacyRow.unavailability[0]).sort(), ['ends_at', 'starts_at']);
  assert.doesNotMatch(JSON.stringify(viewDriversList), /809-555-0177|809-555-0191|809-555-0192|CITA-MEDICA-SECRETA|REUNION-PRIVADA-SECRETA|"(?:phone|reason)":/);

  const viewDetail = (await viewOnly(`${base}/drivers/${privacyDriver.id}`)).data;
  const viewNullDetail = (await viewOnly(`${base}/drivers/${privacyNullDriver.id}`)).data;
  assert.equal('phone' in viewDetail, false);
  assert.equal('phone' in viewNullDetail, false);
  assert.deepEqual(Object.keys(viewDetail.unavailability[0]).sort(), ['ends_at', 'starts_at']);
  assert.doesNotMatch(JSON.stringify([viewDetail, viewNullDetail]), /809-555-0191|809-555-0192|CITA-MEDICA-SECRETA|REUNION-PRIVADA-SECRETA|"(?:phone|reason)":/);

  const viewHistory = await viewOnly(`${base}/drivers/${privacyDriver.id}/history`);
  assert.deepEqual(viewHistory.data.map(change => change.after.revision), [3, 2, 1]);
  assert.deepEqual(viewHistory.data[0].restricted_changes, ['unavailability_reason']);
  assert.deepEqual(viewHistory.data[1].restricted_changes, ['phone']);
  assert.equal('restricted_changes' in viewHistory.data[2], false);
  assert.doesNotMatch(JSON.stringify(viewHistory), /809-555-0191|809-555-0192|CITA-MEDICA-SECRETA|REUNION-PRIVADA-SECRETA|"(?:phone|reason)":/);

  // Vehicle unavailability reason, driver license expiry, and customer phone remain visible to operations.view.
  assert.equal((await viewOnly(`${base}/vehicles/${privacyVehicle.id}`)).data.unavailability[0].reason, 'TALLER-VEHICULO-VISIBLE');
  assert.equal((await viewOnly(`${base}/vehicles/${privacyVehicle.id}/history`)).data[0].after.unavailability[0].reason, 'TALLER-VEHICULO-VISIBLE');
  const viewServices = await viewOnly(`${base}/services?date=2033-01-15`);
  const viewMorningService = (await viewOnly(`${base}/services/${morning.service.id}`)).data;
  const viewMorningResources = (await viewOnly(`${morning.path}/resources`)).data;
  assert.equal(viewServices.data.find(row => row.reservation_id === reservation.id).phone, '809-555-0188');
  assert.equal(viewMorningService.phone, '809-555-0188');
  assert.doesNotMatch(JSON.stringify([viewServices, viewMorningService, viewMorningResources]), /809-555-0177|809-555-0191|809-555-0192|CITA-MEDICA-SECRETA|REUNION-PRIVADA-SECRETA/);

  // Read-only operations membership cannot perform dispatch or fleet writes.
  await viewOnly(`${base}/drivers`, 'POST', driverBody(), 403);
  await viewOnly(`${base}/drivers/${privacyDriver.id}`, 'PATCH', driverBody({}, 3), 403);
  await viewOnly(`${base}/vehicles`, 'POST', vehicleBody(), 403);
  await viewOnly(`${morning.path}/assignment`, 'POST', byId(driver.id, vehicle.id, 1), 403);
  await viewOnly(`${morning.path}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, 2), 403);
  await viewOnly(`${morning.path}/route-review`, 'POST', cmd({ reason: 'Sin permiso' }, 2), 403);

  // Switching membership on the same session reflects active capabilities immediately (no shared cache across memberships).
  const switchedToDispatchDetail = (await sameUserDispatch(`${base}/drivers/${privacyDriver.id}`)).data;
  assert.equal(switchedToDispatchDetail.phone, '809-555-0192');
  assert.equal(switchedToDispatchDetail.unavailability[0].reason, 'REUNION-PRIVADA-SECRETA');
  assert.equal((await sameUserDispatch(`${base}/drivers/${privacyNullDriver.id}`)).data.phone, null);
  const switchedToDispatchHistory = (await sameUserDispatch(`${base}/drivers/${privacyDriver.id}/history`)).data;
  assert.equal(switchedToDispatchHistory[0].after.unavailability[0].reason, 'REUNION-PRIVADA-SECRETA');
  assert.equal(switchedToDispatchHistory[1].before.phone, '809-555-0191');
  assert.equal(switchedToDispatchHistory[1].after.phone, '809-555-0192');
  assert.ok(switchedToDispatchHistory.every(change => !('restricted_changes' in change)));

  const switchedBackDetail = (await viewOnly(`${base}/drivers/${privacyDriver.id}`)).data;
  assert.equal('phone' in switchedBackDetail, false);
  assert.doesNotMatch(JSON.stringify(switchedBackDetail), /809-555-0192|REUNION-PRIVADA-SECRETA/);

  // The day list warns about the driver and offers it as a filter, but never tells the phone nor why it is unavailable.
  const evening = await fleetMission('20:00');
  await ops(`${evening.path}/assignment`, 'POST', byId(privacyDriver.id, privacyVehicle.id));
  await ops(`${base}/drivers/${privacyDriver.id}`, 'PATCH', driverBody({
    name: 'Chofer Privacidad', phone: '809-555-0192', license_expires_on: '2034-06-30',
    unavailability: [{ starts_at: '2033-03-05T19:00:00-04:00', ends_at: '2033-03-05T22:00:00-04:00', reason: 'MOTIVO-TORRE-SECRETO' }],
  }, 3));
  const towerPath = `${base}/services?date=2033-03-05&indicator=resource_conflict&sort=priority&driver_id=${privacyDriver.id}`;
  for (const read of [viewOnly, sameUserDispatch]) {
    const tower = await read(towerPath);
    assert.deepEqual(tower.data.map(row => row.id), [evening.service.id]);
    assert.equal(tower.indicators.resource_conflict, 1);
    assert.deepEqual(tower.assignees.find(row => row.id === privacyDriver.id), { kind: 'driver', id: privacyDriver.id, name: 'Chofer Privacidad' });
    assert.ok(tower.assignees.every(row => Object.keys(row).sort().join(',') === 'id,kind,name'));
    assert.deepEqual(Object.keys(tower.data[0].assignment).sort(), ['driver_id', 'driver_name', 'kind', 'vehicle_id', 'vehicle_label']);
    assert.doesNotMatch(JSON.stringify(tower), /809-555-0177|809-555-0191|809-555-0192|SECRET/);
  }

  console.log('Apollo operations HTTP, transitions, attention, branch scope and privacy verified');
}
