import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { agreedExcursion, agreedTransfer, SUPPLIER_COST, withoutCosts } from '../rates/confidential.mjs';

const base = '/reservations';
const settingsPath = base + '/voucher-settings';
const cmd = (fields, expected_revision = 0) => ({
  operation_id: randomUUID(), expected_revision, ...fields,
});
const member = user => ({ 'X-Apollo-Membership': user.membership });

/** Text of the generated PDF: its fonts write UTF-16 strings inside compressed streams. */
export function pdfText(pdf) {
  const source = pdf.toString('latin1');
  assert.match(source, /^%PDF-/);
  const lines = [];
  for (const { 1: stream, index } of source.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content = stream;
    if (source.slice(source.lastIndexOf('obj', index), index).includes('/FlateDecode')) content = inflateSync(Buffer.from(stream, 'latin1')).toString('latin1');
    for (const [, text] of content.matchAll(/\[\(((?:\\[\s\S]|[^\\)])*)\)\] TJ/g)) {
      lines.push(Buffer.from(text.replace(/\\([\s\S])/g, (_, char) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' })[char] ?? char), 'latin1').swap16().toString('utf16le'));
    }
  }
  const text = lines.join(' ');
  assert.ok(!text.includes(SUPPLIER_COST), 'No document prints a supplier cost');
  return text;
}

export async function checkReservationsHttp(client, users, fixture) {
  fixture('clear-limits');
  const guest = client();
  const missing = randomUUID();
  for (const route of [base, base + '/calendar', base + '/calendar/2030-01-15', base + '/representatives', settingsPath, settingsPath + '/history', base + '/' + missing, base + '/' + missing + '/operational-status', base + '/' + missing + '/voucher', `${base}/${missing}/voucher/issues/${missing}/pdf`, base + '/' + missing + '/history']) {
    await guest.request(route, 'GET', undefined, 401);
  }
  await guest.request(base, 'POST', {}, 419);
  await guest.request(settingsPath, 'POST', {}, 419);
  await guest.request(base + '/' + missing, 'PATCH', {}, 419);
  for (const action of ['suspend', 'reactivate', 'cancel', 'restore', 'voucher/issues']) await guest.request(`${base}/${missing}/${action}`, 'POST', {}, 419);

  const actors = {};
  const profiles = ['administrator', 'reservations', 'operations', 'sales', 'finance', 'support-enrolled', 'mfa-admin-branch'];
  for (const profile of profiles) {
    const user = users[profile];
    const actor = client();
    const needsMfa = ['administrator', 'finance', 'support-enrolled', 'mfa-admin-branch'].includes(profile);
    await actor.login(user, needsMfa ? { code: fixture('code', user.id) } : {});
    actors[profile] = withoutCosts((route, method = 'GET', body, status = 200) => actor.request(route, method, body, status, member(user)));
  }
  const admin = actors.administrator;
  const resActor = actors.reservations;

  // Create branch-b membership via API to test cross-branch isolation among branch-scoped memberships.
  const branchBUser = (await admin('/identity/users/invite', 'POST', {
    operation_id: randomUUID(), name: 'Synthetic Branch B Rep', email: `${randomUUID()}@example.invalid`,
    profile: 'reservations', branch_id: 'branch-b', reason: 'Reservations branch test',
  })).data;
  const branchAUser = users['mfa-admin-branch'];

  // Master data setup: places, zones, agencies (required, optional, unused), contacts, rates.
  const airport = (await admin('/catalog/places', 'POST', cmd({ name: 'Punta Cana Res Airport', type: 'airport', active: true }))).data.id;
  const seaport = (await admin('/catalog/places', 'POST', cmd({ name: 'La Romana Res Port', type: 'seaport', active: true }))).data.id;
  const inactiveAirport = (await admin('/catalog/places', 'POST', cmd({ name: 'Closed Res Airport', type: 'airport', active: false }))).data.id;
  const zone = (await admin('/catalog/zones', 'POST', cmd({ name: 'Bavaro Res Zone', code: 'RES-BAV', active: true }))).data.id;
  const lodging = (await admin('/catalog/places', 'POST', cmd({
    name: 'Hotel Res Brisas', type: 'lodging', active: true,
    zone_assignment: { zone_id: zone, starts_on: '2030-01-01', ends_on: '2030-02-01' },
  }))).data.id;
  const unzonedLodging = (await admin('/catalog/places', 'POST', cmd({ name: 'Hotel Sin Zona', type: 'lodging', active: true }))).data.id;

  const agencyReq = (await admin('/parties/agencies', 'POST', cmd({ reference_policy: 'required', active: true, partner: { name: 'Agencia Ref Requerida' } }))).data.id;
  const agencyOpt = (await admin('/parties/agencies', 'POST', cmd({ reference_policy: 'optional', active: true, partner: { name: 'Agencia Ref Opcional' } }))).data.id;
  const agencyUnused = (await admin('/parties/agencies', 'POST', cmd({ reference_policy: 'unused', active: true, partner: { name: 'Agencia Sin Ref' } }))).data.id;
  const contactReq = (await admin(`/parties/agencies/${agencyReq}/contacts`, 'POST', cmd({ active: true, partner: { name: 'Contacto Req' } }))).data.id;
  const contactOther = (await admin(`/parties/agencies/${agencyOpt}/contacts`, 'POST', cmd({ active: true, partner: { name: 'Contacto Opt' } }))).data.id;

  const serviceRate = (await admin('/rates/transfers', 'POST', cmd({
    origin_id: airport, zone_id: zone, mode: 'private', vehicle: 'SUV Res', max_passengers: 6,
    charge_unit: 'service', currency: 'USD', amount: '65.00', starts_on: '2030-01-01', ends_on: '2030-02-01', active: true,
    applies_both_directions: false,
  }))).data;
  const personRate = (await admin('/rates/transfers', 'POST', cmd({
    origin_id: seaport, zone_id: zone, mode: 'shared', vehicle: 'Bus Res', max_passengers: 20,
    charge_unit: 'person', currency: 'DOP', amount: '450.50', starts_on: '2030-01-01', ends_on: '2030-02-01', active: true,
    applies_both_directions: true,
  }))).data;

  // An agreed cost for the same route: reservations, quotes and vouchers never carry it.
  const carrier = (await admin('/parties/suppliers', 'POST', cmd({ active: true, services: ['transport'], partner: { name: 'Transporte Res Acordado' } }))).data.id;
  await admin('/rates/supplier-transfers', 'POST', cmd(agreedTransfer(carrier, airport, zone, '2030-01-01')));

  // Representatives endpoint: reservations.write only, never email/role/membership, excludes technical-support.
  const reps = (await resActor(base + '/representatives')).data;
  assert.ok(reps.some(r => r.id === users.reservations.id));
  assert.ok(reps.some(r => r.id === branchBUser.user_id));
  assert.ok(!reps.some(r => r.id === users['support-enrolled'].id), 'Technical support excluded from representatives');
  assert.ok(reps.every(r => Object.keys(r).sort().join(',') === 'id,name'), 'Representative projection exposes only id and name');

  const baseRoute = (overrides = {}) => ({
    origin_id: airport, destination_id: lodging, scheduled_at: '2030-01-15T14:30:00-04:00',
    mode: 'private', rate: { choice: 'authorized', id: serviceRate.id, revision: serviceRate.revision }, ...overrides,
  });
  const basePayload = (overrides = {}) => ({
    type: "transfer",
    holder_name: 'José   Peña', adults: 2, children: 0, infants: 0, source: 'office',
    routes: [baseRoute()], ...overrides,
  });

  // Permission denials (operations, sales, finance, support-enrolled receive 403).
  for (const role of ['operations', 'sales', 'finance', 'support-enrolled']) {
    for (const path of [base, base + '?search_by=holder&search=ana', base + '/calendar?date_from=2030-01-01&date_to=2030-01-31', base + '/calendar/2030-01-15', base + '/representatives', base + '/' + missing, base + '/' + missing + '/operational-status', base + '/' + missing + '/voucher', `${base}/${missing}/voucher/issues/${missing}/pdf`, base + '/' + missing + '/history']) {
      assert.deepEqual(await actors[role](path, 'GET', undefined, 403), { error: { code: 'access_denied', message: 'Acceso no autorizado.' } });
    }
    await actors[role](base, 'POST', cmd(basePayload()), 403);
    await actors[role](base + '/' + missing, 'PATCH', cmd(basePayload({
      email: null, phone: null, members: [], language: null, public_notes: null, internal_notes: null,
      routes: [baseRoute({ flight: null, lead_name: null, adults: null, children: null, infants: null, rate: { choice: 'keep' } })],
    }), 1), 403);
    await actors[role](`${base}/${missing}/suspend`, 'POST', cmd({}, 1), 403);
    await actors[role](`${base}/${missing}/voucher/issues`, 'POST', cmd({}, 1), 403);
    await actors[role](`${base}/${missing}/cancel`, 'POST', cmd({ reason: 'Motivo' }, 1), 403);
    await actors[role](`${base}/${missing}/restore`, 'POST', cmd({ source_revision: 1 }, 2), 403);
    await actors[role](`${base}/${missing}/reactivate`, 'POST', cmd(basePayload({
      email: null, phone: null, members: [], language: null, public_notes: null, internal_notes: null,
      routes: [baseRoute({ flight: null, lead_name: null, adults: null, children: null, infants: null })],
    }), 1), 403);
  }
  await resActor(base + '/' + missing, 'GET', undefined, 404);
  await resActor(`${base}/${missing}/suspend`, 'POST', cmd({}, 1), 404);
  await resActor(`${base}/${missing}/restore`, 'POST', cmd({ source_revision: 1 }, 2), 404);

  // Validation 422 checks (missing holder, invalid places, inactive origin, bad contact, missing offset, keep on create).
  for (const bad of [
    basePayload({ holder_name: '' }),
    basePayload({ holder_name: '   ' }),
    basePayload({ holder_name: 'Ana\u0085' }),
    basePayload({ holder_name: {} }),
    basePayload({ members: [{}] }),
    basePayload({ adults: 0, children: 0, infants: 0 }),
    basePayload({ source: 'office', agency_id: agencyOpt }),
    basePayload({ source: 'office', representative_user_id: users.reservations.id }),
    basePayload({ source: 'representative', representative_user_id: users['support-enrolled'].id }),
    basePayload({ source: 'agency', agency_id: agencyReq, contact_id: contactOther, agency_reference: 'REF-1' }),
    basePayload({ channel: 'b2b' }),
    basePayload({ routes: [baseRoute({ origin_id: airport, destination_id: airport })] }),
    basePayload({ routes: [baseRoute({ origin_id: inactiveAirport, rate: { choice: 'pending' } })] }),
    basePayload({ routes: [baseRoute({ scheduled_at: '2030-01-15T14:30:00' })] }),
    basePayload({ routes: [baseRoute({ scheduled_at: {} })] }),
    basePayload({ routes: [baseRoute({ scheduled_at: '0001-01-01T00:00:00Z', rate: { choice: 'pending' } })] }),
    basePayload({ routes: [baseRoute({ scheduled_at: '9999-12-31T23:59:59-12:00', rate: { choice: 'pending' } })] }),
    basePayload({ routes: [baseRoute({ rate: { choice: 'keep' } })] }),
  ]) {
    const err = await resActor(base, 'POST', cmd(bad), 422);
    assert.doesNotMatch(JSON.stringify(err), /José|Peña|REF-1/, '422 errors must not echo input values');
  }

  // Three agency reference policies.
  await resActor(base, 'POST', cmd(basePayload({ source: 'agency', agency_id: agencyReq })), 422);
  await resActor(base, 'POST', cmd(basePayload({ source: 'agency', agency_id: agencyReq, agency_reference: null })), 422);
  const b2bCreate = cmd(basePayload({
    source: 'agency', agency_id: agencyReq, contact_id: contactReq, agency_reference: 'AG-2030-01',
    email: 'holder-private@example.invalid', phone: '809-555-0123', language: 'es',
    members: ['Pasajero Uno', 'Pasajero Dos', 'Pasajero Tres'],
    public_notes: 'Recoger en puerta A\nEsperar cartel', internal_notes: 'INTERNAL-SENTINEL-DO-NOT-PRINT',
    routes: [baseRoute({ flight: 'AA1234' })],
  }));
  const b2bRes = (await resActor(base, 'POST', b2bCreate)).data;
  assert.equal(b2bRes.channel, 'b2b');
  assert.equal(b2bRes.agency_name, 'Agencia Ref Requerida');
  assert.equal(b2bRes.routes[0].origin_name, 'Punta Cana Res Airport');
  assert.equal(b2bRes.routes[0].destination_name, 'Hotel Res Brisas');
  assert.equal(b2bRes.routes[0].kind, 'arrival');
  assert.equal(b2bRes.routes[0].total, '65.00');
  assert.equal(b2bRes.routes[0].total_status, 'calculated');
  assert.deepEqual(b2bRes.members, ['Pasajero Uno', 'Pasajero Dos', 'Pasajero Tres']);
  assert.deepEqual((await resActor(`${base}/${b2bRes.id}`)).data, b2bRes);

  // Idempotent retry & conflict checks: altered body, different actor with reservations.write, PATCH reusing create operation_id.
  assert.deepEqual((await resActor(base, 'POST', b2bCreate)).data, b2bRes);
  await resActor(base, 'POST', { ...b2bCreate, holder_name: 'Otro Titular' }, 409);
  await admin(base, 'POST', b2bCreate, 409);

  // Optional and unused agency policies.
  const optRes = (await resActor(base, 'POST', cmd(basePayload({ source: 'agency', agency_id: agencyOpt })))).data;
  assert.equal(optRes.agency_reference, null);
  await resActor(base, 'POST', cmd(basePayload({ source: 'agency', agency_id: agencyUnused, agency_reference: 'NOPE' })), 422);
  await resActor(base, 'POST', cmd(basePayload({ source: 'agency', agency_id: agencyUnused, agency_reference: null })), 422);
  const unusedRes = (await resActor(base, 'POST', cmd(basePayload({ source: 'agency', agency_id: agencyUnused })))).data;
  assert.equal(unusedRes.agency_reference, null);

  // Representative source (b2c).
  const repRes = (await resActor(base, 'POST', cmd(basePayload({ source: 'representative', representative_user_id: users.reservations.id })))).data;
  assert.equal(repRes.channel, 'b2c');

  // Person pricing: adults only vs with children/infants.
  const personAdultsOnly = (await resActor(base, 'POST', cmd(basePayload({
    adults: 3, children: 0, infants: 0,
    routes: [baseRoute({ origin_id: seaport, mode: 'shared', rate: { choice: 'authorized', id: personRate.id, revision: personRate.revision } })],
  })))).data;
  assert.equal(personAdultsOnly.routes[0].total, '1351.50');
  assert.equal(personAdultsOnly.routes[0].total_status, 'calculated');

  const personWithChild = (await resActor(base, 'POST', cmd(basePayload({
    adults: 2, children: 1, infants: 0,
    routes: [baseRoute({ origin_id: seaport, mode: 'shared', rate: { choice: 'authorized', id: personRate.id, revision: personRate.revision } })],
  })))).data;
  assert.equal(personWithChild.routes[0].total, null);
  assert.equal(personWithChild.routes[0].total_status, 'rule_pending');

  // Pending with rate available -> 409 rate_available.
  const availConflict = await resActor(base, 'POST', cmd(basePayload({ routes: [baseRoute({ rate: { choice: 'pending' } })] })), 409);
  assert.equal(availConflict.error.code, 'rate_available');

  // Unzoned lodging -> pending succeeds.
  const pendingRes = (await resActor(base, 'POST', cmd(basePayload({
    holder_name: 'Carlos Pendiente',
    routes: [baseRoute({ destination_id: unzonedLodging, scheduled_at: '2030-01-15T10:00:00-04:00', rate: { choice: 'pending' } })],
  })))).data;
  assert.equal(pendingRes.routes[0].rate_status, 'pending');
  assert.equal(pendingRes.routes[0].total, null);
  assert.equal(pendingRes.routes[0].total_status, 'rate_pending');

  // Midnight boundary in America/Santo_Domingo around exclusive end date 2030-02-01.
  const beforeEndMidnight = (await resActor(base, 'POST', cmd(basePayload({
    routes: [baseRoute({ scheduled_at: '2030-02-01T03:59:59Z' })],
  })))).data;
  assert.equal(beforeEndMidnight.routes[0].scheduled_at, '2030-01-31T23:59:59-04:00');
  assert.equal(beforeEndMidnight.routes[0].business_date, '2030-01-31');

  const atEndConflict = await resActor(base, 'POST', cmd(basePayload({
    routes: [baseRoute({ scheduled_at: '2030-02-01T04:00:00Z' })],
  })), 409);
  assert.equal(atEndConflict.error.code, 'rate_changed');

  // Rate revision changes between choice and save -> 409 rate_changed.
  const bumpedRate = (await admin('/rates/transfers/' + serviceRate.id, 'PATCH', cmd({
    origin_id: airport, zone_id: zone, mode: 'private', vehicle: 'SUV Res', max_passengers: 6,
    charge_unit: 'service', currency: 'USD', amount: '90.00', starts_on: '2030-01-01', ends_on: '2030-02-01', active: true,
    applies_both_directions: false,
  }, 1))).data;
  const staleRateErr = await resActor(base, 'POST', cmd(basePayload()), 409);
  assert.equal(staleRateErr.error.code, 'rate_changed');

  // PATCH: keep preserves frozen 65.00 after rate increased to 90.00; changing pax with keep -> 409 rate_selection_required.
  const patchPayload = (res, overrides = {}) => ({
    type: "transfer",
    holder_name: res.holder_name, email: res.email, phone: res.phone,
    adults: res.adults, children: res.children, infants: res.infants,
    members: res.members, language: res.language, public_notes: res.public_notes, internal_notes: res.internal_notes,
    source: res.source,
    ...(res.source === 'agency' ? { agency_id: res.agency_id, contact_id: res.contact_id, ...(res.agency_reference !== null ? { agency_reference: res.agency_reference } : {}) } : {}),
    routes: res.routes.map(({ id, origin_id, destination_id, scheduled_at, mode, flight, flight_departure_at, lead_name, adults, children, infants }) => ({
      id, origin_id, destination_id, scheduled_at, mode, flight, ...(flight_departure_at && { flight_departure_at }), lead_name, adults, children, infants,
      rate: { choice: 'keep' },
    })),
    ...overrides,
  });

  // PATCH requires explicit nullable header and route fields.
  const missingEmailPatch = patchPayload(b2bRes);
  delete missingEmailPatch.email;
  await resActor(`${base}/${b2bRes.id}`, 'PATCH', cmd(missingEmailPatch, 1), 422);
  for (const field of ['flight', 'lead_name', 'adults', 'children', 'infants']) {
    const incomplete = patchPayload(b2bRes);
    delete incomplete.routes[0][field];
    await resActor(`${base}/${b2bRes.id}`, 'PATCH', cmd(incomplete, 1), 422);
  }

  // Optional agency PATCH requires explicit agency_reference (null or string).
  await resActor(`${base}/${optRes.id}`, 'PATCH', cmd(patchPayload(optRes), 1), 422);
  await resActor(`${base}/${optRes.id}`, 'PATCH', cmd(patchPayload(optRes, { agency_reference: null }), 1));

  const keepEdit = (await resActor(`${base}/${b2bRes.id}`, 'PATCH', cmd(patchPayload(b2bRes, { public_notes: 'Updated public note' }), 1))).data;
  assert.equal(keepEdit.revision, 2);
  assert.equal(keepEdit.routes[0].id, b2bRes.routes[0].id, 'Route ID stays stable across edits');
  assert.equal(keepEdit.routes[0].rate.amount, '65.00', 'Keep preserves original frozen amount despite rate hike to 90.00');
  assert.equal(keepEdit.routes[0].total, '65.00');

  const paxChangeKeep = await resActor(`${base}/${b2bRes.id}`, 'PATCH', cmd(patchPayload(keepEdit, { adults: 3 }), 2), 409);
  assert.equal(paxChangeKeep.error.code, 'rate_selection_required');

  // Re-selecting new rate revision succeeds.
  const reselected = (await resActor(`${base}/${b2bRes.id}`, 'PATCH', cmd(patchPayload(keepEdit, {
    adults: 3,
    routes: [{ ...patchPayload(keepEdit).routes[0], rate: { choice: 'authorized', id: bumpedRate.id, revision: bumpedRate.revision } }],
  }), 2))).data;
  assert.equal(reselected.routes[0].rate.amount, '90.00');
  assert.equal(reselected.routes[0].total, '90.00');
  assert.deepEqual((await resActor(`${base}/${b2bRes.id}`)).data, reselected);
  await resActor(`${base}/${b2bRes.id}`, 'PATCH', {
    ...patchPayload(reselected),
    operation_id: b2bCreate.operation_id,
    expected_revision: 3,
  }, 409);

  // History check: before/after and actor_name without fingerprint or actor_membership_id.
  const history = (await resActor(`${base}/${b2bRes.id}/history`)).data;
  assert.equal(history.length, 3);
  assert.equal(history[0].actor_name, 'Synthetic session user');
  assert.equal(history[0].before.routes[0].rate.amount, '65.00');
  assert.equal(history[0].after.routes[0].rate.amount, '90.00');
  assert.ok(history.every(ev => !('fingerprint' in ev) && !('actor_membership_id' in ev)));

  // Voucher check: exact key set and sentinel internal_notes/rates absent everywhere. The holder's contact is printed.
  const voucher = (await resActor(`${base}/${b2bRes.id}/voucher`)).data;
  assert.deepEqual(Object.keys(voucher).sort(), [
    'adults', 'agency_name', 'agency_reference', 'children', 'code', 'company', 'created_at', 'created_by_name',
    'holder_email', 'holder_name', 'holder_phone', 'infants', 'instructions', 'language', 'members', 'public_notes',
    'revision', 'routes', 'status', 'type',
  ]);
  assert.deepEqual(Object.keys(voucher.routes[0]).sort(), [
    'destination_name', 'destination_zone_name', 'flight', 'flight_departure_at', 'kind', 'lead_name', 'mode', 'origin_name',
    'origin_zone_name', 'passengers', 'scheduled_at',
  ]);
  assert.equal(voucher.routes[0].destination_zone_name, 'Bavaro Res Zone');
  assert.equal(voucher.created_by_name, 'Synthetic session user');
  assert.equal(voucher.holder_email, 'holder-private@example.invalid');
  assert.equal(voucher.agency_name, 'Agencia Ref Requerida');
  assert.equal(voucher.agency_reference, 'AG-2030-01');
  const voucherText = JSON.stringify(voucher);
  assert.doesNotMatch(voucherText, /INTERNAL-SENTINEL-DO-NOT-PRINT|90\.00|65\.00|SUV Res/);

  // Branch scope: mfa-admin-branch (branch-a) creates a reservation; branchless admin sees/edits it preserving branch_id;
  // branch-a actor gets 404 on branchless reservation; list excludes foreign branch.
  const branchActor = actors['mfa-admin-branch'];
  const branchRes = (await branchActor(base, 'POST', cmd(basePayload({
    holder_name: 'Sucursal A Titular',
    routes: [baseRoute({ scheduled_at: '2030-01-10T09:00:00-04:00', rate: { choice: 'authorized', id: bumpedRate.id, revision: bumpedRate.revision } })],
  })))).data;
  assert.equal(branchRes.branch_id, branchAUser.branch_id ?? 'branch-a');
  assert.deepEqual((await branchActor(`${base}/${branchRes.id}`)).data, branchRes);
  assert.deepEqual((await admin(`${base}/${branchRes.id}`)).data, branchRes);
  await branchActor(`${base}/${b2bRes.id}`, 'GET', undefined, 404);
  await branchActor(`${base}/${b2bRes.id}/voucher`, 'GET', undefined, 404);

  // The PDF: same allowlist, recorded once per content, and out of reach of another branch.
  const issues = `${base}/${b2bRes.id}/voucher/issues`;
  const issueCommand = cmd({}, voucher.revision);
  const issue = (await resActor(issues, 'POST', issueCommand)).data;
  assert.deepEqual({ ...issue, issued_at: '' }, { id: issueCommand.operation_id, reservation_id: b2bRes.id, revision: voucher.revision, issued_at: '' });
  assert.deepEqual((await resActor(issues, 'POST', issueCommand)).data, issue);
  assert.deepEqual((await resActor(issues, 'POST', cmd({}, voucher.revision))).data, issue);
  assert.equal((await resActor(issues, 'POST', cmd({}, voucher.revision - 1), 409)).error.code, 'conflict');
  for (const invalid of [{ ...issueCommand, extra: true }, { expected_revision: 1 }, cmd({}, 0)]) await resActor(issues, 'POST', invalid, 422);
  const document = await resActor(`${issues}/${issue.id}/pdf`);
  assert.equal(document.disposition, `attachment; filename="voucher-${b2bRes.code}.pdf"`);
  const printed = pdfText(document.pdf);
  for (const text of [b2bRes.code, 'Reserva de Traslado', 'Synthetic session user', 'holder-private@example.invalid', '809-555-0123', 'Agencia Ref Requerida', 'AG-2030-01',
    'Bavaro Res Zone', 'Hotel Res Brisas', 'Agencia de Ejemplo']) assert.ok(printed.includes(text), `The PDF must print ${text}`);
  assert.doesNotMatch(printed, /INTERNAL-SENTINEL-DO-NOT-PRINT|90\.00|65\.00|USD|SUV Res/);
  await branchActor(issues, 'POST', cmd({}, voucher.revision), 404);
  await branchActor(`${issues}/${issue.id}/pdf`, 'GET', undefined, 404);
  await branchActor(`${base}/${branchRes.id}/voucher/issues/${issue.id}/pdf`, 'GET', undefined, 404);
  await resActor(`${issues}/${missing}/pdf`, 'GET', undefined, 404);
  await branchActor(`${base}/${b2bRes.id}/history`, 'GET', undefined, 404);
  await branchActor(`${base}/${b2bRes.id}`, 'PATCH', cmd(patchPayload(reselected), 3), 404);
  const branchList = (await branchActor(base)).data;
  assert.deepEqual(branchList.map(r => r.id), [branchRes.id]);

  // Branchless admin edits branch-a reservation -> branch_id preserved!
  const adminEditedBranch = (await admin(`${base}/${branchRes.id}`, 'PATCH', cmd(patchPayload(branchRes, { holder_name: 'Sucursal A Editado' }), 1))).data;
  assert.equal(adminEditedBranch.branch_id, 'branch-a');
  assert.deepEqual((await branchActor(`${base}/${branchRes.id}`)).data, adminEditedBranch);

  // Another branch (branch-b) receives 404 on branch-a reservation and does not list it.
  const branchBMembership = (await admin('/identity/memberships', 'POST', {
    operation_id: randomUUID(), user_id: users.reservations.id, profile: 'reservations',
    package_version: 1, branch_id: 'branch-b', active: true,
    starts_at: '2026-01-01T00:00:00+00:00', expected_revision: 0, reason: 'Cross-branch reservations test',
  })).data.id;
  const branchBClient = client();
  await branchBClient.login(users.reservations);
  await branchBClient.request(`${base}/${branchRes.id}`, 'GET', undefined, 404, { 'X-Apollo-Membership': branchBMembership });
  await branchBClient.request(`${base}/${branchRes.id}`, 'PATCH', cmd(patchPayload(adminEditedBranch), 2), 404, { 'X-Apollo-Membership': branchBMembership });
  assert.deepEqual((await branchBClient.request(base, 'GET', undefined, 200, { 'X-Apollo-Membership': branchBMembership })).data, []);

  // Idempotent replay after narrowing the same membership to another branch reaches 404.
  const narrowedGrant = {
    operation_id: randomUUID(), user_id: users.reservations.id, profile: 'reservations',
    package_version: 1, branch_id: null, active: true,
    starts_at: '2026-01-01T00:00:00+00:00', expected_revision: 0, reason: 'Branchless membership for replay branch-narrow check',
  };
  const narrowedMembership = (await admin('/identity/memberships', 'POST', narrowedGrant)).data.id;
  const replayCmd = cmd(basePayload({
    holder_name: 'Reintento Sucursal',
    routes: [baseRoute({ scheduled_at: '2030-01-12T10:00:00-04:00', rate: { choice: 'authorized', id: bumpedRate.id, revision: bumpedRate.revision } })],
  }));
  const beforeNarrow = (await branchBClient.request(base, 'POST', replayCmd, 200, { 'X-Apollo-Membership': narrowedMembership })).data;
  assert.equal(beforeNarrow.branch_id, null);
  await admin(`/identity/memberships/${narrowedMembership}`, 'PATCH', {
    ...narrowedGrant,
    operation_id: randomUUID(),
    branch_id: 'branch-b',
    expected_revision: 1,
    reason: 'Restrict membership branch after reservation creation',
  });
  await branchBClient.request(base, 'POST', replayCmd, 404, { 'X-Apollo-Membership': narrowedMembership });

  // Deactivated references do not block editing a reservation that keeps them.
  await admin(`/catalog/places/${airport}`, 'PATCH', cmd({ name: 'Punta Cana Res Airport', type: 'airport', active: false }, 1));
  const keptInactive = (await resActor(`${base}/${b2bRes.id}`, 'PATCH', cmd(patchPayload(reselected, { language: 'en' }), 3))).data;
  assert.equal(keptInactive.language, 'en');

  // List filters and ordering (scheduled_at, id).
  const byHolder = (await resActor(`${base}?holder=jose%20pena`)).data;
  assert.ok(byHolder.some(r => r.id === b2bRes.id));
  const byCode = (await resActor(`${base}?code=${encodeURIComponent(b2bRes.code)}`)).data;
  assert.deepEqual(byCode.map(r => r.id), [b2bRes.id]);
  const byPending = (await resActor(`${base}?rate_status=pending`)).data;
  assert.deepEqual(byPending.map(r => r.id), [pendingRes.id]);
  const byAgencyModeDates = (await resActor(`${base}?agency_id=${agencyReq}&mode=private&date_from=2030-01-15&date_to=2030-01-15`)).data;
  assert.deepEqual(byAgencyModeDates.map(r => r.id), [b2bRes.id]);
  const ordered = (await resActor(`${base}?date_from=2030-01-10&date_to=2030-01-31`)).data;
  for (let i = 1; i < ordered.length; i++) {
    assert.ok(ordered[i - 1].routes[0].scheduled_at <= ordered[i].routes[0].scheduled_at);
  }

  // Independent ordered routes, effective pricing and ID ownership.
  const personChoice = { choice: 'authorized', id: personRate.id, revision: personRate.revision };
  const pendingChoice = { choice: 'pending' };
  const arrival = baseRoute({ origin_id: seaport, mode: 'shared', rate: personChoice });
  const departure = baseRoute({
    origin_id: lodging, destination_id: seaport, mode: 'shared', rate: personChoice,
    lead_name: 'Encargada Sintética', adults: 3, children: 0, infants: 0,
  });
  const local = baseRoute({ origin_id: unzonedLodging, destination_id: lodging, rate: pendingChoice });
  const poi = (await admin('/catalog/places', 'POST', cmd({
    name: 'Lugar de interés sintético', type: 'point_of_interest', active: true,
  }))).data.id;
  const activeAirport = (await admin('/catalog/places', 'POST', cmd({
    name: 'Aeropuerto activo sintético', type: 'airport', active: true,
  }))).data.id;
  const interport = baseRoute({ origin_id: seaport, destination_id: activeAirport, rate: pendingChoice });
  for (const route of [local, interport]) {
    assert.equal((await resActor(base, 'POST', cmd(basePayload({ routes: [{ ...route, rate: personChoice }] })), 409)).error.code, 'rate_changed');
  }
  for (const routes of [[], Array.from({ length: 21 }, () => local), [{ ...arrival, adults: 3 }], [{ ...local, kind: 'local' }]]) {
    await resActor(base, 'POST', cmd(basePayload({ routes })), 422);
  }

  // Date filtering and ordering use the first active route, even when another route is earlier.
  const datedTransfer = (await resActor(base, 'POST', cmd(basePayload({
    routes: [
      { ...arrival, scheduled_at: '2030-01-21T08:00:00-04:00' },
      { ...departure, scheduled_at: '2030-01-22T12:00:00-04:00' },
    ],
  })))).data;
  const earlierTransfer = (await resActor(base, 'POST', cmd(basePayload({
    routes: [{ ...arrival, scheduled_at: '2030-01-22T10:00:00-04:00' }],
  })))).data;
  const dateRange = `${base}?date_from=2030-01-22&date_to=2030-01-22`;
  assert.deepEqual((await resActor(dateRange)).data.map(res => res.id), [earlierTransfer.id]);
  const [outsideRange, insideRange] = patchPayload(datedTransfer).routes;
  const reorderedTransfer = (await resActor(`${base}/${datedTransfer.id}`, 'PATCH', cmd(
    patchPayload(datedTransfer, { routes: [insideRange, outsideRange] }), datedTransfer.revision,
  ))).data;
  assert.deepEqual(reorderedTransfer.routes.map(route => route.id), [insideRange.id, outsideRange.id]);
  assert.deepEqual((await resActor(dateRange)).data.map(res => res.id), [earlierTransfer.id, datedTransfer.id]);

  // A flight departure belongs to departures, never precedes the pickup and leaves the price alone.
  const flightDeparture = '2030-01-15T18:00:00-04:00';
  for (const route of [
    { ...arrival, flight_departure_at: flightDeparture }, { ...local, flight_departure_at: flightDeparture },
    { ...interport, flight_departure_at: flightDeparture }, { ...departure, flight_departure_at: '2030-01-15T14:29:59-04:00' },
    { ...departure, flight_departure_at: '2030-01-15T18:00:00' }, { ...departure, flight_departure_at: 18 },
  ]) {
    await resActor(base, 'POST', cmd(basePayload({ routes: [route] })), 422);
  }
  const plainDeparture = (await resActor(base, 'POST', cmd(basePayload({ routes: [departure] })))).data;
  assert.equal(plainDeparture.routes[0].flight_departure_at, null);
  const flightBody = patchPayload(plainDeparture);
  flightBody.routes[0].flight_departure_at = flightDeparture;
  const flying = (await resActor(`${base}/${plainDeparture.id}`, 'PATCH', cmd(flightBody, 1))).data;
  assert.equal(flying.routes[0].flight_departure_at, flightDeparture);
  assert.deepEqual([flying.routes[0].rate, flying.routes[0].total], [plainDeparture.routes[0].rate, plainDeparture.routes[0].total]);
  const staleClient = patchPayload(flying);
  delete staleClient.routes[0].flight_departure_at;
  await resActor(`${base}/${flying.id}`, 'PATCH', cmd(staleClient, 2), 422);

  const multiBody = cmd(basePayload({ routes: [arrival, local, departure, interport] }));
  const multi = (await resActor(base, 'POST', multiBody)).data;
  assert.deepEqual((await resActor(base, 'POST', multiBody)).data, multi);
  assert.deepEqual(multi.routes.map(route => route.kind), ['arrival', 'local', 'departure', 'interport']);
  assert.equal(multi.routes[0].adults, null);
  assert.equal(multi.routes[0].effective.adults, multi.adults);
  assert.equal(multi.routes[0].total, '901.00');
  assert.equal(multi.routes[2].total, '1351.50');
  assert.deepEqual(multi.routes[2].effective, { lead_name: departure.lead_name, adults: 3, children: 0, infants: 0 });
  // The voucher names the travelers of a route only when they differ from the header, on screen and on paper.
  const multiVoucherPath = `${base}/${multi.id}/voucher`;
  const travelers = (await resActor(multiVoucherPath)).data.routes.map(({ lead_name, passengers }) => ({ lead_name, passengers }));
  const unchanged = { lead_name: null, passengers: null };
  assert.deepEqual(travelers, [unchanged, unchanged, { lead_name: departure.lead_name, passengers: { adults: 3, children: 0, infants: 0 } }, unchanged]);
  const multiIssue = (await resActor(`${multiVoucherPath}/issues`, 'POST', cmd({}, multi.revision))).data;
  const multiPrinted = pdfText((await resActor(`${multiVoucherPath}/issues/${multiIssue.id}/pdf`)).pdf);
  assert.equal(multiPrinted.split(departure.lead_name).length, 2);
  assert.ok(multiPrinted.includes('3 adultos') && multiPrinted.includes('2 adultos'));
  assert.doesNotMatch(multiPrinted, /901\.00|1351\.50|USD|INTERNAL-SENTINEL-DO-NOT-PRINT/);
  assert.equal(multi.routes[1].rate_status, 'pending');
  assert.equal(multi.routes[3].rate_status, 'pending');

  const keptMulti = (await resActor(base + '/' + multi.id, 'PATCH', cmd(
    patchPayload(multi, { holder_name: 'Nuevo titular sintético' }), multi.revision,
  ))).data;
  assert.equal(keptMulti.holder_name, 'Nuevo titular sintético');
  for (const index of [1, 3]) {
    assert.equal(keptMulti.routes[index].id, multi.routes[index].id);
    assert.equal(keptMulti.routes[index].rate_status, 'pending');
  }
  const movedBody = patchPayload(keptMulti);
  movedBody.routes[1] = {
    ...movedBody.routes[1], scheduled_at: '2030-01-16T14:30:00Z', rate: pendingChoice,
  };
  await admin('/catalog/places/' + unzonedLodging, 'PATCH', cmd({
    name: 'Lodging unavailable', type: 'lodging', active: false,
  }, 1));
  const moved = (await resActor(base + '/' + multi.id, 'PATCH', cmd(movedBody, keptMulti.revision))).data;
  assert.equal(moved.routes[1].business_date, '2030-01-16');
  const changedPlace = patchPayload(moved);
  changedPlace.routes[0] = { ...changedPlace.routes[0], origin_id: inactiveAirport, rate: pendingChoice };
  await resActor(base + '/' + multi.id, 'PATCH', cmd(changedPlace, moved.revision), 422);

  const [keptArrival, keptLocal, keptDeparture] = patchPayload(moved).routes;
  const revisedBody = patchPayload(moved, {
    adults: 4,
    routes: [
      keptDeparture,
      { ...keptLocal, destination_id: poi, rate: pendingChoice },
      { ...keptArrival, id: undefined, destination_id: poi, rate: pendingChoice },
    ],
  });
  await resActor(base + '/' + multi.id, 'PATCH', cmd({
    ...revisedBody, routes: [{ ...keptDeparture, id: b2bRes.routes[0].id }],
  }, moved.revision), 422);
  await resActor(base + '/' + multi.id, 'PATCH', cmd({
    ...revisedBody, routes: [keptDeparture, keptDeparture],
  }, moved.revision), 422);
  const editedMulti = (await resActor(base + '/' + multi.id, 'PATCH', cmd(revisedBody, moved.revision))).data;
  assert.deepEqual(editedMulti.routes.slice(0, 2).map(route => route.id), [multi.routes[2].id, multi.routes[1].id]);
  assert.equal(editedMulti.routes[0].total, '1351.50');
  assert.equal(editedMulti.routes[2].kind, 'arrival');
  assert.equal(editedMulti.routes[2].effective.adults, 4);
  const [revisionEvent] = (await resActor(base + '/' + multi.id + '/history')).data;
  assert.deepEqual(revisionEvent.before.routes.map(route => route.id), multi.routes.map(route => route.id));
  assert.deepEqual(revisionEvent.after.routes.map(route => route.id), editedMulti.routes.map(route => route.id));

  fixture('clear-limits');

  // Restore over HTTP: multi-route transfer, source checks, idempotent replay, suspended, inactive place & rate_changed.
  const expectConflict = async (path, method, body, code) => {
    const { error } = await resActor(path, method, body, 409);
    assert.equal(error.code, code);
    assert.ok(error.message.length > 20, `${code} has its own message`);
  };
  for (const badBody of [
    cmd({ source_revision: 0 }, editedMulti.revision),
    cmd({ source_revision: 'one' }, editedMulti.revision),
    cmd({ source_revision: 1, reason: '   ' }, editedMulti.revision),
    cmd({ source_revision: 1, reason: 'x'.repeat(501) }, editedMulti.revision),
    cmd({ source_revision: 1, reason: 'nul\u0000' }, editedMulti.revision),
    cmd({ source_revision: 1, reason: 7 }, editedMulti.revision),
  ]) {
    assert.equal((await resActor(`${base}/${multi.id}/restore`, 'POST', badBody, 422)).error.code, 'validation_failed');
  }
  await branchActor(`${base}/${multi.id}/restore`, 'POST', cmd({ source_revision: 1 }, editedMulti.revision), 404);
  await expectConflict(`${base}/${multi.id}/restore`, 'POST', cmd({ source_revision: editedMulti.revision }, editedMulti.revision), 'invalid_restore_source');
  await expectConflict(`${base}/${multi.id}/restore`, 'POST', cmd({ source_revision: 99 }, editedMulti.revision), 'invalid_restore_source');
  await expectConflict(`${base}/${multi.id}/restore`, 'POST', cmd({ source_revision: 1 }, 1), 'conflict');
  await resActor(`${base}/${multi.id}/restore`, 'POST', cmd({ source_revision: 1 }, editedMulti.revision), 422);

  await admin('/catalog/places/' + unzonedLodging, 'PATCH', cmd({ name: 'Unzoned Restored', type: 'lodging', active: true }, 2));
  const restoreMultiCmd = cmd({ source_revision: 1, reason: 'RESTORE-INTERNAL-SENTINEL' }, editedMulti.revision);
  const restoredMulti = (await resActor(`${base}/${multi.id}/restore`, 'POST', restoreMultiCmd)).data;
  assert.equal(restoredMulti.revision, editedMulti.revision + 1);
  assert.equal(restoredMulti.holder_name, multi.holder_name);
  assert.equal(restoredMulti.routes.length, 4);
  assert.notEqual(restoredMulti.routes[0].id, multi.routes[0].id);
  assert.notEqual(restoredMulti.routes[0].id, editedMulti.routes[2].id);
  assert.equal(restoredMulti.routes[1].id, multi.routes[1].id);
  assert.equal(restoredMulti.routes[2].id, multi.routes[2].id);
  assert.notEqual(restoredMulti.routes[3].id, multi.routes[3].id);
  assert.deepEqual((await resActor(`${base}/${multi.id}/restore`, 'POST', restoreMultiCmd)).data, restoredMulti);
  await expectConflict(`${base}/${multi.id}/restore`, 'POST', { ...restoreMultiCmd, reason: 'Otro motivo' }, 'conflict');
  await expectConflict(`${base}/${multi.id}`, 'PATCH', {
    ...patchPayload(restoredMulti),
    operation_id: restoreMultiCmd.operation_id,
    expected_revision: editedMulti.revision,
  }, 'conflict');
  const multiHistory = (await resActor(`${base}/${multi.id}/history`)).data;
  assert.equal(multiHistory[0].restored_from_revision, 1);
  assert.equal(multiHistory[0].reason, 'RESTORE-INTERNAL-SENTINEL');
  const multiVoucher = (await resActor(`${base}/${multi.id}/voucher`)).data;
  assert.doesNotMatch(JSON.stringify(multiVoucher), /RESTORE-INTERNAL-SENTINEL/);

  const suspendedMulti = (await resActor(`${base}/${multi.id}/suspend`, 'POST', cmd({ reason: 'Pausa temporal' }, restoredMulti.revision))).data;
  const restoredSuspended = (await resActor(`${base}/${multi.id}/restore`, 'POST', cmd({ source_revision: 4 }, suspendedMulti.revision))).data;
  assert.equal(restoredSuspended.status, 'suspended');
  assert.equal(restoredSuspended.status_reason, 'Pausa temporal');
  assert.equal(restoredSuspended.holder_name, editedMulti.holder_name);

  await admin(`/catalog/places/${airport}`, 'PATCH', cmd({ name: 'Punta Cana Res Airport', type: 'airport', active: true }, 2));
  await expectConflict(`${base}/${b2bRes.id}/restore`, 'POST', cmd({ source_revision: 1 }, keptInactive.revision), 'rate_changed');
  assert.equal((await resActor(`${base}/${b2bRes.id}`)).data.revision, keptInactive.revision);

  fixture('clear-limits');

  await checkCalendarAndSearch(admin, resActor, branchActor,
    path => branchBClient.request(path, 'GET', undefined, 200, { 'X-Apollo-Membership': branchBMembership }), reorderedTransfer);

  fixture('clear-limits');

  await checkOperationalStatusEndpoint(admin, resActor, branchActor, branchBClient, branchBMembership, { airport, lodging, serviceRate });

  fixture('clear-limits');

  await checkExcursionReservations(admin, resActor, branchActor, lodging);

  fixture('clear-limits');

  await checkExcursionPricing(admin, resActor, actors.operations, { agency: agencyUnused, seaport, lodging, personRate });

  fixture('clear-limits');

  await checkVoucherSettings(actors, b2bRes);

  console.log('Apollo reservations HTTP, pricing, branch scope and voucher verified');
}

/** A 48 x 24 PNG of one synthetic color. */
function syntheticPng() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, check]);
  };
  const header = Buffer.from([0, 0, 0, 48, 0, 0, 0, 24, 8, 2, 0, 0, 0]);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(48 * 3, Buffer.from([20, 80, 120]))]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array(24).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

