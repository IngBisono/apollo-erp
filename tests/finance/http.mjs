import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = '/finance/exchange-rates';
const entries = '/finance/entries';
const cmd = (fields = {}, expected_revision = 0) => ({ operation_id: randomUUID(), expected_revision, ...fields });

export async function checkFinanceHttp(client, users, fixture) {
  fixture('clear-limits');
  const seeded = JSON.parse(fixture('finance-seed', undefined, { user_id: users.finance.id, membership_id: users.finance.membership }));
  const missing = randomUUID();
  const guest = client();
  for (const path of [base, `${base}/${missing}`, `${base}/${missing}/history`, entries, `${entries}/${missing}`]) {
    await guest.request(path, 'GET', undefined, 401);
  }
  await guest.request(base, 'POST', {}, 419);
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
    for (const url of [base, path, `${path}/history`, entries, `${entries}/${seeded.shared}`]) {
      assert.deepEqual(await requests[role](url, 'GET', undefined, 403), { error: { code: 'access_denied', message: 'Acceso no autorizado.' } });
    }
    await requests[role](base, 'POST', cmd({ rate_date: '2031-06-03', rate: '60' }), 403);
    await requests[role](path, 'PATCH', cmd({ rate: '61' }, 3), 403);
    await requests[role](`${path}/approval`, 'POST', cmd({}, 3), 403);
  }
  assert.equal((await finance(path)).data.revision, 3);
  console.log('Apollo finance HTTP, idempotency, permissions, branch scope and entries verified');
}
