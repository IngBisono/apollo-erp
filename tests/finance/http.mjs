import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { agreedTransfer } from '../rates/confidential.mjs';
import { pdfText } from '../reservations/http.mjs';

const base = '/finance/exchange-rates';
const entries = '/finance/entries';
const trialBalance = '/finance/trial-balance';
const incomeStatement = '/finance/income-statement';
const balanceSheet = '/finance/balance-sheet';
const cashFlow = '/finance/cash-flow';
const entriesExport = '/finance/entries/export';
const cmd = (fields = {}, expected_revision = 0) => ({ operation_id: randomUUID(), expected_revision, ...fields });

export async function checkFinanceHttp(client, users, fixture) {
  fixture('clear-limits');
  const seeded = JSON.parse(fixture('finance-seed', undefined, { user_id: users.finance.id, membership_id: users.finance.membership }));
  const missing = randomUUID();
  const guest = client();
  for (const path of [base, `${base}/${missing}`, `${base}/${missing}/history`, entries, `${entries}/${missing}`,
    `${trialBalance}?from=2031-05-01&to=2031-05-31`, `${incomeStatement}?from=2031-05-01&to=2031-05-31`, `${balanceSheet}?as_of=2031-05-31`,
    `${cashFlow}?from=2031-05-01&to=2031-05-31`]) {
    await guest.request(path, 'GET', undefined, 401);
  }
  await guest.request(base, 'POST', {}, 419);
  await guest.request(entriesExport, 'POST', {}, 419);
  await guest.request(`${base}/${missing}`, 'PATCH', {}, 419);
  await guest.request(`${base}/${missing}/approval`, 'POST', {}, 419);
  const requests = {};
  for (const role of ['administrator', 'reservations', 'operations', 'sales', 'finance', 'support-enrolled', 'mfa-admin-branch']) {
    const browser = client();
    const user = users[role];
    await browser.login(user, ['administrator', 'finance', 'support-enrolled', 'mfa-admin-branch'].includes(role)
      ? { code: fixture('code', user.id) } : {});
    requests[role] = (path, method = 'GET', body, status = 200) =>
      browser.request(path, method, body, status, { 'X-Apollo-Membership': user.membership });
  }
  const { finance, 'mfa-admin-branch': branch } = requests;

  // One rate per day, exact and approved apart.
  const create = cmd({ rate_date: '2031-06-01', rate: '60.12345678' });
  const proposed = (await finance(base, 'POST', create)).data;
  assert.deepEqual(proposed, { id: create.operation_id, rate_date: '2031-06-01', currency: 'USD', rate: '60.12345678', status: 'proposed', revision: 1 });
  assert.deepEqual((await finance(base, 'POST', create)).data, proposed);
  await finance(base, 'POST', { ...create, rate: '61' }, 409);
  await finance(base, 'POST', cmd({ rate_date: '2031-06-01', rate: '61' }), 409);
  await requests.administrator(base, 'POST', create, 409);
  for (const fields of [{ rate: 60.5 }, { rate: '0' }, { rate: '-1' }, { rate: '60.123456789' }, { rate: '6e1' }, { rate_date: '2031-02-29' }, { rate_date: '01/06/2031' },
    { currency: 'EUR' }, { status: 'approved' }]) {
    await finance(base, 'POST', cmd({ rate_date: '2031-06-02', rate: '60', ...fields }), 422);
  }
  await finance(base, 'POST', cmd({ rate_date: '2031-06-02', rate: '60' }, 1), 422);
  const path = `${base}/${proposed.id}`;
  const revised = (await finance(path, 'PATCH', cmd({ rate: '60.5' }, 1))).data;
  assert.deepEqual([revised.rate, revised.revision], ['60.50000000', 2]);
  await finance(path, 'PATCH', cmd({ rate: '61' }, 1), 409);
  await finance(`${path}/approval`, 'POST', cmd({}, 1), 409);
  const approval = cmd({}, 2);
  const approved = (await finance(`${path}/approval`, 'POST', approval)).data;
  assert.deepEqual([approved.status, approved.revision], ['approved', 3]);
  assert.deepEqual((await finance(`${path}/approval`, 'POST', approval)).data, approved);
  await finance(`${path}/approval`, 'POST', cmd({}, 3), 409);
  assert.deepEqual((await finance(path)).data, approved);
  const history = (await finance(`${path}/history`)).data;
  assert.deepEqual(history.map(event => event.action), ['approved', 'revised', 'proposed']);
  assert.equal(history[0].actor_name, 'Synthetic session user');
  assert.ok(history.every(event => !('actor_membership_id' in event) && !('fingerprint' in event)));
  assert.deepEqual((await finance(`${base}?from=2031-06-01&to=2031-06-01&status=approved&page=1`)).data, [approved]);
  for (const query of ['from=2031-6-1', 'status=used', 'page=0', 'page=1001', 'branch_id=branch-a']) await finance(`${base}?${query}`, 'GET', undefined, 422);
  for (const suffix of ['', '/history']) await finance(`${base}/${missing}${suffix}`, 'GET', undefined, 404);
  await finance(`${base}/${missing}`, 'PATCH', cmd({ rate: '61' }, 1), 404);
  await finance(`${base}/${missing}/approval`, 'POST', cmd({}, 1), 404);
  // An entry already uses this one.
  await finance(`${base}/${seeded.rate}`, 'PATCH', cmd({ rate: '61' }, 2), 409);
  assert.equal((await finance(`${base}/${seeded.rate}`)).data.rate, '60.50000000');

  // Entries can only be read.
  const entry = (await finance(`${entries}/${seeded.shared}`)).data;
  assert.deepEqual([entry.currency, entry.rate, entry.rate_id, entry.branch_id], ['USD', '60.50000000', seeded.rate, null]);
  assert.deepEqual(entry.lines.map(line => [line.account.role, line.debit, line.credit, line.amount]),
    [['receivable', '6050.00', '0.00', '100.00'], ['income', '0.00', '6050.00', '-100.00']]);
  assert.ok(!('move_id' in entry));
  const ids = async (request, query = '') => (await request(`${entries}${query}`)).data.map(row => row.id).sort();
  assert.deepEqual(await ids(finance), [seeded.shared, seeded.branch_a, seeded.branch_b].sort());
  assert.deepEqual(await ids(finance, '?journal=sales&from=2031-05-01&to=2031-05-01'), [seeded.shared]);
  assert.deepEqual(await ids(branch), [seeded.branch_a]);
  for (const id of [seeded.shared, seeded.branch_b, missing]) await branch(`${entries}/${id}`, 'GET', undefined, 404);

  // Trial balance and CSV export.
  const tb = (await finance(`${trialBalance}?from=2031-05-01&to=2031-05-31`)).data;
  assert.deepEqual([tb.from, tb.to, tb.currency, tb.balanced], ['2031-05-01', '2031-05-31', 'DOP', true]);
  assert.equal(tb.totals.debit, tb.totals.credit);
  assert.ok(tb.rows.length >= 2);
  const tbBranch = (await branch(`${trialBalance}?from=2031-05-01&to=2031-05-31`)).data;
  assert.equal(tbBranch.balanced, true);
  assert.ok(Number(tbBranch.totals.debit) < Number(tb.totals.debit));
  for (const query of ['', '?from=2031-05-01', '?to=2031-05-31', '?from=2031-05-02&to=2031-05-01', '?from=2031-05-01&to=2031-05-31&page=1']) {
    await finance(`${trialBalance}${query}`, 'GET', undefined, 422);
  }

  // Income statement and balance sheet.
  const isFull = (await finance(`${incomeStatement}?from=2031-05-01&to=2031-05-31`)).data;
  assert.deepEqual([isFull.from, isFull.to, isFull.currency], ['2031-05-01', '2031-05-31', 'DOP']);
  assert.ok(isFull.income.accounts.length >= 1);
  assert.equal(isFull.unclassified.accounts.length, 0);
  const isBranch = (await branch(`${incomeStatement}?from=2031-05-01&to=2031-05-31`)).data;
  assert.ok(Number(isBranch.net_income) < Number(isFull.net_income));
  for (const query of ['', '?from=2031-05-01', '?to=2031-05-31', '?from=2031-05-02&to=2031-05-01', '?from=2031-05-01&to=2031-05-31&page=1']) {
    await finance(`${incomeStatement}${query}`, 'GET', undefined, 422);
  }

  const bsBefore = (await finance(`${balanceSheet}?as_of=2031-04-30`)).data;
  const bsEnd = (await finance(`${balanceSheet}?as_of=2031-05-31`)).data;
  assert.deepEqual([bsEnd.as_of, bsEnd.currency, bsEnd.balanced], ['2031-05-31', 'DOP', true]);
  assert.equal(bsEnd.equity.accumulated_result.calculated, true);
  assert.equal(bsEnd.assets.subtotal, bsEnd.liabilities_and_equity);
  const toCents = amount => BigInt(amount.replace('.', ''));
  assert.equal(
    toCents(bsEnd.equity.accumulated_result.amount) - toCents(bsBefore.equity.accumulated_result.amount),
    toCents(isFull.net_income),
  );
  const bsBranch = (await branch(`${balanceSheet}?as_of=2031-05-31`)).data;
  assert.equal(bsBranch.balanced, true);
  assert.ok(toCents(bsBranch.assets.subtotal) < toCents(bsEnd.assets.subtotal));
  for (const query of ['', '?as_of=2031-02-29', '?as_of=2031-05-31&page=1']) {
    await finance(`${balanceSheet}${query}`, 'GET', undefined, 422);
  }

  const cfFull = (await finance(`${cashFlow}?from=2031-05-01&to=2031-05-31`)).data;
  assert.deepEqual([cfFull.from, cfFull.to, cfFull.branch_id, cfFull.currency, cfFull.balanced],
    ['2031-05-01', '2031-05-31', null, 'DOP', true]);
  assert.equal(cfFull.summary.transfers, '0.00');
  const cfFilterBranch = (await finance(`${cashFlow}?from=2031-05-01&to=2031-05-31&branch_id=branch-a`)).data;
  assert.deepEqual([cfFilterBranch.branch_id, cfFilterBranch.balanced], ['branch-a', true]);
  const cfBranch = (await branch(`${cashFlow}?from=2031-05-01&to=2031-05-31`)).data;
  assert.deepEqual([cfBranch.branch_id, cfBranch.balanced], ['branch-a', true]);
  assert.deepEqual((await branch(`${cashFlow}?from=2031-05-01&to=2031-05-31&branch_id=branch-a`)).data, cfBranch);
  await branch(`${cashFlow}?from=2031-05-01&to=2031-05-31&branch_id=branch-b`, 'GET', undefined, 403);
  for (const query of ['', '?from=2031-05-01', '?to=2031-05-31', '?from=2031-05-02&to=2031-05-01',
    '?from=2031-05-01&to=2031-05-31&branch_id=BAD!', '?from=2031-05-01&to=2031-05-31&page=1']) {
    await finance(`${cashFlow}${query}`, 'GET', undefined, 422);
  }

  const exportCmd = { operation_id: randomUUID(), from: '2031-05-01', to: '2031-05-31' };
  const exported = await finance(entriesExport, 'POST', exportCmd);
  assert.equal(exported.disposition, 'attachment; filename="asientos-2031-05-01-2031-05-31.csv"');
  assert.equal(exported.contentLength, String(exported.csv.length));
  assert.ok(exported.csv.subarray(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF])));
  const csvText = exported.csv.toString('utf8');
  assert.ok(csvText.includes('Número,Fecha,Diario,Sucursal,Descripción,Código de cuenta,Nombre de cuenta,Etiqueta,Débito,Crédito,Moneda,Importe en su moneda,Tasa\r\n'));
  const replayed = await finance(entriesExport, 'POST', exportCmd);
  assert.equal(replayed.contentLength, String(exported.csv.length));
  assert.ok(replayed.csv.equals(exported.csv));
  await finance(entriesExport, 'POST', { ...exportCmd, journal: 'sales' }, 409);
  await requests.administrator(entriesExport, 'POST', exportCmd, 409);
  const branchExport = await branch(entriesExport, 'POST', { operation_id: randomUUID(), from: '2031-05-01', to: '2031-05-31', journal: 'sales' });
  assert.equal(branchExport.disposition, 'attachment; filename="asientos-2031-05-01-2031-05-31-sales.csv"');
  assert.equal(branchExport.contentLength, String(branchExport.csv.length));
  for (const bad of [{}, { operation_id: '1', from: '2031-05-01', to: '2031-05-31' }, { operation_id: randomUUID(), from: '2031-05-02', to: '2031-05-01' },
    { operation_id: randomUUID(), from: '2031-01-01', to: '2032-01-02' }, { operation_id: randomUUID(), from: '2031-05-01', to: '2031-05-31', journal: 'Invalid!' }]) {
    await finance(entriesExport, 'POST', bad, 422);
  }

  // Months: open, closed, and open again only with another person.
  const periods = '/finance/periods';
  const approvals = '/finance/approvals';
  const { administrator } = requests;
  const opening = cmd({ month: '2031-07' });
  const period = (await finance(periods, 'POST', opening)).data;
  assert.deepEqual(period, { id: opening.operation_id, month: '2031-07', status: 'open', revision: 1 });
  assert.deepEqual((await finance(periods, 'POST', opening)).data, period);
  await finance(periods, 'POST', cmd({ month: '2031-07' }), 409);
  for (const month of ['2031-13', '2031-7', '1999-01', 203107]) await finance(periods, 'POST', cmd({ month }), 422);
  const closure = `${periods}/${period.id}/closure`;
  const reopening = `${periods}/${period.id}/reopening`;
  await finance(reopening, 'POST', cmd({ reason: 'Falta un asiento' }, 1), 409);
  assert.equal((await finance(closure, 'POST', cmd({}, 1))).data.status, 'closed');
  await finance(closure, 'POST', cmd({}, 2), 409);
  for (const reason of ['', '   ', 'x'.repeat(501), null]) await finance(reopening, 'POST', cmd({ reason }, 2), 422);
  const asked = (await finance(reopening, 'POST', cmd({ reason: 'Falta un asiento' }, 2))).data;
  assert.deepEqual([asked.status, asked.subject, asked.decided_by_user_id], ['pending', '2031-07', null]);
  const decision = `${approvals}/${asked.id}/decision`;
  await finance(decision, 'POST', cmd({ decision: 'approved' }, 1), 403);
  await finance(decision, 'POST', cmd({ decision: 'maybe' }, 1), 422);
  await branch(decision, 'POST', cmd({ decision: 'approved' }, 1), 403);
  const decided = cmd({ decision: 'approved' }, 1);
  const outcome = (await administrator(decision, 'POST', decided)).data;
  assert.deepEqual([outcome.status, outcome.decided_by_user_id], ['approved', users.administrator.id]);
  assert.deepEqual((await administrator(decision, 'POST', decided)).data, outcome);
  await administrator(decision, 'POST', cmd({ decision: 'rejected' }, 2), 409);
  const months = (await finance(`${periods}?status=open`)).data;
  assert.deepEqual(months.find(row => row.id === period.id), { ...period, revision: 3 });
  assert.deepEqual((await finance(`${periods}/${period.id}/history`)).data.map(event => event.action), ['reopened', 'closed', 'opened']);
  const listed = (await finance(`${approvals}?status=approved`)).data.find(row => row.id === asked.id);
  assert.deepEqual([listed.reason, listed.requested_by_name, listed.decided_by_name], ['Falta un asiento', 'Synthetic session user', 'Synthetic session user']);
  for (const [url, method, body] of [[`${periods}/${missing}/history`, 'GET'], [`${periods}/${missing}/closure`, 'POST', cmd({}, 1)],
    [`${periods}/${missing}/reopening`, 'POST', cmd({ reason: 'Motivo' }, 1)]]) await finance(url, method, body, 404);
  await administrator(`${approvals}/${missing}/decision`, 'POST', cmd({ decision: 'approved' }, 1), 404);
  for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) {
    for (const url of [periods, `${periods}/${period.id}/history`, approvals]) await requests[role](url, 'GET', undefined, 403);
    await requests[role](periods, 'POST', cmd({ month: '2031-08' }), 403);
    await requests[role](closure, 'POST', cmd({}, 3), 403);
    await requests[role](reopening, 'POST', cmd({ reason: 'Motivo' }, 3), 403);
    await requests[role](decision, 'POST', cmd({ decision: 'approved' }, 1), 403);
  }
  await branch(closure, 'POST', cmd({}, 3), 403);
  for (const path of [periods, approvals, `${periods}/${missing}/history`]) await guest.request(path, 'GET', undefined, 401);
  for (const path of [periods, `${periods}/${missing}/closure`, `${periods}/${missing}/reopening`, `${approvals}/${missing}/decision`]) {
    await guest.request(path, 'POST', {}, 419);
  }

  // A member of one branch reads the rate of the operator and cannot decide it.
  assert.equal((await branch(path)).data.id, proposed.id);
  await branch(base, 'POST', cmd({ rate_date: '2031-06-03', rate: '60' }), 403);
  await branch(`${path}/approval`, 'POST', cmd({}, 3), 403);
  for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) {
    for (const url of [base, path, `${path}/history`, entries, `${entries}/${seeded.shared}`, `${trialBalance}?from=2031-05-01&to=2031-05-31`,
      `${incomeStatement}?from=2031-05-01&to=2031-05-31`, `${balanceSheet}?as_of=2031-05-31`, `${cashFlow}?from=2031-05-01&to=2031-05-31`]) {
      assert.deepEqual(await requests[role](url, 'GET', undefined, 403), { error: { code: 'access_denied', message: 'Acceso no autorizado.' } });
    }
    await requests[role](entriesExport, 'POST', { operation_id: randomUUID(), from: '2031-05-01', to: '2031-05-31' }, 403);
    await requests[role](base, 'POST', cmd({ rate_date: '2031-06-03', rate: '60' }), 403);
    await requests[role](path, 'PATCH', cmd({ rate: '61' }, 3), 403);
    await requests[role](`${path}/approval`, 'POST', cmd({}, 3), 403);
  }
  assert.equal((await finance(path)).data.revision, 3);
  await checkInvoicesHttp(guest, requests, fixture, users);
  console.log('Apollo finance HTTP, idempotency, permissions, branch scope and entries verified');
}

