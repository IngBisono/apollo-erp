import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const agencies = '/parties/agencies';
const suppliers = '/parties/suppliers';
const command = (fields, expected_revision = 0) => ({
  operation_id: randomUUID(), expected_revision, active: true, ...fields,
});
const member = user => ({ 'X-Apollo-Membership': user.membership });

export async function checkPartiesHttp(client, users, fixture) {
  fixture('clear-limits');
  const guest = client();
  const missing = randomUUID();
  const guestContacts = agencies + '/' + missing + '/contacts';
  for (const route of [agencies, guestContacts, suppliers]) {
    await guest.request(route, 'GET', undefined, 401);
    await guest.request(route + '/' + missing, 'GET', undefined, 401);
    await guest.request(route + '/' + missing + '/history', 'GET', undefined, 401);
    await guest.request(route, 'POST', {}, 419);
    await guest.request(route + '/' + missing, 'PATCH', {}, 419);
  }
  const actors = {};
  const profiles = ['administrator', 'reservations', 'operations', 'sales', 'finance', 'support-enrolled', 'mfa-admin-branch'];
  for (const profile of profiles) {
    const user = users[profile];
    const actor = client();
    const needsMfa = ['administrator', 'finance', 'support-enrolled', 'mfa-admin-branch'].includes(profile);
    await actor.login(user, needsMfa ? { code: fixture('code', user.id) } : {});
    actors[profile] = (route, method = 'GET', body, status = 200) => actor.request(route, method, body, status, member(user));
  }

  const admin = actors.administrator;
  const foreign = JSON.parse(fixture('parties-seed', users.administrator.id));
  const profilesOnly = { reference_policy: 'required' };
  const createAgency = command({ ...profilesOnly, partner: {
    name: 'Ágencia   Sintética', tax_id: '101-202-303', email: 'party-private@example.invalid', phone: '809-555-0100',
  } });
  const agency = (await admin(agencies, 'POST', createAgency)).data;
  const agencyPath = agencies + '/' + agency.id;
  const contacts = agencyPath + '/contacts';
  assert.equal(agency.id, createAgency.operation_id);
  assert.deepEqual((await admin(agencies, 'POST', createAgency)).data, agency);
  const read = (await admin(agencyPath)).data;
  assert.equal(read.tax_id, '101202303');
  assert.equal(read.email, createAgency.partner.email);
  assert.equal(read.available, true);
  assert.equal((await admin(agencies + '?q=agencia%20sintetica&reference_policy=required&active=true')).data[0].id, agency.id);
  for (const field of [{ name: 'Agencia sintetica' }, { name: 'Other name', tax_id: '101 202 303' }]) {
    const duplicate = await admin(agencies, 'POST', command({ ...profilesOnly, partner: field }), 409);
    assert.equal(duplicate.error.existing_partner_id, agency.partner_id);
  }

  const existingDuplicate = await admin(agencies, 'POST', command({ ...profilesOnly,
    partner: { name: 'Socio preexistente' } }), 409);
  assert.equal(existingDuplicate.error.existing_partner_id, foreign.existing);
  const otherAgency = (await admin(agencies, 'POST', command({ reference_policy: 'unused', partner_id: foreign.existing }))).data;
  assert.equal(otherAgency.partner_id, foreign.existing);
  await admin(agencies, 'POST', command({ ...profilesOnly, partner_id: foreign.foreignPartner }), 409);
  await admin(agencies + '/' + foreign.foreignAgency, 'GET', undefined, 404);
  await admin(agencies + '/' + foreign.foreignAgency + '/history', 'GET', undefined, 404);

  const shared = (await actors.operations(suppliers, 'POST', command({ services: ['transport', 'excursion'], partner_id: agency.partner_id }))).data;
  assert.deepEqual(shared.services, ['excursion', 'transport']);
  assert.equal(shared.partner_id, agency.partner_id);
  const secretSupplier = (await admin(suppliers, 'POST', command({ services: ['transport'], partner: {
    name: 'Internal Supplier Sentinel', email: 'supplier-private@example.invalid', phone: '809-555-0199',
  } }))).data;
  const supplierPath = suppliers + '/' + secretSupplier.id;
  assert.ok((await admin(suppliers + '?service=transport&active=true')).data.some(item => item.id === secretSupplier.id));
  assert.equal((await admin(supplierPath)).data.email, 'supplier-private@example.invalid');
  assert.equal((await admin(supplierPath + '/history')).data[0].entity_id, secretSupplier.id);
  const revisedSupplier = (await admin(supplierPath, 'PATCH', command({ services: ['excursion'] }, 1))).data;
  assert.equal(revisedSupplier.revision, 2);

  const createContact = command({ partner: { name: 'Contacto sintético', email: 'contact-private@example.invalid', phone: '809-555-0101' } });
  const contact = (await admin(contacts, 'POST', createContact)).data;
  const contactPath = contacts + '/' + contact.id;
  assert.equal(contact.agency_id, agency.id);
  assert.equal((await admin(contacts + '?active=true')).data[0].id, contact.id);
  const person = (await admin(contactPath)).data;
  assert.equal(person.email, 'contact-private@example.invalid');
  assert.ok(!('tax_id' in person));
  assert.equal((await admin(contactPath + '/history')).data[0].entity_id, contact.id);
  await admin(agencies + '/' + otherAgency.id + '/contacts/' + contact.id, 'GET', undefined, 404);
  await admin(agencies + '/' + otherAgency.id + '/contacts', 'POST', command({ partner_id: contact.partner_id }), 409);
  for (const field of ['email', 'phone']) {
    const partner = { name: 'Contacto actualizado', email: person.email, phone: person.phone };
    delete partner[field];
    await admin(contactPath, 'PATCH', command({ partner, expected_partner_version: person.partner_version }, 1), 422);
  }
  assert.deepEqual((await admin(contactPath)).data, person);
  const renamedContact = (await admin(contactPath, 'PATCH', command({
    partner: { name: 'Contacto actualizado', email: null, phone: person.phone },
    expected_partner_version: person.partner_version }, 1))).data;
  assert.equal(renamedContact.revision, 2);
  const renamedPerson = (await admin(contactPath)).data;
  assert.equal(renamedPerson.email, null);
  assert.equal(renamedPerson.phone, person.phone);

  for (const [profile, request] of Object.entries(actors)) {
    const canReadAgency = !['operations', 'support-enrolled'].includes(profile);
    const canReadSupplier = !['sales', 'support-enrolled'].includes(profile);
    const agencyStatus = canReadAgency ? 200 : 403;
    const supplierStatus = canReadSupplier ? 200 : 403;
    for (const path of [agencies, agencyPath, agencyPath + '/history', contacts, contactPath, contactPath + '/history']) {
      await request(path, 'GET', undefined, agencyStatus);
    }
    for (const path of [suppliers, supplierPath, supplierPath + '/history']) {
      const reply = await request(path, 'GET', undefined, supplierStatus);
      if (!canReadSupplier) {
        assert.deepEqual(reply, { error: { code: 'access_denied', message: 'Acceso no autorizado.' } });
      }
    }
    if (!['administrator', 'mfa-admin-branch'].includes(profile)) {
      for (const [path, input] of [[agencies, createAgency], [contacts, createContact]]) {
        const reply = await request(path, 'POST', input, 403);
        assert.deepEqual(Object.keys(reply.error).sort(), ['code', 'message']);
      }
      if (profile !== 'operations') {
        const reply = await request(suppliers, 'POST', command({ services: ['transport'], partner_id: secretSupplier.partner_id }), 403);
        assert.deepEqual(Object.keys(reply.error).sort(), ['code', 'message']);
      }
    }
  }

  // Reservations vs Operations supplier capability boundaries:
  // Operations creates, edits, deactivates and reactivates; Reservations reads and edits without changing active; Sales & Finance cannot mutate.
  const deniedCreate = command({ services: ['transport'], partner: { name: 'Proveedor alta denegada Reservas' } });
  assert.equal(deniedCreate.expected_revision, 0);
  await actors.reservations(suppliers, 'POST', deniedCreate, 403);
  await admin(suppliers + '/' + deniedCreate.operation_id, 'GET', undefined, 404);
  const opsCreated = (await actors.operations(suppliers, 'POST', command({
    services: ['transport'],
    partner: { name: 'Proveedor Operaciones F19', email: 'ops-supplier@example.invalid', phone: '809-555-0201' },
  }))).data;
  const opsSupplierPath = suppliers + '/' + opsCreated.id;
  const resReadOps = (await actors.reservations(opsSupplierPath)).data;
  assert.equal(resReadOps.name, 'Proveedor Operaciones F19');

  // Reservations cannot deactivate an active supplier (403 without side effects).
  assert.deepEqual(await actors.reservations(opsSupplierPath, 'PATCH', command({
    active: false, services: ['excursion'],
  }, 1), 403), { error: { code: 'access_denied', message: 'Acceso no autorizado.' } });
  assert.equal((await actors.operations(opsSupplierPath)).data.revision, 1);

  // Reservations edits canonical fields & services keeping active unchanged (200).
  const resEdited = (await actors.reservations(opsSupplierPath, 'PATCH', command({
    active: true,
    services: ['transport', 'excursion'],
    partner: { name: 'Proveedor Editado Reservas', tax_id: '131222333', email: 'res-supplier@example.invalid', phone: '809-555-0202' },
    expected_partner_version: resReadOps.partner_version,
  }, 1))).data;
  assert.equal(resEdited.revision, 2);
  assert.deepEqual(resEdited.services, ['excursion', 'transport']);
  assert.equal((await actors.operations(opsSupplierPath)).data.name, 'Proveedor Editado Reservas');

  // Operations deactivates, then Reservations cannot reactivate (403) but can still edit with active=false.
  const opsDeactivated = (await actors.operations(opsSupplierPath, 'PATCH', {
    operation_id: randomUUID(), expected_revision: 2, active: false, services: ['excursion', 'transport'],
  })).data;
  assert.equal(opsDeactivated.revision, 3);
  assert.equal(opsDeactivated.active, false);

  assert.deepEqual(await actors.reservations(opsSupplierPath, 'PATCH', {
    operation_id: randomUUID(), expected_revision: 3, active: true, services: ['excursion'],
  }, 403), { error: { code: 'access_denied', message: 'Acceso no autorizado.' } });
  assert.equal((await actors.reservations(opsSupplierPath)).data.active, false);

  const resEditedInactive = (await actors.reservations(opsSupplierPath, 'PATCH', {
    operation_id: randomUUID(), expected_revision: 3, active: false, services: ['excursion'],
  })).data;
  assert.equal(resEditedInactive.revision, 4);
  assert.equal(resEditedInactive.active, false);

  const opsReactivated = (await actors.operations(opsSupplierPath, 'PATCH', {
    operation_id: randomUUID(), expected_revision: 4, active: true, services: ['excursion'],
  })).data;
  assert.equal(opsReactivated.revision, 5);
  assert.equal(opsReactivated.active, true);
  for (const role of ['finance', 'reservations']) {
    const history = (await actors[role](opsSupplierPath + '/history')).data;
    assert.equal(history[0].after.revision, 5);
    assert.deepEqual(history.map(event => event.after.revision), [5, 4, 3, 2, 1]);
  }

  // Sales and Finance cannot mutate suppliers via PATCH either.
  for (const role of ['sales', 'finance']) {
    await actors[role](opsSupplierPath, 'PATCH', {
      operation_id: randomUUID(), expected_revision: 5, active: true, services: ['transport'],
    }, 403);
  }
  const revisedCompany = { name: 'Cámbio canónico', email: read.email, phone: read.phone, tax_id: read.tax_id };
  for (const field of ['email', 'phone', 'tax_id']) {
    const partner = { ...revisedCompany };
    delete partner[field];
    await admin(agencyPath, 'PATCH', command({ ...profilesOnly, partner, expected_partner_version: read.partner_version }, 1), 422);
  }
  for (const partner of [{ ...revisedCompany, name: {} }, { ...revisedCompany, email: {} }]) {
    await admin(agencyPath, 'PATCH', command({ ...profilesOnly, partner, expected_partner_version: read.partner_version }, 1), 422);
  }
  await admin(suppliers + '/' + shared.id, 'PATCH', command({ services: [{}],
    partner: revisedCompany, expected_partner_version: read.partner_version }, 1), 422);
  await admin(agencyPath, 'PATCH', command({ ...profilesOnly, partner: revisedCompany }, 1), 422);
  await admin(agencyPath, 'PATCH', command({ ...profilesOnly, partner: revisedCompany,
    expected_partner_version: read.partner_version }, 1));
  assert.equal((await admin(suppliers + '/' + shared.id)).data.name, 'Cámbio canónico');
  await admin(suppliers + '/' + shared.id, 'PATCH', command({ services: ['excursion'],
    partner: { ...revisedCompany, name: 'Stale across profiles' }, expected_partner_version: read.partner_version }, 1), 409);
  await admin(agencyPath, 'PATCH', command({ ...profilesOnly, active: false }, 1), 409);
  await admin(agencyPath, 'PATCH', { ...createAgency, expected_revision: 2, expected_partner_version: read.partner_version }, 409);
  const [change] = (await admin(agencyPath + '/history')).data;
  assert.ok(change.canonical_fields.includes('name'));
  assert.equal(change.actor_name, 'Synthetic session user');
  assert.ok(!('actor_membership_id' in change) && !('fingerprint' in change));
  assert.doesNotMatch(JSON.stringify(change), /party-private|809-555|Cámbio canónico/);

  const sharedPath = suppliers + '/' + shared.id;
  const sharedBefore = (await admin(sharedPath)).data;
  const agencyBefore = (await admin(agencyPath)).data;
  const { name, tax_id, email, phone } = sharedBefore;
  const sharedHistory = await admin(sharedPath + '/history');
  const agencyHistory = await admin(agencyPath + '/history');
  const sharedEdit = command({
    services: ['excursion'],
    partner: { name: 'Proveedor compartido configurado', tax_id: '131222334', email: 'shared@example.invalid', phone: '809-555-0203' },
    expected_partner_version: sharedBefore.partner_version,
  }, 1);
  for (const role of ['reservations', 'operations']) {
    const denied = await actors[role](sharedPath, 'PATCH', sharedEdit, 403);
    assert.equal(denied.error.code, 'access_denied');
    assert.match(denied.error.message, /^Solo Configuración puede cambiar los datos compartidos/);
    assert.deepEqual((await admin(sharedPath)).data, sharedBefore);
    assert.deepEqual((await admin(agencyPath)).data, agencyBefore);
    assert.deepEqual(await admin(sharedPath + '/history'), sharedHistory);
    assert.deepEqual(await admin(agencyPath + '/history'), agencyHistory);
  }
  const servicesOnly = (await actors.reservations(sharedPath, 'PATCH', command({
    services: ['excursion'],
    partner: { name, tax_id, email, phone },
    expected_partner_version: sharedBefore.partner_version,
  }, 1))).data;
  assert.deepEqual(servicesOnly.services, ['excursion']);
  assert.deepEqual((await admin(agencyPath)).data, agencyBefore);
  assert.deepEqual((await admin(sharedPath + '/history')).data[0].canonical_fields, []);
  await admin(sharedPath, 'PATCH', { ...sharedEdit, expected_revision: 2 });
  assert.equal((await admin(agencyPath)).data.name, sharedEdit.partner.name);
  assert.deepEqual((await admin(sharedPath + '/history')).data[0].canonical_fields.sort(), ['email', 'name', 'phone', 'tax_id']);

  fixture('parties-archive', contact.partner_id);
  const archived = (await admin(contactPath)).data;
  assert.equal(archived.partner_status, 'archived');
  assert.equal(archived.available, false);
  assert.equal((await admin(contacts + '?active=true')).data.length, 0);
  assert.equal((await admin(contacts + '?active=false')).data[0].id, contact.id);
  const inactive = (await admin(contactPath, 'PATCH', command({ active: false }, 2))).data;
  assert.equal(inactive.active, false);

  fixture('parties-archive', agency.partner_id);
  assert.equal((await admin(agencyPath)).data.available, false);
  assert.equal((await admin(suppliers + '/' + shared.id)).data.partner_status, 'archived');
  fixture('parties-check-privacy');
  console.log('Apollo parties HTTP permissions, partner reuse, privacy and lifecycle verified');
}
