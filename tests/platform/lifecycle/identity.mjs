import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { php, root } from '../../../scripts/core/runtime.mjs';
import { prepareDeployment } from '../../../scripts/platform/runtime-launcher.mjs';
import { recoveryLink } from '../../identity/smtp-sink.mjs';
import { setTimeout as delay } from 'node:timers/promises';

export async function runIdentityFixture(descriptor, file, action) {
  assert.ok(file === 'canonical-user.php' || (file === 'identity-delivery.php' && ['invite', 'verify'].includes(action)));
  const { environment } = prepareDeployment(descriptor);
  return new Promise((done, reject) => {
    const child = spawn(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'tests/platform/lifecycle', file), ...(action ? [action] : [])], {
      cwd: root, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = ''; let stderr = ''; let failed = false;
    const timer = setTimeout(() => { failed = true; child.kill('SIGKILL'); }, 45000);
    for (const [stream, append] of [[child.stdout, value => { stdout += value; }], [child.stderr, value => { stderr += value; }]]) {
      stream.on('data', value => {
        append(value.toString());
        if (Buffer.byteLength(stdout + stderr) > 4096) { failed = true; child.kill('SIGKILL'); }
      });
    }
    child.once('error', () => { failed = true; });
    child.once('close', code => {
      clearTimeout(timer);
      const token = file === 'canonical-user.php' ? 'Canonical lifecycle users and partners verified\n' : 'Dedicated identity delivery verified\n';
      if (!failed && code === 0 && stdout === token && stderr === '') done();
      else reject(new Error(`Dedicated identity fixture failed (${/^Dedicated identity delivery failed at ([a-z-]+)\.\n$/.exec(stderr)?.[1] ?? action ?? 'canonical-user'}).`));
    });
  });
}

export async function checkDedicatedIdentity(fixture, origin, mail, { canonical = true } = {}) {
  async function delivered(count) {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && (mail.messages.length < count || fixture.sql('SELECT count(*) FROM jobs') !== '0')) await delay(100);
    assert.equal(mail.messages.length, count, 'The deployment worker must deliver mail without a fixture drain');
    assert.equal(fixture.sql('SELECT count(*) FROM jobs'), '0');
    assert.equal(fixture.sql('SELECT count(*) FROM failed_jobs'), '0');
  }
  if (canonical) await runIdentityFixture(fixture.descriptorFile, 'canonical-user.php');
  await runIdentityFixture(fixture.descriptorFile, 'identity-delivery.php', 'invite');
  await delivered(1);
  const link = recoveryLink(mail.messages[0], origin);
  assert.equal(link.email, 'lifecycle-access@example.invalid');
  const session = await fetch(origin + '/api/apollo/v1/session', { signal: AbortSignal.timeout(15000) });
  assert.equal(session.status, 200);
  let data = (await session.json()).data;
  const cookies = new Map();
  const absorb = response => {
    for (const value of response.headers.getSetCookie()) {
      const first = value.split(';')[0]; const equals = first.indexOf('=');
      cookies.set(first.slice(0, equals), first.slice(equals + 1));
    }
  };
  const cookie = () => [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  absorb(session);
  const reset = () => fetch(origin + '/api/apollo/v1/session/password/reset', {
    method: 'POST', headers: { Cookie: cookie(), 'X-CSRF-TOKEN': data.csrf_token, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...link, password: 'Synthetic-lifecycle-only!924671', password_confirmation: 'Synthetic-lifecycle-only!924671' }),
    signal: AbortSignal.timeout(15000),
  });
  const changed = await reset(); assert.equal(changed.status, 200);
  absorb(changed);
  assert.equal((await changed.json()).data.status, 'password_reset');
  const refreshed = await fetch(origin + '/api/apollo/v1/session', { headers: { Cookie: cookie() }, signal: AbortSignal.timeout(15000) });
  assert.equal(refreshed.status, 200); absorb(refreshed); data = (await refreshed.json()).data;
  const replay = await reset(); assert.equal(replay.status, 422);
  await runIdentityFixture(fixture.descriptorFile, 'identity-delivery.php', 'verify');
  await delivered(2);
  assert.equal(mail.messages[1].recipient, link.email);
}