/** Only an administrator of the whole operator sees and changes what vouchers print. */
async function checkVoucherSettings(actors, reservation) {
  const { administrator: admin, reservations: resActor } = actors;
  const initial = (await admin(settingsPath)).data;
  assert.deepEqual([initial.revision, initial.saved_at, initial.logo, initial.company.trade_name], [0, null, null, 'Agencia de Ejemplo']);
  assert.deepEqual(await admin(settingsPath + '/history'), { data: [], page: 1, has_more: false });
  const { company, instructions } = initial;
  const save = (fields = {}, revision = 0) => cmd({ company, instructions, logo: { action: 'keep' }, ...fields }, revision);

  for (const profile of ['reservations', 'operations', 'sales', 'finance', 'support-enrolled', 'mfa-admin-branch']) {
    for (const [path, method, body] of [[settingsPath], [settingsPath + '/history'], [settingsPath, 'POST', save()], [settingsPath, 'POST', { invalid: true }]]) {
      assert.equal((await actors[profile](path, method, body, 403)).error.code, 'access_denied', `${profile} never manages the voucher settings`);
    }
  }
  assert.equal((await admin(settingsPath)).data.revision, 0);

  const issues = `${base}/${reservation.id}/voucher/issues`;
  const current = (await resActor(`${base}/${reservation.id}`)).data.revision;
  const beforeCommand = cmd({}, current);
  const before = (await resActor(issues, 'POST', beforeCommand)).data;
  const beforePdf = (await resActor(`${issues}/${before.id}/pdf`)).pdf;

  const png = syntheticPng();
  for (const [fields, field] of [
    [{ company: { ...company, trade_name: '' } }, 'company.trade_name'], [{ company: { ...company, email: 'sin-arroba' } }, 'company.email'],
    [{ company: { ...company, phone: 5 } }, 'company.phone'],
    [{ instructions: { ...instructions, excursion: [] } }, 'instructions.excursion'], [{ instructions: { ...instructions, transfer: ['Hola {nombre}'] } }, 'instructions.transfer'],
    [{ logo: { action: 'replace', content: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64') } }, 'logo'],
    [{ logo: { action: 'replace', content: 'no es base64' } }, 'logo'],
  ]) assert.equal((await admin(settingsPath, 'POST', save(fields), 422)).error.field, field);
  for (const invalid of [{ ...save(), extra: true }, save({ logo: { action: 'replace' } }), save({ logo: { action: 'keep', content: 'QQ==' } }), save({ logo: null }),
    save({ company: { ...company, color: 'red' } }), save({}, -1), { ...save(), operation_id: 'x' }]) await admin(settingsPath, 'POST', invalid, 422);

  // The declared name or type of the file is not even part of the request, and what follows the image is lost.
  const command = save({ company: { ...company, trade_name: 'Marca Sintética HTTP' }, instructions: { ...instructions, transfer: ['Llame al {phone}.', 'Segunda indicación'] },
    logo: { action: 'replace', content: Buffer.concat([png, Buffer.from('PRIVATE-PAYLOAD')]).toString('base64') } });
  const saved = (await admin(settingsPath, 'POST', command)).data;
  assert.deepEqual([saved.revision, saved.company.trade_name, saved.instructions.transfer[0]], [1, 'Marca Sintética HTTP', 'Llame al {phone}.']);
  const logo = Buffer.from(saved.logo, 'base64');
  assert.ok(logo.subarray(0, 8).equals(png.subarray(0, 8)) && !logo.includes('PRIVATE-PAYLOAD'));
  assert.deepEqual((await admin(settingsPath, 'POST', command)).data, saved);
  assert.deepEqual((await admin(settingsPath)).data, saved);
  for (const conflict of [{ ...command, logo: { action: 'remove' } }, save()]) {
    assert.equal((await admin(settingsPath, 'POST', conflict, 409)).error.code, 'conflict');
  }

  const after = (await resActor(issues, 'POST', cmd({}, current))).data;
  assert.notEqual(after.id, before.id);
  const printed = pdfText((await resActor(`${issues}/${after.id}/pdf`)).pdf).replace(/\s+/g, '');
  for (const text of ['MarcaSintéticaHTTP', `Llameal${company.phone}.`, 'Segundaindicación']) assert.ok(printed.includes(text), `The PDF must print ${text}`);
  assert.deepEqual((await resActor(issues, 'POST', beforeCommand)).data, before, 'A repeated request keeps its issue after the settings change');
  assert.ok((await resActor(`${issues}/${before.id}/pdf`)).pdf.equals(beforePdf));

  // A photo of several megabytes is within the limits of the request.
  const large = Buffer.concat([png, Buffer.alloc(4_900_000)]).toString('base64');
  assert.equal((await admin(settingsPath, 'POST', save({ logo: { action: 'replace', content: large } }, 1))).data.revision, 2);
  assert.equal((await admin(settingsPath, 'POST', save({ logo: { action: 'remove' } }, 2))).data.logo, null);
  const history = await admin(settingsPath + '/history');
  assert.deepEqual(history.data.map(change => [change.after.revision, change.actor_name, change.after.logo_fingerprint === null]),
    [[3, 'Synthetic session user', true], [2, 'Synthetic session user', false], [1, 'Synthetic session user', false]]);
  assert.equal(history.data[2].before, null);
}

async function checkExcursionReservations(admin, resActor, branchActor, lodging) {
  const supplier = async name => (await admin('/parties/suppliers', 'POST', cmd({
    active: true, services: ['excursion'], partner: { name },
  }))).data.id;
  const firstSupplier = await supplier('Excursion reservation supplier A');
  const secondSupplier = await supplier('Excursion reservation supplier B');
  const unassignedSupplier = await supplier('Excursion reservation supplier C');
  const setup = {
    name: 'Synthetic excursion reservation', active: true, description: null, duration_minutes: 120,
    transport_included: true, children_allowed: false, infants_allowed: false,
    min_passengers: 2, max_passengers: 4, weekdays: [3], seasons: [], closed_dates: ['2031-01-08'],
    shifts: [
      { name: 'Morning', departure_time: '08:00', active: true },
      { name: 'Closed', departure_time: '12:00', active: false },
    ],
    supplier_ids: [firstSupplier, secondSupplier],
  };
  const excursionBase = '/excursions';
  const product = (await admin(excursionBase, 'POST', cmd(setup))).data;
  const other = (await admin(excursionBase, 'POST', cmd({ ...setup, name: 'Other synthetic excursion' }))).data;
  await admin('/rates/supplier-excursions', 'POST', cmd(agreedExcursion(firstSupplier, product.id, '2031-01-01')));
  const [shift, closedShift] = product.shifts;
  const pickupPath = excursionBase + '/' + product.id + '/pickups';
  const pickup = (location, pickup_time, options = {}) => admin(pickupPath, 'POST', cmd({
    place_id: lodging, location, pickup_time, active: true, ...options,
  }));
  await pickup('Default lobby', '07:00');
  await pickup('Shift lobby', '07:15', { shift_id: shift.id });
  await pickup('Supplier A entrance', '07:25', {
    shift_id: shift.id, supplier_id: firstSupplier, instructions: 'Wait outside the entrance.',
  });
  await pickup('Supplier B lobby', '07:35', { supplier_id: secondSupplier });
  const excursion = {
    excursion_id: product.id, service_date: '2031-01-01', shift_id: shift.id, lodging_id: lodging,
    supplier_id: firstSupplier, pickup: { time: '07:10', location: null },
    details: 'PRIVATE DETAILS SENTINEL', rate: { choice: 'pending' },
  };
  const header = {
    holder_name: 'Synthetic excursion passenger', email: 'excursion@example.invalid', phone: null,
    adults: 2, children: 0, infants: 0, members: [], language: null, public_notes: 'Bring water.',
    internal_notes: 'PRIVATE NOTES SENTINEL', source: 'office',
  };
  const payload = { ...header, type: 'excursion', excursion };
  const create = (overrides, status) => resActor(base, 'POST', cmd({ ...payload, ...overrides }), status);
  for (const overrides of [
    { excursion: { ...excursion, service_date: '2031-01-02' } },
    { excursion: { ...excursion, service_date: '2031-01-08' } },
    { children: 1 }, { adults: 1 }, { adults: 5 },
  ]) {
    assert.equal((await create(overrides, 409)).error.code, 'excursion_unavailable');
  }
  for (const shift_id of [closedShift.id, other.shifts[0].id]) {
    assert.equal((await create({ excursion: { ...excursion, shift_id } }, 422)).error.field, 'excursion.shift_id');
  }
  assert.equal((await create({ email: null }, 422)).error.field, 'email');
  assert.equal((await create({ excursion: { ...excursion, supplier_id: unassignedSupplier } }, 422)).error.field, 'excursion.supplier_id');
  await create({ routes: [] }, 422);
  await create({ excursion: { ...excursion, pickup: { time: null, location: {} } } }, 422);
  await create({ excursion: { ...excursion, rate: { choice: 'keep' } } }, 422);
  await resActor(base, 'POST', cmd({ ...payload, type: undefined }), 422);
  assert.equal((await create({ excursion: { ...excursion, supplier_id: secondSupplier } }, 409)).error.code, 'supplier_rate_reason_required');
  const manualPickupIds = [];
  for (const [time, location, pending] of [
    ['07:10', 'Manual meeting point', false],
    ['07:10', null, true],
    [null, 'Manual meeting point', true],
    [null, null, true],
  ]) {
    const pickup = { time, location };
    const created = (await create({ excursion: {
      ...excursion, lodging_id: null, pickup, supplier_id: secondSupplier, supplier_reason: 'PRIVATE REASON SENTINEL',
    } }, 200)).data;
    manualPickupIds.push(created.id);
    const detail = (await resActor(base + '/' + created.id)).data;
    for (const reservation of [created, detail]) {
      assert.doesNotMatch(JSON.stringify(reservation), /supplier_reason|PRIVATE REASON SENTINEL/);
      assert.equal(reservation.excursion.pickup.configuration_id, null);
      assert.equal(reservation.excursion.pickup.pending, pending);
      assert.equal(reservation.excursion.pickup.time, time);
      assert.equal(reservation.excursion.pickup.location, location);
    }
    const voucher = (await resActor(base + '/' + created.id + '/voucher')).data;
    assert.doesNotMatch(JSON.stringify(voucher), /supplier_reason|PRIVATE REASON SENTINEL/);
    assert.deepEqual(voucher.excursion.pickup, { ...pickup, zone_name: null, instructions: null, pending });
  }

  const operation = cmd(payload);
  const saved = (await resActor(base, 'POST', operation)).data;
  assert.deepEqual((await resActor(base, 'POST', operation)).data, saved);
  assert.equal(saved.type, 'excursion');
  assert.ok(!Object.hasOwn(saved, 'routes'));
  assert.equal(saved.excursion.excursion_name, setup.name);
  assert.equal(saved.excursion.shift_name, shift.name);
  assert.equal(saved.excursion.shift_time, shift.departure_time);
  assert.equal(saved.excursion.pickup.time, '07:10');
  assert.equal(saved.excursion.pickup.time_overridden, true);
  assert.equal(saved.excursion.pickup.location, 'Supplier A entrance');
  assert.equal(saved.excursion.rate_status, 'pending');
  assert.equal(saved.excursion.total, null);
  const { data: rows } = await resActor(base + '?type=excursion&date_from=2031-01-01&date_to=2031-01-01&rate_status=pending');
  assert.deepEqual(rows.map(row => row.id), [...manualPickupIds, saved.id].sort());
  assert.deepEqual((await resActor(base + '?type=excursion&date_from=2031-01-02')).data, []);
  await branchActor(base + '/' + saved.id, 'GET', undefined, 404);
  const path = base + '/' + saved.id;
  const voucher = (await resActor(path + '/voucher')).data;
  assert.deepEqual(voucher.excursion, {
    excursion_name: setup.name, service_date: '2031-01-01', shift_name: shift.name, shift_time: shift.departure_time,
    pickup: { time: '07:10', location: 'Supplier A entrance', zone_name: voucher.excursion.pickup.zone_name, instructions: 'Wait outside the entrance.', pending: false },
    seller: { representative_name: voucher.excursion.seller.representative_name, ticket_number: null },
  });
  assert.equal(voucher.public_notes, header.public_notes);
  const issue = (await resActor(path + '/voucher/issues', 'POST', cmd({}, voucher.revision))).data;
  const printed = pdfText((await resActor(`${path}/voucher/issues/${issue.id}/pdf`)).pdf);
  for (const text of ['Reserva de Excursión', setup.name, 'Supplier A entrance', 'Wait outside the entrance.']) assert.ok(printed.includes(text), `The PDF must print ${text}`);
  for (const text of [JSON.stringify(voucher), printed]) {
    assert.doesNotMatch(text, /supplier_id|Excursion reservation supplier|PRIVATE (NOTES|DETAILS|REASON) SENTINEL/);
  }

  const change = cmd({ ...payload, excursion: { ...excursion, supplier_id: secondSupplier } }, 1);
  const changed = (await resActor(path, 'PATCH', change)).data;
  assert.equal(changed.excursion.pickup.time, '07:10');
  assert.equal(changed.excursion.pickup.location, 'Supplier B lobby');
  assert.deepEqual((await resActor(path, 'PATCH', change)).data, changed);
  assert.equal((await resActor(path, 'PATCH', { ...change, operation_id: randomUUID() }, 409)).error.code, 'conflict');
  assert.equal((await resActor(path, 'PATCH', cmd({ ...header, type: 'transfer', routes: [{
    id: randomUUID(), origin_id: randomUUID(), destination_id: lodging, scheduled_at: '2031-01-01T12:00:00-04:00',
    mode: 'private', flight: null, lead_name: null, adults: null, children: null, infants: null,
    rate: { choice: 'pending' },
  }] }, 2), 422)).error.field, 'type');

  // Lifecycle over HTTP with an excursion, which has no operational services yet.
  const life = (await resActor(base, 'POST', cmd(payload))).data;
  const lifePath = base + '/' + life.id;
  assert.equal(life.status, 'active');
  assert.equal(life.status_reason, null);
  for (const reason of ['   ', 'x'.repeat(501), 'nul\u0000', 7]) {
    assert.equal((await resActor(lifePath + '/suspend', 'POST', cmd({ reason }, 1), 422)).error.code, 'validation_failed');
    await resActor(lifePath + '/cancel', 'POST', cmd({ reason }, 1), 422);
  }
  await resActor(lifePath + '/cancel', 'POST', cmd({}, 1), 422);
  await resActor(lifePath + '/cancel', 'POST', cmd({ reason: null }, 1), 422);
  await resActor(lifePath + '/suspend', 'POST', cmd({ status: 'cancelled' }, 1), 422);
  await resActor(base + '?status=paused', 'GET', undefined, 422);
  const refusal = async (path, method, body, code) => {
    const { error } = await resActor(path, method, body, 409);
    assert.equal(error.code, code);
    assert.ok(error.message.length > 20, `${code} has its own message`);
  };
  await refusal(lifePath + '/reactivate', 'POST', cmd(payload, 1), 'invalid_status_change');
  const suspension = cmd({ reason: 'PRIVATE STATUS SENTINEL' }, 1);
  const suspended = (await resActor(lifePath + '/suspend', 'POST', suspension)).data;
  assert.deepEqual(suspended, { ...life, status: 'suspended', status_reason: suspension.reason, revision: 2 });
  assert.deepEqual((await resActor(lifePath + '/suspend', 'POST', suspension)).data, suspended);
  await refusal(lifePath + '/suspend', 'POST', { ...suspension, reason: 'Otro' }, 'conflict');
  await refusal(lifePath + '/suspend', 'POST', cmd({}, 1), 'conflict');
  await refusal(lifePath + '/suspend', 'POST', cmd({}, 2), 'invalid_status_change');
  assert.ok((await resActor(base + '?status=suspended&date_from=2031-01-01&date_to=2031-01-01')).data.some(row => row.id === life.id));
  assert.ok(!(await resActor(base + '?status=active&type=excursion&date_from=2031-01-01&date_to=2031-01-01')).data.some(row => row.id === life.id));
  assert.ok((await resActor(base + '?type=excursion&date_from=2031-01-01&date_to=2031-01-01')).data.some(row => row.id === life.id && row.status === 'suspended'));
  for (const [action, body] of [['suspend', {}], ['cancel', { reason: 'Motivo' }], ['reactivate', payload]]) {
    await branchActor(`${lifePath}/${action}`, 'POST', cmd(body, 2), 404);
  }
  const suspendedVoucher = (await resActor(lifePath + '/voucher')).data;
  assert.equal(suspendedVoucher.status, 'suspended');
  assert.doesNotMatch(JSON.stringify(suspendedVoucher), /PRIVATE STATUS SENTINEL|status_reason/);
  await refusal(lifePath + '/voucher/issues', 'POST', cmd({}, 2), 'voucher_unavailable');
  assert.equal((await resActor(lifePath + '/history')).data[0].after.status_reason, suspension.reason);
  await refusal(lifePath + '/reactivate', 'POST', cmd(payload, 2), 'reschedule_required');
  await refusal(lifePath + '/reactivate', 'POST', cmd({ ...payload, excursion: { ...excursion, service_date: '2020-01-01' } }, 2), 'service_date_past');
  assert.deepEqual((await resActor(lifePath)).data, suspended);
  const cancellation = cmd({ reason: 'Solicitud del cliente' }, 2);
  const cancelled = (await resActor(lifePath + '/cancel', 'POST', cancellation)).data;
  assert.equal(cancelled.status, 'cancelled');
  assert.deepEqual((await resActor(lifePath + '/cancel', 'POST', cancellation)).data, cancelled);
  for (const [path, method, body] of [
    [lifePath + '/suspend', 'POST', cmd({}, 3)], [lifePath + '/cancel', 'POST', cmd({ reason: 'Otra' }, 3)],
    [lifePath + '/reactivate', 'POST', cmd(payload, 3)], [lifePath, 'PATCH', cmd(payload, 3)],
  ]) await refusal(path, method, body, 'reservation_cancelled');
  assert.equal((await resActor(lifePath + '/voucher')).data.status, 'cancelled');

  await admin(excursionBase + '/' + product.id, 'PATCH', cmd({
    ...setup, active: false, shifts: setup.shifts.map((item, index) => ({ ...item, id: product.shifts[index].id })),
  }, 1));
  const { supplier_id: _omitted, ...keepSupplier } = excursion;
  const afterNotes = (await resActor(path, 'PATCH', cmd({
    ...payload, internal_notes: 'Updated while inactive', excursion: keepSupplier,
  }, 2))).data;
  assert.equal(afterNotes.excursion.supplier_id, secondSupplier);
  assert.deepEqual(afterNotes.excursion.pickup, changed.excursion.pickup);
  assert.equal((await resActor(path, 'PATCH', cmd({ ...payload, adults: 3, excursion: keepSupplier }, 3), 409)).error.code,
    'excursion_unavailable');
  const revisions = (await resActor(path + '/history')).data;
  assert.deepEqual(revisions.map(event => event.after.excursion.supplier_id), [secondSupplier, secondSupplier, firstSupplier]);

  // Cancelled reservation & excursion restore over HTTP.
  await refusal(`${lifePath}/restore`, 'POST', cmd({ source_revision: 1 }, 3), 'reservation_cancelled');
  await refusal(`${path}/restore`, 'POST', cmd({ source_revision: 1 }, afterNotes.revision), 'excursion_unavailable');
  await admin(excursionBase + '/' + product.id, 'PATCH', cmd({
    ...setup, active: true, shifts: setup.shifts.map((item, index) => ({ ...item, id: product.shifts[index].id })),
  }, 2));
  const restoredExcursion = (await resActor(`${path}/restore`, 'POST', cmd({ source_revision: 1, reason: 'EXCURSION-RESTORE-REASON' }, afterNotes.revision))).data;
  assert.equal(restoredExcursion.revision, afterNotes.revision + 1);
  assert.equal(restoredExcursion.excursion.supplier_id, firstSupplier);
  assert.equal(restoredExcursion.excursion.pickup.time, '07:10');
  assert.equal(restoredExcursion.excursion.pickup.time_overridden, true);
  assert.equal((await resActor(`${path}/history`)).data[0].restored_from_revision, 1);
  assert.doesNotMatch(JSON.stringify((await resActor(`${path}/voucher`)).data), /EXCURSION-RESTORE-REASON/);
}

async function checkExcursionPricing(admin, resActor, operations, { agency, seaport, lodging, personRate }) {
  const product = (await admin('/excursions', 'POST', cmd({
    name: 'Synthetic priced excursion', active: true, description: null, duration_minutes: 120, transport_included: false,
    children_allowed: true, infants_allowed: true, min_passengers: 1, max_passengers: 30, weekdays: [1, 2, 3, 4, 5, 6, 7], seasons: [], closed_dates: [],
    shifts: [{ name: 'Morning', departure_time: '08:00', active: true }], supplier_ids: [],
  }))).data;
  const [shift] = product.shifts;
  const terms = {
    excursion_id: product.id, shift_id: null, agency_id: null, charge_unit: 'person', currency: 'USD', amount: '80.00',
    child_amount: '40.00', infant_amount: null, max_passengers: null, unit_name: null, unit_capacity: null,
    starts_on: '2031-01-01', ends_on: null, active: true,
  };
  const rate = async (changes = {}, id = '', revision = 0) =>
    (await admin('/rates/excursions' + (id && '/' + id), id ? 'PATCH' : 'POST', cmd({ ...terms, ...changes }, revision))).data;
  const choose = ({ id, revision }, extra = {}) => ({ choice: 'authorized', id, revision, ...extra });
  const body = (choice, { excursion, ...header } = {}) => ({
    type: 'excursion', holder_name: 'Synthetic priced passenger', email: 'priced@example.invalid', phone: null, adults: 2, children: 0, infants: 0,
    members: [], language: null, public_notes: null, internal_notes: null, source: 'office', ...header,
    excursion: {
      excursion_id: product.id, service_date: '2031-02-03', shift_id: shift.id, lodging_id: null, details: null,
      pickup: { time: null, location: null }, rate: choice, ...excursion,
    },
  });
  const book = async (choice, changes) => (await resActor(base, 'POST', cmd(body(choice, changes)))).data;
  const refused = async (choice, code, changes, path = base, method = 'POST', revision = 0) =>
    assert.equal((await resActor(path, method, cmd(body(choice, changes), revision), 409)).error.code, code);

  const waiting = await book({ choice: 'pending' });
  assert.equal(waiting.excursion.total_status, 'rate_pending');
  assert.deepEqual([waiting.excursion.rate, waiting.excursion.lines, waiting.excursion.total], [null, [], null]);
  const person = await rate();
  await refused({ choice: 'pending' }, 'rate_available');
  await refused(choose({ ...person, revision: 2 }), 'rate_changed');
  await refused(choose({ ...person, id: randomUUID() }), 'rate_changed');
  await refused(choose(person), 'rate_changed', { excursion: { service_date: '2030-12-31' } });
  for (const bad of [{}, { choice: 'authorized' }, { choice: 'pending', id: person.id }, choose(person, { units: 0 }), choose(person, { units: 1.5 }),
    choose(person, { units: 2998 }), choose(person, { units: null }), choose(person, { amount: '1.00' })]) {
    await resActor(base, 'POST', cmd(body(bad)), 422);
  }

  const command = cmd(body(choose(person), { children: 1 }));
  const priced = (await resActor(base, 'POST', command)).data;
  assert.equal(priced.excursion.total, '200.00');
  assert.equal(priced.excursion.total_status, 'calculated');
  assert.deepEqual(priced.excursion.lines, [
    { concept: 'adult', quantity: 2, unit_amount: '80.00', subtotal: '160.00' }, { concept: 'child', quantity: 1, unit_amount: '40.00', subtotal: '40.00' },
  ]);
  assert.deepEqual((await resActor(base, 'POST', command)).data, priced);
  const path = `${base}/${priced.id}`;
  assert.deepEqual((await resActor(path)).data, priced);
  await operations(path, 'GET', undefined, 403);
  await operations(base, 'POST', command, 403);
  assert.doesNotMatch(JSON.stringify(await operations('/operations/services?date=2031-02-03')), /200\.00|80\.00|rate_|amount|currency/);
  assert.doesNotMatch(JSON.stringify((await resActor(path + '/voucher')).data), /200\.00|80\.00|rate|amount|currency/);
  const infants = await book(choose(person), { infants: 1 });
  assert.equal(infants.excursion.rate_status, 'authorized');
  assert.equal(infants.excursion.total, null);
  assert.equal(infants.excursion.total_status, 'rule_pending');

  const tray = async status => (await resActor(`${base}?type=excursion&date_from=2031-02-03&date_to=2031-02-03&rate_status=${status}`)).data.map(row => row.id);
  assert.deepEqual(await tray('pending'), [waiting.id]);
  assert.deepEqual(await tray('authorized'), [priced.id, infants.id].sort());
  const day = (await resActor(base + '/calendar/2031-02-03')).data;
  assert.equal(day.find(entry => entry.reservation_id === waiting.id).rate_status, 'pending');
  assert.equal(day.find(entry => entry.reservation_id === priced.id).rate_status, 'authorized');

  // The rate changes afterwards: keep preserves the price and a new choice needs the current revision.
  const raised = await rate({ amount: '90.00', infant_amount: '0.00' }, person.id, 1);
  const kept = (await resActor(path, 'PATCH', cmd(body({ choice: 'keep' }, { children: 1, holder_name: 'Edited passenger' }), 1))).data;
  assert.deepEqual(kept.excursion, priced.excursion);
  await refused({ choice: 'keep' }, 'conflict', { children: 1 }, path, 'PATCH', 1);
  await refused({ choice: 'keep' }, 'rate_selection_required', { children: 2 }, path, 'PATCH', 2);
  await refused({ choice: 'keep' }, 'rate_selection_required', { children: 1, source: 'agency', agency_id: agency, contact_id: null }, path, 'PATCH', 2);
  await refused(choose(person), 'rate_changed', { children: 1 }, path, 'PATCH', 2);
  assert.equal((await resActor(path + '/restore', 'POST', cmd({ source_revision: 1 }, 2), 409)).error.code, 'rate_changed');
  assert.equal((await book(choose(raised), { adults: 0, infants: 2 })).excursion.total, '0.00');
  const history = (await resActor(path + '/history')).data;
  assert.equal(history[0].before.excursion.total, '200.00');

  const group = await rate({ charge_unit: 'group', amount: '500.00', child_amount: null, max_passengers: 4 });
  assert.equal((await book(choose(group), { adults: 4 })).excursion.total, '500.00');
  await refused(choose(group), 'rate_changed', { adults: 5 });
  const unit = await rate({ charge_unit: 'unit', amount: '75.50', child_amount: null, unit_name: 'Buggy', unit_capacity: 2 });
  assert.equal((await book(choose(unit), { adults: 3 })).excursion.rate.units, 2);
  const more = await book(choose(unit, { units: 3 }), { adults: 3 });
  assert.equal(more.excursion.rate.units, 3);
  assert.equal(more.excursion.total, '226.50');
  for (const [choice, adults] of [[choose(unit, { units: 1 }), 3], [choose(group, { units: 1 }), 3]]) {
    assert.equal((await resActor(base, 'POST', cmd(body(choice, { adults })), 422)).error.field, 'excursion.rate.units');
  }

  const forAgency = await rate({ agency_id: agency, amount: '60.00' });
  const buyer = { source: 'agency', agency_id: agency };
  await refused(choose(forAgency), 'rate_changed');
  await refused(choose(raised), 'rate_changed', buyer);
  assert.equal((await book(choose(forAgency), buyer)).excursion.total, '120.00');

  // Reactivation and restoration revalidate the rate.
  const morePath = `${base}/${more.id}`;
  await resActor(morePath + '/suspend', 'POST', cmd({}, 1));
  await refused({ choice: 'keep' }, 'rate_selection_required', { adults: 3, excursion: { service_date: '2031-02-04' } }, morePath + '/reactivate', 'POST', 2);
  const active = (await resActor(morePath + '/reactivate', 'POST', cmd(body(choose(unit), { adults: 3, excursion: { service_date: '2031-02-04' } }), 2))).data;
  assert.equal(active.excursion.rate.units, 2);
  assert.deepEqual((await resActor(morePath + '/restore', 'POST', cmd({ source_revision: 1 }, 3))).data.excursion, more.excursion);

  // Transfers charge the ages declared by a person rate.
  const { id, revision, ...transferTerms } = personRate;
  const aged = (await admin('/rates/transfers/' + id, 'PATCH', cmd({ ...transferTerms, child_amount: '225.25', infant_amount: '0.00' }, revision))).data;
  const transfer = (await resActor(base, 'POST', cmd({
    type: 'transfer', holder_name: 'Synthetic family', adults: 2, children: 1, infants: 1, source: 'office',
    routes: [{ origin_id: seaport, destination_id: lodging, scheduled_at: '2030-01-15T14:30:00-04:00', mode: 'shared', rate: choose(aged) }],
  }))).data;
  assert.equal(transfer.routes[0].total, '1126.25');
  assert.equal(transfer.routes[0].rate.child_amount, '225.25');
  const freeTransfer = (await resActor(base, 'POST', cmd({
    type: 'transfer', holder_name: 'Infante gratuito', adults: 0, children: 0, infants: 1, source: 'office',
    routes: [{ origin_id: seaport, destination_id: lodging, scheduled_at: '2030-01-15T15:30:00-04:00', mode: 'shared', rate: choose(aged) }],
  }))).data;
  assert.equal(freeTransfer.routes[0].total, '0.00');
  assert.equal(freeTransfer.routes[0].total_status, 'calculated');
  assert.equal((await resActor(`${base}/${freeTransfer.id}`)).data.routes[0].total, '0.00');
  await resActor(base, 'POST', cmd({
    type: 'transfer', holder_name: 'Synthetic family', adults: 2, children: 1, infants: 1, source: 'office',
    routes: [{ origin_id: seaport, destination_id: lodging, scheduled_at: '2030-01-15T14:30:00-04:00', mode: 'shared', rate: choose(aged, { units: 1 }) }],
  }), 422);
}

async function checkCalendarAndSearch(admin, resActor, branchActor, branchB, transfer) {
  const calendar = base + '/calendar';
  // Accepted routes exist on 2030-01-21 and 2030-01-22 from the multi-date transfer above.
  const range = calendar + '?date_from=2030-01-01&date_to=2030-02-11';
  const days = (await resActor(range)).data;
  assert.equal(days.length, 42);
  const count = date => days.find(day => day.date === date);
  assert.ok(count('2030-01-21').transfers >= 1 && count('2030-01-22').transfers >= 2);
  assert.deepEqual(count('2030-01-02'), { date: '2030-01-02', transfers: 0, excursions: 0, suspended: 0 });
  for (const route of transfer.routes) {
    const entries = (await resActor(`${calendar}/${route.business_date}`)).data;
    const entry = entries.find(item => item.route_id === route.id);
    assert.equal(entry.code, transfer.code);
    assert.equal(entry.time, route.scheduled_at.slice(11, 16));
    assert.equal(entry.lead_name, route.lead_name);
    assert.deepEqual(entry.operational, { mission: 'open', planning_status: 'unassigned', execution_status: 'pending' });
    assert.deepEqual(entries.map(item => item.time), entries.map(item => item.time).toSorted());
    assert.doesNotMatch(JSON.stringify(entries), /driver|vehicle|supplier|status_reason|internal_notes|amount/);
  }
  for (const query of ['', '?date_from=2030-01-01', '?date_from=2030-01-01&date_to=2030-02-12', '?date_from=2030-01-02&date_to=2030-01-01',
    '?date_from=2030-02-30&date_to=2030-03-01', '?date_from=2030-01-01&date_to=2030-01-02&page=1', '?date_from[]=2030-01-01&date_to=2030-01-02']) {
    assert.equal((await resActor(calendar + query, 'GET', undefined, 422)).error.code, 'validation_failed');
  }
  for (const path of ['/2030-02-30', '/2030-01-22?page=0', '/2030-01-22?include_cancelled=1', '/2030-01-22?branch_id=branch-b']) {
    await resActor(calendar + path, 'GET', undefined, 422);
  }

  // Branch scope and lifecycle visibility.
  const [branchRow] = (await branchActor(base)).data;
  const branchDate = branchRow.routes[0].business_date;
  assert.deepEqual((await branchActor(`${calendar}/${branchDate}`)).data.map(item => item.reservation_id), [branchRow.id]);
  assert.deepEqual((await branchB(`${calendar}/${branchDate}`)).data, []);
  const only = async actor => (await actor(`${calendar}?date_from=${branchDate}&date_to=${branchDate}`)).data;
  assert.deepEqual(await only(branchB), [{ date: branchDate, transfers: 0, excursions: 0, suspended: 0 }]);
  assert.deepEqual(await only(branchActor), [{ date: branchDate, transfers: 1, excursions: 0, suspended: 0 }]);
  await admin(`${base}/${branchRow.id}/suspend`, 'POST', cmd({ reason: 'PRIVATE STATUS SENTINEL' }, branchRow.revision));
  assert.deepEqual(await only(branchActor), [{ date: branchDate, transfers: 0, excursions: 0, suspended: 1 }]);
  const [suspended] = (await branchActor(`${calendar}/${branchDate}`)).data;
  assert.equal(suspended.status, 'suspended');
  assert.equal(suspended.operational.mission, 'withdrawn');
  await admin(`${base}/${branchRow.id}/cancel`, 'POST', cmd({ reason: 'PRIVATE STATUS SENTINEL' }, branchRow.revision + 1));
  assert.deepEqual(await only(branchActor), [{ date: branchDate, transfers: 0, excursions: 0, suspended: 0 }]);
  assert.deepEqual((await branchActor(`${calendar}/${branchDate}?include_cancelled=false`)).data, []);
  const cancelled = await branchActor(`${calendar}/${branchDate}?include_cancelled=true`);
  assert.equal(cancelled.data[0].status, 'cancelled');
  assert.doesNotMatch(JSON.stringify([suspended, cancelled]), /SENTINEL/);

  // Search criteria over HTTP.
  const search = async (criterion, text, extra = {}, actor = resActor) =>
    (await actor(`${base}?${new URLSearchParams({ search_by: criterion, search: text, ...extra })}`)).data;
  const all = await search('agency_reference', 'ag-2030');
  assert.equal(all.length, 1);
  const [agencyRow] = all;
  for (const [criterion, text, extra] of [
    ['code', agencyRow.code.toLowerCase()], ['holder', 'jose PENA'], ['origin', 'punta cana'], ['destination', 'BRISAS'],
    ['origin_destination', 'punta cana', { search_destination: 'brisas' }], ['agency', 'requerída'], ['sales_contact', 'contacto req'],
  ]) {
    const rows = await search(criterion, text, { ...extra, agency_id: agencyRow.agency_id });
    assert.ok(rows.some(row => row.id === agencyRow.id), `Search by ${criterion}`);
  }
  assert.ok((await search('sales_contact', 'synthetic session')).every(row => row.source === 'representative'));
  assert.deepEqual(await search('holder', '%%'), []);
  assert.deepEqual(await search('agency_reference', 'ag-2030', {}, branchB), []);
  for (const query of ['search=ana', 'search=', 'search_by=', 'search_by=holder', 'search_by=phone&search=ana', 'search_by=holder&search=a', 'search_by=holder&search=%20a%20',
    'search_by=holder&search=', 'search_by=origin_destination&search=ana', 'search_by=holder&search=ana&search_destination=ana', 'search_destination=ana',
    `search_by=holder&search=${'a'.repeat(161)}`, 'search_by[]=holder&search=ana', 'search_by=holder&search[]=ana']) {
    assert.equal((await resActor(`${base}?${query}`, 'GET', undefined, 422)).error.code, 'validation_failed', query);
  }
}

async function checkOperationalStatusEndpoint(admin, resActor, branchActor, branchBClient, branchBMembership, { airport, lodging }) {
  const missing = randomUUID();
  assert.equal((await resActor(`${base}/${missing}/operational-status`, 'GET', undefined, 404)).error.code, 'not_found');

  const nsDate = new Date(Date.now() - 5 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Santo_Domingo' });
  const multi = (await resActor(base, 'POST', cmd({
    type: 'transfer',
    holder_name: 'Multi Ops Holder',
    adults: 2,
    children: 0,
    infants: 0,
    source: 'office',
    routes: [
      { origin_id: airport, destination_id: lodging, scheduled_at: `${nsDate}T09:00:00-04:00`, mode: 'private', rate: { choice: 'pending' } },
      { origin_id: lodging, destination_id: airport, scheduled_at: `${nsDate}T15:00:00-04:00`, mode: 'private', rate: { choice: 'pending' } },
      { origin_id: airport, destination_id: lodging, scheduled_at: `${nsDate}T19:00:00-04:00`, mode: 'private', rate: { choice: 'pending' } },
    ],
  }))).data;
  const services = (await admin(`/operations/services?date=${nsDate}`)).data.filter(row => row.reservation_id === multi.id);
  const byRoute = new Map(services.map(row => [row.route_id, row]));
  const [r1, r2, r3] = multi.routes.map(route => route.id);
  const svc1 = byRoute.get(r1);
  const svc2 = byRoute.get(r2);
  const registered = async (name = 'Comodín', label = 'Comodín') => {
    const common = { active: true, unavailability: [] };
    const driver = (await admin('/operations/drivers', 'POST', cmd({
      ...common, name, phone: null, languages: [], license_expires_on: null,
    }))).data;
    const vehicle = (await admin('/operations/vehicles', 'POST', cmd({
      ...common, name: label, plate: null, vehicle_type: 'Bus', passenger_capacity: 999, luggage_capacity: null,
    }))).data;
    return { kind: 'own', driver_id: driver.id, vehicle_id: vehicle.id };
  };
  await admin(`/operations/missions/${svc1.mission_id}/assignment`, 'POST', cmd({
    assignment: await registered('HTTP-DRIVER-SECRET', 'HTTP-VEHICLE-SECRET'),
  }, svc1.revision));
  await admin(`/operations/missions/${svc1.mission_id}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, svc1.revision + 1));
  await admin(`/operations/missions/${svc1.mission_id}/transitions`, 'POST', cmd({ target_status: 'completed' }, svc1.revision + 2));

  await admin(`/operations/missions/${svc2.mission_id}/assignment`, 'POST', cmd({
    assignment: await registered('HTTP-DRIVER-NS', 'HTTP-VEHICLE-NS'),
  }, svc2.revision));
  await admin(`/operations/missions/${svc2.mission_id}/no-show`, 'POST', cmd({
    arrived_at: `${nsDate}T15:05:00-04:00`,
    wait_ended_at: `${nsDate}T15:25:00-04:00`,
    contact_attempts: [{ channel: 'phone', attempted_at: `${nsDate}T15:10:00-04:00`, result: 'no_answer' }],
    reason: 'HTTP-NOSHOW-SECRET-REASON',
  }, svc2.revision + 1));

  const statusResp = (await resActor(`${base}/${multi.id}/operational-status`)).data;
  assert.deepEqual(statusResp, {
    reservation_id: multi.id,
    type: 'transfer',
    routes: [
      { route_id: r1, operational: { mission: 'open', planning_status: 'assigned', execution_status: 'completed' } },
      { route_id: r2, operational: { mission: 'open', planning_status: 'assigned', execution_status: 'no_show' } },
      { route_id: r3, operational: { mission: 'open', planning_status: 'unassigned', execution_status: 'pending' } },
    ],
  });
  const rawStatus = JSON.stringify(statusResp);
  assert.doesNotMatch(rawStatus, /driver|vehicle|supplier|evidence|reason|actor|HTTP-DRIVER|HTTP-VEHICLE|HTTP-NOSHOW/);

  const detail = (await resActor(`${base}/${multi.id}`)).data;
  const voucher = (await resActor(`${base}/${multi.id}/voucher`)).data;
  const history = (await resActor(`${base}/${multi.id}/history`)).data;
  for (const snapshot of [detail, voucher, history]) {
    assert.doesNotMatch(JSON.stringify(snapshot), /execution_status|planning_status|no_show/);
  }

  // Branch scope and withdrawn state on operational-status.
  const branchTransfer = (await branchActor(base, 'POST', cmd({
    type: 'transfer', holder_name: 'Branch Ops Holder', adults: 1, children: 0, infants: 0, source: 'office',
    routes: [{ origin_id: airport, destination_id: lodging, scheduled_at: '2030-02-26T10:00:00-04:00', mode: 'private', rate: { choice: 'pending' } }],
  }))).data;
  assert.equal((await branchActor(`${base}/${branchTransfer.id}/operational-status`)).data.routes[0].operational.mission, 'open');
  assert.equal((await branchBClient.request(`${base}/${branchTransfer.id}/operational-status`, 'GET', undefined, 404, { 'X-Apollo-Membership': branchBMembership })).error.code, 'not_found');
  await admin(`${base}/${branchTransfer.id}/suspend`, 'POST', cmd({ reason: 'Branch pause' }, branchTransfer.revision));
  assert.equal((await branchActor(`${base}/${branchTransfer.id}/operational-status`)).data.routes[0].operational.mission, 'withdrawn');

  // Excursion operational-status.
  const exc = (await admin('/excursions', 'POST', cmd({
    name: 'Reservation Ops Excursion', active: true, description: null, duration_minutes: 90, transport_included: false,
    children_allowed: true, infants_allowed: false, min_passengers: 1, max_passengers: 10, weekdays: [1, 2, 3, 4, 5, 6, 7],
    seasons: [], closed_dates: [], shifts: [{ name: 'Morning', departure_time: '09:00', active: true }], supplier_ids: [],
  }))).data;
  const excBooking = (await resActor(base, 'POST', cmd({
    type: 'excursion', holder_name: 'Exc Ops Passenger', email: 'exc-ops@example.invalid', phone: null,
    adults: 2, children: 0, infants: 0, source: 'office',
    excursion: {
      excursion_id: exc.id, service_date: '2030-02-27', shift_id: exc.shifts[0].id,
      lodging_id: null, details: null, pickup: { time: null, location: null }, rate: { choice: 'pending' },
    },
  }))).data;
  assert.deepEqual((await resActor(`${base}/${excBooking.id}/operational-status`)).data, {
    reservation_id: excBooking.id,
    type: 'excursion',
    operational: { mission: 'open', planning_status: 'unassigned', execution_status: 'pending' },
  });

  // Regularized go-show linked to a reservation route exposes the go-show mission status without leaking supplier, internal notes or authorization.
  const goShowSupplierId = (await admin('/parties/suppliers', 'POST', cmd({
    active: true, services: ['transport'], partner: { name: 'GOSHOW-SUPPLIER-SECRET' },
  }))).data.id;
  const goShowBooked = (await resActor(base, 'POST', cmd({
    type: 'transfer',
    holder_name: 'Go Show Ops Holder',
    adults: 2,
    children: 0,
    infants: 0,
    source: 'office',
    routes: [
      { origin_id: airport, destination_id: lodging, scheduled_at: `${nsDate}T12:00:00-04:00`, mode: 'private', rate: { choice: 'pending' } },
    ],
  }))).data;
  const goShowBookedRouteId = goShowBooked.routes[0].id;
  const goShow = (await admin('/operations/unplanned-services', 'POST', cmd({
    origin: 'go_show',
    lead_name: 'GOSHOW-LEAD-SECRET',
    adults: 2,
    children: 0,
    infants: 0,
    origin_id: airport,
    destination_id: lodging,
    scheduled_at: `${nsDate}T12:15:00-04:00`,
    mode: 'private',
    flight: null,
    phone: null,
    language: null,
    claimed_agency_name: 'GOSHOW-AGENCY-SECRET',
    internal_note: 'GOSHOW-NOTE-SECRET',
    authorized_by: 'GOSHOW-AUTH-SECRET',
    authorization_reason: 'GOSHOW-AUTH-REASON-SECRET',
    evidence: { available: true, kinds: ['verbal'], note: 'GOSHOW-EVIDENCE-SECRET' },
  }))).data;
  await admin(`/operations/missions/${goShow.mission_id}/assignment`, 'POST', cmd({
    reason: 'Servicio no previsto', assignment: { kind: 'supplier', supplier_id: goShowSupplierId, driver_name: 'GOSHOW-DRIVER-SECRET', vehicle_label: 'GOSHOW-VEHICLE-SECRET' },
  }, goShow.revision));
  await admin(`/operations/missions/${goShow.mission_id}/transitions`, 'POST', cmd({ target_status: 'in_progress' }, goShow.revision + 1));
  await admin(`/operations/missions/${goShow.mission_id}/transitions`, 'POST', cmd({ target_status: 'completed' }, goShow.revision + 2));
  await admin(`/operations/unplanned-services/${goShow.id}/regularization`, 'POST', cmd({
    target_status: 'regularized',
    route_id: goShowBookedRouteId,
    reason: 'GOSHOW-REGULARIZATION-REASON-SECRET',
  }, 1));

  const goShowStatus = (await resActor(`${base}/${goShowBooked.id}/operational-status`)).data;
  assert.deepEqual(goShowStatus, {
    reservation_id: goShowBooked.id,
    type: 'transfer',
    routes: [
      { route_id: goShowBookedRouteId, operational: { mission: 'open', planning_status: 'assigned', execution_status: 'completed' } },
    ],
  });
  assert.doesNotMatch(
    JSON.stringify(goShowStatus),
    /supplier|driver|vehicle|internal_note|authorized_by|authorization|evidence|reason|unplanned|go_show|GOSHOW/,
  );
  const goShowSnapshots = [
    (await resActor(`${base}/${goShowBooked.id}`)).data,
    (await resActor(`${base}/${goShowBooked.id}/voucher`)).data,
    (await resActor(`${base}/${goShowBooked.id}/history`)).data,
  ];
  assert.doesNotMatch(
    JSON.stringify(goShowSnapshots),
    /execution_status|planning_status|supplier|authorized_by|authorization|unplanned|go_show|GOSHOW|"internal_note"/,
  );
}