/** From a confirmed reservation to its invoice, and what happens when the reservation changes afterwards. */
async function checkInvoicesHttp(guest, requests, fixture, users) {
  fixture('clear-limits');
  const { administrator, finance, 'mfa-admin-branch': branch } = requests;
  const invoices = '/finance/invoices';
  const preview = `${invoices}/preview`;
  const exceptions = `${invoices}/exceptions`;
  const missing = randomUUID();
  const make = async (path, fields) => (await administrator(path, 'POST', cmd({ active: true, ...fields }))).data;
  const airport = (await make('/catalog/places', { name: 'Aeropuerto Facturas', type: 'airport' })).id;
  const zone = (await make('/catalog/zones', { name: 'Zona Facturas', code: 'FAC-1' })).id;
  const lodging = (await make('/catalog/places', { name: 'Hotel Facturas', type: 'lodging', zone_assignment: { zone_id: zone, starts_on: '2031-01-01', ends_on: '2032-01-01' } })).id;
  const agency = (await make('/parties/agencies', { reference_policy: 'optional', partner: { name: 'Agencia Facturas' } })).id;
  const rate = await make('/rates/transfers', {
    origin_id: airport, zone_id: zone, mode: 'private', vehicle: 'SUV Facturas', max_passengers: 6, charge_unit: 'service',
    currency: 'USD', amount: '65.00', starts_on: '2031-01-01', ends_on: '2032-01-01', applies_both_directions: false,
  });
  const reserve = async (day, { actor = administrator, mode = 'private', choice = { choice: 'authorized', id: rate.id, revision: rate.revision }, ...fields } = {}) => (await actor('/reservations', 'POST', cmd({
    type: 'transfer', holder_name: 'Titular Facturas', phone: '809-555-0177', internal_notes: 'NOTA-INTERNA', adults: 2, children: 0, infants: 0,
    source: 'agency', agency_id: agency, agency_reference: 'AG-HTTP',
    routes: [{ origin_id: airport, destination_id: lodging, scheduled_at: `${day}T14:30:00-04:00`, mode, rate: choice }], ...fields,
  }))).data;
  // Ten minutes to midnight of the 15th in Santo Domingo is already the 16th in UTC.
  const edge = await reserve('2031-05-15', { routes: [{ origin_id: airport, destination_id: lodging, scheduled_at: '2031-05-15T23:50:00-04:00', mode: 'private', rate: { choice: 'authorized', id: rate.id, revision: rate.revision } }] });
  // Nobody has a rate for the shared service.
  const unpriced = await reserve('2031-05-03', { mode: 'shared', choice: { choice: 'pending' } });
  const next = await reserve('2031-05-16');
  const ofBranch = await reserve('2031-05-20', { actor: branch });
  const direct = await reserve('2031-05-04', { source: 'office', agency_id: undefined, agency_reference: undefined });
  const service = reservation => reservation.routes[0].id;

  const pending = `/finance/billable-services?fortnight_start=2031-05-01`;
  const first = (await finance(`${pending}&agency_id=${agency}&page=1`)).data;
  assert.deepEqual(Object.fromEntries(first.map(row => [row.service_id, row.reason])), { [service(edge)]: null, [service(unpriced)]: 'price_pending' });
  assert.doesNotMatch(JSON.stringify(first), /supplier|cost|NOTA-INTERNA|555-0177/);
  assert.deepEqual((await finance(`${pending}&customer=direct&currency=USD`)).data.map(row => row.service_id), [service(direct)]);
  for (const query of ['', '?fortnight_start=2031-05-02', '?fortnight_start=2031-05-01&currency=EUR', `?fortnight_start=2031-05-01&customer=direct&agency_id=${agency}`,
    '?fortnight_start=2031-05-01&customer=agency', '?fortnight_start=2031-05-01&supplier=1']) await finance(`/finance/billable-services${query}`, 'GET', undefined, 422);

  // Preview and issue.
  const fortnight = { invoice_date: '2031-05-01', agency_id: agency, currency: 'USD', fortnight_start: '2031-05-01' };
  const seen = (await finance(preview, 'POST', fortnight)).data;
  assert.deepEqual([seen.total_amount, seen.rate, seen.total_pesos, seen.obstacles, seen.lines.length], ['65.00', '60.50000000', '3932.50', [], 1]);
  assert.equal(seen.notice, 'Documento interno sin valor fiscal.');
  assert.deepEqual(seen.excluded.map(row => [row.service_id, row.reason]), [[service(unpriced), 'price_pending']]);
  const blocked = (await finance(preview, 'POST', { ...fortnight, invoice_date: '2031-04-30' })).data;
  assert.deepEqual([blocked.obstacles.sort(), blocked.fingerprint], [['period_not_open', 'rate_missing'], null]);
  for (const body of [{}, { ...fortnight, currency: 'EUR' }, { ...fortnight, fortnight_start: '2031-05-15' }, { ...fortnight, service_ids: [service(edge)] }, { ...fortnight, total_amount: '1' },
    { invoice_date: '2031-05-01', service_ids: [] }, { invoice_date: '2031-05-01', service_ids: ['1'] }, { invoice_date: '2031-05-01', service_ids: [service(edge), service(edge)] },
    { invoice_date: '2031-05-01', service_ids: [service(edge), service(direct)] }]) await finance(preview, 'POST', body, 422);
  await finance(preview, 'POST', { invoice_date: '2031-05-01', service_ids: [missing] }, 404);
  await finance(invoices, 'POST', cmd(fortnight), 422);
  await finance(invoices, 'POST', cmd({ ...fortnight, fingerprint: 'f'.repeat(64) }), 409);
  const issue = cmd({ ...fortnight, fingerprint: seen.fingerprint });
  const issued = (await finance(invoices, 'POST', issue)).data;
  assert.deepEqual([issued.id, issued.status, issued.total_amount, issued.customer.name], [issue.operation_id, 'issued', '65.00', 'Agencia Facturas']);
  assert.deepEqual((await finance(invoices, 'POST', issue)).data, issued);
  await finance(invoices, 'POST', { ...issue, currency: 'DOP' }, 409);
  await finance(invoices, 'POST', cmd({ ...fortnight, fingerprint: seen.fingerprint }), 409);
  await administrator(invoices, 'POST', issue, 409);
  assert.equal((await finance(`${entries}/${issued.entry_id}`)).data.number, issued.number);
  const detail = (await finance(`${invoices}/${issued.id}`)).data;
  assert.deepEqual([detail.issued_by_name, detail.lines.length, detail.lines[0].service_id, detail.lines[0].agency_reference], ['Synthetic session user', 1, service(edge), 'AG-HTTP']);
  assert.doesNotMatch(JSON.stringify(detail), /supplier|cost|NOTA-INTERNA|555-0177/);
  assert.deepEqual((await finance(`${invoices}?agency_id=${agency}&currency=USD&from=2031-05-01&to=2031-05-01`)).data.map(row => row.id), [issued.id]);
  await finance(`${invoices}?status=paid`, 'GET', undefined, 422);
  await finance(`${invoices}/${missing}`, 'GET', undefined, 404);

  // Its PDF: the same bytes every time, for whoever can see the invoice.
  const pdf = `${invoices}/${issued.id}/pdf`;
  const download = { operation_id: randomUUID() };
  const printed = await finance(pdf, 'POST', download);
  assert.equal(printed.disposition, `attachment; filename="factura-${issued.number.replaceAll('/', '-')}.pdf"`);
  const text = pdfText(printed.pdf);
  for (const part of [issued.number, 'Agencia Facturas', 'AG-HTTP', 'Titular Facturas', '65.00 USD', '3,932.50', 'Exento', 'Documento interno']) assert.ok(text.includes(part), `The PDF must print ${part}`);
  assert.doesNotMatch(text, /NOTA-INTERNA|555-0177|SUV Facturas/);
  assert.ok((await finance(pdf, 'POST', download)).pdf.equals(printed.pdf));
  assert.ok((await administrator(pdf, 'POST', { operation_id: randomUUID() })).pdf.equals(printed.pdf));
  await administrator(pdf, 'POST', download, 409);
  await finance(`${invoices}/${missing}/pdf`, 'POST', { operation_id: randomUUID() }, 404);
  await branch(pdf, 'POST', { operation_id: randomUUID() }, 404);
  for (const body of [{}, { operation_id: '1' }, { ...download, company: 'Otra' }]) await finance(pdf, 'POST', body, 422);

  // A branch invoices its own services only, and does not see the invoice of the operator.
  assert.deepEqual((await branch('/finance/billable-services?fortnight_start=2031-05-16')).data.map(row => row.service_id), [service(ofBranch)]);
  await branch('/finance/billable-services?fortnight_start=2031-05-16&branch_id=branch-b', 'GET', undefined, 403);
  await branch(preview, 'POST', { invoice_date: '2031-05-01', service_ids: [service(next)] }, 404);
  await branch(`${invoices}/${issued.id}`, 'GET', undefined, 404);
  const own = { invoice_date: '2031-05-01', service_ids: [service(ofBranch)] };
  const ownIssued = (await branch(invoices, 'POST', cmd({ ...own, fingerprint: (await branch(preview, 'POST', own)).data.fingerprint }))).data;
  assert.equal(ownIssued.branch_id, 'branch-a');
  assert.match((await branch(`${invoices}/${ownIssued.id}/pdf`, 'POST', { operation_id: randomUUID() })).pdf.toString('latin1'), /^%PDF-/);
  assert.deepEqual((await branch(invoices)).data.map(row => row.id), [ownIssued.id]);

  // Cancelling afterwards leaves the invoice as it was and raises an exception.
  assert.deepEqual((await finance(exceptions)).data, []);
  await administrator(`/reservations/${edge.id}/cancel`, 'POST', cmd({ reason: 'Motivo sintético' }, edge.revision));
  const [raised, ...others] = (await finance(`${exceptions}?page=1`)).data;
  assert.deepEqual([others, raised.invoice_id, raised.differences, raised.invoiced.amount], [[], issued.id, ['cancelled'], '65.00']);
  assert.deepEqual((await branch(exceptions)).data, []);
  assert.deepEqual((await finance(`${invoices}/${issued.id}`)).data, detail);

  // Voiding it takes a second person and leaves the invoice as it was.
  const credits = '/finance/credit-notes';
  const voiding = cmd({ invoice_id: issued.id, void: true, reason: 'La reserva se canceló' });
  const asked = (await finance(credits, 'POST', voiding)).data;
  assert.deepEqual([asked.id, asked.status, asked.number, asked.total_amount, asked.voids_invoice], [voiding.operation_id, 'pending', null, '65.00', true]);
  assert.deepEqual((await finance(credits, 'POST', voiding)).data, asked);
  await finance(credits, 'POST', { ...voiding, reason: 'Otro' }, 409);
  for (const fields of [{ void: undefined }, { service_ids: [service(edge)] }, { void: false }, { void: undefined, service_ids: [] }, { void: undefined, service_ids: ['1'] }, { reason: ' ' }, { reason: undefined }, { amount: '1.00' }]) {
    await finance(credits, 'POST', cmd({ invoice_id: issued.id, void: true, reason: 'Motivo', ...fields }), 422);
  }
  await finance(credits, 'POST', cmd({ invoice_id: missing, void: true, reason: 'Motivo' }), 404);
  await finance(credits, 'POST', cmd({ invoice_id: issued.id, service_ids: [service(next)], reason: 'Motivo' }), 404);
  const toDecide = (await administrator(`${credits}/${asked.id}`)).data;
  assert.deepEqual([toDecide.obstacles, toDecide.lines.map(line => line.service_id), toDecide.customer.name, toDecide.reason, toDecide.requested_by_name],
    [[], [service(edge)], 'Agencia Facturas', 'La reserva se canceló', 'Synthetic session user']);
  assert.ok((await finance('/finance/approvals?status=pending')).data.some(row => row.id === asked.approval_id && row.kind === 'credit_note' && row.subject.includes(issued.number)));
  const verdict = id => `/finance/approvals/${id}/decision`;
  await finance(verdict(asked.approval_id), 'POST', cmd({ decision: 'approved' }, asked.approval_revision), 403);
  await administrator(verdict(asked.approval_id), 'POST', cmd({ decision: 'approved' }, asked.approval_revision));
  const credited = (await finance(`${credits}/${asked.id}`)).data;
  assert.match(credited.number, /^NCR\/2031\/\d{5}$/);
  assert.deepEqual([credited.status, credited.rate, credited.note_date], ['issued', '60.50000000', '2031-05-01']);
  assert.deepEqual((await finance(`${entries}/${credited.entry_id}`)).data.lines.map(line => [line.account.role, line.debit, line.credit]), [['income', '3932.50', '0.00'], ['receivable', '0.00', '3932.50']]);
  assert.deepEqual((await finance(`${credits}?invoice_id=${issued.id}&status=issued&page=1`)).data.map(row => row.id), [asked.id]);
  await finance(`${credits}?status=approved`, 'GET', undefined, 422);
  await finance(`${credits}/${missing}`, 'GET', undefined, 404);
  assert.deepEqual((await finance(`${invoices}/${issued.id}`)).data, detail);
  assert.deepEqual((await finance(exceptions)).data, []);
  await finance(credits, 'POST', cmd({ invoice_id: issued.id, void: true, reason: 'Motivo' }), 409);

  // The PDF of the note, with the permissions of the note, and the mark on the one of its voided invoice.
  const notePdf = `${credits}/${asked.id}/pdf`;
  const noteDownload = { operation_id: randomUUID() };
  const printedNote = await finance(notePdf, 'POST', noteDownload);
  assert.equal(printedNote.disposition, `attachment; filename="nota-de-credito-${credited.number.replaceAll('/', '-')}.pdf"`);
  const noteText = pdfText(printedNote.pdf);
  for (const part of [credited.number, issued.number, 'Agencia Facturas', '65.00 USD', '3,932.50', 'Exento', 'Documento interno']) assert.ok(noteText.includes(part), `The note must print ${part}`);
  assert.doesNotMatch(noteText, new RegExp(`supplier|proveedor|cost|NOTA-INTERNA|555-0177|Synthetic|${voiding.reason}|${asked.id}`, 'i'));
  assert.ok((await finance(notePdf, 'POST', noteDownload)).pdf.equals(printedNote.pdf));
  assert.ok((await administrator(notePdf, 'POST', { operation_id: randomUUID() })).pdf.equals(printedNote.pdf));
  await administrator(notePdf, 'POST', noteDownload, 409);
  await finance(`${credits}/${missing}/pdf`, 'POST', { operation_id: randomUUID() }, 404);
  await branch(notePdf, 'POST', { operation_id: randomUUID() }, 404);
  for (const body of [{}, { operation_id: '1' }, { ...noteDownload, reason: 'Otro' }]) await finance(notePdf, 'POST', body, 422);
  await guest.request(notePdf, 'POST', {}, 419);
  for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) await requests[role](notePdf, 'POST', { operation_id: randomUUID() }, 403);
  const marked = await finance(pdf, 'POST', { operation_id: randomUUID() });
  assert.ok(pdfText(marked.pdf).includes(`ANULADA por la nota de crédito ${credited.number}`) && !marked.pdf.equals(printed.pdf));
  assert.ok((await finance(pdf, 'POST', download)).pdf.equals(printed.pdf));
  assert.doesNotMatch(JSON.stringify([asked, credited]), /supplier|cost|NOTA-INTERNA|555-0177/);

  // A branch only sees and asks for its own.
  assert.deepEqual((await branch(credits)).data, []);
  await branch(`${credits}/${asked.id}`, 'GET', undefined, 404);
  assert.ok((await branch('/finance/approvals')).data.every(row => row.kind !== 'credit_note'));
  await branch(credits, 'POST', cmd({ invoice_id: issued.id, void: true, reason: 'Motivo' }), 404);
  const ownAsked = (await branch(credits, 'POST', cmd({ invoice_id: ownIssued.id, service_ids: own.service_ids, reason: 'Motivo' }))).data;
  await branch(`${credits}/${ownAsked.id}/pdf`, 'POST', { operation_id: randomUUID() }, 409);
  await finance(verdict(ownAsked.approval_id), 'POST', cmd({ decision: 'rejected' }, 1));
  assert.deepEqual((await branch(credits)).data.map(row => [row.id, row.status, row.branch_id]), [[ownAsked.id, 'rejected', 'branch-a']]);

  // A credited service is pending again and can be invoiced once more.
  const waiting = async () => (await finance(`/finance/billable-services?fortnight_start=2031-05-16&agency_id=${agency}`)).data.map(row => [row.service_id, row.reason]);
  const nextOnly = { invoice_date: '2031-05-01', service_ids: [service(next)] };
  const invoiceNext = async () => (await finance(invoices, 'POST', cmd({ ...nextOnly, fingerprint: (await finance(preview, 'POST', nextOnly)).data.fingerprint }))).data;
  const before = await invoiceNext();
  assert.deepEqual(await waiting(), []);
  assert.deepEqual((await finance(preview, 'POST', nextOnly)).data.fingerprint, null);
  const back = (await finance(credits, 'POST', cmd({ invoice_id: before.id, service_ids: nextOnly.service_ids, reason: 'Motivo' }))).data;
  assert.deepEqual(await waiting(), []);
  await administrator(verdict(back.approval_id), 'POST', cmd({ decision: 'approved' }, 1));
  assert.deepEqual(await waiting(), [[service(next), null]]);
  const again = await invoiceNext();
  assert.ok(again.id !== before.id && again.number !== before.number && again.total_amount === before.total_amount);
  assert.deepEqual(await waiting(), []);
  await guest.request(credits, 'POST', {}, 419);
  for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) await requests[role](credits, 'POST', voiding, 403);

  // Money received today, in the box of a branch and as an advance of the customer.
  fixture('clear-limits');
  const receipts = '/finance/receipts';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date());
  await finance('/finance/periods', 'POST', cmd({ month: today.slice(0, 7) }));
  const todayRate = (await finance(base, 'POST', cmd({ rate_date: today, rate: '61.5' }))).data;
  const paying = cmd({ agency_id: agency, branch_id: 'branch-b', method: 'transfer', currency: 'USD', amount: '100.00', receipt_date: today, reference: 'TRX-77' });
  assert.equal((await finance(receipts, 'POST', paying, 409)).error.code, 'rate_missing');
  await finance(`${base}/${todayRate.id}/approval`, 'POST', cmd({}, 1));
  const paid = (await finance(receipts, 'POST', paying)).data;
  assert.deepEqual([paid.id, paid.status, paid.rate, paid.amount, paid.customer.name, 'reversal' in paid], [paying.operation_id, 'registered', '61.50000000', '100.00', 'Agencia Facturas', false]);
  assert.deepEqual((await finance(receipts, 'POST', paying)).data, paid);
  assert.equal((await finance(receipts, 'POST', { ...paying, amount: '100.01' }, 409)).error.code, 'conflict');
  assert.equal((await finance(receipts, 'POST', { ...paying, operation_id: randomUUID(), receipt_date: '2025-01-02' }, 409)).error.code, 'period_not_open');

  // What the form needs: where the money can enter and which direct sale it pays.
  const branches = '/finance/receipt-branches';
  assert.deepEqual((await finance(branches)).data, [{ branch_id: 'branch-a' }, { branch_id: 'branch-b' }]);
  assert.deepEqual((await branch(branches)).data, [{ branch_id: 'branch-a' }]);
  await finance(`${branches}?page=1`, 'GET', undefined, 422);
  const sales = '/finance/direct-sales';
  assert.deepEqual((await finance(`${sales}?code=${direct.code}`)).data, { reservation_id: direct.id, reservation_code: direct.code, holder_name: direct.holder_name, branch_id: direct.branch_id });
  for (const code of [edge.code, 'R-999999']) await finance(`${sales}?code=${code}`, 'GET', undefined, 404);
  for (const query of ['', '?code=', '?code=R-1', `?code=${direct.code.toLowerCase()}`, `?code=${direct.code}&page=1`]) await finance(sales + query, 'GET', undefined, 422);
  assert.deepEqual((await finance(`${entries}/${paid.entry_id}`)).data.lines.map(line => [line.account.role, line.debit, line.credit]), [['bank_usd', '6150.00', '0.00'], ['customer_advances', '0.00', '6150.00']]);
  const { operation_id: _, expected_revision: __, ...money } = paying;
  for (const fields of [{ reference: undefined }, { reference: '4242 4242 4242 4242' }, { amount: 100 }, { amount: '0.00' }, { amount: '1' }, { method: 'gateway' }, { currency: 'EUR' }, { agency_id: undefined },
    { reservation_id: missing }, { receipt_date: '2031-05-01' }, { branch_id: undefined }, { invoice_id: issued.id }]) {
    await finance(receipts, 'POST', cmd({ ...money, ...fields }), 422);
  }
  await finance(receipts, 'POST', cmd({ ...money, agency_id: missing }), 404);
  await finance(receipts, 'POST', cmd({ ...money, agency_id: undefined, reservation_id: edge.id }), 409);
  const receipt = `${receipts}/${paid.id}`;
  assert.equal((await finance(receipt)).data.registered_by_name, 'Synthetic session user');
  assert.deepEqual((await finance(`${receipts}?agency_id=${agency}&method=transfer&currency=USD&status=registered&branch_id=branch-b&from=${today}&to=${today}&page=1`)).data.map(row => row.id), [paid.id]);
  for (const query of ['status=pending', 'method=card', 'agency_id=1', 'page=0', 'applied=false']) await finance(`${receipts}?${query}`, 'GET', undefined, 422);
  await finance(`${receipts}/${missing}`, 'GET', undefined, 404);
  const cashing = { ...money, branch_id: 'branch-a', method: 'cash', currency: 'DOP', reference: undefined };
  const ownPaid = (await branch(receipts, 'POST', cmd(cashing))).data;
  assert.deepEqual((await branch(receipts)).data.map(row => row.id), [ownPaid.id]);
  await branch(receipt, 'GET', undefined, 404);
  await branch(`${receipts}?branch_id=branch-b`, 'GET', undefined, 403);
  await branch(receipts, 'POST', cmd(money), 403);
  await branch(`${receipt}/reversal`, 'POST', cmd({ reason: 'Motivo' }, 1), 404);

  // Its PDF: USD agency, DOP direct sale, branch scope, audit and reversal.
  const receiptPdf = `${receipt}/pdf`;
  const receiptDownload = { operation_id: randomUUID() };
  const printedReceipt = await finance(receiptPdf, 'POST', receiptDownload);
  assert.equal(printedReceipt.disposition, `attachment; filename="recibo-${paid.number.replaceAll('/', '-')}.pdf"`);
  const receiptText = pdfText(printedReceipt.pdf);
  for (const part of [paid.number, 'Recibo de cobro', 'Agencia Facturas', 'Transferencia', 'TRX-77', 'branch-b', 'Synthetic session user', '100.00 USD', '6,150.00', 'Documento interno']) {
    assert.ok(receiptText.includes(part), `The receipt PDF must print ${part}`);
  }
  assert.doesNotMatch(receiptText, /REVERSADO|NOTA-INTERNA|555-0177|SUV Facturas|supplier|cost/i);
  assert.ok((await finance(receiptPdf, 'POST', receiptDownload)).pdf.equals(printedReceipt.pdf));
  assert.ok((await administrator(receiptPdf, 'POST', { operation_id: randomUUID() })).pdf.equals(printedReceipt.pdf));
  await administrator(receiptPdf, 'POST', receiptDownload, 409);
  await finance(`${receipts}/${missing}/pdf`, 'POST', { operation_id: randomUUID() }, 404);
  await branch(receiptPdf, 'POST', { operation_id: randomUUID() }, 404);
  for (const body of [{}, { operation_id: '1' }, { ...receiptDownload, reason: 'Otro' }]) await finance(receiptPdf, 'POST', body, 422);
  const directPaid = (await finance(receipts, 'POST', cmd({ agency_id: undefined, reservation_id: direct.id, branch_id: 'branch-b', method: 'cash', currency: 'DOP', amount: '250.00', receipt_date: today }))).data;
  const directPdf = pdfText((await finance(`${receipts}/${directPaid.id}/pdf`, 'POST', { operation_id: randomUUID() })).pdf);
  for (const part of [directPaid.number, direct.holder_name, direct.code, 'Efectivo', 'Sin referencia', 'RD$ 250.00']) assert.ok(directPdf.includes(part), `Direct receipt PDF must print ${part}`);
  assert.doesNotMatch(directPdf, /Tasa|Equivalente|REVERSADO/);
  assert.match((await branch(`${receipts}/${ownPaid.id}/pdf`, 'POST', { operation_id: randomUUID() })).pdf.toString('latin1'), /^%PDF-/);

  // Taking it back needs another person and compensates it.
  for (const reason of ['', undefined]) await finance(`${receipt}/reversal`, 'POST', cmd({ reason }, 1), 422);
  await finance(`${receipt}/reversal`, 'POST', cmd({ reason: 'Motivo' }, 2), 409);
  const taking = cmd({ reason: 'Se registró dos veces' }, 1);
  const takenBack = (await finance(`${receipt}/reversal`, 'POST', taking)).data;
  assert.deepEqual((await finance(`${receipt}/reversal`, 'POST', taking)).data, takenBack);
  assert.deepEqual([takenBack.kind, takenBack.status], ['receipt_reversal', 'pending']);
  await finance(verdict(takenBack.id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  await administrator(verdict(takenBack.id), 'POST', cmd({ decision: 'approved' }, 1));
  const gone = (await finance(receipt)).data;
  assert.deepEqual([gone.status, gone.revision, gone.reversal.status, gone.reversal.reversal_date, gone.reversal.reason], ['reversed', 2, 'issued', today, 'Se registró dos veces']);
  assert.deepEqual((await finance(`${entries}/${gone.reversal.entry_id}`)).data.lines.map(line => [line.account.role, line.debit, line.credit]), [['customer_advances', '6150.00', '0.00'], ['bank_usd', '0.00', '6150.00']]);
  const reversedReceiptPdf = await finance(receiptPdf, 'POST', { operation_id: randomUUID() });
  const reversedReceiptText = pdfText(reversedReceiptPdf.pdf);
  assert.ok(reversedReceiptText.includes('REVERSADO el ') && !reversedReceiptText.includes('Se registró dos veces') && !reversedReceiptPdf.pdf.equals(printedReceipt.pdf));
  assert.ok((await finance(receiptPdf, 'POST', receiptDownload)).pdf.equals(printedReceipt.pdf));
  for (const url of [receipts, `${receipt}/reversal`, receiptPdf]) await guest.request(url, 'POST', {}, 419);
  for (const url of [receipts, receipt, branches, `${sales}?code=${direct.code}`]) await guest.request(url, 'GET', undefined, 401);
  for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) {
    for (const url of [receipts, receipt, branches, `${sales}?code=${direct.code}`]) await requests[role](url, 'GET', undefined, 403);
    await requests[role](receipts, 'POST', paying, 403);
    await requests[role](`${receipt}/reversal`, 'POST', taking, 403);
    await requests[role](receiptPdf, 'POST', { operation_id: randomUUID() }, 403);
  }

  // Paying an invoice with what was received, and what is left to collect.
  fixture('clear-limits');
  const applications = '/finance/receipt-applications';
  const balances = '/finance/invoice-balances';
  const statement = `/finance/customer-statement?agency_id=${agency}&currency=USD`;
  const aging = `/finance/receivables-aging?agency_id=${agency}&currency=USD`;
  const deposit = (await finance(receipts, 'POST', cmd(money))).data;
  const applying = `${receipts}/${deposit.id}/applications`;
  const part = cmd({ invoice_id: again.id, amount: '40.00' });
  const applied = (await finance(applying, 'POST', part)).data;
  assert.deepEqual([applied.id, applied.status, applied.applied_amount, applied.receipt_number, applied.invoice_number], [part.operation_id, 'applied', '40.00', deposit.number, again.number]);
  assert.deepEqual((await finance(applying, 'POST', part)).data, applied);
  await finance(applying, 'POST', { ...part, amount: '41.00' }, 409);
  // Received at 61.50 and invoiced at 60.50.
  assert.deepEqual((await finance(`${entries}/${applied.entry_id}`)).data.lines.map(line => [line.account.role, line.debit, line.credit, line.amount]),
    [['customer_advances', '2460.00', '0.00', '40.00'], ['receivable', '0.00', '2420.00', '-40.00'], ['exchange_difference', '0.00', '40.00', '0.00']]);
  for (const fields of [{ amount: '0.00' }, { amount: 1 }, { amount: '-1.00' }, { invoice_id: undefined }, { currency: 'USD' }]) await finance(applying, 'POST', cmd({ invoice_id: again.id, amount: '1.00', ...fields }), 422);
  assert.equal((await finance(applying, 'POST', cmd({ invoice_id: again.id, amount: '25.01' }), 409)).error.code, 'conflict');
  // With the month closed only the operations that publish the reason give it.
  const shut = async day => {
    const month = (await finance('/finance/periods')).data.find(row => row.month === day.slice(0, 7));
    await finance(`/finance/periods/${month.id}/closure`, 'POST', cmd({}, month.revision));
    return async () => {
      const reopening = (await finance(`/finance/periods/${month.id}/reopening`, 'POST', cmd({ reason: 'Motivo' }, month.revision + 1))).data;
      await administrator(verdict(reopening.id), 'POST', cmd({ decision: 'approved' }, 1));
    };
  };
  const late = (await finance(`${receipts}/${(await finance(receipts, 'POST', cmd(money))).data.id}/reversal`, 'POST', cmd({ reason: 'Motivo' }, 1))).data;
  // The invoice is later than today, and so is what pays it.
  const reopenInvoice = await shut(again.invoice_date);
  assert.equal((await finance(applying, 'POST', cmd({ invoice_id: again.id, amount: '1.00' }), 409)).error.code, 'period_not_open');
  await reopenInvoice();
  const reopenToday = await shut(today);
  assert.equal((await finance(receipts, 'POST', cmd(money), 409)).error.code, 'period_not_open');
  assert.equal((await administrator(verdict(late.id), 'POST', cmd({ decision: 'approved' }, 1), 409)).error.code, 'conflict');
  await reopenToday();
  await administrator(verdict(late.id), 'POST', cmd({ decision: 'approved' }, 1));
  await finance(applying, 'POST', cmd({ invoice_id: missing, amount: '1.00' }), 404);
  await finance(`${receipts}/${missing}/applications`, 'POST', cmd({ invoice_id: again.id, amount: '1.00' }), 404);
  await branch(applying, 'POST', cmd({ invoice_id: again.id, amount: '1.00' }), 404);
  const owed = async () => (await finance(`${balances}?invoice_id=${again.id}`)).data.map(row => [row.total_amount, row.credited_amount, row.applied_amount, row.balance, row.status]);
  assert.deepEqual(await owed(), [['65.00', '0.00', '40.00', '25.00', 'open']]);
  assert.equal((await finance(`${receipts}/${deposit.id}`)).data.unapplied_amount, '60.00');
  assert.deepEqual((await finance(`${receipts}?agency_id=${agency}&unapplied=true&currency=USD`)).data.map(row => row.id), [deposit.id]);
  assert.deepEqual((await finance(`${applications}?receipt_id=${deposit.id}`)).data.map(row => [row.id, row.releases]), [[applied.id, []]]);
  const read = await finance(statement);
  assert.deepEqual([read.customer.name, read.currency, read.data[0].balance, read.data.find(row => row.id === deposit.id).type], ['Agencia Facturas', 'USD', read.summary.balance, 'receipt']);
  assert.deepEqual([read.summary.received, read.summary.unapplied], ['100.00', '60.00']);
  const ages = await finance(aging);
  assert.deepEqual([ages.as_of, ages.data.length, ages.data[0].total, ages.totals[0].total], [today, 1, read.summary.receivable, read.summary.receivable]);
  assert.equal(typeof ages.data[0].not_due, 'string');
  assert.equal(typeof ages.data[0].days_1_30, 'string');
  assert.equal(typeof read.summary.overdue, 'string');
  assert.equal(read.as_of, today);
  await finance(`${balances}?overdue=false`);
  await finance(`${balances}?overdue=true`);
  await finance('/finance/payment-terms');
  await finance('/finance/payment-terms/history');
  const terms0 = (await finance('/finance/payment-terms')).data;
  const savedTerms = (await finance('/finance/payment-terms', 'POST', cmd({ default_days: 15, agencies: [{ agency_id: agency, days: 0 }] }, terms0.revision))).data;
  assert.deepEqual([savedTerms.revision, savedTerms.default_days, savedTerms.agencies.length], [terms0.revision + 1, 15, 1]);
  await finance('/finance/payment-terms', 'POST', cmd({ default_days: 20, agencies: [] }, terms0.revision), 409);
  for (const invalidBody of [
    { default_days: 15, agencies: [{ agency_id: 123, days: 10 }] },
    { default_days: 15, agencies: [{ agency_id: agency, days: null }] },
    { default_days: 15, agencies: [{ agency_id: agency, days: '15' }] },
    { default_days: 15, agencies: [{ agency_id: agency, days: 15.5 }] },
    { default_days: 15, agencies: [{ agency_id: agency, days: -1 }] },
    { default_days: 15, agencies: [{ agency_id: agency, days: 181 }] },
  ]) {
    await finance('/finance/payment-terms', 'POST', cmd(invalidBody, savedTerms.revision), 422);
  }
  for (const url of [applications, `${applications}?receipt_id=${deposit.id}&invoice_id=${again.id}`, `${balances}?status=overdue`, `${balances}?overdue=maybe`, `${balances}?due=true`, '/finance/customer-statement?currency=USD', `/finance/customer-statement?agency_id=${agency}`,
    `${statement}&reservation_id=${edge.id}`, '/finance/receivables-aging?as_of=2031-01-01']) await finance(url, 'GET', undefined, 422);
  await finance(`/finance/customer-statement?agency_id=${missing}&currency=USD`, 'GET', undefined, 404);
  const release = `${applications}/${applied.id}/release`;
  await finance(release, 'POST', cmd({ reason: ' ' }, 1), 422);
  await finance(release, 'POST', cmd({ reason: 'Motivo' }, 2), 409);
  const undoing = (await finance(release, 'POST', cmd({ reason: 'Era de otra factura' }, 1))).data;
  await finance(verdict(undoing.id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  await administrator(verdict(undoing.id), 'POST', cmd({ decision: 'approved' }, 1));
  assert.deepEqual(await owed(), [['65.00', '0.00', '0.00', '65.00', 'open']]);
  const undone = (await finance(`${applications}?invoice_id=${again.id}`)).data[0];
  assert.deepEqual([undone.status, undone.revision, undone.releases[0].cause, undone.releases[0].amount], ['released', 2, 'application_release', '40.00']);
  await guest.request(applying, 'POST', {}, 419);
  await guest.request(release, 'POST', {}, 419);
  await guest.request('/finance/payment-terms', 'POST', {}, 419);
  const balanceReads = [`${applications}?receipt_id=${deposit.id}`, balances, statement, aging, '/finance/payment-terms', '/finance/payment-terms/history'];
  for (const url of balanceReads) await guest.request(url, 'GET', undefined, 401);
  fixture('clear-limits');
  for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) {
    for (const url of balanceReads) await requests[role](url, 'GET', undefined, 403);
    await requests[role](applying, 'POST', part, 403);
    await requests[role]('/finance/payment-terms', 'POST', cmd({ default_days: 20, agencies: [] }, savedTerms.revision), 403);
    await requests[role](release, 'POST', cmd({ reason: 'Motivo' }, 1), 403);
  }

  // Cash: to the bank, counted without knowing what is expected, and corrected by another person.
  fixture('clear-limits');
  const deposits = '/finance/deposits';
  const closings = '/finance/cash-closings';
  const boxes = '/finance/treasury-boxes';
  const cashBox = async () => (await branch(boxes)).data.find(row => row.type === 'cash' && row.currency === 'DOP');
  assert.deepEqual((await branch(boxes)).data.map(row => [row.branch_id, row.type, row.currency]), [['branch-a', 'cash', 'DOP'], ['branch-a', 'cash', 'USD'], ['branch-a', 'bank', 'DOP'], ['branch-a', 'bank', 'USD']]);
  assert.deepEqual([(await cashBox()).balance, (await cashBox()).balance_date, (await finance(boxes)).data.length], [null, null, 8]);
  const movements = (type, more = '') => `/finance/treasury-movements?branch_id=branch-a&currency=DOP&type=${type}${more}`;
  const inBox = async (more = '') => (await branch(movements('cash', more))).data.map(row => row.amount);
  assert.deepEqual(await branch(movements('cash', '&page=2')), { data: [], page: 2, has_more: false });
  const slip = { branch_id: 'branch-a', currency: 'DOP', amount: '30.00', deposit_date: today, reference: 'Volante 12' };
  const depositing = cmd(slip);
  const banked = (await branch(deposits, 'POST', depositing)).data;
  assert.deepEqual([banked.id, banked.status, banked.amount, banked.rate, banked.reference, 'reversal' in banked], [depositing.operation_id, 'registered', '30.00', null, 'Volante 12', false]);
  assert.deepEqual((await branch(deposits, 'POST', depositing)).data, banked);
  for (const [fields, code] of [[{ amount: '70.01' }, 'cash_insufficient'], [{ deposit_date: '2025-01-02' }, 'period_not_open'], [{ currency: 'USD', amount: '1.00' }, 'cash_insufficient'], [{ branch_id: 'branch-z' }, 'conflict']]) {
    const { error } = await finance(deposits, 'POST', cmd({ ...slip, ...fields }), 409);
    assert.deepEqual([error.code, Object.keys(error).sort()], [code, ['code', 'message']]);
    assert.doesNotMatch(error.message, /[0-9]/);
  }
  for (const fields of [{ amount: '0.00' }, { amount: 30 }, { reference: undefined }, { reference: ' ' }, { currency: 'EUR' }, { deposit_date: '2031-05-01' }, { method: 'cash' }]) await finance(deposits, 'POST', cmd({ ...slip, ...fields }), 422);
  const slipped = `${deposits}/${banked.id}`;
  assert.equal((await finance(slipped)).data.reversal, null);
  const counting = { branch_id: 'branch-a', currency: 'DOP', closing_date: today, counted_amount: '65.00' };
  for (const fields of [{ counted_amount: '-1.00' }, { counted_amount: undefined }, { closing_date: '2031-05-01' }, { reason: 'Faltan cinco pesos' }, { expected_amount: '70.00' }]) {
    const { error } = await finance(closings, 'POST', cmd({ ...counting, ...fields }), 422);
    assert.doesNotMatch(JSON.stringify(error), /70\.00/);
  }
  assert.deepEqual((await finance(closings)).data, []);
  const count = cmd(counting);
  const counted = (await branch(closings, 'POST', count)).data;
  assert.deepEqual([counted.id, counted.status, counted.expected_amount, counted.difference_amount, counted.difference_status, 'adjustment' in counted], [count.operation_id, 'closed', '70.00', '-5.00', 'unexplained', false]);
  assert.deepEqual((await branch(closings, 'POST', count)).data, counted);
  assert.deepEqual([(await cashBox()).balance, (await cashBox()).balance_date], ['70.00', today]);
  for (const [path, body] of [[deposits, slip], [closings, counting]]) assert.equal((await finance(path, 'POST', cmd(body), 409)).error.code, 'cash_day_closed');
  // A receipt says it with the code it already published: the last closed day of the box tells why.
  const posted = async () => [(await finance(receipts)).data, (await finance(entries)).data];
  const beforeRefusal = await posted();
  const tooLate = cmd(cashing);
  assert.equal((await finance(receipts, 'POST', tooLate, 409)).error.code, 'conflict');
  assert.ok((await cashBox()).balance_date >= tooLate.receipt_date);
  assert.deepEqual(await posted(), beforeRefusal);
  await finance(`${receipts}/${tooLate.operation_id}`, 'GET', undefined, 404);
  const closing = `${closings}/${counted.id}`;
  for (const amount of ['70.00', '65.00']) {
    const { error } = await finance(closings, 'POST', cmd({ ...counting, counted_amount: amount }), 409);
    assert.deepEqual([error.code, Object.keys(error).sort()], ['cash_day_closed', ['code', 'message']]);
    assert.doesNotMatch(error.message, /[0-9]/);
  }
  assert.deepEqual([(await finance(closing)).data.adjustment, (await finance(closings)).data[0].difference_status], [null, 'unexplained']);
  fixture('clear-limits');
  const explanation = `${closing}/difference`;
  for (const reason of [undefined, ' ', 'x'.repeat(501)]) await finance(explanation, 'POST', cmd({ reason }, 1), 422);
  await finance(explanation, 'POST', cmd({ reason: 'Motivo' }, 2), 409);
  const reasoning = cmd({ reason: 'Faltan cinco pesos' }, 1);
  const explaining = (await finance(explanation, 'POST', reasoning)).data;
  assert.deepEqual([explaining.kind, explaining.status], ['cash_difference', 'pending']);
  assert.deepEqual((await finance(explanation, 'POST', reasoning)).data, explaining);
  await finance(explanation, 'POST', cmd({ reason: 'Otro motivo' }, 1), 409);
  const explained = (await finance(closing)).data;
  assert.deepEqual([explained.difference_status, explained.adjustment.status, explained.adjustment.reason, explained.reopening, explained.closed_by_name], ['pending', 'pending', 'Faltan cinco pesos', null, 'Synthetic session user']);
  await finance(verdict(explained.adjustment.approval_id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  await administrator(verdict(explained.adjustment.approval_id), 'POST', cmd({ decision: 'approved' }, 1));
  const settled = (await finance(closing)).data.adjustment;
  assert.equal((await finance(closing)).data.difference_status, 'approved');
  assert.deepEqual([settled.status, settled.entry_date], ['approved', today]);
  assert.deepEqual((await finance(`${entries}/${settled.entry_id}`)).data.lines.map(line => [line.account.role, line.debit, line.credit]), [['cash_difference', '5.00', '0.00'], ['cash_dop', '0.00', '5.00']]);
  assert.equal((await cashBox()).balance, '65.00');
  assert.deepEqual([await inBox(), await inBox(`&from=${today}&to=${today}`)], Array(2).fill(['-5.00', '-30.00', '100.00']));
  const returning = (await finance(`${slipped}/reversal`, 'POST', cmd({ reason: 'El banco lo rechazó' }, 1))).data;
  assert.equal(returning.kind, 'deposit_reversal');
  assert.equal((await administrator(verdict(returning.id), 'POST', cmd({ decision: 'approved' }, 1), 409)).error.code, 'conflict');
  await finance(`${closing}/reopening`, 'POST', cmd({ reason: ' ' }, 1), 422);
  const reopenCash = (await finance(`${closing}/reopening`, 'POST', cmd({ reason: 'Faltó un reverso' }, 1))).data;
  assert.equal(reopenCash.kind, 'cash_reopening');
  await finance(verdict(reopenCash.id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  await administrator(verdict(reopenCash.id), 'POST', cmd({ decision: 'approved' }, 1));
  await administrator(verdict(returning.id), 'POST', cmd({ decision: 'approved' }, 1));
  assert.deepEqual([(await finance(closing)).data.status, (await finance(slipped)).data.reversal.status, (await cashBox()).balance], ['reopened', 'approved', null]);
  assert.deepEqual([await inBox(), await inBox(`&from=${today}&to=${today}`)], [[], []]);
  assert.deepEqual((await finance(movements('bank'))).data.map(row => [row.amount, row.label]), [['-30.00', 'Volante 12'], ['30.00', 'Volante 12']]);
  assert.deepEqual((await finance(`${closings}?status=reopened&branch_id=branch-a&currency=DOP&from=${today}&to=${today}&page=1`)).data.map(row => row.id), [counted.id]);
  assert.deepEqual((await finance(`${deposits}?status=reversed&branch_id=branch-a&currency=DOP`)).data.map(row => row.id), [banked.id]);
  for (const url of [`${deposits}?status=pending`, `${closings}?status=open`, `${boxes}?page=1`, movements('safe'), '/finance/treasury-movements?type=cash&currency=DOP']) await finance(url, 'GET', undefined, 422);
  for (const url of [`${deposits}?branch_id=branch-b`, `${closings}?branch_id=branch-b`, movements('cash').replace('branch-a', 'branch-b')]) await branch(url, 'GET', undefined, 403);
  for (const [path, body] of [[deposits, slip], [closings, counting]]) await branch(path, 'POST', cmd({ ...body, branch_id: 'branch-b' }), 403);
  for (const path of [deposits, closings]) await finance(`${path}/${missing}`, 'GET', undefined, 404);
  const treasuryWrites = [deposits, `${slipped}/reversal`, closings, `${closing}/reopening`, explanation];
  const treasuryReads = [deposits, slipped, closings, closing, boxes, movements('cash')];
  for (const url of treasuryWrites) await guest.request(url, 'POST', {}, 419);
  for (const url of treasuryReads) await guest.request(url, 'GET', undefined, 401);
  fixture('clear-limits');
  for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) {
    for (const url of treasuryReads) await requests[role](url, 'GET', undefined, 403);
    await requests[role](deposits, 'POST', depositing, 403);
    await requests[role](closings, 'POST', count, 403);
    for (const url of [treasuryWrites[1], treasuryWrites[3], explanation]) await requests[role](url, 'POST', cmd({ reason: 'Motivo' }, 1), 403);
  }

  // The bank against its statement, by hand. A fee and unknown money are only noted.
  fixture('clear-limits');
  const sheets = '/finance/bank-reconciliations';
  const opening = cmd({ branch_id: 'branch-a', currency: 'DOP', statement_date: today, statement_balance: '20.00' });
  const sheet = (await branch(sheets, 'POST', opening)).data;
  assert.deepEqual([sheet.id, sheet.status, sheet.book_balance, sheet.in_transit_amount, sheet.in_transit_count, sheet.unexplained_amount, sheet.closed_at, 'reopening' in sheet], [opening.operation_id, 'open', '0.00', '0.00', 2, '20.00', null, false]);
  assert.deepEqual((await branch(sheets, 'POST', opening)).data, sheet);
  assert.equal((await finance(sheets, 'POST', { ...opening, operation_id: randomUUID() }, 409)).error.code, 'conflict');
  const sheetUrl = `${sheets}/${sheet.id}`;
  const listed = state => finance(`${sheetUrl}/movements?state=${state}`);
  const [takenOut, putIn] = (await listed('in_transit')).data;
  assert.deepEqual([takenOut.amount, putIn.amount, (await listed('marked')).data], ['-30.00', '30.00', []]);
  const marking = cmd({ mark_entry_ids: [putIn.entry_id], items: [{ amount: '-2.50', reason: 'Comisión del banco' }] }, 1);
  const revised = (await branch(sheetUrl, 'PATCH', marking)).data;
  assert.deepEqual([revised.revision, revised.marked_amount, revised.marked_count, revised.in_transit_amount, revised.items, revised.items_amount, revised.unexplained_amount], [2, '30.00', 1, '-30.00', marking.items, '-2.50', '-7.50']);
  assert.deepEqual((await branch(sheetUrl, 'PATCH', marking)).data, revised);
  assert.equal((await finance(`${sheetUrl}/closure`, 'POST', cmd({}, 2), 409)).error.code, 'not_reconciled');
  for (const fields of [{}, { items: [{ amount: '1.00' }] }, { items: [{ amount: 1, reason: 'A' }] }, { items: { amount: '1.00', reason: 'A' } }, { mark_entry_ids: [] }, { mark_entry_ids: ['1'] }, { statement_balance: '1' }, { statement_date: '2031-05-01' }, { status: 'closed' }]) {
    await finance(sheetUrl, 'PATCH', cmd(fields, 2), 422);
  }
  await finance(sheetUrl, 'PATCH', cmd({ mark_entry_ids: [missing] }, 2), 409);
  await finance(sheetUrl, 'PATCH', cmd({ statement_balance: '27.50' }, 1), 409);
  await finance(sheetUrl, 'PATCH', cmd({ statement_balance: '27.50' }, 2));
  const matching = cmd({}, 3);
  const matched = (await branch(`${sheetUrl}/closure`, 'POST', matching)).data;
  assert.deepEqual([matched.status, matched.revision, matched.unexplained_amount, matched.in_transit_count], ['closed', 4, '0.00', 1]);
  assert.deepEqual((await branch(`${sheetUrl}/closure`, 'POST', matching)).data, matched);
  assert.deepEqual([(await finance(sheetUrl)).data.closed_by_name, (await finance(sheetUrl)).data.reopening], ['Synthetic session user', null]);
  await finance(sheetUrl, 'PATCH', cmd({ statement_balance: '1.00' }, 4), 409);
  await finance(`${sheetUrl}/reopening`, 'POST', cmd({ reason: ' ' }, 4), 422);
  const reopenSheet = (await finance(`${sheetUrl}/reopening`, 'POST', cmd({ reason: 'Faltó una comisión' }, 4))).data;
  await finance(verdict(reopenSheet.id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  await administrator(verdict(reopenSheet.id), 'POST', cmd({ decision: 'approved' }, 1));
  assert.deepEqual([(await finance(sheetUrl)).data.status, (await finance(sheetUrl)).data.reopening.status], ['open', 'approved']);
  assert.equal((await finance(`${sheetUrl}/discard`, 'POST', cmd({}, 5))).data.status, 'discarded');
  assert.deepEqual((await finance(`${sheets}?status=discarded&branch_id=branch-a&currency=DOP&from=${today}&to=${today}&page=1`)).data.map(row => row.id), [sheet.id]);
  for (const url of [`${sheets}?status=pending`, `${sheetUrl}/movements`, `${sheetUrl}/movements?state=all`]) await finance(url, 'GET', undefined, 422);
  await branch(`${sheets}?branch_id=branch-b`, 'GET', undefined, 403);
  await branch(sheets, 'POST', cmd({ branch_id: 'branch-b', currency: 'DOP', statement_date: today, statement_balance: '0.00' }), 403);
  await finance(`${sheets}/${missing}`, 'GET', undefined, 404);
  const sheetReads = [sheets, sheetUrl, `${sheetUrl}/movements?state=marked`];
  const sheetWrites = [[sheets, 'POST', opening], [sheetUrl, 'PATCH', marking], [`${sheetUrl}/closure`, 'POST', matching], [`${sheetUrl}/discard`, 'POST', matching], [`${sheetUrl}/reopening`, 'POST', cmd({ reason: 'Motivo' }, 4)]];
  for (const url of sheetReads) await guest.request(url, 'GET', undefined, 401);
  for (const [url, method] of sheetWrites) await guest.request(url, method, {}, 419);
  fixture('clear-limits');
  for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) {
    for (const url of sheetReads) await requests[role](url, 'GET', undefined, 403);
    for (const [url, method, body] of sheetWrites) await requests[role](url, method, body, 403);
  }

  // More than a hundred chosen services fit in a request, to preview, invoice and credit them.
  fixture('clear-limits');
  const chosen = [];
  for (let index = 0; index < 6; index++) {
    const routes = Array.from({ length: 20 }, (_, day) => ({ origin_id: airport, destination_id: lodging, scheduled_at: `2031-06-${String(day + 1).padStart(2, '0')}T14:30:00-04:00`, mode: 'private', rate: { choice: 'authorized', id: rate.id, revision: rate.revision } }));
    chosen.push(...(await reserve('2031-06-01', { routes })).routes.map(row => row.id));
  }
  const many = { invoice_date: '2031-05-01', service_ids: chosen };
  assert.ok(chosen.length === 120 && JSON.stringify(many).length > 4096);
  const large = (await finance(preview, 'POST', many)).data;
  assert.deepEqual([large.lines.length, large.total_amount, large.obstacles], [120, '7800.00', []]);
  const largeIssued = (await finance(invoices, 'POST', cmd({ ...many, fingerprint: large.fingerprint }))).data;
  const largeAsked = (await finance(credits, 'POST', cmd({ invoice_id: largeIssued.id, service_ids: chosen, reason: 'Motivo' }))).data;
  assert.deepEqual([largeIssued.total_amount, largeAsked.total_amount, largeAsked.voids_invoice], ['7800.00', '7800.00', true]);

  await checkSupplierInvoicesHttp({ guest, requests, fixture, users, make, reserve, branchReserve: day => reserve(day, { actor: branch }), airport, zone, verdict, today, period: shut });
  await checkExpensesHttp({ guest, requests, fixture, reserve, branchReserve: day => reserve(day, { actor: branch }), verdict, today });

  const reads = [pending, invoices, `${invoices}/${issued.id}`, exceptions, credits, `${credits}/${asked.id}`];
  for (const url of reads) await guest.request(url, 'GET', undefined, 401);
  for (const url of [preview, invoices, pdf]) await guest.request(url, 'POST', {}, 419);
  for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) {
    for (const url of reads) await requests[role](url, 'GET', undefined, 403);
    await requests[role](preview, 'POST', fortnight, 403);
    await requests[role](invoices, 'POST', issue, 403);
    await requests[role](pdf, 'POST', { operation_id: randomUUID() }, 403);
  }
}

/** From a service that a supplier completed to what is owed for it, and what happens when Operations changes it afterwards. */
async function checkSupplierInvoicesHttp({ guest, requests, fixture, users, make, reserve, branchReserve, airport, zone, verdict, today, period }) {
  fixture('clear-limits');
  const { administrator, finance, operations, 'mfa-admin-branch': branch } = requests;
  const missing = randomUUID();
  const payable = '/finance/payable-services';
  const bills = '/finance/supplier-invoices';
  const july = 'from=2031-07-01&to=2031-07-31';
  const supplier = await make('/parties/suppliers', { services: ['transport'], partner: { name: 'Transporte Por Pagar' } });
  const agree = (amount, vehicle) => make('/rates/supplier-transfers', { ...agreedTransfer(supplier.id, airport, zone, '2031-07-01'), ends_on: '2031-07-31', amount, vehicle });
  await agree('41.37', 'SUV Acordada');
  const performed = async (reservation, day, reason) => {
    const row = (await administrator(`/operations/services?date=${day}`)).data.find(service => service.reservation_id === reservation.id);
    let { revision } = (await administrator(`/operations/missions/${row.mission_id}/assignment`, 'POST', cmd({ assignment: { kind: 'supplier', supplier_id: supplier.id }, reason }, row.revision))).data;
    for (const target_status of ['in_progress', 'completed']) {
      ({ revision } = (await administrator(`/operations/missions/${row.mission_id}/transitions`, 'POST', cmd({ target_status }, revision))).data);
    }
    return row.id;
  };
  const sold = await reserve('2031-07-02');
  const one = await performed(sold, '2031-07-02');
  const two = await performed(await reserve('2031-07-03'), '2031-07-03');
  const ofBranch = await performed(await branchReserve('2031-07-04'), '2031-07-04');
  const early = await performed(await reserve('2031-06-28'), '2031-06-28', 'Servicio urgente');

  // What there is to settle, with the reason of what cannot be yet.
  const listed = async (query = july, actor = finance) => (await actor(`${payable}?${query}`)).data;
  const [first] = await listed();
  assert.deepEqual([first.service_id, first.reservation_code, first.supplier, first.currency, first.committed_amount, first.cost_revision, first.reason, first.execution_status],
    [one, sold.code, { id: supplier.id, name: 'Transporte Por Pagar' }, 'USD', '41.37', 1, null, 'completed']);
  assert.deepEqual((await listed(`${july}&supplier_id=${supplier.id}&currency=USD&execution_status=completed&page=1`)).map(row => row.service_id), [one, two, ofBranch]);
  assert.deepEqual((await listed(`from=2031-06-28&to=2031-06-28&supplier_id=${supplier.id}`)).map(row => [row.service_id, row.committed_amount, row.reason, row.unrated_reason]), [[early, null, 'cost_none', 'Servicio urgente']]);
  assert.deepEqual((await listed(july, branch)).map(row => row.service_id), [ofBranch]);
  await branch(`${payable}?${july}&branch_id=branch-b`, 'GET', undefined, 403);
  for (const query of ['', 'from=2031-07-01', 'from=2031-07-02&to=2031-07-01', 'from=2031-01-01&to=2031-12-31', `${july}&currency=EUR`, `${july}&execution_status=pending`, `${july}&page=0`, `${july}&other=1`]) {
    await finance(`${payable}?${query}`, 'GET', undefined, 422);
  }

  // What matches is owed at once.
  const line = (service_id, fields = {}) => ({ service_id, amount: '41.37', cost_revision: 1, no_show: false, ...fields });
  const bill = { supplier_id: supplier.id, number: 'fp 001', invoice_date: today, currency: 'USD', total_amount: '41.37', lines: [line(one)] };
  const registering = cmd(bill);
  const owed = (await finance(bills, 'POST', registering)).data;
  assert.deepEqual([owed.id, owed.status, owed.revision, owed.number, owed.rate, owed.total_amount, owed.committed_amount, owed.difference_amount, owed.approval_id, 'approval' in owed],
    [registering.operation_id, 'registered', 1, 'fp 001', '61.50000000', '41.37', '41.37', '0.00', null, false]);
  assert.deepEqual((await finance(bills, 'POST', registering)).data, owed);
  assert.equal((await finance(bills, 'POST', { ...registering, number: 'FP-002' }, 409)).error.code, 'conflict');
  assert.deepEqual((await finance(`/finance/entries/${owed.entry_id}`)).data.lines.map(row => [row.account.role, row.debit, row.credit, row.amount]),
    [['cost', '2544.26', '0.00', '41.37'], ['payable', '0.00', '2544.26', '-41.37']]);
  const other = { ...bill, number: 'FP-002', lines: [line(two)] };
  for (const [fields, code] of [[{ number: 'FP001' }, 'invoice_number_repeated'], [{ lines: [line(one)] }, 'service_invoiced'], [{ lines: [line(two, { cost_revision: 2 })] }, 'service_changed'],
    [{ lines: [line(early)] }, 'service_changed'], [{ invoice_date: '2025-01-02' }, 'period_not_open']]) {
    const { error } = await finance(bills, 'POST', cmd({ ...other, ...fields }), 409);
    assert.deepEqual([error.code, Object.keys(error).sort()], [code, ['code', 'message']]);
    assert.doesNotMatch(error.message, /[0-9]/);
  }
  for (const fields of [{ without_document: true }, { number: undefined }, { number: undefined, without_document: false }, { number: ' ' }, { number: undefined, without_document: true }, { reason: 'Sobra' }, { total_amount: '41.38' },
    { total_amount: 41.37 }, { currency: 'DOP' }, { invoice_date: '2031-07-31' }, { lines: [] }, { lines: [line(two), line(two)] }, { lines: [{ service_id: two, amount: '41.37' }] }, { lines: [line(two, { committed_amount: '1.00' })] },
    { lines: [line(two, { amount: '40.00' })], total_amount: '40.00' }, { supplier_id: undefined }]) await finance(bills, 'POST', cmd({ ...other, ...fields }), 422);
  await finance(bills, 'POST', cmd({ ...other, supplier_id: missing }), 404);
  await finance(bills, 'POST', cmd({ ...other, lines: [line(missing)] }), 404);

  // What does not match, or has no document, waits for somebody else and owes nothing meanwhile.
  const waiting = (await finance(bills, 'POST', cmd({ ...other, total_amount: '45.00', lines: [line(two, { amount: '45.00' })], reason: 'Cobró la espera' }))).data;
  assert.deepEqual([waiting.status, waiting.committed_amount, waiting.difference_amount, waiting.entry_id, waiting.needs_approval], ['pending', '41.37', '3.63', null, true]);
  assert.ok((await finance('/finance/approvals?status=pending')).data.some(row => row.id === waiting.approval_id && row.kind === 'supplier_invoice'));
  await finance(verdict(waiting.approval_id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  const toDecide = (await administrator(`${bills}/${waiting.id}`)).data;
  assert.deepEqual([toDecide.obstacles, toDecide.approval.reason, toDecide.lines.map(row => [row.service_id, row.committed_amount, row.total_amount, row.changes])], [[], 'Cobró la espera', [[two, '41.37', '45.00', []]]]);
  await administrator(verdict(waiting.approval_id), 'POST', cmd({ decision: 'approved' }, 1));
  const accepted = (await finance(`${bills}/${waiting.id}`)).data;
  assert.deepEqual([accepted.status, accepted.revision, accepted.approval.status, accepted.committed_amount], ['registered', 2, 'approved', '41.37']);
  const own = (await branch(bills, 'POST', cmd({ supplier_id: supplier.id, without_document: true, invoice_date: today, currency: 'USD', total_amount: '41.37', lines: [line(ofBranch)], reason: 'No entrega factura' }))).data;
  assert.deepEqual([own.status, own.number, own.branch_id], ['pending', null, 'branch-a']);
  assert.deepEqual(await listed(), []);
  await branch(verdict(own.approval_id), 'POST', cmd({ decision: 'rejected' }, 1), 403);
  await finance(verdict(own.approval_id), 'POST', cmd({ decision: 'rejected' }, 1));
  assert.deepEqual((await listed()).map(row => row.service_id), [ofBranch]);

  // A branch neither sees nor takes what is of others.
  assert.deepEqual((await branch(bills)).data.map(row => row.id), [own.id]);
  await branch(`${bills}/${owed.id}`, 'GET', undefined, 404);
  await branch(`${bills}/${owed.id}/void`, 'POST', cmd({ reason: 'Motivo' }, 1), 404);
  await branch(bills, 'POST', cmd(other), 404);
  assert.deepEqual((await finance(`${bills}?status=registered&supplier_id=${supplier.id}&currency=USD&from=${today}&to=${today}&page=1`)).data.map(row => row.id).sort(), [owed.id, waiting.id].sort());
  for (const query of ['status=paid', 'supplier_id=1', 'page=0', 'number=1']) await finance(`${bills}?${query}`, 'GET', undefined, 422);
  await finance(`${bills}/${missing}`, 'GET', undefined, 404);

  // Operations stays free to change the cost: the invoice does not move and Finance sees it.
  const exceptions = `${bills}/exceptions?${july}`;
  assert.deepEqual((await finance(exceptions)).data, []);
  const dearer = await agree('50.00', 'SUV Nueva');
  await administrator(`/operations/services/${one}/costs`, 'POST', cmd({ rate_id: dearer.id, reason: 'Subió la tarifa' }, 1));
  const [changed] = (await finance(`${exceptions}&supplier_id=${supplier.id}`)).data;
  assert.deepEqual([changed.invoice_id, changed.service_id, changed.differences, changed.invoiced.committed_amount, changed.current.committed_amount], [owed.id, one, ['cost'], '41.37', '50.00']);
  assert.deepEqual((await finance(`${bills}/${owed.id}`)).data.lines.map(row => [row.committed_amount, row.changes]), [['41.37', ['cost']]]);
  assert.deepEqual((await branch(exceptions)).data, []);
  await finance(`${bills}/exceptions`, 'GET', undefined, 422);

  await checkSupplierPaymentsHttp({ guest, requests, fixture, users, supplier, owed, waiting, today, verdict });

  // Voiding it needs another person, and with the month closed it waits.
  const voiding = `${bills}/${owed.id}/void`;
  for (const reason of [undefined, ' ', '\u200b']) await finance(voiding, 'POST', cmd({ reason }, 1), 422);
  await finance(voiding, 'POST', cmd({ reason: 'Motivo' }, 2), 409);
  const asking = cmd({ reason: 'El proveedor la rehace' }, 1);
  const asked = (await finance(voiding, 'POST', asking)).data;
  assert.deepEqual((await finance(voiding, 'POST', asking)).data, asked);
  assert.deepEqual([asked.kind, asked.status], ['supplier_invoice_void', 'pending']);
  const affected = (await administrator(`/finance/approvals/${asked.id}/supplier-applications`)).data;
  assert.deepEqual(affected.map(row => [row.invoice_id, row.amount]), [[owed.id, '0.01']]);
  await finance(verdict(asked.id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  const reopen = await period(today);
  assert.equal((await finance(bills, 'POST', cmd({ ...bill, number: 'FP-003', lines: [line(ofBranch)] }), 409)).error.code, 'period_not_open');
  await administrator(verdict(asked.id), 'POST', cmd({ decision: 'approved' }, 1), 409);
  await reopen();
  await administrator(verdict(asked.id), 'POST', cmd({ decision: 'approved' }, 1));
  const remaining = (await finance(`/finance/supplier-payments/${affected[0].payment_id}`)).data;
  assert.equal(remaining.status, 'posted');
  assert.ok(remaining.allocations[0].release_entry_id);
  const gone = (await finance(`${bills}/${owed.id}`)).data;
  assert.deepEqual([gone.status, gone.revision, gone.void.status, gone.void.reason], ['voided', 2, 'approved', 'El proveedor la rehace']);
  assert.deepEqual((await finance(`/finance/entries/${gone.void.entry_id}`)).data.lines.map(row => [row.account.role, row.debit, row.credit]), [['payable', '2544.26', '0.00'], ['cost', '0.00', '2544.26']]);
  assert.deepEqual((await listed()).map(row => [row.service_id, row.committed_amount, row.cost_revision]), [[one, '50.00', 2], [ofBranch, '41.37', 1]]);
  // Its number and its service are free again.
  await finance(bills, 'POST', cmd({ ...bill, total_amount: '50.00', lines: [line(one, { amount: '50.00', cost_revision: 2 })] }));
  const noDocBill = (await finance(bills, 'POST', cmd({
    supplier_id: supplier.id, without_document: true, invoice_date: today, currency: 'USD', total_amount: '41.37',
    lines: [line(ofBranch)], reason: 'Sin factura impresa',
  }))).data;
  await administrator(verdict(noDocBill.approval_id), 'POST', cmd({ decision: 'approved' }, 1));
  const usdMoves = (await finance(`/finance/supplier-statement?supplier_id=${supplier.id}&currency=USD`)).data;
  assert.equal(usdMoves.find(row => row.type === 'invoice' && row.id === noDocBill.id)?.document, null);
  const cashPay = (await finance('/finance/supplier-payments', 'POST', cmd({
    supplier_id: supplier.id, branch_id: 'branch-a', method: 'cash', currency: 'DOP', payment_date: today, amount: '1.00', allocations: [],
  }))).data;
  await administrator(verdict(cashPay.approval_id), 'POST', cmd({ decision: 'approved' }, 1));
  const dopMoves = (await finance(`/finance/supplier-statement?supplier_id=${supplier.id}&currency=DOP`)).data;
  assert.equal(dopMoves.find(row => row.type === 'payment' && row.id === cashPay.id)?.document, null);

  // Nobody who sells or books reads any of it, and agreeing prices does not register invoices.
  fixture('clear-limits');
  const reads = [`${payable}?${july}`, bills, `${bills}/${owed.id}`, exceptions];
  for (const url of reads) await guest.request(url, 'GET', undefined, 401);
  for (const url of [bills, voiding]) await guest.request(url, 'POST', {}, 419);
  for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) {
    for (const url of reads) await requests[role](url, 'GET', undefined, 403);
    await requests[role](bills, 'POST', registering, 403);
    await requests[role](voiding, 'POST', asking, 403);
  }
  assert.equal((await operations(`/operations/services/${one}/costs`)).data[0].amount, '50.00');
  for (const role of ['reservations', 'sales']) await requests[role](`/operations/services/${one}/costs`, 'GET', undefined, 403);
  // The customer voucher and the agency invoice cover the very service that has both an old and a new supplier cost.
  const reservation = `/reservations/${sold.id}`;
  const voucher = (await requests.reservations(`${reservation}/voucher`)).data;
  const issued = (await requests.reservations(`${reservation}/voucher/issues`, 'POST', cmd({}, voucher.revision))).data;
  const printed = pdfText((await requests.reservations(`${reservation}/voucher/issues/${issued.id}/pdf`)).pdf);
  assert.ok(printed.includes(sold.code));
  const selection = { invoice_date: '2031-05-01', service_ids: [sold.routes[0].id] };
  const preview = (await finance('/finance/invoices/preview', 'POST', selection)).data;
  const sale = (await finance('/finance/invoices', 'POST', cmd({ ...selection, fingerprint: preview.fingerprint }))).data;
  const invoice = pdfText((await finance(`/finance/invoices/${sale.id}/pdf`, 'POST', { operation_id: randomUUID() })).pdf);
  assert.ok(invoice.includes('Agencia Facturas') && invoice.includes('65.00 USD'));
  for (const text of [printed, invoice, JSON.stringify([voucher, preview, sale, await requests.reservations(reservation),
    await finance('/finance/billable-services?fortnight_start=2031-07-01')])]) {
    assert.doesNotMatch(text, new RegExp(`Por Pagar|41\\.37|50\\.00|supplier_invoice|supplier_payment|TRX-SYNTH|${supplier.id}|${owed.id}`, 'i'));
  }
}

async function checkSupplierPaymentsHttp({ guest, requests, fixture, users, supplier, owed, waiting, today, verdict }) {
  fixture('clear-limits');
  const { administrator, finance, 'mfa-admin-branch': branch } = requests;
  const path = '/finance/supplier-payments';
  const allocation = { invoice_id: owed.id, amount: '0.01' };
  const payment = { supplier_id: supplier.id, branch_id: 'branch-b', method: 'transfer', reference: 'TRX-SYNTH', amount: '1.00',
    payment_date: today, currency: 'USD', allocations: [allocation] };
  const cash = { ...payment, method: 'cash', reference: undefined, allocations: [] };
  const pending = `${path}/pending-cash?branch_id=branch-b&currency=USD&through=${today}`;
  const decision = (id, decision = 'approved') => finance(verdict(id), 'POST', cmd({ decision }, 1));
  const warning = async expected => assert.deepEqual((await finance(pending)).data, { pending: expected });
  await warning(false);
  const advance = (await administrator(path, 'POST', cmd(cash))).data;
  await warning(true);
  await decision(advance.approval_id, 'rejected');
  await warning(false);
  assert.equal((await finance(`${path}/${advance.id}`)).data.status, 'rejected');
  for (const fields of [{ amount: 1 }, { method: 'card' }, { reference: undefined }, { reference: {} }, { reference: '4111 1111 1111 1111' },
    { allocations: undefined }, { allocations: {} }, { allocations: [allocation, allocation] }, { allocations: [{ ...allocation, amount: '1.01' }] },
    { allocations: [{ ...allocation, rate: '61' }] }, { approval_id: randomUUID() }]) {
    await administrator(path, 'POST', cmd({ ...payment, ...fields }), 422);
  }
  await administrator(path, 'POST', cmd({ ...payment, supplier_id: randomUUID() }), 404);
  await administrator(path, 'POST', cmd({ ...payment, currency: 'DOP' }), 409);
  const sameRegistrar = (await finance(path, 'POST', cmd(payment))).data;
  await finance(verdict(sameRegistrar.approval_id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  await administrator(verdict(sameRegistrar.approval_id), 'POST', cmd({ decision: 'rejected' }, 1));
  const create = cmd(payment);
  const proposed = (await administrator(path, 'POST', create)).data;
  const detail = `${path}/${proposed.id}`;
  const balancesPath = '/finance/supplier-invoice-balances';
  const [owedBal] = (await finance(`${balancesPath}?invoice_id=${owed.id}`)).data;
  assert.deepEqual([owedBal.invoice_id, owedBal.number, owedBal.entry_number, owedBal.total_amount, owedBal.paid_amount, owedBal.pending_amount, owedBal.balance, owedBal.status, owedBal.registered_by_user_id],
    [owed.id, owed.number, owed.entry_number, '41.37', '0.00', '0.01', '41.37', 'open', users.finance.id]);
  assert.deepEqual([proposed.id, proposed.status, proposed.entry_id, proposed.rate], [create.operation_id, 'pending', null, null]);
  assert.deepEqual((await administrator(path, 'POST', create)).data, proposed);
  await administrator(path, 'POST', { ...create, amount: '2.00' }, 409);
  await administrator(verdict(proposed.approval_id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  assert.deepEqual((await finance(detail)).data.allocations, [{
    ...allocation, invoice_number: owed.number, invoice_date: owed.invoice_date, invoice_total_amount: owed.total_amount,
    settled_before: '0.00', entry_id: null, release_entry_id: null,
  }]);
  await decision(proposed.approval_id);
  const posted = (await finance(detail)).data;
  const [owedAfterPay] = (await finance(`${balancesPath}?supplier_id=${supplier.id}&currency=USD&status=open&from=${today}&to=${today}&page=1`)).data.filter(row => row.invoice_id === owed.id);
  assert.deepEqual([owedAfterPay.paid_amount, owedAfterPay.pending_amount, owedAfterPay.balance, owedAfterPay.status], ['0.01', '0.00', '41.36', 'open']);
  assert.deepEqual([posted.status, posted.revision, posted.rate, posted.approval.status], ['posted', 2, '61.50000000', 'approved']);
  assert.ok(posted.entry_id && posted.allocations[0].entry_id);
  const filters = `supplier_id=${supplier.id}&currency=USD&branch_id=branch-b&status=posted&from=${today}&to=${today}&page=1`;
  assert.deepEqual((await finance(`${path}?${filters}`)).data.map(row => row.id), [proposed.id]);
  await finance(`${path}?status=voided`, 'GET', undefined, 422);
  fixture('clear-limits');
  const applyPath = detail + '/applications';
  const history = '/finance/supplier-applications';
  const byPayment = history + '?payment_id=' + posted.id;
  const byInvoice = history + '?invoice_id=' + owed.id;
  const useAdvance = cmd({ invoice_id: owed.id, amount: '0.99' });
  await guest.request(byPayment, 'GET', undefined, 401);
  await requests.sales(byPayment, 'GET', undefined, 403);
  await requests.sales(applyPath, 'POST', useAdvance, 403);
  await branch(applyPath, 'POST', useAdvance, 404);
  await branch(byPayment, 'GET', undefined, 404);
  await finance(history, 'GET', undefined, 422);
  await finance(byPayment + '&invoice_id=' + owed.id, 'GET', undefined, 422);
  await administrator(applyPath, 'POST', cmd({ ...allocation, amount: '0.00' }), 422);
  const applied = (await finance(applyPath, 'POST', useAdvance)).data;
  assert.deepEqual((await finance(applyPath, 'POST', useAdvance)).data, applied);
  await finance(applyPath, 'POST', { ...useAdvance, amount: '0.98' }, 409);
  assert.deepEqual([applied.payment_number, applied.invoice_number, applied.application_date, applied.applied_by_user_id, applied.status],
    [posted.entry_number, owed.number, today, users.finance.id, 'applied']);
  assert.deepEqual([applied.invoice_balance, applied.unapplied_amount], ['40.37', '0.00']);
  assert.equal((await finance(byPayment)).remaining_amount, '0.00');
  assert.equal((await finance(byInvoice)).remaining_amount, '40.37');
  assert.deepEqual((await finance(detail)).data.allocations, posted.allocations);
  const releasePath = history + '/' + applied.id + '/release';
  const releaseRequest = cmd({ reason: 'Imputación incorrecta' }, 1);
  await administrator(releasePath, 'POST', cmd({ reason: ' ' }, 1), 422);
  await branch(releasePath, 'POST', releaseRequest, 404);
  const release = (await administrator(releasePath, 'POST', releaseRequest)).data;
  assert.deepEqual((await administrator(releasePath, 'POST', releaseRequest)).data, release);
  assert.equal((await finance(byPayment)).data[0].release.status, 'pending');
  await administrator(verdict(release.id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  await decision(release.id);
  const afterRelease = await finance(byPayment);
  assert.deepEqual([afterRelease.remaining_amount, afterRelease.data[0].release.status, afterRelease.data[0].status], ['0.99', 'approved', 'released']);
  assert.ok(afterRelease.data[0].release.entry_id);
  fixture('clear-limits');
  const undo = detail + '/reversal';
  const ask = cmd({ reason: 'Referencia incorrecta' }, 2);
  await administrator(undo, 'POST', cmd({ reason: ' ' }, 2), 422);
  await administrator(undo, 'POST', cmd({ reason: 'Motivo' }, 1), 409);
  const reversal = (await administrator(undo, 'POST', ask)).data;
  assert.deepEqual((await administrator(undo, 'POST', ask)).data, reversal);
  const releases = `/finance/approvals/${reversal.id}/supplier-applications`;
  const lines = (await finance(releases)).data;
  assert.deepEqual(lines.map(row => [row.payment_id, row.invoice_id, row.invoice_number, row.invoice_date, row.payment_date, row.payment_amount, row.entry_id]),
    [[posted.id, owed.id, owed.number, owed.invoice_date, payment.payment_date, payment.amount, posted.allocations[0].entry_id]]);
  await administrator(verdict(reversal.id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  await decision(reversal.id);
  const reversed = (await administrator(detail)).data;
  assert.equal(reversed.status, 'reversed');
  assert.ok(reversed.reversal.entry_id && reversed.allocations[0].release_entry_id);
  assert.equal((await finance(`${balancesPath}?invoice_id=${owed.id}`)).data[0].balance, '41.37');
  assert.deepEqual((await branch(`${balancesPath}?invoice_id=${owed.id}`)).data, []);
  for (const query of ['status=voided', 'supplier_id=1', 'currency=EUR', 'page=0']) await finance(`${balancesPath}?${query}`, 'GET', undefined, 422);
  const agingPath = '/finance/payables-aging';
  const agingRes = await finance(`${agingPath}?supplier_id=${supplier.id}&currency=USD`);
  assert.equal(agingRes.data.length, 1);
  assert.equal(agingRes.totals[0].currency, 'USD');
  assert.ok(agingRes.as_of);
  assert.deepEqual((await branch(`${agingPath}?supplier_id=${supplier.id}&currency=USD`)).data, []);
  for (const query of ['supplier_id=1', 'currency=EUR', 'page=0']) await finance(`${agingPath}?${query}`, 'GET', undefined, 422);
  const stmtPath = '/finance/supplier-statement';
  const stmtRes = await finance(`${stmtPath}?supplier_id=${supplier.id}&currency=USD`);
  assert.deepEqual([stmtRes.supplier, stmtRes.currency, stmtRes.summary.payable, stmtRes.summary.unapplied], [owed.supplier, 'USD', agingRes.totals[0].total, '0.00']);
  assert.deepEqual(stmtRes.data.map(row => row.type).sort(), ['invoice', 'invoice', 'payment', 'payment_reversal']);
  assert.deepEqual(Object.fromEntries(stmtRes.data.map(row => [`${row.type}:${row.id}`, row.document])), {
    [`invoice:${owed.id}`]: owed.number,
    [`invoice:${waiting.id}`]: waiting.number,
    [`payment:${posted.id}`]: payment.reference,
    [`payment_reversal:${posted.id}`]: payment.reference,
  });
  assert.deepEqual((await branch(`${stmtPath}?supplier_id=${supplier.id}&currency=USD`)).summary, { invoiced: '0.00', voided: '0.00', paid: '0.00', balance: '0.00', payable: '0.00', unapplied: '0.00' });
  await finance(`${stmtPath}?supplier_id=${randomUUID()}&currency=USD`, 'GET', undefined, 404);
  for (const query of ['', `supplier_id=${supplier.id}`, 'currency=USD', `supplier_id=1&currency=USD`, `supplier_id=${supplier.id}&currency=EUR`, `supplier_id=${supplier.id}&currency=USD&page=0`]) {
    await finance(`${stmtPath}?${query}`, 'GET', undefined, 422);
  }
  await branch(detail, 'GET', undefined, 404);
  await branch(pending, 'GET', undefined, 403);
  await branch(releases, 'GET', undefined, 403);
  await branch(path, 'POST', cmd(payment), 403);
  await branch(undo, 'POST', ask, 404);
  for (const url of [path, detail, releases, pending, balancesPath, agingPath, `${stmtPath}?supplier_id=${supplier.id}&currency=USD`]) {
    await guest.request(url, 'GET', undefined, 401);
    for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) await requests[role](url, 'GET', undefined, 403);
  }
  for (const [url, body] of [[path, create], [undo, ask]]) {
    await guest.request(url, 'POST', {}, 419);
    for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) await requests[role](url, 'POST', body, 403);
  }
  // Leave one live application for the invoice void and the closed-month retry.
  await decision((await administrator(path, 'POST', cmd(payment))).data.approval_id);
  fixture('clear-limits');
}

async function checkExpensesHttp({ guest, requests, fixture, reserve, branchReserve, verdict, today }) {
  fixture('clear-limits');
  const { administrator, finance, 'mfa-admin-branch': branch } = requests;
  const missing = randomUUID();
  const path = '/finance/expenses';
  const lookup = '/finance/reservations';
  const resAgency = await reserve('2031-07-05');
  const resBranch = await branchReserve('2031-07-06');

  // Seed cash in branch-a DOP on today so cash expenses succeed, while exceeding it returns cash_insufficient.
  await finance('/finance/receipts', 'POST', cmd({
    agency_id: resAgency.agency_id, branch_id: 'branch-a', method: 'cash', currency: 'DOP', amount: '200.00', receipt_date: today,
  }));

  // Reservation lookup via published Reservations contract.
  assert.equal((await finance(`${lookup}?code=${resAgency.code}`)).data.reservation_id, resAgency.id);
  assert.equal((await branch(`${lookup}?code=${resBranch.code}`)).data.reservation_id, resBranch.id);
  await branch(`${lookup}?code=${resAgency.code}`, 'GET', undefined, 404);
  await finance(`${lookup}?code=R-999999`, 'GET', undefined, 404);
  for (const query of ['', '?code=123', `?code=${resAgency.code}&extra=1`]) {
    await finance(`${lookup}${query}`, 'GET', undefined, 422);
  }

  // Register cash DOP expense with receipt, idempotent retry, and duplicate receipt conflict.
  const firstPayload = {
    branch_id: 'branch-a', method: 'cash', currency: 'DOP', amount: '45.00', expense_date: today,
    category: 'fuel', recipient: 'Chofer HTTP', merchant: 'Bomba Este', receipt_number: 'BE-001',
  };
  const createFirst = cmd(firstPayload);
  const first = (await finance(path, 'POST', createFirst)).data;
  assert.deepEqual([first.id, first.status, first.revision, first.without_receipt, first.category],
    [createFirst.operation_id, 'registered', 1, false, 'fuel']);
  assert.deepEqual((await finance(path, 'POST', createFirst)).data, first);
  await finance(path, 'POST', { ...createFirst, amount: '46.00' }, 409);
  assert.equal((await finance(path, 'POST', cmd({ ...firstPayload, merchant: ' bomba  este ', receipt_number: 'be - 001' }), 409)).error.code, 'expense_receipt_repeated');
  assert.equal((await finance(path, 'POST', cmd({ ...firstPayload, amount: '999999.00', receipt_number: 'BE-002' }), 409)).error.code, 'cash_insufficient');
  const [year, month] = today.slice(0, 7).split('-').map(Number);
  const openNoRateMonth = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
  await finance('/finance/periods', 'POST', cmd({ month: openNoRateMonth }));
  assert.equal((await finance(path, 'POST', cmd({ ...firstPayload, currency: 'USD', method: 'transfer', expense_date: `${openNoRateMonth}-15`, receipt_number: 'BE-003' }), 409)).error.code, 'rate_missing');
  assert.equal((await finance(path, 'POST', cmd({ ...firstPayload, expense_date: '2025-01-02', receipt_number: 'BE-004' }), 409)).error.code, 'period_not_open');

  // Register USD transfer expense without receipt linked to reservation, and category other requiring description.
  const noReceipt = (await branch(path, 'POST', cmd({
    branch_id: 'branch-a', method: 'transfer', currency: 'USD', amount: '12.50', expense_date: today,
    category: 'other', description: 'Souvenirs de emergencia', recipient: 'Guía HTTP',
    reservation_id: resBranch.id, no_receipt_reason: 'Puesto ambulante sin comprobante',
  }))).data;
  assert.deepEqual([noReceipt.without_receipt, noReceipt.reservation_id, noReceipt.reservation_code, noReceipt.rate],
    [true, resBranch.id, resBranch.code, '61.50000000']);
  assert.equal((await finance(`/finance/entries/${noReceipt.entry_id}`)).data.lines[0].account.role, 'expense_other');
  await finance(path, 'POST', cmd({ ...firstPayload, reservation_id: resAgency.id, receipt_number: 'BE-005' }));
  await branch(path, 'POST', cmd({ ...firstPayload, reservation_id: resAgency.id, receipt_number: 'BE-006' }), 404);
  await branch(path, 'POST', cmd({ ...firstPayload, branch_id: 'branch-b', receipt_number: 'BE-007' }), 403);

  // Validation errors (422).
  for (const bad of [
    { amount: '0.00' }, { method: 'terminal' }, { currency: 'EUR' }, { category: 'invalid' },
    { category: 'other', description: undefined }, { category: 'other', description: '  ' },
    { recipient: ' ' }, { merchant: undefined }, { receipt_number: undefined },
    { no_receipt_reason: 'Motivo' }, { merchant: undefined, receipt_number: undefined },
  ]) {
    await finance(path, 'POST', cmd({ ...firstPayload, ...bad }), 422);
  }

  // List filters and detail.
  assert.deepEqual((await finance(`${path}?category=other&without_receipt=true&branch_id=branch-a&from=${today}&to=${today}&page=1`)).data.map(row => row.id), [noReceipt.id]);
  assert.ok((await branch(`${path}?without_receipt=false`)).data.some(row => row.id === first.id));
  await branch(`${path}?branch_id=branch-b`, 'GET', undefined, 403);
  for (const query of ['category=unknown', 'without_receipt=yes', 'status=pending', 'page=0']) {
    await finance(`${path}?${query}`, 'GET', undefined, 422);
  }
  assert.equal((await finance(`${path}/${first.id}`)).data.registered_by_name, 'Synthetic session user');
  await finance(`${path}/${missing}`, 'GET', undefined, 404);

  // Void request, same-person rejection, second-person rejection & approval, receipt number freed.
  const voidPath = `${path}/${first.id}/void`;
  await finance(voidPath, 'POST', cmd({ reason: ' ' }, 1), 422);
  await finance(voidPath, 'POST', cmd({ reason: 'Motivo' }, 2), 409);
  const asking = cmd({ reason: 'Comprobante equivocado' }, 1);
  const asked = (await finance(voidPath, 'POST', asking)).data;
  assert.deepEqual((await finance(voidPath, 'POST', asking)).data, asked);
  assert.equal(asked.kind, 'expense_void');
  await finance(verdict(asked.id), 'POST', cmd({ decision: 'approved' }, 1), 403);
  await administrator(verdict(asked.id), 'POST', cmd({ decision: 'rejected' }, 1));
  assert.equal((await finance(`${path}/${first.id}`)).data.status, 'registered');
  const askedAgain = (await finance(voidPath, 'POST', cmd({ reason: 'Confirmado anular' }, 1))).data;
  await administrator(verdict(askedAgain.id), 'POST', cmd({ decision: 'approved' }, 1));
  const voided = (await finance(`${path}/${first.id}`)).data;
  assert.deepEqual([voided.status, voided.revision, voided.void.status], ['voided', 2, 'approved']);
  // Receipt BE-001 is free again after voiding.
  await finance(path, 'POST', cmd(firstPayload));

  // Income statement and trial balance include expenses cleanly.
  const isRes = (await finance(`/finance/income-statement?from=${today}&to=${today}`)).data;
  assert.ok(isRes.other_expenses.accounts.some(acc => acc.code === '6106'));
  assert.equal((await finance(`/finance/trial-balance?from=${today}&to=${today}`)).data.balanced, true);

  // Auth & permissions.
  for (const url of [path, `${path}/${first.id}`, `${lookup}?code=${resAgency.code}`]) {
    await guest.request(url, 'GET', undefined, 401);
    for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) {
      await requests[role](url, 'GET', undefined, 403);
    }
  }
  for (const [url, body] of [[path, cmd(firstPayload)], [voidPath, asking]]) {
    await guest.request(url, 'POST', {}, 419);
    for (const role of ['reservations', 'operations', 'sales', 'support-enrolled']) {
      await requests[role](url, 'POST', body, 403);
    }
  }
  fixture('clear-limits');
}
