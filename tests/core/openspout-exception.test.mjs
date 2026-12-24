import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { assertNoOpenSpoutReader, assertOnlyAdmittedAdvisory } from '../../scripts/core/openspout-exception.mjs';

const advisory = (overrides = {}) => ({
  advisoryId: 'PKSA-fzw3-cjhk-3239',
  packageName: 'openspout/openspout',
  cve: null,
  sources: [{ name: 'GitHubRepository', remoteId: 'GHSA-84qc-g7hh-cwgg' }],
  severity: 'high',
  ...overrides,
});
const report = (overrides = {}) => ({
  advisories: { 'openspout/openspout': [advisory()] }, abandoned: [], filter: [], ...overrides,
});
const lock = (version = 'v4.32.0') => ({ packages: [{ name: 'openspout/openspout', version }], 'packages-dev': [] });
const audit = ({ status = 1, body = report(), stdout = JSON.stringify(body), locked = lock() } = {}) =>
  () => assertOnlyAdmittedAdvisory({ status, stdout, lock: locked });

test('accepts exactly the admitted advisory and names it', () => {
  assert.match(audit()(), /openspout\/openspout 4\.32\.0.*PKSA-fzw3-cjhk-3239.*GHSA-84qc-g7hh-cwgg/);
});

test('rejects any other advisory', () => {
  const other = advisory({ advisoryId: 'PKSA-other', packageName: 'vendor/other' });
  assert.throws(audit({ body: report({ advisories: { ...report().advisories, 'vendor/other': [other] } }) }));
  assert.throws(audit({ body: report({ advisories: { 'vendor/other': [other] } }) }));
});

test('rejects another advisory of the same package, or a different identity under the same key', () => {
  const second = advisory({ advisoryId: 'PKSA-second' });
  assert.throws(audit({ body: report({ advisories: { 'openspout/openspout': [advisory(), second] } }) }));
  for (const changed of [
    { advisoryId: 'PKSA-second' },
    { packageName: 'vendor/other' },
    { sources: [{ name: 'GitHubRepository', remoteId: 'GHSA-aaaa-bbbb-cccc' }] },
    { sources: [] },
  ]) {
    assert.throws(audit({ body: report({ advisories: { 'openspout/openspout': [advisory(changed)] } }) }),
      JSON.stringify(changed));
  }
});

test('rejects another locked version, or a lock without the package', () => {
  assert.throws(audit({ locked: lock('v4.33.0') }), /4\.33\.0/);
  assert.throws(audit({ locked: { packages: [], 'packages-dev': [] } }));
});

test('fails when the admitted advisory disappears, so the exception gets removed', () => {
  assert.throws(audit({ status: 0, body: report({ advisories: [] }) }), /caducada/);
});

test('rejects abandoned or filtered packages, ignored advisories and unreachable repositories', () => {
  for (const extra of [
    { abandoned: { 'vendor/old': null } },
    { filter: { 'vendor/bad': [{}] } },
    { 'ignored-advisories': { 'vendor/other': [advisory()] } },
    { 'unreachable-repositories': ['https://repo.packagist.org'] },
  ]) assert.throws(audit({ body: report(extra) }), JSON.stringify(extra));
});

test('rejects network errors, invalid JSON and exit codes that do not match the content', () => {
  assert.throws(audit({ status: 100, stdout: '' }), /100/);
  assert.throws(audit({ stdout: 'curl error 6: Could not resolve host' }), /JSON/);
  assert.throws(audit({ stdout: `Warning\n${JSON.stringify(report())}` }), /JSON/);
  for (const stdout of ['null', '[]', '{}']) assert.throws(audit({ stdout }), stdout);
  for (const status of [0, 2, 3]) assert.throws(audit({ status }), String(status));
});

function tree(files, run) {
  const directory = mkdtempSync(join(tmpdir(), 'apollo-openspout-'));
  try {
    for (const [path, contents] of Object.entries(files)) {
      mkdirSync(dirname(join(directory, path)), { recursive: true });
      writeFileSync(join(directory, path), contents);
    }
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('allows the OpenSpout writer and ignores installed dependencies', () => {
  tree({
    'src/Export.php': '<?php use OpenSpout\\Writer\\XLSX\\Writer; use OpenSpout\\Common\\Entity\\Row;',
    'vendor/lib/Import.php': '<?php use OpenSpout\\Reader\\XLSX\\Reader;',
    'notes.md': 'OpenSpout\\Reader',
  }, directory => assertNoOpenSpoutReader([directory]));
});

test('rejects every way of naming the OpenSpout reader', () => {
  for (const source of [
    'use OpenSpout\\Reader\\XLSX\\Reader;',
    'use openspout\\reader\\ODS\\Reader;',
    "$class = 'OpenSpout\\\\Reader\\\\XLSX\\\\Reader';",
    "use OpenSpout\\{Writer\\XLSX\\Writer,\n    Reader\\XLSX\\Reader};",
  ]) {
    tree({ 'deep/nested/Import.php': `<?php ${source}` },
      directory => assert.throws(() => assertNoOpenSpoutReader([directory]), /Import\.php/, source));
  }
});

test('fails instead of passing when a directory to scan is missing', () => {
  assert.throws(() => assertNoOpenSpoutReader([join(tmpdir(), 'apollo-openspout-missing')]));
});
