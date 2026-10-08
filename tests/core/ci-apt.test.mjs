import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assertRunner, settings } from '../../scripts/ci/configure-apt.mjs';

const runner = { platform: 'linux', env: { GITHUB_ACTIONS: 'true', RUNNER_OS: 'Linux' }, uid: 0 };

test('APT setup accepts only explicitly privileged Linux GitHub runner context', () => {
  assert.doesNotThrow(() => assertRunner(runner));
  for (const value of [{ ...runner, platform: 'win32' }, { ...runner, uid: 1000 },
    { ...runner, uid: undefined }, { ...runner, env: {} },
    { ...runner, env: { GITHUB_ACTIONS: 'true', RUNNER_OS: 'Windows' } }]) {
    assert.throws(() => assertRunner(value));
  }
});

test('APT settings are bounded acquisition-only and both workflows retain actual browser verification', () => {
  const lines = settings.trim().split('\n');
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map(line => line.match(/^(Acquire::(?:Retries|http::Timeout|https::Timeout)) "([0-9]+)";$/)?.slice(1)),
    [['Acquire::Retries', '1'], ['Acquire::http::Timeout', '15'], ['Acquire::https::Timeout', '15']]);
  for (const workflow of ['frontend', 'core']) {
    const text = readFileSync(new URL(`../../.github/workflows/${workflow}.yml`, import.meta.url), 'utf8');
    assert.match(text, /configure-apt\.mjs/);
    assert.match(text, /apt-config dump Acquire::Retries Acquire::http::Timeout Acquire::https::Timeout/);
    assert.ok(text.indexOf('configure-apt.mjs') < text.indexOf('playwright install --with-deps chromium'));
    assert.match(text, /test:e2e|verify-lab\.mjs integration/);
    assert.doesNotMatch(text, /continue-on-error|allow-unauthenticated|Verify-Peer|trusted=yes/);
  }
});
