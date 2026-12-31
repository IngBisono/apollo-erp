import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const gate = workflow.split('\n  ci-required:\n')[1];

test('ci-required waits for core-http and reads its result even after failure', () => {
  assert.match(gate, /^    needs: \[.*\bcore-http\b.*\]$/m);
  assert.match(gate, /^    if: always\(\)$/m);
  assert.ok(gate.includes('CI_CORE_HTTP: ${{ needs.core-http.result }}'));
  assert.ok(gate.includes('CI_CORE_SELECTED: ${{ needs.changes.outputs.core }}'));
});

test('ci-required accepts a skipped core-http only when Core is not selected', () => {
  const script = gate.match(/^        run: \|\n((?:          .*\n?)+)/m)[1];
  // Use Git for Windows instead of the WSL launcher on PATH.
  const bash = process.platform === 'win32'
    ? resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe')
    : 'bash';
  function check(selected, core, http, expected) {
    const { status, error, stdout, stderr } = spawnSync(bash, ['-e', '-c', script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        CI_DRAFT: 'false',
        CI_CORE_SELECTED: String(selected),
        CI_CORE: core,
        CI_CORE_HTTP: http,
        CI_BROWSER: core,
        CI_CUSTODY: core,
        CI_RESULTS: `success ${core} ${http} ${core} ${core}`,
      },
    });
    assert.ifError(error);
    assert.equal(status, expected, `selected=${selected} core=${core} core-http=${http}: ${stdout}${stderr}`);
  }
  check(true, 'success', 'success', 0);
  for (const result of ['failure', 'cancelled', 'skipped']) check(true, 'success', result, 1);
  check(true, 'skipped', 'skipped', 1);
  check(false, 'skipped', 'skipped', 0);
  check(false, 'skipped', 'success', 1);
});
