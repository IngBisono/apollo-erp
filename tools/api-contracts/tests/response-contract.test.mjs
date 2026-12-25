import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createResponseContract } from '../response-contract.mjs';

const document = JSON.parse(readFileSync(new URL('../../../docs/contracts/platform-v1.openapi.json', import.meta.url), 'utf8'));
const url = 'http://127.0.0.1:4000/api/apollo/v1/session';
const response = (body, status = 200) => Response.json(body, { status });

test('real contract compiles and accepts session success and the common failure envelope', async () => {
  const contract = createResponseContract(document);
  const good = response({ data: { authenticated: false, csrf_token: 'synthetic' } });
  await contract.observe(url, 'GET', good);
  assert.equal((await good.json()).data.csrf_token, 'synthetic', 'Observation must not consume caller response');
  await contract.observe(url, 'GET', response({ error: { code: 'access_denied', message: 'Acceso no autorizado.' } }, 403));
  await contract.observe(url, 'GET', response({ error: { code: 'validation_failed', message: 'Revisa los datos de la solicitud.' } }, 422));
  assert.throws(() => contract.assertCoverage(), /Missing real positive response/, 'One route cannot certify the whole API');
});

test('missing fields, wrong types and private extra data fail without logging values', async () => {
  const contract = createResponseContract(document);
  for (const body of [{ data: { authenticated: false } }, { data: { authenticated: 'false', csrf_token: 'synthetic' } },
    { data: { authenticated: false, csrf_token: 'synthetic', password: 'never-log-this-value' } }]) {
    await assert.rejects(contract.observe(url, 'GET', response(body)), error =>
      /Contract mismatch/.test(error.message) && !error.message.includes('never-log-this-value'));
  }
  await assert.rejects(contract.observe(url, 'GET', response({ error: { code: 'denied' } }, 299)), /Undeclared response status/);
  await assert.rejects(contract.observe(url, 'GET', new Response('not-json')), /declare JSON/);
  await assert.rejects(contract.observe(url, 'GET', new Response('{bad', { headers: { 'Content-Type': 'application/json' } })), /not valid JSON/);
});

test('date-time formats and bounded arrays reject invalid calendar dates and oversized pages', async () => {
  const contract = createResponseContract(document);
  const event = { id: '00000000-0000-0000-0000-000000000001', user_id: 1,
    event: 'mfa_enrolled', occurred_at: '2026-10-07T10:00:00+00:00' };
  const events = url.replace('/session', '/identity/security-events');
  await contract.observe(events, 'GET', response({ data: [event], page: 1, has_more: false }));
  for (const data of [[{ ...event, occurred_at: '2026-02-30T10:00:00+00:00' }], Array(26).fill(event)]) {
    await assert.rejects(contract.observe(events, 'GET', response({ data, page: 1, has_more: false })), /Contract mismatch/);
  }
});

test('transport rejections and HEAD remain distinct from JSON operation coverage', async () => {
  const contract = createResponseContract(document);
  await contract.observe(url, 'HEAD', new Response(null, { status: 200 }));
  await contract.observe(url, 'POST', response({ error: { code: 'method_not_allowed', message: 'Método no admitido.' } }, 405));
  await contract.observe(url, 'POST', new Response(null, { status: 413 }));
  await assert.rejects(contract.observe(url, 'HEAD', response({ data: 'never-log-this-value' })),
    error => /HEAD/.test(error.message) && !error.message.includes('never-log-this-value'));
  await assert.rejects(contract.observe(url, 'POST', new Response('never-log-this-value', { status: 413 })),
    error => /body limit/.test(error.message) && !error.message.includes('never-log-this-value'));
  await assert.rejects(contract.observe(url, 'POST', response({ data: 'unexpected' }, 200)), /Unsupported method/);
  assert.throws(() => contract.assertCoverage(), /Missing real positive response/);
});

test('a literal path wins over a parameter in the same place', async () => {
  const contract = createResponseContract(document);
  const settings = url.replace('/session', '/reservations/voucher-settings');
  const failure = { error: { code: 'csrf_mismatch', message: 'Synthetic' } };
  await contract.observe(settings, 'POST', response(failure, 419));
  await contract.observe(`${settings}/history`, 'GET', response({ data: [], page: 1, has_more: false }));
  await assert.rejects(contract.observe(settings.replace('voucher-settings', '00000000-0000-0000-0000-000000000001'),
    'POST', response(failure, 419)), /Unsupported method/);
});

test('legacy framework errors, missing messages, unknown codes and debug fields cannot satisfy the initial envelope', async () => {
  const contract = createResponseContract(document);
  for (const body of [{ message: 'never-log-this-value', errors: { password: ['never-log-this-value'] } },
    { error: { code: 'access_denied' } }, { error: { code: 'access_denied', message: '' } },
    { error: { code: 'unknown_private_code', message: 'Synthetic' } },
    { error: { code: 'server_error', message: 'Synthetic', exception: 'never-log-this-value' } }]) {
    await assert.rejects(contract.observe(url, 'GET', response(body, 422)), error =>
      /Contract mismatch/.test(error.message) && !error.message.includes('never-log-this-value'));
  }
});

