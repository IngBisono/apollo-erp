import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const image = 'postgres:16';
const options = { encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 };
const attempts = 3;

export function assertRunner(platform, env) {
  assert.equal(platform, 'linux', 'Image acquisition is restricted to Linux CI');
  assert.equal(env.GITHUB_ACTIONS, 'true', 'Image acquisition is restricted to GitHub runners');
  assert.equal(env.RUNNER_OS, 'Linux', 'Expected a Linux GitHub runner');
}

function transientFailure(error) {
  if (error?.code === 'ETIMEDOUT') return true;
  const message = `${error?.stderr ?? ''}\n${error?.message ?? ''}`;
  // Authentication, missing images and TLS errors are not repaired by retrying.
  if (/unauthorized|denied|manifest unknown|certificate|x509|invalid reference/i.test(message)) return false;
  return /context deadline exceeded|Client\.Timeout|request canceled|i\/o timeout|TLS handshake timeout|connection reset|temporary failure|too many requests|toomanyrequests|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout/i.test(message);
}

export async function acquirePostgres(run = execFileSync, wait = delay) {
  try {
    run('docker', ['image', 'inspect', image], { ...options, timeout: 10_000 });
    return { cached: true, attempts: 0 };
  } catch {
    // A missing local image permits acquisition, never a container operation.
  }
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      run('docker', ['pull', image], { ...options });
      return { cached: false, attempts: attempt };
    } catch (error) {
      if (attempt === attempts || !transientFailure(error)) {
        // Registry output may contain account identifiers; keep CI diagnostics finite.
        throw new Error('PostgreSQL image acquisition failed; no database verification was skipped');
      }
      await wait(attempt * 2_000);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length, 2, 'No image or command arguments are accepted');
  assertRunner(process.platform, process.env);
  const result = await acquirePostgres();
  console.log(`PostgreSQL CI image ready (cached=${result.cached}, pulls=${result.attempts})`);
}
