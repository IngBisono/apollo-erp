import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLicense, selectLicense } from '../../scripts/legal/policy.mjs';

const component = declaredLicense => ({ id: 'test@1', scope: 'runtime', declaredLicense });
const review = {
  id: 'test@1', license: 'MPL-2.0', modification: 'unmodified', reason: 'Isolated library',
  sourceUrl: `https://codeload.github.com/example/library/tar.gz/${'a'.repeat(40)}`,
  sourceSha256: 'b'.repeat(64), linkage: 'Separate files, replaceable',
};

test('permissive licenses and explicit alternatives; AND requires every license', () => {
  for (const license of ['MIT', 'Apache-2.0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause']) {
    assert.deepEqual(selectLicense(component(license)), [license]);
  }
  assert.deepEqual(selectLicense(component('(GPL-3.0-only OR BSD-3-Clause) AND MIT')), ['BSD-3-Clause', 'MIT']);
  assert.throws(() => selectLicense(component('MIT AND GPL-3.0-only')));
});

test('blocked, missing, unknown and malformed licenses fail closed', () => {
  for (const license of [undefined, '', 'GPL-2.0-only', 'AGPL-3.0-only', 'SSPL-1.0', 'BUSL-1.1', 'BSL-1.1',
    'LicenseRef-Unverified', 'UNLICENSED', 'MITWITHGPL', 'MIT; OR GPL', 'MIT WITH Classpath-exception-2.0',
    '(MIT OR GPL-3.0-only', 'MIT OR', 'AND MIT', 'MIT MIT', 'MIT '.repeat(1000)]) {
    assert.throws(() => selectLicense(component(license)), String(license));
  }
  assert.throws(() => parseLicense('('.repeat(130)));
});

test('LGPL and MPL require exact reviewed version, sources, linkage and modification status', () => {
  for (const license of ['MPL-2.0', 'LGPL-2.1-only', 'LGPL-3.0-or-later']) {
    assert.throws(() => selectLicense(component(license)));
    assert.deepEqual(selectLicense(component(license), [{ ...review, license }]), [license]);
    assert.throws(() => selectLicense({ ...component(license), id: 'test@2' }, [{ ...review, license }]));
  }
  assert.deepEqual(selectLicense(component('LGPL-2.1'), [{ ...review, license: 'LGPL-2.1-only' }]), ['LGPL-2.1-only']);
  for (const key of ['reason', 'sourceUrl', 'sourceSha256', 'linkage', 'modification']) {
    assert.throws(() => selectLicense(component('MPL-2.0'), [{ ...review, [key]: '' }]));
  }
  assert.throws(() => selectLicense(component('MPL-2.0'), [{ ...review, modification: 'modified' }]));
  assert.deepEqual(selectLicense(component('MPL-2.0'), [{ ...review, modification: 'modified',
    modifiedSource: [{ path: 'source/library.js', sha256: 'a'.repeat(64) }], changeNotice: 'Changed on 2026-10-05' }]), ['MPL-2.0']);
});

test('non-default permissive exceptions are exact package/version/scope and reason, not a global allowlist', () => {
  const exception = { id: 'test@1', scope: 'tooling', license: 'MIT-0', reason: 'Reviewed tool' };
  assert.throws(() => selectLicense(component('MIT-0'), [], [exception]));
  assert.deepEqual(selectLicense({ ...component('MIT-0'), scope: 'tooling' }, [], [exception]), ['MIT-0']);
  assert.throws(() => selectLicense({ ...component('MIT-0'), id: 'test@2', scope: 'tooling' }, [], [exception]));
  assert.throws(() => selectLicense(component('GPL-3.0-only'), [], [{ ...exception, scope: 'runtime', license: 'GPL-3.0-only' }]));
  assert.deepEqual(selectLicense(component('MPL-2.0'), [{ ...review, id: undefined, ids: ['test@1'] }]), ['MPL-2.0']);
  assert.throws(() => selectLicense(component('MPL-2.0'), [review, { ...review, ids: ['test@1'] }]), /Duplicate/);
});

test('Python-2.0 owner exception is confined to argparse 2.0.1 tooling', () => {
  const exception = { id: 'npm:argparse@2.0.1', scope: 'tooling', license: 'Python-2.0', reason: 'Explicit owner approval; ADR-0020' };
  const item = { id: exception.id, scope: 'tooling', declaredLicense: exception.license };
  assert.deepEqual(selectLicense(item, [], [exception]), ['Python-2.0']);
  assert.throws(() => selectLicense(item));
  assert.throws(() => selectLicense({ ...item, scope: 'runtime' }, [], [exception]));
  assert.throws(() => selectLicense({ ...item, id: 'npm:argparse@2.0.2' }, [], [exception]));
  assert.throws(() => selectLicense(item, [], [{ ...exception, reason: '' }]));
});

test('Unlicense and 0BSD owner exceptions are confined to exact pinned version and scope', () => {
  const isbotException = {
    id: 'npm:isbot@5.2.6',
    scope: 'runtime',
    license: 'Unlicense',
    reason: 'Owner explicitly approved on 2026-12-17 for @tanstack/react-router SSR dependency',
  };
  const isbotItem = { id: isbotException.id, scope: 'runtime', declaredLicense: 'Unlicense' };
  assert.deepEqual(selectLicense(isbotItem, [], [isbotException]), ['Unlicense']);
  assert.throws(() => selectLicense(isbotItem));
  assert.throws(() => selectLicense({ ...isbotItem, id: 'npm:isbot@5.2.7' }, [], [isbotException]));
  assert.throws(() => selectLicense({ ...isbotItem, scope: 'tooling' }, [], [isbotException]));
  assert.throws(() => selectLicense({ id: 'npm:other@1.0.0', scope: 'runtime', declaredLicense: 'Unlicense' }, [], [isbotException]));

  const tslibRuntimeException = {
    id: 'npm:tslib@2.8.1',
    scope: 'runtime',
    license: '0BSD',
    reason: 'Owner explicitly approved on 2026-12-17 for Radix alert-dialog helper',
  };
  const tslibToolingException = {
    id: 'npm:tslib@2.8.1',
    scope: 'tooling',
    license: '0BSD',
    reason: 'Dormant Aureus npm tooling dependency',
  };
  const tslibItem = { id: 'npm:tslib@2.8.1', scope: 'runtime', declaredLicense: '0BSD' };
  assert.deepEqual(selectLicense(tslibItem, [], [tslibToolingException, tslibRuntimeException]), ['0BSD']);
  assert.deepEqual(selectLicense({ ...tslibItem, scope: 'tooling' }, [], [tslibToolingException, tslibRuntimeException]), ['0BSD']);
  assert.throws(() => selectLicense(tslibItem));
  assert.throws(() => selectLicense({ ...tslibItem, id: 'npm:tslib@2.8.2' }, [], [tslibToolingException, tslibRuntimeException]));
  assert.throws(() => selectLicense(tslibItem, [], [tslibToolingException]));
});
