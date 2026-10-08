import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const settings = 'Acquire::Retries "1";\nAcquire::http::Timeout "15";\nAcquire::https::Timeout "15";\n';

export function assertRunner({ platform, env, uid }) {
  assert.equal(platform, 'linux', 'APT preparation is restricted to Linux CI');
  assert.equal(env.GITHUB_ACTIONS, 'true', 'APT preparation is restricted to GitHub runners');
  assert.equal(env.RUNNER_OS, 'Linux', 'Expected a Linux GitHub runner');
  assert.equal(uid, 0, 'APT preparation requires explicit runner-root invocation');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assertRunner({ platform: process.platform, env: process.env, uid: process.getuid?.() });
  // APT reads configuration in filename order. Only network acquisition is
  // bounded; package sources and authenticity checks remain unchanged.
  writeFileSync('/etc/apt/apt.conf.d/zzzz-apollo-acquire', settings, { flag: 'wx', mode: 0o644 });
  console.log('Apollo runner APT acquisition configured');
}
