import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { launchDeploymentHttp } from '../../../scripts/platform/lifecycle/http.mjs';
import { launchDeploymentWorker } from '../../../scripts/platform/lifecycle/worker.mjs';

export const invitee = 'lifecycle-invitee@example.invalid';
const password = 'synthetic-not-loginable';
const adminEmail = 'lifecycle-admin@example.invalid';
const start = '/session/mfa/recovery/start';
const confirm = '/session/mfa/recovery/confirm';

export async function loopbackOrigin() {
  const socket = createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${socket.address().port}`;
  await new Promise(resolve => socket.close(resolve));
  return origin;
}

function client(origin, original = []) {
  const cookies = new Map(original);
  let csrf;
  return {
    cookies: () => [...cookies],
    async request(path = '/session', { body, status = 200, headers } = {}) {
      const response = await fetch(origin + '/api/apollo/v1' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Accept: 'application/json', Origin: origin, 'Content-Type': 'application/json',
          Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
          ...(csrf ? { 'X-CSRF-TOKEN': csrf } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000),
      });
      assert.equal(response.status, status, path);
      for (const header of response.headers.getSetCookie()) {
        const cookie = header.split(';')[0];
        const separator = cookie.indexOf('=');
        cookies.set(cookie.slice(0, separator), cookie.slice(separator + 1));
      }
      const { data } = await response.json();
      csrf = data?.csrf_token ?? csrf;
      return data;
    },
  };
}

export async function seedAccess(source, seed, code) {
  const http = await launchDeploymentHttp(source.descriptorFile);
  try {
    const admin = client(http.origin);
    await admin.request();
    const loggedIn = await admin.request('/session/login', { body: { email: adminEmail, password, code: code('JBSWY3DPEHPK3PXP') } });
    assert.equal(loggedIn.authenticated, true);
    const grants = {};
    for (const [kind, target] of Object.entries(seed.targets)) {
      const { authorization_token } = await admin.request('/identity/mfa-recovery/authorizations', {
        body: { operation_id: randomUUID(), user_id: target.id, expected_revision: 0,
          reason: 'Synthetic restoration fixture approval', evidence_reference: 'SYNTHETIC-RESTORE' },
        headers: { 'X-Apollo-Membership': seed.adminMembership },
      });
      assert.match(authorization_token, /^[a-f0-9]{64}$/);
      grants[kind] = { email: target.email, password, authorization_token };
    }
    const challenged = client(http.origin);
    await challenged.request();
    const enrollment = await challenged.request(start, { body: grants.challenge });
    assert.match(enrollment.secret, /^[A-Z2-7]{16}$/);
    const login = client(http.origin);
    await login.request();
    assert.equal((await login.request('/session/login', { body: { email: invitee, password } })).authenticated, true);
    assert.ok((await login.request('/identity')).user_id > 0);
    return { session: login.cookies(), challenged: challenged.cookies(), challengeSecret: enrollment.secret, unusedGrant: grants.grant };
  } finally { await http.stop(); }
}

export async function checkActivatedAccess(target, seed, old, mail, code) {
  const http = await launchDeploymentHttp(target.descriptorFile);
  let worker;
  try {
    worker = await launchDeploymentWorker(target.descriptorFile);
    await client(http.origin, old.session).request('/identity', { status: 401 });

    const challenged = client(http.origin, old.challenged);
    await challenged.request();
    await challenged.request(confirm, { body: { code: code(old.challengeSecret) }, status: 409 });
    const fresh = client(http.origin);
    await fresh.request();
    await fresh.request(start, { body: old.unusedGrant, status: 422 });
    await fresh.request('/session/password/reset', { status: 422, body: {
      email: invitee, token: seed.token, password: 'Synthetic-new-password!924671', password_confirmation: 'Synthetic-new-password!924671',
    } });
    assert.equal((await fresh.request('/session/login', { body: { email: invitee, password } })).authenticated, true);
    assert.ok((await fresh.request('/identity')).user_id > 0);

    await fresh.request('/session/password/request', { body: { email: invitee }, status: 202 });
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && (mail.messages.length === 0 || target.sql('SELECT count(*) FROM jobs') !== '0')) await delay(100);
    assert.deepEqual(mail.messages.map(message => message.recipient), [invitee]);
    assert.equal(target.sql('SELECT count(*) FROM jobs'), '0');
    assert.equal(target.sql('SELECT count(*) FROM failed_jobs'), '0');
  } finally {
    try { await worker?.stop(); } finally { await http.stop(); }
  }
}