test('membership history rejects raw PostgreSQL and noncanonical occurrence instants', async () => {
  const contract = createResponseContract(document);
  const id = '00000000-0000-0000-0000-000000000001';
  const after = { id, user_id: 1, operator_id: 'operator-a', profile: 'operations',
    package_version: 1, additional_package: null, branch_id: null, active: true,
    starts_at: '2026-10-07T10:00:00+00:00', ends_at: null, revision: 1 };
  const event = { operation_id: id, actor_user_id: 1, actor_membership_id: id,
    reason: 'Synthetic change', before: null, after, occurred_at: '2026-10-07T12:10:15+00:00' };
  const history = url.replace('/session', `/identity/memberships/${id}/history`);
  await contract.observe(history, 'GET', response({ data: [event], page: 1, has_more: false }));
  for (const occurred_at of ['2026-10-07 12:10:15+00', '2026-10-07T08:10:15-04:00',
    '2026-10-07T12:10:15Z', '2026-02-30T12:10:15+00:00', '2026-10-07T12:10:15', null]) {
    await assert.rejects(contract.observe(history, 'GET', response({ data: [{ ...event, occurred_at }],
      page: 1, has_more: false })), /Contract mismatch/);
  }
});

test('transfer reservation routes accept free (0.00) and 14-digit calculated totals and reject leading zeros', async () => {
  const contract = createResponseContract(document);
  const resId = '00000000-0000-4000-8000-000000000021';
  const routeId = '00000000-0000-4000-8000-000000000022';
  const originId = '00000000-0000-4000-8000-000000000023';
  const destId = '00000000-0000-4000-8000-000000000024';
  const zoneId = '00000000-0000-4000-8000-000000000025';
  const rateId = '00000000-0000-4000-8000-000000000026';
  const reservationUrl = url.replace('/session', `/reservations/${resId}`);
  const freeRoute = {
    id: routeId,
    origin_id: originId,
    origin_name: 'Aeropuerto Punta Cana',
    destination_id: destId,
    destination_name: 'Hotel Sol Bávaro',
    mode: 'shared',
    scheduled_at: '2030-01-15T15:30:00-04:00',
    business_date: '2030-01-15',
    flight: null,
    flight_departure_at: null,
    zone_id: zoneId,
    rate_status: 'authorized',
    rate: {
      id: rateId,
      revision: 1,
      amount: '450.50',
      child_amount: '225.25',
      infant_amount: '0.00',
      charge_unit: 'person',
      currency: 'USD',
      vehicle: 'Bus Res',
      max_passengers: 20,
    },
    total: '0.00',
    total_status: 'calculated',
    kind: 'arrival',
    lead_name: null,
    adults: null,
    children: null,
    infants: null,
    effective: { lead_name: 'Infante gratuito', adults: 0, children: 0, infants: 1 },
  };
  const baseReservation = {
    id: resId,
    code: 'R-000001',
    type: 'transfer',
    status: 'active',
    status_reason: null,
    branch_id: null,
    holder_name: 'Infante gratuito',
    email: null,
    phone: null,
    adults: 0,
    children: 0,
    infants: 1,
    members: [],
    language: null,
    public_notes: null,
    internal_notes: null,
    source: 'office',
    channel: 'b2c',
    agency_id: null,
    agency_name: null,
    contact_id: null,
    agency_reference: null,
    representative_user_id: null,
    revision: 1,
    routes: [freeRoute],
  };
  await contract.observe(reservationUrl, 'GET', response({ data: baseReservation }));
  await contract.observe(reservationUrl, 'GET', response({
    data: { ...baseReservation, routes: [{ ...freeRoute, total: '29969999999970.03' }] },
  }));
  await assert.rejects(
    contract.observe(reservationUrl, 'GET', response({
      data: { ...baseReservation, routes: [{ ...freeRoute, total: '00.00' }] },
    })),
    /Contract mismatch/,
  );
});

test('a file response is checked by its media type and its failures by the shared envelope', async () => {
  const contract = createResponseContract(document);
  const pdf = url.replace('/session', '/reservations/00000000-0000-4000-8000-000000000021/voucher/issues/00000000-0000-4000-8000-000000000022/pdf');
  const file = type => new Response('%PDF-1.7', { status: 200, headers: { 'content-type': type } });
  await contract.observe(pdf, 'GET', file('application/pdf'));
  await assert.rejects(contract.observe(pdf, 'GET', file('text/html')), /Undeclared media type/);
  await contract.observe(pdf, 'GET', response({ error: { code: 'voucher_unavailable', message: 'Sin voucher.' } }, 409));
  await assert.rejects(contract.observe(pdf, 'GET', response({ error: { code: 'other', message: 'Otro.' } }, 409)), /Contract mismatch/);
});
